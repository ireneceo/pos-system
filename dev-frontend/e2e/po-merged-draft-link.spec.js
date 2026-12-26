// @ts-check
/**
 * 2026-12-26 — 식자재 60 g 확인에서 나온 두 가지. 데모 계정만 · 읽기만 한다.
 *   ① 같은 판매자 초안끼리 합쳐져 사라진 발주 번호를 열면 남은 발주로 간다(PO_MERGED)
 *   ② 브랜드 재료 카드의 가격 단위 = 판매자의 주문 단위(«5.00 /pack» · 재고 단위 g 아님)
 * 확인용 데이터(발주 152714 → 84712 · 상품 54362)가 치워졌으면 건너뛴다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const SHOT = process.env.PO_SHOT_DIR || '';
const Q = async (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let raId; let brandId; let merged; let hasProduct;
test.beforeAll(async () => {
  [{ id: raId }] = await Q('SELECT id FROM users WHERE email = :e', { e: 'demo-restaurant@purplehere.com' });
  [{ id: brandId }] = await Q('SELECT id FROM users WHERE email = :e', { e: 'demo-brand@purplehere.com' });
  [merged] = await Q(`SELECT d.id, k.id keep_id FROM purchase_orders d JOIN purchase_orders k ON k.id = JSON_EXTRACT(d.tracking_info, '$.merged_into') AND k.deleted_at IS NULL
    WHERE d.id = 152714 AND d.deleted_at IS NOT NULL`, {});
  hasProduct = (await Q('SELECT id FROM brand_products WHERE id = 54362', {})).length > 0;
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

async function open(browser, uid, role, path, w) {
  const phone = w <= 768;
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, isMobile: phone, hasTouch: phone, ignoreHTTPSErrors: true });
  const token = jwt.sign({ userId: uid }, process.env.JWT_SECRET, { expiresIn: '20m' });
  await ctx.addInitScript(([t, r]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, [token, role]);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(path);
  return { ctx, page, errors };
}
const shot = async (page, name) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };

for (const w of [1280, 390]) {
  test(`합쳐진 초안 번호 → 남은 발주 (${w})`, async ({ browser }) => {
    test.skip(!merged, '확인용 발주 없음');
    const { ctx, page, errors } = await open(browser, raId, 'Restaurant Admin', `/pos/purchase-orders/${merged.id}`, w);
    await expect(page).toHaveURL(new RegExp(`/pos/purchase-orders/${merged.keep_id}$`));
    await expect(page.getByText('Seafood Portion 60g', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Purchase order not found')).toHaveCount(0);
    await shot(page, `merged-${w}`);
    expect(errors).toEqual([]);
    await ctx.close();
  });
  test(`브랜드 재료 카드 단위 = 주문 단위 (${w})`, async ({ browser }) => {
    test.skip(!hasProduct, '확인용 상품 없음');
    const { ctx, page, errors } = await open(browser, raId, 'Restaurant Admin', '/pos/purchase-orders?tab=mine', w);
    const row = page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toContainText('5.00');
    await expect(row).toContainText('/pack');
    await expect(row).not.toContainText('/g ·');
    console.log('CARD', w, (await row.innerText()).replace(/\n/g, ' | '));
    const box = page.locator('[data-po-row]').filter({ hasText: 'Check Round Container 800ML' }).first();
    if (await box.count()) console.log('CARD', w, (await box.innerText()).replace(/\n/g, ' | '));
    await shot(page, `card-${w}`);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
// 2026-12-26 Irene «스톡에 200 g (10 g) 이런 표시는 뭐야» — 장바구니의 수량 단위와 재고 괄호도 주문 단위. 고치기 전에 담아 둔 줄도 저절로 바뀐다.
test('장바구니 — 재고 «600 g (10 pack)» · 옛 줄(규격 없음)도 다시 열면 pack', async ({ browser }) => {
  test.skip(!hasProduct, '확인용 상품 없음');
  const { ctx, page, errors } = await open(browser, raId, 'Restaurant Admin', 'about:blank', 1280);
  errors.length = 0;   // 빈 화면에는 저장소가 없어 나는 준비 단계 오류만 버린다
  await page.route(/\/brand-ingredients\?include=sellers/, async route => {   // 재고 0 이면 괄호가 없으므로 응답의 재고만 600 g 으로 바꾼다
    const res = await route.fetch(); const j = await res.json();
    j.data.forEach(i => { if (/Seafood Portion 60g/.test(i.name)) i.current_stock = 600; });
    await route.fulfill({ response: res, json: j });
  });
  await page.goto('/pos/purchase-orders?tab=mine');
  await page.locator('[data-po-row]').filter({ hasText: 'Seafood Portion 60g' }).first().click();
  const stock = page.getByText(/In stock: 600(\.00)? g \(10 pack\)/);
  await expect(stock).toBeVisible();
  await shot(page, 'cart-1280');
  const stripped = await page.evaluate(() => {
    let n = 0;
    for (const k of Object.keys(localStorage)) {
      let v; try { v = JSON.parse(localStorage.getItem(k) || ''); } catch { continue; }
      if (!Array.isArray(v) || !v.some(r => r && r.available_sellers)) continue;
      v.forEach(r => r.available_sellers.forEach(s => { ['seller_unit', 'base_quantity', 'seller_package_unit', 'order_mode'].forEach(f => delete s[f]); n++; }));
      localStorage.setItem(k, JSON.stringify(v));
    }
    return n;
  });
  expect(stripped).toBeGreaterThan(0);
  await page.reload();
  await expect(stock).toBeVisible();
  await expect(page.getByText(/In stock: 600(\.00)? g \(10 g\)/)).toHaveCount(0);
  expect(errors).toEqual([]);
  await ctx.close();
});
test('브랜드 본사 카드 — 열리고 단위가 서버 규격과 같다', async ({ browser }) => {
  const wait = [];
  const { ctx, page, errors } = await open(browser, brandId, 'Brand General', '/pos/purchase-orders?tab=mine', 1280);
  page.on('response', r => { if (/product-ingredients\?include=sellers/.test(r.url())) wait.push(r); });
  await page.reload();
  await page.locator('[data-po-row]').first().waitFor();
  const data = (await (await wait[0]).json()).data;
  const item = data.find(i => (i.sellers || []).length === 1 && i.sellers[0].seller_product_active !== false && i.sellers[0].order_mode === 'pack'
    && Number(i.sellers[0].unit_price) > 0 && (i.sellers[0].seller_package_unit || Number(i.sellers[0].base_quantity) !== 1)
    && data.filter(x => x.name === i.name).length === 1);
  test.skip(!item, '규격 있는 본사 재고아이템 없음');
  const row = page.locator('[data-po-row]').filter({ hasText: item.name }).first();
  await row.scrollIntoViewIfNeeded();
  console.log('BRAND', item.name, item.unit, JSON.stringify(item.sellers[0]), '=>', (await row.innerText()).replace(/\n/g, ' | '));
  await expect(row).toContainText(`/${item.sellers[0].seller_package_unit || 'pack'}`);
  await shot(page, 'brand-1280');
  expect(errors).toEqual([]);
  await ctx.close();
});
