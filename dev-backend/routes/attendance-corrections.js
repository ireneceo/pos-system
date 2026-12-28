/**
 * routes/attendance-corrections.js — 직원 «출퇴근 기록 고치기 요청» (pending → approve / reject / cancel).
 * 같은 마운트 경로(/api/restaurants/:restaurantId/attendance) — attendance.js 끝에서 router.use 로 붙는다.
 *
 * 설계: .claude/fable-design-20261214-attendance-correction-request.md §2-2 (Fable 설계 2026-12-14 · Irene 질문 0건).
 * 가드: attendance-shared 의 common / admin 배열 그대로. 직원 요청 = requireOwnStaff + req.user.id 본인 것만.
 * Time Clock 요청(2026-12-28 · .claude/fable-design-20261228-clock-missed.md) = 태블릿 세션 + PIN — 만드는 규칙은 AC.createRequestTx 한 곳.
 * 승인 = 관리자 «Correct» 와 같은 함수(utils/attendanceCorrection.applyCorrection / createManualRecord) — 고치는 길 하나.
 */
const express = require('express');
const router = express.Router({ mergeParams: true });

const { sequelize } = require('../config/database');
const { User, AttendanceRecord, AttendanceCorrectionRequest } = require('../models');
const AC = require('../utils/attendanceCorrection');
const {
  common, admin, rid, fail, isAdmin, isActiveUser, serverError, loadStore, findStoreStaff, requireOwnStaff,
  isClockSession, pinLimiter, pickPinTarget, placeNames,
} = require('./attendance-shared');
const { isSupportStore } = require('../utils/supportStores');

const fmt = (d, tz) => (d ? new Date(d).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16) : '—');
const span = (a, b, tz) => `${fmt(a, tz)} – ${b ? fmt(b, tz).slice(11) : '—'}`;

function view(q, names) {
  const j = q.toJSON ? q.toJSON() : q;
  return {
    id: j.id, user_id: j.user_id, user_name: j.user?.full_name || j.user?.username || null,
    record_id: j.record_id, work_date: j.work_date,
    record_clock_in_at: j.record_clock_in_at, record_clock_out_at: j.record_clock_out_at,
    requested_clock_in_at: j.requested_clock_in_at, requested_clock_out_at: j.requested_clock_out_at,
    reason: j.reason, status: j.status,
    decided_at: j.decided_at, decision_note: j.decision_note,
    applied_clock_in_at: j.applied_clock_in_at, applied_clock_out_at: j.applied_clock_out_at,
    created_at: j.created_at,
    reason_code: j.reason_code || null, source: j.source || null,
    work_restaurant_id: j.work_restaurant_id || null,
    work_restaurant_name: j.work_restaurant_id ? (names?.get(Number(j.work_restaurant_id))?.name || null) : null,
  };
}
const includes = [{ model: User, as: 'user', attributes: ['id', 'full_name', 'username'] }];

async function payrollFinalizedFor(restaurantId, workDate) {
  try { return await require('../utils/payrollFacts').isMonthFinalized(restaurantId, workDate); }
  catch (e) { console.error('[attendance] payroll finalized check:', e.message); return false; }
}

// ───────── 알림 (실패해도 요청·결정은 성공 — 휴가와 같음) ─────────

async function notifyRequested(restaurantId, q, staffName, store) {
  try {
    const { getRestaurantAdminIds, sendNotificationBatch, getUserAddressee } = require('../utils/notificationService');
    const { correctionRequestedEmail } = require('../utils/attendanceEmail');
    const { goLink } = require('../utils/notificationLinks');
    const ids = (await getRestaurantAdminIds(restaurantId)).filter(id => id !== q.user_id);
    if (!ids.length) return;
    const nowText = q.record_id ? span(q.record_clock_in_at, q.record_clock_out_at, store.tz) : '—';
    const requestedText = span(q.requested_clock_in_at, q.requested_clock_out_at, store.tz);
    await sendNotificationBatch(ids, 'staff_correction', async (user) => {
      const a = await getUserAddressee(user.id, 'restaurant', restaurantId);
      return Object.assign(correctionRequestedEmail({
        staffName, date: q.work_date, nowText, requestedText, reason: q.reason, restaurantId, link: goLink(a, 'correction_requests'),
      }, user.preferred_language || 'en'), { _addressee: a });
    });
  } catch (e) { console.error('[attendance] notify correction requested:', e.message); }
}

async function notifyDecided(restaurantId, q, store) {
  try {
    const { sendNotificationBatch, getUserAddressee } = require('../utils/notificationService');
    const { correctionDecidedEmail } = require('../utils/attendanceEmail');
    const { goLink } = require('../utils/notificationLinks');
    const approved = q.status === 'approved';
    const recordedText = approved
      ? span(q.applied_clock_in_at, q.applied_clock_out_at, store.tz)
      : (q.record_id ? span(q.record_clock_in_at, q.record_clock_out_at, store.tz) : '—');
    await sendNotificationBatch([q.user_id], 'staff_correction', async (user) => {
      const a = await getUserAddressee(user.id, 'restaurant', restaurantId);
      return Object.assign(correctionDecidedEmail({
        approved, date: q.work_date, recordedText, note: q.decision_note, restaurantId, link: goLink(a, 'my_attendance'),
      }, user.preferred_language || 'en'), { _addressee: a });
    });
  } catch (e) { console.error('[attendance] notify correction decided:', e.message); }
}

// ───────── 직원: 요청 보내기 ─────────

router.post('/correction-requests', ...common, requireOwnStaff, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const body = req.body || {};
    const reason = String(body.reason || '').trim();
    if (!reason) return fail(res, 400, 'REASON_REQUIRED', 'Please write a reason');
    const inAt = AC.parseInstant(body.clock_in_at);
    const outAt = AC.parseInstant(body.clock_out_at);
    try { AC.checkTimes(inAt, outAt); } catch (e) { return fail(res, e.status, e.code, e.message); }

    const me = await findStoreStaff(restaurantId, { id: req.user.id });
    if (!me || !isActiveUser(me)) return fail(res, 403, 'FORBIDDEN', 'Only staff of this store');
    const store = await loadStore(restaurantId);
    const recordId = body.record_id != null && body.record_id !== '' ? Number(body.record_id) : null;

    const created = await sequelize.transaction((transaction) => AC.createRequestTx(transaction, { homeId: restaurantId, user: me, store, recordId, inAt, outAt, reason }));
    notifyRequested(restaurantId, created, me.full_name || me.username, store);
    const full = await AttendanceCorrectionRequest.findByPk(created.id, { include: includes });
    return res.status(201).json({ success: true, data: view(full) });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'correction request create');
  }
});

// ───────── 직원: Time Clock(PIN)에서 요청만 보내기 — 찍지 않는다 (2026-12-28) ─────────
// 가드 = /pin-lookup 과 같음(태블릿 세션 + PIN). 틀린 PIN 은 400(401 이면 태블릿이 로그아웃된다).

router.post('/correction-requests/pin', ...common, pinLimiter, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const body = req.body || {};
    if (!isClockSession(req.user, restaurantId)) return fail(res, 403, 'FORBIDDEN', 'The time clock needs a POS session');
    const store = await loadStore(restaurantId);
    if (!store) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    if (!store.settings.allow_pos_pin_clock) return fail(res, 403, 'METHOD_DISABLED', 'Time clock on the store tablet is turned off');
    const pin = String(body.pin_code || '');
    if (!/^\d{4}$/.test(pin)) return fail(res, 400, 'INVALID_PIN', 'Invalid PIN');
    const target = await pickPinTarget(res, restaurantId, store, pin, body.user_id);
    if (!target) return undefined;
    if (!isActiveUser(target)) return fail(res, 403, 'FORBIDDEN', 'This account is not active');
    if (!AC.isFixReason(body.reason_code)) return fail(res, 400, 'REASON_REQUIRED', 'Choose a reason');

    // 요청의 주인 = 집 매장(기록 주인과 같음) · 태블릿 매장이 다르면 일한 매장으로 남긴다
    const homeId = Number(target.restaurant_id);
    const homeStore = homeId === restaurantId ? store : await loadStore(homeId);
    const recordId = body.record_id != null && body.record_id !== '' ? Number(body.record_id) : null;
    let inAt = AC.parseInstant(body.clock_in_at);
    const outAt = AC.parseInstant(body.clock_out_at);
    if (recordId && inAt === null) { // «퇴근 시각만» — 출근은 그 기록 그대로
      const rec = await AttendanceRecord.findOne({ where: { id: recordId, restaurant_id: homeId, user_id: target.id }, attributes: ['clock_in_at'] });
      if (!rec) return fail(res, 404, 'NOT_FOUND', 'Record not found');
      inAt = new Date(rec.clock_in_at);
    }
    const created = await sequelize.transaction((transaction) => AC.createRequestTx(transaction, {
      homeId, user: target, store: homeStore, recordId, inAt, outAt,
      reason: AC.FIX_REASONS[body.reason_code], reasonCode: body.reason_code, source: 'tablet',
      workPlaceId: homeId === restaurantId ? null : restaurantId,
    }));
    notifyRequested(homeId, created, target.full_name || target.username, homeStore);
    const full = await AttendanceCorrectionRequest.findByPk(created.id, { include: includes });
    return res.status(201).json({ success: true, data: view(full) });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'correction request pin');
  }
});

// ───────── 목록: 직원 = 자기 것 · 관리자 = 매장 전체 ─────────

router.get('/correction-requests', ...common, async (req, res) => {
  try {
    const where = { restaurant_id: rid(req) };
    if (!isAdmin(req.user)) {
      if (req.query.user_id && Number(req.query.user_id) !== req.user.id) return fail(res, 403, 'FORBIDDEN', 'You can only see your own requests');
      where.user_id = req.user.id;
    } else if (req.query.user_id) where.user_id = Number(req.query.user_id);
    if (['pending', 'approved', 'rejected', 'cancelled'].includes(req.query.status)) where.status = req.query.status;
    const rows = await AttendanceCorrectionRequest.findAll({ where, include: includes, order: [['created_at', 'DESC'], ['id', 'DESC']], limit: 200 });
    // 대기 요청엔 그 기록의 «지금» 값 — 요청 뒤 직원이 퇴근했을 수 있다(검토 창 «Recorded now»)
    const recIds = rows.filter(q => q.status === 'pending' && q.record_id).map(q => q.record_id);
    const recs = recIds.length ? await AttendanceRecord.findAll({ where: { id: recIds, restaurant_id: rid(req) }, attributes: ['id', 'clock_in_at', 'clock_out_at'] }) : [];
    const byId = new Map(recs.map(r => [Number(r.id), r]));
    const names = await placeNames(rows.map(q => q.work_restaurant_id));
    return res.json({ success: true, data: rows.map(q => {
      const v = view(q, names);
      const cur = q.status === 'pending' && q.record_id ? byId.get(Number(q.record_id)) : null;
      return cur ? { ...v, current_clock_in_at: cur.clock_in_at, current_clock_out_at: cur.clock_out_at } : v;
    }) });
  } catch (e) { return serverError(res, e, 'correction requests'); }
});

// ───────── 관리자: 승인 / 반려 ─────────

router.post('/correction-requests/:id/approve', ...admin, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const store = await loadStore(restaurantId);
    const body = req.body || {};
    const note = body.note ? String(body.note).trim().slice(0, 500) : null;
    let rec = null;
    const result = await sequelize.transaction(async (transaction) => {
      const q = await AttendanceCorrectionRequest.findOne({ where: { id: Number(req.params.id), restaurant_id: restaurantId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!q) throw AC.err(404, 'NOT_FOUND', 'Request not found');
      if (q.status !== 'pending') throw AC.err(409, 'NOT_PENDING', 'This request was already decided or withdrawn');
      const inAt = 'clock_in_at' in body ? AC.parseInstant(body.clock_in_at) : new Date(q.requested_clock_in_at);
      let outAt = 'clock_out_at' in body ? AC.parseInstant(body.clock_out_at) : (q.requested_clock_out_at ? new Date(q.requested_clock_out_at) : null);
      const reason = `Staff request: ${q.reason}${note ? ` — ${note}` : ''}`.slice(0, 500);
      if (q.record_id) {
        rec = await AttendanceRecord.findOne({ where: { id: q.record_id, restaurant_id: restaurantId }, transaction, lock: transaction.LOCK.UPDATE });
        if (!rec) throw AC.err(404, 'NOT_FOUND', 'Record not found');
        // 요청 승인은 닫힌 기록을 다시 열지 않는다 — «출근 시각만» 요청 뒤 직원이 이미 퇴근했으면 그 퇴근을 지킨다(Fable gate 2026-12-14)
        if (!outAt && rec.clock_out_at) outAt = rec.clock_out_at;
        await AC.applyCorrection(rec, { inAt, outAt, reason, byUserId: req.user.id, store, transaction });
      } else {
        const target = await findStoreStaff(restaurantId, { id: q.user_id }, transaction);
        if (!target) throw AC.err(404, 'NOT_FOUND', 'Staff not found in this store');
        // 지원 간 매장 태블릿에서 보낸 요청 — 그 매장이 지금도 연결돼 있을 때만 근무지로(아니면 집 매장 · /clock 과 같은 처리)
        let placeId = q.work_restaurant_id || null;
        if (placeId && !(await isSupportStore(restaurantId, placeId))) {
          console.warn(`[attendance] request ${q.id}: store ${placeId} no longer linked to ${restaurantId} — recorded at home`);
          placeId = null;
        }
        rec = await AC.createManualRecord({ restaurantId, target, inAt, outAt, placeId, reason, byUserId: req.user.id, store, transaction });
      }
      await q.update({
        status: 'approved', decided_by: req.user.id, decided_at: new Date(), decision_note: note,
        applied_clock_in_at: rec.clock_in_at, applied_clock_out_at: rec.clock_out_at,
        record_id: rec.id,
      }, { transaction });
      return q;
    });
    notifyDecided(restaurantId, result, store);
    const full = await AttendanceCorrectionRequest.findByPk(result.id, { include: includes });
    return res.json({ success: true, data: { ...view(full), payroll_finalized: await payrollFinalizedFor(restaurantId, rec.work_date) } });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'correction approve');
  }
});

router.post('/correction-requests/:id/reject', ...admin, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const note = String(req.body?.note || '').trim();
    if (!note) return fail(res, 400, 'NOTE_REQUIRED', 'Write a short note so they know why');
    const q = await AttendanceCorrectionRequest.findOne({ where: { id: Number(req.params.id), restaurant_id: restaurantId } });
    if (!q) return fail(res, 404, 'NOT_FOUND', 'Request not found');
    // 조건부 갱신 — 동시에 승인과 겹쳐도 한쪽만
    const [n] = await AttendanceCorrectionRequest.update(
      { status: 'rejected', decided_by: req.user.id, decided_at: new Date(), decision_note: note.slice(0, 500) },
      { where: { id: q.id, status: 'pending' } },
    );
    if (!n) return fail(res, 409, 'NOT_PENDING', 'This request was already decided or withdrawn');
    const full = await AttendanceCorrectionRequest.findByPk(q.id, { include: includes });
    notifyDecided(restaurantId, full, await loadStore(restaurantId));
    return res.json({ success: true, data: view(full) });
  } catch (e) { return serverError(res, e, 'correction reject'); }
});

// ───────── 관리자: 지각 판정 한 번 누르기 (2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §3-5) ─────────
// 집 매장 기록만 — 지원 받은 매장은 404. 시각은 안 건드린다(고치기는 PATCH /records/:id).

router.post('/records/:id/late-decision', ...admin, async (req, res) => {
  try {
    const restaurantId = rid(req);
    const store = await loadStore(restaurantId);
    const rec = await sequelize.transaction(async (transaction) => {
      const r = await AttendanceRecord.findOne({ where: { id: Number(req.params.id) || 0, restaurant_id: restaurantId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!r) throw AC.err(404, 'NOT_FOUND', 'Record not found');
      return AC.applyLateDecision(r, { decision: req.body?.decision, byUserId: req.user.id, store, transaction });
    });
    return res.json({ success: true, data: {
      record: { id: rec.id, late_minutes: rec.late_minutes, plan_diff: rec.plan_diff, late_decided: rec.late_decided, late_decided_at: rec.late_decided_at },
      payroll_finalized: await payrollFinalizedFor(restaurantId, rec.work_date),
    } });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'late decision');
  }
});

// ───────── 직원: 철회 ─────────

router.post('/correction-requests/:id/cancel', ...common, async (req, res) => {
  try {
    const q = await AttendanceCorrectionRequest.findOne({ where: { id: Number(req.params.id), restaurant_id: rid(req), user_id: req.user.id } });
    if (!q) return fail(res, 404, 'NOT_FOUND', 'Request not found');
    const [n] = await AttendanceCorrectionRequest.update(
      { status: 'cancelled', cancelled_at: new Date() },
      { where: { id: q.id, status: 'pending' } },
    );
    if (!n) return fail(res, 409, 'NOT_PENDING', 'This request was already decided');
    const full = await AttendanceCorrectionRequest.findByPk(q.id, { include: includes });
    return res.json({ success: true, data: view(full) });
  } catch (e) { return serverError(res, e, 'correction cancel'); }
});

module.exports = router;
module.exports.notifyRequested = notifyRequested; // /clock 의 claim 이 같은 알림을 쓴다
