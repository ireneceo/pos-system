/**
 * Ingredient ↔ Seller-Product mapping + seller catalog search
 * Sprint 3 (Supply Chain Design 3)
 *
 * 5 endpoints — all require authenticateToken + requireBuyerRole
 *
 *   GET    /api/ingredients/:ingredientId/seller-sources
 *   POST   /api/ingredients/:ingredientId/seller-sources
 *   PUT    /api/ingredient-seller-products/:id
 *   DELETE /api/ingredient-seller-products/:id
 *   GET    /api/seller-catalog
 */

const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const {
  IngredientSellerProduct,
  Ingredient,
  SupplierContract,
  SupplierProduct,
  SupplierProductCategory,
  SystemProduct,
  BrandProduct,
  FoodcourtProduct
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { parseMinOrderQty } = require('../utils/quantity');
const { sanitizeString } = require('../middleware/validation');
const { readableIngredient, sellerLinkWritable, sellerLinkVisibleWhere } = require('../utils/brandStockAccess');
const { parseConversion, propagateToOpenPoLines, buildConfirmationFields, conversionStatusFor, ConversionError } = require('../services/sellerLinkConversion');
const { sequelize } = require('../config/database');

router.use(['/ingredients', '/ingredient-seller-products', '/seller-catalog'], authenticateToken, requireBuyerRole);

const VALID_SELLER_TYPES = ['system_admin', 'brand', 'foodcourt', 'supplier'];

/**
 * 재고아이템 접근 — 읽기와 쓰기를 나눈다 (utils/brandStockAccess.js 가 단일 소스).
 *
 *   읽기(GET seller-sources): 매장은 자기 재료 ∪ **부모 브랜드 재료** — 브랜드가 붙여둔
 *     공급처를 매장이 그대로 보고 발주해야 하기 때문(계약은 supplierAccess 가 상속 처리).
 *   쓰기(POST/PUT/DELETE): 소유자 본인 + (2026-10-04) 브랜드 재료에는 소속 매장이 **자기 연결**을
 *     붙인다(buyer_restaurant_id = 그 매장, 형제 매장엔 안 보임). 공용 연결·형제 연결은 403.
 *     판정은 brandStockAccess.sellerLinkWritable 한 곳.
 */
const readableIngredientForBuyer = (ingredientId, buyerEntity) => readableIngredient(ingredientId, buyerEntity);

/**
 * 연결 쓰기 대상. 허용이면 { ing, buyerRestaurantId }. 읽기는 되는데 쓰기가 안 되는 경우
 * (공용 연결·형제 매장 연결)를 403 으로 구분해 돌려준다.
 */
async function sellerLinkWritableOr403(ingredientId, buyerEntity, linkRow, res) {
  const writable = await sellerLinkWritable(ingredientId, buyerEntity, linkRow);
  if (writable) return writable;
  const readable = await readableIngredient(ingredientId, buyerEntity);
  if (readable) {
    res.status(403).json({
      success: false,
      code: 'SELLER_LINK_NOT_YOURS',
      message: 'This supplier link belongs to your brand or another store. You can only change links your store added.'
    });
    return null;
  }
  res.status(404).json({ success: false, message: 'Ingredient not found' });
  return null;
}

// Delegates to the shared effective-contract resolver so a restaurant can order from an
// external supplier registered by its parent brand (brand contract inheritance). (Fable 2026-07-05)
const { findEffectiveContract } = require('../utils/supplierAccess');
async function findActiveSupplierContract(supplierCompanyId, buyerEntity) {
  return findEffectiveContract(supplierCompanyId, buyerEntity);
}

// ============================================
// 10. GET /api/ingredients/:ingredientId/seller-sources
// ============================================
router.get('/ingredients/:ingredientId/seller-sources', async (req, res) => {
  try {
    const ingredientId = parseInt(req.params.ingredientId, 10);
    if (!Number.isFinite(ingredientId)) {
      return res.status(404).json({ success: false, message: 'Ingredient not found' });
    }
    const ing = await readableIngredientForBuyer(ingredientId, req.buyerEntity);
    if (!ing) {
      return res.status(404).json({ success: false, message: 'Ingredient not found' });
    }

    const sources = await IngredientSellerProduct.findAll({
      where: { [Op.and]: [{ ingredient_id: ingredientId }, sellerLinkVisibleWhere(ing, req.buyerEntity)] },
      order: [['is_preferred', 'DESC'], ['unit_price', 'ASC']]
    });

    // Attach the supplier's own sale-product identity (name + SKU) alongside our
    // internal ingredient name/code. paranoid:false keeps historical products
    // resolvable. Design P0-1 (RA parallel to BG product-ingredients).
    const SupplierProduct = require('../models/SupplierProduct');
    const spIds = [...new Set(sources.filter(r => r.seller_type === 'supplier' && r.seller_product_id).map(r => r.seller_product_id))];
    const spMap = spIds.length
      ? Object.fromEntries((await SupplierProduct.findAll({ where: { id: spIds }, attributes: ['id', 'name', 'sku', 'unit', 'base_quantity', 'package_unit', 'order_mode'], paranoid: false })).map(s => [s.id, s]))
      : {};
    // 가격 이력 (설계 §6) — 목록 1회에 그룹 쿼리 1개. 라인마다 호출하지 않는다.
    const { priceHistoryForMappings, trendAgainst } = require('../services/priceHistory');
    const histories = await priceHistoryForMappings(sources.map(r => r.id), req.buyerEntity);

    const data = sources.map(r => {
      const j = r.toJSON();
      const sp = r.seller_type === 'supplier' ? spMap[r.seller_product_id] : null;
      const h = histories.get(r.id) || null;
      return {
        ...j,
        seller_product_name: sp?.name || null,
        seller_product_sku: sp?.sku || null,
        // 판매 상품 규격 «10 kg/BOX» (2026-09-11 Irene 「모든 아이템 정보에 다 똑같이」) — 연결 표에는 같은 이름 칸이 없다
        seller_unit: sp?.unit ?? null,
        base_quantity: sp?.base_quantity != null ? parseFloat(sp.base_quantity) : null,
        seller_package_unit: sp?.package_unit ?? null,
        order_mode: sp?.order_mode || null,
        ...conversionStatusFor({
          unit_conversion: parseFloat(j.unit_conversion),
          seller_unit: sp?.unit ?? null,
          base_quantity: sp?.base_quantity != null ? parseFloat(sp.base_quantity) : 1,
          order_mode: sp?.order_mode || 'pack',
          conversion_confirmed_at: j.conversion_confirmed_at,
          conversion_confirmed_pair: j.conversion_confirmed_pair
        }, ing),
        // 지난번 실제로 낸 값 대비 지금 가격 — 화면은 ▲/▼/— 로만 표시한다(RA 기하 글리프 표준)
        price_history: h ? { ...h, ...trendAgainst(j.unit_price, h) } : null
      };
    });
    await require('../utils/poSellerProductActive').attachSellerProductActive(data, req.buyerEntity);   // 꺼진 상품·공급업체 표시(D85)

    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /seller-sources error:', err);
    res.status(500).json({ success: false, message: 'Failed to load seller sources' });
  }
});

// ============================================
// 11. POST /api/ingredients/:ingredientId/seller-sources
// ============================================
router.post('/ingredients/:ingredientId/seller-sources', async (req, res) => {
  try {
    const ingredientId = parseInt(req.params.ingredientId, 10);
    if (!Number.isFinite(ingredientId)) {
      return res.status(404).json({ success: false, message: 'Ingredient not found' });
    }
    const w = await sellerLinkWritableOr403(ingredientId, req.buyerEntity, null, res);
    if (!w) return; // 403 / 404 는 헬퍼가 응답
    const buyerRestaurantId = w.buyerRestaurantId;

    const {
      seller_type,
      seller_entity_id,
      seller_product_id,
      unit_price,
      unit_conversion,
      min_order_quantity,
      lead_time_days,
      is_preferred,
      notes
    } = req.body;

    if (!VALID_SELLER_TYPES.includes(seller_type)) {
      return res.status(400).json({ success: false, message: 'Invalid seller_type' });
    }
    const sellerProductId = parseInt(seller_product_id, 10);
    if (!Number.isFinite(sellerProductId)) {
      return res.status(400).json({ success: false, message: 'seller_product_id is required' });
    }
    const price = parseFloat(unit_price);
    if (!(price >= 0)) {
      return res.status(400).json({ success: false, message: 'unit_price must be >= 0' });
    }

    if (seller_type === 'supplier') {
      const supplierId = parseInt(seller_entity_id, 10);
      if (!Number.isFinite(supplierId)) {
        return res.status(400).json({ success: false, message: 'seller_entity_id is required for supplier' });
      }
      const contract = await findActiveSupplierContract(supplierId, req.buyerEntity);
      if (!contract) {
        return res.status(400).json({
          success: false,
          code: 'NO_ACTIVE_CONTRACT',
          message: 'No active contract with this supplier'
        });
      }
      // 상품이 그 업체 것이고, 전용이면 이 손님이 대상인가(2026-11-28 Fable 게이트 F2 · utils/supplierProductAudience.js)
      const linkable = await require('../utils/supplierProductAudience')
        .assertSupplierProductLinkable(supplierId, sellerProductId, [req.buyerEntity]);
      if (!linkable.ok) return res.status(linkable.status).json(linkable.body);
    }

    // If preferred=true, demote others — 같은 범위(공용 / 이 매장 연결) 안에서만.
    //   매장이 자기 연결을 우선으로 해도 형제 매장이 보는 공용 연결은 그대로여야 한다.
    if (is_preferred) {
      await IngredientSellerProduct.update(
        { is_preferred: false },
        { where: { ingredient_id: ingredientId, buyer_restaurant_id: buyerRestaurantId } }
      );
    }

    const created = await IngredientSellerProduct.create({
      ingredient_id: ingredientId,
      buyer_restaurant_id: buyerRestaurantId,
      seller_type,
      seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null,
      seller_product_id: sellerProductId,
      unit_price: price,
      unit_conversion: parseFloat(unit_conversion) || 1,
      // 소수 보존 — measure 모드 "최소 0.5kg". parseInt 절삭 금지(utils/quantity 참조)
      min_order_quantity: parseMinOrderQty(min_order_quantity),
      lead_time_days: parseInt(lead_time_days, 10) || 0,
      is_preferred: !!is_preferred,
      is_active: true,
      notes: notes ? sanitizeString(String(notes)).slice(0, 255) : null
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    console.error('POST /seller-sources error:', err);
    res.status(500).json({ success: false, message: 'Failed to create seller source' });
  }
});

// ============================================
// 12. PUT /api/ingredient-seller-products/:id
// ============================================
router.put('/ingredient-seller-products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Seller source not found' });
    }
    const isp = await IngredientSellerProduct.findByPk(id);
    if (!isp) {
      return res.status(404).json({ success: false, message: 'Seller source not found' });
    }
    // IDOR via ingredient ownership + 연결 범위 (공용·형제 매장 연결은 403)
    const w = await sellerLinkWritableOr403(isp.ingredient_id, req.buyerEntity, isp, res);
    if (!w) return;
    const ing = w.ing;

    const { unit_price, is_preferred, is_active, notes, unit_conversion, min_order_quantity, lead_time_days } = req.body;
    const updates = {};
    if (unit_price !== undefined) {
      const p = parseFloat(unit_price);
      if (!(p >= 0)) {
        return res.status(400).json({ success: false, message: 'unit_price must be >= 0' });
      }
      updates.unit_price = p;
    }
    if (unit_conversion !== undefined) {
      // ⛔ 옛 코드는 `parseFloat(x) || 1` 이었다 — 0·빈값·글자가 조용히 1 로 저장돼
      //    「1 박스 = 1 개」라는 틀린 사실이 소리 없이 들어갔다. 이제 거절한다.
      try {
        updates.unit_conversion = parseConversion(unit_conversion);
      } catch (e) {
        if (e instanceof ConversionError) return res.status(400).json({ success: false, message: e.message });
        throw e;
      }
    }
    if (min_order_quantity !== undefined) updates.min_order_quantity = parseMinOrderQty(min_order_quantity);
    if (lead_time_days !== undefined) updates.lead_time_days = parseInt(lead_time_days, 10) || 0;
    if (is_active !== undefined) updates.is_active = !!is_active;
    if (notes !== undefined) updates.notes = notes ? sanitizeString(String(notes)).slice(0, 255) : null;

    if (is_preferred !== undefined) {
      updates.is_preferred = !!is_preferred;
      if (is_preferred) {
        await IngredientSellerProduct.update(
          { is_preferred: false },
          { where: { ingredient_id: isp.ingredient_id, buyer_restaurant_id: isp.buyer_restaurant_id, id: { [Op.ne]: id } } }
        );
      }
    }

    // 저장 = 확인 (2026-09-17 Fable 설계 B1). 값이 1 이어도 「사람이 그렇게 정했다」로 남긴다 —
    //   그래야 「업체의 개 = 우리 팩」처럼 답이 1 인 행이 검사 목록에서 빠진다.
    //   가격만 고치는 저장이면 확인 칸은 건드리지 않는다.
    let poLinesUpdated = 0;
    if (updates.unit_conversion !== undefined) {
      try {
        Object.assign(updates, await buildConfirmationFields({ models: require('../models'), link: isp, userId: req.user?.id }));
      } catch (e) {
        if (e instanceof ConversionError) return res.status(400).json({ success: false, message: e.message });
        throw e;
      }
    }

    // 저장과 발주줄 반영은 **한 묶음**이어야 한다 (2026-09-17 Fable 게이트 R1).
    //   따로 돌면 전파가 중간에 실패했을 때 「연결은 새 값 · 발주줄은 옛 값」으로 갈라진 채 500 이 난다.
    if (updates.unit_conversion !== undefined) {
      await sequelize.transaction(async (t) => {
        await isp.update(updates, { transaction: t });
        // 이미 만들어 둔 발주 중 **아직 받지 않은 줄**만 새 값으로 맞춘다(설계 B3).
        //   값이 실제로 바뀔 때만 — 1 을 1 로 확인하면 전파 0건이다.
        poLinesUpdated = await propagateToOpenPoLines({
          models: require('../models'), linkId: isp.id, conversion: updates.unit_conversion, transaction: t
        });
      });
    } else {
      await isp.update(updates);
    }

    // ── 비어 있던 원가만 채운다 (2026-09-02) ──────────────────────────────────
    // 운영 실측: 단가 0 인 활성 링크 100건, 그중 99건은 **재료 원가도 0** 이다.
    //   가격 0 인 공급업체 상품으로 재료를 만들 때 그 0 이 원가로 한 번 복사되고
    //   (ingredients.js:278 등) 그 뒤 아무도 다시 계산하지 않아 그대로 굳은 것이다.
    // 그래서 링크 가격을 0 → 실제 값으로 **고칠 때** 비어 있던 원가를 따라가게 한다.
    //   ⛔ 0 이 아닌 원가는 절대 덮지 않는다 — 0 은 "결정 없음", 값이 있으면 "사람이 정한 것"이다.
    //      (같은 원칙: 브랜드 동기화가 사람 결정을 덮지 않게 한 2026-09-02 수정)
    //   선호 공급처일 때만 — 비선호 링크 가격이 대표 원가를 바꾸면 안 된다.
    let costFilled = null;
    //   매장이 브랜드 재료에 붙인 연결이면 건너뛴다 — 재료 원가는 브랜드 것이고 매장 원가는 오버레이다.
    if (updates.unit_price > 0 && isp.is_preferred && w.buyerRestaurantId == null) {
      const currentCost = parseFloat(ing.unit_cost);
      if (!(currentCost > 0)) {
        await ing.update({ unit_cost: updates.unit_price });
        costFilled = updates.unit_price;
      }
    }

    res.json({ success: true, data: isp,
      ...(costFilled != null ? { ingredient_cost_filled: costFilled } : {}),
      po_lines_updated: poLinesUpdated });
  } catch (err) {
    console.error('PUT /ingredient-seller-products/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to update seller source' });
  }
});

// ============================================
// 13. DELETE /api/ingredient-seller-products/:id
// ============================================
router.delete('/ingredient-seller-products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Seller source not found' });
    }
    const isp = await IngredientSellerProduct.findByPk(id);
    if (!isp) {
      return res.status(404).json({ success: false, message: 'Seller source not found' });
    }
    const w = await sellerLinkWritableOr403(isp.ingredient_id, req.buyerEntity, isp, res);
    if (!w) return;

    await isp.destroy();
    res.json({ success: true, message: 'Seller source deleted' });
  } catch (err) {
    console.error('DELETE /ingredient-seller-products/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete seller source' });
  }
});

// ============================================
// 14. GET /api/seller-catalog
// ============================================
router.get('/seller-catalog', async (req, res) => {
  try {
    const sellerType = req.query.seller_type;
    const sellerEntityId = req.query.seller_entity_id ? parseInt(req.query.seller_entity_id, 10) : null;
    const search = req.query.search ? String(req.query.search).trim() : '';
    if (!VALID_SELLER_TYPES.includes(sellerType)) {
      return res.status(400).json({ success: false, message: 'Invalid seller_type' });
    }

    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const term = search ? `%${search}%` : null;

    if (sellerType === 'supplier') {
      if (!Number.isFinite(sellerEntityId)) {
        return res.status(400).json({ success: false, message: 'seller_entity_id required for supplier' });
      }
      const contract = await findActiveSupplierContract(sellerEntityId, req.buyerEntity);
      if (!contract) {
        return res.status(400).json({
          success: false,
          code: 'NO_ACTIVE_CONTRACT',
          message: 'No active contract with this supplier'
        });
      }
      // 전용 상품은 그 손님에게만(2026-11-28 · utils/supplierProductAudience.js)
      const where = { supplier_company_id: sellerEntityId, is_active: true,
        [Op.and]: [require('../utils/supplierProductAudience').audienceWhere(req.buyerEntity)] };
      if (term) {
        where[Op.or] = [
          { name: { [Op.like]: term } },
          { sku: { [Op.like]: term } },
          { description: { [Op.like]: term } }
        ];
      }
      const products = await SupplierProduct.findAll({
        where,
        include: [{ model: SupplierProductCategory, as: 'category', attributes: ['id', 'name'], required: false }],
        order: [['sort_order', 'ASC'], ['name', 'ASC']],
        limit
      });
      return res.json({ success: true, data: products });
    }

    if (sellerType === 'brand') {
      if (!Number.isFinite(sellerEntityId)) {
        return res.status(400).json({ success: false, message: 'seller_entity_id required for brand' });
      }
      const where = { owner_user_id: sellerEntityId, is_active: true };
      if (term) {
        where[Op.or] = [
          { name: { [Op.like]: term } },
          { sku: { [Op.like]: term } },
          { description: { [Op.like]: term } }
        ];
      }
      const products = await BrandProduct.findAll({ where, limit, order: [['name', 'ASC']] });
      return res.json({ success: true, data: products });
    }

    if (sellerType === 'foodcourt') {
      if (!Number.isFinite(sellerEntityId)) {
        return res.status(400).json({ success: false, message: 'seller_entity_id required for foodcourt' });
      }
      const where = { foodcourt_id: sellerEntityId, is_active: true };
      if (term) {
        where[Op.or] = [
          { name: { [Op.like]: term } },
          { sku: { [Op.like]: term } },
          { description: { [Op.like]: term } }
        ];
      }
      const products = await FoodcourtProduct.findAll({ where, limit, order: [['sort_order', 'ASC'], ['name', 'ASC']] });
      return res.json({ success: true, data: products });
    }

    if (sellerType === 'system_admin') {
      const where = { is_active: true };
      if (term) {
        where[Op.or] = [
          { name: { [Op.like]: term } },
          { sku: { [Op.like]: term } },
          { description: { [Op.like]: term } }
        ];
      }
      const products = await SystemProduct.findAll({ where, limit, order: [['name', 'ASC']] });
      return res.json({ success: true, data: products });
    }

    res.status(400).json({ success: false, message: 'Unsupported seller_type' });
  } catch (err) {
    console.error('GET /api/seller-catalog error:', err);
    res.status(500).json({ success: false, message: 'Failed to load seller catalog' });
  }
});

module.exports = router;
