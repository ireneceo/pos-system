/**
 * 여러 매장 주인 — 매장별 한 줄 현황 · 여러 매장에 한 번에 보내기 · 일정표 복사 (docs/STORE_TASKS_DESIGN.md §6-6).
 * 매장 번호는 routes/owner-tasks.js 가 «자기 매장» 인지 확인한 것만 받는다.
 */
const { sequelize } = require('../../config/database');
const { StoreTask } = require('../../models');
const { presetsOf } = require('./duty');
const P = require('./plans');
const D = require('./day');
const B = require('./board');
const T = require('./tasks');

/** 매장별 오늘 한 줄 — 숫자는 그 매장 Board 와 같은 함수. 한 매장이 실패해도 나머지는 보인다(failed). 차례로 읽는다(DB 접속을 한꺼번에 쓰지 않게). */
async function overview(ids, nowOf) {
  const out = [];
  for (const id of ids) {
    try {
      const now = await nowOf(id);
      if (!now) continue;
      await D.ensureDaySafe(id, now.date);
      const b = await B.boardFor(id, now.date, now);
      out.push({
        id, name: now.store.row.name, checks_done: b.checks_done, checks_total: b.checks_total,
        late_tasks: b.late_tasks, manager_tasks: b.manager_tasks, missions: b.missions.length, unread_people: b.unread_people,
      });
    } catch (e) {
      console.error(`[owner-tasks] overview ${id}:`, e.message);
      out.push({ id, failed: true });
    }
  }
  return out;
}

/** 같은 업무를 매장마다 한 줄씩 — 한 매장이라도 안 맞으면 하나도 만들지 않는다 */
async function sendTask(ids, body, nowOf, userId) {
  const rows = [];
  for (const id of ids) {
    const now = await nowOf(id);
    if (!now) return { error: 'Restaurant not found' };
    const c = await T.cleanTask(body, id, now.store, { manager: true });
    if (c.error) return { error: `${now.store.row.name}: ${c.error}` };
    rows.push({ ...c.value, restaurant_id: id, created_by_user_id: userId });
  }
  const made = await sequelize.transaction(async (transaction) => {
    const list = [];
    for (const r of rows) list.push(await StoreTask.create(r, { transaction }));
    return list;
  });
  return { value: made.map(t => ({ id: t.id, restaurant_id: t.restaurant_id })) };
}

/**
 * 일정표를 다른 내 매장으로 — 꺼진 채 생긴다(그 매장 일정과 바로 겨루지 않게).
 * 근무는 **이름**으로 맞춘다(번호는 매장마다 다르다). 그 이름의 근무가 없는 줄은 «함께» 로 넣고 몇 줄인지 알려 준다.
 */
async function copyPlan(plan, source, targets, userId) {
  const rows = (await P.rowsOf(plan.id)).map(P.rowView);
  const labelOf = new Map(presetsOf(source).map(s => [s.id, s.label.toLowerCase()]));
  return sequelize.transaction(async (transaction) => {
    const out = [];
    for (const { id, store } of targets) {
      const idOf = new Map(presetsOf(store).map(s => [s.label.toLowerCase(), s.id]));
      let to_team = 0;
      const copy = rows.map(({ id: _id, ...r }) => {
        if (r.who !== 'shift') return r;
        const shift_id = idOf.get(labelOf.get(r.shift_id));
        if (shift_id) return { ...r, shift_id };
        to_team += 1;
        return { ...r, who: 'team', shift_id: null };
      });
      const p = await P.savePlan(id, null, { name: plan.name, weekdays: plan.weekdays, valid_from: plan.valid_from, valid_to: plan.valid_to, is_active: false }, copy, userId, transaction);
      out.push({ restaurant_id: id, name: store.row.name, plan_id: p.id, rows: copy.length, to_team });
    }
    return out;
  });
}

module.exports = { overview, sendTask, copyPlan };
