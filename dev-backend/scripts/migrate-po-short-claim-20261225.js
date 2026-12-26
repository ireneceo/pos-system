// 받은 양 부족 «판매자 확인» (2026-12-25 Fable 설계 .claude/fable-design-20261225-po-short-seller-confirm.md §2)
//   purchase_orders.short_claim_state       — open | accepted | declined. NULL = 신고 없음 (ENUM 아님 — PurchaseOrderRefund.status 와 같은 방식)
//   purchase_orders.short_claim_at          — 구매자가 «덜 받은 채 끝냄» 을 누른 때
//   purchase_orders.short_claim_resolved_at — 판매자가 반영/그대로 둠을 누른 때
//   purchase_orders.short_claim_amount      — 반영 때 실제로 줄어든(또는 돌려줄) 금액. 반영 전 NULL
// 멱등 — 없을 때만 더한다. 백필 없음(옛 주문은 전부 신고 없음).
// Usage: node scripts/migrate-po-short-claim-20261225.js
const { sequelize } = require('../config/database');

(async () => {
  const has = async (col) => (await sequelize.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = :col`,
    { replacements: { col } }))[0].length > 0;
  for (const [col, ddl] of [
    ['short_claim_state', "VARCHAR(16) NULL DEFAULT NULL COMMENT 'open|accepted|declined — 구매자 부족 신고 (2026-12-25)'"],
    ['short_claim_at', 'DATETIME NULL DEFAULT NULL'],
    ['short_claim_resolved_at', 'DATETIME NULL DEFAULT NULL'],
    ['short_claim_amount', "DECIMAL(12,2) NULL DEFAULT NULL COMMENT '반영 때 줄어든/돌려줄 금액'"],
  ]) {
    if (await has(col)) { console.log(`= purchase_orders.${col} 이미 있음`); continue; }
    await sequelize.query(`ALTER TABLE \`purchase_orders\` ADD COLUMN \`${col}\` ${ddl}`);
    console.log(`+ purchase_orders.${col} 추가`);
  }
  console.log('Done.');
  process.exit(0);
})().catch(err => { console.error('Migration failed:', err); process.exit(1); });
