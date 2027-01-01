// @ts-check
/**
 * 2026-12-19 Irene «승인하고 발주하면서 결제할 때가 있어. 외부공급업체의 경우도, 내부도 바로 결제를 해야 하는 경우들이 있잖아.»
 * Fable 설계 .claude/fable-design-20261219-po-approve-and-pay.md §2 · §4-3
 *   오너(데모 매장 2): 승인 창 «Record payment now» → 금액·수단(기본 Bank transfer)·결제일·메모 → «Approve and record payment»
 *   → 줄 «Paid · Bank transfer» + «Approved and payment recorded.» + «Undo approval and payment» → 되돌리기 → 승인 대기·refunded
 *   월결제·직영 거래는 체크 대신 이유 한 줄. 폰 폭 넘침 0.
 * 남기는 것: 데모 매장 2 의 승인 대기 발주 1건(notes «Check: approve and pay») — 오너 화면 «확인할 곳» 이 보여 준다(돈 기록은 되돌려진 상태).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const NOTE = 'Check: approve and pay';
const STORE = 2;
let staff, owner, poId, poNumber, sellerId;

const api = async (method, path, body, userId) => {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const r = await fetch(`http://127.0.0.1:3001/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  [staff] = await Q("SELECT id FROM users WHERE role = 'Restaurant Admin' AND restaurant_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [STORE]);
  [owner] = await Q("SELECT manager_id id FROM restaurant_managers WHERE restaurant_id = ? AND relationship_type = 'ownership' LIMIT 1", [STORE]);
  const [rest] = await Q('SELECT is_demo FROM restaurants WHERE id = ?', [STORE]);
  if (!rest || !rest.is_demo) throw new Error('store 2 is not a demo store — stop');
  // 지난 실행이 남긴 발주: 결제됐으면 승인·결제 되돌리기 → 반려 → 초안 삭제(막히면 취소)
  const old = await Q("SELECT id, status, payment_status FROM purchase_orders WHERE entity_type='restaurant' AND entity_id = ? AND notes = ? AND status <> 'cancelled' AND deleted_at IS NULL", [STORE, NOTE]);
  for (const o of old) {
    if (o.status === 'submitted') await api('POST', `/purchase-orders/${o.id}/revoke-approval`, { reverse_payment: true }, owner.id);
    await api('POST', `/purchase-orders/${o.id}/reject`, { reason: 'e2e rerun' }, owner.id);
    // 결제 기록이 남은 초안은 지울 수 없다(409 PO_HAS_HISTORY · 2027-01-01 §G-10) — 화면 안내대로 취소한다
    const d = await api('DELETE', `/purchase-orders/${o.id}`, null, staff.id);
    if (d.status === 409) await api('POST', `/purchase-orders/${o.id}/cancel`, { reason: 'e2e rerun' }, staff.id);
  }
  const [m] = await Q(`SELECT i.id ingredient_id, i.unit, isp.seller_entity_id, COALESCE(sp.min_order_quantity, 1) moq
      FROM ingredient_seller_products isp JOIN ingredients i ON i.id = isp.ingredient_id
      LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id
     WHERE i.restaurant_id = ? AND isp.seller_type = 'supplier' AND isp.is_active = 1 ORDER BY i.id LIMIT 1`, [STORE]);
  if (!m) return;
  const [dup] = await Q("SELECT id FROM purchase_orders WHERE entity_type='restaurant' AND entity_id = ? AND status='draft' AND seller_type='supplier' AND seller_entity_id = ? AND deleted_at IS NULL LIMIT 1", [STORE, m.seller_entity_id]);
  if (dup) return;
  sellerId = m.seller_entity_id;
  const r = await api('POST', '/purchase-orders', {
    seller_type: 'supplier', seller_entity_id: m.seller_entity_id, notes: NOTE,
    items: [{ ingredient_id: m.ingredient_id, quantity_ordered: Math.max(1, Number(m.moq) || 1), unit: m.unit, unit_price: 5 }]
  }, staff.id);
  poId = r.body?.data?.id;
  const s = await api('POST', `/purchase-orders/${poId}/submit`, {}, staff.id);
  const [p] = await Q('SELECT po_number, status FROM purchase_orders WHERE id = ?', [poId || 0]);
  if (!p || p.status !== 'pending_approval') { poId = null; console.log('submit', s.status, p && p.status); return; }
  poNumber = p.po_number;
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

const login = async (page, userId, role) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { if (msg.type() === 'error' && !/font|Failed to load resource|favicon|CORS/i.test(msg.text())) errors.push(msg.text()); });
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript(([t, r]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, role]);
  return errors;
};

test('오너: 승인 + 결제 기록 → Paid 칩·안내·되돌리기 → 되돌리면 승인 대기·refunded', async ({ page }) => {
  test.skip(!owner || !poId, '데모 매장 2 준비물 없음');
  const errors = await login(page, owner.id, 'Restaurant Owner');
  await page.goto('/pos/owner/po-approvals', { waitUntil: 'domcontentloaded' });
  const row = page.locator('tr', { hasText: poNumber }).first();
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.getByRole('button', { name: 'Approve' }).click();
  const toggle = page.getByLabel('Record payment now');
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Approve and record payment' })).toHaveCount(0);
  await toggle.check();
  await expect(page.getByText(/Amount to pay: /)).toBeVisible();
  const method = page.locator('select').filter({ has: page.locator('option[value="personal"]') }).last();
  await expect(method).toHaveValue('bank_transfer');
  await method.selectOption('cash');
  await expect(page.getByText(/is taken out of the open shift cash drawer/)).toBeVisible();
  await method.selectOption('bank_transfer');
  await page.getByRole('button', { name: 'Approve and record payment' }).click();
  await expect(page.getByText('Approved and payment recorded.')).toBeVisible({ timeout: 15000 });
  await expect(row.getByText('Paid · Bank transfer')).toBeVisible();
  const [a] = await Q('SELECT status, payment_status, payment_method, paid_by_user_id, received_at FROM purchase_orders WHERE id = ?', [poId]);
  expect(a).toMatchObject({ status: 'submitted', payment_status: 'paid', payment_method: 'bank_transfer', paid_by_user_id: owner.id, received_at: null });
  await row.getByRole('button', { name: 'Undo approval and payment' }).click();
  await page.getByRole('button', { name: 'Undo approval and payment' }).last().click();
  await expect(page.getByText('Approval and payment undone.')).toBeVisible({ timeout: 15000 });
  const [b] = await Q('SELECT status, payment_status, approved_at FROM purchase_orders WHERE id = ?', [poId]);
  expect(b).toMatchObject({ status: 'pending_approval', payment_status: 'refunded', approved_at: null });
  expect(errors).toEqual([]);
});

test('오너: 월결제 거래는 체크 대신 «Billed monthly» 한 줄 (승인은 누르지 않음)', async ({ page }) => {
  test.skip(!owner || !poId || !sellerId, '준비물 없음');
  const [ct] = await Q("SELECT id, CAST(payment_terms AS CHAR) raw FROM supplier_contracts WHERE supplier_company_id = ? AND entity_type = 'restaurant' AND entity_id = ? AND status = 'active' LIMIT 1", [sellerId, STORE]);
  test.skip(!ct, '계약 행 없음');
  const orig = ct.raw; // 원래 JSON 글자 그대로 되돌린다
  await sequelize.query('UPDATE supplier_contracts SET payment_terms = ? WHERE id = ?', { replacements: [JSON.stringify({ terms: 'NET_30', invoice_cycle: 'monthly_soa', currency: 'MYR' }), ct.id] });
  try {
    const errors = await login(page, owner.id, 'Restaurant Owner');
    await page.goto('/pos/owner/po-approvals', { waitUntil: 'domcontentloaded' });
    const row = page.locator('tr', { hasText: poNumber }).first();
    await expect(row).toBeVisible({ timeout: 30000 });
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Billed monthly — paid through the Statement of Account.')).toBeVisible();
    await expect(page.getByLabel('Record payment now')).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    expect(errors).toEqual([]);
  } finally {
    await sequelize.query('UPDATE supplier_contracts SET payment_terms = ? WHERE id = ?', { replacements: [orig, ct.id] });
  }
});

test('오너 · 폰 폭(390): 승인 창 결제 칸 · 넘침 0', async ({ page }) => {
  test.skip(!owner || !poId, '준비물 없음');
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await login(page, owner.id, 'Restaurant Owner');
  await page.goto('/pos/owner/po-approvals', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(poNumber).first()).toBeVisible({ timeout: 30000 });
  const card = page.locator('tr', { hasText: poNumber }).first();
  await card.getByRole('button', { name: 'Approve' }).click();
  await page.getByLabel('Record payment now').check();
  await expect(page.getByRole('button', { name: 'Approve and record payment' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  const [p] = await Q('SELECT status FROM purchase_orders WHERE id = ?', [poId]);
  expect(p.status).toBe('pending_approval');
  expect(errors).toEqual([]);
});
