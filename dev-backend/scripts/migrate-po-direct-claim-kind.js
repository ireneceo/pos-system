// 발주할 때 «선금» 신고 (2026-12-26 Fable 설계 .claude/fable-design-20261226-po-prepaid.md §1-0)
//   purchase_orders.direct_claim_kind — 'prepaid' = 결제만 했고 물건은 아직 · NULL = 지금까지의 뜻(받음+결제).
//   ENUM 아님(VARCHAR(20)) — 목록 교체 사고 없음.
// 멱등 — 칸이 없을 때만 더한다(2회차 영향 0). 백필 없음.
// Usage: node scripts/migrate-po-direct-claim-kind.js

const { sequelize } = require('../config/database');

(async () => {
  const [rows] = await sequelize.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = 'direct_claim_kind'`
  );
  if (rows.length > 0) {
    console.log('= purchase_orders.direct_claim_kind 이미 있음');
  } else {
    await sequelize.query(
      "ALTER TABLE `purchase_orders` ADD COLUMN `direct_claim_kind` VARCHAR(20) NULL DEFAULT NULL COMMENT '신고 종류: prepaid=선금(아직 안 받음) · NULL=받음+결제 · 2026-12-26'"
    );
    console.log('+ purchase_orders.direct_claim_kind 추가');
  }
  console.log('Done.');
  process.exit(0);
})().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
