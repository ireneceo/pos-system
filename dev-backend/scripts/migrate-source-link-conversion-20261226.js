/**
 * scripts/migrate-source-link-conversion-20261226.js — 상품 규격과 어긋난 «출처 연결» 의 환산 맞추기 (deploy · 멱등)
 *
 * 브랜드 상품의 규격을 고쳐도 연결의 환산이 옛 값에 남던 결함(services/sellerSpecFollow.js 머리말)의 지난 데이터 정리.
 * 운영 실측 2026-12-26 — 5줄: #2205 Beef·#2206 Seafood Portion 20→60 · #1269 K-Chili 1000→1(kg 재고) ·
 *   #1272 K-Bulgogi 100g 1000→100 · #1449 K-Kimchi Sauce 1→1000(g 재고).
 * 확정 전·안 받은 발주 줄도 같이 맞춘다(PO-R29-20261225-001 두 줄). 고치는 규칙은 화면 저장과 같은 함수.
 *
 * ⛔ 하지 않는 것: 현재고·장부 · 매장이 자기 재료에 붙인 연결 · 사람이 확인한 연결 · 단위가 환산 안 되는 쌍.
 * 사용: node scripts/migrate-source-link-conversion-20261226.js [--dry-run]  (드라이런 = 적용 + 증명 + 롤백)
 */
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');

const DRY = process.argv.includes('--dry-run');

(async () => {
  const models = require('../models');
  const { followProductSpec } = require('../services/sellerSpecFollow');
  const t = await sequelize.transaction();
  try {
    const rows = await sequelize.query(
      `SELECT DISTINCT s.seller_product_id AS id FROM ingredient_seller_products s
         JOIN ingredients i ON i.id = s.ingredient_id AND i.owner_type = 'brand' AND i.source_brand_product_id = s.seller_product_id
        WHERE s.seller_type = 'brand' AND s.buyer_restaurant_id IS NULL ORDER BY 1`,
      { type: QueryTypes.SELECT, transaction: t });
    const run = async () => {
      const out = [];
      for (const { id } of rows) out.push(...await followProductSpec({ models, sellerType: 'brand', productId: id, transaction: t }));
      return out;
    };
    const changed = await run();
    changed.forEach((c) => console.log(`   - 연결 #${c.link_id} «${c.name}» ${c.from} → ${c.to}${c.po_lines.length ? ` · 안 받은 발주 줄 ${c.po_lines.join(', ')}` : ''}`));
    const left = (await run()).length;
    console.log(`[source-link-conversion] 상품 ${rows.length} · 맞춤 ${changed.length} · 남음 ${left}${DRY ? ' (드라이런 — 롤백)' : ''}`);
    if (left) throw new Error(`증명 실패 — ${left}줄 남음`);
    if (DRY) await t.rollback(); else await t.commit();
    process.exit(0);
  } catch (e) {
    if (!t.finished) await t.rollback();
    console.error('[source-link-conversion] 실패 — 롤백:', e.message);
    process.exit(1);
  }
})();
