/**
 * routes/attendance.js — 직원 출퇴근·휴가·휴일 (/api/restaurants/:restaurantId/attendance/...)
 *
 * 설계: .claude/fable-design-20261016-staff-attendance.md (Fable 설계 · Irene «권고대로» 2026-10-16, Q1·Q2·Q3 = A).
 * 가드: 이 파일 안에서 건다(server.js 의 정확한 경로에 마운트 — 라우터 전역 가드가 /api 로 새지 않게).
 *   전부 authenticateToken + checkRestaurantAccess + requireRestaurantModule('staff_attendance').
 *   관리 API 는 + requireRole('Restaurant Admin','System Admin'). 직원 본인 API 는 req.user.id 로만 자기 것.
 * 시각은 UTC 저장, 하루 경계·표시 날짜는 매장 타임존. 기록은 지우지 않고 고친다(원래 값 보존).
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const path = require('path');
const fs = require('fs');
const { Op } = require('sequelize');

const { sequelize } = require('../config/database');
const {
  User, AttendanceRecord, AttendanceNetwork, StaffWorkProfile,
  LeaveType, LeaveEntitlement, LeaveRequest, StoreHoliday, StaffShiftOverride, AttendanceLateNotice, AttendanceCorrectionRequest,
} = require('../models');
const { clientIp } = require('../utils/clientIp');
const { networkKey, readSettings, DEFAULT_SETTINGS, findMatchingNetwork, registerNetwork } = require('../utils/attendanceNetwork');
const { computeLeaveDays, isValidDate } = require('../utils/leaveDays');
const W = require('../utils/workSchedule');
// 가드·헬퍼는 attendance-shared.js 한 곳(근무표 라우트 attendance-schedule.js 와 같이 씀 · 2026-11-28)
const {
  STAFF_ROLES, common, admin, rid, fail, isAdmin, belongs, isClockSession, isActiveUser, serverError,
  loadStore, localDate, findStoreStaff, requireOwnStaff, graceOf, loadDayContext, loadTodayShifts, attachLateNotices, saveWeekly, shiftFor, noticeView, dateRange,
  resolvePlace, placeNames, weeklyGuests, pinLimiter, pickPinTarget,
} = require('./attendance-shared');
const { isSupportStore } = require('../utils/supportStores');
const RR = require('../utils/rosterRules');
// 기록 고치기·오래 열린 기록 판정 한 곳(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md)
const AC = require('../utils/attendanceCorrection');
const { judgeClockIn, parseInstant } = AC;

const IDEMPOTENT_MS = 60 * 1000;

// 급여 연동(2026-12-05 · .claude/fable-design-20261205-payroll.md §4-4·§6) — 응답에 칸만 더한다(판정·저장 로직 무변경).
// 실패해도 출퇴근은 그대로 성공시킨다. 금액은 절대 싣지 않는다(공용 태블릿).
async function payrollHints(restaurantId, userId, store) {
  try { return await require('../utils/payrollFacts').clockSummary(restaurantId, userId, store); }
  catch (e) { console.error('[attendance] payroll hints:', e.message); return null; }
}
async function payrollFinalizedFor(restaurantId, workDate) {
  try { return await require('../utils/payrollFacts').isMonthFinalized(restaurantId, workDate); }
  catch (e) { console.error('[attendance] payroll finalized check:', e.message); return false; }
}

// ───────────────────────── 헬퍼 ─────────────────────────

const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));

function recordView(r, tz, names, flagH = 16, graceMin = 5) {
  const j = r.toJSON ? r.toJSON() : r;
  // 예정 끝과의 차이 — 저장하지 않고 여기서만 셈(2026-12-26): 일찍 나감(여유 분 안이면 0) · 늦게까지 있음(30분 미만이면 0) · 예정 없음 = null
  const early = j.clock_out_at && j.scheduled_end_at ? Math.floor((new Date(j.scheduled_end_at) - new Date(j.clock_out_at)) / 60000) : null;
  const end = j.clock_out_at || new Date();
  const minutes = minutesBetween(j.clock_in_at, end);
  return {
    id: j.id, user_id: j.user_id, user_name: j.user?.full_name || j.user?.username || null,
    work_date: j.work_date, clock_in_at: j.clock_in_at, clock_out_at: j.clock_out_at,
    minutes, is_open: !j.clock_out_at,
    clock_in_method: j.clock_in_method, clock_out_method: j.clock_out_method,
    clock_in_network: j.clock_in_network, clock_out_network: j.clock_out_network,
    status: j.status, corrected: j.status === 'corrected',
    original_clock_in_at: j.original_clock_in_at, original_clock_out_at: j.original_clock_out_at,
    correction_reason: j.correction_reason, corrected_at: j.corrected_at, note: j.note,
    clock_in_local_date: tz ? localDate(j.clock_in_at, tz) : undefined,
    // 근무표 연동(2026-11-28) — NULL = 판정 안 함 · 0 = 제시간 · >0 = 지각 분
    scheduled_start_at: j.scheduled_start_at || null, scheduled_end_at: j.scheduled_end_at || null,
    late_minutes: j.late_minutes == null ? null : Number(j.late_minutes),
    // 근무지원(2026-11-29) — NULL = 집 매장에서 일함
    work_restaurant_id: j.work_restaurant_id || null,
    work_restaurant_name: j.work_restaurant_id ? (names?.get(Number(j.work_restaurant_id))?.name || null) : null,
    // 퇴근 안 찍은 기록(2026-12-14 §2-1) — stale = 열려 있고 기준 시간 넘음 · needs_clock_out = 놓아 줘서 퇴근 시각을 관리자가 넣어야 함
    // long = 닫혔는데 기준 시간보다 긺(고친 기록 제외) — «Check hours»
    left_open_at: j.left_open_at || null,
    needs_clock_out: !!j.left_open_at && !j.clock_out_at,
    stale: !j.clock_out_at && minutes > flagH * 60,
    long: !!j.clock_out_at && j.status !== 'corrected' && minutes > flagH * 60,
    // 근무표와 다름 · 관리자 지각 판정(2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §3-4)
    plan_diff: j.plan_diff || null,
    planned_restaurant_id: j.planned_restaurant_id || null,
    planned_restaurant_name: j.planned_restaurant_id ? (names?.get(Number(j.planned_restaurant_id))?.name || null) : null,
    late_decided: j.late_decided || null, late_decided_at: j.late_decided_at || null,
    left_early_minutes: early == null ? null : (early > graceMin ? early : 0),
    stayed_late_minutes: early == null ? null : (-early >= 30 ? -early : 0),
  };
}

/** 기록 여러 줄 → 근무지 이름까지 붙인 화면 모양 */
async function recordViews(rows, tz, flagH = 16, graceMin = 5) {
  const names = await placeNames(rows.flatMap(r => [r.work_restaurant_id, r.planned_restaurant_id]));
  return rows.map(r => recordView(r, tz, names, flagH, graceMin));
}
const isPlanDiff = (k) => W.PLAN_DIFFS.includes(k);

// ───────────────────────── 근무표 연동 (2026-11-28 · .claude/fable-design-20261128-attendance-roster.md) ─────────────────────────

const cleanReason = (code) => (W.LATE_REASONS.includes(code) ? code : null);
const cleanReasonText = (t) => (t ? String(t).trim().slice(0, 300) || null : null);

// judgeClockIn 은 utils/attendanceCorrection 한 곳(2026-12-14 — 수동 기록·요청 승인이 같이 씀)

/** 출근 뒤 지각 알림 줄 — 미리 알린 줄이 있으면 기록 연결(사유가 오면 덮어씀) · 없고 늦었으면 새 줄 */
async function linkLateNotice(restaurantId, userId, rec, judged, body, createdBy) {
  if (!judged.segment) return null;
  const code = cleanReason(body.late_reason_code);
  const text = cleanReasonText(body.late_reason_text);
  const where = { user_id: userId, work_date: judged.segment.date, shift_start: judged.segment.start };
  const existing = await AttendanceLateNotice.findOne({ where });
  if (existing) {
    const patch = { record_id: rec.id };
    if (code) { patch.reason_code = code; patch.reason_text = text; }
    await existing.update(patch);
    return existing;
  }
  if (!(judged.late_minutes > 0)) return null;
  return AttendanceLateNotice.create({
    restaurant_id: restaurantId, ...where, expected_at: null,
    reason_code: code, reason_text: code ? text : null, source: 'clock_in', record_id: rec.id, created_by: createdBy,
  });
}

// ───────────────────────── 출퇴근 찍기 ─────────────────────────

/**
 * 네트워크 검사 — 설정이 켜져 있으면 등록 주소와 비교, 안 맞으면 관리자 PIN 으로만 통과.
 * 반환 { network:'ok'|'off'|'override', overrideBy } 또는 { error:[status,code,message] }
 */
async function checkNetwork(req, store, restaurantId, adminPin, transaction) {
  if (!store.settings.network_restriction) return { network: 'off' };
  const ip = clientIp(req);
  const match = await findMatchingNetwork(restaurantId, ip, transaction);
  if (match) {
    await match.update({ last_matched_at: new Date() }, { transaction, silent: true });
    return { network: 'ok' };
  }
  if (adminPin) {
    if (!/^\d{4}$/.test(String(adminPin))) return { error: [400, 'INVALID_ADMIN_PIN', 'Invalid manager PIN'] };
    // PIN 조회 한 곳(utils/storePin · 2026-11-13) — 본래 관리자 → 매장 관리자 모자 · 비활성 제외. 관리자 역할만 통과.
    const holder = await require('../utils/storePin').findStorePinHolder(restaurantId, String(adminPin), { nativeRoles: ['Restaurant Admin'], transaction });
    const ra = holder && holder.role === 'Restaurant Admin' ? holder.user : null;
    if (!ra || !isActiveUser(ra)) return { error: [400, 'INVALID_ADMIN_PIN', 'Invalid manager PIN'] };
    if (store.settings.pin_override_registers_network) {
      await registerNetwork(restaurantId, ip, { source: 'pin_override', label: 'Auto (manager PIN)', userId: ra.id, transaction });
    }
    return { network: 'override', overrideBy: ra.id };
  }
  return { error: [409, 'NETWORK_MISMATCH', 'Not connected to the store network. Ask a manager to confirm with their PIN.'] };
}

/** /clock 의 claim { at, reason_code } 검사 → { at, code }. 틀리면 AC.err 를 던진다 */
async function checkClaim(claim, { method, action, target, homeStore, now }) {
  if (method !== 'pos_pin') throw AC.err(400, 'VALIDATION_ERROR', 'claim is only for the store Time Clock');
  if (!AC.isFixReason(claim?.reason_code)) throw AC.err(400, 'CLAIM_INVALID', 'Choose a reason');
  const at = parseInstant(claim.at);
  if (!at || at >= now) throw AC.err(400, 'CLAIM_INVALID', 'That time must be earlier than now');
  if (action === 'in') {
    if (now - at > AC.flagHoursOf(homeStore) * AC.HOUR_MS) throw AC.err(400, 'CLAIM_TOO_OLD', 'Too long ago — use «I missed a whole shift» or talk to your manager');
    const hit = await AC.findOverlap(target.id, at, now);
    // 지금 열린 기록이면 아래 «이미 출근»·«두 번 누름» 답이 맞다
    if (hit && !hit.open_user_id) throw AC.err(400, 'OVERLAP', 'You already have a record at that time');
  } else {
    const open = await AttendanceRecord.findOne({ where: { open_user_id: target.id }, attributes: ['id', 'clock_in_at'] });
    if (open && at <= new Date(open.clock_in_at)) throw AC.err(400, 'CLAIM_INVALID', 'That time must be after your clock-in');
  }
  return { at, code: claim.reason_code };
}

router.post('/clock', ...common, pinLimiter, async (req, res) => {
  const restaurantId = rid(req);
  const { action, method = 'self', pin_code, admin_pin, note } = req.body || {};
  if (!['in', 'out'].includes(action)) return fail(res, 400, 'VALIDATION_ERROR', 'action must be in or out');
  if (!['self', 'pos_pin'].includes(method)) return fail(res, 400, 'VALIDATION_ERROR', 'method must be self or pos_pin');

  try {
    const store = await loadStore(restaurantId);
    if (!store) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');

    // 누구로 찍나
    let target;
    if (method === 'self') {
      if (!store.settings.allow_self_clock) return fail(res, 403, 'METHOD_DISABLED', 'Clocking from your own device is turned off for this store');
      if (!belongs(req.user, restaurantId)) return fail(res, 403, 'FORBIDDEN', 'Only staff of this store can clock in');
      target = await findStoreStaff(restaurantId, { id: req.user.id });
    } else {
      if (!store.settings.allow_pos_pin_clock) return fail(res, 403, 'METHOD_DISABLED', 'Time clock on the store tablet is turned off');
      if (!isClockSession(req.user, restaurantId)) return fail(res, 403, 'FORBIDDEN', 'The time clock needs a POS session');
      if (!/^\d{4}$/.test(String(pin_code || ''))) return fail(res, 400, 'INVALID_PIN', 'Invalid PIN');
      // 태블릿 PIN 후보 — 이 매장 소속 + 오늘(어제) 이 매장으로 지원 온 직원(근무지원 §3-4)
      const picked = await pickPinTarget(res, restaurantId, store, String(pin_code), req.body?.user_id);
      if (!picked) return undefined;
      target = picked;
    }
    if (!target || !isActiveUser(target)) return fail(res, 403, 'FORBIDDEN', 'This account is not active');

    // 기록의 주인 = 집 매장(직원 소속) · 근무지 = 일한 매장(null = 집 매장) — 근무지원 §3-4
    const homeId = Number(target.restaurant_id);
    const homeStore = homeId === restaurantId ? store : await loadStore(homeId);
    const now = new Date();
    // Time Clock «Forgot to clock?»(2026-12-28 · .claude/fable-design-20261228-clock-missed.md §2-3b) — 지금 찍으면서 «실제는 이 시각» 요청을 같이 보냄.
    // 쓰기 전에 검사한다 — 틀리면 아무것도 안 찍는다. 말한 시각은 관리자가 승인해야 기록이 된다.
    const claimed = req.body?.claim != null ? await checkClaim(req.body.claim, { method, action, target, homeStore, now }) : null;
    let placeId = null;
    let openRec = null;
    if (method === 'pos_pin') {
      placeId = homeId === restaurantId ? null : restaurantId;
    } else if (action === 'in') {
      try {
        const map = await loadTodayShifts(homeId, [target.id], homeStore, now);
        placeId = resolvePlace(map.get(Number(target.id)), now, graceOf(homeStore.settings));
        if (placeId && !(await isSupportStore(homeId, placeId))) {
          console.warn(`[attendance] support place ${placeId} no longer linked to home ${homeId} — clocking at home`);
          placeId = null;
        }
      } catch (e) { console.error('[attendance] resolve place:', e.message); placeId = null; }
    } else {
      openRec = await AttendanceRecord.findOne({ where: { open_user_id: target.id } });
      placeId = openRec?.work_restaurant_id || null;
    }

    // 네트워크 = 일하는 자리: 자기 폰은 근무지 매장 · 태블릿은 태블릿 매장(지금과 같음)
    const netStoreId = method === 'pos_pin' ? restaurantId : (placeId || homeId);
    const netStore = netStoreId === restaurantId ? store : (netStoreId === homeId ? homeStore : await loadStore(netStoreId));
    const net = await checkNetwork(req, netStore, netStoreId, admin_pin);
    if (net.error) {
      if (net.error[1] === 'NETWORK_MISMATCH' && placeId && method === 'self') {
        const pn = await placeNames([placeId]);
        return res.status(409).json({ success: false, code: 'NETWORK_MISMATCH', message: net.error[2], work_place: pn.get(placeId) || { id: placeId, name: null } });
      }
      return fail(res, ...net.error);
    }

    const ip = clientIp(req);
    const names = await placeNames([placeId, homeId]);
    const who = { id: target.id, name: target.full_name || target.username, home_store: names.get(homeId) || null };
    // 찍는 트랜잭션 안에서 부른다 — 찍기와 요청은 둘 다 되거나 둘 다 안 된다
    const requestClaim = (transaction, rec, inAt, outAt) => AC.createRequestTx(transaction, {
      homeId, user: target, store: homeStore, recordId: rec.id, inAt, outAt,
      reason: AC.FIX_REASONS[claimed.code], reasonCode: claimed.code, source: 'tablet', workPlaceId: placeId,
    });
    const claimView = (q) => {
      if (!q) return null;
      require('./attendance-corrections').notifyRequested(homeId, q, who.name, homeStore);
      return { request_id: q.id, requested_at: claimed.at };
    };

    if (action === 'in') {
      const open = await AttendanceRecord.findOne({ where: { open_user_id: target.id } });
      const flagH = AC.flagHoursOf(homeStore);
      if (open) {
        if (now - new Date(open.clock_in_at) < IDEMPOTENT_MS) {
          return res.json({ success: true, data: { record: (await recordViews([open], homeStore.tz, flagH))[0], user: who, repeated: true } });
        }
        // 오래 열린 기록(퇴근 안 찍음)은 «지금» 으로 닫지 않는다 — 놓아 주고 오늘 출근을 찍는다(§2-1 · 시각은 관리자만 넣음)
        if (!AC.isStaleOpen(open, homeStore, now)) return fail(res, 409, 'ALREADY_CLOCKED_IN', 'Already clocked in');
      }
      // 근무표 판정 — 오류가 나도 출근은 막지 않는다(§1-2 ⑤)
      // 태블릿 = 실제 근무지를 안다 → 근무표의 근무지와 견줌 · 자기 폰 = 근무지가 근무표를 따라가므로 안 견줌(2026-12-26)
      let judged = { scheduled_start_at: null, scheduled_end_at: null, late_minutes: null, segment: null, plan_diff: null, planned_restaurant_id: null };
      try { judged = await judgeClockIn(homeId, target.id, homeStore, now, null, { actualPlace: method === 'pos_pin' ? placeId : undefined }); } catch (e) { console.error('[attendance] judge clock-in:', e.message); }
      let leftOpen = null;
      let claimReq = null;
      try {
        const rec = await sequelize.transaction(async (transaction) => {
          if (open) {
            const cur = await AttendanceRecord.findOne({ where: { id: open.id, open_user_id: target.id }, transaction, lock: transaction.LOCK.UPDATE });
            if (cur) {
              await cur.update({ left_open_at: now, open_user_id: null }, { transaction });
              leftOpen = { record_id: cur.id, work_date: cur.work_date, clock_in_at: cur.clock_in_at };
            }
          }
          const made = await AttendanceRecord.create({
            restaurant_id: homeId, user_id: target.id, open_user_id: target.id, work_restaurant_id: placeId,
            work_date: localDate(now, homeStore.tz), clock_in_at: now,
            clock_in_method: method, clock_in_ip: ip, clock_in_network: net.network,
            override_by: net.overrideBy || null, status: 'open',
            note: note ? String(note).slice(0, 255) : null,
            scheduled_start_at: judged.scheduled_start_at, scheduled_end_at: judged.scheduled_end_at, late_minutes: judged.late_minutes,
            plan_diff: judged.plan_diff, planned_restaurant_id: judged.planned_restaurant_id,
          }, { transaction });
          if (claimed) claimReq = await requestClaim(transaction, made, claimed.at, null);
          return made;
        });
        let reason = null;
        try { const n = await linkLateNotice(homeId, target.id, rec, judged, req.body || {}, req.user.id); reason = n?.reason_code || null; }
        catch (e) { console.error('[attendance] late notice on clock-in:', e.message); }
        const late = judged.late_minutes > 0 ? { minutes: judged.late_minutes, scheduled_start_at: judged.scheduled_start_at, reason_code: reason } : null;
        let plannedPlace = null;
        try { if (judged.planned_restaurant_id) plannedPlace = (await placeNames([judged.planned_restaurant_id])).get(Number(judged.planned_restaurant_id)) || null; }
        catch (e) { console.error('[attendance] planned place name:', e.message); }
        const diff = isPlanDiff(judged.plan_diff) ? { kind: judged.plan_diff, planned_place: plannedPlace } : null;
        return res.status(201).json({ success: true, data: { record: recordView(rec, homeStore.tz, names, flagH), user: who, late, diff, left_open: leftOpen, claim: claimView(claimReq), hours: await payrollHints(homeId, target.id, homeStore) } });
      } catch (e) {
        // 동시에 두 번 눌러 UNIQUE(open_user_id) 에 걸림 = 이미 출근
        if (e.name === 'SequelizeUniqueConstraintError') return fail(res, 409, 'ALREADY_CLOCKED_IN', 'Already clocked in');
        throw e;
      }
    }

    // out
    const result = await sequelize.transaction(async (transaction) => {
      const open = await AttendanceRecord.findOne({ where: { open_user_id: target.id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!open) {
        const last = await AttendanceRecord.findOne({
          where: { user_id: target.id, clock_out_at: { [Op.ne]: null } }, order: [['clock_out_at', 'DESC']], transaction,
        });
        if (last && now - new Date(last.clock_out_at) < IDEMPOTENT_MS) return { record: last, repeated: true };
        return null;
      }
      // 오래 열린 기록을 지금으로 닫으면 하루가 통째로 근무가 된다(12-13 24h 사례) — 정말 긴 근무라고 확인할 때만(§2-1)
      if (AC.isStaleOpen(open, homeStore, now) && req.body?.confirm_long !== true) return { stale: open };
      await open.update({
        clock_out_at: now, open_user_id: null, clock_out_method: method, clock_out_ip: ip,
        clock_out_network: net.network,
        override_by: open.override_by || net.overrideBy || null,
        status: open.status === 'corrected' ? 'corrected' : 'closed',
      }, { transaction });
      const request = claimed ? await requestClaim(transaction, open, new Date(open.clock_in_at), claimed.at) : null;
      return { record: open, request };
    });
    if (!result) return fail(res, 404, 'NO_OPEN_SESSION', 'Not clocked in');
    if (result.stale) {
      return res.status(409).json({ success: false, code: 'STALE_OPEN', message: 'This shift was never clocked out', data: { record_id: result.stale.id, work_date: result.stale.work_date, clock_in_at: result.stale.clock_in_at } });
    }
    return res.json({ success: true, data: { record: (await recordViews([result.record], homeStore.tz, AC.flagHoursOf(homeStore), graceOf(homeStore.settings)))[0], user: who, repeated: !!result.repeated, claim: claimView(result.request), hours: await payrollHints(homeId, target.id, homeStore) } });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'clock');
  }
});

/**
 * Time Clock 에서 직원이 볼 «고칠 것» — 퇴근 안 찍은 기록(대기 요청 없는 것 · 최신 3) · 대기 수 · 최근 3일 반려 1개.
 * openView 에 pending_request 도 붙인다. 실패해도 PIN 확인은 그대로 나간다.
 */
async function fixSummary(userId, store, open, openView) {
  const out = { unclosed: [], pending: 0, rejected: null };
  try {
    if (openView) openView.pending_request = (await AC.attachPendingRequests([openView]))[0].pending_request;
    const since = new Date(Date.now() - 3 * 24 * AC.HOUR_MS);
    const [rows, waiting, rej] = await Promise.all([
      AttendanceRecord.findAll({ where: { user_id: userId, clock_out_at: null }, order: [['clock_in_at', 'DESC']], limit: 20 }),
      AttendanceCorrectionRequest.findAll({ where: { user_id: userId, status: 'pending' }, attributes: ['record_id'] }),
      AttendanceCorrectionRequest.findOne({ where: { user_id: userId, status: 'rejected', decided_at: { [Op.gte]: since } }, order: [['decided_at', 'DESC'], ['id', 'DESC']] }),
    ]);
    const asked = new Set(waiting.map(q => Number(q.record_id)));
    const workingId = open && !AC.isStaleOpen(open, store) ? open.id : null;
    out.unclosed = rows.filter(r => r.id !== workingId && !asked.has(Number(r.id))).slice(0, 3)
      .map(r => ({ id: r.id, work_date: r.work_date, clock_in_at: r.clock_in_at, scheduled_end_at: r.scheduled_end_at || null }));
    out.pending = waiting.length;
    if (rej) out.rejected = { work_date: rej.work_date, note: rej.decision_note };
  } catch (e) { console.error('[attendance] pin-lookup fix:', e.message); }
  return out;
}

/** 공용 태블릿: PIN 으로 직원 이름·지금 상태만 확인(찍지 않음) */
router.post('/pin-lookup', ...common, pinLimiter, async (req, res) => {
  const restaurantId = rid(req);
  try {
    if (!isClockSession(req.user, restaurantId)) return fail(res, 403, 'FORBIDDEN', 'The time clock needs a POS session');
    const pin = String(req.body?.pin_code || '');
    if (!/^\d{4}$/.test(pin)) return fail(res, 400, 'INVALID_PIN', 'Invalid PIN');
    const store = await loadStore(restaurantId);
    const target = await pickPinTarget(res, restaurantId, store, pin, req.body?.user_id);
    if (!target) return undefined;
    const homeId = Number(target.restaurant_id);
    const homeStore = homeId === restaurantId ? store : await loadStore(homeId);
    const open = await AttendanceRecord.findOne({ where: { open_user_id: target.id } });
    let sf = { shift: null, late_notice: null };
    try { sf = await shiftFor(homeId, target.id, homeStore, { actualPlace: homeId === restaurantId ? null : restaurantId }); } catch (e) { console.error('[attendance] pin-lookup shift:', e.message); }
    const names = await placeNames([homeId, restaurantId]);
    const openView = open ? (await recordViews([open], homeStore.tz, AC.flagHoursOf(homeStore), graceOf(homeStore.settings)))[0] : null;
    const fix = await fixSummary(target.id, homeStore, open, openView);
    return res.json({ success: true, data: {
      user: { id: target.id, name: target.full_name || target.username, home_store: names.get(homeId) || null },
      // 이 태블릿에서 찍으면 기록되는 근무지(집 매장 태블릿 = null)
      work_place: homeId === restaurantId ? null : (names.get(restaurantId) || null),
      open: openView,
      shift: sf.shift, late_notice: sf.late_notice, fix,
    } });
  } catch (e) {
    return serverError(res, e, 'pin-lookup');
  }
});

// ───────────────────────── 내 기록 ─────────────────────────

router.get('/me/status', ...common, requireOwnStaff, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const open = await AttendanceRecord.findOne({ where: { open_user_id: req.user.id } });
    let sf = { shift: null, late_notice: null };
    try { sf = await shiftFor(rid(req), req.user.id, store); } catch (e) { console.error('[attendance] me/status shift:', e.message); }
    // 오늘 근무지(근무지원 §3-6) — 열린 기록의 근무지 > 다음 구간 > 오늘. 네트워크 안내도 그 매장 기준.
    let placeId = open ? (open.work_restaurant_id || null) : (sf.shift?.next?.place_id || sf.shift?.place_id || null);
    if (placeId && !open && !(await isSupportStore(rid(req), placeId))) placeId = null;
    const netStore = placeId ? await loadStore(placeId) : store;
    // 찍기 전에 «지금 매장 네트워크인지» 를 화면에 미리 보여 준다(2026-10-23 Irene «어떻게 하라는지 헷갈려»). 검사 끔 = null.
    const onStoreNetwork = netStore.settings.network_restriction
      ? !!(await findMatchingNetwork(placeId || rid(req), clientIp(req)))
      : null;
    const names = await placeNames([placeId, open?.work_restaurant_id]);
    return res.json({ success: true, data: {
      open: open ? recordView(open, store.tz, names, AC.flagHoursOf(store)) : null,
      shift: sf.shift, late_notice: sf.late_notice,
      work_place: placeId ? (names.get(placeId) || null) : null,
      on_store_network: onStoreNetwork,
      hours: await payrollHints(rid(req), req.user.id, store),
      settings: {
        network_restriction: netStore.settings.network_restriction,
        allow_self_clock: store.settings.allow_self_clock,
        allow_pos_pin_clock: store.settings.allow_pos_pin_clock,
      },
      time_zone: store.tz,
    } });
  } catch (e) { return serverError(res, e, 'me/status'); }
});

router.get(['/me', '/me/today'], ...common, requireOwnStaff, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const today = req.path.endsWith('/today');
    const { from, to } = today ? { from: localDate(new Date(), store.tz), to: localDate(new Date(), store.tz) } : dateRange(req.query, store.tz);
    const rows = await AttendanceRecord.findAll({
      where: { restaurant_id: rid(req), user_id: req.user.id, work_date: { [Op.between]: [from, to] } },
      order: [['clock_in_at', 'DESC']],
    });
    const list = await AC.attachPendingRequests(await attachLateNotices(await recordViews(rows, store.tz, AC.flagHoursOf(store), graceOf(store.settings))));
    return res.json({ success: true, data: { from, to, records: list, total_minutes: list.reduce((s, r) => s + (r.is_open ? 0 : r.minutes), 0) } });
  } catch (e) { return serverError(res, e, 'me'); }
});

// ───────────────────────── 관리: 기록 ─────────────────────────

/**
 * 오늘 이 매장으로 지원 온 직원(근무지원 §3-6 · B 매장 관리자 읽기만).
 * 어제·오늘 work_restaurant_id = 이 매장 인 이 날만 바꾸기 줄의 직원 → 집 매장 근무표로 오늘 구간을 만들고
 * 이 매장 구간만으로 상태를 센다 + 이 매장에서 열린 지원 기록.
 */
async function liveSupportIn(restaurantId, store, today) {
  const yesterday = W.addDays(today, -1);
  const [ovs, opens, weekly] = await Promise.all([
    StaffShiftOverride.findAll({ where: { work_restaurant_id: restaurantId, date: [yesterday, today], is_off: false }, attributes: ['user_id', 'restaurant_id'] }),
    // 자리 잡은(열린) 기록만 — 놓아 준 기록(left_open_at)은 지원 매장에 «Working» 으로 남지 않게(§2-1)
    AttendanceRecord.findAll({ where: { work_restaurant_id: restaurantId, open_user_id: { [Op.ne]: null }, restaurant_id: { [Op.ne]: restaurantId } } }),
    weeklyGuests(restaurantId, yesterday, today), // 주간 근무지로 오는 날(2026-12-19 수정 B)
  ]);
  const byHome = new Map();
  for (const r of [...ovs, ...opens, ...weekly]) {
    const h = Number(r.restaurant_id);
    if (h === restaurantId) continue;
    if (!byHome.has(h)) byHome.set(h, new Set());
    byHome.get(h).add(Number(r.user_id));
  }
  if (!byHome.size) return [];
  const homes = await placeNames([...byHome.keys()]);
  const out = [];
  for (const [homeId, idSet] of byHome) {
    const users = (await User.findAll({ where: { id: [...idSet], restaurant_id: homeId, role: STAFF_ROLES }, attributes: ['id', 'full_name', 'username', 'is_active'] })).filter(isActiveUser);
    if (!users.length) continue;
    const homeStore = await loadStore(homeId);
    const map = await loadTodayShifts(homeId, users.map(u => u.id), homeStore, new Date());
    for (const u of users) {
      const x = map.get(u.id);
      const instants = (x?.instants || []).filter(i => Number(i.place_id) === restaurantId);
      const openRec = opens.find(o => o.user_id === u.id) || null;
      const st = W.liveState({ instants, matchedStarts: x?.matchedStarts || new Set(), now: new Date(), graceMin: graceOf(homeStore.settings), hasOpen: !!openRec });
      out.push({
        user_id: u.id, name: u.full_name || u.username, home_store: homes.get(homeId) || null,
        segments: instants.map(i => ({ start: i.start, end: i.end, start_at: i.start_at, end_at: i.end_at })),
        state: instants.length || openRec ? st.state : 'no_time', late_by: st.late_by,
        open: openRec ? { id: openRec.id, clock_in_at: openRec.clock_in_at } : null,
      });
    }
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

router.get('/live', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const rows = await AttendanceRecord.findAll({
      where: { restaurant_id: rid(req), clock_out_at: null },
      include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
      order: [['clock_in_at', 'ASC']],
    });
    const now = new Date();
    const list = (await attachLateNotices(await recordViews(rows, store.tz, AC.flagHoursOf(store)))).map(r => ({ ...r, overdue: AC.isStaleOpen(r, store, now) }));
    // 오늘 휴가자(승인된 것)
    const today = localDate(new Date(), store.tz);
    const onLeave = await LeaveRequest.findAll({
      where: { restaurant_id: rid(req), status: 'approved', start_date: { [Op.lte]: today }, end_date: { [Op.gte]: today } },
      include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }, { model: LeaveType, as: 'leaveType', attributes: ['id', 'name', 'color'] }],
    });
    const pendingLeave = await LeaveRequest.count({ where: { restaurant_id: rid(req), status: 'pending' } });
    const pendingCorrections = await AttendanceCorrectionRequest.count({ where: { restaurant_id: rid(req), status: 'pending' } });
    // 오늘 이미 퇴근한 사람 — 없으면 «퇴근 찍은 사람» 이 화면에서 통째로 사라진다(2026-12-23 · expected 의 'done' 은 화면에 안 나옴).
    // 한 사람 한 줄(마지막 기록) · 다시 출근해 열린 기록이 있으면 «Working now» 에만. left_early_minutes = 그 구간 끝보다 일찍 나간 분(여유 분 안이면 0 · 근무표 없으면 null)
    let finished = [];
    try {
      const closed = await AttendanceRecord.findAll({
        where: { restaurant_id: rid(req), work_date: today, clock_out_at: { [Op.ne]: null } },
        include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
        order: [['clock_out_at', 'DESC']],
      });
      const seen = new Set(list.filter(r => !r.overdue).map(r => r.user_id));
      const last = closed.filter(r => !seen.has(r.user_id) && seen.add(r.user_id));
      // left_early_minutes 는 recordView 한 곳이 센다(2026-12-26 — 식을 거기로 옮김)
      finished = await attachLateNotices(await recordViews(last, store.tz, AC.flagHoursOf(store), graceOf(store.settings)));
    } catch (e) { console.error('[attendance] live finished:', e.message); }
    // 근무표 기준 오늘 나올 사람(§3-3 /live.expected) — 근무 구간이 있는 직원만
    let expected = []; let scheduleInUse = false;
    try {
      const staff = (await User.findAll({ where: { restaurant_id: rid(req), role: STAFF_ROLES }, attributes: ['id', 'full_name', 'username', 'is_active'], order: [['full_name', 'ASC']] })).filter(isActiveUser);
      const map = await loadTodayShifts(rid(req), staff.map(u => u.id), store, new Date());
      const profiles = await StaffWorkProfile.findAll({ where: { restaurant_id: rid(req) }, attributes: ['user_id', 'shift_times'] });
      scheduleInUse = profiles.some(p => Object.keys(p.shift_times || {}).length) || [...map.values()].some(u => u.instants.length);
      const notices = await AttendanceLateNotice.findAll({ where: { restaurant_id: rid(req), work_date: [today, W.addDays(today, -1)], record_id: null } });
      const grace = graceOf(store.settings);
      // 오늘 근무표와 다른 매장에서 찍은 사람(2026-12-26) — «안 왔음» 으로 보이지 않게 화면이 뺀다
      const moved = new Set((await AttendanceRecord.findAll({ where: { restaurant_id: rid(req), work_date: today, plan_diff: 'place' }, attributes: ['user_id'] })).map(r => Number(r.user_id)));
      for (const u of staff) {
        const x = map.get(u.id);
        if (!x || !x.instants.length) continue;
        const st = W.liveState({ instants: x.instants, matchedStarts: x.matchedStarts, now: new Date(), graceMin: grace, hasOpen: x.hasOpen });
        const n = st.segment ? notices.find(k => k.user_id === u.id && k.work_date === st.segment.date && k.shift_start === st.segment.start) : null;
        expected.push({
          user_id: u.id, name: u.full_name || u.username,
          segments: x.instants.map(i => ({ start: i.start, end: i.end, start_at: i.start_at, end_at: i.end_at })),
          state: st.state, late_by: st.late_by,
          segment: st.segment ? { start: st.segment.start, end: st.segment.end, start_at: st.segment.start_at } : null,
          place_id: (st.segment && st.segment.place_id) || x.place_id || null,
          flex: !!x.flex, has_place_diff: moved.has(Number(u.id)),
          notice: n ? { expected_at: n.expected_at, reason_code: n.reason_code, reason_text: n.reason_text } : null,
        });
      }
    } catch (e) { console.error('[attendance] live expected:', e.message); }
    let supportIn = [];
    try { supportIn = await liveSupportIn(rid(req), store, today); } catch (e) { console.error('[attendance] live support_in:', e.message); }
    try {
      const pn = await placeNames(expected.map(x => x.place_id));
      expected = expected.map(x => ({ ...x, place: x.place_id ? (pn.get(x.place_id) || null) : null }));
    } catch (e) { console.error('[attendance] live places:', e.message); }
    return res.json({ success: true, data: {
      today, working: list.filter(r => !r.overdue), overdue: list.filter(r => r.overdue), finished,
      expected, schedule_in_use: scheduleInUse, grace: graceOf(store.settings),
      support_in: supportIn,
      on_leave: onLeave.map(l => ({ id: l.id, user_id: l.user_id, user_name: l.user?.full_name || l.user?.username, type: l.leaveType?.name, color: l.leaveType?.color, half_day: l.half_day })),
      pending_leave: pendingLeave,
      pending_corrections: pendingCorrections,
    } });
  } catch (e) { return serverError(res, e, 'live'); }
});

router.get('/records', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const { from, to } = dateRange(req.query, store.tz);
    // scope=support_in = 다른 매장에서 지원 와서 이 매장에서 일한 기록(읽기만 · 고치기는 집 매장 · 근무지원 §3-6)
    const supportIn = req.query.scope === 'support_in';
    const where = supportIn
      ? { work_restaurant_id: rid(req), restaurant_id: { [Op.ne]: rid(req) }, work_date: { [Op.between]: [from, to] } }
      : { restaurant_id: rid(req), work_date: { [Op.between]: [from, to] } };
    if (req.query.user_id) where.user_id = Number(req.query.user_id);
    if (req.query.status === 'open') where.clock_out_at = null;
    else if (['closed', 'corrected'].includes(req.query.status)) where.status = req.query.status;
    if (req.query.late === '1') where.late_minutes = { [Op.gt]: 0 };
    if (req.query.diff === '1') where.plan_diff = W.PLAN_DIFFS;
    const rows = await AttendanceRecord.findAll({
      where, include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
      order: [['clock_in_at', 'DESC']], limit: 2000,
    });
    let views = await recordViews(rows, store.tz, AC.flagHoursOf(store), graceOf(store.settings));
    if (supportIn) {
      const homes = await placeNames(rows.map(r => r.restaurant_id));
      views = views.map((v, i) => ({ ...v, foreign: true, home_store: homes.get(Number(rows[i].restaurant_id)) || null }));
    }
    return res.json({ success: true, data: { from, to, scope: supportIn ? 'support_in' : 'home', records: await AC.attachPendingRequests(await attachLateNotices(views)) } });
  } catch (e) { return serverError(res, e, 'records'); }
});

/** 월별 직원 근무시간 합 — 근무시간은 저장하지 않고 기록에서 계산(급여 단계 대비 §9) */
router.get('/summary', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : localDate(new Date(), store.tz).slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const from = `${month}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const rows = await AttendanceRecord.findAll({
      where: { restaurant_id: rid(req), work_date: { [Op.between]: [from, to] } },
      include: [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }],
    });
    const flagMs = Number(store.settings.open_session_flag_hours || 16) * 3600 * 1000;
    const by = new Map();
    for (const r of rows) {
      const k = r.user_id;
      if (!by.has(k)) by.set(k, { user_id: k, user_name: r.user?.full_name || r.user?.username, minutes: 0, support_minutes: 0, days: new Set(), records: 0, open: 0, overdue: 0, late_count: 0, late_minutes: 0, diff_count: 0 });
      const s = by.get(k);
      s.records++; s.days.add(r.work_date);
      if (r.late_minutes > 0) { s.late_count++; s.late_minutes += Number(r.late_minutes); }
      if (isPlanDiff(r.plan_diff)) s.diff_count++;
      if (r.clock_out_at) {
        const mins = minutesBetween(r.clock_in_at, r.clock_out_at);
        s.minutes += mins;
        if (r.work_restaurant_id) s.support_minutes += mins; // 다른 매장에서 일한 분(근무지원)
      }
      else { s.open++; if (Date.now() - new Date(r.clock_in_at).getTime() > flagMs) s.overdue++; }
    }
    const list = [...by.values()].map(s => ({ ...s, days: s.days.size })).sort((a, b) => String(a.user_name).localeCompare(String(b.user_name)));
    return res.json({ success: true, data: { month, from, to, staff: list } });
  } catch (e) { return serverError(res, e, 'summary'); }
});

// parseInstant 는 utils/attendanceCorrection 한 곳

/** 공용 함수 오류(err status/code) → 응답. 그 밖은 throw */
function failFrom(res, e) {
  if (e && e.status && e.code) return fail(res, e.status, e.code, e.message);
  throw e;
}

/** 기록 고치기 — 사유 필수, 원래 값은 처음 고칠 때 한 번만 보존. 지우기 API 는 없다. 고치는 길은 AC.applyCorrection 하나. */
router.patch('/records/:id', ...admin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return fail(res, 400, 'REASON_REQUIRED', 'A reason is required to correct a record');
    const rec = await AttendanceRecord.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!rec) return fail(res, 404, 'NOT_FOUND', 'Record not found');
    // 직원이 고쳐 달라고 한 기록 — 요청을 승인/반려하는 길로만(길 하나 · §2-2)
    if (await AttendanceCorrectionRequest.count({ where: { record_id: rec.id, status: 'pending' } })) {
      return fail(res, 409, 'PENDING_REQUEST', 'This record has a fix request waiting — approve or reject it first');
    }
    const store = await loadStore(rid(req));
    const inAt = 'clock_in_at' in (req.body || {}) ? parseInstant(req.body.clock_in_at) : rec.clock_in_at;
    const outAt = 'clock_out_at' in (req.body || {}) ? parseInstant(req.body.clock_out_at) : rec.clock_out_at;
    try { await AC.applyCorrection(rec, { inAt, outAt, reason, byUserId: req.user.id, store }); }
    catch (e) { return failFrom(res, e); }
    return res.json({ success: true, data: { ...(await recordViews([rec], store.tz, AC.flagHoursOf(store), graceOf(store.settings)))[0], payroll_finalized: await payrollFinalizedFor(rid(req), rec.work_date) } });
  } catch (e) { return serverError(res, e, 'records patch'); }
});

/** 수동 추가(찍는 걸 잊은 날) — 만드는 길은 AC.createManualRecord 하나 · 퇴근을 비우면 «지금 일하는 중»(2026-12-28) */
router.post('/records', ...admin, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return fail(res, 400, 'REASON_REQUIRED', 'A reason is required');
    const target = await findStoreStaff(restaurantId, { id: Number(req.body?.user_id) || 0 });
    if (!target) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const inAt = parseInstant(req.body.clock_in_at);
    const outAt = parseInstant(req.body.clock_out_at);
    // 근무지(선택) — 지원 매장일 때만(근무지원 §3-6)
    let placeId = null;
    const wr = req.body?.work_restaurant_id;
    if (wr != null && wr !== '' && Number(wr) !== restaurantId) {
      if (!(await isSupportStore(restaurantId, wr))) return fail(res, 400, 'NOT_SUPPORT_STORE', 'That store is not linked to this store (same brand or owner)');
      placeId = Number(wr);
    }
    const store = await loadStore(restaurantId);
    let rec;
    try { rec = await AC.createManualRecord({ restaurantId, target, inAt, outAt, placeId, reason, byUserId: req.user.id, store, ip: clientIp(req), allowOpen: true }); }
    catch (e) { return failFrom(res, e); }
    return res.status(201).json({ success: true, data: { ...(await recordViews([rec], store.tz, AC.flagHoursOf(store), graceOf(store.settings)))[0], payroll_finalized: await payrollFinalizedFor(restaurantId, rec.work_date) } });
  } catch (e) { return serverError(res, e, 'records post'); }
});

// ───────────────────────── 관리: 설정·네트워크 ─────────────────────────

const SETTING_BOOLS = ['network_restriction', 'allow_self_clock', 'allow_pos_pin_clock', 'pin_override_registers_network', 'allow_linked_store_clock'];

router.get('/settings', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    return res.json({ success: true, data: { ...store.settings, time_zone: store.tz, current_ip: networkKey(clientIp(req)) } });
  } catch (e) { return serverError(res, e, 'settings get'); }
});

/**
 * 설정 저장 — operation_settings 의 attendance 칸만 바꾼다. DB 원문을 행 잠금으로 읽고 그 칸만 바꿔 통째로 쓴다
 * (부분 저장이 다른 칸을 지우는 사고 [[reference_partial_save_overwrites_unsent]] 방지 · 다른 키는 바이트 그대로).
 * 설정 화면 저장이 이 칸을 지우지 않게 settingsGuard 허용 키에 'attendance' 를 넣었다.
 */
router.put('/settings', ...admin, async (req, res) => {
  try {
    const body = req.body || {};
    const next = {};
    for (const k of SETTING_BOOLS) if (k in body) {
      if (typeof body[k] !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', `${k} must be true/false`);
      next[k] = body[k];
    }
    if ('open_session_flag_hours' in body) {
      const h = Number(body.open_session_flag_hours);
      if (!Number.isInteger(h) || h < 4 || h > 48) return fail(res, 400, 'VALIDATION_ERROR', 'open_session_flag_hours must be 4–48');
      next.open_session_flag_hours = h;
    }
    if ('late_grace_minutes' in body) {
      const g = Number(body.late_grace_minutes);
      if (!Number.isInteger(g) || g < 0 || g > 60) return fail(res, 400, 'VALIDATION_ERROR', 'late_grace_minutes must be 0–60');
      next.late_grace_minutes = g;
    }
    if ('roster_diff_minutes' in body) {
      const n = Number(body.roster_diff_minutes);
      if (!Number.isInteger(n) || n < 30 || n > 600) return fail(res, 400, 'VALIDATION_ERROR', 'roster_diff_minutes must be 30–600');
      next.roster_diff_minutes = n;
    }
    // 근무표 보드 «Shift rules» 세 키(fable-design-20261129-roster-board §2-1) — 검사는 utils/rosterRules 한 곳
    {
      for (const [k, fn] of [['shift_presets', RR.cleanPresets], ['meal_breaks', RR.cleanBreaks], ['roster_notes', RR.cleanNotes]]) {
        if (!(k in body)) continue;
        const c = fn(body[k]);
        if (c.error) return fail(res, 400, c.error.code, c.error.message);
        next[k] = c.value;
      }
    }
    const saved = await sequelize.transaction(async (transaction) => {
      const [[row]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id FOR UPDATE', { replacements: { id: rid(req) }, transaction });
      if (!row) return null;
      let os = {};
      if (row.operation_settings) {
        try { os = JSON.parse(row.operation_settings) || {}; } catch { throw new Error('operation_settings parse error — refusing to overwrite'); }
      }
      const merged = { ...readSettings(os), ...next };
      // 켜기 전에 등록 네트워크가 하나는 있어야 한다 — 없으면 아무도 못 찍는다
      if (merged.network_restriction && !readSettings(os).network_restriction) {
        const n = await AttendanceNetwork.count({ where: { restaurant_id: rid(req), is_active: true }, transaction });
        if (!n) { const err = new Error('NO_NETWORK'); err.code = 'NO_NETWORK'; throw err; }
      }
      os.attendance = merged;
      await sequelize.query('UPDATE restaurants SET operation_settings = :v WHERE id = :id', { replacements: { v: JSON.stringify(os), id: rid(req) }, transaction });
      return merged;
    });
    if (!saved) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    return res.json({ success: true, data: saved });
  } catch (e) {
    if (e.code === 'NO_NETWORK') return fail(res, 400, 'NO_NETWORK', 'Register the store network first');
    return serverError(res, e, 'settings put');
  }
});

router.get('/networks', ...admin, async (req, res) => {
  try {
    const rows = await AttendanceNetwork.findAll({ where: { restaurant_id: rid(req) }, order: [['is_active', 'DESC'], ['id', 'ASC']] });
    const current = networkKey(clientIp(req));
    return res.json({ success: true, data: { current_ip: current, networks: rows.map(r => ({ ...r.toJSON(), is_current: r.ip === current })) } });
  } catch (e) { return serverError(res, e, 'networks'); }
});

/** 지금 이 요청의 주소를 매장 네트워크로 등록 — 관리자가 매장 와이파이에서 누른다 */
router.post('/networks/register-current', ...admin, async (req, res) => {
  try {
    const ip = clientIp(req);
    if (!networkKey(ip)) return fail(res, 400, 'NO_ADDRESS', 'Could not read this device address');
    const label = req.body?.label ? String(req.body.label).slice(0, 60) : null;
    const row = await registerNetwork(rid(req), ip, { source: 'manual', label, userId: req.user.id });
    return res.status(201).json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'networks register'); }
});

router.patch('/networks/:id', ...admin, async (req, res) => {
  try {
    const row = await AttendanceNetwork.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!row) return fail(res, 404, 'NOT_FOUND', 'Network not found');
    const patch = {};
    if ('label' in (req.body || {})) patch.label = req.body.label ? String(req.body.label).slice(0, 60) : null;
    if ('is_active' in (req.body || {})) patch.is_active = !!req.body.is_active;
    await row.update(patch);
    return res.json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'networks patch'); }
});

router.delete('/networks/:id', ...admin, async (req, res) => {
  try {
    const n = await AttendanceNetwork.destroy({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!n) return fail(res, 404, 'NOT_FOUND', 'Network not found');
    return res.json({ success: true, data: { deleted: n } });
  } catch (e) { return serverError(res, e, 'networks delete'); }
});

// ───────────────────────── 관리: 직원 근무 기본 ─────────────────────────

/** 이 매장 직원 목록 + 쉬는 요일 (PIN 원문은 내보내지 않는다 — 있음/없음만) */
router.get('/profiles', ...admin, async (req, res) => {
  try {
    const staff = await User.findAll({
      where: { restaurant_id: rid(req), role: STAFF_ROLES },
      attributes: ['id', 'full_name', 'username', 'role', 'pin_code', 'is_active'], order: [['full_name', 'ASC']],
    });
    const profiles = await StaffWorkProfile.findAll({ where: { restaurant_id: rid(req) } });
    const pm = new Map(profiles.map(p => [p.user_id, p]));
    return res.json({ success: true, data: staff.filter(isActiveUser).map(u => ({
      user_id: u.id, name: u.full_name || u.username, role: u.role, has_pin: !!u.pin_code,
      rest_days: pm.get(u.id)?.rest_days || [], joined_at: pm.get(u.id)?.joined_at || null,
      shift_times: pm.get(u.id)?.shift_times || {},
    })) });
  } catch (e) { return serverError(res, e, 'profiles'); }
});

router.get('/profiles/:userId', ...admin, async (req, res) => {
  try {
    const target = await findStoreStaff(rid(req), { id: Number(req.params.userId) });
    if (!target) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const p = await StaffWorkProfile.findByPk(target.id);
    return res.json({ success: true, data: { user_id: target.id, rest_days: p?.rest_days || [], joined_at: p?.joined_at || null } });
  } catch (e) { return serverError(res, e, 'profile get'); }
});

router.put('/profiles/:userId', ...admin, async (req, res) => {
  try {
    const target = await findStoreStaff(rid(req), { id: Number(req.params.userId) });
    if (!target) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const restDays = req.body?.rest_days;
    if (restDays !== undefined && (!Array.isArray(restDays) || restDays.some(d => !Number.isInteger(d) || d < 0 || d > 6) || restDays.length > 6)) {
      return fail(res, 400, 'VALIDATION_ERROR', 'rest_days must be weekday numbers 0–6 (at most 6)');
    }
    const joined = req.body?.joined_at;
    if (joined != null && joined !== '' && !isValidDate(joined)) return fail(res, 400, 'VALIDATION_ERROR', 'joined_at must be YYYY-MM-DD');
    // 저장은 saveWeekly 한 곳 — 쉬는 요일로 바뀐 요일의 근무 시간이 같이 지워진다(근무표 설계 §2-2)
    const data = await saveWeekly(rid(req), target.id, { rest_days: restDays, joined_at: joined });
    return res.json({ success: true, data: { user_id: data.user_id, restaurant_id: data.restaurant_id, rest_days: data.rest_days, joined_at: data.joined_at, shift_times: data.shift_times } });
  } catch (e) { return serverError(res, e, 'profile put'); }
});

// ───────────────────────── 휴가 종류·잔여 ─────────────────────────

// 말레이시아 고용법 1955 최소 기준 — 매장이 처음 열 때 한 번 만든다. 관리자가 바꿀 수 있다.
const DEFAULT_LEAVE_TYPES = [
  { code: 'annual', name: 'Annual Leave', is_paid: true, default_days: 8, color: '#635BFF', sort_order: 1 },
  { code: 'sick', name: 'Sick Leave', is_paid: true, default_days: 14, color: '#10B981', sort_order: 2 },
  { code: 'unpaid', name: 'Unpaid Leave', is_paid: false, default_days: null, color: '#9CA3AF', sort_order: 3 },
  { code: 'emergency', name: 'Emergency Leave', is_paid: true, default_days: null, color: '#F59E0B', sort_order: 4 },
];

async function ensureLeaveTypes(restaurantId) {
  const n = await LeaveType.count({ where: { restaurant_id: restaurantId } });
  if (n) return;
  for (const t of DEFAULT_LEAVE_TYPES) {
    await LeaveType.findOrCreate({ where: { restaurant_id: restaurantId, code: t.code }, defaults: { ...t, restaurant_id: restaurantId } });
  }
}

router.get('/leave/types', ...common, async (req, res) => {
  try {
    await ensureLeaveTypes(rid(req));
    const where = { restaurant_id: rid(req) };
    if (!isAdmin(req.user)) where.is_active = true;
    const rows = await LeaveType.findAll({ where, order: [['sort_order', 'ASC'], ['id', 'ASC']] });
    return res.json({ success: true, data: rows });
  } catch (e) { return serverError(res, e, 'leave types'); }
});

function leaveTypeFields(body, partial) {
  const out = {};
  if (!partial || 'name' in body) {
    const name = String(body.name || '').trim();
    if (!name) return { error: 'name is required' };
    out.name = name.slice(0, 60);
  }
  if ('is_paid' in body) out.is_paid = !!body.is_paid;
  if ('default_days' in body) {
    if (body.default_days === null || body.default_days === '') out.default_days = null;
    else {
      const d = Number(body.default_days);
      if (!Number.isFinite(d) || d < 0 || d > 366 || Math.round(d * 2) !== d * 2) return { error: 'default_days must be 0–366 in steps of 0.5' };
      out.default_days = d;
    }
  }
  if ('requires_approval' in body) out.requires_approval = !!body.requires_approval;
  if ('color' in body) out.color = /^#[0-9A-Fa-f]{6}$/.test(body.color || '') ? body.color : null;
  if ('is_active' in body) out.is_active = !!body.is_active;
  if ('sort_order' in body) out.sort_order = Number(body.sort_order) || 0;
  return { data: out };
}

router.post('/leave/types', ...admin, async (req, res) => {
  try {
    const f = leaveTypeFields(req.body || {}, false);
    if (f.error) return fail(res, 400, 'VALIDATION_ERROR', f.error);
    const code = String(req.body.code || f.data.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || `type_${Date.now()}`;
    const exists = await LeaveType.findOne({ where: { restaurant_id: rid(req), code } });
    if (exists) return fail(res, 409, 'DUPLICATE', 'A leave type with this code already exists');
    const row = await LeaveType.create({ ...f.data, restaurant_id: rid(req), code });
    return res.status(201).json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'leave type create'); }
});

router.patch('/leave/types/:id', ...admin, async (req, res) => {
  try {
    const row = await LeaveType.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!row) return fail(res, 404, 'NOT_FOUND', 'Leave type not found');
    const f = leaveTypeFields(req.body || {}, true);
    if (f.error) return fail(res, 400, 'VALIDATION_ERROR', f.error);
    await row.update(f.data);
    return res.json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'leave type patch'); }
});

/** 쓰인 적 있는 종류는 지우지 않고 끈다(기록이 그 종류를 가리킴) */
router.delete('/leave/types/:id', ...admin, async (req, res) => {
  try {
    const row = await LeaveType.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!row) return fail(res, 404, 'NOT_FOUND', 'Leave type not found');
    const used = await LeaveRequest.count({ where: { leave_type_id: row.id } });
    if (used) { await row.update({ is_active: false }); return res.json({ success: true, data: { deactivated: true } }); }
    await LeaveEntitlement.destroy({ where: { leave_type_id: row.id, restaurant_id: rid(req) } });
    await row.destroy();
    return res.json({ success: true, data: { deleted: true } });
  } catch (e) { return serverError(res, e, 'leave type delete'); }
});

/**
 * 잔여일 — 일수 = 직원별 연간 일수(leave_entitlements) → 없으면 종류 기본 일수 → 그것도 없으면 «추적 안 함»(null).
 * 사용 = 그 해(시작일 기준) 승인된 신청 일수 합, 대기 = 대기 중 신청 일수 합. 저장하지 않고 계산한다.
 */
async function computeBalance(restaurantId, userId, year) {
  await ensureLeaveTypes(restaurantId);
  const types = await LeaveType.findAll({ where: { restaurant_id: restaurantId }, order: [['sort_order', 'ASC'], ['id', 'ASC']] });
  const ents = await LeaveEntitlement.findAll({ where: { restaurant_id: restaurantId, user_id: userId, year } });
  const em = new Map(ents.map(e => [e.leave_type_id, Number(e.days)]));
  const reqs = await LeaveRequest.findAll({
    where: { restaurant_id: restaurantId, user_id: userId, status: ['approved', 'pending'], start_date: { [Op.between]: [`${year}-01-01`, `${year}-12-31`] } },
    attributes: ['leave_type_id', 'status', 'days'],
  });
  return types.filter(t => t.is_active || em.has(t.id) || reqs.some(r => r.leave_type_id === t.id)).map(t => {
    const used = reqs.filter(r => r.leave_type_id === t.id && r.status === 'approved').reduce((s, r) => s + Number(r.days), 0);
    const pending = reqs.filter(r => r.leave_type_id === t.id && r.status === 'pending').reduce((s, r) => s + Number(r.days), 0);
    const entitled = em.has(t.id) ? em.get(t.id) : (t.default_days == null ? null : Number(t.default_days));
    return {
      leave_type_id: t.id, name: t.name, color: t.color, is_paid: t.is_paid, is_active: t.is_active,
      entitled, entitlement_source: em.has(t.id) ? 'staff' : (entitled == null ? 'untracked' : 'type_default'),
      used, pending, remaining: entitled == null ? null : Math.round((entitled - used) * 2) / 2,
    };
  });
}

router.get('/leave/balance', ...common, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const year = Number(req.query.year) || Number(localDate(new Date(), store.tz).slice(0, 4));
    let userId = req.user.id;
    if (req.query.user_id && Number(req.query.user_id) !== req.user.id) {
      if (!isAdmin(req.user)) return fail(res, 403, 'FORBIDDEN', 'You can only see your own balance');
      userId = Number(req.query.user_id);
    }
    const target = await findStoreStaff(rid(req), { id: userId });
    if (!target) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    return res.json({ success: true, data: { user_id: userId, year, balances: await computeBalance(rid(req), userId, year) } });
  } catch (e) { return serverError(res, e, 'leave balance'); }
});

/** 직원별 연간 일수 넣기 — days 가 null/'' 이면 행을 지워 종류 기본값으로 돌아간다 */
router.put('/leave/entitlements', ...admin, async (req, res) => {
  try {
    const { user_id, leave_type_id, year, days } = req.body || {};
    const target = await findStoreStaff(rid(req), { id: Number(user_id) || 0 });
    if (!target) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const type = await LeaveType.findOne({ where: { id: Number(leave_type_id) || 0, restaurant_id: rid(req) } });
    if (!type) return fail(res, 404, 'NOT_FOUND', 'Leave type not found');
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid year');
    if (days === null || days === '' || days === undefined) {
      await LeaveEntitlement.destroy({ where: { user_id: target.id, leave_type_id: type.id, year: y } });
      return res.json({ success: true, data: { user_id: target.id, leave_type_id: type.id, year: y, days: null } });
    }
    const d = Number(days);
    if (!Number.isFinite(d) || d < 0 || d > 366 || Math.round(d * 2) !== d * 2) return fail(res, 400, 'VALIDATION_ERROR', 'days must be 0–366 in steps of 0.5');
    const [row] = await LeaveEntitlement.findOrCreate({
      where: { user_id: target.id, leave_type_id: type.id, year: y },
      defaults: { restaurant_id: rid(req), user_id: target.id, leave_type_id: type.id, year: y, days: d },
    });
    if (Number(row.days) !== d) await row.update({ days: d });
    return res.json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'leave entitlements'); }
});

// ───────────────────────── 휴가 신청·승인 ─────────────────────────

function requestView(r) {
  const j = r.toJSON ? r.toJSON() : r;
  return {
    id: j.id, user_id: j.user_id, user_name: j.user?.full_name || j.user?.username || null,
    leave_type_id: j.leave_type_id, leave_type: j.leaveType ? { id: j.leaveType.id, name: j.leaveType.name, color: j.leaveType.color, is_paid: j.leaveType.is_paid } : null,
    start_date: j.start_date, end_date: j.end_date, half_day: j.half_day, days: Number(j.days),
    reason: j.reason, status: j.status, decided_by: j.decided_by, decided_at: j.decided_at, decision_note: j.decision_note,
    cancelled_at: j.cancelled_at, created_at: j.created_at,
  };
}

const requestIncludes = [
  { model: User, as: 'user', attributes: ['id', 'full_name', 'username'] },
  { model: LeaveType, as: 'leaveType', attributes: ['id', 'name', 'color', 'is_paid'] },
];

async function holidayDates(restaurantId, from, to, transaction) {
  const rows = await StoreHoliday.findAll({ where: { restaurant_id: restaurantId, date: { [Op.between]: [from, to] } }, attributes: ['date'], transaction });
  return rows.map(h => h.date);
}

async function notifyLeaveRequested(restaurantId, request, staffName, typeName) {
  try {
    const { getRestaurantAdminIds, sendNotificationBatch } = require('../utils/notificationService');
    const { leaveRequestedEmail } = require('../utils/attendanceEmail');
    const ids = (await getRestaurantAdminIds(restaurantId)).filter(id => id !== request.user_id);
    if (!ids.length) return;
    // 2026-10-22 notification-addressee: 자격 «{매장} · 매장» + 그 매장 휴가 승인 화면(/go 경유)
    const { getUserAddressee } = require('../utils/notificationService');
    const { goLink } = require('../utils/notificationLinks');
    await sendNotificationBatch(ids, 'staff_leave', async (user) => {
      const a = await getUserAddressee(user.id, 'restaurant', restaurantId);
      return Object.assign(leaveRequestedEmail({ staffName, typeName, request, restaurantId, link: goLink(a, 'leave_requests') }, user.preferred_language || 'en'), { _addressee: a });
    });
  } catch (e) { console.error('[attendance] notifyLeaveRequested:', e.message); }
}

async function notifyLeaveDecided(restaurantId, request, typeName) {
  try {
    const { sendNotificationBatch } = require('../utils/notificationService');
    const { leaveDecidedEmail } = require('../utils/attendanceEmail');
    const { getUserAddressee } = require('../utils/notificationService');
    const { goLink } = require('../utils/notificationLinks');
    await sendNotificationBatch([request.user_id], 'staff_leave', async (user) => {
      const a = await getUserAddressee(user.id, 'restaurant', restaurantId);
      return Object.assign(leaveDecidedEmail({ typeName, request, restaurantId, link: goLink(a, 'my_attendance') }, user.preferred_language || 'en'), { _addressee: a });
    });
  } catch (e) { console.error('[attendance] notifyLeaveDecided:', e.message); }
}

router.post('/leave/requests', ...common, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const body = req.body || {};
    let userId = req.user.id;
    if (body.user_id && Number(body.user_id) !== req.user.id) {
      if (!isAdmin(req.user)) return fail(res, 403, 'FORBIDDEN', 'You can only request leave for yourself');
      userId = Number(body.user_id);
    } else if (!belongs(req.user, restaurantId)) {
      return fail(res, 403, 'FORBIDDEN', 'Only staff of this store can request leave');
    }
    const target = await findStoreStaff(restaurantId, { id: userId });
    if (!target || !isActiveUser(target)) return fail(res, 404, 'NOT_FOUND', 'Staff not found in this store');
    const type = await LeaveType.findOne({ where: { id: Number(body.leave_type_id) || 0, restaurant_id: restaurantId, is_active: true } });
    if (!type) return fail(res, 400, 'VALIDATION_ERROR', 'Choose a leave type');
    const halfDay = ['am', 'pm'].includes(body.half_day) ? body.half_day : null;
    const start = body.start_date; const end = body.end_date || body.start_date;

    const created = await sequelize.transaction(async (transaction) => {
      // 같은 직원의 신청을 순서대로 — 동시에 두 번 내도 겹침 검사가 서로를 본다
      await sequelize.query('SELECT id FROM users WHERE id = :id FOR UPDATE', { replacements: { id: target.id }, transaction });
      const profile = await StaffWorkProfile.findByPk(target.id, { transaction });
      // 근무표 «이 날만 바꾸기» 반영(2026-11-28) — 그 날만 쉼 = 빠짐 · 휴일/쉬는 요일인데 그 날만 근무 = 셈
      const dayOverrides = {};
      if (isValidDate(start) && isValidDate(end) && end >= start) {
        const ovs = await StaffShiftOverride.findAll({ where: { user_id: target.id, restaurant_id: restaurantId, date: { [Op.between]: [start, end] } }, transaction });
        for (const o of ovs) dayOverrides[o.date] = o.is_off ? 'off' : 'work';
      }
      const calc = computeLeaveDays({
        start, end, halfDay,
        holidays: isValidDate(start) && isValidDate(end) ? await holidayDates(restaurantId, start, end, transaction) : [],
        restDays: profile?.rest_days || [],
        dayOverrides,
      });
      if (calc.error) { const e = new Error(calc.error); e.code = calc.error; e.status = 400; throw e; }
      const overlap = await LeaveRequest.findOne({
        where: { user_id: target.id, status: ['pending', 'approved'], start_date: { [Op.lte]: end }, end_date: { [Op.gte]: start } },
        transaction,
      });
      if (overlap) { const e = new Error('OVERLAP'); e.code = 'OVERLAP'; e.status = 400; throw e; }
      const autoApprove = !type.requires_approval;
      return LeaveRequest.create({
        restaurant_id: restaurantId, user_id: target.id, leave_type_id: type.id,
        start_date: start, end_date: end, half_day: halfDay, days: calc.days,
        reason: body.reason ? String(body.reason).slice(0, 500) : null,
        status: autoApprove ? 'approved' : 'pending',
        decided_at: autoApprove ? new Date() : null,
        created_by: req.user.id,
      }, { transaction });
    });
    if (created.status === 'pending') notifyLeaveRequested(restaurantId, created, target.full_name || target.username, type.name);
    const full = await LeaveRequest.findByPk(created.id, { include: requestIncludes });
    return res.status(201).json({ success: true, data: requestView(full) });
  } catch (e) {
    if (e.status === 400) {
      const msg = {
        INVALID_DATE: 'Invalid date', END_BEFORE_START: 'End date is before start date',
        HALF_DAY_SINGLE_DATE_ONLY: 'Half day is only for a single date', RANGE_TOO_LONG: 'Period is too long',
        NO_WORKING_DAYS: 'No working days in this period (holidays or rest days only)',
        OVERLAP: 'There is already a leave request in this period',
      }[e.code] || e.message;
      return fail(res, 400, e.code, msg);
    }
    return serverError(res, e, 'leave request create');
  }
});

router.get('/leave/requests', ...common, async (req, res) => {
  try {
    const where = { restaurant_id: rid(req) };
    if (!isAdmin(req.user)) {
      if (req.query.user_id && Number(req.query.user_id) !== req.user.id) return fail(res, 403, 'FORBIDDEN', 'You can only see your own requests');
      where.user_id = req.user.id;
    } else if (req.query.user_id) where.user_id = Number(req.query.user_id);
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(req.query.status)) where.status = req.query.status;
    if (isValidDate(req.query.from)) where.end_date = { [Op.gte]: req.query.from };
    if (isValidDate(req.query.to)) where.start_date = { [Op.lte]: req.query.to };
    const rows = await LeaveRequest.findAll({ where, include: requestIncludes, order: [['start_date', 'DESC'], ['id', 'DESC']], limit: 500 });
    return res.json({ success: true, data: rows.map(requestView) });
  } catch (e) { return serverError(res, e, 'leave requests'); }
});

async function decide(req, res, status) {
  try {
    const note = req.body?.note ? String(req.body.note).slice(0, 500) : null;
    const updated = await sequelize.transaction(async (transaction) => {
      const r = await LeaveRequest.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) }, transaction, lock: transaction.LOCK.UPDATE });
      if (!r) return { err: [404, 'NOT_FOUND', 'Request not found'] };
      if (r.status !== 'pending') return { err: [409, 'NOT_PENDING', 'This request was already decided'] };
      await r.update({ status, decided_by: req.user.id, decided_at: new Date(), decision_note: note }, { transaction });
      return { r };
    });
    if (updated.err) return fail(res, ...updated.err);
    const full = await LeaveRequest.findByPk(updated.r.id, { include: requestIncludes });
    notifyLeaveDecided(rid(req), full, full.leaveType?.name || '');
    return res.json({ success: true, data: requestView(full) });
  } catch (e) { return serverError(res, e, `leave ${status}`); }
}

router.post('/leave/requests/:id/approve', ...admin, (req, res) => decide(req, res, 'approved'));
router.post('/leave/requests/:id/reject', ...admin, (req, res) => decide(req, res, 'rejected'));

/** 취소 — 직원: 자기 대기 중만 · 관리자: 대기 중 또는 시작 전 승인 건 */
router.post('/leave/requests/:id/cancel', ...common, async (req, res) => {
  try {
    const r = await LeaveRequest.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!r) return fail(res, 404, 'NOT_FOUND', 'Request not found');
    const store = await loadStore(rid(req));
    const today = localDate(new Date(), store.tz);
    if (isAdmin(req.user)) {
      if (!(r.status === 'pending' || (r.status === 'approved' && r.start_date > today))) {
        return fail(res, 409, 'NOT_CANCELLABLE', 'Only pending requests or approved leave that has not started can be cancelled');
      }
    } else {
      if (r.user_id !== req.user.id) return fail(res, 403, 'FORBIDDEN', 'You can only cancel your own requests');
      if (r.status !== 'pending') return fail(res, 409, 'NOT_CANCELLABLE', 'Only pending requests can be cancelled. Ask your manager.');
    }
    await r.update({ status: 'cancelled', cancelled_by: req.user.id, cancelled_at: new Date() });
    const full = await LeaveRequest.findByPk(r.id, { include: requestIncludes });
    return res.json({ success: true, data: requestView(full) });
  } catch (e) { return serverError(res, e, 'leave cancel'); }
});

// ───────────────────────── 휴일·달력 ─────────────────────────

router.get('/holidays', ...common, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const year = Number(req.query.year) || Number(localDate(new Date(), store.tz).slice(0, 4));
    const rows = await StoreHoliday.findAll({ where: { restaurant_id: rid(req), date: { [Op.between]: [`${year}-01-01`, `${year}-12-31`] } }, order: [['date', 'ASC']] });
    return res.json({ success: true, data: { year, holidays: rows, national_available: fs.existsSync(nationalFile(store.row.country, year)) } });
  } catch (e) { return serverError(res, e, 'holidays'); }
});

router.post('/holidays', ...admin, async (req, res) => {
  try {
    const { date, name, kind = 'public' } = req.body || {};
    if (!isValidDate(date)) return fail(res, 400, 'VALIDATION_ERROR', 'date must be YYYY-MM-DD');
    const n = String(name || '').trim();
    if (!n) return fail(res, 400, 'VALIDATION_ERROR', 'name is required');
    if (!['public', 'store_closed'].includes(kind)) return fail(res, 400, 'VALIDATION_ERROR', 'kind must be public or store_closed');
    const [row, created] = await StoreHoliday.findOrCreate({
      where: { restaurant_id: rid(req), date, kind },
      defaults: { restaurant_id: rid(req), date, kind, name: n.slice(0, 100), created_by: req.user.id },
    });
    if (!created) return fail(res, 409, 'DUPLICATE', 'This date is already a holiday');
    return res.status(201).json({ success: true, data: row });
  } catch (e) { return serverError(res, e, 'holiday create'); }
});

router.delete('/holidays/:id', ...admin, async (req, res) => {
  try {
    const n = await StoreHoliday.destroy({ where: { id: Number(req.params.id), restaurant_id: rid(req) } });
    if (!n) return fail(res, 404, 'NOT_FOUND', 'Holiday not found');
    return res.json({ success: true, data: { deleted: n } });
  } catch (e) { return serverError(res, e, 'holiday delete'); }
});

function nationalFile(country, year) {
  const c = /^[A-Z]{2}$/.test(String(country || '').toUpperCase()) ? String(country).toUpperCase() : 'MY';
  return path.join(__dirname, '..', 'data', 'holidays', `${c}-${Number(year)}.json`);
}

/** 국가 공휴일 한 번에 넣기 — 저장소의 정적 표(전국 공휴일만). 이미 있는 날짜는 건너뜀(멱등) */
router.post('/holidays/import-national', ...admin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const year = Number(req.body?.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid year');
    const file = nationalFile(store.row.country, year);
    if (!fs.existsSync(file)) return fail(res, 404, 'NO_HOLIDAY_DATA', `No national holiday list for ${year}`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    let added = 0;
    for (const h of data.holidays || []) {
      if (!isValidDate(h.date)) continue;
      const [, created] = await StoreHoliday.findOrCreate({
        where: { restaurant_id: rid(req), date: h.date, kind: 'public' },
        defaults: { restaurant_id: rid(req), date: h.date, kind: 'public', name: String(h.name).slice(0, 100), created_by: req.user.id },
      });
      if (created) added++;
    }
    return res.json({ success: true, data: { year, added, total: (data.holidays || []).length } });
  } catch (e) { return serverError(res, e, 'holiday import'); }
});

/** 달력 한 달 — 휴일 + 승인 휴가 + 쉬는 요일(관리자는 전체, 직원은 휴일과 자기 것) */
router.get('/calendar', ...common, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : localDate(new Date(), store.tz).slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const from = `${month}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const admin_ = isAdmin(req.user);
    const holidays = await StoreHoliday.findAll({ where: { restaurant_id: rid(req), date: { [Op.between]: [from, to] } }, order: [['date', 'ASC']] });
    const lw = { restaurant_id: rid(req), status: 'approved', start_date: { [Op.lte]: to }, end_date: { [Op.gte]: from } };
    if (!admin_) lw.user_id = req.user.id;
    const leaves = await LeaveRequest.findAll({ where: lw, include: requestIncludes, order: [['start_date', 'ASC']] });
    const pw = { restaurant_id: rid(req) };
    if (!admin_) pw.user_id = req.user.id;
    const profiles = await StaffWorkProfile.findAll({ where: pw });
    const names = new Map((await User.findAll({ where: { id: profiles.map(p => p.user_id) }, attributes: ['id', 'full_name', 'username'] })).map(u => [u.id, u.full_name || u.username]));
    return res.json({ success: true, data: {
      month, from, to, holidays,
      leaves: leaves.map(requestView),
      rest_days: profiles.filter(p => (p.rest_days || []).length).map(p => ({ user_id: p.user_id, user_name: names.get(p.user_id) || null, rest_days: p.rest_days })),
    } });
  } catch (e) { return serverError(res, e, 'calendar'); }
});

// 근무표·지각 라우트(2026-11-28) — 같은 마운트 경로, 가드는 attendance-shared 의 같은 배열
router.use(require('./attendance-schedule'));
// 직원 «고치기 요청»(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §2-2)
router.use(require('./attendance-corrections'));

module.exports = router;
module.exports._internals = { computeBalance, DEFAULT_LEAVE_TYPES };
