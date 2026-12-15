// @ts-check
/**
 * 새 주문 소리 = 이 기기 스위치 하나 (2026-12-15 Irene «라이브오더나 포스에서 사운드 끄면 같이 꺼지게 해 … 꺼도 왜 나와?»)
 *   ① Live Orders 스피커로 끔 → Floor Plan 스피커도 꺼진 상태 · Floor Plan·대시보드(전역 소리)에서 새 주문이 와도 소리 0
 *   ② Floor Plan 스피커로 켬 → Live Orders 도 켜짐 · Floor Plan·대시보드 새 주문에 소리 남(스파이가 살아 있음 = 반증)
 *   (POS Terminal 화면은 전체 화면이라 새 주문 소리 자체가 없다 — App.tsx «No MainLayout»)
 * 소리는 WebAudio createOscillator 호출 수로 센다. demo rid=38 전용(demo-guard) · 시험 주문은 지운다 · needs_print=false(인쇄 0).
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, assertDemoContext, injectAuth } = require('./fixtures/demo-guard');
const { createDemoOrder, softDeleteOrder } = require('./fixtures/demo-orders');

let token, user;
const made = [];

test.describe('새 주문 소리 — 기기 스위치 하나', () => {
  test.beforeAll(async ({ request, baseURL }) => {
    ({ token, user } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
    assertDemoContext(baseURL, user);
  });
  test.afterAll(async ({ request, baseURL }) => {
    for (const id of made) await softDeleteOrder(request, baseURL, token, id);
  });

  test('Live Orders 에서 끄면 Floor Plan·전역 소리도 꺼지고, Floor Plan 에서 켜면 다 켜진다', async ({ page, request, baseURL }) => {
    test.setTimeout(180000);
    const rid = user.restaurant_id;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await injectAuth(page.context(), token, 'Restaurant Admin');
    await page.context().addInitScript(() => {
      try { localStorage.setItem('i18nextLng', 'en'); } catch { /* ignore */ }
      // @ts-ignore
      window.__osc = 0;
      const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (AC) {
        const orig = AC.prototype.createOscillator;
        AC.prototype.createOscillator = function () { /** @type {any} */ (window).__osc++; return orig.call(this); };
      }
    });

    const newOrderSoundCount = async () => {
      await page.waitForTimeout(3000); // 소켓 연결
      await page.evaluate(() => { /** @type {any} */ (window).__osc = 0; });
      const r = await createDemoOrder(request, baseURL, token, user, { needs_print: false, total_amount: 10, order_items: [{ id: 'e2e-snd', name: 'E2E Sound Check', quantity: 1, price: 10 }] });
      expect(r.res.ok(), '시험 주문 생성').toBeTruthy();
      made.push(r.id);
      await page.waitForTimeout(7000); // 3초 반복이면 2~3번 울릴 시간
      const n = await page.evaluate(() => /** @type {any} */ (window).__osc);
      return n;
    };

    // ① Live Orders 스피커 끄기
    await page.goto(`/restaurant/${rid}/live-orders`, { waitUntil: 'domcontentloaded' });
    const loBtn = page.locator('button[title="Sound ON"], button[title="Sound OFF"]').first();
    await expect(loBtn).toHaveAttribute('title', 'Sound ON', { timeout: 30000 });
    await loBtn.click();
    await expect(loBtn).toHaveAttribute('title', 'Sound OFF');
    expect(await page.evaluate(() => localStorage.getItem('sound_enabled'))).toBe('false');

    await page.goto(`/restaurant/${rid}/floor-plan`, { waitUntil: 'domcontentloaded' });
    const fpBtn = page.locator('button[aria-label="Toggle order alert sound"]');
    await expect(fpBtn, 'Floor Plan 스피커도 꺼짐').toHaveAttribute('title', 'Order alert sound: OFF', { timeout: 30000 });

    expect(await newOrderSoundCount(), 'Floor Plan — 끈 뒤 새 주문 소리 0').toBe(0);
    await page.goto(`/restaurant/${rid}/dashboard`, { waitUntil: 'domcontentloaded' });
    expect(await newOrderSoundCount(), '대시보드(전역) — 끈 뒤 새 주문 소리 0').toBe(0);

    // ② Floor Plan 스피커로 켜기
    await page.goto(`/restaurant/${rid}/floor-plan`, { waitUntil: 'domcontentloaded' });
    await expect(fpBtn).toHaveAttribute('title', 'Order alert sound: OFF', { timeout: 30000 });
    await fpBtn.click();
    await expect(fpBtn).toHaveAttribute('title', 'Order alert sound: ON');

    await page.goto(`/restaurant/${rid}/live-orders`, { waitUntil: 'domcontentloaded' });
    await expect(loBtn, 'Live Orders 스피커도 켜짐').toHaveAttribute('title', 'Sound ON', { timeout: 30000 });

    await page.goto(`/restaurant/${rid}/floor-plan`, { waitUntil: 'domcontentloaded' });
    await expect(fpBtn).toHaveAttribute('title', 'Order alert sound: ON', { timeout: 30000 });
    expect(await newOrderSoundCount(), 'Floor Plan — 켠 뒤 새 주문 소리 남(스파이 반증)').toBeGreaterThan(0);
    await page.goto(`/restaurant/${rid}/dashboard`, { waitUntil: 'domcontentloaded' });
    expect(await newOrderSoundCount(), '대시보드(전역) — 켠 뒤 새 주문 소리 남(스파이 반증)').toBeGreaterThan(0);

    await page.goto(`/restaurant/${rid}/notification-settings`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Live Order Alert', { exact: false }).first()).toBeVisible({ timeout: 30000 });
    expect(await page.evaluate(() => localStorage.getItem('sound_enabled'))).toBe('true');

    expect(errors, `pageerror: ${errors.slice(0, 1)}`).toHaveLength(0);
  });
});
