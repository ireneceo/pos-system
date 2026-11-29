// @ts-check
/**
 * 출퇴근 «근무지원» — 실브라우저 (설계 .claude/fable-design-20261129-attendance-support.md §5-3)
 * 같은 오너 데모 쌍 2↔3 의 시험 계정만: Support Test Aina(매장 2 · PIN 7201) · Support Test Bala(매장 3 · PIN 7201 — 일부러 같음)
 * · Support Test Manager Two/Three. 연결 없는 매장 38 은 근무지 칸이 안 보이는지만 본다(쓰기 없음).
 * 쓰기: Aina 의 오늘 «이 날만» 줄·오늘 기록 — 시작 때 떠 두고 끝에 되돌림.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const tokenFor = (id) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();

const sql = (q) => JSON.parse(execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query(${JSON.stringify(q)}).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop());

const idOf = (u) => sql(`SELECT id FROM users WHERE username = '${u}'`)[0].id;

async function pageAs(browser, token, role, vp = { width: 1440, height: 900 }, errors = []) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); }, [token, role]);
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(`${role}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`${role} pageerror: ${e.message}`));
  return { ctx, page };
}

test('근무지원 — 배정(근무지 칸) · B 태블릿 같은 PIN 이름 고르기 · B Today 지원 카드 · 직원 근무지 줄 · 연결 없는 매장 칸 없음', async ({ browser, baseURL }) => {
  test.setTimeout(240000);
  assertDevBaseURL(baseURL);
  const A = idOf('r2:chk-sup-a');
  const M2 = idOf('r2:chk-sup-m');
  const M3 = idOf('r3:chk-sup-m');
  const M38 = idOf('r38:chk-att-m');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const before = sql(`SELECT * FROM staff_shift_overrides WHERE user_id = ${A} AND date = '${today}'`);
  const errors = [];
  const restore = () => {
    sql(`DELETE FROM attendance_records WHERE user_id = ${A}`);
    sql(`DELETE FROM staff_shift_overrides WHERE user_id = ${A} AND date = '${today}'`);
    for (const r of before) {
      sql(`INSERT INTO staff_shift_overrides (restaurant_id,user_id,date,is_off,segments,note,created_by,work_restaurant_id,created_at,updated_at) VALUES (${r.restaurant_id},${r.user_id},'${today}',${r.is_off ? 1 : 0},${r.segments ? `'${r.segments}'` : 'NULL'},${r.note ? `'${r.note}'` : 'NULL'},${r.created_by || 'NULL'},${r.work_restaurant_id || 'NULL'},NOW(),NOW())`);
    }
  };
  sql(`DELETE FROM attendance_records WHERE user_id = ${A}`);
  sql(`DELETE FROM staff_shift_overrides WHERE user_id = ${A} AND date = '${today}'`);
  try {
    // 1. 매장 2 관리자: 오늘 칸 → 근무지 = Sunset Cafe(매장 3) · 시간 없이 저장 → 칸에 «→ Sunset Cafe»
    const m2 = await pageAs(browser, tokenFor(M2), 'Restaurant Admin', undefined, errors);
    await m2.page.goto('/restaurant/2/attendance?tab=schedule');
    await m2.page.waitForLoadState('networkidle');
    await m2.page.getByTestId(`sched-cell-${A}-${today}`).first().click();
    const place = m2.page.getByTestId('day-place');
    await expect(place).toBeVisible();
    await place.selectOption('3');
    await expect(m2.page.getByText('Repeat until (optional)')).toBeVisible();
    await m2.page.getByTestId('day-save').click();
    await expect(m2.page.getByTestId(`sched-place-${A}-${today}`).first()).toContainText('Sunset Cafe');
    await m2.ctx.close();

    // 2. 매장 3 태블릿: 7201 → 이름 둘 → Aina 누름 → «Support from FOODCOURT CENTRAL» → 출근
    const m3 = await pageAs(browser, tokenFor(M3), 'Restaurant Admin', undefined, errors);
    await m3.page.goto('/restaurant/3/time-clock');
    for (const d of '7201') await m3.page.getByRole('button', { name: d, exact: true }).click();
    await expect(m3.page.getByTestId('clock-pick')).toBeVisible();
    await expect(m3.page.locator('[data-testid^="clock-pick-"]')).toHaveCount(2);
    await m3.page.getByTestId(`clock-pick-${A}`).click();
    await expect(m3.page.getByTestId('clock-support')).toContainText('FOODCOURT CENTRAL');
    await m3.page.getByTestId('clock-action').click();
    await expect(m3.page.getByText(/clocked in at/)).toBeVisible();
    const rec = sql(`SELECT restaurant_id, work_restaurant_id FROM attendance_records WHERE user_id = ${A} AND clock_out_at IS NULL`);
    expect(rec.length).toBe(1);
    expect(rec[0].restaurant_id).toBe(2);
    expect(rec[0].work_restaurant_id).toBe(3);

    // 3. 매장 3 Today: «Support staff today» 에 Aina (일하는 중)
    await m3.page.goto('/restaurant/3/attendance?tab=today');
    await expect(m3.page.getByTestId(`today-support-${A}`)).toContainText('Working now');
    // 폰 폭에서도 카드가 넘치지 않음
    await m3.page.setViewportSize({ width: 390, height: 844 });
    const overflow = await m3.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await m3.ctx.close();

    // 4. 직원(매장 2 계정): My Attendance 에 «Today you work at Sunset Cafe»
    const a = await pageAs(browser, tokenFor(A), 'Staff', { width: 390, height: 844 }, errors);
    await a.page.goto('/restaurant/2/my-attendance');
    await expect(a.page.getByTestId('my-work-place')).toContainText('Sunset Cafe');
    await a.ctx.close();

    // 5. 연결 없는 매장 38: «이 날만» 창에 근무지 칸이 없음
    const m38 = await pageAs(browser, tokenFor(M38), 'Restaurant Admin', undefined, errors);
    await m38.page.goto('/restaurant/38/attendance?tab=schedule');
    await m38.page.waitForLoadState('networkidle');
    // 시험 직원 Aina(매장 38 · 2559)의 오늘 칸 — 근무 시간이 있거나 쉬는 날이라 «이 날만» 창이 열린다
    await m38.page.getByTestId(`sched-cell-2559-${today}`).first().click();
    await expect(m38.page.getByTestId('day-save')).toBeVisible();
    await expect(m38.page.getByTestId('day-place')).toHaveCount(0);
    await m38.ctx.close();

    expect(errors, errors.join('\n')).toEqual([]);
  } finally { restore(); }
});
