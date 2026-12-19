/**
 * Migration: 출퇴근 근무표 «주간 기본 근무지» — 추가만.
 *
 * 설계: .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B (Fable 2026-12-19).
 *   - staff_work_profiles.shift_places  TEXT NULL — {"2":10}(요일 → 매장 id) · NULL = 집 매장
 *
 * 안전: information_schema 로 칸 유무를 보고 없을 때만 추가 · 기존 값 변경 0 · 멱등 · process.exit 필수.
 * 롤백 = 코드만 되돌림(NULL 칸은 남아도 무해).
 *
 * 사용: node scripts/migrate-attendance-weekly-place.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

async function exists(sql, replacements) {
  const [rows] = await sequelize.query(sql, { replacements });
  return Number(rows[0]?.n || 0) > 0;
}

async function run() {
  if (!(await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t: 'staff_work_profiles' }))) {
    throw new Error('staff_work_profiles missing — run migrate-attendance.js first');
  }
  if (await exists('SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t AND column_name = :c', { t: 'staff_work_profiles', c: 'shift_places' })) {
    console.log('  = staff_work_profiles.shift_places exists');
    return;
  }
  await sequelize.query('ALTER TABLE staff_work_profiles ADD COLUMN shift_places TEXT NULL DEFAULT NULL');
  console.log('  + staff_work_profiles.shift_places');
}

run()
  .then(() => { console.log('migrate-attendance-weekly-place: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-weekly-place: FAILED', e.message); process.exit(1); });
