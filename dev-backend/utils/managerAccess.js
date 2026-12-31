/**
 * 브랜드 매니저 메뉴 권한 단계 판정 — 서버 한 곳 (2026-12-15 · .claude/fable-design-20261214-brand-manager-read-write.md §2).
 *
 *   저장 = 같은 배열 안 글자: 'products' = 수정까지(옛 뜻 그대로) · 'products:view' = 보기만 · 없음 = 끔.
 *   'dashboard' 는 단계 없음(있으면 'view' — 쓰는 기능이 없다).
 *   화면 짝 = dev-frontend/src/utils/brandManagerPermissions.ts managerLevel() (tests/brand-manager-hat-permissions.test.js 가 대조).
 */
const VIEW_SUFFIX = ':view';
const BRAND_MANAGER_MENU_KEYS = Object.freeze([
  'dashboard', 'management', 'products', 'operations', 'reports', 'communication', 'plans_payments'
]);
// 단계(보기만/수정까지)가 있는 묶음 — dashboard 빼고 6개.
const LEVELED_KEYS = Object.freeze(BRAND_MANAGER_MENU_KEYS.filter(k => k !== 'dashboard'));

/** @returns {'edit'|'view'|'none'} */
function levelFor(permissions, key) {
  const list = Array.isArray(permissions) ? permissions : [];
  if (key === 'dashboard') return list.includes('dashboard') ? 'view' : 'none';
  if (list.includes(key)) return 'edit';
  if (list.includes(key + VIEW_SUFFIX)) return 'view';
  return 'none';
}

/** 저장 값 하나가 허용 글자인지 — dashboard · 6키 · 6키:view. */
function isAllowedPermissionValue(v) {
  if (typeof v !== 'string') return false;
  if (BRAND_MANAGER_MENU_KEYS.includes(v)) return true;
  if (v.endsWith(VIEW_SUFFIX)) return LEVELED_KEYS.includes(v.slice(0, -VIEW_SUFFIX.length));
  return false;
}

/** 값의 묶음 키('products:view' → 'products'). */
function baseKey(v) {
  return typeof v === 'string' && v.endsWith(VIEW_SUFFIX) ? v.slice(0, -VIEW_SUFFIX.length) : v;
}

module.exports = { VIEW_SUFFIX, BRAND_MANAGER_MENU_KEYS, LEVELED_KEYS, levelFor, isAllowedPermissionValue, baseKey };
