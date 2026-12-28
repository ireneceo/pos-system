/**
 * Migration: 출퇴근 «근무표와 다름» 꼬리표 · 관리자 지각 판정 · 유연 근무 — 추가만.
 *
 * 설계: .claude/fable-design-20261226-attendance-mismatch.md §2 (Fable 2026-12-26).
 *   - attendance_records: plan_diff · planned_restaurant_id · late_decided · late_decided_by · late_decided_at (전부 NULL)
 *   - staff_work_profiles: flex_hours TINYINT(1) NOT NULL DEFAULT 0
 *
 * 안전: information_schema 로 칸 유무를 보고 없을 때만 추가 · 옛 기록 백필 없음 · 멱등 · process.exit 필수.
 * 롤백 = 코드만 되돌림(칸은 남아도 무해).
 *
 * 사용: node scripts/migrate-attendance-plan-diff.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const COLUMNS = [
  ['attendance_records', 'plan_diff', 'VARCHAR(20) NULL DEFAULT NULL'],
  ['attendance_records', 'planned_restaurant_id', 'INT NULL DEFAULT NULL'],
  ['attendance_records', 'late_decided', 'VARCHAR(10) NULL DEFAULT NULL'],
  ['attendance_records', 'late_decided_by', 'INT NULL DEFAULT NULL'],
  ['attendance_records', 'late_decided_at', 'DATETIME NULL DEFAULT NULL'],
  ['staff_work_profiles', 'flex_hours', 'TINYINT(1) NOT NULL DEFAULT 0'],
];

async function exists(sql, replacements) {
  const [rows] = await sequelize.query(sql, { replacements });
  return Number(rows[0]?.n || 0) > 0;
}

async function run() {
  for (const [t, c, def] of COLUMNS) {
    if (!(await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t }))) {
      throw new Error(`${t} missing — run migrate-create-staff-attendance.js first`);
    }
    if (await exists('SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t AND column_name = :c', { t, c })) {
      console.log(`  = ${t}.${c} exists`);
      continue;
    }
    await sequelize.query(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
    console.log(`  + ${t}.${c}`);
  }
}

run()
  .then(() => { console.log('migrate-attendance-plan-diff: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-plan-diff: FAILED', e.message); process.exit(1); });
