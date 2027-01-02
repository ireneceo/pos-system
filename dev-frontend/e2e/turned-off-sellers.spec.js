// @ts-check
/**
 * 2027-01-02 Irene «주문할 때 비활성화된 브랜드제너럴 상품이랑 공급업체도 비활성화된게 다 나와. 스톡아이템에도 비활성화가 안되는데»
 *   ① 매장 새 발주: 켜진 공급업체 품목만 보이고, 끈 공급업체 품목·판매 중지 상품 품목은 목록·검색에 없다
 *   ② 본사 재고아이템: 레시피가 쓰는 품목을 끄면 쓰는 레시피 이름이 뜨고, 확인하면 꺼진다
 * 데모 매장 38·데모 브랜드(demo-brand)만 · 매 실행 새로 만들고 지운다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const M = require('/var/www/dev-backend/models');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const made = [];
const mk = async (model, data) => { const x = await model.create(data); made.unshift(x); return x; };
const tag = `Check Seller ${Date.now().toString(36)}`;
let ra; let bg; let pi; let recipe;
const tokenOf = (u) => jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' });

test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  const r38 = await M.Restaurant.findByPk(38);
  if (!r38.is_demo) throw new Error('매장 38 이 데모가 아님');
  ra = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
  bg = await M.User.findOne({ where: { email: 'demo-brand@purplehere.com' } });
  for (const [label, status, active] of [['Open', 'active', true], ['ClosedVendor', 'terminated', true], ['StoppedItem', 'active', false]]) {
    const co = await mk(M.SupplierCompany, { name: `${tag} ${label} Co`, status: 'active', is_system_registered: false, registered_by_entity_type: 'restaurant', registered_by_entity_id: 38, is_test: true });
    await mk(M.SupplierContract, { supplier_company_id: co.id, entity_type: 'restaurant', entity_id: 38, status, terminated_by: status === 'terminated' ? 'buyer' : null, requested_by_user_id: ra.id });
    const sp = await mk(M.SupplierProduct, { supplier_company_id: co.id, name: `${tag} ${label}`, unit: 'kg', unit_price: 3, is_active: active });
    const ing = await mk(M.Ingredient, { owner_type: 'restaurant', restaurant_id: 38, name: `${tag} ${label}`, unit: 'kg', base_quantity: 1, unit_cost: 3, category: 'other', min_stock: 0, current_stock: 0, is_active: true });
    await mk(M.IngredientSellerProduct, { ingredient_id: ing.id, seller_type: 'supplier', seller_entity_id: co.id, seller_product_id: sp.id, unit_price: 3, unit_conversion: 1, min_order_quantity: 1, is_preferred: true, is_active: true });
  }
  const brand = await M.Brand.findOne({ where: { owner_id: bg.id } });
  pi = await mk(M.ProductIngredient, { owner_user_id: bg.id, name: `${tag} Base`, unit: 'kg', base_quantity: 1, unit_cost: 2, current_stock: 0, min_stock: 0, is_active: true });
  const mirror = await mk(M.Ingredient, { owner_type: 'brand', brand_id: brand.id, source_product_ingredient_id: pi.id, name: `${tag} Base`, unit: 'kg', base_quantity: 1, unit_cost: 2, category: 'other', min_stock: 0, current_stock: 0, is_active: true });
  recipe = await mk(M.Recipe, { brand_id: brand.id, name: `${tag} Soup`, is_active: true });
  await mk(M.RecipeIngredient, { recipe_id: recipe.id, ingredient_id: mirror.id, quantity: 1, unit: 'kg' });
});
test.afterAll(async () => {
  for (const x of made) await x.destroy({ force: true }).catch((e) => console.log('정리 실패', x.constructor.name, x.id, e.message));
  // DB 연결은 닫지 않는다 — 같은 일꾼이 다음 시험 파일을 이어 돌리면 «연결이 닫힘» 으로 실패한다(프로세스가 끝날 때 닫힘)
});

const open = async (browser, baseURL, user, role, url, width, height) => {
  const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, tokenOf(user), role), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
};

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`새 발주 — 끈 공급업체·판매 중지 상품 품목은 안 나옴 ${width}`, async ({ browser, baseURL }) => {
    const { ctx, page, errors } = await open(browser, baseURL, ra, 'Restaurant Admin', '/pos/purchase-orders', width, height);
    try {
      await page.locator('input[type="text"], input[type="search"], input:not([type])').first().fill(tag, { timeout: 40000 });
      await expect(page.getByText(`${tag} Open`, { exact: true }).first()).toBeVisible({ timeout: 30000 });
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-po-${width}.png` });
      await expect(page.getByText(`${tag} ClosedVendor`, { exact: true })).toHaveCount(0);
      await expect(page.getByText(`${tag} StoppedItem`, { exact: true })).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally { await ctx.close(); }
  });

  test(`본사 재고아이템 끄기 — 쓰는 레시피를 보고 확인하면 꺼짐 ${width}`, async ({ browser, baseURL }) => {
    await pi.update({ is_active: true });
    const { ctx, page, errors } = await open(browser, baseURL, bg, 'Brand General', '/pos/brand-ingredients', width, height);
    try {
      await page.getByPlaceholder(/search/i).first().fill(`${tag} Base`, { timeout: 40000 });
      const toggle = page.getByTestId(`stock-toggle-${pi.id}`);
      await toggle.click({ timeout: 30000 });
      await expect(page.getByText(`• ${recipe.name}`)).toBeVisible({ timeout: 10000 });
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/turn-off-${width}.png` });
      await pi.reload(); expect(pi.is_active).toBe(true);
      await page.getByRole('button', { name: 'Deactivate', exact: true }).last().click();
      await expect(toggle).toHaveText('Activate', { timeout: 15000 });
      await pi.reload(); expect(pi.is_active).toBe(false);
      expect(errors).toEqual([]);
    } finally { await ctx.close(); }
  });
}
