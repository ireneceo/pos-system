/**
 * 매장 확인 줄 정기 작업 — 매시 12분 (docs/STORE_TASKS_DESIGN.md §5-1 · §9 2단계).
 * 화면을 아무도 열지 않은 날에도 ① 오늘 확인 줄이 생기고 ② 지난 날 못 한 줄이 «안 함» 으로 닫힌다(day.ensureDay 한 곳).
 * ①이 없으면 아무도 안 연 날이 현황에 «0줄» 로 남아 안 한 것이 보이지 않는다.
 * 날짜는 매장 시간. 실행 기록 SchedulerRun 'store_tasks_hourly'. 주인 프로세스만 켠다(server.js isSchedulerOwner 블록).
 */
const cron = require('node-cron');
const { Op } = require('sequelize');
const logger = require('../utils/logger');

let task = null;

/** 한 번 돌기 — storeIds 를 주면 그 매장만(검사용) */
async function run({ now = new Date(), storeIds = null } = {}) {
  const { StoreDayPlan, StoreTask } = require('../models');
  const { loadStore, localDate } = require('../routes/attendance-shared');
  const D = require('./storeTasks/day');
  const scope = storeIds ? { restaurant_id: storeIds } : {};
  const [plans, open] = await Promise.all([
    StoreDayPlan.findAll({ where: { ...scope, is_active: true }, attributes: ['restaurant_id'], group: ['restaurant_id'], raw: true }),
    StoreTask.findAll({ where: { ...scope, status: 'open', plan_row_id: { [Op.ne]: null } }, attributes: ['restaurant_id'], group: ['restaurant_id'], raw: true }),
  ]);
  const ids = [...new Set([...plans, ...open].map(r => Number(r.restaurant_id)))];
  const stats = { stores: 0, failed: 0 };
  for (const id of ids) {
    try {
      const store = await loadStore(id);
      if (!store) continue;
      await D.ensureDay(id, localDate(now, store.tz));
      stats.stores += 1;
    } catch (e) { stats.failed += 1; logger.error(`[StoreTasks] store ${id}: ${e.message}`); }
  }
  return stats;
}

async function tick(now = new Date(), opts = {}) {
  const { SchedulerRun } = require('../models');
  let rec = null;
  try { rec = await SchedulerRun.create({ job_name: 'store_tasks_hourly', status: 'running', started_at: now }); }
  catch (e) { logger.warn(`[StoreTasks] SchedulerRun.create 실패, 계속 진행: ${e.message}`); }
  const close = (v) => (rec ? rec.update({ finished_at: new Date(), duration_ms: Math.max(0, Date.now() - startedMs), ...v }).catch(() => {}) : null);
  const startedMs = Date.now();
  try {
    const stats = await run({ now, ...opts });
    await close({ status: stats.failed ? 'partial' : 'success', results: stats });
    return stats;
  } catch (e) {
    logger.error(`[StoreTasks] tick failed: ${e.message}`);
    await close({ status: 'error', error_message: String(e.message || e) });
    return null;
  }
}

function start() {
  if (task) return;
  task = cron.schedule('12 * * * *', () => { tick(); });
  logger.info('[StoreTasks] started (hourly at :12)');
}
function stop() { if (task) { task.stop(); task = null; } }

module.exports = { start, stop, tick, run };
