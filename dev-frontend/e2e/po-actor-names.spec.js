// @ts-check
/**
 * 발주에 사람 이름 (2026-12-15 Irene «발주할 때도 스탭들 이름 표시되게 … 히스토리 단계변경 취소 등»)
 * 데모 매장 38 · 읽기만. 목록 «by 이름» · 상세 단계 표 «by 이름».
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const node = (code) => execFileSync('node', ['-e', `require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); ${code}`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop().trim();
const tokenFor = (id) => node(`process.stdout.write('\\n@@' + require('jsonwebtoken').sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0);`);
const sql = (q) => JSON.parse(node(`require('/var/www/dev-backend/config/database').sequelize.query(${JSON.stringify(q)}).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r)); process.exit(0); });`));

test('발주 목록·상세에 만든 사람 이름', async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  assertDevBaseURL(baseURL);
  const [ra] = sql("SELECT id, full_name FROM users WHERE username = 'demo-restaurant'");
  const [po] = sql(`SELECT id FROM purchase_orders WHERE entity_type='restaurant' AND entity_id=38 AND created_by_user_id=${ra.id} AND status NOT IN ('draft','cancelled') ORDER BY id DESC LIMIT 1`);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const tok = tokenFor(ra.id);
  await ctx.addInitScript(([t]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('selectedRestaurantId', '38'); localStorage.setItem('i18nextLng', 'en'); }, [tok]);
  const page = await ctx.newPage();
  await page.goto('/pos/purchase-orders/history');
  await expect(page.getByText(`by ${ra.full_name}`).first()).toBeVisible({ timeout: 30000 });
  await page.goto(`/pos/purchase-orders/${po.id}`);
  await expect(page.getByText(`by ${ra.full_name}`).first()).toBeVisible({ timeout: 30000 });
  await ctx.close();
});
