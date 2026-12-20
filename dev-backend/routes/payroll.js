/**
 * routes/payroll.js — 급여 관리(관리자) /api/restaurants/:restaurantId/payroll/...
 *
 * 설계: .claude/fable-design-20261205-payroll.md (Fable 설계 2026-12-05) §3·§6.
 * 가드: payrollAdmin = 로그인 + 매장 접근 + staff_attendance 모듈 + RA/System Admin + 매장 «Payroll 관리자» 목록.
 * 돈 계산은 utils/payrollCalc · 한 달 표는 utils/payrollFacts.buildMonth 한 곳. 이 파일은 저장·검사만.
 * 마감한 달: 계산 항목(더하기·빼기·법정 공제)은 잠김(409 MONTH_FINALIZED) · 가불·지급은 언제나 기록.
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const { sequelize } = require('../config/database');
const { User, StaffPaySetting, PayrollMonth, PayrollLine, PayrollItem } = require('../models');
const { payrollAdmin, storeStaffUser, ensureMonth, ensureLine, mask, rid, fail, serverError, loadStore, isActiveUser } = require('./payroll-shared');
const { STAFF_ROLES } = require('./attendance-shared');
const F = require('../utils/payrollFacts');
const P = require('../utils/payrollCalc');
const { cleanPayroll } = require('../utils/payrollSettings');
const { readSettings } = require('../utils/attendanceNetwork');

const LOCKED_KINDS = ['earning', 'deduction', 'statutory_ee', 'statutory_er'];
const ALL_KINDS = [...LOCKED_KINDS, 'advance', 'payment'];
const EARN_CODES = ['overtime', 'bonus', 'allowance', 'paid_leave', 'other'];
const DED_CODES = ['absence', 'other', 'late'];
const STAT_EE = P.STAT_EE; const STAT_ER = P.STAT_ER;

const badMonth = (res) => fail(res, 400, 'VALIDATION_ERROR', 'month must be YYYY-MM');
const money2 = (v) => { const c = P.toCents(v); return c == null ? null : c; };

// ───────────────────────── 매장 급여 설정 ─────────────────────────

router.get('/settings', ...payrollAdmin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const admins = await User.findAll({ where: { restaurant_id: rid(req), role: 'Restaurant Admin' }, attributes: ['id', 'full_name', 'username', 'is_active'] });
    return res.json({ success: true, data: { ...store.settings.payroll, time_zone: store.tz, admins: admins.filter(isActiveUser).map(a => ({ id: a.id, name: a.full_name || a.username })) } });
  } catch (e) { return serverError(res, e, 'payroll settings get'); }
});

/** attendance.payroll 칸만 바꿔 통째 저장(행 잠금 · 다른 칸 바이트 그대로 — 출퇴근 설정 저장과 같은 방식) */
router.put('/settings', ...payrollAdmin, async (req, res) => {
  try {
    const saved = await sequelize.transaction(async (transaction) => {
      const [[row]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id FOR UPDATE', { replacements: { id: rid(req) }, transaction });
      if (!row) return { notFound: true };
      let os = {};
      if (row.operation_settings) { try { os = JSON.parse(row.operation_settings) || {}; } catch { throw new Error('operation_settings parse error — refusing to overwrite'); } }
      const att = os.attendance && typeof os.attendance === 'object' ? os.attendance : {};
      const c = cleanPayroll(req.body || {}, att.payroll);
      if (c.error) return { error: c.error };
      // 자기를 뺀 목록으로 저장하면 자기가 잠긴다 — 저장하는 사람(System Admin 제외)은 목록이 비지 않았다면 그 안에 있어야 함
      if (c.value.admin_user_ids.length && req.user.role !== 'System Admin' && !c.value.admin_user_ids.includes(Number(req.user.id))) {
        return { error: { code: 'SELF_LOCKOUT', message: 'Keep yourself in the payroll admin list' } };
      }
      os.attendance = { ...att, payroll: c.value };
      await sequelize.query('UPDATE restaurants SET operation_settings = :v WHERE id = :id', { replacements: { v: JSON.stringify(os), id: rid(req) }, transaction });
      return { value: readSettings(os).payroll };
    });
    if (saved.notFound) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    if (saved.error) return fail(res, 400, saved.error.code, saved.error.message);
    return res.json({ success: true, data: saved.value });
  } catch (e) { return serverError(res, e, 'payroll settings put'); }
});

// ───────────────────────── 직원 급여 설정 ─────────────────────────

function payView(u, ps, full) {
  const j = ps ? ps.toJSON() : null;
  return {
    user_id: u.id, name: u.full_name || u.username, role: u.role, position: u.position || null, is_active_user: isActiveUser(u),
    on_payroll: !!(j && j.is_active),
    pay_type: j?.pay_type || null, monthly_amount: j ? Number(j.monthly_amount || 0) : null, hourly_rate: j ? Number(j.hourly_rate || 0) : null,
    incentive_pct: j ? Number(j.incentive_pct || 0) : 0, opening_balance: j ? Number(j.opening_balance || 0) : 0,
    statutory_defaults: j?.statutory_defaults || {},
    id_number: full ? (j?.id_number || null) : mask(j?.id_number), epf_number: full ? (j?.epf_number || null) : mask(j?.epf_number), tax_number: full ? (j?.tax_number || null) : mask(j?.tax_number),
    bank_name: u.bank_name || null, bank_account_holder: u.bank_account_holder || null,
    bank_account_number: full ? (u.bank_account_number || null) : mask(u.bank_account_number),
  };
}

const USER_ATTRS = ['id', 'full_name', 'username', 'role', 'position', 'is_active', 'removed_at', 'bank_name', 'bank_account_number', 'bank_account_holder'];

/** 마감 안 한 지난 달(설정을 바꾸면 그 달 미리보기도 바뀜 — §3-3 안내용) */
async function unfinalizedPast(restaurantId, tz) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const cur = today.slice(0, 7);
  const rows = await PayrollMonth.findAll({ where: { restaurant_id: restaurantId, status: 'open' }, attributes: ['month'] });
  const list = rows.map(r => r.month).filter(m => m < cur);
  const prev = F.prevMonth(cur);
  if (!list.includes(prev)) {
    const fin = await PayrollMonth.findOne({ where: { restaurant_id: restaurantId, month: prev, status: 'finalized' } });
    const any = await StaffPaySetting.count({ where: { restaurant_id: restaurantId, is_active: true } });
    if (!fin && any) list.push(prev);
  }
  return [...new Set(list)].sort();
}

router.get('/staff', ...payrollAdmin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const users = await User.findAll({ where: { restaurant_id: rid(req), role: STAFF_ROLES }, attributes: USER_ATTRS, order: [['full_name', 'ASC']] });
    const ps = await StaffPaySetting.findAll({ where: { restaurant_id: rid(req) } });
    const m = new Map(ps.map(p => [p.user_id, p]));
    // 퇴사 처리된 직원은 급여 설정 목록에서 뺀다(잠시 비활성 + 설정 있음은 그대로 · 2026-12-20 staff-remove §2-4)
    const list = users.filter(u => !u.removed_at && (isActiveUser(u) || m.has(u.id))).map(u => payView(u, m.get(u.id), false));
    return res.json({ success: true, data: { staff: list, unfinalized_past_months: await unfinalizedPast(rid(req), store.tz) } });
  } catch (e) { return serverError(res, e, 'payroll staff'); }
});

router.get('/staff/:userId', ...payrollAdmin, async (req, res) => {
  try {
    const u = await storeStaffUser(rid(req), req.params.userId);
    if (!u) return fail(res, 404, 'NOT_FOUND', 'Staff not found');
    const ps = await StaffPaySetting.findByPk(u.id);
    return res.json({ success: true, data: payView(u, ps && Number(ps.restaurant_id) === rid(req) ? ps : null, true) });
  } catch (e) { return serverError(res, e, 'payroll staff one'); }
});

router.put('/staff/:userId', ...payrollAdmin, async (req, res) => {
  try {
    const u = await storeStaffUser(rid(req), req.params.userId);
    if (!u) return fail(res, 404, 'NOT_FOUND', 'Staff not found');
    const b = req.body || {};
    const existing = await StaffPaySetting.findByPk(u.id);
    if (existing && Number(existing.restaurant_id) !== rid(req)) return fail(res, 409, 'OTHER_STORE', 'This person has pay settings in another store');
    const data = {};
    if ('pay_type' in b) {
      if (!['monthly', 'hourly'].includes(b.pay_type)) return fail(res, 400, 'VALIDATION_ERROR', 'pay_type must be monthly or hourly');
      data.pay_type = b.pay_type;
    }
    for (const k of ['monthly_amount', 'hourly_rate']) if (k in b) {
      const c = b[k] === null || b[k] === '' ? null : money2(b[k]);
      if (c !== null && (c < 0 || c > 100000000)) return fail(res, 400, 'VALIDATION_ERROR', `${k} must be 0 or more`);
      if (b[k] !== null && b[k] !== '' && c === null) return fail(res, 400, 'VALIDATION_ERROR', `${k} must be a number`);
      data[k] = c == null ? null : P.fromCents(c);
    }
    if ('incentive_pct' in b) {
      const p = P.toPctMilli(b.incentive_pct === '' || b.incentive_pct == null ? 0 : b.incentive_pct);
      if (p == null || p > 100000) return fail(res, 400, 'VALIDATION_ERROR', 'incentive_pct must be 0–100');
      data.incentive_pct = p / 1000;
    }
    if ('opening_balance' in b) {
      const c = money2(b.opening_balance === '' || b.opening_balance == null ? 0 : b.opening_balance);
      if (c == null) return fail(res, 400, 'VALIDATION_ERROR', 'opening_balance must be a number');
      data.opening_balance = P.fromCents(c);
    }
    if ('statutory_defaults' in b) {
      const s = b.statutory_defaults || {};
      const out = {};
      for (const k of [...STAT_EE, ...STAT_ER]) {
        if (s[k] === undefined || s[k] === null || s[k] === '') continue;
        const c = money2(s[k]);
        if (c == null || c < 0) return fail(res, 400, 'VALIDATION_ERROR', `${k} must be 0 or more`);
        out[k] = P.fromCents(c);
      }
      data.statutory_defaults = out;
    }
    for (const k of ['id_number', 'epf_number', 'tax_number']) if (k in b) data[k] = b[k] ? String(b[k]).trim().slice(0, 40) : null;
    if ('is_active' in b) data.is_active = !!b.is_active;
    const pt = data.pay_type || existing?.pay_type || 'monthly';
    const monthly = 'monthly_amount' in data ? data.monthly_amount : existing?.monthly_amount;
    const hourly = 'hourly_rate' in data ? data.hourly_rate : existing?.hourly_rate;
    if (pt === 'monthly' && !(Number(monthly) > 0) && (data.is_active ?? existing?.is_active ?? true)) return fail(res, 400, 'AMOUNT_REQUIRED', 'Enter the monthly salary');
    if (pt === 'hourly' && !(Number(hourly) > 0) && (data.is_active ?? existing?.is_active ?? true)) return fail(res, 400, 'AMOUNT_REQUIRED', 'Enter the hourly rate');

    const userPatch = {};
    for (const k of ['bank_name', 'bank_account_number', 'bank_account_holder', 'position']) if (k in b) userPatch[k] = b[k] ? String(b[k]).trim().slice(0, k === 'position' ? 100 : 255) : null;

    await sequelize.transaction(async (transaction) => {
      if (existing) await existing.update({ ...data, updated_by: req.user.id }, { transaction });
      else await StaffPaySetting.create({ user_id: u.id, restaurant_id: rid(req), pay_type: pt, ...data, updated_by: req.user.id }, { transaction });
      if (Object.keys(userPatch).length) await User.update(userPatch, { where: { id: u.id }, transaction });
    });
    const fresh = await User.findByPk(u.id, { attributes: USER_ATTRS });
    const store = await loadStore(rid(req));
    return res.json({ success: true, data: { ...payView(fresh, await StaffPaySetting.findByPk(u.id), true), unfinalized_past_months: await unfinalizedPast(rid(req), store.tz) } });
  } catch (e) { return serverError(res, e, 'payroll staff put'); }
});

// ───────────────────────── 달 ─────────────────────────

router.get('/months', ...payrollAdmin, async (req, res) => {
  try {
    const rows = await PayrollMonth.findAll({ where: { restaurant_id: rid(req) }, order: [['month', 'DESC']], limit: 36 });
    const lines = rows.length ? await PayrollLine.findAll({ where: { payroll_month_id: rows.map(r => r.id) }, attributes: ['id', 'payroll_month_id', 'net_amount'] }) : [];
    const items = lines.length ? await PayrollItem.findAll({ where: { payroll_line_id: lines.map(l => l.id), kind: ['advance', 'payment'], voided_at: null }, attributes: ['payroll_line_id', 'amount'] }) : [];
    const data = rows.map(r => {
      const ls = lines.filter(l => l.payroll_month_id === r.id);
      const ids = new Set(ls.map(l => l.id));
      return {
        month: r.month, status: r.status, finalized_at: r.finalized_at, issue_date: r.issue_date,
        net_total: r.status === 'finalized' ? P.fromCents(ls.reduce((s, l) => s + (P.toCents(l.net_amount) || 0), 0)) : null,
        paid_total: P.fromCents(items.filter(i => ids.has(i.payroll_line_id)).reduce((s, i) => s + P.toCents(i.amount), 0)),
      };
    });
    return res.json({ success: true, data });
  } catch (e) { return serverError(res, e, 'payroll months'); }
});

router.get('/months/:month', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return badMonth(res);
  try {
    const m = await F.buildMonth(rid(req), req.params.month);
    if (!m) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    return res.json({ success: true, data: F.publicMonth(m) });
  } catch (e) { return serverError(res, e, 'payroll month'); }
});

router.get('/months/:month/lines/:userId', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return badMonth(res);
  try {
    const m = await F.buildMonth(rid(req), req.params.month, { userId: req.params.userId, withDays: true });
    if (!m) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    const p = F.publicMonth(m).people[0];
    if (!p) return fail(res, 404, 'NOT_ON_PAYROLL', 'This person is not on payroll for this month');
    return res.json({ success: true, data: { month: m.month, status: m.status, sales: F.publicMonth(m).sales, time_zone: m.time_zone, settings: m.settings, person: p } });
  } catch (e) { return serverError(res, e, 'payroll line'); }
});

/** 매출 저장 — shop: {source:'system'} 또는 {source:'manual', amount} · 채널: amount(null = 비움) */
router.put('/months/:month/sales', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return badMonth(res);
  try {
    const store = await loadStore(rid(req));
    const body = Array.isArray(req.body?.sales) ? req.body.sales : null;
    if (!body) return fail(res, 400, 'VALIDATION_ERROR', 'sales must be a list');
    const out = [];
    const shop = body.find(s => s.key === 'shop');
    if (shop && shop.source === 'manual') {
      const c = money2(shop.amount);
      if (c == null || c < 0) return fail(res, 400, 'VALIDATION_ERROR', 'Shop sales must be 0 or more');
      out.push({ key: 'shop', source: 'manual', amount: P.fromCents(c) });
    } else out.push({ key: 'shop', source: 'system', amount: null });
    store.settings.payroll.sales_channels.forEach((label, i) => {
      const key = `ch${i + 1}`;
      const s = body.find(x => x.key === key);
      const raw = s ? s.amount : null;
      const c = raw === null || raw === undefined || raw === '' ? null : money2(raw);
      if (raw !== null && raw !== undefined && raw !== '' && (c == null || c < 0)) throw Object.assign(new Error('bad'), { code: 'BAD_AMOUNT', label });
      out.push({ key, label, amount: c == null ? null : P.fromCents(c) });
    });
    const result = await sequelize.transaction(async (transaction) => {
      const row = await ensureMonth(rid(req), req.params.month, transaction);
      const locked = await PayrollMonth.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (locked.status === 'finalized') return 'FINALIZED';
      await locked.update({ sales: out }, { transaction });
      return 'OK';
    });
    if (result === 'FINALIZED') return fail(res, 409, 'MONTH_FINALIZED', 'This month is finalized — reopen to change');
    const m = await F.buildMonth(rid(req), req.params.month);
    return res.json({ success: true, data: F.publicMonth(m).sales });
  } catch (e) {
    if (e.code === 'BAD_AMOUNT') return fail(res, 400, 'VALIDATION_ERROR', `${e.label} must be 0 or more`);
    return serverError(res, e, 'payroll sales');
  }
});

// ───────────────────────── 항목·가불·지급 ─────────────────────────

/** 이 사람이 이 달 급여 대상인가(급여 설정이 이 매장) */
async function payrollPerson(restaurantId, userId) {
  const u = await storeStaffUser(restaurantId, userId);
  if (!u) return null;
  const ps = await StaffPaySetting.findByPk(u.id);
  if (!ps || Number(ps.restaurant_id) !== restaurantId) return null;
  return { u, ps };
}

router.post('/months/:month/lines/:userId/items', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return badMonth(res);
  try {
    const who = await payrollPerson(rid(req), req.params.userId);
    if (!who) return fail(res, 404, 'NOT_ON_PAYROLL', 'Set up pay for this person first');
    const b = req.body || {};
    if (!ALL_KINDS.includes(b.kind)) return fail(res, 400, 'VALIDATION_ERROR', 'Unknown kind');
    const cents = money2(b.amount);
    const isStat = b.kind === 'statutory_ee' || b.kind === 'statutory_er';
    if (cents == null || cents < 0 || (!isStat && cents === 0) || cents > 100000000) return fail(res, 400, 'VALIDATION_ERROR', 'Amount must be more than 0');
    let code = b.code ? String(b.code) : null;
    if (b.kind === 'earning' && !EARN_CODES.includes(code)) code = 'other';
    if (b.kind === 'deduction' && !DED_CODES.includes(code)) code = 'other';
    if (b.kind === 'statutory_ee' && !STAT_EE.includes(code)) return fail(res, 400, 'VALIDATION_ERROR', 'Unknown statutory code');
    if (b.kind === 'statutory_er' && !STAT_ER.includes(code)) return fail(res, 400, 'VALIDATION_ERROR', 'Unknown statutory code');
    if ((b.kind === 'earning' || b.kind === 'deduction') && !String(b.label || '').trim() && code === 'other') return fail(res, 400, 'VALIDATION_ERROR', 'Give the line a name');
    if (b.item_date && !/^\d{4}-\d{2}-\d{2}$/.test(b.item_date)) return fail(res, 400, 'VALIDATION_ERROR', 'item_date must be YYYY-MM-DD');
    const method = ['cash', 'bank'].includes(b.method) ? b.method : null;

    const created = await sequelize.transaction(async (transaction) => {
      const row = await ensureMonth(rid(req), req.params.month, transaction);
      const locked = await PayrollMonth.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (locked.status === 'finalized' && LOCKED_KINDS.includes(b.kind)) return { finalized: true };
      // 마감한 달에 그 달 급여에 없던 사람 — 화면에 안 보이는 돈이 잔액에만 들어가지 않게(Fable 게이트 보완)
      if (locked.status === 'finalized') {
        const ex = await PayrollLine.findOne({ where: { payroll_month_id: locked.id, user_id: who.u.id }, transaction });
        if (!ex || !ex.snapshot) return { notInMonth: true };
      }
      const line = await ensureLine(locked, who.u.id, transaction);
      if (isStat) {
        // 법정 공제는 코드마다 한 줄 — 있으면 금액만 바꾼다
        const ex = await PayrollItem.findOne({ where: { payroll_line_id: line.id, kind: b.kind, code, voided_at: null }, transaction });
        if (ex) { await ex.update({ amount: P.fromCents(cents) }, { transaction }); return { item: ex }; }
      }
      const item = await PayrollItem.create({
        payroll_line_id: line.id, restaurant_id: rid(req), user_id: who.u.id, kind: b.kind, code,
        label: b.label ? String(b.label).trim().slice(0, 80) : null, amount: P.fromCents(cents),
        item_date: b.item_date || null, method, note: b.note ? String(b.note).slice(0, 300) : null,
        source: b.source === 'suggestion' ? 'suggestion' : 'manual', created_by: req.user.id,
      }, { transaction });
      return { item };
    });
    if (created.finalized) return fail(res, 409, 'MONTH_FINALIZED', 'This month is finalized — reopen to change');
    if (created.notInMonth) return fail(res, 409, 'NOT_IN_MONTH', 'This person is not in this finalized month — reopen it or record in another month');
    return res.status(201).json({ success: true, data: created.item });
  } catch (e) { return serverError(res, e, 'payroll item add'); }
});

/** 항목 하나 — 이 매장 것만(IDOR) + 그 달 상태 */
async function loadItem(restaurantId, id, transaction) {
  const item = await PayrollItem.findOne({ where: { id: Number(id), restaurant_id: restaurantId }, transaction });
  if (!item) return null;
  const line = await PayrollLine.findByPk(item.payroll_line_id, { transaction });
  const month = line ? await PayrollMonth.findByPk(line.payroll_month_id, { transaction, lock: transaction ? transaction.LOCK.UPDATE : undefined }) : null;
  return { item, line, month };
}

router.patch('/items/:id', ...payrollAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const r = await sequelize.transaction(async (transaction) => {
      const x = await loadItem(rid(req), req.params.id, transaction);
      if (!x || x.item.voided_at) return { notFound: true };
      if (x.month?.status === 'finalized' && LOCKED_KINDS.includes(x.item.kind)) return { finalized: true };
      const patch = {};
      // 가불·지급은 금액·날짜를 고치지 않는다 — 취소(사유) 후 다시 기록해 흔적을 남긴다(설계 §3-4 · Fable 게이트 ①)
      const isMoneyMove = x.item.kind === 'advance' || x.item.kind === 'payment';
      if (isMoneyMove && ('amount' in b || 'item_date' in b)) return { moneyMove: true };
      if ('item_date' in b && b.item_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.item_date))) return { bad: 'item_date must be YYYY-MM-DD' };
      if ('amount' in b) {
        const c = money2(b.amount);
        const isStat = x.item.kind.startsWith('statutory');
        if (c == null || c < 0 || (!isStat && c === 0)) return { bad: 'Amount must be more than 0' };
        patch.amount = P.fromCents(c);
      }
      if ('label' in b) patch.label = b.label ? String(b.label).trim().slice(0, 80) : null;
      if ('note' in b) patch.note = b.note ? String(b.note).slice(0, 300) : null;
      if ('item_date' in b) patch.item_date = b.item_date || null;
      if ('method' in b) patch.method = ['cash', 'bank'].includes(b.method) ? b.method : null;
      await x.item.update(patch, { transaction });
      return { item: x.item };
    });
    if (r.notFound) return fail(res, 404, 'NOT_FOUND', 'Item not found');
    if (r.moneyMove) return fail(res, 409, 'CANCEL_AND_RECORD', 'Cancel this payment with a reason and record it again');
    if (r.finalized) return fail(res, 409, 'MONTH_FINALIZED', 'This month is finalized — reopen to change');
    if (r.bad) return fail(res, 400, 'VALIDATION_ERROR', r.bad);
    return res.json({ success: true, data: r.item });
  } catch (e) { return serverError(res, e, 'payroll item patch'); }
});

router.post('/items/:id/void', ...payrollAdmin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    const r = await sequelize.transaction(async (transaction) => {
      const x = await loadItem(rid(req), req.params.id, transaction);
      if (!x || x.item.voided_at) return { notFound: true };
      if (x.month?.status === 'finalized' && LOCKED_KINDS.includes(x.item.kind)) return { finalized: true };
      if ((x.item.kind === 'advance' || x.item.kind === 'payment') && !reason) return { needReason: true };
      await x.item.update({ voided_at: new Date(), voided_by: req.user.id, void_reason: reason.slice(0, 300) || null }, { transaction });
      return { ok: true };
    });
    if (r.notFound) return fail(res, 404, 'NOT_FOUND', 'Item not found');
    if (r.finalized) return fail(res, 409, 'MONTH_FINALIZED', 'This month is finalized — reopen to change');
    if (r.needReason) return fail(res, 400, 'REASON_REQUIRED', 'Say why this payment is cancelled');
    return res.json({ success: true, data: { voided: true } });
  } catch (e) { return serverError(res, e, 'payroll item void'); }
});

router.post('/months/:month/lines/:userId/suggestions/dismiss', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return badMonth(res);
  try {
    const code = String(req.body?.code || '');
    if (!['overtime', 'absence', 'paid_leave'].includes(code)) return fail(res, 400, 'VALIDATION_ERROR', 'Unknown suggestion');
    const who = await payrollPerson(rid(req), req.params.userId);
    if (!who) return fail(res, 404, 'NOT_ON_PAYROLL', 'Set up pay for this person first');
    const r = await sequelize.transaction(async (transaction) => {
      const row = await ensureMonth(rid(req), req.params.month, transaction);
      const locked = await PayrollMonth.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (locked.status === 'finalized') return 'FINALIZED';
      const line = await ensureLine(locked, who.u.id, transaction);
      const list = new Set(line.dismissed_suggestions || []);
      if (req.body?.undo) list.delete(code); else list.add(code);
      await line.update({ dismissed_suggestions: [...list] }, { transaction });
      return 'OK';
    });
    if (r === 'FINALIZED') return fail(res, 409, 'MONTH_FINALIZED', 'This month is finalized — reopen to change');
    return res.json({ success: true, data: { ok: true } });
  } catch (e) { return serverError(res, e, 'payroll dismiss'); }
});

// ───────────────────────── 마감·다시 열기 ─────────────────────────

router.post('/months/:month/finalize', ...payrollAdmin, async (req, res) => {
  const month = req.params.month;
  if (!F.isMonth(month)) return badMonth(res);
  try {
    const issueDate = req.body?.issue_date;
    if (issueDate && !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return fail(res, 400, 'VALIDATION_ERROR', 'issue_date must be YYYY-MM-DD');
    await ensureMonth(rid(req), month);
    const r = await sequelize.transaction(async (transaction) => {
      const row = await PayrollMonth.findOne({ where: { restaurant_id: rid(req), month }, transaction, lock: transaction.LOCK.UPDATE });
      if (row.status === 'finalized') return { code: 'ALREADY_FINALIZED' };
      // 서버가 다시 계산해서 판단한다(화면 숫자를 믿지 않음) — 잠금 뒤에 계산해야 동시 마감이 같은 숫자를 본다
      const m = await F.buildMonth(rid(req), month, { withDays: true });
      if (!m.month_ended) return { code: 'MONTH_NOT_ENDED' };
      if (!m.people.length) return { code: 'NO_PEOPLE' };
      const red = m.issues.filter(i => i.level === 'red');
      if (red.length) return { code: 'BLOCKED', red };
      const yellow = m.issues.filter(i => i.level === 'yellow');
      if (yellow.length && req.body?.ack !== true) return { code: 'ACK_REQUIRED', yellow };
      const ps = await StaffPaySetting.findAll({ where: { user_id: m.people.map(p => p.user_id) }, transaction });
      const psm = new Map(ps.map(p => [p.user_id, p]));
      const users = await User.findAll({ where: { id: m.people.map(p => p.user_id) }, attributes: USER_ATTRS, transaction });
      const um = new Map(users.map(u => [u.id, u]));
      const now = new Date();
      for (const p of m.people) {
        const line = await ensureLine(row, p.user_id, transaction);
        const s = psm.get(p.user_id); const u = um.get(p.user_id);
        await line.update({
          snapshot: {
            v: 1, calc: p._calc, pay: p._pay, statutory: p._statutory, items: p._manual, facts: p._facts, fingerprint: p._fingerprint,
            sales: m._salesRaw,
            person: { name: p.name, position: u?.position || null, id_number: s?.id_number || null, epf_number: s?.epf_number || null, tax_number: s?.tax_number || null, bank_name: u?.bank_name || null, bank_account_number: u?.bank_account_number || null, bank_account_holder: u?.bank_account_holder || null },
            settings: m.settings,
          },
          base_amount: P.fromCents(p._calc.base), incentive_amount: P.fromCents(p._calc.incentive),
          earnings_total: P.fromCents(p._calc.earnings_total), deductions_total: P.fromCents(p._calc.deductions_total),
          net_amount: P.fromCents(p._calc.net), finalized_at: now,
        }, { transaction });
      }
      await row.update({
        status: 'finalized', finalized_by: req.user.id, finalized_at: now,
        issue_date: issueDate || new Date().toLocaleDateString('en-CA', { timeZone: m.time_zone }),
        facts_fingerprint: require('crypto').createHash('sha256').update(m.people.map(p => p._fingerprint).join('|')).digest('hex'),
        warnings_ack: yellow.length ? yellow.map(y => ({ code: y.code, user_id: y.user_id || null })) : null,
      }, { transaction });
      return { code: 'OK' };
    });
    const codes = { ALREADY_FINALIZED: [409, 'This month is already finalized'], MONTH_NOT_ENDED: [409, 'The month has not ended yet'], NO_PEOPLE: [409, 'Nobody is on payroll this month'] };
    if (codes[r.code]) return fail(res, codes[r.code][0], r.code, codes[r.code][1]);
    if (r.code === 'BLOCKED') return res.status(409).json({ success: false, code: 'BLOCKED', message: 'Fix the red items first', issues: r.red });
    if (r.code === 'ACK_REQUIRED') return res.status(409).json({ success: false, code: 'ACK_REQUIRED', message: 'Confirm the yellow items', issues: r.yellow });
    const m = await F.buildMonth(rid(req), month);
    return res.json({ success: true, data: F.publicMonth(m) });
  } catch (e) { return serverError(res, e, 'payroll finalize'); }
});

router.post('/months/:month/reopen', ...payrollAdmin, async (req, res) => {
  const month = req.params.month;
  if (!F.isMonth(month)) return badMonth(res);
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return fail(res, 400, 'REASON_REQUIRED', 'Say why you are reopening this month');
  try {
    const r = await sequelize.transaction(async (transaction) => {
      const row = await PayrollMonth.findOne({ where: { restaurant_id: rid(req), month }, transaction, lock: transaction.LOCK.UPDATE });
      if (!row || row.status !== 'finalized') return 'NOT_FINALIZED';
      const lines = await PayrollLine.findAll({ where: { payroll_month_id: row.id }, transaction });
      // 지우기 전 값은 다시 열기 기록에 남긴다(누가·언제·왜·그때 줄 돈)
      const log = [...(row.reopen_log || []), { by: req.user.id, at: new Date().toISOString(), reason: reason.slice(0, 300), finalized_at: row.finalized_at, nets: lines.map(l => ({ user_id: l.user_id, net: Number(l.net_amount) })) }];
      for (const l of lines) await l.update({ snapshot: null, base_amount: null, incentive_amount: null, earnings_total: null, deductions_total: null, net_amount: null, finalized_at: null }, { transaction });
      await row.update({ status: 'open', reopened_by: req.user.id, reopened_at: new Date(), reopen_reason: reason.slice(0, 300), reopen_log: log, facts_fingerprint: null }, { transaction });
      console.log(`[payroll] month ${month} reopened (restaurant ${rid(req)}, by ${req.user.id}, lines ${lines.length})`);
      return 'OK';
    });
    if (r === 'NOT_FINALIZED') return fail(res, 409, 'NOT_FINALIZED', 'This month is not finalized');
    const m = await F.buildMonth(rid(req), month);
    return res.json({ success: true, data: F.publicMonth(m) });
  } catch (e) { return serverError(res, e, 'payroll reopen'); }
});

/** 탭 배지 — 지난 달(마감 전)이 있으면 그 달, 아니면 이번 달의 빨강 건수 */
router.get('/issues/count', ...payrollAdmin, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const any = await StaffPaySetting.count({ where: { restaurant_id: rid(req), is_active: true } });
    if (!any) return res.json({ success: true, data: { month: null, red: 0, yellow: 0, on_payroll: 0 } });
    const cur = new Date().toLocaleDateString('en-CA', { timeZone: store.tz }).slice(0, 7);
    const prev = F.prevMonth(cur);
    const prevRow = await PayrollMonth.findOne({ where: { restaurant_id: rid(req), month: prev } });
    const target = prevRow?.status === 'finalized' ? cur : prev;
    const m = await F.buildMonth(rid(req), target);
    return res.json({ success: true, data: { month: target, red: m.red_count, yellow: m.yellow_count, on_payroll: any, status: m.status } });
  } catch (e) { return serverError(res, e, 'payroll count'); }
});

module.exports = router;
