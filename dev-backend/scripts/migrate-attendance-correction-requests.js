/**
 * Migration: 출퇴근 «고치기 요청» + «퇴근 안 찍고 놓아 준 기록» — 추가만.
 *
 * 설계: .claude/fable-design-20261214-attendance-correction-request.md §1 (Fable 설계 2026-12-14 · Irene 질문 0건).
 *   - 새 표 attendance_correction_requests (직원이 기록 고쳐 달라고 / 빠진 날 넣어 달라고 요청)
 *   - attendance_records.left_open_at DATETIME NULL (값 = 퇴근 안 찍은 채 다음 출근 때 놓아 준 시각)
 *
 * 안전: information_schema 로 유무를 보고 없을 때만 추가 · 기존 값·ENUM 변경 0 · 백필 없음 · 멱등 · process.exit 필수.
 * 롤백 = 코드만 되돌림(NULL 칸·빈 표는 남아도 무해).
 *
 * 사용: node scripts/migrate-attendance-correction-requests.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const COLUMNS = [
  ['attendance_records', 'left_open_at', 'DATETIME NULL DEFAULT NULL'],
];
const TABLES = {
  attendance_correction_requests: `
    CREATE TABLE attendance_correction_requests (
      id INT NOT NULL AUTO_INCREMENT,
      restaurant_id INT NOT NULL,
      user_id INT NOT NULL,
      record_id INT NULL,
      work_date DATE NOT NULL,
      record_clock_in_at DATETIME NULL,
      record_clock_out_at DATETIME NULL,
      requested_clock_in_at DATETIME NOT NULL,
      requested_clock_out_at DATETIME NULL,
      reason VARCHAR(500) NOT NULL,
      status ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
      decided_by INT NULL,
      decided_at DATETIME NULL,
      decision_note VARCHAR(500) NULL,
      applied_clock_in_at DATETIME NULL,
      applied_clock_out_at DATETIME NULL,
      cancelled_at DATETIME NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      INDEX att_fix_rest_status (restaurant_id, status),
      INDEX att_fix_user_date (user_id, work_date),
      INDEX att_fix_record (record_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

async function exists(sql, replacements) {
  const [rows] = await sequelize.query(sql, { replacements });
  return Number(rows[0]?.n || 0) > 0;
}

async function run() {
  for (const [table, col, def] of COLUMNS) {
    if (!(await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t: table }))) {
      throw new Error(`${table} missing — run migrate-create-staff-attendance.js first`);
    }
    if (await exists('SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :t AND column_name = :c', { t: table, c: col })) {
      console.log(`  = ${table}.${col} exists`); continue;
    }
    await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    console.log(`  + ${table}.${col}`);
  }
  for (const [table, ddl] of Object.entries(TABLES)) {
    if (await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t: table })) {
      console.log(`  = ${table} exists`); continue;
    }
    await sequelize.query(ddl);
    console.log(`  + ${table}`);
  }
}

run()
  .then(() => { console.log('migrate-attendance-correction-requests: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-correction-requests: FAILED', e.message); process.exit(1); });
