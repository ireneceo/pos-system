// @ts-check
/**
 * 2026-11-30 Irene «주문을 넣는 사람이 결제를 했다고 표시해서 넣으면 승인할 때 알아야 해. 정보 나오게 할 수 없어?»
 * Fable 설계 .claude/fable-design-20261130-po-approval-paid-flag.md §5-3
 *   직원(데모 매장 2 · 오너 승인 켜짐): 발주 대기 «Submit for approval + Paid» → 결제 창 → «Owner approval needed» 확인 → 승인 요청
 *   오너: PO Approvals 합계 칸 아래 «Already paid · Cash» + 이름 · 승인 확인 창 문구(입고·결제 기록, 공급업체엔 안 나감)
 * 남기는 것: 데모 매장 2 의 승인 대기 발주 1건(notes «Check: already-paid claim») — 오너 화면 «확인할 곳» 이 보여 준다.
 *   (돈·재고 기록은 승인 때라 남겨도 장부 변화 0. 승인·반려 자체는 health-check C4·C5·C7 이 증명.)
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const NOTE = 'Check: already-paid claim';
const STORE = 2;
let staff, owner, poId, poNumber, sellerName;

const api = async (method, path, body, userId) => {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const r = await fetch(`http://127.0.0.1:3001/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test.beforeAll(async () => {
  [staff] = await Q("SELECT id FROM users WHERE role = 'Restaurant Admin' AND restaurant_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [STORE]);
  [owner] = await Q("SELECT manager_id id FROM restaurant_managers WHERE restaurant_id = ? AND relationship_type = 'ownership' LIMIT 1", [STORE]);
  const [rest] = await Q('SELECT is_demo FROM restaurants WHERE id = ?', [STORE]);
  if (!rest || !rest.is_demo) throw new Error('store 2 is not a demo store — stop');
  // 지난 실행이 남긴 신고 발주는 반려로 치운다(신고는 돈·재고 기록이 없어 반려 = 깨끗이 초안) → 초안은 지운다
  const old = await Q("SELECT id, status FROM purchase_orders WHERE entity_type='restaurant' AND entity_id = ? AND notes = ? AND deleted_at IS NULL", [STORE, NOTE]);
  for (const o of old) {
    if (o.status === 'pending_approval') await api('POST', `/purchase-orders/${o.id}/reject`, { reason: 'e2e rerun' }, owner.id);
    await api('DELETE', `/purchase-orders/${o.id}`, null, staff.id);
  }
  const [m] = await Q(`SELECT i.id ingredient_id, i.unit, isp.seller_entity_id, COALESCE(sp.min_order_quantity, 1) moq
      FROM ingredient_seller_products isp JOIN ingredients i ON i.id = isp.ingredient_id
      LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id
     WHERE i.restaurant_id = ? AND isp.seller_type = 'supplier' AND isp.is_active = 1 ORDER BY i.id LIMIT 1`, [STORE]);
  if (!m) return;
  // 같은 공급업체 초안이 이미 있으면 발주 대기 화면이 하나로 합친다 — 그 초안에 섞이지 않게 그 공급업체의 기존 초안이 있으면 건너뛴다
  const [dup] = await Q("SELECT id FROM purchase_orders WHERE entity_type='restaurant' AND entity_id = ? AND status='draft' AND seller_type='supplier' AND seller_entity_id = ? AND deleted_at IS NULL LIMIT 1", [STORE, m.seller_entity_id]);
  if (dup) return;
  const r = await api('POST', '/purchase-orders', {
    seller_type: 'supplier', seller_entity_id: m.seller_entity_id, notes: NOTE,
    items: [{ ingredient_id: m.ingredient_id, quantity_ordered: Math.max(1, Number(m.moq) || 1), unit: m.unit, unit_price: 5 }]
  }, staff.id);
  poId = r.body?.data?.id;
  const [p] = await Q('SELECT po_number FROM purchase_orders WHERE id = ?', [poId || 0]);
  poNumber = p && p.po_number;
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

const login = async (page, userId, role) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { if (msg.type() === 'error' && !/font|Failed to load resource|favicon|CORS/i.test(msg.text())) errors.push(msg.text()); });
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript(([t, r]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r);
  }, [token, role]);
  return errors;
};

test('직원: Submit for approval + Paid → «Owner approval needed» → 승인 요청 → 승인 대기 + 신고 칸', async ({ page }) => {
  test.skip(!staff || !owner || !poId, '데모 매장 2 준비물 없음(직원·오너·공급업체 매핑·빈 공급업체)');
  const errors = await login(page, staff.id, 'Restaurant Admin');
  await page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });
  const card = page.locator('div', { hasText: poNumber }).filter({ has: page.getByRole('button', { name: 'Submit for approval + Paid' }) }).last();
  await card.getByRole('button', { name: 'Submit for approval + Paid' }).click({ timeout: 30000 });
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Owner approval needed')).toBeVisible();
  await expect(page.getByText(/marked as already paid \(Cash\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText('Sent to the Owner — marked as already paid.')).toBeVisible();
  const [row] = await Q('SELECT status, payment_status, direct_claim_method, received_at FROM purchase_orders WHERE id = ?', [poId]);
  expect(row).toMatchObject({ status: 'pending_approval', payment_status: 'unpaid', direct_claim_method: 'cash', received_at: null });
  expect(errors).toEqual([]);
});

test('오너: PO Approvals 에 «Already paid · Cash» + 이름 · 승인 창 문구 (승인은 누르지 않음)', async ({ page }) => {
  test.skip(!owner || !poId, '준비물 없음');
  const errors = await login(page, owner.id, 'Restaurant Owner');
  await page.goto('/pos/owner/po-approvals', { waitUntil: 'domcontentloaded' });
  const row = page.locator('tr', { hasText: poNumber }).first();
  await expect(row).toBeVisible({ timeout: 30000 });
  await expect(row.getByText('Already paid · Cash')).toBeVisible();
  // 2026-12-01 Irene «결제를 하고 물건도 받은 건지 아닌지 알아야 해» — 결제·입고 두 가지를 늘 같이
  await expect(row.getByText('Goods in hand')).toBeVisible();
  const [plain] = await Q("SELECT po_number FROM purchase_orders WHERE entity_type='restaurant' AND entity_id = ? AND status='pending_approval' AND direct_claim_method IS NULL AND payment_status <> 'paid' AND received_at IS NULL AND deleted_at IS NULL ORDER BY id DESC LIMIT 1", [STORE]);
  if (plain) {
    const plainRow = page.locator('tr', { hasText: plain.po_number }).first();
    await expect(plainRow.getByText('Not paid')).toBeVisible();
    await expect(plainRow.getByText('Not received')).toBeVisible();
  }
  const [u] = await Q('SELECT full_name, username FROM users WHERE id = ?', [staff.id]);
  await expect(row.getByText(new RegExp((u.full_name || u.username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeVisible();
  await row.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Staff already bought and paid for this \(Cash/)).toBeVisible();
  await expect(page.getByText(/Nothing is sent to the supplier/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  const [p] = await Q('SELECT status FROM purchase_orders WHERE id = ?', [poId]);
  expect(p.status).toBe('pending_approval');
  expect(errors).toEqual([]);
});

test('오너 · 폰 폭(390): 카드에도 «Already paid · Cash»', async ({ page }) => {
  test.skip(!owner || !poId, '준비물 없음');
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await login(page, owner.id, 'Restaurant Owner');
  await page.goto('/pos/owner/po-approvals', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(poNumber).first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Already paid · Cash').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
