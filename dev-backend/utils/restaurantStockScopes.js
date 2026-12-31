/**
 * 매장이 보는 재료·재료 카테고리·재고 프로덕트의 범위 — 단일 소스 (2026-11-01 §G-7-5 에서 추출).
 * 기존 라우트(ingredient-categories · ingredients brand-ingredients · (옛 stock-products 는 2026-12-15 지움))와
 * 오너 승인 예외 «고를 후보»(utils/poApprovalExemptions)가 같은 조건을 쓴다 — 갈라지지 않게.
 */

/** 매장 자체 재료 카테고리 */
function ownCategoryWhere(restaurant) {
  return { restaurant_id: restaurant.id };
}
/** 매장이 보는 브랜드 재료 카테고리 — 자기 브랜드 하나 · 활성만 (Irene 2026-07-05). 브랜드 없으면 null */
function brandCategoryWhere(restaurant) {
  return restaurant.brand_id ? { brand_id: restaurant.brand_id, is_active: true } : null;
}
/** 매장 자체 재료 */
function ownIngredientWhere(restaurant) {
  return { restaurant_id: restaurant.id };
}
/** 매장이 읽기 전용으로 보는 브랜드 재료 — 자기 브랜드 하나 · 활성만. 브랜드 없으면 null */
function brandIngredientWhere(restaurant) {
  return restaurant.brand_id ? { brand_id: restaurant.brand_id, owner_type: 'brand', is_active: true } : null;
}
// stockProductWhere(매장 재고 프로덕트) — 2026-12-15 지움: 매장 메뉴는 발주·재고 대상이 아니다(.claude/fable-design-20261215-ra-menu-not-stock.md)

module.exports = { ownCategoryWhere, brandCategoryWhere, ownIngredientWhere, brandIngredientWhere };
