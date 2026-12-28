/**
 * 개발서버 전용 · 멱등 — «근무표와 다름» 확인용 데이터 (데모 매장 38 · 근무지 39).
 * 설계 .claude/fable-design-20261226-attendance-mismatch.md §8-4. 화면에 보이는 글은 영어. 지우지 않는다(확인용).
 *   Dana — 매주 근무지 = 매장 39 인데 38 에서 출근한 기록 → «Differs from roster» · Today 는 «Not counted as late»
 *   Felix — 유연 근무 → 지각 안 셈
 *   Tara — 10:00 근무에 12:10 출근(다름) · 10:20 출근(지각 20분 — «Not late» 눌러 볼 줄)
 * 기록은 지난 이틀 날짜 — 언제 돌려도 같은 모양. 사용: node scripts/seed-attendance-plan-diff-demo.js
 */
require('dotenv').config();
if (process.env.NODE_ENV === 'production') { console.error('dev only'); process.exit(1); }
const crypto = require('crypto');
const { sequelize } = require('../config/database');
const { User, StoreHoliday } = require('../models');
const W = require('../utils/workSchedule');
const S = require('../routes/attendance-shared');
const AC = require('../utils/attendanceCorrection');

const R = 38;
const OTHER = 39;
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const all = (v) => Object.fromEntries(DAYS.map(d => [d, v]));

async function person(key, full_name) {
  const username = `r38:chk-diff-${key}`;
  const [u] = await User.findOrCreate({ where: { username }, defaults: {
    username, full_name, role: 'Staff', restaurant_id: R, permissions: ['access_pos'], is_active: true, is_test: true,
    email_verified: false, email: null, password: 'Hc' + crypto.randomBytes(8).toString('hex') + '9A',
  } });
  return u;
}

async function run() {
  const dana = await person('dana', 'Dana (test other store)');
  const felix = await person('felix', 'Felix (test flexible)');
  const tara = await person('tara', 'Tara (test big change)');
  const ids = [dana.id, felix.id, tara.id];
  await sequelize.query('DELETE FROM attendance_records WHERE user_id IN (:ids)', { replacements: { ids } });
  const long = [{ start: '08:00', end: '23:30' }];
  await S.saveWeekly(R, dana.id, { rest_days: [], shift_times: all(long), shift_places: all(OTHER) });
  await S.saveWeekly(R, felix.id, { rest_days: [], shift_times: all(long), flex_hours: true });
  await S.saveWeekly(R, tara.id, { rest_days: [], shift_times: all([{ start: '10:00', end: '18:00' }]) });
  const store = await S.loadStore(R);
  const [admin] = await User.findAll({ where: { restaurant_id: R, role: 'Restaurant Admin' }, limit: 1 });
  // 매장 휴일은 건너뛴 지난 이틀(휴일이면 전부 «휴일 근무» 로 보여 보여 줄 것이 달라진다)
  const off = new Set((await StoreHoliday.findAll({ where: { restaurant_id: R } })).map(h => h.date));
  const prev = (d) => { let x = W.addDays(d, -1); while (off.has(x)) x = W.addDays(x, -1); return x; };
  const y1 = prev(S.localDate(new Date(), store.tz));
  const y2 = prev(y1);
  const iso = (d, t) => W.segmentInstants(d, { start: t, end: '23:59' }, store.tz).start_at;
  const add = async (target, d, a, b) => {
    const r = await AC.createManualRecord({ restaurantId: R, target, inAt: iso(d, a), outAt: iso(d, b), reason: 'Test data', byUserId: admin.id, store });
    console.log(`  ${d} ${target.full_name} ${a}-${b} -> late ${r.late_minutes} · ${r.plan_diff}`);
  };
  await add(dana, y1, '15:00', '22:00');
  await add(felix, y1, '10:40', '19:00');
  await add(tara, y1, '10:20', '18:00');
  await add(tara, y2, '12:10', '18:40');
}

run().then(() => process.exit(0)).catch((e) => { console.error('seed-attendance-plan-diff-demo FAILED', e.message); process.exit(1); });
