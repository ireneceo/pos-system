/**
 * 매장 «오늘의 할 일» — 하루 일정표 · 팀 업무 · 할 일 표시 설정 (docs/STORE_TASKS_DESIGN.md §8).
 * 마운트: /api/restaurants/:restaurantId/tasks — 가드는 이 파일 안(다른 /api/restaurants 라우터보다 먼저).
 *   member = 로그인 + 그 매장에 닿음 · manage = member + canManage.
 *   매장 안에서는 다 본다. 지키는 선은 매장 사이 — 단건은 늘 restaurant_id 와 같이 찾는다(남의 매장 번호 = 404).
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const { Op } = require('sequelize');
const { authenticateToken, checkRestaurantAccess } = require('../middleware/auth');
const { sanitizeString } = require('../middleware/validation');
const { StoreTask, StoreDayPlan, User } = require('../models');
const rateLimit = require('express-rate-limit');
const A = require('./attendance-shared');
const { loadStore, localDate } = A;
const { isValidDate } = require('../utils/leaveDays');
const { canManage } = require('../services/storeTasks/access');
const { dutyToday, presetsOf, storePeople } = require('../services/storeTasks/duty');
const P = require('../services/storeTasks/plans');
const D = require('../services/storeTasks/day');
const S = require('../services/storeTasks/settings');
const B = require('../services/storeTasks/board');

const member = [authenticateToken, checkRestaurantAccess];
const manage = [...member, (req, res, next) => (canManage(req.user) ? next() : fail(res, 403, 'You need permission to manage tasks & schedule'))];

const rid = (req) => Number(req.params.restaurantId);
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    console.error(`[store-tasks] ${req.method} ${req.path}:`, e.message);
    if (!res.headersSent) fail(res, 500, 'Internal server error');
  }
};

const AUDIENCES = ['team', 'shift', 'person', 'managers'];   // each(각자 확인) = 3단계
const VIAS = ['todos', 'pos', 'clock'];
const DONE_DAYS = 7;
const POS_LIST_N = 5;   // POS 안내에 쓰는 줄 수

async function storeNow(req, res) {
  const store = await loadStore(rid(req));
  if (!store) { fail(res, 404, 'Restaurant not found'); return null; }
  return { store, date: localDate(new Date(), store.tz), time: D.nowTime(store.tz) };
}

async function taskViews(tasks, now) {
  const ids = [...new Set(tasks.flatMap(t => [t.assignee_user_id, t.done_by_user_id]).filter(Boolean))];
  const names = new Map(ids.length ? (await User.findAll({ where: { id: ids }, attributes: ['id', 'full_name', 'username'] })).map(u => [u.id, u.full_name || u.username]) : []);
  return tasks.map(t => ({
    id: t.id, title: t.title, note: t.note, audience: t.audience, shift_id: t.shift_id,
    assignee: t.assignee_user_id ? { id: t.assignee_user_id, name: names.get(t.assignee_user_id) || null } : null,
    priority: t.priority, pos_alert: !!t.pos_alert, due_date: t.due_date, due_time: t.due_time, status: t.status,
    late: t.status === 'open' && D.isLate(t, now.date, now.time),
    done_at: t.done_at, done_by: names.get(t.done_by_user_id) || null, plan_row_id: t.plan_row_id, occurrence_date: t.occurrence_date,
  }));
}

/** 업무 칸 검사 → { value } | { error } */
async function cleanTask(b, restaurantId, store) {
  const title = sanitizeString(String(b?.title || ''));
  if (!title) return { error: 'Write what needs to be done' };
  if (title.length > 200) return { error: 'Keep the title within 200 characters' };
  const note = b.note ? sanitizeString(String(b.note)) : null;
  if (note && note.length > 2000) return { error: 'Keep the note within 2000 characters' };
  const audience = b.audience || 'team';
  if (!AUDIENCES.includes(audience)) return { error: 'Choose who this is for' };
  let shift_id = null; let assignee_user_id = null;
  if (audience === 'shift') {
    if (!presetsOf(store).some(p => p.id === b.shift_id)) return { error: "Choose a shift from this store's roster" };
    shift_id = b.shift_id;
  }
  if (audience === 'person') {
    const id = Number(b.assignee_user_id);
    if (!(await storePeople(restaurantId)).some(p => p.id === id)) return { error: 'Choose a person who works at this store' };
    assignee_user_id = id;
  }
  const priority = b.priority || 'normal';
  if (!P.PRIORITIES.includes(priority)) return { error: 'Unknown priority' };
  const due_date = b.due_date || null; const due_time = b.due_time || null;
  if (due_date && !isValidDate(due_date)) return { error: 'Choose a valid date' };
  if (due_time && (!due_date || !P.isTime(due_time))) return { error: 'Choose a date with the time' };
  return { value: { title, note, audience, shift_id, assignee_user_id, priority, pos_alert: priority !== 'normal' && b.pos_alert === true, due_date, due_time } };
}

const findTask = (req) => (/^\d+$/.test(req.params.id) ? StoreTask.findOne({ where: { id: req.params.id, restaurant_id: rid(req) } }) : null);
const findPlan = (req) => (/^\d+$/.test(req.params.id) ? StoreDayPlan.findOne({ where: { id: req.params.id, restaurant_id: rid(req) } }) : null);

// ── 오늘 한 장 ─────────────────────────────────────────────
router.get('/today', member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const date = req.query.date || now.date;
  if (!isValidDate(date)) return fail(res, 400, 'Choose a valid date');
  const isToday = date === now.date;
  if (isToday) await D.ensureDaySafe(rid(req), date);
  const plan = await P.planForDate(rid(req), date);
  const [rows, occ, open, duty] = await Promise.all([
    plan ? P.rowsOf(plan.id) : [],
    StoreTask.findAll({ where: { restaurant_id: rid(req), occurrence_date: date, plan_row_id: { [Op.ne]: null } } }),
    StoreTask.findAll({ where: { restaurant_id: rid(req), status: 'open', plan_row_id: null }, order: [['due_date', 'ASC'], ['id', 'ASC']] }),
    dutyToday(rid(req), date, now.store),
  ]);
  const checks = new Map((await taskViews(occ, now)).map(t => [t.plan_row_id, t]));
  let floor = [];
  if (isToday && Number(req.user.restaurant_id) === rid(req)) {
    const { collectTodos } = require('../services/todos');
    const { FLOOR_KINDS } = require('../services/todos/kinds');
    const d = await collectTodos(req.user, { preview: false, only: FLOOR_KINDS });
    floor = d.kinds.filter(k => k.count > 0);
  }
  res.json({ success: true, data: {
    date, now: now.time, tz: now.store.tz, store_name: now.store.row.name, is_today: isToday, can_manage: canManage(req.user), shifts: presetsOf(now.store), duty,
    plan: plan ? P.planView(plan) : null,
    rows: rows.map(r => ({ ...P.rowView(r), check: checks.get(r.id) || null })),
    tasks: await taskViews(open, now), floor,
  } });
}));

// ── 숫자 · 고를 사람 ───────────────────────────────────────
router.get('/count', member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  await D.ensureDaySafe(rid(req), now.date);
  const c = await D.countNow(rid(req), now.date, now.time);
  res.json({ success: true, data: {
    open: c.open, urgent: c.urgent, pos_alerts: c.pos_alerts, date: now.date,
    pos_list: c.pos.slice(0, POS_LIST_N).map(t => ({ id: t.id, title: t.title, priority: t.priority, late: D.isLate(t, now.date, now.time), due_date: t.due_date, due_time: t.due_time })),
  } });
}));

router.get('/people', member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  res.json({ success: true, data: { people: await storePeople(rid(req)), shifts: presetsOf(now.store), tz: now.store.tz, today: now.date, can_manage: canManage(req.user) } });
}));

// ── 관리 현황 ──────────────────────────────────────────────
router.get('/board', manage, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const date = req.query.date || now.date;
  if (!isValidDate(date) || date > now.date) return fail(res, 400, 'Choose today or an earlier date');
  await D.ensureDaySafe(rid(req), now.date);
  const { notDone, tasks, prev, ...b } = await B.boardFor(rid(req), date, now);
  res.json({ success: true, data: {
    ...b, date, today: now.date, now: now.time, tz: now.store.tz, shifts: presetsOf(now.store),
    not_done: await taskViews(notDone, now), tasks: await taskViews(tasks, now), prev_not_done: await taskViews(prev, now),
  } });
}));

// ── 출근 화면 — 방금 PIN 을 찍은 사람의 오늘 ───────────────
// 틀린 PIN 만 센다: 맞는 PIN 은 바로 앞 찍기에서 이미 세었고, 여기서 또 세면 교대 시간에 출근 찍기가 막힌다. PIN 오류는 400(401 이면 태블릿이 로그아웃).
const clockViewLimiter = rateLimit({
  windowMs: 60 * 1000, max: 5, skipSuccessfulRequests: true,
  keyGenerator: (req) => `task-clock:u${req.user?.id || 0}:${req.params.restaurantId}`,
  message: { success: false, code: 'TOO_MANY_PIN_ATTEMPTS', message: 'Too many PIN attempts, wait a minute' },
});
router.post('/clock-view', ...A.common, clockViewLimiter, wrap(async (req, res) => {
  if (!A.isClockSession(req.user, rid(req))) return fail(res, 403, 'The time clock needs a POS session');
  const pin = String(req.body?.pin_code || '');
  if (!/^\d{4}$/.test(pin)) return fail(res, 400, 'Invalid PIN');
  const now = await storeNow(req, res); if (!now) return;
  if (!now.store.settings.allow_pos_pin_clock) return fail(res, 403, 'Time clock on the store tablet is turned off');
  const yesterday = new Date(Date.parse(`${now.date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const person = (await A.findClockTarget(rid(req), pin, now.date, yesterday)).find(u => u.id === Number(req.body?.user_id));
  if (!person) return fail(res, 400, 'Invalid PIN');
  await D.ensureDaySafe(rid(req), now.date);
  const { tasks, ...v } = await B.clockSummary(rid(req), now.store, person, now);
  res.json({ success: true, data: { ...v, tasks: (await taskViews(tasks, now)).map(t => ({ id: t.id, title: t.title, audience: t.audience, shift_id: t.shift_id, priority: t.priority, late: t.late })) } });
}));

// ── «할 일» 에 무엇을 보일지 ────────────────────────────────
router.get('/settings', manage, wrap(async (req, res) => {
  res.json({ success: true, data: { ...(await S.getSettings(rid(req))), kinds: S.configurableKinds() } });
}));

router.put('/settings', manage, wrap(async (req, res) => {
  const saved = await S.saveSettings(rid(req), req.body, req.user.id);
  if (!saved) return fail(res, 400, 'Unknown to-do type');
  res.json({ success: true, data: { ...saved, kinds: S.configurableKinds() } });
}));

// ── 하루 일정표 ────────────────────────────────────────────
router.get('/plans', member, wrap(async (req, res) => {
  const list = await StoreDayPlan.findAll({ where: { restaurant_id: rid(req) }, order: [['valid_from', 'DESC'], ['id', 'DESC']] });
  res.json({ success: true, data: list.map(P.planView) });
}));

router.get('/plans/:id', member, wrap(async (req, res) => {
  const plan = await findPlan(req); if (!plan) return fail(res, 404, 'Schedule not found');
  res.json({ success: true, data: { ...P.planView(plan), rows: (await P.rowsOf(plan.id)).map(P.rowView) } });
}));

async function writePlan(req, res, plan) {
  const now = await storeNow(req, res); if (!now) return;
  const p = P.cleanPlan(req.body); if (p.error) return fail(res, 400, p.error);
  let rows = null;
  if (req.body.rows !== undefined || !plan) {
    const r = P.cleanRows(req.body.rows || [], presetsOf(now.store).map(s => s.id));
    if (r.error) return fail(res, 400, r.error);
    rows = r.value;
  }
  const saved = await P.savePlan(rid(req), plan, p.value, rows, req.user.id);
  await D.ensureDaySafe(rid(req), now.date, { force: true });
  res.status(plan ? 200 : 201).json({ success: true, data: { ...P.planView(saved), rows: (await P.rowsOf(saved.id)).map(P.rowView) } });
}

router.post('/plans', manage, wrap((req, res) => writePlan(req, res, null)));
router.put('/plans/:id', manage, wrap(async (req, res) => {
  const plan = await findPlan(req); if (!plan) return fail(res, 404, 'Schedule not found');
  return writePlan(req, res, plan);
}));

// 복사본은 꺼진 채로 — 날짜·요일을 고친 뒤 켠다(켜진 채면 원본을 바로 덮는다)
router.post('/plans/:id/duplicate', manage, wrap(async (req, res) => {
  const plan = await findPlan(req); if (!plan) return fail(res, 404, 'Schedule not found');
  const rows = (await P.rowsOf(plan.id)).map(P.rowView).map(({ id, ...r }) => r);
  const v = { name: `${plan.name} (copy)`.slice(0, 80), weekdays: plan.weekdays, valid_from: plan.valid_from, valid_to: plan.valid_to, is_active: false };
  const copy = await P.savePlan(rid(req), null, v, rows, req.user.id);
  res.status(201).json({ success: true, data: { ...P.planView(copy), rows: (await P.rowsOf(copy.id)).map(P.rowView) } });
}));

router.delete('/plans/:id', manage, wrap(async (req, res) => {
  const plan = await findPlan(req); if (!plan) return fail(res, 404, 'Schedule not found');
  const now = await storeNow(req, res); if (!now) return;
  await P.deletePlan(plan);
  await D.ensureDaySafe(rid(req), now.date, { force: true });
  res.json({ success: true, data: { id: plan.id } });
}));

// ── 팀 업무 ────────────────────────────────────────────────
router.get('/', member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const since = new Date(Date.now() - DONE_DAYS * 24 * 60 * 60 * 1000);
  const rows = await StoreTask.findAll({
    where: { restaurant_id: rid(req), plan_row_id: null, [Op.or]: [{ status: 'open' }, { status: 'done', done_at: { [Op.gte]: since } }] },
    order: [['status', 'DESC'], ['due_date', 'ASC'], ['id', 'DESC']], limit: 500,
  });
  res.json({ success: true, data: await taskViews(rows, now) });
}));

router.post('/', member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const c = await cleanTask(req.body, rid(req), now.store); if (c.error) return fail(res, 400, c.error);
  const t = await StoreTask.create({ ...c.value, restaurant_id: rid(req), created_by_user_id: req.user.id });
  res.status(201).json({ success: true, data: (await taskViews([t], now))[0] });
}));

router.put('/:id', ...member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const t = await findTask(req); if (!t) return fail(res, 404, 'Task not found');
  if (t.plan_row_id) return fail(res, 400, 'This comes from the daily schedule. Change it there');
  if (t.status !== 'open' && !canManage(req.user)) return fail(res, 403, 'Only open tasks can be changed');
  const c = await cleanTask(req.body, rid(req), now.store); if (c.error) return fail(res, 400, c.error);
  await t.update(c.value);
  res.json({ success: true, data: (await taskViews([t], now))[0] });
}));

router.post('/:id/done', ...member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const t = await findTask(req); if (!t) return fail(res, 404, 'Task not found');
  // 두 기기가 같이 눌러도 먼저 끝낸 기록이 남는다
  await StoreTask.update(
    { status: 'done', done_at: new Date(), done_by_user_id: req.user.id, done_via: VIAS.includes(req.body?.via) ? req.body.via : 'todos' },
    { where: { id: t.id, restaurant_id: rid(req), status: 'open' } });
  await t.reload();
  if (t.status !== 'done') return fail(res, 409, 'This task is already closed');
  res.json({ success: true, data: (await taskViews([t], now))[0] });
}));

router.post('/:id/reopen', ...member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const t = await findTask(req); if (!t) return fail(res, 404, 'Task not found');
  if (t.status !== 'done' || (t.plan_row_id && t.occurrence_date !== now.date)) return fail(res, 409, 'This task cannot be reopened');
  await t.update({ status: 'open', done_at: null, done_by_user_id: null, done_via: null });
  res.json({ success: true, data: (await taskViews([t], now))[0] });
}));

router.post('/:id/cancel', ...member, wrap(async (req, res) => {
  const now = await storeNow(req, res); if (!now) return;
  const t = await findTask(req); if (!t) return fail(res, 404, 'Task not found');
  if (t.plan_row_id) return fail(res, 400, 'This comes from the daily schedule. Change it there');
  if (t.status !== 'open' && !canManage(req.user)) return fail(res, 403, 'Only open tasks can be removed');
  await t.update({ status: 'cancelled' });
  res.json({ success: true, data: (await taskViews([t], now))[0] });
}));

module.exports = router;
