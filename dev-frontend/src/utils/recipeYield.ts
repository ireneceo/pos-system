/**
 * 레시피 1번 만든 양 → 메뉴 1개 몫. 서버 `dev-backend/utils/recipeYield.js` 와 **같은 규칙**이다(둘을 같이 고친다).
 *   세는 단위(인분·컵·개…)로 나오는 레시피는 1/산출량, 무게·부피(kg·g·L·ml) 산출은 레시피 전체(1).
 */
const SERVING_YIELD_UNITS = ['portion', 'serving', 'cup', 'piece', 'pack', 'box', 'can', 'bottle', 'bag'];

type YieldSource = { yield_amount?: number | string | null; yield_unit?: string | null };

export const perSaleFactor = (recipe?: YieldSource | null): number => {
  const amount = Number(recipe?.yield_amount);
  const unit = recipe?.yield_unit || 'portion';
  return SERVING_YIELD_UNITS.includes(unit) && Number.isFinite(amount) && amount > 0 ? 1 / amount : 1;
};

/** 메뉴 1개에 드는 재료비 */
export const costPerSale = (recipe: YieldSource & { total_ingredient_cost?: number | string | null }): number =>
  (Number(recipe.total_ingredient_cost) || 0) * perSaleFactor(recipe);
