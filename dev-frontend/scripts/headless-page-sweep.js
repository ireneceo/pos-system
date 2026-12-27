// Headless mount test: visits each RA + BG sidebar destination, captures
// console errors and pageerror events. Detects ErrorBoundary fallback by
// scanning for known fallback strings.
//
// Usage: RA_TOKEN=... BG_TOKEN=... RA_RID=8 BG_BRANDID=1 \
//        node scripts/headless-page-sweep.js
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'https://dev.purplehere.com';
// 개발 사이트 로그인 관문 통과 표식(2026-11-28 Fable §R3) — 값은 출력하지 않는다. 막히면 GATE_BLOCKED 로 바로 실패.
const { gateTestHeaders, isGateLogin } = require('./lib/gateTestHeaders');
const GATE_HEADERS = process.env.SWEEP_NO_GATE_HEADER ? undefined : gateTestHeaders();
const RA_TOKEN = process.env.RA_TOKEN;
const BG_TOKEN = process.env.BG_TOKEN;
const RA_RID = process.env.RA_RID || '5';
const BG_BRANDID = process.env.BG_BRANDID || '1';

// Routes that load real components (skip pure redirects / external).
// Source of truth: MainLayout.tsx restaurantCategories + brandCategories.
const RA_ROUTES = [
  `/restaurant/${RA_RID}/dashboard`,
  `/restaurant/${RA_RID}/live-orders`,
  `/restaurant/${RA_RID}/reservations`,
  `/restaurant/${RA_RID}/pos-terminal`,
  `/restaurant/${RA_RID}/floor-plan`,
  `/restaurant/${RA_RID}/floor-plan?view=items`,
  `/restaurant/${RA_RID}/floor-plan?view=takeaway`,
  `/restaurant/${RA_RID}/kitchen`,
  // 직원 출퇴근·휴가(2026-10-16)
  `/restaurant/${RA_RID}/attendance`,
  `/restaurant/${RA_RID}/attendance?tab=records`,
  `/restaurant/${RA_RID}/attendance?tab=leave`,
  `/restaurant/${RA_RID}/attendance?tab=calendar`,
  `/restaurant/${RA_RID}/attendance?tab=settings`,
  `/restaurant/${RA_RID}/my-attendance`,
  `/restaurant/${RA_RID}/time-clock`,
  `/restaurant/${RA_RID}/display`,
  `/restaurant/${RA_RID}/menu`,
  `/restaurant/${RA_RID}/categories`,
  `/restaurant/${RA_RID}/options`,
  `/restaurant/${RA_RID}/recipe-management`,
  `/restaurant/${RA_RID}/recipe-management?tab=categories`,
  `/restaurant/${RA_RID}/recipe-management?tab=recipe-categories`,
  `/restaurant/${RA_RID}/recipe-management?tab=ingredient-categories`,
  `/restaurant/${RA_RID}/recipe-management?tab=stock-categories`,
  `/restaurant/${RA_RID}/recipe-management?tab=ingredients`,
  `/restaurant/${RA_RID}/brand-menu-updates`,
  `/restaurant/${RA_RID}/invoices`,
  `/restaurant/${RA_RID}/cash-management`,
  `/pos/purchase-orders`,
  `/pos/purchase-orders/history`,
  `/restaurant/${RA_RID}/ingredients`,
  `/restaurant/${RA_RID}/inventory`,
  `/pos/suppliers`,
  `/restaurant/${RA_RID}/reports?tab=sales`,
  `/restaurant/${RA_RID}/reports?tab=details`,
  `/restaurant/${RA_RID}/reports?tab=payment`,
  `/restaurant/${RA_RID}/reports?tab=menu`,
  `/restaurant/${RA_RID}/reports?tab=customers`,
  `/restaurant/${RA_RID}/reports?tab=operations`,
  `/restaurant/${RA_RID}/staff`,
  `/restaurant/${RA_RID}/customers`,
  `/restaurant/${RA_RID}/coupons`,
  `/restaurant/${RA_RID}/notices`,
  `/restaurant/${RA_RID}/work-manuals`,
  `/restaurant/${RA_RID}/support`,
  `/restaurant/${RA_RID}/operation-inquiry`,
  `/restaurant/${RA_RID}/profile`,
  `/restaurant/${RA_RID}/company-information`,
  `/restaurant/${RA_RID}/settings?tab=store`,
  `/restaurant/${RA_RID}/settings?tab=operations`,
  `/restaurant/${RA_RID}/settings?tab=payment`,
  `/restaurant/${RA_RID}/settings?tab=printer`,
  `/restaurant/${RA_RID}/settings?tab=kitchenStations`,
  `/restaurant/${RA_RID}/settings?tab=mobileOrder`,
  `/restaurant/${RA_RID}/settings?tab=reservation`,
  `/restaurant/${RA_RID}/settings?tab=membership`,
  `/restaurant/${RA_RID}/notification-settings`,
  `/restaurant/${RA_RID}/history`,
];

// 2026-06-15: 실제 App.tsx 라우트로 교정 + 빈-렌더 감지 추가. 기존 목록의 다수 경로가
// router 에 없어(예: /pos/brand/general/restaurants) 빈 렌더를 "OK"로 오판하던 false positive 제거.
const BG_ROUTES = [
  '/pos/brand/general/dashboard',
  // 2026-09-01 추가: FG 변형(/pos/foodcourt/general/incoming-orders)은 roles-sweep 에 있었는데
  // BG 변형만 빠져 있어 배포 게이트가 이 페이지를 한 번도 열어보지 않았다.
  '/pos/brand/general/incoming-orders',
  // 같은 비대칭이 하나 더 있었다: FG 직원목록(/pos/foodcourt/manager)은 roles-sweep 에 있는데
  // 브랜드 직원목록만 어느 스윕에도 없었다. 2026-09-01 이 파일을 고치고도 못 열어봤던 화면이다.
  '/pos/brand/manager',
  // 2026-09-02 신설: 매장 공유 표준 재료(BG). 그전에는 BG 가 이 목록을 볼 화면이 아예 없었다 —
  //   허용 목록에만 있던 '/pos/ingredients' 는 라우트도 사이드바도 없는 죽은 항목이었다.
  '/pos/brand/general/ingredients',
  '/pos/admin/restaurants',
  '/pos/admin/staff',
  '/pos/admin/managers',
  '/pos/brand/franchise',
  '/pos/brand-products',
  '/pos/brand-product-recipes',
  '/pos/brand-menus',                 // 브랜드메뉴 (적용범위 Scope 포함)
  '/pos/brand-menus?tab=categories',  // Categories 탭
  '/pos/brand-menus?tab=options',     // Option groups 탭
  '/pos/brand/invoices',
  '/pos/brand/trade-invoices',
  '/pos/brand/plans',
  '/pos/brand/general/subscriptions',
  '/pos/brand/general/reports',
  '/pos/brand/general/notices',
  '/pos/brand/general/work-manuals',
  '/pos/brand/general/system-inquiry',
  '/pos/brand/general/operation-inquiry',
  '/pos/profile',
  '/pos/admin/notification-settings',
];

// Strings that indicate the ErrorBoundary fallback rendered.
// Must be specific to the fallback UI — generic words like "Reload" appear in
// normal pages too and produce false positives.
const ERROR_BOUNDARY_MARKERS = [
  'Something went wrong',
  '문제가 발생했습니다',
  '出错了',
  'Sesuatu telah berlaku',
];

async function visitRoute(context, route, label, timeout = 20000) {
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => { errors.push(err.message); });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore some noise that doesn't break the page
      if (text.includes('Failed to load resource') && (text.includes('/uploads/') || text.includes('.png') || text.includes('.jpg'))) return;
      if (text.includes('WebSocket connection') && text.includes('closed before')) return;
      if (text.includes('Download the React DevTools')) return;
      consoleErrors.push(text);
    }
  });

  let url = BASE + route;
  let fallbackDetected = false;
  let status = '';
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout });
    if (isGateLogin(page.url())) { await page.close(); return { route, label, status: 'GATE_BLOCKED', pageerrors: [], consoleErrors: [], fallbackDetected: false }; }
    // Settle async data loads
    await page.waitForTimeout(2500);
    const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 5000) || '');
    // 2026-06-15: 빈 렌더 감지 — React 가 #root 에 아무것도 안 그리면(잘못된 라우트/무음 mount 실패)
    // 예전엔 bodyText 가 비어 ERROR_BOUNDARY 마커도 없어서 "OK" 로 오판했다(false positive).
    const rootKids = await page.evaluate(() => document.getElementById('root')?.children?.length || 0);
    fallbackDetected = ERROR_BOUNDARY_MARKERS.some(m => bodyText.includes(m));
    if (fallbackDetected) status = 'ERROR_BOUNDARY';
    else if (rootKids === 0 || bodyText.trim().length === 0) status = 'EMPTY_RENDER';
    else status = 'OK';
  } catch (e) {
    status = (e.name === 'TimeoutError' ? 'TIMEOUT' : 'NAV_FAIL') + ': ' + e.message.slice(0, 80);
  }

  await page.close();
  return { route, label, status, pageerrors: errors, consoleErrors, fallbackDetected };
}

async function runFor(label, token, routes) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    ...(GATE_HEADERS ? { extraHTTPHeaders: GATE_HEADERS } : {}),
    // 2026-06-05: PWA Service Worker 가 헤드리스 네비게이션을 가로채 /pos(로그인)로
    // 리다이렉트시켜 실제 인증 페이지가 mount 안 되던 문제 → SW 차단으로 토큰 인증이
    // 실제로 적용된다(이전엔 로그인 페이지를 "OK"로 오판할 수 있었음).
    serviceWorkers: 'block',
    storageState: {
      cookies: [],
      origins: [
        {
          origin: BASE,
          localStorage: [
            { name: 'auth_token', value: token },
            { name: 'currentUserRole', value: label === 'RA' ? 'Restaurant Admin' : 'Brand General' },
          ],
        },
      ],
    },
  });

  const results = [];
  for (const route of routes) {
    let r = await visitRoute(context, route, label);
    if (r.status === 'GATE_BLOCKED') {
      console.error(`\n✗ GATE_BLOCKED — 개발 사이트 로그인 관문에 막힘(${label} ${route} → /__gate/login). 검사한 화면이 없습니다.`);
      console.error('  관문 시험 표식이 붙는지 확인: scripts/lib/gateTestHeaders.js');
      await browser.close();
      process.exit(1);
    }
    // 2026-07-10: 전이적 flake(배포 빌드 직후 네비/네트워크 blip, SW 스왑 타이밍) 흡수 — 실패 시 1회 재검.
    // 진짜 페이지 크래시는 재검도 실패 → 여전히 잡힌다(가드 약화 아님). e2e playwright retries:2 와 동일 원리.
    if (r.status !== 'OK' || r.pageerrors.length > 0) {
      await new Promise((res) => setTimeout(res, 1500));
      // 2026-12-27(Fable 원인 판정): «시간 초과» 로 걸린 화면은 다시 열 때 60초까지 기다린다 — 서버가 잠깐 바쁜 것과 안 뜨는 화면을 가른다.
      //   크래시·빈 화면·오류 화면은 기다리는 시간을 늘리지 않는다. 60초에도 안 뜨면 그대로 실패.
      const slow = r.status.startsWith('TIMEOUT');
      const t0 = Date.now();
      const retry = await visitRoute(context, route, label, slow ? 60000 : 20000);
      if (retry.status === 'OK' && retry.pageerrors.length === 0) console.log(`  ↻ [${label}] ${route} 재검 통과(${slow ? `시간 초과 → 다시 ${((Date.now() - t0) / 1000).toFixed(1)}초` : '전이적 flake 흡수'})`);
      r = retry;
    }
    const flag = r.status === 'OK' && r.pageerrors.length === 0 ? '✓' : '✗';
    console.log(`${flag} [${label}] ${route} → ${r.status}` + (r.pageerrors.length ? ` | ${r.pageerrors.length} pageerror(s)` : '') + (r.consoleErrors.length ? ` | ${r.consoleErrors.length} console err` : ''));
    if (r.pageerrors.length) r.pageerrors.slice(0, 2).forEach(e => console.log('    ⚠ ' + e.slice(0, 200)));
    if (r.fallbackDetected) console.log('    ⚠ ErrorBoundary fallback rendered');
    results.push(r);
  }

  await browser.close();
  return results;
}

(async () => {
  const all = [];
  if (RA_TOKEN) {
    console.log(`\n=== RA sweep (${RA_ROUTES.length} routes) ===`);
    all.push(...await runFor('RA', RA_TOKEN, RA_ROUTES));
  }
  if (BG_TOKEN) {
    console.log(`\n=== BG sweep (${BG_ROUTES.length} routes) ===`);
    all.push(...await runFor('BG', BG_TOKEN, BG_ROUTES));
  }

  const failed = all.filter(r => r.status !== 'OK' || r.pageerrors.length > 0);
  console.log(`\n=== Summary: ${all.length - failed.length}/${all.length} OK · ${failed.length} failed ===`);
  if (failed.length) {
    console.log('\nFailing routes:');
    failed.forEach(r => {
      console.log(`  [${r.label}] ${r.route} → ${r.status}`);
      r.pageerrors.slice(0, 1).forEach(e => console.log('    ⚠ ' + e.slice(0, 200)));
    });
  }
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
