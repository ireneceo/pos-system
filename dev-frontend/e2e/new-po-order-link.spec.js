// @ts-check
/**
 * 새 발주 화면 — 온라인 주문 링크 «Order online ↗» (2026-12-30 · Irene «발주할 때도 안내해주고. 온라인 발주의 경우»)
 *   카탈로그 · 내 품목 · 장바구니에 보이고, 링크 없는 상품엔 안 보이고, 링크를 눌러도 담기지 않는다.
 * 데모 매장 38 · 업체 4019 · 상품 4337(링크 있음). 장바구니는 브라우저 안에만 있다(서버에 쓰지 않음).
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const ITEM = 'Kimchi 10kg mv8yckd1';
const URL_ = 'https://www.example.com/shop/kimchi-10kg';
let token;
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
});

for (const [width, height] of [[1280, 800], [390, 844]]) for (const view of ['card', 'list']) {
  test(`내 품목·카탈로그·장바구니 링크 — ${width}px ${view}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true });
    await ctx.route('https://www.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); });
    const phone = width <= 768;

    for (const tab of ['catalog', 'mine']) {
      await page.goto(`/pos/purchase-orders/new?tab=${tab}`, { waitUntil: 'domcontentloaded' });
      const rows = page.locator('[data-po-row]');
      await expect(rows.first()).toBeVisible({ timeout: 40000 });
      const toggle = page.getByRole('button', { name: view === 'list' ? /^List/ : /^Card/ });
      if (await toggle.count()) await toggle.first().click();
      const row = rows.filter({ hasText: ITEM }).first();
      await row.scrollIntoViewIfNeeded({ timeout: 40000 });
      const link = row.getByRole('link', { name: /Order online/ });
      await expect(link, `${tab} 링크`).toBeVisible();
      await expect(link).toHaveAttribute('href', URL_);
      await expect(link).toHaveAttribute('rel', /noopener/);
      const fit = await link.evaluate((a) => { const p = a.closest('[data-po-row]').getBoundingClientRect(); const r = a.getBoundingClientRect(); return { inside: r.left >= p.left && r.right <= p.right && r.bottom <= p.bottom + 0.5, h: r.height }; });
      expect(fit.inside, `${tab} 줄 안에 다 보임`).toBe(true);
      if (phone) expect(fit.h, '폰 누르는 높이').toBeGreaterThanOrEqual(44);
      // 링크 없는 상품엔 안 보인다
      expect(await page.getByRole('link', { name: /Order online/ }).count()).toBeLessThan(await rows.count());
      // 눌러도 담기지 않고 새 탭만 열린다
      const [popup] = await Promise.all([ctx.waitForEvent('page'), link.click()]);
      expect(popup.url()).toBe(URL_);
      await popup.close();
      await expect(page.locator('input[type=number]')).toHaveCount(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-po-link-${tab}-${width}-${view}.png` });
    }

    // 내 품목에서 담기 → 장바구니 줄에도 링크
    await page.locator('[data-po-row]').filter({ hasText: ITEM }).first().click({ position: { x: 20, y: 12 } });
    if (phone) { await page.waitForTimeout(3200); await page.getByTestId('po-cart-bar').click(); }
    await expect(page.locator('input[type=number]:visible')).toHaveCount(1);
    const cartLink = page.locator('a:visible', { hasText: 'Order online' }).filter({ hasNot: page.locator('[data-po-row] a') });
    await expect(cartLink.last()).toHaveAttribute('href', URL_);
    expect(await cartLink.last().evaluate((a) => !a.closest('[data-po-row]')), '장바구니 안의 링크').toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-po-link-cart-${width}-${view}.png` });

    // 링크 칸이 없던 때 담아 둔 장바구니도 지금 목록의 값으로 보인다
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) { const v = localStorage.getItem(k) || ''; if (v.includes('seller_product_order_url')) localStorage.setItem(k, JSON.stringify(JSON.parse(v), (kk, vv) => (kk === 'seller_product_order_url' ? undefined : vv))); } });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-po-row]').first()).toBeVisible({ timeout: 40000 });
    if (phone) await page.getByTestId('po-cart-bar').click();
    await expect.poll(() => page.locator('a:visible', { hasText: 'Order online' }).evaluateAll((l) => l.filter((a) => !a.closest('[data-po-row]')).length)).toBe(1);
    expect(errors).toHaveLength(0);
    await ctx.close();
  });
}
