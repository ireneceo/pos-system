// @ts-check
// 2026-12-14 Irene «이런 안내문구는 프린터설정에만 나와야지» — 자동인쇄 실패 안내는 설정 › 프린터 탭에서만.
// 데이터 변경 없음(브라우저 이벤트만 흉내) — 데모 매장 38.
const { test, expect } = require('@playwright/test');
const { demoLogin, injectAuth, DEMO_KEYS } = require('./fixtures/demo-guard');

const FAIL_TEXT = /CHK-1/; // 언어 무관 — 안내 문구 안의 주문 번호
const fire = (page) => page.evaluate(() => window.dispatchEvent(new CustomEvent('autoprint-failed', { detail: { orderNumber: 'CHK-1', scope: 'kitchen' } })));

test('auto-print failure notice shows only on Settings › Printer', async ({ page, context, request, baseURL }) => {
  const { token, user } = await demoLogin(request, baseURL, DEMO_KEYS.demoStore);
  await injectAuth(context, token, user.role || 'Restaurant Admin');
  const rid = user.restaurant_id || 38;

  // 1) 다른 화면(설정 › 매장 탭)에서 실패 → 안 보임
  await page.goto(`/restaurant/${rid}/settings?tab=store`);
  await page.waitForLoadState('load'); await page.waitForTimeout(2500); // 설정 화면은 계속 조회해 networkidle 이 안 옴
  await fire(page);
  await page.waitForTimeout(500);
  await expect(page.getByText(FAIL_TEXT)).toHaveCount(0);

  // 2) 같은 앱 안에서 프린터 탭으로 이동 → 아까 실패가 기억돼 보임
  await page.evaluate((r) => { window.history.pushState({}, '', `/restaurant/${r}/settings?tab=printer`); window.dispatchEvent(new PopStateEvent('popstate')); }, rid);
  await expect(page.getByText(FAIL_TEXT)).toHaveCount(1, { timeout: 5000 });

  // 3) 대시보드로 나가면 다시 안 보임
  await page.evaluate((r) => { window.history.pushState({}, '', `/restaurant/${r}/dashboard`); window.dispatchEvent(new PopStateEvent('popstate')); }, rid);
  await page.waitForTimeout(500);
  await expect(page.getByText(FAIL_TEXT)).toHaveCount(0);
});
