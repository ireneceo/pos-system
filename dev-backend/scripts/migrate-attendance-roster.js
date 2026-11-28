/**
 * Migration: 근무표(로스터) ↔ 출퇴근·지각 연동 — 추가만.
 *
 * 설계: .claude/fable-design-20261128-attendance-roster.md §2 (Fable 설계 2026-11-28 · Irene 질문 0건).
 *   - attendance_records: scheduled_start_at · scheduled_end_at · late_minutes (NULL = 판정 안 함)
 *   - staff_work_profiles: shift_times (요일별 근무 구간 JSON — 쉬는 날은 기존 rest_days 에만)
 *   - 새 표 staff_shift_overrides (이 날만 바꾸기) · attendance_late_notices (지각 알림·사유)
 *
 * 안전: 칸은 SHOW COLUMNS 로 있는지 보고 ADD · 표는 SHOW TABLES 로 보고 CREATE · 기존 값 변경 0 ·
 *       기존 표 ENUM 변경 0(새 표 ENUM 만) · 멱등 · process.exit 필수.
 *
 * 사용: node scripts/migrate-attendance-roster.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const COLUMNS = [
  ['attendance_records', 'scheduled_start_at', 'DATETIME NULL DEFAULT NULL'],
  ['attendance_records', 'scheduled_end_at', 'DATETIME NULL DEFAULT NULL'],
  ['attendance_records', 'late_minutes', 'INT NULL DEFAULT NULL'],
  ['staff_work_profiles', 'shift_times', 'TEXT NULL'],
];

const TABLES = {
  staff_shift_overrides: `
    CREATE TABLE staff_shift_overrides (
      id INT NOT NULL AUTO_INCREMENT,
      restaurant_id INT NOT NULL,
      user_id INT NOT NULL,
      date DATE NOT NULL,
      is_off TINYINT(1) NOT NULL DEFAULT 0,
      segments TEXT NULL,
      note VARCHAR(200) NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY shift_override_user_date (user_id, date),
      INDEX shift_override_rest_date (restaurant_id, date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  attendance_late_notices: `
    CREATE TABLE attendance_late_notices (
      id INT NOT NULL AUTO_INCREMENT,
      restaurant_id INT NOT NULL,
      user_id INT NOT NULL,
      work_date DATE NOT NULL,
      shift_start CHAR(5) NOT NULL,
      expected_at DATETIME NULL,
      reason_code VARCHAR(20) NULL,
      reason_text VARCHAR(300) NULL,
      source ENUM('advance','clock_in','admin') NOT NULL DEFAULT 'advance',
      record_id INT NULL,
      created_by INT NULL,
      notified_at DATETIME NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY late_notice_user_shift (user_id, work_date, shift_start),
      INDEX late_notice_rest_date (restaurant_id, work_date),
      INDEX late_notice_record (record_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

async function run() {
  for (const [table, col, def] of COLUMNS) {
    const [t] = await sequelize.query(`SHOW TABLES LIKE '${table}'`);
    if (!t.length) throw new Error(`${table} missing — run migrate-create-staff-attendance.js first`);
    const [c] = await sequelize.query(`SHOW COLUMNS FROM ${table} LIKE '${col}'`);
    if (c.length) { console.log(`  = ${table}.${col} exists`); continue; }
    await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    console.log(`  + ${table}.${col}`);
  }
  for (const [name, ddl] of Object.entries(TABLES)) {
    const [t] = await sequelize.query(`SHOW TABLES LIKE '${name}'`);
    if (t.length) { console.log(`  = ${name} exists`); continue; }
    await sequelize.query(ddl);
    console.log(`  + ${name}`);
  }
}

run()
  .then(() => { console.log('migrate-attendance-roster: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-roster: FAILED', e.message); process.exit(1); });
