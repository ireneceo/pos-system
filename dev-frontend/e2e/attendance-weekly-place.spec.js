// @ts-check
/**
 * 출퇴근 «주간 기본 근무지» — 실브라우저 (설계 .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B · Fable 게이트 조건 3)
 * 같은 오너 데모 쌍 2↔3 의 시험 계정만: Support Test Chen(r2:chk-sup-c · 매장 2) · Support Test Manager Two.
 * 쓰기: Chen 의 주간 근무표(staff_work_profiles 1줄) — 시작 때 떠 두고 끝에 그대로 되돌림.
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

const idOf = (u) => sql('SELECT id FROM users WHERE username = ?', [u])[0].id;

test('주간 근무지 — Weekly hours 창 요일마다 Work location · 매장 3 저장 → shift_places · 근무표 칸에 근무지', async ({ browser, baseURL }) => {
  test.setTimeout(180000);
  assertDevBaseURL(baseURL);
  const C = idOf('r2:chk-sup-c');
  const M2 = idOf('r2:chk-sup-m');
  const before = sql('SELECT * FROM staff_work_profiles WHERE user_id = ?', [C])[0] || null;
  const restore = () => {
    if (before) sql('UPDATE staff_work_profiles SET rest_days = ?, shift_times = ?, shift_places = ? WHERE user_id = ?', [before.rest_days, before.shift_times, before.shift_places, C]);
    else sql('DELETE FROM staff_work_profiles WHERE user_id = ?', [C]);
  };
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((t) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en'); }, tokenFor(M2));
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  try {
    await page.goto('/restaurant/2/attendance?tab=schedule');
    await page.waitForLoadState('networkidle');
    await page.getByTestId(`sched-weekly-${C}`).first().click();
    // 수요일(3): 근무 · 시간 · 근무지 = Sunset Cafe(매장 3)
    await page.getByTestId('weekly-work-3').click();
    await page.getByTestId('weekly-3-start-0').fill('11:00');
    await page.getByTestId('weekly-3-end-0').fill('21:30');
    const place = page.getByTestId('weekly-place-3');
    await expect(place).toBeVisible(); // 저장값이 없어도 지원 매장이 있으면 보여야 한다(Fable 게이트 조건)
    await place.selectOption('3');
    await page.getByTestId('weekly-save').click();
    await expect(page.getByTestId('weekly-save')).toHaveCount(0);
    const saved = sql('SELECT shift_places, shift_times FROM staff_work_profiles WHERE user_id = ?', [C])[0];
    expect(JSON.parse(saved.shift_places)).toEqual({ 3: 3 });
    // 쉬는 날로 바꾸면 그 요일 근무지도 지워진다
    await page.getByTestId(`sched-weekly-${C}`).first().click();
    await expect(page.getByTestId('weekly-place-3')).toHaveValue('3');
    await page.getByTestId('weekly-rest-3').click();
    await page.getByTestId('weekly-save').click();
    await expect(page.getByTestId('weekly-save')).toHaveCount(0);
    const after = sql('SELECT shift_places FROM staff_work_profiles WHERE user_id = ?', [C])[0];
    expect(after.shift_places).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    restore();
    await ctx.close();
  }
});
