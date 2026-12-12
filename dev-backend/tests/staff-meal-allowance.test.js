/**
 * staff-meal-allowance.test.js — 스탭밀 한도 계산 계약 (docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §1-2 검산 사례 A~G)
 * 순수 함수만 — DB 안 씀.
 */
const { computeAllocation, parseLimit, sanitizeLimit, staffMealValue, revenueShare, personKey } = require('../utils/staffMealAllowance');

const L = (mode, amount = 15) => ({ mode, amount });
const item = (price, names) => ({ price, quantity: names.length, staff_names: names });

describe('스탭밀 한도 — 검산 사례', () => {
  test('A 1끼 · Ali 혼자 22 → 회사 15 · 직원 7', () => {
    const r = computeAllocation({ total: 22, items: [item(22, ['Ali'])], limit: L('per_meal') });
    expect(r.covered).toBe(15); expect(r.excess).toBe(7);
  });
  test('B 1끼 · Ali 12 → 회사 12 · 직원 0', () => {
    const r = computeAllocation({ total: 12, items: [item(12, ['Ali'])], limit: L('per_meal') });
    expect(r.covered).toBe(12); expect(r.excess).toBe(0);
  });
  test('C 1끼 · 한 주문 Ali 22 + Siti 10 → 회사 25 · 직원 7', () => {
    const r = computeAllocation({ total: 32, items: [item(22, ['Ali']), item(10, ['Siti'])], limit: L('per_meal') });
    expect(r.covered).toBe(25); expect(r.excess).toBe(7);
    expect(r.people.map((p) => p.covered)).toEqual([15, 10]);
  });
  test('D 1일 · Ali 점심 12 → 저녁 12 : 점심 12/0 · 저녁 3/9', () => {
    const lunch = computeAllocation({ total: 12, items: [item(12, ['Ali'])], limit: L('per_day'), usedByKey: {} });
    expect(lunch.covered).toBe(12); expect(lunch.excess).toBe(0);
    const dinner = computeAllocation({ total: 12, items: [item(12, ['Ali'])], limit: L('per_day'), usedByKey: { [personKey('Ali')]: 12 } });
    expect(dinner.covered).toBe(3); expect(dinner.excess).toBe(9);
  });
  test('E 1일 · 이미 15 사용 → 새 8 은 전액 직원', () => {
    const r = computeAllocation({ total: 8, items: [item(8, ['Ali'])], limit: L('per_day'), usedByKey: { [personKey('ali')]: 15 } });
    expect(r.covered).toBe(0); expect(r.excess).toBe(8);
  });
  test('F 1일 · 점심 취소(사용액에서 빠짐) → 저녁 12 전액 회사', () => {
    const r = computeAllocation({ total: 12, items: [item(12, ['Ali'])], limit: L('per_day'), usedByKey: {} });
    expect(r.covered).toBe(12); expect(r.excess).toBe(0);
  });
  test('G 1끼 · 10+10 최종 23.20 (세금·봉사료) Ali·Siti → 11.60+11.60', () => {
    const r = computeAllocation({ total: 23.2, items: [item(10, ['Ali']), item(10, ['Siti'])], limit: L('per_meal') });
    expect(r.people.map((p) => p.share)).toEqual([11.6, 11.6]);
    expect(r.covered).toBe(23.2); expect(r.excess).toBe(0);
  });
});

describe('경계', () => {
  test('몫 합 = 최종 금액(반올림 3등분)', () => {
    const r = computeAllocation({ total: 10, items: [item(1, ['A', 'B', 'C'])], limit: L('per_meal', 100) });
    expect(r.people.reduce((s, p) => s + p.share, 0)).toBeCloseTo(10, 2);
    expect(r.covered).toBe(10);
  });
  test('이름 없는 품목 = 회사 부담 0', () => {
    const r = computeAllocation({ total: 20, items: [item(10, ['Ali']), { price: 10, quantity: 1 }], limit: L('per_meal') });
    expect(r.covered).toBe(10); expect(r.excess).toBe(10); expect(r.unassigned).toBe(10);
  });
  test('같은 사람 두 번(대소문자·공백) = 한 사람', () => {
    const r = computeAllocation({ total: 20, items: [item(10, ['Ali']), item(10, [' ali '])], limit: L('per_meal') });
    expect(r.people).toHaveLength(1); expect(r.covered).toBe(15);
  });
  test('한도 설정 — 없음/0/이상한 값은 none', () => {
    expect(parseLimit(null)).toEqual({ mode: 'none', amount: 0 });
    expect(parseLimit({ staffMeal: { limit: { mode: 'per_meal', amount: 0 } } }).mode).toBe('none');
    expect(parseLimit(JSON.stringify({ staffMeal: { limit: { mode: 'per_day', amount: '15' } } }))).toEqual({ mode: 'per_day', amount: 15 });
    expect(sanitizeLimit({ mode: 'weekly', amount: 5 }).mode).toBe('none');
    expect(sanitizeLimit({ mode: 'per_meal', amount: '' })).toEqual({ mode: 'per_meal', amount: 0 }); // 금액 넣기 전 — 저장은 남기되
    expect(parseLimit({ staffMeal: { limit: sanitizeLimit({ mode: 'per_meal', amount: -3 }) } }).mode).toBe('none'); // 읽을 땐 꺼짐
  });
  test('읽기 규칙 — 새 칸 우선 · 옛 주문은 대표 결제수단', () => {
    expect(staffMealValue({ payment_method: 'staffMeal', total_amount: 30, staff_meal_amount: null })).toBe(30);
    expect(staffMealValue({ payment_method: 'cash', total_amount: 22, staff_meal_amount: '15.00' })).toBe(15);
    expect(staffMealValue({ payment_method: 'cash', total_amount: 22, staff_meal_amount: null })).toBe(0);
    expect(revenueShare({ payment_method: 'cash', total_amount: 22, staff_meal_amount: 15 })).toBeCloseTo(7 / 22, 6);
    expect(revenueShare({ payment_method: 'staffMeal', total_amount: 22 })).toBe(0);
    expect(revenueShare({ payment_method: 'cash', total_amount: 22 })).toBe(1);
  });
});
