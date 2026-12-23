/**
 * 관리 현황(Board) · 출근 화면 요약 (docs/STORE_TASKS_DESIGN.md §6-3 · §6-5).
 * 판정은 day.js 와 같은 함수(시작 시각이 된 줄 · 늦음). 여기서는 읽기만 한다.
 */
const { Op } = require('sequelize');
const { StoreTask, StoreDayPlanRow } = require('../../models');
const P = require('./plans');
const D = require('./day');
const { dutyToday, presetsOf } = require('./duty');
const { canManage } = require('./access');
const M = require('./missions');

const CLOCK_TASKS_N = 5;
const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** 그날 확인 줄(일정표에서 빠져 취소된 것 제외) */
const checksOf = (restaurantId, date) => StoreTask.findAll({
  where: { restaurant_id: restaurantId, occurrence_date: date, plan_row_id: { [Op.ne]: null }, status: { [Op.ne]: 'cancelled' } },
  order: [['due_time', 'ASC'], ['id', 'ASC']],
});
const openTeamTasks = (restaurantId) => StoreTask.findAll({
  where: { restaurant_id: restaurantId, status: 'open', plan_row_id: null }, order: [['due_date', 'ASC'], ['id', 'ASC']],
});
const startsOf = async (tasks) => {
  const ids = tasks.map(t => t.plan_row_id).filter(Boolean);
  return new Map(ids.length ? (await StoreDayPlanRow.findAll({ where: { id: ids }, attributes: ['id', 'start_time'] })).map(r => [r.id, r.start_time]) : []);
};
const started = (starts, t, time) => starts.has(t.plan_row_id) && starts.get(t.plan_row_id) <= time;

/**
 * 하루 현황 — now = 매장의 { date, time }.
 * 오늘: 시작 시각이 된 안 끝난 확인 줄 + 늦은 업무 + 열린 «Manager» 업무 + 열린 미션(모두 읽었어도 닫을 때까지). 지난 날: 그날 안 끝난 확인 줄만(업무는 «지금» 것이라 그날 몫이 아니다).
 */
async function boardFor(restaurantId, date, now) {
  const isToday = date === now.date;
  const [checks, prev, open] = await Promise.all([
    checksOf(restaurantId, date), checksOf(restaurantId, dayBefore(date)), isToday ? openTeamTasks(restaurantId) : [],
  ]);
  const missions = open.filter(M.isMission);
  const tasks = open.filter(t => !M.isMission(t));
  const unread = new Set([...(await M.progressOf(restaurantId, missions)).values()].flatMap(p => p.unread.map(u => u.id)));
  const undone = checks.filter(t => t.status !== 'done');
  const starts = isToday ? await startsOf(undone) : null;
  const notDone = isToday ? undone.filter(t => started(starts, t, now.time)) : undone;
  const late = tasks.filter(t => D.isLate(t, now.date, now.time));
  const managers = tasks.filter(t => t.audience === 'managers');
  return {
    is_today: isToday, checks_total: checks.length, checks_done: checks.length - undone.length,
    late_tasks: isToday ? late.length : null, manager_tasks: isToday ? managers.length : null,
    unread_people: isToday ? unread.size : null,
    notDone, tasks: [...new Set([...late, ...managers])], missions,
    prev_date: dayBefore(date), prev: prev.filter(t => t.status !== 'done'),
  };
}

/** 출근·퇴근 화면 한 사람 요약 — person 은 PIN 으로 확인된 사용자. 다른 매장에서 지원 온 사람은 근무 이름이 이 매장 것이 아니라 공통·본인 앞만 본다. */
async function clockSummary(restaurantId, store, person, now) {
  const duty = (await dutyToday(restaurantId, now.date, store)).filter(d => d.user_id === person.id);
  const shiftIds = new Set(duty.map(d => d.shift_id).filter(Boolean));
  const plan = await P.planForDate(restaurantId, now.date);
  const rows = (plan ? await P.rowsOf(plan.id) : [])
    .filter(r => r.row_type !== 'section' && r.row_type !== 'note' && (r.who === 'team' || (r.who === 'shift' && shiftIds.has(r.shift_id))));
  const view = (r) => ({ id: r.id, start_time: r.start_time, end_time: r.end_time, who: r.who, shift_id: r.shift_id, row_type: r.row_type, title: r.title });
  const nextStart = rows.filter(r => r.start_time > now.time).map(r => r.start_time).sort()[0];
  const boss = canManage(person);
  const rank = (t) => (t.priority === 'urgent' ? 0 : D.isLate(t, now.date, now.time) ? 1 : t.priority === 'important' ? 2 : 3);
  const open = await openTeamTasks(restaurantId);
  // 미션은 이 매장 직원만 읽는다 — 마감 전이라도 바로 보인다
  const missions = person.role === 'Staff' && Number(person.restaurant_id) === Number(restaurantId) ? await M.unreadBy(person.id, open) : [];
  const mine = open
    .filter(t => !t.due_date || t.due_date <= now.date)
    .filter(t => t.audience === 'team' || (t.audience === 'person' && t.assignee_user_id === person.id)
      || (t.audience === 'shift' && shiftIds.has(t.shift_id)) || (t.audience === 'managers' && boss))
    .sort((a, b) => rank(a) - rank(b));
  const undone = (await checksOf(restaurantId, now.date)).filter(t => t.status === 'open' && t.audience === 'shift' && shiftIds.has(t.shift_id));
  const starts = await startsOf(undone);
  return {
    shifts: presetsOf(store).filter(s => shiftIds.has(s.id)).map(s => ({ id: s.id, label: s.label })),
    now_rows: rows.filter(r => r.end_time && r.start_time <= now.time && now.time < r.end_time).map(view),
    next_rows: rows.filter(r => r.start_time === nextStart).map(view),
    tasks: mine.slice(0, CLOCK_TASKS_N), more: Math.max(0, mine.length - CLOCK_TASKS_N),
    missions,
    checks_open: undone.filter(t => started(starts, t, now.time)).length,
  };
}

module.exports = { boardFor, clockSummary };
