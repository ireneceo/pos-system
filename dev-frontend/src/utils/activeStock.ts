/**
 * 재고아이템을 «고르는» 목록에서 꺼진(비활성) 것을 뺀다 — 한 곳 (2026-12-30 Irene «검색에서는 비활성화된 것들 다 안나와야 해»)
 *   이미 붙어 있는 것(keepId)은 꺼졌어도 남긴다 — 빼면 수정 창에서 연결이 비어 보인다.
 *   이름·원가를 찾아 보여 주는 목록에는 쓰지 않는다(꺼진 품목을 쓰는 옛 기록이 이름을 잃는다).
 */
export const isStockActive = (x: { is_active?: boolean | number | null }): boolean => x.is_active !== false && x.is_active !== 0;

/** 주문할 수 없는 공급처 — 판매 중지 상품이거나 내가 끈(비활성) 공급업체. 서버 utils/poSellerProductActive.js 가 두 값을 싣는다 (2027-01-02 D85) */
export const isSellerOff = (s: { seller_product_active?: boolean | null; seller_supplier_active?: boolean | null }): boolean =>
  s.seller_product_active === false || s.seller_supplier_active === false;

export function pickableStock<T extends { id: number }>(list: T[], keepId?: number | null): T[] {
  return list.filter(x => isStockActive(x as { is_active?: boolean | number | null }) || (keepId != null && Number(x.id) === Number(keepId)));
}
