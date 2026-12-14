/**
 * 출퇴근 기록 고치기 — 한 곳(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §2-0).
 *
 * 관리자 «Correct»(PATCH /records/:id) 와 직원 요청 승인(POST /correction-requests/:id/approve) 이 **같은 함수**로 기록을 고친다.
 * 관리자 «Add record»(POST /records) 와 «빠진 날» 요청 승인도 같은 createManualRecord 하나.
 * 오래 열린 기록 판정(isStaleOpen) 도 여기 한 곳 — /clock · /live · recordView 가 같이 쓴다.
 *
 * 오류는 { status, code, message } 를 가진 Error 로 던진다(라우트가 fail() 로 옮김).
 */
const { AttendanceRecord, AttendanceCorrectionRequest } = require('../models');
const { DEFAULT_SETTINGS } = require('./attendanceNetwork');
const W = require('./workSchedule');
const { localDate, graceOf, loadTodayShifts } = require('../routes/attendance-shared');

const HOUR_MS = 3600 * 1000;
const MAX_RECORD_MS = 24 * HOUR_MS;

function err(status, code, message) {
  const e = new Error(message); e.status = status; e.code = code; return e;
}

/** 매장 설정 «오래 열린 기록» 기준 시간(기본 16 · Today «Not clocked out» 과 같은 값) */
function flagHoursOf(store) {
  return Number(store?.settings?.open_session_flag_hours || DEFAULT_SETTINGS.open_session_flag_hours || 16);
}

/** 열려 있고 기준 시간을 넘긴 기록 — 지금 시각으로 닫으면 안 되는 것 */
function isStaleOpen(rec, store, now = new Date()) {
  if (!rec || rec.clock_out_at) return false;
  return now - new Date(rec.clock_in_at) > flagHoursOf(store) * HOUR_MS;
}

function parseInstant(v) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** 시각 규칙(관리자 고치기·추가·직원 요청 공통): 출근 필수 · 퇴근 > 출근 · 퇴근 미래 금지 */
function checkTimes(inAt, outAt) {
  if (inAt === undefined || outAt === undefined || !inAt) throw err(400, 'VALIDATION_ERROR', 'Invalid time');
  if (outAt && outAt <= inAt) throw err(400, 'VALIDATION_ERROR', 'Clock-out must be after clock-in');
  if (outAt && outAt > new Date(Date.now() + 60000)) throw err(400, 'VALIDATION_ERROR', 'Clock-out cannot be in the future');
}

/**
 * 출근 시각을 그 직원의 근무 구간에 붙인다(근무표 §1-2). 근무표 없음·쉬는 날·휴일·휴가 = 셋 다 null.
 * at = 출근 시각(지금 또는 관리자가 넣은 과거 시각). excludeRecordId = 다시 판정하는 그 기록은 «붙은 구간» 에서 뺀다.
 */
async function judgeClockIn(restaurantId, userId, store, at, excludeRecordId = null) {
  const none = { scheduled_start_at: null, scheduled_end_at: null, late_minutes: null, segment: null };
  const map = await loadTodayShifts(restaurantId, [userId], store, at);
  const u = map.get(Number(userId));
  if (!u || !u.instants.length) return none;
  let matched = u.matchedStarts;
  if (excludeRecordId) {
    const self = await AttendanceRecord.findByPk(excludeRecordId, { attributes: ['scheduled_start_at'] });
    if (self?.scheduled_start_at) { matched = new Set(matched); matched.delete(new Date(self.scheduled_start_at).getTime()); }
  }
  const m = W.matchSegment({ at, instants: u.instants, matchedStarts: matched, graceMin: graceOf(store.settings) });
  if (!m) return none;
  return { scheduled_start_at: m.start_at, scheduled_end_at: m.end_at, late_minutes: m.lateMinutes, segment: m };
}

/**
 * 기록 고치기 — 원래 값은 처음 고칠 때 한 번만 보존. 지우기는 없다.
 * outAt 없음 = 다시 열기(그 직원 열린 기록 1개 — UNIQUE). 단 놓아 준 기록(left_open_at)은 자리를 다시 잡지 않는다.
 */
async function applyCorrection(rec, { inAt, outAt, reason, byUserId, store, transaction }) {
  const why = String(reason || '').trim();
  if (!why) throw err(400, 'REASON_REQUIRED', 'A reason is required to correct a record');
  checkTimes(inAt, outAt);
  const patch = {
    clock_in_at: inAt, clock_out_at: outAt, work_date: localDate(inAt, store.tz),
    status: 'corrected', corrected_by: byUserId, corrected_at: new Date(), correction_reason: why.slice(0, 500),
  };
  if (!rec.original_clock_in_at && rec.status !== 'corrected') {
    patch.original_clock_in_at = rec.clock_in_at;
    patch.original_clock_out_at = rec.clock_out_at;
  }
  // 출근 시각을 고치면 박아 둔 근무 시작 기준으로 지각 분을 다시 센다(근무표를 지금 다시 읽지 않음 · 근무표 §3-3)
  if (rec.scheduled_start_at && inAt.getTime() !== new Date(rec.clock_in_at).getTime()) {
    patch.late_minutes = W.lateFrom(inAt, rec.scheduled_start_at, graceOf(store.settings));
  }
  if (outAt) { patch.open_user_id = null; if (!rec.clock_out_method) patch.clock_out_method = 'admin'; }
  else if (rec.left_open_at) patch.open_user_id = null;
  else patch.open_user_id = rec.user_id;
  try {
    await rec.update(patch, { transaction });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') throw err(409, 'ALREADY_CLOCKED_IN', 'This staff member already has an open record');
    throw e;
  }
  return rec;
}

/** 수동 기록 1줄(찍는 걸 잊은 날) — 관리자 «Add record» 와 «빠진 날» 요청 승인 */
async function createManualRecord({ restaurantId, target, inAt, outAt, placeId = null, reason, byUserId, store, ip = null, transaction }) {
  const why = String(reason || '').trim();
  if (!why) throw err(400, 'REASON_REQUIRED', 'A reason is required');
  if (!inAt || outAt === undefined) throw err(400, 'VALIDATION_ERROR', 'Invalid time');
  if (!outAt) throw err(400, 'VALIDATION_ERROR', 'Clock-out time is required for a manual record');
  checkTimes(inAt, outAt);
  let judged = { scheduled_start_at: null, scheduled_end_at: null, late_minutes: null };
  try { judged = await judgeClockIn(restaurantId, target.id, store, inAt); } catch (e) { console.error('[attendance] judge manual record:', e.message); }
  return AttendanceRecord.create({
    scheduled_start_at: judged.scheduled_start_at, scheduled_end_at: judged.scheduled_end_at, late_minutes: judged.late_minutes,
    restaurant_id: restaurantId, user_id: target.id, open_user_id: null, work_restaurant_id: placeId,
    work_date: localDate(inAt, store.tz), clock_in_at: inAt, clock_out_at: outAt,
    clock_in_method: 'admin', clock_out_method: 'admin', status: 'corrected',
    corrected_by: byUserId, corrected_at: new Date(), correction_reason: why.slice(0, 500),
    clock_in_ip: ip,
  }, { transaction });
}

/** 기록 줄마다 대기 중인 고치기 요청을 붙인다(record_id IN 한 번) — /records · /me */
async function attachPendingRequests(views) {
  const ids = views.map(v => v.id).filter(Boolean);
  if (!ids.length) return views;
  const rows = await AttendanceCorrectionRequest.findAll({ where: { record_id: ids, status: 'pending' } });
  const by = new Map(rows.map(r => [Number(r.record_id), r]));
  return views.map(v => {
    const q = by.get(Number(v.id));
    return { ...v, pending_request: q ? { id: q.id, requested_clock_in_at: q.requested_clock_in_at, requested_clock_out_at: q.requested_clock_out_at, reason: q.reason, created_at: q.created_at } : null };
  });
}

module.exports = {
  attachPendingRequests, HOUR_MS, MAX_RECORD_MS, err, flagHoursOf, isStaleOpen, parseInstant, checkTimes, judgeClockIn, applyCorrection, createManualRecord,
};
