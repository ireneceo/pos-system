// @ts-check
/**
 * 방문·가입 통계 — 실브라우저 (설계 .claude/fable-design-20261228-growth-analytics.md §10)
 * 가입 계정은 메일이 나가지 않는 시험 주소(test-<숫자>@purplehere.com)로 만들고 끝나면 지운다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
delete require.cache[require.resolve('/var/www/dev-backend/config/database')];
const { sequelize } = require('/var/www/dev-backend/config/database');
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const SHOTS = process.env.GROWTH_SHOTS || '';
// 봇은 세지 않으므로 HeadlessChrome 이 아닌 일반 브라우저 이름으로
const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 e2e/${Date.now()}`;
const q = (sql, replacements) => sequelize.query(sql, { replacements, type: 'SELECT' });
const STAMP = Date.now();
const EMAIL = `test-${STAMP}@purplehere.com`;
let adminToken;

async function open(browser, path, { vp = { width: 1280, height: 900 }, lang = 'en', auth = null, referer, tz } = {}) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: vp, userAgent: UA, ...(tz ? { timezoneId: tz } : {}) });
  await ctx.addInitScript(([t, l]) => {
    localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    if (t) { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'System Admin'); }
  }, [auth, lang]);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ServiceWorker|WebSocket|Failed to fetch|x-board-gate-test|ipapi\.co/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto(path, { waitUntil: 'domcontentloaded', ...(referer ? { referer } : {}) });
  return { ctx, page, errors };
}
const summary = async (request) => (await (await request.get('/api/landing-visits/admin/summary?from=x', { headers: { Authorization: `Bearer ${adminToken}` } })).json()).data;
const channel = (s, name) => s.channels.find((c) => c.channel === name) || { visitors: 0, entries: 0, signups: 0 };

test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  const [a] = await q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 LIMIT 1");
  adminToken = jwt.sign({ userId: a.id }, process.env.JWT_SECRET, { expiresIn: '20m' });
});
test.afterAll(async () => {
  const ids = (await q('SELECT id FROM users WHERE full_name = ?', [`[check] growth ${STAMP}`])).map((u) => u.id);
  if (ids.length) {
    await sequelize.query("DELETE FROM acquisition_sources WHERE subject_type='user' AND subject_id IN (?)", { replacements: [ids] });
    await sequelize.query('DELETE FROM users WHERE id IN (?)', { replacements: [ids] });
  }
  await sequelize.close();
});

test('페이스북 링크로 들어와 둘러보고 가입 → 통계에 방문 1·가입 1(facebook)', async ({ browser, request }) => {
  const before = await summary(request);
  const { ctx, page, errors } = await open(browser, '/?utm_source=facebook&utm_medium=social', { lang: 'ms' });
  const sent = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/landing-visits')) sent.push(r.postDataJSON()); });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ph:first-touch'))).toContain('facebook');
  await page.locator('a[href="/pricing"]').first().dispatchEvent('click'); // 메뉴가 펼침 안에 있어도 앱 안 이동으로
  await expect.poll(() => sent.map((s) => `${s.p} ${s.r}`)).toContain('/pricing internal');
  await page.goto('/signup?role=Restaurant Owner', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#signup-role-grid, #signup-field-full_name').first()).toBeVisible();
  const next = page.getByRole('button', { name: /^(Seterusnya|Next|Teruskan)$/ });
  if (await page.locator('#signup-role-grid').isVisible()) { await page.locator('#signup-role-grid > *').filter({ hasText: /Owner|Pemilik/ }).first().click(); await next.click(); }
  await page.fill('#signup-field-full_name', `[check] growth ${STAMP}`);
  await page.fill('#signup-field-email', EMAIL);
  await page.fill('#signup-field-username', `chkg${STAMP}`);
  await page.fill('#signup-field-password', 'Abcdefg1');
  await page.fill('#signup-field-confirm_password', 'Abcdefg1');
  await next.click();
  await page.locator('#signup-plan-grid > *').first().click();
  const done = page.waitForResponse((r) => r.url().endsWith('/api/auth/signup'));
  await page.locator('button').filter({ hasText: /^(Mulakan percubaan percuma|Cipta akaun percuma)$/i }).last().click();
  const res = await done;
  expect(res.request().postDataJSON().src.first.u).toEqual({ source: 'facebook', medium: 'social' });
  expect(res.status()).toBe(201);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ph:first-touch'))).toBeNull();

  const [row] = await q("SELECT a.*, u.id uid FROM acquisition_sources a JOIN users u ON u.id = a.subject_id AND a.subject_type='user' WHERE u.email = ?", [EMAIL]);
  expect(row).toMatchObject({ channel: 'facebook', landing_path: '/', lang: 'ms', role: 'Restaurant Owner' });
  console.log('country', row.country);
  // 시험 메일은 통계에서 빠지므로 주소만 바꿔 화면 숫자까지 본다
  expect((await summary(request)).totals.signups).toBe(before.totals.signups);
  await sequelize.query('UPDATE users SET email = ? WHERE id = ?', { replacements: [`${STAMP}@growth-check.invalid`, row.uid] });
  const after = await summary(request);
  expect(after.totals.visitor_days - before.totals.visitor_days).toBe(1);
  expect(after.totals.signup_viewers - before.totals.signup_viewers).toBe(1);
  expect(after.totals.signups - before.totals.signups).toBe(1);
  expect(channel(after, 'facebook').visitors - channel(before, 'facebook').visitors).toBe(1);
  expect(channel(after, 'facebook').entries - channel(before, 'facebook').entries).toBe(1);
  expect(channel(after, 'facebook').signups - channel(before, 'facebook').signups).toBe(1);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('로그인된 브라우저는 세지 않음', async ({ browser }) => {
  const { ctx, page } = await open(browser, '/pricing', { auth: adminToken });
  const sent = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/landing-visits')) sent.push(1); });
  await page.waitForTimeout(2500);
  expect(sent).toEqual([]);
  await ctx.close();
});

for (const [lang, vp, name] of /** @type {const} */ ([['en', { width: 1280, height: 900 }, 'pc'], ['ko', { width: 1280, height: 900 }, 'pc'], ['zh', { width: 390, height: 844 }, 'phone'], ['ms', { width: 820, height: 1180 }, 'tablet']])) {
  test(`Growth 탭 ${lang} ${name} — 오류 0 · 번역 빠짐 0 · 옆 넘침 0`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, '/pos/admin/report?tab=growth', { lang, vp, auth: adminToken });
    await expect(page.locator('ol li').first()).toBeVisible({ timeout: 25000 });
    await page.waitForTimeout(1500);
    const text = await page.locator('body').innerText();
    expect(text).not.toMatch(/reportsPage|\{\{|undefined|NaN/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.locator('button[aria-expanded="false"]').filter({ hasText: /names|이름|明细|nama/ }).first().click();
    if (SHOTS) {
      const h = await page.evaluate(() => Math.max(...Array.from(document.querySelectorAll('*'), (e) => e.scrollHeight)));
      await page.setViewportSize({ width: vp.width, height: Math.min(h + 100, 7000) });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `${SHOTS}/${lang}-${name}.png` });
    }
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

// 2026-12-28 (작업방 2835e4a5): 숫자는 사이트 시간대, 기간 칸은 브라우저 시간대로 잡아 칸의 날짜가 하루 어긋나 보였다
test('브라우저 시간대가 달라도 기간 칸 날짜 = 실제로 읽은 기간', async ({ browser }) => {
  for (const tz of ['Pacific/Pago_Pago', 'Pacific/Kiritimati']) { // 하루 중 언제 돌려도 둘 중 하나는 사이트와 날짜가 다르다
    const { ctx, page } = await open(browser, '/pos/admin/report', { auth: adminToken, tz });
    const asked = page.waitForRequest((r) => r.url().includes('/api/landing-visits/admin/summary'));
    await page.getByText('Growth', { exact: true }).click();
    const u = new URL((await asked).url());
    await expect(page.getByText(`${u.searchParams.get('from')} ~ ${u.searchParams.get('to')}`)).toBeVisible();
    await ctx.close();
  }
});

test('휴대폰 카드 — 이름 칸 위에 빈 줄·선 없음', async ({ browser }) => {
  const { ctx, page } = await open(browser, '/pos/admin/report?tab=growth', { auth: adminToken, vp: { width: 390, height: 844 } });
  await expect(page.locator('ol li').first()).toBeVisible({ timeout: 25000 });
  const tops = await page.locator('section tbody td:first-child').evaluateAll((els) => els.map((e) => { const c = getComputedStyle(e); return `${c.borderTopWidth} ${c.marginTop} ${c.paddingTop}`; }));
  expect(tops.length).toBeGreaterThan(0);
  expect([...new Set(tops)]).toEqual(['0px 0px 0px']);
  await ctx.close();
});
