// @ts-check
/**
 * 2026-12-26 — 발주 상세 머리칸: ① 결제된 발주에 «결제됨» 한 줄 ② 단추가 머리칸 밖으로 넘치지 않음
 * 데모 계정만 · 읽기만. 확인용 발주 152072(매장 38 · 선금 결제)가 치워졌으면 건너뛴다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const SHOT = process.env.PO_SHOT_DIR || '';
const PAID = 152072;
const Q = async (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let uid; let paid; let unpaid;
test.beforeAll(async () => {
  [{ id: uid }] = await Q('SELECT id FROM users WHERE email = :e', { e: 'demo-restaurant@purplehere.com' });
  [paid] = await Q("SELECT id FROM purchase_orders WHERE id = :id AND deleted_at IS NULL AND payment_status = 'paid'", { id: PAID });
  [unpaid] = await Q("SELECT id FROM purchase_orders WHERE entity_type = 'restaurant' AND entity_id = 38 AND deleted_at IS NULL AND payment_status = 'unpaid' AND status = 'submitted' ORDER BY id DESC LIMIT 1", {});
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

async function open(browser, path, w, lng) {
  const phone = w <= 768;
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, isMobile: phone, hasTouch: phone, ignoreHTTPSErrors: true });
  const token = jwt.sign({ userId: uid }, process.env.JWT_SECRET, { expiresIn: '20m' });
  await ctx.addInitScript(([t, l]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, lng]);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(path);
  return { ctx, page, errors };
}
const shot = async (page, name) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };

const WORD = { ko: '결제됨', en: 'Paid' };
for (const lng of ['ko', 'en']) for (const w of [1920, 1440, 1280, 1100, 1024, 820, 390]) {
  test(`결제한 발주 상세 머리칸 (${lng} ${w})`, async ({ browser }) => {
    test.skip(!paid, '확인용 발주 없음');
    const { ctx, page, errors } = await open(browser, `/pos/purchase-orders/${PAID}`, w, lng);
    await expect(page.getByTestId('po-payment-line')).toContainText(WORD[lng]);
    const m = await page.getByTestId('po-payment-line').evaluate(el => {
      const header = el.parentElement.parentElement; const h = header.getBoundingClientRect();
      const btns = [...header.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      const title = header.querySelector('h1').getBoundingClientRect();
      return {
        n: btns.length, h: Math.round(h.height), rows: new Set(btns.map(b => Math.round((b.top + b.bottom) / 2 / 10))).size,
        out: btns.filter(b => b.top < h.top || b.bottom > h.bottom || b.left < h.left || b.right > h.right).length,
        over: btns.filter(b => b.left < title.right && b.right > title.left && b.top < title.bottom && b.bottom > title.top).length,
        titleOut: title.top < h.top, sideways: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    console.log('HEAD', lng, w, JSON.stringify(m));
    await shot(page, `detail-${lng}-${w}`);
    expect(m.n).toBeGreaterThan(5);
    expect(m).toMatchObject({ out: 0, over: 0, titleOut: false });
    expect(m.sideways).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
test('안 낸 발주에는 «결제됨» 줄이 없다', async ({ browser }) => {
  test.skip(!unpaid, '안 낸 발주 없음');
  const { ctx, page } = await open(browser, `/pos/purchase-orders/${unpaid.id}`, 1280, 'en');
  await expect(page.getByRole('button', { name: 'Record payment' })).toBeVisible();
  await expect(page.getByTestId('po-payment-line')).toHaveCount(0);
  await ctx.close();
});
for (const w of [1440, 390]) test(`목록과 옆 창도 같은 글자 (${w})`, async ({ browser }) => {
  test.skip(!paid, '확인용 발주 없음');
  const { ctx, page, errors } = await open(browser, `/pos/purchase-orders/history?po=${PAID}`, w, 'ko');
  const no = (await Q('SELECT po_number n FROM purchase_orders WHERE id = :id', { id: PAID }))[0].n;
  const row = page.locator('tr').filter({ hasText: no }).first();
  await expect(row).toContainText('결제됨 ·');
  if (!(await page.getByTestId('po-payment-line').count())) await row.getByRole('button', { name: '보기', exact: true }).first().click();
  const line = page.getByTestId('po-payment-line');
  await expect(line).toBeVisible();
  await page.waitForTimeout(500);
  expect((await row.innerText()).includes(await line.innerText())).toBe(true);
  await shot(page, `panel-${w}`);
  expect(errors).toEqual([]);
  await ctx.close();
});
