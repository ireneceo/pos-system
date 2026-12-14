// @ts-check
/**
 * 출퇴근 «고치기 요청» · 퇴근 안 찍은 기록 · «How» 배지 (2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §5 14–16).
 * 데모 매장 38 · health-check 시험 직원(r38:chk-att-a 직원 · r38:chk-att-m 관리자)만 · 끝나면 그 직원 기록·요청을 지운다.
 * ① 직원(폰 390): «Request a fix» → 보냄 → 줄에 «Fix requested» · «My fix requests»
 * ② 관리자(데스크톱): 탭 «Records (n)» · 대기 카드 «Review» → «Approve & save» → 직원 화면 «Corrected» + «Was …»
 * ③ 태블릿: 17시간 열린 기록 → PIN → «No clock-out on …» · «Clock in for today» → 완료 문구에 no clock-out 날짜
 * ④ 검사 꺼진 매장: «No check» 없음 · «Tablet PIN» 보임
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

async function ctxFor(browser, id, role, viewport) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5)); }, [tokenFor(id), role]);
  const page = await ctx.newPage();
  const errors = [];
  // 시험 도구 머리글(x-board-gate-test) 때문에 외부 글꼴 CORS 가 막히는 소음은 뺀다 — 화면 오류 아님
  const noise = (x) => /fonts\.gstatic|Failed to load resource/.test(x);
  page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  return { ctx, page, errors };
}

test('출퇴근 고치기 요청 → 승인 · 태블릿 퇴근 안 찍은 기록 · How 배지', async ({ browser, baseURL }) => {
  test.setTimeout(240000);
  assertDevBaseURL(baseURL);
  const a = idOf('r38:chk-att-a');
  const m = idOf('r38:chk-att-m');
  clean(a);
  // 이번 달 안의 닫힌 기록 1줄(오늘 09:00–17:00 매장 시간 앞 2시간 끝나게: 지금-10h ~ 지금-2h)
  db(`INSERT INTO attendance_records (restaurant_id,user_id,work_date,clock_in_at,clock_out_at,clock_in_method,clock_out_method,status,created_at,updated_at)
      VALUES (${R},${a},DATE(CONVERT_TZ(UTC_TIMESTAMP() - INTERVAL 10 HOUR,'+00:00','+08:00')),UTC_TIMESTAMP() - INTERVAL 10 HOUR,UTC_TIMESTAMP() - INTERVAL 2 HOUR,'pos_pin','pos_pin','closed',NOW(),NOW())`);
  const staff = await ctxFor(browser, a, 'Staff', { width: 390, height: 844 });
  const mgr = await ctxFor(browser, m, 'Restaurant Admin', { width: 1280, height: 900 });
  try {
    // ① 직원
    await staff.page.goto(`/restaurant/${R}/my-attendance`);
    await staff.page.getByTestId('fix-open').first().click();
    await staff.page.getByTestId('fix-reason').fill('[확인용] left later than recorded');
    await staff.page.getByTestId('fix-send').click();
    await expect(staff.page.getByText('Fix request sent to your manager.')).toBeVisible();
    await expect(staff.page.getByText('Fix requested').first()).toBeVisible();
    await expect(staff.page.getByTestId('my-fixes')).toContainText('Waiting');

    // ② 관리자
    await mgr.page.goto(`/restaurant/${R}/attendance?tab=records`);
    await expect(mgr.page.getByText(/^Records \(\d+\)$/)).toBeVisible();
    const card = mgr.page.getByTestId('records-pending-fixes');
    await expect(card).toContainText('[확인용] left later than recorded');
    // How 배지 — 검사 꺼진 매장: «No check» 없음 · «Tablet PIN» 보임
    await expect(mgr.page.getByText('Tablet PIN').first()).toBeVisible();
    expect(await mgr.page.getByText('No check', { exact: true }).count()).toBe(0);
    // 이 시험의 요청 줄만 — 데모 매장에 다른 확인용 대기 요청이 있을 수 있다
    await card.getByTestId('fix-review').first().click(); // 최신 요청이 맨 위(created_at DESC) = 이 시험 것
    await expect(mgr.page.getByTestId('fix-request-box')).toContainText('[확인용] left later than recorded');
    await mgr.page.getByTestId('fix-approve').click();
    await expect(mgr.page.getByText('[확인용] left later than recorded')).toHaveCount(0);

    await staff.page.reload();
    await expect(staff.page.getByText('Corrected').first()).toBeVisible();
    await expect(staff.page.getByText(/^Was /).first()).toBeVisible();
    await expect(staff.page.getByTestId('my-fixes')).toContainText('Approved');

    // ③ 태블릿 — 17시간 열린 기록
    db(`INSERT INTO attendance_records (restaurant_id,user_id,open_user_id,work_date,clock_in_at,clock_in_method,status,created_at,updated_at)
        VALUES (${R},${a},${a},DATE(CONVERT_TZ(UTC_TIMESTAMP() - INTERVAL 17 HOUR,'+00:00','+08:00')),UTC_TIMESTAMP() - INTERVAL 17 HOUR,'pos_pin','open',NOW(),NOW())`);
    const tab = await ctxFor(browser, m, 'Restaurant Admin', { width: 1024, height: 768 });
    try {
      await tab.page.goto(`/restaurant/${R}/time-clock`);
      await expect(tab.page.getByText('Enter your 4-digit PIN')).toBeVisible();
      // 사람 속도로 — 숫자 사이 한 번 그려진 뒤 다음 숫자
      for (const d of '7101') { await tab.page.getByRole('button', { name: d, exact: true }).click(); await tab.page.waitForTimeout(200); }
      await expect(tab.page.getByTestId('clock-stale')).toContainText('No clock-out on');
      await expect(tab.page.getByTestId('clock-still-on')).toBeVisible();
      // 늦은 출근이면 사유를 먼저 고른다(근무표가 있는 경우)
      if (await tab.page.getByTestId('clock-late').count()) await tab.page.getByTestId('clock-late').getByRole('button').first().click();
      await tab.page.getByTestId('clock-in-today').click();
      await expect(tab.page.getByText(/clocked in at .* no clock-out on/)).toBeVisible();
      const rows = db(`SELECT COUNT(*) n FROM attendance_records WHERE user_id = ${a} AND left_open_at IS NOT NULL AND clock_out_at IS NULL`);
      expect(Number(rows[0].n)).toBe(1);
      expect(tab.errors).toEqual([]);
    } finally { await tab.ctx.close(); }

    // 관리자 기록: 놓아 준 줄 «No clock-out» 빨강
    await mgr.page.reload();
    await expect(mgr.page.getByText('No clock-out').first()).toBeVisible();
    expect(staff.errors).toEqual([]);
    expect(mgr.errors).toEqual([]);
  } finally {
    await staff.ctx.close(); await mgr.ctx.close();
    clean(a);
  }
});
