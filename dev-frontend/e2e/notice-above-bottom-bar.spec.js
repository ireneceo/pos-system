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
let brandToken;
const tokenFor = (email) => execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: '${email}' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = tokenFor('demo-restaurant@purplehere.com');
  brandToken = tokenFor('demo-brand@purplehere.com');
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
    const clear = async (sel, name, cardHidden = false) => {
      await expect(notice).toBeVisible({ timeout: 30000 });
      if (cardHidden) { await expect(card).toBeHidden(); return; }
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
    await clear('button:has-text("Create POs")', 'cart', true);   // 장바구니를 펼친 동안은 설치 안내를 숨긴다(2027-01-02)
    const top = await boxOf(page, bar);
    await page.mouse.click(top.x + 40, top.y + 20);
    await clear(bar, 'po-closed');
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

// 2026-12-29: 재고 실사 — 단추가 본문 맨 끝에 있는 화면. 끝까지 내리면 안내가 합계 줄·단추를 덮지 않는다.
// 진행 중 실사는 응답만 꾸며 낸다(데모 매장에 실사를 만들지 않음).
for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1280, 800]]) {
  test(`재고 실사 끝 단추를 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: IPHONE, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'ko'); localStorage.removeItem('printerGapDismissed'); localStorage.removeItem('pos.pwa-install.dismissed_until'); });
    const items = ['Gochujang', 'Soy Sauce', 'Sesame Oil'].map((name, i) => ({ id: i + 1, ingredient_id: i + 1, theoretical_stock: 5, actual_stock: null, variance: null, unit_cost: 1, variance_value: null, variance_reason: null, notes: null, ingredient: { id: i + 1, name, unit: 'kg', category: 'Sauces', owner_type: 'restaurant', base_quantity: 1 } }));
    const st = { id: 999999999, stock_take_date: '2026-12-29', status: 'in_progress', total_items: 3, items_with_variance: 0, total_variance_value: null, variance_percentage: null, items };
    await page.route(/\/stock-takes/, (r) => {
      if (r.request().method() !== 'GET') return r.abort();
      const one = /\/stock-takes\/\d+/.test(r.request().url());
      return r.fulfill({ json: { success: true, data: one ? st : [st] } });
    });
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    await page.goto('/restaurant/38/stock-take', { waitUntil: 'domcontentloaded' });
    const buttons = ['취소', '중간 저장', '실사 완료'].map((name) => page.getByRole('button', { name, exact: true }));
    const summary = page.getByText('0 / 3', { exact: true });
    const notice = page.getByTestId('printer-gap-banner');
    const card = page.getByTestId('pwa-install-banner');
    await expect(buttons[2]).toBeVisible({ timeout: 40000 });
    await expect(notice).toBeVisible({ timeout: 30000 });
    await expect(card).toBeVisible();
    const toEnd = () => page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 10) e.scrollTop = e.scrollHeight; }));
    const covered = async () => {
      await toEnd();
      const notes = [await notice.boundingBox(), (await card.count()) ? await card.boundingBox() : null].filter(Boolean);
      const bad = [];
      for (const loc of [summary, ...buttons]) {
        const b = await loc.boundingBox();
        if (!b || b.y < 0 || b.y + b.height > height || notes.some((n) => overlap(n, b))) bad.push(await loc.innerText());
      }
      return bad.join();
    };
    await expect.poll(covered, { message: '덮이거나 화면 밖', timeout: 5000 }).toBe('');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/stocktake-${width}.png` });
    for (const b of buttons.slice(0, 2)) await b.click({ trial: true, timeout: 3000 });
    // 안내를 닫으면 빈 자리도 줄어든다
    const spacer = page.getByTestId('bottom-notice-spacer');
    const before = await spacer.evaluate((e) => e.offsetHeight);
    await card.getByRole('button').first().click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => spacer.evaluate((e) => e.offsetHeight), { timeout: 3000 }).toBeLessThan(before);
    await expect.poll(covered, { timeout: 5000 }).toBe('');
    await ctx.close();
  });
}

// 2026-12-29: 재고품목 — 카드 단추가 본문 맨 끝. 끝까지 내리면 안내가 마지막 카드의 단추(수정·비활성화·삭제)를 덮지 않는다. 누르지는 않는다(trial).
for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1280, 800]]) {
  test(`재고품목 카드 단추를 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: IPHONE, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'ko'); localStorage.removeItem('printerGapDismissed'); localStorage.removeItem('pos.pwa-install.dismissed_until'); });
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });
    const notice = page.getByTestId('printer-gap-banner');
    const card = page.getByTestId('pwa-install-banner');
    const buttons = ['수정', '비활성화', '삭제'].map((name) => page.getByRole('button', { name, exact: true }).last());
    await expect(buttons[2]).toBeVisible({ timeout: 40000 });
    await expect(notice).toBeVisible({ timeout: 30000 });
    await expect(card).toBeVisible();
    const covered = async () => {
      await page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 10) e.scrollTop = e.scrollHeight; }));
      const notes = [await notice.boundingBox(), (await card.count()) ? await card.boundingBox() : null].filter(Boolean);
      const bad = [];
      for (const loc of buttons) {
        const b = await loc.boundingBox();
        if (!b || b.y < 0 || b.y + b.height > height || notes.some((n) => overlap(n, b))) bad.push(await loc.innerText());
      }
      return bad.join();
    };
    // 전체 목록의 마지막 카드 → 검색으로 카드 1장만 남았을 때
    await expect.poll(covered, { message: '전체 목록: 덮이거나 화면 밖', timeout: 5000 }).toBe('');
    await page.getByPlaceholder(/검색/).first().fill('Gochujang');
    await expect(page.getByRole('button', { name: '삭제', exact: true })).toHaveCount(1, { timeout: 10000 });
    await expect.poll(covered, { message: '검색 1장: 덮이거나 화면 밖', timeout: 5000 }).toBe('');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ingredients-${width}.png` });
    for (const b of buttons) await b.click({ trial: true, timeout: 3000 });
    // 안내를 닫으면 빈 자리도 줄어든다
    const spacer = page.getByTestId('bottom-notice-spacer');
    const before = await spacer.evaluate((e) => e.offsetHeight);
    await card.getByRole('button').first().click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => spacer.evaluate((e) => e.offsetHeight), { timeout: 3000 }).toBeLessThan(before);
    await expect.poll(covered, { timeout: 5000 }).toBe('');
    await ctx.close();
  });
}

// 2027-01-01: 타임클락 — 안내가 떠 있어도 내리지 않고 숫자판 네 줄이 다 보이고 눌린다. 안내를 닫으면 원래 크기로 돌아온다. 숫자 하나만 눌러 본다(출퇴근 기록 없음).
for (const [width, height] of [[390, 844], [390, 664], [360, 640], [360, 560], [768, 1024], [1024, 768], [1280, 800]]) {
  test(`타임클락 숫자판을 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: IPHONE, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.removeItem('printerGapDismissed'); localStorage.removeItem('pos.pwa-install.dismissed_until'); });
    await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
    await page.goto('/restaurant/38/time-clock', { waitUntil: 'domcontentloaded' });
    const notice = page.getByTestId('printer-gap-banner');
    const card = page.getByTestId('pwa-install-banner');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '✕', '0', '⌫'].map((name) => page.getByRole('button', { name, exact: true }).and(page.locator(':not([data-bottom-notice] *)')));
    const close = page.getByRole('button', { name: 'Close', exact: true });
    await expect(keys[10]).toBeVisible({ timeout: 40000 });
    await expect(notice).toBeVisible({ timeout: 30000 });
    await expect(card).toBeVisible();
    const covered = async () => {
      const notes = [await notice.boundingBox(), (await card.count()) ? await card.boundingBox() : null, await close.boundingBox()].filter(Boolean);
      const bad = [];
      for (const k of keys) {
        const b = await k.boundingBox();
        if (!b || b.y < 0 || b.y + b.height > height || notes.some((n) => overlap(n, b))) bad.push(await k.innerText());
      }
      return bad.join();
    };
    // 높이 560 은 카드까지 떠 있으면 자리가 모자라 내려야 한다 — 닫은 뒤만 본다
    if (height >= 600) {
      await expect.poll(covered, { message: '덮이거나 화면 밖', timeout: 5000 }).toBe('');
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/timeclock-${width}x${height}.png` });
      for (const k of keys) await k.click({ trial: true, timeout: 3000 });
    }
    await keys[10].click();
    await keys[11].click();
    await card.getByRole('button').first().click();
    await expect(card).toHaveCount(0);
    // 안내를 닫아 «프린터 미지정» 알약만 남아도 덮지 않는다(2027-01-02). 낮은 폰만 키가 60(아주 낮으면 48), 나머지는 원래 68
    if (width <= 1024) await expect.poll(async () => Math.round((await keys[10].boundingBox()).height), { timeout: 3000 }).toBe(height <= 620 ? 48 : height <= 740 ? 60 : 68);
    await expect.poll(covered, { message: '닫은 뒤: 덮이거나 화면 밖', timeout: 3000 }).toBe('');
    for (const k of keys) await k.click({ trial: true, timeout: 3000 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/timeclock-${width}x${height}-closed.png` });
    await ctx.close();
  });
}

// 2027-01-01: 하루 일정표 고치기(Cancel·Save)와 재고 목록에서 재료를 골랐을 때 나오는 바닥 줄. 저장·발주는 누르지 않는다.
// 브랜드 화면은 프린터 알림이 없고 설치 안내만 뜬다.
const toEnd = (page) => page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(e).overflowY + (e === document.scrollingElement ? 'auto' : ''))) e.scrollTop = e.scrollHeight; }));
// open 은 { bar: 바닥 줄 단추들, last: 끝까지 내렸을 때 그 줄 바로 위에 있는 것 } 을 돌려준다.
const openSchedule = async (page) => {
  await page.goto('/restaurant/38/todos?tab=today&view=schedule', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('schedule-list').getByRole('button', { name: /new/i }).click({ timeout: 40000 });
  const form = page.getByTestId('schedule-edit');
  const add = form.getByRole('button', { name: 'Add a line', exact: true });
  for (let i = 0; i < 4; i++) { await toEnd(page); await add.evaluate((e) => e.click()); }
  return { bar: ['Cancel', 'Save'].map((name) => form.getByRole('button', { name, exact: true })), last: add };
};
// 데모 매장·브랜드에는 공급처가 연결된 부족 재료가 없어 고르는 칸이 안 나온다 — 화면이 받는 응답만 «연결됨» 으로 꾸미고 쓰기 요청은 막는다.
const openStock = (url) => async (page) => {
  let names = [];
  await page.route(/\/api\/purchase-orders/, async (r) => {
    if (r.request().method() !== 'GET') return r.abort();
    if (!r.request().url().endsWith('/suggestions')) return r.continue();
    const res = await r.fetch(); const json = await res.json();
    json.data.groups = json.data.groups.map((g) => ({ ...g, seller_type: g.seller_type || 'supplier', seller_entity_id: g.seller_entity_id || 999999999 }));
    names = json.data.groups.flatMap((g) => g.items.map((i) => i.ingredient.name));
    return r.fulfill({ response: res, json });
  });
  await page.route(/\/(inventory|product-ingredients)(\?|$)/, async (r) => {
    if (r.request().resourceType() === 'document' || r.request().method() !== 'GET') return r.continue();
    const res = await r.fetch(); const json = await res.json();
    if (Array.isArray(json.data)) json.data = json.data.map((i) => ({ ...i, has_seller_source: true, seller_source_all_off: false, sellers: [{ seller_type: 'supplier', seller_name: 'Check' }] }));
    return r.fulfill({ response: res, json });
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Stock List', exact: true }).click({ timeout: 40000 });
  await expect.poll(() => names.length, { timeout: 20000 }).toBeGreaterThan(0);
  const box = page.getByRole('checkbox', { name: /for bulk order$/ }).first();
  // 폰은 카드를 펼쳐야 고르는 칸이 나온다
  if (page.viewportSize().width <= 768) await page.getByText(names[0], { exact: true }).first().click({ timeout: 20000 });
  await box.click({ timeout: 20000 });
  const bar = ['Clear', /^Select all suggestions/, /^Order Selected/].map((name) => page.getByRole('button', { name, exact: typeof name === 'string' }).last());
  return { bar, last: page.viewportSize().width <= 768 ? page.locator('[data-testid^=phone-stock-]').last() : page.locator('button:visible:not([data-bottom-bar] *):not([data-bottom-notice] *):not([data-printer-notice]):not([data-printer-notice] *)').last() };
};
for (const [screen, open, brand] of [['일정표 고치기', openSchedule, false], ['매장 재고 선택 줄', openStock('/restaurant/38/inventory'), false], ['브랜드 재고 선택 줄', openStock('/pos/brand-inventory'), true]]) {
  for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1024, 768], [1280, 800]]) {
    for (const install of brand ? [true] : [false, true]) {
      test(`${screen} 단추를 덮지 않음 — ${width}x${height}${install ? ' 설치 안내' : ''}`, async ({ browser, baseURL }) => {
        const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, brand ? brandToken : token, brand ? 'Brand General' : 'Restaurant Admin'), viewport: { width, height }, userAgent: install ? IPHONE : undefined, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        await page.addInitScript((card) => {
          localStorage.setItem('i18nextLng', 'en'); localStorage.removeItem('printerGapDismissed');
          if (card) localStorage.removeItem('pos.pwa-install.dismissed_until'); else localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000));
        }, install);
        if (!brand) {
          await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
        }
        const { bar: buttons, last } = await open(page);
        const notice = page.getByTestId('printer-gap-banner');
        const card = page.getByTestId('pwa-install-banner');
        if (!brand) await expect(notice).toBeVisible({ timeout: 30000 });
        if (install) await expect(card).toBeVisible({ timeout: 30000 });
        const clear = async (name) => {
          await expect.poll(async () => {
            await toEnd(page);
            const notes = [brand ? null : await notice.boundingBox(), install ? await card.boundingBox() : null].filter(Boolean);
            const bad = notes.some((n) => n.y < 0) ? ['notice off-screen'] : [];
            for (const b of [...buttons, last, page.locator('[data-bottom-bar]:visible')]) {
              const r = (await b.count()) ? await b.boundingBox() : null;
              if (!r) bad.push('missing');
              else if (r.y < 0 || r.y + r.height > height + 1 || notes.some((n) => overlap(n, r))) bad.push((await b.innerText()).replace(/\s+/g, ' '));
            }
            return bad.join(' | ');
          }, { message: `${name}: 덮이거나 화면 밖`, timeout: 4000 }).toBe('');
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/${screen.replace(/ /g, '_')}-${width}${install ? '-install' : ''}-${name}.png` });
          for (const b of buttons) if (await b.isEnabled()) await b.click({ trial: true, timeout: 3000 });
        };
        if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${screen.replace(/ /g, '_')}-${width}${install ? '-install' : ''}-first.png` }); }
        await clear('pill');
        if (!brand && width <= 1024) { await notice.click(); await clear('open'); }
        await ctx.close();
      });
    }
  }
}

// 2027-01-02: 재고 실사 — 표의 차이·사유 칸과 아래 단추가 화면 옆으로 나가지 않는다(4개 언어). 진행 중 실사는 응답만 꾸미고 쓰기는 막는다.
for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [820, 1180], [1024, 768], [1280, 800]]) {
  test(`재고 실사가 화면 폭 안에 다 보임 — ${width}x${height}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const items = ['Short Grain Rice', 'Glass Noodles Extra Long Name 500g'].map((name, i) => ({ id: i + 1, ingredient_id: i + 1, theoretical_stock: '12500.0000', actual_stock: null, variance: null, unit_cost: 1, variance_value: null, variance_reason: null, notes: null, ingredient: { id: i + 1, name, unit: 'kg', category: 'Rice', owner_type: i ? 'brand' : 'restaurant', base_quantity: 1 } }));
    const st = { id: 999999999, stock_take_date: '2027-01-02', status: 'in_progress', total_items: 2, items_with_variance: 0, total_variance_value: null, variance_percentage: null, items };
    await page.route(/\/stock-takes/, (r) => (r.request().method() !== 'GET' ? r.abort() : r.fulfill({ json: { success: true, data: /\/stock-takes\/\d+/.test(r.request().url()) ? st : [st] } })));
    for (const lng of width <= 390 ? ['en', 'ko', 'zh', 'ms'] : ['en']) {
      await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lng);
      await page.goto('/restaurant/38/stock-take', { waitUntil: 'domcontentloaded' });
      const input = page.locator('table input[type=number]').first();
      await input.fill('12345.678', { timeout: 40000 });
      await expect(page.locator('table select')).toHaveCount(1);
      await expect(page.locator('table')).toContainText('-154.322 kg');
      const outside = await page.evaluate(() => {
        const table = document.querySelector('table');
        const box = table.parentElement;
        const bad = [];
        const buttons = [...box.querySelectorAll('button')];
        if (buttons.length < 3) bad.push(`단추 ${buttons.length}`);
        for (const e of [...table.querySelectorAll('td, input, select'), ...buttons]) {
          const r = e.getBoundingClientRect();
          if (r.width && (r.left < 0 || r.right > window.innerWidth || (e.scrollWidth > e.clientWidth + 1 && e.tagName !== 'SELECT' && e.tagName !== 'BUTTON'))) bad.push(`${e.tagName} ${e.textContent.slice(0, 20)} ${Math.round(r.left)}~${Math.round(r.right)}`);
        }
        return bad;
      });
      if (SHOTS) { await input.evaluate((e) => e.scrollIntoView({ block: 'center' })); await page.screenshot({ path: `${SHOTS}/stocktake-fit-${width}-${lng}.png` }); }
      expect(outside, `${lng} 화면 밖`).toEqual([]);
    }
    await ctx.close();
  });
}

// 2027-01-02: 상품·재고 목록 — 끝까지 내리면 안내가 마지막 카드의 단추 줄을 덮지 않는다. 상품은 1개만 남긴 뒤에도. 누르지 않는다(trial).
const LISTS = [
  ['공급업체 상품', 'demo-supplier@purplehere.com', 'Supplier Admin', '/pos/supplier/products'],
  ['푸드코트 상품', 'demo-foodcourt@purplehere.com', 'Foodcourt General', '/pos/foodcourt/general/products'],
  ['브랜드 상품', 'demo-brand@purplehere.com', 'Brand General', '/pos/brand-products'],
  ['매장 재고 목록', 'demo-restaurant@purplehere.com', 'Restaurant Admin', '/restaurant/38/inventory'],
  ['브랜드 재고 목록', 'demo-brand@purplehere.com', 'Brand General', '/pos/brand-inventory'],
];
for (const [screen, email, role, url] of LISTS) {
  for (const [width, height] of [[390, 844], [360, 640]]) {
    test(`${screen} 마지막 카드를 덮지 않음 — ${width}x${height}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, tokenFor(email), role), viewport: { width, height }, userAgent: IPHONE, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'en'); localStorage.removeItem('printerGapDismissed'); localStorage.removeItem('pos.pwa-install.dismissed_until'); });
      if (role === 'Restaurant Admin') {
        await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
      }
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const stock = /inventory/.test(url);
      if (stock) await page.getByRole('button', { name: 'Stock List', exact: true }).click({ timeout: 40000 });
      const brandList = url === '/pos/brand-products';   // 이 화면만 접힌 요약 카드(단추는 펼쳐야 나옴)
      const rows = brandList ? page.locator('[data-testid=products-phone-list] > *') : page.getByRole('button', { name: 'Edit', exact: true });
      const last = stock ? page.locator('[data-testid^=phone-stock-]').last() : rows.last();
      await expect(last).toBeVisible({ timeout: 40000 });
      const card = page.getByTestId('pwa-install-banner');
      await expect(card).toBeVisible({ timeout: 30000 });
      const covered = async () => {
        await toEnd(page);
        const notes = [];
        for (const n of await page.locator('[data-bottom-notice]:visible, [data-printer-notice]:visible').all()) notes.push(await n.boundingBox());
        const b = await last.boundingBox();
        return !b || b.y < 0 || b.y + b.height > height || notes.some((n) => overlap(n, b)) ? JSON.stringify({ b, notes }) : '';
      };
      await expect.poll(covered, { message: '전체 목록', timeout: 5000 }).toBe('');
      if (!stock) {
        const name = brandList ? 'Check Glass Noodle 1kg' : await last.evaluate((e) => { let p = e; while (p && !p.querySelector('h3, h4')) p = p.parentElement; return [...document.querySelectorAll('h3')].map((h) => h.textContent.trim()).filter((n) => p.parentElement.textContent.includes(n)).sort((a, b) => b.length - a.length)[0]; });
        await page.getByPlaceholder(/search/i).first().fill(name);
        await expect(rows).toHaveCount(1, { timeout: 10000 });
        await expect.poll(covered, { message: `검색 1장 (${name})`, timeout: 5000 }).toBe('');
      }
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/list-${url.replace(/\W+/g, '_')}-${width}.png` });
      await last.click({ trial: true, timeout: 3000 });
      await ctx.close();
    });
  }
}

// 2027-01-02: 발주 화면에서 펼친 장바구니 — 안내(접힌 알약·펼친 상자·설치 카드)가 담은 줄과 수량 칸을 어디까지 내려도 덮지 않는다. 발주는 만들지 않는다.
for (const [width, height] of [[390, 844], [360, 800], [360, 640], [768, 1024], [1024, 768], [1280, 800]]) {
  for (const install of [false, true]) {
    test(`펼친 장바구니 줄을 덮지 않음 — ${width}x${height}${install ? ' 설치 안내' : ''}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, userAgent: install ? IPHONE : undefined, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.addInitScript((card) => {
        localStorage.setItem('i18nextLng', 'ko'); localStorage.removeItem('printerGapDismissed');
        if (card) localStorage.removeItem('pos.pwa-install.dismissed_until'); else localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000));
      }, install);
      await page.route(/\/api\/purchase-orders/, (r) => (r.request().method() === 'GET' ? r.continue() : r.abort()));
      await page.goto('/restaurant/38/reservations', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!localStorage.getItem('printerSettings'), null, { timeout: 30000 });
      await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
      const notice = page.getByTestId('printer-gap-banner');
      const card = page.getByTestId('pwa-install-banner');
      const row = page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first();
      await row.scrollIntoViewIfNeeded({ timeout: 40000 }); await row.click();
      await expect(notice).toBeVisible({ timeout: 30000 });
      if (install) await expect(card).toBeVisible();
      if (width <= 1024) { const b = await boxOf(page, '[data-testid=po-cart-bar]'); await page.mouse.click(b.x + 40, b.y + b.height / 2); }
      const create = page.locator('[data-bottom-bar]').last().getByRole('button');
      await expect(create).toBeVisible();
      const qty = page.locator('input[type=number]:visible').last();
      // 담은 줄이 내려가는 칸 — 그 칸 자체가 안내와 겹치지 않으면 어디까지 내려도 가려지지 않는다
      const view = () => qty.evaluate((e) => { let p = e.parentElement; while (!/auto|scroll/.test(getComputedStyle(p).overflowY)) p = p.parentElement; const r = p.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
      const check = async (name) => {
        await expect.poll(async () => {
          const v = await view(); const c = await create.boundingBox();
          const notes = [['알림', await notice.boundingBox()], ['설치', (await card.isVisible()) ? await card.boundingBox() : null]].filter(([, n]) => n);
          return [...notes.filter(([, n]) => overlap(n, v)).map(([k]) => `${k} 줄 덮음`), ...notes.filter(([, n]) => overlap(n, c)).map(([k]) => `${k} 단추 덮음`), ...notes.filter(([, n]) => n.y < 0).map(([k]) => `${k} 화면 밖`), v.height < 100 && `줄 칸 높이 ${Math.round(v.height)}`].filter(Boolean).join();
        }, { message: name, timeout: 4000 }).toBe('');
        await qty.click({ timeout: 3000 });
        await qty.scrollIntoViewIfNeeded();
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/cart-${width}x${height}${install ? '-install' : ''}-${name}.png` });
      };
      if (install && width <= 1024) await expect(card).toBeHidden();
      await check('pill');
      const withNotice = (await view()).height;
      if (width <= 1024) { await notice.click(); await expect(notice).not.toHaveAttribute('data-compact', '1'); }
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/cart-${width}x${height}${install ? '-install' : ''}-open.png` });
      await expect.poll(async () => overlap(await notice.boundingBox(), await view()), { message: '펼친 알림이 줄 덮음', timeout: 4000 }).toBe(false);
      await check('after-open');
      // 안내를 모두 닫으면 비워 둔 자리도 없어진다
      if (install && width > 1024) { await card.getByRole('button').first().click(); await expect(card).toHaveCount(0); }
      if (width <= 1024 && (await notice.getAttribute('data-compact'))) await notice.click();
      await notice.getByRole('button').first().click();
      await expect(notice).toHaveCount(0);
      if (width <= 1024 && install) { await page.getByTestId('po-cart-bar').click(); await expect(card).toBeVisible(); await page.getByTestId('po-cart-bar').click(); await expect(card).toBeHidden(); }
      if (width <= 768) await expect.poll(async () => (await view()).height, { timeout: 3000 }).toBeGreaterThan(withNotice);
      await expect.poll(() => page.getByTestId('bottom-notice-spacer').evaluate((e) => e.offsetHeight), { timeout: 3000 }).toBe(0);
      await ctx.close();
    });
  }
}
