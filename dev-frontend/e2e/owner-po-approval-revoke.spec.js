// @ts-check
/**
 * 2026-10-22 Fable 설계 owner-po-approval-revoke §4-11 — 오너 «승인 전 / 승인 완료» 탭 + 승인취소 클릭 흐름.
 *   PO Approvals(승인 전 탭) → 승인 → «승인 완료» 탭(= Order History, «승인 완료만» 켜짐)에 그 행 →
 *   «승인 취소» → 확인 → 행이 빠지고 «승인 전» 탭 수가 늘고 승인 화면에 다시 보임 · 상세(오너 보기)에도 버튼.
 * 데모 오너(demo-owner@, 데모 매장 2) + 확인용 발주 CHK-REVOKE-EXT([확인용], 데모 매장 2 외부 업체) 를 쓴다.
 * 시작할 때 그 발주를 «승인 대기» 로 되돌리고 끝도 «승인 대기» — 지우지 않는다(상황판 확인용 데이터).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const Q = (sql, rep) => sequelize.query(sql, { replacements: rep, type: sequelize.QueryTypes.SELECT });
const PO = 'CHK-REVOKE-EXT';
let owner, po;

test.beforeAll(async () => {
  [owner] = await Q("SELECT id FROM users WHERE email = 'demo-owner@purplehere.com' AND role = 'Restaurant Owner'");
  [po] = await Q(`SELECT p.id, p.entity_id FROM purchase_orders p JOIN restaurants r ON r.id = p.entity_id AND r.is_demo = 1
    WHERE p.po_number = :n AND p.entity_type = 'restaurant' LIMIT 1`, { n: PO });
});

test.beforeEach(async () => {
  if (po) await sequelize.query(`UPDATE purchase_orders SET status = 'pending_approval', approved_at = NULL, approved_by_user_id = NULL,
    payment_status = 'unpaid' WHERE id = :i`, { replacements: { i: po.id } });
});

test.afterAll(async () => { await sequelize.close().catch(() => {}); });

for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
  test(`오너 승인 → 승인 완료 탭 → 승인취소 → 승인 전으로 (${vp.w}px)`, async ({ page }) => {
    test.skip(!owner || !po, '데모 오너 또는 확인용 발주 CHK-REVOKE-EXT 없음');
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    const token = jwt.sign({ userId: owner.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
    await page.context().addInitScript((t) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Owner');
      // 설치 안내 창이 늦게 떠 행 버튼을 가린다(2026-12-19 실측) — 다른 spec 과 같이 처음부터 닫아 둔다
      localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
    }, token);

    // ① 승인 전 탭 — 탭 띠 두 개, 확인용 발주 행
    await page.goto('/pos/owner/po-approvals', { waitUntil: 'networkidle' });
    // 우측 하단 «Purple POS for Windows» 설치 안내가 휴대폰 폭에서 행 버튼을 가린다 — 닫고 시작
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible().catch(() => false)) await notNow.click();
    const pendingTab = page.getByRole('button', { name: /^Awaiting approval/ }).first();
    await expect(pendingTab).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approved', exact: true }).first()).toBeVisible();
    const row = page.locator('tr', { hasText: PO });
    await expect(row).toBeVisible();
    const nBefore = Number(((await pendingTab.textContent()) || '').match(/\((\d+)\)/)?.[1] || 0);

    // ② 승인
    await row.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).last().click();
    // 고정 대기 대신 저장될 때까지 본다(390px 에서 1.2초를 넘긴 적 있음 · 2026-12-19)
    await expect.poll(async () => (await Q('SELECT status FROM purchase_orders WHERE id = :i', { i: po.id }))[0].status, { timeout: 10000 }).toBe('submitted');
    const [afterApprove] = await Q('SELECT status, approved_at FROM purchase_orders WHERE id = :i', { i: po.id });
    expect(afterApprove.status).toBe('submitted');
    expect(afterApprove.approved_at).not.toBeNull();

    // ③ 승인 완료 탭 = Order History, «승인 완료만» 켜진 채 그 행
    await page.getByRole('button', { name: 'Approved', exact: true }).first().click();
    await page.waitForURL(/\/pos\/purchase-orders\/history\?approved=1/);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: 'Approved only' })).toBeVisible();
    const hRow = page.locator('tr', { hasText: PO });
    await expect(hRow).toBeVisible();
    const revokeBtn = hRow.getByRole('button', { name: 'Revoke approval' });
    await expect(revokeBtn).toBeVisible();

    // ④ 상세(오너 보기)에도 버튼 — 다른 승인 완료 발주(CHK-REVOKE-REG 등)가 같이 보일 수 있어 «열기 전 개수» 와 비교한다(2026-12-19)
    const revokeBefore = await page.getByRole('button', { name: 'Revoke approval' }).count();
    await hRow.getByRole('button', { name: 'View', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Revoke approval' })).toHaveCount(revokeBefore + 1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await expect(page.getByRole('button', { name: 'Revoke approval' })).toHaveCount(revokeBefore);

    // ⑤ 목록에서 승인 취소 → 확인
    await hRow.getByRole('button', { name: 'Revoke approval' }).click();
    await expect(page.getByText(/goes back to awaiting approval/)).toBeVisible();
    await page.getByRole('button', { name: 'Revoke approval' }).last().click();
    await expect(page.getByText(/Approval revoked/).first()).toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await page.waitForTimeout(800);
    const [afterRevoke] = await Q('SELECT status, approved_at FROM purchase_orders WHERE id = :i', { i: po.id });
    expect(afterRevoke.status).toBe('pending_approval');
    expect(afterRevoke.approved_at).toBeNull();
    await expect(page.locator('tr', { hasText: PO })).toHaveCount(0);
    const tabNow = page.getByRole('button', { name: /^Awaiting approval/ }).first();
    await expect(tabNow).toHaveText(new RegExp(`\\(${nBefore}\\)`));

    // ⑥ 승인 전 탭 — 다시 보인다
    await tabNow.click();
    await page.waitForURL(/\/pos\/owner\/po-approvals/);
    await expect(page.locator('tr', { hasText: PO })).toBeVisible();

    // 가로 넘침 0 · 오류 0
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(errors.filter(e => !/favicon|ResizeObserver|net::ERR|Failed to load resource|font|CORS/i.test(e))).toEqual([]);
  });
}

// 2026-10-24 — 이미 발주내역(토글 OFF)에 있을 때 «Approved» 탭을 눌러도 «승인 완료만» 이 켜져 서버에 approved=1 이 간다.
test('발주내역에서 «Approved» 탭 다시 누르면 승인 완료만 켜짐', async ({ page }) => {
  test.skip(!owner, '데모 오너 없음');
  const token = jwt.sign({ userId: owner.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Owner');
  }, token);
  const listCalls = [];
  page.on('request', (r) => { if (/\/api\/purchase-orders\?/.test(r.url())) listCalls.push(r.url()); });
  await page.goto('/pos/purchase-orders/history', { waitUntil: 'networkidle' });
  // 화면 조각이 늦게 오면 networkidle 이 목록 요청보다 먼저 끝난다 — 요청이 올 때까지 본다(2026-12-31)
  await expect.poll(() => listCalls.length, { timeout: 15000 }).toBeGreaterThan(0);
  expect(listCalls.every(u => !/approved=1/.test(u))).toBe(true);
  const approvedReq = page.waitForRequest(r => /\/api\/purchase-orders\?.*approved=1/.test(r.url()), { timeout: 8000 });
  await page.getByRole('button', { name: 'Approved', exact: true }).first().click();
  await page.waitForURL(/\/pos\/purchase-orders\/history\?approved=1/);
  await approvedReq; // 토글이 주소를 따라 켜지지 않으면 이 요청이 오지 않아 시간 초과로 실패한다
});
