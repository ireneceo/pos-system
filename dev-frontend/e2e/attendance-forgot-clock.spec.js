// @ts-check
/**
 * 안 찍은 출퇴근 (2026-12-28 · .claude/fable-design-20261228-clock-missed.md §6).
 * 데모 매장 38 · health-check 시험 직원(r38:chk-att-a PIN 7101 · r38:chk-att-m 관리자)만 · 끝나면 그 직원 기록·요청을 지운다.
 * ① 태블릿: PIN → «Forgot to clock?» → «I started earlier today» → 시각 − → 사유 → 보냄 → 관리자 Review → Approve → 출근 시각이 바뀜
 * ② 태블릿: 퇴근 안 찍은 기록 → 나간 시각 보냄 → 이어서 «Clock in for today»
 * ③ 관리자: Add record 에서 퇴근 비움 → «Working»
 * 네이티브 입력칸(input) 0개 · 태블릿/폰 폭에서 옆으로 안 넘침.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const R = 38;
const node = (code) => execFileSync('node', ['-e', code], { encoding: 'utf8', cwd: '/var/www/dev-backend' });
const db = (sql) => JSON.parse(node(`
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query(${JSON.stringify(sql)}).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`).split('\n@@').pop());
const idOf = (u) => db(`SELECT id FROM users WHERE username = '${u}'`)[0].id;
const tokenFor = (id) => node(`
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`).trim().split('\n').pop();
const clean = (a) => {
  db(`DELETE FROM attendance_correction_requests WHERE user_id = ${a}`);
  db(`DELETE FROM attendance_records WHERE user_id = ${a}`);
};

async function open(browser, id, viewport, url) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(([t]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5)); }, [tokenFor(id)]);
  const page = await ctx.newPage();
  const errors = [];
  const noise = (x) => /fonts\.gstatic|Failed to load resource/.test(x);
  page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  return { ctx, page, errors };
}
const typePin = async (page) => {
  await expect(page.getByText('Enter your 4-digit PIN')).toBeVisible();
  for (const d of '7101') { await page.getByRole('button', { name: d, exact: true }).click(); await page.waitForTimeout(200); }
};
const fits = async (page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator('input').count()).toBe(0);
};
const kl = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' });
const utc = (v) => (String(v).endsWith('Z') ? v : `${String(v).replace(' ', 'T')}Z`);

test.describe.configure({ mode: 'serial' });
let a; let m;
test.beforeAll(({}, info) => { assertDevBaseURL(info.project.use.baseURL); a = idOf('r38:chk-att-a'); m = idOf('r38:chk-att-m'); });
test.beforeEach(() => clean(a));
test.afterAll(() => clean(a));

for (const vp of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
  test(`① 출근을 안 찍고 일하는 중 → 시각+사유 보냄 → 관리자 승인 (${vp.width})`, async ({ browser }) => {
    test.setTimeout(120000);
    const tab = await open(browser, m, vp, `/restaurant/${R}/time-clock`);
    const mgr = await open(browser, m, { width: 1280, height: 900 }, `/restaurant/${R}/attendance?tab=records`);
    try {
      await typePin(tab.page);
      await tab.page.getByTestId('clock-fix-open').click();
      await tab.page.getByTestId('clock-fix-in').click();
      await fits(tab.page);
      await expect(tab.page.getByTestId('clock-fix-send')).toBeDisabled();
      const before = await tab.page.getByTestId('clock-fix-time-value').innerText();
      await tab.page.getByTestId('clock-fix-time-hour-minus').click();
      await tab.page.getByTestId('clock-fix-time-min-minus').click();
      const shown = await tab.page.getByTestId('clock-fix-time-value').innerText();
      expect(shown).not.toBe(before);
      await tab.page.getByTestId('clock-fix-reason-forgot').click();
      await tab.page.getByTestId('clock-fix-send').click();
      await expect(tab.page.getByText(/clocked in at .* Asked your manager to change the start to/)).toBeVisible();
      const [q] = db(`SELECT q.requested_clock_in_at at, q.source, q.reason_code, r.clock_in_at rin FROM attendance_correction_requests q JOIN attendance_records r ON r.id = q.record_id WHERE q.user_id = ${a}`);
      expect(kl(utc(q.at))).toBe(shown);
      expect([q.source, q.reason_code]).toEqual(['tablet', 'forgot']);

      await mgr.page.reload();
      const card = mgr.page.getByTestId('records-pending-fixes');
      await expect(card).toContainText('Sent from the Time Clock');
      await card.getByTestId('fix-review').first().click();
      await expect(mgr.page.getByTestId('fix-request-box')).toContainText('Forgot to clock');
      await mgr.page.getByTestId('fix-approve').click();
      await expect(mgr.page.getByTestId('fix-request-box')).toHaveCount(0);
      const [r] = db(`SELECT clock_in_at at, open_user_id o, clock_out_at co FROM attendance_records WHERE user_id = ${a}`);
      expect(kl(utc(r.at))).toBe(shown);
      expect([Number(r.o), r.co]).toEqual([a, null]); // 승인해도 «일하는 중» 그대로
      expect(tab.errors).toEqual([]); expect(mgr.errors).toEqual([]);
    } finally { await tab.ctx.close(); await mgr.ctx.close(); }
  });
}

test('② 퇴근 안 찍은 기록 → 나간 시각 보냄 → 이어서 오늘 출근', async ({ browser }) => {
  test.setTimeout(120000);
  db(`INSERT INTO attendance_records (restaurant_id,user_id,open_user_id,work_date,clock_in_at,clock_in_method,status,created_at,updated_at)
      VALUES (${R},${a},${a},DATE(CONVERT_TZ(UTC_TIMESTAMP() - INTERVAL 20 HOUR,'+00:00','+08:00')),UTC_TIMESTAMP() - INTERVAL 20 HOUR,'pos_pin','open',NOW(),NOW())`);
  const tab = await open(browser, m, { width: 1024, height: 768 }, `/restaurant/${R}/time-clock`);
  try {
    await typePin(tab.page);
    await expect(tab.page.getByTestId('clock-stale')).toBeVisible();
    await tab.page.getByTestId('clock-fix-open').click();
    await tab.page.getByTestId('clock-fix-prev-out').click();
    await tab.page.getByTestId('clock-fix-time-hour-minus').click();
    await tab.page.getByTestId('clock-fix-reason-device').click();
    await fits(tab.page);
    await tab.page.getByTestId('clock-fix-send').click();
    await expect(tab.page.getByText('Sent to your manager.')).toBeVisible();
    await expect(tab.page.getByTestId('clock-fix-pending')).toContainText('1');
    if (await tab.page.getByTestId('clock-late').count()) await tab.page.getByTestId('clock-late').getByRole('radio').first().click();
    await tab.page.getByTestId('clock-in-today').click();
    await expect(tab.page.getByText(/clocked in at/)).toBeVisible();
    const rows = db(`SELECT COUNT(*) n, SUM(open_user_id IS NOT NULL) o FROM attendance_records WHERE user_id = ${a}`);
    expect([Number(rows[0].n), Number(rows[0].o)]).toEqual([2, 1]);
    expect(tab.errors).toEqual([]);
  } finally { await tab.ctx.close(); }
});

test('③ 관리자: 퇴근을 비우고 출근만 추가 → Working · 빠진 근무 창은 폰 폭에서도 안 넘침', async ({ browser }) => {
  test.setTimeout(120000);
  const mgr = await open(browser, m, { width: 1280, height: 900 }, `/restaurant/${R}/attendance?tab=records`);
  const at = new Date(Date.now() - 2 * 3600e3).toLocaleString('sv-SE', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 16).replace(' ', 'T');
  try {
    await mgr.page.getByTestId('records-add').click();
    await mgr.page.getByTestId('record-staff').selectOption(String(a));
    await mgr.page.getByTestId('record-in').fill(at);
    await mgr.page.getByTestId('record-reason').fill('miss');
    await mgr.page.getByTestId('record-save').click();
    await expect(mgr.page.getByTestId('record-save')).toHaveCount(0);
    const [r] = db(`SELECT open_user_id o, clock_out_at co, status s FROM attendance_records WHERE user_id = ${a}`);
    expect([Number(r.o), r.co, r.s]).toEqual([a, null, 'corrected']);
    // 일하는 중 → 태블릿은 «Clock out» · 빠진 근무 화면
    const tab = await open(browser, m, { width: 390, height: 844 }, `/restaurant/${R}/time-clock`);
    try {
      await typePin(tab.page);
      await expect(tab.page.getByTestId('clock-action')).toHaveText('Clock out');
      await tab.page.getByTestId('clock-fix-open').click();
      await tab.page.getByTestId('clock-fix-missed').click();
      await tab.page.getByTestId('clock-fix-day-2').click();
      await tab.page.getByTestId('clock-fix-reason-other').click();
      await fits(tab.page);
      await tab.page.getByTestId('clock-fix-send').click();
      await expect(tab.page.getByText('Sent to your manager. Your record changes after they approve.')).toBeVisible();
      expect(tab.errors).toEqual([]);
    } finally { await tab.ctx.close(); }
    expect(mgr.errors).toEqual([]);
  } finally { await mgr.ctx.close(); }
});
