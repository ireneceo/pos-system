// @ts-check
/**
 * 2026-12-26 Irene «레스토랑 오더에서 승인했는데 왜 GIT Consulting 주문내역에 안 들어와?» (운영 PO-R29-20261226-002)
 *   말레이시아 23:31 승인 · 한국 시간 브라우저 → 목록 기간의 끝이 23:00 으로 잘려 있었다.
 *   + 대표가 아닌 브랜드로 온 주문은 화면을 켜 둔 채로는 안 들어왔다(실시간 룸).
 *   데모 브랜드 계정(대표 10 · 함께 가진 17)만. 만든 발주는 끝나고 지운다.
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const PO = `ZZ-LATE-${Date.now()}`;
let bg; let poId;

test.use({ timezoneId: 'Asia/Seoul' });
test.beforeAll(async () => { [bg] = await Q('SELECT id, role, brand_id FROM users WHERE email = :e', { e: 'demo-brand@purplehere.com' }); });
test.afterAll(async () => {
  if (poId) await sequelize.query('DELETE FROM purchase_orders WHERE id = :i AND po_number = :p', { replacements: { i: poId, p: PO } });
  await sequelize.close().catch(() => {});
});

async function open(page) {
  const token = jwt.sign({ userId: bg.id, role: bg.role, brand_id: bg.brand_id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Brand General'); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e9));
  }, token);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/pos/brand/general/incoming-orders?tab=submitted');
  const list = page.getByRole('button', { name: 'List', exact: true });
  await list.click();
}

test('한국 브라우저 · 말레이시아 23:34 — «All» 은 기간 제한 없음, «Today» 끝은 말레이시아 자정', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T15:34:37Z'));
  const asked = [];
  page.on('request', (r) => { if (/\/api\/seller-orders(\/stats)?\?/.test(r.url())) asked.push(new URL(r.url())); });
  await open(page);
  await expect.poll(() => asked.filter((u) => !u.pathname.endsWith('/stats')).length).toBeGreaterThan(0);
  asked.forEach((u) => expect(u.searchParams.get('to')).toBeNull());
  asked.length = 0;
  await page.getByRole('button', { name: 'Today', exact: true }).first().click();
  await expect.poll(() => asked.length).toBeGreaterThanOrEqual(2);
  asked.forEach((u) => {
    expect(u.searchParams.get('from')).toBe('2026-12-25T16:00:00.000Z');
    expect(u.searchParams.get('to')).toBe('2026-12-26T15:59:59.999Z');
  });
});

test('켜 둔 화면에 다른 브랜드(17) 주문이 새로고침 없이 들어온다', async ({ page }) => {
  const joined = page.waitForEvent('websocket', (w) => w.url().includes('socket.io'));
  await open(page);
  await joined;
  await page.waitForTimeout(2500);   // 룸 들어가기 + GET 2초 캐시
  await expect(page.getByText(PO)).toHaveCount(0);
  // 오너 승인이 하는 일과 같은 모양: 승인 대기 발주를 만들고 승인 API 를 부른다
  const [id] = await sequelize.query(`INSERT INTO purchase_orders (po_number, entity_type, entity_id, seller_type, seller_entity_id, status, created_by_user_id, subtotal, total_amount, currency, created_at, updated_at)
    VALUES (:p, 'restaurant', 38, 'brand', 17, 'pending_approval', :u, 1, 1, 'MYR', UTC_TIMESTAMP(), UTC_TIMESTAMP())`, { replacements: { p: PO, u: bg.id }, type: sequelize.QueryTypes.INSERT });
  poId = id;
  const [sa] = await Q("SELECT id FROM users WHERE role = 'System Admin' AND is_active = 1 ORDER BY id LIMIT 1", {});
  const saToken = jwt.sign({ userId: sa.id, role: 'System Admin' }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const r = await page.request.post(`/api/purchase-orders/${poId}/approve`, { headers: { Authorization: `Bearer ${saToken}` }, data: {} });
  expect(r.status()).toBe(200);
  await expect(page.getByText(PO).first()).toBeVisible({ timeout: 8000 });
});
