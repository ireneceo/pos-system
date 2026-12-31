/**
 * 「무엇을 매출로 세는가」 — 화면 쪽 단일 정의 (2026-09-17)
 *
 * 서버 정의(`dev-backend/utils/revenueOrders.js`)와 **같은 값**이어야 한다.
 *   매출 = status 가 completed 또는 served · 삭제되지 않은 주문.
 *
 * 왜 생겼나 (운영 실측, 최근 60일)
 *   같은 「매출」을 화면마다 다르게 세고 있었다:
 *     · 브랜드 퍼포먼스 : 완료+서빙                2,936건 77,064.87
 *     · 브랜드 리포트   : 결제완료 OR 진행중       3,112건 82,261.27  ← **취소 176건 5,196.40 이 섞임**
 *     · 구독 화면       : 완료만                   2,934건 76,957.81
 *   취소된 주문에 결제상태가 completed 로 남는 경우가 실제로 있어서, 「결제됐으면 매출」로 세면 샌다.
 *
 * ⚠ 주문 수·이행률·시간대 같은 **활동** 지표는 매출 주문만 보면 안 된다
 *    (이행률 = 끝난 것 ÷ 전체 인데 분모가 매출 주문이면 늘 100% 가 된다).
 *    돈은 `isSalesOrder`, 활동은 «받은 주문»(`isReceivedOrder` — 진행 중 포함 · 취소·스탭밀 제외)을 쓴다.
 */

export interface RevenueOrderLike {
  status?: string | null;
  is_deleted?: boolean | number | null;
}

/** 매출로 세는 주문 상태 — 서버 REVENUE_STATUSES 와 같아야 한다 */
export const REVENUE_STATUSES = ['completed', 'served'] as const;

/** 소프트 삭제된 주문인가 — 삭제해도 상태는 'completed' 로 남는다 */
export const isDeletedOrder = (o: RevenueOrderLike): boolean =>
  o?.is_deleted === true || o?.is_deleted === 1;

/** 이 주문을 매출로 세는가 */
export const isRevenueOrder = (o: RevenueOrderLike): boolean =>
  !!o && !isDeletedOrder(o) && REVENUE_STATUSES.includes((o.status || '') as any);

/**
 * 스탭밀 빼기 — 서버 `dev-backend/utils/staffMealAllowance.js` revenuePart/revenueShare 와 같은 식 (2026-12-15).
 *   f = (전액 − 회사 부담) ÷ 전액 · 회사 부담 = staff_meal_amount(있으면) 아니면 대표 결제수단이 staffMeal 이면 전액.
 *   매출 금액 = total_amount × f. 전부 스탭밀(f = 0)인 주문은 매출 건수·평균·최대·품목에서도 빠진다.
 *   섞인 주문은 건수 1 · 금액·품목 금액은 f 몫 · 품목 수량은 그대로.
 * 돈을 세는 화면은 isRevenueOrder 대신 isSalesOrder + orderRevenueAmount 를 쓴다.
 * ⚠ 주문 목록에 staff_meal_amount · payment_method 두 칸이 와야 한다(GET /api/orders 는 전부 옴).
 */
export interface StaffMealOrderLike extends RevenueOrderLike {
  total_amount?: string | number | null;
  staff_meal_amount?: string | number | null;
  payment_method?: string | null;
}

const orderTotal = (o: StaffMealOrderLike): number => parseFloat(String(o?.total_amount ?? '0')) || 0;

/** 매출로 셀 비율 f (0~1) */
export function orderRevenueShare(o: StaffMealOrderLike): number {
  const total = orderTotal(o);
  const pmStaff = String(o?.payment_method || '').toLowerCase() === 'staffmeal';
  const v = o?.staff_meal_amount;
  const sm = v !== null && v !== undefined && v !== '' ? (Number(v) || 0) : (pmStaff ? total : 0);
  if (total > 0) return Math.max(0, Math.min(1, (total - sm) / total));
  return pmStaff ? 0 : 1;
}

/** 스탭밀 회사 부담 몫을 뺀 주문 금액 */
export const orderRevenueAmount = (o: StaffMealOrderLike): number => orderTotal(o) * orderRevenueShare(o);

/** 매출로 세는 주문인가 — 상태(isRevenueOrder) + 전부 스탭밀 아님 */
export const isSalesOrder = (o: StaffMealOrderLike): boolean =>
  isRevenueOrder(o) && orderRevenueShare(o) > 1e-9;

/**
 * «받은 주문»인가 — 전체 주문 수·전체 매출의 단일 정의 (결정 D77 · 2026-12-31 리포트 화면도 같이 씀).
 *   진행 중 포함 · 취소·삭제·전부 스탭밀 제외. 매출 주문(isSalesOrder)은 늘 이 안에 든다.
 */
export const isReceivedOrder = (o: StaffMealOrderLike): boolean =>
  !!o && o.status !== 'cancelled' && !isDeletedOrder(o) && orderRevenueShare(o) > 1e-9;
