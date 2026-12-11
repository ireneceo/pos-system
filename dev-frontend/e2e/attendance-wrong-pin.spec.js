// @ts-check
/**
 * 출퇴근 태블릿(Time Clock) — 틀린 PIN 을 눌러도 로그인 화면으로 튕기지 않는다 (2026-12-06 사고).
 * 원인: 서버가 틀린 PIN 에 401 을 줬고, 화면 공용 통신(utils/httpClient)이 모든 401 을 «로그인 끊김» 으로 보고 로그아웃시켰다.
 * 지금: 틀린 PIN = 400 INVALID_PIN → 화면에 «PIN not recognised» · 주소·토큰 그대로. 쓰기 없음.
 * 계정: 데모 매장 3 Support Test Manager Three(r3:chk-sup-m) — attendance-support.spec 과 같은 시험 계정.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const node = (code) => execFileSync('node', ['-e', code], { encoding: 'utf8', cwd: '/var/www/dev-backend' });
const managerId = () => JSON.parse(node(`
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query("SELECT id FROM users WHERE username = 'r3:chk-sup-m'").then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`).split('\n@@').pop())[0].id;
const tokenFor = (id) => node(`
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`).trim().split('\n').pop();

test('Time Clock — 틀린 PIN 4자리를 눌러도 로그인 화면으로 가지 않고 «PIN not recognised» 만 보인다', async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  assertDevBaseURL(baseURL);
  const token = tokenFor(managerId());
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await ctx.addInitScript(([t]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en'); }, [token]);
  const page = await ctx.newPage();
  const statuses = [];
  page.on('response', r => { if (r.url().includes('/attendance/pin-lookup')) statuses.push(r.status()); });
  try {
    await page.goto('/restaurant/3/time-clock');
    for (const d of '0001') await page.getByRole('button', { name: d, exact: true }).click();
    await expect(page.getByText(/PIN not recognised/)).toBeVisible();
    await page.waitForTimeout(1500); // 로그아웃 처리(on401Handler)가 있었다면 이 사이에 주소가 바뀐다
    expect(statuses).toEqual([400]);
    expect(page.url()).toContain('/restaurant/3/time-clock');
    expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeTruthy();
    // 한 번 더 눌러도 그대로(계속 쓸 수 있음)
    for (const d of '0002') await page.getByRole('button', { name: d, exact: true }).click();
    await expect(page.getByText(/PIN not recognised/)).toBeVisible();
    expect(page.url()).toContain('/restaurant/3/time-clock');
  } finally { await ctx.close(); }
});
