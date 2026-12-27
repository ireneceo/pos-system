/**
 * 매장 «카탈로그에서 담기» — 단일 소스 (2026-09-30 route 에서 추출, 동작 불변).
 *
 * 매장이 판매자 상품(공급업체·브랜드·푸드코트)을 자기 재고아이템(또는 레시피 없는 프로덕트)에 연결한다.
 * 재고아이템 + 판매 연결(ingredient_seller_products)을 만들거나, 이미 연결돼 있으면 그대로 돌려준다(멱등).
 *
 * 쓰는 곳:
 *   - POST /api/restaurants/:restaurantId/ingredients/from-catalog (매장 화면 — checkRestaurantAccess 뒤)
 *   - POST /api/seller-orders (판매자가 매장 대신 주문을 넣을 때, 아직 연결 안 된 배포 상품 — 2026-09-30 Irene A안)
 *     «배포한 상품은 연결 없이 바로 주문» 을 새 경로 없이 이 함수로 한다 — 매장이 누를 버튼을 대신 누르는 것.
 *
 * ⚠ 권한 검사는 호출부 몫이다(매장 접근 / 판매자=그 매장의 브랜드). 이 함수는 판매자 상품이 그 매장에
 *   보이는지(배포 범위)만 본다 — 원래 라우트와 같다.
 * @returns {Promise<{status:number, body:object}>}
 */
const { sanitizeString } = require('../middleware/validation');
const { menuCategoryError } = require('../utils/menuCategoryTree');
const { deriveLinkConversion } = require('./sellerLinkConversion');
const { Ingredient } = require('../models');
const Restaurant = require('../models/Restaurant');

const __r = (status, body) => ({ status, body });

/**
 * 이 브랜드 프로덕트가 이 매장에 «보이는가» (배포 범위) — 담기 권한과 판매자 주문 추가 목록이 같은 판정을 쓴다.
 * 카탈로그 노출과 **같은 판정** — 브랜드의 소유자 ∪ 배정된 BG/BM (utils/managerBrandScope, 2026-09-21).
 * external_buyers 도 가맹점에는 그대로 보인다(supplier-directory 카탈로그 (4)) — 보이는데 연결이 403 이면 안 된다.
 */
async function brandProductVisibleToRestaurant(bp, rid, transaction) {
  const BrandProductBrand = require('../models/BrandProductBrand');
  const rest = await Restaurant.findByPk(rid, { attributes: ['id', 'brand_id'], transaction });
  if (!rest || !rest.brand_id || !bp) return false;
  if (bp.distribution_mode === 'all' || bp.distribution_mode === 'external_buyers') {
    const { brandOwnerUserIds } = require('../utils/managerBrandScope');
    return (await brandOwnerUserIds(rest.brand_id)).includes(Number(bp.owner_user_id));
  }
  if (bp.distribution_mode === 'specific_brands') {
    return !!(await BrandProductBrand.findOne({ where: { product_id: bp.id, brand_id: rest.brand_id }, transaction }));
  }
  if (bp.distribution_mode === 'specific_restaurants') {
    const BrandProductRestaurant = require('../models/BrandProductRestaurant');
    return !!(await BrandProductRestaurant.findOne({ where: { product_id: bp.id, restaurant_id: rid }, transaction }));
  }
  return false;
}

async function linkCatalogProductToRestaurant(rid, body = {}) {
  const t = await Ingredient.sequelize.transaction();
  try {
    const FoodcourtProduct = require('../models/FoodcourtProduct');
    const catalogLink = require('../utils/catalogLink');

    const seller = await catalogLink.resolveSellerProduct({
      body,
      transaction: t,
      // 발주(verifySellerRelation)·기존 아이템에 연결(seller-sources)과 같은 판정 — 오너 공통 업체(상속)도 통과,
      //   매장이 끈 것(자기 terminated 행)은 막는다. 예전엔 매장 자기 계약만 봐서 오너 공통 업체 상품을
      //   «내 아이템에 추가» 하면 403 NO_ACTIVE_CONTRACT 였다(2026-10-29 오너 다매장 점검).
      supplierContract: (supplierCompanyId) => require('../utils/supplierAccess')
        .findEffectiveContract(supplierCompanyId, { type: 'restaurant', id: rid }),
      // ✅ 이 패밀리만 verifySellerRelation(restaurant.brand_id === seller_entity_id)과 정합한다.
      //    새 코드는 이 의미를 따를 것. 다른 패밀리는 다르다 — utils/catalogLink.js 상단 참조.
      brandSellerEntityId: async () => {
        const rest = await Restaurant.findByPk(rid, { attributes: ['id', 'brand_id'], transaction: t });
        return rest && rest.brand_id ? rest.brand_id : null;
      },
      // distribution_mode 별 가맹 관계 검증 (원래 로직 그대로 — 아래 함수로 옮김)
      brandAccessCheck: (bp) => brandProductVisibleToRestaurant(bp, rid, t)
    });
    if (!seller.ok) { await t.rollback(); return __r(seller.status, seller.body); }

    // 부모 브랜드가 없으면 brand seller 를 해석할 수 없다 (원래 403 계약 유지)
    if (seller.sellerType === 'brand' && !seller.sellerEntityId) {
      await t.rollback();
      return __r(403, { success: false, message: 'Restaurant has no parent brand' });
    }

    // foodcourt 판매자 추가 검증 (원래 로직 그대로 — 공용 함수 밖의 패밀리 고유 규칙)
    if (seller.sellerType === 'foodcourt') {
      const fp = seller.sellerProductRow;
      const rest = await Restaurant.findByPk(rid, { attributes: ['id', 'foodcourt_id'], transaction: t });
      if (!rest?.foodcourt_id || rest.foodcourt_id !== fp.foodcourt_id) {
        await t.rollback();
        return __r(403, { success: false, message: 'This foodcourt product is not available for your foodcourt' });
      }
      if (fp.distribution_mode === 'specific_restaurants') {
        const FoodcourtProductRestaurant = require('../models/FoodcourtProductRestaurant');
        const flink = await FoodcourtProductRestaurant.findOne({ where: { product_id: fp.id, restaurant_id: rid }, transaction: t });
        if (!flink) {
          await t.rollback();
          return __r(403, { success: false, message: 'This foodcourt product is not available for your restaurant' });
        }
      }
    }

    // Connect mode — body.unit_conversion 우선
    // 환산 기본값 — 사람 입력 우선, 없으면 판매자 기준양·단위로 계산(«45 g/pack» → g 재료 45).
    //   그전엔 body 가 없으면 1 이었다(2026-10-05 Fable 설계 §4-B · services/sellerLinkConversion.deriveLinkConversion).
    const convFor = (target) => deriveLinkConversion({ raw: body.unit_conversion, stock: target, sellerProduct: seller.sellerProductRow });
    // 2026-09-02(P3-②): 레시피 없는 프로덕트도 "우리 쪽 항목"이 될 수 있다.
    //   P1 에서 서버·컬럼은 열렸는데 입구(화면·라우트)가 재료만 받아 프로덕트를 고를 수 없었다.
    //   ⛔ 판매가를 공급가로 채우지 않는다 — 예전에 스크립트로 원가를 판매가에 복사해
    //      마진 0 을 운영에 박은 사고가 있었다([[reference_supplier_cost_copied_as_price]]).
    const existingProductId = parseInt(body.existing_product_id, 10);
    if (Number.isFinite(existingProductId)) {
      const { Product } = require('../models');
      const prod = await Product.findByPk(existingProductId, { transaction: t });
      if (!prod || parseInt(prod.restaurant_id, 10) !== rid) {
        await t.rollback();
        return __r(404, { success: false, message: 'Target product not found in this restaurant' });
      }
      if (prod.recipe_id || prod.product_recipe_id || prod.is_set_menu) {
        await t.rollback();
        return __r(400, {
          success: false, code: 'PRODUCT_HAS_RECIPE',
          message: 'This product has a recipe — its stock comes from ingredients, not from purchases'
        });
      }
      const r = await catalogLink.connectExisting({
        target: prod, seller, unitConversion: convFor(prod), targetKey: 'product_id', transaction: t
      });
      await t.commit();
      return __r(r.status, r.body);
    }

    // «Add as menu»(body.new_product) = 재고아이템(아래 흐름 그대로 — 있으면 재사용) + 그 재고아이템을 그대로 파는 메뉴.
    //   2026-10-15 Fable 설계 D1(.claude/fable-design-20261015-catalog-add-menu.md) · Irene «권고대로 진행해 줘».
    //   전에는 재고아이템 없이 자체 수량을 가진 메뉴만 만들었다(P3-②) → 카드가 계속 «안 담음» → 같은 물건 두 줄·메뉴 두 개.
    //   ⛔ 판매가 필수 — 재고아이템을 만들기 전에 막는다(공급가 복사 금지). 카테고리 검사도 먼저.
    const newProduct = body.new_product && typeof body.new_product === 'object' ? body.new_product : null;
    if (newProduct) {
      const price = parseFloat(newProduct.price);
      if (!Number.isFinite(price) || price <= 0) {
        await t.rollback();
        return __r(400, {
          success: false, code: 'PRICE_REQUIRED',
          message: 'Selling price is required for a new product (supplier cost is never copied into it)'
        });
      }
      if (newProduct.category) {
        const catErr = await menuCategoryError(rid, sanitizeString(String(newProduct.category)).slice(0, 50), { transaction: t });
        if (catErr) { await t.rollback(); return __r(400, catErr); }
      }
    }
    // 재고아이템이 정해진 뒤 — new_product 면 같은 트랜잭션에서 메뉴까지 만들고, 아니면 그대로 끝낸다.
    const finish = async (status, data) => {
      if (!newProduct) { await t.commit(); return __r(status, { success: true, data }); }
      const { sellAsRestaurantMenu } = require('./sellStockItemDirect');
      const r = await sellAsRestaurantMenu({
        ingredient: data.ingredient, restaurantId: rid,
        price: parseFloat(newProduct.price), name: newProduct.name, category: newProduct.category,
        transaction: t
      });
      if (!r.ok) { await t.rollback(); return __r(r.status, r.body); }
      await t.commit();
      return __r(201, { success: true, data: {
        ...data, product: r.product,
        created: { ingredient: !!data.created, product: true }
      } });
    };

    const existingIngredientId = parseInt(body.existing_ingredient_id, 10);
    if (Number.isFinite(existingIngredientId)) {
      // 매장 재료 또는 (2026-10-04) 부모 브랜드 재료 — 브랜드 재료면 이 매장만 보는 연결로 붙는다.
      const { sellerLinkWritable } = require('../utils/brandStockAccess');
      const w = await sellerLinkWritable(existingIngredientId, { type: 'restaurant', id: rid }, null, t);
      if (!w) {
        await t.rollback();
        return __r(404, { success: false, message: 'Target ingredient not found in this restaurant' });
      }
      const targetIng = w.ing;
      const r = await catalogLink.connectExisting({
        target: targetIng, seller, unitConversion: convFor(targetIng), targetKey: 'ingredient_id', transaction: t,
        buyerRestaurantId: w.buyerRestaurantId
      });
      await t.commit();
      return __r(r.status, r.body);
    }

    const already = await catalogLink.findAlreadyLinked({
      seller, targetKey: 'ingredient_id',
      findTarget: (id) => Ingredient.findByPk(id, { transaction: t }),
      ownsTarget: (ing) => ing.restaurant_id === rid,
      // 이 매장 재료의 연결만 찾는다 — 범위 없이 찾으면 같은 상품을 담은 **다른 매장**의 연결을 먼저 집고
      //   «안 담음» 으로 떨어져 같은 물건 두 줄을 만든다(2026-10-15 실측: 공급업체 20 상품 28·29 는 매장 둘이 담아 둠).
      extraWhere: { ingredient_id: { [require('sequelize').Op.in]: Ingredient.sequelize.literal(`(SELECT id FROM ingredients WHERE restaurant_id = ${parseInt(rid, 10)})`) } },
      transaction: t
    });
    if (already) return finish(already.status, already.body.data);

    // 자기 브랜드(GIT) 상품이면 매장 줄을 새로 만들지 않고 **브랜드 재료 줄(거울)에 붙인다**
    //   (2026-10-11 Fable 판정 `fable-verdict-20261011-kdine-ingredient-tidy` R5 · Irene «우리 납품 브랜드로 공급업체 연결 제대로»).
    //   전에는 위 «이미 연결됨» 이 매장 소유 줄만 봐서, 브랜드 줄이 이미 그 상품과 이어져 있어도 매장 줄을 또 만들었다
    //   → 같은 물건 두 줄(레시피는 브랜드 줄 · 발주와 재고는 매장 줄). 판매자 brand 는 늘 이 매장의 부모 브랜드다(brandSellerEntityId).
    //   거울이 없으면 상품 → 거울 1:1 로 만든다(추측 0 · 사람이 이 상품을 고른 순간 한 줄) — 레시피 화면과 같은 함수.
    //   ⚠ 서비스 상품(product_kind='service' — 시간 단위 용역 등)은 재고·레시피 재료가 아니라 종전대로 매장 줄(수령해도 재고 무접촉 규칙이 그 줄에 걸려 있다).
    if (seller.sellerType === 'brand' && seller.sellerProductRow.product_kind !== 'service') {
      const { shareProductToBrand } = require('./stockItemMirror');
      const { created, ingredient: mirror } = await shareProductToBrand(seller.sellerProductRow, seller.sellerEntityId, { transaction: t });
      const IngredientSellerProduct = require('../models/IngredientSellerProduct');
      const mapping = await IngredientSellerProduct.findOne({
        where: { ingredient_id: mirror.id, buyer_restaurant_id: null, seller_type: 'brand',
          seller_entity_id: seller.sellerEntityId, seller_product_id: seller.sellerProductRow.id },
        transaction: t
      });
      return finish(created ? 201 : 200, { ingredient: mirror, mapping, created, brand_ingredient: true });
    }

    const ingredient = await Ingredient.create({
      owner_type: 'restaurant',
      restaurant_id: rid,
      brand_id: null,
      name: require('../utils/fieldLimits').cutChars(body.name || seller.productName, 100), // 재료 이름 칸 100자
      // 다섯 칸 = 판매 상품 규격 그대로 (2026-10-15 Fable D4 · Irene «재고아이템으로 저장해도 … 기본적으로 가져와야지»)
      //   예전 base 1 고정 · 포장단위 없음 · 원가 = 판매가 → «10 kg/BOX RM 48» 이 «kg 당 48» 로 저장됐다. 규칙 = catalogLink.stockFieldsFromSellerProduct
      ...catalogLink.stockFieldsFromSellerProduct(seller.sellerProductRow, { unit: catalogLink.resolveUnit(body.unit, seller.productUnit) }),
      supplier_name: null,
      supplier_id: null,
      min_stock: 0,
      current_stock: 0,
      // ⚠ 이 패밀리만 true 다(다른 3벌은 false). 동작 보존 — 임의로 맞추지 말 것.
      is_active: true,
      code: ''
    }, { transaction: t });

    // 생성 흐름도 body 의 unit_conversion 을 받는다 (2026-08-30 수정).
    //   그전까지 여기만 **1 로 고정**돼 있었다 — 나머지 3벌(ingredients.js 2곳·product-ingredients.js)은
    //   원래부터 body 값을 넘기고 있었고, 이 패밀리만 예외였다.
    //   결과: 판매자 kg ↔ 재고 g 처럼 단위가 다른 링크가 환산비 1 로 만들어져
    //   **1kg 입고가 1g 으로 기록**됐다. 2026-08-30 실측으로 그런 링크 6건 확인
    //   (측정 사이에 4→6 으로 증가 = 이 버그가 계속 새 불량 링크를 만들고 있었다).
    //   환산은 connect 모드와 **같은 규칙**(convFor — 사람 입력 우선, 없으면 판매자 기준양·단위로 계산)이다.
    //   2026-10-05 전까지는 `resolveUnitConversion` 이 body 없으면 1 로 떨어뜨렸다(설계 §4-B).
    //   ⛔ 기존 6건 자동 백필은 하지 않는다 — tray→kg 는 기계가 추측할 수 없다(사람이 입력).
    const mapping = await catalogLink.createMappingFor({
      target: ingredient, seller, unitConversion: convFor(ingredient), targetKey: 'ingredient_id', transaction: t
    });

    return finish(201, { ingredient, mapping, created: true });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /restaurants/:restaurantId/ingredients/from-catalog error:', err);
    return __r(500, { success: false, message: 'Failed to create ingredient from catalog' });
  }
}

module.exports = { linkCatalogProductToRestaurant, brandProductVisibleToRestaurant };
