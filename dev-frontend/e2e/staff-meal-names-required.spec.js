// @ts-check
/**
 * 스탭밀 이름 필수 + 주문 화면 이름 표시 (2026-12-19 Irene «필수로 해 … other 선택해서 입력 … 무조건 이름 나오게 해. 주문에도»)
 *   C 한도 끈 매장 · 2인분 주문 → 이름 없으면 Confirm 잠김 → #1 등록 직원 · #2 «Other» 직접 입력 → 결제
 *     → 품목 staff_names 저장 · 라이브 오더 «STAFF MEAL · 이름» · 주문 상세 Name / Payment Method 에 이름
 *   D 직원 목록 호출 실패 → 이름 칸(직접 쓰기)만 · 비었으면 Confirm 잠김 · 쓰면 열림
 * demo rid=38 전용(demo-guard). 매장 payment_settings 는 테스트 동안만 바꾸고 원본 그대로 되돌린다.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext, bodyLooksCrashed } = require('./fixtures/demo-guard');
const { createDemoOrder, getOrder, softDeleteOrder } = require('./fixtures/demo-orders');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const { sequelize } = require('/var/www/dev-backend/config/database');

let token, user, originalPs;
const SHOT = process.env.SM_SHOT_DIR || '/tmp';

async function setLimitOff() {
  const [[row]] = await sequelize.query('SELECT payment_settings FROM restaurants WHERE id = 38');
  if (originalPs === undefined) originalPs = row.payment_settings;
  const ps = row.payment_settings ? JSON.parse(row.payment_settings) : {};
  ps.staffMeal = { ...(ps.staffMeal || {}), enabled: true, label: 'Staff Meal', availableIn: ['pos'], limit: { mode: 'none', amount: 0 } };
  await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: JSON.stringify(ps) } });
}

function liveRow(page, orderNumber) {
  return page.locator('tr', { hasText: orderNumber }).filter({ has: page.getByRole('button', { name: 'Payment', exact: true }) });
}

async function openStaffMeal(page, orderNumber, pageErrors) {
  await page.goto(`/restaurant/${user.restaurant_id}/live-orders`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(orderNumber, { exact: false }).first(), `주문 ${orderNumber} 노출`).toBeVisible({ timeout: 30000 });
  const row = liveRow(page, orderNumber);
  const card = (await row.count()) > 0 ? row.first()
    : page.locator('div', { hasText: orderNumber }).filter({ has: page.getByRole('button', { name: 'Payment', exact: true }) }).last();
  await card.getByRole('button', { name: 'Payment', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm Payment' }).last(), '결제 모달').toBeVisible();
  await page.getByText(/^Staff Meal$/).last().click();
  const body = (await page.evaluate(() => document.body?.innerText || '')).slice(0, 8000);
  expect(bodyLooksCrashed(body), '모달 크래시').toBeFalsy();
  expect(pageErrors, `pageerror: ${pageErrors.slice(0, 1)}`).toHaveLength(0);
}

test.describe('스탭밀 이름 필수 — 한도 끈 매장', () => {
  let orderId, orderNumber;
  const pageErrors = [];

  test.beforeAll(async ({ request, baseURL }) => {
    ({ token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
    assertDemoContext(baseURL, user);
    await setLimitOff();
  });
  test.afterAll(async () => {
    if (originalPs !== undefined) await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: originalPs } });
    const [[row]] = await sequelize.query('SELECT payment_settings FROM restaurants WHERE id = 38');
    expect(row.payment_settings).toBe(originalPs); // 설정 원복 확인
  });
  test.beforeEach(async ({ request, baseURL, page }) => {
    const r = await createDemoOrder(request, baseURL, token, user, {
      needs_print: false, total_amount: 20, subtotal: 20, payment_status: 'pending', status: 'pending',
      order_items: [{ id: 'e2e-smn', name: 'E2E Staff Name Rice', quantity: 2, price: 10 }],
    });
    orderId = r.id;
    orderNumber = (await getOrder(request, baseURL, token, orderId)).order_number;
    pageErrors.length = 0;
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await page.context().addInitScript(([t, ro]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', ro); localStorage.setItem('i18nextLng', 'en'); }, [token, 'Restaurant Admin']);
  });
  test.afterEach(async ({ request, baseURL }) => {
    if (orderId) await softDeleteOrder(request, baseURL, token, orderId);
    orderId = null;
  });

  test('C 이름 없으면 잠김 → 등록 직원 + Other 직접 입력 → 저장 · 라이브 오더·상세에 이름', async ({ page }) => {
    await openStaffMeal(page, orderNumber, pageErrors);
    const confirm = page.getByRole('button', { name: 'Confirm Payment' }).last();
    await expect(page.getByText('Choose a name for every serving to continue.')).toBeVisible({ timeout: 15000 });
    await expect(confirm, '이름 고르기 전 잠김').toBeDisabled();

    const s1 = page.locator('select[aria-label="E2E Staff Name Rice #1"]');
    const s2 = page.locator('select[aria-label="E2E Staff Name Rice #2"]');
    await expect(s1).toBeVisible({ timeout: 15000 });
    const label = String(await s1.locator('option').nth(1).textContent()).trim();
    await s1.selectOption({ index: 1 });
    await expect(confirm, '1명만 골랐을 때 잠김').toBeDisabled();
    await s2.selectOption('__other__');
    const other = page.locator('input[aria-label="E2E Staff Name Rice #2 name"]');
    await expect(other).toBeVisible();
    await expect(confirm, 'Other 고르고 비었을 때 잠김').toBeDisabled();
    await other.fill('E2E Guest Chef');
    await expect(confirm).toBeEnabled();
    await page.screenshot({ path: `${SHOT}/staff-meal-names-C-picker.png`, fullPage: false });
    await confirm.click();
    await expect(page.getByRole('button', { name: 'Confirm Payment' }), '모달 닫힘').toHaveCount(0, { timeout: 20000 });

    await expect.poll(async () => {
      const [[o]] = await sequelize.query('SELECT payment_method, order_items FROM orders WHERE id = :id', { replacements: { id: orderId } });
      const items = typeof o.order_items === 'string' ? JSON.parse(o.order_items) : o.order_items;
      return `${o.payment_method}|${JSON.stringify(items[0].staff_names)}`;
    }, { timeout: 15000 }).toBe(`staffMeal|${JSON.stringify([label, 'E2E Guest Chef'])}`);

    // 라이브 오더 다시 읽기 → 배지에 이름
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(`STAFF MEAL · ${label}, E2E Guest Chef`).first(), '라이브 오더 배지 이름').toBeVisible({ timeout: 30000 });
    await page.screenshot({ path: `${SHOT}/staff-meal-names-C-live.png`, fullPage: false });
    // 주문 상세 — Name 줄과 Payment Method 줄에 이름
    await page.locator('tr', { hasText: orderNumber }).first().getByText(orderNumber).first().click();
    await expect(page.getByText('Customer Information').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(`Staff Meal · ${label}, E2E Guest Chef`).first(), '상세 Payment Method 이름').toBeVisible();
    await expect(page.getByText(`(${label}, E2E Guest Chef)`).first(), '상세 Name 이름(손님 이름 뒤 괄호)').toBeVisible();
  });

  test('D 직원 목록 실패 → 이름 직접 쓰기만 · 비면 잠김 · 쓰면 열림', async ({ page }) => {
    await page.route('**/api/orders/staff-meal/staff**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }));
    await openStaffMeal(page, orderNumber, pageErrors);
    const confirm = page.getByRole('button', { name: 'Confirm Payment' }).last();
    await expect(page.locator('select[aria-label="E2E Staff Name Rice #1"]'), '목록 없으면 고르기 칸 없음').toHaveCount(0);
    const t1 = page.locator('input[aria-label="E2E Staff Name Rice #1 name"]');
    const t2 = page.locator('input[aria-label="E2E Staff Name Rice #2 name"]');
    await expect(t1).toBeVisible({ timeout: 15000 });
    await expect(confirm).toBeDisabled();
    await t1.fill('E2E One');
    await expect(confirm, '1칸만 썼을 때 잠김').toBeDisabled();
    await t2.fill('E2E Two');
    await expect(confirm).toBeEnabled();
    const [rows] = await sequelize.query('SELECT id FROM order_payments WHERE order_id = :id', { replacements: { id: orderId } });
    expect(rows).toHaveLength(0);
  });

  // 2026-12-30: 이미 저장된 이름을 결제 창이 채운다 — 다시 고르지 않는다
  async function saveNames(request, baseURL, names) {
    const r = await request.post(`${baseURL}/api/orders/${orderId}/staff-meal-names`, { headers: { Authorization: `Bearer ${token}` }, data: { staff_names: [names] } });
    expect(r.ok(), '이름 저장').toBeTruthy();
  }
  async function firstStaffLabel(request, baseURL) {
    const r = await request.get(`${baseURL}/api/orders/staff-meal/staff?restaurant_id=38`, { headers: { Authorization: `Bearer ${token}` } });
    return String((await r.json()).data.staff[0].label).trim();
  }

  test('E 저장된 이름 → 등록 직원은 골라져 있고 다른 이름은 Other · 바로 Confirm', async ({ page, request, baseURL }) => {
    const label = await firstStaffLabel(request, baseURL);
    await saveNames(request, baseURL, [label, 'E2E Saved Guest']);
    await openStaffMeal(page, orderNumber, pageErrors);
    await expect(page.locator('select[aria-label="E2E Staff Name Rice #1"]')).toHaveValue(label, { timeout: 15000 });
    await expect(page.locator('select[aria-label="E2E Staff Name Rice #2"]')).toHaveValue('__other__');
    await expect(page.locator('input[aria-label="E2E Staff Name Rice #2 name"]')).toHaveValue('E2E Saved Guest');
    await expect(page.getByRole('button', { name: 'Confirm Payment' }).last()).toBeEnabled();
    await page.screenshot({ path: `${SHOT}/staff-meal-names-E-prefill.png` });
  });

  test('F 하나만 저장 → 빈 칸만 고르면 됨 · 분할 결제 창에도 채워짐', async ({ page, request, baseURL }) => {
    const label = await firstStaffLabel(request, baseURL);
    await saveNames(request, baseURL, [label, '']);
    await openStaffMeal(page, orderNumber, pageErrors);
    const s1 = page.locator('select[aria-label="E2E Staff Name Rice #1"]');
    const s2 = page.locator('select[aria-label="E2E Staff Name Rice #2"]');
    await expect(s1).toHaveValue(label, { timeout: 15000 });
    await expect(s2).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Confirm Payment' }).last(), '빈 칸이 있으면 잠김').toBeDisabled();
    await page.getByText("Split bill (pay by items)").click();
    await expect(s1, '분할 — 품목 고르기 전엔 이름 칸 없음').toHaveCount(0);
    await page.getByText('E2E Staff Name Rice').last().click();
    await expect(s1, '분할 — 품목을 고르면 저장된 이름').toHaveValue(label);
    await page.screenshot({ path: `${SHOT}/staff-meal-names-F-split.png` });
  });
});
