// @ts-check
/**
 * 통계 화면 자동 갱신 (2026-12-28 Irene «숫자들이 왜 실시간으로 안바뀌고 리플레시를 해야 해? 전반적인 통계페이지들 다 이래?»)
 *   ① 새 주문이 새로고침 없이 숫자에 들어온다 ② 서버가 잠깐 못 주면 숫자를 그대로 둔다
 *   ③ 안 보이는 화면은 쉰다 ④ 통계 화면 전부: 저절로 다시 읽고 · «Loading» 이 안 뜨고 · 바뀐 것이 없으면 화면도 그대로다
 * 데모 계정만. 만든 주문 1건은 끝나고 지운다. 시계는 브라우저 안에서만 빨리 돌린다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const { DEV_LOGIN_ROLE_TO_EMAIL } = require('/var/www/dev-backend/utils/devLoginAccounts');
const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const MARK = `ZZ-LIVE-${Date.now()}`;
const users = {};

test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  for (const [k, e] of Object.entries(DEV_LOGIN_ROLE_TO_EMAIL)) [users[k]] = await Q('SELECT id, role, restaurant_id FROM users WHERE email = :e', { e });
  [users.admin] = await Q("SELECT id, role, restaurant_id FROM users WHERE role='System Admin' AND is_active=1 LIMIT 1");
});
test.afterAll(async () => {
  await sequelize.query('DELETE FROM orders WHERE restaurant_id = 38 AND customer_name = :m', { replacements: { m: MARK } });
  await sequelize.close().catch(() => {});
});

async function open(browser, who, path) {
  const u = users[who];
  const token = jwt.sign({ userId: u.id, id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '30m' });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, r]) => {
    // 캐시 기능은 막되(응답 가로채기 때문) 앱이 부르는 등록 객체는 빈 것으로 채운다
    if (navigator.serviceWorker) navigator.serviceWorker.register = async () => /** @type {any} */ ({ update: async () => {}, addEventListener() {}, removeEventListener() {} });
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, u.role]);
  const page = await ctx.newPage();
  await page.clock.install();
  const gets = [];
  page.on('response', r => { if (r.url().includes('/api/') && r.request().method() === 'GET') gets.push(r.url().replace(/^https?:\/\/[^/]+/, '')); });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, gets };
}
const settle = async (page) => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.clock.runFor(3000); await page.waitForTimeout(700); };
const main = (page) => page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/\s+/g, ' '));

test('① 새 주문 · ② 서버 오류 · ③ 안 보이는 화면 — 브랜드 Performance', async ({ browser }) => {
  const { ctx, page, gets } = await open(browser, 'brand', '/pos/brand/general/performance');
  await settle(page);
  const before = await main(page);
  expect(before).toMatch(/\d/);

  // ② 서버가 500 을 줘도 숫자는 그대로
  await page.route('**/api/orders?**', r => r.fulfill({ status: 500, body: '{}' }));
  await page.clock.runFor(31000); await page.waitForTimeout(1200);
  expect(await main(page)).toBe(before);
  await page.unroute('**/api/orders?**');

  // ③ 안 보이면 읽지 않는다 → 돌아오면 바로 읽는다
  const hide = (v) => page.evaluate((s) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  const orderGets = () => gets.filter(u => u.startsWith('/api/orders?')).length;
  await hide('hidden');
  const n0 = orderGets();
  await page.clock.runFor(120000); await page.waitForTimeout(500);
  expect(orderGets()).toBe(n0);

  // ① 그 사이 들어온 주문이 새로고침 없이 보인다
  await sequelize.query(
    `INSERT INTO orders (order_number, restaurant_id, customer_name, order_type, status, payment_status, subtotal, total_amount, order_items, order_date, createdAt, updatedAt)
     VALUES (:m, 38, :m, 'takeaway', 'completed', 'completed', 7777.70, 7777.70, '[]', UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())`, { replacements: { m: MARK } });
  await hide('visible');
  await expect.poll(() => main(page), { timeout: 10000 }).not.toBe(before);
  const num = (s) => Math.max(...(s.match(/[\d,]+\.\d{2}/g) || ['0']).map(x => parseFloat(x.replace(/,/g, ''))));
  expect(num(await main(page)) - num(before)).toBeCloseTo(7777.70, 1);
  await sequelize.query('DELETE FROM orders WHERE restaurant_id = 38 AND customer_name = :m', { replacements: { m: MARK } });
  await page.clock.runFor(31000);
  await expect.poll(() => main(page), { timeout: 10000 }).toBe(before); // 지워진 주문도 빠진다
  await ctx.close();
});

// [계정, 주소, 저절로 다시 읽어야 하는 주소 조각]
const PAGES = [
  ['brand', '/pos/brand/general/performance', '/api/orders?'],
  ['brand', '/pos/brand/general/performance/stores', '/api/orders?'],
  ['brand', '/pos/brand/general/reports', '/api/brand/sales-report'],
  ['brand', '/pos/brand/general/dashboard', '/sales-trend'],
  ['brand', '/pos/brand/general/profitability', '/api/profitability/brands/'],
  ['brand_manager', '/pos/brand/dashboard', '/api/orders?'],
  ['foodcourt', '/pos/foodcourt/general/dashboard', '/sales-trend'],
  ['foodcourt', '/pos/foodcourt/general/reports', '/api/orders?'],
  ['foodcourt_manager', '/pos/foodcourt/dashboard', '/api/orders?'],
  ['foodcourt_manager', '/pos/manager/dashboard', '/api/manager/sales-summary'],
  ['foodcourt_manager', '/pos/manager/sales', '/api/manager/sales-summary'],
  ['foodcourt_manager', '/pos/manager/reports', '/api/manager/reports-summary'],
  ['owner', '/pos/owner/dashboard', '/statistics/compare'],
  ['owner', '/pos/owner/performance', '/api/orders?'],
  ['owner', '/pos/owner/reports', '/api/orders?'],
  ['owner', '/pos/owner/profitability', '/api/profitability/owner/stores'],
  ['restaurant', '/restaurant/38/dashboard', '/sales-chart'],
  ['restaurant', '/restaurant/38/reports?tab=sales', '/reports-summary'],
  ['restaurant', '/restaurant/38/reports?tab=details', '/reports-summary'],
  ['restaurant', '/restaurant/38/reports?tab=purchase-cost', '/api/purchase-cost-report'],
  ['restaurant', '/restaurant/38/reports?tab=food-cost', '/reports/food-cost'],
  ['restaurant', '/restaurant/38/reports?tab=void-log', '/void-log'],
  ['restaurant', '/restaurant/38/profitability?tab=menus', '/profitability/menus'],
  ['restaurant', '/restaurant/38/profitability?tab=mix', '/profitability/order-mix'],
  ['supplier', '/pos/supplier/dashboard', '/api/supplier/dashboard'],
  ['admin', '/pos/admin/dashboard', '/api/invoices'],
  ['admin', '/pos/admin/report?tab=revenue', '/api/admin-reports/revenue-summary'],
  ['admin', '/pos/admin/report?tab=growth', '/api/landing-visits/admin/summary'],
];
for (const [who, path, api] of PAGES) {
  test(`④ ${who} ${path}`, async ({ browser }) => {
    const { ctx, page, gets } = await open(browser, who, path);
    const hits = () => gets.filter(u => u.includes(api)).length;
    await expect.poll(hits, { timeout: 20000 }).toBeGreaterThan(0);
    await settle(page);
    const before = await main(page);
    const n = hits();
    await page.evaluate(() => {
      const w = /** @type {any} */ (window); w.__flash = [];
      new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(x => { const s = (x.textContent || '').trim(); if (/^Loading/i.test(s)) w.__flash.push(s.slice(0, 60)); }))).observe(document.body, { childList: true, subtree: true });
    });
    await page.clock.runFor(62000);
    await expect.poll(hits, { timeout: 15000 }).toBeGreaterThan(n);
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => /** @type {any} */ (window).__flash)).toEqual([]);
    const after = await main(page);
    const at = before.split("").findIndex((c, i) => c !== after[i]);
    expect(after === before ? '' : `전: ${before.slice(at - 40, at + 160)} ‖ 후: ${after.slice(at - 40, at + 160)}`).toBe('');
    await ctx.close();
  });
}
