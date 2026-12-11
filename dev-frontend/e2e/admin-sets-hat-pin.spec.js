// @ts-check
/**
 * 연결 관리자 PIN «새로 정하기» (2026-12-11 · Fable 설계 .claude/fable-design-20261211-admin-sets-hat-pin.md §6.3)
 *   매장 38 관리자 Staff 화면: 남의 연결 관리자 줄 «Set new PIN» → 창 → 저장 → PIN 칸 **** (1440·390)
 *   매장 38 직원 토큰: 단추 없음 · SA 사용자 창: 매장 관리자 모자 줄에 «Set new PIN»
 * 확인용 연결 관리자 = chk-linked-admin(«Check Linked Admin» · 시드 · 개발만). 끝나면 그 PIN 을 비워 둔다(처음 상태).
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { demoLogin, bodyLooksCrashed, assertDevBaseURL } = require('./fixtures/demo-guard');

const NAME = 'Check Linked Admin';
const nodeDb = (js) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  const Q = (s, r=[]) => sequelize.query(s, { replacements: r, type: sequelize.QueryTypes.SELECT });
  (async () => { ${js} })().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();
const saToken = () => nodeDb(`const r = (await Q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 ORDER BY id LIMIT 1"))[0];
  process.stdout.write(jwt.sign({ userId: r.id }, process.env.JWT_SECRET, { expiresIn: '20m' }));`);
const staffToken = () => nodeDb(`const r = (await Q("SELECT id FROM users WHERE role='Staff' AND restaurant_id=38 AND is_active=1 ORDER BY id LIMIT 1"))[0];
  process.stdout.write(r ? jwt.sign({ userId: r.id }, process.env.JWT_SECRET, { expiresIn: '20m' }) : '');`);
const freePin = () => nodeDb(`const { isPinTaken } = require('/var/www/dev-backend/utils/storePin');
  for (let n = 6200; n < 6999; n++) { if (!(await isPinTaken(38, String(n)))) { process.stdout.write(String(n)); return; } }`);
const clearPin = () => nodeDb(`await sequelize.query("UPDATE user_contexts uc JOIN users u ON u.id = uc.user_id SET uc.pin_code = NULL WHERE u.username = 'chk-linked-admin' AND uc.entity_id = 38"); process.stdout.write('ok');`);
const hasPin = () => nodeDb(`const r = (await Q("SELECT uc.pin_code IS NOT NULL p FROM user_contexts uc JOIN users u ON u.id = uc.user_id WHERE u.username = 'chk-linked-admin' AND uc.entity_id = 38"))[0];
  process.stdout.write(String(r ? r.p : 'none'));`);

const seed = (page, token, role) => page.addInitScript(([t, r]) => {
  localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en');
}, [token, role]);
// 시험 도구가 붙이는 머리글 때문에 생기는 글꼴 CORS 오류는 화면 오류가 아님(모든 스펙 공통 환경 소음)
const isEnvNoise = (txt) => /fonts\.gstatic\.com|x-board-gate-test|net::ERR_FAILED/.test(txt);
// 맨 아래 줄을 가리는 기존 안내 띠(프린터 빈칸·Windows 앱)를 닫는다 — 실제 사용자도 닫거나 스크롤해서 쓴다
async function closeBanners(page) {
  const remind = page.getByRole('button', { name: /Remind me in 1 hour/i });
  if (await remind.count()) await remind.first().click().catch(() => {});
  const x = page.locator('button').filter({ hasText: /^[✕×]$/ });
  for (let i = 0; i < await x.count(); i++) await x.nth(i).click().catch(() => {});
}

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`매장 관리자 — 연결 관리자 줄 Set new PIN → 저장 → **** (${vp.w}px)`, async ({ browser, request, baseURL }) => {
    assertDevBaseURL(baseURL);
    clearPin();
    const errors = [];
    const { token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin');
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !isEnvNoise(m.text())) errors.push(m.text()); });
    await seed(page, token, user.role);
    await page.goto('/restaurant/38/staff');
    await page.waitForLoadState('networkidle');
    await closeBanners(page);
    const row = page.locator('tr, [role="row"]').filter({ hasText: NAME }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const btn = row.getByTestId('staff-set-linked-admin-pin');
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.getByText(`Set new PIN for ${NAME}`)).toBeVisible();
    await page.getByTestId('staff-my-pin-input').fill(freePin());
    await page.getByTestId('staff-my-pin-save').click();
    await expect(page.getByText(`Set new PIN for ${NAME}`)).toHaveCount(0, { timeout: 10000 });
    await expect(row).toContainText('****');
    expect(hasPin()).toBe('1');
    expect(bodyLooksCrashed(await page.locator('body').innerText())).toBeFalsy();
    await ctx.close();
    clearPin();
    if (errors.length) console.log('CONSOLE_ERRORS', JSON.stringify(errors));
    if (errors.length) console.log('CONSOLE_ERRORS', JSON.stringify(errors));
  expect(errors).toEqual([]);
  });
}

test('직원 토큰 — 연결 관리자 줄에 단추 없음', async ({ browser, baseURL }) => {
  assertDevBaseURL(baseURL);
  const t = staffToken();
  test.skip(!t, '매장 38 직원 없음');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await seed(page, t, 'Staff');
  await page.goto('/restaurant/38/staff');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('staff-set-linked-admin-pin')).toHaveCount(0);
  await ctx.close();
});

test('시스템 관리자 사용자 창 — 매장 관리자 모자 줄에 Set new PIN', async ({ browser, baseURL }) => {
  assertDevBaseURL(baseURL);
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !isEnvNoise(m.text())) errors.push(m.text()); });
  await seed(page, saToken(), 'System Admin');
  await page.goto('/pos/admin/staff');
  await page.waitForLoadState('networkidle');
  const search = page.getByPlaceholder(/search/i).first();
  if (await search.count()) { await search.fill('chk-linked-admin'); await page.waitForTimeout(800); }
  const edit = page.locator('tr, [role="row"], div').filter({ hasText: 'chk-linked-admin@example.com' })
    .getByRole('button', { name: /^(Edit|수정)$/ }).first();
  await edit.scrollIntoViewIfNeeded();
  await edit.click();
  const setPin = page.getByTestId('context-set-pin').first();
  await setPin.scrollIntoViewIfNeeded();
  await expect(setPin).toBeVisible({ timeout: 10000 });
  await setPin.click();
  await expect(page.getByTestId('context-pin-input')).toBeVisible();
  expect(bodyLooksCrashed(await page.locator('body').innerText())).toBeFalsy();
  await ctx.close();
  if (errors.length) console.log('CONSOLE_ERRORS', JSON.stringify(errors));
  expect(errors).toEqual([]);
});
