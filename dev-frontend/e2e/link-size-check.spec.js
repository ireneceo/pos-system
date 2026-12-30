// @ts-check
/**
 * 2026-12-30 Irene «매장 연결 60여 줄을 재료 화면에 «확인 필요» 로 띄워 줘(표시만, 자동 수정 없음)»
 *   14 kg/box 를 kg 재료에 1 로 이어 둔 연결 → 카드에 «1 box → 1 kg · 확인 필요» → 창에서 14 제안 → 저장하면 사라짐
 *   매장 재료 · 브랜드 재고아이템 두 화면 · 데모 계정만 · 만든 행은 지운다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const M = require('/var/www/dev-backend/models');
const db = M.ProductIngredient.sequelize;

const made = { isp: [], ing: [], pi: [], sp: [] };
test.afterAll(async () => {
  const del = (table, ids) => (ids.length ? db.query(`DELETE FROM ${table} WHERE id IN (:ids)`, { replacements: { ids } }) : null);
  await del('ingredient_seller_products', made.isp);
  await del('ingredients', made.ing);
  await del('product_ingredients', made.pi);
  await del('supplier_products', made.sp);
});

const SCREENS = [
  { key: 'store', email: 'demo-restaurant@purplehere.com', role: 'Restaurant Admin', url: '/restaurant/38/ingredients' },
  { key: 'brand', email: 'demo-brand@purplehere.com', role: 'Brand General', url: '/pos/brand-ingredients' },
];

for (const s of SCREENS) for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`${s.key} — 받는 양 확인 필요 표시 → 저장하면 사라짐 (${vp.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const user = await M.User.findOne({ where: { email: s.email } });
    const name = `ZZ-E2E-SIZE-${s.key}-${vp.w}-${Date.now() % 1000000}`;
    const sp = await M.SupplierProduct.create({ supplier_company_id: 20, name, unit: 'kg', base_quantity: 14, package_unit: 'box', order_mode: 'pack', unit_price: 70, min_order_quantity: 1, is_active: true });
    made.sp.push(sp.id);
    const common = { name, unit: 'kg', base_quantity: 1, unit_cost: 5, current_stock: 0, min_stock: 0, is_active: true };
    const target = {};
    if (s.key === 'store') {
      const ing = await M.Ingredient.create({ ...common, owner_type: 'restaurant', restaurant_id: 38, code: '' });
      made.ing.push(ing.id); target.ingredient_id = ing.id;
    } else {
      const pi = await M.ProductIngredient.create({ ...common, owner_user_id: user.id, package_quantity: 1 });
      made.pi.push(pi.id); target.product_ingredient_id = pi.id;
    }
    const link = await M.IngredientSellerProduct.create({ ...target, seller_type: 'supplier', seller_entity_id: 20, seller_product_id: sp.id, unit_price: 70, unit_conversion: 1, is_active: true });
    made.isp.push(link.id);

    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
    await page.context().addInitScript(([t, r]) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'ko');
      localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    }, [token, s.role]);
    await page.goto(s.url, { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/search|검색/i).filter({ visible: true }).first().fill(name);

    const badge = page.getByTestId(`link-size-check-${link.id}`);
    await expect(badge).toHaveText('1 box → 1 kg · 확인 필요', { timeout: 20000 });
    const box = await badge.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(vp.w);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/size-${s.key}-${vp.w}.png` });
    // 보기만 했을 때 값은 그대로다
    await link.reload(); expect(Number(link.unit_conversion)).toBe(1);

    await page.getByRole('button', { name: /^(Edit|수정|편집)$/ }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: '받으면 재고가 얼마나 느는지 고치기' }).first().click();
    await page.getByRole('button', { name: /14 입니다/ }).click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/size-modal-${s.key}-${vp.w}.png` });
    await page.getByRole('button', { name: /^(저장|Save)$/ }).filter({ visible: true }).last().click();
    await expect.poll(async () => { await link.reload(); return Number(link.unit_conversion); }, { timeout: 10000 }).toBe(14);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder(/search|검색/i).filter({ visible: true }).first().fill(name);
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 20000 });
    await expect(badge).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
