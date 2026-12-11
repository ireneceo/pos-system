/**
 * Migration: print_hourly_counts 표 만들기 (인쇄 성공 집계 · 2026-12-06).
 * 설계 = .claude/fable-design-20261206-print-success-log.md §2-1.
 * 안전: 새 표만 CREATE(있으면 skip) · 기존 표·데이터 무수정 · ENUM 없음 · 멱등 · process.exit 필수.
 * 사용: node scripts/migrate-create-print-hourly-counts.js
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  try {
    console.log('[migrate-create-print-hourly-counts] Starting...');
    const [tbls] = await sequelize.query("SHOW TABLES LIKE 'print_hourly_counts'");
    if (tbls.length > 0) {
      console.log('  ✓ print_hourly_counts already exists — skip');
      process.exit(0);
    }
    await sequelize.query(`
      CREATE TABLE print_hourly_counts (
        restaurant_id INT NOT NULL,
        hour_start DATETIME NOT NULL,
        kind VARCHAR(24) NOT NULL,
        n INT NOT NULL DEFAULT 0,
        last_at DATETIME NULL,
        PRIMARY KEY (restaurant_id, hour_start, kind)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('  ✓ print_hourly_counts created');
    process.exit(0);
  } catch (e) {
    console.error('  ✗ Migration failed:', e.message);
    process.exit(1);
  }
})();
