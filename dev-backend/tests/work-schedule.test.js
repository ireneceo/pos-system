/**
 * 근무표 함수 — 설계 .claude/fable-design-20261128-attendance-roster.md §6 jest 1–5.
 * 시각은 인자로 넣어 결정적으로 돈다(지금 시각에 기대지 않음).
 */
const W = require('../utils/workSchedule');
const { computeLeaveDays } = require('../utils/leaveDays');

const TZ = 'Asia/Kuala_Lumpur'; // UTC+8
const at = (iso) => new Date(iso);

describe('normalizeSegments', () => {
  test('1·2구간 정상', () => {
    expect(W.normalizeSegments([{ start: '10:00', end: '18:00' }]).segments).toHaveLength(1);
    expect(W.normalizeSegments([{ start: '10:00', end: '15:00' }, { start: '17:00', end: '22:00' }]).segments).toHaveLength(2);
  });
  test('형식 오류 · 겹침 · 16시간 초과 · 3구간', () => {
    expect(W.normalizeSegments([{ start: '9:00', end: '18:00' }]).error).toBe('INVALID_TIME');
    expect(W.normalizeSegments([{ start: '10:00', end: '15:00' }, { start: '14:00', end: '20:00' }]).error).toBe('SEGMENTS_OVERLAP');
    expect(W.normalizeSegments([{ start: '06:00', end: '23:00' }]).error).toBe('SEGMENT_LENGTH');
    expect(W.normalizeSegments([{ start: '06:00', end: '07:00' }, { start: '08:00', end: '09:00' }, { start: '10:00', end: '11:00' }]).error).toBe('TOO_MANY_SEGMENTS');
  });
  test('자정 넘김: 마지막 구간만', () => {
    expect(W.normalizeSegments([{ start: '18:00', end: '02:00' }]).segments).toHaveLength(1);
    expect(W.normalizeSegments([{ start: '18:00', end: '02:00' }, { start: '03:00', end: '05:00' }]).error).toBe('ONLY_LAST_OVERNIGHT');
  });
});

describe('buildWeekly / cleanShiftTimes', () => {
  test('쉬는 날은 rest_days 에만, 시간은 shift_times 에만', () => {
    const r = W.buildWeekly({ 0: { off: true }, 1: { segments: [{ start: '10:00', end: '18:00' }] }, 2: null });
    expect(r.rest_days).toEqual([0]);
    expect(r.shift_times).toEqual({ 1: [{ start: '10:00', end: '18:00' }] });
  });
  test('7일 다 쉬면 오류', () => {
    const all = {}; for (let d = 0; d < 7; d++) all[d] = { off: true };
    expect(W.buildWeekly(all).error).toBe('TOO_MANY_REST_DAYS');
  });
  test('쉬는 요일의 시간은 지워짐', () => {
    expect(W.cleanShiftTimes([1], { 1: [{ start: '10:00', end: '18:00' }], 2: [{ start: '10:00', end: '18:00' }] })).toEqual({ 2: [{ start: '10:00', end: '18:00' }] });
  });
});

describe('baseDay / resolveDay 우선순위', () => {
  const weekly = { restDays: [0], shiftTimes: { 2: [{ start: '10:00', end: '18:00' }] } };
  // 2026-12-01 = 화(2), 2026-11-29 = 일(0)
  test('이 날만 근무 > 휴일', () => {
    const d = W.baseDay({ date: '2026-12-01', ...weekly, isHoliday: true, override: { is_off: false, segments: [{ start: '12:00', end: '20:00' }] } });
    expect(d).toMatchObject({ kind: 'work', source: 'override' });
    expect(d.segments[0].start).toBe('12:00');
  });
  test('이 날만 쉼 > 주간 근무', () => {
    expect(W.baseDay({ date: '2026-12-01', ...weekly, override: { is_off: true } })).toMatchObject({ kind: 'rest', source: 'override' });
  });
  test('휴일 > 주간', () => {
    expect(W.baseDay({ date: '2026-12-01', ...weekly, isHoliday: true })).toMatchObject({ kind: 'holiday' });
  });
  test('쉬는 요일 · 시간 미정', () => {
    expect(W.baseDay({ date: '2026-11-29', ...weekly })).toMatchObject({ kind: 'rest', source: 'weekly' });
    expect(W.baseDay({ date: '2026-12-02', ...weekly })).toMatchObject({ kind: 'work', segments: [] });
  });
  test('승인 휴가가 가장 먼저', () => {
    const d = W.resolveDay({ date: '2026-12-01', ...weekly, override: { is_off: false, segments: [{ start: '12:00', end: '20:00' }] }, leave: { type: 'Annual' } });
    expect(d.kind).toBe('leave');
    expect(d.base.kind).toBe('work');
  });
});

describe('segmentInstants', () => {
  test('KL 10:00 → 02:00Z', () => {
    expect(W.segmentInstants('2026-12-01', { start: '10:00', end: '18:00' }, TZ).start_at.toISOString()).toBe('2026-12-01T02:00:00.000Z');
  });
  test('자정 넘김 끝 = 다음 날', () => {
    expect(W.segmentInstants('2026-12-01', { start: '18:00', end: '02:00' }, TZ).end_at.toISOString()).toBe('2026-12-01T18:00:00.000Z');
  });
});

describe('matchSegment', () => {
  const one = [W.segmentInstants('2026-12-01', { start: '10:00', end: '18:00' }, TZ)];          // 02:00Z–10:00Z
  const two = [W.segmentInstants('2026-12-01', { start: '10:00', end: '15:00' }, TZ),
               W.segmentInstants('2026-12-01', { start: '17:00', end: '22:00' }, TZ)];          // 02–07Z, 09–14Z
  test('시작 전 · grace 안 = 0', () => {
    expect(W.matchSegment({ at: at('2026-12-01T01:50:00Z'), instants: one, graceMin: 5 }).lateMinutes).toBe(0);
    expect(W.matchSegment({ at: at('2026-12-01T02:05:00Z'), instants: one, graceMin: 5 }).lateMinutes).toBe(0);
  });
  test('grace+1분 → 시작부터 센 분', () => {
    expect(W.matchSegment({ at: at('2026-12-01T02:06:00Z'), instants: one, graceMin: 5 }).lateMinutes).toBe(6);
    expect(W.matchSegment({ at: at('2026-12-01T02:12:30Z'), instants: one, graceMin: 5 }).lateMinutes).toBe(12);
  });
  test('grace 0 → 1분도 지각', () => {
    expect(W.matchSegment({ at: at('2026-12-01T02:01:00Z'), instants: one, graceMin: 0 }).lateMinutes).toBe(1);
  });
  test('181분 전 = null · 끝 뒤 = null', () => {
    expect(W.matchSegment({ at: at('2026-11-30T22:59:00Z'), instants: one, graceMin: 5 })).toBeNull();
    expect(W.matchSegment({ at: at('2026-12-01T10:00:00Z'), instants: one, graceMin: 5 })).toBeNull();
  });
  test('붙은 구간 건너뜀: 쉬는 시간 재출근은 저녁 구간에 안 붙음(3시간 규칙)', () => {
    const matched = new Set([two[0].start_at.getTime()]);
    // 14:00 KL(06:00Z) 재출근 — 첫 구간은 이미 붙음, 둘째 시작 17:00 의 3시간 전 = 14:00 → 붙음(정확히 경계)
    expect(W.matchSegment({ at: at('2026-12-01T05:30:00Z'), instants: two, matchedStarts: matched, graceMin: 5 })).toBeNull();
    const m = W.matchSegment({ at: at('2026-12-01T09:20:00Z'), instants: two, matchedStarts: matched, graceMin: 5 });
    expect(m.start).toBe('17:00');
    expect(m.lateMinutes).toBe(20);
  });
  test('자정 넘김 구간에 01:00 출근', () => {
    const night = [W.segmentInstants('2026-12-01', { start: '18:00', end: '02:00' }, TZ)];   // 10:00Z–18:00Z
    expect(W.matchSegment({ at: at('2026-12-01T17:00:00Z'), instants: night, graceMin: 5 }).lateMinutes).toBe(420);
  });
});

describe('liveState', () => {
  const one = [W.segmentInstants('2026-12-01', { start: '10:00', end: '18:00' }, TZ)];
  const none = new Set();
  test('upcoming → due → not_in → missed', () => {
    expect(W.liveState({ instants: one, matchedStarts: none, now: at('2026-12-01T01:00:00Z'), graceMin: 5 }).state).toBe('upcoming');
    expect(W.liveState({ instants: one, matchedStarts: none, now: at('2026-12-01T02:03:00Z'), graceMin: 5 }).state).toBe('due');
    const n = W.liveState({ instants: one, matchedStarts: none, now: at('2026-12-01T02:30:00Z'), graceMin: 5 });
    expect(n).toMatchObject({ state: 'not_in', late_by: 30 });
    expect(W.liveState({ instants: one, matchedStarts: none, now: at('2026-12-01T11:00:00Z'), graceMin: 5 }).state).toBe('missed');
  });
  test('붙음 → done · 열림 → working', () => {
    const m = new Set([one[0].start_at.getTime()]);
    expect(W.liveState({ instants: one, matchedStarts: m, now: at('2026-12-01T11:00:00Z'), graceMin: 5 }).state).toBe('done');
    expect(W.liveState({ instants: one, matchedStarts: m, now: at('2026-12-01T05:00:00Z'), graceMin: 5, hasOpen: true }).state).toBe('working');
  });
});

describe('weekStart', () => {
  test('월요일', () => {
    expect(W.weekStart('2026-11-29')).toBe('2026-11-23'); // 일
    expect(W.weekStart('2026-11-24')).toBe('2026-11-23'); // 화
    expect(W.weekStart('2026-11-23')).toBe('2026-11-23'); // 월
  });
});

describe('computeLeaveDays dayOverrides', () => {
  const base = { start: '2026-11-30', end: '2026-12-04', holidays: ['2026-12-02'], restDays: [3] }; // 월~금, 수=12-02(휴일·쉬는 요일 둘 다)… 쉬는 요일 3=수
  test('인자 없으면 기존 결과 그대로', () => {
    expect(computeLeaveDays(base).days).toBe(4);
    expect(computeLeaveDays({ ...base, dayOverrides: {} }).days).toBe(4);
  });
  test("'off' 빠짐 · 휴일+'work' 들어감", () => {
    expect(computeLeaveDays({ ...base, dayOverrides: { '2026-12-01': 'off' } }).days).toBe(3);
    expect(computeLeaveDays({ ...base, dayOverrides: { '2026-12-02': 'work' } }).days).toBe(5);
  });
});

describe('근무지원 place (2026-11-29)', () => {
  const base = { date: '2026-12-01', restDays: [], shiftTimes: { 2: [{ start: '10:00', end: '18:00' }] } };
  test('override + work_restaurant_id → place 나옴', () => {
    const d = W.resolveDay({ ...base, override: { is_off: false, segments: [{ start: '10:00', end: '18:00' }], work_restaurant_id: 3 } });
    expect(d.kind).toBe('work'); expect(d.place).toBe(3);
  });
  test('is_off + work_restaurant_id → place null', () => {
    expect(W.resolveDay({ ...base, override: { is_off: true, segments: [], work_restaurant_id: 3 } }).place).toBeNull();
  });
  test('승인 휴가 + override place → null', () => {
    const d = W.resolveDay({ ...base, override: { is_off: false, segments: [], work_restaurant_id: 3 }, leave: { id: 1 } });
    expect(d.kind).toBe('leave'); expect(d.place).toBeNull();
  });
  test('주간 기본 = place null', () => {
    expect(W.resolveDay(base).place).toBeNull();
  });
});
