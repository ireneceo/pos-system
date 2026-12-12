// @ts-check
/**
 * 2026-12-12 Fable 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §9-4 — 한 번에 배송완료.
 *   데모 브랜드 판매자(demo-brand@)로: 첫 화면 = «할 일» → 확정 주문 «배송완료» → 창(제목·안내·운송사 필수 아님)
 *   → 줄이 «할 일» 에서 빠지고 «고객 확인 대기» 탭에 «자동 완료 …» 와 함께 보임
 *   → 월 정산 매장 줄 «월 정산» · 직영 매장 줄 «직영 · 결제 없음» → «결제 관리 →» 가 «받을 돈» 보기로 열림.
 * 시험 주문은 매 실행 새로 만들고 끝나면 지운다(재고·청구서 포함). 데모 매장 38 의 결제 조건은 잠깐 «직영»으로 두고 원복한다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let seller = null;
let origTerms;           // 매장 38 brand_billing_terms 원본(문자열 그대로)
let ok = false;
const made = [];         // { po, bp, buyerProd, isp }

async function makeConfirmedPo(tag) {
  const [cat] = await Q('SELECT name FROM categories WHERE restaurant_id = 38 LIMIT 1');
  const stamp = Date.now() % 1000000;
  const bp = await M.BrandProduct.create({
    owner_user_id: seller.id, name: `ZZ-E2E-OSD-${tag}-${stamp}`, unit: 'pack', stock_unit: 'pack',
    base_quantity: 1, unit_price: 2, min_order_quantity: 1, is_active: true, current_stock: 20,
    sku: 'ZZ-OSD-' + Math.random().toString(36).slice(2, 8),
  });
  const buyerProd = await M.Product.create({
    restaurant_id: 38, name: `ZZ-E2E-OSD-BUY-${tag}-${stamp}`, category: cat.name,
    price: 3, is_active: true, current_stock: 0, stock_unit: 'pack', track_stock: false,
  });
  const isp = await M.IngredientSellerProduct.create({
    product_id: buyerProd.id, seller_type: 'brand', seller_entity_id: 17,
    seller_product_id: bp.id, unit_price: 2, unit_conversion: 1, is_preferred: true, is_active: true,
  });
  const po = await M.PurchaseOrder.create({
    po_number: `ZZ-E2E-OSD-${tag}-${stamp}`, entity_type: 'restaurant', entity_id: 38,
    seller_type: 'brand', seller_entity_id: 17, status: 'confirmed',
    subtotal: 6, tax_amount: 0, total_amount: 6, currency: 'MYR', created_by_user_id: seller.id,
  });
  await M.PurchaseOrderItem.create({
    purchase_order_id: po.id, product_id: buyerProd.id, ingredient_seller_product_id: isp.id,
    quantity_ordered: 3, unit: 'pack', unit_price: 2, line_total: 6, unit_conversion: 1,
  });
  const x = { po, bp, buyerProd, isp };
  made.push(x);
  return x;
}

async function makeMonthlyPo(tag) {
  // 매장 39(데모 브랜드 10 · 월 정산서) → 판매자 브랜드 10. 품목 없이 줄만(표시 확인용)
  const po = await M.PurchaseOrder.create({
    po_number: `ZZ-E2E-OSD-M-${tag}-${Date.now() % 1000000}`, entity_type: 'restaurant', entity_id: 39,
    seller_type: 'brand', seller_entity_id: 10, status: 'submitted',
    subtotal: 1, tax_amount: 0, total_amount: 1, currency: 'MYR', created_by_user_id: seller.id,
  });
  made.push({ po });
  return po;
}

async function cleanup(x) {
  const ids = [x.po.id];
  for (let i = 0; i < 25; i++) {   // 배송완료 청구서는 커밋 뒤 붙는다 — 붙을 때까지 잠깐
    const [p] = await Q('SELECT status, trade_invoice_id t FROM purchase_orders WHERE id = :i', { i: x.po.id });
    if (!p || p.t || !['delivered', 'received'].includes(p.status)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  const inv = (await Q('SELECT trade_invoice_id t FROM purchase_orders WHERE id IN (:ids)', { ids })).map(r => r.t).filter(Boolean);
  if (inv.length) {
    await sequelize.query('DELETE FROM invoice_items WHERE invoice_id IN (:ids)', { replacements: { ids: inv } });
    await sequelize.query('DELETE FROM invoices WHERE id IN (:ids)', { replacements: { ids: inv } });
  }
  for (const tbl of ['purchase_order_items', 'purchase_order_returns', 'inventory_transactions', 'cash_movements', 'inventory_batches']) {
    await sequelize.query(`DELETE FROM \`${tbl}\` WHERE purchase_order_id IN (:ids)`, { replacements: { ids } }).catch(() => {});
  }
  await sequelize.query('DELETE FROM purchase_orders WHERE id IN (:ids)', { replacements: { ids } });
  if (x.bp) await sequelize.query('DELETE FROM inventory_transactions WHERE brand_product_id = :i', { replacements: { i: x.bp.id } }).catch(() => {});
  if (x.isp) await M.IngredientSellerProduct.destroy({ where: { id: x.isp.id }, force: true }).catch(() => {});
  if (x.bp) await M.BrandProduct.destroy({ where: { id: x.bp.id }, force: true }).catch(() => {});
  if (x.buyerProd) await M.Product.destroy({ where: { id: x.buyerProd.id }, force: true }).catch(() => {});
}

test.beforeAll(async () => {
  [seller] = await Q("SELECT id FROM users WHERE email = 'demo-brand@purplehere.com'");
  const [r38] = await Q('SELECT is_demo, brand_id, brand_billing_terms t FROM restaurants WHERE id = 38');
  const [r39] = await Q("SELECT is_demo, brand_id, JSON_UNQUOTE(JSON_EXTRACT(brand_billing_terms,'$.invoice_cycle')) c FROM restaurants WHERE id = 39");
  ok = !!(seller && r38 && r38.is_demo && Number(r38.brand_id) === 17 && r39 && r39.is_demo && Number(r39.brand_id) === 10 && r39.c === 'monthly_soa');
  if (!ok) return;
  origTerms = r38.t === undefined ? null : r38.t;
  const base = origTerms == null ? {} : (typeof origTerms === 'string' ? JSON.parse(origTerms) : origTerms);
  await sequelize.query('UPDATE restaurants SET brand_billing_terms = :v WHERE id = 38',
    { replacements: { v: JSON.stringify({ ...base, terms: 'INTERNAL', invoice_cycle: 'immediate' }) } });
});

test.afterAll(async () => {
  for (const x of made) { try { await cleanup(x); } catch (e) { console.log('정리 실패', x.po && x.po.id, e.message); } }
  if (ok) {
    const v = origTerms == null ? null : (typeof origTerms === 'string' ? origTerms : JSON.stringify(origTerms));
    await sequelize.query('UPDATE restaurants SET brand_billing_terms = :v WHERE id = 38', { replacements: { v } });
  }
  await sequelize.close().catch(() => {});
});

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`한 번에 배송완료 · 할 일 탭 · 결제 꼬리표 · 결제 관리 링크 (${vp.w}px)`, async ({ page }) => {
    test.skip(!ok, '데모 매장 38·39 / 데모 브랜드 판매자 픽스처 없음');
    const phone = vp.w < 769;
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const A = await makeConfirmedPo(String(vp.w));
    const B = await makeMonthlyPo(String(vp.w));
    const token = jwt.sign({ userId: seller.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
    await page.context().addInitScript((t) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Brand General');
      try { localStorage.removeItem('incomingOrdersView'); } catch (_) {}
    }, token);

    await page.goto('/pos/brand/general/incoming-orders', { waitUntil: 'networkidle' });
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible().catch(() => false)) await notNow.click();
    const listBtn = page.getByRole('button', { name: 'List', exact: true });
    if (await listBtn.isVisible().catch(() => false)) await listBtn.click();

    // 첫 화면 = «할 일» (주소에 tab 없이) — 확정 주문·새 주문 둘 다 보임
    const rowOf = (po) => phone ? page.getByTestId(`phone-order-${po.id}`) : page.locator('tr', { hasText: po.po_number });
    await expect(rowOf(A.po)).toBeVisible();
    await expect(rowOf(B)).toBeVisible();
    // 결제 꼬리표 — 직영(매장 38 잠깐 INTERNAL) · 월 정산(매장 39)
    await expect(rowOf(A.po)).toContainText('Internal · no payment');
    await expect(rowOf(B)).toContainText('Monthly statement');
    await expect(rowOf(B)).not.toContainText('Unpaid');
    await page.screenshot({ path: `/tmp/e2e-osd-todo-${vp.w}.png` });

    // «배송완료» → 창
    if (phone) await page.getByTestId(`phone-order-primary-${A.po.id}`).click();
    else await rowOf(A.po).getByRole('button', { name: 'Mark delivered', exact: true }).click();
    await expect(page.getByText('Mark as delivered', { exact: true })).toBeVisible();
    await expect(page.getByTestId('ship-after-note')).toContainText('completes automatically');
    await expect(page.getByText('Carrier *', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: `/tmp/e2e-osd-modal-${vp.w}.png` });
    const shipResp = page.waitForResponse(r => r.url().includes(`/api/seller-orders/${A.po.id}/ship`) && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Mark delivered', exact: true }).last().click();
    const resp = await shipResp;
    expect(resp.status()).toBe(200);
    expect((await resp.json()).data.status).toBe('delivered');

    // «할 일» 에서 빠짐 → «고객 확인 대기» 탭에 자동 완료 안내와 함께
    await expect(rowOf(A.po)).toHaveCount(0);
    await page.getByText('Awaiting buyer', { exact: false }).first().click();
    await expect(page).toHaveURL(/tab=delivered/);
    await expect(rowOf(A.po)).toBeVisible();
    if (phone) await rowOf(A.po).click();
    await expect(rowOf(A.po)).toContainText('Auto-completes');
    if (!phone) await expect(rowOf(A.po).getByRole('button', { name: 'Mark delivered', exact: true })).toHaveCount(0);
    else await expect(page.getByTestId(`phone-order-primary-${A.po.id}`)).toHaveCount(0);
    await page.screenshot({ path: `/tmp/e2e-osd-delivered-${vp.w}.png` });

    // 결제 관리 → 청구서 «받을 돈» 보기
    await page.getByTestId('incoming-orders-payments-link').click();
    await expect(page).toHaveURL(/\/pos\/brand\/trade-invoices\?view=collect/);
    await expect(page.getByTestId('trade-invoices-collect-hint')).toBeVisible();
    await expect(page.getByTestId('trade-invoices-view-collect')).toHaveAttribute('aria-pressed', 'true');
    const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(noScroll).toBe(true);
    await page.screenshot({ path: `/tmp/e2e-osd-collect-${vp.w}.png` });
    expect(errors).toEqual([]);
  });
}
