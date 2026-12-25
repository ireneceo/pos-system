// 일부 배송 «이어진 주문» (2026-12-25 Fable 설계 .claude/fable-design-20261225-partial-delivery-split.md §2-1)
//   purchase_orders.split_root_po_id — 이어진 주문이 가리키는 맨 처음 주문(사슬이 아니라 한 단). NULL = 보통 주문.
//   purchase_orders.split_seq        — 1,2,3… (번호 끝 «-B1» 의 숫자). 보통 주문은 NULL.
// 멱등 — 칸·인덱스는 없을 때만 더한다. 백필 없음(옛 주문은 전부 보통 주문).
// Usage: node scripts/migrate-po-split-20261225.js
const { sequelize } = require('../config/database');

(async () => {
  const has = async (col) => (await sequelize.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = :col`,
    { replacements: { col } }))[0].length > 0;
  for (const [col, ddl] of [
    ['split_root_po_id', "INT NULL DEFAULT NULL COMMENT '이어진 주문의 맨 처음 주문 id. NULL = 보통 주문 (2026-12-25)'"],
    ['split_seq', "SMALLINT NULL DEFAULT NULL COMMENT '이어진 주문 차례 1,2,3… (번호 끝 -B1)'"],
  ]) {
    if (await has(col)) { console.log(`= purchase_orders.${col} 이미 있음`); continue; }
    await sequelize.query(`ALTER TABLE \`purchase_orders\` ADD COLUMN \`${col}\` ${ddl}`);
    console.log(`+ purchase_orders.${col} 추가`);
  }
  const [idx] = await sequelize.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = 'split_root_po_id'`);
  if (idx.length) console.log('= 인덱스 이미 있음');
  else {
    await sequelize.query('CREATE INDEX `purchase_orders_split_root_po_id` ON `purchase_orders` (`split_root_po_id`)');
    console.log('+ 인덱스 추가');
  }
  console.log('Done.');
  process.exit(0);
})().catch(err => { console.error('Migration failed:', err); process.exit(1); });
