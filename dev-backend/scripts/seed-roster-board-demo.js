/**
 * 개발서버 전용 · 멱등 — 근무표 보드 확인용 데이터 (데모 매장 38).
 * 설계 .claude/fable-design-20261129-roster-board.md §6-4. 화면에 보이는 글은 영어. 지우지 않는다(확인용).
 *   매장 규칙: Open 09:30–20:30(«1st clean + tidy ingredients before leaving») · Close 11:00–22:00
 *             식사 14:00–17:00 40분 · 20:00–22:00 20분 · 메모 3줄
 *   Sara (test roster) — 화~토 Open · 일 Close · 월 Off (= 주 60 h work · 66 h incl. meals · 6 days)
 *   다른 시험 직원(Aina·Bala·Mei)은 seed-attendance-roster-demo 몫 — 건드리지 않는다.
 * 사용: node scripts/seed-roster-board-demo.js   (출력의 SARA_ID=<id> 줄 = Sara 의 user id)
 */
require('dotenv').config();
if (process.env.NODE_ENV === 'production') { console.error('dev only'); process.exit(1); }
const crypto = require('crypto');
const { sequelize } = require('../config/database');
const { User } = require('../models');
const RR = require('../utils/rosterRules');
const { saveWeekly } = require('../routes/attendance-shared');

const R = 38;

async function run() {
  const [sara] = await User.findOrCreate({ where: { username: 'r38:chk-roster-s' }, defaults: {
    username: 'r38:chk-roster-s', full_name: 'Sara (test roster)', role: 'Staff', restaurant_id: R,
    permissions: ['access_pos'], is_active: true, is_test: true, email_verified: false, email: null,
    password: 'Hc' + crypto.randomBytes(8).toString('hex') + '9A',
  } });

  const presets = RR.cleanPresets([
    { id: 'open', label: 'Open', start: '09:30', end: '20:30', duty: '1st clean + tidy ingredients before leaving' },
    { id: 'close', label: 'Close', start: '11:00', end: '22:00' },
  ]).value;
  const breaks = RR.cleanBreaks([{ from: '14:00', to: '17:00', minutes: 40 }, { from: '20:00', to: '22:00', minutes: 20 }]).value;
  const notes = RR.cleanNotes('One person eating at a time.\nOpening staff: do the first clean and tidy the ingredients before leaving.\nClosing staff may take the 20-minute meal after 20:30.').value;

  await sequelize.transaction(async (transaction) => {
    const [[row]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id FOR UPDATE', { replacements: { id: R }, transaction });
    const os = row.operation_settings ? JSON.parse(row.operation_settings) : {};
    os.attendance = { ...(os.attendance || {}), shift_presets: presets, meal_breaks: breaks, roster_notes: notes };
    await sequelize.query('UPDATE restaurants SET operation_settings = :v WHERE id = :id', { replacements: { v: JSON.stringify(os), id: R }, transaction });
  });

  const O = [{ start: '09:30', end: '20:30', shift: 'open' }];
  const C = [{ start: '11:00', end: '22:00', shift: 'close' }];
  await saveWeekly(R, sara.id, { rest_days: [1], shift_times: { 2: O, 3: O, 4: O, 5: O, 6: O, 0: C } });
  console.log('  roster rules + Sara (test roster) weekly Open/Close');
  console.log(`SARA_ID=${sara.id}`);
}

run().then(() => process.exit(0)).catch((e) => { console.error('seed-roster-board-demo FAILED', e.message); process.exit(1); });
