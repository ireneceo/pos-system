/**
 * «오늘» — 일정표의 확인 필요 줄을 그날 업무로 만들고, 셀 것을 센다 (docs/STORE_TASKS_DESIGN.md §7).
 */
const { Op } = require('sequelize');
const { StoreTask, StoreDayPlanRow } = require('../../models');
const P = require('./plans');
const { pendingOnly } = require('./missions');

const TTL_MS = 60 * 1000;
const memo = new Map();   // restaurantId → { date, at }
const forget = (restaurantId) => memo.delete(Number(restaurantId));

const nowTime = (tz, at = new Date()) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz });

/**
 * 오늘 확인 줄 맞추기(멱등). date 는 **매장의 오늘**만 넘긴다.
 *  ① 맞는 장의 확인 필요 줄마다 한 줄(유일 키로 중복 무시) — 이미 생긴 줄의 글자는 바꾸지 않는다
 *  ② 장에서 빠진 줄의 열린 오늘 업무는 cancelled, 다시 들어오면 open (사람은 일정표 줄을 취소할 수 없다)
 *  ③ 지난 날의 열린 일정표 줄은 missed — 쌓지 않는다
 * 먼저 읽고, 바꿀 것이 있을 때만 **번호로** 쓴다 — 범위 UPDATE 를 매번 쓰면 동시에 연 기기끼리 교착한다(Fable gate 2026-12-22).
 * 고칠 때 status 를 같이 거는 까닭: 읽은 뒤 사람이 끝낸 줄을 되돌리지 않게.
 */
async function syncDay(rid, date) {
  const plan = await P.planForDate(rid, date);
  const rows = plan ? (await P.rowsOf(plan.id)).filter(r => r.needs_check) : [];
  const attributes = ['id', 'plan_row_id', 'status'];
  const today = await StoreTask.findAll({ where: { restaurant_id: rid, occurrence_date: date, plan_row_id: { [Op.ne]: null } }, attributes });
  const past = await StoreTask.findAll({ where: { restaurant_id: rid, status: 'open', plan_row_id: { [Op.ne]: null }, occurrence_date: { [Op.lt]: date } }, attributes });

  const wanted = new Set(rows.map(r => r.id));
  const have = new Set(today.map(t => t.plan_row_id));
  const missing = rows.filter(r => !have.has(r.id));
  const idsOf = (list) => list.map(t => t.id);
  const move = async (ids, from, to) => { if (ids.length) await StoreTask.update({ status: to }, { where: { id: ids, status: from } }); };

  if (missing.length) {
    await StoreTask.bulkCreate(missing.map(r => ({
      restaurant_id: rid, title: r.title, audience: r.who === 'shift' ? 'shift' : 'team', shift_id: r.shift_id,
      priority: r.priority, pos_alert: r.priority !== 'normal' && !!r.pos_alert,
      due_date: date, due_time: r.end_time || r.start_time, status: 'open', plan_row_id: r.id, occurrence_date: date,
    })), { ignoreDuplicates: true });
  }
  await move(idsOf(today.filter(t => t.status === 'cancelled' && wanted.has(t.plan_row_id))), 'cancelled', 'open');
  await move(idsOf(today.filter(t => t.status === 'open' && !wanted.has(t.plan_row_id))), 'open', 'cancelled');
  await move(idsOf(past), 'open', 'missed');
}

const isDeadlock = (e) => (e?.original?.code || e?.parent?.code || e?.code) === 'ER_LOCK_DEADLOCK';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** 교착이면 짧게 쉬고 최대 3번 다시 */
async function withRetry(fn) {
  for (let n = 0; ; n++) {
    try { return await fn(); } catch (e) {
      if (!isDeadlock(e) || n >= 3) throw e;
      await sleep(30 * (n + 1) + Math.random() * 40);
    }
  }
}

const running = new Map();   // restaurantId → { date, promise } 진행 중
const queued = new Map();    // restaurantId → { date, promise } 그 뒤에 한 번 더(아직 시작 전)

function start(rid, date) {
  const promise = withRetry(() => syncDay(rid, date))
    .then(() => { memo.set(rid, { date, at: Date.now() }); })
    .finally(() => { running.delete(rid); });
  running.set(rid, { date, promise });
  return promise;
}

/**
 * 같은 매장은 한 번에 하나만 돈다 — 진행 중이면 그것을 같이 기다린다.
 * force(일정표 저장 직후)는 진행 중인 것이 저장 전을 읽었을 수 있어, 끝난 뒤 **한 번 더** 돈다(여럿이면 그 한 번을 같이 기다린다).
 */
async function ensureDay(restaurantId, date, { force = false } = {}) {
  const rid = Number(restaurantId);
  const m = memo.get(rid);
  if (!force && m && m.date === date && Date.now() - m.at < TTL_MS) return;
  const q = queued.get(rid);
  if (q && q.date === date) return q.promise;
  const now = running.get(rid);
  if (!now) return start(rid, date);
  if (!force && now.date === date) return now.promise;
  const promise = (q ? q.promise : now.promise).catch(() => {}).then(() => {
    if (queued.get(rid)?.promise === promise) queued.delete(rid);
    return start(rid, date);
  });
  queued.set(rid, { date, promise });
  return promise;
}

/** 읽기·저장 응답용 — 맞추기가 끝내 실패해도 기록만 하고 지금 있는 줄로 답한다. */
async function ensureDaySafe(restaurantId, date, opts) {
  try { await ensureDay(restaurantId, date, opts); } catch (e) { console.error(`[store-tasks] ensureDay ${restaurantId} ${date}:`, e.message); }
}

const isLate = (t, date, time) => !!t.due_date && (t.due_date < date || (t.due_date === date && !!t.due_time && t.due_time <= time));

/** 지금 해야 할 업무 — 열린 팀 업무(모두 읽은 미션은 뺌) + 시작 시각이 된 오늘 확인 줄. 사이드바 숫자와 GET /count 가 같이 쓴다. */
async function dueNow(restaurantId, date, time) {
  const rows = await StoreTask.findAll({
    where: { restaurant_id: restaurantId, status: 'open', [Op.or]: [{ plan_row_id: null }, { occurrence_date: date }] },
    order: [['due_date', 'ASC'], ['id', 'ASC']],
  });
  const planIds = rows.filter(r => r.plan_row_id).map(r => r.plan_row_id);
  const start = new Map(planIds.length ? (await StoreDayPlanRow.findAll({ where: { id: planIds }, attributes: ['id', 'start_time'] })).map(r => [r.id, r.start_time]) : []);
  return pendingOnly(restaurantId, rows.filter(r => !r.plan_row_id || (start.has(r.plan_row_id) && start.get(r.plan_row_id) <= time)));
}

/** POS 에 뜨는 것 — «POS 에 표시» 를 켠 것 중 날짜가 없거나 그 날짜가 된 것. 늦음 → 긴급 → 중요 순 (설계 §15-2) */
function posDue(list, date, time) {
  const rank = (t) => (isLate(t, date, time) ? 0 : t.priority === 'urgent' ? 1 : 2);
  return list.filter(t => t.pos_alert && (!t.due_date || t.due_date <= date)).sort((a, b) => rank(a) - rank(b));
}

async function countNow(restaurantId, date, time) {
  const list = await dueNow(restaurantId, date, time);
  const hot = list.filter(t => t.priority === 'urgent' || isLate(t, date, time));
  const pos = posDue(list, date, time);
  return { open: list.length, urgent: hot.length, pos_alerts: pos.length, pos, list };
}

module.exports = { ensureDay, ensureDaySafe, forget, nowTime, dueNow, countNow, isLate };
