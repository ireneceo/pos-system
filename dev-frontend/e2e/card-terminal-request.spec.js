// @ts-check
/**
 * GHL 카드단말기 안내·신청 — 실브라우저 (설계 .claude/fable-design-20261227-ghl-apply-route.md §6-4·5)
 * 데모 38. 만든 신청은 이름 «[check] card terminal …» 로 지운다. 신청 메일은 개발서버에서 나가지 않는다.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
delete require.cache[require.resolve('/var/www/dev-backend/config/database')];
const { sequelize } = require('/var/www/dev-backend/config/database');
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const SHOTS = process.env.REQUEST_SHOTS || '';
const TAG = '[check] card terminal';

let token; let staffToken; let adminToken; let originalPs;
const q = (sql, replacements) => sequelize.query(sql, { replacements, type: 'SELECT' });
const clean = () => sequelize.query("DELETE FROM contact_inquiries WHERE inquiry_type = 'card_terminal' AND name LIKE :n", { replacements: { n: `${TAG}%` } });
const sign = (id) => jwt.sign({ userId: id }, process.env.JWT_SECRET, { expiresIn: '20m' });

async function open(browser, path, { vp = { width: 1280, height: 900 }, lang = 'en', auth = null, role = 'Restaurant Admin' } = {}) {
  const errors = [];
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, l, r]) => {
    localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    if (t) { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); }
  }, [auth, lang, role]);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ServiceWorker|WebSocket|Failed to fetch|x-board-gate-test/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}
const shot = async (page, name, fullPage = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function openCard(page) {
  await page.goto('/restaurant/38/settings?tab=payment', { waitUntil: 'domcontentloaded' });
  const block = page.getByTestId('card-terminal-get-started');
  await expect(page.getByText(/^(Credit\/Debit Card|Card|Credit Card|Card Payment)$/).last()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);
  if (!(await block.isVisible().catch(() => false))) await page.getByText(/^(Credit\/Debit Card|Card|Credit Card|Card Payment)$/).last().click();
  await expect(block).toBeVisible({ timeout: 15000 });
  return block;
}

test.beforeAll(async ({ request, baseURL }) => {
  let user; ({ token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
  assertDemoContext(baseURL, user);
  staffToken = sign((await q("SELECT id FROM users WHERE role='Staff' AND restaurant_id=38 AND is_active=1 LIMIT 1"))[0].id);
  adminToken = sign((await q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 LIMIT 1"))[0].id);
  originalPs = (await q('SELECT payment_settings AS p FROM restaurants WHERE id=38'))[0].p;
  const ps = typeof originalPs === 'string' ? JSON.parse(originalPs) : { ...originalPs };
  ps.card = { ...(ps.card || {}), enabled: true, terminal: { ...((ps.card || {}).terminal || {}), enabled: false } };
  await sequelize.query('UPDATE restaurants SET payment_settings=:p WHERE id=38', { replacements: { p: JSON.stringify(ps) } });
  await clean();
});
test.afterAll(async () => {
  await clean();
  await sequelize.query('UPDATE restaurants SET payment_settings=:p WHERE id=38', { replacements: { p: typeof originalPs === 'string' ? originalPs : JSON.stringify(originalPs) } });
  await sequelize.close();
});

test('R1 공개 화면 — 4언어 × 폭 3가지: 글 키 노출 0 · 가로 넘침 0 · 오류 0', async ({ browser }) => {
  for (const [lang, w] of [['en', 1280], ['ko', 820], ['zh', 390], ['ms', 390], ['en', 390]]) {
    const { ctx, page, errors } = await open(browser, '/card-terminal', { lang, vp: { width: w, height: 850 } });
    await expect(page.getByTestId('card-terminal-request-form')).toBeVisible({ timeout: 30000 });
    expect(await page.locator('body').innerText()).not.toMatch(/cardTerminalPage\.|cardTerminalRequest\./);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // 끝까지 내려가며 본다 — 아래 절은 화면에 들어올 때 그려진다
    for (const [i, el] of [page.locator('h2').nth(2), page.getByTestId('card-terminal-request-form')].entries()) {
      await el.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await expect(el).toBeInViewport();
      await shot(page, `page-${lang}-${w}-${i + 1}`);
    }
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test('R2 옛 주소·단추가 모두 이 화면으로 — 문의 폼에는 일반 문의만', async ({ browser }) => {
  const { ctx, page } = await open(browser, '/contact?type=card_terminal');
  await expect(page).toHaveURL(/\/card-terminal$/, { timeout: 30000 });
  for (const path of ['/features', '/download', '/packages', '/pricing']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const link = page.locator('main, #root').getByRole(path === '/packages' || path === '/pricing' ? 'link' : 'button', { name: /Request a card terminal/ }).first();
    await link.click({ timeout: 30000 });
    await expect(page).toHaveURL(/\/card-terminal$/);
  }
  await page.goto('/contact', { waitUntil: 'domcontentloaded' });
  await page.locator('select[name=inquiry_type]').selectOption('card_terminal');
  await expect(page.locator('select[name=interested_plan]')).toHaveCount(0);
  await page.getByTestId('contact-card-terminal-help').getByRole('link').click();
  await expect(page).toHaveURL(/\/card-terminal$/);
  await ctx.close();
});

test('R3 공개 신청 — 빈 칸 안내 → 보냄 → 접수 화면 → 저장', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, '/card-terminal', { vp: { width: 390, height: 844 } });
  const form = page.getByTestId('card-terminal-request-form');
  await form.getByRole('button', { name: 'Send request' }).click({ timeout: 30000 });
  await expect(form.getByRole('alert')).toContainText('Outlet name');
  await shot(page, 'public-error');
  await form.locator('[name=name]').fill(`${TAG} public`);
  await form.locator('[name=email]').fill('card-terminal-check@example.com');
  await form.locator('input[type=tel]').fill('123456789');
  await form.locator('[name=outlet_name]').fill('Check Cafe');
  await form.locator('[name=city]').fill('Kuala Lumpur');
  await form.locator('[name=counters]').selectOption('2');
  await form.locator('[name=current_terminal]').selectOption('other');
  await form.locator('[name=current_terminal_model]').fill('Model X');
  await form.locator('[name=uses_purplehere]').selectOption('no');
  await form.getByRole('button', { name: 'Send request' }).click();
  const done = page.getByTestId('card-terminal-request-sent');
  await expect(done).toContainText('card-terminal-check@example.com');
  await expect(done.getByRole('button', { name: 'Start free trial' })).toBeVisible();
  await shot(page, 'public-sent');
  const [row] = await q('SELECT restaurant_id, company_name, phone, message FROM contact_inquiries WHERE name=:n', { n: `${TAG} public` });
  expect(row.restaurant_id).toBeNull();
  expect(row.company_name).toBe('Check Cafe');
  expect(row.phone).toContain('123456789');
  expect(row.message).toContain('Model X');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('R4 매장 설정 — 그 자리에서 신청 → «신청됨» → 새로 열어도 남음 · 설정 값 그대로 · 관리자 문의함 상세', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, '/restaurant/38/settings?tab=payment', { auth: token });
  const block = await openCard(page);
  const before = (await q('SELECT payment_settings AS p FROM restaurants WHERE id=38'))[0].p;
  await block.getByRole('button').click();
  const form = page.getByTestId('card-terminal-request-form');
  await expect(form.locator('[name=email]')).not.toHaveValue('');
  await expect(form.locator('[name=outlet_name]')).toHaveCount(0);
  await shot(page, 'store-form');
  await form.locator('[name=name]').fill(`${TAG} store`);
  await form.locator('input[type=tel]').fill('123456789');
  await form.locator('[name=counters]').selectOption('1');
  await form.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request received')).toBeVisible();
  await shot(page, 'store-sent');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('card-terminal-requested')).toContainText('Requested on');
  await shot(page, 'store-requested');
  await openCard(page);
  await expect(page.getByTestId('card-terminal-requested')).toBeVisible();
  expect(JSON.stringify((await q('SELECT payment_settings AS p FROM restaurants WHERE id=38'))[0].p)).toBe(JSON.stringify(before));
  expect(errors).toEqual([]);
  await ctx.close();
  const a = await open(browser, '/pos/admin/contact-inquiries', { auth: adminToken, role: 'System Admin' });
  await a.page.getByText(`${TAG} store`).first().click({ timeout: 30000 });
  await expect(a.page.getByTestId('inquiry-request-details')).toContainText('#38');
  await expect(a.page.getByTestId('inquiry-request-details')).toContainText('Store settings');
  await shot(a.page, 'admin-detail');
  await a.ctx.close();
  await clean();
});

test('R5 폰 폭 매장 창 안 넘침 · 직원은 단추 대신 안내 글', async ({ browser }) => {
  const m = await open(browser, '/restaurant/38/settings?tab=payment', { auth: token, vp: { width: 390, height: 844 } });
  const block = await openCard(m.page);
  await block.getByRole('button').click();
  const form = m.page.getByTestId('card-terminal-request-form');
  await expect(form).toBeVisible();
  const box = await form.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBeTruthy();
  await shot(m.page, 'store-form-390');
  await m.ctx.close();
  const s = await open(browser, '/restaurant/38/settings?tab=payment', { auth: staffToken, role: 'Staff' });
  await s.page.waitForTimeout(4000);
  if (/settings/.test(s.page.url())) {
    const b = await openCard(s.page);
    await expect(b).toContainText('Ask your restaurant admin');
    await expect(b.getByRole('button')).toHaveCount(0);
  } else console.log('직원 계정은 설정 화면에 못 들어감 —', s.page.url());
  await s.ctx.close();
});
