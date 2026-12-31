// @ts-check
/**
 * 2026-12-31 Irene «고쳐 줘» — 할인 메뉴의 가격이 «RM» 과 «13.50» 두 줄로 갈라지던 것.
 * 금액(통화+숫자)은 어떤 칸 너비에서도 한 줄이어야 한다. 줄은 금액 사이에서만 바뀐다.
 * 데모 매장 38 만 · 할인은 원본 저장 → 복원.
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, bodyLooksCrashed, DEMO_RESTAURANT_ID: RID } = require('./fixtures/demo-guard');
const SLUG = 'demo-korean-bbq';

// 첫 방문의 서비스 워커 새로고침이 화면 이동을 끊지 않게
test.use({ serviceWorkers: 'block' });

let token, api, item, orig;
const auth = () => ({ Authorization: `Bearer ${token}` });
const putRule = async (request, rule) => {
  const r = await request.put(`${api}/menu/product/${item.id}?restaurantId=${RID}`, { headers: auth(), data: { price_rule: rule } });
  expect(r.ok()).toBeTruthy();
};

test.beforeAll(async ({ request, baseURL }) => {
  ({ token } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
  api = baseURL.replace(/\/$/, '') + '/api';
  const menu = await (await request.get(`${api}/menu?restaurantId=${RID}`, { headers: auth() })).json();
  const usable = menu.data.items.filter((i) => i.is_active !== false && !i.set_only && !i.is_set_menu && !i.availability && !i.soldOut
    && !i.price_rule && Number(i.price) >= 10 && (!i.optionGroups || i.optionGroups.length === 0));
  // 손님 메뉴 첫 화면(Popular)에 늘 있는 데모 메뉴를 먼저 고른다
  item = usable.find((i) => /^(Galbitang|Kimchi Pancake|Bulgogi Beef|Samgyeopsal)$/.test(i.name)) || usable[0];
  expect(item, '시험 메뉴').toBeTruthy();
  orig = item.price_rule || null;
  await putRule(request, { mode: 'percent', value: 10, when: null, apply_to: 'both' });
});
test.afterAll(async ({ request }) => { if (item) await putRule(request, orig); });

// 취소선 원래 가격 — 할인가 표시마다 하나씩 있다
const STRUCK = 's, span[style*="line-through"]';

/** 할인가가 든 칸을 너비 60~260px 로 좁혀 가며 금액마다 줄 수를 잰다. */
async function splitAmounts(page) {
  // INJECT_OLD=1 = 고치기 전 표시로 되돌려 이 시험이 실제로 잡는지 확인(고장주입)
  return page.evaluate((old) => {
    if (old) document.querySelectorAll('[style*="nowrap"]').forEach((e) => { e.style.whiteSpace = 'normal'; e.style.display = 'inline'; });
    const olds = [...document.querySelectorAll('span, s')].filter((e) => /line-through/.test(getComputedStyle(e).textDecorationLine) && /^RM\s[\d,.]+$/.test((e.textContent || '').trim()) && e.offsetParent);
    const out = { boxes: olds.length, split: [], wrapped: 0 };
    for (const tag of olds) {
      const box = tag.parentElement;
      const css = box.style.cssText;
      for (const w of [0, 60, 80, 100, 120, 140, 160, 200, 260]) {
        if (w) { box.style.width = w + 'px'; box.style.flex = 'none'; }
        // 금액 하나 = «통화 숫자» — 글자 위치로 찾아 줄(top) 수를 센다
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        const chars = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) for (let i = 0; i < n.data.length; i++) chars.push([n, i, n.data[i]]);
        const text = chars.map((c) => c[2]).join('');
        const tops = [];
        for (const m of text.matchAll(/RM\s[\d,.]+/g)) {
          const ys = new Set();
          for (let k = m.index; k < m.index + m[0].length; k++) {
            if (/\s/.test(chars[k][2])) continue;
            const r = document.createRange(); r.setStart(chars[k][0], chars[k][1]); r.setEnd(chars[k][0], chars[k][1] + 1);
            ys.add(Math.round(r.getBoundingClientRect().top));
          }
          tops.push([...ys][0]);
          if (ys.size > 1) out.split.push(`${w || 'as-is'}px ${m[0]}`);
        }
        if (tops.length < 2) out.split.push(`${w}px 금액 ${tops.length}개만 찾음: ${text}`);
        if (tops[1] - tops[0] > 8) out.wrapped++;
      }
      box.style.cssText = css;
    }
    return out;
  }, !!process.env.INJECT_OLD);
}

async function check(page, name) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await expect(page.locator(STRUCK).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(500);
  if (process.env.SHOT) await page.locator(STRUCK).first().scrollIntoViewIfNeeded().then(() => page.screenshot({ path: `${process.env.SHOT}/${name}.png` }));
  expect(bodyLooksCrashed(await page.evaluate(() => document.body.innerText))).toBeFalsy();
  const r = await splitAmounts(page);
  console.log(name, JSON.stringify(r));
  expect(r.boxes).toBeGreaterThan(0);
  expect(r.split, '통화와 숫자가 갈라진 금액').toEqual([]);
  expect(r.wrapped, '좁은 칸에서는 금액 사이로 줄이 바뀐다').toBeGreaterThan(0);
  expect(errors).toEqual([]);
}

for (const width of [1280, 390]) {
  for (const view of ['Image', 'Compact']) {
    test(`POS ${width} ${view}: 금액이 갈라지지 않음`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.context().addInitScript((t) => {
        localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en');
      }, token);
      await page.goto(`/restaurant/${RID}/pos-terminal`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('[title="Long-press to toggle sold-out"]').first()).toBeVisible({ timeout: 30000 });
      await page.getByRole('button', { name: view, exact: true }).click();
      await page.locator('input[type="text"], input[type="search"]').first().fill(item.name);
      await check(page, `pos-${width}-${view}`);
    });
  }
}

for (const [name, w, h, q] of [['mobile', 390, 844, ''], ['kiosk-tall', 1080, 1920, '?kiosk=1'], ['kiosk-wide', 1280, 800, '?kiosk=1']]) {
  test(`${name} 메뉴·상세: 금액이 갈라지지 않음`, async ({ page }) => {
    await page.setViewportSize({ width: Number(w), height: Number(h) });
    await page.goto(`/mobile/${SLUG}/menu${q}`, { waitUntil: 'domcontentloaded' });
    await check(page, `${name}-menu`);
    // 상세는 목록 캐시(MenuContext — 할인 칸이 없음)가 있으면 그것을, 없으면 상세 API 를 쓴다. 할인이 보이는 API 쪽으로 고정.
    await page.route(`**/api/mobile/menu/${SLUG}*`, (r) => r.abort());
    await page.goto(`/mobile/${SLUG}/item/${item.id}${q}`, { waitUntil: 'domcontentloaded' });
    await check(page, `${name}-item`);
    if (name !== 'mobile') return;
    await page.getByRole('button', { name: /add to (cart|order)/i }).first().click();
    await page.waitForURL(/\/menu/); // 담으면 메뉴로 돌아온다
    await page.getByText('Cart', { exact: true }).last().click();
    await page.waitForURL(/\/cart/);
    await check(page, `${name}-cart`);
  });
}
