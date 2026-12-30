// @ts-check
/**
 * «공급업체 상품 연결» 창 — 공급업체 계약이 형제 브랜드에만 있어도 상품이 보이고, 검색·연결이 된다 (2026-12-30).
 * 데모 주인의 브랜드 17(계약 없음)에서 열고, 계약은 브랜드 10 의 «Korean Food Import Co.» 하나다.
 * 임시 품목 하나를 만들어 연결까지 해 보고 번호로 지운다.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
let token;
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-brand@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
});

for (const [width, height] of [[1280, 900], [390, 844]]) {
  test(`계약 없는 형제 브랜드에서도 찾고 연결됨 ${width}`, async ({ browser, baseURL, request }) => {
    const auth = { Authorization: `Bearer ${token}` };
    const api = `${baseURL}/api/product-ingredients`;
    const name = `[확인용-AI] connect ${width} ${Date.now().toString(36)}`;
    const made = (await (await request.post(api, { headers: auth, data: { name, unit: 'g', unit_cost: 0 } })).json()).data;
    expect(made?.id).toBeTruthy();
    const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Brand General'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
    try {
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('i18nextLng', 'ko'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); });
      let calls = 0;
      page.on('request', (r) => { if (r.url().includes('/api/supplier-catalog')) calls++; });
      await page.goto('/pos/brand-ingredients?tab=ingredients&brandId=17', { waitUntil: 'domcontentloaded' });
      await page.locator('input[type="text"]').first().fill(name, { timeout: 40000 });
      const open = page.getByRole('button', { name: /^(공급업체 상품 연결|Link supplier product)$/ });
      await expect(open).toHaveCount(1, { timeout: 30000 });
      await open.click();

      const box = page.getByPlaceholder('상품 이름·공급업체·카테고리로 검색...');
      const hit = page.getByRole('button', { name: /Check Flour 500g/ });
      await expect(hit).toBeVisible();
      const before = calls;
      for (const q of ['flour', 'FLOUR check', 'korean food', 'import flour']) {
        await box.fill(''); await box.pressSequentially(q, { delay: 20 });
        await expect(hit, q).toBeVisible();
      }
      await box.fill('zzz없는상품');
      await expect(page.getByText('상품이 없습니다.', { exact: true })).toBeVisible();
      expect(calls, '글자마다 서버를 부르지 않는다').toBe(before);
      await box.fill('flour');
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/connect-${width}.png` });

      await hit.click();
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/product-ingredients/from-catalog')),
        page.getByRole('button', { name: '연결', exact: true }).click(),
      ]);
      expect(res.status()).toBe(201);

      // 이미 연결한 것만 걸리면 «모두 연결됨», 아무것도 안 걸리면 «상품이 없습니다»
      await expect(box).toHaveCount(0);
      await open.click();
      await box.fill('flour');
      await expect(page.getByText('검색된 상품은 모두 이미 연결되어 있습니다.')).toBeVisible();
      await box.fill('zzz없는상품');
      await expect(page.getByText('상품이 없습니다.', { exact: true })).toBeVisible();
    } finally {
      await ctx.close();
      const src = (await (await request.get(`${api}/${made.id}/seller-sources`, { headers: auth })).json()).data || [];
      for (const s of src) await request.delete(`${api}/${made.id}/seller-sources/${s.id}`, { headers: auth });
      expect((await request.delete(`${api}/${made.id}`, { headers: auth })).status()).toBe(200);
    }
  });
}

test('목록을 못 받으면 «상품 없음» 이 아니라 못 불러왔다고 나옴', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Brand General'), viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'ko'));
  await page.route('**/api/supplier-catalog*', (r) => r.fulfill({ status: 403, json: { success: false, message: 'x' } }));
  await page.goto('/pos/brand-ingredients?tab=ingredients&brandId=17', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^(공급업체 상품 연결|Link supplier product)$/ }).first().click({ timeout: 40000 });
  await expect(page.getByText('상품을 불러오지 못했습니다. 창을 닫고 다시 열어 주세요.')).toBeVisible();
  await ctx.close();
});
