/**
 * 개발서버 전용 · 멱등 — 데모 매장 38 시험 직원 근무표·지각 알림 시험 데이터.
 * 설계 .claude/fable-design-20261128-attendance-roster.md §7. 화면에 보이는 글은 영어. 지우지 않는다(확인용).
 *   Aina (test staff)   월~토 10:00–18:00 · 일 Rest · 이번 주 하루 «이 날만» 12:00–20:00
 *   Bala (test kitchen) 화~일 10:00–15:00 + 17:00–22:00 · 월 Rest
 *   Mei (test manager)  시간 미정(쉬는 날 없음)
 *   오늘 Aina 에게 근무가 남아 있으면 지각 미리 알림 1건(traffic)
 * 사용: node scripts/seed-attendance-roster-demo.js
 */
require('dotenv').config();
if (process.env.NODE_ENV === 'production') { console.error('dev only'); process.exit(1); }
const { sequelize } = require('../config/database');
const { User, Restaurant, StaffShiftOverride, AttendanceLateNotice } = require('../models');
const W = require('../utils/workSchedule');
const { saveWeekly } = require('../routes/attendance-shared');
const { getRestaurantTimezone } = require('../utils/dateTimeHelper');

const R = 38;

async function run() {
  const find = (username) => User.findOne({ where: { username, restaurant_id: R } });
  const aina = await find('r38:chk-att-a');
  const bala = await find('r38:chk-att-b');
  const mei = await find('r38:chk-att-m');
  if (!aina || !bala || !mei) throw new Error('test staff missing — run health-check attendance tests once (they create them)');
  const store = await Restaurant.findByPk(R);
  const tz = getRestaurantTimezone(store);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });

  const day = [{ start: '10:00', end: '18:00' }];
  const split = [{ start: '10:00', end: '15:00' }, { start: '17:00', end: '22:00' }];
  await saveWeekly(R, aina.id, { rest_days: [0], shift_times: { 1: day, 2: day, 3: day, 4: day, 5: day, 6: day } });
  await saveWeekly(R, bala.id, { rest_days: [1], shift_times: { 0: split, 2: split, 3: split, 4: split, 5: split, 6: split } });
  await saveWeekly(R, mei.id, { rest_days: [], shift_times: {} });
  console.log('  weekly hours: Aina · Bala · Mei');

  // 이번 주 «이 날만» — 오늘이 아니면서 Aina 근무일인 이번 주 날 하나(목요일, 오늘이 목이면 금)
  const mon = W.weekStart(today);
  let swap = W.addDays(mon, 3);
  if (swap === today) swap = W.addDays(mon, 4);
  const [ov, created] = await StaffShiftOverride.findOrCreate({
    where: { user_id: aina.id, date: swap },
    defaults: { restaurant_id: R, user_id: aina.id, date: swap, is_off: false, segments: [{ start: '12:00', end: '20:00' }], note: 'Test: late shift swap', created_by: mei.id },
  });
  console.log(`  override ${swap} ${created ? 'created' : 'kept'} (#${ov.id})`);

  // 오늘 Aina 지각 알림 — 오늘 근무가 남아 있을 때만(이미 있으면 그대로)
  const { loadTodayShifts } = require('../routes/attendance-shared');
  const { readSettings } = require('../utils/attendanceNetwork');
  const map = await loadTodayShifts(R, [aina.id], { tz, settings: readSettings(store.getDataValue('operation_settings')) }, new Date());
  const x = map.get(aina.id);
  const next = x && x.instants.find(i => !x.matchedStarts.has(new Date(i.start_at).getTime()) && Date.now() < new Date(i.end_at).getTime());
  if (next && !x.hasOpen) {
    const where = { user_id: aina.id, work_date: next.date, shift_start: next.start };
    const exists = await AttendanceLateNotice.findOne({ where });
    if (!exists) {
      await AttendanceLateNotice.create({ ...where, restaurant_id: R, expected_at: new Date(new Date(next.start_at).getTime() + 20 * 60000), reason_code: 'traffic', reason_text: 'Test: stuck in traffic', source: 'advance', created_by: aina.id });
      console.log(`  late notice today ${next.start} created`);
    } else console.log('  late notice today kept');
  } else console.log('  no shift left today for Aina — late notice skipped');
}

run().then(() => { console.log('seed-attendance-roster-demo: done'); process.exit(0); })
  .catch((e) => { console.error('seed-attendance-roster-demo: FAILED', e.message); process.exit(1); });
