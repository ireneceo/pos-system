// @ts-check
/**
 * 매장 메뉴는 발주·재고 대상이 아니다 (2026-12-15 Irene «레스토랑관리자는 프로덕트(메뉴)가 발주대상이 될 수 없고 재고대상이 될 수 없는데»)
 *   설계 .claude/fable-design-20261215-ra-menu-not-stock.md §6 — 데모 매장 38 · 읽기만(발주·메뉴를 만들지 않는다).
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const Q = (s) => sequelize.query(s, { type: sequelize.QueryTypes.SELECT });
let ra, bg, owner, menu;

test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  const u = async (mail) => (await Q(`SELECT id, role FROM users WHERE email = '${mail}'`))[0];
  [ra, bg, owner] = [await u('demo-restaurant@purplehere.com'), await u('demo-brand@purplehere.com'), await u('demo-owner@purplehere.com')];
  // 같은 이름의 재고아이템이 없는, 레시피·연결 없는 메뉴 — 예전엔 이것이 재고아이템 줄로 나왔다
  [menu] = await Q(`SELECT p.id, p.name FROM products p WHERE p.restaurant_id = 38 AND p.is_active = 1 AND p.is_set_menu = 0 AND p.recipe_id IS NULL
    AND p.product_recipe_id IS NULL AND p.ingredient_id IS NULL AND NOT EXISTS (SELECT 1 FROM ingredients i WHERE i.name LIKE CONCAT('%', p.name, '%')) ORDER BY p.id LIMIT 1`);
  if (!ra || !bg || !owner || !menu) throw new Error('데모 계정·메뉴 픽스처 없음 — 건너뛰면 헛통과');
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

async function open(browser, u, path, cart) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  const token = jwt.sign({ userId: u.id, id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await ctx.addInitScript(([t, r, c]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    if (c && !sessionStorage.getItem('seeded')) { localStorage.setItem('po-cart:restaurants:38', c); sessionStorage.setItem('seeded', '1'); }
  }, [token, u.role, cart || '']);
  const page = await ctx.newPage();
  const errors = []; const calls = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (/stock-products/.test(r.url())) calls.push(r.url()); });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  return { ctx, page, errors, calls };
}
const row = (id, name, extra) => ({
  cart_key: `k-${id}`, ingredient_id: id, ingredient_name: name, ingredient_unit: 'pack', selected_seller_id: 1, quantity: 1, current_stock: 0,
  available_sellers: [{ id: 1, seller_type: 'supplier', seller_entity_id: 1, seller_name: 'ZZ seller', unit_price: 1, unit_conversion: 1, min_order_quantity: 1 }], ...extra,
});

test('매장 발주 화면 — 메뉴가 재고 줄로 안 나오고 · 저장된 옛 메뉴 줄만 빠진다', async ({ browser }) => {
  const cart = JSON.stringify([row(menu.id, 'ZZ-OLD-MENU-LINE', { product_id: menu.id }), row(1, 'ZZ-KEPT-STOCK-LINE', {})]);
  const { ctx, page, errors, calls } = await open(browser, ra, '/pos/purchase-orders', cart);
  await expect(page.getByText('ZZ-KEPT-STOCK-LINE').first(), '재고아이템 줄은 남는다').toBeVisible();
  await expect(page.getByText('ZZ-OLD-MENU-LINE')).toHaveCount(0);
  await page.getByPlaceholder(/search/i).first().fill(menu.name);
  await page.waitForTimeout(1200);
  await expect(page.getByText(menu.name, { exact: true }), `메뉴 «${menu.name}» 가 재고 줄로 나옴`).toHaveCount(0);
  expect(calls, '매장은 stock-products 를 부르지 않는다').toEqual([]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('메뉴 폼 — «Stock for this item» 없음 · «Stock Item (direct)» 있음 · 좌측 묶음 이름 «Menu»', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, ra, '/restaurant/38/menu');
  await page.getByRole('button', { name: /add new item/i }).first().click();
  await expect(page.getByRole('heading', { name: 'Add New Menu Item' })).toBeVisible();
  await expect(page.getByText('Stock Item (direct)').first()).toBeVisible();
  await expect(page.getByText('Stock for this item')).toHaveCount(0);
  await expect(page.locator('nav, aside').getByText('Products', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Menu', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('오너 승인 예외 — 후보 찾기가 메뉴(product)를 묻지 않는다', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, owner, '/pos/owner/po-approvals');
  const asked = [];
  page.on('request', (r) => { const m = r.url().match(/candidates\?.*scope=(\w+)/); if (m) asked.push(m[1]); });
  await page.getByText('Approval rules', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByRole('button', { name: 'Item', exact: true }).click();
  await page.getByPlaceholder('Type at least 2 letters').fill('ch');
  await expect.poll(() => asked.includes('ingredient')).toBe(true);
  await page.waitForTimeout(500);
  expect(asked).not.toContain('product');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('브랜드 발주 화면은 전과 같음 — 자체 재고 상품 목록을 부르고 열린다', async ({ browser }) => {
  const { ctx, page, errors, calls } = await open(browser, bg, '/pos/purchase-orders');
  await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();
  await expect.poll(() => calls.some((u) => u.includes('/api/product-ingredients/stock-products'))).toBe(true);
  expect(errors).toEqual([]);
  await ctx.close();
});
