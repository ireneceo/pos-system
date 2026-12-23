/**
 * 팀 업무 한 건 — 칸 검사 · 보여 줄 모양. 매장 창구(routes/store-tasks.js)와 주인 창구(routes/owner-tasks.js)가 같이 쓴다.
 */
const { sanitizeString } = require('../../middleware/validation');
const { isValidDate } = require('../../utils/leaveDays');
const { User, WorkManual } = require('../../models');
const { presetsOf, storePeople } = require('./duty');
const P = require('./plans');
const D = require('./day');
const M = require('./missions');

const AUDIENCES = ['team', 'shift', 'person', 'managers', 'each'];

/** now = 그 매장의 { date, time } · names = 미션마다 안 읽은 사람 이름까지(관리 자격에게만) */
async function taskViews(tasks, now, { names = false } = {}) {
  const ids = [...new Set(tasks.flatMap(t => [t.assignee_user_id, t.done_by_user_id]).filter(Boolean))];
  const manualIds = [...new Set(tasks.filter(M.isMission).map(t => t.manual_id).filter(Boolean))];
  const [users, manuals, prog] = await Promise.all([
    ids.length ? User.findAll({ where: { id: ids }, attributes: ['id', 'full_name', 'username'] }) : [],
    manualIds.length ? WorkManual.findAll({ where: { ...M.manualWhere(tasks[0].restaurant_id), id: manualIds }, attributes: ['id', 'title'] }) : [],
    tasks.length ? M.progressOf(tasks[0].restaurant_id, tasks) : new Map(),
  ]);
  const nameOf = new Map(users.map(u => [u.id, u.full_name || u.username]));
  const manualOf = new Map(manuals.map(m => [m.id, { id: m.id, title: m.title }]));
  return tasks.map(t => {
    const p = prog.get(t.id);
    return {
      id: t.id, title: t.title, note: t.note, audience: t.audience, shift_id: t.shift_id,
      assignee: t.assignee_user_id ? { id: t.assignee_user_id, name: nameOf.get(t.assignee_user_id) || null } : null,
      priority: t.priority, pos_alert: !!t.pos_alert, due_date: t.due_date, due_time: t.due_time, status: t.status,
      late: t.status === 'open' && D.isLate(t, now.date, now.time) && (!p || p.unread.length > 0),
      done_at: t.done_at, done_by: nameOf.get(t.done_by_user_id) || null, plan_row_id: t.plan_row_id, occurrence_date: t.occurrence_date,
      manual: manualOf.get(t.manual_id) || null,
      mission: p ? { read: p.read.length, total: p.total, ...(names ? { unread: p.unread, no_pin: p.no_pin } : {}) } : null,
    };
  });
}

/** 업무 칸 검사 → { value } | { error, status? } · manager = 관리 자격(미션은 관리 자격만) */
async function cleanTask(b, restaurantId, store, { manager = false } = {}) {
  const title = sanitizeString(String(b?.title || ''));
  if (!title) return { error: 'Write what needs to be done' };
  if (title.length > 200) return { error: 'Keep the title within 200 characters' };
  const note = b.note ? sanitizeString(String(b.note)) : null;
  if (note && note.length > 2000) return { error: 'Keep the note within 2000 characters' };
  const audience = b.audience || 'team';
  if (!AUDIENCES.includes(audience)) return { error: 'Choose who this is for' };
  if (audience === 'each' && !manager) return { status: 403, error: 'You need permission to manage tasks & schedule' };
  let shift_id = null; let assignee_user_id = null; let manual_id = null;
  if (audience === 'shift') {
    if (!presetsOf(store).some(p => p.id === b.shift_id)) return { error: "Choose a shift from this store's roster" };
    shift_id = b.shift_id;
  }
  if (audience === 'person') {
    const id = Number(b.assignee_user_id);
    if (!(await storePeople(restaurantId)).some(p => p.id === id)) return { error: 'Choose a person who works at this store' };
    assignee_user_id = id;
  }
  if (audience === 'each' && b.manual_id) {
    if (!(await M.findManual(restaurantId, Number(b.manual_id)))) return { error: "Choose a manual from this store's work manuals" };
    manual_id = Number(b.manual_id);
  }
  const priority = b.priority || 'normal';
  if (!P.PRIORITIES.includes(priority)) return { error: 'Unknown priority' };
  const due_date = b.due_date || null; const due_time = b.due_time || null;
  if (due_date && !isValidDate(due_date)) return { error: 'Choose a valid date' };
  if (due_time && (!due_date || !P.isTime(due_time))) return { error: 'Choose a date with the time' };
  return { value: { title, note, audience, shift_id, assignee_user_id, manual_id, priority, pos_alert: priority !== 'normal' && b.pos_alert === true, due_date, due_time } };
}

module.exports = { taskViews, cleanTask };
