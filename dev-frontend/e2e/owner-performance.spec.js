// @ts-check
/**
 * 매장 실적 «매출(완료) ≤ 전체 매출(진행 중 포함)» · 오너도 오늘·어제 (2026-12-30 Irene)
 *   «매출(완료된거), 전체매출(진행중까지, 주문 받은 거 모두) 이거 아니야? revenue가 높을 수가 없는건데»
 *   «레스토랑 오너도 … 브랜드제너럴이 퍼포먼스에서 보듯이 오늘, 어제 실시간 매출도»
 * 데모 매장 2(오너)·38(브랜드)만. 만든 주문은 끝나고 지운다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const { DEV_LOGIN_ROLE_TO_EMAIL } = require('/var/www/dev-backend/utils/devLoginAccounts');
const MARK = `ZZ-PERF-${Date.now()}`;
const clean = () => sequelize.query('DELETE FROM orders WHERE customer_name = :m', { replacements: { m: MARK } });
const add = (rid, status, amt, { staff = false, daysAgo = 0 } = {}) => sequelize.query(
  `INSERT INTO orders (order_number, restaurant_id, customer_name, order_type, status, payment_status, payment_method, staff_meal_amount, subtotal, total_amount, order_items, order_date, createdAt, updatedAt)
   VALUES (:n, :rid, :m, 'takeaway', :status, 'completed', :pm, :sm, :amt, :amt, '[]', UTC_TIMESTAMP() - INTERVAL :d DAY, UTC_TIMESTAMP() - INTERVAL :d DAY, UTC_TIMESTAMP())`,
  { replacements: { n: MARK + Math.random().toString(36).slice(2, 7), rid, m: MARK, status, amt, d: daysAgo, pm: staff ? 'staffMeal' : 'card', sm: staff ? amt : null } });

test.beforeAll(({ baseURL }) => assertDevBaseURL(baseURL));
test.afterEach(clean);
test.afterAll(() => sequelize.close().catch(() => {}));

async function open(browser, who, path, lang = 'en', width = 1366) {
  const [u] = await sequelize.query('SELECT id, role FROM users WHERE email = :e', { replacements: { e: DEV_LOGIN_ROLE_TO_EMAIL[who] }, type: sequelize.QueryTypes.SELECT });
  const token = jwt.sign({ userId: u.id, id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '30m' });
  // 브라우저 시간대를 일부러 매장과 다르게 — «오늘» 은 매장 시간대여야 한다
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });
  await ctx.addInitScript(([t, r, l]) => {
    if (navigator.serviceWorker) navigator.serviceWorker.register = async () => /** @type {any} */ ({ update: async () => {}, addEventListener() {}, removeEventListener() {} });
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, u.role, lang]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}
/** 위 숫자 카드: 이름표 바로 앞 줄의 금액 */
const card = (page, label) => page.evaluate((l) => {
  const lines = (document.querySelector('main') || document.body).innerText.split('\n').map(s => s.trim()).filter(Boolean);
  const i = lines.findIndex((x, n) => x === l.toUpperCase() && /\d/.test(lines[n - 1] || '')); // 카드 이름표는 화면에서 대문자
  return i > 0 ? parseFloat(lines[i - 1].replace(/[^\d.]/g, '')) : NaN;
}, label);
const REV = 'Revenue (completed)', ALL = 'Total Sales (incl. in progress)';
const ready = async (page) => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(800); };

for (const [who, path, rid] of /** @type {[string,string,number][]} */ ([['owner', '/pos/owner/performance', 2], ['brand', '/pos/brand/general/performance', 38]])) {
  test(`${who}: 오늘·어제 · 스탭밀은 양쪽에서 빠지고 진행 중은 전체 매출에만 · 새로고침 없이`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, who, path);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await ready(page);
    const r0 = await card(page, REV), a0 = await card(page, ALL);
    expect(r0).toBeLessThanOrEqual(a0);
    await add(rid, 'completed', 100); await add(rid, 'completed', 20.4, { staff: true }); await add(rid, 'pending', 1000);
    await add(rid, 'cancelled', 5000); await add(rid, 'completed', 300, { daysAgo: 1 });
    await expect.poll(() => card(page, REV), { timeout: 45000 }).toBeCloseTo(r0 + 100, 1); // 새로고침 안 함
    expect(await card(page, ALL)).toBeCloseTo(a0 + 1100, 1);
    await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
    await ready(page);
    const y = await card(page, REV);
    expect(y).toBeGreaterThanOrEqual(300);
    await clean();
    await page.reload(); await page.getByRole('button', { name: 'Yesterday', exact: true }).click(); await ready(page);
    expect(await card(page, REV)).toBeCloseTo(y - 300, 1);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test('owner Reports: 오늘·어제 칸 · 순위와 총매출이 매출(완료)만 센다', async ({ browser }) => {
  await add(2, 'completed', 100); await add(2, 'pending', 1000); await add(2, 'cancelled', 5000);
  const perf = await open(browser, 'owner', '/pos/owner/performance');
  await perf.page.getByRole('button', { name: 'Today', exact: true }).click(); await ready(perf.page);
  const want = await card(perf.page, REV);
  await perf.ctx.close();
  const { ctx, page, errors } = await open(browser, 'owner', '/pos/owner/reports?tab=details');
  await page.getByRole('button', { name: 'Today', exact: true }).filter({ visible: true }).click(); await ready(page);
  const shown = await page.evaluate(() => {
    const lines = (document.querySelector('main') || document.body).innerText.split('\n').map(s => s.trim()).filter(Boolean);
    return parseFloat((lines[lines.findIndex(l => /^total revenue$/i.test(l)) + 1] || '').replace(/[^\d.]/g, ''));
  });
  expect(shown).toBeCloseTo(want, 1);
  for (const tab of ['ranking', 'sales', 'menu', 'operations', 'customers']) {
    await page.goto(`/pos/owner/reports?tab=${tab}`, { waitUntil: 'domcontentloaded' }); await ready(page);
    for (const day of ['Yesterday', 'Today']) {
      await page.getByRole('button', { name: day, exact: true }).filter({ visible: true }).click();
      await page.waitForTimeout(300);
    }
  }
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const lang of ['ko', 'zh', 'ms']) {
  test(`owner ${lang} · 휴대폰: 이름표가 번역되고 옆으로 안 넘친다`, async ({ browser }) => {
    const { ctx, page } = await open(browser, 'owner', '/pos/owner/performance', lang, 375);
    await ready(page);
    const body = () => page.evaluate(() => document.body.innerText);
    await expect.poll(body, { timeout: 20000 }).toContain({ ko: '전체 매출 (진행 중 포함)', zh: '总销售额（含进行中）', ms: 'Jumlah Jualan (termasuk sedang diproses)' }[lang]);
    const txt = await body();
    expect(txt).not.toMatch(/brandPerformance\.|\{\{/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await ctx.close();
  });
}
