// @ts-check
/**
 * 오너·브랜드·푸드코트 대시보드 «Notifications» 줄이 처음부터 화면 언어와 같다 (2026-12-29).
 * 계정 언어 영어 · 브라우저 언어 한국어 — 예전엔 첫 자동 갱신(약 1분)까지 한국어 줄이 남았다. 데모 계정 · 읽기만.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const ROLES = [
  ['owner', 'demo-owner@purplehere.com', 'Restaurant Owner', '/pos/owner/dashboard'],
  ['brand', 'demo-brand@purplehere.com', 'Brand General', '/pos/brand/general/dashboard'],
  ['foodcourt', 'demo-foodcourt@purplehere.com', 'Foodcourt General', '/pos/foodcourt/general/dashboard'],
];
const tokens = {};
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  const out = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const o = {};
    for (const email of ${JSON.stringify(ROLES.map((r) => r[1]))}) { const u = await M.User.findOne({ where: { email } });
      o[email] = require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' }); }
    process.stdout.write('@@' + JSON.stringify(o)); process.exit(0); })()`], { encoding: 'utf8', cwd: '/var/www/dev-backend' });
  Object.assign(tokens, JSON.parse(out.split('@@').pop()));
});

for (const [key, email, role, path] of ROLES) {
  test(`알림 줄 언어 = 화면 언어 — ${key}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, tokens[email], role), locale: 'ko-KR', viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const list = page.getByRole('heading', { name: 'Notifications', exact: true }).locator('xpath=following-sibling::*[1]');
    await expect(list).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(2000);
    await expect(list).not.toBeEmpty();
    if (SHOTS) { await list.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/alerts-${key}.png` }); }
    const en = await list.innerText();
    console.log(key, JSON.stringify(en));
    expect(en).not.toMatch(/[가-힣]/);
    // 언어를 바꾸면 자료를 다시 읽지 않아도 바로 따라 바뀐다(계정 저장은 막아 데모 계정을 그대로 둔다)
    await page.route('**/api/users/language', (r) => r.fulfill({ json: { success: true } }));
    await page.getByRole('button', { name: /English/ }).first().click(); // 사이드바 언어 칸
    await page.getByText('한국어', { exact: true }).first().click();
    await expect.poll(async () => (await page.getByRole('heading', { name: '알림', exact: true }).locator('xpath=following-sibling::*[1]').innerText()).split('\n').filter((l) => l.trim() && !/[가-힣]/.test(l)), { timeout: 5000 }).toEqual([]);
    await ctx.close();
  });
}
