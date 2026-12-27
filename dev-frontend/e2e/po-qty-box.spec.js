// @ts-check
/**
 * 발주 장바구니 수량 칸 — 단위가 pack 이면 PC 에서 100 이 «10» 으로 보이던 것(2026-12-27 AI 테스트).
 * 데모 매장 38 · 장바구니는 브라우저 안에만 있다(서버에 쓰지 않음). 긴 단위는 목록 응답의 단위 글자만 바꿔 흉내 낸다.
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

const PACK = 'Seafood Portion 60g';
const KG = 'Leek g-stock';
for (const [width, height] of [[1280, 800], [1440, 900], [1920, 1080], [390, 844]]) for (const cart of width > 1024 ? [380, 320] : [380]) for (const unit of ['pack', 'carton', 'bottle']) {
  test(`수량이 다 보임 — ${width}px 장바구니 ${cart}px ${unit}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.addInitScript((c) => { localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('po_cart_width', String(c)); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, cart);
    if (unit !== 'pack') await page.route(/\/api\/.*/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch(); const body = await res.text();
      return route.fulfill({ response: res, body: body.replace(/"(pack|PACK|Pack)"/g, `"${unit}"`) });
    });
    await page.goto('/pos/purchase-orders', { waitUntil: 'domcontentloaded' });
    for (const n of [PACK, KG]) { const r = page.locator('[data-po-row]').filter({ hasText: n }).first(); await r.scrollIntoViewIfNeeded({ timeout: 40000 }); await r.click(); await page.waitForTimeout(400); }
    if (width <= 1024) { await page.waitForTimeout(3200); await page.mouse.click(width / 2, height - 29); }
    const boxes = page.locator('input[type=number]:visible'); await expect(boxes).toHaveCount(2);
    const seenUnits = [];
    for (const v of ['10', '100', '1000', '12.5']) for (let i = 0; i < 2; i++) {
      const box = boxes.nth(i); await box.fill(v); await box.blur(); await box.hover();
      const m = await box.evaluate((el) => {
        const line = el.parentElement.parentElement; const rect = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
        const kids = Array.from(line.children).map(rect); const u = el.parentElement.querySelector('span');
        const c = document.createElement('canvas').getContext('2d'); const cs = getComputedStyle(el); c.font = cs.font;
        const over = kids.some((a, x) => kids.some((b, y) => y > x && a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5));
        return { unit: u ? u.textContent : '', scroll: el.scrollWidth, client: el.clientWidth, textEnd: el.getBoundingClientRect().left + 1 + parseFloat(cs.paddingLeft) + c.measureText(el.value).width, unitLeft: u ? u.getBoundingClientRect().left : Infinity,
          over, page: document.documentElement.scrollWidth - document.documentElement.clientWidth, spill: line.scrollWidth - line.clientWidth };
      });
      seenUnits.push(m.unit);
      const at = `${v} ${JSON.stringify(m)}`;
      expect(m.scroll, `잘림 ${at}`).toBeLessThanOrEqual(m.client);
      expect(m.textEnd, `단위와 겹침 ${at}`).toBeLessThanOrEqual(m.unitLeft);
      expect(m.over, `옆 칸과 겹침 ${at}`).toBe(false); expect(m.spill, `줄 넘침 ${at}`).toBeLessThanOrEqual(2);   // 2 = × 단추가 원래 칸보다 2px 큼
      expect(m.page, `화면 넘침 ${at}`).toBeLessThanOrEqual(0);
    }
    expect(seenUnits).toContain(unit); expect(seenUnits).toContain('kg');
    if (SHOTS) { await boxes.nth(0).fill('1000'); await boxes.nth(0).blur(); await page.screenshot({ path: `${SHOTS}/qty-${width}-${cart}-${unit}.png` }); }
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close();
  });
}
