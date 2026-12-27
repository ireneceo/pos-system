// @ts-check
/**
 * 학습 미션 · 여러 매장 주인 (docs/STORE_TASKS_DESIGN.md §17). 데모 매장 38 · 데모 주인(매장 2·3)에서만. 시험 줄 «[Check]» 는 끝나면 지운다.
 * 출근 화면은 찍기 응답만 흉내 낸다(출퇴근 기록을 만들지 않게) — PIN 확인·오늘 요약·미션 확인은 실제 서버.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const db = (code) => execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
  const M = require('/var/www/dev-backend/models'); const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken'); const S = (u) => jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' });
  const out = await (async () => { ${code} })(); process.stdout.write('@@' + JSON.stringify(out ?? null)); process.exit(0); })().catch(e => { process.stderr.write(e.stack); process.exit(1); })`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
const MARK = `[Check] e2e ${Date.now()}`;
let who; let owned = [];

test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  who = JSON.parse(db(`
    const by = (w) => M.User.findOne({ where: w });
    const ra = await by({ email: 'demo-restaurant@purplehere.com' }); const a = await by({ username: 'r38:chk-att-a' }); const ow = await by({ email: 'demo-owner@purplehere.com' });
    const m = await M.WorkManual.create({ title: ${JSON.stringify(`${MARK} manual`)}, content: Array.from({ length: 30 }, (_, i) => 'Step ' + (i + 1) + ': keep the fryer clean and dry').join('\\n'), author_id: ra.id, author_name: 'Check', author_role: 'Restaurant Admin', restaurant_id: 38 });
    return { ra: S(ra), staff: S(a), owner: S(ow), a: { id: a.id, name: a.full_name, pin: a.pin_code }, manual: m.id };`));
});
test.afterAll(() => {
  db(`const { Op } = require('sequelize'); const like = { [Op.like]: ${JSON.stringify(`${MARK}%`)} };
    const t = await M.StoreTask.findAll({ where: { title: like } }); await M.StoreTaskCheck.destroy({ where: { task_id: t.map(x => x.id) } }); await M.StoreTask.destroy({ where: { title: like } });
    const p = await M.StoreDayPlan.findAll({ where: { name: like } }); await M.StoreDayPlanRow.destroy({ where: { plan_id: p.map(x => x.id) } }); await M.StoreDayPlan.destroy({ where: { name: like } }); await M.WorkManual.destroy({ where: { title: like } });`);
});

// 화면을 옮기는 순간 브라우저가 끊은 인쇄 폴러 요청(net::ERR_ABORTED · 녹화로 확인) — 이 문구만 오류로 세지 않는다
const CUT = /^\[poll\] cycle error: TypeError: Failed to fetch/;
async function login(page, token, role, lng = 'en') {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !CUT.test(m.text()) && !/fonts|status of (400|409|404)|net::/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(([t, r, l]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', l); localStorage.setItem('cd.autoOpen', '0'); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, [token, role, lng]);
  return errors;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
/** 화면 밖으로 나간 것 · 옆으로 밀리는 폭 */
const spill = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const typePin = async (page, pin) => { for (const d of pin) await page.getByTestId('mission-reader').getByRole('button', { name: d, exact: true }).click(); };

test('관리자가 매뉴얼을 붙여 만들고 → 직원이 PIN 으로 읽고 확인 → 현황에서 안 읽은 사람에서 빠짐 → 닫기', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors = await login(page, who.ra, 'Restaurant Admin');
  await page.goto('/restaurant/38/todos?tab=tasks', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'New task' }).click({ timeout: 40000 });
  await page.locator('#task-title').fill(`${MARK} read fryer rules`);
  await page.locator('#task-who').selectOption('each');
  await page.locator('#task-manual').selectOption(String(who.manual));
  await shot(page, 'form');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const row = page.locator('[data-testid^="task-"]', { hasText: `${MARK} read fryer rules` });
  await expect(row).toContainText(/Everyone 0\/\d+/);
  await shot(page, 'tasks');
  await page.goto('/restaurant/38/todos?tab=board', { waitUntil: 'domcontentloaded' });
  const missions = page.getByTestId('board-missions');
  await expect(missions).toContainText(who.a.name, { timeout: 40000 });
  await shot(page, 'board-before');

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); const phone = await ctx.newPage();
  const staffErrors = await login(phone, who.staff, 'Staff');
  await phone.goto(new URL('/restaurant/38/todos?tab=today', page.url()).href, { waitUntil: 'domcontentloaded' });
  const mine = phone.locator('[data-testid^="task-"]', { hasText: `${MARK} read fryer rules` });
  await expect(mine).toBeVisible({ timeout: 40000 });
  await expect(mine.getByRole('button', { name: /Close|Mark done|Edit/ })).toHaveCount(0);
  expect(await spill(phone)).toBeLessThanOrEqual(0);
  await mine.getByRole('button', { name: 'Read & confirm' }).click();
  await expect(phone.getByTestId('mission-reader')).toContainText('Step 30'); await shot(phone, 'reader-phone');
  await phone.getByTestId('mission-read').click();
  await typePin(phone, who.a.pin === '0001' ? '0002' : '0001');
  await expect(phone.getByTestId('mission-reader')).toContainText('PIN not recognised');
  await typePin(phone, who.a.pin);
  await expect(phone.getByTestId('mission-done')).toContainText(who.a.name); await shot(phone, 'reader-done-phone');
  await phone.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(mine).toContainText(/Everyone 1\/\d+/);
  expect(staffErrors).toEqual([]); await ctx.close();

  await page.reload({ waitUntil: 'domcontentloaded' });
  const line = missions.locator('div', { has: page.locator('[data-testid^="task-"]', { hasText: `${MARK} read fryer rules` }) }).last();
  await expect(line).toContainText('Not read yet', { timeout: 40000 }); await expect(line).not.toContainText(who.a.name);
  await line.getByRole('button', { name: 'Who read it' }).click();
  await expect(page.getByTestId('mission-people')).toContainText(who.a.name); await shot(page, 'people');
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await line.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(line).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('출근 화면 — 찍은 사람이 PIN 을 다시 안 치고 읽고 확인', async ({ page, request, baseURL }) => {
  test.setTimeout(90000);
  const r = await request.post(`${baseURL}/api/restaurants/38/tasks`, { headers: { Authorization: `Bearer ${who.ra}` }, data: { title: `${MARK} clock mission`, note: 'Wash hands first', audience: 'each' } }); expect(r.status()).toBe(201);
  const { id } = (await r.json()).data;
  const errors = await login(page, who.ra, 'Restaurant Admin');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.route('**/attendance/clock', (route) => route.fulfill({ json: { success: true, data: { record: { id: 1, clock_in_at: new Date().toISOString(), clock_out_at: new Date().toISOString(), minutes: 1 } } } }));
  await page.goto('/restaurant/38/time-clock', { waitUntil: 'domcontentloaded' });
  for (const d of who.a.pin) await page.getByRole('button', { name: d, exact: true }).click({ timeout: 40000 });
  // 앞 시험이 남긴 열린 기록이 있으면 단추가 «오늘 출근» 이다
  await page.route('**/tasks/clock-view', async (route) => { const res = await route.fetch(); expect(res.status()).toBe(200); await route.fulfill({ response: res }); });
  await page.locator('[data-testid="clock-action"], [data-testid="clock-in-today"]').first().waitFor();
  const late = page.getByTestId('clock-late'); if (await late.count()) await late.getByRole('button').first().click();
  await page.locator('[data-testid="clock-action"], [data-testid="clock-in-today"]').first().click();
  await page.getByTestId(`clock-mission-${id}`).click(); await shot(page, 'clock-reader');
  await expect(page.getByTestId('mission-reader')).toContainText('Wash hands first');
  await page.getByTestId('mission-read').click();
  await expect(page.getByTestId('mission-reader')).toHaveCount(0);
  await expect(page.getByText(`${who.a.name}, confirmed`)).toBeVisible();
  await expect(page.getByTestId(`clock-mission-${id}`)).toHaveCount(0);
  const w = await (await request.get(`${baseURL}/api/restaurants/38/tasks/${id}/checks`, { headers: { Authorization: `Bearer ${who.ra}` } })).json();
  expect(w.data.read.map((x) => x.id)).toContain(who.a.id);
  expect(errors).toEqual([]);
});

test('POS 서랍 — 미션은 «읽고 확인» 만(끝내기 없음)', async ({ page }) => {
  test.setTimeout(90000);
  const errors = await login(page, who.ra, 'Restaurant Admin');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/restaurant/38/pos-terminal', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('pos-task-button').or(page.getByTestId('pos-task-strip').getByRole('button').first()).first().click({ timeout: 40000 });
  const row = page.getByTestId('pos-task-drawer').locator('[data-testid^="task-"]', { hasText: `${MARK} clock mission` });
  await expect(row.getByRole('button')).toHaveText(['Read & confirm']);
  await row.getByRole('button').click(); await page.getByTestId('mission-read').click(); await shot(page, 'pos-pin');
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);   // PIN 전에는 «끝» 이 없다
  await typePin(page, '000');
  const top = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid="mission-reader"] button')].pop().getBoundingClientRect(); return !!document.elementFromPoint(b.left + 5, b.top + 5)?.closest('[data-testid="mission-reader"]'); });
  expect(top, 'PIN 판이 서랍 위').toBe(true);
  expect(errors).toEqual([]);
});

test('주인 — 매장별 한 줄 · 여러 매장에 보내기 · 일정표 복사 · 매장 열기', async ({ page, request, baseURL }) => {
  test.setTimeout(120000);
  const auth = { Authorization: `Bearer ${who.owner}` };
  owned = (await (await request.get(`${baseURL}/api/todos/stores`, { headers: auth })).json()).data; expect(owned.length).toBeGreaterThan(1);
  const plan = await request.post(`${baseURL}/api/restaurants/${owned[0].id}/tasks/plans`, { headers: auth, data: { name: `${MARK} plan`, weekdays: [0], valid_from: '2099-01-01', is_active: false, rows: [{ row_type: 'task', who: 'team', start_time: '09:00', title: 'Open up' }] } }); expect(plan.status()).toBe(201);
  const errors = await login(page, who.owner, 'Restaurant Owner');
  await page.goto('/pos/owner/todos', { waitUntil: 'domcontentloaded' });
  const box = page.getByTestId('owner-stores');
  await expect(box.locator('[data-testid^="owner-store-"]')).toHaveCount(owned.length, { timeout: 40000 });
  await box.getByRole('button', { name: 'Send to stores' }).click();
  await page.locator('#task-title').fill(`${MARK} all stores`); await page.locator('#task-who').selectOption('each');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Choose at least one store.')).toBeVisible();
  await page.getByText('All stores', { exact: true }).click(); await shot(page, 'owner-send');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(box.getByText('Sent.')).toBeVisible(); await shot(page, 'owner');
  for (const s of owned) { const l = (await (await request.get(`${baseURL}/api/restaurants/${s.id}/tasks`, { headers: auth })).json()).data; expect(l.filter((x) => x.title === `${MARK} all stores`)).toHaveLength(1); }
  await box.getByRole('button', { name: 'Copy a schedule' }).click();
  await page.locator('#copy-from').selectOption(String(owned[0].id));
  await page.locator('#copy-plan').selectOption({ label: `${MARK} plan (2099-01-01) · Off` });
  await page.getByText('Copy to', { exact: false }).count(); await page.getByRole('group', { name: 'To' }).getByText(owned[1].name).click(); await shot(page, 'owner-copy');
  await page.getByTestId('owner-copy-go').click();
  await expect(page.getByTestId('owner-copy-result')).toContainText(owned[1].name);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); expect(await spill(page)).toBeLessThanOrEqual(0); await shot(page, 'owner-phone');
  await box.getByTestId(`owner-store-${owned[1].id}`).getByRole('button', { name: 'Open' }).click();
  await expect(page.getByTestId('store-today')).toContainText(`${MARK} all stores`, { timeout: 20000 });
  await expect(page.getByRole('button', { name: 'Read & confirm' })).toHaveCount(0);   // 주인은 읽을 사람이 아니다
  expect(errors).toEqual([]);
});

// 폰에서 단추 5개가 글 칸을 한 글자 폭으로 눌렀던 것(2026-12-23 AI 테스트) — 글 칸 폭·화면 밖 단추·«⋯» 안의 일
for (const [lng, width] of [['en', 360], ['ko', 390], ['zh', 360], ['ms', 360]]) {
  test(`폰 업무 목록 — ${lng} ${width}px 글 칸이 눌리지 않고 단추가 화면 안`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 780 });
    const errors = await login(page, who.ra, 'Restaurant Admin', lng);
    await page.goto('/restaurant/38/todos?tab=tasks', { waitUntil: 'domcontentloaded' });
    const row = page.locator('[data-testid^="task-"]', { hasText: `${MARK} clock mission` });
    await expect(row).toBeVisible({ timeout: 40000 }); await row.scrollIntoViewIfNeeded(); await shot(page, `list-${lng}`);
    const bad = await page.evaluate(() => [...document.querySelectorAll('[data-testid="store-task-list"] [data-testid^="task-"]')].flatMap((r) => {
      const text = r.firstElementChild.getBoundingClientRect().width;
      const out = [...r.querySelectorAll('button')].filter((b) => { const q = b.getBoundingClientRect(); return q.right > window.innerWidth || q.left < 0 || q.height < 44; }).map((b) => b.innerText || b.ariaLabel);
      return text < 180 || out.length ? [{ id: r.dataset.testid, text, out }] : [];
    }));
    expect(bad).toEqual([]); expect(await spill(page)).toBeLessThanOrEqual(0);
    await row.locator('button[aria-haspopup="menu"]').click();
    await expect(page.getByRole('menuitem')).toHaveCount(3); await shot(page, `menu-${lng}`);
    expect(await page.getByRole('menu').innerText()).not.toMatch(/mission\.|moreActions/);
    await page.getByRole('menuitem').first().click();
    await expect(page.getByTestId('mission-people')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

for (const lng of ['ko', 'zh', 'ms']) {
  test(`글자 — ${lng} 주인 화면·현황에 번역 안 된 열쇠 없음 · 폰 넘침 0`, async ({ page, browser }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 360, height: 740 });
    await login(page, who.owner, 'Restaurant Owner', lng);
    await page.goto('/pos/owner/todos', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('owner-stores').locator('[data-testid^="owner-store-"]').first()).toBeVisible({ timeout: 40000 });
    expect(await page.getByTestId('owner-stores').innerText()).not.toMatch(/owner\.|mission\.|\{\{/); expect(await spill(page)).toBeLessThanOrEqual(0); await shot(page, `owner-${lng}`);
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } }); const p2 = await ctx.newPage(); await login(p2, who.ra, 'Restaurant Admin', lng);
    await p2.goto(new URL('/restaurant/38/todos?tab=board', page.url()).href, { waitUntil: 'domcontentloaded' });
    await expect(p2.getByTestId('board-missions')).toBeVisible({ timeout: 40000 });
    expect(await p2.getByTestId('store-board').innerText()).not.toMatch(/board\.|mission\.|who\.|\{\{/); expect(await spill(p2)).toBeLessThanOrEqual(0);
    await p2.getByTestId('board-missions').scrollIntoViewIfNeeded(); await shot(p2, `board-${lng}`); await ctx.close();
  });
}

// 빈칸·서버 실패 안내가 창 본문 맨 아래(스크롤 밖)에 떠서 «저장» 이 안 눌린 것처럼 보이던 것(2026-12-24 AI 테스트) — 글자가 아니라 위치를 잰다
const words = (lng) => require(`../public/locales/${lng}/tasks.json`);
/** 안내의 네 귀퉁이가 화면 안에 있고 다른 것에 가리지 않는가 */
async function seen(page, text, name) {
  const note = page.getByText(text, { exact: true }); await expect(note).toBeVisible(); await shot(page, name);
  const r = await note.evaluate((el) => {
    const b = el.getBoundingClientRect(); const at = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), screen: window.innerHeight, clear: [[b.left + 12, b.top + 6], [b.right - 12, b.top + 6], [b.left + 12, b.bottom - 6], [b.right - 12, b.bottom - 6]].every(([x, y]) => at(x, y)) };
  });
  expect(r.clear, `${name} ${JSON.stringify(r)}`).toBe(true);
}
const refuse = (page) => page.route(/\/api\/(restaurants\/\d+|owner)\/tasks\/?$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 400, json: { success: false, message: 'Refused by the check' } }) : route.fallback()));
const toEnd = (page) => page.locator('#task-title').evaluate((el) => { let b = el.parentElement; while (getComputedStyle(b).overflowY !== 'auto') b = b.parentElement; b.scrollTop = b.scrollHeight; });

for (const [lng, width, height] of [['en', 1280, 800], ['en', 390, 844], ['ko', 390, 844], ['zh', 360, 740], ['ms', 360, 740], ['ko', 1280, 800]]) {
  test(`업무 창 안내가 화면 안에 보임 — ${lng} ${width}px`, async ({ page, browser }) => {
    test.setTimeout(120000);
    const w = words(lng); const at = `${lng}-${width}`;
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin', lng);
    await page.goto('/restaurant/38/todos?tab=tasks', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: w.newTask }).first().click({ timeout: 40000 });
    const save = page.getByRole('button', { name: w.save, exact: true });
    await save.click(); await seen(page, w.form.needTitle, `note-team-${at}`);
    await page.locator('#task-who').selectOption('each'); await save.click(); await seen(page, w.form.needTitle, `note-each-${at}`);
    await toEnd(page); await save.click(); await seen(page, w.form.needTitle, `note-end-${at}`); await expect(page.locator('#task-title')).toBeInViewport();
    await page.locator('#task-title').fill(`${MARK} refused`); await refuse(page); await save.click(); await seen(page, 'Refused by the check', `note-server-${at}`);
    expect(errors).toEqual([]);

    const ctx = await browser.newContext({ viewport: { width, height } }); const p2 = await ctx.newPage(); const e2 = await login(p2, who.owner, 'Restaurant Owner', lng);
    await p2.goto(new URL('/pos/owner/todos', page.url()).href, { waitUntil: 'domcontentloaded' });
    await p2.getByTestId('owner-stores').getByRole('button', { name: w.owner.send }).click({ timeout: 40000 });
    const go = p2.getByRole('button', { name: w.owner.sendGo, exact: true });
    await p2.locator('#task-who').selectOption('each'); await go.click(); await seen(p2, w.form.needTitle, `note-owner-title-${at}`);
    await p2.locator('#task-title').fill(`${MARK} refused`); await toEnd(p2); await go.click(); await seen(p2, w.owner.needStore, `note-owner-store-${at}`);
    await expect(p2.getByText(w.owner.all, { exact: true })).toBeInViewport();
    await p2.getByText(w.owner.all, { exact: true }).click(); await refuse(p2); await go.click(); await seen(p2, 'Refused by the check', `note-owner-server-${at}`);
    expect(e2).toEqual([]); await ctx.close();
  });
}

test('POS 서랍 «업무 추가» — 안내가 화면 안에 보임', async ({ page }) => {
  test.setTimeout(90000);
  const errors = await login(page, who.ra, 'Restaurant Admin');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/restaurant/38/pos-terminal', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('pos-task-button').or(page.getByTestId('pos-task-strip').getByRole('button').first()).first().click({ timeout: 40000 });
  await page.getByTestId('pos-task-drawer').getByRole('button', { name: 'New task' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await seen(page, words('en').form.needTitle, 'note-pos');
  expect(errors).toEqual([]);
});

// 휴대폰 POS — «프린터 미지정» 표시가 안내를 덮고, 화면 키보드 양끝(1·q·0·p)이 화면 밖이던 것(2026-12-24 AI 테스트)
for (const [lng, width, height] of [['ko', 390, 844], ['en', 360, 740], ['ms', 320, 640], ['zh', 768, 1024]]) {
  test(`휴대폰 POS «업무 추가» — 안내·화면 키보드가 가리거나 잘리지 않음 — ${lng} ${width}px`, async ({ page }) => {
    test.setTimeout(90000);
    const w = words(lng); const at = `${lng}-${width}`;
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin', lng);
    await page.goto('/restaurant/38/pos-terminal', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('pos-task-button').or(page.getByTestId('pos-task-strip').getByRole('button').first()).first().click({ timeout: 40000 });
    await page.getByTestId('pos-task-drawer').getByRole('button', { name: w.newTask }).click();
    const pill = page.getByTestId('printer-gap-banner'); await expect(pill).toBeVisible({ timeout: 20000 });   // 표시가 없으면 이 검사는 뜻이 없다
    const save = page.getByRole('button', { name: w.save, exact: true });
    await save.click(); await seen(page, w.form.needTitle, `pos-note-top-${at}`);
    for (const k of ['1', '0', 'q', 'p', 'a', 'l', '⇧']) {
      const key = page.getByRole('button', { name: k, exact: true }); const b = await key.boundingBox();
      expect(b.x, `${k} ${JSON.stringify(b)}`).toBeGreaterThanOrEqual(0); expect(b.x + b.width, `${k} ${JSON.stringify(b)}`).toBeLessThanOrEqual(width);
      expect(await key.evaluate((el) => el.scrollWidth <= el.clientWidth), `${k} 글자가 칸 안`).toBe(true);
    }
    for (const k of ['q', 'p', '1', '0']) await page.getByRole('button', { name: k, exact: true }).click();
    await expect(page.locator('#task-title')).toHaveValue('qp10');
    await page.locator('#task-who').selectOption('each'); await refuse(page); await toEnd(page);
    await save.click(); await seen(page, 'Refused by the check', `pos-note-end-${at}`); await toEnd(page); await seen(page, 'Refused by the check', `pos-note-end2-${at}`);
    expect(errors).toEqual([]);
  });
}

// PC 매장·POS — 펼친 «프린터 미지정» 알림이 안내를 덮던 것(2026-12-27 AI 테스트). 알림은 열린 창 뒤에 있다(PrinterSetupGapBanner Z_NOTICE)
/** 알림이 떠 있는데도 대상의 어느 점도 그 알림에 덮이지 않는가 */
async function apart(page, target, name) {
  await expect(page.getByTestId('printer-gap-banner')).toBeVisible();
  expect(await target.evaluate((el) => {
    const b = el.getBoundingClientRect(); let n = 0;
    for (let i = 0; i < 20; i += 1) for (const y of [0.2, 0.5, 0.8]) if (document.elementFromPoint(b.left + b.width * (i + 0.5) / 20, b.top + b.height * y)?.closest('[data-testid="printer-gap-banner"]')) n += 1;
    return n;
  }), `${name} — 알림이 덮은 점`).toBe(0);
}
async function openForm(page, where, w) {
  await page.goto(where === 'pos' ? '/restaurant/38/pos-terminal' : '/restaurant/38/todos?tab=tasks', { waitUntil: 'domcontentloaded' });
  if (where === 'pos') {
    await page.getByTestId('pos-task-button').or(page.getByTestId('pos-task-strip').getByRole('button').first()).first().click({ timeout: 40000 });
    await page.getByTestId('pos-task-drawer').getByRole('button', { name: w.newTask }).click();
  } else await page.getByRole('button', { name: w.newTask }).first().click({ timeout: 40000 });
  await expect(page.getByTestId('printer-gap-banner')).toBeVisible({ timeout: 20000 });   // 알림이 없으면 이 검사는 뜻이 없다
}
for (const where of ['store', 'pos']) for (const [lng, width, height] of [['en', 1280, 800], ['ms', 1280, 800], ['ko', 1280, 800], ['ms', 1920, 1080]]) for (const names of [2, 4]) {
  test(`PC ${where} 업무 창 — «프린터 미지정» 알림이 안내·단추를 안 덮음 — ${lng} ${width}px 주방 ${names}곳`, async ({ page }) => {
    test.setTimeout(90000);
    const w = words(lng); const at = `${where}-${lng}-${width}-${names}`;
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin', lng);
    await openForm(page, where, w);
    if (names === 4) {
      const [before, after] = await page.getByTestId('printer-gap-banner').evaluate((el) => { const h = el.offsetHeight; el.firstElementChild.append(', Noodle Station, Dessert Station'); return [h, el.offsetHeight]; });
      expect(after, '두 줄이 됨').toBeGreaterThan(before);
    }
    const save = page.getByRole('button', { name: w.save, exact: true });
    await save.click(); let note = page.getByText(w.form.needTitle, { exact: true }); await apart(page, note, `gap-top-${at}`); await seen(page, w.form.needTitle, `gap-top-${at}`);
    await page.locator('#task-who').selectOption('each'); await page.locator('#task-title').fill(`${MARK} refused`); await refuse(page); await save.click();
    note = page.getByText('Refused by the check', { exact: true }); await expect(note).toBeVisible(); await toEnd(page);
    await apart(page, note, `gap-end-${at}`); await seen(page, 'Refused by the check', `gap-end-${at}`); await toEnd(page);
    await apart(page, save, `gap-save-${at}`); await apart(page, page.getByRole('button', { name: w.cancel, exact: true }), `gap-cancel-${at}`);
    expect(errors).toEqual([]);
  });
}
for (const [lng, width, height] of [['ms', 390, 844], ['en', 360, 740], ['ms', 320, 640]]) {
  test(`폰 매장 업무 창 — 알림 알약이 취소·안내를 안 덮음 — ${lng} ${width}px`, async ({ page }) => {
    test.setTimeout(90000);
    const w = words(lng); const at = `${lng}-${width}`;
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin', lng);
    await openForm(page, 'store', w);
    const save = page.getByRole('button', { name: w.save, exact: true });
    await save.click(); await apart(page, page.getByText(w.form.needTitle, { exact: true }), `pill-note-${at}`); await seen(page, w.form.needTitle, `pill-${at}`);
    await apart(page, page.getByRole('button', { name: w.cancel, exact: true }), `pill-cancel-${at}`); await apart(page, save, `pill-save-${at}`);
    expect(errors).toEqual([]);
  });
}

// Due date 달력이 창 아래쪽에 잘려 날짜가 하나도 안 보이던 것(2026-12-27 AI 테스트) — 휠을 굴리지 않고 모든 날짜·Today·‹ › 가 바로 눌리는가
for (const [where, width, height] of [['store', 1024, 768], ['store', 1280, 800], ['store', 1366, 768], ['store', 1440, 900], ['store', 1920, 1080], ['store', 390, 844], ['store', 768, 1024], ['pos', 1024, 768], ['pos', 1280, 800], ['pos', 1920, 1080], ['pos', 390, 844]]) {
  test(`업무 창 Due date 달력이 다 보이고 눌림 — ${where} ${width}x${height}`, async ({ page }) => {
    test.setTimeout(90000);
    const w = words('en'); const at = `${where}-${width}x${height}`;
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin');
    await openForm(page, where, w);
    await page.locator('label', { hasText: w.form.dueDate }).locator('..').locator('button').first().click();
    const next = page.getByRole('button', { name: 'Next month' }); await expect(next).toBeVisible(); await page.waitForTimeout(300);
    const hits = () => next.evaluate((n) => {
      const panel = n.parentElement.parentElement; const b = panel.getBoundingClientRect();
      const can = (e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === e || e.contains(h)); };
      const days = [...panel.querySelectorAll('div')].filter((e) => !e.children.length && /^\d{1,2}$/.test(e.textContent.trim()));
      return { days: days.length, blocked: days.filter((e) => !can(e)).map((e) => e.textContent), buttons: [...panel.querySelectorAll('button')].every(can), inside: b.top >= 0 && b.left >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight, navY: Math.round(n.getBoundingClientRect().top) };
    });
    const first = await hits(); await shot(page, `due-${at}`);
    for (let i = 0; i < 6; i++) {   // 다섯 줄·여섯 줄인 달 모두
      const r = await hits(); expect(r, `${at} +${i}달 ${JSON.stringify(r)}`).toMatchObject({ blocked: [], buttons: true, inside: true }); expect(r.days).toBeGreaterThanOrEqual(28);
      if (width > 480) expect(r.navY, '달을 넘겨도 단추가 제자리').toBe(first.navY);
      await next.click(); await page.waitForTimeout(80);
    }
    await next.locator('../..').getByRole('button', { name: 'Today', exact: true }).click(); await expect(next).toHaveCount(0);
    await expect(page.locator('#task-time')).toBeEnabled();   // 날짜가 들어갔다
    expect(errors).toEqual([]);
  });
}

// 창이 열리면 알림이 뒤로, 닫으면 다시 맨 위 — 업무 창 말고 다른 창(근무 시간)도 (2026-12-27)
for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`근무 시간 창 — «프린터 미지정» 알림이 창 뒤로 가고 닫으면 다시 눌림 — ${width}px`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height });
    const errors = await login(page, who.ra, 'Restaurant Admin');
    await page.goto('/restaurant/38/attendance?tab=schedule', { waitUntil: 'domcontentloaded' });
    const gap = page.getByTestId('printer-gap-banner'); await expect(gap).toBeVisible({ timeout: 40000 });
    const gapOnTop = () => gap.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); });
    expect(await gapOnTop(), '창이 없을 때는 위').toBe(true);
    await page.getByRole('button', { name: 'Weekly hours' }).filter({ visible: true }).first().click({ timeout: 40000 });
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
    await apart(page, cancel, `weekly-${width}`); expect(await gapOnTop(), '창이 열리면 뒤').toBe(false); await shot(page, `gap-behind-${width}`);
    await cancel.click(); await expect(cancel).toHaveCount(0);
    expect(await gapOnTop(), '닫으면 다시 위').toBe(true); await shot(page, `gap-back-${width}`);
    expect(errors).toEqual([]);
  });
}
