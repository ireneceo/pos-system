// @ts-check
/**
 * 2026-12-26 Irene «왓츠앱이랑 다른 앱으로 내용 공유하는게 승인완료한 것에도 나와야 하는데 승인했을 때 한번만 되고 나머지는 안나와»
 *   오너 «승인 완료» 목록 줄 → «공유» 창(왓츠앱 · 카톡·다른 앱 · 이메일). 새로 열어도·여러 번·다 받은 뒤에도 된다.
 *   승인 대기·초안·취소·«이미 사 왔음» 신고 줄에는 없다.
 * 데모 오너(매장 2) + 승인된 가입 업체 발주 PO-R2-20261226-002. 상태는 시험 중에만 바꾸고 끝에 되돌린다 — 지우지 않는다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const PO = 'PO-R2-20261226-002';
let owner, po;

const restore = () => po && sequelize.query('UPDATE purchase_orders SET status = :s, direct_claim_method = :c WHERE id = :i',
  { replacements: { s: po.status, c: po.direct_claim_method, i: po.id } });
const setPo = (s, c = null) => sequelize.query('UPDATE purchase_orders SET status = :s, direct_claim_method = :c WHERE id = :i',
  { replacements: { s, c, i: po.id } });


test.beforeAll(async () => {
  [owner] = await Q("SELECT id FROM users WHERE email = 'demo-owner@purplehere.com' AND role = 'Restaurant Owner'");
  [po] = await Q(`SELECT p.id, p.status, p.direct_claim_method, r.name, r.branch_name, DATE_FORMAT(p.created_at, '%Y-%m-%d') AS day
    FROM purchase_orders p JOIN restaurants r ON r.id = p.entity_id AND r.is_demo = 1
    WHERE p.po_number = :n AND p.approved_at IS NOT NULL LIMIT 1`, { n: PO });
});
test.afterEach(async () => { await restore(); });
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

/** 발주일이 든 기간으로 목록을 연다 — 기본 «이번 달» 이 지나도 시험이 살아 있게 요청의 기간만 넓힌다. */
const open = async (page, { touch = false, width = 1440, query = '?approved=1' } = {}) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource|font|CORS/i.test(m.text())) errors.push(m.text()); });
  await page.setViewportSize({ width, height: 900 });
  const token = jwt.sign({ userId: owner.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript(([t, touchy]) => {
    localStorage.setItem('auth_token', String(t)); localStorage.setItem('currentUserRole', 'Restaurant Owner');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    const w = /** @type any */ (window);
    w.__opened = []; w.open = (u) => { w.__opened.push(String(u)); return null; };
    w.__shared = null;
    const mm = window.matchMedia.bind(window);
    w.matchMedia = (q) => (q.includes('pointer: coarse') ? { matches: touchy, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} } : mm(q));
    /** @type any */ (navigator).share = async (d) => { w.__shared = d; };
  }, [token, touch]);
  await page.route(/\/api\/purchase-orders\?/, (route) => {
    const u = new URL(route.request().url());
    for (const k of ['from', 'start_date', 'startDate']) if (u.searchParams.has(k)) u.searchParams.set(k, po.day);
    return route.continue({ url: u.toString() });
  });
  await page.goto(`/pos/purchase-orders/history${query}`, { waitUntil: 'networkidle' });
  return errors;
};
const rowOf = (page) => page.locator('tr', { hasText: PO });
const shareBtn = (page) => rowOf(page).getByRole('button', { name: 'Share', exact: true });
const lastOpened = (page) => page.evaluate(() => /** @type any */ (window).__opened);

test('승인 완료 줄 → 공유 → 왓츠앱: 매장 이름·품목이 든 글, 두 번·새로고침 뒤에도', async ({ page }) => {
  test.skip(!owner || !po, `데모 오너 또는 ${PO} 없음`);
  const errors = await open(page);
  await shareBtn(page).click();
  const wa = page.getByRole('button', { name: 'WhatsApp', exact: true });
  await expect(wa).toBeEnabled();
  await wa.click();
  await wa.click();
  const urls = await lastOpened(page);
  expect(urls).toHaveLength(2);
  expect(urls[0]).toBe(urls[1]);
  const text = decodeURIComponent(urls[0].split('?text=')[1]);
  expect(text.split('\n')[0]).toBe(`*${po.branch_name ? `${po.name} (${po.branch_name})` : po.name}*`);
  expect(text).toContain(PO);
  expect(text).toMatch(/\n- \*.+\*.* @ \d/);
  expect(text).not.toContain('(none)');

  await page.reload({ waitUntil: 'networkidle' });
  await expect(shareBtn(page)).toBeVisible();
  // «보기» 옆 창에도 세 단추
  await rowOf(page).getByRole('button', { name: 'View', exact: true }).click();
  for (const name of ['WhatsApp', 'KakaoTalk / other apps', 'Email']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('다 받은 뒤에도 보이고, 승인 대기·취소·이미 사 온 신고에는 없다', async ({ page }) => {
  test.skip(!owner || !po, `데모 오너 또는 ${PO} 없음`);
  await setPo('received');
  await open(page, { query: '' });
  await expect(shareBtn(page)).toBeVisible();
  for (const [s, c] of [['received', 'cash'], ['pending_approval', null], ['draft', null], ['cancelled', null]]) {
    await setPo(s, c);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(rowOf(page)).toBeVisible();
    await expect(shareBtn(page), `${s}/${c}`).toHaveCount(0);
  }
});

test('휴대폰(390): 카톡·다른 앱 → 공유하기 창에 * 없는 글', async ({ page }) => {
  test.skip(!owner || !po, `데모 오너 또는 ${PO} 없음`);
  const errors = await open(page, { touch: true, width: 390 });
  await shareBtn(page).click();
  const apps = page.getByRole('button', { name: 'KakaoTalk / other apps', exact: true });
  await expect(apps).toBeEnabled();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/share-390.png` });
  await apps.click();
  await expect.poll(() => page.evaluate(() => /** @type any */ (window).__shared)).not.toBeNull();
  const shared = await page.evaluate(() => /** @type any */ (window).__shared);
  expect(shared.text).toContain(PO);
  expect(shared.text).not.toContain('*');
  expect(errors).toEqual([]);
});

test('PC: 카톡·다른 앱 → 복사 안내', async ({ page, context }) => {
  test.skip(!owner || !po, `데모 오너 또는 ${PO} 없음`);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await shareBtn(page).click();
  await page.getByRole('button', { name: 'KakaoTalk / other apps', exact: true }).click();
  await expect(page.getByText(/The message is copied/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(PO);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/share-1440.png` });
});

for (const w of [1440, 1280, 1024, 768, 390]) {
  test(`단추가 표 밖으로 잘리지 않는다 (${w}px)`, async ({ page }) => {
    test.skip(!owner || !po, `데모 오너 또는 ${PO} 없음`);
    await open(page, { width: w });
    await shareBtn(page).scrollIntoViewIfNeeded();
    const box = await shareBtn(page).boundingBox();
    expect(box).not.toBeNull();
    if (box) { expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(w); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/list-${w}.png` });
  });
}
