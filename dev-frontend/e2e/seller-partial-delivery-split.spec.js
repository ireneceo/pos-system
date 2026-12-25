// @ts-check
/**
 * 2026-12-25 Fable 설계 .claude/fable-design-20261225-partial-delivery-split.md §5·§7 — 일부 배송 나누기 화면.
 *   판매자 «배송완료» 창: 10개 중 7개 → «나중에 보냄» → 이어진 주문 -B1 · 꼬리표로 오감 → «못 보냄» 은 이유가 있어야 눌림
 *   → 구매자 발주 상세에 이어진 주문 줄. 결제된 주문은 수량 칸 없이 옛 방식.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const M = require('/var/www/dev-backend/models');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const SHOT = process.env.SPLIT_SHOT_DIR;
let seller = null, buyer = null, ok = false;
const made = [];

async function makePo(tag, extra = {}) {
  const [cat] = await Q('SELECT name FROM categories WHERE restaurant_id = 38 LIMIT 1');
  const stamp = Date.now() % 1000000;
  const bp = await M.BrandProduct.create({ owner_user_id: seller.id, name: `ZZ-E2E-SPL-${tag}-${stamp}`, unit: 'pack', stock_unit: 'pack', base_quantity: 1,
    unit_price: 2, min_order_quantity: 1, is_active: true, current_stock: 50, sku: 'ZZ-SPL-' + Math.random().toString(36).slice(2, 8) });
  const buyerProd = await M.Product.create({ restaurant_id: 38, name: `ZZ-E2E-SPL-BUY-${tag}-${stamp}`, category: cat.name, price: 3, is_active: true, current_stock: 0, stock_unit: 'pack', track_stock: false });
  const isp = await M.IngredientSellerProduct.create({ product_id: buyerProd.id, seller_type: 'brand', seller_entity_id: 17, seller_product_id: bp.id, unit_price: 2, unit_conversion: 1, is_preferred: true, is_active: true });
  const po = await M.PurchaseOrder.create({ po_number: `ZZ-E2E-SPL-${tag}-${stamp}`, entity_type: 'restaurant', entity_id: 38, seller_type: 'brand', seller_entity_id: 17,
    status: 'confirmed', submitted_at: new Date(), confirmed_at: new Date(), subtotal: 20, tax_amount: 0, total_amount: 20, currency: 'MYR', created_by_user_id: seller.id, ...extra });
  await M.PurchaseOrderItem.create({ purchase_order_id: po.id, product_id: buyerProd.id, ingredient_seller_product_id: isp.id, quantity_ordered: 10, unit: 'pack', unit_price: 2, line_total: 20, unit_conversion: 1, description: 'Split item' });
  made.push({ po, bp, buyerProd, isp });
  return po;
}

async function cleanup(x) {
  const rows = () => Q('SELECT id, status, trade_invoice_id t FROM purchase_orders WHERE id = :i OR split_root_po_id = :i ORDER BY id DESC', { i: x.po.id });
  let ps = await rows();
  for (let i = 0; i < 25 && ps.some(p => !p.t && ['delivered', 'received'].includes(p.status)); i++) { await new Promise(r => setTimeout(r, 200)); ps = await rows(); }
  const ids = ps.map(p => p.id), inv = ps.map(p => p.t).filter(Boolean);
  if (inv.length) {
    await sequelize.query('DELETE FROM invoice_items WHERE invoice_id IN (:ids)', { replacements: { ids: inv } });
    await sequelize.query('DELETE FROM invoices WHERE id IN (:ids)', { replacements: { ids: inv } });
  }
  for (const tbl of ['purchase_order_items', 'inventory_transactions', 'inventory_batches']) await sequelize.query(`DELETE FROM \`${tbl}\` WHERE purchase_order_id IN (:ids)`, { replacements: { ids } }).catch(() => {});
  await sequelize.query('DELETE FROM purchase_orders WHERE id IN (:ids)', { replacements: { ids } });
  await sequelize.query('DELETE FROM inventory_transactions WHERE brand_product_id = :i', { replacements: { i: x.bp.id } }).catch(() => {});
  await x.isp.destroy({ force: true }); await x.bp.destroy({ force: true }); await x.buyerProd.destroy({ force: true });
}

const login = async (page, uid, role) => {
  const token = jwt.sign({ userId: uid }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript(([t, r]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); }, [token, role]);
};

test.beforeAll(async () => {
  [seller] = await Q("SELECT id FROM users WHERE email = 'demo-brand@purplehere.com'");
  [buyer] = await Q("SELECT id FROM users WHERE email = 'demo-restaurant@purplehere.com'");
  const [r38] = await Q('SELECT is_demo, brand_id FROM restaurants WHERE id = 38');
  ok = !!(seller && buyer && r38 && r38.is_demo && Number(r38.brand_id) === 17);
});
test.afterAll(async () => {
  for (const x of made) { try { await cleanup(x); } catch (e) { console.log('정리 실패', x.po && x.po.id, e.message); } }
  await sequelize.close().catch(() => {});
});

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`일부 배송 → 이어진 주문 · 못 보냄 · 결제된 주문 (${vp.w}px)`, async ({ page, browser }) => {
    test.skip(!ok, '데모 매장 38 / 데모 브랜드 판매자 없음');
    const phone = vp.w < 769;
    const shot = (n) => (SHOT ? page.screenshot({ path: `${SHOT}/${n}-${vp.w}.png` }) : null);
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const A = await makePo(`A${vp.w}`), P = await makePo(`P${vp.w}`, { payment_status: 'paid', payment_method: 'bank_transfer', paid_at: new Date() });
    await login(page, seller.id, 'Brand General');
    await page.goto('/pos/brand/general/incoming-orders', { waitUntil: 'networkidle' });
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible().catch(() => false)) await notNow.click();
    const listBtn = page.getByRole('button', { name: 'List', exact: true });
    if (await listBtn.isVisible().catch(() => false)) await listBtn.click();
    const rowOf = (id, no) => phone ? page.getByTestId(`phone-order-${id}`) : page.locator('tr').filter({ has: page.locator('strong', { hasText: new RegExp(`^${no}$`) }) });
    const openShip = async (id, no) => {
      if (phone) await page.getByTestId(`phone-order-primary-${id}`).click();
      else await rowOf(id, no).getByRole('button', { name: 'Mark delivered', exact: true }).click();
      await expect(page.getByTestId('ship-lines')).toBeVisible();
    };
    const submit = page.getByRole('button', { name: 'Mark delivered', exact: true }).last();
    const qty = page.getByTestId('ship-line').locator('input[type=number]');

    // 결제된 주문 — 수량 칸 없음(옛 방식)
    await openShip(P.id, P.po_number);
    await expect(qty).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();

    // 한 품목 주문도 표가 보인다 · 기본 전량이면 «남은 것» 칸 없음
    await openShip(A.id, A.po_number);
    await expect(qty).toHaveValue('10');
    await expect(page.getByTestId('ship-rest')).toHaveCount(0);
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Less', exact: true }).click();
    await expect(qty).toHaveValue('7');
    await expect(page.getByTestId('ship-rest')).toContainText(`${A.po_number}-B1`);
    await shot('later');
    // 못 보냄 — 이유 없으면 잠김
    await page.getByRole('radio', { name: /Can't supply/ }).check();
    await expect(submit).toBeDisabled();
    await page.getByTestId('ship-drop-reason').fill('Out of stock');
    await expect(submit).toBeEnabled();
    await shot('drop');
    // 체크 해제 = 0 → 보낼 것 없음 → 잠김 · 다시 체크 = 전량
    await page.getByTestId('ship-line').locator('input[type=checkbox]').uncheck();
    await expect(submit).toBeDisabled();
    await page.getByTestId('ship-line').locator('input[type=checkbox]').check();
    await qty.fill('7'); await qty.blur();
    await page.getByRole('radio', { name: /Send later/ }).check();
    // 가로로 넘치지 않는다
    expect(await page.getByTestId('ship-lines').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const resp = page.waitForResponse(r => r.url().includes(`/api/seller-orders/${A.id}/ship`));
    await submit.click();
    const body = await (await resp).json();
    expect(body.data.status).toBe('delivered');
    const child = body.data.split.child;
    expect(child.po_number).toBe(`${A.po_number}-B1`);
    await expect(page.getByText(`continues on order ${child.po_number}`)).toBeVisible();
    await page.getByRole('button', { name: /^(OK|Close|Confirm)$/ }).last().click();

    // 할 일 — 처음 주문은 빠지고 이어진 주문이 꼬리표와 함께
    await expect(rowOf(child.id, child.po_number)).toBeVisible();
    await expect(rowOf(A.id, A.po_number)).toHaveCount(0);
    await expect(rowOf(child.id, child.po_number).getByTestId('split-order-tag')).toContainText(`↳ ${A.po_number}`);
    await shot('list');
    // 꼬리표가 표를 넓히지 않는다 — 이어진 주문 줄의 번호 칸이 보통 줄 번호 길이보다 넓어지지 않음
    if (!phone) expect(await page.locator('table').first().evaluate(el => el.scrollWidth - el.parentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (!phone) {
      await rowOf(child.id, child.po_number).getByTestId('split-order-tag').getByRole('link').click();
      await expect(page.getByTestId('split-order-tag').filter({ hasText: `→ ${child.po_number}` }).last()).toBeVisible();
      await shot('detail');
    }

    // 구매자 발주 상세
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, baseURL: test.info().project.use.baseURL });
    const bp = await ctx.newPage(); bp.on('pageerror', (e) => errors.push('buyer: ' + e.message));
    await login(bp, buyer.id, 'Restaurant Admin');
    await bp.goto(`/pos/purchase-orders/${A.id}`, { waitUntil: 'networkidle' });
    await expect(bp.getByTestId('split-order-tag')).toContainText(child.po_number);
    await expect(bp.getByText(/the rest continues on a linked order|남은 품목은 이어진 주문으로/)).toBeVisible();
    await expect(bp.getByText(/Split item: ?10 pack/)).toBeVisible();   // 띠에 품목 이름(«-» 아님)
    if (SHOT) await bp.screenshot({ path: `${SHOT}/buyer-${vp.w}.png` });
    await bp.getByTestId('split-order-tag').getByRole('link').click();
    await expect(bp).toHaveURL(new RegExp(`/pos/purchase-orders/${child.id}`));
    await expect(bp.getByTestId('split-order-tag')).toContainText(`↳ ${A.po_number}`);
    await ctx.close();
    expect(errors).toEqual([]);
  });
}
