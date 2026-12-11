/**
 * 급여 계산 검산 C1~C18 — 설계 .claude/fable-design-20261205-payroll.md §2-7 (Fable 이 PDF 숫자로 직접 계산한 값).
 * 계산 한 곳 utils/payrollCalc.js. 하나라도 틀리면 돈이 틀린다.
 */
const P = require('../utils/payrollCalc');

const c = P.toCents;
const pay = (o) => ({ pay_type: 'monthly', monthly_cents: c('2200'), hourly_cents: 0, pct_milli: 0, ...o });
const sales = (...xs) => xs.reduce((s, x) => s + c(x), 0);

describe('payroll calc — Fable check cases', () => {
  test('C1 Sep 2026: 14,187.01 × 1% = 141.87 → 2,341.87', () => {
    const total = sales('5813.18', '2091.33', '6282.50');
    expect(total).toBe(1418701);
    const r = P.computeLine({ pay: pay({ pct_milli: P.toPctMilli('1') }), salesTotalCents: total });
    expect(r.incentive).toBe(14187);
    expect(r.net).toBe(234187);
    expect(r.blockers).toEqual([]);
  });

  test('C2 Apr 2026: 10,505.92 × 0.3% = 31.52 → 2,231.52', () => {
    const total = sales('5041.02', '1485.40', '3979.50');
    expect(total).toBe(1050592);
    const r = P.computeLine({ pay: pay({ pct_milli: P.toPctMilli('0.3') }), salesTotalCents: total });
    expect(r.incentive).toBe(3152);
    expect(r.net).toBe(223152);
  });

  test('C3 advance 500 + full payment → balance −500.00', () => {
    const [m] = P.runningBalance(0, [{ net: 223152, advances: 50000, payments: 223152 }]);
    expect(m.after).toBe(-50000);
  });

  test('C4 Oct 2025: 0% · −800 adjustment → 1,400.00 · paid 1,400 → balance 0', () => {
    const total = sales('8011.75', '1893.31', '1765.80');
    expect(total).toBe(1167086);
    const r = P.computeLine({ pay: pay({ pct_milli: 0 }), salesTotalCents: total, items: [{ kind: 'deduction', amount_cents: 80000 }] });
    expect(r.incentive).toBe(0);
    expect(r.net).toBe(140000);
    expect(r.adjustments).toBe(-80000);
    expect(P.runningBalance(0, [{ net: r.net, payments: 140000 }])[0].after).toBe(0);
  });

  test('C5 0.3% rounding — six months match the file', () => {
    const cases = [['12924.72', 3877], ['12574.03', 3772], ['11647.01', 3494], ['13703.07', 4111], ['12965.98', 3890], ['15194.16', 4558]];
    for (const [s, want] of cases) expect(P.incentiveCents(c(s), 300)).toBe(want);
  });

  test('C6 Sep 2026 with opening −500 and full payment → −500.00', () => {
    expect(P.runningBalance(-50000, [{ net: 234187, payments: 234187 }])[0].after).toBe(-50000);
  });

  test('C7 previous −500 · net 2,241.11 · paid 1,741.11 → 0.00', () => {
    expect(P.runningBalance(-50000, [{ net: 224111, payments: 174111 }])[0].after).toBe(0);
    expect(P.paymentOptions({ net: 224111, before: -50000 })).toEqual({ full: 224111, settle: 174111 });
  });

  test('C8 100.50 × 1% = 1.01 (float trap)', () => {
    expect(P.incentiveCents(c('100.50'), P.toPctMilli('1'))).toBe(101);
  });

  test('C9 hourly 9.50 × 725 min = 114.79', () => {
    expect(P.hourlyBaseCents(725, c('9.50'))).toBe(11479);
  });

  test('C10 hourly 12.00 · 270 + 480 min with 30 min meal overlap → 720 min · 144.00 (off: 750 · 150.00)', () => {
    const tz = 'Asia/Kuala_Lumpur';
    // 매장 시계 08:00–12:30 (270) + 14:00–22:00 (480) · 식사 18:00–19:00 30분 → 두 번째 구간에서 뺌
    const recs = [
      { clock_in_at: '2026-11-03T00:00:00Z', clock_out_at: '2026-11-03T04:30:00Z' },
      { clock_in_at: '2026-11-03T06:00:00Z', clock_out_at: '2026-11-03T14:00:00Z' },
    ];
    const breaks = [{ from: '18:00', to: '19:00', minutes: 30 }];
    const on = P.dayWorkMinutes(recs, { tz, breaks, unpaidMeal: true });
    expect(on.net).toBe(720);
    expect(P.hourlyBaseCents(on.net, c('12.00'))).toBe(14400);
    const off = P.dayWorkMinutes(recs, { tz, breaks, unpaidMeal: false });
    expect(off.net).toBe(750);
    expect(P.hourlyBaseCents(off.net, c('12.00'))).toBe(15000);
  });

  test('C11 unpaid leave 1.5 days ÷ 26 = 126.92 · ÷ 30 = 110.00', () => {
    expect(P.unpaidLeaveCents(c('2200'), 3, 26)).toBe(12692);
    expect(P.unpaidLeaveCents(c('2200'), 3, 30)).toBe(11000);
    const r = P.computeLine({ pay: pay({}), facts: { unpaid_leave_half_days: 3 }, opts: { divisor: 26 } });
    expect(r.unpaid_leave).toBe(12692);
    expect(r.net).toBe(220000 - 12692);
  });

  test('C12 monthly overtime 90 min × 1.5 = 23.80', () => {
    expect(P.overtimeCents({ payType: 'monthly', monthlyCents: c('2200'), minutes: 90, multiplier: 1.5 })).toBe(2380);
  });

  test('C13 hourly overtime 10.00 · 120 min × 1.5 = 10.00', () => {
    expect(P.overtimeCents({ payType: 'hourly', hourlyCents: c('10.00'), minutes: 120, multiplier: 1.5 })).toBe(1000);
  });

  test('C14 absent 2 days = 169.23', () => {
    expect(P.absenceCents(c('2200'), 2)).toBe(16923);
  });

  test('C15 C1 + employee EPF 242 · employer EPF 286 → net 2,099.87', () => {
    const r = P.computeLine({
      pay: pay({ pct_milli: 1000 }), salesTotalCents: 1418701,
      statutory: { epf_ee: c('242.00'), epf_er: c('286.00') },
    });
    expect(r.net).toBe(209987);
    expect(r.statutory_er).toBe(28600);
  });

  test('C16 % > 0 with empty sales blocks · 0 sales passes with 0.00', () => {
    const blocked = P.computeLine({ pay: pay({ pct_milli: 300 }), salesTotalCents: null });
    expect(blocked.blockers).toContain('SALES_REQUIRED');
    const zero = P.computeLine({ pay: pay({ pct_milli: 300 }), salesTotalCents: 0 });
    expect(zero.blockers).toEqual([]);
    expect(zero.incentive).toBe(0);
  });

  test('C17 open record counts 0 min · closed 480 · hourly 10 → 80.00 · 1 open', () => {
    const recs = [
      { clock_in_at: '2026-11-04T01:00:00Z', clock_out_at: '2026-11-04T09:00:00Z' },
      { clock_in_at: '2026-11-04T10:00:00Z', clock_out_at: null },
    ];
    const d = P.dayWorkMinutes(recs, { tz: 'Asia/Kuala_Lumpur' });
    expect(d.net).toBe(480);
    expect(d.open).toBe(1);
    expect(P.hourlyBaseCents(d.net, c('10'))).toBe(8000);
  });

  test('C18 deductions larger than earnings block with NEGATIVE_NET', () => {
    const r = P.computeLine({ pay: pay({}), items: [{ kind: 'deduction', amount_cents: c('2500') }] });
    expect(r.net).toBe(-30000);
    expect(r.blockers).toContain('NEGATIVE_NET');
  });

  test('toCents reads text exactly (no float drift)', () => {
    expect(c('2,341.87')).toBe(234187);
    expect(c('1.005')).toBe(101);
    expect(c('-500')).toBe(-50000);
    expect(c('abc')).toBeNull();
    expect(P.toPctMilli('0.125')).toBe(125);
  });
});
