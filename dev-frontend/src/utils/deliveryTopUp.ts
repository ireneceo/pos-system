/**
 * 무료배송 기준 미달 — «얼마 모자라나» 와 «어느 줄을 몇 개 더 담으면 맞나» (2026-12-20 Irene
 * «발주할 때 PO's 에서 미니멈오더 안 돼서 배송비 나가는 거 업체별로 표시해줘. 명확히 가능하면 맞추게 도와줘»).
 *
 * 계산 규칙은 새로 만들지 않는다 — 판정은 서버가 초안에 저장한 delivery_fee_basis(rule·free_above)를 그대로 읽는다
 * (utils/purchaseOrderTotals.computeDeliveryFee). 여기서는 «모자란 금액» 과 «줄별 추가 수량» 만 센다.
 * 실제로 담는 것은 기존 발주 담기 경로(POST /purchase-orders/bulk — 같은 판매자 초안·같은 줄이면 수량을 합치고
 * 배송비를 다시 계산)라, 저장될 때 진실은 여전히 서버 계산값이다.
 */

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export interface TopUpLine {
  id: number;
  quantity_ordered: string | number;
  unit_price: string | number;
  ingredient_id?: number | null;
  product_ingredient_id?: number | null;
  product_id?: number | null;
  brand_product_id?: number | null;
  ingredient_seller_product_id?: number | null;
  options?: unknown;
}

export interface TopUpDraft {
  delivery_fee?: string | number | null;
  delivery_fee_basis?: { rule?: string; free_above?: number | null } | null;
  delivery_method?: string | null;
  subtotal?: string | number | null;
  items?: TopUpLine[];
}

export interface DeliveryGap {
  /** 지금 품목 합계 */
  subtotal: number;
  /** 무료배송 기준 금액 */
  freeAbove: number;
  /** 지금 붙는 배송비 */
  fee: number;
  /** 기준까지 모자란 금액 (> 0) */
  gap: number;
}

/** 품목 합계 — 서버가 저장한 subtotal 을 먼저 쓰고, 없으면 줄 합계 */
export function draftSubtotal(po: TopUpDraft): number {
  const s = Number(po.subtotal);
  if (po.subtotal != null && po.subtotal !== '' && Number.isFinite(s)) return round2(s);
  return round2((po.items || []).reduce((a, it) => a + (Number(it.quantity_ordered) || 0) * (Number(it.unit_price) || 0), 0));
}

/** 기준 미달이라 배송비가 붙는 초안이면 그 숫자들, 아니면 null(픽업·면제·기준 없음·이미 무료 등) */
export function deliveryGapOf(po: TopUpDraft): DeliveryGap | null {
  const b = po.delivery_fee_basis;
  if (!b || b.rule !== 'below_threshold' || po.delivery_method === 'pickup') return null;
  const freeAbove = Number(b.free_above);
  const fee = round2(Number(po.delivery_fee) || 0);
  if (!(freeAbove > 0) || !(fee > 0)) return null;
  const subtotal = draftSubtotal(po);
  const gap = round2(freeAbove - subtotal);
  if (!(gap > 0)) return null;
  return { subtotal, freeAbove: round2(freeAbove), fee, gap };
}

export interface TopUpOption {
  line: TopUpLine;
  /** 더 담을 수량(그 줄의 주문 단위 그대로) */
  addQty: number;
  /** 더 드는 품목 금액 */
  extra: number;
  /** 담은 뒤 품목 합계 */
  newSubtotal: number;
}

/** 옵션(고른 사양)이 있는 줄은 서버가 옵션 id 로 줄을 가른다 — 이 화면엔 id 가 없어 같은 줄로 합칠 수 없다 */
const hasOptions = (o: unknown) => {
  if (o == null) return false;
  if (Array.isArray(o)) return o.length > 0;
  if (typeof o === 'object') return Object.keys(o as object).length > 0;
  return String(o).trim() !== '' && String(o) !== 'null' && String(o) !== '[]';
};

/** 이 줄을 기존 담기 경로로 «같은 줄에 수량 더하기» 할 수 있나 */
export function canTopUpLine(it: TopUpLine): boolean {
  if (!it.ingredient_seller_product_id) return false;
  if (hasOptions(it.options)) return false;
  if (!(Number(it.unit_price) > 0)) return false;
  // 매장 메뉴(product_id) 줄은 서버가 새로 담기를 막는다(MENU_NOT_STOCK_ITEM · 2026-12-15) — 옛 초안에 남은 줄이면 제안하지 않는다
  if (it.product_id) return false;
  return !!(it.brand_product_id || it.product_ingredient_id || it.ingredient_id);
}

/** 한 줄의 «정수 몇 개 더» 로 기준을 맞추는 방법 — 더 드는 돈이 적은 순, 최대 limit 개. 너무 많이 사야 하면(maxQty 초과) 빼 둔다 */
export function topUpOptions(po: TopUpDraft, opts: { limit?: number; maxQty?: number } = {}): TopUpOption[] {
  const g = deliveryGapOf(po);
  if (!g) return [];
  const limit = opts.limit ?? 3;
  const maxQty = opts.maxQty ?? 20;
  const out: TopUpOption[] = [];
  for (const line of po.items || []) {
    if (!canTopUpLine(line)) continue;
    const price = Number(line.unit_price);
    // 0.005 여유 — 2자리 반올림 오차로 한 개를 더 사게 만들지 않는다
    const addQty = Math.max(1, Math.ceil((g.gap - 0.005) / price));
    if (addQty > maxQty) continue;
    const extra = round2(addQty * price);
    out.push({ line, addQty, extra, newSubtotal: round2(g.subtotal + extra) });
  }
  out.sort((a, b) => a.extra - b.extra || a.addQty - b.addQty);
  return out.slice(0, limit);
}

/** 담기 경로(POST /purchase-orders/bulk)에 보낼 줄 — 같은 줄 열쇠 + 지금 단가 그대로(줄 단가가 바뀌지 않게) */
export function topUpPayload(line: TopUpLine, addQty: number): Record<string, unknown> {
  const base = {
    ingredient_seller_product_id: line.ingredient_seller_product_id,
    quantity_ordered: addQty,
    unit_price: Number(line.unit_price),
  };
  if (line.brand_product_id) return { brand_product_id: line.brand_product_id, ...base };
  if (line.product_ingredient_id) return { product_ingredient_id: line.product_ingredient_id, ...base };
  return { ingredient_id: line.ingredient_id, ...base };
}
