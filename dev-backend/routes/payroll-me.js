/**
 * routes/payroll-me.js — 직원 본인 급여 화면 (설계 .claude/fable-design-20261205-payroll.md §4-4).
 * 응답은 언제나 req.user.id 것만(주소에 사람 번호를 받지 않는다). 열린 달은 시간만 — 금액은 마감한 달 + 매장 설정 켜짐일 때만.
 */
const express = require('express');
const router = express.Router({ mergeParams: true });
const { sequelize } = require('../config/database');
const { Restaurant, StaffPaySetting, PayrollMonth, PayrollLine } = require('../models');
const { payrollStaff, ensureMonth, ensureLine, companyOf, rid, fail, serverError, loadStore } = require('./payroll-shared');
const { localDate } = require('./attendance-shared');
const F = require('../utils/payrollFacts');
const { payslipView, personInfo } = require('./payroll-docs');

const factsView = (f) => (f ? {
  worked_minutes: f.worked_minutes, work_days: f.work_days, late_count: f.late_count, late_minutes: f.late_minutes,
  open_count: f.open_count, open_dates: f.open_dates, paid_leave_days: f.paid_leave_days, unpaid_leave_days: f.unpaid_leave_half_days / 2,
  absent_days: f.absent_days, meal_minutes: f.meal_minutes,
} : null);

const dayView = (d) => ({ date: d.date, kind: d.kind, planned_minutes: d.planned_minutes, worked_minutes: d.worked_minutes, meal_minutes: d.meal_minutes, leave: d.leave || null, flags: d.flags, records: d.records.map(r => ({ clock_in_at: r.clock_in_at, clock_out_at: r.clock_out_at, late_minutes: r.late_minutes, corrected: r.corrected })) });

router.get('/me', ...payrollStaff, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const me = Number(req.user.id);
    const today = localDate(new Date(), store.tz);
    const cur = today.slice(0, 7);
    const prev = F.prevMonth(cur);
    const ps = await StaffPaySetting.findByPk(me);
    const onPayroll = !!(ps && ps.is_active && Number(ps.restaurant_id) === rid(req));
    const facts = await F.loadFacts(rid(req), [me], cur, store);
    // 지난 달 확인 요청 — 급여 대상이고 그 달이 아직 마감 전일 때
    let confirm = null;
    if (onPayroll) {
      const prow = await PayrollMonth.findOne({ where: { restaurant_id: rid(req), month: prev } });
      if (!prow || prow.status !== 'finalized') {
        const line = prow ? await PayrollLine.findOne({ where: { payroll_month_id: prow.id, user_id: me } }) : null;
        const pf = (await F.loadFacts(rid(req), [me], prev, store)).get(me);
        confirm = { month: prev, status: line?.staff_confirm || null, note: line?.staff_confirm_note || null, facts: factsView(pf), days: pf.days.filter(d => d.records.length || d.leave || d.flags.length).map(dayView) };
      }
    }
    // 마감한 달 목록(내 줄) — 금액은 설정이 켜졌을 때만
    const canView = store.settings.payroll.staff_can_view_payslip;
    const lines = await PayrollLine.findAll({
      where: { restaurant_id: rid(req), user_id: me },
      include: [{ model: PayrollMonth, as: 'payrollMonth', attributes: ['month', 'status', 'issue_date'] }],
    });
    const payslips = canView ? lines.filter(l => l.payrollMonth?.status === 'finalized' && l.net_amount != null)
      .map(l => ({ month: l.payrollMonth.month, issue_date: l.payrollMonth.issue_date, net: Number(l.net_amount) }))
      .sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12) : [];
    return res.json({ success: true, data: {
      month: cur, on_payroll: onPayroll, pay_type: onPayroll ? ps.pay_type : null,
      this_month: factsView(facts.get(me)), confirm, can_view_payslip: canView && onPayroll, payslips, time_zone: store.tz,
    } });
  } catch (e) { return serverError(res, e, 'payroll me'); }
});

router.get('/me/days', ...payrollStaff, async (req, res) => {
  try {
    const store = await loadStore(rid(req));
    const month = F.isMonth(req.query.month) ? req.query.month : localDate(new Date(), store.tz).slice(0, 7);
    const f = (await F.loadFacts(rid(req), [Number(req.user.id)], month, store)).get(Number(req.user.id));
    return res.json({ success: true, data: { month, facts: factsView(f), days: f.days.map(dayView), time_zone: store.tz } });
  } catch (e) { return serverError(res, e, 'payroll me days'); }
});

router.post('/me/confirm', ...payrollStaff, async (req, res) => {
  try {
    const { month, result } = req.body || {};
    const note = String(req.body?.note || '').trim().slice(0, 300);
    if (!F.isMonth(month)) return fail(res, 400, 'VALIDATION_ERROR', 'month must be YYYY-MM');
    if (!['ok', 'issue'].includes(result)) return fail(res, 400, 'VALIDATION_ERROR', 'result must be ok or issue');
    if (result === 'issue' && !note) return fail(res, 400, 'NOTE_REQUIRED', 'Say what looks wrong');
    // 확인 받는 달 = /me 가 내려 준 달(직전 달)만 — 아무 달에나 달 행이 생기지 않게(Fable 게이트 ②)
    const storeNow = await loadStore(rid(req));
    if (month !== F.prevMonth(localDate(new Date(), storeNow.tz).slice(0, 7))) return fail(res, 400, 'WRONG_MONTH', 'You can only confirm last month');
    const me = Number(req.user.id);
    const ps = await StaffPaySetting.findByPk(me);
    if (!ps || !ps.is_active || Number(ps.restaurant_id) !== rid(req)) return fail(res, 404, 'NOT_ON_PAYROLL', 'You are not on payroll in this store');
    const r = await sequelize.transaction(async (transaction) => {
      const row = await ensureMonth(rid(req), month, transaction);
      const locked = await PayrollMonth.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (locked.status === 'finalized') return 'FINALIZED';
      const line = await ensureLine(locked, me, transaction);
      await line.update({ staff_confirm: result, staff_confirm_note: result === 'issue' ? note : (note || null), staff_confirm_at: new Date() }, { transaction });
      return 'OK';
    });
    if (r === 'FINALIZED') return fail(res, 409, 'MONTH_FINALIZED', 'This month is already finalized');
    return res.json({ success: true, data: { month, status: result } });
  } catch (e) { return serverError(res, e, 'payroll me confirm'); }
});

router.get('/me/payslips/:month', ...payrollStaff, async (req, res) => {
  try {
    if (!F.isMonth(req.params.month)) return fail(res, 400, 'VALIDATION_ERROR', 'month must be YYYY-MM');
    const store = await loadStore(rid(req));
    const me = Number(req.user.id);
    const row = await PayrollMonth.findOne({ where: { restaurant_id: rid(req), month: req.params.month } });
    const line = row ? await PayrollLine.findOne({ where: { payroll_month_id: row.id, user_id: me } }) : null;
    if (!store.settings.payroll.staff_can_view_payslip || row?.status !== 'finalized' || !line?.snapshot) return fail(res, 404, 'NOT_FOUND', 'No payslip for this month');
    const m = F.publicMonth(await F.buildMonth(rid(req), req.params.month, { userId: me }));
    const p = m.people[0];
    if (!p) return fail(res, 404, 'NOT_FOUND', 'No payslip for this month');
    const company = companyOf(await Restaurant.findByPk(rid(req)));
    return res.json({ success: true, data: { month: m.month, status: m.status, time_zone: m.time_zone, payslips: [payslipView(m, p, company, await personInfo(row, me), false)] } });
  } catch (e) { return serverError(res, e, 'payroll me payslip'); }
});

module.exports = router;
