#!/usr/bin/env node
/**
 * 재고 부족 기록 표 stock_shortfalls 만들기 — 멱등 · 빈 채 시작(지난 주문 소급 없음)
 *   2027-01-01 Fable 설계 .claude/fable-design-20270101-stock-shortfall-first-month.md §2-1 · FK·ENUM 없음
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

const TAG = '[migrate-stock-shortfalls]';
(async () => {
  try {
    const [had] = await sequelize.query("SHOW TABLES LIKE 'stock_shortfalls'");
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS stock_shortfalls (
        id BIGINT NOT NULL AUTO_INCREMENT,
        restaurant_id INT NOT NULL,
        order_id INT NULL,
        ingredient_id INT NULL,
        product_id INT NULL,
        quantity DECIMAL(12,4) NOT NULL COMMENT '못 뺀 양(양수 · 재고 단위)',
        unit VARCHAR(20) NULL,
        unit_cost DECIMAL(12,4) NULL,
        base_quantity DECIMAL(12,4) NULL,
        cost_value DECIMAL(12,2) NULL COMMENT '양수 = quantity ÷ base_quantity × unit_cost · 원가 모르면 NULL',
        notes VARCHAR(255) NULL,
        created_at DATETIME NOT NULL,
        PRIMARY KEY (id),
        INDEX idx_ss_restaurant_created (restaurant_id, created_at),
        INDEX idx_ss_order (order_id),
        INDEX idx_ss_ingredient_created (ingredient_id, created_at),
        INDEX idx_ss_product (product_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log(`${TAG} ${had.length ? '이미 있음 — 변경 0' : '표 만듦'}`);
    process.exit(0);
  } catch (e) {
    console.error(`${TAG} 실패:`, e.message);
    process.exit(1);
  }
})();
