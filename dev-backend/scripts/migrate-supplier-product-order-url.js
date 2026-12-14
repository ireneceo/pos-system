/**
 * supplier_products.order_url 추가 (2026-12-14 · 작업방 3480e58b)
 *
 * 왜: 외부 공급업체 중 온라인으로 주문받는 곳(예: Mak'Cik)은 상품마다 그 업체 사이트의 주문 주소가 있다.
 *   Irene: «외부공급업체 중 온라인발주를 받는 곳에는 상품주문링크 넣어야 하는데 … Mak'Cik 여기에서 상품링크 넣어야 하거든 모든 레스토랑»
 *   발주 화면에서 그 주소를 눌러 바로 주문 페이지로 가게 한다. 판매자 상품 행의 속성이다(새 표 없음).
 *
 * 멱등: 이미 있으면 건너뛴다. 값은 채우지 않는다(사람이 넣는다).
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  const tag = '[migrate-supplier-product-order-url]';
  try {
    const q = `SELECT COUNT(*) c FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier_products' AND COLUMN_NAME = 'order_url'`;
    const [cols] = await sequelize.query(q);
    if (Number(cols[0].c) === 1) {
      console.log(`${tag} order_url already exists — skip`);
    } else {
      await sequelize.query(`
        ALTER TABLE supplier_products
          ADD COLUMN order_url VARCHAR(1000) NULL
          COMMENT '온라인 주문 주소 — 외부 공급업체 사이트의 이 상품 주문 페이지'
          AFTER invoice_name`);
      console.log(`${tag} order_url 추가 완료`);
    }
    const [check] = await sequelize.query(q);
    const [filled] = await sequelize.query(
      `SELECT COUNT(*) c FROM supplier_products WHERE order_url IS NOT NULL AND order_url <> ''`);
    console.log(`${tag} 검증: 칸 존재=${Number(check[0].c) === 1 ? 'YES' : 'NO'} · 채워진 행=${filled[0].c}`);
    if (Number(check[0].c) !== 1) { console.error(`${tag} ✗ 칸이 없다`); process.exit(1); }
    console.log(`${tag} ✓ done`);
    process.exit(0);
  } catch (e) {
    console.error(`${tag} 실패:`, e.message);
    process.exit(1);
  }
})();
