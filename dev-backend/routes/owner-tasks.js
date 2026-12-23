/**
 * 여러 매장 주인의 «할 일» — /api/owner/tasks/* · /api/owner/plans/copy (docs/STORE_TASKS_DESIGN.md §8 3단계).
 * 자기 매장(소유 판정 = resolveOwnerRestaurantIds)만. 남의 매장 번호가 하나라도 섞이면 전체 거부(403).
 * /api/owner 라우터보다 먼저 마운트 · 가드는 라우트마다(router.use 없음).
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireRole } = require('../middleware/auth');
const { StoreDayPlan } = require('../models');
const { resolveOwnerRestaurantIds } = require('../utils/poOwnerApproval');
const { loadStore, localDate } = require('./attendance-shared');
const D = require('../services/storeTasks/day');
const O = require('../services/storeTasks/owner');

const owner = [authenticateToken, requireRole('Restaurant Owner')];
const MAX_STORES = 50;
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    console.error(`[owner-tasks] ${req.method} ${req.path}:`, e.message);
    if (!res.headersSent) fail(res, 500, 'Internal server error');
  }
};

async function nowOf(id) {
  const store = await loadStore(id);
  return store && { store, date: localDate(new Date(), store.tz), time: D.nowTime(store.tz) };
}

/** 고른 매장 번호 → 모두 자기 매장일 때만. 아니면 답을 보내고 null */
async function pickedStores(req, res) {
  const ids = Array.isArray(req.body?.restaurant_ids) ? [...new Set(req.body.restaurant_ids)] : [];
  if (!ids.length || ids.length > MAX_STORES || ids.some(x => !Number.isInteger(x))) { fail(res, 400, 'Choose at least one store'); return null; }
  const mine = new Set(await resolveOwnerRestaurantIds(req.user));
  if (ids.some(x => !mine.has(x))) { fail(res, 403, 'One of these stores is not yours'); return null; }
  return { ids, mine };
}

router.get('/tasks/overview', ...owner, wrap(async (req, res) => {
  res.json({ success: true, data: await O.overview(await resolveOwnerRestaurantIds(req.user), nowOf) });
}));

router.post('/tasks', ...owner, wrap(async (req, res) => {
  const p = await pickedStores(req, res); if (!p) return;
  const r = await O.sendTask(p.ids, req.body, nowOf, req.user.id);
  if (r.error) return fail(res, 400, r.error);
  res.status(201).json({ success: true, data: r.value });
}));

router.post('/plans/copy', ...owner, wrap(async (req, res) => {
  const p = await pickedStores(req, res); if (!p) return;
  const plan = Number.isInteger(req.body.plan_id) ? await StoreDayPlan.findByPk(req.body.plan_id) : null;
  if (!plan || !p.mine.has(plan.restaurant_id)) return fail(res, 404, 'Schedule not found');
  if (p.ids.includes(plan.restaurant_id)) return fail(res, 400, 'Choose a different store to copy to');
  const source = await loadStore(plan.restaurant_id);
  const targets = [];
  for (const id of p.ids) targets.push({ id, store: await loadStore(id) });
  if (!source || targets.some(t => !t.store)) return fail(res, 404, 'Restaurant not found');
  res.status(201).json({ success: true, data: await O.copyPlan(plan, source, targets, req.user.id) });
}));

module.exports = router;
