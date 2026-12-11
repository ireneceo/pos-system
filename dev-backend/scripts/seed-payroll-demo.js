/**
 * 개발서버 전용 · 멱등 — 급여 화면 확인용 데이터 (데모 매장 38). 설계 .claude/fable-design-20261205-payroll.md §7.
 * 화면에 보이는 글은 영어. 지우지 않는다(확인용 · 7일 규칙 대상 아님 — 시험 직원 줄).
 *   급여 전용 시험 직원(health-check 가 안 건드리는 아이디 — 2026-12-05 Fable 게이트 ③):
 *             Nora (payroll test) r38:chk-pay-n  월급 2,200 · 인센티브 1% · 시작 잔액 −500 (첨부 급여 파일과 같은 모양) · 월~토 10–18
 *             Ravi (payroll test) r38:chk-pay-r  시급 12.00 · 화~일 10–15 + 17–22
 *             Sara (test roster)  r38:chk-roster-s 월급 1,800 · 무급휴가 1일 (근무표 보드 시험 직원 — 그 근무표 그대로)
 *   예전 시험 직원 Aina·Bala(r38:chk-att-a/b)는 급여에서 뺀다(출퇴근 health-check 가 그 기록을 지움).
 *   이 매장(데모 38)의 급여 달·줄·항목은 다시 돌릴 때 전부 지우고 새로 시작한다(시험 매장 전용).
 *   출퇴근 기록(2026-11): 각자 근무표(하루의 답)대로 — Nora 11/05 결근 · 11/10 1시간 더 · Ravi 11/27 퇴근 안 찍힘
 *   기록 note = 'seed-payroll-demo' 로 표시 — 다시 돌리면 그 표시가 붙은 11월 기록만 지우고 다시 만든다.
 * 사용: node scripts/seed-payroll-demo.js
 */
require('dotenv').config();
if (process.env.NODE_ENV === 'production') { console.error('dev only'); process.exit(1); }
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { User, AttendanceRecord, StaffPaySetting, LeaveType, LeaveRequest, Restaurant } = require('../models');
const crypto = require('crypto');
const { loadDayContext, loadStore, saveWeekly } = require('../routes/attendance-shared');
const W = require('../utils/workSchedule');

const R = 38;
const MONTH_FROM = '2026-11-01';
const MONTH_TO = '2026-11-30';
const TAG = 'seed-payroll-demo';

async function run() {
  const rest = await Restaurant.findByPk(R, { attributes: ['id', 'is_demo'] });
  if (!rest) throw new Error('store 38 missing');
  if (!rest.is_demo) throw new Error('store 38 is not a demo store');
  const mk = async (username, full_name) => (await User.findOrCreate({ where: { username }, defaults: {
    username, full_name, role: 'Staff', restaurant_id: R, permissions: ['access_pos'], is_active: true, is_test: true,
    email_verified: false, email: null, password: 'Hc' + crypto.randomBytes(8).toString('hex') + '9A',
  } }))[0];
  const aina = await mk('r38:chk-pay-n', 'Nora (payroll test)');
  const bala = await mk('r38:chk-pay-r', 'Ravi (payroll test)');
  const sara = await User.findOne({ where: { restaurant_id: R, username: 'r38:chk-roster-s' } });
  if (!sara) throw new Error('run seed-roster-board-demo.js first');
  const day = [{ start: '10:00', end: '18:00' }];
  const split = [{ start: '10:00', end: '15:00' }, { start: '17:00', end: '22:00' }];
  await saveWeekly(R, aina.id, { rest_days: [0], shift_times: { 1: day, 2: day, 3: day, 4: day, 5: day, 6: day } });
  await saveWeekly(R, bala.id, { rest_days: [1], shift_times: { 0: split, 2: split, 3: split, 4: split, 5: split, 6: split } });
  // 예전 시험 직원은 급여에서 뺀다
  const old = await User.findAll({ where: { restaurant_id: R, username: ['r38:chk-att-a', 'r38:chk-att-b'] }, attributes: ['id'] });
  if (old.length) await StaffPaySetting.update({ is_active: false }, { where: { user_id: old.map(u => u.id), restaurant_id: R } });
  // 이 시험 매장의 급여 달·줄·항목 새로 시작
  await sequelize.transaction(async (transaction) => {
    await sequelize.query('DELETE FROM payroll_items WHERE restaurant_id = :r', { replacements: { r: R }, transaction });
    await sequelize.query('DELETE FROM payroll_lines WHERE restaurant_id = :r', { replacements: { r: R }, transaction });
    await sequelize.query('DELETE FROM payroll_months WHERE restaurant_id = :r', { replacements: { r: R }, transaction });
  });

  const upsertPay = async (u, data) => {
    const ex = await StaffPaySetting.findByPk(u.id);
    if (ex) await ex.update({ restaurant_id: R, is_active: true, ...data });
    else await StaffPaySetting.create({ user_id: u.id, restaurant_id: R, is_active: true, ...data });
  };
  await upsertPay(aina, { pay_type: 'monthly', monthly_amount: 2200, hourly_rate: null, incentive_pct: 1, opening_balance: -500, statutory_defaults: {}, id_number: 'TEST-0001' });
  await upsertPay(bala, { pay_type: 'hourly', monthly_amount: null, hourly_rate: 12, incentive_pct: 0, opening_balance: 0, statutory_defaults: {} });
  await upsertPay(sara, { pay_type: 'monthly', monthly_amount: 1800, hourly_rate: null, incentive_pct: 0, opening_balance: 0, statutory_defaults: {} });
  await User.update({ position: 'Kitchen Staff', bank_name: 'Test Bank' }, { where: { id: aina.id } });

  // 무급휴가 1일 — Sara 11/12(수)
  let unpaid = await LeaveType.findOne({ where: { restaurant_id: R, is_paid: false } });
  if (!unpaid) unpaid = await LeaveType.create({ restaurant_id: R, code: 'unpaid', name: 'Unpaid Leave', is_paid: false, default_days: null, color: '#9CA3AF', sort_order: 3 });
  const lv = await LeaveRequest.findOne({ where: { restaurant_id: R, user_id: sara.id, start_date: '2026-11-12' } });
  if (!lv) await LeaveRequest.create({ restaurant_id: R, user_id: sara.id, leave_type_id: unpaid.id, start_date: '2026-11-12', end_date: '2026-11-12', days: 1, reason: 'Family matter', status: 'approved', decided_at: new Date(), created_by: sara.id });

  // 출퇴근 기록 — 근무표대로
  const store = await loadStore(R);
  await AttendanceRecord.destroy({ where: { restaurant_id: R, note: TAG, work_date: { [Op.between]: [MONTH_FROM, MONTH_TO] } } });
  const ids = [aina.id, bala.id, sara.id];
  const ctx = await loadDayContext(R, ids, MONTH_FROM, MONTH_TO);
  let n = 0;
  for (const uid of ids) {
    const days = ctx.byUser.get(uid).days;
    for (const [date, day] of days) {
      if (day.kind !== 'work' || !day.segments.length) continue;
      if (uid === aina.id && date === '2026-11-05') continue; // 결근
      for (let i = 0; i < day.segments.length; i++) {
        const seg = W.segmentInstants(date, day.segments[i], store.tz);
        let out = new Date(seg.end_at);
        if (uid === aina.id && date === '2026-11-10') out = new Date(out.getTime() + 60 * 60000); // 1시간 더
        const open = uid === bala.id && date === '2026-11-27' && i === day.segments.length - 1;
        const existingOpen = open ? await AttendanceRecord.findOne({ where: { open_user_id: uid } }) : null;
        const isOpen = open && !existingOpen;
        await AttendanceRecord.create({
          restaurant_id: R, user_id: uid, work_date: date, clock_in_at: seg.start_at, clock_out_at: isOpen ? null : out,
          open_user_id: isOpen ? uid : null, clock_in_method: 'pos_pin', clock_out_method: isOpen ? null : 'pos_pin',
          clock_in_network: 'off', clock_out_network: isOpen ? null : 'off', status: isOpen ? 'open' : 'closed',
          scheduled_start_at: seg.start_at, scheduled_end_at: seg.end_at, late_minutes: 0, note: TAG,
        });
        n++;
      }
    }
  }
  console.log(`payroll demo: pay settings 3 · records ${n} · NORA=${aina.id} RAVI=${bala.id} SARA=${sara.id}`);
}

run().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
