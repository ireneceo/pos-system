// 승인 매장의 «이미 사 왔고 결제함» 신고 (2026-11-30 Fable 설계 .claude/fable-design-20261130-po-approval-paid-flag.md §1)
//   purchase_orders.direct_claim_method / direct_claim_at / direct_claim_by_user_id / direct_claim_note
//   — 직원이 초안 «Receive + pay» 를 승인 요청으로 보낼 때 적는다. 돈·재고는 오너 승인 순간에 기록된다.
//   method 는 ENUM 이 아니라 VARCHAR(20) — 서버가 PAYMENT_METHODS 로 검증한다(ENUM 소거·parity 회피).
//
// 멱등 — 칸이 없을 때만 더한다(2회차 영향 0). 백필 없음(기존 발주 = 신고 없음 = NULL).
// 운영 sync 는 안전모드라 칸을 안 넣는다 → 이 전용 마이그가 필수(registry deploy).
// Usage: node scripts/migrate-po-direct-claim.js

const { sequelize } = require('../config/database');

const COLUMNS = [
  ['direct_claim_method', "VARCHAR(20) NULL DEFAULT NULL COMMENT '직접 구매 신고 결제수단(승인 때 기록) · 2026-11-30'"],
  ['direct_claim_at', "DATETIME NULL DEFAULT NULL COMMENT '직접 구매 신고 시각 = 승인 때 paid_at'"],
  ['direct_claim_by_user_id', "INT NULL DEFAULT NULL COMMENT '직접 구매 신고자 = 승인 때 paid_by_user_id'"],
  ['direct_claim_note', "VARCHAR(255) NULL DEFAULT NULL COMMENT '직접 구매 신고 메모(결제 창 사유)'"],
];

(async () => {
  for (const [name, def] of COLUMNS) {
    const [rows] = await sequelize.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = ?`,
      { replacements: [name] }
    );
    if (rows.length > 0) {
      console.log(`= purchase_orders.${name} 이미 있음`);
    } else {
      await sequelize.query(`ALTER TABLE \`purchase_orders\` ADD COLUMN \`${name}\` ${def}`);
      console.log(`+ purchase_orders.${name} 추가`);
    }
  }
  console.log('Done.');
  process.exit(0);
})().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
