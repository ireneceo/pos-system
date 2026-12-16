// @ts-check
/**
 * 2026-12-16 운영 매장 29 사고 — «50%⬇» 하위 분류를 만들 때 «상위 메뉴 옮기기» 가 미리 체크돼 있어
 * Combo SET 의 세트 2개가 조용히 옮겨짐 (Fable 판정 · 데모 매장 38 만 · 끝나면 원복)
 *  1) 새 분류 창: 메뉴가 든 상위를 고르면 «옮기기» 칸은 비어 있고 Create 단추가 잠김 → 체크하면 풀림(만들지는 않음)
 *  2) 이름에 % · ⬇ 가 든 분류로 옮긴 세트 메뉴: 편집 창 Category 칸이 그 분류를 보여 줌(빈칸 아님)
 */
const { test, expect } = require('@playwright/test');
const { demoLogin } = require('./fixtures/demo-guard');

const RID = 38;
const CAT = '50%⬇ Chk';
let token, api, setItem, parentCat, newCatId;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request, baseURL }) => {
  ({ token } = await demoLogin(request, baseURL, 'demo_restaurant_admin'));
  api = baseURL.replace(/\/$/, '') + '/api';
  const H = { Authorization: `Bearer ${token}` };
  const menu = await (await request.get(`${api}/menu?restaurantId=${RID}`, { headers: H })).json();
  const cats = menu.data.categories;
  setItem = menu.data.items.find((i) => i.is_set_menu);
  const cat = cats.find((c) => String(c.id) === String(setItem.categoryId));
  parentCat = cat;
});

// 원복은 바깥 스크립트가 한다(메뉴 PUT 은 부분 저장이 다른 칸을 덮을 수 있어 쓰지 않음) — 운영과 같은 길로만 옮긴다.

async function auth(page) {
  await page.context().addInitScript((t) => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Restaurant Admin'); localStorage.setItem('i18nextLng', 'en');
  }, token);
}

test('1) 상위에 메뉴가 있으면 «옮기기» 미체크 · Create 잠김 → 체크하면 풀림', async ({ page }) => {
  await auth(page);
  await page.goto(`/restaurant/${RID}/categories`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /add category|new category/i }).first().click();
  await page.getByPlaceholder('e.g., Main Dishes').fill('Consent Check Sub');
  await page.locator('select').filter({ has: page.locator('option', { hasText: 'None — top-level category' }) }).first().selectOption(String(parentCat.id));
  const box = page.locator('label:has-text("into this subcategory") input[type="checkbox"]');
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  const create = page.getByRole('button', { name: /^create$/i });
  await expect(create).toBeDisabled();
  await expect(page.getByText('becomes a group and holds no items itself')).toBeVisible();
  await box.check();
  await expect(create).toBeEnabled();
  await page.getByRole('button', { name: /^cancel$/i }).click();
});

test('2) % · ⬇ 이름 분류로 옮긴 세트 — 편집 창 Category 칸이 그 분류', async ({ page, request }) => {
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  // 운영과 같은 순서: 상위(세트가 든 분류) 밑에 «옮기기» 로 만들기 → 상위를 «없음» 으로
  const c = await request.post(`${api}/categories?restaurantId=${RID}`, { headers: H, data: { name: CAT, emoji: '🍭', parent_id: String(parentCat.id), move_menus: true } });
  expect(c.status()).toBe(201);
  newCatId = (await c.json()).data.id;
  const u = await request.put(`${api}/categories/id/${newCatId}?restaurantId=${RID}`, { headers: H, data: { name: CAT, parent_id: null } });
  expect(u.ok()).toBeTruthy();
  await auth(page);
  await page.goto(`/restaurant/${RID}/menu`, { waitUntil: 'domcontentloaded' });
  const card = page.locator(`text=${setItem.name}`).first();
  await card.waitFor();
  await page.getByRole('button', { name: new RegExp(`^${CAT.replace(/[%⬇]/g, '.')}`) }).first().click().catch(() => {});
  const cardBox = page.locator('div', { has: page.getByRole('heading', { name: setItem.name, exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Edit', exact: true }) }).last();
  const editBtn = cardBox.getByRole('button', { name: 'Edit', exact: true });
  await editBtn.click();
  await expect(page.getByRole('heading', { name: /Edit Set Menu/i })).toBeVisible();
  const sel = page.locator('select').filter({ has: page.locator('option', { hasText: '-- Select Category --' }) }).first();
  await expect(sel).toHaveValue(String(newCatId));
  const label = await sel.evaluate((s) => s.options[s.selectedIndex].text);
  expect(label).toContain(CAT);
});
