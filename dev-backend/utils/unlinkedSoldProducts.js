/**
 * «팔려도 재고가 줄지 않는» 브랜드 상품 — 판정 한 곳 (2026-12-30 Fable 판정
 *   `.claude/fable-design-20261230-product-vs-stock-unit.md` §2).
 *
 * 재고 상품(product_kind='stock')인데 재고아이템·레시피 연결이 없고 자체 재고도 0 이하이며, 이미 나간 적이 있는 것.
 *   출고(`routes/seller-orders.js` 자체 재고 분기)는 뺄 재고가 없으면 장부 줄도 안 남긴다 — 그래서 조용하다.
 *   운영 실례: «Glass Noddle 1kg» 4개가 나갔는데 어떤 재고도 줄지 않았다.
 * ⛔ 표시만 한다. 자동 연결·자동 생성 금지(docs/TRADE_STRUCTURE.md §2-1 · 연결은 사람이).
 * 쓰는 곳: 브랜드 상품 목록(`GET /brand-products`) · 인스펙션 ING-UNI-037.
 */
const { QueryTypes } = require('sequelize');

/** @returns {Promise<Array<{id:number, name:string}>>} productIds 를 주면 그 안에서만 */
async function listSoldWithoutStock(sequelize, { productIds = null } = {}) {
  if (productIds && productIds.length === 0) return [];
  return sequelize.query(
    `SELECT bp.id, bp.name FROM brand_products bp
      WHERE bp.is_active = 1 AND bp.product_kind = 'stock'
        AND bp.product_ingredient_id IS NULL AND bp.product_recipe_id IS NULL
        AND COALESCE(bp.current_stock, 0) <= 0
        ${productIds ? 'AND bp.id IN (:ids)' : ''}
        AND EXISTS (SELECT 1 FROM ingredient_seller_products m
                      JOIN purchase_order_items poi ON poi.ingredient_seller_product_id = m.id
                     WHERE m.seller_type = 'brand' AND m.seller_product_id = bp.id AND poi.shipped_at IS NOT NULL)
      ORDER BY bp.id`,
    { type: QueryTypes.SELECT, replacements: { ids: productIds || [] } }
  );
}

module.exports = { listSoldWithoutStock };
