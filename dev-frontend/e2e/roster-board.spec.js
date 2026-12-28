// @ts-check
/**
 * 근무표 보드 — 실브라우저 (설계 .claude/fable-design-20261129-roster-board.md §6-4 11–16)
 * 데모 38: 관리자 Mei(2561)가 화면을 열고, 시험 직원 Sara(test roster)는 scripts/seed-roster-board-demo.js 가 먼저 맞춤(주간 Open/Close · 매장 규칙).
 * 근무지원은 데모 2↔3. 쓰기: Sara 의 오늘 «이 날만» 줄 하나(Rest) — 시작 때 떠 두고 끝에 되돌림.
 * 캡처: SHOTS 폴더가 있으면 Week·Timeline × 1280/820/390 + 인쇄 PDF 를 남긴다(Fable 화면 점검용).
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const SHOTS = process.env.ROSTER_SHOTS || '';
const MEI = 2561;
// 확인용 데이터를 먼저 맞춘다(다른 시험의 정리가 바꿔 놓았어도 같은 출발점) — 출력의 SARA_ID=<id>
const seedSara = () => {
  const out = execFileSync('node', ['scripts/seed-roster-board-demo.js'], { encoding: 'utf8', cwd: '/var/www/dev-backend' });
  const id = Number((/SARA_ID=(\d+)/.exec(out) || [])[1]);
  if (!id) throw new Error(`seed-roster-board-demo gave no id: ${out.slice(-300)}`);
  return id;
};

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

async function pageAs(browser, token, role, vp, errors) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5)); }, [token, role]);
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(`${role}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`${role} pageerror: ${e.message}`));
  return { ctx, page };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// 앱이 자기 틀 안에서 스크롤해서 fullPage 로는 위만 찍힌다 → 찍을 때만 창을 길게 했다가 되돌림
const shot = async (page, name) => {
  if (!SHOTS) return;
  const vp = page.viewportSize();
  await page.setViewportSize({ width: vp.width, height: 3200 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.setViewportSize(vp);
};

test('근무표 보드 — 칩·주간 시간 · Timeline 막대·식사·누르면 고치기 · 규칙 창 · 인쇄 2쪽 · 390/820/1280 넘침 0 · 근무지원 · 직원 일정', async ({ browser, baseURL }) => {
  test.setTimeout(300000);
  assertDevBaseURL(baseURL);
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const SARA = seedSara();
  const before = sql(`SELECT * FROM staff_shift_overrides WHERE user_id = ${SARA} AND date = '${today}'`);
  const pauseOthers = (on) => sql(`UPDATE users SET is_active = ${on ? 0 : 1} WHERE restaurant_id = 38 AND is_test = 1 AND username LIKE 'r38:chk-diff-%'`); // 인쇄 1쪽은 인원이 늘면 규칙이 밀림 → 도는 동안만 뺌
  const restore = () => {
    sql(`DELETE FROM staff_shift_overrides WHERE user_id = ${SARA} AND date = '${today}'`);
    for (const r of before) sql(`INSERT INTO staff_shift_overrides (restaurant_id,user_id,date,is_off,segments,note,created_by,work_restaurant_id,created_at,updated_at) VALUES (${r.restaurant_id},${r.user_id},'${today}',${r.is_off ? 1 : 0},${r.segments ? `'${r.segments}'` : 'NULL'},${r.note ? `'${r.note}'` : 'NULL'},${r.created_by || 'NULL'},${r.work_restaurant_id || 'NULL'},NOW(),NOW())`);
  };
  // 기대값은 이번 주 달력에서 — Sara: 월 Off · 일 Close · 나머지 Open(하루 10 h · 식사 포함 11 h), 매장 휴일은 빠짐
  const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const monday = addDays(today, -((dow(today) + 6) % 7));
  const offDays = new Set(sql(`SELECT DATE_FORMAT(date, '%Y-%m-%d') d FROM store_holidays WHERE restaurant_id = 38`).map(h => h.d));
  const works = (d) => dow(d) !== 1 && !offDays.has(d);
  const workDays = [0, 1, 2, 3, 4, 5, 6].map(n => addDays(monday, n)).filter(works).length;
  const errors = [];
  const mei = tokenFor(MEI);
  try {
    pauseOthers(true);
    // 11. Week: Mei 칩 «Open» · 주간 시간 60 h work / 66 h incl. meals · 6 days · 규칙 카드
    for (const w of [1280, 820, 390]) {
      const { ctx, page } = await pageAs(browser, mei, 'Restaurant Admin', { width: w, height: 900 }, errors);
      await page.goto('/restaurant/38/attendance?tab=schedule');
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId('roster-rules')).toBeVisible();
      if (w > 1024) {
        await expect(page.getByTestId(`sched-week-${SARA}`)).toContainText(`${workDays * 10} h work`);
        await expect(page.getByTestId(`sched-week-${SARA}`)).toContainText(`${workDays * 11} h incl. meals`);
      } else {
        await expect(page.getByText(`${workDays * 10} h work`).filter({ visible: true }).first()).toBeVisible();
      }
      expect(await overflow(page), `week overflow @${w}`).toBeLessThanOrEqual(1);
      if (w === 390) {
        // 점검 M1: «‹» 와 «›» 가 같은 줄
        await expect.poll(async () => {
          const pb = await page.getByTestId('roster-prev').boundingBox(); const nb = await page.getByTestId('roster-next').boundingBox();
          return pb && nb ? Math.abs(pb.y - nb.y) : 999;
        }, { message: 'prev/next same line', timeout: 5000 }).toBeLessThanOrEqual(4);
        for (const id of ['roster-view-week', 'roster-view-timeline', 'roster-rules-open', 'roster-print']) {
          const b = await page.getByTestId(id).boundingBox();
          expect(b && b.height, `${id} height`).toBeGreaterThanOrEqual(44);
        }
      }
      await shot(page, `week-${w}`);
      // 12. Timeline
      await page.getByTestId('roster-view-timeline').click();
      await expect(page.getByTestId('roster-timeline')).toBeVisible();
      expect(await overflow(page), `timeline overflow @${w}`).toBeLessThanOrEqual(1);
      await shot(page, `timeline-${w}`);
      if (w === 1280) {
        // 규칙 창 — 저장된 Open/Close 두 줄
        await page.getByTestId('roster-rules-open').click();
        await expect(page.getByTestId('rules-shift-1')).toBeVisible();
        expect(await overflow(page)).toBeLessThanOrEqual(1);
        await page.getByRole('button', { name: 'Cancel' }).click();
        // 오늘 Sara 막대(일요일 Close · 그 밖 Open) · 식사 칸 · 누르면 «이 날만» → Rest → 막대 사라지고 «Off: Mei»
        if (works(today)) {
        const bar = page.getByTestId(`tl-bar-${SARA}-${today}-0`);
        await expect(bar).toBeVisible();
        await expect(bar).toContainText(dow(today) === 0 ? 'Close' : 'Open');
        await expect(page.getByTestId(`tl-day-${today}`).locator('[title^="Meal 40 min"]').first()).toBeVisible();
        await bar.click();
        await page.getByTestId('day-off').check();
        await page.getByTestId('day-save').click();
        await expect(page.getByTestId(`tl-bar-${SARA}-${today}-0`)).toHaveCount(0);
        await expect(page.getByTestId(`tl-day-${today}`)).toContainText('Off:');
        restore();
        }
      }
      if (w === 390) {
        await page.getByTestId('roster-rules-open').click();
        await expect(page.getByTestId('rules-shift-0')).toBeVisible();
        expect(await overflow(page), 'rules modal overflow @390').toBeLessThanOrEqual(1);
        await page.getByRole('button', { name: 'Cancel' }).click();
      }
      await ctx.close();
    }

    // 13. 인쇄 — 콘솔 오류 0 · A4 가로 PDF 2쪽 · 사이드바 글자 없음
    {
      const { ctx, page } = await pageAs(browser, mei, 'Restaurant Admin', { width: 1280, height: 900 }, errors);
      await page.goto('/restaurant/38/attendance/roster-print');
      await expect(page.getByTestId('roster-print')).toBeVisible();
      await expect(page.getByTestId('roster-timeline')).toBeVisible();
      await page.emulateMedia({ media: 'print' });
      const pdf = await page.pdf({ format: 'A4', landscape: true, printBackground: true });
      // 1쪽 = 주 표 + 주간 시간 + 규칙(넘치지 않음) · 2쪽부터 시간 막대(하루 인원이 많으면 여러 쪽)
      const pdfPath = `${SHOTS || require('os').tmpdir()}/roster-print.pdf`;
      fs.writeFileSync(pdfPath, pdf);
      const pageText = (n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-layout', pdfPath, '-'], { encoding: 'utf8' });
      const p1 = pageText(1); const p2 = pageText(2);
      expect(p1, 'page 1 week table').toContain('Week at a glance');
      expect(p1, 'page 1 rules').toContain('Store notes');
      expect(p2, 'page 2 starts timeline').not.toContain('Week at a glance');
      expect(p2, 'page 2 timeline').toMatch(/Mon \d+ \w+/);
      // 점검 M2·M5·M7: 식사 «Every shift» 줄 없음 · 2쪽 머리에 주 범위 · 주 내내 미정인 직원은 표 칸에 없고 한 줄로
      const all = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
      expect(all, 'no Every shift').not.toContain('Every shift');
      expect(p2, 'page 2 week range').toMatch(/Mon \d+ \w+ – Sun \d+ \w+ \d{4}/);
      expect(p1, 'unset staff line').toContain('Hours not set this week');
      const head = p1.split('\n').find(l => /^\s*DAY\s/.test(l)) || '';
      expect(head, 'table head without all-week-unset staff').not.toMatch(/HAN LUA/);
      expect(await page.locator('nav, aside').count()).toBe(0);
      await ctx.close();
    }

    // 15. 근무지원 — 매장 2 Timeline «At Sunset Cafe» · 매장 3 Timeline 점선 막대 from FOODCOURT CENTRAL
    {
      const a = sql(`SELECT id FROM users WHERE username = 'r2:chk-sup-a'`)[0].id;
      const has = sql(`SELECT COUNT(*) n FROM staff_shift_overrides WHERE user_id = ${a} AND date = '${today}' AND work_restaurant_id = 3`)[0].n;
      if (Number(has)) {
        const m2 = sql(`SELECT id FROM users WHERE username = 'r2:chk-sup-m'`)[0].id;
        const m3 = sql(`SELECT id FROM users WHERE username = 'r3:chk-sup-m'`)[0].id;
        const p2 = await pageAs(browser, tokenFor(m2), 'Restaurant Admin', { width: 1280, height: 900 }, errors);
        await p2.page.goto('/restaurant/2/attendance?tab=schedule&view=timeline');
        await expect(p2.page.getByTestId(`tl-day-${today}`)).toContainText('At Sunset Cafe');
        await p2.ctx.close();
        const p3 = await pageAs(browser, tokenFor(m3), 'Restaurant Admin', { width: 1280, height: 900 }, errors);
        await p3.page.goto('/restaurant/3/attendance?tab=schedule&view=timeline');
        await expect(p3.page.getByTestId(`tl-bar-in${a}-${today}-0`)).toContainText('from FOODCOURT CENTRAL');
        await p3.ctx.close();
      }
    }

    // 16. 직원 일정 — My schedule 에 «Open» · 식사 한 줄
    {
      const { ctx, page } = await pageAs(browser, tokenFor(SARA), 'Staff', { width: 390, height: 844 }, errors);
      await page.goto('/restaurant/38/my-attendance');
      await expect(page.getByTestId('my-schedule')).toContainText('Open');
      await expect(page.getByTestId('my-meals')).toContainText('40 min');
      expect(await overflow(page)).toBeLessThanOrEqual(1);
      await ctx.close();
    }
    expect(errors, errors.join('\n')).toEqual([]);
  } finally { restore(); pauseOthers(false); }
});
