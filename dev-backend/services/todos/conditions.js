/**
 * services/todos/conditions.js — «기다리는 일» 을 세는 조건 한 곳.
 *
 * 사이드바 빨간 점(routes/badgeCounts.js)과 «할 일» 화면(routes/todos.js)이 **같은 함수**로 센다.
 * 예전엔 badgeCounts.js 안에 조건을 풀어 써서, 다른 화면이 같은 것을 세면 조건이 갈라질 자리가 생겼다
 * (2026-09-15 «목록엔 있는데 빨간 점은 안 뜨는» 사고 · .claude/fable-design-20261209-all-todos.md 원칙 6).
 * 여기 조건을 바꾸면 빨간 점과 할 일 숫자가 **같이** 바뀐다 — 그게 목적이다.
 *
 * 옮길 때 답은 그대로 두었다(조건 문자 그대로 이동). 바꾸지 않은 것:
 *   - 새 주문의 «오늘» 은 지금처럼 서버 날짜(toISOString) — 매장 시간 기준으로 바꿀지는 설계 §11 실측 뒤 따로.
 */
const { Op } = require('sequelize');
const {
  Restaurant, RestaurantManager, Brand, Foodcourt, Invoice, PurchaseOrder,
} = require('../../models');

const PAYABLE_INVOICE_STATUSES = ['pending_payment', 'overdue'];

/** 오너가 소유한 매장 번호 전부(RestaurantManager ownership) — 배지와 같은 축 */
async function ownerRestaurantIds(userId) {
  const owned = await RestaurantManager.findAll({
    where: { manager_id: userId, relationship_type: 'ownership' },
    attributes: ['restaurant_id']
  });
  return owned.map(r => r.restaurant_id);
}

/** 새 주문(대기·결제 대기) — 매장 관리자·직원 */
function pendingOrdersWhere(restaurantId) {
  const today = new Date().toISOString().split('T')[0];
  return {
    restaurant_id: restaurantId,
    status: { [Op.in]: ['pending', 'awaiting_payment'] },
    order_date: { [Op.gte]: today }
  };
}

/** 승인 대기 발주(일회) — 소유 매장들 · 브랜드 제너럴이면 그 브랜드들(2026-12-30). 정기 발주 틀도 같은 조건. */
function poApprovalWhere(restaurantIds, brandIds = []) {
  return { ...require('../../utils/poOwnerApproval').approverEntityWhere(restaurantIds, brandIds), status: 'pending_approval' };
}

/**
 * 낼 청구서 조건(역할별). 조건을 줄 수 없으면 null(= 0건).
 * 브랜드·푸드코트는 /api/invoices/to-pay 와 같은 받는 사람 규칙(2026-07-07 주석 그대로).
 */
async function payableInvoicesWhere(user) {
  const role = user.role;
  const userId = user.id;
  const status = { [Op.in]: PAYABLE_INVOICE_STATUSES };
  if (role === 'Restaurant Admin' || role === 'Staff') {
    if (!user.restaurant_id) return null;
    return { restaurant_id: user.restaurant_id, status };
  }
  if (role === 'Restaurant Owner') {
    const rIds = await ownerRestaurantIds(userId);
    return { restaurant_id: { [Op.in]: rIds }, status };
  }
  if (role === 'Brand General' || role === 'Brand Manager') {
    const brand = await Brand.findOne({ where: { owner_id: userId }, attributes: ['id'] });
    if (!brand) return null;
    const brandPay = await Restaurant.findAll({
      where: { brand_id: brand.id, payment_model: 'brand_manager' }, attributes: ['id']
    });
    const brIds = brandPay.map(r => r.id);
    const or = [{ payer_type: 'brand_manager', payer_id: userId }];
    if (brIds.length) or.push({ restaurant_id: { [Op.in]: brIds } });
    return {
      [Op.and]: [
        { [Op.or]: or },
        { [Op.not]: { issuer_type: 'brand', issuer_id: brand.id } },
        { status }
      ]
    };
  }
  if (role === 'Foodcourt General' || role === 'Foodcourt Manager') {
    const foodcourt = await Foodcourt.findOne({ where: { owner_id: userId }, attributes: ['id'] });
    if (!foodcourt) return null;
    const fcPay = await Restaurant.findAll({
      where: { foodcourt_id: foodcourt.id, payment_model: 'foodcourt_manager' }, attributes: ['id']
    });
    const fcIds = fcPay.map(r => r.id);
    const or = [{ payer_type: 'foodcourt_manager', payer_id: userId }];
    if (fcIds.length) or.push({ restaurant_id: { [Op.in]: fcIds } });
    return {
      [Op.and]: [
        { [Op.or]: or },
        { [Op.not]: { issuer_type: 'foodcourt', issuer_id: foodcourt.id } },
        { status }
      ]
    };
  }
  return null;
}

/**
 * 판매자로서 «들어온 발주» 를 셀 범위(seller_type·seller_entity_id). 판매자가 아니면 null.
 * 범위 규칙은 middleware/sellerScope.js · utils/managerBrandScope 와 같다(badgeCounts 2026-09-15 · 10-11 주석).
 */
async function livePoSellerWhere(user) {
  const role = user.role;
  const userId = user.id;
  const { SupplierCompany } = require('../../models');
  if (role === 'Supplier Admin') {
    const company = await SupplierCompany.findOne({ where: { owner_id: userId }, attributes: ['id'] });
    return company ? { seller_type: 'supplier', seller_entity_id: company.id } : null;
  }
  if (role === 'Brand General') {
    const { resolveBrandScopeIds } = require('../../middleware/sellerScope');
    const brandIds = await resolveBrandScopeIds({ id: userId, brand_id: user.brand_id || user.brandId });
    return brandIds.length > 0 ? { seller_type: 'brand', seller_entity_id: { [Op.in]: brandIds } } : null;
  }
  if (role === 'Brand Manager') {
    const { brandIdsForUser } = require('../../utils/managerBrandScope');
    const brandIds = Array.isArray(user.managed_brand_ids) ? user.managed_brand_ids : await brandIdsForUser({ ...user, role });
    return brandIds.length ? { seller_type: 'brand', seller_entity_id: { [Op.in]: brandIds } } : null;
  }
  if (role === 'Foodcourt General' || role === 'Foodcourt Manager') {
    const foodcourtId = user.foodcourt_id || user.foodcourtId;
    return foodcourtId ? { seller_type: 'foodcourt', seller_entity_id: parseInt(foodcourtId, 10) } : null;
  }
  if (role === 'System Admin') return {};
  return null;
}

/**
 * 브랜드 메뉴 업데이트 대기 — 받아들일 변경 + 아직 매장에 없는 브랜드 메뉴.
 * 돌려주는 값: { count, pendingIds, newMenuIds } (목록 미리보기용 번호까지).
 */
async function brandMenuPending(restaurantId) {
  const Product = require('../../models/Product');
  const BrandMenu = require('../../models/BrandMenu');
  const restaurant = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'brand_id'] });
  if (!restaurant?.brand_id) return { count: 0, pending: 0, fresh: 0 };
  const pending = await Product.count({
    where: { restaurant_id: restaurantId, brand_menu_link_status: 'pending_update' }
  });
  const allBrandMenus = await BrandMenu.findAll({
    where: { brand_id: restaurant.brand_id, is_active: true },
    attributes: ['id']
  });
  const linked = await Product.findAll({
    where: { restaurant_id: restaurantId, brand_menu_id: { [Op.in]: allBrandMenus.map(m => m.id) } },
    attributes: ['brand_menu_id']
  });
  const linkedIds = new Set(linked.map(p => p.brand_menu_id));
  const fresh = allBrandMenus.filter(m => !linkedIds.has(m.id)).length;
  return { count: pending + fresh, pending, fresh };
}

module.exports = {
  PAYABLE_INVOICE_STATUSES,
  ownerRestaurantIds,
  pendingOrdersWhere,
  poApprovalWhere,
  payableInvoicesWhere,
  livePoSellerWhere,
  brandMenuPending,
  // 모델 재노출 없이 쓰는 곳 편의
  _models: { Invoice, PurchaseOrder },
};
