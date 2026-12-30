// @ts-check
/**
 * 재고품목 화면 글이 보는 사람 언어로 나온다 — 탭·필터·카드 단추·삭제 창·수정/새 품목 창·상세 창·빈 화면 (2026-12-29).
 * 데모 매장 38 읽기만: 이 시험은 GET 말고는 모두 막아서 아무것도 지우거나 저장하지 않는다.
 */
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL, storageStateFor } = require('./fixtures/demo-guard');

const SHOTS = process.env.SHOTS || '';
const EXPECT = {
  en: { tab: 'Stock Items', cat: 'Categories', all: 'All Categories', del: 'Delete', title: 'Delete Stock Item', body: 'Are you sure you want to delete "', cancel: 'Cancel', connect: /No seller — click|Add another seller/, ext: 'Register on external supplier' },
  ko: { tab: '재고품목', cat: '카테고리', all: '전체 카테고리', del: '삭제', title: '재고 품목 삭제', body: '재고 품목을 삭제할까요?', cancel: '취소', connect: /눌러서 연결|공급업체 더 연결/, ext: '외부 공급업체로 등록' },
  zh: { tab: '库存品', cat: '分类', all: '全部分类', del: '删除', title: '删除库存品项', body: '确定要删除', cancel: '取消', connect: /点击关联|再关联一个/, ext: '登记到外部供应商' },
  ms: { tab: 'Item Stok', cat: 'Kategori', all: 'Semua Kategori', del: 'Padam', title: 'Padam Item Stok', body: 'Adakah anda pasti mahu memadam', cancel: 'Batal', connect: /klik untuk pautkan|Tambah pembekal lain/, ext: 'Daftar pada pembekal luar' },
};
// 화면에 남으면 안 되는 영어(매장 자료·단위는 빼고 화면이 쓰던 글만)
const LEFTOVER = /\b(BRAND|FC|SUP) ·|Pick a catalog|Loading catalog|Unit conversion|All Categories|\bSellers\b|No seller|Add another|Register on|Delete Ingredient|Are you sure|cannot be undone|No ingredients found|Try adjusting|Edit Stock Item|New Stock Item|Create Stock|Update Stock|Stock Item Name|Base Quantity|Base Qty|Unit Cost|Minimum Stock|Min Stock|Current Stock|Select (category|unit)|Supplier source|Connect supplier|Drag & drop|PNG, JPG, GIF up|Change Image|Remove Image|Used In|Not linked|Loading\.\.\.|\bCancel\b|\bSave\b|\bDelete\b/;

let token;
test.beforeAll(async ({}, info) => {
  assertDevBaseURL(info.project.use.baseURL);
  token = execFileSync('node', ['-e', `(async () => { require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true }); console.log = () => {};
    const M = require('/var/www/dev-backend/models'); const u = await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } });
    process.stdout.write('@@' + require('/var/www/dev-backend/node_modules/jsonwebtoken').sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '30m' })); process.exit(0); })()`],
  { encoding: 'utf8', cwd: '/var/www/dev-backend' }).split('@@').pop();
});

// 번역 파일이 늦게 와도 키 이름(item.sellers · ingredientsPage.loading 등)이 화면에 비치지 않는다
//   묶음을 하나씩 늦춘다 — 어느 하나를 기다리지 않아도 잡히게 (2026-12-30: recipes 를 안 늦춰 제목의 키 이름을 놓쳤다)
for (const slow of ['recipes', 'ingredients', 'purchaseOrders', 'brand', 'inventory']) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    test(`번역이 늦어도 날것 키가 안 보임 ${slow} ${width}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      let held = 0;
      await page.route(`**/locales/*/${slow}.json*`, async (r) => { held++; await new Promise((f) => setTimeout(f, 6000)); await r.continue(); });
      await page.addInitScript(() => {
        localStorage.setItem('i18nextLng', 'ko');
        window.__raw = [];
        const look = () => { const m = document.body?.innerText.match(/\b(item|stock|connect|stockError|ingredients|ingredientsPage|ingredientsTab|ingredientCategoriesTab|productIngredientsTab)\.[a-z][A-Za-z]+/); if (m && !window.__raw.includes(m[0])) window.__raw.push(m[0]); };
        new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
      });
      await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('외부 공급업체로 등록').first()).toBeVisible({ timeout: 40000 });
      expect(held).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.__raw)).toEqual([]);
      await ctx.close();
    });
  }
}

// 저장이 거절된 까닭이 보는 사람 언어로 나온다 — 새로 만들기는 전부 거절되는 값만, 수정은 «[확인용-AI]» 품목 하나를 만들어 번호로 지운다 (2026-12-30)
const REJECT = {
  en: { dup: /^"Gochujang.*" already exists/, neg: 'Cost must be 0 or more.', long: 'The name is too long. Use 100 characters or fewer.', big: 'That cost is too large.' },
  ko: { dup: /^«Gochujang.*» 품목이 이미 있어요/, neg: '비용은 0 이상이어야 해요.', long: '이름이 너무 길어요. 100자 이내로 줄여 주세요.', big: '비용이 너무 커요.' },
  zh: { dup: /^“Gochujang.*”已存在/, neg: '成本不能小于 0。', long: '名称过长，请控制在 100 个字符以内。', big: '成本数值过大。' },
  ms: { dup: /^"Gochujang.*" sudah wujud/, neg: 'Kos mesti 0 atau lebih.', long: 'Nama terlalu panjang. Gunakan 100 aksara atau kurang.', big: 'Kos terlalu besar.' },
};
for (const [lang, x] of Object.entries(REJECT)) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    test(`저장 거절 안내 ${lang} ${width}`, async ({ browser, baseURL, request }) => {
      const auth = { Authorization: `Bearer ${token}` };
      const api = `${baseURL}/api/restaurants/38/ingredients`;
      const name = `[확인용-AI] reject ${lang}${width} ${Date.now().toString(36)}`;
      const made = (await (await request.post(api, { headers: auth, data: { name, unit: 'kg', unit_cost: 5 } })).json()).data;
      expect(made?.id).toBeTruthy();
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
      try {
        const page = await ctx.newPage();
        await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lang);
        await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });
        const form = page.locator('#ingredient-form');
        const nameBox = form.locator('input[type="text"]').first();
        const cost = form.getByPlaceholder('0.00');
        const tryAll = async (where) => {
          for (const [k, n, c] of [['dup', 'Gochujang (Red Pepper Paste)', '5'], ['neg', `${name} x`, '-3'], ['long', 'L'.repeat(300), '5'], ['big', `${name} x`, '1000000']]) {
            await nameBox.fill(n); await cost.fill(c);
            const [res] = await Promise.all([
              page.waitForResponse((r) => /\/ingredients(\/\d+)?$/.test(r.url()) && r.request().method() !== 'GET'),
              page.locator('button[form="ingredient-form"]').click(),
            ]);
            await expect(page.getByText(x[k], typeof x[k] === 'string' ? { exact: true } : {}), `${where} ${k}`).toBeVisible();
            expect(res.status(), `${where} ${k}`).toBe(k === 'dup' ? 409 : 400);
            if (SHOTS) await page.screenshot({ path: `${SHOTS}/${lang}-${width}-reject-${where}-${k}.png` });
            await page.getByRole('button', { name: /^(OK|확인|确定|确认|好的)$/ }).last().click();
          }
        };
        const search = page.locator('input[type="text"]').first();
        await search.fill(name, { timeout: 40000 });
        const del = page.getByRole('button', { name: EXPECT[lang].del, exact: true });
        await expect(del).toHaveCount(1, { timeout: 30000 });

        await page.locator('[data-controls-trailing] button').last().click();
        await form.locator('select').nth(0).selectOption({ index: 1 });
        await form.locator('select').nth(1).selectOption('kg');
        await tryAll('new');
        await page.getByRole('button', { name: EXPECT[lang].cancel, exact: true }).click();

        await del.locator('xpath=../button[1]').click();
        await form.locator('select').nth(0).selectOption({ index: 1 });
        await tryAll('edit');
      } finally {
        await ctx.close();
        const gone = await request.delete(`${api}/${made.id}`, { headers: auth });
        expect(gone.status()).toBe(200);
      }
    });
  }
}

for (const [lang, x] of Object.entries(EXPECT)) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    test(`재고품목 글 ${lang} ${width}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/api/**/ingredients/**', (r) => (r.request().method() === 'GET' ? r.continue() : r.abort()));
      await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lang);
      await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });

      const clean = async (where) => {
        const txt = await page.locator('body').innerText();
        expect(txt, `${where}: 날것 키`).not.toMatch(/\b(item|ingredientsTab|productIngredientsTab|button|nav)\.[a-z][A-Za-z]+/);
        if (lang !== 'en') expect(txt.match(LEFTOVER)?.[0], `${where}: 영어 남음`).toBeUndefined();
      };
      const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${lang}-${width}-${n}.png` }); };

      const search = page.locator('input[type="text"]').first();
      await search.fill('Gochujang', { timeout: 40000 });
      const del = page.getByRole('button', { name: x.del, exact: true });
      await expect(del.first()).toBeVisible({ timeout: 30000 });
      await expect(page.getByRole('button', { name: new RegExp(`^${x.tab}`) }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: new RegExp(`^${x.cat}`) }).first()).toBeVisible();
      await expect(page.locator('select').first().locator('option').first()).toHaveText(x.all);
      const connect = page.getByRole('button', { name: x.connect }).first();
      const ext = page.getByRole('button', { name: x.ext }).first();
      await expect(connect).toBeVisible();
      await expect(ext).toBeVisible();
      for (const b of [connect, ext]) {
        const fits = await b.evaluate((el) => { const r = el.getBoundingClientRect(); const c = el.parentElement?.parentElement?.getBoundingClientRect(); return r.right <= innerWidth && !!c && r.right <= c.right + 1; });
        expect(fits, '단추가 카드 밖으로 넘침').toBe(true);
      }
      await clean('카드');
      await shot('card');

      // 삭제 창 — 취소만 누른다
      await del.first().click();
      await expect(page.getByText(x.title, { exact: true })).toBeVisible();
      await expect(page.getByText(x.body)).toContainText('Gochujang');
      await clean('삭제 창');
      await shot('delete');
      await page.getByRole('button', { name: x.cancel, exact: true }).click();
      await expect(page.getByText(x.title, { exact: true })).toHaveCount(0);

      // 수정 창
      await del.first().locator('xpath=../button[1]').click();
      await expect(page.locator('#ingredient-form')).toBeVisible();
      await clean('수정 창');
      await shot('edit');
      await page.getByRole('button', { name: x.cancel, exact: true }).click();
      await expect(page.locator('#ingredient-form')).toHaveCount(0);

      // 새 품목 창
      await page.locator('[data-controls-trailing] button').last().click();
      await expect(page.locator('#ingredient-form')).toBeVisible();
      await clean('새 품목 창');
      await shot('new');
      await page.getByRole('button', { name: x.cancel, exact: true }).click();
      await expect(page.locator('#ingredient-form')).toHaveCount(0);

      // 상세 창
      await page.getByText(/^Gochujang/).first().click();
      await page.waitForTimeout(800);
      await clean('상세 창');
      await shot('detail');
      await page.keyboard.press('Escape');

      // 빈 화면
      await page.reload({ waitUntil: 'domcontentloaded' });
      await search.fill('zzqq-none', { timeout: 40000 });
      await expect(del).toHaveCount(0);
      await page.waitForTimeout(300);
      await clean('빈 화면');
      await shot('empty');

      expect(errors).toEqual([]);
      await ctx.close();
    });
  }
}

// 공급업체 종류 표시(브랜드·푸드코트·공급업체)와 «공급업체 상품 연결» 창 — 예전엔 BRAND·FC·SUP 와 영어 창 (2026-12-30)
const SELLER = {
  en: { brand: 'BRAND', foodcourt: 'FC', supplier: 'SUP', title: 'Connect supplier product', go: 'Connect' },
  ko: { brand: '브랜드', foodcourt: '푸드코트', supplier: '공급업체', title: '공급업체 상품 연결', go: '연결' },
  zh: { brand: '品牌', foodcourt: '美食广场', supplier: '供应商', title: '关联供应商商品', go: '关联' },
  ms: { brand: 'Jenama', foodcourt: 'Medan Selera', supplier: 'Pembekal', title: 'Pautkan produk pembekal', go: 'Pautkan' },
};
for (const [lang, x] of Object.entries(SELLER)) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    test(`공급업체 종류·연결 창 ${lang} ${width}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ storageState: storageStateFor(baseURL, token, 'Restaurant Admin'), viewport: { width, height }, ignoreHTTPSErrors: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // 읽기만 — 목록 응답의 Gochujang 에만 세 종류 연결을 끼워 넣는다(DB 는 그대로)
      let injected = 0;
      await page.route(/\/api\/restaurants\/38\/ingredients(\?|$)/, async (r) => {
        if (r.request().method() !== 'GET') return r.abort();
        const res = await r.fetch(); const j = await res.json();
        const list = Array.isArray(j.data) ? j.data : j.data?.ingredients || [];
        for (const i of list) if (/^Gochujang/.test(i.name)) { injected++; i.sellers = ['brand', 'foodcourt', 'supplier'].map((k, n) => ({ id: 900001 + n, seller_type: k, seller_name: `Seller-${k}`, seller_product_name: 'P', seller_product_id: 900001 + n, seller_unit: 'kg', unit_price: 5, unit_conversion: 1 })); }
        return r.fulfill({ response: res, json: j });
      });
      await page.addInitScript((l) => { localStorage.setItem('i18nextLng', l); localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 86400000)); }, lang);
      await page.goto('/restaurant/38/ingredients', { waitUntil: 'domcontentloaded' });
      const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${lang}-${width}-${n}.png` }); };
      const labels = async (root, where) => { for (const k of ['brand', 'foodcourt', 'supplier']) await expect(root.getByText(`${x[k]} · Seller-${k}`).first(), where).toBeVisible(); };
      const clean = async (where) => {
        const txt = await page.locator('body').innerText();
        expect(txt, `${where}: 날것 키`).not.toMatch(/\b(connect|sellerType)\.[a-z][A-Za-z]+/);
        if (lang !== 'en') expect(txt.match(LEFTOVER)?.[0], `${where}: 영어 남음`).toBeUndefined();
      };

      await page.locator('input[type="text"]').first().fill('Gochujang', { timeout: 40000 });
      await labels(page, '카드');
      expect(injected).toBeGreaterThan(0);
      await clean('카드');
      await shot('seller-card');

      // 연결 창 — 고르기만 하고 연결은 누르지 않는다
      await page.getByRole('button', { name: EXPECT[lang].connect }).first().click();
      await expect(page.getByRole('heading', { name: x.title, exact: true })).toBeVisible();
      const go = page.getByRole('button', { name: x.go, exact: true });
      await expect(go).toBeVisible();
      const item = page.locator('button').filter({ hasText: /SKU:/ }).first();
      await expect(item).toBeVisible({ timeout: 20000 });
      await expect(item.locator('span').first()).toHaveText(new RegExp(`^(${x.brand}|${x.foodcourt}|${x.supplier})$`));
      await item.click();
      await clean('연결 창');
      await shot('seller-connect');
      await page.getByRole('button', { name: EXPECT[lang].cancel, exact: true }).click();
      await expect(page.getByRole('heading', { name: x.title, exact: true })).toHaveCount(0);

      // 수정 창
      await page.getByRole('button', { name: EXPECT[lang].del, exact: true }).first().locator('xpath=../button[1]').click();
      const form = page.locator('#ingredient-form');
      await form.getByText(/Seller-supplier/).first().scrollIntoViewIfNeeded();
      await labels(form, '수정 창');
      await clean('수정 창');
      await shot('seller-edit');

      expect(errors).toEqual([]);
      await ctx.close();
    });
  }
}
