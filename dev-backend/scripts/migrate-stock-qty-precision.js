#!/usr/bin/env node
/**
 * 재고 수량 칸 소수 2자리 → 4자리 — 넓히기만 · 멱등 (2026-12-29 Fable 판정 M7)
 *   레시피 줄은 4자리인데 재고·장부가 2자리라 0.002 같은 차감이 0 으로 반올림됐다.
 *   지금 칸 정의를 읽어 정수·소수 자릿수가 모자랄 때만 바꾼다(NULL·기본값·설명은 그대로 옮긴다). 값은 바뀌지 않는다.
 *   돈 칸 · 발주 수량(purchase_order_items) · 최소재고(min_stock)는 대상이 아니다.
 */
require('dotenv/config');
const { sequelize } = require('../config/database');

const TAG = '[migrate-stock-qty-precision]';
const INT_DIGITS = 8;
const SCALE = 4;
const COLUMNS = [
  ['ingredients', 'current_stock'], ['ingredients', 'last_actual_stock'],
  ['restaurant_ingredient_stocks', 'current_stock'], ['restaurant_ingredient_stocks', 'last_actual_stock'],
  ['product_ingredients', 'current_stock'], ['product_ingredients', 'last_actual_stock'],
  ['products', 'current_stock'], ['brand_products', 'current_stock'], ['foodcourt_products', 'current_stock'],
  ['inventory_transactions', 'quantity_change'], ['inventory_transactions', 'stock_after'],
  ['inventory_batches', 'initial_quantity'], ['inventory_batches', 'remaining_quantity'],
  ['stock_take_items', 'theoretical_stock'], ['stock_take_items', 'actual_stock'], ['stock_take_items', 'variance'],
];

(async () => {
  try {
    for (const [table, column] of COLUMNS) {
      const [c] = await sequelize.query(
        `SELECT DATA_TYPE dt, NUMERIC_PRECISION p, NUMERIC_SCALE s, IS_NULLABLE nullable, COLUMN_DEFAULT def, COLUMN_COMMENT cm
           FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = :table AND column_name = :column`,
        { replacements: { table, column }, type: sequelize.QueryTypes.SELECT });
      if (!c) throw new Error(`${table}.${column} 칸이 없습니다`);
      if (c.dt !== 'decimal') throw new Error(`${table}.${column} 이 decimal 이 아닙니다(${c.dt})`);
      const scale = Math.max(Number(c.s), SCALE);
      const ints = Math.max(Number(c.p) - Number(c.s), INT_DIGITS);
      if (scale === Number(c.s) && ints === Number(c.p) - Number(c.s)) { console.log(`${TAG} ${table}.${column}: 이미 넓음`); continue; }
      await sequelize.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` DECIMAL(${ints + scale},${scale})`
        + `${c.nullable === 'NO' ? ' NOT NULL' : ' NULL'}${c.def !== null ? ` DEFAULT ${sequelize.escape(String(c.def))}` : ''}`
        + `${c.cm ? ` COMMENT ${sequelize.escape(c.cm)}` : ''}`);
      console.log(`${TAG} ${table}.${column}: DECIMAL(${c.p},${c.s}) → DECIMAL(${ints + scale},${scale})`);
    }
    await sequelize.close();
    process.exit(0);
  } catch (e) {
    console.error(`${TAG} 실패:`, e.message);
    try { await sequelize.close(); } catch {}
    process.exit(1);
  }
})();
