// ════════════════════════════════════════════════════════════════════════════
// 스탭밀 한도(1인 1끼 / 1인 1일) — 계산 단일 소스 (2026-12-11)
// ════════════════════════════════════════════════════════════════════════════
// 설계: docs/STAFF_MEAL_ALLOWANCE_DESIGN.md (Fable 설계 · Irene «권고대로 진행» 2026-12-11)
//
// 이 파일만 «회사가 얼마를 부담하나» 를 계산한다. 미리보기 라우트·결제 원장·집계가 전부 여기를 부른다.
//   - computeAllocation : 순수 함수 (§1-2 규칙 · 검산 사례 A~G = tests/staff-meal-allowance.test.js)
//   - staffMealValue    : 주문 하나의 회사 부담 금액을 읽는 규칙(옛 주문 호환)
//   - revenueShare      : 그 주문 금액 중 매출로 셀 비율 f = (전액 − 회사 부담) ÷ 전액
//
// 사람 식별: 이름 라벨(소문자·공백 정리)이 열쇠다. 한도 켠 매장은 화면이 직원 목록(listStaffLabels —
//   같은 이름은 아이디를 붙여 구분)에서만 고르게 하므로 라벨 = 사람 1명. 목록에 있으면 staff_id 도 적는다.
//   (새 POS 주문은 🔒 POSTerminalPage 가 품목에 이름만 싣는다 — 그 파일을 고치지 않으려고 라벨을 열쇠로 쓴다.)
// ════════════════════════════════════════════════════════════════════════════

const { Op } = require('sequelize');
const { round2 } = require('./orderTotals'); // 🔒 파일 — 읽어 쓰기만
const { getTodayBounds, getRestaurantTimezone } = require('./dateTimeHelper');

const MODES = ['none', 'per_meal', 'per_day'];

function parseJSON(v) {
  if (!v) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
}

/** payment_settings → { mode, amount }. 잘못된 값은 'none'(지금과 같음). */
function parseLimit(paymentSettings) {
  const ps = parseJSON(paymentSettings) || {};
  const lim = ps.staffMeal && ps.staffMeal.limit;
  if (!lim || typeof lim !== 'object') return { mode: 'none', amount: 0 };
  const amount = round2(Number(lim.amount));
  if (!MODES.includes(lim.mode) || lim.mode === 'none' || !(amount > 0)) return { mode: 'none', amount: 0 };
  return { mode: lim.mode, amount };
}

/** 설정 저장 때 쓰는 정리 — 방식 3개 중 하나 · 금액 > 0 이 아니면 none. */
function sanitizeLimit(lim) {
  if (!lim || typeof lim !== 'object') return { mode: 'none', amount: 0 };
  const n = round2(Number(lim.amount));
  const amount = Number.isFinite(n) && n > 0 ? n : 0;
  if (!MODES.includes(lim.mode) || lim.mode === 'none') return { mode: 'none', amount: 0 };
  // 방식만 고르고 금액을 아직 안 넣은 상태도 남긴다(설정 화면이 금액 칸을 계속 보이게) — 읽을 때(parseLimit) 금액 0 = 한도 끔.
  return { mode: lim.mode, amount };
}

/** r{rid}:username 접두사 제거 */
function stripNs(name) {
  const s = (name || '').toString().trim();
  const m = s.match(/^r\d+:(.+)$/);
  return m ? m[1] : s;
}

/** 사람 열쇠 — 라벨을 소문자·공백 정리. 빈 이름은 null. */
function personKey(name) {
  const s = (name || '').toString().trim().replace(/\s+/g, ' ').toLowerCase();
  return s ? `name:${s}` : null;
}

/**
 * 주문 한 건의 회사 부담 계산 (순수 함수).
 * @param {object} p
 * @param {number} p.total        주문 최종 금액(세금·봉사료·할인 반영)
 * @param {Array}  p.items        order_items — { price, quantity, staff_names:[수량만큼] }
 * @param {object} p.limit        { mode: 'per_meal'|'per_day'|'none', amount }
 * @param {object} [p.usedByKey]  { [key]: 오늘 다른 주문에서 이미 회사가 부담한 금액 } (per_day 만)
 * @returns {{ mode, limit, total, covered, excess, people:[{key,name,share,used_before,covered}], unassigned }}
 */
function computeAllocation({ total, items, limit, usedByKey = {} }) {
  const T = round2(Math.max(0, Number(total) || 0));
  const mode = (limit && limit.mode) || 'none';
  const cap = round2(Number(limit && limit.amount) || 0);

  // 1) 사람별 품목 금액(기준) — 1인분 = 단가 1개
  const buckets = new Map(); // key → { key, name, base }
  let unassignedBase = 0;
  let baseTotal = 0;
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (!it) return;
    const qty = Math.max(1, Number(it.quantity) || 1);
    const unit = Number(it.price) || 0;
    const names = Array.isArray(it.staff_names) ? it.staff_names : (it.staff_name ? [it.staff_name] : []);
    for (let u = 0; u < qty; u++) {
      baseTotal += unit;
      const nm = (names[u] || '').toString().trim();
      const key = personKey(nm);
      if (!key) { unassignedBase += unit; continue; }
      if (!buckets.has(key)) buckets.set(key, { key, name: nm, base: 0 });
      buckets.get(key).base += unit;
    }
  });

  // 2) 몫 = 최종 금액 × 기준 비율. 소수 2자리, 마지막 칸이 나머지를 받아 합 = 최종 금액.
  const list = Array.from(buckets.values());
  const slots = list.map((b) => ({ ...b }));
  if (unassignedBase > 0 || slots.length === 0) slots.push({ key: null, name: null, base: unassignedBase });
  let allocated = 0;
  slots.forEach((s, i) => {
    if (i === slots.length - 1) { s.share = round2(T - allocated); return; }
    s.share = baseTotal > 0 ? round2(T * (s.base / baseTotal)) : 0;
    allocated = round2(allocated + s.share);
  });

  // 3) 회사 부담
  const people = [];
  let covered = 0;
  let unassigned = 0;
  slots.forEach((s) => {
    if (!s.key) { unassigned = round2(Math.max(0, s.share)); return; }
    const share = round2(Math.max(0, s.share));
    const usedBefore = mode === 'per_day' ? round2(Math.max(0, Number(usedByKey[s.key]) || 0)) : 0;
    let c;
    if (mode === 'per_meal') c = Math.min(share, cap);
    else if (mode === 'per_day') c = Math.min(share, Math.max(0, round2(cap - usedBefore)));
    else c = share; // none — 한도 없음 = 전액 회사 부담
    c = round2(c);
    covered = round2(covered + c);
    people.push({ key: s.key, name: s.name, share, used_before: usedBefore, covered: c });
  });

  return { mode, limit: cap, total: T, covered, excess: round2(T - covered), people, unassigned };
}

/** 주문 하나의 회사 부담 금액 — 새 칸이 있으면 그 값, 옛 주문은 대표 결제수단 규칙. */
function staffMealValue(order) {
  if (!order) return 0;
  const v = order.staff_meal_amount;
  if (v !== null && v !== undefined && v !== '') return round2(Number(v) || 0);
  const pm = String(order.payment_method || '').toLowerCase();
  return pm === 'staffmeal' ? round2(Number(order.total_amount) || 0) : 0;
}

/** 매출로 셀 비율 f (0~1). 전액 0 인 주문은 대표 결제수단으로(스탭밀이면 0). */
function revenueShare(order) {
  const total = Number(order && order.total_amount) || 0;
  const sm = staffMealValue(order);
  if (total > 0) return Math.max(0, Math.min(1, (total - sm) / total));
  return String((order && order.payment_method) || '').toLowerCase() === 'staffmeal' ? 0 : 1;
}

/** 이 주문이 스탭밀(전부 또는 일부)인가 */
function hasStaffMeal(order) {
  return staffMealValue(order) > 0.004 || String((order && order.payment_method) || '').toLowerCase() === 'staffmeal';
}

/**
 * 오늘(매장 시간대) 사람별 회사 부담 합 — 결제 완료 · 취소/삭제 아님 · 내역 있는 주문만.
 * @returns {Promise<object>} { [key]: covered }
 */
async function usedTodayByKey(restaurantId, tz, { excludeOrderId = null, transaction = null } = {}) {
  const Order = require('../models/Order');
  const { startOfDay, endOfDay } = getTodayBounds(tz);
  const where = {
    restaurant_id: restaurantId,
    order_date: { [Op.gte]: startOfDay, [Op.lte]: endOfDay },
    payment_status: 'completed',
    status: { [Op.ne]: 'cancelled' },
    staff_meal_detail: { [Op.ne]: null },
    [Op.or]: [{ is_deleted: false }, { is_deleted: null }]
  };
  if (excludeOrderId) where.id = { [Op.ne]: excludeOrderId };
  const rows = await Order.findAll({ where, attributes: ['id', 'staff_meal_detail'], ...(transaction ? { transaction } : {}) });
  const used = {};
  rows.forEach((o) => {
    const d = o.staff_meal_detail;
    (d && Array.isArray(d.people) ? d.people : []).forEach((p) => {
      if (!p || !p.key) return;
      used[p.key] = round2((used[p.key] || 0) + (Number(p.covered) || 0));
    });
  });
  return used;
}

/** 매장의 한도 설정 + 시간대 */
async function getStoreLimit(restaurantId, transaction = null) {
  const Restaurant = require('../models/Restaurant');
  const r = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'payment_settings', 'operation_settings'], ...(transaction ? { transaction } : {}) });
  if (!r) return { limit: { mode: 'none', amount: 0 }, tz: getRestaurantTimezone(null) };
  return { limit: parseLimit(r.payment_settings), tz: getRestaurantTimezone(r) };
}

/** 직원 고르기 목록 — 이 매장의 활성 직원·관리자. 같은 라벨은 아이디를 붙여 구분. */
async function listStaffLabels(restaurantId) {
  const User = require('../models/User');
  const users = await User.findAll({
    where: { restaurant_id: restaurantId, role: ['Restaurant Admin', 'Staff'], is_active: true },
    attributes: ['id', 'username', 'full_name'],
    order: [['full_name', 'ASC']]
  });
  const base = users.map((u) => ({ id: u.id, uname: stripNs(u.username), label: (u.full_name || '').trim() || stripNs(u.username) }));
  const count = {};
  base.forEach((b) => { const k = personKey(b.label); count[k] = (count[k] || 0) + 1; });
  return base.map((b) => ({ id: b.id, label: count[personKey(b.label)] > 1 ? `${b.label} (${b.uname})` : b.label }));
}

/**
 * 완료 순간 서버 계산 — 한도 켠 매장에서 이 주문의 회사 부담을 정한다.
 * @returns {Promise<object|null>} detail (people 에 staff_id 채움) — 한도 끈 매장이면 null
 */
async function computeForOrder(order, { transaction = null } = {}) {
  const { limit, tz } = await getStoreLimit(order.restaurant_id, transaction);
  if (limit.mode === 'none') return null;
  const used = limit.mode === 'per_day'
    ? await usedTodayByKey(order.restaurant_id, tz, { excludeOrderId: order.id, transaction })
    : {};
  const items = typeof order.order_items === 'string' ? (parseJSON(order.order_items) || []) : (order.order_items || []);
  const alloc = computeAllocation({ total: order.total_amount, items, limit, usedByKey: used });
  let staffIds = {};
  try {
    const labels = await listStaffLabels(order.restaurant_id);
    labels.forEach((l) => { staffIds[personKey(l.label)] = l.id; });
  } catch { staffIds = {}; }
  alloc.people.forEach((p) => { p.staff_id = staffIds[p.key] || null; });
  return {
    mode: alloc.mode, limit: alloc.limit, covered: alloc.covered, excess: alloc.excess,
    unassigned: alloc.unassigned, over_limit: 0, people: alloc.people, computed_at: new Date().toISOString()
  };
}

/**
 * 매출 집계 한 건 — Reports 와 같은 규칙(스탭밀 제외 · 2026-12-12 Fable 설계).
 *   amount = total_amount × f, counts = 매출 건수에 넣는가(전부 스탭밀이면 false).
 * ⚠ staff_meal_amount · payment_method 를 안 읽은 주문이면 던진다 — 조용히 f=1 로 새는 것을 막는다.
 */
function revenuePart(order) {
  if (!order || order.staff_meal_amount === undefined || order.payment_method === undefined) {
    throw new Error('revenuePart: order needs staff_meal_amount and payment_method attributes');
  }
  const f = revenueShare(order);
  return { amount: (Number(order.total_amount) || 0) * f, counts: f > 1e-9, share: f };
}

/** 같은 규칙의 SQL 조각(orders 표 칸 이름 그대로) — tests/staff-meal-revenue-sql.test.js 가 revenuePart 와 대조 */
const REVENUE_SQL = "(CASE WHEN staff_meal_amount IS NOT NULL THEN GREATEST(total_amount - staff_meal_amount, 0) WHEN LOWER(payment_method) = 'staffmeal' THEN 0 ELSE total_amount END)";
const FULL_STAFF_MEAL_SQL = "((staff_meal_amount IS NOT NULL AND total_amount > 0 AND staff_meal_amount >= total_amount) OR (staff_meal_amount IS NULL AND LOWER(payment_method) = 'staffmeal') OR (total_amount <= 0 AND LOWER(payment_method) = 'staffmeal'))";

module.exports = {
  revenuePart, REVENUE_SQL, FULL_STAFF_MEAL_SQL,
  MODES, parseLimit, sanitizeLimit, personKey, stripNs,
  computeAllocation, staffMealValue, revenueShare, hasStaffMeal,
  usedTodayByKey, getStoreLimit, listStaffLabels, computeForOrder
};
