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
let ra; const poIds = []; const ingIds = [];

test.beforeAll(async () => {
  ra = await User.findOne({ where: { email: 'demo-restaurant@purplehere.com' }, attributes: ['id'] });
});
test.afterAll(async () => {
  const run = (sql, ids) => (ids.length ? sequelize.query(sql, { replacements: { ids } }) : null);
  await new Promise(r => setTimeout(r, 1500));   // 청구서는 커밋 뒤에 붙는다
  const pos = poIds.length ? await PurchaseOrder.findAll({ where: { id: poIds }, attributes: ['trade_invoice_id'], raw: true }) : [];
  const invs = pos.map(p => p.trade_invoice_id).filter(Boolean);
  await run('DELETE FROM invoice_items WHERE invoice_id IN (:ids)', invs);
  await run('DELETE FROM invoices WHERE id IN (:ids)', invs);
  for (const t of ['purchase_order_items', 'purchase_order_returns', 'inventory_transactions', 'inventory_batches']) await run(`DELETE FROM ${t} WHERE purchase_order_id IN (:ids)`, poIds);
  await run('DELETE FROM purchase_orders WHERE id IN (:ids)', poIds);
  await run('DELETE FROM ingredients WHERE id IN (:ids)', ingIds);
  await sequelize.close().catch(() => {});
});

async function makePo(external, n = 9) {
  const sc = await SupplierCompany.findOne({ where: { is_system_registered: !external }, attributes: ['id'] });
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
async function openAs(browser, w, h, path, lang = 'en') {
  const phone = w <= 768;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, ignoreHTTPSErrors: true });
  const token = jwt.sign({ userId: ra.id }, process.env.JWT_SECRET, { expiresIn: '20m' });
  await ctx.addInitScript(([t, l]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', l);
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, lang]);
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

test('계정 있는 판매자 — «나중에 와요» 만 · 목록에서 그 자리에 열림', async ({ browser }) => {
  test.setTimeout(90000);
  const po = await makePo(false, 3);
  const { ctx, page, errors } = await openAs(browser, 1280, 800, '/pos/purchase-orders/history');
  const row = page.locator('tr', { hasText: po.po_number });
  await row.getByRole('button', { name: 'Adjust & receive' }).click();
  await expect(modal(page).getByTestId('receive-line')).toHaveCount(3);
  await modal(page).getByRole('button', { name: 'Not received' }).first().click();
  await expect(modal(page).getByRole('radio')).toHaveCount(1);
  await expect(modal(page).getByText('This seller uses PurpleHere', { exact: false })).toBeVisible();
  if (SHOT) await page.screenshot({ path: `${SHOT}/after-registered.png` });
  await page.getByTestId('receive-confirm').click();
  await expect(modal(page)).toHaveCount(0);
  await po.reload();
  expect([po.status, Number(po.total_amount)]).toEqual(['partial_received', 150]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('전부 «못 받음» + «나중에 와요» = 확인 막힘 + 안내 (외부·계정 있는 판매자)', async ({ browser }) => {
  test.setTimeout(90000);
  for (const external of [true, false]) {
    const po = await makePo(external, 3);
    const { ctx, page } = await openAs(browser, 390, 844, `/pos/purchase-orders/${po.id}`);
    await page.getByRole('button', { name: 'Receive', exact: true }).first().click();
    await expect(modal(page).getByTestId('receive-line')).toHaveCount(3);
    for (let i = 0; i < 3; i++) await modal(page).getByRole('button', { name: 'Not received' }).nth(i).click();
    if (external) await modal(page).getByRole('radio').nth(1).check();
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
  });
}
