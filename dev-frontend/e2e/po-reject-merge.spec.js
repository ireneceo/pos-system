// @ts-check
/**
 * 오너 반려 두 갈래 · «반려» 탭 · 승인 대기 합치기 (2027-01-01 Irene)
 *   «리젝해도 어떤게 리젝된 건지 알 수도 없고 삭제도 못해» · «체크해서 두 주문을 합치거나 할 수 없을까»
 * 데모 매장 38 만. 임시 오너·업체·발주는 끝나고 지운다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');
const TAG = `zzprm${Date.now().toString(36)}`;
const STORE = 38;
const Q = (s, r) => sequelize.query(s, { replacements: r, type: sequelize.QueryTypes.SELECT });
const X = (s, r) => sequelize.query(s, { replacements: r });
let owner, ra, sup, ing;
let seq = 0;
const made = [];
const token = (u) => jwt.sign({ userId: u.id, id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '30m' });

async function mk(qty, over = {}) {
  const n = ++seq;
  const po = await M.PurchaseOrder.create({
    po_number: `${TAG}-${n}`, entity_type: 'restaurant', entity_id: STORE, seller_type: 'supplier', seller_entity_id: sup.id, status: 'pending_approval', approval_required: true,
    subtotal: qty * 10, tax_amount: 0, total_amount: qty * 10, currency: 'MYR', payment_status: 'unpaid', created_by_user_id: ra.id, created_at: new Date(Date.now() - (100 - n) * 60000),
    tracking_info: { events: [{ at: new Date().toISOString(), status: 'pending_approval' }] }, ...over
  });
  await M.PurchaseOrderItem.create({ purchase_order_id: po.id, ingredient_id: ing.id, description: TAG, quantity_ordered: qty, unit: 'pack', unit_price: 10, line_total: qty * 10 });
  made.push(po.id);
  return po;
}
const row = (id) => M.PurchaseOrder.findByPk(id, { paranoid: false, include: [{ model: M.PurchaseOrderItem, as: 'items' }] });

test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  [ra] = await Q("SELECT id, role FROM users WHERE role = 'Restaurant Admin' AND restaurant_id = 38 AND is_active = 1 LIMIT 1");
  const [uid] = await X("INSERT INTO users (username, email, password, role, subscription_status, is_active, email_verified, createdAt, updatedAt) VALUES (?, ?, 'x', 'Restaurant Owner', 'active', 1, 1, NOW(), NOW())", [TAG, `${TAG}@example.com`]);
  owner = { id: uid, role: 'Restaurant Owner' };
  await X("INSERT INTO restaurant_managers (restaurant_id, manager_id, is_primary, relationship_type, assigned_at, createdAt, updatedAt) VALUES (38, ?, 0, 'ownership', NOW(), NOW(), NOW())", [uid]);
  sup = await M.SupplierCompany.create({ name: `${TAG} Supplier`, status: 'active', is_system_registered: false, registered_by_entity_type: 'restaurant', registered_by_entity_id: STORE });
  ing = await M.Ingredient.create({ owner_type: 'restaurant', restaurant_id: STORE, name: TAG, unit: 'pack', package_quantity: 1, unit_cost: 1 });
});
test.afterAll(async () => {
  if (made.length) {
    await X('DELETE FROM purchase_order_items WHERE purchase_order_id IN (:ids)', { ids: made });
    await X('DELETE FROM purchase_orders WHERE id IN (:ids)', { ids: made });
  }
  if (ing) await X('DELETE FROM ingredients WHERE id = :i', { i: ing.id });
  if (sup) await X('DELETE FROM supplier_companies WHERE id = :i', { i: sup.id });
  if (owner) { await X('DELETE FROM restaurant_managers WHERE manager_id = :i', { i: owner.id }); await X('DELETE FROM users WHERE id = :i', { i: owner.id }); }
  await sequelize.close().catch(() => {});
});

async function open(browser, u, path, { lang = 'en', width = 1366 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, r, l]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token(u), u.role, lang]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}
const shot = async (page, name) => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); };
const line = (page, po) => page.locator('tr', { hasText: po.po_number });

for (const width of [1366, 390]) {
  test(`합치기 → 합친 발주 승인 (${width}px)`, async ({ browser }) => {
    const a = await mk(3); const b = await mk(1); const alone = await mk(1, { delivery_method: 'pickup' });
    const { ctx, page, errors } = await open(browser, owner, '/pos/owner/po-approvals', { width });
    await expect(line(page, a)).toContainText('2 orders to this supplier');
    await expect(line(page, alone)).toBeVisible();
    await expect(line(page, alone).getByRole('checkbox')).toHaveCount(0);
    await line(page, a).getByRole('checkbox').check();
    await expect(page.getByTestId('merge-bar').getByRole('button', { name: 'Merge into one order' })).toBeDisabled();
    await line(page, b).getByRole('checkbox').check();
    await expect(page.getByTestId('merge-bar')).toContainText('2 selected · RM');
    await shot(page, `merge-list-${width}`);
    await page.getByTestId('merge-bar').getByRole('button', { name: 'Merge into one order' }).click();
    await expect(page.getByText(`Items go into ${a.po_number}`)).toBeVisible();
    await shot(page, `merge-modal-${width}`);
    await page.getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(line(page, a)).toContainText('Merged — review the total and approve');
    await expect(line(page, a)).toContainText('40.00');
    await expect(line(page, b)).toHaveCount(0);
    const k = await row(a.id);
    expect([k.items.length, Number(k.items[0].quantity_ordered), Number(k.total_amount), k.status]).toEqual([1, 4, 40, 'pending_approval']);
    await line(page, a).getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).last().click();
    await expect.poll(async () => (await row(a.id)).status).toBe('submitted');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
    await ctx.close();
    await X('DELETE FROM purchase_order_items WHERE purchase_order_id = :i', { i: alone.id }); await X('DELETE FROM purchase_orders WHERE id = :i', { i: alone.id });
  });
}

test('반려 두 갈래 · 반려 탭에서 삭제 · 매장 화면 표시', async ({ browser }) => {
  const back = await mk(2, { delivery_method: 'pickup' }); const gone = await mk(5);
  const { ctx, page, errors } = await open(browser, owner, '/pos/owner/po-approvals');
  await line(page, gone).getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByText('The order is deleted. The store is told why.').click();
  await page.getByPlaceholder('Let the restaurant know why').fill('not needed');
  await shot(page, 'reject-modal');
  await page.getByRole('button', { name: 'Reject and remove', exact: true }).click();
  await expect(page.getByText(`${gone.po_number} was rejected and removed.`)).toBeVisible();
  expect((await row(gone.id)).deleted_at).toBeTruthy();

  await line(page, back).getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByPlaceholder('Let the restaurant know why').fill('fix the quantity');
  await page.getByRole('button', { name: 'Send back', exact: true }).click();
  await page.getByRole('button', { name: 'See rejected' }).click();
  await expect(line(page, back)).toContainText('fix the quantity');
  await expect(page.getByText(gone.po_number)).toHaveCount(0);
  await shot(page, 'rejected-tab');

  const s = await open(browser, ra, '/pos/purchase-orders/history');
  await expect(line(s.page, back)).toContainText('Rejected');
  await expect(line(s.page, back)).toContainText('fix the quantity');
  await shot(s.page, 'history');
  await s.page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });
  await expect(s.page.getByTestId('po-rejected-banner').filter({ hasText: 'fix the quantity' })).toBeVisible();
  await shot(s.page, 'staging');
  expect(s.errors).toEqual([]);
  await s.ctx.close();

  await line(page, back).getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await expect(line(page, back)).toHaveCount(0);
  expect((await row(back.id)).deleted_at).toBeTruthy();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('매장: 결제 기록이 있는 초안은 삭제 대신 «상세에서 취소» 안내', async ({ browser }) => {
  const po = await mk(1, { status: 'draft', payment_status: 'refunded' });
  const { ctx, page, errors } = await open(browser, ra, '/pos/purchase-orders/staging');
  const card = page.locator('div', { has: page.getByText(po.po_number, { exact: false }) }).filter({ has: page.getByRole('button', { name: 'Discard', exact: true }) }).last();
  await card.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByRole('button', { name: /^Discard/ }).last().click();
  await expect(page.getByText('Open its details and cancel it instead.')).toBeVisible();
  expect((await row(po.id)).deleted_at).toBeFalsy();
  expect(errors).toEqual([]);
  await ctx.close();
});
