// @ts-check
/**
 * 스탭밀 한도 — 결제 창 실브라우저 흐름 (docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §5-1 · Fable gate F2 · 2026-12-12)
 *   A 1인 1끼 15 · 22 주문 → 직원 고르기 → «Staff pays 7» → 현금 10 → 결제 완료 · 원장 staffMeal 15 + cash 7
 *   B 한도 켠 매장에서 직원 목록 호출 실패 → 옛 자유 입력 화면으로 떨어지지 않고 막는 문구 + Confirm 비활성
 * demo rid=38 전용(demo-guard). 매장 payment_settings 는 테스트 동안만 바꾸고 원본 그대로 되돌린다.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext, bodyLooksCrashed } = require('./fixtures/demo-guard');
const { createDemoOrder, getOrder, softDeleteOrder } = require('./fixtures/demo-orders');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const { sequelize } = require('/var/www/dev-backend/config/database');

let token, user, originalPs;
const SHOT = process.env.SM_SHOT_DIR || '/tmp';

async function setLimit(limit) {
  const [[row]] = await sequelize.query('SELECT payment_settings FROM restaurants WHERE id = 38');
  if (originalPs === undefined) originalPs = row.payment_settings;
  const ps = row.payment_settings ? JSON.parse(row.payment_settings) : {};
  ps.staffMeal = { ...(ps.staffMeal || {}), enabled: true, label: 'Staff Meal', availableIn: ['pos'], limit };
  ps.cash = { ...(ps.cash || {}), enabled: true, availableIn: Array.from(new Set([...(ps.cash?.availableIn || []), 'pos'])) };
  await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: JSON.stringify(ps) } });
}

async function openStaffMeal(page, orderNumber, pageErrors) {
  await page.goto(`/restaurant/${user.restaurant_id}/live-orders`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(orderNumber, { exact: false }).first(), `주문 ${orderNumber} 노출`).toBeVisible({ timeout: 30000 });
  // 라이브 주문은 표(줄) 또는 카드로 보인다 — 줄이 있으면 그 줄의 Payment, 아니면 카드
  const row = page.locator('tr', { hasText: orderNumber }).filter({ has: page.getByRole('button', { name: 'Payment', exact: true }) });
  const card = (await row.count()) > 0 ? row.first()
    : page.locator('div', { hasText: orderNumber }).filter({ has: page.getByRole('button', { name: 'Payment', exact: true }) }).last();
  await card.getByRole('button', { name: 'Payment', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm Payment' }).last(), '결제 모달').toBeVisible();
  await page.getByText(/^Staff Meal$/).last().click();
  const body = (await page.evaluate(() => document.body?.innerText || '')).slice(0, 8000);
  expect(bodyLooksCrashed(body), '모달 크래시').toBeFalsy();
  expect(pageErrors, `pageerror: ${pageErrors.slice(0, 1)}`).toHaveLength(0);
}

test.describe('스탭밀 한도 — 결제 창', () => {
  let orderId, orderNumber;
  const pageErrors = [];

  test.beforeAll(async ({ request, baseURL }) => {
    ({ token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
    assertDemoContext(baseURL, user);
    await setLimit({ mode: 'per_meal', amount: 15 });
  });
  test.afterAll(async () => {
    if (originalPs !== undefined) await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = 38', { replacements: { v: originalPs } });
    const [[row]] = await sequelize.query('SELECT payment_settings FROM restaurants WHERE id = 38');
    expect(row.payment_settings).toBe(originalPs); // 설정 원복 확인
  });
  test.beforeEach(async ({ request, baseURL, page }) => {
    const r = await createDemoOrder(request, baseURL, token, user, {
      needs_print: false, total_amount: 22, subtotal: 22, payment_status: 'pending', status: 'pending',
      order_items: [{ id: 'e2e-sm', name: 'E2E Staff Meal Rice', quantity: 1, price: 22 }],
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

  test('A 1끼 15 · 22 주문 → 직원 고르기 → 직원 부담 7 현금 → 원장 staffMeal 15 + cash 7', async ({ page }) => {
    await openStaffMeal(page, orderNumber, pageErrors);
    await expect(page.getByText(/Limit .*15\.00 per person per meal/)).toBeVisible({ timeout: 15000 });
    const confirm = page.getByRole('button', { name: 'Confirm Payment' }).last();
    await expect(confirm, '직원 고르기 전 잠김').toBeDisabled();
    const sel = page.getByRole('combobox', { name: /E2E Staff Meal Rice #1/ });
    const label = await sel.locator('option').nth(1).textContent();
    await sel.selectOption({ index: 1 });
    await expect(page.getByText('Staff pays')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Collect .*7\.00 with/)).toBeVisible();
    await page.screenshot({ path: `${SHOT}/staff-meal-limit-A-preview.png`, fullPage: false });
    await expect(confirm, '수단 고르기 전 잠김').toBeDisabled();
    await page.locator('div', { hasText: /^Cash$/ }).last().click();
    const cashInput = page.locator('input[inputmode="decimal"]').last();
    await cashInput.fill('10');
    await expect(page.getByText(/Change/).last()).toBeVisible();
    await page.screenshot({ path: `${SHOT}/staff-meal-limit-A-cash.png`, fullPage: false });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByRole('button', { name: 'Confirm Payment' }), '모달 닫힘').toHaveCount(0, { timeout: 20000 });
    await expect.poll(async () => {
      const [rows] = await sequelize.query('SELECT payment_method, amount FROM order_payments WHERE order_id = :id ORDER BY id', { replacements: { id: orderId } });
      return rows.map((r) => `${r.payment_method}:${Number(r.amount)}`).sort().join(',');
    }, { timeout: 15000 }).toBe('cash:7,staffMeal:15');
    const [[o]] = await sequelize.query('SELECT staff_meal_amount, order_items FROM orders WHERE id = :id', { replacements: { id: orderId } });
    expect(Number(o.staff_meal_amount)).toBe(15);
    expect(String(o.order_items)).toContain(String(label).trim());
  });

  test('B 한도 켬 · 직원 목록 호출 실패 → 막는 문구 · Confirm 비활성 (옛 자유 입력 화면 아님)', async ({ page }) => {
    await page.route('**/api/orders/staff-meal/staff**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }));
    await openStaffMeal(page, orderNumber, pageErrors);
    await expect(page.getByText('Could not load the staff list. Check the connection and try again.')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm Payment' }).last()).toBeDisabled();
    await expect(page.locator('input[list]'), '옛 자유 입력 칸 없음').toHaveCount(0);
    await page.screenshot({ path: `${SHOT}/staff-meal-limit-B-blocked.png`, fullPage: false });
    const [rows] = await sequelize.query('SELECT id FROM order_payments WHERE order_id = :id', { replacements: { id: orderId } });
    expect(rows).toHaveLength(0);
  });

  test('C 저장된 이름 — 등록 직원이면 바로 계산 · 등록 안 된 이름이면 빈 칸 + 잠김', async ({ page, request, baseURL }) => {
    const h = { Authorization: `Bearer ${token}` };
    const label = String((await (await request.get(`${baseURL}/api/orders/staff-meal/staff?restaurant_id=38`, { headers: h })).json()).data.staff[0].label).trim();
    const save = async (n) => expect((await request.post(`${baseURL}/api/orders/${orderId}/staff-meal-names`, { headers: h, data: { staff_names: [[n]] } })).ok()).toBeTruthy();
    const sel = page.getByRole('combobox', { name: /E2E Staff Meal Rice #1/ });
    await save(label);
    await openStaffMeal(page, orderNumber, pageErrors);
    await expect(sel).toHaveValue(label, { timeout: 15000 });
    await expect(page.getByText('Staff pays')).toBeVisible({ timeout: 15000 });
    await save('E2E Not Registered');
    await openStaffMeal(page, orderNumber, pageErrors);
    await expect(sel).toHaveValue('', { timeout: 15000 });
    await expect(page.getByText('Staff pays'), '등록 안 된 이름으로 계산하지 않음').toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm Payment' }).last()).toBeDisabled();
  });
});
