/**
 * 근무표 — 하루의 답을 정하는 함수 한 곳 (순수 함수 · DB 접근 없음 · jest: tests/work-schedule.test.js).
 *
 * 설계: .claude/fable-design-20261128-attendance-roster.md §3-1 (Fable 설계 2026-11-28).
 * 우선순위: 승인 휴가 > 이 날만 바꾸기 > 매장 휴일 > 주간 기본(rest_days · shift_times).
 * 근무표 화면·오늘 현황·지각 판정·휴가 일수·내 일정이 전부 이 함수들을 쓴다(«제대로 동기화» 의 뜻).
 *
 * 시각: 구간은 매장 시계 'HH:MM'. 실제 시각(UTC)은 segmentInstants 가 매장 타임존으로 바꾼다.
 * 끝 <= 시작 이면 다음 날 끝(자정 넘김) — 하루의 마지막 구간만 허용.
 */
const { localClockToUTC } = require('./dateTimeHelper');
const { weekdayOf, isValidDate } = require('./leaveDays');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EARLY_MATCH_MIN = 180;          // 시작 3시간보다 일찍 찍으면 그 구간에 붙이지 않는다
const MIN_SEGMENT_MIN = 30;
const MAX_SEGMENT_MIN = 16 * 60;
const MAX_DAY_MIN = 20 * 60;
const MAX_SEGMENTS = 2;
const LATE_REASONS = ['traffic', 'transport', 'health', 'family', 'schedule_change', 'other'];
const SHIFT_ID_RE = /^[a-z0-9]{2,12}$/;

const toMin = (hhmm) => { const m = TIME_RE.exec(hhmm); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/** 'HH:MM' 구간 1–2개 검사 → { segments } | { error } */
function normalizeSegments(input) {
  if (!Array.isArray(input) || !input.length) return { error: 'SEGMENTS_REQUIRED' };
  if (input.length > MAX_SEGMENTS) return { error: 'TOO_MANY_SEGMENTS' };
  const out = [];
  let prevEnd = null;
  let total = 0;
  for (let i = 0; i < input.length; i++) {
    const seg = input[i] || {};
    const s = toMin(String(seg.start || ''));
    const e0 = toMin(String(seg.end || ''));
    if (s == null || e0 == null) return { error: 'INVALID_TIME' };
    const overnight = e0 <= s;
    const e = overnight ? e0 + 1440 : e0;
    const len = e - s;
    if (len < MIN_SEGMENT_MIN || len > MAX_SEGMENT_MIN) return { error: 'SEGMENT_LENGTH' };
    if (overnight && i < input.length - 1) return { error: 'ONLY_LAST_OVERNIGHT' };
    if (prevEnd != null && s < prevEnd) return { error: 'SEGMENTS_OVERLAP' };
    prevEnd = e;
    total += len;
    // 근무 이름(보드 2026-11-29 · .claude/fable-design-20261129-roster-board.md §2-2) — 형식이 맞을 때만, 없으면 {start,end} 그대로
    const shift = typeof seg.shift === 'string' && SHIFT_ID_RE.test(seg.shift) ? seg.shift : null;
    out.push(shift ? { start: seg.start, end: seg.end, shift } : { start: seg.start, end: seg.end });
  }
  if (total > MAX_DAY_MIN) return { error: 'DAY_TOO_LONG' };
  return { segments: out };
}

/**
 * 주간 기본 저장값 만들기 — 쉬는 날은 rest_days 에만, 시간은 shift_times 에만.
 * days: { "0".."6": {off:true} | {segments:[…]} | null }  (null/없음 = 근무·시간 미정)
 * → { rest_days, shift_times } | { error, day }
 */
function buildWeekly(days) {
  if (!days || typeof days !== 'object' || Array.isArray(days)) return { error: 'DAYS_REQUIRED' };
  const rest = [];
  const shift = {};
  // 주간 근무지(2026-12-19 · .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B) — 날 값의 선택 칸 place(매장 id).
  // 쉬는 날이면 버림 · 시간 없이 근무지만도 됨. 매장 연결 검사는 라우트(isSupportStore)에서.
  const places = {};
  for (let d = 0; d <= 6; d++) {
    const v = days[String(d)];
    if (v == null) continue;
    if (v.off === true) { rest.push(d); continue; }
    if (typeof v !== 'object' || Array.isArray(v)) return { error: 'INVALID_DAY', day: d };
    if (v.place != null && v.place !== '') {
      const pid = Number(v.place);
      if (!Number.isInteger(pid) || pid <= 0) return { error: 'INVALID_PLACE', day: d };
      places[String(d)] = pid;
    }
    if (Array.isArray(v.segments)) {
      if (!v.segments.length) continue;
      const n = normalizeSegments(v.segments);
      if (n.error) return { error: n.error, day: d };
      shift[String(d)] = n.segments;
      continue;
    }
    if (v.segments == null && places[String(d)]) continue;
    return { error: 'INVALID_DAY', day: d };
  }
  if (rest.length > 6) return { error: 'TOO_MANY_REST_DAYS' };
  return { rest_days: rest, shift_times: shift, shift_places: places };
}

/** 쉬는 요일의 근무지를 지운다(cleanShiftTimes 와 같은 규칙) */
function cleanShiftPlaces(restDays, shiftPlaces) {
  const rest = new Set((restDays || []).map(Number));
  const out = {};
  for (const [k, v] of Object.entries(shiftPlaces || {})) {
    const pid = Number(v);
    if (!rest.has(Number(k)) && Number.isInteger(pid) && pid > 0) out[k] = pid;
  }
  return out;
}

/** 쉬는 요일로 바뀐 요일의 시간을 지운다(기존 rest_days 저장 경로도 이것을 거친다) */
function cleanShiftTimes(restDays, shiftTimes) {
  const rest = new Set((restDays || []).map(Number));
  const out = {};
  for (const [k, v] of Object.entries(shiftTimes || {})) {
    if (!rest.has(Number(k)) && Array.isArray(v) && v.length) out[k] = v;
  }
  return out;
}

/** 휴가·주간·이 날만·휴일로 하루를 정한다(휴가 제외) */
function baseDay({ date, restDays = [], shiftTimes = {}, shiftPlaces = {}, override = null, isHoliday = false }) {
  // place = 그 날 일하는 매장(근무지원 · 2026-11-29 · .claude/fable-design-20261129-attendance-support.md §3-2) — null = 집 매장
  if (override) {
    if (override.is_off) return { kind: 'rest', segments: [], source: 'override', place: null };
    return { kind: 'work', segments: Array.isArray(override.segments) ? override.segments : [], source: 'override', place: Number(override.work_restaurant_id) || null };
  }
  if (isHoliday) return { kind: 'holiday', segments: [], source: 'holiday', place: null };
  const wd = weekdayOf(date);
  if ((restDays || []).map(Number).includes(wd)) return { kind: 'rest', segments: [], source: 'weekly', place: null };
  const segs = (shiftTimes || {})[String(wd)];
  return { kind: 'work', segments: Array.isArray(segs) ? segs : [], source: 'weekly', place: Number((shiftPlaces || {})[String(wd)]) || null };
}

/** 승인 휴가가 있으면 그것이 먼저(근무지도 없음) */
function resolveDay(input) {
  const base = baseDay(input);
  if (input.leave) return { kind: 'leave', segments: [], source: 'leave', leave: input.leave, base, place: null };
  return base;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 구간 → 실제 시각(UTC). 끝 <= 시작이면 다음 날 */
function segmentInstants(date, seg, tz) {
  const start_at = localClockToUTC(date, seg.start, tz);
  const overnight = toMin(seg.end) <= toMin(seg.start);
  const end_at = localClockToUTC(overnight ? addDays(date, 1) : date, seg.end, tz);
  return { start: seg.start, end: seg.end, start_at, end_at };
}

/**
 * 출근 시각을 구간에 붙인다.
 * 후보 = 끝이 아직 안 지났고(at < end_at) 아직 아무 기록도 안 붙은 첫 구간. 시작 180분보다 이르면 null.
 * lateMinutes = 시작+grace 안이면 0, 넘으면 시작부터 센 분(floor).
 */
function matchSegment({ at, instants = [], matchedStarts = new Set(), graceMin = 5 }) {
  const t = new Date(at).getTime();
  const sorted = [...instants].sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
  const cand = sorted.find(i => t < new Date(i.end_at).getTime() && !matchedStarts.has(new Date(i.start_at).getTime()));
  if (!cand) return null;
  const start = new Date(cand.start_at).getTime();
  if (t < start - EARLY_MATCH_MIN * 60000) return null;
  const lateMinutes = t <= start + Number(graceMin || 0) * 60000 ? 0 : Math.floor((t - start) / 60000);
  return { start_at: new Date(cand.start_at), end_at: new Date(cand.end_at), start: cand.start, end: cand.end, date: cand.date, lateMinutes };
}

/** 박아 둔 시작 시각 기준 지각 분(기록 고치기 때 다시 계산) */
function lateFrom(at, startAt, graceMin) {
  const t = new Date(at).getTime();
  const start = new Date(startAt).getTime();
  return t <= start + Number(graceMin || 0) * 60000 ? 0 : Math.floor((t - start) / 60000);
}

// ───────── 근무표와 다름 (2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §1) ─────────
// 근무표 = 계획 · 기록 = 실제. 크게 다르면 «지각» 으로 세지 않고 기록에 plan_diff 꼬리표만 붙인다(근무표는 고쳐 쓰지 않음).

/** 화면에서 «근무표와 다름» 으로 보이는 값 — 'flex'(유연 근무)는 지각 안 셈 표시일 뿐이라 빠진다 */
const PLAN_DIFFS = ['place', 'time', 'rest', 'holiday', 'leave'];

/**
 * 출근을 찍는 순간의 판정 한 번(D45). actualPlace = 실제 찍은 근무지(집 매장 null) · undefined = 근무지가 근무표를 따라감(자기 폰).
 * → { segment, scheduled_start_at, scheduled_end_at, late_minutes, plan_diff, planned_place }
 */
function clockVerdict({ at, instants = [], matchedStarts = new Set(), graceMin = 5, diffMin = 120, flex = false, today, dayKind, halfLeave = false, dayPlace = null, actualPlace }) {
  const out = { segment: null, scheduled_start_at: null, scheduled_end_at: null, late_minutes: null, plan_diff: null, planned_place: null };
  const differs = (planned) => actualPlace !== undefined && (actualPlace || null) !== (planned || null);
  const t = new Date(at).getTime();
  let m = matchSegment({ at, instants, matchedStarts, graceMin });
  let forced = false;
  if (!m) {
    const left = instants.filter(i => i.date === today && !matchedStarts.has(new Date(i.start_at).getTime()));
    if (left.length) {
      const gap = (i) => Math.abs(t - new Date(i.start_at).getTime());
      const near = left.reduce((a, b) => (gap(b) < gap(a) ? b : a));
      m = { start_at: new Date(near.start_at), end_at: new Date(near.end_at), start: near.start, end: near.end, date: near.date, lateMinutes: null };
      forced = true;
    } else if (dayKind === 'rest' || dayKind === 'holiday' || (dayKind === 'leave' && !halfLeave)) {
      return { ...out, plan_diff: dayKind };
    } else if (dayKind === 'work' && !instants.some(i => i.date === today) && differs(dayPlace)) {
      return { ...out, plan_diff: 'place', planned_place: dayPlace || null };
    } else return out;
  }
  const seg = instants.find(i => new Date(i.start_at).getTime() === m.start_at.getTime());
  const plannedPlace = (seg && seg.place_id) || null;
  // 근무지가 다르면 예정 시각을 박지 않는다 — 박으면 원래 가기로 한 매장의 Today 가 «Done» 으로 본다
  if (differs(plannedPlace)) return { ...out, segment: m, plan_diff: 'place', planned_place: plannedPlace };
  const kept = { ...out, segment: m, scheduled_start_at: m.start_at, scheduled_end_at: m.end_at };
  if (flex) return { ...kept, plan_diff: 'flex' };
  if (forced || m.lateMinutes >= diffMin) return { ...kept, plan_diff: 'time' };
  return { ...kept, late_minutes: m.lateMinutes };
}

/**
 * 박아 둔 예정 시각으로 다시 판정(기록 고치기·«자동으로 되돌리기») — 근무표를 다시 읽지 않는다(D45).
 * rec = { scheduled_start_at, scheduled_end_at, late_minutes, plan_diff, late_decided } → { late_minutes, plan_diff }
 */
function reverdict({ rec, inAt, graceMin = 5, diffMin = 120 }) {
  const same = { late_minutes: rec.late_minutes == null ? null : Number(rec.late_minutes), plan_diff: rec.plan_diff || null };
  if (!rec.scheduled_start_at) return same;
  if (rec.late_decided === 'not_late') return { ...same, late_minutes: null };
  const late = lateFrom(inAt, rec.scheduled_start_at, graceMin);
  if (rec.late_decided === 'late') return { ...same, late_minutes: late };
  if (same.plan_diff && same.plan_diff !== 'time') return { ...same, late_minutes: null };
  const t = new Date(inAt).getTime();
  const far = t < new Date(rec.scheduled_start_at).getTime() - EARLY_MATCH_MIN * 60000
    || (rec.scheduled_end_at && t >= new Date(rec.scheduled_end_at).getTime())
    || late >= diffMin;
  return far ? { late_minutes: null, plan_diff: 'time' } : { late_minutes: late, plan_diff: null };
}

/** 그 주 월요일 */
function weekStart(dateStr) {
  const wd = weekdayOf(dateStr);
  return addDays(dateStr, wd === 0 ? -6 : 1 - wd);
}

/**
 * 오늘(또는 그 날) 직원 한 명의 근무 상태 — 화면이 따로 계산하지 않게 서버가 한 번에.
 * instants: 그 날 구간(+ 어제 자정 넘김 구간 중 아직 안 끝난 것), matchedStarts: 이미 기록이 붙은 시작 시각(ms)
 * → { date, kind, segments:[{start,end,start_at,end_at,matched}], next, late_now_minutes, can_notify_late, grace }
 */
function shiftView({ date, day, instants, matchedStarts, now, graceMin, hasOpen }) {
  const t = new Date(now).getTime();
  const segs = (instants || []).map(i => ({
    start: i.start, end: i.end, start_at: i.start_at, end_at: i.end_at, date: i.date,
    place_id: i.place_id || null,
    matched: matchedStarts.has(new Date(i.start_at).getTime()),
  }));
  const next = segs.find(s => !s.matched && t < new Date(s.end_at).getTime()) || null;
  let lateNow = null;
  if (!hasOpen && next) {
    const m = matchSegment({ at: now, instants: segs.filter(s => !s.matched), graceMin });
    lateNow = m ? m.lateMinutes : null;
  }
  const canNotify = !hasOpen && !!next && t >= new Date(next.start_at).getTime() - 120 * 60000;
  return {
    date, kind: day.kind, source: day.source, segments: segs,
    leave: day.leave || null,
    next: next ? { start: next.start, end: next.end, start_at: next.start_at, end_at: next.end_at, date: next.date, place_id: next.place_id } : null,
    place_id: day.place || null,
    late_now_minutes: lateNow, can_notify_late: canNotify, grace: Number(graceMin || 0),
  };
}

/**
 * 오늘 현황 한 칸 — upcoming | due | not_in | missed | working | done
 * 기록이 붙은 구간: 열려 있으면 working, 닫혔으면 done. 열린 기록이 있으면 working.
 */
function liveState({ instants, matchedStarts, now, graceMin, hasOpen }) {
  const t = new Date(now).getTime();
  if (hasOpen) return { state: 'working', late_by: null };
  const open = (instants || []).filter(i => !matchedStarts.has(new Date(i.start_at).getTime()));
  const cur = open.find(i => t < new Date(i.end_at).getTime());
  if (!cur) {
    // 남은 구간 없음 — 기록 없이 끝난 구간이 하나라도 있으면 missed, 전부 붙었으면 done
    return { state: open.length ? 'missed' : 'done', late_by: null, segment: null };
  }
  const start = new Date(cur.start_at).getTime();
  if (t < start) return { state: 'upcoming', late_by: null, segment: cur };
  if (t <= start + Number(graceMin || 0) * 60000) return { state: 'due', late_by: 0, segment: cur };
  return { state: 'not_in', late_by: Math.floor((t - start) / 60000), segment: cur };
}

/**
 * 계획 시간(분) — 식사 뺀 것(보드 설계 §3-2 · 계산은 이 함수 한 곳 · 화면은 계산하지 않는다).
 * gross = 구간 길이 합(끝<=시작 = 자정 넘김). 식사 b(from,to,minutes) 마다 그 날 구간을 앞에서부터 보며
 * [from,to) 와의 겹침(자정 넘김 구간은 다음 날 [from+1440,to+1440) 겹침도 더함)이 minutes 이상인 첫 구간 하나에서만 뺀다.
 */
function plannedMinutes(segments, breaks) {
  let gross = 0;
  const spans = [];
  for (const g of segments || []) {
    const s = toMin(g.start); const e0 = toMin(g.end);
    if (s == null || e0 == null) continue;
    const e = e0 <= s ? e0 + 1440 : e0;
    gross += e - s;
    spans.push([s, e]);
  }
  let off = 0;
  for (const b of breaks || []) {
    const f = toMin(b.from); const t = toMin(b.to); const m = Number(b.minutes);
    if (f == null || t == null || !(m > 0)) continue;
    const overlap = ([s, e], a, z) => Math.max(0, Math.min(e, z) - Math.max(s, a));
    const hit = spans.find(sp => overlap(sp, f, t) + overlap(sp, f + 1440, t + 1440) >= m);
    if (hit) off += m;
  }
  return { gross, net: Math.max(0, gross - off) };
}

/** 한 주(그 사람의 날 7개) 계획 시간 — 근무 날만(쉬는 날·휴일·휴가 0) · 시간 미정 근무 날 = unset_days · 다른 매장 날 포함 */
function weekTotals(days, breaks) {
  const out = { work_days: 0, gross_minutes: 0, net_minutes: 0, unset_days: 0 };
  for (const d of days || []) {
    if (!d || d.kind !== 'work') continue;
    if (!d.segments || !d.segments.length) { out.unset_days++; continue; }
    const p = plannedMinutes(d.segments, breaks);
    out.work_days++; out.gross_minutes += p.gross; out.net_minutes += p.net;
  }
  return out;
}

module.exports = {
  plannedMinutes, weekTotals, SHIFT_ID_RE, PLAN_DIFFS, clockVerdict, reverdict,
  normalizeSegments, buildWeekly, cleanShiftTimes, cleanShiftPlaces, baseDay, resolveDay, segmentInstants, matchSegment,
  weekStart, addDays, shiftView, liveState, lateFrom, isValidDate,
  EARLY_MATCH_MIN, LATE_REASONS, TIME_RE,
};
