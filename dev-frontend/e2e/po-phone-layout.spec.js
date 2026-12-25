// @ts-check
/**
 * 2026-12-25 Irene «Purchase order창 … 모바일에서 리스트 보이는 창이 너무 작아요. 상단 내용도 접을 수 있게»
 *   발주하기(/pos/purchase-orders) 폰 배치 — 설계 .claude/fable-design-20261225-po-mobile.md §6·§7.
 *   데모 계정만. 서버에 쓰는 요청(발주 만들기·재고 등록)은 브라우저에서 가로채 아무것도 남기지 않는다.
 *   PO_SHOT_DIR 을 주면 크기별 사진을 남긴다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const SHOT = process.env.PO_SHOT_DIR || '';
const ROLES = {
  restaurant: ['demo-restaurant@purplehere.com', 'Restaurant Admin'],
  brand: ['demo-brand@purplehere.com', 'Brand General'],
  foodcourt: ['demo-foodcourt@purplehere.com', 'Foodcourt General'],
  owner: ['demo-owner@purplehere.com', 'Restaurant Owner'],
};
const ids = {};
test.beforeAll(async () => {
  for (const [k, [email]] of Object.entries(ROLES)) {
    const [r] = await sequelize.query('SELECT id FROM users WHERE email = :e', { replacements: { e: email }, type: sequelize.QueryTypes.SELECT });
    ids[k] = r && r.id;
  }
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

async function openPo(browser, role, w, h, { tab = 'mine', lang = 'en', ls = {}, ownerStore = '2' } = {}) {
  const phone = w <= 768;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, ignoreHTTPSErrors: true });
  const token = jwt.sign({ userId: ids[role] }, process.env.JWT_SECRET, { expiresIn: '20m' });
  await ctx.addInitScript(([t, r, l, extra, store]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r);
    if (!sessionStorage.getItem('__seeded')) {
      sessionStorage.setItem('__seeded', '1');
      localStorage.setItem('i18nextLng', l);
      localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));   // 앱 설치 안내 창(전 화면 공통 · × 로 닫으면 3일)이 누르기를 가리지 않게
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
      if (store) sessionStorage.setItem('ownerPoRestaurantId', store);
    }
  }, [token, ROLES[role][1], lang, ls, role === 'owner' ? ownerStore : '']);
  const page = await ctx.newPage();
  const errors = []; const writes = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(u => /\/purchase-orders\/bulk|from-catalog/.test(u.pathname), async route => {
    if (route.request().method() !== 'POST') return route.continue();
    writes.push({ url: route.request().url(), body: route.request().postDataJSON() });
    const cat = /from-catalog/.test(route.request().url());
    await route.fulfill({ status: cat ? 409 : 200, contentType: 'application/json',
      body: JSON.stringify(cat ? { success: false, message: 'e2e-stop' } : { success: true, data: { purchase_orders: [], created: [] } }) });
  });
  await page.goto('/pos/purchase-orders?tab=' + tab);
  return { ctx, page, errors, writes };
}
const rows = page => page.locator('[data-po-row]');
const measure = page => page.evaluate(() => {
  const vis = e => !!e && e.getClientRects().length > 0;
  const R = e => e.getBoundingClientRect();
  const list = document.querySelector('[data-testid=po-list-scroll]');
  const bar = document.querySelector('[data-testid=po-cart-bar]');
  const l = R(list), b = vis(bar) ? R(bar) : null;
  const rowEls = [...document.querySelectorAll('[data-po-row]')];
  const rs = rowEls.map(R);
  const tall = rowEls.filter(e => R(e).height > 96.5 && !/brand/i.test(e.innerText)).map(e => Math.round(R(e).height) + ':' + e.innerText.replace(/\n/g, '|').slice(0, 90));
  const head = document.querySelector('[data-testid=po-header]');
  // 이 화면 본문만 — 앱 머리줄·사이드바·떠 있는 알림 제외
  const root = (head || list).closest('[data-testid=po-header]')?.parentElement || list.parentElement.parentElement.parentElement;
  const fonts = [], taps = [];
  root.querySelectorAll('*').forEach(e => {
    if (!vis(e)) return;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const fs = parseFloat(getComputedStyle(e).fontSize);
    if (own && fs < 12) fonts.push(`${fs}:${e.textContent.trim().slice(0, 30)}`);
    if (/^(BUTTON|INPUT|SELECT)$/.test(e.tagName) && e.type !== 'checkbox' && !e.closest('[data-testid=po-owner-pick]') && R(e).height < 43.5) taps.push(`${Math.round(R(e).height)}:${(e.textContent || e.placeholder || '').trim().slice(0, 30)}`);
    if (/^(INPUT|SELECT)$/.test(e.tagName) && e.type !== 'checkbox' && fs < 16) fonts.push(`입력 ${fs}`);
  });
  return { top: Math.round(l.top), h: Math.round(l.height), rows: rs.length,
    full: rs.filter(r => r.top >= l.top - 1 && r.bottom <= l.bottom + 1).length,
    maxRow: Math.round(Math.max(0, ...rs.map(r => r.height))), avgRow: Math.round(rs.reduce((a, r) => a + r.height, 0) / (rs.length || 1)),
    tall, gap: b ? Math.round((b.top - l.bottom) * 10) / 10 : null, barCut: b ? Math.round(b.bottom - innerHeight) : null,
    head: head ? Math.round(R(head).height) : 0, side: document.documentElement.scrollWidth - innerWidth, fonts: [...new Set(fonts)], taps: [...new Set(taps)] };
});

const MIN = { // §6 목록 높이 · 온전한 줄
  restaurant: { '360x640': 300, '390x664': 324, '390x844': 500 },
  brand: { '360x640': 350, '390x664': 374, '390x844': 550 },
  foodcourt: { '360x640': 300, '390x664': 324, '390x844': 500 },
  owner: { '360x640': 285, '390x664': 310, '390x844': 490 },
};
for (const role of Object.keys(ROLES)) {
  test(`S1 폰 재기 — ${role}`, async ({ browser }) => {
    test.setTimeout(120000);
    for (const tab of role === 'owner' ? ['mine'] : ['mine', 'catalog']) for (const size of Object.keys(MIN[role])) {
      const [w, h] = size.split('x').map(Number);
      const { ctx, page, errors } = await openPo(browser, role, w, h, { tab });
      const has = await rows(page).first().waitFor({ timeout: 12000 }).then(() => true, () => false);
      await page.waitForTimeout(700);
      if (SHOT) await page.screenshot({ path: `${SHOT}/${role}-${size}-${tab}.png` });
      const m = await measure(page);
      console.log('[S1]', role, size, tab, JSON.stringify(m));
      const tag = `${role} ${size} ${tab}`;
      if (role !== 'foodcourt') expect(has, tag + ' 줄이 그려짐').toBe(true);
      expect.soft(m.h, tag + ' 목록 높이').toBeGreaterThanOrEqual(MIN[role][size]);
      const want = h > 800 ? 5 : 3;
      expect.soft(m.full, tag + ' 온전한 줄').toBeGreaterThanOrEqual(Math.min(want, m.rows));
      expect.soft(m.maxRow, tag + ' 줄 높이').toBeLessThanOrEqual(116);
      expect.soft(m.tall, tag + ' 브랜드 재고 안내 없는 줄 ≤96').toEqual([]);
      expect.soft(Math.abs(m.gap), tag + ' 빈칸').toBeLessThanOrEqual(1);
      expect.soft(m.barCut, tag + ' 띠 잘림').toBeLessThanOrEqual(0);
      expect.soft(m.side, tag + ' 가로 밀림').toBeLessThanOrEqual(0);
      expect.soft(m.head, tag + ' 제목 줄').toBeLessThanOrEqual(56);
      expect.soft(m.fonts, tag + ' 작은 글씨').toEqual([]);
      expect.soft(m.taps, tag + ' 낮은 단추').toEqual([]);
      expect(errors).toEqual([]);
      await ctx.close();
    }
  });
}

test('S2·S3·S9 접기 — 숨고·기억하고·다시 펼침 · 마감 한 줄 · PAR 창', async ({ browser }) => {
  for (const [w, h, minH] of [[360, 640, 404], [390, 844, 608]]) {
    const { ctx, page } = await openPo(browser, 'restaurant', w, h);
    await rows(page).first().waitFor();
    const before = await measure(page);
    const line = page.getByTestId('order-cutoff-line');
    if (await line.count()) {
      await line.click();
      await expect(page.getByTestId('order-cutoff-summary')).toBeVisible();
      await page.getByTestId('order-cutoff-collapse').click();
      await expect(line).toBeVisible();
    } else console.log('[S3] 마감 줄 없음 — 확인 못 함');
    const par = page.getByTestId('po-header').getByRole('button', { name: /PAR/ });
    const hasPar = await par.count();
    if (hasPar) { await par.click(); await page.waitForTimeout(300); expect((await measure(page)).h).toBeLessThan(before.h); }
    await page.getByTestId('po-top-fold').click();
    await expect(page.getByTestId('po-header')).toHaveCount(0);
    await page.waitForTimeout(200);
    const urgent = await line.count();
    const m = await measure(page);
    console.log('[S2]', w, 'par', hasPar, 'urgent', urgent, JSON.stringify({ before: before.h, top: m.top, h: m.h, full: m.full }));
    if (SHOT) await page.screenshot({ path: `${SHOT}/folded-${w}x${h}.png` });
    if (!urgent) { expect(m.top).toBeLessThanOrEqual(180); expect(m.h).toBeGreaterThanOrEqual(minH); }
    await page.reload(); await rows(page).first().waitFor();
    await expect(page.getByTestId('po-header')).toHaveCount(0);
    await page.getByTestId('po-top-fold').click();
    await expect(page.getByTestId('po-header')).toBeVisible();
    await page.reload(); await rows(page).first().waitFor();
    await expect(page.getByTestId('po-header')).toBeVisible();
    await ctx.close();
  }
});

test('S4 Filters — 거르기·개수·지우기 (두 탭)', async ({ browser }) => {
  for (const tab of ['mine', 'catalog']) {
    const { ctx, page } = await openPo(browser, 'restaurant', 390, 844, { tab });
    await rows(page).first().waitFor();
    const all = await rows(page).count();
    const btn = page.getByTestId('po-filter-sheet');
    await btn.click();
    const sheet = page.locator('[data-filter-sheet]');
    const sel = sheet.locator('select');
    expect(await sel.count()).toBe(2);
    if (SHOT) await page.screenshot({ path: `${SHOT}/filters-${tab}.png` });
    await sel.nth(0).selectOption({ index: 1 });
    await expect(btn).toContainText('(1)');
    await expect.poll(() => rows(page).count()).toBeLessThan(all);
    await sel.nth(1).selectOption({ index: 1 });
    await expect(btn).toContainText('(2)');
    await sheet.getByRole('button', { name: 'Clear' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => rows(page).count()).toBe(all);
    await ctx.close();
  }
});

test('S5·S7 담기 → 장바구니가 목록 칸을 덮음 → 수량 → 만들기 1회', async ({ browser }) => {
  const { ctx, page, writes } = await openPo(browser, 'restaurant', 360, 640);
  await rows(page).first().waitFor();
  const linked = rows(page).filter({ hasText: /\/\w+ · / });
  await linked.nth(0).click(); await linked.nth(1).click();
  const bar = page.getByTestId('po-cart-bar');
  await expect(bar).toContainText('2');
  await expect(linked.nth(0)).toContainText('×');
  const list = await page.getByTestId('po-list-scroll').boundingBox();
  await bar.click();
  await page.waitForTimeout(300);
  const b = await bar.boundingBox();
  expect(b.y, '목록 시작보다 위까지 덮음').toBeLessThan(list.y);
  await expect(page.getByTestId('po-header')).toBeVisible();
  if (SHOT) await page.screenshot({ path: `${SHOT}/cart-360x640.png` });
  const m = await measure(page);
  console.log('[S7]', JSON.stringify({ fonts: m.fonts, taps: m.taps, side: m.side }));
  expect.soft(m.fonts).toEqual([]); expect.soft(m.taps).toEqual([]); expect(m.side).toBeLessThanOrEqual(0);
  const total = async () => (await bar.innerText()).match(/\d+\.\d\d/)[0];
  const t0 = Number(await total());
  const qty = page.locator('input[type=number]').first();
  await qty.fill(String(Number(await qty.inputValue()) + 5));
  expect(Number(await total())).toBeGreaterThan(t0);
  const create = page.getByRole('button', { name: /Create POs/ });
  const cb = await create.boundingBox();
  expect(cb.y + cb.height).toBeLessThanOrEqual(640);
  expect(cb.height).toBeGreaterThanOrEqual(48);
  await bar.click();
  await expect(create).toBeHidden();
  await bar.click();
  await page.getByRole('button', { name: 'Remove' }).first().click();
  await expect(page.locator('input[type=number]')).toHaveCount(1);
  await create.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body.groups.length).toBe(1);
  await ctx.close();
});

test('S6 ⋯ 는 담기로 번지지 않는다', async ({ browser }) => {
  const { ctx: c, page: p, writes: w } = await openPo(browser, 'restaurant', 390, 664, { tab: 'catalog' });
  await rows(p).first().waitFor();
  // 데모 상품이 모두 연결돼 있으면 ⋯ 가 안 나온다 — 응답에서 «연결 안 됨» 으로만 바꿔 다시 그린다(서버 무변경)
  await p.route('**/api/**', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch(); const body = await res.text();
    await route.fulfill({ response: res, body: body.replace(/"already_mapped":true/g, '"already_mapped":false') });
  });
  await p.reload();
  await rows(p).first().waitFor();
  const more = rows(p).getByRole('button', { name: 'More actions' });
  expect(await more.count(), '⋯ 있는 상품이 있어야 검사가 된다').toBeGreaterThan(0);
  const cart0 = await p.getByTestId('po-cart-bar').innerText();
  await more.first().click();
  const add = p.getByText('Add to My Stock', { exact: true });
  await expect(add).toBeVisible();
  if (SHOT) await p.screenshot({ path: `${SHOT}/more-sheet.png` });
  await p.mouse.click(195, 90);
  await expect(add).toHaveCount(0);
  await p.waitForTimeout(400);
  expect(w.length, '여닫기만으로 아무 요청도 없다').toBe(0);
  expect(await p.getByTestId('po-cart-bar').innerText()).toBe(cart0);
  await more.first().click(); await add.click();
  await expect.poll(() => w.length).toBe(1);
  // 서버가 거절하면(409) 장바구니가 접혀 있어도 까닭이 보인다 — 전엔 접힌 장바구니 안에만 떠서 무반응처럼 보였다
  await expect(p.getByText('e2e-stop').filter({ visible: true })).toBeVisible({ timeout: 2000 });
  await p.waitForTimeout(500);
  expect(w.length, '등록 1번만(담기 요청이 덧붙지 않음)').toBe(1);
  expect(await p.getByTestId('po-cart-bar').innerText()).toBe(cart0);
  await c.close();
});

test('S8 오너 — 매장 고르기 전엔 접히지 않음', async ({ browser }) => {
  const { ctx, page } = await openPo(browser, 'owner', 360, 640, { ls: { po_top_folded: '1' }, ownerStore: '' });
  await expect(page.getByTestId('po-header')).toBeVisible();
  await expect(page.getByText(/Choose which of your restaurants/)).toBeVisible();
  await expect(page.getByTestId('po-top-fold')).toHaveCount(0);
  await ctx.close();
});

test('S10 언어 — 제목 줄 한 줄', async ({ browser }) => {
  for (const lang of ['en', 'ko', 'zh', 'ms']) {
    const { ctx, page } = await openPo(browser, 'restaurant', 360, 640, { lang });
    await rows(page).first().waitFor();
    await page.waitForTimeout(500);
    if (SHOT) await page.screenshot({ path: `${SHOT}/lang-${lang}.png` });
    const m = await measure(page);
    expect(m.head).toBeLessThanOrEqual(56); expect(m.side).toBeLessThanOrEqual(0); expect(m.taps).toEqual([]);
    const cut = await page.getByTestId('po-header').locator('h1').evaluate(e => e.scrollWidth - e.clientWidth);
    expect(cut, lang + ' 제목 안 잘림').toBeLessThanOrEqual(0);
    await ctx.close();
  }
});

test('769 이상은 그대로 — 전환·칩·제목 줄, 접힘 값 무시', async ({ browser }) => {
  // 고치기 전 실측(2026-12-25) 1366x768: 매장 공급업체 탭 293/475 · 브랜드 252/516 · 250/518
  for (const [role, tab, w, h, top, height] of [['restaurant', 'catalog', 1366, 768, 293, 475], ['brand', 'mine', 1366, 768, 252, 516], ['brand', 'catalog', 1366, 768, 250, 518], ['restaurant', 'catalog', 1024, 768, 0, 0], ['restaurant', 'mine', 769, 1024, 0, 0]]) {
    const { ctx, page } = await openPo(browser, role, w, h, { tab, lang: role === 'brand' ? 'en' : 'ko', ls: { po_top_folded: '1', po_view_mode: '{"mine":"card","catalog":"card"}' } });
    await rows(page).first().waitFor();
    await page.waitForTimeout(700);
    if (SHOT) await page.screenshot({ path: `${SHOT}/${role}-${w}x${h}-${tab}.png` });
    const m = await measure(page);
    console.log('[769+]', role, w, tab, JSON.stringify({ top: m.top, h: m.h, gap: m.gap, head: m.head }));
    await expect(page.getByTestId('po-header')).toBeVisible();
    await expect(page.getByTestId('po-filter-sheet')).toHaveCount(0);
    await expect(page.getByTestId('po-top-fold')).toHaveCount(0);
    await expect(page.locator('[aria-pressed]').first()).toBeVisible();
    if (top) { expect.soft(Math.abs(m.top - top)).toBeLessThanOrEqual(1); expect.soft(Math.abs(m.h - height)).toBeLessThanOrEqual(1); }
    else expect.soft(Math.abs(m.gap)).toBeLessThanOrEqual(1);
    await ctx.close();
  }
});
