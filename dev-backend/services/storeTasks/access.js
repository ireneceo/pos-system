/**
 * 매장 업무·일정표를 «관리» 할 수 있나 — 판정 한 곳 (docs/STORE_TASKS_DESIGN.md §5-3).
 * checkRestaurantAccess 를 지난 뒤에만 부른다(그 매장에 닿는지는 거기서 끝났다).
 * 매장 관리자 계정이 없는 매장(운영 29)이 있어 출퇴근의 admin 가드를 빌리지 않는다.
 */
const MANAGE_ROLES = ['Restaurant Admin', 'System Admin', 'Restaurant Owner', 'Brand General'];
const TASK_MANAGE_KEY = 'task_manage';

function canManage(user) {
  if (!user) return false;
  if (MANAGE_ROLES.includes(user.role)) return true;
  return user.role === 'Staff' && Array.isArray(user.permissions) && user.permissions.includes(TASK_MANAGE_KEY);
}

module.exports = { canManage, TASK_MANAGE_KEY };
