/**
 * 레시피가 쓰고 있는 재료인가 — 재료 삭제 게이트의 단일 소스 (2026-09-11 Fable 판정).
 *
 * `recipe_ingredients.ingredient_id` 가 ON DELETE CASCADE 라, 이 확인 없이 `ingredients` 행을 지우면
 * 그 재료를 쓰던 레시피 줄이 **흔적 없이** 사라진다 — 브랜드 레시피면 그 브랜드의 모든 매장 화면·다운로드에서
 * 재료가 조용히 빠진다. 삭제하는 곳은 먼저 이 함수로 묻고, 쓰는 레시피가 있으면 409 로 막는다.
 * (CASCADE 자체는 그대로 둔다 — 스키마 무접촉.)
 */
const { Recipe, RecipeIngredient } = require('../models');

/**
 * @param {number|number[]} ingredientIds
 * @returns {Promise<Array<{id:number, name:string}>>} 쓰는 레시피(중복 제거). 비어 있으면 지워도 된다.
 */
async function recipesUsingIngredients(ingredientIds, { transaction } = {}) {
  const ids = (Array.isArray(ingredientIds) ? ingredientIds : [ingredientIds])
    .map(Number).filter(Number.isFinite);
  if (!ids.length) return [];
  const rows = await RecipeIngredient.findAll({
    where: { ingredient_id: ids },
    attributes: ['recipe_id'],
    include: [{ model: Recipe, as: 'recipe', attributes: ['id', 'name'] }],
    transaction,
  });
  const byId = new Map();
  for (const r of rows) {
    if (r.recipe && !byId.has(r.recipe.id)) byId.set(r.recipe.id, { id: r.recipe.id, name: r.recipe.name });
  }
  return [...byId.values()];
}

/** 409 응답 본문 — 두 삭제 라우트가 같은 모양을 쓴다. */
function inUseBody(recipes, what = 'This ingredient') {
  return {
    success: false,
    code: 'IN_USE_BY_RECIPES',
    message: `${what} is used by ${recipes.length} recipe(s): ${recipes.map((r) => r.name).join(', ')}. Remove it from those recipes first.`,
    data: { recipes },
  };
}

/**
 * 재고아이템을 «끌 때» 쓰는 살아 있는 레시피 (2027-01-02 Irene «쓰는 레시피를 보여 주고 확인하면 끌 수 있게», D86).
 *   끄기는 삭제와 다르다 — 레시피 줄·원가·판매 차감은 그대로고 주문·검색 목록에서만 빠진다. 그래서 막지 않고 묻는다.
 * @param {{ingredientId?:number, productIngredientId?:number}} target  productIngredientId = 본사 재고아이템(공유 거울 경유 + 프로덕트 레시피)
 */
async function activeRecipesUsing({ ingredientId, productIngredientId }) {
  const { sequelize } = require('../config/database');
  const rows = (sql, id) => sequelize.query(sql, { replacements: { id }, type: sequelize.QueryTypes.SELECT });
  if (ingredientId) {
    return rows(`SELECT r.id, r.name, COUNT(*) line_count, 'recipe' kind FROM recipe_ingredients ri
      JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
     WHERE ri.ingredient_id = :id GROUP BY r.id, r.name ORDER BY r.name`, ingredientId);
  }
  const viaMirror = await rows(`SELECT r.id, r.name, COUNT(*) line_count, 'recipe' kind FROM recipe_ingredients ri
      JOIN ingredients i ON i.id = ri.ingredient_id
      JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
     WHERE i.source_product_ingredient_id = :id GROUP BY r.id, r.name ORDER BY r.name`, productIngredientId);
  const direct = await rows(`SELECT pr.id, pr.name, COUNT(*) line_count, 'product_recipe' kind FROM product_recipe_ingredients pri
      JOIN product_recipes pr ON pr.id = pri.recipe_id AND pr.is_active = 1
     WHERE pri.ingredient_id = :id GROUP BY pr.id, pr.name ORDER BY pr.name`, productIngredientId);
  return [...viaMirror, ...direct];
}

/**
 * 끄기 전 확인 — 레시피가 쓰는데 본문에 `confirm_in_recipes: true` 가 없으면 409 본문을, 아니면 null.
 * 끄는 라우트 3곳(본사 재고아이템·브랜드 재료·매장 재료)이 같이 쓴다.
 */
async function turnOffNeedsConfirm(target, body) {
  if (body && body.confirm_in_recipes === true) return null;
  const recipes = await activeRecipesUsing(target);
  if (!recipes.length) return null;
  const lines = recipes.reduce((n, r) => n + Number(r.line_count), 0);
  const message = `Used by ${lines} recipe line(s). Confirm to turn it off anyway.`;
  return { success: false, message, error: { code: 'IN_USE_BY_RECIPES', message, confirmable: true, recipe_lines: lines,
    recipes: recipes.map(r => ({ id: r.id, name: r.name, kind: r.kind })) } };
}

module.exports = { recipesUsingIngredients, inUseBody, turnOffNeedsConfirm };
