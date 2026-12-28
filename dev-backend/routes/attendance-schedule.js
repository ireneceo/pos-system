/**
 * routes/attendance-schedule.js — 근무표(주간 기본 · 이 날만 바꾸기) · 내 일정 · 지각 알림.
 * 같은 마운트 경로(/api/restaurants/:restaurantId/attendance) — attendance.js 끝에서 router.use 로 붙는다.
 *
 * 설계: .claude/fable-design-20261128-attendance-roster.md §3-3 (Fable 설계 2026-11-28 · Irene 질문 0건).
 * 가드: attendance-shared 의 common / admin 배열 그대로(사본 없음). 직원 본인 API 는 requireOwnStaff + req.user.id.
 * 하루의 답은 utils/workSchedule 한 곳(승인 휴가 > 이 날만 > 매장 휴일 > 주간 기본).
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const rateLimit = require('express-rate-limit');
const { Op } = require('sequelize');

const { User, StaffShiftOverride, AttendanceLateNotice } = require('../models');
const W = require('../utils/workSchedule');
const { localClockToUTC } = require('../utils/dateTimeHelper');
const {
  STAFF_ROLES, common, admin, rid, fail, isActiveUser, serverError,
  loadStore, localDate, findStoreStaff, requireOwnStaff, graceOf, loadDayContext, saveWeekly, shiftFor, noticeView, dateRange,
  placeNames, weeklyGuests,
} = require('./attendance-shared');
const { listSupportStores, isSupportStore } = require('../utils/supportStores');
const RR = require('../utils/rosterRules');

const SEG_ERRORS = {
  SEGMENTS_REQUIRED: 'Add working hours', TOO_MANY_SEGMENTS: 'At most 2 time blocks a day',
  INVALID_TIME: 'Times must be HH:MM', SEGMENT_LENGTH: 'Each time block must be 30 minutes to 16 hours',
  ONLY_LAST_OVERNIGHT: 'Only the last block can go past midnight', SEGMENTS_OVERLAP: 'Time blocks overlap',
  DAY_TOO_LONG: 'More than 20 hours in a day', TOO_MANY_REST_DAYS: 'At least one working day is needed',
  INVALID_DAY: 'Invalid day', DAYS_REQUIRED: 'days is required', INVALID_PLACE: 'Invalid work location',
};

/** 직원 한 명의 날짜 목록 → 화면 모양 (names = 근무지 이름 Map · 근무지원 2026-11-29) */
function dayView(date, day, names, presets) {
  return {
    date, kind: day.kind, source: day.source, segments: RR.decorateSegments(day.segments || [], presets),
    place: day.place ? (names?.get(Number(day.place)) || { id: day.place, name: null }) : null,
    leave: day.leave || null,
    override: day.override || null,
    holiday: day.holiday || null,
    base_kind: day.base ? day.base.kind : undefined,
  };
}

// ───────────────────────── 근무표(관리자) ─────────────────────────

router.get('/schedule', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const today = localDate(new Date(), store.tz);
    const week = W.weekStart(W.isValidDate(req.query.week) ? req.query.week : today);
    const dates = Array.from({ length: 7 }, (_, i) => W.addDays(week, i));
    const staff = (await User.findAll({
      where: { restaurant_id: rid(req), role: STAFF_ROLES },
      attributes: ['id', 'full_name', 'username', 'role', 'is_active'], order: [['full_name', 'ASC']],
    })).filter(isActiveUser);
    const ctx = await loadDayContext(rid(req), staff.map(u => u.id), dates[0], dates[6]);
    const names = await placeNames(ctx.placeIds);
    // 다른 매장에서 이 매장으로 오는 지원(읽기만) — 그 직원의 다른 날은 null(남의 매장 근무표를 보여 주지 않는다 · 근무지원 §3-5)
    const ins = await StaffShiftOverride.findAll({
      where: { work_restaurant_id: rid(req), restaurant_id: { [Op.ne]: rid(req) }, date: { [Op.between]: [dates[0], dates[6]] }, is_off: false },
      include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username', 'restaurant_id', 'is_active'], required: false }],
    });
    // 주간 근무지로 오는 날도 더한다(2026-12-19 수정 B) — weeklyGuests 가 활성·소속을 이미 확인함
    const wk = await weeklyGuests(rid(req), dates[0], dates[6]);
    const wkUsers = wk.length ? await User.findAll({ where: { id: [...new Set(wk.map(g => g.user_id))] }, attributes: ['id', 'full_name', 'username'] }) : [];
    const wkName = new Map(wkUsers.map(u => [u.id, u.full_name || u.username]));
    const homeNames = await placeNames([...ins.map(o => o.restaurant_id), ...wk.map(g => g.restaurant_id)]);
    const supportIn = new Map();
    for (const o of ins) {
      const u = o.user;
      if (!u || !isActiveUser(u) || Number(u.restaurant_id) !== Number(o.restaurant_id)) continue;
      if (!supportIn.has(u.id)) supportIn.set(u.id, { user_id: u.id, name: u.full_name || u.username, home_store: homeNames.get(Number(o.restaurant_id)) || null, days: dates.map(() => null) });
      supportIn.get(u.id).days[dates.indexOf(o.date)] = { date: o.date, segments: o.segments, note: o.note };
    }
    for (const g of wk) {
      if (!supportIn.has(g.user_id)) supportIn.set(g.user_id, { user_id: g.user_id, name: wkName.get(g.user_id) || null, home_store: homeNames.get(Number(g.restaurant_id)) || null, days: dates.map(() => null) });
      const i = dates.indexOf(g.date);
      if (i >= 0 && !supportIn.get(g.user_id).days[i]) supportIn.get(g.user_id).days[i] = { date: g.date, segments: g.segments, note: null };
    }
    // 근무표 보드(fable-design-20261129-roster-board §3-3) — 매장 규칙 · 영업시간(읽기만) · 사람마다 계획 시간
    const presets = store.settings.shift_presets || [];
    const breaks = store.settings.meal_breaks || [];
    let hours = null;
    try {
      const os = typeof store.row.getDataValue('operation_settings') === 'string' ? JSON.parse(store.row.getDataValue('operation_settings') || '{}') : (store.row.getDataValue('operation_settings') || {});
      const bh = os && os.businessHours;
      if (bh && bh.enabled && bh.days) {
        hours = {};
        for (const k of ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) {
          const d = bh.days[k] || {};
          hours[k] = { closed: !!d.closed, open: d.open || null, close: d.close || null };
        }
      }
    } catch { hours = null; }
    return res.json({ success: true, data: {
      week_start: week, dates, today, grace: graceOf(store.settings),
      store: { id: store.row.id, name: store.row.name },
      presets, breaks, notes: store.settings.roster_notes || '', hours,
      support_in: [...supportIn.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))),
      holidays: ctx.holidays.map(h => ({ date: h.date, name: h.name, kind: h.kind })),
      staff: staff.map(u => {
        const x = ctx.byUser.get(u.id);
        return {
          user_id: u.id, name: u.full_name || u.username, role: u.role,
          rest_days: x.rest_days, shift_times: x.shift_times, shift_places: x.shift_places || {}, flex_hours: !!x.flex,
          days: dates.map(d => dayView(d, x.days.get(d), names, presets)),
          week: W.weekTotals(dates.map(d => x.days.get(d)), breaks),
        };
      }),
    } });
  } catch (e) { return serverError(res, e, 'schedule'); }
});

/** 주간 기본 — 7요일 전부: {off:true} | {segments:[…]} | null(근무·시간 미정) */
router.put('/schedule/weekly/:userId', ...admin, async (req, res) => {
  try {
    const target = await findStoreStaff(rid(req), { id: Number(req.params.userId) || 0 });
    if (!target || !isActiveUser(target)) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const flex = req.body?.flex_hours; // 유연 근무(2026-12-26) — 안 보내면 지금 값 그대로
    if (flex !== undefined && typeof flex !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', 'flex_hours must be true/false');
    const w = W.buildWeekly(req.body?.days);
    if (w.error) return fail(res, 400, w.error, SEG_ERRORS[w.error] || w.error);
    // 그 매장 근무 이름에 없는 shift id 는 조용히 뗀다(보드 §2-2)
    const presets = (await loadStore(rid(req))).settings.shift_presets || [];
    for (const k of Object.keys(w.shift_times)) w.shift_times[k] = RR.stripUnknownShift(w.shift_times[k], presets);
    // 주간 근무지(2026-12-19 수정 B) — 자기 매장 id 는 없음(집 매장)으로 · 연결 안 된 매장이면 400
    const places = {};
    for (const [k, pid] of Object.entries(w.shift_places || {})) {
      if (Number(pid) === rid(req)) continue;
      if (!(await isSupportStore(rid(req), pid))) return fail(res, 400, 'NOT_SUPPORT_STORE', 'That store is not linked to this store (same brand or owner)');
      places[k] = Number(pid);
    }
    const data = await saveWeekly(rid(req), target.id, { rest_days: w.rest_days, shift_times: w.shift_times, shift_places: places, flex_hours: flex });
    return res.json({ success: true, data: { user_id: target.id, rest_days: data.rest_days, shift_times: data.shift_times, shift_places: data.shift_places, flex_hours: data.flex_hours } });
  } catch (e) { return serverError(res, e, 'schedule weekly'); }
});

/** 근무지원 — 이 매장에서 직원을 보낼 수 있는 매장(같은 브랜드·같은 오너 · 빈 배열이면 화면이 근무지 칸을 숨긴다) */
router.get('/support/stores', ...admin, async (req, res) => {
  try {
    return res.json({ success: true, data: { stores: await listSupportStores(rid(req)) } });
  } catch (e) { return serverError(res, e, 'support stores'); }
});

const MAX_REPEAT_DAYS = 31;

/** 이 날만 바꾸기 줄 1개 upsert — 직원·날짜당 1줄(있으면 고침) */
async function upsertOverride(data, transaction) {
  const where = { user_id: data.user_id, date: data.date };
  const existing = await StaffShiftOverride.findOne({ where, transaction });
  try {
    if (existing) return await existing.update(data, { transaction });
    return await StaffShiftOverride.create(data, { transaction });
  } catch (e) {
    // 동시에 두 번 눌러 UNIQUE(user_id,date) — 다시 읽어 고친다
    if (e.name !== 'SequelizeUniqueConstraintError' || transaction) throw e;
    return (await StaffShiftOverride.findOne({ where })).update(data);
  }
}

const overrideView = (row) => ({ id: row.id, user_id: row.user_id, date: row.date, is_off: !!row.is_off, segments: row.segments, note: row.note, work_restaurant_id: row.work_restaurant_id || null });

/** 이 날만 바꾸기 — 직원·날짜당 1줄(있으면 고침). 근무지원: work_restaurant_id(지원 매장) · to(그 날까지 매일 · 최대 31일 · 쉬는 요일 건너뜀) */
router.put('/schedule/overrides', ...admin, async (req, res) => {
  try {
    const body = req.body || {};
    const target = await findStoreStaff(rid(req), { id: Number(body.user_id) || 0 });
    if (!target || !isActiveUser(target)) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    if (!W.isValidDate(body.date)) return fail(res, 400, 'VALIDATION_ERROR', 'date must be YYYY-MM-DD');
    const store = await loadStore(rid(req));
    const today = localDate(new Date(), store.tz);
    const inRange = (d) => d >= W.addDays(today, -31) && d <= W.addDays(today, 366);
    if (!inRange(body.date)) return fail(res, 400, 'DATE_OUT_OF_RANGE', 'Date must be within the last month or the next year');
    const isOff = body.is_off === true;

    // 근무지 — 없음/null/자기 매장 = 집 매장
    const wr = body.work_restaurant_id;
    let placeId = null;
    if (wr != null && wr !== '' && Number(wr) !== rid(req)) {
      if (isOff) return fail(res, 400, 'VALIDATION_ERROR', 'A day off cannot have a work location');
      if (!(await isSupportStore(rid(req), wr))) return fail(res, 400, 'NOT_SUPPORT_STORE', 'That store is not linked to this store (same brand or owner)');
      placeId = Number(wr);
    }

    let segments = [];
    if (!isOff) {
      // 지원 날만 시간 비움 허용(= 근무·시간 미정 → 지각 판정 안 함)
      if (placeId && (body.segments == null || (Array.isArray(body.segments) && !body.segments.length))) segments = [];
      else {
        const n = W.normalizeSegments(body.segments);
        if (n.error) return fail(res, 400, n.error, SEG_ERRORS[n.error] || n.error);
        segments = RR.stripUnknownShift(n.segments, store.settings.shift_presets || []);
      }
    }
    const note = body.note ? String(body.note).trim().slice(0, 200) || null : null;
    const base = { restaurant_id: rid(req), user_id: target.id, is_off: isOff, segments, note, created_by: req.user.id, work_restaurant_id: placeId };

    if (body.to != null && body.to !== '') {
      if (!W.isValidDate(body.to) || body.to < body.date) return fail(res, 400, 'VALIDATION_ERROR', 'to must be YYYY-MM-DD on or after date');
      if (body.to > W.addDays(body.date, MAX_REPEAT_DAYS - 1)) return fail(res, 400, 'RANGE_TOO_LONG', `At most ${MAX_REPEAT_DAYS} days at once`);
      if (!inRange(body.to)) return fail(res, 400, 'DATE_OUT_OF_RANGE', 'Date must be within the last month or the next year');
      const { sequelize } = require('../config/database');
      const { StaffWorkProfile } = require('../models');
      const profile = await StaffWorkProfile.findByPk(target.id);
      const rest = new Set((profile?.rest_days || []).map(Number));
      const { weekdayOf } = require('../utils/leaveDays');
      const saved = []; const skipped = [];
      await sequelize.transaction(async (transaction) => {
        for (let d = body.date; d <= body.to; d = W.addDays(d, 1)) {
          if (rest.has(weekdayOf(d))) { skipped.push(d); continue; }
          const row = await upsertOverride({ ...base, date: d }, transaction);
          saved.push({ id: row.id, date: row.date });
        }
      });
      return res.json({ success: true, data: { user_id: target.id, work_restaurant_id: placeId, saved, skipped } });
    }

    const row = await upsertOverride({ ...base, date: body.date });
    return res.json({ success: true, data: overrideView(row) });
  } catch (e) { return serverError(res, e, 'schedule override'); }
});

router.delete('/schedule/overrides/:id', ...admin, async (req, res) => {
  try {
    const n = await StaffShiftOverride.destroy({ where: { id: Number(req.params.id) || 0, restaurant_id: rid(req) } });
    if (!n) return fail(res, 404, 'NOT_FOUND', 'Not found');
    return res.json({ success: true, data: { deleted: n } });
  } catch (e) { return serverError(res, e, 'schedule override delete'); }
});

// ───────────────────────── 내 일정(직원) ─────────────────────────

router.get('/me/schedule', ...common, requireOwnStaff, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const today = localDate(new Date(), store.tz);
    const from = W.isValidDate(req.query.from) ? req.query.from : today;
    let to = W.isValidDate(req.query.to) ? req.query.to : W.addDays(from, 13);
    if (to < from) return fail(res, 400, 'VALIDATION_ERROR', 'to is before from');
    if (to > W.addDays(from, 61)) to = W.addDays(from, 61);
    const ctx = await loadDayContext(rid(req), [req.user.id], from, to);
    const x = ctx.byUser.get(Number(req.user.id));
    const dates = [...x.days.keys()];
    const names = await placeNames(ctx.placeIds);
    return res.json({ success: true, data: {
      from, to, today, rest_days: x.rest_days, shift_times: x.shift_times,
      breaks: store.settings.meal_breaks || [],
      days: dates.map(d => dayView(d, x.days.get(d), names, store.settings.shift_presets || [])),
    } });
  } catch (e) { return serverError(res, e, 'me/schedule'); }
});

// ───────────────────────── 지각 알림 ─────────────────────────

// 요청 두드리기만 막는다(직원당 시간당 60회). 메일·푸시 남발은 notifyLate 쪽에서 막는다:
// 구간당 처음 1번 + 도착 예정이 10분 넘게 바뀌어도 앞 알림에서 10분은 지나야 다시(2026-11-28 · 시험 반복으로 10회 한도가 차던 것)
const lateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 60,
  keyGenerator: (req) => `att-late:u${req.user?.id || 0}:${req.params.restaurantId}`,
  message: { success: false, code: 'TOO_MANY_LATE_NOTICES', message: 'Too many late notices, try again later' },
});

const RENOTIFY_MS = 10 * 60 * 1000;
async function notifyLate(restaurantId, notice, staffName, tz, { isNew, moved, placeId = null }) {
  if (!isNew && !moved) return;
  if (!isNew && notice.notified_at && Date.now() - new Date(notice.notified_at).getTime() < RENOTIFY_MS) return;
  try {
    const { getRestaurantAdminIds, sendNotificationBatch, getUserAddressee } = require('../utils/notificationService');
    const { lateNoticeEmail, latePushText } = require('../utils/attendanceEmail');
    const { goLink } = require('../utils/notificationLinks');
    const pushService = require('../services/pushService');
    // 받는 사람 = 집 매장 관리자 ∪ 그 날 근무지 매장 관리자(근무지원 §3-5) — 사람마다 자기 매장 주소
    const storeOf = new Map();
    for (const id of await getRestaurantAdminIds(restaurantId)) storeOf.set(id, restaurantId);
    let placeName = null;
    if (placeId && Number(placeId) !== Number(restaurantId)) {
      for (const id of await getRestaurantAdminIds(placeId)) if (!storeOf.has(id)) storeOf.set(id, Number(placeId));
      placeName = (await placeNames([placeId])).get(Number(placeId))?.name || null;
    }
    storeOf.delete(notice.user_id);
    const ids = [...storeOf.keys()];
    if (!ids.length) return;
    const expected = notice.expected_at ? new Date(notice.expected_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }) : null;
    const users = await User.findAll({ where: { id: ids }, attributes: ['id', 'preferred_language'] });
    for (const u of users) {
      const sid = storeOf.get(u.id);
      const p = latePushText({ staffName, shiftStart: notice.shift_start, expected, reasonCode: notice.reason_code, placeName }, u.preferred_language || 'en');
      pushService.sendPushToUser(u.id, { category: 'staff_late', title: p.title, body: p.body, url: `/restaurant/${sid}/attendance?tab=today` }, { storeScope: sid })
        .catch(e => console.error('[attendance] late push:', e.message));
    }
    await sendNotificationBatch(ids, 'staff_late', async (user) => {
      const sid = storeOf.get(user.id) || restaurantId;
      const a = await getUserAddressee(user.id, 'restaurant', sid);
      return Object.assign(lateNoticeEmail({ staffName, notice, expected, restaurantId: sid, placeName, link: goLink(a, 'attendance_today') }, user.preferred_language || 'en'), { _addressee: a });
    });
    await notice.update({ notified_at: new Date() });
  } catch (e) { console.error('[attendance] notifyLate:', e.message); }
}

/** 직원이 미리 «늦어요» — 오늘 아직 출근에 안 붙은 첫 구간에 1줄(다시 보내면 같은 줄을 고침) */
router.post('/late-notices', ...common, requireOwnStaff, lateLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const code = W.LATE_REASONS.includes(body.reason_code) ? body.reason_code : null;
    if (!code) return fail(res, 400, 'VALIDATION_ERROR', 'Choose a reason');
    const store = await loadStore(rid(req));
    const { shift } = await shiftFor(rid(req), req.user.id, store);
    const open = shift && shift.next === null && shift.segments.length && shift.segments.every(s => s.matched);
    if (!shift || !shift.next) {
      if (open) return fail(res, 409, 'ALREADY_CLOCKED_IN', 'You have already clocked in for this shift');
      return fail(res, 409, 'NO_SHIFT', 'No shift left today');
    }
    const user = await findStoreStaff(rid(req), { id: req.user.id });
    const { AttendanceRecord } = require('../models');
    if (await AttendanceRecord.count({ where: { open_user_id: req.user.id } })) return fail(res, 409, 'ALREADY_CLOCKED_IN', 'You are already clocked in');
    if (!shift.can_notify_late) return fail(res, 409, 'TOO_EARLY', 'You can send a late notice from 2 hours before your shift');

    let expectedAt = null;
    if (body.expected_time) {
      if (!W.TIME_RE.test(String(body.expected_time))) return fail(res, 400, 'VALIDATION_ERROR', 'expected_time must be HH:MM');
      const start = new Date(shift.next.start_at).getTime();
      const end = new Date(shift.next.end_at).getTime();
      // 구간 날짜 기준, 시작보다 이르면 다음 날(자정 넘김 구간)
      let e = localClockToUTC(shift.next.date, body.expected_time, store.tz);
      if (e.getTime() <= start) e = localClockToUTC(W.addDays(shift.next.date, 1), body.expected_time, store.tz);
      if (!(e.getTime() > start && e.getTime() < end)) return fail(res, 400, 'EXPECTED_OUT_OF_SHIFT', 'Arrival time must be after the shift start and before it ends');
      expectedAt = e;
    }
    const text = body.reason_text ? String(body.reason_text).trim().slice(0, 300) || null : null;
    const where = { user_id: req.user.id, work_date: shift.next.date, shift_start: shift.next.start };
    let row = await AttendanceLateNotice.findOne({ where });
    let isNew = false; let moved = false;
    if (row) {
      const before = row.expected_at ? new Date(row.expected_at).getTime() : null;
      const after = expectedAt ? expectedAt.getTime() : null;
      moved = before !== after && (before == null || after == null || Math.abs(after - before) >= 10 * 60000);
      await row.update({ expected_at: expectedAt, reason_code: code, reason_text: text, source: 'advance' });
    } else {
      try {
        row = await AttendanceLateNotice.create({ restaurant_id: rid(req), ...where, expected_at: expectedAt, reason_code: code, reason_text: text, source: 'advance', created_by: req.user.id });
        isNew = true;
      } catch (e) {
        if (e.name !== 'SequelizeUniqueConstraintError') throw e;
        row = await AttendanceLateNotice.findOne({ where });
        await row.update({ expected_at: expectedAt, reason_code: code, reason_text: text, source: 'advance' });
      }
    }
    notifyLate(rid(req), row, user?.full_name || user?.username || '', store.tz, { isNew, moved, placeId: shift.next.place_id || null });
    return res.status(isNew ? 201 : 200).json({ success: true, data: noticeView(row) });
  } catch (e) { return serverError(res, e, 'late notice'); }
});

router.get('/late-notices', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const { from, to } = dateRange(req.query, store.tz);
    const where = { restaurant_id: rid(req), work_date: { [Op.between]: [from, to] } };
    if (req.query.user_id) where.user_id = Number(req.query.user_id);
    const rows = await AttendanceLateNotice.findAll({
      where, include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
      order: [['work_date', 'DESC'], ['shift_start', 'DESC']], limit: 2000,
    });
    return res.json({ success: true, data: { from, to, notices: rows.map(noticeView) } });
  } catch (e) { return serverError(res, e, 'late notices'); }
});

module.exports = router;
