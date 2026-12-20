// @ts-check
/**
 * 직원 «Remove» = 퇴사 처리 — 실브라우저 (설계 .claude/fable-design-20261220-staff-remove.md §4 #4·#10)
 * 데모 매장 2 · 시험 관리자 r2:chk-sup-m · 시험 직원 r2:chk-rm-e(이 시험이 SQL 로 만들고 끝에 지움 — 출퇴근 1줄 포함).
 * 본다: 확인 창 새 문구(기록은 남음) · Remove 뒤 직원 목록·근무표에서 줄이 사라짐 · 출퇴근 기록 줄은 그대로 · 화면 오류 0.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const tokenFor = (id) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();

const sql = (q, rep = []) => JSON.parse(execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query(${JSON.stringify(q)}, { replacements: ${JSON.stringify(rep)} }).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop());

const NAME = 'Check Remove Staff E';
const cleanup = () => {
  const ids = sql("SELECT id FROM users WHERE username LIKE 'r2:chk-rm-e%'").map(r => r.id);
  if (!ids.length) return;
  sql(`DELETE FROM attendance_records WHERE user_id IN (${ids.join(',')})`);
  sql(`DELETE FROM activity_logs WHERE user_id IN (${ids.join(',')})`);
  sql(`DELETE FROM users WHERE id IN (${ids.join(',')})`);
};

test('직원 Remove — 확인 창 «기록은 남음» · 목록·근무표에서 빠짐 · 출퇴근 줄 그대로', async ({ browser, baseURL }) => {
  test.setTimeout(180000);
  assertDevBaseURL(baseURL);
  cleanup();
  const pw = sql('SELECT password FROM users WHERE username = ?', ['r2:chk-sup-m'])[0].password;
  sql("INSERT INTO users (username, password, full_name, role, restaurant_id, is_active, is_test, createdAt, updatedAt) VALUES ('r2:chk-rm-e', ?, ?, 'Staff', 2, 1, 1, NOW(), NOW())", [pw, NAME]);
  const E = sql("SELECT id FROM users WHERE username = 'r2:chk-rm-e'")[0].id;
  sql("INSERT INTO attendance_records (restaurant_id, user_id, work_date, clock_in_at, clock_out_at, clock_in_method, clock_out_method, status, created_at, updated_at) VALUES (2, ?, '2020-01-06', '2020-01-06 01:00:00', '2020-01-06 09:00:00', 'admin', 'admin', 'closed', NOW(), NOW())", [E]);
  const M = sql("SELECT id FROM users WHERE username = 'r2:chk-sup-m'")[0].id;

  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((t) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en'); }, tokenFor(M));
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  try {
    // 근무표에 먼저 보임(«Set hours» 줄)
    await page.goto('/restaurant/2/attendance?tab=schedule');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId(`sched-weekly-${E}`).first()).toBeVisible();

    await page.goto('/restaurant/2/staff');
    await page.waitForLoadState('networkidle');
    const row = page.locator('tr', { hasText: NAME });
    await expect(row).toHaveCount(1);
    await row.getByTestId('staff-remove').click();
    const dialog = page.getByText('Attendance, payroll and past order records are kept', { exact: false });
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: 'test-results/staff-remove-confirm.png' });
    await page.getByTestId('staff-remove-confirm').click();
    await expect(page.locator('tr', { hasText: NAME })).toHaveCount(0);
    await expect(page.getByText(/cannot be null|Column '/)).toHaveCount(0);

    const u = sql('SELECT is_active, removed_at, username FROM users WHERE id = ?', [E])[0];
    expect(Number(u.is_active)).toBe(0);
    expect(u.removed_at).toBeTruthy();
    expect(u.username).toBe(`r2:chk-rm-e~x${E}`);
    expect(Number(sql('SELECT COUNT(*) AS n FROM attendance_records WHERE user_id = ?', [E])[0].n)).toBe(1);

    // 근무표에서 사라짐
    await page.goto('/restaurant/2/attendance?tab=schedule');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId(`sched-weekly-${E}`)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
    cleanup();
  }
});
