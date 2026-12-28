// @ts-check
/**
 * 2026-12-28 Irene «Already paid … 녹색으로 해줄래? Mark as Sent 랑 같은 기능으로 결제완료채로 보내는 거잖아. 이름이 안헷갈리게»
 *   발주 대기 카드의 보내기 단추는 한 쌍: «X» / «X + Paid»(녹색). 읽기만 — 확인 창은 열고 취소한다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');

const ADMIN = 23; // demo-restaurant@purplehere.com · 데모 매장 38
// 계정에 저장된 언어가 나중에 적용돼 영어·한국어가 섞일 수 있다 — 둘 다 본다
const GREEN = 'rgb(5, 150, 105)';

for (const width of [1280, 390]) {
  test(`발주 대기 단추 한 쌍 · 녹색 · ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const token = jwt.sign({ userId: ADMIN }, process.env.JWT_SECRET, { expiresIn: '10m' });
    await page.context().addInitScript(([t]) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
    }, [token]);
    const list = page.waitForResponse((r) => /\/api\/purchase-orders\?.*status=draft/.test(r.url()) && r.ok());
    await page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });
    const drafts = (await (await list).json()).data;
    test.skip(!drafts.length, '데모 매장 38 에 초안 없음');
    const paid = page.getByRole('button', { name: /^(Mark as Sent|Submit|Submit for approval|발주 완료 표시|발주 제출|승인 요청) \+ (Paid|결제함)$/ });
    await expect(paid).toHaveCount(drafts.length, { timeout: 30000 });
    await expect(page.getByRole('button', { name: /^(Already paid|이미 결제함)$/ })).toHaveCount(0);
    for (let i = 0; i < drafts.length; i++) {
      const btn = paid.nth(i);
      const base = String(await btn.textContent()).trim().replace(/ \+ (Paid|결제함)$/, '');
      expect(String(await btn.locator('xpath=preceding-sibling::button[1]').textContent()).trim()).toBe(base);
      await expect(btn).toHaveCSS('background-color', GREEN);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await paid.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`staging-${width}.png`) });
    await paid.first().click();
    await expect(page.getByText(/^(Order already paid|이미 결제한 발주)$/)).toBeVisible();
    await page.getByRole('button', { name: /^(Cancel|취소)$/ }).click();
    expect(errors).toEqual([]);
  });
}
