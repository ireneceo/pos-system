import { computeRestaurantMetrics, summarize } from '../brandPerformanceMath';
import { localDateKey, localHour, previousPeriod, fetchWindow, shiftDateKey } from '../orderLocalTime';

const KL = 'Asia/Kuala_Lumpur';
const rest = (id: number) => ({ id, name: 'R' + id, brandId: 1, brandName: 'B', brandCode: 'B', currency: 'MYR', timeZone: KL });
const o = (rid: number, createdAt: string, amt: number, extra: any = {}) =>
  ({ restaurant_id: rid, createdAt, total_amount: String(amt), status: 'completed', ...extra });

describe('orderLocalTime', () => {
  test('KL 00:30 주문(UTC 전날 16:30)은 KL 그날', () => {
    expect(localDateKey('2026-10-31T16:30:00.000Z', KL)).toBe('2026-11-01');
    expect(localHour('2026-10-31T16:30:00.000Z', KL)).toBe(0);
  });
  test('이전 기간 = 같은 길이 바로 앞 · 서버 창은 앞뒤 하루', () => {
    expect(previousPeriod('2026-10-03', '2026-11-01')).toEqual({ start: '2026-09-03', end: '2026-10-02' });
    expect(previousPeriod('2026-11-01', '2026-11-01')).toEqual({ start: '2026-10-31', end: '2026-10-31' });
    expect(fetchWindow('2026-09-03', '2026-11-01')).toEqual({ start_date: '2026-09-02', end_date: '2026-11-02' });
    expect(shiftDateKey('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('brandPerformanceMath', () => {
  const range = { start: '2026-11-01', end: '2026-11-01' };
  test('경계: KL 오늘 00:30 → 오늘 · KL 어제 07:30(UTC 그제 23:30) → 이전 기간', () => {
    const [m] = computeRestaurantMetrics([rest(1)], [
      o(1, '2026-10-31T16:30:00.000Z', 10),
      o(1, '2026-10-30T23:30:00.000Z', 40)
    ], range);
    expect(m.completedOrders).toBe(1);
    expect(m.sales).toBe(10);
    expect(m.previousSales).toBe(40);
    expect(m.growth).toBe(-75);
  });
  test('served 포함 · cancelled 제외 · 삭제 제외 · 취소만 한 손님은 손님 아님', () => {
    const [m] = computeRestaurantMetrics([rest(1)], [
      o(1, '2026-11-01T02:00:00Z', 10, { status: 'served', customer_id: 7 }),
      o(1, '2026-11-01T03:00:00Z', 99, { status: 'cancelled', customer_id: 8 }),
      o(1, '2026-11-01T04:00:00Z', 50, { is_deleted: 1, customer_id: 9 })
    ], range);
    expect(m.totalOrders).toBe(3);
    expect(m.completedOrders).toBe(1);
    expect(m.sales).toBe(10);
    expect(m.uniqueCustomers).toBe(1);
  });
  test('두 매장 같은 손님 = 총계 1 · 이행시간 주문 가중 · 이전 0 → null', () => {
    const rows = computeRestaurantMetrics([rest(1), rest(2)], [
      o(1, '2026-11-01T02:00:00Z', 10, { customer_id: 7, served_at: '2026-11-01T02:10:00Z' }),
      o(2, '2026-11-01T02:00:00Z', 20, { customer_id: 7, served_at: '2026-11-01T02:30:00Z' }),
      o(2, '2026-11-01T03:00:00Z', 30, { served_at: '2026-11-01T03:30:00Z' }),
      o(2, '2026-11-01T04:00:00Z', 40, { served_at: '2026-11-01T04:30:00Z' })
    ], range);
    const s = summarize(rows);
    expect(rows[0].uniqueCustomers + rows[1].uniqueCustomers).toBe(2);
    expect(s.totalCustomers).toBe(1);
    expect(s.overallAvgServiceTime).toBe(Math.round((10 + 30 + 30 + 30) / 4)); // 25 (단순평균이면 20)
    expect(s.overallGrowth).toBeNull();
    expect(s.totalSales).toBe(100);
    expect(s.overallAvgOrder).toBe(25);
    expect(s.maxOrderValue).toBe(40);
  });
  test('전체 매출 = 받은 주문 모두(진행 중 포함 · 취소/삭제 제외) · 날짜는 매출과 같은 createdAt', () => {
    const [m] = computeRestaurantMetrics([rest(1)], [
      o(1, '2026-11-01T02:00:00Z', 10, { status: 'completed' }),
      o(1, '2026-11-01T03:00:00Z', 20, { status: 'pending' }),
      o(1, '2026-11-01T03:10:00Z', 5, { status: 'outstanding' }),
      o(1, '2026-11-01T03:30:00Z', 99, { status: 'cancelled' }),
      o(1, '2026-11-01T04:00:00Z', 50, { status: 'preparing', is_deleted: true }),
      // 어제 받아 오늘 올라온 완료 주문: 매출과 전체 매출에 «같이» 들어간다 — 한쪽에만 들어가면 매출이 더 커진다
      o(1, '2026-11-01T05:00:00Z', 70, { status: 'completed', order_date: '2026-10-31T10:00:00Z' })
    ], range);
    expect(m.sales).toBe(80);
    expect(m.orderValue).toBe(105);
    expect(m.orderValueCount).toBe(4);
    const s = summarize([m, ...computeRestaurantMetrics([rest(2)], [o(2, '2026-11-01T02:00:00Z', 2, { status: 'served' })], range)]);
    expect(s.totalOrderValue).toBe(107);
    expect(s.totalOrderValueCount).toBe(5);
  });
  test('스탭밀은 매출·전체 매출 둘 다에서 빠진다 — 운영 매장 29 2026-12-30 모양(50.20 > 29.80 이던 것)', () => {
    const [m] = computeRestaurantMetrics([rest(1)], [
      o(1, '2026-11-01T02:00:00Z', 29.8, { payment_method: 'card' }),
      o(1, '2026-11-01T02:10:00Z', 20.4, { payment_method: 'staffMeal', staff_meal_amount: 20.4 }),
      o(1, '2026-11-01T02:20:00Z', 50, { payment_method: 'cash', staff_meal_amount: 20 }),
      o(1, '2026-11-01T02:30:00Z', 14.9, { status: 'pending', payment_method: 'staffMeal' }),
      o(1, '2026-11-01T02:40:00Z', 16.9, { status: 'pending', payment_method: 'card' })
    ], range);
    expect(m.sales).toBe(59.8);
    expect(m.completedOrders).toBe(2);
    expect(m.orderValue).toBe(76.7);
    expect(m.orderValueCount).toBe(3);
  });
  test('매출은 전체 매출보다 클 수 없다 — 상태·스탭밀·삭제·날짜를 섞은 500묶음', () => {
    const st = ['completed', 'served', 'pending', 'preparing', 'ready', 'outstanding', 'cancelled'];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    for (let i = 0; i < 500; i++) {
      const list = Array.from({ length: 1 + rnd(8) }, () => o(1, `2026-11-0${1 + rnd(2)}T0${rnd(9)}:00:00Z`, 1 + rnd(100), {
        status: st[rnd(7)], is_deleted: rnd(5) === 0, order_date: `2026-11-0${1 + rnd(2)}T0${rnd(9)}:00:00Z`,
        payment_method: rnd(4) === 0 ? 'staffMeal' : 'cash', staff_meal_amount: rnd(3) === 0 ? rnd(60) : null
      }));
      const [m] = computeRestaurantMetrics([rest(1)], list, range);
      expect(m.sales).toBeLessThanOrEqual(m.orderValue);
      expect(m.completedOrders).toBeLessThanOrEqual(m.orderValueCount);
    }
  });
  test('Max Fulfillment = 매출 주문 중 가장 오래 걸린 분 · 없으면 0', () => {
    const rows = computeRestaurantMetrics([rest(1), rest(2), rest(3)], [
      o(1, '2026-11-01T02:00:00Z', 10, { served_at: '2026-11-01T02:10:00Z' }),
      o(1, '2026-11-01T03:00:00Z', 10, { served_at: '2026-11-01T03:47:20Z' }),
      o(1, '2026-11-01T04:00:00Z', 10, { status: 'cancelled', served_at: '2026-11-01T09:00:00Z' }),
      o(2, '2026-11-01T02:00:00Z', 10, { status: 'served', served_at: '2026-11-01T03:05:00Z' }),
      o(3, '2026-11-01T02:00:00Z', 10)
    ], range);
    expect(rows[0].maxServiceTime).toBe(47);
    expect(rows[0].avgServiceTime).toBe(Math.round((10 + 47 + 20 / 60) / 2));
    expect(rows[1].maxServiceTime).toBe(65);
    expect(rows[2].maxServiceTime).toBe(0);
    expect(summarize(rows).overallMaxServiceTime).toBe(65);
    expect(summarize([]).overallMaxServiceTime).toBe(0);
  });
});
