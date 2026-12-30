/**
 * 스탭밀 — 주문에서 먹은 사람 이름 읽기 (단일 소스 · 2026-12-19 Irene)
 * 원문: «무조건 이름 나오게 해. 주문에도. 하루에 얼마 먹는지 자기가 표시되는 거 알게» ·
 *       «여기 저기 주문관련에 스탭밀 옆에 이름 다 붙여»
 *
 * 이름은 품목마다 `staff_names`(1인분마다 하나) 에 저장된다 — POS 결제 창이 싣거나
 * POST /api/orders/:id/staff-meal-names 가 넣는다. 옛 품목 `staff_name`(하나)도 읽는다.
 * 스탭밀 주문(결제수단 staffMeal 또는 회사 부담 금액 > 0)일 때만 이름을 돌려준다.
 */

function parseItems(order: any): any[] {
  if (!order) return [];
  const raw = order.order_items ?? order.items ?? order.orderItems;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  return [];
}

/** 스탭밀 주문인가 (서버 hasStaffMeal 과 같은 규칙) */
export function isStaffMealOrder(order: any): boolean {
  if (!order) return false;
  const pm = String(order.payment_method ?? order.paymentMethod ?? '').toLowerCase();
  return pm === 'staffmeal' || Number(order.staff_meal_amount ?? order.staffMealAmount) > 0.004;
}

/** 한 품목의 이름들(1인분마다 · 빈 칸 뺌) */
export function itemStaffNames(item: any): string[] {
  if (!item) return [];
  const arr: any[] = Array.isArray(item.staff_names) ? item.staff_names : (item.staff_name ? [item.staff_name] : []);
  return arr.map(n => (n == null ? '' : String(n)).trim()).filter(Boolean);
}

/** 한 품목에 저장된 이름을 1인분 자리 그대로(수량만큼 · 없는 자리는 '') — 결제 창이 칸을 미리 채울 때 */
export function savedUnitNames(item: any): string[] {
  const qty = Math.max(1, Number(item?.quantity) || 1);
  const arr: any[] = Array.isArray(item?.staff_names) ? item.staff_names : (item?.staff_name ? [item.staff_name] : []);
  return Array.from({ length: qty }, (_, u) => (arr[u] == null ? '' : String(arr[u])).trim());
}

/** 주문의 스탭밀 이름(처음 나온 순서 · 중복 없음). 스탭밀이 아니면 빈 배열 */
export function staffMealNames(order: any): string[] {
  if (!isStaffMealOrder(order)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  parseItems(order).forEach(it => itemStaffNames(it).forEach(n => {
    const k = n.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(n); }
  }));
  return out;
}

/** «Staff Meal» 같은 글자 뒤에 « · 이름, 이름» 을 붙인다(이름 없으면 그대로) */
export function withStaffMealNames(label: string, order: any): string {
  const names = staffMealNames(order);
  return names.length ? `${label} · ${names.join(', ')}` : label;
}
