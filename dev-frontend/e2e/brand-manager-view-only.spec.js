// @ts-check
/**
 * 브랜드 매니저 메뉴 권한 «끔 / 보기만 / 수정까지» (2026-12-30 · .claude/fable-design-20261214-brand-manager-read-write.md §5-5)
 *   주인: 매니저 수정 창에서 단계를 고르고 저장 → 저장 값·목록 태그
 *   매니저: 보기만 메뉴가 사이드바에 보임 · 안내 줄 · 저장 단추 없음 · 직접 저장해도 서버가 막고 안내 1회 · 수정까지면 저장됨 · 끈 메뉴는 안 보임
 * 임시 is_test 사용자·임시 브랜드만 만들고 끝에 지운다(실매장·실브랜드 무접촉).
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const TAG = 'zzbmv' + Date.now().toString(36);
const Q = (s, r) => sequelize.query(s, { replacements: r });
let bg, bm, brand;
const mkUser = async (suffix, role, perms) => (await Q(
  `INSERT INTO users (username, email, password, role, full_name, permissions, is_active, email_verified, is_demo, is_test, createdAt, updatedAt)
   VALUES (?, ?, 'x', ?, ?, ?, 1, 1, 0, 1, NOW(), NOW())`,
  [`${TAG}${suffix}`, `${TAG}${suffix}@example.com`, role, `ZZ E2E ${suffix}`, JSON.stringify(perms)]))[0];
const setPerms = (p) => Q('UPDATE users SET permissions = ? WHERE id = ?', [JSON.stringify(p), bm]);
const getPerms = async () => JSON.parse((await Q('SELECT permissions p FROM users WHERE id = ?', [bm]))[0][0].p);
const cats = async () => Number((await Q('SELECT COUNT(*) c FROM brand_product_categories WHERE owner_user_id = ?', [bg]))[0][0].c);

test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  bg = await mkUser('bg', 'Brand General', []);
  [brand] = await Q('INSERT INTO brands (name, owner_id, created_at, updated_at) VALUES (?, ?, NOW(), NOW())', [`ZZ E2E View ${TAG}`, bg]);
  bm = await mkUser('bm', 'Brand Manager', ['dashboard', 'products', 'operations']);
  await Q("UPDATE users SET brand_id = ?, subscription_status = 'active' WHERE id IN (?, ?)", [brand, bg, bm]);
  // 상품 화면은 주인 요금제의 brand_products 가 있어야 저장된다
  const { PlanTemplate } = require('/var/www/dev-backend/models');
  const plan = (await PlanTemplate.findAll({ where: { plan_target: 'brand' } })).find(p => (p.included_modules || []).includes('brand_products'));
  await Q('UPDATE users SET plan_type = ? WHERE id = ?', [plan.name, bg]);
  await Q('INSERT INTO brand_manager_brands (user_id, brand_id) VALUES (?, ?)', [bm, brand]);
});
test.afterAll(async () => {
  if (bg) await Q('DELETE FROM brand_product_categories WHERE owner_user_id = ?', [bg]);
  if (bm) await Q('DELETE FROM brand_manager_brands WHERE user_id = ?', [bm]);
  const us = [bg, bm].filter(Boolean);
  if (us.length) await Q('DELETE FROM activity_logs WHERE user_id IN (?)', [us]);
  if (us.length) await Q('UPDATE users SET brand_id = NULL WHERE id IN (?)', [us]);
  if (brand) await Q('DELETE FROM brands WHERE id = ?', [brand]);
  if (us.length) await Q('DELETE FROM users WHERE id IN (?)', [us]);
  // 연결은 닫지 않는다 — 같은 일꾼이 다른 시험 파일과 나눠 쓴다(일꾼이 끝나면 닫힘)
});

async function open(browser, id, role, path, width = 1366) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, r]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [jwt.sign({ userId: id }, process.env.JWT_SECRET, { expiresIn: '15m' }), role]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  return { ctx, page, errors };
}
const line = (page) => page.getByTestId('manager-view-only-line');
const pop = (page) => page.getByTestId('manager-view-only-pop');

test('주인: 옛 값은 «Can edit» 로 보이고, 보기만으로 바꿔 저장하면 그대로 남는다', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, bg, 'Brand General', '/pos/brand/manager');
  const row = page.locator('tr', { hasText: 'ZZ E2E bm' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /edit/i }).first().click();
  const products = page.getByRole('radiogroup', { name: 'Products & Stock' });
  await expect(products.getByRole('radio', { name: 'Can edit' })).toBeChecked();
  await products.getByText('View only').click();
  // 새로 켜면 기본 = 보기만
  await page.getByRole('checkbox', { name: /^Communication/ }).check();
  await expect(page.getByRole('radiogroup', { name: 'Communication' }).getByRole('radio', { name: 'View only' })).toBeChecked();
  await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/bm-view-picker.png` });
  await page.getByRole('button', { name: /save|update/i }).last().click();
  await expect.poll(async () => (await getPerms()).sort().join(',')).toBe('communication:view,dashboard,operations,products:view');
  await expect(row.getByText('Products & Stock · View')).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const width of [1366, 390]) {
  test(`매니저 보기만(${width}): 안내 줄 · 저장은 막히고 안내 1회`, async ({ browser }) => {
    await setPerms(['dashboard', 'products:view', 'operations']);
    const { ctx, page, errors } = await open(browser, bm, 'Brand Manager', '/pos/brand-products?tab=categories', width);
    await expect(line(page)).toHaveText("View only — you can't make changes in this menu.");
    // 안내 줄은 본문 맨 위 — 커밋본 MainLayout 에서 본문 아래로 밀렸던 것(2026-12-31)
    expect((await line(page).boundingBox()).y, '안내 줄이 본문 위가 아님').toBeLessThan(200);
    expect(await line(page).evaluate((el) => !el.previousElementSibling && !!el.nextElementSibling), '안내 줄 다음에 본문이 와야 함').toBe(true);
    if (width === 1366) {
      // 보기만 메뉴는 사이드바에 남고, 끈 메뉴(소통)는 없다
      await expect(page.getByText('Products', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Communication', { exact: true })).toHaveCount(0);
    }
    const before = await cats();
    // 저장 단추는 아예 없고(2026-12-31), 직접 불러도 서버가 막고 안내가 뜬다
    await expect(page.getByRole('button', { name: /Add Category/i })).toHaveCount(0);
    expect(await page.evaluate(async () => (await fetch('/api/brand-product-categories', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('auth_token')}` }, body: JSON.stringify({ name: 'ZZ blocked' }),
    })).status)).toBe(403);
    await expect(pop(page)).toHaveText('You have view-only access to this menu. Ask the brand owner for edit access.');
    await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/bm-view-blocked-${width}.png` });
    expect(await cats()).toBe(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    // 수정까지인 메뉴에는 안내 줄 없음
    await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await expect(line(page)).toHaveCount(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test('매니저 수정까지: 안내 없이 저장된다', async ({ browser }) => {
  await setPerms(['dashboard', 'products']);
  const { ctx, page, errors } = await open(browser, bm, 'Brand Manager', '/pos/brand-products?tab=categories');
  const before = await cats();
  await addCategory(page, 'ZZ allowed');
  await expect.poll(cats).toBe(before + 1);
  await expect(line(page)).toHaveCount(0);
  await expect(pop(page)).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

async function addCategory(page, name) {
  const tab = page.getByRole('button', { name: 'Categories', exact: true });
  if (await tab.count()) await tab.first().click();
  await page.getByRole('button', { name: /Add Category/i }).first().click();
  await page.getByPlaceholder('Category name').fill(name);
  await page.locator('form').getByRole('button', { name: /save|add|create/i }).last().click();
}
