/**
 * Migration: 출퇴근 «근무지원»(다른 매장에서 일하는 날) — 추가만.
 *
 * 설계: .claude/fable-design-20261129-attendance-support.md §2 (Fable 설계 2026-11-29 · Irene 질문 0건).
 *   - staff_shift_overrides.work_restaurant_id  INT NULL (NULL = 집 매장 · 값 = 그 날 일하는 매장)
 *   - attendance_records.work_restaurant_id     INT NULL (NULL = 집 매장 · 출근 순간 박고 다시 계산 안 함)
 *   - 인덱스 (work_restaurant_id, date) · (work_restaurant_id, work_date)
 *
 * 안전: information_schema 로 칸·인덱스 유무를 보고 없을 때만 추가 · 기존 값·ENUM 변경 0 · 멱등 · process.exit 필수.
 * 롤백 = 코드만 되돌림(NULL 칸은 남아도 무해).
 *
 * 사용: node scripts/migrate-attendance-support.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const COLUMNS = [
  ['staff_shift_overrides', 'work_restaurant_id', 'INT NULL DEFAULT NULL'],
  ['attendance_records', 'work_restaurant_id', 'INT NULL DEFAULT NULL'],
];
const INDEXES = [
  ['staff_shift_overrides', 'shift_override_work_date', '(work_restaurant_id, date)'],
  ['attendance_records', 'attendance_work_rest_date', '(work_restaurant_id, work_date)'],
];

async function exists(sql, replacements) {
  const [rows] = await sequelize.query(sql, { replacements });
  return Number(rows[0]?.n || 0) > 0;
}

async function run() {
  for (const [table, col, def] of COLUMNS) {
    if (!(await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t: table }))) {
      throw new Error(`${table} missing — run migrate-attendance-roster.js first`);
    }
    if (await exists('SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t AND column_name = :c', { t: table, c: col })) {
      console.log(`  = ${table}.${col} exists`); continue;
    }
    await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    console.log(`  + ${table}.${col}`);
  }
  for (const [table, name, cols] of INDEXES) {
    if (await exists('SELECT COUNT(*) n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = :t AND index_name = :i', { t: table, i: name })) {
      console.log(`  = ${table}.${name} exists`); continue;
    }
    await sequelize.query(`ALTER TABLE ${table} ADD INDEX ${name} ${cols}`);
    console.log(`  + ${table}.${name}`);
  }
}

run()
  .then(() => { console.log('migrate-attendance-support: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-support: FAILED', e.message); process.exit(1); });
