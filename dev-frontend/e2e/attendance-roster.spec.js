// @ts-check
/**
 * 근무표 ↔ 출퇴근·지각 — 실브라우저 (설계 .claude/fable-design-20261128-attendance-roster.md §6 17–22)
 * 데모 매장 38 시험 직원만: Mei (test manager, RA 2561) · Aina (test staff 2559, PIN 7101).
 * 쓰기: Aina 의 «이 날만» 줄·오늘 출퇴근 기록·지각 알림 · 지각 봐주는 시간(시작 때 원본을 떠 두고 끝에 되돌림).
 * 끝나면 시험 데이터 스크립트(seed-attendance-roster-demo)를 다시 돌려 확인용 상태로 맞춘다.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { apiBase, authHeaders, bodyLooksCrashed, assertDevBaseURL } = require('./fixtures/demo-guard');

const R = 38;
const MEI = 2561;
const AINA = 2559;
const P = (api) => `${api}/restaurants/${R}/attendance`;

const tokenFor = (id) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();

const sql = (q) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query(${JSON.stringify(q)}).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop();

const klNow = () => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number);
  return { min: p[0] * 60 + p[1], today: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }) };
};
const hhmm = (m) => { const v = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function pageAs(browser, token, role, vp = { width: 1440, height: 900 }, errors = []) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); }, [token, role]);
  const page = await ctx.newPage();
  // 환경 소음만 뺀다 — 개발 사이트 로그인 관문이 시험 머리글 없는 요청(sw.js · 실시간 연결 wss · 글꼴)을 관문으로 돌림,
  // 백엔드 재시작 직후 주기 확인 1회 실패. 화면 크래시(pageerror)·그 밖의 console.error 는 그대로 실패.
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(`${role}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`${role} pageerror: ${e.message}`));
  return { ctx, page };
}

test.describe.configure({ mode: 'serial' });

test('근무표 — RA 주간·이 날만 · 직원 «늦어요»·사유 관문 · Time Clock · 프로필 · 폰 폭', async ({ browser, request, baseURL }) => {
  test.setTimeout(240000);
  assertDevBaseURL(baseURL);
  const api = apiBase(baseURL);
  const mei = tokenFor(MEI);
  const aina = tokenFor(AINA);
  const errors = [];
  const st = await (await request.get(`${P(api)}/settings`, { headers: authHeaders(mei) })).json();
  const origGrace = st.data.late_grace_minutes;
  const now0 = klNow();
  const cleanupToday = () => {
    sql(`DELETE FROM attendance_records WHERE user_id = ${AINA}`);
    sql(`DELETE FROM attendance_late_notices WHERE user_id = ${AINA}`);
    sql(`DELETE FROM staff_shift_overrides WHERE user_id = ${AINA} AND date >= '${now0.today}' AND date <= '${addDays(now0.today, 14)}' AND (note IS NULL OR note <> 'Test: late shift swap')`);
  };
  cleanupToday();
  try {
    // ── 17. RA: Schedule 탭 → 주간 창 저장 → 칸 «이 날만» → ● → 되돌리기 ──
    const ra = await pageAs(browser, mei, 'Restaurant Admin', undefined, errors);
    // 다음 주 화요일 — 화면은 이번 주로 열리고 › 한 번이면 그 주
    const wd = new Date(`${now0.today}T00:00:00Z`).getUTCDay();
    const nextWeekDay = addDays(now0.today, (wd === 0 ? -6 : 1 - wd) + 8);
    await ra.page.goto(`/restaurant/${R}/attendance?tab=schedule`);
    await ra.page.waitForLoadState('networkidle');
    await ra.page.getByRole('button', { name: 'Next week' }).click();
    await ra.page.waitForLoadState('networkidle');
    const weekly = ra.page.getByTestId(`sched-weekly-${AINA}`);
    await expect(weekly).toBeVisible();
    await weekly.click();
    await expect(ra.page.getByText('Aina (test staff) · Weekly hours')).toBeVisible();
    await ra.page.getByTestId('weekly-save').click();
    await expect(ra.page.getByText('Aina (test staff) · Weekly hours')).toBeHidden();
    const cell = ra.page.getByTestId(`sched-cell-${AINA}-${nextWeekDay}`).first(); // 표(넓은 화면)·카드(폰, 숨김) 두 벌 중 표
    await expect(cell).toBeVisible();
    await cell.click();
    await ra.page.getByTestId('day-working').check();
    await ra.page.getByTestId('day-start-0').fill('12:00');
    await ra.page.getByTestId('day-end-0').fill('20:00');
    await ra.page.getByTestId('day-save').click();
    await expect(cell).toContainText('12:00–20:00');
    await expect(cell).toContainText('●');
    await cell.click();
    await ra.page.getByTestId('day-reset').click();
    await expect(cell).not.toContainText('●');
    expect(bodyLooksCrashed(await ra.page.textContent('body'))).toBe(false);

    // ── 18. 직원: 오늘 근무가 «지금+30분» → 오늘 줄 · «I'll be late» 보내기 → RA Today «Coming later» 에 사유 ──
    const n = klNow();
    const canAdvance = n.min + 200 < 1440;
    if (canAdvance) {
      await request.put(`${P(api)}/schedule/overrides`, { headers: authHeaders(mei), data: { user_id: AINA, date: n.today, segments: [{ start: hhmm(n.min + 30), end: hhmm(n.min + 150) }] } });
      const staff = await pageAs(browser, aina, 'Staff', undefined, errors);
      await staff.page.goto(`/restaurant/${R}/my-attendance`);
      await expect(staff.page.getByTestId('my-today-shift')).toContainText(hhmm(n.min + 30));
      await expect(staff.page.getByTestId('my-schedule')).toBeVisible();
      await staff.page.getByTestId('my-late-open').click();
      await staff.page.getByTestId('late-reason-traffic').click();
      await staff.page.getByTestId('late-notice-send').click();
      await expect(staff.page.getByTestId('my-late-sent')).toBeVisible();
      await ra.page.goto(`/restaurant/${R}/attendance?tab=today`);
      await expect(ra.page.getByTestId(`today-later-${AINA}`)).toContainText('Traffic');
      await staff.ctx.close();
    }

    // ── 19. 직원: 지각 상태(봐주는 시간 0 · 시작 = 지금−30분) → 사유 전 버튼 막힘 → 고르면 풀림 → 출근 → RA Working now 에 Late ──
    await request.put(`${P(api)}/settings`, { headers: authHeaders(mei), data: { late_grace_minutes: 0 } });
    sql(`DELETE FROM attendance_late_notices WHERE user_id = ${AINA}`);
    const n2 = klNow();
    if (n2.min >= 2) {
      const start = Math.max(0, n2.min - 30);
      await request.put(`${P(api)}/schedule/overrides`, { headers: authHeaders(mei), data: { user_id: AINA, date: n2.today, segments: [{ start: hhmm(start), end: hhmm(start + 180) }] } });
      const staff = await pageAs(browser, aina, 'Staff', undefined, errors);
      await staff.page.goto(`/restaurant/${R}/my-attendance`);
      await expect(staff.page.getByTestId('my-late-reason')).toBeVisible();
      await expect(staff.page.getByTestId('my-clock-button')).toBeDisabled();
      await staff.page.getByTestId('late-reason-transport').click();
      await expect(staff.page.getByTestId('my-clock-button')).toBeEnabled();
      await staff.page.getByTestId('my-clock-button').click();
      await expect(staff.page.getByText(/Clocked in at/)).toBeVisible();
      await ra.page.goto(`/restaurant/${R}/attendance?tab=today`);
      await expect(ra.page.getByText(/Late \d+m/).first()).toBeVisible();
      await request.post(`${P(api)}/clock`, { headers: authHeaders(aina), data: { action: 'out', method: 'self' } });
      sql(`DELETE FROM attendance_records WHERE user_id = ${AINA}`);

      // ── 20. Time Clock: PIN 7101 → 근무 시간 · 사유 큰 버튼 → 고르면 «Clock in» 활성 ──
      await ra.page.goto(`/restaurant/${R}/time-clock`);
      for (const d of '7101') await ra.page.getByRole('button', { name: d, exact: true }).click();
      await expect(ra.page.getByTestId('clock-shift')).toBeVisible();
      await expect(ra.page.getByTestId('clock-late')).toBeVisible();
      await expect(ra.page.getByTestId('clock-action')).toBeDisabled();
      await ra.page.getByTestId('late-reason-health').click();
      await expect(ra.page.getByTestId('clock-action')).toBeEnabled();
      await ra.page.getByRole('button', { name: 'Not me' }).click();

      // ── 21a. 프로필(직원): 진짜 주간 표 · 수정 버튼 없음 ──
      await staff.page.goto(`/restaurant/${R}/profile?tab=schedule`);
      await expect(staff.page.getByTestId('profile-weekly')).toBeVisible();
      await expect(staff.page.getByText('Edit Schedule')).toHaveCount(0);
      await staff.ctx.close();
    }

    // ── 21b. 브랜드 계정: Work Schedule 탭 없음 ──
    const brandTok = tokenFor(22); // demo-brand@purplehere.com (Brand General · 데모)
    const brand = await pageAs(browser, brandTok, 'Brand General', undefined, errors);
    await brand.page.goto('/pos/profile?tab=schedule');
    await brand.page.waitForLoadState('networkidle');
    await expect(brand.page.getByText('Work Schedule')).toHaveCount(0);
    await brand.ctx.close();

    // ── 22. 폰 폭 390 — Schedule 탭 가로 넘침 0 ──
    const phone = await pageAs(browser, mei, 'Restaurant Admin', { width: 390, height: 844 }, errors);
    await phone.page.goto(`/restaurant/${R}/attendance?tab=schedule`);
    await expect(phone.page.getByTestId(`sched-cell-${AINA}-${klNow().today}`).last()).toBeVisible();
    const over = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over).toBeLessThanOrEqual(1);
    await phone.ctx.close();
    await ra.ctx.close();
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await request.put(`${P(api)}/settings`, { headers: authHeaders(mei), data: { late_grace_minutes: origGrace } });
    cleanupToday();
    execFileSync('node', ['scripts/seed-attendance-roster-demo.js'], { cwd: '/var/www/dev-backend', stdio: 'ignore' });
  }
});
