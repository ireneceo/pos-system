// @ts-check
/**
 * 브랜드 발주 승인 — 매니저가 보내면 브랜드 제너럴이 승인 (2026-12-30 Irene)
 *   «레스토랑 오너처럼 브랜드제너럴에서도 매니저가 발주하면 브랜드제너럴 총괄이 승인하게»
 * 데모 브랜드 10·17 만. 시험 품목·발주·틀은 끝나고 지우고, 승인 스위치는 원래 값으로 되돌린다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');
const TAG = `ZZ-BPA-${Date.now()}`;
const Q = (s, r) => sequelize.query(s, { replacements: r, type: sequelize.QueryTypes.SELECT });
const X = (s, r) => sequelize.query(s, { replacements: r });
let bg, bm, sup, sp, pi, map, origSwitch;
const token = (u) => jwt.sign({ userId: u.id, id: u.id, role: u.role }, process.env.JWT_SECRET, { expiresIn: '30m' });
const sw = async () => JSON.parse((await Q('SELECT operation_settings o FROM brands WHERE id = 10'))[0].o || '{}').requirePoApproval;
const setSw = async (v) => {
  const o = JSON.parse((await Q('SELECT operation_settings o FROM brands WHERE id = 10'))[0].o || '{}');
  if (v === undefined) delete o.requirePoApproval; else o.requirePoApproval = v;
  await X('UPDATE brands SET operation_settings = :v WHERE id = 10', { v: JSON.stringify(o) });
};
const api = async (u, method, path, body) => {
  const r = await fetch(`http://localhost:3001/api${path}`, { method, headers: { Authorization: `Bearer ${token(u)}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j.data;
};
const draft = () => api(bm, 'POST', '/purchase-orders', { seller_type: 'supplier', seller_entity_id: sup, items: [{ product_ingredient_id: pi.id, ingredient_seller_product_id: map.id, quantity_ordered: 100, unit_price: 5 }] });
const pending = async () => { const d = await draft(); await api(bm, 'POST', `/purchase-orders/${d.id}/submit`, {}); return M.PurchaseOrder.findByPk(d.id); };

test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  [bg] = await Q("SELECT id, role FROM users WHERE email = 'demo-brand@purplehere.com'");
  [bm] = await Q("SELECT id, role FROM users WHERE email = 'test-brand-manager@example.com'");
  sup = Number((await Q("SELECT supplier_company_id s FROM supplier_contracts WHERE entity_type='brand' AND entity_id=10 AND status='active' AND deleted_at IS NULL ORDER BY id LIMIT 1"))[0].s);
  origSwitch = await sw();
  await setSw(undefined);
  sp = await M.SupplierProduct.create({ supplier_company_id: sup, name: TAG, unit: 'pack', base_quantity: 1, unit_price: 5, min_order_quantity: 1, is_active: true });
  pi = await M.ProductIngredient.create({ owner_user_id: bg.id, name: TAG, unit: 'pack', base_quantity: 1, unit_cost: 5, current_stock: 0, min_stock: 0, is_active: true });
  map = await M.IngredientSellerProduct.create({ product_ingredient_id: pi.id, seller_type: 'supplier', seller_entity_id: sup, seller_product_id: sp.id, unit_price: 5, unit_conversion: 1, min_order_quantity: 1, is_preferred: true, is_active: true });
});
test.afterAll(async () => {
  await setSw(origSwitch);
  await X('DELETE FROM purchase_order_schedules WHERE name = :t', { t: TAG });
  if (pi) {
    const ids = (await Q('SELECT DISTINCT purchase_order_id id FROM purchase_order_items WHERE product_ingredient_id = :i', { i: pi.id })).map(r => r.id);
    if (ids.length) { await X('DELETE FROM purchase_order_items WHERE purchase_order_id IN (:ids)', { ids }); await X('DELETE FROM purchase_orders WHERE id IN (:ids)', { ids }); }
  }
  if (map) await X('DELETE FROM ingredient_seller_products WHERE id = :i', { i: map.id });
  if (pi) await X('DELETE FROM product_ingredients WHERE id = :i', { i: pi.id });
  if (sp) await X('DELETE FROM supplier_products WHERE id = :i', { i: sp.id });
  await sequelize.close().catch(() => {});
});

async function open(browser, u, path, { lang = 'en', width = 1366 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, r, l]) => {
    if (navigator.serviceWorker) navigator.serviceWorker.register = async () => /** @type {any} */ ({ update: async () => {}, addEventListener() {}, removeEventListener() {} });
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token(u), u.role, lang]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  return { ctx, page, errors };
}

test('매니저: 승인 대기 문구가 «Brand General» · 승인 단추 없음 · 승인 화면 못 엶', async ({ browser }) => {
  const po = await pending();
  const { ctx, page, errors } = await open(browser, bm, `/pos/purchase-orders/${po.id}`);
  await expect(page.getByText('awaiting Brand General approval before it is sent')).toBeVisible();
  await expect(page.getByText(/Owner approval/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Revoke approval' })).toHaveCount(0);
  await page.goto('/pos/purchase-orders/approvals', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await expect(page.getByRole('heading', { name: 'Purchase Order Approvals' })).toHaveCount(0);
  await page.goto('/pos/purchase-orders/history', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText(po.po_number).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approval setting' })).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('매니저 발주 대기: 보내기 전 안내가 «Brand General» · 제너럴 화면에는 승인 안내 없음', async ({ browser }) => {
  const d = await draft();
  const a = await open(browser, bm, '/pos/purchase-orders/staging');
  await expect(a.page.getByText(d.po_number).first()).toBeVisible();
  await expect(a.page.getByText(/Owner approval/)).toHaveCount(0);
  expect(a.errors).toEqual([]);
  await a.ctx.close();
  const b = await open(browser, bg, '/pos/purchase-orders/staging');
  await expect(b.page.getByText(d.po_number).first()).toBeVisible();
  await expect(b.page.getByText(/Brand General approval|Owner approval/)).toHaveCount(0);
  expect(b.errors).toEqual([]);
  await b.ctx.close();
});

test('제너럴: 대기 줄(브랜드·올린 사람) → 승인 → 내역 «Approved only» → 승인취소 → 반려', async ({ browser }) => {
  const po = await pending();
  const { ctx, page, errors } = await open(browser, bg, '/pos/purchase-orders/approvals');
  const row = page.locator('tr', { hasText: po.po_number });
  await expect(row).toBeVisible();
  await expect(row).toContainText('K-Taste Group');
  const [{ n }] = await Q('SELECT full_name n FROM users WHERE id = :i', { i: bm.id });
  await expect(row).toContainText(n);
  await row.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText(/Don't ask again/)).toHaveCount(0);
  await page.getByRole('dialog').or(page.locator('body')).getByRole('button', { name: 'Approve', exact: true }).last().click();
  await expect(row).toContainText('Approved');
  await expect.poll(async () => (await M.PurchaseOrder.findByPk(po.id)).status).toBe('submitted');

  await page.goto('/pos/purchase-orders/history', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Approved only' }).click();
  const hr = page.locator('tr', { hasText: po.po_number });
  await expect(hr).toBeVisible();
  await hr.getByRole('button', { name: 'Revoke approval' }).click();
  await page.getByRole('button', { name: 'Revoke approval' }).last().click();
  await expect.poll(async () => (await M.PurchaseOrder.findByPk(po.id)).status).toBe('pending_approval');

  await page.goto('/pos/purchase-orders/approvals', { waitUntil: 'domcontentloaded' });
  await page.locator('tr', { hasText: po.po_number }).getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByPlaceholder('Let the manager know why this order is rejected').fill('too many');
  await page.getByRole('button', { name: 'Send back', exact: true }).click();
  await expect.poll(async () => (await M.PurchaseOrder.findByPk(po.id)).status).toBe('draft');
  await page.goto(`/pos/purchase-orders/${po.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Rejected by Brand General').first()).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('제너럴: 두 번째 브랜드(17) 발주도 «Details» 로 열림', async ({ browser }) => {
  const d = await draft();
  await X("UPDATE purchase_orders SET entity_id = 17, status = 'pending_approval', approval_required = 1 WHERE id = :i", { i: d.id });
  const { ctx, page, errors } = await open(browser, bg, '/pos/purchase-orders/approvals');
  await page.locator('tr', { hasText: d.po_number }).getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('awaiting Brand General approval before it is sent')).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('제너럴: 승인 설정 끔 → 매니저 발주가 바로 나감 → 다시 켬', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, bg, '/pos/purchase-orders/approvals');
  await page.getByRole('button', { name: 'Approval setting' }).click();
  await expect(page.getByText('This brand has no manager, so this setting has no effect right now.').first()).toBeVisible();
  const t = page.getByRole('switch', { name: 'Purchase order approval — K-Taste Group' });
  await expect(t).toBeChecked();
  await t.locator('xpath=..').click();
  await expect.poll(sw).toBe(false);
  expect((await pending()).status).toBe('submitted');
  await t.locator('xpath=..').click();
  await expect.poll(sw).toBe(true);
  expect((await pending()).status).toBe('pending_approval');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('정기 발주: 매니저 틀은 승인 대기 → 제너럴이 정기 발주 화면에서 승인', async ({ browser }) => {
  const d = await draft();
  const s = await api(bm, 'POST', '/purchase-orders/schedules', { source_po_id: d.id, frequency: 'weekly', weekday: 1, name: TAG });
  const m = await open(browser, bm, '/pos/purchase-orders/recurring');
  const mr = m.page.locator('tr', { hasText: TAG });
  await expect(mr).toContainText('Awaiting Brand General approval');
  await expect(mr.getByRole('button', { name: 'Review', exact: false })).toHaveCount(0);
  expect(m.errors).toEqual([]);
  await m.ctx.close();
  const { ctx, page, errors } = await open(browser, bg, '/pos/purchase-orders/recurring');
  const row = page.locator('tr', { hasText: TAG });
  await row.getByRole('button').filter({ hasText: /review|view/i }).first().click();
  await page.getByRole('button', { name: 'Approve', exact: true }).last().click();
  await expect.poll(async () => (await M.PurchaseOrderSchedule.findByPk(s.id)).status).toBe('active');
  expect(errors).toEqual([]);
  await ctx.close();
});

for (const lang of ['ko', 'zh', 'ms', 'en']) {
  test(`폰 390 · ${lang}: 승인 화면·설정·내역 — 가로 넘침 0 · 번역 키 비침 0`, async ({ browser }) => {
    await pending();
    const { ctx, page, errors } = await open(browser, bg, '/pos/purchase-orders/approvals', { lang, width: 390 });
    for (const p of ['/pos/purchase-orders/approvals', '/pos/purchase-orders/approvals?view=rules', '/pos/purchase-orders/history', '/pos/purchase-orders/recurring']) {
      await page.goto(p, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      const r = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, raw: (document.body.innerText.match(/(ownerApprovals|brandApproval|recurring|approvalRules)\.[a-zA-Z.]+/g) || []) }));
      expect(r, p).toEqual({ over: expect.any(Number), raw: [] });
      expect(r.over, p).toBeLessThanOrEqual(0);
    }
    if (process.env.SHOT) await page.goto('/pos/purchase-orders/approvals').then(() => page.waitForTimeout(1500)).then(() => page.screenshot({ path: `${process.env.SHOT}/phone-${lang}.png` }));
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
