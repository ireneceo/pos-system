// @ts-check
/**
 * 0원 청구서 «Confirm» 뒤 «Invoices to Pay» 목록에서 바로 빠짐 (2026-12-19 Irene «컨펌버튼이 안돼»)
 * 원인: 저장은 되는데 «All» 목록만 다시 읽어 «To Pay» 목록에 그대로 남아 «안 눌린다» 로 보였다.
 * 데모 매장 2(오너)·38(매장 관리자) · 시험 청구서는 이 파일이 [확인용] 으로 만들어 쓴다.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const { assertDevBaseURL } = require('./fixtures/demo-guard');

const node = (code) => execFileSync('node', ['-e', `require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); ${code}`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('\n@@').pop().trim();
const tokenFor = (id) => node(`process.stdout.write('\\n@@' + require('jsonwebtoken').sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0);`);
const sql = (q) => JSON.parse(node(`require('/var/www/dev-backend/config/database').sequelize.query(${JSON.stringify(q)}).then(([r]) => { process.stdout.write('\\n@@' + JSON.stringify(r || [])); process.exit(0); });`));

const makeFreeInvoice = (rid) => {
  const num = `TRD-SUP20-E2E-${rid}-${Date.now()}`;
  sql(`INSERT INTO invoices (restaurant_id,invoice_number,type,total_amount,subtotal,currency,paid_amount,status,notes,issued_at,payer_type,payer_id,invoice_category,category_display_name,issuer_id,issuer_type,additional_charges,discount_type,discount_value,discount_amount,is_modified,modification_history,issued_by,createdAt,updatedAt)
       VALUES (${rid},'${num}','automatic',0,0,'MYR',0,'pending_payment','[확인용] e2e free invoice confirm',NOW(),'restaurant',${rid},'trade','Purchase Order',20,'supplier','[]','none',0,0,0,'[]',1,NOW(),NOW())`);
  return num;
};

const cases = [
  { name: '오너', email: 'demo-owner@purplehere.com', role: 'Restaurant Owner', rid: 2, path: '/pos/owner/invoices?tab=to_pay' },
  { name: '매장 관리자', email: 'demo-restaurant@purplehere.com', role: 'Restaurant Admin', rid: 38, path: '/restaurant/38/invoices?tab=to_pay' },
];

for (const c of cases) {
  test(`${c.name} — 0원 청구서 Confirm 하면 To Pay 목록에서 빠짐`, async ({ browser, baseURL }) => {
    test.setTimeout(120000);
    assertDevBaseURL(baseURL);
    const [u] = sql(`SELECT id FROM users WHERE email = '${c.email}'`);
    const num = makeFreeInvoice(c.rid);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const tok = tokenFor(u.id);
    await ctx.addInitScript(([t, role, rid]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', role); localStorage.setItem('selectedRestaurantId', String(rid)); localStorage.setItem('i18nextLng', 'en'); }, [tok, c.role, c.rid]);
    const page = await ctx.newPage();
    await page.goto(c.path);
    const row = page.locator('tr', { hasText: num });
    await expect(row).toBeVisible({ timeout: 30000 });
    await row.getByRole('button', { name: 'Confirm' }).click();
    // 저장 + 같은 화면에서 줄이 사라져야 한다 (새로고침 없이)
    await expect(row).toHaveCount(0, { timeout: 15000 });
    const [inv] = sql(`SELECT status FROM invoices WHERE invoice_number = '${num}'`);
    sql(`DELETE FROM invoices WHERE invoice_number = '${num}' AND notes LIKE '[확인용]%'`);
    expect(inv.status).toBe('paid');
    await ctx.close();
  });
}
