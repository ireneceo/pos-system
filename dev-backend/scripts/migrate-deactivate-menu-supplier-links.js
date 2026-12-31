/**
 * Migration: 매장 메뉴에 붙은 공급처 연결 끄기 (2026-12-15)
 * Irene «레스토랑관리자는 프로덕트(메뉴)가 발주대상이 될 수 없고 재고대상이 될 수 없는데» → «권고대로 진행해 줘»(끄기 승인)
 * 설계: .claude/fable-design-20261215-ra-menu-not-stock.md D4
 *
 * 매장 메뉴는 더는 발주·공급처 연결 대상이 아니다(서버 400 MENU_NOT_STOCK_ITEM). 남은 연결(product_id)은 아무도 안 읽는
 * 유령 줄이라 is_active=0 으로 끈다. 지우지 않는다(되돌릴 수 있음) · 브랜드(brand_product_id) 연결은 건드리지 않는다.
 * 운영 실측(2026-12-15 읽기): 3건 — #2077 Hotteok·#2078 Yakgwa(매장 10) · #1418 ADD Slice CHEESE(매장 8 · 공급처 연결 표의 줄, 메뉴 표 무접촉).
 *   세 물건 모두 같은 물건이 재고아이템으로 따로 있고, 이 연결로 들어온 재고는 0.
 *
 * 안전: UPDATE 하나 · 조건에 맞는 활성 줄만 · 멱등(두 번째부터 0건). process.exit 필수.
 * 사용: node scripts/migrate-deactivate-menu-supplier-links.js
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  try {
    const [rows] = await sequelize.query(
      'SELECT id, product_id FROM ingredient_seller_products WHERE product_id IS NOT NULL AND is_active = 1'
    );
    if (!rows.length) {
      console.log('[migrate-deactivate-menu-supplier-links] ✓ 켜진 메뉴 공급처 연결 0건 — skip');
      process.exit(0);
    }
    const [res] = await sequelize.query(
      'UPDATE ingredient_seller_products SET is_active = 0, updated_at = NOW() WHERE product_id IS NOT NULL AND is_active = 1'
    );
    console.log(`[migrate-deactivate-menu-supplier-links] ✓ 끈 연결 ${res.affectedRows ?? rows.length}건: ${rows.map((r) => `#${r.id}(메뉴 ${r.product_id})`).join(', ')}`);
    process.exit(0);
  } catch (e) {
    console.error('[migrate-deactivate-menu-supplier-links] ✗', e.message);
    process.exit(1);
  }
})();
