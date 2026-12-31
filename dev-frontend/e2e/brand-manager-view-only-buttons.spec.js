// @ts-check
/**
 * 매니저 «보기만» 메뉴에는 저장 단추가 없다 (2026-12-31 · fable-design-20261214 §4-3)
 *   데모 브랜드(실제 목록이 있는 화면)에 붙인 임시 is_test 매니저로 메뉴 화면 전부를 «보기만» → «수정까지» 로 열어 보이는 단추를 견준다.
 *   누르지 않는다(읽기만). 끝에 임시 계정을 지운다.
 */
const { test, expect } = require('@playwright/test');
const { assertDevBaseURL } = require('./fixtures/demo-guard');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');
const TAG = 'zzbmb' + Date.now().toString(36);
const Q = (s, r) => sequelize.query(s, { replacements: r });
const KEYS = ['management', 'products', 'operations', 'reports', 'communication', 'plans_payments'];
const EDIT = ['dashboard', ...KEYS];
const VIEW = ['dashboard', ...KEYS.map(k => `${k}:view`)];
// [주소, 수정까지일 때 저장 단추가 꼭 보여야 하는가]
const SCREENS = [
  ['/pos/brand-products?tab=products', true], ['/pos/brand-products?tab=categories', true], ['/pos/brand-products?tab=options', true],
  ['/pos/brand-product-recipes', true], ['/pos/brand-ingredients', true], ['/pos/brand-inventory', false], 
  ['/pos/brand-product-recipes?tab=recipe-categories', true], ['/pos/brand-ingredients?tab=ingredient-categories', true],
  ['/pos/brand-inventory?tab=list', true], ['/pos/brand-inventory?tab=categories', true],
  ['/pos/purchase-orders/history', false], ['/pos/brand/invoices?tab=to_confirm', false], ['/pos/brand/invoices?tab=issued', true], ['/pos/brand/invoices?tab=categories', true],
  ['/pos/suppliers', true],
  ['/pos/brand/general/incoming-orders', true], ['/pos/purchase-orders', true], ['/pos/purchase-orders/new', false],
  ['/pos/purchase-orders/staging', false], ['/pos/purchase-orders/recurring', false], ['/pos/brand/invoices', false], ['/pos/brand/trade-invoices', false],
  ['/pos/brand/general/management', true], ['/pos/brand-menus', true], ['/pos/brand-menus?tab=categories', true], ['/pos/brand-menus?tab=options', true],
  ['/pos/brand-menus?tab=settings', true], ['/pos/recipes', true], ['/pos/recipes?tab=recipe-categories', true], ['/pos/brand/franchise', true],
  ['/pos/brand/franchise-map', false], ['/pos/manager/restaurants', true], ['/pos/manager/admins', true], ['/pos/manager/coupons', true],
  ['/pos/brand/general/notices', true], ['/pos/brand/general/work-manuals', true], ['/pos/brand/general/operation-inquiry', false],
  ['/pos/manager/notification-settings?tab=email', false],
  ['/pos/brand/plans', true], ['/pos/brand/general/subscriptions', true],
];
const WRITE = /^(\+|✎|✕|×)|\b(add|new|create|edit|delete|remove|save|submit|confirm|reject|approve|receive|pay|assign|change|discard|push|issue|cancel order|cancel|terminate|renew|deactivate|activate|upload|copy|resume|pause|connect|link existing|set price|prices|mark|start stock|adjust|merge|import|move|send|apply|upload csv|manage categories|turn off|share to stores|link supplier|also sell)\b/i;
// 저장이 아닌 것 — 알림 종(본인 알림) · 탭 이름
const NOT_WRITE = /^(Mark all read|Invoices to Pay|Import Data)$/;
const isWrite = b => WRITE.test(b) && !NOT_WRITE.test(b);
let bms = [];
test.describe.configure({ mode: 'serial' });
// 고장주입: INJECT=products,operations 이면 «보기만» 계정에 그 묶음 수정 권한을 준다 → 이 시험이 실패해야 정상
if (process.env.INJECT) VIEW.splice(0, VIEW.length, ...VIEW.map(x => process.env.INJECT.split(',').some(k => x === `${k}:view`) ? x.replace(':view', '') : x));
test.beforeAll(async ({ baseURL }) => {
  assertDevBaseURL(baseURL);
  const [[o]] = await Q("SELECT u.id FROM users u WHERE u.username = 'demo-brand' AND u.role = 'Brand General' LIMIT 1", []);
  const [bs] = await Q('SELECT id FROM brands WHERE owner_id = ? ORDER BY id', [o.id]);
  for (const [k, perms] of [['v', VIEW], ['e', EDIT]]) {
    const [id] = await Q(`INSERT INTO users (username, email, password, role, full_name, brand_id, permissions, subscription_status, is_active, email_verified, is_demo, is_test, createdAt, updatedAt)
      VALUES (?, ?, 'x', 'Brand Manager', 'ZZ E2E buttons', ?, ?, 'active', 1, 1, 0, 1, NOW(), NOW())`, [TAG + k, `${TAG}${k}@example.com`, bs[0].id, JSON.stringify(perms)]);
    bms.push(id);
    for (const b of bs) await Q('INSERT INTO brand_manager_brands (user_id, brand_id) VALUES (?, ?)', [id, b.id]);
  }
  // 상세 화면 — 데모 브랜드의 발주(상태마다 하나)·계약(단계마다 하나)
  const ids = bs.map(b => b.id);
  const [pos] = await Q("SELECT MIN(id) id FROM purchase_orders WHERE entity_type = 'brand' AND entity_id IN (?) GROUP BY status", [ids]);
  for (const r of pos) SCREENS.push([`/pos/purchase-orders/${r.id}`, false]);
  const [cs] = await Q("SELECT MIN(c.id) id FROM contracts c WHERE c.entity_type = 'brand' AND c.entity_id IN (?) GROUP BY c.stage", [ids]);
  for (const r of cs) SCREENS.push([`/pos/brand/franchise?id=${r.id}`, false]);
});
test.afterAll(async () => {
  for (const id of bms) {
    await Q('DELETE FROM brand_manager_brands WHERE user_id = ?', [id]);
    await Q('DELETE FROM activity_logs WHERE user_id = ?', [id]).catch(() => {});
    for (const t of ['comment_reads', 'push_logs']) await Q(`DELETE FROM ${t} WHERE user_id = ?`, [id]);
    await Q('DELETE FROM users WHERE id = ?', [id]);
  }
  // 연결은 닫지 않는다 — 같은 일꾼이 다른 시험 파일과 나눠 쓴다(일꾼이 끝나면 닫힘)
});

/** 본문(사이드바·머리줄 빼고)에 보이고 누를 수 있는 단추의 이름 */
const buttons = page => page.evaluate(() => {
  const main = document.querySelector('main') || document.body;
  return [...new Set([...main.querySelectorAll('button,[role="button"]')].filter(b => {
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !b.disabled && !b.closest('nav,aside,header[data-app-header]') && !b.matches(':disabled');
  }).map(b => (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50)).filter(Boolean))];
});

async function sweep(browser, bm) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, serviceWorkers: 'block' });
  let api = 0; const limited = []; ctx.on('response', x => { if (/\/api\//.test(x.url())) { api++; if (x.status() === 429) limited.push(x.url()); } });
  await ctx.addInitScript(t => {
    localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Brand Manager'); localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('pos.pwa-install.dismissed_until', String(Date.now() + 864e5));
  }, jwt.sign({ userId: bm }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  const out = {}; const errors = []; const queue = SCREENS.map(s => s[0]);
  await Promise.all([0, 1].map(async () => {
    const page = await ctx.newPage();
    // 앱 자동 갱신(index.tsx reg.update, 60초마다)은 이 시험이 서비스 워커를 막아 나는 오류라 뺀다
    page.on('pageerror', e => /reading 'update'/.test(e.message) || errors.push(`${page.url()} ${e}${process.env.DUMP ? e.stack : ''}`));
    for (let p = queue.shift(); p; p = queue.shift()) {
      // 첫 화면만 새로 열고 나머지는 앱 안에서 이동 — 요청 한도(한 주소 15분 5,000)를 아낀다. 한도를 넘으면 로그인 화면으로 튕긴다
      //   (같은 화면의 다른 탭·메뉴 화면은 주소만 바꿔서는 안 옮겨 가는 곳이 있어 새로 연다)
      const at = page.url() === 'about:blank' ? '' : new URL(page.url()).pathname; const to = p.split('?')[0];
      if (!at || at === to || /brand-menus/.test(at + to)) await page.goto(p, { waitUntil: 'domcontentloaded' });
      else await page.evaluate(u => { window.history.pushState(null, '', u); window.dispatchEvent(new PopStateEvent('popstate')); }, p);
      // 화면이 다 뜬 뒤에 잰다 — 단추 목록이 0.8초 간격 두 번 같고(목록 읽기 끝) 비어 있지 않을 때까지
      let prev = ''; const end = Date.now() + 25000;
      while (Date.now() < end) {
        await page.waitForTimeout(800);
        const busy = await page.getByText(/^loading/i).count();
        const now = (await buttons(page)).join('|');
        if (now && now === prev && !busy) break;
        prev = now;
      }
      const openInputs = () => page.evaluate(() => [...(document.querySelector('main') || document.body).querySelectorAll('input,select,textarea')].filter(i => i.getBoundingClientRect().width > 0 && !i.matches(':disabled') && !i.readOnly).map(i => i.placeholder || i.getAttribute('aria-label') || i.name || `${i.tagName}:${i.type}`));
      const btns = new Set(await buttons(page)); let inputs = await openInputs();
      if (/franchise\?id=/.test(p)) {   // 접힌 절을 하나씩 펼쳐 절마다 잰다
        const heads = page.locator('button,[role="button"]').filter({ hasText: /^\s*[▶▼▾]/ });
        await expect(heads.nth(3)).toBeVisible({ timeout: 15000 }); const n = await heads.count(); expect(n, `${p} 절 수`).toBeGreaterThan(3);
        for (let k = 0; k < n; k++) {
          const h = heads.nth(k);
          if (/^\s*▶/.test(await h.textContent())) { await h.click(); await page.waitForTimeout(400); }
          (await buttons(page)).forEach(b => btns.add(b)); { const o = await openInputs(); if (o.length > inputs.length) inputs = o; }
        }
      }
      out[p] = { btns: [...btns], path: new URL(page.url()).pathname, inputs, line: await page.getByTestId('manager-view-only-line').count() };
    }
  }));
  await ctx.close();
  if (process.env.DUMP) console.log(`api ${api}`);
  expect(limited, '요청 한도에 걸림 — 15분 뒤 다시').toEqual([]);
  return { out, errors };
}

test.describe.configure({ retries: 0 });
test('보기만 = 모든 메뉴 화면에 저장 단추 0 · 수정까지 = 저장 단추가 그대로 있음', async ({ browser }) => {
  test.setTimeout(240000);
  const [v, e] = await Promise.all([sweep(browser, bms[0]), sweep(browser, bms[1])]);
  if (process.env.DUMP) require('fs').writeFileSync(process.env.DUMP, JSON.stringify({ v: v.out, e: e.out }, null, 1));
  const left = []; const missing = []; const noLine = [];
  for (const [p, must] of SCREENS) {
    const writes = v.out[p].btns.filter(isWrite);
    if (writes.length) left.push(`${p}: ${writes.join(' | ')}`);
    if (!v.out[p].line && !/notification-settings/.test(p)) noLine.push(`${p} → ${v.out[p].path}`);
    if (/franchise\?id=|notification-settings/.test(p)) { /* 계약 상세·메일 발송 설정 — 칸도 잠김 */ expect(v.out[p].inputs.filter(x => x !== 'INPUT:checkbox' || /notification/.test(p)), `${p} 열린 칸`).toEqual([]); }  // 공통 틀의 칸 1개뿐
    if (must && !e.out[p].btns.some(isWrite)) missing.push(p);
  }
  expect(left, '보기만인데 남은 저장 단추').toEqual([]);
  expect(noLine, '보기만 안내 줄이 없는 화면(다른 데로 튕김?)').toEqual([]);
  expect(missing, '수정까지인데 저장 단추가 없는 화면').toEqual([]);
  expect([...v.errors, ...e.errors]).toEqual([]);
});
