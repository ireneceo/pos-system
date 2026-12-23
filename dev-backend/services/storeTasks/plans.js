/**
 * 하루 일정표 — 고르기 · 값 검사 · 저장 (docs/STORE_TASKS_DESIGN.md §5-1).
 */
const { Op } = require('sequelize');
const { sequelize } = require('../../config/database');
const { StoreDayPlan, StoreDayPlanRow } = require('../../models');
const { sanitizeString } = require('../../middleware/validation');
const { isValidDate } = require('../../utils/leaveDays');
const { TIME_RE } = require('../../utils/workSchedule');

const WHO = ['shift', 'team', 'note'];
const ROW_TYPES = ['task', 'meal', 'note', 'section'];
const PRIORITIES = ['normal', 'important', 'urgent'];
const LINKS = ['stock_take', 'reorder', 'po_drafts'];
const MAX_ROWS = 100;

const isTime = (v) => typeof v === 'string' && v.length === 5 && TIME_RE.test(v);
const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** 그날 맞는 장 하나 — 여럿이면 시작일이 가장 늦은 것(같으면 나중에 만든 것) */
async function planForDate(restaurantId, date, transaction) {
  const rows = await StoreDayPlan.findAll({
    where: { restaurant_id: restaurantId, is_active: true, valid_from: { [Op.lte]: date }, [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: date } }] },
    order: [['valid_from', 'DESC'], ['id', 'DESC']], transaction,
  });
  const wd = String(weekdayOf(date));
  return rows.find(p => p.weekdays.split(',').includes(wd)) || null;
}

const rowsOf = (planId, transaction) => StoreDayPlanRow.findAll({ where: { plan_id: planId }, order: [['sort', 'ASC'], ['id', 'ASC']], transaction });

/** 장 칸 검사 → { value } | { error } */
function cleanPlan(b) {
  const name = sanitizeString(String(b?.name || '')).slice(0, 81);
  if (!name || name.length > 80) return { error: 'Give the schedule a name (up to 80 characters)' };
  const wd = [...new Set((Array.isArray(b.weekdays) ? b.weekdays : []).map(Number))].sort();
  if (!wd.length || wd.some(d => !Number.isInteger(d) || d < 0 || d > 6)) return { error: 'Choose at least one day of the week' };
  if (!isValidDate(b.valid_from)) return { error: 'Choose a start date' };
  const valid_to = b.valid_to || null;
  if (valid_to && (!isValidDate(valid_to) || valid_to < b.valid_from)) return { error: 'The end date must be on or after the start date' };
  return { value: { name, weekdays: wd.join(','), valid_from: b.valid_from, valid_to, is_active: b.is_active !== false } };
}

/** 줄 검사 → { value:[…] } | { error } · shiftIds = 그 매장 근무 이름 id */
function cleanRows(list, shiftIds) {
  if (!Array.isArray(list)) return { error: 'rows must be a list' };
  if (list.length > MAX_ROWS) return { error: `At most ${MAX_ROWS} rows` };
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i] || {}; const at = `Row ${i + 1}: `;
    const row_type = r.row_type || 'task';
    if (!ROW_TYPES.includes(row_type)) return { error: `${at}unknown type` };
    const title = sanitizeString(String(r.title || ''));
    if (!title && row_type !== 'meal') return { error: `${at}write what to do` };
    if (title.length > 500) return { error: `${at}keep it within 500 characters` };
    const base = { id: Number.isInteger(r.id) ? r.id : null, sort: i, row_type, title: title || 'Meal', shift_id: null, needs_check: false, priority: 'normal', pos_alert: false, link_kind: null };
    if (row_type === 'section') { out.push({ ...base, start_time: null, end_time: null, who: 'note' }); continue; }
    if (!isTime(r.start_time)) return { error: `${at}choose a start time` };
    const end_time = r.end_time || null;
    if (end_time && (!isTime(end_time) || end_time <= r.start_time)) return { error: `${at}the end time must be after the start time` };
    const who = row_type === 'note' ? 'note' : (r.who || 'team');
    if (!WHO.includes(who) || (who === 'note' && row_type !== 'note')) return { error: `${at}choose who does it` };
    if (who === 'shift' && !shiftIds.includes(r.shift_id)) return { error: `${at}choose a shift from this store's roster` };
    const row = { ...base, start_time: r.start_time, end_time, who, shift_id: who === 'shift' ? r.shift_id : null };
    if (row_type === 'task') {
      const priority = r.priority || 'normal';
      if (!PRIORITIES.includes(priority)) return { error: `${at}unknown priority` };
      if (r.link_kind && !LINKS.includes(r.link_kind)) return { error: `${at}unknown link` };
      Object.assign(row, { needs_check: !!r.needs_check, priority, pos_alert: priority !== 'normal' && !!r.pos_alert, link_kind: r.link_kind || null });
    }
    out.push(row);
  }
  return { value: out };
}

/** 줄 통째 저장 — 있던 줄은 번호를 지킨다(오늘 이미 생긴 확인 줄과의 연결). 다른 장의 줄 번호는 새 줄로 본다. */
async function saveRows(planId, rows, transaction) {
  const have = new Map((await rowsOf(planId, transaction)).map(r => [r.id, r]));
  const keep = new Set();
  for (const { id, ...v } of rows) {
    if (id && have.has(id) && !keep.has(id)) { await have.get(id).update(v, { transaction }); keep.add(id); }
    else await StoreDayPlanRow.create({ ...v, plan_id: planId }, { transaction });
  }
  const gone = [...have.keys()].filter(id => !keep.has(id));
  if (gone.length) await StoreDayPlanRow.destroy({ where: { id: gone, plan_id: planId }, transaction });
}

async function savePlan(restaurantId, plan, planValue, rows, userId, outer) {
  const save = async (transaction) => {
    const p = plan ? await plan.update(planValue, { transaction })
      : await StoreDayPlan.create({ ...planValue, restaurant_id: restaurantId, created_by_user_id: userId || null }, { transaction });
    if (rows) await saveRows(p.id, rows, transaction);
    return p;
  };
  return outer ? save(outer) : sequelize.transaction(save);
}

async function deletePlan(plan) {
  await sequelize.transaction(async (transaction) => {
    await StoreDayPlanRow.destroy({ where: { plan_id: plan.id }, transaction });
    await plan.destroy({ transaction });
  });
}

const planView = (p) => ({ id: p.id, name: p.name, weekdays: p.weekdays.split(',').map(Number), valid_from: p.valid_from, valid_to: p.valid_to, is_active: !!p.is_active });
const rowView = (r) => ({
  id: r.id, sort: r.sort, start_time: r.start_time, end_time: r.end_time, who: r.who, shift_id: r.shift_id, row_type: r.row_type,
  title: r.title, needs_check: !!r.needs_check, priority: r.priority, pos_alert: !!r.pos_alert, link_kind: r.link_kind,
});

module.exports = { planForDate, rowsOf, cleanPlan, cleanRows, savePlan, deletePlan, planView, rowView, isTime, PRIORITIES };
