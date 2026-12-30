// @ts-check
/**
 * 2026-12-16 Irene «포스터미널에서 고객디스플레이 쓸지 말지 선택하게 하자. 너무 불편해 자꾸 뜨고 수정하려면 설정 찾아가야 하고.»
 * POS 머리줄 «Customer Display» 옆 ▾ 에서 «POS 켤 때 자동으로 열기» 를 바로 켜고 끈다.
 * 1) 모니터 2대 · 자동 켜짐 — ▾ 를 누르고 자동 열기를 꺼도 창이 뜨지 않는다 · 끈 뒤 화면을 눌러도 안 뜬다 · 기기에 '0' 저장
 * 2) 꺼진 채 다시 들어오면 화면을 눌러도 안 뜬다 → ▾ 에서 다시 켜고 다시 들어오면 뜬다(반증)
 */
const { test, expect } = require('@playwright/test');
const { demoLogin } = require('./fixtures/demo-guard');

async function asAdmin(page, request, baseURL, autoOpen) {
  const { token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin');
  await page.context().addInitScript(([t, a]) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin');
    localStorage.setItem('i18nextLng', 'en');
    if (a !== null && !sessionStorage.getItem('__cdSeeded')) { localStorage.setItem('cd.autoOpen', a); sessionStorage.setItem('__cdSeeded', '1'); }
    Object.defineProperty(window.screen, 'isExtended', { get: () => true });
  }, [token, autoOpen]);
  return user;
}

const trigger = (page) => page.getByRole('button', { name: 'Customer Display options' });
const autoItem = (page) => page.getByRole('menuitem', { name: /Open automatically when POS starts/ });

test('자동 켜짐 — ▾ 에서 끄는 동안 창 안 뜸 · 끈 뒤 눌러도 안 뜸', async ({ page, request, baseURL }) => {
  const user = await asAdmin(page, request, baseURL, '1');
  const popups = []; page.context().on('page', (p) => popups.push(p.url()));
  await page.goto(`/restaurant/${user.restaurant_id}/pos-terminal`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('pos-customer-display-auto-dot')).toBeVisible();
  await trigger(page).click();
  await expect(autoItem(page)).toContainText('✓');
  await autoItem(page).click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => localStorage.getItem('cd.autoOpen'))).toBe('0');
  await expect(page.getByTestId('pos-customer-display-auto-dot')).toHaveCount(0);
  await page.mouse.click(400, 300); await page.waitForTimeout(2500);
  expect(popups, `열린 창: ${popups}`).toHaveLength(0);
});

test('꺼진 채 들어오면 안 뜸 → ▾ 에서 켜고 다시 들어오면 뜸(반증)', async ({ page, request, baseURL }) => {
  const user = await asAdmin(page, request, baseURL, '0');
  const popups = []; page.context().on('page', (p) => popups.push(p.url()));
  await page.goto(`/restaurant/${user.restaurant_id}/pos-terminal`, { waitUntil: 'networkidle' });
  await page.mouse.click(400, 300); await page.waitForTimeout(2000);
  expect(popups, `열린 창: ${popups}`).toHaveLength(0);
  await trigger(page).click();
  await expect(autoItem(page)).not.toContainText('✓');
  await autoItem(page).click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => localStorage.getItem('cd.autoOpen'))).toBe('1');
  await page.reload({ waitUntil: 'networkidle' });
  await page.mouse.click(400, 300); await page.waitForTimeout(3000);
  expect(popups.some((u) => /checkout-display/.test(u)), `열린 창: ${popups}`).toBeTruthy();
});
