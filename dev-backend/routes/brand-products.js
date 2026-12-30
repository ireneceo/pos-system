const express = require('express');
const stockLedger = require('../services/stockLedger');
const router = express.Router();
const {
  BrandProduct,
  BrandProductCategory,
  BrandProductOptionGroup,
  BrandProductOption,
  BrandProductOptionIngredient,
  BrandProductOptionGroupProduct,
  Brand,
  Ingredient,
  Recipe,
  RecipeIngredient,
  ProductRecipe,
  ProductIngredient
} = require('../models');
// 재고아이템 다이렉트 include 용 — 위 구조분해에 이름이 없어 별칭으로 따로 가져온다
// (`ProductIngredient` 라는 이름은 파일 안에서 지역 require 로 이미 여러 번 쓰이고 있어 충돌을 피한다).
const { ProductIngredient: ProductIngredientModel } = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { isBrandManager } = require('../middleware/recipeAuth');
const { requireBGScope, applyBGFilter, assertBGOwnsRow } = require('../middleware/brandScope');
const { requireBrandUserModule } = require('../middleware/requireModule');
const { normalizeImageField } = require('../utils/imageProcessor');
const { sanitizeString } = require('../middleware/validation');
const { findTooLong, tooLongFromDbError, maxLengthOf, cutChars } = require('../utils/fieldLimits');
const FIELD_LABELS = { name: 'Product name', sku: 'SKU' };
// 상품 창이 연결된 재고아이템의 원가·재고를 보여 주고 고친다 — 목록·상세가 같은 칸을 내려준다
// (2026-10-22 Fable 설계 D3 · .claude/fable-design-20261021-product-form-cost-stock.md).
const STOCK_ITEM_ATTRS = ['id', 'name', 'unit', 'base_quantity', 'package_unit', 'package_quantity', 'unit_cost', 'current_stock'];

// P0-3 Wave B: 브랜드 상품 관리(카탈로그/카테고리/옵션그룹/상품레시피)는 Advanced(brand_products).
// BG 유저 스코프 경로만 게이트 — 레스토랑이 브랜드 카탈로그를 읽는 `/brands/:brandId/products`(별도 prefix)는
// 비차단. authenticateToken 선행(per-route 와 중복돼도 idempotent), 데모/System Admin bypass.
// 주문 방식 — 'pack'=개수로, 'measure'=무게·부피로(소수 허용). 공급업체 축과 같은 값.
const ORDER_MODES = ['pack', 'measure'];
// 상품 종류 (2026-09-13) — stock 재고/배송 · made_to_order 재고없음/배송 · service 재고없음/배송없음.
// 단일 기준은 models/BrandProduct.js 의 ENUM. 여기 목록은 저장 허용값 검사용이다.
const PRODUCT_KINDS = ['stock', 'made_to_order', 'service'];


/**
 * 재고아이템 다이렉트 연결 검증 — 프로덕트 = 재고아이템 (docs/TRADE_STRUCTURE.md §2-1).
 *
 * 규칙 (Irene 2026-09-04): 프로덕트는 **재고아이템 하나** 또는 **레시피** 중 하나에만 붙는다.
 * 둘 다 오면 어느 쪽으로 재고를 뺄지 알 수 없으므로 저장을 거부한다.
 *
 * @returns {{ok:true, patch:object} | {ok:false, status:number, body:object}}
 */
async function resolveDirectLink(body, current, ownerUserId) {
  const { ProductIngredient } = require('../models');
  const hasDirect = Object.prototype.hasOwnProperty.call(body, 'product_ingredient_id');
  const hasRecipe = Object.prototype.hasOwnProperty.call(body, 'product_recipe_id');

  const bodyDirect = hasDirect ? (body.product_ingredient_id || null) : null;
  const bodyRecipe = hasRecipe ? (body.product_recipe_id || null) : null;

  // ⚠ 배타 판정은 **이번 요청에 둘 다 실렸을 때만** 한다.
  //   기존에 걸려 있던 값까지 세면, 레시피가 있던 것을 재고아이템으로 **바꾸는** 정상 동작이
  //   전부 400 이 된다(2026-09-04 실측: 기존 레시피 프로덕트에 다이렉트를 걸면 저장이 막혔다).
  //   한쪽을 세우면 다른 쪽은 비운다 — 그게 "둘 중 하나"를 지키는 방식이다.
  if (bodyDirect && bodyRecipe) {
    return { ok: false, status: 400, body: { success: false, code: 'LINK_EXCLUSIVE',
      message: 'A product links to a stock item OR a recipe — not both.' } };
  }

  const nextDirect = bodyDirect || (hasRecipe && bodyRecipe ? null : (hasDirect ? null : (current ? current.product_ingredient_id : null)));
  const nextRecipe = bodyRecipe || (hasDirect && bodyDirect ? null : (hasRecipe ? null : (current ? current.product_recipe_id : null)));

  const patch = {};
  if (hasDirect || hasRecipe) {
    // 한쪽을 세우면 다른 쪽은 반드시 비운다 — 남겨두면 "둘 다"가 다시 생긴다.
    patch.product_ingredient_id = nextDirect;
    patch.product_recipe_id = nextRecipe;
  }

  if (nextDirect) {
    const si = await ProductIngredient.findByPk(nextDirect);
    if (!si) {
      return { ok: false, status: 400, body: { success: false, code: 'STOCK_ITEM_NOT_FOUND',
        message: 'Stock item not found.' } };
    }
    // 소유 검증 — 남의 재고아이템에 붙이지 못하게. **fail-closed**:
    // `owner_user_id` 가 비어 있으면 주인을 확인할 수 없으므로 거부한다(Fable 2026-09-04).
    // 테넌트 경계는 조용히 열어두지 않는다 — 운영에 주인 없는 행이 있으면 그건 백필 대상이다.
    // (실측 dev: product_ingredients 27건 중 owner_user_id null 0건.)
    if (!si.owner_user_id || !ownerUserId || String(si.owner_user_id) !== String(ownerUserId)) {
      return { ok: false, status: 400, body: { success: false, code: 'STOCK_ITEM_NOT_OWNED',
        message: 'That stock item belongs to someone else.' } };
    }
    // 새로 걸거나 바꿀 때만 — 판매 단위와 재고아이템 단위가 환산되는지(출고 차감 = 주문 수량 × 상품 규격).
    //   이미 걸린 옛 행의 이름 수정 같은 저장은 막지 않는다(2026-10-22 Fable 판정 D2).
    if (String(nextDirect) !== String(current ? current.product_ingredient_id : '')) {
      const spec = {
        unit: body.unit !== undefined ? body.unit : current?.unit,
        base_quantity: body.base_quantity !== undefined ? body.base_quantity : current?.base_quantity,
        order_mode: body.order_mode !== undefined ? body.order_mode : current?.order_mode,
      };
      const incompatible = unitIncompatible(si, spec);
      if (incompatible) return incompatible;
    }
  }
  return { ok: true, patch };
}

/** 상품 판매 단위 ↔ 재고아이템 단위가 환산 안 되면 400 본문, 되면 null (출고·반품 차감과 같은 판정). */
function unitIncompatible(stockItem, sellerSpec) {
  const { directDeductConversion } = require('../services/sellerLinkConversion');
  if (directDeductConversion({ stock: stockItem, sellerProduct: sellerSpec }).compatible) return null;
  return { ok: false, status: 400, body: { success: false, code: 'UNIT_INCOMPATIBLE',
    message: `This product sells in ${sellerSpec.unit} but the stock item counts in ${stockItem.unit} — use the same unit family (g/kg, ml/L, or pieces)` } };
}

router.use(['/brand-products', '/brand-product-categories', '/brand-product-option-groups'],
  authenticateToken, requireBrandUserModule('brand_products'));

/**
 * Generate unique product SKU
 */
// 2026-09-06: `count + 1` 을 버렸다 — 상품을 지우고 새로 만들면 이미 쓰인 SKU 가 다시 나왔다
//   (운영 중복 16쌍의 원인). 채번 단일 소스 = `utils/codeGenerator.js` 의 원자 카운터.
const generateProductSKU = async (transaction) => {
  const { generateCode } = require('../utils/codeGenerator');
  return generateCode(BrandProduct, 'PRD', { field: 'sku', transaction });
};

/**
 * ⛔ 폐기된 경로 (2026-09-04) — docs/INGREDIENT_UNIFICATION_DESIGN.md F5
 *
 * 프로덕트를 등록하면 이 함수가 그 프로덕트를 **브랜드 재료 행으로 자동 복제**했다.
 * 그 결과 이미 레시피가 쓰고 있던 재료(`K-Gochujang`, 단위 g, 2026-01 생성) 옆에
 * `K-Gochujang Sauce 1kg`(단위 piece)이라는 **같은 물건의 두 번째 줄**이 생겼고
 * (실측: 2026-06-08 26건 · 07-05 59건 생성, 그중 레시피가 붙은 것 1건),
 * 레시피는 옛 줄을 · 발주와 재고는 새 줄을 쓰게 갈라졌다. 사서 넣어도 레시피 숫자가 안 움직인다.
 *
 * **재료를 만드는 길은 Stock Items 하나뿐이다.** 프로덕트는 파는 것이고 재료 행을 낳지 않는다.
 *
 * ⚠ 함수를 지우지 않고 **진입부에서 즉시 반환**한다 — 아래 `sync_to_ingredients=false` 분기가
 *   `Ingredient.destroy` 로 **기존 재료를 삭제**하기 때문이다. 호출만 끊었다가 이 경로가 한 번이라도
 *   돌면 매장 덧씌우기(운영 137건)가 날아간다. 인쇄 하이브리드 비활성과 같은 방식.
 * ⛔ 이 가드를 되돌리지 말 것. 되돌리면 위 분열이 그대로 재발한다.
 */
const ENABLE_PRODUCT_INGREDIENT_MIRROR = false;

/**
 * Sync brand product to ingredients table
 * Creates or updates ingredient records for each brand linked to the product
 */
async function syncProductToIngredients(productId) {
  if (!ENABLE_PRODUCT_INGREDIENT_MIRROR) {
    // ⛔ F5 — 재료 행을 **만들지는** 않는다(위 주석). 다만 이 프로덕트가 **출처인 거울**이
    //   이미 있으면 이름·단위·활성은 따라가야 한다(F2). 생성과 갱신은 다르다 —
    //   2026-06/07 분열을 만든 것은 "생성"이었다.
    try {
      const { BrandProduct } = require('../models');
      const { syncProductMirrors } = require('../services/stockItemMirror');
      const p = await BrandProduct.findByPk(productId);
      if (p) {
        const r = await syncProductMirrors(p);
        if (r.updated) console.log(`[mirror] 프로덕트 ${productId} → 거울 ${r.updated}건 동기화(갱신만)`);

        // 💰 가격 전파 (2026-09-05 Irene: "프로덕트에서 가격 바꾸면 브랜드레시피에서 …
        //    재료계산이 되고 반영되어야 하는데 이것도 연결이 안돼")
        //    프로덕트 출처 거울과 이 프로덕트를 파는 매핑의 타깃을 **규칙대로 다시 계산**한다 —
        //    규칙의 단일 소스는 `services/costSync.js` 다.
        //    ⚠ 호출부 4곳(생성·수정·복사·활성토글)을 각각 고치지 않고 **여기 한 곳**에 둔다.
        try {
          const { recomputeForBrandProduct } = require('../services/costSync');
          const { sequelize } = require('../config/database');
          const out = await recomputeForBrandProduct(productId, { sequelize });
          const moved = out.filter((x) => x && x.changed);
          if (moved.length) console.log(`[cost] 프로덕트 ${productId} 가격 → 원가 ${moved.length}건 갱신`);
        } catch (e) {
          console.error(`[cost] 프로덕트 ${productId} 원가 전파 실패:`, e.message);
        }
      }
    } catch (e) {
      console.error(`[mirror] 프로덕트 ${productId} 거울 동기화 실패:`, e.message);
    }
    return;
  }
  try {
    const product = await BrandProduct.findByPk(productId, {
      include: [{ model: Brand, as: 'brands', through: { attributes: [] } }]
    });

    if (!product) return;

    const { Op } = require('sequelize');

    // If sync_to_ingredients is false, remove any existing linked ingredients
    if (!product.sync_to_ingredients) {
      await Ingredient.destroy({ where: { brand_product_id: productId } });
      return;
    }

    // Resolve target brands by distribution mode. A 'all' product has NO brand_product_brands
    // N:M rows, so the old `product.brands`-only loop mirrored 0 ingredients — that's why
    // distribution_mode='all' products never appeared at restaurants. (Fable 2026-07-05)
    let targetBrands = [];
    if (product.distribution_mode === 'all') {
      // owner_user_id null 이면 빈 배열 — where owner_id:null 은 owner 없는 brand 전체에 매칭돼
      // 타 테넌트로 미러가 새는 구멍이 된다 (Fable gate 2026-07-05, 방어 가드)
      //   «내 브랜드» = 소유 ∪ 배정 (utils/managerBrandScope — 카탈로그 노출과 같은 규칙, 2026-09-21).
      //   소유만 보던 때는 배정된 BG 가 만든 상품이 어느 브랜드로도 반영되지 않았다.
      if (product.owner_user_id) {
        const { brandIdsForUser } = require('../utils/managerBrandScope');
        const ownerUser = await require('../models/User').findByPk(product.owner_user_id, { attributes: ['id', 'role', 'brand_id'] });
        const bids = ownerUser ? await brandIdsForUser(ownerUser) : [];
        targetBrands = bids.length ? await Brand.findAll({ where: { id: bids }, attributes: ['id'] }) : [];
      } else {
        targetBrands = [];
      }
    } else if (product.distribution_mode === 'specific_restaurants') {
      const BrandProductRestaurant = require('../models/BrandProductRestaurant');
      const { Restaurant } = require('../models');
      const links = await BrandProductRestaurant.findAll({ where: { product_id: productId }, attributes: ['restaurant_id'] });
      if (links.length) {
        const rests = await Restaurant.findAll({ where: { id: links.map(l => l.restaurant_id) }, attributes: ['brand_id'] });
        const bids = [...new Set(rests.map(r => r.brand_id).filter(Boolean))];
        targetBrands = bids.length ? await Brand.findAll({ where: { id: bids }, attributes: ['id'] }) : [];
      }
    } else {
      targetBrands = product.brands || [];
    }
    if (!targetBrands.length) {
      await Ingredient.destroy({ where: { brand_product_id: productId } });
      return;
    }

    // Translate the product's BrandProductCategory into an IngredientCategory(brand) by name
    // (find-or-create) so the mirrored restaurant ingredient isn't "Uncategorized". (Fable 2026-07-05)
    let bpCat = null;
    if (product.category_id) {
      const BrandProductCategory = require('../models/BrandProductCategory');
      const c = await BrandProductCategory.findByPk(product.category_id, { attributes: ['name', 'emoji'] });
      if (c) bpCat = { name: c.name, emoji: c.emoji };
    }
    const IngredientCategory = require('../models/IngredientCategory');

    for (const brand of targetBrands) {
      let ingredientCategoryId = null;
      if (bpCat) {
        let ic = await IngredientCategory.findOne({ where: { owner_type: 'brand', brand_id: brand.id, name: bpCat.name } });
        if (!ic) ic = await IngredientCategory.create({ owner_type: 'brand', brand_id: brand.id, name: bpCat.name, emoji: bpCat.emoji || null, is_active: true });
        ingredientCategoryId = ic.id;
      }
      // ── 동기화가 무엇을 덮고 무엇을 존중하는가 (2026-09-02, Fable 절단면) ──────────
      // 그전에는 **전 컬럼을 매번 통째로 덮었다.** 그래서 사람이 미러 재료를 끄거나 최소재고를
      // 정해도 **상품을 한 번 수정하면 전부 되돌아갔다.**
      //   운영 실측(2026-09-02): 꺼진 미러 67건 중 **63건이 상품은 켜진 채 사람이 끈 것** —
      //   즉 그 63건은 다음 상품 수정 때 조용히 다시 켜질 상태였다.
      // 원칙: **동기화는 정체성만 맞추고, 사람의 결정은 건드리지 않는다.**
      //   정체성(상품이 주인) = 이름·SKU·이미지·단위·기준수량·카테고리·원가
      //   결정(재료 행이 주인) = is_active·min_stock·current_stock·category·supplier_name
      const identity = {
        owner_type: 'brand',
        brand_id: brand.id,
        restaurant_id: null,
        brand_product_id: productId,
        code: product.sku || null,
        name: product.name,
        image_url: product.image_url || null,
        ingredient_category_id: ingredientCategoryId,
        unit: product.unit || 'piece',
        base_quantity: product.base_quantity || 1,
        // 재판매 원가 = 공급업체 가격 그대로([[reference_cost_two_paths]])
        unit_cost: product.unit_price || 0,
      };
      let ingredient = await Ingredient.findOne({ where: { brand_product_id: productId, brand_id: brand.id } });
      if (ingredient) {
        // 수정 — 정체성만 쓴다. min_stock·current_stock 을 0 으로 덮던 하드코딩은 여기서 사라진다
        // (브랜드 레벨 수량이 마침 0 이라 피해가 없었을 뿐, 동기화가 재고를 지우는 코드는 결함이다).
        const patch = { ...identity };
        // 유일한 예외: **끄는 방향만** 따라간다. 단종된 상품이 발주 화면에 남으면 안 되기 때문이다.
        // 상품이 다시 활성화돼도 미러는 켜지 않는다 — 사람이 끈 것을 기계가 살리지 않는다.
        if (!product.is_active && ingredient.is_active) patch.is_active = false;
        await ingredient.update(patch);
      } else {
        // 생성 — 이때만 결정 칸의 초기값을 정한다
        await Ingredient.create({
          ...identity,
          category: 'other',
          supplier_name: null,
          min_stock: 0,
          current_stock: 0,
          is_active: product.is_active,
        });
      }
    }

    // Remove ingredients for brands that are no longer targeted
    const linkedBrandIds = targetBrands.map(b => b.id);
    await Ingredient.destroy({
      where: {
        brand_product_id: productId,
        brand_id: { [Op.notIn]: linkedBrandIds }
      }
    });
  } catch (error) {
    console.error('Sync product to ingredients error:', error);
  }
}

// ============================================
// Product Categories (unified management - brand independent)
// ============================================

/**
 * GET /api/brand-product-categories
 * Get all product categories
 */
router.get('/brand-product-categories', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const where = {};
    applyBGFilter(where, req);
    const categories = await BrandProductCategory.findAll({
      where,
      include: [
        {
          model: BrandProduct,
          as: 'products',
          attributes: ['id']
        }
      ],
      order: [['sort_order', 'ASC'], ['name', 'ASC']]
    });

    const categoriesWithCount = categories.map(cat => ({
      ...cat.toJSON(),
      product_count: cat.products ? cat.products.length : 0
    }));

    res.json({ success: true, data: categoriesWithCount });
  } catch (error) {
    console.error('Get brand product categories error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch product categories', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * POST /api/brand-product-categories
 * Create product category
 */
router.post('/brand-product-categories', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { name, description, emoji, sort_order, is_active } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Category name is required', code: 'VALIDATION_ERROR' } });
    }

    if (req.bgOwnerId == null) {
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }

    // Duplicate check (within BG scope)
    const existing = await BrandProductCategory.findOne({
      where: { name: name.trim(), owner_user_id: req.bgOwnerId }
    });
    if (existing) {
      return res.status(400).json({ success: false, error: { message: 'A category with this name already exists', code: 'VALIDATION_ERROR' } });
    }

    // Auto-set sort_order (within BG scope)
    let finalSortOrder = sort_order;
    if (finalSortOrder === undefined || finalSortOrder === null) {
      const maxOrder = await BrandProductCategory.max('sort_order', { where: { owner_user_id: req.bgOwnerId } });
      finalSortOrder = (maxOrder || 0) + 1;
    }

    const category = await BrandProductCategory.create({
      owner_user_id: req.bgOwnerId,
      name: name.trim(),
      description: description || null,
      emoji: emoji || null,
      sort_order: finalSortOrder,
      is_active: is_active !== false
    });

    res.status(201).json({ success: true, data: category });
  } catch (error) {
    console.error('Create brand product category error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to create product category', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * PUT /api/brand-product-categories/:categoryId
 * Update product category
 */
router.put('/brand-product-categories/:categoryId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { name, description, emoji, sort_order, is_active } = req.body;

    const category = await BrandProductCategory.findByPk(categoryId);
    if (!assertBGOwnsRow(category, req, res)) return;

    // Check name duplicate (excluding self, within BG scope)
    if (name && name.trim() !== category.name) {
      const existing = await BrandProductCategory.findOne({
        where: { name: name.trim(), owner_user_id: category.owner_user_id }
      });
      if (existing && existing.id !== parseInt(categoryId)) {
        return res.status(400).json({ success: false, error: { message: 'A category with this name already exists', code: 'VALIDATION_ERROR' } });
      }
    }

    await category.update({
      name: name ? name.trim() : category.name,
      description: description !== undefined ? description : category.description,
      emoji: emoji !== undefined ? emoji : category.emoji,
      sort_order: sort_order !== undefined ? sort_order : category.sort_order,
      is_active: is_active !== undefined ? is_active : category.is_active
    });

    res.json({ success: true, data: category });
  } catch (error) {
    console.error('Update brand product category error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update product category', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * DELETE /api/brand-product-categories/:categoryId
 * Delete product category
 */
router.delete('/brand-product-categories/:categoryId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { categoryId } = req.params;

    const category = await BrandProductCategory.findByPk(categoryId, {
      include: [{ model: BrandProduct, as: 'products' }]
    });

    if (!assertBGOwnsRow(category, req, res)) return;

    if (category.products && category.products.length > 0) {
      return res.status(400).json({ success: false, error: { message: 'This category has products. Please delete or move products first.', code: 'VALIDATION_ERROR' } });
    }

    await category.destroy();
    res.json({ success: true, message: 'Category deleted successfully' });
  } catch (error) {
    console.error('Delete brand product category error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete product category', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * PUT /api/brand-product-categories/:categoryId/reorder
 * Reorder product category
 */
router.put('/brand-product-categories/:categoryId/reorder', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { direction } = req.body;

    if (!direction || !['up', 'down'].includes(direction)) {
      return res.status(400).json({ success: false, error: { message: 'direction must be up or down', code: 'VALIDATION_ERROR' } });
    }

    const category = await BrandProductCategory.findByPk(categoryId);
    if (!assertBGOwnsRow(category, req, res)) return;

    const reorderWhere = {};
    applyBGFilter(reorderWhere, req);
    const allCategories = await BrandProductCategory.findAll({
      where: reorderWhere,
      order: [['sort_order', 'ASC'], ['id', 'ASC']]
    });

    const currentIndex = allCategories.findIndex(c => c.id === parseInt(categoryId));
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;

    if (targetIndex < 0 || targetIndex >= allCategories.length) {
      return res.status(400).json({ success: false, error: { message: 'Cannot move further', code: 'VALIDATION_ERROR' } });
    }

    const targetCategory = allCategories[targetIndex];
    const tempOrder = category.sort_order;
    await category.update({ sort_order: targetCategory.sort_order });
    await targetCategory.update({ sort_order: tempOrder });

    res.json({ success: true, message: 'Order changed successfully' });
  } catch (error) {
    console.error('Reorder brand product category error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to reorder category', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Option Groups (unified management - brand/product independent)
// ============================================

/**
 * GET /api/brand-product-option-groups
 * Get all option groups
 */
router.get('/brand-product-option-groups', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const where = {};
    applyBGFilter(where, req);
    const optionGroups = await BrandProductOptionGroup.findAll({
      where,
      include: [
        {
          model: BrandProductOption,
          as: 'options',
          include: [{
            model: BrandProductOptionIngredient,
            as: 'optionIngredients',
            include: [{ model: ProductIngredient, as: 'ingredient', attributes: ['id', 'name', 'unit', 'unit_cost'] }]
          }],
          order: [['sort_order', 'ASC']]
        }
      ],
      order: [['sort_order', 'ASC'], ['name', 'ASC']]
    });

    // Transform to include ingredient info on options
    const transformed = optionGroups.map(g => {
      const gj = g.toJSON();
      gj.options = (gj.options || []).map((opt) => ({
        ...opt,
        ingredient_id: opt.optionIngredients?.[0]?.ingredient_id || null,
        ingredient_name: opt.optionIngredients?.[0]?.ingredient?.name || null,
        ingredient_quantity: opt.optionIngredients?.[0]?.quantity ? parseFloat(opt.optionIngredients[0].quantity) : null,
        ingredient_unit: opt.optionIngredients?.[0]?.ingredient?.unit || null
      }));
      return gj;
    });

    res.json({ success: true, data: transformed });
  } catch (error) {
    console.error('Get option groups error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch option groups', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * POST /api/brand-product-option-groups
 * Create option group
 */
router.post('/brand-product-option-groups', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { name, is_required, min_selections, max_selections, sort_order, options } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Option group name is required', code: 'VALIDATION_ERROR' } });
    }
    if (req.bgOwnerId == null) {
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }

    // Auto-set sort_order (within BG scope)
    let finalSortOrder = sort_order;
    if (finalSortOrder === undefined || finalSortOrder === null) {
      const maxOrder = await BrandProductOptionGroup.max('sort_order', { where: { owner_user_id: req.bgOwnerId } });
      finalSortOrder = (maxOrder || 0) + 1;
    }

    const optionGroup = await BrandProductOptionGroup.create({
      owner_user_id: req.bgOwnerId,
      name: name.trim(),
      is_required: is_required || false,
      min_selections: min_selections || 0,
      max_selections: max_selections || 1,
      sort_order: finalSortOrder
    });

    // Create options
    if (options && options.length > 0) {
      for (let j = 0; j < options.length; j++) {
        const opt = options[j];
        const createdOpt = await BrandProductOption.create({
          owner_user_id: req.bgOwnerId,
          option_group_id: optionGroup.id,
          name: opt.name,
          price_adjustment: opt.price_adjustment || 0,
          sort_order: opt.sort_order !== undefined ? opt.sort_order : j,
          is_active: opt.is_active !== false
        });
        // Save ingredient link
        if (opt.ingredient_id) {
          await BrandProductOptionIngredient.create({
            option_id: createdOpt.id,
            ingredient_id: opt.ingredient_id,
            quantity: opt.ingredient_quantity || 1
          });
        }
      }
    }

    // 생성된 옵션 그룹 다시 조회
    const createdGroup = await BrandProductOptionGroup.findByPk(optionGroup.id, {
      include: [{ model: BrandProductOption, as: 'options' }]
    });

    res.status(201).json({ success: true, data: createdGroup });
  } catch (error) {
    console.error('Create option group error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to create option group', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * PUT /api/brand-product-option-groups/:groupId
 * 옵션 그룹 수정
 */
router.put('/brand-product-option-groups/:groupId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { groupId } = req.params;
    const { name, is_required, min_selections, max_selections, sort_order, options } = req.body;

    const optionGroup = await BrandProductOptionGroup.findByPk(groupId);
    if (!assertBGOwnsRow(optionGroup, req, res)) return;

    await optionGroup.update({
      name: name !== undefined ? name.trim() : optionGroup.name,
      is_required: is_required !== undefined ? is_required : optionGroup.is_required,
      min_selections: min_selections !== undefined ? min_selections : optionGroup.min_selections,
      max_selections: max_selections !== undefined ? max_selections : optionGroup.max_selections,
      sort_order: sort_order !== undefined ? sort_order : optionGroup.sort_order
    });

    // 옵션 업데이트 (전체 교체)
    if (options !== undefined) {
      // Delete existing option ingredients first
      const existingOpts = await BrandProductOption.findAll({ where: { option_group_id: groupId } });
      for (const eo of existingOpts) {
        await BrandProductOptionIngredient.destroy({ where: { option_id: eo.id } });
      }
      await BrandProductOption.destroy({ where: { option_group_id: groupId } });

      if (options && options.length > 0) {
        for (let j = 0; j < options.length; j++) {
          const opt = options[j];
          const createdOpt = await BrandProductOption.create({
            owner_user_id: optionGroup.owner_user_id,
            option_group_id: groupId,
            name: opt.name,
            price_adjustment: opt.price_adjustment || 0,
            sort_order: opt.sort_order !== undefined ? opt.sort_order : j,
            is_active: opt.is_active !== false
          });
          if (opt.ingredient_id) {
            await BrandProductOptionIngredient.create({
              option_id: createdOpt.id,
              ingredient_id: opt.ingredient_id,
              quantity: opt.ingredient_quantity || 1
            });
          }
        }
      }
    }

    // 업데이트된 옵션 그룹 다시 조회
    const updatedGroup = await BrandProductOptionGroup.findByPk(groupId, {
      include: [{ model: BrandProductOption, as: 'options' }]
    });

    res.json({ success: true, data: updatedGroup });
  } catch (error) {
    console.error('Update option group error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update option group', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * DELETE /api/brand-product-option-groups/:groupId
 * 옵션 그룹 삭제
 */
router.delete('/brand-product-option-groups/:groupId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { groupId } = req.params;

    const optionGroup = await BrandProductOptionGroup.findByPk(groupId);
    if (!assertBGOwnsRow(optionGroup, req, res)) return;

    // 제품에 연결되어 있는지 확인
    const linkedProducts = await BrandProductOptionGroupProduct.count({
      where: { option_group_id: groupId }
    });

    if (linkedProducts > 0) {
      return res.status(400).json({
        error: `This option group is linked to ${linkedProducts} product(s). Please unlink it from those products first.`
      });
    }

    // Remove child options first — FK (brand_product_options.option_group_id) was
    // causing a 500 on every delete of a group that had options.
    await BrandProductOption.destroy({ where: { option_group_id: groupId } });
    await optionGroup.destroy();

    res.json({ success: true, message: 'Option group deleted' });
  } catch (error) {
    console.error('Delete option group error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete option group', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Products (통합 관리)
// ============================================

/**
 * GET /api/brand-products
 * 제품 전체 목록 조회
 */
// GET /api/brand-products/restaurants — list restaurants of BG-owned brands
// (used by 상품 등록 UI 의 specific_restaurants distribution selector)
router.get('/brand-products/restaurants', authenticateToken, requireBGScope, async (req, res) => {
  try {
    if (req.bgOwnerId == null) return res.json({ success: true, data: [] });
    const { Restaurant, Brand } = require('../models');
    const brands = await Brand.findAll({
      where: { owner_id: req.bgOwnerId },
      attributes: ['id', 'name']
    });
    const brandIds = brands.map(b => b.id);
    if (brandIds.length === 0) return res.json({ success: true, data: [] });
    const restaurants = await Restaurant.findAll({
      where: { brand_id: brandIds },
      attributes: ['id', 'name', 'brand_id'],
      order: [['name', 'ASC']]
    });
    const brandNameMap = Object.fromEntries(brands.map(b => [b.id, b.name]));
    res.json({
      success: true,
      data: restaurants.map(r => ({ id: r.id, name: r.name, brand_id: r.brand_id, brand_name: brandNameMap[r.brand_id] || null }))
    });
  } catch (err) {
    console.error('GET /api/brand-products/restaurants error:', err);
    res.status(500).json({ success: false, error: { message: 'Failed to load restaurants', code: 'INTERNAL_ERROR' } });
  }
});

router.get('/brand-products', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { category_id, is_active } = req.query;

    const where = {};
    applyBGFilter(where, req);
    if (category_id) where.category_id = category_id;
    if (is_active !== undefined) where.is_active = is_active === 'true';

    const products = await BrandProduct.findAll({
      where,
      include: [
        {
          model: BrandProductCategory,
          as: 'category',
          attributes: ['id', 'name', 'emoji']
        },
        {
          model: Brand,
          as: 'brands',
          attributes: ['id', 'name', 'code'],
          through: { attributes: [] }
        },
        {
          model: require('../models').Restaurant,
          as: 'restaurants',
          attributes: ['id', 'name', 'brand_id'],
          through: { attributes: [] },
          required: false
        },
        {
          model: BrandProductOptionGroup,
          as: 'optionGroups',
          through: { attributes: [] },
          include: [
            {
              model: BrandProductOption,
              as: 'options'
            }
          ]
        },
        {
          model: ProductRecipe,
          as: 'productRecipe',
          // `total_ingredient_cost` 는 **수율(yield_amount) 만큼**의 재료비다 — 1단위 값이 아니다.
          //   화면이 마진을 내려면 수율이 함께 있어야 한다(2026-09-20 김치 −540% 사고).
          attributes: ['id', 'name', 'total_ingredient_cost', 'yield_amount', 'yield_unit']
        },
        // 재고아이템 다이렉트 — 목록·단건 모두 연결된 재고아이템을 함께 내려준다(화면이 배지로 쓴다).
        // `unit_cost` 도 **기준양(base_quantity) 만큼**의 값이다 — 같은 이유로 기준양을 함께 보낸다.
        { model: ProductIngredientModel, as: 'stockItem', attributes: STOCK_ITEM_ATTRS }
      ],
      order: [['sort_order', 'ASC'], ['name', 'ASC']]
    });

    // «팔려도 재고가 줄지 않음» 표시 — 연결 없는 재고 상품 중 이미 나간 것 (utils/unlinkedSoldProducts · 2026-12-30)
    const { listSoldWithoutStock } = require('../utils/unlinkedSoldProducts');
    const quiet = new Set((await listSoldWithoutStock(BrandProduct.sequelize, { productIds: products.map((p) => p.id) })).map((r) => Number(r.id)));
    res.json({ success: true, data: products.map((p) => ({ ...p.toJSON(), sold_without_stock: quiet.has(Number(p.id)) })) });
  } catch (error) {
    console.error('Get brand products error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch products', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * GET /api/brand-products/:productId
 * 제품 상세 조회
 */
// GET /api/brand-products/similar?name=...&sku=... — 등록 폼이 입력 중 보여줄 유사 상품.
// **차단하지 않는다.** 사람이 "이미 있는 그것 아닌가?"를 스스로 알아보게 하는 용도라
// 오탐 비용이 0 이고, 형제 변형이 같이 뜨는 것도 오히려 유익하다.
// 반드시 '/brand-products/:productId' 보다 먼저 등록한다(안 그러면 productId='similar' 로 매칭).
router.get('/brand-products/similar', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { name, sku, exclude_id } = req.query;
    if (!name || !String(name).trim()) {
      return res.json({ success: true, data: { exact: null, similar: [], suggestions: [] } });
    }
    if (req.bgOwnerId == null) {
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }
    const { findDuplicateBrandProducts } = require('../utils/brandProductDuplicate');
    const dup = await findDuplicateBrandProducts({
      ownerUserId: req.bgOwnerId,
      name,
      sku: sku || null,
      excludeId: exclude_id ? parseInt(exclude_id, 10) : undefined
    });
    const shape = (r) => ({ id: r.id, name: r.name, sku: r.sku, unit: r.unit, unit_price: r.unit_price, is_active: r.is_active });
    res.json({
      success: true,
      data: {
        exact: dup.exact ? shape(dup.exact) : null,
        exact_reason: dup.exactReason || null,
        similar: (dup.similar || []).map(shape),
        suggestions: (dup.suggestions || []).map(shape)
      }
    });
  } catch (error) {
    console.error('Similar brand products error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/brand-products/:productId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;

    const product = await BrandProduct.findByPk(productId, {
      include: [
        {
          model: BrandProductCategory,
          as: 'category'
        },
        {
          model: Brand,
          as: 'brands',
          attributes: ['id', 'name', 'code'],
          through: { attributes: [] }
        },
        {
          model: require('../models').Restaurant,
          as: 'restaurants',
          attributes: ['id', 'name', 'brand_id'],
          through: { attributes: [] },
          required: false
        },
        {
          model: BrandProductOptionGroup,
          as: 'optionGroups',
          through: { attributes: [] },
          include: [
            {
              model: BrandProductOption,
              as: 'options'
            }
          ]
        },
        {
          model: ProductRecipe,
          as: 'productRecipe',
          // `total_ingredient_cost` 는 **수율(yield_amount) 만큼**의 재료비다 — 1단위 값이 아니다.
          //   화면이 마진을 내려면 수율이 함께 있어야 한다(2026-09-20 김치 −540% 사고).
          attributes: ['id', 'name', 'total_ingredient_cost', 'yield_amount', 'yield_unit']
        },
        // 재고아이템 다이렉트 — 목록·단건 모두 연결된 재고아이템을 함께 내려준다(화면이 배지로 쓴다).
        // `unit_cost` 도 **기준양(base_quantity) 만큼**의 값이다 — 같은 이유로 기준양을 함께 보낸다.
        { model: ProductIngredientModel, as: 'stockItem', attributes: STOCK_ITEM_ATTRS }
      ]
    });

    if (!assertBGOwnsRow(product, req, res)) return;

    res.json({ success: true, data: product });
  } catch (error) {
    console.error('Get brand product error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch product', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * POST /api/brand-products
 * 제품 생성
 */
router.post('/brand-products', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const {
      name, description, sku, unit, base_quantity, order_mode, unit_price,
      min_order_quantity, image_url, category_id, emoji,
      is_active, product_recipe_id, sort_order, brand_ids, restaurant_ids,
      distribution_mode, option_group_ids,
      is_set_menu, set_items, set_display_order,
      // 레시피 없는 프로덕트의 자체 재고(매장 메뉴와 같은 규칙)
      current_stock, stock_unit, min_stock
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Product name is required', code: 'VALIDATION_ERROR' } });
    }
    const tooLong = findTooLong(BrandProduct, { name: name.trim(), sku }, FIELD_LABELS);
    if (tooLong) return res.status(400).json(tooLong);

    // Set menu validation
    if (is_set_menu) {
      if (!set_items || !Array.isArray(set_items) || set_items.length === 0) {
        return res.status(400).json({ success: false, error: { message: 'Set menu must have at least 1 item', code: 'VALIDATION_ERROR' } });
      }
      // Validate each set item
      for (const item of set_items) {
        if (!item.productId || !item.name || !item.quantity || item.quantity < 1) {
          return res.status(400).json({ success: false, error: { message: 'Each set item must have productId, name, and quantity >= 1', code: 'VALIDATION_ERROR' } });
        }
      }
      // Prevent circular reference: set cannot contain other sets
      const referencedIds = set_items.map(i => i.productId);
      const referencedProducts = await BrandProduct.findAll({
        where: { id: referencedIds },
        attributes: ['id', 'is_set_menu']
      });
      if (referencedProducts.some(p => p.is_set_menu)) {
        return res.status(400).json({ success: false, error: { message: 'Set menu cannot contain other set menus', code: 'VALIDATION_ERROR' } });
      }
    }

    if (req.bgOwnerId == null) {
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }

    // ── 중복 등록 방지 ────────────────────────────────────────────────────────
    // 같은 물건이 이름만 바꿔 여러 번 등록되면 재고가 여러 칸으로 쪼개져 어느 것도 안 맞는다.
    // 규칙은 둘로 나뉜다(근거는 utils/brandProductDuplicate.js 주석):
    //   하드 차단 = SKU 또는 이름 완전일치 → 명백한 중복
    //   소프트    = 괄호 설명만 다른 변형 → 409 로 물어보되 `force: true` 로 통과 가능
    // 크기·용량이 다른 정당한 변형(L/M/S, 850CC vs 780CC)을 막지 않으려고, 느슨한 규칙은
    // **차단에 쓰지 않고** 제안 목록으로만 돌려준다.
    const { findDuplicateBrandProducts } = require('../utils/brandProductDuplicate');
    const dup = await findDuplicateBrandProducts({ ownerUserId: req.bgOwnerId, name, sku });
    if (dup.exact) {
      return res.status(409).json({
        success: false,
        error: {
          code: dup.exactReason,
          message: dup.exactReason === 'DUPLICATE_SKU'
            ? `SKU "${sku}" is already used by "${dup.exact.name}".`
            : `"${dup.exact.name}" already exists.`,
          existing: { id: dup.exact.id, name: dup.exact.name, sku: dup.exact.sku, unit: dup.exact.unit }
        }
      });
    }
    // 비슷한 이름 — 내 상품 + **내 재고아이템**까지 가로질러(2026-10-11 similar-name-guard · Irene «권고대로»).
    //   재고아이템이 있으면 화면이 «그대로 팔기로 연결?»(product_ingredient_id) 을 묻는다. 기존 similar·suggestions 는 그대로 둔다(화면 하위호환).
    if (req.body.force !== true) {
      const { findSimilarNames } = require('../services/similarNameGuard');
      const linkedPi = req.body.product_ingredient_id ? Number(req.body.product_ingredient_id) : null;
      const candidates = (await findSimilarNames({ ownerUserId: req.bgOwnerId, name, kind: 'brand_product' }))
        .filter((c) => !(c.kind === 'stock_item' && linkedPi && Number(c.id) === linkedPi));
      if ((dup.similar && dup.similar.length) || candidates.length) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'SIMILAR_EXISTS',
            message: 'A very similar item already exists. Register anyway?',
            similar: (dup.similar || []).map((r) => ({ id: r.id, name: r.name, sku: r.sku, unit: r.unit })),
            suggestions: (dup.suggestions || []).map((r) => ({ id: r.id, name: r.name, sku: r.sku, unit: r.unit })),
            candidates
          }
        });
      }
    }

    // Validate category belongs to same BG
    if (category_id) {
      const cat = await BrandProductCategory.findByPk(category_id);
      if (!cat || (cat.owner_user_id !== req.bgOwnerId && !req.bgOwnerIsAdmin)) {
        return res.status(400).json({ success: false, message: 'Invalid category_id' });
      }
    }

    // Auto-generate SKU if not provided
    const { codeTakenResponse } = require('../utils/codeGenerator');
    const takenSku = await codeTakenResponse(BrandProduct, sku, {}, 'sku');
    if (takenSku) return res.status(takenSku.status).json(takenSku.body);
    const finalSku = sku || await generateProductSKU();

    // base64 inline → 디스크 파일 변환 (DB MEDIUMTEXT 비대화 방지)
    const normalizedImage = await normalizeImageField(image_url, {
      subdir: 'brand-products',
      filename: `brand_product_${req.bgOwnerId}_${Date.now()}`,
      maxWidth: 800, maxHeight: 800
    });

    // distribution_mode 결정 — 명시 또는 brand_ids/restaurant_ids 로 추론
    const VALID_MODES = ['all', 'specific_brands', 'specific_restaurants', 'external_buyers'];
    let finalMode = VALID_MODES.includes(distribution_mode) ? distribution_mode :
      (Array.isArray(restaurant_ids) && restaurant_ids.length > 0 ? 'specific_restaurants'
        : Array.isArray(brand_ids) && brand_ids.length > 0 ? 'specific_brands'
        : 'specific_brands');

    // 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) — 자동 레시피를 만들지 않는다.
    // 검증은 **생성 앞**에서 한다: 거부해야 할 요청으로 행이 먼저 만들어지면 안 된다.
    const linkCreate = await resolveDirectLink(req.body, null, req.bgOwnerId);
    if (!linkCreate.ok) return res.status(linkCreate.status).json(linkCreate.body);

    // Create product
    const product = await BrandProduct.create({
      owner_user_id: req.bgOwnerId,
      category_id: category_id || null,
      name: name.trim(),
      description: description || null,
      sku: finalSku,
      unit: unit || null,
      base_quantity: base_quantity || 1,
      // 기준단위(포장) — BOX·PKT 등 발주 수량에 붙는 단위 (2026-09-11, utils/poLineSpec.js)
      package_unit: require('../utils/poLineSpec').normalizePackageUnit(req.body.package_unit),
      // 안 보내면 'pack' = 지금까지의 동작. 값이 오면 목록 안에 있는지만 본다.
      order_mode: ORDER_MODES.includes(order_mode) ? order_mode : 'pack',
      // 상품 종류 — 안 보내면 'stock' = 종전 동작. 목록 안에 있는 값만 받는다(2026-09-13).
      product_kind: PRODUCT_KINDS.includes(req.body.product_kind) ? req.body.product_kind : 'stock',
      unit_price: unit_price || 0,
      min_order_quantity: min_order_quantity || 1,
      image_url: normalizedImage,
      emoji: emoji || null,
      is_active: is_active !== false,
      distribution_mode: finalMode,
      is_set_menu: is_set_menu || false,
      set_items: is_set_menu ? set_items : null,
      set_display_order: set_display_order || 0,
      product_recipe_id: linkCreate.patch.product_recipe_id !== undefined
        ? linkCreate.patch.product_recipe_id : (product_recipe_id || null),
      product_ingredient_id: linkCreate.patch.product_ingredient_id !== undefined
        ? linkCreate.patch.product_ingredient_id : null,
      sort_order: sort_order || 0,
      // 레시피가 있으면 매입자재가 빠지므로 자체 재고는 쓰지 않는다(둘 중 하나).
      // 2026-09-01(Q5): 조건은 **레시피 유무 하나뿐**이다. 스위치는 없앴다 —
      // 스위치를 안 켰다고 산 물건이 재고에 안 들어오는 게 GIT 결함의 원인이었다.
      // 다이렉트로 재고아이템에 붙었으면 재고는 **그 재고아이템에** 쌓인다 — 프로덕트 자체 재고는 쓰지 않는다.
      // 시작 재고는 만든 뒤 장부(initial)로 넣는다 — 장부 없이 수량이 생기지 않게 (2026-10-08)
      current_stock: 0,
      min_stock: parseFloat(min_stock) || 0,
      // «재고 단위» 칸은 없앴다(2026-10-05 Fable 설계 §4-D = §5-12 A) — 자체 재고는 **주문 단위(포장단위)로 센다**.
      //   차감이 `current_stock -= quantity_ordered`(주문 단위)라 다른 단위를 적을 자리가 원래 없었다.
      //   새로 쓰지 않는다(컬럼은 남김 · 원장 라벨은 poLineSpec.selfStockUnit 이 포장단위로 폴백).
      stock_unit: null
    });
    {
      const startQty = (!product_recipe_id && !linkCreate.patch.product_ingredient_id) ? (parseFloat(current_stock) || 0) : 0;
      if (startQty > 0) {
        await BrandProduct.sequelize.transaction(t => stockLedger.record({
          target: { kind: 'brand_product', row: product }, entity: { type: 'brand', id: req.user?.brand_id || null },
          type: 'initial', setTo: startQty, unit: require('../utils/poLineSpec').selfStockUnit(product, 'ea'),
          notes: 'Initial stock', userId: req.user?.id || null, transaction: t,
        }));
      }
    }

    // brand_ids → BrandProductBrand 매핑 (specific_brands 모드)
    const { BrandProductBrand, BrandProductRestaurant } = require('../models');
    if (finalMode === 'specific_brands' && Array.isArray(brand_ids) && brand_ids.length > 0) {
      for (const bid of brand_ids) {
        await BrandProductBrand.findOrCreate({ where: { product_id: product.id, brand_id: bid } });
      }
    }
    // restaurant_ids → BrandProductRestaurant 매핑 (specific_restaurants 모드)
    if (finalMode === 'specific_restaurants' && Array.isArray(restaurant_ids) && restaurant_ids.length > 0) {
      for (const rid of restaurant_ids) {
        await BrandProductRestaurant.findOrCreate({ where: { product_id: product.id, restaurant_id: rid } });
      }
    }

    // 옵션 그룹 연결
    if (option_group_ids && option_group_ids.length > 0) {
      for (const optionGroupId of option_group_ids) {
        await BrandProductOptionGroupProduct.create({
          product_id: product.id,
          option_group_id: optionGroupId
        });
      }
    }

    // Sync to ingredients table
    await syncProductToIngredients(product.id);

    // 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) — 자동 레시피를 만들지 않는다.
    // 예전엔 `directIngredients` 배열을 받아 `"<이름> (auto)"` 레시피를 몰래 만들어 붙였다.
    // 그게 "둘 중 하나"에 없는 세 번째 길이었다(2026-09-04 Irene·Fable 판정). 이제 FK 하나만 받는다.
    // Fetch created product with associations
    const createdProduct = await BrandProduct.findByPk(product.id, {
      include: [
        { model: BrandProductCategory, as: 'category' },
        { model: Brand, as: 'brands', through: { attributes: [] } },
        {
          model: BrandProductOptionGroup,
          as: 'optionGroups',
          through: { attributes: [] },
          include: [{ model: BrandProductOption, as: 'options' }]
        },
        {
          model: ProductRecipe,
          as: 'productRecipe',
          // `total_ingredient_cost` 는 **수율(yield_amount) 만큼**의 재료비다 — 1단위 값이 아니다.
          //   화면이 마진을 내려면 수율이 함께 있어야 한다(2026-09-20 김치 −540% 사고).
          attributes: ['id', 'name', 'total_ingredient_cost', 'yield_amount', 'yield_unit']
        },
        // 재고아이템 다이렉트 — 목록·단건 모두 연결된 재고아이템을 함께 내려준다(화면이 배지로 쓴다).
        // `unit_cost` 도 **기준양(base_quantity) 만큼**의 값이다 — 같은 이유로 기준양을 함께 보낸다.
        { model: ProductIngredientModel, as: 'stockItem', attributes: STOCK_ITEM_ATTRS }
      ]
    });

    res.status(201).json({ success: true, data: createdProduct });
  } catch (error) {
    const tooLong = tooLongFromDbError(error);
    if (tooLong) return res.status(400).json(tooLong);
    console.error('Create brand product error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to create product', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * PUT /api/brand-products/:productId
 * 제품 수정
 */
router.put('/brand-products/:productId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;
    const {
      name, description, sku, unit, base_quantity, order_mode, unit_price,
      min_order_quantity, image_url, category_id, emoji,
      is_active, product_recipe_id, sort_order, brand_ids, restaurant_ids,
      distribution_mode, option_group_ids,
      is_set_menu, set_items, set_display_order,
      // 레시피 없는 프로덕트의 자체 재고(매장 메뉴와 같은 규칙)
      current_stock, stock_unit, min_stock
    } = req.body;

    const product = await BrandProduct.findByPk(productId);
    if (!assertBGOwnsRow(product, req, res)) return;

    const tooLong = findTooLong(BrandProduct, { name: typeof name === 'string' ? name.trim() : name, sku }, FIELD_LABELS);
    if (tooLong) return res.status(400).json(tooLong);

    // 이름을 바꿀 때 비슷한 이름 묻기(자기 자신 제외) — 2026-10-11 similar-name-guard
    if (name !== undefined && req.body.force !== true) {
      const { normalizeName } = require('../utils/nameSimilarity');
      if (normalizeName(name) !== normalizeName(product.name)) {
        const { findSimilarNames } = require('../services/similarNameGuard');
        const linkedPi = product.product_ingredient_id ? Number(product.product_ingredient_id) : null;
        const candidates = (await findSimilarNames({ ownerUserId: product.owner_user_id, name, kind: 'brand_product', excludeId: product.id }))
          .filter((c) => !(c.kind === 'stock_item' && linkedPi && Number(c.id) === linkedPi));
        if (candidates.length) {
          return res.status(409).json({ success: false, error: { code: 'SIMILAR_EXISTS', message: 'A very similar item already exists. Save anyway?', similar: [], suggestions: [], candidates } });
        }
      }
    }

    // Set menu validation
    const finalIsSet = is_set_menu !== undefined ? is_set_menu : product.is_set_menu;
    if (finalIsSet && set_items !== undefined) {
      if (!Array.isArray(set_items) || set_items.length === 0) {
        return res.status(400).json({ success: false, error: { message: 'Set menu must have at least 1 item', code: 'VALIDATION_ERROR' } });
      }
      for (const item of set_items) {
        if (!item.productId || !item.name || !item.quantity || item.quantity < 1) {
          return res.status(400).json({ success: false, error: { message: 'Each set item must have productId, name, and quantity >= 1', code: 'VALIDATION_ERROR' } });
        }
      }
      const referencedIds = set_items.map(i => i.productId);
      const referencedProducts = await BrandProduct.findAll({
        where: { id: referencedIds },
        attributes: ['id', 'is_set_menu']
      });
      if (referencedProducts.some(p => p.is_set_menu)) {
        return res.status(400).json({ success: false, error: { message: 'Set menu cannot contain other set menus', code: 'VALIDATION_ERROR' } });
      }
    }

    // base64 inline → 디스크 파일 변환 (DB MEDIUMTEXT 비대화 방지)
    const normalizedImage = await normalizeImageField(image_url, {
      subdir: 'brand-products',
      filename: `brand_product_${product.id}_${Date.now()}`,
      maxWidth: 800, maxHeight: 800
    });

    // distribution_mode resolution — 명시 또는 ids 로 추론, 기존 유지
    const VALID_MODES = ['all', 'specific_brands', 'specific_restaurants', 'external_buyers'];
    const finalMode = VALID_MODES.includes(distribution_mode) ? distribution_mode :
      (restaurant_ids !== undefined && Array.isArray(restaurant_ids) && restaurant_ids.length > 0 ? 'specific_restaurants'
        : brand_ids !== undefined && Array.isArray(brand_ids) && brand_ids.length > 0 ? 'specific_brands'
        : product.distribution_mode);

    // 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) — 검증은 **쓰기 앞**에서 한다.
    // 뒤에 두면 400 을 내면서도 `product_recipe_id` 가 이미 본문값으로 쓰여 행이 오염된다
    // (2026-09-04 Fable 실측: 400 LINK_EXCLUSIVE 인데 행은 {1, 1}). POST 와 같은 순서로 맞춘다.
    const linkUpd = await resolveDirectLink(req.body, product, product.owner_user_id);
    if (!linkUpd.ok) return res.status(linkUpd.status).json(linkUpd.body);
    const nextRecipeId = linkUpd.patch.product_recipe_id !== undefined
      ? linkUpd.patch.product_recipe_id
      : (product_recipe_id !== undefined ? product_recipe_id : product.product_recipe_id);
    const nextStockItemId = linkUpd.patch.product_ingredient_id !== undefined
      ? linkUpd.patch.product_ingredient_id
      : product.product_ingredient_id;

    // Update product
    // 자체 재고 — 레시피가 붙거나 재고아이템에 다이렉트로 붙으면 0 이다(둘 중 하나만 성립한다).
    // 다이렉트면 재고는 **그 재고아이템에** 쌓인다 — 프로덕트 자체 재고와 두 곳에 두지 않는다(POST 와 대칭).
    const prevSelfStock = parseFloat(product.current_stock) || 0;
    const nextSelfStock = (nextRecipeId || nextStockItemId)
      ? 0
      : (current_stock !== undefined ? (parseFloat(current_stock) || 0) : prevSelfStock);
    // 규격을 고치기 전에 — 지금 규격을 따르는 연결을 적어 둔다(고친 뒤엔 사람이 맞춘 값과 구별이 안 된다)
    const { linksFollowingSpec, followProductSpec } = require('../services/sellerSpecFollow');
    const following = await linksFollowingSpec({ models: require('../models'), sellerType: 'brand', product });
    await product.update({
      name: name !== undefined ? name.trim() : product.name,
      description: description !== undefined ? description : product.description,
      sku: sku !== undefined ? sku : product.sku,
      unit: unit !== undefined ? unit : product.unit,
      base_quantity: base_quantity !== undefined ? base_quantity : product.base_quantity,
      package_unit: req.body.package_unit !== undefined
        ? require('../utils/poLineSpec').normalizePackageUnit(req.body.package_unit) : product.package_unit,
      order_mode: ORDER_MODES.includes(order_mode) ? order_mode : product.order_mode,
      product_kind: PRODUCT_KINDS.includes(req.body.product_kind) ? req.body.product_kind : product.product_kind,
      unit_price: unit_price !== undefined ? unit_price : product.unit_price,
      min_order_quantity: min_order_quantity !== undefined ? min_order_quantity : product.min_order_quantity,
      image_url: normalizedImage !== undefined ? normalizedImage : product.image_url,
      emoji: emoji !== undefined ? emoji : product.emoji,
      category_id: category_id !== undefined ? category_id : product.category_id,
      is_active: is_active !== undefined ? is_active : product.is_active,
      distribution_mode: finalMode,
      is_set_menu: is_set_menu !== undefined ? is_set_menu : product.is_set_menu,
      set_items: set_items !== undefined ? (finalIsSet ? set_items : null) : product.set_items,
      set_display_order: set_display_order !== undefined ? set_display_order : product.set_display_order,
      product_recipe_id: nextRecipeId,
      product_ingredient_id: nextStockItemId,
      sort_order: sort_order !== undefined ? sort_order : product.sort_order,
      // 자체 재고 — 레시피가 붙거나 재고아이템에 다이렉트로 붙으면 0 이다(둘 중 하나만 성립한다).
      // 다이렉트면 재고는 **그 재고아이템에** 쌓인다 — 프로덕트 자체 재고와 두 곳에 두지 않는다(POST 와 대칭).
      // current_stock 은 여기서 직접 안 쓴다 — 아래에서 장부(adjustment)로 맞춘다
      min_stock: min_stock !== undefined ? (parseFloat(min_stock) || 0) : product.min_stock,
      // «재고 단위» 칸 쓰기 중단(§4-D) — 기존 값은 그대로 둔다(운영 9행 전부 포장단위와 같은 말).
      stock_unit: product.stock_unit
    });
    // 수량이 바뀌면 장부(adjustment) 한 줄과 함께 — 수정 창에서 고쳐도 이력에 남는다 (2026-10-08 장부 단일 진실)
    if (Math.round((nextSelfStock - prevSelfStock) * 10000) !== 0) {
      await BrandProduct.sequelize.transaction(t => stockLedger.record({
        target: { kind: 'brand_product', row: product }, entity: { type: 'brand', id: req.user?.brand_id || null },
        type: 'adjustment', setTo: nextSelfStock, unit: require('../utils/poLineSpec').selfStockUnit(product, 'ea'),
        notes: (nextRecipeId || nextStockItemId) ? 'Linked to recipe/stock item — self stock cleared' : 'Edited in product form',
        userId: req.user?.id || null, transaction: t,
      }));
    }

    // 브랜드/지점 매핑 업데이트 — mode 별로 적절한 테이블만 갱신
    const { BrandProductBrand: BPB, BrandProductRestaurant: BPR } = require('../models');
    if (brand_ids !== undefined) {
      await BPB.destroy({ where: { product_id: productId } });
      if (finalMode === 'specific_brands' && Array.isArray(brand_ids)) {
        for (const bid of brand_ids) await BPB.create({ product_id: productId, brand_id: bid });
      }
    }
    if (restaurant_ids !== undefined) {
      await BPR.destroy({ where: { product_id: productId } });
      if (finalMode === 'specific_restaurants' && Array.isArray(restaurant_ids)) {
        for (const rid of restaurant_ids) await BPR.create({ product_id: productId, restaurant_id: rid });
      }
    }
    // mode 만 specific 으로 바뀌었는데 ids 안 보낸 경우, 다른 테이블 매핑 정리 (clean)
    if (distribution_mode === 'specific_brands' && restaurant_ids === undefined) {
      await BPR.destroy({ where: { product_id: productId } });
    }
    if (distribution_mode === 'specific_restaurants' && brand_ids === undefined) {
      await BPB.destroy({ where: { product_id: productId } });
    }
    if (distribution_mode === 'all') {
      await BPB.destroy({ where: { product_id: productId } });
      await BPR.destroy({ where: { product_id: productId } });
    }

    // Update option group links
    if (option_group_ids !== undefined) {
      await BrandProductOptionGroupProduct.destroy({ where: { product_id: productId } });
      if (option_group_ids && option_group_ids.length > 0) {
        for (const optionGroupId of option_group_ids) {
          await BrandProductOptionGroupProduct.create({
            product_id: productId,
            option_group_id: optionGroupId
          });
        }
      }
    }

    // Sync to ingredients table
    await syncProductToIngredients(productId);

    // 규격(1팩에 든 양·단위)이 바뀌면 매장 연결의 환산과 안 받은 발주도 따라간다 (2026-12-26 Irene «브랜드제너럴이 바꾸면 바뀌는 거 아니야?»)
    const followed = await BrandProduct.sequelize.transaction((t) => followProductSpec({
      models: require('../models'), sellerType: 'brand', productId: product.id, following, transaction: t
    }));
    if (followed.length) console.log(`[spec-follow] 프로덕트 ${productId} →`, followed.map((f) => `연결 ${f.link_id} ${f.from}→${f.to} (발주 줄 ${f.po_lines.length})`).join(', '));

    // Fetch updated product with associations
    const updatedProduct = await BrandProduct.findByPk(productId, {
      include: [
        { model: BrandProductCategory, as: 'category' },
        { model: Brand, as: 'brands', through: { attributes: [] } },
        {
          model: BrandProductOptionGroup,
          as: 'optionGroups',
          through: { attributes: [] },
          include: [{ model: BrandProductOption, as: 'options' }]
        },
        {
          model: ProductRecipe,
          as: 'productRecipe',
          // `total_ingredient_cost` 는 **수율(yield_amount) 만큼**의 재료비다 — 1단위 값이 아니다.
          //   화면이 마진을 내려면 수율이 함께 있어야 한다(2026-09-20 김치 −540% 사고).
          attributes: ['id', 'name', 'total_ingredient_cost', 'yield_amount', 'yield_unit']
        },
        // 재고아이템 다이렉트 — 목록·단건 모두 연결된 재고아이템을 함께 내려준다(화면이 배지로 쓴다).
        // `unit_cost` 도 **기준양(base_quantity) 만큼**의 값이다 — 같은 이유로 기준양을 함께 보낸다.
        { model: ProductIngredientModel, as: 'stockItem', attributes: STOCK_ITEM_ATTRS }
      ]
    });

    res.json({ success: true, data: updatedProduct });
  } catch (error) {
    const tooLong = tooLongFromDbError(error);
    if (tooLong) return res.status(400).json(tooLong);
    console.error('Update brand product error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update product', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * DELETE /api/brand-products/:productId
 * 제품 삭제
 */
router.delete('/brand-products/:productId', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;

    const product = await BrandProduct.findByPk(productId);
    if (!assertBGOwnsRow(product, req, res)) return;

    // 🔴 레시피가 쓰는 재료는 지우지 않는다 (2026-09-11 Fable 판정) — 아래 `Ingredient.destroy` 가
    //   이 프로덕트에서 복제된 재료 행을 지우면 CASCADE 로 레시피 줄이 흔적 없이 사라진다.
    //   아무것도 지우기 **전에** 묻는다(자동 레시피 삭제보다 앞).
    {
      const { recipesUsingIngredients, inUseBody } = require('../utils/ingredientRecipeUsage');
      const copies = await Ingredient.findAll({ where: { brand_product_id: productId }, attributes: ['id'] });
      const usedBy = await recipesUsingIngredients(copies.map((c) => c.id));
      if (usedBy.length) return res.status(409).json(inUseBody(usedBy, 'An ingredient made from this product'));
    }

    // Delete auto recipe if exists
    if (product.product_recipe_id) {
      const { ProductRecipe: PR, ProductRecipeIngredient: PRI } = require('../models');
      const recipe = await PR.findByPk(product.product_recipe_id);
      if (recipe && recipe.name && recipe.name.endsWith('(auto)')) {
        await PRI.destroy({ where: { recipe_id: recipe.id } });
        await recipe.destroy();
      }
    }

    // Delete linked ingredients first
    await Ingredient.destroy({ where: { brand_product_id: productId } });

    // Delete link tables — incl. distribution tables (brand_product_brands /
    // brand_product_restaurants) whose FK previously blocked the delete with a 500.
    await BrandProductOptionGroupProduct.destroy({ where: { product_id: productId } });
    const { BrandProductBrand, BrandProductRestaurant } = require('../models');
    await BrandProductBrand.destroy({ where: { product_id: productId } });
    await BrandProductRestaurant.destroy({ where: { product_id: productId } });

    await product.destroy();

    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Delete brand product error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete product', code: 'INTERNAL_ERROR' } });
  }
});

/**
 * POST /api/brand-products/:productId/copy
 * Duplicate a product
 */
router.post('/brand-products/:productId/copy', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;

    const original = await BrandProduct.findByPk(productId, {
      include: [
        { model: Brand, as: 'brands', through: { attributes: [] } },
        { model: BrandProductOptionGroup, as: 'optionGroups', through: { attributes: [] } }
      ]
    });

    if (!assertBGOwnsRow(original, req, res)) return;

    const newSku = await generateProductSKU();

    const copy = await BrandProduct.create({
      owner_user_id: original.owner_user_id,
      category_id: original.category_id,
      name: `${cutChars(original.name, maxLengthOf(BrandProduct, 'name') - 7)} (Copy)`, // ' (Copy)' 7자 자리
      description: original.description,
      sku: newSku,
      unit: original.unit,
      base_quantity: original.base_quantity,
      package_unit: original.package_unit,
      unit_price: original.unit_price,
      min_order_quantity: original.min_order_quantity,
      image_url: original.image_url,
      emoji: original.emoji,
      is_active: true,
      is_set_menu: original.is_set_menu,
      set_items: original.set_items,
      set_display_order: original.set_display_order,
      sort_order: original.sort_order,
      distribution_mode: original.distribution_mode,
      product_recipe_id: original.product_recipe_id
    });

    // Copy option group links
    if (original.optionGroups && original.optionGroups.length > 0) {
      for (const og of original.optionGroups) {
        await BrandProductOptionGroupProduct.create({ product_id: copy.id, option_group_id: og.id });
      }
    }

    // Copy distribution links (brand + restaurant) so the duplicate is distributed
    // to the same targets as the original instead of nowhere.
    const { BrandProductBrand: BPB, BrandProductRestaurant: BPR } = require('../models');
    const [brandLinks, restLinks] = await Promise.all([
      BPB.findAll({ where: { product_id: productId }, attributes: ['brand_id'] }),
      BPR.findAll({ where: { product_id: productId }, attributes: ['restaurant_id'] })
    ]);
    for (const bl of brandLinks) await BPB.create({ product_id: copy.id, brand_id: bl.brand_id });
    for (const rl of restLinks) await BPR.create({ product_id: copy.id, restaurant_id: rl.restaurant_id });

    // Sync to ingredients
    await syncProductToIngredients(copy.id);

    const createdProduct = await BrandProduct.findByPk(copy.id, {
      include: [
        { model: BrandProductCategory, as: 'category' },
        { model: Brand, as: 'brands', through: { attributes: [] } },
        { model: BrandProductOptionGroup, as: 'optionGroups', through: { attributes: [] }, include: [{ model: BrandProductOption, as: 'options' }] },
        { model: ProductRecipe, as: 'productRecipe', attributes: ['id', 'name', 'total_ingredient_cost'] },
        // `unit_cost` 도 **기준양(base_quantity) 만큼**의 값이다 — 같은 이유로 기준양을 함께 보낸다.
        { model: ProductIngredientModel, as: 'stockItem', attributes: STOCK_ITEM_ATTRS }
      ]
    });

    res.status(201).json({ success: true, data: createdProduct });
  } catch (error) {
    console.error('Copy brand product error:', error);
    res.status(500).json({ success: false, message: 'Failed to copy product' });
  }
});

/**
 * PUT /api/brand-products/:productId/toggle-active
 * Toggle product active status
 */
router.put('/brand-products/:productId/toggle-active', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;

    const product = await BrandProduct.findByPk(productId);
    if (!assertBGOwnsRow(product, req, res)) return;

    await product.update({ is_active: !product.is_active });

    // Sync to ingredients
    await syncProductToIngredients(productId);

    res.json({
      success: true,
      data: { id: product.id, is_active: product.is_active },
      message: product.is_active ? 'Product activated' : 'Product deactivated'
    });
  } catch (error) {
    console.error('Toggle brand product active error:', error);
    res.status(500).json({ success: false, message: 'Failed to toggle product status' });
  }
});

/**
 * POST /api/brand-products/:productId/stock-item
 * 프로덕트 창에서 **재고아이템과 사 오는 곳까지 한 번에** (2026-09-15 Irene
 * 「각각 등록하고 연결하고 뭐하는 짓이냐고 … 등록문제라고」).
 *
 * 반대 방향은 이미 있었다 — 재고아이템 화면의 `POST /product-ingredients/:id/register-as-product`.
 * 이 라우트는 그 거울이다. **새 개념·새 목록을 만들지 않는다**: 재고아이템은 ProductIngredient,
 * 사 오는 곳은 IngredientSellerProduct 로 기존 자리에 그대로 쓴다(docs/TRADE_STRUCTURE.md).
 *
 * ⛔ 자동 생성 금지 — 화면이 「만들기」를 눌러 이 라우트를 부를 때만 만든다. 프로덕트 저장이
 *    재고아이템을 자동 복제하던 것이 2026-06-08·07-05 의 «같은 물건 두 줄» 사고였다.
 *    같은 이름이 이미 있으면 409 로 먼저 보여주고, 사람이 고르거나 force 로만 새로 만든다.
 *
 * body:
 *   existing_stock_item_id  기존 재고아이템에 붙이기(이걸 주면 아무것도 새로 만들지 않는다)
 *   name·unit·base_quantity·min_stock  새로 만들 때의 값(비면 프로덕트 값)
 *   category_id · category_name  새로 만들 때의 재고 카테고리(id 우선 · 이름은 같은 이름 재사용/없으면 생성 — ⑫)
 *   force                   같은 이름이 있어도 새로 만든다
 *   seller_source           { seller_type, seller_entity_id, seller_product_id, unit_price, unit_conversion? }
 *                           = 우리가 **사 오는** 쪽. 비면 연결만 하고 끝난다.
 */
router.post('/brand-products/:productId/stock-item', authenticateToken, requireBGScope, async (req, res) => {
  const { sequelize } = require('../config/database');
  const t = await sequelize.transaction();
  try {
    const { IngredientSellerProduct, SupplierContract, SupplierProduct } = require('../models');
    const product = await BrandProduct.findByPk(parseInt(req.params.productId, 10), { transaction: t });
    if (!product || (product.owner_user_id != null && product.owner_user_id !== req.bgOwnerId)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Product not found' });
    }
    // 프로덕트는 재고아이템 하나 **또는** 레시피 — 둘 다면 어느 쪽에서 재고를 뺄지 알 수 없다.
    if (product.product_recipe_id) {
      await t.rollback();
      return res.status(400).json({
        success: false, code: 'RECIPE_ALREADY_LINKED',
        message: 'This product already uses a recipe. A product links to either a recipe or one stock item.'
      });
    }

    const body = req.body || {};
    let stockItem = null;

    const existingId = parseInt(body.existing_stock_item_id, 10);
    if (Number.isFinite(existingId)) {
      stockItem = await ProductIngredientModel.findByPk(existingId, { transaction: t });
      if (!stockItem || (stockItem.owner_user_id != null && stockItem.owner_user_id !== req.bgOwnerId)) {
        await t.rollback();
        return res.status(404).json({ success: false, message: 'Stock item not found' });
      }
      const incompatible = unitIncompatible(stockItem, product);
      if (incompatible) { await t.rollback(); return res.status(incompatible.status).json(incompatible.body); }
    } else {
      // 재고아이템 이름 칸은 상품보다 짧다(100자) — 넘는 뒤쪽은 자른다(전에는 상품만 저장되고 여기서 500)
      const name = cutChars(sanitizeString(String(body.name || product.name || '')), maxLengthOf(ProductIngredientModel, 'name'));
      if (!name) {
        await t.rollback();
        return res.status(400).json({ success: false, message: 'name is required' });
      }
      // 같은 이름이 이미 있으면 **먼저 보여준다**. 고르는 것은 사람이다.
      if (!body.force) {
        const dup = await ProductIngredientModel.findAll({
          where: { owner_user_id: req.bgOwnerId, name },
          attributes: ['id', 'name', 'unit', 'base_quantity', 'unit_cost'],
          limit: 5, transaction: t
        });
        if (dup.length) {
          await t.rollback();
          return res.status(409).json({
            success: false, code: 'DUPLICATE_STOCK_ITEM',
            message: `A stock item named "${name}" already exists`,
            data: { candidates: dup }
          });
        }
      }
      // 재고 카테고리 — 화면 칸에서 고른 것(category_id) 또는 «‹상품 카테고리› 로 새로 만들기»(category_name).
      //   만드는 순간 한 번만 정한다(상품 분류와 동기화 없음 · docs/TRADE_STRUCTURE.md ⑫).
      const { resolveStockItemCategory } = require('../utils/stockItemCategory');
      const cat = await resolveStockItemCategory({
        ownerUserId: req.bgOwnerId, categoryId: body.category_id, categoryName: body.category_name, transaction: t
      });
      if (cat.error) { await t.rollback(); return res.status(cat.error.status).json(cat.error.body); }
      const { generateCode } = require('../utils/codeGenerator');
      const code = await generateCode(ProductIngredientModel, 'PI', { whereClause: { owner_user_id: req.bgOwnerId } });
      const bq = parseFloat(body.base_quantity != null ? body.base_quantity : product.base_quantity);
      stockItem = await ProductIngredientModel.create({
        owner_user_id: req.bgOwnerId,
        category_id: cat.id,
        code,
        name,
        unit: sanitizeString(String(body.unit || product.unit || '')).slice(0, 20) || null,
        base_quantity: Number.isFinite(bq) && bq > 0 ? bq : 1,
        // 원가는 사 오는 쪽이 정한다 — 판매가를 베끼지 않는다. 사람이 상품 창에 적은 원가만 받는다
        // (재고아이템 POST 와 같다 · 0 이면 공급처를 붙일 때 그 가격이 들어온다 — costSync onlyIfZero).
        unit_cost: Math.max(0, parseFloat(body.unit_cost) || 0),
        min_stock: parseFloat(body.min_stock) || 0,
        current_stock: 0, // 개시 재고는 아래 장부(initial)로 — 장부 없이 수량이 생기지 않게
        is_active: true
      }, { transaction: t });
      const startQty = Math.max(0, parseFloat(body.current_stock) || 0);
      if (startQty > 0) {
        await stockLedger.record({
          target: { kind: 'product_ingredient', row: stockItem }, entity: { type: 'brand', id: req.user?.brand_id || null },
          type: 'initial', setTo: startQty, notes: 'Initial stock', userId: req.user?.id || null, transaction: t,
        });
      }
    }

    await product.update({ product_ingredient_id: stockItem.id }, { transaction: t });
    // 다이렉트로 붙으면 재고는 그 재고아이템에서 센다 — 상품 자체 재고는 0 으로(PUT 과 같은 문구·같은 함수).
    // 단위가 달라(pack 수 ↔ 취급단위) 재고아이템으로 옮기지 않는다 — 사람이 적는다(Fable 설계 D5).
    if ((parseFloat(product.current_stock) || 0) !== 0) {
      await stockLedger.record({
        target: { kind: 'brand_product', row: product }, entity: { type: 'brand', id: req.user?.brand_id || null },
        type: 'adjustment', setTo: 0, unit: require('../utils/poLineSpec').selfStockUnit(product, 'ea'),
        notes: 'Linked to recipe/stock item — self stock cleared', userId: req.user?.id || null, transaction: t,
      });
    }

    // 사 오는 곳 — 재고아이템에 붙는다(프로덕트가 아니다). 프로덕트의 가격·규격은 **파는 기준**이고
    // 여기 값은 **사는 기준**이라 서로 다른 숫자다.
    let sellerSource = null;
    const src = body.seller_source;
    if (src && src.seller_product_id) {
      const VALID = ['system_admin', 'brand', 'foodcourt', 'supplier'];
      if (!VALID.includes(src.seller_type)) {
        await t.rollback();
        return res.status(400).json({ success: false, message: 'Invalid seller_type' });
      }
      const sellerProductId = parseInt(src.seller_product_id, 10);
      const price = parseFloat(src.unit_price);
      if (!Number.isFinite(sellerProductId) || !(price >= 0)) {
        await t.rollback();
        return res.status(400).json({ success: false, message: 'seller_product_id and unit_price are required' });
      }
      if (src.seller_type === 'supplier') {
        const supplierId = parseInt(src.seller_entity_id, 10);
        const brandIds = (await Brand.findAll({
          where: { owner_id: req.bgOwnerId }, attributes: ['id'], transaction: t
        })).map(b => b.id);
        const contract = Number.isFinite(supplierId) && brandIds.length
          ? await SupplierContract.findOne({
              where: {
                supplier_company_id: supplierId, entity_type: 'brand',
                entity_id: brandIds, status: 'active'
              }, transaction: t
            })
          : null;
        if (!contract) {
          await t.rollback();
          return res.status(400).json({
            success: false, code: 'NO_ACTIVE_CONTRACT', message: 'No active contract with this supplier'
          });
        }
        // 상품이 그 업체 것이고, 전용이면 그 업체와 계약한 내 브랜드 중 하나가 대상인가(2026-11-28 Fable 게이트 F2)
        const Aud = require('../utils/supplierProductAudience');
        const linkable = await Aud.assertSupplierProductLinkable(supplierId, sellerProductId,
          await Aud.contractedBrandBuyers(supplierId, brandIds, { transaction: t }), { transaction: t });
        if (!linkable.ok) { await t.rollback(); return res.status(linkable.status).json(linkable.body); }
      }
      // 환산 기본값 = 「발주 줄 1개에 든 내용물 양」. 공급업체 상품의 기준수량이 그 숫자다
      // (14 kg/carton 이면 14). 안 주면 여기서 읽어 채운다 — 사람이 다시 계산하지 않게.
      let conv = parseFloat(src.unit_conversion);
      if (!(conv > 0) && src.seller_type === 'supplier') {
        const sp = await SupplierProduct.findByPk(sellerProductId, {
          attributes: ['base_quantity'], transaction: t
        });
        const spBq = sp ? parseFloat(sp.base_quantity) : NaN;
        conv = Number.isFinite(spBq) && spBq > 0 ? spBq : 1;
      }
      sellerSource = await IngredientSellerProduct.create({
        ingredient_id: null,
        product_ingredient_id: stockItem.id,
        seller_type: src.seller_type,
        seller_entity_id: src.seller_entity_id ? parseInt(src.seller_entity_id, 10) : null,
        seller_product_id: sellerProductId,
        unit_price: price,
        unit_conversion: conv > 0 ? conv : 1,
        is_preferred: true,
        is_active: true
      }, { transaction: t });
      // 원가가 비어 있으면 공급처 가격으로 채운다 — 재고아이템 화면의 연결 문과 같은 규칙(사람 값 보존)
      const { recomputeUnitCost } = require('../services/costSync');
      await recomputeUnitCost('product_ingredient', stockItem.id, { onlyIfZero: true, sequelize, transaction: t });
    }

    await t.commit();
    res.status(201).json({
      success: true,
      data: { stock_item: stockItem, seller_source: sellerSource },
      message: 'Stock item linked'
    });
  } catch (error) {
    try { await t.rollback(); } catch (e) { /* already settled */ }
    console.error('POST /brand-products/:productId/stock-item error:', error);
    res.status(500).json({ success: false, message: 'Failed to link stock item' });
  }
});

// ============================================
// 브랜드별 제품 조회 (레시피/발주용)
// ============================================

/**
 * GET /api/brands/:brandId/products
 * 특정 브랜드에 연결된 제품 목록 조회
 */
router.get('/brands/:brandId/products', authenticateToken, async (req, res) => {
  try {
    const { brandId } = req.params;

    // Resolve BG owner and verify caller owns this brand
    const brand = await Brand.findByPk(brandId, { attributes: ['owner_id'] });
    if (!brand) {
      return res.status(404).json({ success: false, message: 'Brand not found' });
    }
    // 소유자 · 이 브랜드를 맡은 매니저(2026-10-11 — 판정은 brandIdsForUser 하나)
    let canSee = req.user.role === 'System Admin' || brand.owner_id === req.user.id;
    if (!canSee && req.user.role === 'Brand Manager') {
      const { brandIdsForUser } = require('../utils/managerBrandScope');
      canSee = (await brandIdsForUser(req.user)).includes(parseInt(brandId, 10));
    }
    if (!canSee) {
      return res.status(404).json({ success: false, message: 'Brand not found' });
    }

    // Brand-products are BG-scoped (shared across BG's brands)
    const products = await BrandProduct.findAll({
      where: brand.owner_id != null ? { owner_user_id: brand.owner_id } : {},
      include: [
        {
          model: BrandProductCategory,
          as: 'category',
          attributes: ['id', 'name', 'emoji']
        },
        {
          model: BrandProductOptionGroup,
          as: 'optionGroups',
          through: { attributes: [] },
          include: [
            {
              model: BrandProductOption,
              as: 'options'
            }
          ]
        }
      ],
      order: [['sort_order', 'ASC'], ['name', 'ASC']]
    });

    res.json({ success: true, data: products });
  } catch (error) {
    console.error('Get brand products error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch products', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Brand Product Recipe Management
// ============================================

/**
 * GET /api/brand-products/:productId/recipe
 * Get product with recipe details
 */
router.get('/brand-products/:productId/recipe', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;

    const product = await BrandProduct.findByPk(productId, {
      include: [
        {
          model: Recipe,
          as: 'recipe',
          include: [{
            model: RecipeIngredient,
            as: 'recipeIngredients',
            include: [{
              model: Ingredient,
              as: 'ingredient',
              attributes: ['id', 'name', 'unit', 'unit_cost', 'category', 'current_stock']
            }]
          }]
        }
      ]
    });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // Calculate total ingredient cost if recipe exists
    let totalCost = 0;
    if (product.recipe && product.recipe.recipeIngredients) {
      product.recipe.recipeIngredients.forEach(ri => {
        if (ri.ingredient) {
          const ingredientCost = parseFloat(ri.ingredient.unit_cost) * parseFloat(ri.quantity);
          totalCost += ingredientCost;
        }
      });
    }

    res.json({
      success: true,
      data: {
        product: {
          id: product.id,
          name: product.name,
          unit_price: product.unit_price,
          category: product.category,
          recipe_id: product.recipe_id
        },
        recipe: product.recipe ? {
          id: product.recipe.id,
          name: product.recipe.name,
          description: product.recipe.description,
          prep_time: product.recipe.prep_time,
          cook_time: product.recipe.cook_time,
          total_ingredient_cost: totalCost,
          ingredients: product.recipe.recipeIngredients?.map(ri => ({
            id: ri.id,
            ingredient_id: ri.ingredient_id,
            ingredient_name: ri.ingredient?.name,
            quantity: parseFloat(ri.quantity),
            unit: ri.unit,
            unit_cost: parseFloat(ri.ingredient?.unit_cost || 0),
            total_cost: parseFloat(ri.ingredient?.unit_cost || 0) * parseFloat(ri.quantity),
            current_stock: parseFloat(ri.ingredient?.current_stock || 0),
            notes: ri.notes
          })) || []
        } : null
      }
    });
  } catch (error) {
    console.error('Error fetching product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch product recipe' });
  }
});

/**
 * PUT /api/brand-products/:productId/recipe
 * Link/unlink recipe to product
 */
router.put('/brand-products/:productId/recipe', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;
    const { recipe_id } = req.body;

    const product = await BrandProduct.findByPk(productId);

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // If recipe_id is provided, verify it exists
    if (recipe_id) {
      const recipe = await Recipe.findByPk(recipe_id);
      if (!recipe) {
        return res.status(404).json({ success: false, message: 'Recipe not found' });
      }
    }

    await product.update({ recipe_id: recipe_id || null });

    res.json({
      success: true,
      message: recipe_id ? 'Recipe linked successfully' : 'Recipe unlinked successfully',
      data: { product_id: productId, recipe_id }
    });
  } catch (error) {
    console.error('Error updating product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to update product recipe' });
  }
});

/**
 * POST /api/brand-products/:productId/recipe
 * Create inline recipe for a product (creates recipe and links it)
 */
router.post('/brand-products/:productId/recipe', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;
    const { name, description, ingredients, prep_time, cook_time } = req.body;

    const product = await BrandProduct.findByPk(productId, {
      include: [{ model: Brand, as: 'brands', through: { attributes: [] } }]
    });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // Get brand_id from the product's first linked brand
    const brandId = product.brands && product.brands.length > 0 ? product.brands[0].id : null;

    // Create recipe
    const recipe = await Recipe.create({
      owner_type: 'brand',
      brand_id: brandId,
      restaurant_id: null,
      name: name || product.name,
      description,
      prep_time,
      cook_time,
      is_active: true
    });

    // Add ingredients if provided
    let totalCost = 0;
    if (ingredients && ingredients.length > 0) {
      for (const ing of ingredients) {
        // Get ingredient unit cost
        const ingredient = await Ingredient.findByPk(ing.ingredient_id);
        const cost = ingredient ? parseFloat(ingredient.unit_cost) * parseFloat(ing.quantity) : 0;
        totalCost += cost;

        await RecipeIngredient.create({
          recipe_id: recipe.id,
          ingredient_id: ing.ingredient_id,
          quantity: ing.quantity,
          unit: ing.unit,
          cost,
          notes: ing.notes
        });
      }

      // Update recipe total cost
      await recipe.update({ total_ingredient_cost: totalCost });
    }

    // Link recipe to product
    await product.update({ recipe_id: recipe.id });

    res.json({
      success: true,
      message: 'Recipe created and linked successfully',
      data: {
        product_id: productId,
        recipe_id: recipe.id,
        recipe_name: recipe.name,
        total_ingredient_cost: totalCost
      }
    });
  } catch (error) {
    console.error('Error creating product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to create product recipe' });
  }
});

/**
 * PUT /api/brand-products/:productId/recipe/ingredients
 * Update recipe ingredients for a product's recipe
 */
router.put('/brand-products/:productId/recipe/ingredients', authenticateToken, requireBGScope, async (req, res) => {
  try {
    const { productId } = req.params;
    const { ingredients } = req.body;

    const product = await BrandProduct.findByPk(productId);

    if (!product || !product.recipe_id) {
      return res.status(404).json({ success: false, message: 'Product or recipe not found' });
    }

    const recipeId = product.recipe_id;

    // Delete existing ingredients
    await RecipeIngredient.destroy({
      where: { recipe_id: recipeId }
    });

    // Add new ingredients
    let totalCost = 0;
    if (ingredients && ingredients.length > 0) {
      for (const ing of ingredients) {
        const ingredient = await Ingredient.findByPk(ing.ingredient_id);
        const cost = ingredient ? parseFloat(ingredient.unit_cost) * parseFloat(ing.quantity) : 0;
        totalCost += cost;

        await RecipeIngredient.create({
          recipe_id: recipeId,
          ingredient_id: ing.ingredient_id,
          quantity: ing.quantity,
          unit: ing.unit,
          cost,
          notes: ing.notes
        });
      }
    }

    // Update recipe total cost
    await Recipe.update(
      { total_ingredient_cost: totalCost },
      { where: { id: recipeId } }
    );

    res.json({
      success: true,
      message: 'Recipe ingredients updated successfully',
      data: {
        recipe_id: recipeId,
        total_ingredient_cost: totalCost,
        ingredient_count: ingredients?.length || 0
      }
    });
  } catch (error) {
    console.error('Error updating recipe ingredients:', error);
    res.status(500).json({ success: false, message: 'Failed to update recipe ingredients' });
  }
});

// NOTE: GET /api/brands/:brandId/recipes is handled by recipes.js
// Removed duplicate route that was limiting response fields

module.exports = router;
module.exports.syncProductToIngredients = syncProductToIngredients;
