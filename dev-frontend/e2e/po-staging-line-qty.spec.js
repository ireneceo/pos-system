// @ts-check
/**
 * 2026-12-20 Irene «발주관리에서 PO's에서 수량을 올리고 내릴 수도 있게 … 발주금액 맞추려면 여기서 수정할 수 있어야 해»
 *   발주 대기(/pos/purchase-orders/staging) 줄마다 −/+ · 숫자 칸.
 *   데모 매장 38 RA 로: 시험 초안(3 pack @ 2.00) → «+» → 4 · 8.00 · 카드 합계 따라감
 *   → «−» → 3 → 숫자 칸 10 + Enter → 10 · 20.00 → 최소주문(2) 아래 1 입력 → 오류 창 · 수량 그대로.
 * 시험 데이터는 매 실행 새로 만들고 끝나면 지운다(데모 매장만).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let ra = null; let seller = null; let ok = false;
const made = [];

async function makeDraft(tag) {
  const [cat] = await Q('SELECT name FROM categories WHERE restaurant_id = 38 LIMIT 1');
  const stamp = Date.now() % 1000000;
  const name = `ZZ-E2E-STGQTY-${tag}-${stamp}`;
  const bp = await M.BrandProduct.create({
    owner_user_id: seller.id, name, unit: 'pack', stock_unit: 'pack',
    base_quantity: 1, unit_price: 2, min_order_quantity: 2, is_active: true, current_stock: 50,
    sku: 'ZZ-SQ-' + Math.random().toString(36).slice(2, 8),
  });
  const buyerProd = await M.Product.create({
    restaurant_id: 38, name, category: cat.name, price: 3, is_active: true, current_stock: 0, stock_unit: 'pack', track_stock: false,
  });
  const isp = await M.IngredientSellerProduct.create({
    product_id: buyerProd.id, seller_type: 'brand', seller_entity_id: 17,
    seller_product_id: bp.id, unit_price: 2, unit_conversion: 1, is_preferred: true, is_active: true,
  });
  const po = await M.PurchaseOrder.create({
    po_number: `ZZ-E2E-SQ-${tag}-${stamp}`, entity_type: 'restaurant', entity_id: 38,
    seller_type: 'brand', seller_entity_id: 17, status: 'draft', delivery_method: 'pickup',
    subtotal: 6, tax_amount: 0, delivery_fee: 0, total_amount: 6, currency: 'MYR', created_by_user_id: ra.id,
  });
  const item = await M.PurchaseOrderItem.create({
    purchase_order_id: po.id, product_id: buyerProd.id, ingredient_seller_product_id: isp.id,
    quantity_ordered: 3, unit: 'pack', unit_price: 2, line_total: 6, unit_conversion: 1,
  });
  const x = { po, item, bp, buyerProd, isp, name };
  made.push(x);
  return x;
}

// 발주 대기 화면은 열 때 같은 판매자 초안을 하나로 합친다(consolidate-drafts) — 시험 줄이 데모의 다른 초안으로
// 옮겨질 수 있다. 그래서 줄 id 로 지우고, 줄이 들어 있던 초안의 총액을 같은 식으로 다시 맞춘다.
async function cleanup(x) {
  const { computeTotalsWithDelivery } = require('/var/www/dev-backend/utils/purchaseOrderTotals');
  const it = await M.PurchaseOrderItem.findByPk(x.item.id);
  const hostId = it ? it.purchase_order_id : x.po.id;
  await M.PurchaseOrderItem.destroy({ where: { id: x.item.id } });
  const host = await M.PurchaseOrder.findByPk(hostId);
  if (host) {
    const rows = await M.PurchaseOrderItem.findAll({ where: { purchase_order_id: host.id } });
    if (!rows.length) await M.PurchaseOrder.destroy({ where: { id: host.id }, force: true });
    else {
      const t = await computeTotalsWithDelivery(rows, host, { orderCurrency: host.currency });
      await host.update({ subtotal: t.subtotal, tax_amount: t.tax_amount, delivery_fee: t.delivery_fee, delivery_fee_basis: t.delivery_fee_basis, total_amount: t.total_amount });
    }
  }
  await M.PurchaseOrder.destroy({ where: { id: x.po.id }, force: true });
  await M.IngredientSellerProduct.destroy({ where: { id: x.isp.id }, force: true });
  await M.Product.destroy({ where: { id: x.buyerProd.id }, force: true });
  await M.BrandProduct.destroy({ where: { id: x.bp.id }, force: true });
}

test.beforeAll(async () => {
  [ra] = await Q("SELECT id FROM users WHERE email = 'demo-restaurant@purplehere.com'");
  [seller] = await Q("SELECT id FROM users WHERE email = 'demo-brand@purplehere.com'");
  const [r38] = await Q('SELECT is_demo, brand_id FROM restaurants WHERE id = 38');
  ok = !!(ra && seller && r38 && r38.is_demo && Number(r38.brand_id) === 17);
});

test.afterAll(async () => {
  for (const x of made) { try { await cleanup(x); } catch (e) { console.log('정리 실패', x.po && x.po.id, e.message); } }
  await sequelize.close().catch(() => {});
});

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`발주 대기 줄 수량 −/+ · 직접 입력 · 최소주문 막힘 (${vp.w}px)`, async ({ page }) => {
    test.skip(!ok, '데모 매장 38 / 데모 RA·브랜드 픽스처 없음');
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const X = await makeDraft(String(vp.w));
    const token = jwt.sign({ userId: ra.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
    await page.context().addInitScript((t) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
    }, token);
    await page.goto('/pos/purchase-orders/staging', { waitUntil: 'domcontentloaded' });

    const row = page.locator('div', { hasText: X.name }).filter({ has: page.locator('input[type="number"]') }).last();
    await expect(row).toBeVisible({ timeout: 20000 });
    const qty = row.locator('input[type="number"]');
    await expect(qty).toHaveValue('3');
    await expect(row).toContainText('= 6.00');

    const plus = row.getByRole('button', { name: /Increase quantity|수량 늘리기/ });
    const minus = row.getByRole('button', { name: /Decrease quantity|수량 줄이기/ });
    await plus.click();
    await expect(qty).toHaveValue('4', { timeout: 10000 });
    await expect(row).toContainText('= 8.00');
    if (process.env.STGQTY_SHOT) await row.screenshot({ path: `${process.env.STGQTY_SHOT}/row-${vp.w}.png` });
    let it = await M.PurchaseOrderItem.findByPk(X.item.id);
    const host = it.purchase_order_id;   // 합쳐졌으면 다른 초안
    let po = await M.PurchaseOrder.findByPk(host);
    const others = (await M.PurchaseOrderItem.findAll({ where: { purchase_order_id: host } }))
      .filter(r => r.id !== X.item.id).reduce((a, r) => a + Math.round(Number(r.quantity_ordered) * Number(r.unit_price) * 100) / 100, 0);
    expect(Number(it.quantity_ordered)).toBe(4);
    expect(Number(po.subtotal)).toBeCloseTo(others + 8, 2);

    await minus.click();
    await expect(qty).toHaveValue('3', { timeout: 10000 });
    await expect(row).toContainText('= 6.00');

    await qty.fill('10');
    await qty.press('Enter');
    await expect(row).toContainText('= 20.00', { timeout: 10000 });
    po = await M.PurchaseOrder.findByPk(host);
    expect(Number(po.subtotal)).toBeCloseTo(others + 20, 2);
    expect(Number(po.total_amount)).toBeCloseTo(Number(po.subtotal) + Number(po.tax_amount || 0) + Number(po.delivery_fee || 0), 2);

    // 최소주문(2) 아래 — 서버가 막고 오류 창 · 수량 그대로
    await qty.fill('1');
    await qty.press('Enter');
    await expect(page.getByRole('button', { name: /^OK$/ })).toBeVisible({ timeout: 10000 });
    await expect(qty).toHaveValue('10', { timeout: 10000 });
    it = await M.PurchaseOrderItem.findByPk(X.item.id);
    expect(Number(it.quantity_ordered)).toBe(10);

    expect(errors).toEqual([]);
  });
}
