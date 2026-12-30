// @ts-check
/**
 * 2026-12-30 Irene «우리 스톡은 14키로야 … 팔 때마다 줄어드는 거야» (.claude/fable-design-20261230-product-vs-stock-unit.md)
 *   ① 재고아이템 창에서 기준숫자만 1 → 14 → 안내가 뜨고, 저장하면 원가가 10.7143 → 150.0002 (kg 당 값 보존)
 *   ② 브랜드 상품 목록 — 연결 없이 팔린 상품에 «팔려도 재고가 줄지 않음»
 * 데모 브랜드 계정만 · 만든 행은 지운다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const M = require('/var/www/dev-backend/models');
const db = M.ProductIngredient.sequelize;

let bg; const made = { pi: [], bp: [], isp: [], po: [], ing: [] };
test.beforeAll(async () => { bg = await M.User.findOne({ where: { email: 'demo-brand@purplehere.com' } }); });
test.afterAll(async () => {
  const del = (sql, ids) => (ids.length ? db.query(sql, { replacements: { ids } }) : null);
  await del('DELETE FROM purchase_order_items WHERE purchase_order_id IN (:ids)', made.po);
  await del('DELETE FROM purchase_orders WHERE id IN (:ids)', made.po);
  await del('DELETE FROM ingredient_seller_products WHERE id IN (:ids)', made.isp);
  await del('DELETE FROM brand_products WHERE id IN (:ids)', made.bp);
  await del("DELETE FROM cost_change_logs WHERE subject_type = 'product_ingredient' AND subject_id IN (:ids)", made.pi);
  await del('DELETE FROM product_ingredients WHERE id IN (:ids)', made.pi);
});
const login = async (page, lang) => {
  const token = jwt.sign({ userId: bg.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript(([t, l]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Brand General'); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, lang]);
};

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`기준숫자만 바꾸면 원가도 따라감 (${vp.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const name = `ZZ-E2E-BASEQTY-${vp.w}-${Date.now() % 1000000}`;
    const si = await M.ProductIngredient.create({ owner_user_id: bg.id, name, unit: 'kg', base_quantity: 1, package_quantity: 1, unit_cost: 10.7143, current_stock: 0, min_stock: 0, is_active: true });
    made.pi.push(si.id);
    await login(page, 'en');
    await page.goto('/pos/brand-ingredients', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/search/i).filter({ visible: true }).first().fill(name);
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: /^Edit$/ }).first().click();
    const hint = page.getByText(/cost per kg stays right/);
    await expect(page.locator('input[value="10.71"]')).toBeVisible({ timeout: 10000 });
    await expect(hint).toHaveCount(0);
    await page.locator('input[type="number"][min="0.01"]').first().fill('14');
    await expect(hint).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/form-${vp.w}.png` });
    await page.getByRole('button', { name: /^(Save|Update|Save Changes)/ }).last().click();
    await expect.poll(async () => { await si.reload(); return Number(si.unit_cost); }, { timeout: 10000 }).toBe(150.0002);
    expect(Number(si.base_quantity)).toBe(14);
    expect(errors).toEqual([]);
  });

  test(`연결 없이 팔린 상품 표시 (${vp.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const name = `ZZ-E2E-QUIET-${vp.w}-${Date.now() % 1000000}`;
    const brand = await M.Brand.findOne({ where: { owner_id: bg.id } });
    const bp = await M.BrandProduct.create({ owner_user_id: bg.id, name, unit: 'kg', base_quantity: 1, package_unit: 'pack', product_kind: 'stock', unit_price: 15, current_stock: 0, min_order_quantity: 1, is_active: true, distribution_mode: 'all' });
    made.bp.push(bp.id);
    const ing = await M.Ingredient.findOne({ where: { restaurant_id: 38 } });
    const isp = await M.IngredientSellerProduct.create({ ingredient_id: ing.id, seller_type: 'brand', seller_entity_id: brand.id, seller_product_id: bp.id, unit_price: 15, unit_conversion: 1, is_active: true });
    made.isp.push(isp.id);
    const po = await M.PurchaseOrder.create({ po_number: `E2E-Q-${vp.w}-${Date.now() % 1e7}`, entity_type: 'restaurant', entity_id: 38, seller_type: 'brand', seller_entity_id: brand.id, status: 'delivered', currency: 'MYR', subtotal: 15, total_amount: 15, created_by_user_id: bg.id });
    made.po.push(po.id);
    await M.PurchaseOrderItem.create({ purchase_order_id: po.id, ingredient_id: ing.id, ingredient_seller_product_id: isp.id, description: name, quantity_ordered: 1, quantity_received: 1, unit_price: 15, unit_conversion: 1, line_total: 15, shipped_at: new Date() });
    await login(page, 'ko');
    await page.goto('/pos/brand-products', { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/search|검색/i).filter({ visible: true }).first().fill(name);
    await expect(page.getByText('팔려도 재고가 줄지 않음').first()).toBeVisible({ timeout: 20000 });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/list-${vp.w}.png` });
    expect(errors).toEqual([]);
  });
}
