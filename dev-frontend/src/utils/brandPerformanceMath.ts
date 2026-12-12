/**
 * 브랜드 Performance(Overview) 계산 — 순수 함수 (2026-11-01 Fable 설계
 * .claude/fable-design-20261101-brand-performance.md §2-3-8). 화면은 호출만 한다.
 *
 * 정의
 *   - 매출 주문 = isRevenueOrder (completed/served · 삭제 아님) — 서버 utils/revenueOrders 와 같다.
 *   - 기간 = 그 주문 매장 시간대의 createdAt 날짜가 [start, end] 안 (orderLocalTime).
 *   - Customers = 매출 주문의 고유 customer_id. 총계는 매장별 합이 아니라 합집합.
 *   - Avg Fulfillment = createdAt→served_at 분의 주문 가중 평균(총계도 Σ분 ÷ Σ건).
 *   - Growth = 이전 기간 매출이 0 이면 null(정의 안 됨 — 화면은 «—»).
 *   - Order Value(주문 금액, 2026-11-18 Irene) = 매장 «주문 관리»(Live Orders) 상단 Total Sales 와 같은 계산
 *     (서버 routes/orders-views.js /restaurant/:id/counts statistics.totalSales):
 *     취소·삭제 아닌 모든 주문의 total_amount 합(스탭밀 회사 부담 몫은 뺌 — 2026-12-12 Irene «권고대로»)
 *     · 기간은 order_date(없으면 createdAt)의 매장 시간대 날짜. 건수(orderValueCount)는 주문 수 그대로.
 *     완료 전(pending·preparing·ready·outstanding …) 주문까지 들어간다 — 매출(Revenue)과 다른 값.
 *   - Max Fulfillment = createdAt→served_at 분의 최댓값(Avg 와 같은 주문들 · 음수는 0).
 */
import { isRevenueOrder, isDeletedOrder } from './orderRevenue';
import { localDateKey, inDateRange, previousPeriod } from './orderLocalTime';

export interface PerfRestaurant {
  id: number;
  name: string;
  branch_name?: string | null;
  brandId: number;
  brandName: string;
  brandCode: string;
  currency: string;
  timeZone: string;
}

export interface PerfOrder {
  restaurant_id: number | string;
  total_amount?: string | number | null;
  status?: string | null;
  is_deleted?: boolean | number | null;
  createdAt: string;
  customer_id?: number | string | null;
  served_at?: string | null;
  order_date?: string | null;
  staff_meal_amount?: string | number | null;
  payment_method?: string | null;
}

export interface RestaurantPerformanceData extends PerfRestaurant {
  totalOrders: number;
  completedOrders: number;
  sales: number;
  previousSales: number;
  growth: number | null;
  avgOrder: number;
  maxOrder: number;
  uniqueCustomers: number;
  avgServiceTime: number;
  maxServiceTime: number;
  orderValue: number;
  orderValueCount: number;
  customerIds: string[];
  servedCount: number;
  servedMinutesSum: number;
}

export interface PerformanceStats {
  totalSales: number;
  totalRestaurants: number;
  totalOrders: number;
  totalCustomers: number;
  maxOrderValue: number;
  overallAvgOrder: number;
  overallAvgServiceTime: number;
  overallMaxServiceTime: number;
  totalOrderValue: number;
  totalOrderValueCount: number;
  overallGrowth: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const amount = (o: PerfOrder) => parseFloat(String(o.total_amount ?? '0')) || 0;

/**
 * 스탭밀 뺀 주문 금액 — 서버 utils/staffMealAllowance.revenueShare 와 같은 식(2026-12-12).
 * f = (전액 − 회사 부담) ÷ 전액 · 회사 부담 = staff_meal_amount(있으면) 아니면 대표 결제수단이 staffMeal 이면 전액.
 */
export function staffMealExcludedAmount(o: PerfOrder): number {
  const total = amount(o);
  const pmStaff = String(o.payment_method || '').toLowerCase() === 'staffmeal';
  const v = o.staff_meal_amount;
  const sm = v !== null && v !== undefined && v !== '' ? (Number(v) || 0) : (pmStaff ? total : 0);
  if (total > 0) return total * Math.max(0, Math.min(1, (total - sm) / total));
  return pmStaff ? 0 : total;
}

// 이전 기간 매출이 0 이거나 거의 없어 +1000% 를 넘는 값은 의미가 없다 → null(화면 «—» · «이전 기간 매출 거의 없음»)
// (2026-11-17 Irene 실제 테스트: +3285.2%·+2512.3% 처럼 나옴 → «—» 또는 «새 매출»로)
export const GROWTH_CAP_PCT = 1000;
export const growthPct = (cur: number, prev: number): number | null => {
  if (!(prev > 0)) return null;
  const g = r1(((cur - prev) / prev) * 100);
  return g > GROWTH_CAP_PCT ? null : g;
};

export function computeRestaurantMetrics(
  restaurants: PerfRestaurant[], orders: PerfOrder[], range: { start: string; end: string }
): RestaurantPerformanceData[] {
  const prev = previousPeriod(range.start, range.end);
  const byRest = new Map<number, PerfOrder[]>();
  for (const o of orders) {
    const rid = Number(o.restaurant_id);
    if (!byRest.has(rid)) byRest.set(rid, []);
    byRest.get(rid)!.push(o);
  }
  return restaurants.map(r => {
    const mine = byRest.get(Number(r.id)) || [];
    const cur: PerfOrder[] = [];
    const prv: PerfOrder[] = [];
    // 주문 금액 — 주문 관리 화면과 같은 기준(order_date · 취소/삭제 제외 · 상태 무관)
    let orderValue = 0;
    let orderValueCount = 0;
    for (const o of mine) {
      if (o.status === 'cancelled' || isDeletedOrder(o as any)) continue;
      const vk = localDateKey(o.order_date || o.createdAt, r.timeZone);
      if (!inDateRange(vk, range.start, range.end)) continue;
      orderValue += staffMealExcludedAmount(o); // 스탭밀 제외 — 주문 관리 Total Sales 와 같음
      orderValueCount += 1;                     // 건수는 주문 관리 orderCount 처럼 그대로
    }
    for (const o of mine) {
      const k = localDateKey(o.createdAt, r.timeZone);
      if (inDateRange(k, range.start, range.end)) cur.push(o);
      else if (inDateRange(k, prev.start, prev.end)) prv.push(o);
    }
    const rev = cur.filter(o => isRevenueOrder(o as any));
    const prevRev = prv.filter(o => isRevenueOrder(o as any));
    const sales = rev.reduce((s, o) => s + amount(o), 0);
    const previousSales = prevRev.reduce((s, o) => s + amount(o), 0);
    const maxOrder = rev.reduce((m, o) => Math.max(m, amount(o)), 0);
    const customerIds = Array.from(new Set(rev.filter(o => o.customer_id != null && o.customer_id !== '').map(o => String(o.customer_id))));
    let servedCount = 0;
    let servedMinutesSum = 0;
    let servedMinutesMax = 0;
    for (const o of rev) {
      if (!o.served_at || !o.createdAt) continue;
      const diff = (new Date(o.served_at).getTime() - new Date(o.createdAt).getTime()) / 60000;
      if (!isFinite(diff)) continue;
      servedCount += 1;
      servedMinutesSum += diff > 0 ? diff : 0;
      if (diff > servedMinutesMax) servedMinutesMax = diff;
    }
    return {
      ...r,
      totalOrders: cur.length,
      completedOrders: rev.length,
      sales: r2(sales),
      previousSales: r2(previousSales),
      growth: growthPct(sales, previousSales),
      avgOrder: rev.length ? r2(sales / rev.length) : 0,
      maxOrder: r2(maxOrder),
      uniqueCustomers: customerIds.length,
      avgServiceTime: servedCount ? Math.round(servedMinutesSum / servedCount) : 0,
      maxServiceTime: Math.round(servedMinutesMax),
      orderValue: r2(orderValue),
      orderValueCount,
      customerIds,
      servedCount,
      servedMinutesSum
    };
  });
}

export function summarize(rows: RestaurantPerformanceData[]): PerformanceStats {
  const totalSales = r2(rows.reduce((s, r) => s + r.sales, 0));
  const totalOrders = rows.reduce((s, r) => s + r.completedOrders, 0);
  const previousTotalSales = rows.reduce((s, r) => s + r.previousSales, 0);
  const customers = new Set<string>();
  rows.forEach(r => r.customerIds.forEach(c => customers.add(c)));
  const servedCount = rows.reduce((s, r) => s + r.servedCount, 0);
  const servedMinutes = rows.reduce((s, r) => s + r.servedMinutesSum, 0);
  return {
    totalSales,
    totalRestaurants: rows.length,
    totalOrders,
    totalCustomers: customers.size,
    maxOrderValue: Math.max(0, ...rows.map(r => r.maxOrder)),
    overallAvgOrder: totalOrders ? r2(totalSales / totalOrders) : 0,
    overallAvgServiceTime: servedCount ? Math.round(servedMinutes / servedCount) : 0,
    overallMaxServiceTime: Math.max(0, ...rows.map(r => r.maxServiceTime)),
    totalOrderValue: r2(rows.reduce((s, r) => s + r.orderValue, 0)),
    totalOrderValueCount: rows.reduce((s, r) => s + r.orderValueCount, 0),
    overallGrowth: growthPct(totalSales, previousTotalSales)
  };
}
