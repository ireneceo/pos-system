/**
 * 새 매장의 관리자로 «기존 계정» 을 붙일 때 — 누구를 붙일 수 있고 어떤 길로 붙이는가 (한 곳).
 * 2026-11-30 Fable 설계 `.claude/fable-design-20261130-add-restaurant-existing-user.md` §2-1·2-2.
 *
 * - 길 두 개:
 *   'assign' = 매장이 아직 없는 Restaurant Admin·Staff → 계정 소속을 새 매장으로(역할 RA). 계정 자체를 바꾼다.
 *   'invite' = 그 외 연결 가능한 계정 전부 → 계정 역할·소속은 그대로, 매장 관리자 모자 초대(본인 수락 · SA 는 바로).
 * - Brand Manager 등 다른 역할 계정은 **절대 assign 하지 않는다** — assign 은 역할을 RA 로 덮어써 원래 자격이 사라진다.
 * - 제외: System Admin · Supplier 계열 · Referral Partner · 데모 · 비활성 · 본인 (호출자가 본인·데모·비활성을 같이 본다).
 *
 * 검색(routes/users.js available-admins)과 저장(routes/restaurants-crud.js POST /)이 같은 이 규칙을 쓴다.
 */
const ASSIGNABLE_ROLES = Object.freeze(['Restaurant Admin', 'Staff']);
const LINKABLE_ROLES = Object.freeze([
  ...ASSIGNABLE_ROLES,
  'Brand Manager', 'Brand General', 'Foodcourt General', 'Foodcourt Manager', 'Restaurant Owner'
]);

/** @returns {'assign'|'invite'|null} null = 이 계정은 매장 관리자로 붙일 수 없음 */
function linkFor(user) {
  if (!user || !LINKABLE_ROLES.includes(user.role)) return null;
  if (ASSIGNABLE_ROLES.includes(user.role) && (user.restaurant_id === null || user.restaurant_id === undefined)) return 'assign';
  return 'invite';
}

module.exports = { ASSIGNABLE_ROLES, LINKABLE_ROLES, linkFor };
