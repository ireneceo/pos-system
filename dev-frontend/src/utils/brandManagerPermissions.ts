/**
 * 브랜드 매니저 메뉴 권한 표 — 일반 매니저(BrandStaffPage)와 멀티아이디 매니저 모자(UserContextsSection)가 같이 쓴다(2026-10-26).
 * 서버 키 집합 = dev-backend/services/userContexts.js BRAND_MANAGER_PERMISSION_KEYS (tests/brand-manager-hat-permissions.test.js 가 대조).
 *
 * 단계(2026-12-15 · .claude/fable-design-20261214-brand-manager-read-write.md §2): 같은 배열 안 글자
 *   'products' = 수정까지(옛 뜻 그대로) · 'products:view' = 보기만 · 없음 = 끔. dashboard 는 단계 없음.
 *   서버 짝 = dev-backend/utils/managerAccess.js levelFor (위 테스트가 대조).
 */
// Brand Manager 메뉴 접근 = 기능 묶음(2026-10-11 Fable 판정 §2-4). 괄호 안 = MainLayout brandCategories 가 실제로 켜는 메뉴 —
//   두 곳을 같이 고친다. 브랜드 범위(회사 전체/고른 브랜드)는 BrandStaffPage «Brand Access» 가 따로 정한다.
export const BRAND_MANAGER_PERMISSION_GROUPS = [
  { key: 'dashboard', label: 'Dashboard', alwaysOn: true, levels: false },
  { key: 'management', label: 'Brands & Franchise (Brands / Brand Menus / Recipes / Franchise / Restaurants / Restaurant Admins / Franchise Map / Coupons)', alwaysOn: false, levels: true },
  { key: 'products', label: 'Products & Stock (Products / Product Recipes / Stock Items / Bulk Link / Inventory / Suppliers)', alwaysOn: false, levels: true },
  { key: 'operations', label: 'Orders & Billing (Sales Orders / Purchase Order / Order History / Invoices / Trade Invoices)', alwaysOn: false, levels: true },
  { key: 'reports', label: 'Reports & Performance (Reports / Performance)', alwaysOn: false, levels: true },
  { key: 'communication', label: 'Communication (Notices / Work Manuals / Inquiries)', alwaysOn: false, levels: true },
  { key: 'plans_payments', label: 'Plans & Subscriptions (Brand Plans / Subscriptions)', alwaysOn: false, levels: true },
];

export const VIEW_SUFFIX = ':view';
export type ManagerLevel = 'edit' | 'view' | 'none';

/** 그 묶음의 단계 — 서버 levelFor 와 같은 규칙. */
export function managerLevel(permissions: string[] | null | undefined, key: string): ManagerLevel {
  const list = Array.isArray(permissions) ? permissions : [];
  if (key === 'dashboard') return list.includes('dashboard') ? 'view' : 'none';
  if (list.includes(key)) return 'edit';
  if (list.includes(key + VIEW_SUFFIX)) return 'view';
  return 'none';
}

/** 배열에서 그 묶음의 단계를 바꾼 새 배열(같은 묶음의 다른 단계 글자는 뺀다). */
export function setManagerLevel(permissions: string[], key: string, level: ManagerLevel): string[] {
  const rest = (permissions || []).filter(p => p !== key && p !== key + VIEW_SUFFIX);
  if (level === 'edit') return [...rest, key];
  if (level === 'view') return [...rest, key === 'dashboard' ? key : key + VIEW_SUFFIX];
  return rest;
}

/**
 * 브랜드 사이드바 화면 주소 → 메뉴 묶음 (보기만 안내 줄이 «지금 화면의 묶음» 을 알 때 쓴다).
 *   MainLayout brandCategories 의 hasManagerPermission(key) 와 같아야 한다 —
 *   dev-backend/tests/brand-manager-hat-permissions.test.js 가 줄마다 대조한다. 긴 주소가 먼저 맞는다.
 */
export const BRAND_MANAGER_MENU_PATHS: Array<[string, string]> = [
  ['/pos/brand/general/incoming-orders', 'operations'],
  ['/pos/brand/franchise-map', 'management'],
  ['/pos/brand/general/performance', 'reports'],
  ['/pos/brand/general/profitability', 'reports'],
  ['/pos/brand/general/management', 'management'],
  ['/pos/brand-menus', 'management'],
  ['/pos/recipes', 'management'],
  ['/pos/brand/franchise', 'management'],
  ['/pos/manager/restaurants', 'management'],
  ['/pos/manager/admins', 'management'],
  ['/pos/brand-products', 'products'],
  ['/pos/brand-product-recipes', 'products'],
  ['/pos/brand/invoices', 'operations'],
  ['/pos/brand/trade-invoices', 'operations'],
  ['/pos/purchase-orders', 'operations'],
  ['/pos/brand-ingredients', 'products'],
  ['/pos/stock-ledger', 'products'],
  ['/pos/brand-inventory', 'products'],
  ['/pos/suppliers', 'products'],
  ['/pos/manager/coupons', 'management'],
  ['/pos/brand/general/reports', 'reports'],
  ['/pos/brand/general/notices', 'communication'],
  ['/pos/brand/general/work-manuals', 'communication'],
  ['/pos/brand/general/system-inquiry', 'communication'],
  ['/pos/brand/general/operation-inquiry', 'communication'],
  ['/pos/brand/plans', 'plans_payments'],
  ['/pos/brand/general/subscriptions', 'plans_payments'],
];

/** 주소 → 묶음 키(없으면 null). 앞머리 일치 중 가장 긴 것. */
export function brandMenuKeyForPath(pathname: string): string | null {
  let best: [string, string] | null = null;
  for (const row of BRAND_MANAGER_MENU_PATHS) {
    const [p] = row;
    if (pathname === p || pathname.startsWith(p + '/')) {
      if (!best || p.length > best[0].length) best = row;
    }
  }
  return best ? best[1] : null;
}

/** 'products:view' → 'products' */
export function permissionBaseKey(p: string): string {
  return p.endsWith(VIEW_SUFFIX) ? p.slice(0, -VIEW_SUFFIX.length) : p;
}
