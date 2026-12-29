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

// 2026-12-29: 앱 설치 안내를 아직 안 닫은 기기 — 설치 카드·프린터 알림·아래 단추 줄이 서로 덮지 않는다.
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1024, 768]]) {
  test(`설치 안내도 서로 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: IPHONE, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.removeItem('printerGapDismissed'); localStorage.removeItem('pos.pwa-install.dismissed_until'); });
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    const notice = page.getByTestId('printer-gap-banner');
    const card = page.getByTestId('pwa-install-banner');
    const clear = async (sel, name) => {
      await expect(notice).toBeVisible({ timeout: 30000 });
      await expect(card).toBeVisible();
      await expect.poll(async () => {
        const [n, c, b] = [await notice.boundingBox(), await card.boundingBox(), sel ? await boxOf(page, sel) : null];
        if (!n || !c || (sel && !b)) return 'missing';
        return [overlap(n, c) && 'notice-card', b && overlap(n, b) && 'notice-bar', b && overlap(c, b) && 'card-bar', (n.y < 0 || c.y < 0) && 'off-screen'].filter(Boolean).join();
      }, { message: name, timeout: 4000 }).toBe('');
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/install-${width}-${name}.png` });
    };
    await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
    const row = page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first();
    await row.scrollIntoViewIfNeeded({ timeout: 40000 }); await row.click();
    const bar = '[data-testid=po-cart-bar]';
    await clear(bar, 'po');
    await notice.click(); await clear(bar, 'po-open');
    const b = await boxOf(page, bar);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('button:has-text("Create POs")')).toBeVisible();
    await clear('button:has-text("Create POs")', 'cart');
    await page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });
    await clear(null, 'staging');
    // 맨 아래까지 내리면 «Submit All» 줄이 바닥에 닿는다
    const submit = page.getByRole('button', { name: 'Submit All', exact: true });
    await submit.scrollIntoViewIfNeeded({ timeout: 20000 });
    await page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 40) e.scrollTop = e.scrollHeight; }));
    await clear('button:has-text("Submit All")', 'staging-end');
    await ctx.close();
  });
}

// 2026-12-29: 넓은 화면 — 발주 대기 맨 아래에서 «프린터 미지정» 알림이 건수·합계·배송비 글을 덮던 것.
for (const [width, height, ua, lng] of [[1280, 800, undefined, 'ko'], [1440, 900, undefined, 'en'], [1280, 800, IPHONE, 'en']]) {
  test(`넓은 화면 아래 줄 전체를 덮지 않음 — ${width}x${height}${ua ? ' 설치 안내' : ''}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: ua, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.addInitScript(([l, card]) => {
      localStorage.setItem('i18nextLng', l); localStorage.removeItem('printerGapDismissed');
      if (card) localStorage.removeItem('pos.pwa-install.dismissed_until'); else localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000));
    }, [lng, !!ua]);
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    const notice = page.getByTestId('printer-gap-banner');
    const card = page.getByTestId('pwa-install-banner');
    const gap = async () => { const n = await notice.boundingBox(); return n ? Math.round(height - n.y - n.height) : -1; };
    const covered = async (loc) => {
      const boxes = [];
      for (const el of await loc.all()) { const b = await el.boundingBox(); if (b) boxes.push(b); }
      const notes = [await notice.boundingBox(), ua ? await card.boundingBox() : null].filter(Boolean);
      return boxes.length ? boxes.filter((b) => notes.some((n) => overlap(n, b))).length : -1;
    };

    // 발주 화면 — 장바구니 줄은 오른쪽 칸에만 있어 왼쪽 알림은 바닥 그대로, 오른쪽 설치 안내만 비켜난다
    await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
    const row = page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first();
    await row.scrollIntoViewIfNeeded({ timeout: 40000 }); await row.click();
    await expect(notice).toBeVisible({ timeout: 30000 });
    if (ua) await expect(card).toBeVisible();
    const bar = page.locator('[data-bottom-bar]:visible');
    await expect.poll(() => covered(bar), { timeout: 4000 }).toBe(0);
    expect(await gap(), '발주 화면 알림 자리').toBe(16);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/wide-${width}-${ua ? 'install-' : ''}po.png` });

    await page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });
    await expect(bar).toHaveCount(1, { timeout: 30000 });
    await expect(notice).toBeVisible({ timeout: 30000 });
    // 아래 줄이 아직 화면 밖인 맨 위에서는 바닥 그대로
    if ((await bar.boundingBox()).y >= height) expect(await gap(), '발주 대기 맨 위 알림 자리').toBe(16);
    await page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 40) e.scrollTop = e.scrollHeight; }));
    await expect.poll(() => covered(bar), { message: '발주 대기 아래 줄 덮임', timeout: 4000 }).toBe(0);
    // 마지막 발주 카드의 단추도 덮지 않는다
    expect(await covered(page.locator('button:visible:not([data-testid=printer-gap-banner] *):not([data-bottom-notice] *)')), '단추 덮임').toBe(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/wide-${width}-${ua ? 'install-' : ''}staging-end.png` });
    await ctx.close();
  });
}
