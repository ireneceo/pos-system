/**
 * 출퇴근 기록 고치기 — 한 곳(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §2-0).
 *
 * 관리자 «Correct»(PATCH /records/:id) 와 직원 요청 승인(POST /correction-requests/:id/approve) 이 **같은 함수**로 기록을 고친다.
 * 관리자 «Add record»(POST /records) 와 «빠진 날» 요청 승인도 같은 createManualRecord 하나.
 * 오래 열린 기록 판정(isStaleOpen) 도 여기 한 곳 — /clock · /live · recordView 가 같이 쓴다.
 *
 * 오류는 { status, code, message } 를 가진 Error 로 던진다(라우트가 fail() 로 옮김).
 */
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { AttendanceRecord, AttendanceCorrectionRequest } = require('../models');
const { DEFAULT_SETTINGS } = require('./attendanceNetwork');
const W = require('./workSchedule');
const { localDate, graceOf, diffMinOf, verdictFor, loadTodayShifts } = require('../routes/attendance-shared');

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

/** 출근 미래 금지 — 요청·출근만 추가 */
function checkInNotFuture(inAt) {
  if (inAt > new Date(Date.now() + 60000)) throw err(400, 'VALIDATION_ERROR', 'Clock-in cannot be in the future');
}

/** Time Clock 사유 단추(글 입력 없음 · 2026-12-28 fable-design-20261228-clock-missed §2-1c) — 저장·메일 글은 영어, 화면은 코드로 번역 */
const FIX_REASONS = {
  forgot: 'Forgot to clock', device: 'Tablet or network problem', away: 'Was working away from the tablet', other: 'Other',
};
const isFixReason = (code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(FIX_REASONS, code);

const MAX_DAYS_BACK = 60;

/** 이 직원의 [inAt, endAt] 과 겹치는 기록 하나 — 빠진 근무 요청 · 수동 추가 · /clock 의 시각 요청이 같이 쓴다 */
async function findOverlap(userId, inAt, endAt, transaction) {
  return AttendanceRecord.findOne({
    where: {
      user_id: userId, clock_in_at: { [Op.lt]: endAt },
      // 퇴근 없는 기록(일하는 중·놓아 준 것)은 끝을 모르니 출근 시각이 이 구간 안일 때만 겹침으로 본다
      [Op.or]: [{ clock_out_at: { [Op.gt]: inAt } }, { clock_out_at: null, clock_in_at: { [Op.gte]: inAt } }],
    },
    transaction,
  });
}

/**
 * 고치기 요청 1줄 만들기 — 규칙 한 곳(본인 로그인 · Time Clock PIN · /clock 의 claim 이 같이 씀).
 * homeId = 기록 주인 매장(집 매장) · recordId 없음 = «빠진 근무» 추가 요청.
 */
async function createRequestTx(transaction, { homeId, user, store, recordId = null, inAt, outAt, reason, reasonCode = null, source = null, workPlaceId = null }) {
  checkTimes(inAt, outAt);
  if (outAt && outAt - inAt > MAX_RECORD_MS) throw err(400, 'VALIDATION_ERROR', 'A single record cannot be longer than 24 hours');
  checkInNotFuture(inAt);
  // 같은 직원의 요청을 순서대로 — 동시에 두 번 내도 «대기 1개» 검사가 서로를 본다(휴가와 같음)
  await sequelize.query('SELECT id FROM users WHERE id = :id FOR UPDATE', { replacements: { id: user.id }, transaction });
  let rec = null;
  let workDate;
  if (recordId) {
    rec = await AttendanceRecord.findOne({ where: { id: recordId, restaurant_id: homeId, user_id: user.id }, transaction });
    if (!rec) throw err(404, 'NOT_FOUND', 'Record not found');
    // 지금 자리 잡고 일하는 중인 기록만 «출근 시각만 고침» 허용 — 그 밖은 퇴근 시각 필수
    if (!outAt && !rec.open_user_id) throw err(400, 'VALIDATION_ERROR', 'Clock-out time is required');
    workDate = rec.work_date;
    const dup = await AttendanceCorrectionRequest.count({ where: { record_id: rec.id, status: 'pending' }, transaction });
    if (dup) throw err(409, 'ALREADY_REQUESTED', 'You already asked to fix this record');
  } else {
    if (!outAt) throw err(400, 'VALIDATION_ERROR', 'Clock-out time is required for a missing day');
    workDate = localDate(inAt, store.tz);
    if (await findOverlap(user.id, inAt, outAt, transaction)) throw err(400, 'OVERLAP', 'You already have a record at that time — ask to correct that record instead');
    const dup = await AttendanceCorrectionRequest.count({ where: { user_id: user.id, record_id: null, work_date: workDate, status: 'pending' }, transaction });
    if (dup) throw err(409, 'ALREADY_REQUESTED', 'You already asked to add this day');
  }
  if (workDate < W.addDays(localDate(new Date(), store.tz), -MAX_DAYS_BACK)) throw err(400, 'TOO_OLD', 'Too long ago — talk to your manager');
  return AttendanceCorrectionRequest.create({
    restaurant_id: homeId, user_id: user.id, record_id: rec ? rec.id : null, work_date: workDate,
    record_clock_in_at: rec ? rec.clock_in_at : null, record_clock_out_at: rec ? rec.clock_out_at : null,
    requested_clock_in_at: inAt, requested_clock_out_at: outAt || null,
    reason: String(reason).slice(0, 500), reason_code: reasonCode, source, work_restaurant_id: workPlaceId, status: 'pending',
  }, { transaction });
}

/**
 * 출근 시각을 그 직원의 근무 구간에 붙인다(근무표 §1-2). 근무표 없음·쉬는 날·휴일·휴가 = 셋 다 null.
 * at = 출근 시각(지금 또는 관리자가 넣은 과거 시각). excludeRecordId = 다시 판정하는 그 기록은 «붙은 구간» 에서 뺀다.
 */
async function judgeClockIn(restaurantId, userId, store, at, excludeRecordId = null, opts = {}) {
  // opts.actualPlace = 실제 근무지(집 매장 null) · 없으면(undefined) 근무지 비교 안 함 — 2026-12-26 «근무표와 다름»
  const none = { scheduled_start_at: null, scheduled_end_at: null, late_minutes: null, segment: null, plan_diff: null, planned_restaurant_id: null };
  const map = await loadTodayShifts(restaurantId, [userId], store, at);
  const u = map.get(Number(userId));
  if (!u) return none;
  let matched = u.matchedStarts;
  if (excludeRecordId) {
    const self = await AttendanceRecord.findByPk(excludeRecordId, { attributes: ['scheduled_start_at'] });
    if (self?.scheduled_start_at) { matched = new Set(matched); matched.delete(new Date(self.scheduled_start_at).getTime()); }
  }
  const v = verdictFor(u, at, store, opts.actualPlace, matched);
  if (!v) return none;
  const { planned_place, ...rest } = v;
  return { ...rest, planned_restaurant_id: planned_place };
}

/**
 * 관리자 지각 판정(2026-12-26 · fable-design-20261226-attendance-mismatch §1-4) — 'not_late' 지각 아님 · 'late' 지각으로 · 'auto' 되돌리기.
 * «지각인가» 의 답은 언제나 late_minutes > 0 하나. 원래 분은 박아 둔 예정 시각에서 언제든 다시 센다.
 */
async function applyLateDecision(rec, { decision, byUserId, store, transaction }) {
  if (!['not_late', 'late', 'auto'].includes(decision)) throw err(400, 'VALIDATION_ERROR', 'decision must be not_late, late or auto');
  if (!rec.scheduled_start_at) throw err(409, 'NOT_JUDGED', 'This record has no roster time to compare with');
  const o = { inAt: rec.clock_in_at, graceMin: graceOf(store.settings), diffMin: diffMinOf(store.settings) };
  const base = { scheduled_start_at: rec.scheduled_start_at, scheduled_end_at: rec.scheduled_end_at, late_minutes: rec.late_minutes, plan_diff: rec.plan_diff };
  const next = W.reverdict({ rec: { ...base, late_decided: decision === 'auto' ? null : decision }, ...o });
  if (decision === 'late' && !(next.late_minutes > 0)) throw err(409, 'ON_TIME', 'This clock-in is not after the roster start');
  const auto = decision === 'auto';
  await rec.update({
    ...next, late_decided: auto ? null : decision, late_decided_by: auto ? null : byUserId, late_decided_at: auto ? null : new Date(),
  }, { transaction });
  return rec;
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
  // 출근 시각을 고치면 박아 둔 근무 시작 기준으로 다시 판정한다(근무표를 지금 다시 읽지 않음 · 근무표 §3-3 · 관리자 판정은 지킴)
  if (rec.scheduled_start_at && inAt.getTime() !== new Date(rec.clock_in_at).getTime()) {
    Object.assign(patch, W.reverdict({ rec, inAt, graceMin: graceOf(store.settings), diffMin: diffMinOf(store.settings) }));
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

/**
 * 수동 기록 1줄(찍는 걸 잊은 날) — 관리자 «Add record» 와 «빠진 날» 요청 승인.
 * allowOpen(관리자 추가만) = 퇴근 없이 «지금 일하는 중» 기록으로 — 직원은 나중에 Time Clock 에서 평소처럼 퇴근을 찍는다
 * (2026-12-28 · .claude/fable-design-20261228-clock-missed.md §2-1b). 요청 승인 길은 퇴근 필수 그대로.
 */
async function createManualRecord({ restaurantId, target, inAt, outAt, placeId = null, reason, byUserId, store, ip = null, allowOpen = false, transaction }) {
  const why = String(reason || '').trim();
  if (!why) throw err(400, 'REASON_REQUIRED', 'A reason is required');
  if (!inAt || outAt === undefined) throw err(400, 'VALIDATION_ERROR', 'Invalid time');
  if (!outAt && !allowOpen) throw err(400, 'VALIDATION_ERROR', 'Clock-out time is required for a manual record');
  checkTimes(inAt, outAt);
  const now = new Date();
  if (!outAt) {
    checkInNotFuture(inAt);
    if (now - inAt > flagHoursOf(store) * HOUR_MS) throw err(400, 'OPEN_TOO_OLD', 'That clock-in is too long ago to leave open — enter the clock-out time too');
    if (await AttendanceRecord.count({ where: { open_user_id: target.id }, transaction })) throw err(409, 'ALREADY_CLOCKED_IN', 'This staff member is already clocked in');
  }
  // 같은 시간에 두 줄이면 급여가 두 번 센다
  if (await findOverlap(target.id, inAt, outAt || now, transaction)) throw err(400, 'OVERLAP', 'This staff member already has a record at that time — correct that record instead');
  let judged = { scheduled_start_at: null, scheduled_end_at: null, late_minutes: null, plan_diff: null, planned_restaurant_id: null };
  try { judged = await judgeClockIn(restaurantId, target.id, store, inAt, null, { actualPlace: placeId || null }); } catch (e) { console.error('[attendance] judge manual record:', e.message); }
  try {
    return await AttendanceRecord.create({
      scheduled_start_at: judged.scheduled_start_at, scheduled_end_at: judged.scheduled_end_at, late_minutes: judged.late_minutes,
      plan_diff: judged.plan_diff, planned_restaurant_id: judged.planned_restaurant_id,
      restaurant_id: restaurantId, user_id: target.id, open_user_id: outAt ? null : target.id, work_restaurant_id: placeId,
      work_date: localDate(inAt, store.tz), clock_in_at: inAt, clock_out_at: outAt || null,
      clock_in_method: 'admin', clock_out_method: outAt ? 'admin' : null, status: 'corrected',
      corrected_by: byUserId, corrected_at: new Date(), correction_reason: why.slice(0, 500),
      clock_in_ip: ip,
    }, { transaction });
  } catch (e) {
    // 그 사이 태블릿으로 찍음 — UNIQUE(open_user_id)
    if (e.name === 'SequelizeUniqueConstraintError') throw err(409, 'ALREADY_CLOCKED_IN', 'This staff member is already clocked in');
    throw e;
  }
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
  FIX_REASONS, isFixReason, findOverlap, createRequestTx, attachPendingRequests, HOUR_MS, MAX_RECORD_MS, err, flagHoursOf, isStaleOpen, parseInstant, checkTimes, judgeClockIn, applyCorrection, applyLateDecision, createManualRecord,
};
