// @ts-check
/**
 * GHL 인증 시험 화면 — 실브라우저 (Fable 설계 .claude/fable-design-20261227-ghl-uat.md §7-6)
 * 목 브릿지(window.__NATIVE_ECR) → dev-backend/scripts/mock-ghl-terminal. 데모 38 전용. 설정은 원복하고 만든 시험 행은 지운다.
 * 화면 단추만 눌러 22케이스를 다 채우고, 폭(1280/820/390)·4언어·브라우저 안내·설정 진입 링크·콘솔 오류 0 을 본다.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext } = require('./fixtures/demo-guard');
const { respond, BUSY_RAW_HEX } = require('/var/www/dev-backend/scripts/mock-ghl-terminal');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
// card-terminal.spec 이 같은 워커에서 DB 연결을 닫는다 — 따로 하나 연다
delete require.cache[require.resolve('/var/www/dev-backend/config/database')];
const { sequelize } = require('/var/www/dev-backend/config/database');
const SHOTS = process.env.UAT_SHOTS || '';

test.describe.configure({ mode: 'serial' });
let token; let originalPs; let maxBefore = 0;

async function open(browser, { bridge, lang = 'en', vp = { width: 1280, height: 900 }, path = '/restaurant/38/terminal-uat' }) {
  const errors = []; const state = { scenario: 'approve', busyLeft: 0, calls: [], timeouts: [] };
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, l]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5)); }, [token, lang]);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|ServiceWorker|WebSocket|Failed to fetch|x-board-gate-test/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  if (bridge) {
    await page.exposeFunction('__uatExchange', async (job) => {
      state.calls.push(job.payloadHex.slice(12, 14)); state.timeouts.push(job.timeoutMs);
      if (state.busyLeft > 0) { state.busyLeft -= 1; return { ok: false, error: 'BAD_RESPONSE', rawHex: BUSY_RAW_HEX }; }
      const out = respond(job.payloadHex, state.scenario);
      return out === null ? { ok: false, error: 'TIMEOUT' } : { ok: true, responseHex: out };
    });
    await page.addInitScript(() => {
      // @ts-ignore
      window.__NATIVE_ECR = { available: true, exchange: (job) => window.__uatExchange(job), discover: async () => ({ ok: true, hosts: [] }) };
      // @ts-ignore
      window.__PURPLE_DESKTOP = { isDesktop: true, platform: 'android' };
    });
  }
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, state, errors };
}

test.beforeAll(async ({ request, baseURL }) => {
  let user; ({ token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
  assertDemoContext(baseURL, user);
  const [[row]] = await sequelize.query('SELECT payment_settings FROM restaurants WHERE id = 38');
  originalPs = row.payment_settings;
  require('fs').writeFileSync(`/tmp/e2e-terminal-uat-ps38-${Date.now()}.json`, String(originalPs));
  const ps = originalPs ? JSON.parse(originalPs) : {};
  ps.card = { ...(ps.card || {}), enabled: true, terminal: { enabled: true, provider: 'ghl_ecr', host: '192.168.2.99', port: 33898, transport: 'http-hex', duitnow: true } };
  await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: JSON.stringify(ps) } });
  const [[m]] = await sequelize.query('SELECT COALESCE(MAX(id),0) m FROM terminal_transactions'); maxBefore = m.m;
});
test.afterAll(async () => {
  if (originalPs !== undefined) await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: originalPs } });
  await sequelize.query("DELETE FROM terminal_transactions WHERE id > :m AND restaurant_id = 38 AND device_label LIKE 'uat#%'", { replacements: { m: maxBefore } });
});

test('단추만 눌러 22케이스가 다 찬다', async ({ browser }) => {
  test.setTimeout(240000);
  const { ctx, page, state, errors } = await open(browser, { bridge: true });
  const row = (no) => page.getByTestId(`uat-${no}`);
  const press = async (no, name, want, scenario = 'approve') => {
    state.scenario = scenario;
    await row(no).getByRole('button', { name, exact: true }).click();
    await expect(row(no), `${no} 결과`).toContainText(want, { timeout: 60000 });
    await expect(row('1.1').getByRole('button', { name: 'Sale', exact: true })).toBeEnabled({ timeout: 60000 });
  };
  await expect(row('1.1')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-testid^="uat-"]')).toHaveCount(22);
  await expect(row('1.2').getByRole('button', { name: 'Void', exact: true }), '판매 전엔 취소 못 누름').toBeDisabled();
  await press('1.1', 'Sale', '00 · Approved');
  await expect(row('8.3').getByRole('button', { name: 'Void', exact: true }), '1.2 전엔 8.3 못 누름').toBeDisabled();
  state.busyLeft = 1; // 앞 결제 영수증 화면 — 자동으로 다시 보낸다
  await press('1.2', 'Void', '00 · ');
  expect(state.calls.slice(-2)).toEqual(['A2', 'A2']);
  await press('8.3', 'Void', 'C5 · ');
  await press('2.1', 'Sale', '00 · Approved'); await press('2.2', 'Void', '00 · ');
  await expect(row('3.1').getByRole('button')).toHaveCount(1);
  await press('3.1', 'Sale', 'D5 · Declined', 'debit-needs-account');
  await press('3.1', 'Sale - Saving account', '00 · Approved', 'debit-needs-account'); await press('3.2', 'Void', '00 · ');
  await press('4.1', 'Sale', 'TNG', 'approve-tng'); await press('4.2', 'Void', '00 · ');
  await press('5.1', 'DuitNow QR', '00 · Approved'); await press('5.2', 'Manual inquiry (A5)', '00 · Approved'); await press('5.2', 'Check status', '2 tries');
  expect(state.calls.slice(-2)).toEqual(['A5', 'E3']);
  const before = state.calls.length;
  await press('5.3', 'DuitNow QR, no check', 'Waiting');
  await page.waitForTimeout(4000); expect(state.calls.length, '5.3 은 자동 조회하지 않는다').toBe(before + 1);
  await press('5.4', 'Check status', '00 · Approved');
  await press('5.5', 'Void (5.1)', '00 · '); await press('5.5', 'Void (5.3)', '2 tries');
  await press('6.1', 'Sale', 'C7 · ', 'cancel');
  await press('7.1', 'Pre-authorise', '00 · Approved'); await press('7.2', 'Complete by approval code', '00 · Approved');
  await press('7.1', 'Pre-authorise', '2 tries'); await press('7.2', 'Complete', '2 tries');
  await press('8.1', 'Sale', 'C1 · ', 'unsupported'); await press('8.2', 'Sale', 'C7 · ', 'cancel');
  await press('8.4', 'DuitNow QR', '00 · Approved');
  await press('8.5', 'Sale, cut after 8 s', 'No answer', 'timeout'); expect(state.timeouts.slice(-1)[0]).toBe(8000);
  await press('8.5', 'Reprint', '00 · Approved');
  await press('8.5', 'Approved by mistake - void', '00 · Approved');
  await expect(row('8.5').getByRole('button', { name: /Approved by mistake/ }), '취소 뒤엔 사라짐').toHaveCount(0);
  await press('6.1', 'Sale', '00 · Approved'); await press('6.1', 'Approved by mistake - void', '00 · Voided'); // 실수로 승인된 경우
  await press('6.1', 'Sale', 'C7 · ', 'cancel');
  await row('9.1').getByRole('button', { name: 'Settle' }).click();
  await page.getByText('Settle the terminal now?').waitFor();
  await page.getByRole('button', { name: 'Settle', exact: true }).last().click();
  await expect(row('9.1')).toContainText('00 · Approved', { timeout: 30000 });
  await expect(page.getByText('Not done yet')).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const [lang, w, h] of [['en', 1280, 900], ['ko', 820, 1180], ['zh', 390, 844], ['ms', 390, 844], ['ko', 1280, 900]]) {
  test(`폭 ${w} · ${lang} — 옆으로 안 넘치고 번역 빠짐 없음`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, { bridge: true, lang, vp: { width: w, height: h } });
    await page.getByTestId('uat-9.1').waitFor({ timeout: 30000 });
    const text = await page.locator('[data-testid^="uat-"]').allInnerTexts();
    expect(text.join(' ')).not.toMatch(/case\.\d|action\.|status\.|terminalUat/);
    if (lang !== 'en') expect(text.join(' ')).not.toMatch(/Just press the button|What to do/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const cut = await page.locator('[data-testid^="uat-"] button').evaluateAll((bs) => bs.filter((b) => { const r = b.getBoundingClientRect(); return r.right > window.innerWidth + 1 || b.scrollWidth > b.clientWidth + 1; }).length);
    expect(cut, '잘린 단추').toBe(0);
    expect(errors).toEqual([]);
    if (SHOTS) { await page.setViewportSize({ width: w, height: 3200 }); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/uat-${lang}-${w}.png` }); }
    await ctx.close();
  });
}

test('브라우저에선 안내만 · 설정 «고급» 에 들어가는 단추', async ({ browser }) => {
  const a = await open(browser, { bridge: false });
  await expect(a.page.getByText('Open this page in the counter app')).toBeVisible({ timeout: 30000 });
  await expect(a.page.locator('[data-testid^="uat-"]')).toHaveCount(0);
  expect(a.errors).toEqual([]); await a.ctx.close();
  const b = await open(browser, { bridge: false, path: '/restaurant/38/settings?tab=payment' });
  await b.page.getByText('Advanced', { exact: false }).last().click({ timeout: 30000 });
  await b.page.getByRole('button', { name: 'Open certification test' }).click();
  await expect(b.page).toHaveURL(/terminal-uat/);
  await b.ctx.close();
});
