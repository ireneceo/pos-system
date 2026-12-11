// @ts-check
/**
 * 급여 — 실브라우저 (설계 .claude/fable-design-20261205-payroll.md §4·§7 · Fable 게이트 재판정 자료)
 * 데모 매장 38 급여 시험 직원만(seed-payroll-demo): Mei (RA 2561) · Nora (payroll test, 월급 2,200 + 1%) · Ravi (payroll test, 시급 12 · 인센티브 0%).
 * 쓰기: 2026-11 을 사유와 함께 다시 열었다가(직원 확인 카드를 보려고) 같은 발행일로 다시 마감한다 — 지급 기록은 그대로 남는다.
 * 보는 것: 관리자 급여 탭(1280·768·390 · 가로 넘침 0) · 한 사람 창 · 열린 달(12월) «확인할 것» · 급여 설정 · 명세서(한 줄 요약 · 인쇄 매체에 배너 없음)
 *          · 직원 지난 달 확인 카드 · 마감 뒤 확인 409 · 내 급여명세서 · 0% 직원 명세서에 매출 없음 · Time Clock 에 돈 0.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { apiBase, authHeaders, assertDevBaseURL } = require('./fixtures/demo-guard');

const R = 38;
const MEI = 2561;
const NORA = 12217;
const RAVI = 12218;
const MONTH = '2026-11';
const TOTAL = '6,556.64'; // Nora 2,341.87 + Ravi 2,484.00 + Sara 1,730.77
const SHOT = '/home/irene/.claude/jobs/2229c224/tmp';

const tokenFor = (id) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();

async function pageAs(browser, token, role, vp, errors) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); }, [token, role]);
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(`${role}@${vp.width}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`${role}@${vp.width} pageerror: ${e.message}`));
  return { ctx, page };
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const shot = (page, name) => page.screenshot({ path: `${SHOT}/shot-${name}.png` }).catch(() => {});
const eshot = (loc, name) => loc.screenshot({ path: `${SHOT}/shot-${name}.png` }).catch(() => {});

test.describe.configure({ mode: 'serial' });

test('급여 — 관리자 3폭 · 한 사람 창 · 열린 달 · 설정 · 명세서 · 직원 확인·명세서 · Time Clock 돈 0', async ({ browser, request, baseURL }) => {
  test.setTimeout(300000);
  assertDevBaseURL(baseURL);
  const api = apiBase(baseURL);
  const P = `${api}/restaurants/${R}/payroll`;
  const mei = tokenFor(MEI);
  const nora = tokenFor(NORA);
  const ravi = tokenFor(RAVI);
  const errors = [];

  for (const vp of [{ width: 1280, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    const { ctx, page } = await pageAs(browser, mei, 'Restaurant Admin', vp, errors);
    await page.goto(`${baseURL}/restaurant/${R}/attendance?tab=payroll&month=${MONTH}`);
    await expect(page.getByTestId('payroll-month')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('payroll-total')).toContainText(TOTAL);
    await expect(page.getByTestId('tab-payroll')).toBeVisible();
    await expect(page.getByText('How attendance works')).toHaveCount(0); // 급여 탭에선 안내 접힘
    await shot(page, `tab-${vp.width}`);
    await eshot(page.getByTestId('payroll-table'), `table-${vp.width}`);
    if (vp.width > 1024) await page.getByTestId(`payroll-row-${NORA}`).click();
    else await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(page.getByTestId('payroll-line')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('payroll-line-net')).toContainText('2,341.87');
    await expect(page.getByTestId('payroll-payments')).toContainText('2,341.87');
    await shot(page, `line-${vp.width}`);
    await page.getByTestId('payroll-payments').scrollIntoViewIfNeeded();
    await shot(page, `line-bottom-${vp.width}`);
    await page.getByRole('button', { name: 'Close', exact: true }).last().click();
    expect(await overflowX(page), `가로 넘침 @${vp.width}`).toBeLessThanOrEqual(1);
    if (vp.width === 1280) {
      // 열린 달(12월) — «확인할 것» 빨강/노랑
      await page.goto(`${baseURL}/restaurant/${R}/attendance?tab=payroll&month=2026-12`);
      await expect(page.getByTestId('payroll-issues')).toBeVisible({ timeout: 30000 });
      await expect(page.getByTestId('payroll-issues')).toContainText('Must fix');
      await eshot(page.getByTestId('payroll-issues'), 'issues-open-1280');
      await shot(page, 'tab-open-1280');
      // 급여 설정
      await page.getByRole('button', { name: 'Pay setup' }).first().click();
      await expect(page.getByTestId('payroll-rules')).toBeVisible({ timeout: 15000 });
      await page.getByTestId(`pay-setup-${NORA}`).click();
      await expect(page.getByTestId('pay-type-monthly')).toBeVisible();
      await shot(page, 'setup-modal');
      await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
      // 명세서 — 한 줄 요약 · 12개월 표 · 인쇄 매체에서 배너 없음
      await page.goto(`${baseURL}/restaurant/${R}/attendance/payslip-print?month=${MONTH}&user=${NORA}`);
      await expect(page.getByTestId('payslip')).toBeVisible({ timeout: 20000 });
      await expect(page.getByTestId('payslip-summary')).toContainText('14,187.01');
      await expect(page.getByTestId('payslip')).toContainText('2,341.87');
      await expect(page.getByTestId('payslip')).not.toContainText('DRAFT');
      await expect(page.getByText('12 months')).toBeVisible();
      await shot(page, 'payslip-admin');
      await page.emulateMedia({ media: 'print' });
      await page.screenshot({ path: `${SHOT}/shot-payslip-print-media.png`, fullPage: true });
      const visibleOutside = await page.evaluate(() => {
        const root = document.querySelector("[data-testid='payslip-print']");
        return [...document.body.querySelectorAll('*')].filter(el => !root.contains(el) && !el.contains(root)
          && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0 && (el.textContent || '').trim()).map(el => el.tagName + ':' + (el.textContent || '').trim().slice(0, 30)).slice(0, 5);
      });
      expect(visibleOutside, `인쇄 때 명세서 밖에 보이는 것: ${visibleOutside.join(' | ')}`).toEqual([]);
      await page.emulateMedia({ media: 'screen' });
    }
    await ctx.close();
  }

  // 직원 지난 달 확인 — 11월을 사유와 함께 다시 열고(카드가 보이게) 확인 → 관리자 표에 표시 → 다시 마감
  const reopen = await request.post(`${P}/months/${MONTH}/reopen`, { headers: authHeaders(mei), data: { reason: '[e2e] show staff confirm card' } });
  expect(reopen.status()).toBe(200);
  try {
    const { ctx, page } = await pageAs(browser, ravi, 'Staff', { width: 390, height: 844 }, errors);
    await page.goto(`${baseURL}/restaurant/${R}/my-attendance`);
    await expect(page.getByTestId('my-month-confirm')).toBeVisible({ timeout: 30000 });
    await page.getByTestId('my-month-confirm').scrollIntoViewIfNeeded();
    await shot(page, 'my-confirm-390');
    await page.getByTestId('my-confirm-issue').click();
    await page.getByTestId('my-confirm-note').fill('Forgot to clock out on 27 Nov, left at 22:00');
    await page.getByTestId('my-confirm-send').click();
    await expect(page.getByTestId('my-month-confirm')).toContainText('Sent to your manager');
    await shot(page, 'my-confirm-sent-390');
    await ctx.close();
    const view = await (await request.get(`${P}/months/${MONTH}`, { headers: authHeaders(mei) })).json();
    expect(view.data.people.find(p => p.user_id === RAVI).staff_confirm).toBe('issue');
    expect(view.data.issues.some(i => i.code === 'STAFF_SAYS_WRONG' && i.user_id === RAVI)).toBe(true);
  } finally {
    const fin = await request.post(`${P}/months/${MONTH}/finalize`, { headers: authHeaders(mei), data: { issue_date: '2026-12-05', ack: true } });
    expect(fin.status()).toBe(200);
  }
  const late = await request.post(`${P}/me/confirm`, { headers: authHeaders(ravi), data: { month: MONTH, result: 'ok' } });
  expect(late.status()).toBe(409); // 마감한 달은 확인을 못 바꿈

  // 직원(폰) — 내 급여명세서 · 0% 직원은 매출 칸 없음
  {
    const { ctx, page } = await pageAs(browser, nora, 'Staff', { width: 390, height: 844 }, errors);
    await page.goto(`${baseURL}/restaurant/${R}/my-attendance`);
    await expect(page.getByTestId('my-payslips')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('my-payslips')).toContainText('2,341.87');
    expect(await overflowX(page), '가로 넘침 my-attendance@390').toBeLessThanOrEqual(1);
    await page.getByTestId('my-payslips').scrollIntoViewIfNeeded();
    await shot(page, 'my-payslips-390');
    await page.goto(`${baseURL}/restaurant/${R}/my-attendance/payslip?month=${MONTH}`);
    await expect(page.getByTestId('payslip')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('payslip')).toContainText('2,341.87');
    await shot(page, 'payslip-staff-390');
    await page.goto(`${baseURL}/restaurant/${R}/attendance/payslip-print?month=${MONTH}&user=${NORA}`);
    await page.waitForTimeout(3000);
    await expect(page.getByTestId('payslip')).toHaveCount(0); // 직원은 관리자 인쇄 화면 못 엶
    await ctx.close();
  }
  {
    const r = await (await request.get(`${P}/me/payslips/${MONTH}`, { headers: authHeaders(ravi) })).json();
    expect(r.data.payslips[0].summary.sales).toBeNull();
    expect(r.data.payslips[0].summary.total_sales).toBeNull();
  }

  // 공용 태블릿 Time Clock — 돈이 보이면 안 됨
  {
    const { ctx, page } = await pageAs(browser, mei, 'Restaurant Admin', { width: 768, height: 1024 }, errors);
    await page.goto(`${baseURL}/restaurant/${R}/time-clock`);
    await page.waitForTimeout(4000);
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/RM\s?\d/);
    expect(text).not.toMatch(/payslip|salary/i);
    await ctx.close();
  }

  expect(errors, errors.join('\n')).toEqual([]);
});
