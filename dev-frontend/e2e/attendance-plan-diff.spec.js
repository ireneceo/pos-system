// @ts-check
/**
 * 출퇴근 «근무표와 다름» — 실브라우저 3폭 (설계 .claude/fable-design-20261226-attendance-mismatch.md §8-3)
 * 같은 오너 데모 쌍 2↔3 의 자기 시험 직원 3명(Roster Diff E2E …)만 쓴다. 근무표·기록은 시작 때 새로 넣고 끝에 지운다.
 * 시각에 기대지 않게: 지각·다름 기록은 «어제» 날짜로 넣고, Today 줄은 하루 종일 구간(오늘 00:00 시작)으로 본다.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const node = (code) => JSON.parse(execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const out = (v) => { process.stdout.write('\\n@@' + JSON.stringify(v === undefined ? null : v)); process.exit(0); };
  (async () => { ${code} })().catch(e => { console.error(e); process.exit(1); });`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop());

const SETUP = `
  const { User } = require('./models'); const { sequelize } = require('./config/database');
  const S = require('./routes/attendance-shared'); const AC = require('./utils/attendanceCorrection'); const W = require('./utils/workSchedule');
  const mk = async (k, name, pin) => (await User.findOrCreate({ where: { username: 'r2:e2e-diff-' + k }, defaults: { username: 'r2:e2e-diff-' + k, full_name: 'Roster Diff E2E ' + name, role: 'Staff',
    restaurant_id: 2, pin_code: pin, permissions: ['access_pos'], is_active: true, is_test: true, email_verified: false, password: 'E2e' + require('crypto').randomBytes(8).toString('hex') + '9A' } }))[0];
  const away = await mk('a', 'Away', '7471'), flex = await mk('f', 'Flex', '7472'), late = await mk('l', 'Late', '7473');
  const u = [away.id, flex.id, late.id];
  for (const t of ['attendance_late_notices', 'attendance_records', 'staff_shift_overrides', 'staff_work_profiles']) await sequelize.query('DELETE FROM ' + t + ' WHERE user_id IN (:u)', { replacements: { u } });`;

const seed = () => node(`${SETUP}
  const m2 = (await User.findOne({ where: { username: 'r2:chk-sup-m' } })).id, m3 = (await User.findOne({ where: { username: 'r3:chk-sup-m' } })).id;
  const store = await S.loadStore(2);
  const all = (s, e) => Object.fromEntries([0,1,2,3,4,5,6].map(i => [i, [{ start: s, end: e }]]));
  const places = Object.fromEntries([0,1,2,3,4,5,6].map(i => [i, 3]));
  // 지금 시각이 늘 근무 구간 안이 되게(오전·낮 = 00:00–15:59 · 그 뒤 = 12:00–23:59)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: store.tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const now = hour < 15 ? all('00:00', '15:59') : all('12:00', '23:59');
  await S.saveWeekly(2, away.id, { rest_days: [], shift_times: now, shift_places: places });
  await S.saveWeekly(2, flex.id, { rest_days: [], shift_times: now, flex_hours: true });
  await S.saveWeekly(2, late.id, { rest_days: [], shift_times: all('10:00', '18:00') });
  const off = new Set((await require('./models').StoreHoliday.findAll({ where: { restaurant_id: 2 } })).map(h => h.date));
  const prev = (d) => { let x = W.addDays(d, -1); while (off.has(x)) x = W.addDays(x, -1); return x; };
  const y = prev(S.localDate(new Date(), store.tz)), y2 = prev(y);
  const iso = (d, t) => W.segmentInstants(d, { start: t, end: '23:59' }, store.tz).start_at;
  const add = async (d, a, b) => (await AC.createManualRecord({ restaurantId: 2, target: late, inAt: iso(d, a), outAt: iso(d, b), reason: 'e2e', byUserId: m2, store })).id;
  const small = await add(y, '10:20', '18:00'), big = await add(y2, '12:10', '18:40');
  const jwt = require('jsonwebtoken'); const tok = (id) => jwt.sign({ userId: id }, process.env.JWT_SECRET, { expiresIn: '30m' });
  out({ away: away.id, flex: flex.id, late: late.id, small, big, y, y2, t2: tok(m2), t3: tok(m3) });`);
const wipe = () => node(`${SETUP} out(1);`);

test('근무표와 다름 — Today 늦음 줄에서 빠짐 · Records 배지·거르기·Not late→Undo · Time Clock 사유 없이 출근 · 유연 근무 저장 유지', async ({ browser, baseURL }) => {
  test.setTimeout(240000);
  assertDevBaseURL(baseURL);
  const s = seed();
  const errors = [];
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  const open = async (token, vp) => {
    const ctx = await browser.newContext({ viewport: vp });
    await ctx.addInitScript((t) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5)); }, token); // 앱 설치 안내 창이 누르기를 가리지 않게
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    return { ctx, page };
  };
  const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const shots = process.env.E2E_SHOTS;
  const shot = async (page, name, at) => { if (!shots) return; if (at) await page.getByTestId(at).first().scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/${name}.png` }); };
  try {
    for (const [w, h] of [[1440, 900], [820, 1180], [390, 844]]) {
      const { ctx, page } = await open(s.t2, { width: w, height: h });
      await page.goto('/restaurant/2/attendance?tab=today');
      // Today: 다른 매장 근무자·유연 근무자는 중립 카드에만
      for (const id of [s.away, s.flex]) {
        await expect(page.getByTestId(`today-not-counted-${id}`)).toBeVisible();
        await expect(page.getByTestId(`today-late-${id}`)).toHaveCount(0);
      }
      await expect(page.getByTestId(`today-not-counted-${s.away}`)).toContainText('Sunset Cafe');
      await expect(page.getByTestId(`today-not-counted-${s.flex}`)).toContainText('Flexible hours');
      await noOverflow(page);
      await shot(page, `today-${w}`, `today-not-counted-${s.flex}`);
      // Records: 배지 · 거르기 · 단추
      await page.goto('/restaurant/2/attendance?tab=records');
      const btn = page.getByTestId(`late-decision-${s.small}`);
      if (s.y.slice(0, 7) === s.y2.slice(0, 7) && s.y.slice(0, 7) === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 7)) {
        await expect(page.getByTestId(`diff-badge-${s.big}`)).toBeVisible();
        await expect(page.getByTestId(`late-decision-${s.big}`)).toHaveText('Count as late');
        await expect(btn).toHaveText('Not late');
        await btn.click();
        await expect(btn).toHaveText('Undo');
        await expect(page.getByText('Marked not late').first()).toBeVisible();
        await shot(page, `records-${w}`, `late-decision-${s.big}`);
        await btn.click();
        await expect(btn).toHaveText('Not late');
        await page.getByTestId('records-diff-only').check();
        await expect(btn).toHaveCount(0);
        await expect(page.getByTestId(`diff-badge-${s.big}`)).toBeVisible();
      }
      await noOverflow(page);
      await ctx.close();
    }

    // 주간 시간 창 — 유연 근무 체크 저장 후 다시 열어 유지
    const m2 = await open(s.t2, { width: 1440, height: 900 });
    await m2.page.goto('/restaurant/2/attendance?tab=schedule');
    await m2.page.getByTestId(`sched-weekly-${s.late}`).first().click();
    await expect(m2.page.getByTestId('weekly-flex')).not.toBeChecked();
    await m2.page.getByTestId('weekly-flex').check();
    await shot(m2.page, 'weekly', 'weekly-flex');
    await m2.page.getByTestId('weekly-save').click();
    await expect(m2.page.getByTestId('weekly-save')).toHaveCount(0);
    await m2.page.getByTestId(`sched-weekly-${s.late}`).first().click();
    await expect(m2.page.getByTestId('weekly-flex')).toBeChecked();
    await m2.page.goto('/restaurant/2/attendance?tab=settings');
    await expect(m2.page.getByTestId('settings-diff')).toHaveValue('120');
    await expect(m2.page.getByTestId('settings-linked-clock')).toBeChecked();
    await shot(m2.page, 'settings', 'settings-diff');
    await m2.ctx.close();

    // Time Clock(매장 2 태블릿) — 근무표는 매장 3 인 사람: 지각 사유 없이 바로 출근 · 안내 한 줄 · 돈 글자 0
    const tab = await open(s.t2, { width: 1024, height: 768 });
    await tab.page.goto('/restaurant/2/time-clock');
    for (const d of '7471') await tab.page.getByRole('button', { name: d, exact: true }).click();
    await expect(tab.page.getByTestId('diff-now')).toBeVisible();
    await expect(tab.page.getByTestId('clock-late')).toHaveCount(0);
    await expect(tab.page.getByTestId('clock-action')).toBeEnabled();
    expect(await tab.page.locator('body').innerText()).not.toMatch(/RM\s?\d/);
    await shot(tab.page, 'timeclock');
    await tab.page.getByTestId('clock-action').click();
    await expect(tab.page.getByText(/clocked in at/)).toBeVisible();
    await tab.ctx.close();
    // 찍은 뒤 Today: 중립 카드에서 빠지고 «Working now» 에 배지
    const after = await open(s.t2, { width: 1440, height: 900 });
    await after.page.goto('/restaurant/2/attendance?tab=today');
    await expect(after.page.getByTestId(`today-not-counted-${s.flex}`)).toBeVisible();
    await expect(after.page.getByTestId(`today-not-counted-${s.away}`)).toHaveCount(0);
    await expect(after.page.getByTestId(`today-late-${s.away}`)).toHaveCount(0);
    await expect(after.page.locator('[data-testid^="diff-badge-"]').first()).toBeVisible();
    await shot(after.page, 'today-after', `today-not-counted-${s.flex}`);
    await after.ctx.close();
    expect(errors, errors.join('\n')).toEqual([]);
  } finally { wipe(); }
});
