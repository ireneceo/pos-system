/**
 * 메뉴 1개를 팔 때 레시피를 얼마나 쓰나 — 단일 규칙 (2026-12-29 Fable 판정 M6 · docs/DECISIONS.md)
 *
 *   수율 단위가 «몇 개·몇 인분» 이면 메뉴 1개 = 레시피의 1/수율.  (10인분 레시피 → 1접시 = 1/10)
 *   수율 단위가 무게·부피(kg·g·mg·L·ml·tbsp·tsp)면 나누지 않는다 — «한 접시가 350 g» 이거나 준비용 레시피라
 *   한 번 판매 = 레시피 전체다.
 *
 * 판매 차감(services/inventoryDeductionService)과 메뉴 원가(utils/productCost)가 **같은 이 함수**를 쓴다.
 * 한쪽만 고치면 «장부에 남는 금액» 과 «화면의 메뉴 원가» 가 갈린다.
 * 화면 쪽 같은 규칙 = dev-frontend/src/utils/recipeYield.ts (목록을 고치면 둘 다).
 */
const SERVING_YIELD_UNITS = ['portion', 'serving', 'cup', 'piece', 'pack', 'box', 'can', 'bottle', 'bag'];

/** @returns {number} 줄 수량에 곱할 값 — 나눌 때 1/수율, 아니면 1 */
function perSaleFactor(recipe) {
  if (!recipe) return 1;
  const amount = parseFloat(recipe.yield_amount);
  if (!Number.isFinite(amount) || amount <= 0) return 1;
  return SERVING_YIELD_UNITS.includes(recipe.yield_unit || 'portion') ? 1 / amount : 1;
}

module.exports = { perSaleFactor, SERVING_YIELD_UNITS };
