// @ts-check
/**
 * «No printer» 알림이 휴대폰·태블릿 발주 화면의 장바구니 줄과 «Create POs» 를 덮지 않는다 (2026-12-28).
 * 데모 매장 38 · 장바구니는 브라우저 안에만 있고 발주는 만들지 않는다. 데모 매장은 주방 두 곳의 프린터가 비어 있어 알림이 뜬다.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
let token;
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
});

const boxOf = (page, sel) => page.locator(sel).first().boundingBox();
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1024, 768]]) {
  test(`알림이 아래 단추를 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.removeItem('printerGapDismissed'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); });
    // 프린터 설정은 매장 화면에 들어갈 때 읽힌다 — 먼저 거친다
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
    const notice = page.getByTestId('printer-gap-banner');
    const bar = '[data-testid=po-cart-bar]';
    const create = 'button:has-text("Create POs")';
    const row = page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first();
    await row.scrollIntoViewIfNeeded({ timeout: 40000 }); await row.click();
    await expect(notice).toBeVisible({ timeout: 30000 });
    const clear = async (sel, name) => {
      await expect.poll(async () => { const n = await notice.boundingBox(); const b = await boxOf(page, sel); return !!n && !!b && !overlap(n, b); }, { message: `${name} 덮임`, timeout: 3000 }).toBe(true);
      const n = await notice.boundingBox();
      expect(n.y, `${name} 알림이 화면 밖`).toBeGreaterThanOrEqual(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/notice-${width}-${name}.png` });
    };
    await clear(bar, 'closed-pill');
    await notice.click(); await clear(bar, 'closed-open');
    // 장바구니 줄 왼쪽·가운데를 눌러도 장바구니가 열린다
    const b = await boxOf(page, bar);
    await page.mouse.click(b.x + 40, b.y + b.height / 2);
    await expect(page.locator(create)).toBeVisible();
    await clear(create, 'cart-pill');
    const c = await boxOf(page, create);
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent || '', [c.x + 20, c.y + c.height / 2])).toContain('Create POs');
    await notice.click(); await clear(create, 'cart-open');
    await ctx.close();
  });
}
