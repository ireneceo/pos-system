// @ts-check
/**
 * 2026-12-22 Irene «포스에 경고 안내 뜨게 할일/업무요청일아 연결할 수 있어?» — docs/STORE_TASKS_DESIGN.md §15
 * 데모 매장 38 에서만. 시험 업무는 «[Check]» 로 만들고 끝나면 지운다. 원래 있던 업무 숫자에 기대지 않게 /count 응답은 이 시험 줄만 남겨 넘긴다.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext } = require('./fixtures/demo-guard');

const T = '/api/restaurants/38/tasks';
const SIZES = [[1024, 768], [1280, 800], [1366, 768], [768, 1024]];
const PHONES = [[320, 640], [360, 740], [390, 844], [430, 932], [599, 900]];   // 검색줄에 빈 칸이 없는 폭 — 숫자 단추만
let auth; let token; let made = [];

test.describe.configure({ mode: 'parallel' });   // 줄마다 자기 시험 업무만 보므로 같이 돌려도 섞이지 않는다. 단 /count 는 5줄까지이고 데모 매장에 원래 뜬 업무가 있어 작업자는 2개까지(3개면 «중요» 줄이 밀려남 — 2026-12-22 실측)
test.beforeAll(async ({ playwright }, info) => {
  const baseURL = info.project.use.baseURL;
  const rq = await playwright.request.newContext({ baseURL });
  const r = await demoLogin(rq, baseURL, 'demo_restaurant_admin');
  assertDemoContext(baseURL, r.user);
  token = r.token; auth = { Authorization: `Bearer ${token}` };
  await rq.dispose();
});
test.afterEach(async ({ page, request }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  for (const id of made) await request.post(`${T}/${id}/cancel`, { headers: auth, data: {} });
  made = [];
});

async function add(request, over) {
  const r = await request.post(T, { headers: auth, data: { title: '[Check] Count the freezer stock and order more', priority: 'urgent', pos_alert: true, ...over } });
  expect(r.status()).toBe(201);
  const { id } = (await r.json()).data; made.push(id); return id;
}
async function openPos(page, { lng = 'en', full = false } = {}) {
  await page.addInitScript(([t, l, f]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
    localStorage.setItem('i18nextLng', l); localStorage.setItem('cd.autoOpen', '0'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000));
    if (!sessionStorage.getItem('__fs')) { localStorage.setItem('pos_fullscreen', f ? '1' : '0'); sessionStorage.setItem('__fs', '1'); }
    const P = window.AudioContext && window.AudioContext.prototype; window.__beeps = 0;
    if (P) { const o = P.createOscillator; P.createOscillator = function () { window.__beeps += 1; return o.call(this); }; }
  }, [token, lng, full]);
  await page.route('**/tasks/count', async (route) => {
    const res = await route.fetch(); const j = await res.json();
    j.data.pos_list = j.data.pos_list.filter((x) => made.includes(x.id)); j.data.pos_alerts = j.data.pos_list.length;
    await route.fulfill({ response: res, json: j });
  });
  await page.goto('/restaurant/38/pos-terminal', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('pos-task-dock')).toBeVisible({ timeout: 40000 });
}
/** 안내 부품과 겹치는 POS 의 누르는 요소·글 */
const overlaps = (page) => page.evaluate(() => {
  const dock = document.querySelector('[data-testid="pos-task-dock"]'); const d = dock.getBoundingClientRect();
  const els = [...document.querySelectorAll('button, input, select, a, [role="button"]')].filter((e) => !dock.contains(e));
  return els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top; })
    .map((e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).slice(0, 40));
});

for (const lng of ['en', 'ms']) for (const full of [false, true]) {
  test(`자리 — ${lng} · ${full ? '전체화면' : '보통'} · 4해상도에서 보이고 겹침 0(펼침·접힘)`, async ({ page, request }) => {
    test.setTimeout(90000);
    await add(request, {});
    await page.setViewportSize({ width: SIZES[0][0], height: SIZES[0][1] });
    await openPos(page, { lng, full });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(1300);
      await expect(page.getByTestId('pos-task-strip')).toBeVisible();
      expect(await overlaps(page), `펼침 ${width}x${height}`).toEqual([]);
    }
    await page.getByTestId('pos-task-strip').getByRole('button').first().click();
    await expect(page.getByTestId('pos-task-drawer')).toBeVisible();
    await page.getByTestId('pos-task-drawer').locator('button').first().click();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(1300);
      await expect(page.getByTestId('pos-task-button')).toBeVisible();
      await expect(page.getByTestId('pos-task-strip')).toHaveCount(0);
      expect(await overlaps(page), `접힘 ${width}x${height}`).toEqual([]);
    }
  });
}

for (const lng of ['en', 'ms', 'ko', 'zh']) for (const full of [false, true]) {
  test(`휴대폰 — ${lng} · ${full ? '전체화면' : '보통'} · 메뉴·주문 두 칸 모두 숫자 단추가 보이고 겹침 0`, async ({ page, request }) => {
    test.setTimeout(90000);
    await add(request, {});
    await page.setViewportSize({ width: 390, height: 844 });
    await openPos(page, { lng, full });
    for (const pane of ['menu', 'order']) {
      await page.getByTestId(`pos-phone-pane-${pane}`).click();
      for (const [width, height] of PHONES) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(1300);
        const at = `${pane} ${width}x${height}`;
        await expect(page.getByTestId('pos-task-button'), at).toHaveText('1');
        expect(await overlaps(page), at).toEqual([]);
        const box = await page.getByTestId('pos-task-button').boundingBox();
        expect(box.x >= 0 && box.x + box.width <= width, `${at} 화면 안`).toBe(true);
        const cut = await page.getByTestId('pos-phone-pane-bar').locator('button').evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth || b.offsetHeight > 46).length);
        expect(cut, `${at} 막대 글자 잘림·두 줄`).toBe(0);
      }
    }
    // 막대를 원래 폭으로 되돌리면 겹침이 잡혀야 한다 — 위 «겹침 0» 이 빈 검사가 아님을 보인다
    await page.addStyleTag({ content: '[data-testid="pos-phone-pane-bar"] { padding-right: 12px !important; }' });
    expect((await overlaps(page)).length).toBeGreaterThan(0);
  });
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`윗줄 높이가 바뀌면 바로 따라감 — ${width}`, async ({ page, request }) => {
    await add(request, {});
    await page.setViewportSize({ width, height });
    await openPos(page);
    await page.waitForTimeout(1500);
    // 윗줄을 60px 키우고 두 번 그린 뒤(1초 재기 전) 자리 차이
    const moved = await page.evaluate(async () => {
      const dock = document.querySelector('[data-testid="pos-task-dock"]'); const top = () => dock.getBoundingClientRect().top;
      const frame = () => new Promise((r) => requestAnimationFrame(r)); const out = [];
      for (const mb of ['60px', '0px', '60px']) {
        const before = top();
        document.querySelector('[data-testid="pos-phone-pane-bar"]').previousElementSibling.style.marginBottom = mb;
        for (let i = 0; i < 4; i += 1) await frame();
        out.push(Math.round(top() - before));
      }
      return out;
    });
    expect(moved).toEqual([60, -60, 60]);
  });
}

test('휴대폰 — 단추로 서랍을 열어 끝내면 숫자가 사라지고 담은 주문은 그대로 · 창구가 고장 나면 막대는 원래 폭', async ({ page, request }) => {
  test.setTimeout(90000);
  const id = await add(request, {});
  await page.setViewportSize({ width: 390, height: 844 });
  await openPos(page);
  await page.getByText('Japchae').first().click();
  const order = page.getByTestId('pos-phone-pane-order');
  await expect(order).toHaveText('Order (1)');
  await page.getByTestId('pos-task-button').click();
  const drawer = page.getByTestId('pos-task-drawer');
  const row = page.getByTestId(`task-${id}`);
  await row.getByRole('button', { name: 'Mark done' }).click();
  await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible();
  const d = await drawer.boundingBox();
  expect(d.x >= 0 && d.x + d.width <= 390).toBe(true);
  await drawer.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('pos-task-button')).toHaveText('≡');
  await expect(order).toHaveText('Order (1)');
  await order.click();
  await expect(page.getByText('1 item', { exact: true })).toBeVisible();
  // 결제 창은 단추 위를 덮는다
  await page.getByRole('button', { name: 'Pay Now' }).click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => {
    const k = document.querySelector('[data-testid="pos-task-dock"]'); const r = k.getBoundingClientRect();
    return !k.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), '결제 창이 단추를 덮음').toBe(true);

  await page.unroute('**/tasks/count');
  await page.route('**/tasks/count', (r) => r.fulfill({ status: 500, json: { success: false } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(order).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('pos-task-dock')).toHaveCount(0);
  const o = await order.boundingBox();
  expect(Math.round(o.x + o.width)).toBe(378);
});

test('중요는 8초 뒤 접힘 · 숫자는 남음 · 새 긴급이 생기면 다시 펼쳐지고 저절로 안 접힘 · 접으면 갱신 뒤에도 그대로 · 소리 0', async ({ page, request }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await add(request, { priority: 'important' });
  await openPos(page);
  const strip = page.getByTestId('pos-task-strip');
  await expect(strip).toContainText('Important');
  await expect(strip).toHaveCount(0, { timeout: 11000 });
  await expect(page.getByTestId('pos-task-button')).toHaveText('1');
  await add(request, { title: '[Check] urgent one' });
  await expect(strip).toContainText('Urgent', { timeout: 40000 });
  await expect(strip).toContainText('+1');
  await page.waitForTimeout(10000);
  await expect(strip).toBeVisible();
  await page.getByTestId('pos-task-hide').click();
  await expect(strip).toHaveCount(0);
  await page.waitForResponse((r) => r.url().endsWith('/tasks/count'), { timeout: 40000 });
  await page.waitForTimeout(500);
  await expect(strip).toHaveCount(0);
  await expect(page.getByTestId('pos-task-drawer')).toHaveCount(0);
  expect(await page.evaluate(() => window.__beeps)).toBe(0);
});

test('날짜 — 내일 것은 안 뜨고 어제 것은 Late 로 뜸 · 서랍에서 끝내면 사라지고 담은 주문은 그대로 · 결제 창이 위', async ({ page, request }) => {
  test.setTimeout(90000);
  const today = (await (await request.get(`${T}/count`, { headers: auth })).json()).data.date;
  const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  await add(request, { title: '[Check] tomorrow', due_date: day(1) });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPos(page);
  await expect(page.getByTestId('pos-task-button')).toHaveText('≡');
  const late = await add(request, { title: '[Check] yesterday', due_date: day(-1), priority: 'important' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const strip = page.getByTestId('pos-task-strip');
  await expect(strip).toContainText('Late · [Check] yesterday', { timeout: 40000 });

  await page.getByText('Japchae').first().click();
  await expect(page.getByText('1 item', { exact: true })).toBeVisible();
  // 결제 창이 안내 위를 덮는다
  await page.getByRole('button', { name: 'Pay Now' }).click();
  await page.waitForTimeout(800);
  const covered = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="pos-task-dock"]'); const r = d.getBoundingClientRect();
    return !d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(covered, '결제 창이 안내를 덮음').toBe(true);
  await page.keyboard.press('Escape');
  const close = page.getByRole('button', { name: /^(cancel|close|×|✕)$/i }).last();
  if (await close.isVisible().catch(() => false)) await close.click();

  await strip.getByRole('button').nth(1).click();
  const row = page.getByTestId(`task-${late}`);
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Mark done' }).click();
  await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible();
  await page.getByTestId('pos-task-drawer').getByRole('button', { name: 'Close' }).click();
  await expect(strip).toHaveCount(0);
  await expect(page.getByText('1 item', { exact: true })).toBeVisible();
});

test('서랍에서 새 업무 — 화면 키보드로 적기 · 업무 창구가 고장 나면 안내만 숨고 POS 는 정상', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openPos(page);
  await page.getByTestId('pos-task-button').click();
  await page.getByTestId('pos-task-drawer').getByRole('button', { name: 'New task' }).click();
  for (const k of ['a', 'b', '7']) await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.locator('#task-title')).toHaveValue('ab7');
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.unroute('**/tasks/count');
  await page.route('**/tasks/count', (r) => r.fulfill({ status: 500, json: { success: false } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Pay Now' })).toBeVisible({ timeout: 40000 });
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('pos-task-dock')).toHaveCount(0);
  expect(errors).toEqual([]);
});
