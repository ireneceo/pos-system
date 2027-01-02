// @ts-check
/**
 * 2026-12-20 Irene «레스토랑에서 재고아이템 비활성화 기능이 없어. 추가해줘.»
 *   매장 재고아이템 화면(/restaurant/38/ingredients) 카드마다 «Deactivate / Activate».
 *   데모 매장 38 RA 로: 시험 재고아이템 → Deactivate → «Inactive» 표시 · DB is_active=0
 *   → Activate → 표시 사라짐 · DB 1 → 레시피에 넣고 Deactivate → 쓰는 레시피 이름이 보이는 확인 창
 *   → Cancel 이면 DB 1 그대로 · 확인하면 DB 0 (2027-01-02 D86 · 그전엔 막혔다).
 * 시험 데이터는 매 실행 새로 만들고 끝나면 지운다(데모 매장만).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let ra = null; let ok = false;
const made = { ing: [], recipe: [] };

test.beforeAll(async () => {
  [ra] = await Q("SELECT id FROM users WHERE email = 'demo-restaurant@purplehere.com'");
  const [r38] = await Q('SELECT is_demo FROM restaurants WHERE id = 38');
  ok = !!(ra && r38 && r38.is_demo);
});

test.afterAll(async () => {
  try {
    if (made.recipe.length) {
      await sequelize.query('DELETE FROM recipe_ingredients WHERE recipe_id IN (:r)', { replacements: { r: made.recipe } });
      await sequelize.query('DELETE FROM recipes WHERE id IN (:r)', { replacements: { r: made.recipe } });
    }
    if (made.ing.length) await sequelize.query('DELETE FROM ingredients WHERE id IN (:i)', { replacements: { i: made.ing } });
  } catch (e) { console.log('정리 실패', e.message); }
  // DB 연결은 닫지 않는다 — 같은 일꾼이 다음 시험 파일을 이어 돌리면 «연결이 닫힘» 으로 실패한다(프로세스가 끝날 때 닫힘)
});

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`매장 재고아이템 끄기·켜기 · 레시피 사용 중이면 확인 (${vp.w}px)`, async ({ page }) => {
    test.skip(!ok, '데모 매장 38 / 데모 RA 없음');
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const name = `ZZ-E2E-STOCKTOGGLE-${vp.w}-${Date.now() % 1000000}`;
    const ing = await M.Ingredient.create({ owner_type: 'restaurant', restaurant_id: 38, name, unit: 'kg',
      base_quantity: 1, unit_cost: 1, category: 'other', min_stock: 0, current_stock: 0, is_active: true });
    made.ing.push(ing.id);

    const token = jwt.sign({ userId: ra.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
    await page.context().addInitScript((t) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
      localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));   // 폰 설치 안내가 단추를 가림
    }, token);
    await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });

    const search = page.getByPlaceholder(/search|검색|搜索|cari/i).first();
    await search.fill(name);
    const toggle = page.getByTestId(`stock-toggle-${ing.id}`);
    await expect(toggle).toBeVisible({ timeout: 20000 });
    await expect(toggle).toHaveText(/Deactivate|비활성화/);
    await expect(page.getByTestId(`stock-inactive-${ing.id}`)).toHaveCount(0);

    await toggle.click();
    await expect(page.getByTestId(`stock-inactive-${ing.id}`)).toBeVisible({ timeout: 10000 });
    await expect(toggle).toHaveText(/Activate|활성화/);
    if (process.env.STOCKTOGGLE_SHOT) await page.screenshot({ path: `${process.env.STOCKTOGGLE_SHOT}/off-${vp.w}.png` });
    await ing.reload();
    expect(ing.is_active).toBe(false);

    await toggle.click();
    await expect(page.getByTestId(`stock-inactive-${ing.id}`)).toHaveCount(0, { timeout: 10000 });
    await ing.reload();
    expect(ing.is_active).toBe(true);

    // 레시피가 쓰면 먼저 묻는다
    const recipe = await M.Recipe.create({ restaurant_id: 38, name: `${name}-R`, is_active: true });
    made.recipe.push(recipe.id);
    await M.RecipeIngredient.create({ recipe_id: recipe.id, ingredient_id: ing.id, quantity: 1, unit: 'kg' });
    await toggle.click();
    await expect(page.getByText(`• ${name}-R`)).toBeVisible({ timeout: 10000 });
    if (process.env.STOCKTOGGLE_SHOT) await page.screenshot({ path: `${process.env.STOCKTOGGLE_SHOT}/blocked-${vp.w}.png` });
    await page.getByRole('button', { name: /^(Cancel|취소)$/ }).last().click();
    await expect(page.getByText(`• ${name}-R`)).toHaveCount(0);
    await ing.reload();
    expect(ing.is_active).toBe(true);
    await expect(page.getByTestId(`stock-inactive-${ing.id}`)).toHaveCount(0);
    await toggle.click();
    await expect(page.getByText(`• ${name}-R`)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /^(Deactivate|비활성화)$/ }).last().click();
    await expect(page.getByTestId(`stock-inactive-${ing.id}`)).toBeVisible({ timeout: 10000 });
    await ing.reload();
    expect(ing.is_active).toBe(false);

    expect(errors).toEqual([]);
  });
}
