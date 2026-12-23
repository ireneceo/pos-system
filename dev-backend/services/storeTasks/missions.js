/**
 * 학습 미션(audience = each) — 누가 읽었고 누가 안 읽었나, 판정 한 곳 (docs/STORE_TASKS_DESIGN.md §5-2 · §17).
 * 읽을 사람 = 그 매장의 활성 직원(Staff) 중 PIN 이 있는 사람. PIN 이 없는 직원은 확인할 길이 없어 따로 알려 준다(no_pin) — 숫자에 넣으면 영영 안 끝난다.
 * 그만둔 직원은 분모에서 빠지고, 새 직원은 저절로 «안 읽은 사람» 이 된다.
 */
const { Op } = require('sequelize');
const { StoreTaskCheck, User, WorkManual } = require('../../models');

const isMission = (t) => t.audience === 'each';

/** → Map<taskId, { read:[{id,name,at}], unread:[{id,name}], no_pin:[{id,name}], total }> — 미션이 없으면 DB 를 읽지 않는다 */
async function progressOf(restaurantId, tasks) {
  const ids = tasks.filter(isMission).map(t => t.id);
  if (!ids.length) return new Map();
  const [staff, checks] = await Promise.all([
    User.findAll({
      where: { restaurant_id: restaurantId, role: 'Staff', is_active: { [Op.not]: false } },
      attributes: ['id', 'full_name', 'username', 'pin_code'], order: [['full_name', 'ASC'], ['id', 'ASC']],
    }),
    StoreTaskCheck.findAll({ where: { task_id: ids } }),
  ]);
  const at = new Map(checks.map(c => [`${c.task_id}|${c.user_id}`, c.checked_at]));
  return new Map(ids.map(id => {
    const read = []; const unread = []; const no_pin = [];
    for (const u of staff) {
      const p = { id: u.id, name: u.full_name || u.username || `#${u.id}` };
      const when = at.get(`${id}|${u.id}`);
      if (when) read.push({ ...p, at: when }); else (u.pin_code ? unread : no_pin).push(p);
    }
    return [id, { read, unread, no_pin, total: read.length + unread.length }];
  }));
}

/** 아직 할 것이 남은 업무만 — 모두 읽은 미션은 관리자가 닫기 전에도 «할 일» 숫자에서 빠진다 */
async function pendingOnly(restaurantId, tasks) {
  const prog = await progressOf(restaurantId, tasks);
  return tasks.filter(t => !isMission(t) || prog.get(t.id).unread.length > 0);
}

/** 그 사람이 아직 안 읽은 미션 */
async function unreadBy(userId, tasks) {
  const list = tasks.filter(isMission);
  if (!list.length) return [];
  const done = new Set((await StoreTaskCheck.findAll({ where: { task_id: list.map(t => t.id), user_id: userId } })).map(c => c.task_id));
  return list.filter(t => !done.has(t.id));
}

/** 미션에 붙일 수 있는 매뉴얼 — 그 매장 것 · 공개된 것만 */
const manualWhere = (restaurantId) => ({ restaurant_id: restaurantId, status: 'published' });
const findManual = (restaurantId, id) => (Number.isInteger(id) ? WorkManual.findOne({ where: { ...manualWhere(restaurantId), id } }) : null);

module.exports = { isMission, progressOf, pendingOnly, unreadBy, manualWhere, findManual };
