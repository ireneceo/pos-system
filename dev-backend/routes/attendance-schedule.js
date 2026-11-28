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
} = require('./attendance-shared');

const SEG_ERRORS = {
  SEGMENTS_REQUIRED: 'Add working hours', TOO_MANY_SEGMENTS: 'At most 2 time blocks a day',
  INVALID_TIME: 'Times must be HH:MM', SEGMENT_LENGTH: 'Each time block must be 30 minutes to 16 hours',
  ONLY_LAST_OVERNIGHT: 'Only the last block can go past midnight', SEGMENTS_OVERLAP: 'Time blocks overlap',
  DAY_TOO_LONG: 'More than 20 hours in a day', TOO_MANY_REST_DAYS: 'At least one working day is needed',
  INVALID_DAY: 'Invalid day', DAYS_REQUIRED: 'days is required',
};

/** 직원 한 명의 날짜 목록 → 화면 모양 */
function dayView(date, day) {
  return {
    date, kind: day.kind, source: day.source, segments: day.segments || [],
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
    return res.json({ success: true, data: {
      week_start: week, dates, today, grace: graceOf(store.settings),
      holidays: ctx.holidays.map(h => ({ date: h.date, name: h.name, kind: h.kind })),
      staff: staff.map(u => {
        const x = ctx.byUser.get(u.id);
        return {
          user_id: u.id, name: u.full_name || u.username, role: u.role,
          rest_days: x.rest_days, shift_times: x.shift_times,
          days: dates.map(d => dayView(d, x.days.get(d))),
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
    const w = W.buildWeekly(req.body?.days);
    if (w.error) return fail(res, 400, w.error, SEG_ERRORS[w.error] || w.error);
    const data = await saveWeekly(rid(req), target.id, { rest_days: w.rest_days, shift_times: w.shift_times });
    return res.json({ success: true, data: { user_id: target.id, rest_days: data.rest_days, shift_times: data.shift_times } });
  } catch (e) { return serverError(res, e, 'schedule weekly'); }
});

/** 이 날만 바꾸기 — 직원·날짜당 1줄(있으면 고침) */
router.put('/schedule/overrides', ...admin, async (req, res) => {
  try {
    const body = req.body || {};
    const target = await findStoreStaff(rid(req), { id: Number(body.user_id) || 0 });
    if (!target || !isActiveUser(target)) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    if (!W.isValidDate(body.date)) return fail(res, 400, 'VALIDATION_ERROR', 'date must be YYYY-MM-DD');
    const store = await loadStore(rid(req));
    const today = localDate(new Date(), store.tz);
    if (body.date < W.addDays(today, -31) || body.date > W.addDays(today, 366)) return fail(res, 400, 'DATE_OUT_OF_RANGE', 'Date must be within the last month or the next year');
    const isOff = body.is_off === true;
    let segments = [];
    if (!isOff) {
      const n = W.normalizeSegments(body.segments);
      if (n.error) return fail(res, 400, n.error, SEG_ERRORS[n.error] || n.error);
      segments = n.segments;
    }
    const note = body.note ? String(body.note).trim().slice(0, 200) || null : null;
    const existing = await StaffShiftOverride.findOne({ where: { user_id: target.id, date: body.date } });
    const data = { restaurant_id: rid(req), user_id: target.id, date: body.date, is_off: isOff, segments, note, created_by: req.user.id };
    let row;
    try {
      if (existing) row = await existing.update(data);
      else row = await StaffShiftOverride.create(data);
    } catch (e) {
      // 동시에 두 번 눌러 UNIQUE(user_id,date) — 다시 읽어 고친다
      if (e.name !== 'SequelizeUniqueConstraintError') throw e;
      row = await (await StaffShiftOverride.findOne({ where: { user_id: target.id, date: body.date } })).update(data);
    }
    return res.json({ success: true, data: { id: row.id, user_id: row.user_id, date: row.date, is_off: !!row.is_off, segments: row.segments, note: row.note } });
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
    return res.json({ success: true, data: {
      from, to, today, rest_days: x.rest_days, shift_times: x.shift_times,
      days: dates.map(d => dayView(d, x.days.get(d))),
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
async function notifyLate(restaurantId, notice, staffName, tz, { isNew, moved }) {
  if (!isNew && !moved) return;
  if (!isNew && notice.notified_at && Date.now() - new Date(notice.notified_at).getTime() < RENOTIFY_MS) return;
  try {
    const { getRestaurantAdminIds, sendNotificationBatch, getUserAddressee } = require('../utils/notificationService');
    const { lateNoticeEmail, latePushText } = require('../utils/attendanceEmail');
    const { goLink } = require('../utils/notificationLinks');
    const pushService = require('../services/pushService');
    const ids = (await getRestaurantAdminIds(restaurantId)).filter(id => id !== notice.user_id);
    if (!ids.length) return;
    const expected = notice.expected_at ? new Date(notice.expected_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }) : null;
    const users = await User.findAll({ where: { id: ids }, attributes: ['id', 'preferred_language'] });
    for (const u of users) {
      const p = latePushText({ staffName, shiftStart: notice.shift_start, expected, reasonCode: notice.reason_code }, u.preferred_language || 'en');
      pushService.sendPushToUser(u.id, { category: 'staff_late', title: p.title, body: p.body, url: `/restaurant/${restaurantId}/attendance?tab=today` }, { storeScope: restaurantId })
        .catch(e => console.error('[attendance] late push:', e.message));
    }
    await sendNotificationBatch(ids, 'staff_late', async (user) => {
      const a = await getUserAddressee(user.id, 'restaurant', restaurantId);
      return Object.assign(lateNoticeEmail({ staffName, notice, expected, restaurantId, link: goLink(a, 'attendance_today') }, user.preferred_language || 'en'), { _addressee: a });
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
    notifyLate(rid(req), row, user?.full_name || user?.username || '', store.tz, { isNew, moved });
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
