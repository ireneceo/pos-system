/**
 * Migration: 출퇴근 «고치기 요청» 에 Time Clock 에서 보낸 표시 — 추가만.
 *
 * 설계: .claude/fable-design-20261228-clock-missed.md §1 (Fable 2026-12-28).
 *   - attendance_correction_requests: reason_code · source · work_restaurant_id (전부 NULL)
 *
 * 안전: information_schema 로 칸 유무를 보고 없을 때만 추가 · 옛 요청 백필 없음 · 멱등 · process.exit 필수.
 * 롤백 = 코드만 되돌림(칸은 남아도 무해).
 *
 * 사용: node scripts/migrate-attendance-correction-source.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const COLUMNS = [
  ['attendance_correction_requests', 'reason_code', 'VARCHAR(20) NULL DEFAULT NULL'],
  ['attendance_correction_requests', 'source', 'VARCHAR(10) NULL DEFAULT NULL'],
  ['attendance_correction_requests', 'work_restaurant_id', 'INT NULL DEFAULT NULL'],
];

async function exists(sql, replacements) {
  const [rows] = await sequelize.query(sql, { replacements });
  return Number(rows[0]?.n || 0) > 0;
}

async function run() {
  for (const [t, c, def] of COLUMNS) {
    if (!(await exists('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = :t', { t }))) {
      throw new Error(`${t} missing — run migrate-attendance-correction-requests.js first`);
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
  .then(() => { console.log('migrate-attendance-correction-source: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-attendance-correction-source: FAILED', e.message); process.exit(1); });
