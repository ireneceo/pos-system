/**
 * 화면 매출 정의(utils/orderRevenue) — 스탭밀 빼기가 서버 utils/staffMealAllowance.revenuePart 와 같은 값인지 (2026-12-15)
 * 같은 사례를 서버 jest tests/staff-meal-revenue-sql.test.js 가 SQL 과 대조한다.
 */
import { isSalesOrder, isReceivedOrder, isRevenueOrder, orderRevenueAmount, orderRevenueShare } from '../orderRevenue';

const o = (extra: any) => ({ status: 'completed', is_deleted: false, total_amount: '20.00', staff_meal_amount: null, payment_method: 'cash', ...extra });

describe('orderRevenue — 스탭밀 빼기', () => {
  it('보통 주문은 전액 · 매출 주문', () => {
    expect(orderRevenueAmount(o({}))).toBeCloseTo(20);
    expect(isSalesOrder(o({}))).toBe(true);
  });

  it('대표 결제수단 staffMeal(옛 주문) = 매출 0 · 매출 주문 아님', () => {
    const x = o({ payment_method: 'staffMeal' });
    expect(orderRevenueAmount(x)).toBe(0);
    expect(isSalesOrder(x)).toBe(false);
    expect(isRevenueOrder(x)).toBe(true); // 상태로는 완료 — 활동 지표엔 남는다
  });

  it('섞인 주문(회사 부담 15 / 22) = 7 · 건수 1', () => {
    const x = o({ total_amount: '22.00', staff_meal_amount: '15.00', payment_method: 'cash' });
    expect(orderRevenueAmount(x)).toBeCloseTo(7);
    expect(orderRevenueShare(x)).toBeCloseTo(7 / 22);
    expect(isSalesOrder(x)).toBe(true);
  });

  it('회사 부담이 전액 이상이면 매출 0 · 매출 주문 아님', () => {
    const x = o({ staff_meal_amount: '25.00', payment_method: 'staffMeal' });
    expect(orderRevenueAmount(x)).toBe(0);
    expect(isSalesOrder(x)).toBe(false);
  });

  it('staff_meal_amount 0 이면 대표 수단이 staffMeal 이어도 칸 값을 따른다(서버와 같음)', () => {
    expect(orderRevenueAmount(o({ staff_meal_amount: '0', payment_method: 'staffMeal' }))).toBeCloseTo(20);
  });

  it('0원 주문: staffMeal 이면 매출 주문 아님 · 아니면 매출 주문(0원)', () => {
    expect(isSalesOrder(o({ total_amount: '0', payment_method: 'staffMeal' }))).toBe(false);
    expect(isSalesOrder(o({ total_amount: '0' }))).toBe(true);
  });

  it('취소·삭제·대기 주문은 매출 주문 아님', () => {
    expect(isSalesOrder(o({ status: 'cancelled' }))).toBe(false);
    expect(isSalesOrder(o({ is_deleted: true }))).toBe(false);
    expect(isSalesOrder(o({ status: 'pending' }))).toBe(false);
    expect(isSalesOrder(o({ status: 'served' }))).toBe(true);
  });

  it('받은 주문 = 진행 중 포함 · 취소·삭제·전부 스탭밀 제외 (전체 주문 수)', () => {
    expect(isReceivedOrder(o({}))).toBe(true);
    expect(isReceivedOrder(o({ status: 'pending' }))).toBe(true);
    expect(isReceivedOrder(o({ status: 'cancelled' }))).toBe(false);
    expect(isReceivedOrder(o({ is_deleted: 1 }))).toBe(false);
    expect(isReceivedOrder(o({ payment_method: 'staffMeal' }))).toBe(false);
    expect(isReceivedOrder(o({ status: 'pending', payment_method: 'staffMeal' }))).toBe(false);
    expect(isReceivedOrder(o({ total_amount: '22.00', staff_meal_amount: '15.00' }))).toBe(true); // 섞인 주문은 1건
  });

  it('서버 revenuePart 와 같은 값', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { revenuePart } = require('../../../../dev-backend/utils/staffMealAllowance');
    const cases = [
      o({}), o({ payment_method: 'staffMeal' }), o({ total_amount: '22', staff_meal_amount: '15' }),
      o({ staff_meal_amount: '25', payment_method: 'staffMeal' }), o({ staff_meal_amount: '0', payment_method: 'staffMeal' }),
      o({ total_amount: '0', payment_method: 'staffMeal' }), o({ total_amount: '0' }), o({ total_amount: '13.5', staff_meal_amount: '13.5', payment_method: 'card' })
    ];
    for (const c of cases) {
      const s = revenuePart(c);
      expect(orderRevenueAmount(c)).toBeCloseTo(s.amount, 6);
      expect(orderRevenueShare(c) > 1e-9).toBe(s.counts);
    }
  });
});
