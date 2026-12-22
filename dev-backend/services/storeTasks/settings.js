/**
 * «할 일» 목록에 무엇을 보일지 — 매장 설정 (Irene 2026-12-22).
 *   «Orders & reservations 는 실시간 대응이라 할 일이 아니다 · Money 는 주인만 할 일이 대부분 · 뭘 보이게 할지 설정에서 체크»
 * 기본: 새 주문·예약은 모두에게 숨김 · 낼 청구서는 직원에게 숨김.
 * 숨기기만 한다 — 권한이 없어 안 보이는 것을 켜 주지 않는다(권한·가드는 services/todos 그대로).
 */
const { StoreTodoSetting } = require('../../models');

const STORE_ROLES = ['Restaurant Admin', 'Staff'];
const DEFAULTS = Object.freeze({
  staff_hidden: ['new_orders', 'reservations_pending', 'invoices_to_pay'],
  manager_hidden: ['new_orders', 'reservations_pending'],
});

/** 설정할 수 있는 종류 — 매장 사람이 볼 수 있는 시스템 종류(팀 업무는 늘 보임) */
function configurableKinds() {
  const { KINDS } = require('../todos/kinds');
  return KINDS.filter(k => k.kind !== 'team_tasks' && k.roles.some(r => STORE_ROLES.includes(r)))
    .map(k => ({ kind: k.kind, group: k.group, staff: k.roles.includes('Staff'), manager: k.roles.includes('Restaurant Admin') }));
}

async function getSettings(restaurantId) {
  const row = await StoreTodoSetting.findByPk(restaurantId);
  return row ? { staff_hidden: row.staff_hidden, manager_hidden: row.manager_hidden }
    : { staff_hidden: [...DEFAULTS.staff_hidden], manager_hidden: [...DEFAULTS.manager_hidden] };
}

function cleanHidden(list) {
  if (!Array.isArray(list)) return null;
  const known = new Set(configurableKinds().map(k => k.kind));
  const out = [...new Set(list)];
  return out.every(k => known.has(k)) ? out : null;
}

async function saveSettings(restaurantId, body, userId) {
  const staff_hidden = cleanHidden(body?.staff_hidden);
  const manager_hidden = cleanHidden(body?.manager_hidden);
  if (!staff_hidden || !manager_hidden) return null;
  await StoreTodoSetting.upsert({ restaurant_id: restaurantId, staff_hidden, manager_hidden, updated_by_user_id: userId || null });
  return getSettings(restaurantId);
}

const isStoreUser = (user) => !!user && STORE_ROLES.includes(user.role) && !!user.restaurant_id;
const pickHidden = (user, s) => new Set(user.role === 'Staff' ? s.staff_hidden : s.manager_hidden);

/** 이 사용자에게 숨길 종류 */
async function hiddenKindsFor(user) {
  return isStoreUser(user) ? pickHidden(user, await getSettings(Number(user.restaurant_id))) : new Set();
}
/** 설정을 못 읽었을 때 */
const hiddenByDefault = (user) => (isStoreUser(user) ? pickHidden(user, DEFAULTS) : new Set());

module.exports = { DEFAULTS, configurableKinds, getSettings, saveSettings, hiddenKindsFor, hiddenByDefault };
