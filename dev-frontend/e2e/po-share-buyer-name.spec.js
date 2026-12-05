// @ts-check
/**
 * 2026-12-03 Irene «발주하면 붙는 왓츠앱 메시지들 모두 … 상단에 레스토랑 이름 … 위치가 달라서 공급업체가 바로 바로 알아야 해» → «권고대로»(지점 이름 포함)
 *   발주 상세 «WhatsApp» 글의 첫 줄 = «매장명 (지점명)» 굵게.
 * 데모 매장 38(지점명 «Bangsar» — 확인용으로 넣어 둠) · 외부 업체 «Fresh Farms KL» 로 보낸 발주 PO-R38-20261102-001(submitted).
 * 외부 업체 + 보낸 뒤 상태일 때만 WhatsApp·카톡·Email 단추가 보인다(PurchaseOrderDetailPage externalShare).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
let ra, po, store;

test.beforeAll(async () => {
  [ra] = await Q("SELECT id FROM users WHERE email = 'demo-restaurant@purplehere.com'");
  [po] = await Q(`SELECT p.id FROM purchase_orders p JOIN restaurants r ON r.id = p.entity_id AND r.is_demo = 1
    WHERE p.po_number = 'PO-R38-20261102-001' AND p.entity_type = 'restaurant' LIMIT 1`);
  [store] = await Q('SELECT name, branch_name FROM restaurants WHERE id = 38');
});
test.afterAll(async () => { await sequelize.close().catch(() => {}); });

test('발주 상세 WhatsApp: 첫 줄 = 매장명 (지점명)', async ({ page }) => {
  test.skip(!ra || !po || !store, '데모 RA 또는 확인용 발주 없음');
  const expected = store.branch_name ? `${store.name} (${store.branch_name})` : store.name;
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const token = jwt.sign({ userId: ra.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
    // @ts-ignore
    window.__opened = null; window.open = (u) => { window.__opened = String(u); return null; };
  }, token);
  await page.goto(`/pos/purchase-orders/${po.id}`, { waitUntil: 'domcontentloaded' });
  // 데모 계정의 저장 언어(preferred_language)를 다른 확인이 바꿔 둘 수 있다 → 영어·한국어 이름 둘 다 받는다
  const wa = page.getByRole('button', { name: /^(WhatsApp|왓츠앱)$/ }).first();
  await wa.waitFor({ timeout: 30000 });
  await expect(page.getByRole('button', { name: /^(KakaoTalk \/ other apps|카톡·다른 앱)$/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Email|이메일)$/ }).first()).toBeVisible();
  await wa.click();
  await expect.poll(() => page.evaluate(() => /** @type any */ (window).__opened)).not.toBeNull();
  const url = await page.evaluate(() => /** @type any */ (window).__opened);
  const text = decodeURIComponent(url.split('?text=')[1]);
  expect(text.split('\n')[0]).toBe(`*${expected}*`);
  expect(text.split('\n')[1]).toBe('*PURCHASE ORDER*');
  expect(errors).toEqual([]);
});
