/**
 * routes/payroll-docs.js — 급여명세서 · 1년 표 · CSV (관리자) — 설계 .claude/fable-design-20261205-payroll.md §4-2·§4-3.
 * 명세서 자료 모양은 payslipView 한 곳 — 관리자(여러 명)·직원 본인(payroll-me)이 같은 함수를 쓴다.
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const { Restaurant, User, StaffPaySetting, PayrollMonth, PayrollLine } = require('../models');
const { payrollAdmin, storeStaffUser, companyOf, rid, fail, serverError, loadStore } = require('./payroll-shared');
const F = require('../utils/payrollFacts');
const P = require('../utils/payrollCalc');

const m2 = (c) => P.fromCents(c);

/**
 * 명세서 한 장 — buildMonth 의 사람 줄 + 회사 + 사람 정보(마감한 달은 그때 얼린 정보).
 * draft = 아직 마감 안 한 달(관리자 미리보기만)
 */
function payslipView(month, person, company, info, draft) {
  const s = person.statutory || {};
  return {
    month: month.month, issue_date: month.issue_date, draft, company,
    employee: {
      name: info.name || person.name, position: info.position || person.position || null,
      id_number: info.id_number || null, epf_number: info.epf_number || null, tax_number: info.tax_number || null,
      bank_name: info.bank_name || null, bank_account_number: info.bank_account_number || null, bank_account_holder: info.bank_account_holder || null,
    },
    pay_type: person.pay_type, monthly_amount: person.monthly_amount, hourly_rate: person.hourly_rate,
    worked_minutes: person.facts?.worked_minutes || 0,
    summary: {
      // 인센티브 0% 인 사람의 명세서에는 매장 매출을 싣지 않는다(Fable 게이트 ⑤)
      standard: person.base, sales: Number(person.incentive_pct) > 0 ? month.sales : null, total_sales: Number(person.incentive_pct) > 0 ? month.sales.total : null,
      incentive_pct: person.incentive_pct, incentive: person.incentive,
      salary: m2(P.toCents(person.base) + P.toCents(person.incentive)), adjustments: person.adjustments, total_salary: person.net,
      advance: person.advances_total, payment: person.payments_total, balance: person.balance_after,
    },
    earnings: [
      { key: 'basic', amount: person.base },
      ...(P.toCents(person.incentive) ? [{ key: 'incentive', amount: person.incentive }] : []),
      ...person.items.filter(i => i.kind === 'earning').map(i => ({ key: 'item', code: i.code, label: i.label, amount: i.amount })),
    ],
    deductions: [
      ...(P.toCents(person.unpaid_leave) ? [{ key: 'unpaid_leave', days: (person.facts?.unpaid_leave_half_days || 0) / 2, amount: person.unpaid_leave }] : []),
      ...person.items.filter(i => i.kind === 'deduction').map(i => ({ key: 'item', code: i.code, label: i.label, amount: i.amount })),
      { key: 'epf_ee', amount: s.epf_ee ?? 0 }, { key: 'socso_ee', amount: s.socso_ee ?? 0 }, { key: 'eis_ee', amount: s.eis_ee ?? 0 }, { key: 'pcb', amount: s.pcb ?? 0 },
    ],
    earnings_total: person.earnings_total, deductions_total: person.deductions_total, net: person.net,
    employer: [{ key: 'epf_er', amount: s.epf_er ?? 0 }, { key: 'socso_er', amount: s.socso_er ?? 0 }, { key: 'eis_er', amount: s.eis_er ?? 0 }, { key: 'hrdf', amount: s.hrdf ?? 0 }],
    payments: person.payments, balance_before: person.balance_before, balance_after: person.balance_after,
  };
}

/** 사람 정보 — 마감한 달은 얼린 snapshot.person, 아니면 지금 값 */
async function personInfo(monthRow, userId) {
  if (monthRow?.status === 'finalized') {
    const line = await PayrollLine.findOne({ where: { payroll_month_id: monthRow.id, user_id: userId } });
    if (line?.snapshot?.person) return line.snapshot.person;
  }
  const [u, ps] = await Promise.all([
    User.findByPk(userId, { attributes: ['full_name', 'username', 'position', 'bank_name', 'bank_account_number', 'bank_account_holder'] }),
    StaffPaySetting.findByPk(userId),
  ]);
  return {
    name: u?.full_name || u?.username, position: u?.position || null,
    id_number: ps?.id_number || null, epf_number: ps?.epf_number || null, tax_number: ps?.tax_number || null,
    bank_name: u?.bank_name || null, bank_account_number: u?.bank_account_number || null, bank_account_holder: u?.bank_account_holder || null,
  };
}

async function payslipsFor(restaurantId, month, userIds) {
  const m = await F.buildMonth(restaurantId, month);
  if (!m) return null;
  const pub = F.publicMonth(m);
  const company = companyOf(await Restaurant.findByPk(restaurantId));
  const people = userIds ? pub.people.filter(p => userIds.includes(p.user_id)) : pub.people;
  const out = [];
  for (const p of people) out.push(payslipView(pub, p, company, await personInfo(m._row, p.user_id), pub.status !== 'finalized'));
  return { month: pub.month, status: pub.status, time_zone: pub.time_zone, payslips: out };
}

router.get('/months/:month/payslips', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return fail(res, 400, 'VALIDATION_ERROR', 'month must be YYYY-MM');
  try {
    const ids = req.query.user ? String(req.query.user).split(',').map(Number).filter(Number.isInteger) : null;
    const d = await payslipsFor(rid(req), req.params.month, ids);
    if (!d) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    return res.json({ success: true, data: d });
  } catch (e) { return serverError(res, e, 'payroll payslips'); }
});

/**
 * 1년 표(파일 2쪽) — 한 사람 · to 까지 12달. 마감한 달만 숫자, 열린 달은 «open» 줄.
 */
async function yearRows(restaurantId, userId, to) {
  const ps = await StaffPaySetting.findByPk(userId);
  const months = []; for (let i = 11; i >= 0; i--) months.push(F.addMonths(to, -i));
  const lines = await PayrollLine.findAll({ where: { restaurant_id: restaurantId, user_id: userId }, include: [{ model: PayrollMonth, as: 'payrollMonth', attributes: ['month', 'status'] }] });
  const flow = await F.balanceFlow(restaurantId, userId, P.toCents(ps?.opening_balance) || 0, {});
  const rows = [];
  for (const month of months) {
    const l = lines.find(x => x.payrollMonth?.month === month);
    const fl = flow.get(month);
    if (!l) continue;
    if (l.payrollMonth.status !== 'finalized' || !l.snapshot) { rows.push({ month, status: 'open', advance: fl ? m2(fl.advances) : 0, payment: fl ? m2(fl.payments) : 0 }); continue; }
    const s = l.snapshot; const c = s.calc; const sales = s.sales || { rows: [], total_cents: null };
    rows.push({
      month, status: 'finalized',
      standard: m2(c.base),
      sales: sales.rows.map(r => ({ key: r.key, label: r.label, amount: m2(r.amount_cents) })),
      total_sales: m2(sales.total_cents), incentive_pct: (s.pay.pct_milli || 0) / 1000, incentive: m2(c.incentive),
      salary: m2(c.base + c.incentive), adjustments: m2(c.adjustments), total_salary: m2(c.net),
      advance: m2(fl?.advances || 0), payment: m2(fl?.payments || 0), balance: m2(fl?.after ?? 0),
    });
  }
  return rows;
}

router.get('/staff/:userId/year', ...payrollAdmin, async (req, res) => {
  try {
    const u = await storeStaffUser(rid(req), req.params.userId);
    if (!u) return fail(res, 404, 'NOT_FOUND', 'Staff not found');
    const to = F.isMonth(req.query.to) ? req.query.to : new Date().toLocaleDateString('en-CA', { timeZone: (await loadStore(rid(req))).tz }).slice(0, 7);
    return res.json({ success: true, data: { user_id: u.id, name: u.full_name || u.username, to, rows: await yearRows(rid(req), u.id, to) } });
  } catch (e) { return serverError(res, e, 'payroll year'); }
});

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

router.get('/months/:month/export.csv', ...payrollAdmin, async (req, res) => {
  if (!F.isMonth(req.params.month)) return fail(res, 400, 'VALIDATION_ERROR', 'month must be YYYY-MM');
  try {
    const m = F.publicMonth(await F.buildMonth(rid(req), req.params.month));
    const head = ['Staff', 'Pay type', 'Work days', 'Hours', 'Late', 'Paid leave days', 'Unpaid leave days', 'Base', 'Incentive', 'Adjustments', 'Statutory (employee)', 'Total salary', 'Advance', 'Paid', 'Balance'];
    const lines = [head.join(',')];
    for (const p of m.people) {
      lines.push([p.name, p.pay_type, p.facts.work_days, (p.facts.worked_minutes / 60).toFixed(2), p.facts.late_count, p.facts.paid_leave_days, p.facts.unpaid_leave_half_days / 2,
        p.base, p.incentive, p.adjustments, p.statutory_ee, p.net, p.advances_total, p.payments_total, p.balance_after].map(csvCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${m.month}.csv"`);
    return res.send(`﻿${lines.join('\n')}\n`);
  } catch (e) { return serverError(res, e, 'payroll csv'); }
});

module.exports = router;
module.exports.payslipView = payslipView;
module.exports.personInfo = personInfo;
module.exports.payslipsFor = payslipsFor;
