// @ts-check
/**
 * 2026-12-22 Irene «주문 들어온 거 모두 계산해야지. 취소된거 빼고 · 1달까지만 나오고 그 뒤는 안커져»
 *   받은 주문 화면 통계 = 서버 기간 합계(/stats period). 탭을 바꿔도 같고, 기간을 넓히면 커지거나 같다.
 *   100건이 넘으면 쪽 넘김 — 탭을 바꾸면 1쪽. 저장하는 것 없음(읽기만 · 쪽 넘김은 응답의 숫자만 바꿔 흉내).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

test.afterAll(async () => { await sequelize.close().catch(() => {}); });

const open = async (page, email, role, url) => {
  const [u] = await sequelize.query('SELECT id FROM users WHERE email = :e', { replacements: { e: email }, type: sequelize.QueryTypes.SELECT });
  const token = jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript((x) => {
    localStorage.setItem('auth_token', x.t); localStorage.setItem('currentUserRole', x.r); localStorage.setItem('i18nextLng', 'en');
  }, { t: token, r: role });
  await page.goto(url, { waitUntil: 'networkidle' });
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
  const list = page.getByRole('button', { name: 'List', exact: true });
  if (await list.isVisible().catch(() => false)) await list.click();
  await page.waitForLoadState('networkidle');
};
// networkidle 은 첫 로딩 뒤엔 바로 통과한다 — 누른 뒤 실제 응답(목록·통계)이 올 때까지 기다린다
const clickAndLoad = async (page, loc, part) => {
  const [res] = await Promise.all([page.waitForResponse((x) => x.url().includes(part)), loc.click()]);
  await res.finished();
  await page.waitForTimeout(200);
};
const LIST = '/api/seller-orders?', STATS = '/api/seller-orders/stats';
const revenue = async (page) => {
  const el = page.getByText('Total Revenue').locator('strong').first();
  await expect(el).toHaveText(/\d/);   // «-» = 못 읽음 — 0 으로 읽지 않는다
  const txt = await el.innerText();
  return Number(txt.replace(/[^\d.]/g, ''));
};

for (const c of [
  { email: 'demo-brand@purplehere.com', role: 'Brand General', url: '/pos/brand/general/incoming-orders' },
  { email: 'demo-supplier@purplehere.com', role: 'Supplier Admin', url: '/pos/supplier/orders' },
  { email: 'demo-foodcourt@purplehere.com', role: 'Foodcourt General', url: '/pos/foodcourt/general/incoming-orders' },
]) {
  test(`통계는 탭과 무관 · 기간을 넓히면 커지거나 같음 — ${c.role}`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    let period = null;
    page.on('response', async (r) => { if (r.url().includes('/api/seller-orders/stats')) period = (await r.json().catch(() => null))?.data?.period; });
    await open(page, c.email, c.role, c.url);
    await expect.poll(() => period).toBeTruthy();
    const all = await revenue(page);
    expect(all).toBeCloseTo(period.total_revenue, 2);
    for (const tab of [/^Completed\s*\d+$/, /^Cancelled\s*\d+$/, /^All\s*\d+$/]) {
      const b = page.getByRole('button', { name: tab }).or(page.getByRole('tab', { name: tab })).first();
      await clickAndLoad(page, b, LIST);
      expect(await revenue(page)).toBe(all);
    }
    const at = {};
    for (const p of ['Month', 'Year', 'All']) {
      const btn = page.getByRole('button', { name: p, exact: true }).first();
      await clickAndLoad(page, btn, STATS);
      at[p] = await revenue(page);
    }
    console.log(c.role, JSON.stringify(at));
    expect(at.Year).toBeGreaterThanOrEqual(at.Month);
    expect(at.All).toBeGreaterThanOrEqual(at.Year);
    expect(errors).toEqual([]);
  });
}

test('폰 — 목록 위 합계도 같은 값 · 가로 넘침 없음', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let period = null;
  page.on('response', async (r) => { if (r.url().includes('/api/seller-orders/stats')) period = (await r.json().catch(() => null))?.data?.period; });
  await open(page, 'demo-brand@purplehere.com', 'Brand General', '/pos/brand/general/incoming-orders');
  await page.getByTestId('incoming-orders-filters').first().click();
  await expect.poll(() => period).toBeTruthy();
  expect(await revenue(page)).toBeCloseTo(period.total_revenue, 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('100건 넘으면 쪽 넘김 · 탭을 바꾸면 1쪽', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const asked = [];
  await page.route(/\/api\/seller-orders\?/, async (route) => {
    const u = new URL(route.request().url());
    asked.push(`${u.searchParams.get('status') || 'all'}:${u.searchParams.get('page')}`);
    u.searchParams.set('page', '1');
    const r = await route.fetch({ url: u.toString() });
    const j = await r.json();
    j.pagination = { ...j.pagination, total: 250, totalPages: 3 };
    await route.fulfill({ response: r, json: j });
  });
  await open(page, 'demo-brand@purplehere.com', 'Brand General', '/pos/brand/general/incoming-orders?tab=all');
  await expect(page.getByText('1–100 of 250')).toBeVisible();
  await clickAndLoad(page, page.getByRole('button', { name: '3', exact: true }), LIST);
  await expect(page.getByText('201–250 of 250')).toBeVisible();
  expect(asked[asked.length - 1]).toBe('all:3');
  const n = asked.length;
  await clickAndLoad(page, page.getByRole('button', { name: /^Cancelled/ }).or(page.getByRole('tab', { name: /^Cancelled/ })).first(), LIST);
  await expect(page.getByText('1–100 of 250')).toBeVisible();
  expect(asked.slice(n)).toEqual(['cancelled:1']);
});
