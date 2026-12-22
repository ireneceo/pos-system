/**
 * Migration: user_contexts.company_all_owner_id 칸 추가 (2026-12-22 · Fable 설계 .claude/fable-design-20261222-linked-manager-all-brands.md §3.1).
 * 연결(기존 아이디) 브랜드 매니저에게 주인이 «회사 브랜드 전체(나중 브랜드 포함)» 를 맡겼다는 표시 — 값 = 그 주인의 user id.
 * 안전: 칸 하나 덧붙이기만(NULL 허용 · 기존 행 전부 NULL = 종전 동작) · 있으면 skip · 멱등 · sync --alter 안 씀 · process.exit 필수.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');
(async () => {
  try {
    const [cols] = await sequelize.query("SHOW COLUMNS FROM user_contexts LIKE 'company_all_owner_id'");
    if (cols.length > 0) { console.log('  ✓ user_contexts.company_all_owner_id already exists — skip'); process.exit(0); }
    await sequelize.query('ALTER TABLE user_contexts ADD COLUMN company_all_owner_id INT NULL AFTER pin_code');
    console.log('  ✓ user_contexts.company_all_owner_id added');
    process.exit(0);
  } catch (e) {
    console.error('  ✗ Migration failed:', e.message);
    process.exit(1);
  }
})();
