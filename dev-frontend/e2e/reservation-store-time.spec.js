// @ts-check
/**
 * 예약에서 고른 시간은 매장 시계다 — 손님·직원 기기의 시간대로 바꿔 저장하지 않는다 (2026-12-28).
 * 저장 요청은 가로채서 값만 본다(서버에 쓰지 않음). 데모 매장은 말레이시아(+08:00).
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

test.beforeAll(async ({}, info) => assertDevBaseURL(info.project.use.baseURL));
const kl = (iso) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Kuala_Lumpur' });

for (const timezoneId of ['Asia/Kuala_Lumpur', 'Asia/Seoul', 'America/New_York']) {
  test(`손님 예약 — 기기 ${timezoneId}`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL, timezoneId, viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    const sent = [];
    await page.route('**/api/customers/register', (r) => r.fulfill({ json: { success: true, data: { id: 1, name: 'T', phone: '1', type: 'guest', token: 'a.b.c' } } }));
    await page.route('**/api/reservations', (r) => { if (r.request().method() !== 'POST') return r.fallback(); sent.push(r.request().postDataJSON()); return r.fulfill({ status: 400, json: { success: false, message: 'stopped by test' } }); });
    await page.goto('/mobile/demo-korean-bbq/reservation');
    const time = page.locator('input[type=time]');
    await expect(time).toHaveValue(/^\d\d:\d\d$/, { timeout: 30000 });
    const shown = await time.inputValue();
    await page.getByText('Continue without signing in').click();
    await page.getByPlaceholder('Enter your name').fill('Time Check');
    await page.getByPlaceholder('Phone number').fill('123456789');
    // 기본값: 매장 시계로 지금 + 2시간 ~ 2시간 30분
    await page.getByRole('button', { name: 'Confirm Reservation' }).click();
    await expect.poll(() => sent.length).toBe(1);
    const ahead = (new Date(sent[0].reserved_at).getTime() - Date.now()) / 60000;
    expect(ahead).toBeGreaterThan(115); expect(ahead).toBeLessThanOrEqual(150);
    expect(kl(sent[0].reserved_at).slice(11, 16)).toBe(shown);
    await time.fill('20:00');
    await page.getByRole('button', { name: 'Confirm Reservation' }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(kl(sent[1].reserved_at)).toBe(`${kl(sent[0].reserved_at).slice(0, 10)} 20:00:00`);
    await ctx.close();
  });
}

test('직원이 만드는 예약 — 기기 Asia/Seoul', async ({ browser, baseURL }) => {
  const token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
  const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), timezoneId: 'Asia/Seoul', viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'en'));
  let sent;
  await page.route(/\/api\/reservations\/restaurant\/\d+$/, (r) => { if (r.request().method() !== 'POST') return r.fallback(); sent = r.request().postDataJSON(); return r.fulfill({ status: 400, json: { success: false, message: 'stopped by test' } }); });
  await page.goto('/restaurant/38/reservations');
  await page.getByRole('button', { name: /New Reservation|\+ New|Add/i }).first().click({ timeout: 30000 });
  await expect(page.locator('input[type=time]')).toHaveValue('18:00');
  await page.locator('label:has-text("Name") + input, label:has-text("Name") ~ input').first().fill('Time Check');
  await page.locator('label:has-text("Phone") + input, label:has-text("Phone") ~ input').first().fill('123456789');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect.poll(() => !!sent).toBe(true);
  expect(kl(sent.reserved_at).slice(11)).toBe('18:00:00');
  await ctx.close();
});
