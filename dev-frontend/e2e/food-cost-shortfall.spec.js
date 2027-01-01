// @ts-check
/**
 * 식재료비 탭 — 재고 없이 팔린 몫 · 기간에 등록한 재고 · 실제 사용 음수 안내 (2027-01-01 D82)
 *   데모 매장 38 · 보고서 응답은 꾸며 낸다 · 쓰기 없음. 계산식은 tests/food-cost-math.test.js·health-check «재고 부족 ②» 가 본다.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

let token = '';
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop() || '';
});

const NAME = 'Chicken thigh boneless frozen';
const line = (o) => ({ id: 1, name: NAME, unit: 'g', opening_qty: 0, closing_qty: 0, uncosted: false, shortfall_qty: 0,
  opening_value: 0, stock_setup_value: 0, purchase_value: 0, closing_value: 0, actual_usage: 0, deducted_usage: 0, shortfall_value: 0, theoretical_usage: 0,
  waste_value: 0, explained_usage: 0, stock_take_variance: 0, unexplained_variance: 0, revaluation: 0, unknown_rows: 0, ...o });
const report = (l, pct) => ({ opening_source: 'ledger', closing_source: 'stock_take', stock_takes_in_period: 1, lines: [l],
  totals: { ...l, revenue: 150, actual_negative: l.actual_usage < 0, actual_cost_pct: pct[0], theoretical_cost_pct: pct[1] } });

const open = async (browser, baseURL, data, width, lang) => {
  const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height: 850 }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lang);
  await page.route(/\/reports\/food-cost\?/, (r) => r.fulfill({ json: { success: true, data } }));
  await page.goto('/restaurant/38/reports?tab=food-cost', { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
};

const SHORT = report(line({ stock_setup_value: 79, purchase_value: 12100, closing_value: 12154.9, actual_usage: 24.1, deducted_usage: 22.1, shortfall_value: 10, shortfall_qty: 500, theoretical_usage: 32.1, unexplained_variance: 2, stock_take_variance: 2 }), [16.07, 21.4]);
const TITLE = { en: 'Sold without stock', ko: '재고 없이 팔림', zh: '无库存售出', ms: 'Dijual tanpa stok' };

for (const [lang, width] of /** @type {[string, number][]} */ ([['en', 1360], ['ko', 1360], ['zh', 1360], ['ms', 1360], ['en', 1280], ['ms', 1280], ['en', 390], ['ms', 390]])) {
  test(`부족분 칸·안내문 · 기초 = 등록한 재고 포함 · 안 잘림 — ${lang} ${width}`, async ({ browser, baseURL }) => {
    const { ctx, page, errors } = await open(browser, baseURL, SHORT, width, lang);
    const main = page.locator('body');
    await expect(main).toContainText('16.07%', { timeout: 25000 });
    await expect(main).toContainText(TITLE[lang]);
    await expect(main).toContainText('500 g');
    await expect(main).not.toContainText('costReport.');
    const text = (await main.innerText()).replace(/\s+/g, ' ');
    expect((text.match(/79\.00/g) || []).length).toBeGreaterThanOrEqual(2); // 안내문 + 기초 칸
    expect((text.match(/10\.00/g) || []).length).toBeGreaterThanOrEqual(3); // 안내문 + 카드 + 표
    // 화면 밖으로 나가거나, 안에서 밀어야 보이는 칸이 없어야 한다
    const over = await page.evaluate((title) => {
      const el = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && e.textContent === title && e.getClientRects().length).pop();
      let worst = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      for (let p = el && el.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) worst = Math.max(worst, p.scrollWidth - p.clientWidth);
      return el ? worst : 'no title';
    }, width > 768 ? TITLE[lang] : NAME);
    expect(over).toBe(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test('실제 사용이 음수면 비율을 숨기고 까닭을 적는다', async ({ browser, baseURL }) => {
  const { ctx, page } = await open(browser, baseURL, report(line({ purchase_value: 5, closing_value: 8, actual_usage: -3, unexplained_variance: -3, stock_take_variance: -3 }), [null, 0]), 1360, 'en');
  await expect(page.locator('body')).toContainText('Actual usage is below zero', { timeout: 25000 });
  await expect(page.locator('body')).toContainText('Food cost —');
  await expect(page.locator('body')).not.toContainText('Incl.');
  await ctx.close();
});

test('부족분·등록이 없으면 새 안내문도 없다', async ({ browser, baseURL }) => {
  const { ctx, page } = await open(browser, baseURL, report(line({ opening_value: 50, closing_value: 20, actual_usage: 30, deducted_usage: 30, theoretical_usage: 30 }), [20, 20]), 1360, 'en');
  await expect(page.locator('body')).toContainText('Opening', { timeout: 25000 });
  for (const s of ['registered during this period', 'while stock showed zero', 'below zero']) await expect(page.locator('body')).not.toContainText(s);
  await ctx.close();
});
