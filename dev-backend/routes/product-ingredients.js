const express = require('express');
const stockLedger = require('../services/stockLedger');
const { isWasteReason } = require('../utils/wasteReasons');
const router = express.Router();
const { ingredientFieldError } = require('../utils/stockInput');
const { authenticateToken } = require('../middleware/auth');
const { requireBGScope, applyBGFilter, assertBGOwnsRow, requireBrandScope } = require('../middleware/brandScope');
const { parseConversion, propagateToOpenPoLines, buildConfirmationFields, conversionStatusFor, ConversionError, deriveLinkConversion } = require('../services/sellerLinkConversion');
const { sanitizeString } = require('../middleware/validation');
const {
  ProductIngredient,
  ProductIngredientCategory,
  ProductRecipeIngredient,
  PurchaseOrder,
  PurchaseOrderItem
} = require('../models');
const { Op } = require('sequelize');
const { parseMinOrderQty } = require('../utils/quantity');
const { attachSellerProductActive } = require('../utils/poSellerProductActive');

router.use(authenticateToken);
router.use(requireBGScope);

// ==================== 프로덕트 재료 CRUD ====================

// 목록 조회
router.get('/', async (req, res) => {
  try {
    const { category_id, search, is_active } = req.query;

    const where = {};
    applyBGFilter(where, req);
    if (category_id) where.category_id = category_id;
    if (is_active !== undefined) where.is_active = is_active === 'true';
    if (search) {
      where[Op.or] = [
        { name: { [Op.like]: `%${search}%` } },
        { code: { [Op.like]: `%${search}%` } }
      ];
    }

    const ingredients = await ProductIngredient.findAll({
      where,
      include: [
        { model: ProductIngredientCategory, as: 'category' }
      ],
      order: [['name', 'ASC']]
    });

    // include=sellers — 발주 화면용: 각 재고아이템의 공급업체상품 매핑(SellerOpt) 첨부
    let data = ingredients;
    if (String(req.query.include || '').includes('sellers') && ingredients.length) {
      const { IngredientSellerProduct, SupplierCompany, SupplierProduct, BrandProduct, Brand, Foodcourt } = require('../models');
      const ids = ingredients.map(i => i.id);
      const maps = await IngredientSellerProduct.findAll({ where: { product_ingredient_id: ids, is_active: true } });
      // 판매품목 정체성(name/sku) 해석 — 공급업체/브랜드 판매품목명·SKU를 내부 재고와 함께 표시(P0-1 + 브랜드 확장 2026-07-05)
      const spIds = [...new Set(maps.filter(m => m.seller_type === 'supplier' && m.seller_product_id).map(m => m.seller_product_id))];
      // 규격 칸(unit·base_quantity·package_unit·order_mode)도 싣는다 — 재고 카드 칩의 «10 kg/BOX» (2026-09-11 Irene 「모든 아이템 정보에 다 똑같이」)
      const SPEC_ATTRS = ['unit', 'base_quantity', 'package_unit', 'order_mode'];
      const spMap = spIds.length ? Object.fromEntries((await SupplierProduct.findAll({ where: { id: spIds }, attributes: ['id', 'name', 'sku', ...SPEC_ATTRS], paranoid: false })).map(s => [s.id, s])) : {};
      const bpIds = [...new Set(maps.filter(m => m.seller_type === 'brand' && m.seller_product_id).map(m => m.seller_product_id))];
      const bpMap = bpIds.length ? Object.fromEntries((await BrandProduct.findAll({ where: { id: bpIds }, attributes: ['id', 'name', 'sku', ...SPEC_ATTRS], paranoid: false })).map(b => [b.id, b])) : {};
      // 판매자 이름 해석
      const supIds = [...new Set(maps.filter(m => m.seller_type === 'supplier' && m.seller_entity_id).map(m => m.seller_entity_id))];
      const brIds = [...new Set(maps.filter(m => m.seller_type === 'brand' && m.seller_entity_id).map(m => m.seller_entity_id))];
      const fcIds = [...new Set(maps.filter(m => m.seller_type === 'foodcourt' && m.seller_entity_id).map(m => m.seller_entity_id))];
      // 거래처 표시명은 **단일 소스**(utils/sellerNames) 만 쓴다 — 여기서 Brand.name 을 직접 읽으면
      // 회사명(GIT Consulting) 대신 브랜드명(with MIN)이 떠서 결제·배송처와 말이 갈린다.
      // 2026-08-28 에 같은 사고로 재고 목록 3곳을 고쳤는데 이 라우트가 남아 있었다(2026-09-15 Irene 재지적).
      const { resolveSellers, getSellerName } = require('../utils/sellerNames');
      const sellerMap = await resolveSellers(maps.map(m => ({ seller_type: m.seller_type, seller_entity_id: m.seller_entity_id })));
      const byIng = {};
      const stockById = Object.fromEntries(ingredients.map(i => [i.id, i]));
      for (const m of maps) {
        const name = getSellerName(sellerMap, m.seller_type, m.seller_entity_id)
          || (m.seller_type === 'supplier' ? 'Supplier'
            : m.seller_type === 'brand' ? 'Brand'
            : m.seller_type === 'foodcourt' ? 'Foodcourt' : 'System');
        const sp = m.seller_type === 'supplier' ? spMap[m.seller_product_id]
          : m.seller_type === 'brand' ? bpMap[m.seller_product_id] : null;
        (byIng[m.product_ingredient_id] = byIng[m.product_ingredient_id] || []).push({
          id: m.id, seller_product_id: m.seller_product_id, seller_type: m.seller_type,
          seller_entity_id: m.seller_entity_id, seller_name: name,
          seller_product_name: sp?.name || null, seller_product_sku: sp?.sku || null,
          // 판매 상품 규격 — routes/ingredients.js 매장 목록과 같은 키
          seller_unit: sp?.unit ?? null,
          base_quantity: sp?.base_quantity != null ? parseFloat(sp.base_quantity) : 1,
          seller_package_unit: sp?.package_unit ?? null,
          order_mode: sp?.order_mode || 'pack',
          unit_price: m.unit_price, unit_conversion: m.unit_conversion, is_preferred: m.is_preferred,
          // «확인 필요» — 판정은 서버 한 곳(services/sellerLinkConversion), 매장 목록과 같은 칸
          conversion_confirmed_at: m.conversion_confirmed_at,
          ...conversionStatusFor({
            unit_conversion: parseFloat(m.unit_conversion),
            seller_unit: sp?.unit ?? null,
            base_quantity: sp?.base_quantity != null ? parseFloat(sp.base_quantity) : 1,
            order_mode: sp?.order_mode || 'pack',
            conversion_confirmed_at: m.conversion_confirmed_at,
            conversion_confirmed_pair: m.conversion_confirmed_pair
          }, stockById[m.product_ingredient_id])
        });
      }
      data = ingredients.map(i => ({ ...i.toJSON(), sellers: byIng[i.id] || [] }));
      // 판매 중지 상품 표시 — 발주 검사와 같은 판정(utils/poSellerProductActive.js)
      try { await attachSellerProductActive(data.flatMap(i => i.sellers || [])); } catch (e) { console.error('[seller-active] attach failed:', e.message); }
      try { await require('../utils/sellerStockPool').attachBrandSellerStock(data.flatMap(i => i.sellers || [])); } catch (e) { console.error('[seller-stock] attach failed:', e.message); }   // 브랜드 재고 안내(phase2 §5-1)
    }

    // ── 연결된 판매 재료의 실재고 첨부 (읽기 전용) ────────────────────────────
    // `current_stock`(매입 계층 자체 수량)은 **건드리지 않는다.** 두 계층은 세는 대상이
    // 다르므로 하나로 덮어쓰면 어느 쪽도 못 믿게 된다. 대신 "이 자재와 같은 물건인 판매
    // 재료가 실제로 얼마나 있는가"를 별도 필드로 얹어, 화면이 둘을 나란히 보여줄 수 있게 한다.
    //   linked_stock       : 판매 계층(ingredients) 재고
    //   linked_store_total : 매장 오버레이(restaurant_ingredient_stocks) 합계 = 진짜 현물
    //   linked_stores      : 매장별 내역
    // 연결이 없으면 **null** 이다(0 이 아니다) — "연결 안 됨"과 "재고 0"은 다른 사실이다.
    // F7 (2026-09-04, docs/INGREDIENT_UNIFICATION_DESIGN.md): 열쇠를 **거울 쪽**으로 바꾼다.
    //   구 `product_ingredients.linked_ingredient_id` 는 Stock Item 1 → 재료 1 밖에 못 담아
    //   한 Stock Item 을 여러 브랜드에 공유하면 담지 못했고, 코드 주석이 쓰기를 금지해
    //   **운영 데이터가 0건이라 이 표시가 항상 null 이었다.** 이제 `ingredients.source_product_ingredient_id`
    //   로 역조회하므로 처음으로 값이 나온다. 거울이 여럿이면 **합산**한다(브랜드별 거울 각각의 몫).
    const { Ingredient, RestaurantIngredientStock, Restaurant } = require('../models');
    const { Op } = require('sequelize');
    const stockIds = data.map((i) => (i.toJSON ? i.toJSON() : i).id).filter(Boolean);
    const mirrors = stockIds.length
      ? await Ingredient.findAll({
          where: { source_product_ingredient_id: { [Op.in]: stockIds } },
          attributes: ['id', 'name', 'unit', 'current_stock', 'brand_id', 'is_active', 'source_product_ingredient_id']
        })
      : [];
    const mirrorsBySource = {};
    mirrors.forEach((m) => { (mirrorsBySource[m.source_product_ingredient_id] = mirrorsBySource[m.source_product_ingredient_id] || []).push(m); });

    const mirrorIds = mirrors.map((m) => m.id);
    const overlays = mirrorIds.length
      ? await RestaurantIngredientStock.findAll({
          where: { ingredient_id: { [Op.in]: mirrorIds } },
          attributes: ['ingredient_id', 'restaurant_id', 'current_stock'],
          include: [{ model: Restaurant, as: 'restaurant', attributes: ['id', 'name'], required: false }]
        })
      : [];
    const overlayByMirror = {};
    overlays.forEach((st) => {
      (overlayByMirror[st.ingredient_id] = overlayByMirror[st.ingredient_id] || []).push({
        restaurant_id: st.restaurant_id,
        restaurant_name: st.restaurant?.name || null,
        current_stock: parseFloat(st.current_stock) || 0
      });
    });

    // 이 재고아이템을 **쓰는 레시피** (2026-09-12 · Irene 「스톡아이템에 연결된 프로덕트레시피와 연결된 브랜드레시피를 다 표시되게 해줘」)
    //   삭제하려 할 때만 알려 주면 늦다 — 목록에서 바로 «어느 레시피가 쓰는지» 보이게 한다(같은 재료로 바꿔 끼우려면 그게 먼저다).
    //   프로덕트 레시피는 직접 연결, 브랜드 레시피는 **거울**(다른 브랜드 사본)을 거쳐 붙는다.
    const usedIn = {};
    const pushUse = (stockId, use) => { (usedIn[stockId] = usedIn[stockId] || []).push(use); };
    if (stockIds.length) {
      const prRows = await ProductIngredient.sequelize.query(
        `SELECT pri.ingredient_id AS stock_id, pr.id, pr.name
           FROM product_recipe_ingredients pri
           JOIN product_recipes pr ON pr.id = pri.recipe_id
          WHERE pri.ingredient_id IN (:ids)`,
        { replacements: { ids: stockIds }, type: ProductIngredient.sequelize.QueryTypes.SELECT }
      );
      prRows.forEach((r) => pushUse(r.stock_id, { type: 'product_recipe', id: r.id, name: r.name }));

      if (mirrorIds.length) {
        const mirrorBrandById = Object.fromEntries(mirrors.map((m) => [m.id, { brandId: m.brand_id, sourceId: m.source_product_ingredient_id }]));
        const brRows = await ProductIngredient.sequelize.query(
          `SELECT ri.ingredient_id AS mirror_id, r.id, r.name, r.brand_id
             FROM recipe_ingredients ri
             JOIN recipes r ON r.id = ri.recipe_id
            WHERE ri.ingredient_id IN (:ids)`,
          { replacements: { ids: mirrorIds }, type: ProductIngredient.sequelize.QueryTypes.SELECT }
        );
        brRows.forEach((r) => {
          const m = mirrorBrandById[r.mirror_id];
          if (m) pushUse(m.sourceId, { type: 'brand_recipe', id: r.id, name: r.name, brandId: r.brand_id || m.brandId });
        });
      }
    }

    // 이 재고아이템을 **이미 프로덕트로 팔고 있는가** (2026-09-15 Irene 「Also see as product가 재고아이템에 또 뜨잖아」).
    //   화면이 이걸 몰라서 붙어 있는 프로덕트가 있어도 «프로덕트로 등록» 을 계속 띄웠고, 누르면 같은 이름이
    //   두 개 생겼다. 별도 플래그를 두지 않고 **연결 컬럼 자체**를 읽는다 — 플래그는 언젠가 실제와 어긋난다.
    const soldAsProduct = {};
    if (data.length) {
      const { BrandProduct: BP } = require('../models');
      const bps = await BP.findAll({
        where: { owner_user_id: req.bgOwnerId, product_ingredient_id: data.map(i => (i.toJSON ? i.toJSON() : i).id), is_active: true },
        attributes: ['id', 'name', 'product_ingredient_id']
      });
      bps.forEach((b) => { soldAsProduct[b.product_ingredient_id] = { id: b.id, name: b.name }; });
    }

    data = data.map((i) => {
      const row = i.toJSON ? i.toJSON() : i;
      row.used_in_recipes = usedIn[row.id] || [];
      row.sold_as_product = soldAsProduct[row.id] || null;
      const ms = mirrorsBySource[row.id] || [];
      // 연결이 없으면 **null** 이다(0 이 아니다) — "연결 안 됨"과 "재고 0"은 다른 사실이다.
      if (!ms.length) return { ...row, shared_brand_ids: [], linked_stock: null, linked_store_total: null, linked_stores: [], linked_unit: null };
      const perStore = [];
      ms.forEach((m) => (overlayByMirror[m.id] || []).forEach((x) => perStore.push(x)));
      return {
        ...row,
        // F1: 이 Stock Item 이 지금 어느 브랜드에 공유돼 있는가 = **활성 거울이 있는 브랜드**.
        //     별도 플래그를 두지 않는다 — 두면 플래그와 실제 거울이 어긋나는 날이 온다.
        shared_brand_ids: ms.filter((m) => m.is_active !== false).map((m) => m.brand_id),
        linked_stock: ms.reduce((a, m) => a + (parseFloat(m.current_stock) || 0), 0),
        linked_store_total: perStore.reduce((a, b) => a + b.current_stock, 0),
        linked_stores: perStore,
        linked_unit: ms[0].unit || null
      };
    });

    res.json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Error fetching product ingredients:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// ==================== 재고 거래내역 (History) ====================
// GET /api/product-ingredients/transactions
// BG 재고아이템(ProductIngredient)의 InventoryTransaction 목록. 브랜드모드 History 탭.
// brandId 를 경로로 받지 않고 토큰(BGScope)로 소유 재고아이템을 좁힌 뒤 그 거래만 반환.
// ⚠️ 반드시 '/:id' 라우트보다 먼저 등록 (안 그러면 id='transactions' 로 매칭됨).
router.get('/transactions', async (req, res) => {
  try {
    const { InventoryTransaction } = require('../models');
    const where = {};
    applyBGFilter(where, req);
    const owned = await ProductIngredient.findAll({ where, attributes: ['id'] });
    const ids = owned.map(i => i.id);
    if (!ids.length) return res.json({ success: true, data: [] });

    const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
    const rows = await InventoryTransaction.findAll({
      where: { product_ingredient_id: ids },
      include: [{ model: ProductIngredient, as: 'productIngredient', attributes: ['id', 'name', 'unit'] }],
      order: [['created_at', 'DESC']],
      limit
    });
    // Shape to match TransactionHistorySection (expects `ingredient.name`).
    // 누가 했는지(2026-12-15 · utils/userDisplayNames · 한 쿼리)
    const byName = await require('../utils/userDisplayNames').userDisplayNames(rows.map(r => r.created_by));
    const data = rows.map(r => {
      const j = r.toJSON();
      return { ...j, created_by_name: byName[j.created_by] || null, ingredient: j.productIngredient || null };
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching product ingredient transactions:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================
// GET /api/product-ingredients/stock-products
// 레시피 없는 브랜드 프로덕트 = 그 자체가 재고아이템 (RA /stock-products 와 같은 모양).
// 2026-09-02(P3): 화면이 프로덕트를 고를 수 있게 하는 목록.
router.get('/stock-products', async (req, res) => {
  try {
    const { BrandProduct, IngredientSellerProduct } = require('../models');
    const rows = await BrandProduct.findAll({
      where: {
        owner_user_id: req.bgOwnerId,
        is_active: true,
        is_set_menu: false,
        product_recipe_id: null,
        // 재고아이템을 가리키는 프로덕트는 **그 재고아이템 줄이 곧 이 물건**이다 — 여기서 또 내보내면
        // 발주 목록에 같은 물건이 두 줄로 뜬다(2026-09-15 Irene 「왜 여기에 프로덕트랑 재고아이템 다 따로 나와?」).
        // 재고는 한 곳(재고아이템)에 있는데 줄이 둘이면 같은 물건을 두 번 발주하게 된다.
        product_ingredient_id: null,
      },
      attributes: ['id', 'name', 'unit', 'stock_unit', 'current_stock', 'min_stock', 'category_id', 'created_at'],
      order: [['name', 'ASC']],
    });
    const ids = rows.map((r) => r.id);
    const links = ids.length
      ? await IngredientSellerProduct.findAll({ where: { brand_product_id: ids, is_active: true } })
      : [];
    // 파는 쪽 이름 — 이 경로만 빠져 있어 화면이 «/piece · undefined» 로 찍었다
    // (2026-09-15 Irene 「공급업체 선택하게 안했어? 어디서 선택된거야?」). 다른 목록과 같은 키·같은 대비책.
    const { SupplierProduct } = require('../models');
    const { resolveSellers: resolveSellers2, getSellerName: getSellerName2 } = require('../utils/sellerNames');
    const sellerMap2 = await resolveSellers2(links.map(l => ({ seller_type: l.seller_type, seller_entity_id: l.seller_entity_id })));
    const pick = (arr, type, key) => [...new Set(arr.filter(l => l.seller_type === type && l[key]).map(l => l[key]))];
    const spIds2 = pick(links, 'supplier', 'seller_product_id');
    const spInfo2 = spIds2.length ? Object.fromEntries((await SupplierProduct.findAll({ where: { id: spIds2 }, attributes: ['id', 'name', 'sku', 'unit', 'base_quantity', 'package_unit', 'order_mode', 'order_url'], paranoid: false })).map(x => [x.id, x])) : {};
    // 같은 규칙 — 회사명 단독(utils/sellerNames). 자체 조회 금지.
    const sellerNameOf = (l) => getSellerName2(sellerMap2, l.seller_type, l.seller_entity_id)
      || (l.seller_type === 'supplier' ? 'Supplier'
        : l.seller_type === 'brand' ? 'Brand'
        : l.seller_type === 'foodcourt' ? 'Foodcourt' : 'PurpleHere');
    const bySource = links.reduce((m2, l) => {
      (m2[l.brand_product_id] = m2[l.brand_product_id] || []).push(l);
      return m2;
    }, {});
    const data = rows.map((r) => ({
      id: r.id,
      kind: 'brand_product',
      name: r.name,
      unit: r.stock_unit || r.unit || null,
      current_stock: r.current_stock != null ? Number(r.current_stock) : null,
      min_stock: r.min_stock != null ? Number(r.min_stock) : null,
      category_id: r.category_id || null,
      created_at: r.created_at || null,
      sellerSources: (bySource[r.id] || []).map((s) => ({
        id: s.id,
        seller_product_id: s.seller_product_id,
        seller_type: s.seller_type,
        seller_entity_id: s.seller_entity_id,
        seller_name: sellerNameOf(s),
        seller_product_name: spInfo2[s.seller_product_id]?.name || null,
        seller_product_sku: spInfo2[s.seller_product_id]?.sku || null,
        seller_product_order_url: spInfo2[s.seller_product_id]?.order_url || null,   // 온라인 주문 주소(2026-12-30)
        seller_unit: spInfo2[s.seller_product_id]?.unit ?? null,
        base_quantity: spInfo2[s.seller_product_id]?.base_quantity != null ? parseFloat(spInfo2[s.seller_product_id].base_quantity) : 1,
        seller_package_unit: spInfo2[s.seller_product_id]?.package_unit ?? null,
        order_mode: spInfo2[s.seller_product_id]?.order_mode || 'pack',
        unit_price: Number(s.unit_price) || 0,
        unit_conversion: Number(s.unit_conversion) || 1,
        min_order_quantity: Number(s.min_order_quantity) || 1,
        lead_time_days: Number(s.lead_time_days) || 0,
        is_preferred: !!s.is_preferred,
      })),
    }));
    try { await require('../utils/sellerStockPool').attachBrandSellerStock(data.flatMap((d) => d.sellerSources)); } catch (e) { console.error('[seller-stock] attach failed:', e.message); }   // 브랜드 재고 안내(phase2 §5-1)
    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /product-ingredients/stock-products error:', err);
    res.status(500).json({ success: false, message: 'Failed to load stock products' });
  }
});

// POST /api/product-ingredients/from-catalog
// — 발주 화면 "Supplier Catalog" 탭에서 catalog product 클릭 시 호출 (BG 용).
//   ProductIngredient(owner_user_id) + IngredientSellerProduct(product_ingredient_id) 매핑 자동 생성. idempotent.
//   routes/ingredients.js 의 brand from-catalog 와 동일 로직이나 ProductIngredient 패밀리로 생성.
// ============================================
router.post('/from-catalog', async (req, res) => {
  const t = await ProductIngredient.sequelize.transaction();
  try {
    if (req.bgOwnerId == null) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }
    const body = req.body || {};
    const SupplierContract = require('../models/SupplierContract');
    const { Brand } = require('../models');
    const catalogLink = require('../utils/catalogLink');

    const seller = await catalogLink.resolveSellerProduct({
      body,
      transaction: t,
      // 전용 상품 판정 손님 = 그 업체와 계약한 내 브랜드 전부(2026-11-28 Fable 게이트 F3)
      audienceBuyers: async (supplierCompanyId) => {
        const brandIds = (await Brand.findAll({ where: { owner_id: req.bgOwnerId }, attributes: ['id'], transaction: t })).map(b => b.id);
        return require('../utils/supplierProductAudience').contractedBrandBuyers(supplierCompanyId, brandIds, { transaction: t });
      },
      // BG 소유 브랜드 중 하나라도 이 공급업체와 active 계약 필요 (seller-sources POST 와 동일 검증)
      supplierContract: async (supplierCompanyId) => {
        const brandIds = (await Brand.findAll({ where: { owner_id: req.bgOwnerId }, attributes: ['id'], transaction: t })).map(b => b.id);
        if (!brandIds.length) return null;
        return SupplierContract.findOne({
          where: { entity_type: 'brand', entity_id: brandIds, supplier_company_id: supplierCompanyId, status: 'active' },
          transaction: t
        });
      },
      // ⚠ 정렬 미지정 findOne — 다브랜드 소유자면 **비결정적**이다(잠복 결함, 설계문서 §7).
      //    동작 보존 대상이라 그대로 둔다. 새 코드는 restaurant 의미(brand_id)를 따를 것.
      brandSellerEntityId: async (bp) => {
        const sellerBrand = bp.owner_user_id
          ? await Brand.findOne({ where: { owner_id: bp.owner_user_id }, attributes: ['id'], transaction: t })
          : null;
        return sellerBrand ? sellerBrand.id : null;
      }
    });
    if (!seller.ok) { await t.rollback(); return res.status(seller.status).json(seller.body); }

    const finalUnit = catalogLink.resolveUnit(body.unit, seller.productUnit);
    // 환산 기본값 — 사람 입력 우선, 없으면 판매자 기준양·단위로 계산(«45 g/pack» → g 재료 45).
    //   그전엔 body 가 없으면 1 이었다(2026-10-05 Fable 설계 §4-B · services/sellerLinkConversion.deriveLinkConversion).
    const convFor = (target) => deriveLinkConversion({ raw: body.unit_conversion, stock: target, sellerProduct: seller.sellerProductRow });

    // 2026-09-02(P3-②): 레시피 없는 브랜드 프로덕트도 "우리 쪽 항목"이 될 수 있다(RA 와 대칭).
    //   ⛔ 판매가를 공급가로 채우지 않는다 — 마진 0 사고 재발 방지.
    const existingBpId = parseInt(body.existing_brand_product_id, 10);
    if (Number.isFinite(existingBpId)) {
      const { BrandProduct } = require('../models');
      const bp = await BrandProduct.findByPk(existingBpId, { transaction: t });
      if (!bp || bp.owner_user_id !== req.bgOwnerId) {
        await t.rollback();
        return res.status(404).json({ success: false, message: 'Target product not found' });
      }
      if (bp.product_recipe_id || bp.is_set_menu) {
        await t.rollback();
        return res.status(400).json({
          success: false, code: 'PRODUCT_HAS_RECIPE',
          message: 'This product has a recipe — its stock comes from ingredients, not from purchases'
        });
      }
      const r = await catalogLink.connectExisting({
        target: bp, seller, unitConversion: convFor(bp), targetKey: 'brand_product_id', transaction: t
      });
      await t.commit();
      return res.status(r.status).json(r.body);
    }

    // «Add as product»(body.new_product) = 재고아이템(아래 흐름 그대로 — 있으면 재사용) + 그 재고아이템을 그대로 파는 브랜드 프로덕트.
    //   2026-10-15 Fable 설계 D1(.claude/fable-design-20261015-catalog-add-menu.md) · Irene «권고대로 진행해 줘».
    //   전에는 재고아이템 없이 자체 수량을 가진 프로덕트만, 그것도 어느 브랜드에도 안 붙은 채로 만들었다(P3-②).
    //   ⛔ 판매가 필수 — 재고아이템을 만들기 전에 막는다. 브랜드도 먼저 정한다(남의 브랜드에 만들지 않게).
    const newProduct = body.new_product && typeof body.new_product === 'object' ? body.new_product : null;
    let sellBrandId = null;
    if (newProduct) {
      const price = parseFloat(newProduct.price);
      if (!Number.isFinite(price) || price <= 0) {
        await t.rollback();
        return res.status(400).json({
          success: false, code: 'PRICE_REQUIRED',
          message: 'Selling price is required for a new product (supplier cost is never copied into it)'
        });
      }
      // 브랜드 = 요청의 brand_id(발주 화면의 구매 브랜드). 범위 판정은 requireBrandScope 와 같은 단일 소스.
      const wanted = parseInt(body.brand_id ?? newProduct.brand_id, 10);
      if (req.bgOwnerIsAdmin) {
        sellBrandId = Number.isFinite(wanted) ? wanted : null;
      } else {
        const { brandIdsForUser } = require('../utils/managerBrandScope');
        let mine = await brandIdsForUser(req.user);
        if (!mine.length) mine = (await Brand.findAll({ where: { owner_id: req.bgOwnerId }, attributes: ['id'], transaction: t })).map(x => x.id);
        if (Number.isFinite(wanted)) {
          if (!mine.map(Number).includes(wanted)) {
            await t.rollback();
            return res.status(404).json({ success: false, message: 'Brand not found' });
          }
          sellBrandId = wanted;
        } else if (mine.length === 1) {
          sellBrandId = Number(mine[0]);
        }
      }
      if (sellBrandId == null) {
        await t.rollback();
        return res.status(400).json({ success: false, code: 'BRAND_REQUIRED', message: 'brand_id required' });
      }
    }
    // 재고아이템이 정해진 뒤 — new_product 면 같은 트랜잭션에서 프로덕트까지 만들고, 아니면 그대로 끝낸다.
    const finish = async (status, data) => {
      if (!newProduct) { await t.commit(); return res.status(status).json({ success: true, data }); }
      const { sellAsBrandProduct } = require('../services/sellStockItemDirect');
      const r = await sellAsBrandProduct({
        stockItem: data.ingredient, ownerUserId: req.bgOwnerId, brandId: sellBrandId,
        price: parseFloat(newProduct.price), name: newProduct.name, categoryId: newProduct.category_id,
        transaction: t
      });
      if (!r.ok) { await t.rollback(); return res.status(r.status).json(r.body); }
      await t.commit();
      return res.status(201).json({ success: true, data: {
        ...data, product: r.product,
        created: { ingredient: !!data.created, product: true }
      } });
    };

    // Connect mode — 기존 BG 소유 ProductIngredient 에 매핑만 추가
    const existingPiId = parseInt(body.existing_product_ingredient_id, 10);
    if (Number.isFinite(existingPiId)) {
      const targetPi = await ProductIngredient.findByPk(existingPiId, { transaction: t });
      if (!targetPi || targetPi.owner_user_id !== req.bgOwnerId) {
        await t.rollback();
        return res.status(404).json({ success: false, message: 'Target stock item not found' });
      }
      const r = await catalogLink.connectExisting({
        target: targetPi, seller, unitConversion: convFor(targetPi), targetKey: 'product_ingredient_id', transaction: t
      });
      // 원가가 비어 있으면 붙인 공급처 가격으로 채운다 — `/:id/seller-sources` 와 같은 호출·같은 모드(사람 값 보존).
      //   상품 창 «Where do we buy this?» 가 이 문이다 — 전엔 매핑만 만들고 원가는 0 그대로였다(2026-10-22 Fable 설계 D2).
      if (r.status < 300) {
        const { recomputeUnitCost } = require('../services/costSync');
        await recomputeUnitCost('product_ingredient', targetPi.id, { onlyIfZero: true, sequelize: ProductIngredient.sequelize, transaction: t });
      }
      await t.commit();
      return res.status(r.status).json(r.body);
    }

    // Idempotent — 이미 매핑된 ProductIngredient 가 이 BG 소유면 그대로 반환
    const already = await catalogLink.findAlreadyLinked({
      seller, targetKey: 'product_ingredient_id',
      findTarget: (id) => ProductIngredient.findByPk(id, { transaction: t }),
      ownsTarget: (pi) => pi.owner_user_id === req.bgOwnerId,
      // 이 소유자 재고아이템의 연결만 — 범위 없이 찾으면 다른 브랜드 소유자의 연결을 먼저 집어 두 줄을 만든다(2026-10-15)
      extraWhere: { product_ingredient_id: { [Op.in]: ProductIngredient.sequelize.literal(`(SELECT id FROM product_ingredients WHERE owner_user_id = ${parseInt(req.bgOwnerId, 10)})`) } },
      transaction: t
    });
    if (already) return finish(already.status, already.body.data);

    // 새 ProductIngredient + 매핑 생성
    // 채번 단일 소스(원자 카운터) — `count + 1` 은 지운 번호를 재사용한다(2026-09-06).
    const { generateCode } = require('../utils/codeGenerator');
    const code = await generateCode(ProductIngredient, 'PI', {
      whereClause: { owner_user_id: req.bgOwnerId }, transaction: t });
    const ingredient = await ProductIngredient.create({
      owner_user_id: req.bgOwnerId,
      code,
      name: body.name || seller.productName,
      // 다섯 칸 = 판매 상품 규격 그대로 (2026-10-15 Fable D4 — 단일 규칙 catalogLink.stockFieldsFromSellerProduct)
      ...catalogLink.stockFieldsFromSellerProduct(seller.sellerProductRow, { unit: finalUnit }),
      min_stock: 0,
      min_order: 0,
      current_stock: 0,
      lead_time_days: 1,
      safety_stock_percent: 20,
      // 재고 관리는 사람이 켠다(모델 기본값과 동일 규칙)
      is_active: true
    }, { transaction: t });

    const mapping = await catalogLink.createMappingFor({
      target: ingredient, seller, unitConversion: convFor(ingredient), targetKey: 'product_ingredient_id', transaction: t
    });

    return finish(201, { ingredient, mapping, created: true });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/product-ingredients/from-catalog error:', err);
    res.status(500).json({ success: false, message: 'Failed to create stock item from catalog' });
  }
});

// Usage: linked recipes and products
router.get('/:id/usage', async (req, res) => {
  try {
    const { id } = req.params;
    const { ProductRecipe, BrandProduct } = require('../models');

    const ingredient = await ProductIngredient.findByPk(id);
    if (!assertBGOwnsRow(ingredient, req, res)) return;

    // Recipes using this ingredient
    const recipeLinks = await ProductRecipeIngredient.findAll({
      where: { ingredient_id: id },
      include: [{ model: ProductRecipe, as: 'recipe', attributes: ['id', 'name'] }]
    });
    const recipes = recipeLinks.filter(rl => rl.recipe).map(rl => ({ id: rl.recipe.id, name: rl.recipe.name }));

    // Products linked via product_recipe_id
    const recipeIds = recipes.map(r => r.id);
    let products = [];
    if (recipeIds.length > 0) {
      products = await BrandProduct.findAll({
        where: { product_recipe_id: { [Op.in]: recipeIds } },
        attributes: ['id', 'name', 'unit_price']
      });
      products = products.map(p => p.get({ plain: true }));
    }

    res.json({ success: true, data: { recipes, products } });
  } catch (error) {
    console.error('Get product ingredient usage error:', error);
    res.status(500).json({ success: false, message: 'Failed to get usage' });
  }
});

// 단일 조회
// 본사 창고 재고 총액 (2026-10-08 · Fable 판정 Ⅱ-3-A) — BG 재고 화면과 같은 소유 범위. 계산은 services/inventoryValuation
router.get('/valuation', async (req, res) => {
  try {
    if (req.bgOwnerId == null) return res.status(400).json({ success: false, message: 'owner_user_id required' });
    const { stockItemValuation } = require('../services/inventoryValuation');
    res.json({ success: true, data: await stockItemValuation(req.bgOwnerId) });
  } catch (error) {
    console.error('stock item valuation error:', error);
    res.status(500).json({ success: false, message: 'Failed to compute inventory value' });
  }
});

// 본사 창고 기간 원가 (2026-10-08 · Fable 판정 Ⅱ-3-B) — 매출 대신 출고액. 계산은 services/foodCostReport
router.get('/stock-cost', async (req, res) => {
  try {
    if (req.bgOwnerId == null) return res.status(400).json({ success: false, message: 'owner_user_id required' });
    const { stockItemCost } = require('../services/foodCostReport');
    res.json({ success: true, data: await stockItemCost(req.bgOwnerId, req.query.start, req.query.end) });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error('stock item cost error:', error);
    res.status(500).json({ success: false, message: 'Failed to build stock cost report' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const ingredient = await ProductIngredient.findByPk(req.params.id, {
      include: [
        { model: ProductIngredientCategory, as: 'category' }
      ]
    });

    if (!assertBGOwnsRow(ingredient, req, res)) return;

    res.json({
      success: true,
      data: ingredient
    });
  } catch (error) {
    console.error('Error fetching product ingredient:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// 생성
router.post('/', async (req, res) => {
  try {
    const {
      name, category_id, image_url, unit, base_quantity,
      unit_cost, supplier_name, supplier_id,
      min_stock, min_order, current_stock,
      lead_time_days, safety_stock_percent,
      manual_daily_usage
    } = req.body;

    const badField = ingredientFieldError(req.body, { creating: true });
    if (badField) return res.status(400).json({ success: false, message: badField });

    // 비슷한 이름이 이미 있으면 먼저 묻는다(재고아이템·판매 상품·브랜드 재료를 가로질러) — 막지 않는다, force 로 통과
    //   (2026-10-11 Fable 판정 fable-verdict-20261011-similar-name-guard · Irene «이거 있는데 그래도 만들거면 만들어. 라는 형태»)
    if (req.bgOwnerId != null && req.body?.force !== true) {
      const { findSimilarNames, similarBody } = require('../services/similarNameGuard');
      const candidates = await findSimilarNames({ ownerUserId: req.bgOwnerId, name, kind: 'stock_item' });
      if (candidates.length) return res.status(409).json(similarBody(candidates));
    }

    // 코드 자동 생성 (BG 소유 내 카운트)
    const { generateCode, codeTakenResponse } = require('../utils/codeGenerator');
    const scopeWhere = req.bgOwnerId != null ? { owner_user_id: req.bgOwnerId } : {};
    // 사람이 넣은 코드가 이미 쓰였으면 막는다 — 이 컬럼엔 유니크 인덱스가 없다(2026-09-06).
    const taken = await codeTakenResponse(ProductIngredient, req.body?.code, scopeWhere);
    if (taken) return res.status(taken.status).json(taken.body);
    const code = req.body?.code || await generateCode(ProductIngredient, 'PI', { whereClause: scopeWhere });

    if (req.bgOwnerId == null) {
      return res.status(400).json({ success: false, message: 'owner_user_id required' });
    }

    const ingredient = await ProductIngredient.create({
      owner_user_id: req.bgOwnerId,
      code,
      name,
      category_id,
      image_url,
      unit,
      base_quantity: base_quantity || 1,
      unit_cost: unit_cost || 0,
      // 레거시 단일공급 컬럼 쓰기 중단 (2026-07-04). 공급처=seller-source 매핑(ingredient_seller_products, product_ingredient_id).
      supplier_name: null,
      supplier_id: null,
      min_stock: min_stock || 0,
      min_order: min_order || 0,
      current_stock: 0, // 시작 재고는 아래 장부(initial)로 — 장부 없이 수량이 생기지 않게 (2026-10-08)
      lead_time_days: lead_time_days || 1,
      safety_stock_percent: safety_stock_percent || 20,
      manual_daily_usage,
      // 재고 관리는 **사람이 켠다**. 예전엔 값을 안 보내면 켜진 채로 만들어져,
      // 만든 것이 전부 관리 대상이 됐다(운영 실측 289/289 켜짐, 수량 있는 건 3개).
      is_active: true
    });

    const startQty = parseFloat(current_stock) || 0;
    if (startQty > 0) {
      await ProductIngredient.sequelize.transaction(t => stockLedger.record({
        target: { kind: 'product_ingredient', row: ingredient }, entity: { type: 'brand', id: req.user?.brand_id || null },
        type: 'initial', setTo: startQty, notes: 'Initial stock', userId: req.user?.id || null, transaction: t,
      }));
    }

    const createdIngredient = await ProductIngredient.findByPk(ingredient.id, {
      include: [{ model: ProductIngredientCategory, as: 'category' }]
    });

    res.status(201).json({
      success: true,
      data: createdIngredient,
      message: 'Product ingredient created successfully'
    });
  } catch (error) {
    console.error('Error creating product ingredient:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// 수정
router.put('/:id', async (req, res) => {
  try {
    const ingredient = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ingredient, req, res)) return;

    const badField = ingredientFieldError(req.body, { creating: false });
    if (badField) return res.status(400).json({ success: false, message: badField });

    // 부분 업데이트 지원 - undefined가 아닌 필드만 업데이트
    // 레거시 supplier_name/supplier_id 는 목록에서 제외 = API 로 더는 수정 안 함(기존 값 보존). 공급처=seller-source 매핑.
    const updateFields = [
      'name', 'category_id', 'image_url', 'unit', 'base_quantity',
      // 단위 다섯 칸 (docs/TRADE_STRUCTURE.md §2-2): 취급단위 unit · 취급 기준숫자 base_quantity
      //   · 기준단위 package_unit · 기준양 package_quantity · 가격 unit_cost
      'package_unit', 'package_quantity',
      'unit_cost',
      // current_stock 은 여기서 안 바꾼다 — 수량은 /:id/adjust-stock(장부) 로만 (2026-10-08 장부 단일 진실)
      'min_stock', 'min_order',
      'lead_time_days', 'safety_stock_percent',
      'manual_daily_usage', 'is_active'
    ];

    const updateData = {};
    for (const field of updateFields) {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    }

    // 이름을 바꿀 때도 같은 «비슷한 이름 묻기»(자기 자신 제외) — 2026-10-11 similar-name-guard
    if (updateData.name !== undefined && req.body?.force !== true) {
      const { normalizeName } = require('../utils/nameSimilarity');
      if (normalizeName(updateData.name) !== normalizeName(ingredient.name)) {
        const { findSimilarNames, similarBody } = require('../services/similarNameGuard');
        const candidates = await findSimilarNames({ ownerUserId: ingredient.owner_user_id, name: updateData.name, kind: 'stock_item', excludeId: ingredient.id });
        if (candidates.length) return res.status(409).json(similarBody(candidates));
      }
    }

    // ⚠ 본문의 is_active 를 **가드 앞에서 정규화**한다 (2026-09-17 게이트 지적).
    //   updateFields 가 본문 값을 그대로 복사하므로 문자열 "false"·"0" 이 오면
    //   `=== false || === 0` 을 통과해 **가드 없이 꺼진다**(MySQL 이 0 으로 캐스팅).
    if (updateData.is_active !== undefined) {
      updateData.is_active = [false, 0, '0', 'false'].includes(updateData.is_active) ? false : !!updateData.is_active;
    }

    // 끄기 보호 (2026-09-17 Fable 판정 ①): 레시피가 쓰는 재고아이템을 끄면 거울까지 따라 꺼져
    //   (stockItemMirror 의 MIRRORED_FIELDS 에 is_active 가 있다) 그 재료가 **목록·발주 카탈로그·저재고에서
    //   통째로 사라진다** — 레시피는 그대로 그 재료를 가리키고 있는데 살 수가 없어진다.
    //   운영 실측(2026-09-17): 이 구멍으로 4건이 꺼져 활성 레시피 21줄이 «못 사는 재료»를 쓰고 있었다.
    //   ⚠ 단위 변경 보호와 **같은 두 갈래**로 센다(거울 경유 + 직접 연결).
    if (updateData.is_active === false) {
      const [{ n: recipeLines }] = await ProductIngredient.sequelize.query(
        `SELECT (SELECT COUNT(*) FROM recipe_ingredients ri
                   JOIN ingredients i ON i.id = ri.ingredient_id
                   JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
                  WHERE i.source_product_ingredient_id = :id)
              + (SELECT COUNT(*) FROM product_recipe_ingredients pri
                  WHERE pri.ingredient_id = :id) n`,
        { replacements: { id: ingredient.id }, type: ProductIngredient.sequelize.QueryTypes.SELECT }
      );
      if (Number(recipeLines) > 0) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'IN_USE_BY_RECIPES',
            message: `Used by ${recipeLines} recipe line(s). Change the recipes first.`,
            recipe_lines: Number(recipeLines)
          }
        });
      }
    }

    // 단위 변경 보호 (2026-09-04): 거울에 레시피 줄이 붙어 있는데 단위를 바꾸면
    //   레시피 수량의 의미가 말없이 바뀐다(예: 5 g → 5 kg). 거부하고 사람이 결정하게 한다.
    if (updateData.unit !== undefined && String(updateData.unit) !== String(ingredient.unit)) {
      // ⚠ 거울 경유(recipe_ingredients)**와** 직접 연결(product_recipe_ingredients) **둘 다** 센다.
      //   직접 연결을 빼면 그쪽 줄의 의미가 조용히 바뀐다(2026-09-05 Fable 지적).
      const [{ n: recipeLines }] = await ProductIngredient.sequelize.query(
        `SELECT (SELECT COUNT(*) FROM recipe_ingredients ri
                   JOIN ingredients i ON i.id = ri.ingredient_id
                  WHERE i.source_product_ingredient_id = :id)
              + (SELECT COUNT(*) FROM product_recipe_ingredients pri
                  WHERE pri.ingredient_id = :id) n`,
        { replacements: { id: ingredient.id }, type: ProductIngredient.sequelize.QueryTypes.SELECT }
      );
      if (Number(recipeLines) > 0) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'UNIT_LOCKED_BY_RECIPES',
            message: `Unit is used by ${recipeLines} recipe line(s). Change the recipes first.`,
            recipe_lines: Number(recipeLines)
          }
        });
      }
    }

    // 기준양만 바꾸면 원가도 따라간다(취급단위당 값 보존) — services/costSync 한 곳 (2026-12-30)
    const { saveWithSpecCost, SPEC_COST_TOO_LARGE } = require('../services/costSync');
    const saved = await saveWithSpecCost('product_ingredient', ingredient, updateData, req.user);
    if (saved.tooLarge) return res.status(400).json({ success: false, message: SPEC_COST_TOO_LARGE });

    // F1: 공유 브랜드 체크 반영 — 켠 브랜드엔 거울 생성(있으면 살림), 끈 브랜드는 해제.
    //   해제는 참조가 있으면 **거부되고 사유가 돌아온다**(카테고리 삭제와 같은 규칙).
    //   거부된 브랜드는 응답 `share_blocked` 로 알려 화면이 조용히 실패하지 않게 한다.
    let shareBlocked = [];
    if (Array.isArray(req.body.shared_brand_ids)) {
      const { Ingredient } = require('../models');
      const { shareToBrand, unshareFromBrand } = require('../services/stockItemMirror');
      const want = new Set(req.body.shared_brand_ids.map(Number).filter(Number.isFinite));
      const existing = await Ingredient.findAll({
        where: { source_product_ingredient_id: ingredient.id },
        attributes: ['id', 'brand_id', 'is_active']
      });
      const have = new Set(existing.filter((m) => m.is_active !== false).map((m) => Number(m.brand_id)));
      for (const b of want) if (!have.has(b)) await shareToBrand(ingredient, b);
      for (const b of have) {
        if (want.has(b)) continue;
        const r = await unshareFromBrand(ingredient, b);
        if (!r.changed && r.reason === 'in-use') shareBlocked.push({ brand_id: b, ...r.detail });
      }
    }

    // F2 (docs/INGREDIENT_UNIFICATION_DESIGN.md): Stock Item 의 정체성 변경을 거울에 흘려보낸다.
    //   방향은 Stock Item → 거울 한 방향뿐. 실패해도 본 저장을 되돌리지 않되 조용히 삼키지 않는다.
    try {
      const { syncMirrors } = require('../services/stockItemMirror');
      const r = await syncMirrors(ingredient);
      if (r.updated) console.log(`[mirror] Stock Item ${ingredient.id} → 거울 ${r.updated}건 동기화`);
    } catch (e) {
      console.error(`[mirror] Stock Item ${ingredient.id} 거울 동기화 실패:`, e.message);
    }

    const updatedIngredient = await ProductIngredient.findByPk(ingredient.id, {
      include: [{ model: ProductIngredientCategory, as: 'category' }]
    });

    res.json({
      success: true,
      // 해제가 거부된 브랜드가 있으면 조용히 넘기지 않는다 — 화면이 사유를 보여줘야 한다.
      share_blocked: shareBlocked,
      data: updatedIngredient,
      message: 'Product ingredient updated successfully'
    });
  } catch (error) {
    console.error('Error updating product ingredient:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// 삭제 — 판정·실행을 함수로 둔다: DELETE /:id 와 «다른 재료로 바꾸고 삭제»(POST /:id/replace)가 **같은 판정**을 쓴다
//   (2026-10-11 Fable 판정 `fable-verdict-20261011-stock-item-replace-on-delete.md` §4-3).
//   transaction 을 받는 이유: 바꾸기는 레시피 줄을 옮긴 **같은 트랜잭션 안에서** 다시 세야 옮긴 결과가 보인다.
async function collectStockItemUses(ingredient, { transaction } = {}) {
  const uses = [];
  const db = ProductIngredient.sequelize;
  const rows = (sql, replacements) => db.query(sql, { replacements, type: db.QueryTypes.SELECT, transaction });

  // ① 내 브랜드 프로덕트 레시피
  const productRecipeRows = await rows(
    `SELECT pr.id, pr.name FROM product_recipe_ingredients pri
       JOIN product_recipes pr ON pr.id = pri.recipe_id
      WHERE pri.ingredient_id = :id`,
    { id: ingredient.id }
  );
  productRecipeRows.forEach((r) => uses.push({ type: 'product_recipe', id: r.id, name: r.name }));

  // ② 브랜드 상품 옵션(예: «떡 추가») — FK 가 NO ACTION 이라 검사 없이 지우면 DB 가 막아 500 이 난다
  //   옵션은 상품에 직접 붙지 않고 **옵션 그룹**을 거친다(brand_product_options.option_group_id).
  //   그룹이 여러 상품에 붙을 수 있어 상품 이름은 첫 연결 하나만 참고로 싣는다.
  const optionRows = await rows(
    `SELECT o.id, o.name, o.option_group_id,
            (SELECT bp.name FROM brand_product_option_group_products gp
               JOIN brand_products bp ON bp.id = gp.product_id
              WHERE gp.option_group_id = o.option_group_id LIMIT 1) AS product_name
       FROM brand_product_option_ingredients oi
       JOIN brand_product_options o ON o.id = oi.option_id
      WHERE oi.ingredient_id = :id`,
    { id: ingredient.id }
  );
  optionRows.forEach((r) => uses.push({ type: 'product_option', id: r.id, name: r.name, productName: r.product_name || null }));

  // ③ 재고아이템을 직접 가리키는 곳 — 지우면 FK 500 이나 고아가 된다(합치기 마이그 ④ 와 같은 참조 3종).
  //   발주 줄은 이력이라 지우지 않는다 — 화면이 «Deactivate» 를 쓰라고 안내한다.
  const poRows = await rows(
    `SELECT DISTINCT po.id, po.po_number, po.status FROM purchase_order_items poi
       JOIN purchase_orders po ON po.id = poi.purchase_order_id
      WHERE poi.product_ingredient_id = :id`,
    { id: ingredient.id }
  );
  poRows.forEach((r) => uses.push({ type: 'purchase_order', id: r.id, name: r.po_number || `PO #${r.id}`, status: r.status }));
  const directProductRows = await rows(
    `SELECT id, name FROM brand_products WHERE product_ingredient_id = :id`,
    { id: ingredient.id }
  );
  directProductRows.forEach((r) => uses.push({ type: 'brand_product_direct', id: r.id, name: r.name }));
  const directMenuRows = await rows(
    `SELECT p.id, p.name, p.restaurant_id, rest.name AS restaurant_name FROM products p
       LEFT JOIN restaurants rest ON rest.id = p.restaurant_id
      WHERE p.ingredient_id = :id`,
    { id: ingredient.id }
  );
  directMenuRows.forEach((r) => uses.push({ type: 'menu_direct', id: r.id, name: r.name, restaurantId: r.restaurant_id, restaurantName: r.restaurant_name }));

  // ④ 다른 브랜드에 공유한 사본(거울)이 쓰이는 곳 — 화면에 연결이 안 보여서 «연결 없는데 왜?» 로 보이던 자리.
  //   «사용 중» 기준은 services/stockItemMirror.mirrorUses 하나다(공유 해제와 같은 답 — 2026-10-09 Fable 판정 §4-1).
  //   재고 0 인 매장 줄·브랜드 자신의 연결은 사용이 아니다 — 세면 실사 한 번 한 재료를 영원히 못 지웠다.
  const { mirrorUses } = require('../services/stockItemMirror');
  const mirrorRows = await rows(
    `SELECT id, brand_id, name FROM ingredients WHERE source_product_ingredient_id = :id`,
    { id: ingredient.id }
  );
  for (const m of mirrorRows) {
    const mu = await mirrorUses(m.id, { transaction });
    mu.recipeLines.forEach((r) => uses.push({ type: 'brand_recipe', id: r.id, name: r.name, brandId: r.brandId, mirrorBrandId: m.brand_id }));
    mu.stockedOverlays.forEach((r) => uses.push({ type: 'store_stock', id: r.restaurantId, name: r.name, restaurantId: r.restaurantId, stock: r.current_stock, unit: r.unit }));
    mu.storeLinks.forEach((r) => uses.push({ type: 'seller_link', id: m.id, name: r.restaurantName, restaurantId: r.restaurantId, count: r.count, mirrorBrandId: m.brand_id }));
  }
  return uses;
}

/** 사용처가 없을 때 실제로 지운다(거울 해제 → 출처 끊기 → 행 삭제). 막히면 { blockedUses } */
async function deleteStockItem(ingredient, { transaction } = {}) {
  // 거울 정리 (2026-09-04, docs/INGREDIENT_UNIFICATION_DESIGN.md):
  //   이 Stock Item 을 공유받은 브랜드 거울이 있으면 먼저 해제한다.
  //   참조(레시피 줄·매장 덧씌우기·공급처 연결)가 하나라도 있으면 **삭제하지 않는다** —
  //   그냥 지우면 인스펙션 ING-UNI-003 이 사후에 잡을 고아를 우리가 사전에 만드는 꼴이다.
  {
    const { Ingredient } = require('../models');
    const { unshareFromBrand } = require('../services/stockItemMirror');
    const mirrors = await Ingredient.findAll({
      where: { source_product_ingredient_id: ingredient.id },
      attributes: ['id', 'brand_id', 'name'],
      transaction
    });
    const blocked = [];
    for (const m of mirrors) {
      const r = await unshareFromBrand(ingredient, m.brand_id, { transaction });
      if (!r.changed && r.reason === 'in-use') blocked.push({ brand_id: m.brand_id, ...r.detail });
    }
    // 위 ④ 와 같은 술어라 여기서 막히면 그 사이 누가 붙인 것 — 500 이 아니라 같은 형태의 사유로 낸다.
    if (blocked.length) {
      return { blockedUses: blocked.flatMap((b) => [
            ...(b.recipeLines || []).map((r) => ({ type: 'brand_recipe', id: r.id, name: r.name, brandId: r.brandId, mirrorBrandId: b.brand_id })),
            ...(b.stockedOverlays || []).map((r) => ({ type: 'store_stock', id: r.restaurantId, name: r.name, restaurantId: r.restaurantId, stock: r.current_stock, unit: r.unit })),
            ...(b.storeLinks || []).map((r) => ({ type: 'seller_link', id: b.brand_id, name: r.restaurantName, restaurantId: r.restaurantId, count: r.count, mirrorBrandId: b.brand_id }))
          ]) };
    }
    // 참조가 없어 비활성된 거울은 출처를 끊어 고아 참조를 남기지 않는다(행은 이력으로 보존).
    if (mirrors.length) {
      await Ingredient.update(
        { source_product_ingredient_id: null },
        { where: { source_product_ingredient_id: ingredient.id }, transaction }
      );
    }
  }

  await ingredient.destroy({ transaction });
  return { deleted: true };
}

router.delete('/:id', async (req, res) => {
  try {
    const ingredient = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ingredient, req, res)) return;

    // 어디서 쓰이는지 먼저 모은다 (2026-09-12 · Irene 「연결 끊고 지울건지 아니면 연결된 레시피 보러가기 할 수 있게 안내해줘야해」)
    //   화면이 «못 지웁니다» 로 끝내지 않고 **그 자리로 보내 줄 수 있게** 사용처를 이름까지 실어 돌려준다.
    //   ⚠ 사유는 한 가지 형태(`error: { code, message, uses[] }`)로만 낸다 — 전에는 레시피는 문자열, 거울은 객체라
    //   화면이 객체를 문장 자리에 넣어 **이유가 통째로 안 보였다**(운영 GIT «Rice Cake» 신고의 실제 증상).
    const uses = await collectStockItemUses(ingredient);
    if (uses.length) {
      return res.status(400).json({
        success: false,
        error: { code: 'IN_USE', message: 'This Stock Item is still in use. Open each place below and remove it there first.', uses }
      });
    }
    // collect 와 같은 술어라 여기서 막히면 그 사이 누가 붙인 것 — 500 이 아니라 같은 형태의 사유로 낸다.
    const r = await deleteStockItem(ingredient);
    if (r.blockedUses) {
      return res.status(400).json({
        success: false,
        error: { code: 'IN_USE', message: 'This Stock Item is still in use. Open each place below and remove it there first.', uses: r.blockedUses }
      });
    }

    res.json({
      success: true,
      message: 'Product ingredient deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting product ingredient:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// 다른 재료로 바꾸고 삭제 (2026-10-11 Fable 판정 `fable-verdict-20261011-stock-item-replace-on-delete.md` §3 · F8-2)
//   Irene «이런거 연결된 재고아이템 삭제할 때 다른 재고아이템이나 프로덕트로 연결 교체하기 기능을 만들면 안돼?»
//   POST /api/product-ingredients/:id/replace  body { target: { product_ingredient_id } | { brand_product_id }, dry_run }
//   브랜드 레시피 줄을 **옮기고**(수량·단위 그대로) 이 재고아이템을 지운다 — 9-12 F8 «줄을 지우고 삭제» 와 다르다.
//   규칙은 services/mirrorMerge 하나(일회성 스크립트와 같은 함수). 하나라도 막히면 아무것도 바꾸지 않는다.
//   dry_run = 전부 해 보고 무조건 되돌림(미리보기).
router.post('/:id/replace', (req, res) => replaceStockItem(req, res).catch((error) => {
  console.error('Error replacing product ingredient:', error);
  if (!res.headersSent) res.status(500).json({ success: false, message: 'Failed to switch and delete this stock item' });
}));
async function replaceStockItem(req, res) {
  const ingredient = await ProductIngredient.findByPk(req.params.id);
  if (!assertBGOwnsRow(ingredient, req, res)) return;
  const { BrandProduct, Ingredient } = require('../models');
  const { shareToBrand, shareProductToBrand } = require('../services/stockItemMirror');
  const { mergePair, ingRow } = require('../services/mirrorMerge');
  const target = (req.body && req.body.target) || {};
  const dryRun = req.body && req.body.dry_run !== false;
  const ownerId = ingredient.owner_user_id;
  const blocked = (status, code, message, uses = []) => res.status(status).json({ success: false, error: { code, message, uses } });

  // 대상 — 같은 주인의 다른 재고아이템 또는 같은 주인의 상품(물건 — 서비스 제외)
  let targetPi = null, targetBp = null;
  if (target.product_ingredient_id != null) {
    targetPi = await ProductIngredient.findByPk(target.product_ingredient_id);
    if (!targetPi || Number(targetPi.owner_user_id) !== Number(ownerId)) return blocked(400, 'TARGET_INVALID', 'Pick one of your own stock items.');
    if (Number(targetPi.id) === Number(ingredient.id)) return blocked(400, 'TARGET_INVALID', 'Pick a different stock item.');
    if (targetPi.is_active === false) return blocked(400, 'TARGET_INVALID', 'That stock item is inactive — activate it first.');
  } else if (target.brand_product_id != null) {
    targetBp = await BrandProduct.findByPk(target.brand_product_id);
    if (!targetBp || Number(targetBp.owner_user_id) !== Number(ownerId)) return blocked(400, 'TARGET_INVALID', 'Pick one of your own products.');
    if (targetBp.is_active === false) return blocked(400, 'TARGET_INVALID', 'That product is inactive — activate it first.');
    if (targetBp.product_kind === 'service') return blocked(400, 'TARGET_INVALID', 'A service product cannot be a recipe ingredient.');
  } else {
    return blocked(400, 'TARGET_REQUIRED', 'Pick the stock item or product to use instead.');
  }

  // 바꿀 수 있는 것 = 레시피처럼 «재료 줄» 인 곳 — 브랜드 레시피 · 프로덕트 레시피 · 상품 옵션 (2026-10-16 2차 · Fable 판정 §3-4 «같은 창에 같은 모양으로»)
  //   Irene «재고 아이템에 연결된 거 삭제할 때 … 여기서 다른 재고아이템으로 변경하게 해줘. 검색해서 선택해서 대체하게 해줘야지. 이렇게 다 오픈해서 뭘 하라는 거야?»
  //   발주 이력·상품/메뉴 직접 연결·매장 재고·매장이 붙인 연결은 종전대로 «그 자리에서 정리»(F8).
  const before = await collectStockItemUses(ingredient);
  const others = before.filter((u) => !SWITCHABLE_USES.has(u.type));
  if (others.length) {
    return blocked(400, 'REPLACE_BLOCKED', 'This Stock Item is also used in places that cannot be switched automatically. Open each one first.', others);
  }

  const t = await ProductIngredient.sequelize.transaction();
  try {
    const moved = [], skipped = [];
    // ① 프로덕트 레시피·상품 옵션 줄 — 이 표들은 재고아이템(product_ingredients)만 가리킨다.
    //   상품을 고르면 그 상품이 직접 가리키는 재고아이템으로 옮긴다(선택기가 그 재고아이템을 숨기고 상품을 보이는 R4 와 같은 짝).
    const own = await moveOwnLines(ingredient, targetPi, targetBp, t);
    moved.push(...own.moved); skipped.push(...own.skipped);
    const mirrors = await Ingredient.findAll({
      where: { source_product_ingredient_id: ingredient.id, is_active: true }, attributes: ['id', 'brand_id', 'name'], transaction: t
    });
    for (const m of mirrors) {
      const { ingredient: winner } = targetPi
        ? await shareToBrand(targetPi, m.brand_id, { transaction: t })
        : await shareProductToBrand(targetBp, m.brand_id, { transaction: t });
      const r = await mergePair({ loser: m.id, winner: winner.id }, t, { ownerUserId: ownerId });
      if (r.skipped) { skipped.push({ type: 'replace_blocked', id: m.id, name: m.name, brandId: m.brand_id, reason: r.skipped }); continue; }
      const w = await ingRow(winner.id, t);
      moved.push({ kind: 'brand_recipe', brandId: m.brand_id, from: m.id, to: winner.id, toName: w.name, lines: r.rec.movedRecipeLineIds.length,
        unitInherited: r.rec.unitInherited, cost: r.rec.cost });
    }
    if (skipped.length) {
      await t.rollback();
      return blocked(400, 'REPLACE_BLOCKED', 'Some recipes cannot be switched automatically. Fix these first.', skipped);
    }
    // 옮긴 뒤 같은 판정으로 다시 센다 — 남아 있으면 지우지 않는다(같은 트랜잭션 안이라 옮긴 결과가 보인다)
    const left = await collectStockItemUses(ingredient, { transaction: t });
    if (left.length) {
      await t.rollback();
      return blocked(400, 'REPLACE_BLOCKED', 'Still in use after switching — nothing was changed.', left);
    }
    const d = await deleteStockItem(ingredient, { transaction: t });
    if (d.blockedUses) {
      await t.rollback();
      return blocked(400, 'REPLACE_BLOCKED', 'Still in use after switching — nothing was changed.', d.blockedUses);
    }
    if (dryRun) await t.rollback(); else await t.commit();
    res.json({ success: true, data: { dry_run: dryRun, moved, deleted: !dryRun } });
  } catch (error) {
    if (!t.finished) await t.rollback();
    throw error;
  }
}

const SWITCHABLE_USES = new Set(['brand_recipe', 'product_recipe', 'product_option']);
const UNIT_KEY = (u) => { const x = String(u || '').trim(); return x.toLowerCase() === 'l' ? 'L' : x.toLowerCase(); };

/**
 * 프로덕트 레시피 줄·상품 옵션 줄을 다른 재고아이템으로 옮긴다 (replaceStockItem 의 같은 트랜잭션 안).
 *   레시피 줄: 수량·단위 그대로, 원가는 새 재료로 서버가 다시 계산(utils/recipeCost — 단가 0 이면 0=미정) · 레시피 합계 다시 계산.
 *   옵션 줄: 수량이 재료 단위로 적혀 있다.
 *   둘 다 **새 재료 단위가 줄 단위와 같을 때만** 옮긴다 — 환산 가능한 ml↔L 도 막는다: 줄 단위 = 재고아이템 단위가 불변식이다
 *   (인스펙션 ING-UNI-012 · 차감이 환산 없이 뺀다). 수량 환산은 사람이 레시피에서(Fable 판정 §3-4 «환산 없음»).
 *   막는 것: 레시피·옵션이 두 재료를 다 씀(수량 합치기는 손으로) · 단위 다름 · 상품이 재고아이템을 안 가리킴.
 * @returns {{ moved: object[], skipped: object[] }}
 */
async function moveOwnLines(ingredient, targetPi, targetBp, t) {
  const { computeLineCost } = require('../utils/recipeCost');
  const db = ProductIngredient.sequelize;
  const q = (sql, r) => db.query(sql, { replacements: r, type: db.QueryTypes.SELECT, transaction: t });
  const run = (sql, r) => db.query(sql, { replacements: r, transaction: t });
  const recipeLines = await q(`SELECT pri.id, pri.recipe_id, pri.quantity, pri.unit, pr.name FROM product_recipe_ingredients pri
      JOIN product_recipes pr ON pr.id = pri.recipe_id WHERE pri.ingredient_id = :id ORDER BY pri.id`, { id: ingredient.id });
  const optionLines = await q(`SELECT oi.id, oi.option_id, o.name FROM brand_product_option_ingredients oi
      JOIN brand_product_options o ON o.id = oi.option_id WHERE oi.ingredient_id = :id ORDER BY oi.id`, { id: ingredient.id });
  if (!recipeLines.length && !optionLines.length) return { moved: [], skipped: [] };

  let to = targetPi;
  if (!to && targetBp) {
    to = targetBp.product_ingredient_id ? await ProductIngredient.findByPk(targetBp.product_ingredient_id, { transaction: t }) : null;
    if (!to || Number(to.owner_user_id) !== Number(ingredient.owner_user_id) || to.is_active === false) {
      const reason = 'This product is not linked to a stock item — product recipes and options can only use a stock item. Pick a stock item instead.';
      return { moved: [], skipped: [...recipeLines.map((r) => ({ type: 'product_recipe', id: r.recipe_id, name: r.name, reason })),
        ...optionLines.map((r) => ({ type: 'product_option', id: r.option_id, name: r.name, reason }))] };
    }
  }
  const skipped = [];
  for (const r of recipeLines) {
    const [both] = await q(`SELECT COUNT(*) n FROM product_recipe_ingredients WHERE recipe_id = :r AND ingredient_id = :to`, { r: r.recipe_id, to: to.id });
    if (Number(both.n)) { skipped.push({ type: 'product_recipe', id: r.recipe_id, name: r.name, reason: `Already uses "${to.name}" too — combine the amounts in the recipe by hand` }); continue; }
    if (UNIT_KEY(r.unit) !== UNIT_KEY(to.unit)) {
      skipped.push({ type: 'product_recipe', id: r.recipe_id, name: r.name, reason: `Amount is in ${r.unit} — "${to.name}" is counted in ${to.unit}, change it in the recipe by hand` });
    }
  }
  for (const r of optionLines) {
    const [both] = await q(`SELECT COUNT(*) n FROM brand_product_option_ingredients WHERE option_id = :o AND ingredient_id = :to`, { o: r.option_id, to: to.id });
    if (Number(both.n)) { skipped.push({ type: 'product_option', id: r.option_id, name: r.name, reason: `Already uses "${to.name}" too — combine the amounts in the option by hand` }); continue; }
    if (UNIT_KEY(ingredient.unit) !== UNIT_KEY(to.unit)) {
      skipped.push({ type: 'product_option', id: r.option_id, name: r.name, reason: `Amount is in ${ingredient.unit} — "${to.name}" is counted in ${to.unit}, change the option by hand` });
    }
  }
  if (skipped.length) return { moved: [], skipped };

  const moved = [];
  if (recipeLines.length) {
    for (const r of recipeLines) {
      const cost = computeLineCost(to, r.quantity, r.unit);
      await run(`UPDATE product_recipe_ingredients SET ingredient_id = :to, cost = :c, updated_at = NOW() WHERE id = :id`,
        { to: to.id, c: cost == null ? 0 : Math.round(cost * 10000) / 10000, id: r.id });
    }
    const recipeIds = [...new Set(recipeLines.map((r) => r.recipe_id))];
    await run(`UPDATE product_recipes pr SET total_ingredient_cost =
        (SELECT COALESCE(SUM(x.cost), 0) FROM product_recipe_ingredients x WHERE x.recipe_id = pr.id), updated_at = NOW()
      WHERE pr.id IN (:ids)`, { ids: recipeIds });
    moved.push({ kind: 'product_recipe', to: to.id, toName: to.name, lines: recipeLines.length, recipes: recipeIds.length });
  }
  if (optionLines.length) {
    await run(`UPDATE brand_product_option_ingredients SET ingredient_id = :to, updated_at = NOW() WHERE id IN (:ids)`,
      { to: to.id, ids: optionLines.map((r) => r.id) });
    moved.push({ kind: 'product_option', to: to.id, toName: to.name, lines: optionLines.length });
  }
  return { moved, skipped: [] };
}

// 재고 조정
// GET /api/product-ingredients/:id/open-po-lines
// 이 브랜드 재고아이템이 담긴 "입고 가능한" 발주 라인을 돌려준다.
// RA 쪽 `GET /restaurants/:id/inventory/open-po-lines` 와 **대칭**이다 —
// 다른 점은 PO 라인을 ingredient_id 가 아니라 product_ingredient_id 로 찾는다는 것뿐.
//
// 왜 필요한가: 브랜드 입고(POST /:id/adjust-stock)와 발주 수령(PO /receive 의
// product_ingredient_id 분기)이 **같은 ProductIngredient.current_stock 을 각각 올린다.**
// 서로를 모르므로 같은 물건을 양쪽에서 처리하면 재고가 두 번 더해진다.
// 그래서 입고 화면이 진행 중 발주를 보여주고, 사용자가 고르면 발주 경로로 태운다.
// ⚠ 조회 전용 — 상태를 바꾸지 않는다. 실제 입고는 POST /purchase-orders/:id/receive 가 유일한 경로.
router.get('/:id/open-po-lines', async (req, res) => {
  try {
    const ingredient = await ProductIngredient.findByPk(req.params.id);
    // 남의 브랜드 재고아이템으로 남의 발주를 들여다보지 못하게 소유권부터 본다.
    if (!assertBGOwnsRow(ingredient, req, res)) return;

    // purchase-orders-workflow.js 의 RECEIVABLE_STATUSES 와 같은 집합.
    // pending_approval 은 제외 — 승인 전에는 입고할 수 없다.
    const RECEIVABLE = ['submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received'];

    const pos = await PurchaseOrder.findAll({
      where: { status: { [Op.in]: RECEIVABLE } },
      attributes: ['id', 'po_number', 'status', 'entity_type', 'entity_id', 'expected_delivery_date', 'submitted_at'],
      include: [{
        model: PurchaseOrderItem,
        as: 'items',
        attributes: ['id', 'product_ingredient_id', 'quantity_ordered', 'quantity_received', 'unit_conversion', 'unit_price'],
        where: { product_ingredient_id: ingredient.id },
        required: true
      }],
      order: [['submitted_at', 'ASC']]
    });

    // 남의 발주가 섞이지 않게 구매자를 좁힌다.
    // ⚠ ProductIngredient 에는 brand_id 가 없다 — 소유는 `owner_user_id`(BG 사용자) 다.
    //    그래서 "이 재고아이템의 브랜드"를 행에서 직접 못 읽고, 요청자의 BG 스코프로 판정한다.
    //    (assertBGOwnsRow 가 이미 owner_user_id === req.bgOwnerId 를 통과시킨 뒤다.)
    const myBrandId = req.user?.brand_id != null ? parseInt(req.user.brand_id, 10) : null;

    const lines = [];
    for (const po of pos) {
      if (po.entity_type !== 'brand') continue;
      // SA(bgOwnerIsAdmin)는 브랜드 한정이 없으므로 통과시킨다.
      if (!req.bgOwnerIsAdmin) {
        if (myBrandId == null || parseInt(po.entity_id, 10) !== myBrandId) continue;
      }
      for (const it of (po.items || [])) {
        const remaining = Math.round(((parseFloat(it.quantity_ordered) || 0) - (parseFloat(it.quantity_received) || 0)) * 100) / 100;
        if (remaining <= 0) continue; // 이미 다 받은 줄은 제안하지 않는다
        lines.push({
          purchase_order_id: po.id,
          po_number: po.po_number,
          po_status: po.status,
          expected_delivery_date: po.expected_delivery_date,
          item_id: it.id,
          quantity_ordered: parseFloat(it.quantity_ordered) || 0,
          quantity_received: parseFloat(it.quantity_received) || 0,
          quantity_remaining: remaining,
          unit_conversion: parseFloat(it.unit_conversion) || 1,
          unit_price: parseFloat(it.unit_price) || 0,
          ingredient_unit: ingredient.unit
        });
      }
    }

    res.json({ success: true, data: lines });
  } catch (error) {
    console.error('product-ingredients open-po-lines error:', error);
    res.status(500).json({ success: false, message: 'Failed to load open purchase order lines' });
  }
});

// POST /api/product-ingredients/:id/register-as-product
// 재고아이템을 **그대로 파는 브랜드 프로덕트**로도 등록한다 — 직접 FK `brand_products.product_ingredient_id` (2026-10-15).
// 전에는 ×1 프로덕트 레시피를 만들었다(P3-③). §2-1 «프로덕트 = 재고아이템 그대로» 로 맞추고,
// 발주 카탈로그 «Add as product» 와 같은 함수(services/sellStockItemDirect)를 쓴다 — 중복 검사(직접 FK ① · ×1 레시피 ②)·
// 브랜드 귀속(BrandProductBrand)도 그 함수 안. 기존 ×1 레시피 프로덕트는 그대로 둔다.
// ⛔ 판매가 필수(공급가 복사 금지) · 중복이면 409 · 전부 한 트랜잭션.
router.post('/:id/register-as-product', requireBrandScope(), async (req, res) => {
  const { sequelize } = require('../config/database');
  const t = await sequelize.transaction();
  try {
    const { sellAsBrandProduct } = require('../services/sellStockItemDirect');

    // 브랜드 결정 — 명시된 brand_id, 없으면 소유 브랜드가 하나일 때만 자동.
    // 둘 이상이면 **고르게 한다**(임의 선택은 남의 브랜드에 프로덕트를 만드는 사고가 된다).
    let brandId = req.brandScope.brandId;
    if (brandId == null && !req.brandScope.isAdmin && req.brandScope.ownedBrandIds?.length === 1) {
      brandId = req.brandScope.ownedBrandIds[0];
    }

    const ing = await ProductIngredient.findByPk(parseInt(req.params.id, 10), { transaction: t });
    if (!ing || (ing.owner_user_id != null && ing.owner_user_id !== req.bgOwnerId)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Stock item not found' });
    }

    const r = await sellAsBrandProduct({
      stockItem: ing, ownerUserId: req.bgOwnerId, brandId,
      price: parseFloat(req.body?.price), name: req.body?.name, categoryId: req.body?.category_id,
      transaction: t
    });
    if (!r.ok) { await t.rollback(); return res.status(r.status).json(r.body); }

    await t.commit();
    res.status(201).json({ success: true, data: { product: r.product } });
  } catch (error) {
    await t.rollback().catch(() => {});
    console.error('register-as-product (BG) error:', error);
    res.status(500).json({ success: false, message: 'Failed to register stock item as a product' });
  }
});

router.post('/:id/adjust-stock', async (req, res) => {
  try {
    const ingredient = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ingredient, req, res)) return;

    // adjustment(증감) 또는 new_quantity(최종값 — 인라인 수정·수정 창). 둘 다 0 아래로는 안 간다.
    const { adjustment, new_quantity, reason, transaction_type, reason_code } = req.body;
    const absolute = new_quantity !== undefined && new_quantity !== null && new_quantity !== '';
    const adjIn = parseFloat(adjustment) || 0;
    const VALID_TYPES = ['initial', 'purchase', 'order_deduct', 'stock_take', 'waste', 'adjustment', 'return_in', 'return_out'];
    const txType = VALID_TYPES.includes(transaction_type)
      ? transaction_type
      : (absolute || adjIn >= 0 ? 'adjustment' : 'waste');

    // 재고 + 장부를 한 트랜잭션으로 (예전엔 장부 실패를 삼키고 수량만 바뀌었다 — Audit #36 의 남은 구멍)
    //   entity_id 가 비어도(brand_id 없음) 화면은 product_ingredient_id 로 거르므로 이력에서 숨지 않는다.
    const r = await ProductIngredient.sequelize.transaction(t => stockLedger.record({
      target: { kind: 'product_ingredient', row: ingredient }, entity: { type: 'brand', id: req.user?.brand_id || null },
      type: txType,
      ...(absolute ? { setTo: Math.max(0, parseFloat(new_quantity) || 0) } : { delta: adjIn, clampAtZero: true }),
      reasonCode: txType === 'waste' ? (isWasteReason(reason_code) ? reason_code : 'other') : (reason_code || null),
      notes: reason || null, userId: req.user?.id || null, transaction: t,
    }));
    const prevStock = r.before;
    const newStock = r.after;
    const adj = r.change;

    res.json({
      success: true,
      data: {
        previous_stock: prevStock,
        adjustment: adj,
        new_stock: newStock,
        reason
      },
      message: 'Stock adjusted successfully'
    });
  } catch (error) {
    console.error('Error adjusting stock:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// ==================== 재고아이템 ↔ 공급업체 상품 매핑 (발주 연결) ====================
// RA 의 ingredient-seller-products 를 ProductIngredient(BG 재고아이템)용으로 미러.
// 이 매핑이 있어야 발주(PO)에서 해당 공급업체 상품으로 주문 가능.

// 매핑 목록
router.get('/:id/seller-sources', async (req, res) => {
  try {
    const ing = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ing, req, res)) return;
    const { IngredientSellerProduct, SupplierProduct } = require('../models');
    const rows = await IngredientSellerProduct.findAll({
      where: { product_ingredient_id: ing.id, is_active: true },
      order: [['is_preferred', 'DESC'], ['id', 'ASC']]
    });
    // Attach the supplier's own sale-product identity (name + SKU) so the UI can show
    // it alongside our internal stock-item name/code. paranoid:false keeps historical
    // (soft-deleted) products resolvable. Design P0-1.
    const spIds = [...new Set(rows.filter(r => r.seller_type === 'supplier' && r.seller_product_id).map(r => r.seller_product_id))];
    const spMap = spIds.length
      ? Object.fromEntries((await SupplierProduct.findAll({ where: { id: spIds }, attributes: ['id', 'name', 'sku', 'unit', 'base_quantity', 'package_unit', 'order_mode'], paranoid: false })).map(s => [s.id, s]))
      : {};
    // 가격 이력 (설계 §6) — 매장쪽 /ingredients/:id/seller-sources 와 같은 계약.
    // 목록 1회에 그룹 쿼리 1개다(라인마다 호출 금지).
    const { priceHistoryForMappings, trendAgainst } = require('../services/priceHistory');
    // 이 매핑들은 방금 소유 확인한 재고아이템(product_ingredient)에 묶여 있다 —
    // 남의 구매 기록이 섞일 수 없으므로 구매자 범위를 열어 부른다.
    const histories = await priceHistoryForMappings(rows.map(r => r.id), null, { allowAllBuyers: true });

    const data = rows.map(r => {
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
        price_history: h ? { ...h, ...trendAgainst(j.unit_price, h) } : null
      };
    });
    res.json({ success: true, data });
  } catch (e) {
    console.error('Error listing seller-sources:', e);
    res.status(500).json({ success: false, message: e.message });
  }
});

// 매핑 생성
router.post('/:id/seller-sources', async (req, res) => {
  try {
    const ing = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ing, req, res)) return;
    const { IngredientSellerProduct, SupplierContract, Brand } = require('../models');
    const {
      seller_type, seller_entity_id, seller_product_id,
      unit_price, unit_conversion, min_order_quantity, lead_time_days, is_preferred
    } = req.body;

    const VALID = ['system_admin', 'brand', 'foodcourt', 'supplier'];
    if (!VALID.includes(seller_type)) {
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

    // 공급업체면 BG 소유 브랜드 중 하나라도 active 계약 필요
    if (seller_type === 'supplier') {
      const supplierId = parseInt(seller_entity_id, 10);
      if (!Number.isFinite(supplierId)) {
        return res.status(400).json({ success: false, message: 'seller_entity_id is required for supplier' });
      }
      const brandIds = (await Brand.findAll({ where: { owner_id: req.bgOwnerId }, attributes: ['id'] })).map(b => b.id);
      const contract = brandIds.length
        ? await SupplierContract.findOne({ where: { supplier_company_id: supplierId, entity_type: 'brand', entity_id: brandIds, status: 'active' } })
        : null;
      if (!contract) {
        return res.status(400).json({ success: false, code: 'NO_ACTIVE_CONTRACT', message: 'No active contract with this supplier' });
      }
      // 상품이 그 업체 것이고, 전용이면 그 업체와 계약한 내 브랜드 중 하나가 대상인가(2026-11-28 Fable 게이트 F2)
      const Aud = require('../utils/supplierProductAudience');
      const linkable = await Aud.assertSupplierProductLinkable(supplierId, parseInt(seller_product_id, 10),
        await Aud.contractedBrandBuyers(supplierId, brandIds));
      if (!linkable.ok) return res.status(linkable.status).json(linkable.body);
    }

    if (is_preferred) {
      await IngredientSellerProduct.update({ is_preferred: false }, { where: { product_ingredient_id: ing.id } });
    }
    const created = await IngredientSellerProduct.create({
      ingredient_id: null,
      product_ingredient_id: ing.id,
      seller_type,
      seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null,
      seller_product_id: sellerProductId,
      unit_price: price,
      unit_conversion: parseFloat(unit_conversion) || 1,
      // 소수 보존 — parseInt 절삭 금지(utils/quantity 참조)
      min_order_quantity: parseMinOrderQty(min_order_quantity),
      lead_time_days: parseInt(lead_time_days, 10) || 0,
      is_preferred: !!is_preferred,
      is_active: true
    });

    // 💰 공급처를 붙이면 **원가가 그 가격에서 나온다** (2026-09-05 Irene: "원가는 원래 공급업체 가격 아니야?").
    //   사람이 원가를 따로 입력하지 않아도 되게 하는 것이 목적이다. 규칙 단일 소스 = services/costSync.js.
    //   ⚠ 이미 값이 있으면 덮지 않는다(`onlyIfZero`) — 사람이 정한 값이 있을 수 있다.
    //     가격이 **바뀌는** 순간의 전파(공급업체 상품 PUT·프로덕트 PUT)만 덮어쓴다.
    let costNote = null;
    try {
      const { recomputeUnitCost } = require('../services/costSync');
      const { sequelize } = require('../config/database');
      const r = await recomputeUnitCost('product_ingredient', ing.id, { onlyIfZero: true, sequelize });
      if (r.changed) costNote = `원가 ${r.from} → ${r.to} (${r.source})`;
    } catch (e) {
      console.error('[cost] seller-source 연결 후 원가 계산 실패:', e.message);
    }

    res.json({ success: true, data: created, cost_note: costNote });
  } catch (e) {
    console.error('Error creating seller-source:', e);
    res.status(500).json({ success: false, message: e.message });
  }
});

// 매핑 삭제
/**
 * PUT /api/product-ingredients/:id/seller-sources/:mappingId
 *   재고아이템에 붙은 거래처 연결을 고친다 (2026-09-17 Fable 설계 B2).
 *
 * 왜 이제야 생겼나 — 이 자리엔 POST(추가)와 DELETE(삭제)만 있었다. 그래서 「1 박스가 몇 개인지」를
 *   한 번 잘못 넣으면 끊었다 다시 연결하는 길밖에 없었다. 운영 273건 중 159건이 이 다리에 있다.
 * 매장 재료 쪽 PUT(/api/ingredient-seller-products/:id)과 **같은 서비스**를 쓴다 — 검증·확인 기록·
 *   미입고 발주줄 전파가 두 벌로 갈라지지 않게.
 */
router.put('/:id/seller-sources/:mappingId', async (req, res) => {
  try {
    const ing = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ing, req, res)) return;
    const models = require('../models');
    const { IngredientSellerProduct } = models;
    // DELETE 와 같은 가드 — 남의 재고아이템에 붙은 매핑 id 를 넣어도 여기서 404 로 끊긴다.
    const row = await IngredientSellerProduct.findOne({
      where: { id: req.params.mappingId, product_ingredient_id: ing.id }
    });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });

    const { unit_price, unit_conversion, is_preferred } = req.body;
    const updates = {};

    if (unit_price !== undefined) {
      const price = parseFloat(unit_price);
      if (!(price >= 0)) {
        return res.status(400).json({ success: false, message: 'unit_price must be >= 0' });
      }
      updates.unit_price = price;
    }

    if (unit_conversion !== undefined) {
      try {
        updates.unit_conversion = parseConversion(unit_conversion);
        // 저장 = 확인. 값이 1 이어도 「사람이 그렇게 정했다」로 남는다.
        Object.assign(updates, await buildConfirmationFields({ models, link: row, userId: req.user?.id }));
      } catch (e) {
        if (e instanceof ConversionError) return res.status(400).json({ success: false, message: e.message });
        throw e;
      }
    }

    if (is_preferred !== undefined) {
      updates.is_preferred = !!is_preferred;
      if (is_preferred) {
        await IngredientSellerProduct.update(
          { is_preferred: false },
          { where: { product_ingredient_id: ing.id, id: { [Op.ne]: row.id } } }
        );
      }
    }

    // 저장과 발주줄 반영은 한 묶음 (2026-09-17 Fable 게이트 R1) — 매장 쪽 PUT 과 같은 규칙.
    let poLinesUpdated = 0;
    if (updates.unit_conversion !== undefined) {
      await IngredientSellerProduct.sequelize.transaction(async (t) => {
        await row.update(updates, { transaction: t });
        poLinesUpdated = await propagateToOpenPoLines({
          models, linkId: row.id, conversion: updates.unit_conversion, transaction: t
        });
      });
    } else {
      await row.update(updates);
    }

    res.json({ success: true, data: row, po_lines_updated: poLinesUpdated });
  } catch (e) {
    console.error('Error updating seller-source:', e);
    res.status(500).json({ success: false, message: e.message });
  }
});

router.delete('/:id/seller-sources/:mappingId', async (req, res) => {
  try {
    const ing = await ProductIngredient.findByPk(req.params.id);
    if (!assertBGOwnsRow(ing, req, res)) return;
    const { IngredientSellerProduct } = require('../models');
    const row = await IngredientSellerProduct.findOne({ where: { id: req.params.mappingId, product_ingredient_id: ing.id } });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });
    await row.destroy();
    res.json({ success: true });
  } catch (e) {
    console.error('Error deleting seller-source:', e);
    res.status(500).json({ success: false, message: e.message });
  }
});

module.exports = router;
