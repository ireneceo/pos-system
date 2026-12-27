#!/usr/bin/env node
/**
 * Migration — contact_inquiries 에 카드단말기 신청용 칸 2개 (2026-12-27)
 * 설계: .claude/fable-design-20261227-ghl-apply-route.md §5-1
 *   restaurant_id INT NULL (+ 인덱스) — 매장 설정에서 신청한 매장
 *   details JSON NULL — 고른 값들
 * 멱등: 이미 있으면 건너뜀. 행 데이터 무접촉.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  try {
    const has = async (sql) => (await sequelize.query(sql, { type: sequelize.QueryTypes.SELECT })).length > 0;
    const column = (c) => has(`SELECT 1 AS x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contact_inquiries' AND COLUMN_NAME = '${c}'`);
    if (await column('restaurant_id')) console.log('  · restaurant_id 이미 있음');
    else { await sequelize.query('ALTER TABLE contact_inquiries ADD COLUMN restaurant_id INT NULL'); console.log('  ✓ restaurant_id 추가'); }
    if (await column('details')) console.log('  · details 이미 있음');
    else { await sequelize.query('ALTER TABLE contact_inquiries ADD COLUMN details JSON NULL'); console.log('  ✓ details 추가'); }
    if (await has("SELECT 1 AS x FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contact_inquiries' AND INDEX_NAME = 'idx_contact_inquiries_restaurant'")) console.log('  · 인덱스 이미 있음');
    else { await sequelize.query('CREATE INDEX idx_contact_inquiries_restaurant ON contact_inquiries (restaurant_id)'); console.log('  ✓ 인덱스 추가'); }
    process.exit(0);
  } catch (e) {
    console.error('  ✗ migrate-contact-inquiry-terminal-fields 실패:', e.message);
    process.exit(1);
  }
})();
