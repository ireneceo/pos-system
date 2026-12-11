// 인쇄 지킴이 판정 (2026-11-13 · .claude/fable-design-20261113-print-monitoring.md §6-4)
const fs = require('fs');
const path = require('path');
const { findPrinterSetupGaps } = require('../utils/printerSetupGaps');
const { judge, cmpVersion } = require('../services/printWatch');
const { buildRow } = require('../middleware/printTraceTee');

const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/printer-setup-gaps.json'), 'utf8'));
describe('setup_gap 판정 — 화면판과 같은 fixture', () => {
  for (const c of cases) test(c.name, () => expect(findPrinterSetupGaps(c.settings, c.mode, c.active || null)).toEqual(c.expect));
});

const autoOn = { kitchenPrinter: { enabled: true, autoPrint: true, method: 'rawbt' } };
const autoOff = { kitchenPrinter: { enabled: true, autoPrint: false, method: 'rawbt' } };
const codes = (f) => f.map((x) => x.code);

describe('규칙 6개 — 걸림 / 안 걸림', () => {
  test('setup_gap 걸림·안 걸림', () => {
    const ps = { ...autoOn, kitchenStationPrinters: { 24: { address: '', method: 'qztray', stationName: 'Noodles' } } };
    expect(judge({ ps, activeStations: [{ id: 24, name: 'Noodles' }] })[0]).toMatchObject({ code: 'setup_gap', severity: 'critical', evidence: { kitchens: ['Noodles'] } });
    expect(codes(judge({ ps: autoOn, activeStations: [] }))).not.toContain('setup_gap');
  });
  test('print_failures 1~4 warn · 5 이상 critical · 0 없음', () => {
    expect(judge({ ps: autoOn, failures: [{ reason_code: 'PRINTER_NOT_FOUND', intended_printer: '(default)', n: 2 }] })[0]).toMatchObject({ code: 'print_failures', severity: 'warn' });
    expect(judge({ ps: autoOn, failures: [{ reason_code: 'X', n: 3 }, { reason_code: 'Y', n: 2 }] })[0]).toMatchObject({ code: 'print_failures', severity: 'critical', evidence: { count: 5 } });
    expect(codes(judge({ ps: autoOn, failures: [] }))).not.toContain('print_failures');
  });
  test('unprinted_orders — 자동 인쇄 켜짐에서만 (수동 인쇄 매장은 안 걸림)', () => {
    const unprinted = { count: 2, orders: ['A-1', 'A-2'] };
    expect(codes(judge({ ps: autoOn, unprinted }))).toContain('unprinted_orders');
    expect(codes(judge({ ps: autoOff, unprinted }))).not.toContain('unprinted_orders');
    expect(codes(judge({ ps: autoOn, unprinted: { count: 0 } }))).not.toContain('unprinted_orders');
  });
  test('multi_auto_print 2대 이상만', () => {
    expect(codes(judge({ ps: autoOn, autoDevices: [{ label: 'a' }, { label: 'b' }] }))).toContain('multi_auto_print');
    expect(codes(judge({ ps: autoOn, autoDevices: [{ label: 'a' }] }))).not.toContain('multi_auto_print');
  });
  test('old_app — 안드로이드 앱 0.4.1 미만만', () => {
    expect(codes(judge({ ps: autoOn, appDevices: [{ platform: 'android-app', app_version: '0.3.4' }] }))).toContain('old_app');
    expect(codes(judge({ ps: autoOn, appDevices: [{ platform: 'android-app', app_version: '0.4.1' }, { platform: 'android-app', app_version: '0.10.0' }] }))).not.toContain('old_app');
    expect(codes(judge({ ps: autoOn, appDevices: [{ platform: 'windows-app', app_version: '0.1.0' }] }))).not.toContain('old_app');
  });
  test('settings_blocked 3회 이상만 · info', () => {
    expect(judge({ ps: autoOn, blocked: 3 })[0]).toMatchObject({ code: 'settings_blocked', severity: 'info' });
    expect(codes(judge({ ps: autoOn, blocked: 2 }))).not.toContain('settings_blocked');
  });
  test('버전 비교', () => {
    expect(cmpVersion('0.3.4', '0.4.1')).toBe(-1);
    expect(cmpVersion('0.10.0', '0.4.1')).toBe(1);
    expect(cmpVersion('0.4.1', '0.4.1')).toBe(0);
  });
});

describe('printTraceTee 기록 줄', () => {
  test('err= 에서 사유를 뽑고, 없으면 client_failed', () => {
    const req = { user: { id: 19, restaurant_id: 28 }, body: { type: 'raw', printer: '(default)', ok: false, info: 'ver=0.3.4 fmt=auto def= printer=(default) ok=false err=PRINTER_NOT_FOUND bytes=122' } };
    expect(buildRow(req)).toMatchObject({ restaurant_id: 28, outcome: 'failed', reason_code: 'PRINTER_NOT_FOUND', intended_printer: '(default)' });
    expect(buildRow({ user: { id: 1, restaurant_id: 5 }, body: { ok: false, type: 'consolidated', orderNumber: 'X-1' } })).toMatchObject({ reason_code: 'client_failed', order_number: 'X-1' });
  });
});

// ── 인쇄 성공 집계 (2026-12-06 · .claude/fable-design-20261206-print-success-log.md §6-4·5) ──
const sigOf = (o) => ({ orders: 0, confirmed: 0, retry: 0, backlog_skip: 0, app_ok: 0, app_fail: 0, still_waiting: 0, last_ok_at: null, ...o });

describe('no_success_signal — 성공 신호 없음', () => {
  const base = { ps: autoOn, countsMature: true, collectorDown: false };
  test('자동 인쇄 · 주문 5 · 찍음 0 → 걸림(warn)', () => {
    const f = judge({ ...base, signals: sigOf({ orders: 5 }) }).find((x) => x.code === 'no_success_signal');
    expect(f).toMatchObject({ severity: 'warn', evidence: { signals: { orders: 5 } } });
  });
  test('찍음 1(confirmed 또는 앱 성공) → 안 걸림', () => {
    expect(codes(judge({ ...base, signals: sigOf({ orders: 9, confirmed: 1 }) }))).not.toContain('no_success_signal');
    expect(codes(judge({ ...base, signals: sigOf({ orders: 9, app_ok: 1 }) }))).not.toContain('no_success_signal');
  });
  test('주문 4건이면 안 걸림 · 자동 인쇄 꺼짐이면 안 걸림', () => {
    expect(codes(judge({ ...base, signals: sigOf({ orders: 4 }) }))).not.toContain('no_success_signal');
    expect(codes(judge({ ...base, ps: autoOff, signals: sigOf({ orders: 20 }) }))).not.toContain('no_success_signal');
  });
  test('집계 24시간 미만 · 집계 장치 고장이면 건너뜀', () => {
    expect(codes(judge({ ...base, countsMature: false, signals: sigOf({ orders: 20 }) }))).not.toContain('no_success_signal');
    expect(codes(judge({ ...base, collectorDown: true, signals: sigOf({ orders: 20 }) }))).not.toContain('no_success_signal');
  });
  test('다시 시도·넘김만 있으면 «찍음» 아님 → 걸림', () => {
    expect(codes(judge({ ...base, signals: sigOf({ orders: 6, retry: 6, backlog_skip: 2 }) }))).toContain('no_success_signal');
  });
});

describe('print_failures — 성공 수를 옆에 붙임 · 심각도 그대로', () => {
  test('signals 가 evidence 에 실림 · 4건 warn / 5건 critical 종전과 같음', () => {
    const s = sigOf({ orders: 30, confirmed: 28 });
    expect(judge({ ps: autoOn, signals: s, failures: [{ reason_code: 'X', n: 4 }] })[0]).toMatchObject({ code: 'print_failures', severity: 'warn', evidence: { count: 4, signals: { confirmed: 28 } } });
    expect(judge({ ps: autoOn, signals: s, failures: [{ reason_code: 'X', n: 5 }] })[0]).toMatchObject({ severity: 'critical' });
  });
  test('집계 장치 고장 판정: 주문 20+ 인데 건수 0', () => {
    const { isCollectorDown } = require('../services/printWatch');
    expect(isCollectorDown({ orders: 20, counts: 0 })).toBe(true);
    expect(isCollectorDown({ orders: 19, counts: 0 })).toBe(false);
    expect(isCollectorDown({ orders: 200, counts: 1 })).toBe(false);
  });
});

describe('printTraceTee 세기 — 200 만 · ok 정확히 true/false 만', () => {
  const { EventEmitter } = require('events');
  const printCounters = require('../utils/printCounters');
  const run = (method, path, body, status, user = { id: 1, restaurant_id: 77 }) => {
    const { printTraceTee } = require('../middleware/printTraceTee');
    const res = new EventEmitter(); res.statusCode = status;
    const req = { method, path, body, user };
    const seen = [];
    const orig = printCounters.bump;
    printCounters.bump = (rid, kind) => { seen.push([rid, kind]); return true; };
    try { printTraceTee(req, res, () => {}); res.emit('finish'); } finally { printCounters.bump = orig; }
    return seen;
  };
  test('PATCH printed / print-rearm / print-dismiss 200 → 각 종류 +1', () => {
    expect(run('PATCH', '/api/orders/12/printed', {}, 200)).toEqual([[77, 'confirmed']]);
    expect(run('PATCH', '/api/orders/12/print-rearm', {}, 200)).toEqual([[77, 'retry']]);
    expect(run('PATCH', '/api/orders/12/print-dismiss', {}, 200)).toEqual([[77, 'backlog_skip']]);
  });
  test('403·404·401 · 다른 경로 · 매장 없는 토큰은 안 셈', () => {
    expect(run('PATCH', '/api/orders/12/printed', {}, 403)).toEqual([]);
    expect(run('PATCH', '/api/orders/12/print-rearm', {}, 404)).toEqual([]);
    expect(run('PATCH', '/api/orders/12/station-printed', {}, 200)).toEqual([]);
    expect(run('PATCH', '/api/orders/12/printed', {}, 200, { id: 1 })).toEqual([]);
    expect(run('PATCH', '/api/orders/12/printed', {}, 401, undefined)).toEqual([]);
  });
  test('print-debug: ok:true → app_ok · ok 없음 → 안 셈 · 익명 → 안 셈', () => {
    expect(run('POST', '/api/orders/print-debug', { ok: true }, 200)).toEqual([[77, 'app_ok']]);
    expect(run('POST', '/api/orders/print-debug', { type: 'route-qz' }, 200)).toEqual([]);
    expect(run('POST', '/api/orders/print-debug', { ok: 'true' }, 200)).toEqual([]);
    expect(run('POST', '/api/orders/print-debug', { ok: true }, 401, undefined)).toEqual([]);
  });
});

describe('printCounters — 더하기 · 쓰기 실패 시 다음 회에 다시', () => {
  const pc = require('../utils/printCounters');
  afterEach(() => pc._setWriter(null));
  test('같은 매장·시간·종류는 한 줄로 합쳐 저장', async () => {
    const got = [];
    pc._setWriter(async (rows) => { got.push(...rows); });
    const t = new Date('2026-12-06T10:15:00Z');
    pc.bump(5, 'confirmed', t); pc.bump(5, 'confirmed', new Date('2026-12-06T10:40:00Z')); pc.bump(5, 'retry', t); pc.bump(5, 'nope', t);
    expect(await pc.flush()).toBe(2);
    const c = got.find((r) => r.kind === 'confirmed');
    expect(c.n).toBe(2); expect(c.hour.toISOString()).toBe('2026-12-06T10:00:00.000Z'); expect(c.last.toISOString()).toBe('2026-12-06T10:40:00.000Z');
  });
  test('쓰기가 던지면 버리지 않고 남겨 둠 → 다음 회에 함께 저장', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    pc._setWriter(async () => { throw new Error('db down'); });
    pc.bump(6, 'app_fail', new Date('2026-12-06T11:00:00Z'));
    expect(await pc.flush()).toBe(-1);
    expect(pc._pendingSize()).toBe(1);
    const got = [];
    pc._setWriter(async (rows) => { got.push(...rows); });
    pc.bump(6, 'app_fail', new Date('2026-12-06T11:05:00Z'));
    expect(await pc.flush()).toBe(1);
    expect(got[0].n).toBe(2);
    warn.mockRestore();
  });
});
