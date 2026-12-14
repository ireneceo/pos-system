/**
 * routes/attendance-corrections.js — 직원 «출퇴근 기록 고치기 요청» (pending → approve / reject / cancel).
 * 같은 마운트 경로(/api/restaurants/:restaurantId/attendance) — attendance.js 끝에서 router.use 로 붙는다.
 *
 * 설계: .claude/fable-design-20261214-attendance-correction-request.md §2-2 (Fable 설계 2026-12-14 · Irene 질문 0건).
 * 가드: attendance-shared 의 common / admin 배열 그대로. 직원 요청 = requireOwnStaff + req.user.id 본인 것만.
 * 승인 = 관리자 «Correct» 와 같은 함수(utils/attendanceCorrection.applyCorrection / createManualRecord) — 고치는 길 하나.
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const { Op } = require('sequelize');

const { sequelize } = require('../config/database');
const { User, AttendanceRecord, AttendanceCorrectionRequest } = require('../models');
const W = require('../utils/workSchedule');
const AC = require('../utils/attendanceCorrection');
const {
  common, admin, rid, fail, isAdmin, isActiveUser, serverError, loadStore, localDate, findStoreStaff, requireOwnStaff,
} = require('./attendance-shared');

const MAX_DAYS_BACK = 60;

const fmt = (d, tz) => (d ? new Date(d).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16) : '—');
const span = (a, b, tz) => `${fmt(a, tz)} – ${b ? fmt(b, tz).slice(11) : '—'}`;

function view(q) {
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
    if (outAt && outAt - inAt > AC.MAX_RECORD_MS) return fail(res, 400, 'VALIDATION_ERROR', 'A single record cannot be longer than 24 hours');

    const me = await findStoreStaff(restaurantId, { id: req.user.id });
    if (!me || !isActiveUser(me)) return fail(res, 403, 'FORBIDDEN', 'Only staff of this store');
    const store = await loadStore(restaurantId);
    const today = localDate(new Date(), store.tz);
    const recordId = body.record_id != null && body.record_id !== '' ? Number(body.record_id) : null;

    const created = await sequelize.transaction(async (transaction) => {
      // 같은 직원의 요청을 순서대로 — 동시에 두 번 내도 «대기 1개» 검사가 서로를 본다(휴가와 같음)
      await sequelize.query('SELECT id FROM users WHERE id = :id FOR UPDATE', { replacements: { id: me.id }, transaction });
      let rec = null;
      let workDate;
      if (recordId) {
        rec = await AttendanceRecord.findOne({ where: { id: recordId, restaurant_id: restaurantId, user_id: me.id }, transaction });
        if (!rec) throw AC.err(404, 'NOT_FOUND', 'Record not found');
        // 지금 자리 잡고 일하는 중인 기록만 «출근 시각만 고침» 허용 — 그 밖은 퇴근 시각 필수
        if (!outAt && !rec.open_user_id) throw AC.err(400, 'VALIDATION_ERROR', 'Clock-out time is required');
        workDate = rec.work_date;
        const dup = await AttendanceCorrectionRequest.count({ where: { record_id: rec.id, status: 'pending' }, transaction });
        if (dup) throw AC.err(409, 'ALREADY_REQUESTED', 'You already asked to fix this record');
      } else {
        if (!outAt) throw AC.err(400, 'VALIDATION_ERROR', 'Clock-out time is required for a missing day');
        workDate = localDate(inAt, store.tz);
        const overlap = await AttendanceRecord.findOne({
          where: {
            user_id: me.id, clock_in_at: { [Op.lt]: outAt },
            // 퇴근 없는 기록(일하는 중·놓아 준 것)은 끝을 모르니 출근 시각이 이 구간 안일 때만 겹침으로 본다
            [Op.or]: [{ clock_out_at: { [Op.gt]: inAt } }, { clock_out_at: null, clock_in_at: { [Op.gte]: inAt } }],
          },
          transaction,
        });
        if (overlap) throw AC.err(400, 'OVERLAP', 'You already have a record at that time — ask to correct that record instead');
        const dup = await AttendanceCorrectionRequest.count({ where: { user_id: me.id, record_id: null, work_date: workDate, status: 'pending' }, transaction });
        if (dup) throw AC.err(409, 'ALREADY_REQUESTED', 'You already asked to add this day');
      }
      if (workDate < W.addDays(today, -MAX_DAYS_BACK)) throw AC.err(400, 'TOO_OLD', 'Too long ago — talk to your manager');
      return AttendanceCorrectionRequest.create({
        restaurant_id: restaurantId, user_id: me.id, record_id: rec ? rec.id : null, work_date: workDate,
        record_clock_in_at: rec ? rec.clock_in_at : null, record_clock_out_at: rec ? rec.clock_out_at : null,
        requested_clock_in_at: inAt, requested_clock_out_at: outAt || null,
        reason: reason.slice(0, 500), status: 'pending',
      }, { transaction });
    });
    notifyRequested(restaurantId, created, me.full_name || me.username, store);
    const full = await AttendanceCorrectionRequest.findByPk(created.id, { include: includes });
    return res.status(201).json({ success: true, data: view(full) });
  } catch (e) {
    if (e.status && e.code) return fail(res, e.status, e.code, e.message);
    return serverError(res, e, 'correction request create');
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
    return res.json({ success: true, data: rows.map(q => {
      const v = view(q);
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
        rec = await AC.createManualRecord({ restaurantId, target, inAt, outAt, reason, byUserId: req.user.id, store, transaction });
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
