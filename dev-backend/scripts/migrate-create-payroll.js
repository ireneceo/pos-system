/**
 * Migration: 급여 관리 표 4개 (레스토랑 · 출퇴근·휴가와 한 몸).
 *
 * 설계: .claude/fable-design-20261205-payroll.md §5 (Fable 설계 2026-12-05).
 * 안전: 새 표만 SHOW TABLES 확인 후 CREATE · 기존 표·ENUM 변경 0 · 종류 칸은 VARCHAR(코드에서 검사) · 멱등 · process.exit 필수.
 *
 * 사용: node scripts/migrate-create-payroll.js
 */

require('dotenv').config();
const { sequelize } = require('../config/database');

const TABLES = {
  staff_pay_settings: `
    CREATE TABLE staff_pay_settings (
      user_id INT NOT NULL,
      restaurant_id INT NOT NULL,
      pay_type VARCHAR(10) NOT NULL DEFAULT 'monthly',
      monthly_amount DECIMAL(12,2) NULL,
      hourly_rate DECIMAL(12,2) NULL,
      incentive_pct DECIMAL(6,3) NOT NULL DEFAULT 0,
      statutory_defaults TEXT NULL,
      opening_balance DECIMAL(12,2) NOT NULL DEFAULT 0,
      id_number VARCHAR(40) NULL,
      epf_number VARCHAR(40) NULL,
      tax_number VARCHAR(40) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      updated_by INT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (user_id),
      INDEX staff_pay_settings_rest (restaurant_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  payroll_months: `
    CREATE TABLE payroll_months (
      id INT NOT NULL AUTO_INCREMENT,
      restaurant_id INT NOT NULL,
      month CHAR(7) NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'open',
      sales TEXT NULL,
      issue_date DATE NULL,
      finalized_by INT NULL,
      finalized_at DATETIME NULL,
      reopened_by INT NULL,
      reopened_at DATETIME NULL,
      reopen_reason VARCHAR(300) NULL,
      reopen_log TEXT NULL,
      facts_fingerprint CHAR(64) NULL,
      warnings_ack TEXT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY payroll_month_rest_month (restaurant_id, month)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  payroll_lines: `
    CREATE TABLE payroll_lines (
      id INT NOT NULL AUTO_INCREMENT,
      payroll_month_id INT NOT NULL,
      restaurant_id INT NOT NULL,
      user_id INT NOT NULL,
      staff_confirm VARCHAR(8) NULL,
      staff_confirm_note VARCHAR(300) NULL,
      staff_confirm_at DATETIME NULL,
      dismissed_suggestions TEXT NULL,
      snapshot MEDIUMTEXT NULL,
      base_amount DECIMAL(12,2) NULL,
      incentive_amount DECIMAL(12,2) NULL,
      earnings_total DECIMAL(12,2) NULL,
      deductions_total DECIMAL(12,2) NULL,
      net_amount DECIMAL(12,2) NULL,
      finalized_at DATETIME NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY payroll_line_month_user (payroll_month_id, user_id),
      INDEX payroll_line_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  payroll_items: `
    CREATE TABLE payroll_items (
      id INT NOT NULL AUTO_INCREMENT,
      payroll_line_id INT NOT NULL,
      restaurant_id INT NOT NULL,
      user_id INT NOT NULL,
      kind VARCHAR(14) NOT NULL,
      code VARCHAR(20) NULL,
      label VARCHAR(80) NULL,
      amount DECIMAL(12,2) NOT NULL,
      item_date DATE NULL,
      method VARCHAR(8) NULL,
      note VARCHAR(300) NULL,
      source VARCHAR(12) NOT NULL DEFAULT 'manual',
      voided_at DATETIME NULL,
      voided_by INT NULL,
      void_reason VARCHAR(300) NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (id),
      INDEX payroll_item_line (payroll_line_id),
      INDEX payroll_item_user_kind (user_id, kind)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
};

(async () => {
  try {
    for (const [name, ddl] of Object.entries(TABLES)) {
      const [t] = await sequelize.query(`SHOW TABLES LIKE '${name}'`);
      if (t.length) { console.log(`= ${name} exists`); continue; }
      await sequelize.query(ddl);
      console.log(`+ ${name} created`);
    }
    console.log('payroll migration done');
    process.exit(0);
  } catch (e) {
    console.error('payroll migration failed:', e.message);
    process.exit(1);
  }
})();
