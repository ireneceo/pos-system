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

// 2026-12-30 AI 테스트: 폰에서 ▾ 목록이 화면 왼쪽 밖으로 잘려 «Open now» 가 안 보이던 것
for (const width of [320, 390, 768, 1280]) {
  for (const autoOpen of ['1', '0']) {
    test(`▾ 목록이 화면 안에 다 보임 — ${width}px · 자동 열기 ${autoOpen}`, async ({ page, request, baseURL }) => {
      await page.setViewportSize({ width, height: 844 });
      const user = await asAdmin(page, request, baseURL, autoOpen);
      await page.goto(`/restaurant/${user.restaurant_id}/pos-terminal`, { waitUntil: 'networkidle' });
      await trigger(page).click();
      for (const el of [page.getByRole('menu'), page.getByRole('menuitem', { name: 'Open now' }), autoItem(page)]) {
        await expect(el).toBeVisible();
        const box = await el.boundingBox();
        expect(box.x, '왼쪽').toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, '오른쪽').toBeLessThanOrEqual(width);
      }
    });
  }
}

// 머리줄은 이름·시계 폭에 따라 줄이 바뀌어 ▾ 가 왼쪽에 올 때만 잘렸다 → 그 배치를 일부러 만들고, 보정을 빼면 잘리는 것까지 본다(반증)
test('▾ 가 화면 왼쪽에 있어도 목록이 안 잘림 — 390px', async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const user = await asAdmin(page, request, baseURL, '1');
  await page.goto(`/restaurant/${user.restaurant_id}/pos-terminal`, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: '[data-cd-control]{margin-right:230px}' });
  await trigger(page).click();
  const menu = page.getByRole('menu');
  const box = await menu.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const rawLeft = await menu.evaluate((el) => {
    const keep = el.style.transform; el.style.transform = '';
    const left = el.getBoundingClientRect().left; el.style.transform = keep; return left;
  });
  expect(rawLeft, '보정 없으면 잘리는 배치여야 이 시험이 뜻이 있다').toBeLessThan(0);
  await page.screenshot({ path: test.info().outputPath('menu.png') });
  await page.getByRole('menuitem', { name: 'Open now' }).click({ trial: true });
  await autoItem(page).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('cd.autoOpen'))).toBe('0');
});
