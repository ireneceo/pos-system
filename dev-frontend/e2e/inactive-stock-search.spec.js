// @ts-check
/**
 * 2026-12-30 Irene «검색에서는 비활성화된 것들 다 안나와야 해» · «Stock item 181 not accessible to this buyer»
 *   브랜드 매니저 화면에서: 꺼진 재고아이템은 발주·재고 검색·상품의 재고아이템 고르기에 안 나오고, 켜진 것은 나오고 발주가 만들어진다.
 * 임시 품목 2개(켜짐·꺼짐)와 만든 발주는 번호로 지운다(데모 브랜드 10).
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const node = (body) => JSON.parse(execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
  const M = require('/var/www/dev-backend/models'); const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  const sign = (id) => jwt.sign({ userId: id }, process.env.JWT_SECRET, { expiresIn: '30m' });
  const out = await (async () => { ${body} })(); process.stdout.write('@@' + JSON.stringify(out ?? null)); process.exit(0); })().catch(e => { console.error(e); process.exit(1); })`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop());

let fx;
const tag = `Check Noodle ${Date.now().toString(36)}`;
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  fx = node(`const bm = await M.User.findOne({ where: { email: 'test-brand-manager@example.com' } });
    const bg = await M.User.findOne({ where: { email: 'demo-brand@purplehere.com' } });
    const sp = await M.SupplierProduct.findOne({ where: { name: 'Check Flour 500g', is_active: true } });
    const mk = (name, is_active) => M.ProductIngredient.create({ owner_user_id: bg.id, name, unit: 'pack', base_quantity: 1, unit_cost: 5, current_stock: 0, min_stock: 0, is_active });
    const on = await mk('${tag} On', true), off = await mk('${tag} Off', false);
    for (const p of [on, off]) await M.IngredientSellerProduct.create({ product_ingredient_id: p.id, seller_type: 'supplier', seller_entity_id: sp.supplier_company_id,
      seller_product_id: sp.id, unit_price: 5, unit_conversion: 1, min_order_quantity: 1, is_preferred: true, is_active: true });
    return { token: sign(bm.id), on: on.id, off: off.id };`);
});
test.afterAll(() => {
  if (!fx) return;
  node(`const s = M.sequelize || require('/var/www/dev-backend/config/database').sequelize; const r = { replacements: { i: [${fx.on}, ${fx.off}] } };
    const [po] = await s.query('SELECT DISTINCT purchase_order_id id FROM purchase_order_items WHERE product_ingredient_id IN (:i)', r);
    await s.query('DELETE FROM purchase_order_items WHERE product_ingredient_id IN (:i)', r);
    for (const p of po) await s.query('DELETE FROM purchase_orders WHERE id = :p AND NOT EXISTS (SELECT 1 FROM purchase_order_items x WHERE x.purchase_order_id = :p)', { replacements: { p: p.id } });
    await s.query('DELETE FROM ingredient_seller_products WHERE product_ingredient_id IN (:i)', r);
    await s.query('DELETE FROM product_ingredients WHERE id IN (:i)', r);`);
});

for (const [width, height] of [[1280, 900], [390, 844]]) {
  const open = async (browser, baseURL, url) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, fx.token, 'Brand Manager'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return { ctx, page, errors };
  };

  test(`발주 화면 — 꺼진 품목 안 나옴 · 매니저 발주 만들어짐 ${width}`, async ({ browser, baseURL }) => {
    const { ctx, page, errors } = await open(browser, baseURL, '/pos/purchase-orders');
    try {
      const box = page.locator('input[type="text"], input[type="search"], input:not([type])').first();
      await box.fill(tag, { timeout: 40000 });
      const on = page.getByText(`${tag} On`, { exact: true }).first();
      await expect(on).toBeVisible({ timeout: 30000 });
      await expect(page.getByText(`${tag} Off`, { exact: true })).toHaveCount(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/po-${width}.png` });
      if (width > 768) {
        await on.click();
        await page.locator('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]').first().fill('10');   // 업체 최소 주문 10
        const [res] = await Promise.all([
          page.waitForResponse((r) => r.url().includes('/api/purchase-orders/bulk') && r.request().method() === 'POST'),
          page.getByRole('button', { name: /^Create POs?$/ }).click(),
        ]);
        expect(res.status(), await res.text()).toBe(201);
      }
      expect(errors).toEqual([]);
    } finally { await ctx.close(); }
  });

  test(`재고 화면 — 검색에 꺼진 품목 안 나옴 ${width}`, async ({ browser, baseURL }) => {
    const { ctx, page, errors } = await open(browser, baseURL, '/pos/brand-inventory?tab=list');
    try {
      await page.getByPlaceholder(/^Search/).first().fill(tag, { timeout: 40000 });
      await expect(page.getByText(`${tag} On`).first()).toBeVisible({ timeout: 30000 });
      await expect(page.getByText(`${tag} Off`)).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally { await ctx.close(); }
  });
}
