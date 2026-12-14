// @ts-check
/**
 * 2026-12-14 Irene «스케줄로 메뉴 할인하는 기능을 모바일메뉴와 포스에 둘다 적용할지 각각할지 선택하게 해줘»
 * 설계 .claude/fable-design-20261214-schedule-channel.md §9-4 (데모 매장 38 만 · 원본 저장 → 복원)
 *  1) apply_to=pos · 지금 밖 → POS 타일 회색 + «Available HH–HH» + 눌러도 장바구니 그대로
 *  2) apply_to 없음(옛 모양 = 모바일만) · 지금 밖 → POS 평소대로 담김
 *  3) 카테고리 스케줄 both · 지금 밖 → 그 카테고리 메뉴 회색, 탭은 보임
 *  4) 담긴 줄은 그대로 — 창 안에서 담은 뒤 스케줄이 밖으로 바뀌어도 장바구니 줄 유지
 *  5) 설정 «Mobile Order» 카테고리 스케줄 카드에 «Applies to» 칸
 */
const { test, expect } = require('@playwright/test');
const { demoLogin, bodyLooksCrashed } = require('./fixtures/demo-guard');

const RID = 38;
function hh(x) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const h = Number(p.find((v) => v.type === 'hour').value) % 24;
  return String((h + x + 24) % 24).padStart(2, '0') + ':00';
}
const OUT = () => ({ start_time: hh(2), end_time: hh(3), days: [], display: 'hide' });
const IN = () => ({ start_time: hh(-1), end_time: hh(2), days: [], display: 'hide' });

let token, api, items, cat, catItem, origMs;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request, baseURL }) => {
  ({ token } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
  api = baseURL.replace(/\/$/, '') + '/api';
  const H = { Authorization: `Bearer ${token}` };
  const menu = await (await request.get(`${api}/menu?restaurantId=${RID}`, { headers: H })).json();
  const cats = menu.data.categories;
  const all = menu.data.items.filter((i) => i.is_active !== false && !i.set_only && !i.is_set_menu && !i.availability
    && (!i.optionGroups || i.optionGroups.length === 0) && !i.soldOut);
  // 두 메뉴(1·2)는 같은 카테고리의 이름 겹치지 않는 것, 카테고리(3)는 다른 카테고리
  const byCat = {};
  for (const i of all) (byCat[String(i.categoryId)] = byCat[String(i.categoryId)] || []).push(i);
  const keys = Object.keys(byCat).filter((k) => byCat[k].length >= 2 && cats.some((c) => String(c.id) === k || c.name === k));
  const k1 = keys[0];
  const catOf = (k) => cats.find((c) => String(c.id) === k) || cats.find((c) => c.name === k);
  const isGroup = (c) => cats.some((x) => x.parent_id != null && String(x.parent_id) === String(c.id));
  const k2 = Object.keys(byCat).find((k) => k !== k1 && catOf(k) && catOf(k) !== catOf(k1) && !isGroup(catOf(k)));
  items = byCat[k1].slice(0, 2);
  cat = k2 ? catOf(k2) : undefined;
  catItem = byCat[k2][0];
  const rest = await (await request.get(`${api}/restaurants/${RID}`, { headers: H })).json();
  origMs = rest.data?.mobile_settings || rest.data?.restaurant?.mobile_settings || {};
  if (typeof origMs === 'string') origMs = JSON.parse(origMs);
  expect(items.length, '시험 메뉴 2개').toBe(2);
  expect(cat, '시험 카테고리').toBeTruthy();
});

async function putItem(request, id, availability) {
  const r = await request.put(`${api}/menu/product/${id}?restaurantId=${RID}`, { headers: { Authorization: `Bearer ${token}` }, data: { availability } });
  expect(r.ok()).toBeTruthy();
}
async function putCatSchedules(request, scheds) {
  const r = await request.put(`${api}/restaurants/${RID}`, { headers: { Authorization: `Bearer ${token}` }, data: { mobile_settings: { ...origMs, category_schedules: scheds } } });
  expect(r.ok()).toBeTruthy();
}

test.afterAll(async ({ request }) => {
  if (!token) return;
  for (const i of [...(items || []), catItem].filter(Boolean)) await putItem(request, i.id, null);
  await request.put(`${api}/restaurants/${RID}`, { headers: { Authorization: `Bearer ${token}` }, data: { mobile_settings: { ...origMs, category_schedules: origMs.category_schedules || [] } } });
});

async function openPos(page) {
  await page.context().addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en');
  }, token);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // POS 는 폴링이 계속 돌아 networkidle 이 안 올 때가 있다 → 메뉴 타일이 뜨기를 기다린다
  await page.goto(`/restaurant/${RID}/pos-terminal`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[title="Long-press to toggle sold-out"]').first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1000);
  return errors;
}
function tile(page, name) {
  // 타일 = 이름을 담은 «Long-press to toggle sold-out» 칸
  return page.locator('[title="Long-press to toggle sold-out"]', { hasText: name }).first();
}
async function countText(page, name) {
  const body = await page.evaluate(() => document.body.innerText);
  return body.split(name).length - 1;
}
async function searchFor(page, name) {
  const box = page.locator('input[type="text"], input[type="search"]').filter({ hasNot: page.locator('[disabled]') }).first();
  await box.fill(name);
  await page.waitForTimeout(500);
}

test('POS: apply_to=pos 밖 = 회색·문구·못 담음 / 옛 모양(모바일만) = 평소대로 담김', async ({ page, request }) => {
  const [a, b] = items;
  await putItem(request, a.id, { ...OUT(), apply_to: 'pos' });
  await putItem(request, b.id, { ...OUT() }); // apply_to 없음 = 모바일만
  const errors = await openPos(page);
  const body = await page.evaluate(() => document.body.innerText);
  expect(bodyLooksCrashed(body)).toBeFalsy();

  await searchFor(page, a.name);
  const ta = tile(page, a.name);
  await expect(ta).toBeVisible();
  expect(await ta.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.45');
  await expect(ta).toContainText(`Available ${hh(2)}–${hh(3)}`);
  const before = await countText(page, a.name);
  await ta.click(); await page.waitForTimeout(800);
  expect(await countText(page, a.name), '장바구니에 안 담김').toBe(before);

  await searchFor(page, b.name);
  const tb = tile(page, b.name);
  expect(await tb.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  const beforeB = await countText(page, b.name);
  await tb.click(); await page.waitForTimeout(800);
  expect(await countText(page, b.name), '모바일만 스케줄은 POS 에 영향 없음 → 담김').toBeGreaterThan(beforeB);
  expect(errors, '화면 오류').toEqual([]);
});

test('POS: 카테고리 스케줄 both 밖 = 그 카테고리 메뉴 회색, 탭은 보임', async ({ page, request }) => {
  await putCatSchedules(request, [{ category_id: Number(cat.id), ...OUT(), apply_to: 'both' }]);
  const errors = await openPos(page);
  // 탭은 그대로 있음(가로 띠에서 화면 밖일 수 있어 «있음» 만 본다)
  expect(await page.getByText(cat.name, { exact: false }).count(), '카테고리 탭 유지').toBeGreaterThan(0);
  await searchFor(page, catItem.name);
  const t = tile(page, catItem.name);
  expect(await t.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.45');
  const before = await countText(page, catItem.name);
  await t.click(); await page.waitForTimeout(800);
  expect(await countText(page, catItem.name)).toBe(before);
  await putCatSchedules(request, origMs.category_schedules || []);
  expect(errors).toEqual([]);
});

test('POS: 담긴 줄은 그대로 — 창 안에서 담은 뒤 밖으로 바뀌어도 장바구니 유지', async ({ page, request }) => {
  const [a] = items;
  await putItem(request, a.id, { ...IN(), apply_to: 'pos' });
  await openPos(page);
  await searchFor(page, a.name);
  const ta = tile(page, a.name);
  expect(await ta.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  const before = await countText(page, a.name);
  await ta.click(); await page.waitForTimeout(800);
  const inCart = await countText(page, a.name);
  expect(inCart).toBeGreaterThan(before);
  // 화면 밖에서 스케줄을 «지금 밖» 으로 — 메뉴 다시 읽기 전까지/다시 읽은 뒤에도 장바구니 줄은 남아야 함
  await putItem(request, a.id, { ...OUT(), apply_to: 'pos' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(1500);
  expect(await countText(page, a.name), '장바구니 줄 유지').toBeGreaterThanOrEqual(inCart);
});

test('설정: 카테고리 스케줄 카드에 «Applies to» · 옛 스케줄은 «Mobile menu & kiosk»', async ({ page, request }) => {
  await putCatSchedules(request, [{ category_id: Number(cat.id), ...OUT() }]);
  await page.context().addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en');
  }, token);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // 설정 화면은 계속 폴링해 networkidle 이 안 올 때가 있다 → 칸이 뜨기를 기다린다
  await page.goto(`/restaurant/${RID}/settings?tab=mobileOrder`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Applies to').first()).toBeVisible({ timeout: 30000 });
  const sel = page.locator('select', { has: page.locator('option[value="both"]') }).first();
  await expect(sel).toHaveValue('mobile');
  await sel.selectOption('pos');
  await page.waitForTimeout(2500); // 자동 저장
  const r = await (await request.get(`${api}/menu?restaurantId=${RID}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const c = r.data.categories.find((x) => String(x.id) === String(cat.id));
  expect(c.schedule?.apply_to, '설정에서 고른 값이 저장됨').toBe('pos');
  await putCatSchedules(request, origMs.category_schedules || []);
  expect(errors).toEqual([]);
});
