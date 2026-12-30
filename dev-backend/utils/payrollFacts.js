/**
 * 급여 — 근무 사실 모으기 + 한 달 표 만들기 (설계 .claude/fable-design-20261205-payroll.md §2·§3).
 *
 * - 하루의 답은 utils/workSchedule (attendance-shared.loadDayContext → resolveDay) 그대로. 급여가 «근무 날» 을 다시 정하지 않는다.
 * - 돈 계산은 utils/payrollCalc 한 곳. 여기서는 숫자를 모아 넘기기만 한다.
 * - 마감 전 = 그때그때 계산(사본 없음 → 출퇴근·휴가를 고치면 바로 반영). 마감 뒤 = payroll_lines.snapshot 만 읽음.
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  User, AttendanceRecord, LeaveRequest, LeaveType, Order, AttendanceCorrectionRequest,
  StaffPaySetting, PayrollMonth, PayrollLine, PayrollItem, StaffWorkProfile,
} = require('../models');
const { loadStore, loadDayContext, localDate, STAFF_ROLES, isActiveUser } = require('../routes/attendance-shared');
const { revenueOrderWhere } = require('./revenueOrders');
const { getMonthBounds } = require('./dateTimeHelper');
const W = require('./workSchedule');
const P = require('./payrollCalc');

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const isMonth = (m) => typeof m === 'string' && MONTH_RE.test(m);
const OT_MIN_DAY = 30; // 하루 초과 30분 이상만 제안(§2-5)

function monthDates(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}`, days: last, y, m };
}
const prevMonth = (month) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const addMonths = (month, n) => { const [y, m] = month.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

/** 그 달 매장 매출(Shop) — 대시보드·매출 보고와 같은 조건: order_date 매장 시간대 달 경계 + revenueOrderWhere */
async function shopSalesCents(restaurantId, month, tz) {
  const { y, m } = monthDates(month);
  const { monthStart, monthEnd } = getMonthBounds(y, m, tz);
  // 스탭밀 회사 부담 몫은 뺀다 — 통계 화면과 같은 매출(2026-12-15 Irene «권고대로»). 마감된 달은 snapshot 이라 안 바뀜.
  const { sequelize } = require('../config/database');
  const { REVENUE_SQL } = require('./staffMealAllowance');
  const row = await Order.findOne({
    attributes: [[sequelize.literal(`COALESCE(SUM(${REVENUE_SQL}), 0)`), 'rev']],
    where: { restaurant_id: restaurantId, order_date: { [Op.gte]: monthStart, [Op.lte]: monthEnd }, ...revenueOrderWhere() },
    raw: true,
  });
  const v = row && row.rev;
  return P.toCents(Number(v || 0).toFixed(2)) || 0;
}

/** 매출 카드 — 저장값 + 매장 채널 설정 + 시스템 Shop 숫자 → [{key,label,amount_cents,source}] · total(빈 칸 있으면 null) */
function salesView(stored, channels, systemShopCents) {
  const list = Array.isArray(stored) ? stored : [];
  const shopRow = list.find(s => s.key === 'shop') || {};
  const shop = shopRow.source === 'manual' && shopRow.amount != null
    ? { key: 'shop', label: 'Shop Sales', amount_cents: P.toCents(shopRow.amount), source: 'manual' }
    : { key: 'shop', label: 'Shop Sales', amount_cents: systemShopCents, source: 'system' };
  const rows = [shop];
  channels.forEach((label, i) => {
    const key = `ch${i + 1}`;
    const s = list.find(x => x.key === key);
    rows.push({ key, label, amount_cents: s && s.amount != null ? P.toCents(s.amount) : null, source: 'manual' });
  });
  const complete = rows.every(r => r.amount_cents != null);
  const total = complete ? rows.reduce((t, r) => t + r.amount_cents, 0) : null;
  return { rows, total_cents: total, system_shop_cents: systemShopCents };
}

const payOf = (ps) => ({
  pay_type: ps.pay_type === 'hourly' ? 'hourly' : 'monthly',
  monthly_cents: P.toCents(ps.monthly_amount) || 0,
  hourly_cents: P.toCents(ps.hourly_rate) || 0,
  pct_milli: P.toPctMilli(ps.incentive_pct) || 0,
});

/**
 * 사람별 근무 사실(§2-1·2-4·2-5) — 기록·하루의 답·휴가 종류(유급/무급)에서.
 * → Map<userId, facts>  facts.days = 날짜 목록(화면용)
 */
async function loadFacts(restaurantId, userIds, month, store) {
  const ids = [...new Set(userIds.map(Number))];
  const out = new Map();
  if (!ids.length) return out;
  const { from, to } = monthDates(month);
  const tz = store.tz;
  const pr = store.settings.payroll;
  const breaks = store.settings.meal_breaks || [];
  const today = localDate(new Date(), tz);
  const [ctx, recs, leaves, profiles] = await Promise.all([
    loadDayContext(restaurantId, ids, from, to),
    AttendanceRecord.findAll({
      where: { restaurant_id: restaurantId, user_id: ids, work_date: { [Op.between]: [from, to] } },
      attributes: ['id', 'user_id', 'work_date', 'clock_in_at', 'clock_out_at', 'status', 'late_minutes', 'work_restaurant_id', 'updated_at'],
      order: [['clock_in_at', 'ASC']],
    }),
    LeaveRequest.findAll({
      where: { restaurant_id: restaurantId, user_id: ids, status: 'approved', start_date: { [Op.lte]: to }, end_date: { [Op.gte]: from } },
      include: [{ model: LeaveType, as: 'leaveType', attributes: ['id', 'name', 'is_paid'] }],
      attributes: ['id', 'user_id', 'half_day'],
    }),
    StaffWorkProfile.findAll({ where: { user_id: ids }, attributes: ['user_id', 'created_at', 'joined_at'] }),
  ]);
  // 퇴사 처리한 날(매장 날짜)부터는 결근으로 세지 않는다(2026-12-20 fable-design-20261220-staff-remove §2-4 · 표시용).
  const removedRows = await User.findAll({ where: { id: ids, removed_at: { [Op.ne]: null } }, attributes: ['id', 'removed_at'] });
  const absentUntil = new Map(removedRows.map(u => [Number(u.id), localDate(new Date(u.removed_at), tz)]));
  // 결근은 근무표를 넣은 날(프로필 created_at 의 매장 날짜)·입사일 이후만 — 근무표를 처음 넣으면 그 전 날짜가 전부 결근이 되던 문제
  // (2026-12-19 IOI몰 근무표 입력 · .claude/fable-design-20261219-ioi-roster-load.md §3 수정 A). 프로필이 없으면 경계 없음(예전과 같음).
  const absentFrom = new Map(profiles.map(p => {
    const made = p.created_at ? localDate(new Date(p.created_at), tz) : null;
    const joined = p.joined_at || null;
    return [Number(p.user_id), [made, joined].filter(Boolean).sort().pop() || null];
  }));
  const paidById = new Map(leaves.map(l => [l.id, l.leaveType ? l.leaveType.is_paid !== false && l.leaveType.is_paid !== 0 : true]));
  for (const uid of ids) {
    const u = ctx.byUser.get(uid);
    const mine = recs.filter(r => r.user_id === uid);
    const f = {
      worked_minutes: 0, gross_minutes: 0, meal_minutes: 0, work_days: 0,
      late_count: 0, late_minutes: 0, open_count: 0, open_dates: [],
      paid_leave_days: 0, unpaid_leave_half_days: 0, paid_leave_planned_minutes: 0,
      absent_days: 0, absent_dates: [], ot_minutes: 0, ot_days: 0, rest_work_days: 0, rest_work_minutes: 0,
      support_minutes: 0, corrected_count: 0, days: [],
    };
    for (const date of W_eachDate(from, to)) {
      const day = u?.days.get(date) || { kind: 'work', segments: [] };
      const dayRecs = mine.filter(r => r.work_date === date);
      const dw = P.dayWorkMinutes(dayRecs.map(r => ({ clock_in_at: r.clock_in_at, clock_out_at: r.clock_out_at })), { tz, breaks, unpaidMeal: pr.unpaid_meal_breaks });
      const hasPlan = day.kind === 'work' && Array.isArray(day.segments) && day.segments.length > 0;
      const planned = hasPlan ? (pr.unpaid_meal_breaks ? W.plannedMinutes(day.segments, breaks).net : W.plannedMinutes(day.segments, []).gross) : null;
      const row = { date, kind: day.kind, planned_minutes: planned, segments: hasPlan ? day.segments : [], worked_minutes: dw.net, meal_minutes: dw.meal, records: [], flags: [] };
      f.worked_minutes += dw.net; f.gross_minutes += dw.gross; f.meal_minutes += dw.meal;
      if (dw.gross > 0) f.work_days++;
      for (const r of dayRecs) {
        row.records.push({ id: r.id, clock_in_at: r.clock_in_at, clock_out_at: r.clock_out_at, late_minutes: r.late_minutes, corrected: r.status === 'corrected', work_restaurant_id: r.work_restaurant_id || null });
        if (r.late_minutes > 0) { f.late_count++; f.late_minutes += r.late_minutes; row.flags.push('late'); }
        if (r.status === 'corrected') f.corrected_count++;
        if (r.work_restaurant_id && r.clock_out_at) f.support_minutes += P.minutesBetween(r.clock_in_at, r.clock_out_at);
      }
      if (dw.open > 0) { f.open_count += dw.open; f.open_dates.push(date); row.flags.push('open'); }
      if (day.kind === 'leave') {
        const base = day.base || {};
        const frac = day.leave?.half_day ? 0.5 : 1;
        row.leave = { name: day.leave?.type || null, half_day: day.leave?.half_day || null, paid: paidById.get(day.leave?.id) !== false };
        if (base.kind === 'work') {
          if (row.leave.paid) {
            f.paid_leave_days += frac;
            const segs = Array.isArray(base.segments) ? base.segments : [];
            if (segs.length) f.paid_leave_planned_minutes += Math.round((pr.unpaid_meal_breaks ? W.plannedMinutes(segs, breaks).net : W.plannedMinutes(segs, []).gross) * frac);
          } else {
            f.unpaid_leave_half_days += frac * 2;
          }
        }
        row.flags.push(row.leave.paid ? 'paid_leave' : 'unpaid_leave');
      } else if (hasPlan && date < today && dayRecs.length === 0 && !(absentFrom.get(uid) && date < absentFrom.get(uid)) && !(absentUntil.get(uid) && date >= absentUntil.get(uid))) {
        f.absent_days++; f.absent_dates.push(date); row.flags.push('absent');
      }
      if (planned != null && dw.open === 0 && dw.net - planned >= OT_MIN_DAY) { f.ot_minutes += dw.net - planned; f.ot_days++; row.flags.push('overtime'); }
      if (!hasPlan && day.kind !== 'leave' && dw.net > 0) { f.rest_work_days++; f.rest_work_minutes += dw.net; row.flags.push('rest_day_work'); }
      f.days.push(row);
    }
    out.set(uid, f);
  }
  return out;
}

function W_eachDate(from, to) {
  const list = [];
  for (let d = from; d <= to; d = W.addDays(d, 1)) list.push(d);
  return list;
}

/** 지문(§3-3) — 돈에 닿는 근무 사실만. 마감 뒤 이것이 바뀌면 «마감 뒤 바뀐 기록» */
function factsFingerprint(f) {
  const { days, ...rest } = f;
  return sha({ ...rest, recs: days.map(d => [d.date, d.kind, d.worked_minutes, d.records.map(r => [r.id, String(r.clock_in_at), String(r.clock_out_at)])]) });
}

/** 제안(§2-5) — 이미 제안에서 넣은 code·넘긴 code 는 빼고 */
function suggestionsFor(pay, f, items, dismissed, pr) {
  const used = new Set(items.filter(i => i.source === 'suggestion').map(i => i.code));
  const skip = new Set([...(dismissed || []), ...used]);
  const out = [];
  if (f.ot_minutes > 0) out.push({ code: 'overtime', kind: 'earning', minutes: f.ot_minutes, days: f.ot_days, amount_cents: P.overtimeCents({ payType: pay.pay_type, monthlyCents: pay.monthly_cents, hourlyCents: pay.hourly_cents, minutes: f.ot_minutes, multiplier: pr.ot_multiplier }) });
  if (pay.pay_type === 'monthly' && f.absent_days > 0) out.push({ code: 'absence', kind: 'deduction', days: f.absent_days, dates: f.absent_dates, amount_cents: Math.min(pay.monthly_cents, P.absenceCents(pay.monthly_cents, f.absent_days)) }); // 기본급까지만(Fable 게이트 보완)
  if (pay.pay_type === 'hourly' && f.paid_leave_planned_minutes > 0) out.push({ code: 'paid_leave', kind: 'earning', minutes: f.paid_leave_planned_minutes, days: f.paid_leave_days, amount_cents: P.hourlyBaseCents(f.paid_leave_planned_minutes, pay.hourly_cents) });
  return out.filter(s => !skip.has(s.code) && s.amount_cents > 0);
}

/** 이 달 법정 공제(센) — 이 달 줄의 statutory_* 항목이 있으면 그것, 없으면 급여 설정 기본값 */
function statutoryFor(ps, items) {
  const def = (ps && ps.statutory_defaults) || {};
  const out = {};
  for (const k of [...P.STAT_EE, ...P.STAT_ER]) {
    const it = items.find(i => (i.kind === 'statutory_ee' || i.kind === 'statutory_er') && i.code === k);
    out[k] = it ? (P.toCents(it.amount) || 0) : (P.toCents(def[k]) || 0);
  }
  return out;
}

/**
 * 사람의 잔액 흐름 — 이 매장 모든 달의 줄(마감 = 저장된 줄 돈, 열린 이 달 = 살아 있는 줄 돈, 열린 지난 달 = 0) + 가불·지급
 * → Map<month, {before, after, advances, payments, net}>
 */
async function balanceFlow(restaurantId, userId, openingCents, liveByMonth = {}) {
  const lines = await PayrollLine.findAll({
    where: { restaurant_id: restaurantId, user_id: userId },
    include: [{ model: PayrollMonth, as: 'payrollMonth', attributes: ['month', 'status'] }],
  });
  const lineIds = lines.map(l => l.id);
  const items = lineIds.length ? await PayrollItem.findAll({ where: { payroll_line_id: lineIds, kind: ['advance', 'payment'], voided_at: null }, attributes: ['payroll_line_id', 'kind', 'amount'] }) : [];
  const months = new Map();
  for (const l of lines) {
    const m = l.payrollMonth?.month; if (!m) continue;
    const fin = l.payrollMonth.status === 'finalized' && l.net_amount != null;
    const its = items.filter(i => i.payroll_line_id === l.id);
    months.set(m, {
      month: m, finalized: fin,
      net: fin ? P.toCents(l.net_amount) : (liveByMonth[m] ?? 0),
      advances: its.filter(i => i.kind === 'advance').reduce((s, i) => s + P.toCents(i.amount), 0),
      payments: its.filter(i => i.kind === 'payment').reduce((s, i) => s + P.toCents(i.amount), 0),
    });
  }
  for (const [m, v] of Object.entries(liveByMonth)) if (!months.has(m)) months.set(m, { month: m, finalized: false, net: v, advances: 0, payments: 0 });
  const sorted = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  const run = P.runningBalance(openingCents, sorted);
  const map = new Map();
  sorted.forEach((m, i) => map.set(m.month, { ...m, ...run[i] }));
  map.opening = openingCents;
  return map;
}

/** 그 달 이전의 잔액(지금 달 행이 없을 때) */
function balanceBefore(flow, month) {
  let before = flow.opening || 0;
  for (const [m, v] of flow) if (m < month) before = v.after;
  return before;
}

const money = (c) => P.fromCents(c);

/**
 * 한 달 급여 표 (§3 · GET /months/:month 의 본체).
 * opts.userId = 한 사람만(자세히 보기) · opts.withDays = 날짜 목록 포함
 */
async function buildMonth(restaurantId, month, opts = {}) {
  const store = await loadStore(restaurantId);
  if (!store) return null;
  const pr = store.settings.payroll;
  const { from, to, days: monthDays } = monthDates(month);
  const today = localDate(new Date(), store.tz);
  const monthEnded = today > to;
  const row = await PayrollMonth.findOne({ where: { restaurant_id: restaurantId, month } });
  const finalized = row?.status === 'finalized';

  // 사람 — 마감한 달은 저장된 줄, 열린 달은 급여 설정이 켜진 이 매장 직원
  //   열린 달 = 활성 직원 + (비활성·퇴사지만 그 달에 흔적이 있는 직원) — 달 중간에 그만둔 사람의 근무가 사라지지 않게
  //   (2026-12-20 fable-design-20261220-staff-remove §2-4). «급여 설정 안 됨» 알림은 활성 직원만.
  const allStaffUsers = await User.findAll({ where: { restaurant_id: restaurantId, role: STAFF_ROLES }, attributes: ['id', 'full_name', 'username', 'role', 'position', 'is_active', 'removed_at', 'restaurant_id', 'bank_name', 'bank_account_number', 'bank_account_holder'] });
  const staffUsers = allStaffUsers.filter(isActiveUser);
  const settings = await StaffPaySetting.findAll({ where: { restaurant_id: restaurantId } });
  const psByUser = new Map(settings.map(s => [s.user_id, s]));
  const lines = row ? await PayrollLine.findAll({ where: { payroll_month_id: row.id } }) : [];
  const lineByUser = new Map(lines.map(l => [l.user_id, l]));
  let people;
  if (finalized) {
    const ids = lines.filter(l => l.snapshot).map(l => l.user_id);
    const us = ids.length ? await User.findAll({ where: { id: ids }, attributes: ['id', 'full_name', 'username', 'role', 'position', 'is_active', 'restaurant_id', 'bank_name', 'bank_account_number', 'bank_account_holder'] }) : [];
    people = us;
  } else {
    const onPay = (u) => { const ps = psByUser.get(u.id); return ps && ps.is_active !== false && Number(ps.restaurant_id) === Number(restaurantId); };
    people = staffUsers.filter(onPay);
    const gone = allStaffUsers.filter(u => !isActiveUser(u) && onPay(u));
    if (gone.length) {
      const goneIds = gone.map(u => u.id);
      const recIds = new Set((await AttendanceRecord.findAll({
        where: { restaurant_id: restaurantId, user_id: goneIds, work_date: { [Op.between]: [from, to] } }, attributes: ['user_id'],
      })).map(r => r.user_id));
      const goneLines = lines.filter(l => goneIds.includes(l.user_id));
      const itemLineIds = new Set(goneLines.length ? (await PayrollItem.findAll({
        where: { payroll_line_id: goneLines.map(l => l.id), voided_at: null }, attributes: ['payroll_line_id'],
      })).map(i => i.payroll_line_id) : []);
      for (const u of gone) {
        let keep = recIds.has(u.id) || goneLines.some(l => l.user_id === u.id && itemLineIds.has(l.id));
        if (!keep) {
          const flow = await balanceFlow(restaurantId, u.id, P.toCents(psByUser.get(u.id)?.opening_balance) || 0);
          keep = balanceBefore(flow, month) !== 0;
        }
        if (keep) people.push(u);
      }
    }
  }
  if (opts.userId) people = people.filter(u => u.id === Number(opts.userId));
  const notOnPayroll = finalized ? [] : staffUsers.filter(u => !people.some(p => p.id === u.id) && !(opts.userId)).map(u => ({ id: u.id, name: u.full_name || u.username, role: u.role }));

  const ids = people.map(u => u.id);
  const items = ids.length && lines.length ? await PayrollItem.findAll({ where: { payroll_line_id: lines.map(l => l.id), voided_at: null }, order: [['id', 'ASC']] }) : [];
  const factsMap = await loadFacts(restaurantId, ids, month, store);
  const systemShop = await shopSalesCents(restaurantId, month, store.tz);
  // 마감한 달의 매출은 마감 때 줄 snapshot 에 얼린 값(그 뒤 주문·채널 설정이 바뀌어도 그대로)
  const frozen = finalized ? (lines.find(l => l.snapshot && l.snapshot.sales)?.snapshot.sales || null) : null;
  const sales = frozen || salesView(row?.sales, pr.sales_channels, systemShop);

  const pending = ids.length ? await LeaveRequest.findAll({
    where: { restaurant_id: restaurantId, user_id: ids, status: 'pending', start_date: { [Op.lte]: to }, end_date: { [Op.gte]: from } },
    attributes: ['id', 'user_id', 'start_date', 'end_date'],
  }) : [];

  // 출퇴근 고치기 요청 대기(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §2-4) — 확인할 것만, 계산·지문 무변경
  const pendingFix = ids.length && !finalized ? await AttendanceCorrectionRequest.findAll({
    where: { restaurant_id: restaurantId, user_id: ids, status: 'pending', work_date: { [Op.between]: [from, to] } },
    attributes: ['id', 'user_id'],
  }) : [];
  const longMin = require('./attendanceCorrection').flagHoursOf(store) * 60;

  const issues = [];
  const out = [];
  for (const u of people) {
    const ps = psByUser.get(u.id);
    const line = lineByUser.get(u.id) || null;
    const its = items.filter(i => line && i.payroll_line_id === line.id);
    const f = factsMap.get(u.id);
    const name = u.full_name || u.username;
    let calc; let pay; let statutory; let suggestions = []; let manual;
    if (finalized && line?.snapshot) {
      const s = line.snapshot;
      calc = s.calc; pay = s.pay; statutory = s.statutory; manual = s.items || [];
    } else {
      pay = payOf(ps);
      statutory = statutoryFor(ps, its);
      manual = its.filter(i => i.kind === 'earning' || i.kind === 'deduction').map(i => ({ id: i.id, kind: i.kind, code: i.code, label: i.label, amount_cents: P.toCents(i.amount), source: i.source, note: i.note }));
      calc = P.computeLine({
        pay, facts: f, salesTotalCents: sales.total_cents, items: manual, statutory,
        opts: { unpaid_leave_auto: pr.unpaid_leave_auto, divisor: pr.unpaid_day_divisor === 'month_days' ? monthDays : 26 },
      });
      suggestions = suggestionsFor(pay, f, its, line?.dismissed_suggestions, pr);
    }
    const paysIts = its.filter(i => i.kind === 'advance' || i.kind === 'payment');
    const flow = await balanceFlow(restaurantId, u.id, P.toCents(ps?.opening_balance) || 0, finalized ? {} : { [month]: calc.net });
    const fm = flow.get(month);
    const advances = paysIts.filter(i => i.kind === 'advance').reduce((s, i) => s + P.toCents(i.amount), 0);
    const payments = paysIts.filter(i => i.kind === 'payment').reduce((s, i) => s + P.toCents(i.amount), 0);
    const before = fm ? fm.before : balanceBefore(flow, month);
    const after = fm ? fm.after : before + calc.net - advances - payments;
    const changed = finalized && line?.snapshot ? line.snapshot.fingerprint !== factsFingerprint(f) : false;

    // 확인할 것(§3-2)
    if (!finalized) {
      if (f.open_count) issues.push({ level: 'red', code: 'OPEN_RECORDS', user_id: u.id, name, count: f.open_count, dates: f.open_dates });
      const pl = pending.filter(p => p.user_id === u.id);
      if (pl.length) issues.push({ level: 'red', code: 'PENDING_LEAVE', user_id: u.id, name, count: pl.length });
      const pf = pendingFix.filter(p => p.user_id === u.id);
      if (pf.length) issues.push({ level: 'red', code: 'PENDING_CORRECTIONS', user_id: u.id, name, count: pf.length });
      // 닫혔는데 기준 시간보다 긴 기록(고친 것 제외) — 퇴근을 늦게 찍었거나 다음 날 찍은 것일 수 있음. 막지는 않는다.
      const longDates = (f.days || []).filter(d => d.records.some(r => r.clock_out_at && !r.corrected && P.minutesBetween(r.clock_in_at, r.clock_out_at) > longMin)).map(d => d.date);
      if (longDates.length) issues.push({ level: 'yellow', code: 'LONG_RECORDS', user_id: u.id, name, count: longDates.length, dates: longDates });
      if (calc.blockers.includes('NEGATIVE_NET')) issues.push({ level: 'red', code: 'NEGATIVE_NET', user_id: u.id, name });
      if (f.absent_days) issues.push({ level: 'yellow', code: 'ABSENT_DAYS', user_id: u.id, name, count: f.absent_days, dates: f.absent_dates });
      if (line?.staff_confirm === 'issue') issues.push({ level: 'yellow', code: 'STAFF_SAYS_WRONG', user_id: u.id, name, note: line.staff_confirm_note });
      if (suggestions.length) issues.push({ level: 'yellow', code: 'SUGGESTIONS', user_id: u.id, name, count: suggestions.length });
    }
    const view = {
      user_id: u.id, name, role: u.role, position: u.position || null,
      pay_type: pay.pay_type, monthly_amount: money(pay.monthly_cents), hourly_rate: money(pay.hourly_cents), incentive_pct: (pay.pct_milli || 0) / 1000,
      facts: opts.withDays ? (finalized && line?.snapshot ? line.snapshot.facts : f) : stripDays(finalized && line?.snapshot ? line.snapshot.facts : f),
      base: money(calc.base), incentive: money(calc.incentive), unpaid_leave: money(calc.unpaid_leave),
      adds: money(calc.adds), subs: money(calc.subs), adjustments: money(calc.adjustments),
      statutory_ee: money(calc.statutory_ee), statutory_er: money(calc.statutory_er),
      earnings_total: money(calc.earnings_total), deductions_total: money(calc.deductions_total), net: money(calc.net),
      blockers: finalized ? [] : calc.blockers,
      items: manual.map(i => ({ ...i, amount: money(i.amount_cents) })),
      statutory: Object.fromEntries(Object.entries(statutory).map(([k, v]) => [k, money(v)])),
      suggestions: suggestions.map(s => ({ ...s, amount: money(s.amount_cents) })),
      payments: paysIts.map(i => ({ id: i.id, kind: i.kind, amount: money(P.toCents(i.amount)), item_date: i.item_date, method: i.method, note: i.note, created_at: i.created_at })),
      advances_total: money(advances), payments_total: money(payments),
      balance_before: money(before), balance_after: money(after),
      pay_options: (() => { const o = P.paymentOptions({ net: calc.net, before, advances, payments }); return { full: money(o.full), settle: money(o.settle) }; })(),
      staff_confirm: line?.staff_confirm || null, staff_confirm_note: line?.staff_confirm_note || null,
      changed_after_finalize: changed,
      _fingerprint: finalized ? null : factsFingerprint(f),
      _calc: calc, _pay: pay, _statutory: statutory, _manual: manual, _facts: f,
    };
    out.push(view);
  }
  out.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const saleBlock = !finalized && out.some(p => p.blockers.includes('SALES_REQUIRED'));
  if (saleBlock) issues.unshift({ level: 'red', code: 'SALES_REQUIRED' });
  if (!finalized && notOnPayroll.length) issues.push({ level: 'yellow', code: 'NOT_ON_PAYROLL', count: notOnPayroll.length, people: notOnPayroll });
  const sum = (k) => out.reduce((s, p) => s + P.toCents(p[k] || 0), 0);
  return {
    month, from, to, status: finalized ? 'finalized' : 'open', month_ended: monthEnded,
    issue_date: row?.issue_date || null, finalized_at: row?.finalized_at || null,
    reopen_log: row?.reopen_log || [],
    sales: { rows: sales.rows.map(r => ({ ...r, amount: money(r.amount_cents) })), total: money(sales.total_cents), system_shop: money(systemShop) },
    people: out, not_on_payroll: notOnPayroll,
    issues, red_count: issues.filter(i => i.level === 'red').length, yellow_count: issues.filter(i => i.level === 'yellow').length,
    changed_after_finalize: out.filter(p => p.changed_after_finalize).map(p => ({ user_id: p.user_id, name: p.name })),
    totals: {
      net: money(sum('net')), paid: money(sum('payments_total') + sum('advances_total')),
      monthly_count: out.filter(p => p.pay_type === 'monthly').length, hourly_count: out.filter(p => p.pay_type === 'hourly').length,
    },
    settings: pr, time_zone: store.tz, _row: row, _salesRaw: sales,
  };
}

function stripDays(f) { if (!f) return f; const { days, ...rest } = f; return rest; }

/** 응답에서 내부 칸(_로 시작) 빼기 */
function publicMonth(m) {
  if (!m) return m;
  const { _row, _salesRaw, ...rest } = m;
  rest.people = rest.people.map(p => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('_'))));
  return rest;
}

module.exports = {
  isMonth, monthDates, prevMonth, addMonths, shopSalesCents, salesView, payOf, loadFacts, factsFingerprint,
  suggestionsFor, statutoryFor, balanceFlow, buildMonth, publicMonth, stripDays,
};

/** 그 날짜의 달이 급여 마감됐나 — 기록 고치기 창 안내용(§3-3 · 고치기는 막지 않음) */
async function isMonthFinalized(restaurantId, workDate) {
  if (!workDate) return false;
  const row = await PayrollMonth.findOne({ where: { restaurant_id: restaurantId, month: String(workDate).slice(0, 7), status: 'finalized' }, attributes: ['id'] });
  return !!row;
}

/**
 * 출퇴근 누른 뒤 한 줄(§4-4 ③④) — 오늘·이번 달 근무 분(식사 빼기 규칙 같음) + 지난 날 퇴근 안 찍힌 기록. 금액 없음.
 */
async function clockSummary(restaurantId, userId, store) {
  const today = localDate(new Date(), store.tz);
  const month = today.slice(0, 7);
  const recs = await AttendanceRecord.findAll({
    where: { restaurant_id: restaurantId, user_id: userId, work_date: { [Op.between]: [`${month}-01`, today] } },
    attributes: ['work_date', 'clock_in_at', 'clock_out_at'],
  });
  const pr = store.settings.payroll;
  const breaks = store.settings.meal_breaks || [];
  const byDate = new Map();
  for (const r of recs) { if (!byDate.has(r.work_date)) byDate.set(r.work_date, []); byDate.get(r.work_date).push(r); }
  let monthMin = 0; let todayMin = 0;
  for (const [d, list] of byDate) {
    const w = P.dayWorkMinutes(list.map(r => ({ clock_in_at: r.clock_in_at, clock_out_at: r.clock_out_at })), { tz: store.tz, breaks, unpaidMeal: pr.unpaid_meal_breaks });
    monthMin += w.net; if (d === today) todayMin = w.net;
  }
  const stale = await AttendanceRecord.findOne({ where: { user_id: userId, clock_out_at: null, work_date: { [Op.lt]: today } }, attributes: ['work_date'] });
  return { today_minutes: todayMin, month_minutes: monthMin, open_issue_date: stale ? stale.work_date : null };
}

module.exports.isMonthFinalized = isMonthFinalized;
module.exports.clockSummary = clockSummary;
