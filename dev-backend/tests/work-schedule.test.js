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

describe('근무표 보드 — 계획 시간(식사 뺀 것) · .claude/fable-design-20261129-roster-board.md §3-2', () => {
  const B = [{ from: '14:00', to: '17:00', minutes: 40 }, { from: '20:00', to: '22:00', minutes: 20 }];
  const seg = (a, b) => ({ start: a, end: b });
  test.each([
    ['09:30–20:30 Open', [seg('09:30', '20:30')], 660, 600],
    ['11:00–22:00 Close', [seg('11:00', '22:00')], 660, 600],
    ['11:00–21:30', [seg('11:00', '21:30')], 630, 570],
    ['11:00–21:00', [seg('11:00', '21:00')], 600, 540],
    ['09:30–13:00 겹침 0', [seg('09:30', '13:00')], 210, 210],
    ['14:00–14:30 겹침 30<40', [seg('14:00', '14:30')], 30, 30],
    ['11:00–20:10 20분 안 뺌', [seg('11:00', '20:10')], 550, 510],
    ['10–15 + 17–22', [seg('10:00', '15:00'), seg('17:00', '22:00')], 600, 540],
    ['18:00–02:00 자정 넘김', [seg('18:00', '02:00')], 480, 460],
  ])('%s', (_n, segs, gross, net) => {
    expect(W.plannedMinutes(segs, B)).toEqual({ gross, net });
  });
  test('식사 규칙 없음 → net = gross', () => {
    expect(W.plannedMinutes([seg('09:30', '20:30')], [])).toEqual({ gross: 660, net: 660 });
  });
  const work = (segs) => ({ kind: 'work', segments: segs });
  const off = { kind: 'rest', segments: [] };
  test('주: Yuki(Open×2 + 11–21:30×4 + Off) = 58 h · 64 h incl. meals · 6 days', () => {
    const days = [work([seg('09:30', '20:30')]), work([seg('11:00', '21:30')]), work([seg('11:00', '21:30')]), work([seg('11:00', '21:30')]), work([seg('11:00', '21:30')]), off, work([seg('09:30', '20:30')])];
    expect(W.weekTotals(days, B)).toEqual({ work_days: 6, gross_minutes: 3840, net_minutes: 3480, unset_days: 0 });
  });
  test('주: Shakill(Open×5 + Close×1 + Off) = 60 h · 66 h · 6 days', () => {
    const o = work([seg('09:30', '20:30')]);
    const days = [off, o, o, o, o, o, work([seg('11:00', '22:00')])];
    expect(W.weekTotals(days, B)).toEqual({ work_days: 6, gross_minutes: 3960, net_minutes: 3600, unset_days: 0 });
  });
  test('weekTotals: 휴가·휴일·쉬는 날 0 · 시간 미정 근무 = unset · 다른 매장 날 포함', () => {
    const days = [{ kind: 'leave', segments: [] }, { kind: 'holiday', segments: [] }, off, work([]), { kind: 'work', segments: [seg('09:30', '20:30')], place: 39 }];
    expect(W.weekTotals(days, B)).toEqual({ work_days: 1, gross_minutes: 660, net_minutes: 600, unset_days: 1 });
  });
  test('normalizeSegments: shift 없음 → 키 start,end 뿐 · 형식 맞으면 유지 · 이상하면 버림', () => {
    expect(Object.keys(W.normalizeSegments([seg('09:30', '20:30')]).segments[0])).toEqual(['start', 'end']);
    expect(W.normalizeSegments([{ ...seg('09:30', '20:30'), shift: 'p3k9' }]).segments[0].shift).toBe('p3k9');
    for (const bad of ['<b>', 12, 'abcdefghijklm', 'A1', 'x']) {
      expect(W.normalizeSegments([{ ...seg('09:30', '20:30'), shift: bad }]).segments[0]).toEqual(seg('09:30', '20:30'));
    }
  });
});

describe('주간 근무지 shift_places (2026-12-19 · fable-design-20261219-ioi-roster-load §3 수정 B)', () => {
  const cafe = { start: '11:00', end: '21:30' };
  const weekly = { restDays: [6], shiftTimes: { 2: [cafe], 0: [{ start: '09:30', end: '20:30' }] }, shiftPlaces: { 2: 10 } };
  test('주간 근무 요일에 place 가 나옴 · 다른 요일은 null', () => {
    expect(W.resolveDay({ date: '2027-01-05', ...weekly })).toMatchObject({ kind: 'work', source: 'weekly', place: 10 }); // 화
    expect(W.resolveDay({ date: '2027-01-03', ...weekly }).place).toBeNull(); // 일
  });
  test('«이 날만» 줄이 이김 — 근무지 없는 줄이면 집 매장', () => {
    const d = W.resolveDay({ date: '2027-01-05', ...weekly, override: { is_off: false, segments: [cafe], work_restaurant_id: null } });
    expect(d.source).toBe('override'); expect(d.place).toBeNull();
    expect(W.resolveDay({ date: '2027-01-05', ...weekly, override: { is_off: false, segments: [cafe], work_restaurant_id: 7 } }).place).toBe(7);
  });
  test('쉬는 요일·휴일·휴가는 place 없음', () => {
    expect(W.resolveDay({ date: '2027-01-09', ...weekly, shiftPlaces: { 6: 10 } }).place).toBeNull(); // 토 = 쉼
    expect(W.resolveDay({ date: '2027-01-05', ...weekly, isHoliday: true }).place).toBeNull();
    expect(W.resolveDay({ date: '2027-01-05', ...weekly, leave: { id: 1 } }).place).toBeNull();
  });
  test('buildWeekly — place 받음 · 쉬는 날 place 버림 · 시간 없이 근무지만 · 잘못된 값 거부', () => {
    const w = W.buildWeekly({ 2: { segments: [cafe], place: 10 }, 3: { place: 10 }, 6: { off: true, place: 10 } });
    expect(w).toEqual({ rest_days: [6], shift_times: { 2: [cafe] }, shift_places: { 2: 10, 3: 10 } });
    expect(W.buildWeekly({ 2: { segments: [cafe], place: 'x' } }).error).toBe('INVALID_PLACE');
    expect(W.buildWeekly({ 2: {} }).error).toBe('INVALID_DAY');
    expect(W.buildWeekly({ 2: { segments: [cafe] } }).shift_places).toEqual({});
  });
  test('cleanShiftPlaces — 쉬는 요일 근무지 지움', () => {
    expect(W.cleanShiftPlaces([3], { 2: 10, 3: 10, 4: 'x' })).toEqual({ 2: 10 });
  });
});

// ── 근무표와 다름 (2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §8-1 검산표) ──
describe('clockVerdict — 검산표 (grace 5 · diffMin 120 · 10:00–18:00 집 매장)', () => {
  const D = '2027-01-05';
  const B = 10;
  const t = (hhmm) => new Date(`${D}T${hhmm}:00+08:00`);
  const seg = (start, end, place = null) => ({ ...W.segmentInstants(D, { start, end }, TZ), date: D, place_id: place });
  const base = { instants: [seg('10:00', '18:00')], matchedStarts: new Set(), graceMin: 5, diffMin: 120, flex: false, today: D, dayKind: 'work', halfLeave: false, dayPlace: null, actualPlace: null };
  const run = (hhmm, over = {}) => {
    const v = W.clockVerdict({ ...base, ...over, at: t(hhmm) });
    return [v.late_minutes, v.plan_diff, v.scheduled_start_at ? new Date(v.scheduled_start_at).getTime() : null, v.planned_place];
  };
  const S10 = t('10:00').getTime();
  const cafe = { instants: [seg('11:00', '21:30', B)], dayPlace: B };
  const split = { instants: [seg('10:00', '14:00'), seg('17:00', '21:00')] };
  const none = [null, null, null, null];
  test.each([
    ['1 집 10:04', '10:04', {}, [0, null, S10, null]],
    ['2 10:18', '10:18', {}, [18, null, S10, null]],
    ['3 11:59', '11:59', {}, [119, null, S10, null]],
    ['4 12:00', '12:00', {}, [null, 'time', S10, null]],
    ['5 07:00', '07:00', {}, [0, null, S10, null]],
    ['6 06:59', '06:59', {}, [null, 'time', S10, null]],
    ['7 18:00', '18:00', {}, [null, 'time', S10, null]],
    ['8 B 태블릿 10:02', '10:02', { actualPlace: B }, [null, 'place', null, null]],
    ['9 근무표 B · 집 태블릿', '15:00', cafe, [null, 'place', null, B]],
    ['10 9번을 자기 폰', '15:00', { ...cafe, actualPlace: undefined }, [null, 'time', t('11:00').getTime(), null]],
    ['11 쉬는 날', '10:00', { instants: [], dayKind: 'rest' }, [null, 'rest', null, null]],
    ['11 휴일', '10:00', { instants: [], dayKind: 'holiday' }, [null, 'holiday', null, null]],
    ['11 휴가', '10:00', { instants: [], dayKind: 'leave' }, [null, 'leave', null, null]],
    ['12 반차', '10:00', { instants: [], dayKind: 'leave', halfLeave: true }, none],
    ['13 유연', '10:40', { flex: true }, [null, 'flex', S10, null]],
    ['14 유연 · B', '10:40', { flex: true, actualPlace: B }, [null, 'place', null, null]],
    ['15 두 구간 · 첫째 붙음', '14:30', { ...split, matchedStarts: new Set([S10]) }, [0, null, t('17:00').getTime(), null]],
    ['16 전부 붙음', '14:30', { matchedStarts: new Set([S10]) }, none],
    ['17 시간 미정 · 집', '10:00', { instants: [] }, none],
    ['17 시간 미정 · B', '10:00', { instants: [], actualPlace: B }, [null, 'place', null, null]],
    ['18 근무표 없음', '10:00', { instants: [], actualPlace: undefined }, none],
  ])('%s', (_n, hhmm, over, want) => { expect(run(hhmm, over)).toEqual(want); });

  const rec = (over) => ({ scheduled_start_at: t('10:00'), scheduled_end_at: t('18:00'), late_minutes: null, plan_diff: null, late_decided: null, ...over });
  const re = (r, hhmm) => { const v = W.reverdict({ rec: r, inAt: t(hhmm), graceMin: 5, diffMin: 120 }); return [v.late_minutes, v.plan_diff]; };
  test('reverdict', () => {
    expect(re(rec({ plan_diff: 'time' }), '10:10')).toEqual([10, null]);
    expect(re(rec({ late_minutes: 18 }), '13:00')).toEqual([null, 'time']);
    expect(re(rec({ late_decided: 'not_late' }), '10:30')).toEqual([null, null]);
    expect(re(rec({ plan_diff: 'time', late_decided: 'late' }), '12:10')).toEqual([130, 'time']);
    expect(re(rec({ plan_diff: 'flex' }), '10:40')).toEqual([null, 'flex']);
    expect(re({ scheduled_start_at: null, late_minutes: null, plan_diff: 'place' }, '10:40')).toEqual([null, 'place']);
    expect(re(rec({}), '10:20')).toEqual([20, null]);
  });
});
