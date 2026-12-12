/**
 * Migration: orders.staff_meal_amount + orders.staff_meal_detail (스탭밀 한도 · 2026-12-11)
 *
 * 설계: docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §3 (Fable 설계 · Irene «권고대로 진행» 2026-12-11)
 *   staff_meal_amount — 이 주문에서 회사가 부담한 금액(NULL = 옛 주문 → 대표 결제수단 규칙으로 읽음)
 *   staff_meal_detail — 그때의 한도 규칙 + 사람별 내역(JSON 텍스트)
 *
 * 안전: 새 nullable 칸만 ADD COLUMN · 기존 행 무수정 · 백필 없음 · 멱등 · 끝나면 종료.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

async function addCol(col, ddl, after) {
  const [cols] = await sequelize.query(`SHOW COLUMNS FROM orders LIKE '${col}'`);
  if (cols.length > 0) { console.log(`  ✓ orders.${col} already exists — ${cols[0].Type}`); return; }
  const [afterCol] = await sequelize.query(`SHOW COLUMNS FROM orders LIKE '${after}'`);
  await sequelize.query(`ALTER TABLE orders ADD COLUMN ${col} ${ddl}${afterCol.length ? ` AFTER ${after}` : ''}`);
  console.log(`  ✓ orders.${col} added`);
}

(async () => {
  try {
    console.log('[migrate-staff-meal-allowance] Starting...');
    await addCol('staff_meal_amount', 'DECIMAL(10,2) NULL', 'amount_paid');
    await addCol('staff_meal_detail', 'TEXT NULL', 'staff_meal_amount');
    process.exit(0);
  } catch (e) {
    console.error('  ✗ Migration failed:', e.message);
    process.exit(1);
  }
})();
