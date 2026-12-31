/**
 * 브랜드 매니저 쓰기 경로 표 — 어느 메뉴 묶음의 쓰기인지
 *   (2026-12-15 · .claude/fable-design-20261214-brand-manager-read-write.md §3-2).
 *
 *   classify(method, path) →
 *     string[]  묶음 키(여럿이면 그중 하나라도 'edit' 이면 통과)
 *     'self'    본인 일(로그인·모자 전환·내 언어/비밀번호·알림 읽음·푸시·초대 수락·오류 신고)
 *     'read'    POST 지만 읽기(미리보기·검사)
 *     'pass'    매니저 메뉴 일이 아닌 라우트(매장 기기·인쇄·단말기·공급업체·푸드코트·시스템 관리 등) 또는 소유자 전용 —
 *               기존 역할 판정이 그대로 막는다(이 표는 넓히지도 좁히지도 않는다)
 *     null      표에 없음 → 게이트가 403(닫힘)
 *
 *   맞추기: 경로 앞머리 일치(':x' = 아무 한 칸) 중 **가장 긴 것**(칸 수 → 글자 칸 수 순). 메서드가 적힌 규칙은 그 메서드만.
 *   묶음 배정 기준 = 사이드바(MainLayout brandCategories)의 메뉴 화면이 부르는 쓰기 API.
 *   한 화면이 다른 묶음의 쓰기를 쓰면 두 묶음을 다 적는다.
 *   새 쓰기 라우트를 만들면 여기에 분류해야 tests/manager-route-map.test.js 가 통과한다.
 */
const ALL_GROUPS = ['management', 'products', 'operations', 'reports', 'communication', 'plans_payments'];
const MGMT = ['management'];
const PROD = ['products'];
const OPS = ['operations'];
const COMM = ['communication'];
const PLANS = ['plans_payments'];

// [메서드('*' = 전부 · 'POST,PUT' 처럼 여럿), 경로 앞머리, 분류]
const RULES = [
  // ── 본인 일 ──────────────────────────────────────────────
  ['*', '/api/auth', 'self'],
  ['*', '/api/push', 'self'],
  ['*', '/api/todos', 'self'],
  ['*', '/api/inbox', 'self'],
  ['*', '/api/context-requests', 'self'],          // 수락·거절·요청 — 초대·승인은 라우트가 소유자만
  ['*', '/api/activity-logs', 'self'],
  ['*', '/api/offline-events', 'self'],
  ['*', '/api/referrals', 'self'],
  ['*', '/api/staff/logout', 'self'],
  ['*', '/api/users/language', 'self'],
  ['*', '/api/users/me', 'self'],
  ['PATCH', '/api/users/:id/password', 'self'],    // 내 비밀번호 — 남의 것은 라우트가 막음
  ['*', '/api/notification-settings/preferences', 'self'],
  ['POST', '/api/comments/mark-read', 'self'],
  ['POST', '/api/notices/mark-all-read', 'self'],
  ['POST', '/api/support-tickets', 'self'],        // 오류 신고(utils/reportIssue) + 시스템 문의 새로 쓰기
  ['*', '/api/upload', ALL_GROUPS],                // 파일 올리기 — 어느 메뉴든 수정 권한이 하나는 있어야

  // ── 읽기(POST) ───────────────────────────────────────────
  ['POST', '/api/coupons/validate', 'read'],
  ['POST', '/api/purchase-orders/schedules/preview', 'read'],
  ['POST', '/api/brands/:brandId/recipes/import/preview', 'read'],
  ['POST', '/api/orders/staff-meal/quote', 'read'],
  ['POST', '/api/membership/points/calculate-discount', 'read'],
  ['POST', '/api/import/preview', 'read'],

  // ── management (Brands / Brand Menus / Recipes / Franchise / Restaurants / Restaurant Admins / Franchise Map / Coupons)
  ['*', '/api/brands', MGMT],                      // POST /api/brands · PUT·DELETE /api/brands/:id (소유자만 — 라우트)
  ['*', '/api/brand-menus', MGMT],
  ['*', '/api/brand-menu-categories', MGMT],
  ['*', '/api/brand-menu-option-groups', MGMT],
  ['*', '/api/restaurant/:restaurantId/brand-menus', MGMT],
  ['*', '/api/brands/:brandId/recipes', MGMT],
  ['*', '/api/brands/:brandId/recipe-categories', MGMT],
  ['*', '/api/brands/:brandId/ingredients', ['management', 'products']],
  ['*', '/api/brands/:brandId/ingredient-categories', ['management', 'products']],
  ['*', '/api/contracts', MGMT],
  ['*', '/api/restaurants', MGMT],                 // 매장 만들기·수정·삭제 + 매장 범위 하위(BM 은 Restaurants 메뉴에서)
  ['*', '/api/restaurant', MGMT],
  ['*', '/api/users', MGMT],                       // Restaurant Admins 만들기·수정
  ['*', '/api/coupons', MGMT],
  ['*', '/api/coupon-groups', MGMT],
  ['*', '/api/brand', ['management', 'operations']],  // /api/brand/restaurants/:id/billing-terms · /api/brand/soa (Restaurants 청구 조건 · 정산서)
  ['*', '/api/notification-settings', MGMT],
  ['*', '/api/menu', MGMT],                        // 매장 메뉴(매장 범위 쓰기 — BM 은 Restaurants 메뉴 쪽)
  ['*', '/api/categories', MGMT],
  ['*', '/api/option-groups', MGMT],
  // 매장 쪽 저장도 메뉴 권한을 따른다(2026-12-31 · Fable 권고 fable-gate-20261230) — Restaurants 메뉴에서 매장을 열어 하는 일
  ['*', '/api/store', MGMT],
  ['*', '/api/reservations', MGMT],
  ['*', '/api/membership', MGMT],
  ['*', '/api/customers', MGMT],
  ['*', '/api/import', MGMT],
  ['*', '/api/cash', MGMT],                        // 결제 권한(cashWriteGate)이 그 위에 또 있다
  ['*', '/api/ai-serving', MGMT],
  // 인쇄 길은 그대로 둔다(🔒 인쇄 생명선) — 아래 pass 목록의 5개 + 매장 설정 안의 프린터 3개
  ['*', '/api/store/printer-setup-device', 'pass'],
  ['*', '/api/store/printer-station-seed', 'pass'],
  ['*', '/api/store/printer-emergency', 'pass'],
  ['*', '/api/brands/:id/plans/:planId/restaurants', ['plans_payments', 'management']],  // Subscriptions + Restaurants 화면

  // ── products (Products / Product Recipes / Stock Items / Bulk Link / Inventory / Suppliers)
  ['*', '/api/brand-products', PROD],
  ['*', '/api/brand-product-categories', PROD],
  ['*', '/api/brand-product-option-groups', PROD],
  ['*', '/api/product-recipes', PROD],
  ['*', '/api/product-recipe-categories', PROD],
  ['*', '/api/product-ingredients', PROD],
  ['*', '/api/product-ingredient-categories', PROD],
  ['POST', '/api/product-ingredients/from-catalog', ['products', 'operations']],  // 발주 화면에서도 «카탈로그에서 재료로»
  ['*', '/api/general-stock', PROD],
  ['*', '/api/general-stock-categories', PROD],
  ['*', '/api/ingredient-seller-products', PROD],
  ['*', '/api/ingredients', PROD],
  ['*', '/api/external-suppliers', PROD],
  ['*', '/api/suppliers', PROD],
  ['*', '/api/supplier-contracts', PROD],
  ['*', '/api/brands/:brandId/suppliers', PROD],
  ['*', '/api/brands/:brandId/supplier-categories', PROD],
  ['*', '/api/brands/:brandId/catalog-link', PROD],
  ['*', '/api/brands/:brandId/stock-ledger', PROD],
  ['*', '/api/brands/:brandId/stock-settings', PROD],
  ['*', '/api/brands/company-info', ['products', 'management']],  // SellerShopLinkCard(소유자만 — 라우트)

  // ── operations (Sales Orders / Purchase Order / Order History / Invoices / Trade Invoices)
  ['*', '/api/purchase-orders', OPS],
  ['POST', '/api/purchase-orders/bulk', ['operations', 'products']],          // 재고 화면 «주문하기»
  ['POST', '/api/purchase-orders/:id/receive', ['operations', 'products']],   // 재고 화면 «받기»
  ['*', '/api/seller-orders', OPS],
  ['*', '/api/purchase-invoices', OPS],
  ['*', '/api/invoices', ['operations', 'plans_payments']],
  ['*', '/api/payments', ['operations', 'plans_payments']],
  ['*', '/api/orders', OPS],                       // 매장 주문 — 브랜드 화면에서 쓰는 곳 없음(닫히는 쪽으로 묶음)

  // ── communication (Notices / Work Manuals / Inquiries)
  ['*', '/api/notices', COMM],
  ['*', '/api/work-manuals', COMM],
  ['*', '/api/support-tickets', COMM],
  ['*', '/api/operation-tickets', COMM],
  ['*', '/api/comments', ['communication', 'management']],  // 공지·문의 + 계약 상세 댓글

  // ── plans_payments (Brand Plans / Subscriptions)
  ['*', '/api/brands/:id/plans', PLANS],
  ['*', '/api/subscriptions', PLANS],

  // ── 소유자 전용(라우트가 BG·SA 만) ─────────────────────────
  ['*', '/api/brands/:id/staff', 'pass'],
  ['*', '/api/brands/:id/payment-settings', 'pass'],
  ['*', '/api/brands/:id/subscription', 'pass'],
  ['*', '/api/brands/:id/generate-invoices', 'pass'],
  ['*', '/api/brands/linked-managers', 'pass'],

  // ── 매니저 메뉴 일이 아님(매장 기기·인쇄·공급업체·푸드코트·시스템 관리·손님·공개) ─
  ...[
    '/api/staff', '/api/terminal', '/api/kiosk-devices', '/api/kitchen-stations',
    '/api/qz-tray', '/api/consolidated-print', '/api/print-events', '/api/print-diagnostics', '/api/diagnostic',
    '/api/mobile',
    '/api/public', '/api/webhooks', '/api/carrier-webhooks', '/api/contents', '/api/landing-visits', '/api/site-settings',
    '/api/inquiry-automation', // 2026-12-15 문의 자동 처리 — 전용 열쇠만(로그인 토큰 안 봄 · 작업방 9e627e66)
    '/api/sales-integrations', '/api/hardware-quotes', '/api/rent', '/api/currencies', '/api/deploy', '/api/system-logs',
    '/api/system-products', '/api/system-product-categories', '/api/system-product-option-groups',
    '/api/admin', '/api/plans', '/api/addon-modules', '/api/owner',
    '/api/supplier', '/api/supplier-products', '/api/supplier-product-categories', '/api/supplier-product-option-groups',
    '/api/supplier-inventory', '/api/supplier-companies',
    '/api/foodcourts', '/api/foodcourt', '/api/foodcourt-products', '/api/foodcourt-product-categories',
    '/api/foodcourt-product-option-groups', '/api/foodcourt-branches', '/api/foodcourt-floor-plans', '/api/foodcourt-units',
  ].map(p => ['*', p, 'pass']),
];

function splitPath(p) {
  // 소문자로 — express 는 주소 대소문자를 안 가린다. 글자 그대로 비교하면 /PLANS 가 짧은 규칙으로 떨어져 게이트를 넘는다(2026-12-30 Fable).
  return String(p || '').split('?')[0].toLowerCase().split('/').filter(Boolean);
}

const COMPILED = RULES.map(([methods, prefix, cls]) => {
  const segs = splitPath(prefix);
  return {
    methods: methods === '*' ? null : new Set(methods.split(',').map(s => s.trim().toUpperCase())),
    segs,
    len: segs.length,
    literals: segs.filter(s => !s.startsWith(':')).length,
    cls,
  };
});

function classify(method, urlPath) {
  const m = String(method || '').toUpperCase();
  const parts = splitPath(urlPath);
  let best = null;
  for (const r of COMPILED) {
    if (r.methods && !r.methods.has(m)) continue;
    if (r.len > parts.length) continue;
    let ok = true;
    for (let i = 0; i < r.len; i++) {
      if (r.segs[i].startsWith(':')) continue;
      if (r.segs[i] !== parts[i]) { ok = false; break; }
    }
    if (!ok) continue;
    if (!best || r.len > best.len || (r.len === best.len && r.literals > best.literals)
        || (r.len === best.len && r.literals === best.literals && r.methods && !best.methods)) {
      best = r;
    }
  }
  return best ? best.cls : null;
}

module.exports = { classify, RULES, ALL_GROUPS };
