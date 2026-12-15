// @ts-check
/**
 * 직원 좌측 메뉴 정리 · «할 일» 메뉴 처음부터 (2026-12-15 작업방 75cdb2f5)
 *  - Irene «Clock in 메뉴가 레스토랑관리자에게 보이고 스탭들에게 안보여 … 스탭 메뉴 좀 재정리해줘»
 *  - Irene «투두메뉴가 없다가 갑자기 나와. 다른 메뉴처럼 처음부터 나와야지»
 * 데모 매장 38 시험 계정만 · 읽기만(쓰기 없음).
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

async function pageAs(browser, token, role, { slowTodos = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en'); }, [token, role]);
  // 할 일 숫자가 늦게 오는 상황 흉내 — 그 사이에도 메뉴가 있어야 한다
  if (slowTodos) await ctx.route('**/api/todos/count', async (route) => { await new Promise(r => setTimeout(r, 8000)); await route.continue(); });
  const page = await ctx.newPage();
  return { ctx, page };
}

const sidebarText = async (page) => (await page.locator('nav, aside').allInnerTexts()).join('\n');

test('직원: 맨 위 Clock In / Out · 빈 Team & Marketing 없음 · Reports 는 권한 있을 때만', async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  assertDevBaseURL(baseURL);
  // 주방 직원(access_kitchen 만 · reports 권한 없음)
  const kitchen = await pageAs(browser, tokenFor(idOf('r38:chk-att-b')), 'Staff');
  await kitchen.page.goto('/restaurant/38/my-attendance');
  await expect(kitchen.page.getByText('Clock In / Out').first()).toBeVisible({ timeout: 30000 });
  let txt = await sidebarText(kitchen.page);
  expect(txt).not.toContain('Team & Marketing');
  expect(txt).not.toContain('Reports');
  expect(txt).not.toContain('Time Clock');   // 공용 태블릿 화면은 POS 권한자만(서버 pos_pin 과 같음)
  await kitchen.page.getByText('Clock In / Out').first().click();
  await expect(kitchen.page).toHaveURL(/\/restaurant\/38\/my-attendance/);
  await kitchen.ctx.close();

  // reports 권한 있는 직원
  const rep = await pageAs(browser, tokenFor(idOf('r38:Lua')), 'Staff');
  await rep.page.goto('/restaurant/38/my-attendance');
  await expect(rep.page.getByText('Clock In / Out').first()).toBeVisible({ timeout: 30000 });
  txt = await sidebarText(rep.page);
  expect(txt).toContain('Reports');
  await rep.ctx.close();
});

test('관리자: Clock In / Out 칸 없음(Time Clock 그대로) · To-Do 는 숫자 오기 전에도 보임', async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  assertDevBaseURL(baseURL);
  const ra = await pageAs(browser, tokenFor(idOf('demo-restaurant')), 'Restaurant Admin', { slowTodos: true });
  await ra.page.goto('/restaurant/38/dashboard');
  await expect(ra.page.getByText('Time Clock').first()).toBeVisible({ timeout: 30000 });
  // /api/todos/count 가 8초 늦게 오는 동안에도 To-Do 가 이미 있다
  await expect(ra.page.getByText('To-Do').first()).toBeVisible({ timeout: 4000 });
  const txt = await sidebarText(ra.page);
  expect(txt).not.toContain('Clock In / Out');
  await ra.ctx.close();
});
