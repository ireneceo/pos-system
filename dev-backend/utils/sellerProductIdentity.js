/**
 * 발주 라인에 **공급업체 자기 판매품목 정체성**(판매품목명 + SKU)을 붙인다 — 단일 소스.
 *
 * 내부 재고명("우리 주방이 부르는 이름")과 공급업체 판매품목명은 서로 다른 정체성이고,
 * 발주 라인(`purchase_order_items`)은 이름 컬럼이 `description`(내부명 스냅샷) 하나뿐이라
 * 판매품목명·SKU 는 `ingredient_seller_product_id` FK 로 read-time 조인해야 나온다.
 * (설계 단일 진실: docs/STOCK_ITEM_VS_SUPPLIER_PRODUCT_DESIGN.md ①·③-4)
 *
 * 같은 조인을 화면마다 복사하면 구매자 상세·인쇄본·공유메시지·공급업체 수신함이
 * 서로 다른 이름을 보여주게 된다 → 네 경로가 이 함수 하나를 쓴다.
 *
 * - supplier · brand · foodcourt 판매자 모두 자기 상품명·SKU 를 받는다(2026-09-21). 매핑 없는 라인은 null →
 *   **호출부가 내부명으로 폴백**한다(옛 발주·외부 판매자도 빈칸이 되지 않게).
 * - SupplierProduct 는 paranoid(soft delete) 라 `paranoid: false` 로 조회한다 —
 *   판매품목이 지워져도 과거 발주서의 이름·SKU 는 그대로 나와야 한다.
 */

/**
 * @param {object|object[]} pos - PO plain object(들). 각각 `items` 배열을 가진다.
 *                                items 는 제자리에서 `seller_product_name`/`seller_product_sku` 를 부여받는다.
 */
const { descriptionWithOptions } = require('./poLineOptions');

async function attachSellerProductIdentity(pos) {
  const list = Array.isArray(pos) ? pos : [pos];
  const allItems = list.flatMap(p => (p && p.items) || []);
  if (!allItems.length) return;

  // 매핑이 없는 라인도 필드는 존재해야 한다(프론트가 undefined 와 null 을 구분하지 않게)
  for (const it of allItems) {
    it.seller_product_name = null;
    it.seller_product_sku = null;
    it.seller_product_order_url = null;   // 온라인 주문 주소(외부 공급업체 상품 · 2026-12-14) — 발주 상세 «Order online ↗»
  }

  const ispIds = [...new Set(allItems.map(it => it.ingredient_seller_product_id).filter(Boolean))];
  if (!ispIds.length) return;

  const { IngredientSellerProduct, SupplierProduct } = require('../models');
  const isps = await IngredientSellerProduct.findAll({
    where: { id: ispIds },
    attributes: ['id', 'seller_type', 'seller_product_id']
  });

  const spIds = [...new Set(
    isps.filter(m => m.seller_type === 'supplier' && m.seller_product_id).map(m => m.seller_product_id)
  )];
  const spRows = spIds.length
    ? await SupplierProduct.findAll({ where: { id: spIds }, attributes: ['id', 'name', 'sku', 'order_url'], paranoid: false })
    : [];
  const spMap = Object.fromEntries(spRows.map(s => [s.id, s]));

  // 브랜드·푸드코트 판매자도 **자기 상품명** 을 받는다 (2026-09-21 Irene 「우리 아이템 주문들어왔을 때는 프로덕트이름 그대로 나와야」).
  //   예전엔 supplier 만 풀어서, BG Sales Orders 에 **매장 재고 이름에서 한글 괄호를 뗀 값** 이 대신 나갔다
  //   («Rice-Jasmin cal fresh 5kg/pkt» 가 매장 이름 «Rice-Jasmin cal fresh 5kg» 로).
  const idsOf = (type) => [...new Set(isps.filter(m => m.seller_type === type && m.seller_product_id).map(m => m.seller_product_id))];
  const bpIds = idsOf('brand');
  const fpIds = idsOf('foodcourt');
  const { BrandProduct, FoodcourtProduct } = require('../models');
  const bpRows = bpIds.length ? await BrandProduct.findAll({ where: { id: bpIds }, attributes: ['id', 'name', 'sku'] }) : [];
  const fpRows = fpIds.length ? await FoodcourtProduct.findAll({ where: { id: fpIds }, attributes: ['id', 'name', 'sku'], paranoid: false }) : [];
  const bpMap = Object.fromEntries(bpRows.map(r => [r.id, r]));
  const fpMap = Object.fromEntries(fpRows.map(r => [r.id, r]));

  const ispMap = Object.fromEntries(isps.map(m => {
    const sp = m.seller_type === 'supplier' ? spMap[m.seller_product_id]
      : m.seller_type === 'brand' ? bpMap[m.seller_product_id]
      : m.seller_type === 'foodcourt' ? fpMap[m.seller_product_id]
      : null;
    return [m.id, sp ? { name: sp.name, sku: sp.sku, order_url: sp.order_url || null } : null];
  }));

  for (const it of allItems) {
    const sp = it.ingredient_seller_product_id ? ispMap[it.ingredient_seller_product_id] : null;
    if (sp) {
      // 고른 옵션이 있는 줄은 판매자에게도 «Australian Beef Rib (Cut Style: Sliced)» 로 — 줄 설명과 같은 표기
      //   (2026-10-15 · utils/poLineOptions.js). 받은 주문·청구서·PDF·메일이 이 이름을 쓴다.
      it.seller_product_name = sp.name ? descriptionWithOptions(sp.name, it.options) : null;
      it.seller_product_sku = sp.sku || null;
      it.seller_product_order_url = sp.order_url || null;
    }
  }
}

/**
 * 공급업체에게 나가는 문서에 **우리 재고 이름**이 대신 나갈 때(판매 상품 연결 없는 줄)만 쓴다 — 판매 상품 이름은 저장된 그대로
 * (Irene 2026-09-11 「원래 공급업체 아이템 이름이랑 우리 재고아이템 이름 달라」「New Seoul Mart 만 영어(한글) 그대로」).
 * 우리 재고 이름은 «English (한글)». 끝에 붙은 한 덩어리 괄호(안에 괄호가 있어도 균형으로 찾음)에
 * 한글이 있을 때만 뗀다. 가운데 박힌 한글·한글뿐인 이름은 그대로(빈칸 방지).
 * ⛔ 화면 dev-frontend/src/utils/poShare.ts `supplierFacingName` 과 같은 규칙.
 */
function supplierFacingName(name) {
  const s = String(name || '').trim();
  if (!s || !/[가-힣]/.test(s) || !/[)）]$/.test(s)) return s;
  let depth = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === ')' || ch === '）') depth++;
    else if (ch === '(' || ch === '（') {
      depth--;
      if (depth === 0) {
        const head = s.slice(0, i).trim();
        return /[가-힣]/.test(s.slice(i)) && head ? head : s;
      }
    }
  }
  return s;
}

/**
 * 발주 라인에 **판매자 자기 상품 카테고리**를 붙인다 — 판매자 주문 상세(Sales Orders) 전용.
 *
 * Irene 2026-09-29 「주문순서대로 안들어오고 카테고리별로 묶어서 주문관리하게」 — 판매자는 물건을
 * 자기 창고 분류대로 챙긴다. 그래서 묶는 기준은 **판매자 카테고리**(supplier/brand/foodcourt product category)다.
 * 구매자 재료 분류(ingredient_categories)는 판매자가 모르는 분류라 쓰지 않는다.
 * 판매 상품 연결이 없는 줄(옛 발주·외부 판매자)은 null → 화면이 «기타» 로 맨 뒤에 모은다.
 * 메일·대조·반품 경로는 이 칸을 읽지 않는다 → attachSellerProductIdentity 와 분리해 그쪽 쿼리를 늘리지 않는다.
 *
 * items 는 제자리에서 `seller_product_category = { id, name, sort_order } | null` 을 부여받는다.
 */
async function attachSellerProductCategory(pos) {
  const list = Array.isArray(pos) ? pos : [pos];
  const allItems = list.flatMap(p => (p && p.items) || []);
  for (const it of allItems) it.seller_product_category = null;
  const ispIds = [...new Set(allItems.map(it => it.ingredient_seller_product_id).filter(Boolean))];
  if (!ispIds.length) return;

  const {
    IngredientSellerProduct, SupplierProduct, BrandProduct, FoodcourtProduct,
    SupplierProductCategory, BrandProductCategory, FoodcourtProductCategory
  } = require('../models');
  const isps = await IngredientSellerProduct.findAll({
    where: { id: ispIds },
    attributes: ['id', 'seller_type', 'seller_product_id']
  });
  const idsOf = (type) => [...new Set(isps.filter(m => m.seller_type === type && m.seller_product_id).map(m => m.seller_product_id))];
  const CATALOG = {
    supplier: [SupplierProduct, SupplierProductCategory, { paranoid: false }],
    brand: [BrandProduct, BrandProductCategory, {}],
    foodcourt: [FoodcourtProduct, FoodcourtProductCategory, { paranoid: false }],
  };
  const catOfProduct = {};
  for (const [type, [ProductModel, CategoryModel, opts]] of Object.entries(CATALOG)) {
    const ids = idsOf(type);
    if (!ids.length) continue;
    const rows = await ProductModel.findAll({ where: { id: ids }, attributes: ['id', 'category_id'], ...opts });
    const catIds = [...new Set(rows.map(r => r.category_id).filter(Boolean))];
    const cats = catIds.length
      ? await CategoryModel.findAll({ where: { id: catIds }, attributes: ['id', 'name', 'sort_order'] })
      : [];
    const catMap = Object.fromEntries(cats.map(c => [c.id, { id: c.id, name: c.name, sort_order: Number(c.sort_order) || 0 }]));
    for (const r of rows) catOfProduct[`${type}#${r.id}`] = r.category_id ? (catMap[r.category_id] || null) : null;
  }
  const ispCat = Object.fromEntries(isps.map(m => [m.id, catOfProduct[`${m.seller_type}#${m.seller_product_id}`] || null]));
  for (const it of allItems) {
    if (it.ingredient_seller_product_id) it.seller_product_category = ispCat[it.ingredient_seller_product_id] || null;
  }
}

module.exports = { attachSellerProductIdentity, attachSellerProductCategory, supplierFacingName };
