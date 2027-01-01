// @ts-check
/**
 * 재고 화면 작은 수정 3가지 (2027-01-01)
 *   ① Stock List 표가 노트북 폭에서 오른쪽으로 넘치지 않고 «Settings» 가 표 안에 다 보인다
 *   ② 실사 차이가 소수 4자리까지 보인다(0.002 kg 이 «0.00» 이 아님)
 *   ③ 옛 주소 /restaurant/:id/suppliers → /pos/suppliers
 * 데모 매장 38·데모 브랜드만 · 실사 응답은 꾸며 낸다 · 쓰기 없음.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const tokenFor = (email) => execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: '${email}' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
const tokens = {};
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  tokens['Restaurant Admin'] = tokenFor('demo-restaurant@purplehere.com');
  tokens['Brand General'] = tokenFor('demo-brand@purplehere.com');
});
const open = async (browser, baseURL, role, lang, width) => {
  const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, tokens[role], role), viewport: { width, height: 800 }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lang);
  return { ctx, page };
};

const TAB = { en: 'Stock List', ms: 'Senarai Stok' };
for (const [role, path] of [['Restaurant Admin', '/restaurant/38/inventory'], ['Brand General', '/pos/brand-inventory']]) {
  for (const lang of ['en', 'ms']) {
    test(`재고 표가 넘치지 않음 — ${role} ${lang}`, async ({ browser, baseURL }) => {
      const { ctx, page } = await open(browser, baseURL, role, lang, 1360);
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await page.getByText(TAB[lang], { exact: true }).first().click();
      await expect(page.locator('.col-min').nth(1)).toBeVisible({ timeout: 20000 });
      for (const width of [1281, 1360, 1366, 1440, 1536, 1599, 1600, 1920]) {
        await page.setViewportSize({ width, height: 800 });
        const read = () => page.evaluate(() => {
          const rows = [...document.querySelectorAll('div')].filter((e) => getComputedStyle(e).display === 'grid' && e.querySelector('.col-min') && e.querySelector('.col-last') && !e.querySelector('.col-min .col-min'))
            .filter((e) => ![...e.querySelectorAll('div')].some((c) => getComputedStyle(c).display === 'grid' && c.querySelector('.col-min')));
          const over = [...new Set(rows.map((r) => r.parentElement))].map((b) => b.scrollWidth - b.clientWidth);
          const out = rows.flatMap((r) => { const edge = r.parentElement.getBoundingClientRect().right; return [...r.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right > edge).map((b) => b.textContent); });
          return { rows: rows.length, over: Math.max(...over), out: out.length };
        });
        await expect.poll(async () => { const r = await read(); return { ok: r.rows > 3, over: r.over, out: r.out }; }, { message: `${width}px`, timeout: 5000 }).toEqual({ ok: true, over: 0, out: 0 });
      }
      await ctx.close();
    });
  }
}

test('실사 차이가 소수 4자리까지 보임', async ({ browser, baseURL }) => {
  const { ctx, page } = await open(browser, baseURL, 'Restaurant Admin', 'en', 1360);
  const item = (id, name, theoretical, actual, variance) => ({ id, ingredient_id: id, theoretical_stock: theoretical, actual_stock: actual, variance, unit_cost: '1.0000', variance_value: '0.00', variance_reason: null, notes: null, ingredient: { id, name, unit: 'kg', category: 'Sauces', owner_type: 'restaurant', base_quantity: 1 } });
  const items = [item(1, 'Saffron', '5.0000', '4.9980', '0.0020'), item(2, 'Salt', '5.0000', '5.5000', '-0.5000'), item(3, 'Sugar', '5.0000', '5.0000', '0.0000'), item(4, 'Pepper', '5.0000', null, null)];
  const st = { id: 999999999, stock_take_date: '2026-12-29', status: 'in_progress', total_items: 4, items_with_variance: 2, total_variance_value: null, variance_percentage: null, items };
  await page.route(/\/stock-takes/, (r) => (r.request().method() !== 'GET' ? r.abort() : r.fulfill({ json: { success: true, data: /\/stock-takes\/\d+/.test(r.request().url()) ? st : [st] } })));
  await page.goto('/restaurant/38/stock-take', { waitUntil: 'domcontentloaded' });
  const row = (name) => page.locator('tr').filter({ hasText: name });
  await expect(row('Saffron')).toContainText('-0.002 kg', { timeout: 30000 });
  await expect(row('Salt')).toContainText('+0.5 kg');
  await expect(row('Sugar')).toContainText('0 kg');
  // 화면에서 바로 센 값을 넣어도 같은 자릿수(5 − 4.9999 는 컴퓨터 계산으로 0.00009999…)
  await row('Pepper').locator('input[type=number]').fill('4.9999');
  await expect(row('Pepper')).toContainText('-0.0001 kg');
  await ctx.close();
});

for (const role of ['Restaurant Admin', 'Brand General']) {
  test(`옛 공급업체 주소는 지금 화면으로 — ${role}`, async ({ browser, baseURL }) => {
    const { ctx, page } = await open(browser, baseURL, role, 'en', 1360);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/restaurant/38/suppliers', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/pos\/suppliers$/, { timeout: 20000 });
    await expect(page.getByText('All Suppliers', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
