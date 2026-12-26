// @ts-check
/**
 * 받은 양이 주문과 다를 때 — «받은 수량 확인» 창 (2026-12-25 Irene «받은게 다를 수도 있어 … ui ux쉽게»)
 *   설계 .claude/fable-design-20261225-po-receive-different-qty.md §5-13. 데모 매장 38 만 · 만든 발주·재료는 끝에 지운다.
 *   RCV_SHOT_DIR 을 주면 사진을 남긴다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const { PurchaseOrder, PurchaseOrderItem, Ingredient, SupplierCompany, User } = require('/var/www/dev-backend/models');

const SHOT = process.env.RCV_SHOT_DIR || '';
const STORE = 38;
const TAG = 'ZZ-E2E-RCV';
let ra; let sup; const poIds = []; const ingIds = [];

test.beforeAll(async () => {
  ra = await User.findOne({ where: { email: 'demo-restaurant@purplehere.com' }, attributes: ['id'] });
  sup = await User.findOne({ where: { email: 'demo-supplier@purplehere.com' }, attributes: ['id', 'supplier_company_id'] });
});
test.afterAll(async () => {
  const run = (sql, ids) => (ids.length ? sequelize.query(sql, { replacements: { ids } }) : null);
  await new Promise(r => setTimeout(r, 1500));   // 청구서는 커밋 뒤에 붙는다
  const pos = poIds.length ? await PurchaseOrder.findAll({ where: { id: poIds }, attributes: ['trade_invoice_id'], raw: true }) : [];
  const invs = pos.map(p => p.trade_invoice_id).filter(Boolean);
  await run('DELETE FROM invoice_items WHERE invoice_id IN (:ids)', invs);
  await run('DELETE FROM invoices WHERE id IN (:ids)', invs);
  for (const t of ['purchase_order_items', 'purchase_order_refunds', 'cash_movements', 'purchase_order_returns', 'inventory_transactions', 'inventory_batches']) await run(`DELETE FROM ${t} WHERE purchase_order_id IN (:ids)`, poIds);
  await run('DELETE FROM purchase_orders WHERE id IN (:ids)', poIds);
  await run('DELETE FROM ingredients WHERE id IN (:ids)', ingIds);
  await sequelize.close().catch(() => {});
});

async function makePo(external, n = 9) {
  // 계정 있는 판매자 = 데모 공급업체(판매자 화면까지 연다)
  const sc = external ? await SupplierCompany.findOne({ where: { is_system_registered: false }, attributes: ['id'] }) : { id: sup.supplier_company_id };
  const stamp = String(Date.now()).slice(-8) + poIds.length;
  const po = await PurchaseOrder.create({ po_number: `${TAG}-${stamp}`, entity_type: 'restaurant', entity_id: STORE, seller_type: 'supplier', seller_entity_id: sc.id,
    status: 'submitted', submitted_at: new Date(), created_by_user_id: ra.id, currency: 'MYR', subtotal: n * 50, total_amount: n * 50 });
  poIds.push(po.id);
  for (let i = 0; i < n; i++) {
    const name = i === 1 ? `${TAG} Frozen Marinated Boneless Chicken Thigh Large Pack ${i}` : `${TAG} Item ${i}`;
    const ing = await Ingredient.create({ owner_type: 'restaurant', restaurant_id: STORE, code: `${TAG}-${stamp}-${i}`, name, unit: 'kg', base_quantity: 1, unit_cost: 1, current_stock: 0, min_stock: 0, is_active: true });
    ingIds.push(ing.id);
    await PurchaseOrderItem.create({ purchase_order_id: po.id, ingredient_id: ing.id, description: name, quantity_ordered: 10, quantity_received: 0, unit: 'kg', unit_price: 5, unit_conversion: 1, line_total: 50 });
  }
  return po;
}
async function openAs(browser, w, h, path, lang = 'en', who = { id: ra.id, role: 'Restaurant Admin' }) {
  const phone = w <= 768;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, ignoreHTTPSErrors: true });
  const token = jwt.sign({ userId: who.id }, process.env.JWT_SECRET, { expiresIn: '20m' });
  await ctx.addInitScript(([t, l, role]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', role); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, lang, who.role]);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(path);
  return { ctx, page, errors };
}
const modal = page => page.getByTestId('receive-quantities');
const measure = page => page.evaluate(() => {
  const root = document.querySelector('[data-testid=receive-quantities]');
  const rows = [...root.querySelectorAll('[data-testid=receive-line]')];
  const overlaps = [], thin = [], cut = [], small = [];
  for (const row of rows) {
    const els = [...row.querySelectorAll('button,input')].filter(e => e.getClientRects().length);
    els.forEach((a, i) => els.slice(i + 1).forEach(b => {
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
      if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) overlaps.push(a.textContent + '|' + b.textContent);
    }));
    els.forEach(e => {
      const r = e.getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) small.push(`${Math.round(r.width)}x${Math.round(r.height)} ${e.textContent}`);
      if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) cut.push(e.textContent);
      if (r.right > innerWidth + 1 || r.left < -1) cut.push('화면 밖 ' + e.textContent);
      if (e.tagName === 'BUTTON' && e.textContent.length > 2 && r.height > 60) thin.push(e.textContent);
    });
  }
  return { heights: rows.map(r => Math.round(r.getBoundingClientRect().height)), overlaps, thin, cut, small, side: document.documentElement.scrollWidth - innerWidth };
});

for (const [w, h, max] of [[1280, 800, 72], [390, 844, 120]]) {
  test(`외부 업체 · 한 줄만 고치고 끝내기 — ${w}`, async ({ browser }) => {
    test.setTimeout(90000);
    const po = await makePo(true);
    const { ctx, page, errors } = await openAs(browser, w, h, `/pos/purchase-orders/${po.id}`);
    await page.getByRole('button', { name: 'Receive', exact: true }).first().click();
    await expect(modal(page).getByTestId('receive-line')).toHaveCount(9);
    const inputs = modal(page).locator('input[type=number]');
    expect(await inputs.evaluateAll(els => els.map(e => /** @type {HTMLInputElement} */ (e).value))).toEqual(Array(9).fill('10'));
    await expect(page.getByTestId('receive-confirm')).toHaveText('Confirm all received');
    await expect(page.getByTestId('receive-rest')).toHaveCount(0);
    const m = await measure(page); console.log('[RCV]', w, JSON.stringify(m));
    if (SHOT) await page.screenshot({ path: `${SHOT}/after-${w}-1.png` });
    expect(Math.max(...m.heights)).toBeLessThanOrEqual(max);
    expect([m.overlaps, m.thin, m.cut, m.small]).toEqual([[], [], [], []]);
    expect(m.side).toBeLessThanOrEqual(0);

    // 주문보다 많이 → 되돌림 + 안내
    await inputs.nth(0).fill('12');
    await expect(inputs.nth(0)).toHaveValue('10');
    await expect(modal(page).getByText("You can't enter more than you ordered", { exact: false })).toBeVisible();

    await inputs.nth(2).fill('7');   // 입력 1회
    await expect(modal(page).getByTestId('receive-short')).toHaveCount(1);
    await expect(modal(page).getByText('3 kg missing')).toBeVisible();
    await expect(page.getByTestId('receive-money')).toContainText(/450\.00.*435\.00/);
    const m2 = await measure(page);
    expect([m2.overlaps, m2.thin, m2.cut, m2.small]).toEqual([[], [], [], []]);
    await page.getByTestId('receive-money').scrollIntoViewIfNeeded();
    if (SHOT) await page.screenshot({ path: `${SHOT}/after-${w}-2.png` });
    await page.getByTestId('receive-confirm').click();   // 누르기: 열기 + 확인
    await expect(modal(page)).toHaveCount(0);
    await expect(page.getByText('This order was closed with the quantities actually received')).toBeVisible();
    await po.reload();
    expect([po.status, Number(po.total_amount)]).toEqual(['received', 435]);
    if (SHOT) await page.screenshot({ path: `${SHOT}/after-${w}-3.png` });
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

const SUP = () => ({ id: sup.id, role: 'Supplier Admin' });
/** 가로 넘침 · 글자 잘린 단추 · 번역 안 된 열쇠 */
const tidy = (page, testId) => page.evaluate((id) => {
  const root = document.querySelector(`[data-testid^=${id}]`);
  const els = [...root.querySelectorAll('button,label,strong,div,p')].filter(e => e.getClientRects().length);
  return {
    cut: els.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1); }).map(e => e.textContent.slice(0, 40)),
    raw: /shortClaim\.|\{\{/.test(root.innerText), side: document.documentElement.scrollWidth - innerWidth > 0,
  };
}, testId);
const CLEAN = { cut: [], raw: false, side: false };
const receiveVia = (po, qtys) => fetch(`http://localhost:3001/api/purchase-orders/${po.id}/receive`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ userId: ra.id }, process.env.JWT_SECRET, { expiresIn: '5m' })}` },
  body: JSON.stringify({ remainder: 'close', items: qtys }),
}).then(r => r.json());
const lineIds = async po => (await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], raw: true })).map(x => x.id);

for (const [w, h] of [[1280, 800], [390, 844]]) {
  test(`계정 있는 판매자 — 매장이 끝냄 → 판매자가 신고대로 반영 → 매장 금액 (${w})`, async ({ browser }) => {
    test.setTimeout(120000);
    const po = await makePo(false, 3);
    // 매장: 7개만 받음 → «더 안 와요» 가 골라져 있고 금액 안내
    const a = await openAs(browser, w, h, `/pos/purchase-orders/${po.id}`);
    await a.page.getByRole('button', { name: 'Receive', exact: true }).first().click();
    await expect(modal(a.page).getByTestId('receive-line')).toHaveCount(3);
    await modal(a.page).locator('input[type=number]').first().fill('7');
    await expect(modal(a.page).getByRole('radio')).toHaveCount(2);
    await expect(modal(a.page).getByRole('radio').first()).toBeChecked();
    await expect(modal(a.page).getByText('ask the seller to confirm the amount', { exact: false })).toBeVisible();
    await expect(a.page.getByTestId('receive-money')).toContainText(/When the seller confirms:.*150\.00.*135\.00/);
    await a.page.getByTestId('receive-money').scrollIntoViewIfNeeded();
    if (SHOT) await a.page.screenshot({ path: `${SHOT}/s2-${w}-1-store-window.png` });
    await a.page.getByTestId('receive-confirm').click();
    await expect(modal(a.page)).toHaveCount(0);
    await expect(a.page.getByTestId('short-claim-open')).toContainText('1 item(s) short');
    expect(await tidy(a.page, 'short-claim-open')).toEqual(CLEAN);
    if (SHOT) await a.page.screenshot({ path: `${SHOT}/s2-${w}-2-store-waiting.png` });
    await po.reload();
    expect([po.status, po.short_claim_state, Number(po.total_amount)]).toEqual(['received', 'open', 150]);

    // 판매자: 할 일 링크 주소(걸러 본 목록) → 상세 → 신고대로 반영
    const b = await openAs(browser, w, h, '/pos/supplier/orders?short_claim=open', 'en', SUP());
    await expect(b.page.getByTestId('incoming-orders-short-claims')).toBeVisible();
    await expect(b.page.getByTestId('incoming-orders-short-claims')).toBeInViewport({ ratio: 1 });   // 폰에서도 켜진 탭이 보인다
    if (w <= 768) {
      const btn = b.page.getByRole('button', { name: 'Review shortage' }).first();
      if (!(await btn.isVisible().catch(() => false))) await b.page.getByText(po.po_number).first().click();
      await btn.click();
    } else await b.page.getByText(po.po_number).first().click();
    const panel = b.page.getByTestId('seller-short-claim-open');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('seller-short-line')).toHaveCount(1);
    await expect(panel).toContainText('3 kg missing');
    await expect(b.page.getByTestId('seller-short-effect')).toContainText('15.00');
    expect(await tidy(b.page, 'seller-short-claim-open')).toEqual(CLEAN);
    await b.page.waitForTimeout(400);
    if (SHOT) await b.page.screenshot({ path: `${SHOT}/s2-${w}-3-seller.png` });
    await panel.getByRole('button', { name: 'Apply as reported' }).click();
    await expect(b.page.getByTestId('seller-short-send')).toBeVisible();
    if (SHOT) await b.page.screenshot({ path: `${SHOT}/s2-${w}-4-seller-confirm.png` });
    await b.page.getByTestId('seller-short-send').click();
    await expect(b.page.getByTestId('seller-short-claim-accepted')).toBeVisible();
    await po.reload();
    expect([po.short_claim_state, Number(po.total_amount)]).toEqual(['accepted', 135]);

    await a.page.reload();
    await expect(a.page.getByTestId('short-claim-accepted')).toContainText(/150\.00.*135\.00/);
    if (SHOT) await a.page.screenshot({ path: `${SHOT}/s2-${w}-5-store-done.png` });
    expect([a.errors, b.errors]).toEqual([[], []]);
    await a.ctx.close(); await b.ctx.close();
  });
}

test('판매자 «그대로 둠» → 매장에 사유 · 결제된 주문은 «돌려받을 돈» · 목록 표식', async ({ browser }) => {
  test.setTimeout(120000);
  // 그대로 둠
  const po = await makePo(false, 3);
  let ids = await lineIds(po);
  expect((await receiveVia(po, ids.map((id, i) => ({ item_id: id, quantity_received: i ? 10 : 8 })))).success).toBe(true);
  const l = await openAs(browser, 1280, 800, '/pos/purchase-orders/history');
  await expect(l.page.locator('tr', { hasText: po.po_number }).getByTestId('short-claim-tag')).toHaveText('Waiting for seller to confirm');
  await l.ctx.close();
  const b = await openAs(browser, 1280, 800, '/pos/supplier/orders?short_claim=open', 'en', SUP());
  const row = b.page.locator('tr', { hasText: po.po_number });
  await expect(row.getByTestId('seller-short-tag')).toContainText('Shortage reported · 1');
  if (SHOT) await b.page.screenshot({ path: `${SHOT}/s2-list-seller.png` });
  await b.page.getByText(po.po_number).first().click();
  await b.page.getByTestId('seller-short-claim-open').getByRole('button', { name: 'Keep as it is' }).click();
  await expect(b.page.getByTestId('seller-short-send')).toBeDisabled();
  await b.page.locator('textarea').last().fill('All ten were delivered');
  if (SHOT) await b.page.screenshot({ path: `${SHOT}/s2-decline.png` });
  await b.page.getByTestId('seller-short-send').click();
  await expect(b.page.getByTestId('seller-short-claim-declined')).toContainText('All ten were delivered');
  await b.ctx.close();
  const a = await openAs(browser, 1280, 800, `/pos/purchase-orders/${po.id}`);
  await expect(a.page.getByTestId('short-claim-declined')).toContainText('All ten were delivered');
  await a.ctx.close();

  // 결제된 주문
  const po2 = await makePo(false, 3);
  await po2.update({ status: 'delivered', payment_status: 'paid', payment_method: 'bank_transfer', paid_at: new Date() });
  const c = await openAs(browser, 390, 844, `/pos/purchase-orders/${po2.id}`);
  await c.page.getByRole('button', { name: 'Receive', exact: true }).first().click();
  await modal(c.page).locator('input[type=number]').first().fill('7');
  await expect(c.page.getByTestId('receive-money')).toContainText(/already|This order is paid.*15\.00/);
  await c.page.getByTestId('receive-confirm').click();
  await expect(c.page.getByTestId('short-claim-open')).toBeVisible();
  const r = await fetch(`http://localhost:3001/api/seller-orders/${po2.id}/short-claim`, { method: 'POST', body: JSON.stringify({ action: 'accept' }),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt.sign({ userId: sup.id }, process.env.JWT_SECRET, { expiresIn: '5m' })}` } }).then(x => x.json());
  expect(r.data?.settlement).toBe('refund');
  await c.page.reload();
  await expect(c.page.getByTestId('short-claim-accepted')).toContainText('15.00');
  await expect(c.page.getByText(/Returned or missing −.*15\.00.*To pay/)).toBeVisible();   // «낼 돈» 이 같이 보인다
  if (SHOT) await c.page.screenshot({ path: `${SHOT}/s2-refund-store.png`, fullPage: true });
  expect(c.errors).toEqual([]);
  await c.ctx.close();
});

test('전부 «못 받음» + «나중에 와요» = 확인 막힘 + 안내 (외부·계정 있는 판매자)', async ({ browser }) => {
  test.setTimeout(90000);
  for (const external of [true, false]) {
    const po = await makePo(external, 3);
    const { ctx, page } = await openAs(browser, 390, 844, `/pos/purchase-orders/${po.id}`);
    await page.getByRole('button', { name: 'Receive', exact: true }).first().click();
    await expect(modal(page).getByTestId('receive-line')).toHaveCount(3);
    for (let i = 0; i < 3; i++) await modal(page).getByRole('button', { name: 'Not received' }).nth(i).click();
    await modal(page).getByRole('radio').nth(1).check();
    await expect(page.getByTestId('receive-nothing')).toBeVisible();
    await expect(page.getByTestId('receive-confirm')).toBeDisabled();
    await modal(page).locator('input[type=number]').first().fill('1');
    await expect(page.getByTestId('receive-nothing')).toHaveCount(0);
    await expect(page.getByTestId('receive-confirm')).toBeEnabled();
    await ctx.close();
  }
});

for (const lang of ['ko', 'zh', 'ms']) {
  test(`글자 잘림 없음 — ${lang} 390·1280`, async ({ browser }) => {
    test.setTimeout(90000);
    const po = await makePo(true, 3);
    for (const [w, h] of [[390, 844], [1280, 800]]) {
      const { ctx, page } = await openAs(browser, w, h, 'about:blank', lang);
      // 번역 묶음 하나를 늦춰 «고친 뒤에 번역이 도착» 을 만든다 — 고친 수량이 지워지면 안 된다
      await page.route(/locales\/.*(common|purchaseOrders).*\.json/, async route => { await new Promise(r => setTimeout(r, 1500)); await route.continue(); });
      await page.goto(`/pos/purchase-orders/${po.id}`);
      await page.locator('button', { hasText: { ko: /^수령$/, zh: /^收货$/, ms: /^Terima$/ }[lang] }).first().click();
      await expect(modal(page).getByTestId('receive-line')).toHaveCount(3);
      await modal(page).locator('input[type=number]').first().fill('4');
      await expect(page.getByTestId('receive-money')).toBeVisible();
      await page.waitForTimeout(1200);
      await expect(modal(page).locator('input[type=number]').first()).toHaveValue('4');
      const m = await measure(page);
      if (SHOT) await page.screenshot({ path: `${SHOT}/after-${lang}-${w}.png` });
      expect([m.overlaps, m.thin, m.cut, m.small, m.side <= 0], `${lang} ${w} ${JSON.stringify(m)}`).toEqual([[], [], [], [], true]);
      expect(await modal(page).innerText()).not.toMatch(/receive\.|\{\{/);
      await ctx.close();
    }
    // 계정 있는 판매자 — 매장 띠 · 판매자 구역·확인 창
    const reg = await makePo(false, 2);
    await reg.update({ status: 'delivered', shipped_at: new Date() });   // 보낸 기록이 있어야 «우리 재고» 고르기가 나온다
    const ids = await lineIds(reg);
    expect((await receiveVia(reg, ids.map((id, i) => ({ item_id: id, quantity_received: i ? 10 : 6, shortfall_reason: i ? undefined : 'damaged' })))).success).toBe(true);
    const a = await openAs(browser, 390, 844, `/pos/purchase-orders/${reg.id}`, lang);
    await expect(a.page.getByTestId('short-claim-open')).toBeVisible();
    expect(await tidy(a.page, 'short-claim-open')).toEqual(CLEAN);
    if (SHOT) await a.page.screenshot({ path: `${SHOT}/s2-${lang}-store.png` });
    await a.ctx.close();
    const b = await openAs(browser, 1280, 800, '/pos/supplier/orders?short_claim=open', lang, SUP());
    await b.page.getByText(reg.po_number).first().click();
    await expect(b.page.getByTestId('seller-short-claim-open')).toBeVisible();
    expect(await tidy(b.page, 'seller-short-claim-open')).toEqual(CLEAN);
    await b.page.getByTestId('seller-short-claim-open').getByRole('button').first().click();
    await expect(b.page.locator('input[name=short-stock]').nth(1)).toBeChecked();   // 파손이면 «우리 재고는 그대로» 가 기본
    if (SHOT) await b.page.screenshot({ path: `${SHOT}/s2-${lang}-seller.png` });
    await b.ctx.close();
  });
}
