/**
 * Migration: inquiry_automation_actions 표 만들기 (문의 자동 처리 기록 · 2026-12-15)
 * 설계: .claude/fable-design-20261215-inquiry-reply-path.md §3-2 · 모델 models/InquiryAutomationAction.js
 *
 * 안전: 새 표만 만든다(CREATE TABLE IF NOT EXISTS). 기존 표·데이터 무변경. ENUM 없음. 멱등.
 * process.exit 필수([[reference_deploy_migration_must_exit]]).
 * 사용: node scripts/migrate-create-inquiry-automation-actions.js
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  try {
    const [tbls] = await sequelize.query("SHOW TABLES LIKE 'inquiry_automation_actions'");
    if (tbls.length > 0) {
      console.log('[migrate-create-inquiry-automation-actions] ✓ already exists — skip');
      process.exit(0);
    }
    await sequelize.query(`
      CREATE TABLE inquiry_automation_actions (
        id INT NOT NULL AUTO_INCREMENT,
        idem_key VARCHAR(120) NOT NULL,
        ref VARCHAR(60) NOT NULL,
        kind VARCHAR(20) NOT NULL,
        action VARCHAR(20) NOT NULL,
        status_from VARCHAR(20) NULL,
        status_to VARCHAR(20) NULL,
        body_hash VARCHAR(64) NULL,
        body TEXT NULL,
        memo TEXT NULL,
        owner_answer VARCHAR(500) NULL,
        comment_id INT NULL,
        customer_key VARCHAR(64) NULL,
        notify_result VARCHAR(60) NOT NULL DEFAULT 'none',
        room VARCHAR(60) NULL,
        client_ip VARCHAR(64) NULL,
        createdAt DATETIME NOT NULL,
        updatedAt DATETIME NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY idem_key (idem_key),
        INDEX inquiry_automation_actions_ref_created_at (ref, createdAt),
        INDEX inquiry_automation_actions_customer_key_created_at (customer_key, createdAt)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('[migrate-create-inquiry-automation-actions] ✓ created');
    process.exit(0);
  } catch (e) {
    console.error('[migrate-create-inquiry-automation-actions] ✗', e.message);
    process.exit(1);
  }
})();
