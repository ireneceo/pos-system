// 레스토랑 재료(ingredient) 라우트
// 마운트: /api/restaurants

const express = require('express');
const { menuCategoryError } = require('../utils/menuCategoryTree');
const router = express.Router();
const { stockProductWhere } = require('../utils/restaurantStockScopes');
require('../models'); // Load associations
const { readableIngredient, writableIngredient } = require('../utils/brandStockAccess');
const { conversionStatusFor } = require('../services/sellerLinkConversion');
const Restaurant = require('../models/Restaurant');
const User = require('../models/User');
const Brand = require('../models/Brand');
const Foodcourt = require('../models/Foodcourt');
const Invoice = require('../models/Invoice');
const Order = require('../models/Order');
const PlanTemplate = require('../models/PlanTemplate');
const Category = require('../models/Category');
const Product = require('../models/Product');
const AddonModule = require('../models/AddonModule');
const { Recipe, Ingredient, RecipeIngredient } = require('../models');
const CompanySettings = require('../models/CompanySettings');
const { Op } = require('sequelize');
const { authenticateToken, checkRestaurantAccess, requireRole } = require('../middleware/auth');
const { requireRestaurantModule } = require('../middleware/requireModule');
const { validateRestaurantCreation, sanitizeString } = require('../middleware/validation');
const jwt = require('jsonwebtoken');
const { getTodayBounds, getRestaurantTimezone } = require('../utils/dateTimeHelper');
const { deleteOldImages, saveImageToFile } = require('../utils/imageProcessor');
const { attachSellerProductActive } = require('../utils/poSellerProductActive');

// Tier gate (P0-3, 2026-06-08): restaurant-owned ingredient management is an
// Advanced-tier feature (inventory_management OR ingredients module — mirrors the
// frontend ui_routes for /ingredients). This router (mounted in the
// /api/restaurants barrel) is the primary handler for /:rid/ingredients, so the
// gate must live here too — the ingredients.js gate only covers the fall-through
// paths it serves at /api. Scoped to the /:restaurantId/ingredients prefix so
// sibling /:restaurantId/* routes in the barrel are unaffected.
const restaurantIngredientGate = requireRestaurantModule(['inventory_management', 'ingredients'], 'restaurantId');
router.use('/:restaurantId/ingredients', authenticateToken, restaurantIngredientGate);

// base64 data URL이 들어오면 디스크 파일로 저장하고 URL 반환.
// 이미 URL이면 그대로, 빈/null이면 null. ingredient image_url 표준화.
async function normalizeIngredientImage(value, scopeId) {
  if (value == null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/')) return trimmed;
  if (trimmed.startsWith('data:image/')) {
    const filename = `ingredient_${scopeId}_${Date.now()}`;
    const url = await saveImageToFile(trimmed, filename, { subdir: 'ingredients', maxWidth: 600, maxHeight: 600 });
    return url || null;
  }
  return null;
}

// 이 재료를 **이미 그대로 파는 메뉴**(직접 FK products.ingredient_id) — 브랜드 재고 목록 sold_as_product 와 같은 모양 (2026-10-15 Fable D4).
//   화면이 이걸 보고 «Also sell as menu» 대신 «Sold as: ‹이름›» 을 띄운다(같은 재료로 메뉴 두 개 금지 — 서버도 409).
async function soldAsMenuMap(restaurantId, ingredientIds) {
  const out = {};
  if (!ingredientIds.length) return out;
  const rows = await Product.findAll({
    where: { restaurant_id: parseInt(restaurantId, 10), ingredient_id: { [Op.in]: ingredientIds }, is_active: true },
    attributes: ['id', 'name', 'ingredient_id']
  });
  rows.forEach((p) => { if (!out[p.ingredient_id]) out[p.ingredient_id] = { id: p.id, name: p.name }; });
  return out;
}

router.get('/:restaurantId/ingredients', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const includeSellers = req.query.include === 'sellers';
    const hasSellersFilter = req.query.has_sellers === '1' || req.query.has_sellers === 'true';

    const IngredientCategory = require('../models/IngredientCategory');
    const ingredients = await Ingredient.findAll({
      where: { restaurant_id: restaurantId },
      order: [['name', 'ASC']],
      include: [{
        model: IngredientCategory,
        as: 'ingredientCategory',
        // is_staff_meal — 발주 담기 화면의 «직원식» 배지 (2026-10-07 Fable 판정 ⑪)
        attributes: ['id', 'name', 'emoji', 'is_staff_meal']
      }]
    });

    // ?include=sellers — cart-first PO UI 용. IngredientSellerProduct + seller 회사명 join.
    if (includeSellers) {
      const IngredientSellerProduct = require('../models/IngredientSellerProduct');
      const SupplierCompany = require('../models/SupplierCompany');
      const SupplierProduct = require('../models/SupplierProduct');
      const SupplierProductOptionGroup = require('../models/SupplierProductOptionGroup');
      const SupplierProductOption = require('../models/SupplierProductOption');

      const ingIds = ingredients.map(i => i.id);
      const mappings = ingIds.length === 0 ? [] : await IngredientSellerProduct.findAll({
        where: { ingredient_id: { [Op.in]: ingIds }, is_active: true },
        order: [['is_preferred', 'DESC'], ['unit_price', 'ASC']]
      });

      // 매핑된 supplier_product 의 옵션 그룹 lookup (Mine 탭 카드 옵션 표시용)
      const supplierProductIds = [...new Set(mappings.filter(m => m.seller_type === 'supplier').map(m => m.seller_product_id))];
      const supProds = supplierProductIds.length === 0 ? [] : await SupplierProduct.findAll({
        where: { id: { [Op.in]: supplierProductIds } },
        include: [{
          model: SupplierProductOptionGroup,
          as: 'optionGroups',
          attributes: ['id', 'name', 'is_required', 'min_selections', 'max_selections', 'sort_order'],
          through: { attributes: [] },
          include: [{
            model: SupplierProductOption,
            as: 'options',
            attributes: ['id', 'name', 'price_adjustment', 'sort_order'],
            where: { is_active: true },
            required: false
          }],
          required: false
        }]
      });
      // Supplier product identity (name + SKU) for display next to internal name/code (P0-1).
      const spInfoById = {};
      for (const sp of supProds) {
        spInfoById[sp.id] = { name: sp.name || null, sku: sp.sku || null,
          unit: sp.unit || null,
          base_quantity: sp.base_quantity != null ? parseFloat(sp.base_quantity) : 1,
          package_unit: sp.package_unit || null,
          order_mode: sp.order_mode || 'pack' };
      }
      const optsBySpId = {};
      for (const sp of supProds) {
        optsBySpId[sp.id] = (sp.optionGroups || [])
          .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
          .map(g => ({
            id: g.id, name: g.name, is_required: !!g.is_required,
            min_selections: g.min_selections || 0, max_selections: g.max_selections || 1,
            options: (g.options || [])
              .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
              .map(o => ({ id: o.id, name: o.name, price_adjustment: parseFloat(o.price_adjustment) || 0 }))
          }));
      }

      const supplierIds = [...new Set(mappings.filter(m => m.seller_type === 'supplier').map(m => m.seller_entity_id).filter(Boolean))];
      const brandIds = [...new Set(mappings.filter(m => m.seller_type === 'brand').map(m => m.seller_entity_id).filter(Boolean))];
      const foodcourtIds = [...new Set(mappings.filter(m => m.seller_type === 'foodcourt').map(m => m.seller_entity_id).filter(Boolean))];

      // 판매자 표시명은 **공용 단일소스**(utils/sellerNames)를 쓴다.
      // ⚠ 2026-08-28 Irene: 거래처가 "with MIN"(브랜드명)으로 떠서 헷갈렸다 — 여기서 브랜드 테이블의
      //   `name` 만 직접 읽고 `company_name`(GIT Consulting)을 안 봤기 때문이다.
      //   각자 조회를 짜면 이런 어긋남이 또 난다. 단일소스 경유로 고정한다.
      const { resolveSellers, getSellerName, getSeller } = require('../utils/sellerNames');
      const sellerResolved = await resolveSellers(
        mappings.map(m => ({ seller_type: m.seller_type, seller_entity_id: m.seller_entity_id }))
      );
      // 배송 지역 (2026-10-07 Fable) — 이 매장 주소의 주(州)로 판매자 지역을 고른다(계산은 서버 총액이 진실).
      const { resolveDeliveryZone } = require('../utils/deliveryZones');
      const buyerLoc = await require('../models/Restaurant').findByPk(restaurantId, { attributes: ['state', 'postal_code', 'country'] })
        .then(r => (r ? { state: r.state, postal_code: r.postal_code, country: r.country } : null))
        .catch(() => null);

      // Brand seller sources carry the brand's OWN product name/SKU — different from the
      // restaurant's internal stock item name. Resolve them like supplier products so the
      // item shows the brand's product name + code, not just "BRAND · <brand>". (Irene 2026-07-05, ③ 확장)
      const BrandProduct = require('../models/BrandProduct');
      const brandProductIds = [...new Set(mappings.filter(m => m.seller_type === 'brand').map(m => m.seller_product_id).filter(Boolean))];
      const brandProds = brandProductIds.length
        ? await BrandProduct.findAll({ where: { id: { [Op.in]: brandProductIds } },
            attributes: ['id', 'name', 'sku', 'unit', 'base_quantity', 'package_unit', 'order_mode'], paranoid: false })
        : [];
      // 규격·주문방식까지 담는다 — 빠뜨리면 브랜드 상품이 늘 "낱개 주문"으로 보인다.
      const bpInfoById = Object.fromEntries(brandProds.map(b => [b.id, {
        name: b.name, sku: b.sku,
        unit: b.unit || null,
        base_quantity: b.base_quantity != null ? parseFloat(b.base_quantity) : 1,
        package_unit: b.package_unit || null,
        order_mode: b.order_mode || 'pack'
      }]));

      // 재고 쪽 단위 — 확인 상태 판정에 필요하다.

      const stockUnitById = Object.fromEntries(ingredients.map(i => [i.id, {

        unit: i.unit, base_quantity: i.base_quantity, package_unit: i.package_unit, package_quantity: i.package_quantity

      }]));

      const sellersByIngredient = {};
      for (const m of mappings) {
        const arr = sellersByIngredient[m.ingredient_id] || (sellersByIngredient[m.ingredient_id] = []);
        let sellerName = m.seller_type === 'system_admin'
          ? 'PurpleHere'
          : (getSellerName(sellerResolved, m.seller_type, m.seller_entity_id) || 'Unknown');
        const groups = (m.seller_type === 'supplier' ? (optsBySpId[m.seller_product_id] || []) : []);
        const spInfo = (m.seller_type === 'supplier' ? spInfoById[m.seller_product_id]
                      : m.seller_type === 'brand' ? bpInfoById[m.seller_product_id]
                      : null) || {};
        arr.push({
          id: m.id,
          seller_product_id: m.seller_product_id,
          seller_type: m.seller_type,
          seller_entity_id: m.seller_entity_id,
          seller_name: sellerName,
          // 배송 조건 (2026-09-17 Fable 판정 ⑦) — 담기 화면이 판매자 묶음마다 배송비를 즉시 보여준다.
          //   값은 resolveSellers 가 준 것 그대로다(따로 조회하지 않는다 — 규칙이 갈라지지 않게).
          //   delivery_fee 가 null 이면 «미설정» — 무료가 아니다.
          seller_min_order_amount: (() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            return row && row.min_order_amount != null ? row.min_order_amount : null;
          })(),
          seller_delivery_fee: (() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            return row && row.delivery_fee != null ? row.delivery_fee : null;
          })(),
          // 배송 가능 지역 안내 글 (2026-09-28 Fable) — 같은 판매자 행에서 꺼낸다. 표시 전용.
          seller_delivery_policy: (() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            return row && row.delivery_policy ? row.delivery_policy : null;
          })(),
          // 배송 지역 (2026-10-07 Fable) — 이 매장에 대해 고른 지역 {id,name,fee} 또는 null + 사유
          ...(() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            if (!row || !row.delivery_zones) return { seller_delivery_zone: null, seller_delivery_zone_reason: null };
            const z = resolveDeliveryZone(row.delivery_zones, buyerLoc);
            return { seller_delivery_zone: z.zone, seller_delivery_zone_reason: z.reason };
          })(),
          // 발주 마감·배송일 (2026-10-27 Fable) — resolveSellers 가 계산한 값 그대로(따로 조회·계산하지 않는다)
          seller_order_windows: (() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            return row && row.order_windows ? row.order_windows : null;
          })(),
          // 판매자 통화 — 발주 통화와 다르면 서버가 배송비 규칙을 적용하지 않는다(0 저장).
          //   화면이 통화를 따로 조회하면 규칙이 두 벌이 되므로 여기서 같이 내려준다. (2026-09-17 게이트 B-2)
          seller_currency: (() => {
            const row = getSeller(sellerResolved, m.seller_type, m.seller_entity_id);
            return row && row.currency ? row.currency : null;
          })(),
          seller_product_name: spInfo.name || null,
          seller_product_sku: spInfo.sku || null,
          // 규격·주문방식 — 구매 화면의 "5kg/포대" 표시와 kg 소수 입력을 결정한다.
          // (2026-08-30 단위주문. 공급업체·브랜드 양쪽에서 온다 — 없으면 'pack' = 현행 동작)
          seller_unit: spInfo.unit ?? null,
          base_quantity: spInfo.base_quantity ?? 1,
          // 기준단위(포장) — «10 kg/BOX × 3 BOX» 의 BOX (2026-09-11, utils/poLineSpec.js)
          seller_package_unit: spInfo.package_unit ?? null,
          order_mode: spInfo.order_mode ?? 'pack',
          unit_price: parseFloat(m.unit_price),
          unit_conversion: parseFloat(m.unit_conversion),
          min_order_quantity: m.min_order_quantity,
          lead_time_days: m.lead_time_days,
          is_preferred: m.is_preferred,
          option_groups: groups,
          has_options: groups.length > 0,
          // 「1 판매단위 = 몇 재고단위」 확인 상태 — 판정은 서버 한 곳(services/sellerLinkConversion).
          conversion_confirmed_at: m.conversion_confirmed_at,
          ...conversionStatusFor({
            unit_conversion: parseFloat(m.unit_conversion),
            seller_unit: spInfo.unit ?? null,
            base_quantity: spInfo.base_quantity ?? 1,
            order_mode: spInfo.order_mode ?? 'pack',
            conversion_confirmed_at: m.conversion_confirmed_at,
            conversion_confirmed_pair: m.conversion_confirmed_pair
          }, stockUnitById[m.ingredient_id])
        });
      }

      const soldAs = await soldAsMenuMap(req.params.restaurantId, ingredients.map(i => i.id));
      let enriched = ingredients.map(ing => {
        const plain = ing.toJSON();
        plain.sellers = sellersByIngredient[plain.id] || [];
        plain.sold_as_menu = soldAs[plain.id] || null;
        return plain;
      });

      if (hasSellersFilter) {
        enriched = enriched.filter(ing => ing.sellers.length > 0);
      }

      // 판매 중지 상품 표시 — 발주 검사와 같은 판정(utils/poSellerProductActive.js)
      try { await attachSellerProductActive(enriched.flatMap(i => i.sellers || [])); } catch (e) { console.error('[seller-active] attach failed:', e.message); }
      try { await require('../utils/sellerStockPool').attachBrandSellerStock(enriched.flatMap(i => i.sellers || [])); } catch (e) { console.error('[seller-stock] attach failed:', e.message); }   // 브랜드 재고 안내(phase2 §5-1)
      return res.json({ success: true, data: enriched });
    }

    const soldAsPlain = await soldAsMenuMap(req.params.restaurantId, ingredients.map(i => i.id));
    res.json({ success: true, data: ingredients.map(i => ({ ...i.toJSON(), sold_as_menu: soldAsPlain[i.id] || null })) });
  } catch (error) {
    console.error('Get restaurant ingredients error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to load ingredients', code: 'INTERNAL_ERROR' } });
  }
});

// Get linked recipes/products for an ingredient
router.get('/:restaurantId/ingredients/:ingredientId/usage', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId, ingredientId } = req.params;
    const { RecipeIngredient, Recipe, Product } = require('../models');
    const { Op } = require('sequelize');

    // Recipes using this ingredient (scoped to this restaurant or brand recipes)
    const recipeLinks = await RecipeIngredient.findAll({
      where: { ingredient_id: ingredientId },
      include: [{ model: Recipe, as: 'recipe', attributes: ['id', 'name', 'owner_type', 'restaurant_id', 'brand_id'] }]
    });
    const recipes = recipeLinks
      .filter(rl => rl.recipe)
      .filter(rl => rl.recipe.restaurant_id == restaurantId || rl.recipe.owner_type === 'brand')
      .map(rl => ({ id: rl.recipe.id, name: rl.recipe.name, owner_type: rl.recipe.owner_type }));

    // Deduplicate recipes by id
    const uniqueRecipes = [...new Map(recipes.map(r => [r.id, r])).values()];

    // Products (menus) in THIS restaurant linked via recipe_id
    const recipeIds = uniqueRecipes.map(r => r.id);
    let products = [];
    if (recipeIds.length > 0) {
      products = await Product.findAll({
        where: { recipe_id: { [Op.in]: recipeIds }, restaurant_id: restaurantId },
        attributes: ['id', 'name', 'price', 'recipe_id']
      });
      products = products.map(p => p.get({ plain: true }));
    }

    res.json({ success: true, data: { recipes: uniqueRecipes, products } });
  } catch (error) {
    console.error('Get ingredient usage error:', error);
    res.status(500).json({ success: false, message: 'Failed to get ingredient usage' });
  }
});

const { ingredientFieldError } = require('../utils/stockInput');
// 같은 이름 재료 막기 (2026-12-29 M3) — 같은 매장·켜진 재료, 앞뒤 공백·대소문자 무시. CSV·카탈로그 담기 길은 대상 아님.
const nameKey = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
async function duplicateIngredient(restaurantId, name, excludeId = null) {
  const key = nameKey(name);
  const rows = await Ingredient.findAll({
    where: { restaurant_id: restaurantId, owner_type: 'restaurant', is_active: true }, attributes: ['id', 'name']
  });
  return rows.find(r => r.id !== excludeId && nameKey(r.name) === key) || null;
}
const duplicateNameBody = (row) => {
  const message = `"${row.name}" already exists. Use the existing item or choose another name.`;
  return { success: false, code: 'DUPLICATE_NAME', message, existing_id: row.id, error: { code: 'DUPLICATE_NAME', message, existing_id: row.id } };
};
router.post('/:restaurantId/ingredients', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const {
      code, name, image_url, category, ingredient_category_id, unit,
      base_quantity, package_unit, package_quantity, unit_cost, supplier_name, supplier_id, min_stock
    } = req.body;

    const badField = ingredientFieldError(req.body, { creating: true });
    if (badField) return res.status(400).json({ success: false, message: badField });
    const dup = await duplicateIngredient(restaurantId, name);
    if (dup) return res.status(409).json(duplicateNameBody(dup));

    // 다섯 칸(§2-2) 잠금 — 2026-09-06. 이 경로가 두 칸(`package_unit`·`package_quantity`)을
    //   **아예 안 받고 있었다**(실측: 화면이 보내도 NULL 로 저장). 화면만 고치면 값이 사라진다.
    //   ⛔ `base_quantity` 는 나누는 수라 0·음수면 원가가 무한대가 된다 — 폼이 아니라 **서버가** 막는다
    //   (폼만 막으면 API 로 우회된다).
    const bq = base_quantity == null || base_quantity === '' ? 1 : Number(base_quantity);
    if (!Number.isFinite(bq) || bq <= 0) {
      return res.status(400).json({ success: false, message: 'base_quantity must be greater than 0' });
    }
    const pq = package_quantity == null || package_quantity === '' ? 1 : Number(package_quantity);
    if (!Number.isFinite(pq) || pq <= 0) {
      return res.status(400).json({ success: false, message: 'package_quantity must be greater than 0' });
    }
    const normalizedImage = await normalizeIngredientImage(image_url, restaurantId);
    // 코드 자동 부여 — 자동 생성이 그림자 라우트(`ingredients.js :765`)에만 있어서
    //   **실제로 도는 이 경로**로 만든 매장 재료는 코드가 비었다(2026-09-06).
    const { generateIngredientCode, codeTakenResponse } = require('../utils/codeGenerator');
    const takenIng = await codeTakenResponse(Ingredient, code, { restaurant_id: restaurantId, owner_type: 'restaurant' });
    if (takenIng) return res.status(takenIng.status).json(takenIng.body);
    const finalCode = code || await generateIngredientCode(Ingredient, 'restaurant', restaurantId);
    const ingredient = await Ingredient.create({
      owner_type: 'restaurant',
      brand_id: null,
      restaurant_id: restaurantId,
      code: finalCode,
      name: name.trim(),
      image_url: normalizedImage,
      category,
      ingredient_category_id: ingredient_category_id || null,
      unit,
      base_quantity: bq,
      // 기준단위를 안 고르면 취급단위와 같다는 뜻 — NULL 로 두고 읽는 쪽이 `package_unit ?? unit` 으로 푼다.
      package_unit: package_unit || null,
      package_quantity: pq,
      unit_cost,
      // 레거시 단일공급 컬럼 쓰기 중단 (2026-07-04). 공급처는 seller-source 매핑(ingredient_seller_products)으로 관리.
      // 신규 재고는 레거시 supplier_name/supplier_id 를 채우지 않는다(데이터 드리프트 방지). 표시는 매핑 기준.
      supplier_name: null,
      supplier_id: null,
      min_stock: min_stock || 0,
      current_stock: 0,
    });
    res.json({ success: true, data: ingredient });
  } catch (error) {
    console.error('Create restaurant ingredient error:', error);
    res.status(500).json({ success: false, message: 'Failed to create ingredient' });
  }
});

// ============================================
// POST /api/restaurants/:restaurantId/ingredients/:ingredientId/register-as-product
// 재고아이템(재료)을 **그대로 파는 메뉴**로도 등록한다 — 직접 FK `products.ingredient_id` (2026-10-15).
//
// 전에는 ×1 레시피를 만들었다(P3-③, 2026-09-02). §2-1(09-04) «메뉴 = 재고아이템 그대로» 뒤로 그 자리는
// 직접 FK 가 맡는다 — 발주 카탈로그 «Add as menu» 와 같은 함수(services/sellStockItemDirect)를 쓴다.
// 이미 ×1 레시피로 걸린 기존 메뉴는 그대로 둔다(적법한 둘째 꼴) — 그 재료에 다시 누르면 409.
// 소유 범위 = 메뉴 직접 FK 단일 소스 `menu.js isIngredientInScope`(매장 재료 + 부모 브랜드 공유 재료).
// ⛔ 판매가 필수(공급가 복사 금지) · 중복 409 · 전부 한 트랜잭션.
router.post('/:restaurantId/ingredients/:ingredientId/register-as-product', authenticateToken, checkRestaurantAccess, async (req, res) => {
  const { sequelize } = require('../config/database');
  const t = await sequelize.transaction();
  try {
    const rid = parseInt(req.params.restaurantId, 10);
    const ingredientId = parseInt(req.params.ingredientId, 10);
    const { isIngredientInScope } = require('./menu');
    const { sellAsRestaurantMenu } = require('../services/sellStockItemDirect');

    const ing = await Ingredient.findByPk(ingredientId, { transaction: t });
    if (!(await isIngredientInScope(ing, rid, t))) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Ingredient not found in this restaurant' });
    }

    // 하위가 있는 카테고리(묶음 칸)에는 메뉴를 직접 담지 않는다 — utils/menuCategoryTree
    if (req.body?.category) {
      const catErr = await menuCategoryError(rid, sanitizeString(String(req.body.category)).slice(0, 50), { transaction: t });
      if (catErr) { await t.rollback(); return res.status(400).json(catErr); }
    }

    const r = await sellAsRestaurantMenu({
      ingredient: ing, restaurantId: rid,
      price: parseFloat(req.body?.price), name: req.body?.name, category: req.body?.category,
      transaction: t
    });
    if (!r.ok) { await t.rollback(); return res.status(r.status).json(r.body); }

    await t.commit();
    res.status(201).json({ success: true, data: { product: r.product } });
  } catch (error) {
    await t.rollback().catch(() => {});
    console.error('register-as-product (restaurant) error:', error);
    res.status(500).json({ success: false, message: 'Failed to register ingredient as a product' });
  }
});

// ============================================
// GET /api/restaurants/:restaurantId/stock-products
// 레시피 없는 프로덕트 = 그 자체가 재고아이템. 발주 화면·재고 목록이 재료와 **같은 모양**으로 받아
// 한 목록에 섞어 보여줄 수 있게 한다(프론트가 분기하지 않도록 필드명을 재료 쪽에 맞춘다).
// 2026-09-02(P3): P1 에서 서버·컬럼은 열렸는데 이 목록이 없어 화면에서 프로덕트를 고를 수 없었다.
router.get('/:restaurantId/stock-products', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const rid = parseInt(req.params.restaurantId, 10);
    const { Product, IngredientSellerProduct } = require('../models');
    const rows = await Product.findAll({
      where: stockProductWhere(rid),   // utils/restaurantStockScopes — 승인 예외 후보와 같은 조건
      // ⚠ products 는 createdAt(카멜)이다 — 다른 테이블과 달리 underscored 가 아니다
      attributes: ['id', 'name', 'stock_unit', 'current_stock', 'min_stock', 'category', 'createdAt'],
      order: [['name', 'ASC']],
    });
    const ids = rows.map((r) => r.id);
    const links = ids.length
      ? await IngredientSellerProduct.findAll({ where: { product_id: ids, is_active: true } })
      : [];
    const bySource = links.reduce((m, l) => {
      (m[l.product_id] = m[l.product_id] || []).push(l);
      return m;
    }, {});
    const { attachSellerProductIdentity } = require('../utils/sellerProductIdentity');
    const data = rows.map((r) => ({
      id: r.id,
      kind: 'product',          // 재료 행과 구분하는 유일한 필드
      name: r.name,
      unit: r.stock_unit || null,
      current_stock: r.current_stock != null ? Number(r.current_stock) : null,
      min_stock: r.min_stock != null ? Number(r.min_stock) : null,
      category: r.category || null,
      created_at: r.createdAt || null,
      sellerSources: (bySource[r.id] || []).map((s) => ({
        id: s.id,
        seller_product_id: s.seller_product_id,
        seller_type: s.seller_type,
        seller_entity_id: s.seller_entity_id,
        unit_price: Number(s.unit_price) || 0,
        unit_conversion: Number(s.unit_conversion) || 1,
        min_order_quantity: Number(s.min_order_quantity) || 1,
        lead_time_days: Number(s.lead_time_days) || 0,
        is_preferred: !!s.is_preferred,
      })),
    }));
    try { await attachSellerProductIdentity(data.flatMap((d) => d.sellerSources)); } catch { /* 표시용 — 실패해도 목록은 준다 */ }
    try { await attachSellerProductActive(data.flatMap((d) => d.sellerSources)); } catch (e) { console.error('[seller-active] attach failed:', e.message); }
    try { await require('../utils/sellerStockPool').attachBrandSellerStock(data.flatMap((d) => d.sellerSources)); } catch (e) { console.error('[seller-stock] attach failed:', e.message); }   // 브랜드 재고 안내(phase2 §5-1)
    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /restaurants/:restaurantId/stock-products error:', err);
    res.status(500).json({ success: false, message: 'Failed to load stock products' });
  }
});

// POST /api/restaurants/:restaurantId/ingredients/from-catalog
// — Cart drawer "카탈로그" tab 에서 supplier_product 클릭 시 호출.
//   ingredient 자동 생성 + IngredientSellerProduct 매핑 자동 생성. 응답에 둘 다 반환.
//   이미 매핑된 supplier_product 면 기존 ingredient 그대로 반환 (idempotent).
// ============================================
router.post('/:restaurantId/ingredients/from-catalog', authenticateToken, checkRestaurantAccess, async (req, res) => {
  // 재고아이템 연결은 매장 관리자 몫(2026-10-22 Irene ② · §H-4) — 오너는 checkRestaurantAccess 를 통과하므로 여기서 막는다.
  //   buyerScope 의 연결 라우트(/api/ingredients* · /seller-catalog)가 오너에게 403 인 것과 같은 문.
  //   예외 = buyerScope.resolveBuyerFromUser 와 같은 규칙: 소속 매장(restaurant_id)이 있는 오너는 그 매장에서는 매장 구매자다
  //   (seller-sources 가 이미 그렇게 통과) — 두 문이 어긋나지 않게 같은 조건(2026-10-29 Fable 게이트 정정).
  if (req.user && req.user.role === 'Restaurant Owner'
      && parseInt(req.user.restaurant_id, 10) !== parseInt(req.params.restaurantId, 10)) {
    return res.status(403).json({ success: false, message: 'Stock item links are managed by the restaurant admin' });
  }
  // 본문은 services/restaurantCatalogLink.js 로 옮겼다(2026-09-30) — 판매자 주문 추가도 같은 함수를 쓴다.
  const { linkCatalogProductToRestaurant } = require('../services/restaurantCatalogLink');
  const r = await linkCatalogProductToRestaurant(parseInt(req.params.restaurantId, 10), req.body || {});
  return res.status(r.status).json(r.body);
});

router.put('/:restaurantId/ingredients/:ingredientId', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId, ingredientId } = req.params;
    const { code, name, category, unit, unit_cost, supplier_name, min_stock, image_url, ingredient_category_id, base_quantity, package_unit, package_quantity, supplier_id, is_active } = req.body;

    // 소유권 — 재료 행 자체를 고치는 API. 예전엔 findByPk 만 하고 소유권을 안 봐서
    // 남의 매장 재료나 브랜드 표준 재료(형제 매장 공유 행)까지 수정·삭제됐다.
    // 브랜드 재료의 정의는 브랜드가 소유한다(매장은 재고만) — docs/BRAND_STOCK_SHARING_DESIGN.md
    const buyer = { type: 'restaurant', id: parseInt(restaurantId, 10) };
    const own = await writableIngredient(ingredientId, buyer);
    if (!own) {
      const shared = await readableIngredient(ingredientId, buyer);
      return res.status(shared ? 403 : 404).json({
        success: false,
        message: shared ? 'Brand-owned stock item is read-only. Only the brand can change it.' : 'Ingredient not found'
      });
    }

    const ingredient = own;

    // ⛔ 거울 행은 **동기화가 덮어쓸 칸**을 여기서 못 고친다 — 고쳐 봐야 다음 동기화가 되돌린다.
    //   잠그는 것 = 덮어써질 것, 그 이상은 아니다. 손목록을 적지 않고 `MIRRORED_FIELDS` 에서
    //   파생시킨다 — 목록이 늘거나 줄면 잠금도 같이 움직인다.
    //   카테고리·최소치처럼 **동기화하지 않는 칸은 열어 둔다**(매장이 자기 행을 분류할 수 있어야 한다).
    //   매장별 원가 조정은 `/restaurants/:id/ingredient-costs` (restaurant_ingredient_costs) 가 맡는다.
    // ⛔ 준비 재료(출처 = 레시피)의 이름·단위는 **레시피가 정한다** (2026-09-17 Fable 판정 불변식 2).
    //   재료 쪽에서 고치면 레시피와 갈라져 «어느 쪽이 맞나» 가 생긴다. 레시피를 고치면 따라온다.
    //   분류·최소치·이미지처럼 레시피가 안 정하는 칸은 열어 둔다.
    if (ingredient.source_recipe_id) {
      const PREP_LOCKED = ['name', 'unit', 'base_quantity', 'package_unit', 'package_quantity'];
      const locked = PREP_LOCKED.filter((f) => req.body[f] !== undefined);
      if (locked.length) {
        return res.status(403).json({
          success: false,
          error: { code: 'PREP_INGREDIENT_READONLY',
            message: `준비 재료의 ${locked.join(', ')} 은(는) 레시피가 정합니다. 레시피에서 고쳐 주세요.` },
          message: `준비 재료의 ${locked.join(', ')} 은(는) 레시피가 정합니다. 레시피에서 고쳐 주세요.`,
          locked_fields: locked
        });
      }
    }

    if (ingredient.source_product_ingredient_id || ingredient.source_brand_product_id) {
      const { MIRRORED_FIELDS } = require('../services/stockItemMirror');
      const locked = MIRRORED_FIELDS.filter((f) => req.body[f] !== undefined);
      if (locked.length) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'MIRROR_READONLY',
            message: `Edit these at the source (Stock Items / Product): ${locked.join(', ')}`,
            fields: locked
          }
        });
      }
    }

    const badField = ingredientFieldError(req.body, { creating: false });
    if (badField) return res.status(400).json({ success: false, message: badField });
    // 이름을 **바꿀 때만** 같은 이름을 막는다 — 이미 같은 이름이 둘인 매장이 다른 칸을 고치는 것은 그대로 된다
    if (name !== undefined && nameKey(name) !== nameKey(ingredient.name)) {
      const dup = await duplicateIngredient(restaurantId, name, ingredient.id);
      if (dup) return res.status(409).json(duplicateNameBody(dup));
    }

    // Build update object with only provided fields
    const updateData = {};
    if (code !== undefined) updateData.code = code;
    if (name !== undefined) updateData.name = name.trim();
    if (category !== undefined) updateData.category = category;
    if (unit !== undefined) updateData.unit = unit;
    if (unit_cost !== undefined) updateData.unit_cost = unit_cost;
    // 레거시 supplier_name/supplier_id 쓰기 중단 (2026-07-04) — 기존 값은 보존, API 로는 더는 수정하지 않음. 공급처=seller-source 매핑.
    if (min_stock !== undefined) updateData.min_stock = min_stock;
    if (image_url !== undefined) {
      const normalized = await normalizeIngredientImage(image_url, ingredient.restaurant_id);
      if (normalized && ingredient.image_url && normalized !== ingredient.image_url) {
        await deleteOldImages(ingredient.image_url);
      }
      updateData.image_url = normalized;
    }
    if (ingredient_category_id !== undefined) updateData.ingredient_category_id = ingredient_category_id;
    // 다섯 칸(§2-2) — 2026-09-06. 이 경로가 `package_*` 두 칸을 안 받아 화면이 보내도 사라졌다.
    //   `base_quantity` 는 나누는 수라 0·음수면 원가가 무한대가 된다 → **서버가** 막는다(폼만 막으면 우회된다).
    if (base_quantity !== undefined) {
      const bq = Number(base_quantity);
      if (!Number.isFinite(bq) || bq <= 0) {
        return res.status(400).json({ success: false, message: 'base_quantity must be greater than 0' });
      }
      updateData.base_quantity = bq;
    }
    // 기준단위를 비우면 "취급단위와 같다" — NULL 로 저장하고 읽는 쪽이 `package_unit ?? unit` 으로 푼다.
    if (package_unit !== undefined) updateData.package_unit = package_unit || null;
    if (package_quantity !== undefined) {
      const pq = Number(package_quantity);
      if (!Number.isFinite(pq) || pq <= 0) {
        return res.status(400).json({ success: false, message: 'package_quantity must be greater than 0' });
      }
      updateData.package_quantity = pq;
    }

    // 켜고 끄기 (2026-12-20 Irene «레스토랑에서 재고아이템 비활성화 기능이 없어»). 브랜드 재료 PUT(ingredients.js)과 같은 규칙:
    //   문자열 "false"·"0" 도 끄기로 읽는다 · 살아 있는 레시피가 쓰는 재료는 끄지 않는다(409 IN_USE_BY_RECIPES) —
    //   끄면 재고 목록·발주에서 빠져 «레시피는 그대로인데 살 수 없는» 상태가 된다.
    //   거울 행(브랜드 공유)은 위 MIRROR_READONLY 가 이미 막는다 — 켜고 끄는 길은 공유/해제 하나.
    if (is_active !== undefined) {
      updateData.is_active = [false, 0, '0', 'false'].includes(is_active) ? false : !!is_active;
    }
    if (updateData.is_active === false && ingredient.is_active !== false) {
      const [{ n: recipeLines }] = await Ingredient.sequelize.query(
        `SELECT COUNT(*) n FROM recipe_ingredients ri
           JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
          WHERE ri.ingredient_id = :id`,
        { replacements: { id: ingredient.id }, type: Ingredient.sequelize.QueryTypes.SELECT }
      );
      if (Number(recipeLines) > 0) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'IN_USE_BY_RECIPES',
            message: `Used by ${recipeLines} recipe line(s). Change the recipes first.`,
            recipe_lines: Number(recipeLines)
          },
          message: `Used by ${recipeLines} recipe line(s). Change the recipes first.`
        });
      }
    }

    // 기준양만 바꾸면 원가도 따라간다(취급단위당 값 보존) — services/costSync 한 곳 (2026-12-30)
    const { saveWithSpecCost, SPEC_COST_TOO_LARGE } = require('../services/costSync');
    const saved = await saveWithSpecCost('ingredient', ingredient, updateData, req.user);
    if (saved.tooLarge) return res.status(400).json({ success: false, message: SPEC_COST_TOO_LARGE });
    res.json({ success: true, data: ingredient });
  } catch (error) {
    console.error('Update restaurant ingredient error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update ingredient', code: 'INTERNAL_ERROR' } });
  }
});

router.delete('/:restaurantId/ingredients/:ingredientId', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId, ingredientId } = req.params;
    // 소유권 — 남의 매장 재료/브랜드 표준 재료 삭제 차단 (예전엔 id 만으로 삭제됐다)
    const buyer = { type: 'restaurant', id: parseInt(restaurantId, 10) };
    const ingredient = await writableIngredient(ingredientId, buyer);
    if (!ingredient) {
      const shared = await readableIngredient(ingredientId, buyer);
      return res.status(shared ? 403 : 404).json({
        success: false,
        message: shared ? 'Brand-owned stock item is read-only. Only the brand can delete it.' : 'Ingredient not found'
      });
    }
    // 레시피가 쓰는 재료는 못 지운다 — 예전엔 DB 가 막아 까닭 없는 500 이 났다(끄기와 같은 코드 · 2026-12-29 M9)
    const { recipesUsingIngredients, inUseBody } = require('../utils/ingredientRecipeUsage');
    const usedBy = await recipesUsingIngredients(ingredient.id);
    if (usedBy.length) return res.status(409).json(inUseBody(usedBy));
    await ingredient.destroy();
    res.json({ success: true, message: 'Ingredient deleted' });
  } catch (error) {
    console.error('Delete restaurant ingredient error:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete ingredient', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Restaurant Recipes Routes - MOVED TO /routes/recipes.js
// ============================================

// ============================================
// Inventory Routes - Mount inventory router
// ============================================

module.exports = router;
