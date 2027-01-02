/**
 * Purchase Orders — Sprint 3 (Supply Chain Design 3)
 *
 * Buyer-facing PO endpoints. Buyer is one of:
 *   - Restaurant (Restaurant Admin / Owner / Staff)
 *   - Brand (Brand General / Manager)
 *   - Foodcourt (Foodcourt General / Manager)
 *
 * Sprint 3 simplifications (will be relaxed in Sprint 4):
 *   - submit transitions draft → confirmed (no separate supplier-confirm step)
 *   - mark-shipped is buyer self-action
 *   - cancel only allowed on draft
 *
 * 9 endpoints — all require: authenticateToken + requireBuyerRole
 */

const express = require('express');
const router = express.Router();
const { poLineError } = require('../utils/stockInput');

// ── 발주 라인 단위 = 공급업체 기준 (2026-09-07 Irene 지시)
//   원문: "발주정보는 공급업체 기준. 발주페이지는 다 포장단위여야 하네"
//   판매자 상품 단위 → 없으면 구매자 재고행의 포장단위 → 없으면 취급단위.
//   ⚠ 이 값은 **라벨**이다. 재고 환산은 unit_conversion 이 하고, 금액은 quantity × unit_price 다.
//   그래서 취급단위(레시피가 g 으로 쓰는 것)를 건드리지 않고도 발주는 kg/pack 으로 보인다.
//
// 2026-09-11 — 규칙 본체는 utils/poLineSpec.js 로 옮겼다(PDF·메일과 같은 답을 내야 해서).
//   줄에는 포장단위(unit) + 주문 시점 용량 스냅샷(base_quantity·base_unit)이 함께 저장된다: «10 kg/BOX × 3 BOX».
//   (같은 날 결함: supplier 상품을 매장 메뉴 표에서 찾아 'piece' 가 찍히던 것 — util 주석 참조)
const { resolveOrderLine } = require('../utils/poLineSpec');
const { resolveLineOptions, descriptionWithOptions, optionsKey, LineOptionError, lineOptionErrorBody } = require('../utils/poLineOptions');
async function orderLineUnitFields(mapping, stockRow, raw, transaction) {
  const r = await resolveOrderLine(mapping, stockRow, transaction);
  return { unit: r.unit || (raw && raw.unit) || null, base_quantity: r.base_quantity, base_unit: r.base_unit };
}

const { Op } = require('sequelize');
const database = require('../config/database');
const {
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderReturn,
  IngredientSellerProduct,
  Ingredient,
  SupplierContract,
  SupplierCompany,
  InventoryBatch,
  InventoryTransaction,
  StockAlert,
  Restaurant,
  RestaurantIngredientCost
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { sanitizeString } = require('../middleware/validation');
const { appendTrackingEvent, emitPoEvent } = require('../services/poRealtimeService');
const { normalizeCurrencyCode, sameCurrency, currencySymbol } = require('../utils/currency');
const { resolveSellers, getSeller, getSellerName, isExternalSeller } = require('../utils/sellerNames');
// 지불 금액 규칙은 결제 서비스가 단일 소스다 — 화면이 따로 계산하지 않게 여기서 실어 보낸다.
const { payableFrom } = require('../services/purchaseOrderPayment');
const { readableIngredient, parentBrandIdOf, overlayMapFor, effectiveSettings, sellerLinkVisible, sellerLinkVisibleWhere } = require('../utils/brandStockAccess');
const { applySubmitGate, canRevokeApproval } = require('../utils/poOwnerApproval');
const { assertLinesMeetMinOrder, MinOrderError, minOrderErrorBody } = require('../utils/poMinOrder');
const { orderableLinks, assertLinesSellerProductActive, InactiveSellerProductError, inactiveSellerProductErrorBody } = require('../utils/poSellerProductActive');
const { stockTargetAttrs } = require('../utils/stockTarget');
const { attachSellerProductIdentity } = require('../utils/sellerProductIdentity');
// 발주 알림은 services/poNotifications.js 단일 소스. 2026-08-30: 이 파일에 같은 이름의
// 로컬 정의가 한 벌 더 있어 경로별로 갈릴 수 있었다(동작은 동일했음) → 서비스로 통합.
const { fireOwnerApprovalPendingNotification, fireSellerSubmittedNotification, fireBuyerConfirmNotification } = require('../services/poNotifications');

const FRONTEND_URL = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');

// Path-level guards so unrelated /api/* fall-throughs aren't blocked by buyer-role.
router.use('/purchase-orders', authenticateToken, requireBuyerRole);

// ============================================
// Helpers
// ============================================

const VALID_SELLER_TYPES = ['system_admin', 'brand', 'foodcourt', 'supplier'];

function buyerScopeRequired(req, res) {
  if (!req.buyerEntity) {
    res.status(400).json({
      success: false,
      message: 'entity_type & entity_id query params required for System Admin'
    });
    return false;
  }
  return true;
}

function checkPOOwnership(po, req) {
  if (req.buyerIsAdmin && !req.buyerEntity) return true; // SA without override
  if (!req.buyerEntity) return false;
  return po.entity_type === req.buyerEntity.type && po.entity_id === req.buyerEntity.id;
}

/**
 * Verify the buyer may ORDER this ingredient.
 *
 * A restaurant may order its own stock items AND its parent brand's shared ones
 * (브랜드 표준 재료 — 정의는 브랜드, 발주는 매장). Ownership rules live in one place:
 * utils/brandStockAccess.js. brand_id is resolved server-side there (never from the client)
 * so sibling brands of the same owner cannot leak.
 */
async function ingredientBelongsToBuyer(ingredientId, buyerEntity) {
  return readableIngredient(ingredientId, buyerEntity);
}

/**
 * Verify the buyer can purchase from this seller (Phase 2 — 2026-04-27).
 *
 *  supplier      → SupplierContract status='active' required
 *  brand   (BG)  → Restaurant.brand_id === seller_id (소속 자체가 계약)
 *  foodcourt(FG) → Restaurant.foodcourt_id === seller_id (입점 자체가 계약)
 *  system_admin  → 항상 허용 (POS 자체 카탈로그)
 *
 * Returns { allowed: boolean, contractId: number|null, reason?: string }.
 */
async function verifySellerRelation(sellerType, sellerEntityId, buyerEntity, actorUserId = null) {
  if (!buyerEntity) return { allowed: false, contractId: null, reason: 'NO_BUYER_SCOPE' };

  if (sellerType === 'system_admin') {
    return { allowed: true, contractId: null };
  }

  const sellerId = parseInt(sellerEntityId, 10);
  if (!Number.isFinite(sellerId)) {
    return { allowed: false, contractId: null, reason: 'INVALID_SELLER' };
  }

  if (sellerType === 'supplier') {
    // 외부업체는 부모 브랜드 계약을 상속해 레스토랑이 발주 가능 (Fable 2026-07-05)
    const { findEffectiveContract } = require('../utils/supplierAccess');
    const contract = await findEffectiveContract(sellerId, buyerEntity);
    if (contract) return { allowed: true, contractId: contract.id };
    // 판매자가 «누구나 주문 가능» 으로 열어 뒀으면 계약 없이 통과시키고,
    // 거래 이력·결제조건이 앉을 계약 행을 이 첫 주문에서 만들어 둔다.
    // (docs/BUYER_FREE_TIER_DESIGN.md §6-2 — 승인 대기로 막지 않는다)
    const { isSupplierOpen, ensureOpenSupplierContract } = require('../utils/salesAccess');
    if (await isSupplierOpen(sellerId)) {
      const opened = await ensureOpenSupplierContract(sellerId, buyerEntity, actorUserId);
      return { allowed: true, contractId: opened ? opened.id : null };
    }
    return { allowed: false, contractId: null, reason: 'NO_ACTIVE_CONTRACT' };
  }

  // brand / foodcourt sellers: only Restaurant buyers can purchase from them.
  if (buyerEntity.type !== 'restaurant') {
    return { allowed: false, contractId: null, reason: 'BG_FG_RESTAURANT_ONLY' };
  }

  const restaurant = await Restaurant.findByPk(buyerEntity.id);
  if (!restaurant) return { allowed: false, contractId: null, reason: 'RESTAURANT_NOT_FOUND' };

  if (sellerType === 'brand') {
    if (parseInt(restaurant.brand_id, 10) !== sellerId) {
      // 가맹점이 아니어도 두 경우에는 살 수 있다 (§5-4 · §6-2):
      //   ① 브랜드가 «누구나 주문 가능»(sales_access=open) 으로 열어 둔 경우
      //   ② 이 매장과 **활성 공급형 계약**(contract_type='supply')이 있는 경우
      // 가맹점(brand_id 일치)은 둘 다 무관하게 위에서 이미 통과한다.
      const { externalBuyerBrandIds } = require('../utils/salesAccess');
      const reachable = await externalBuyerBrandIds(buyerEntity.id);
      if (reachable.includes(sellerId)) return { allowed: true, contractId: null };
      return { allowed: false, contractId: null, reason: 'NOT_OWN_BRAND' };
    }
    return { allowed: true, contractId: null };
  }

  if (sellerType === 'foodcourt') {
    if (parseInt(restaurant.foodcourt_id, 10) !== sellerId) {
      return { allowed: false, contractId: null, reason: 'NOT_OWN_FOODCOURT' };
    }
    return { allowed: true, contractId: null };
  }

  return { allowed: false, contractId: null, reason: 'INVALID_SELLER_TYPE' };
}

// 발주번호 매기기 — 한 곳 services/poNumber.js (2026-12-25)
const { generatePoNumber } = require('../services/poNumber');

// 발주 총액 공식은 `utils/purchaseOrderTotals.js` **한 곳**에만 있다 (2026-09-17 Fable 판정 ⑦).
//   total_amount = subtotal + tax_amount + delivery_fee. 배송비는 판매자 두 칸으로 자동 계산된다.
const { computeTotalsWithDelivery } = require('../utils/purchaseOrderTotals');

// ============================================
// 1. GET /api/purchase-orders
// ============================================
// PO CRUD: list/get/suggestions/create/bulk/update/pdf
// split from purchase-orders.js (2026-05-03)

const { attachAutoReceiveAt } = require('../services/poAutoReceiveService');
/** 구매자 «받은 만큼으로 끝내기» 가능 여부 — POST /receive 거부와 같은 함수(utils/poAmend.buyerCloseShortMode · 2026-12-25) */
const attachCloseShortState = (plain) => {
  const { block: blk, mode } = require('../utils/poAmend').buyerCloseShortMode(plain, null, { isExternal: plain.is_external });
  plain.close_short_mode = mode || null;   // 'direct' 바로 줄어듦 | 'seller_confirm' 판매자 확인 뒤
  plain.can_close_short = !blk;
  plain.close_short_blocked = blk ? { code: blk.code } : null;
};

router.get('/purchase-orders', async (req, res) => {
  try {
    if (!req.buyerEntity && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Buyer scope required' });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    const where = {};
    if (req.buyerEntity && req.buyerEntity.type === 'owner') {
      // 오너 — 소유 매장 전체를 한 표로 (2026-09-24 Fable «오너=슈퍼바이저» §2-B). 목록은 buyerScope 가 소유 매장 id 를 서버에서 정했다.
      //   ?restaurant_id=N 은 그 소유 집합 안에서만 좁힌다(밖이면 빈 목록).
      const owned = req.buyerOwnerRestaurantIds || [];
      const only = parseInt(req.query.restaurant_id, 10);
      where.entity_type = 'restaurant';
      where.entity_id = { [Op.in]: (Number.isFinite(only) ? owned.filter(id => id === only) : owned).concat([-1]) };
    } else if (req.buyerEntity) {
      where.entity_type = req.buyerEntity.type;
      where.entity_id = req.buyerEntity.id;
    }
    // 상태 다중 조회 — staging 의 "받을 발주" 블록이 수령 가능 상태 6개를 한 번에 묻는다(P4-5).
    //   `status=shipped,delivered` 처럼 쉼표로 준다. 알 수 없는 값은 버린다(오타가 조용히
    //   전체 목록으로 넓어지지 않게). `receivable=1` 이면 서버가 목록을 정해 준다 —
    //   프론트가 상태 목록을 복사해 두면 상태가 늘 때 갈라진다.
    if (req.query.receivable === '1' || req.query.receivable === 'true') {
      const { RECEIVABLE_STATUSES } = require('../utils/poStatuses');
      where.status = { [Op.in]: RECEIVABLE_STATUSES };
    } else if (req.query.status) {
      const wanted = String(req.query.status).split(',').map((x) => x.trim()).filter(Boolean);
      where.status = wanted.length > 1 ? { [Op.in]: wanted } : wanted[0];
    }
    if (req.query.seller_type && VALID_SELLER_TYPES.includes(req.query.seller_type)) {
      where.seller_type = req.query.seller_type;
    }
    // 결제 여부 필터 (2026-10-29 Fable 설계 invoice-pay-flow R-2) — 목록이 100건에서 잘리므로 서버에서 거른다.
    //   상태 필터와 달리 모르는 값은 400 — 조용히 전체 목록으로 넓어지면 «미결제만» 이 거짓말이 된다.
    if (req.query.payment_status) {
      const PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'];
      if (!PAYMENT_STATUSES.includes(String(req.query.payment_status))) {
        return res.status(400).json({ success: false, code: 'INVALID_PAYMENT_STATUS', message: `payment_status must be one of: ${PAYMENT_STATUSES.join(', ')}` });
      }
      where.payment_status = String(req.query.payment_status);
    }
    // 오너 «승인 후» — 오너 승인을 거친 발주만(수정으로 다시 승인 대기에 들어간 건 제외) · 2026-10-22 Fable 설계 owner-po-approval-revoke §1-3
    if (req.query.approved === '1' || req.query.approved === 'true') {
      where[Op.and] = [...(where[Op.and] || []),
        { approved_at: { [Op.ne]: null } },
        { status: { [Op.ne]: 'pending_approval' } }];
    }
    // 발주일 = 보낸 시각(Mark as Sent · Submit · 직접구매 — 전부 applySubmitGate 가 submitted_at 을 찍는다).
    //   장바구니에 담긴 시각(created_at)이 아니다 (2026-09-21 Irene 「Submit 한 순서대로 나와야해. 발주일은 POs에서 Mark나 서브밋을 한 시점」).
    //   규칙은 utils/poOrderedAt 한 곳 — 판매자 받은 주문 목록과 같은 기준.
    const { orderedAtLiteral, orderedAtOf } = require('../utils/poOrderedAt');
    const orderedAtExpr = orderedAtLiteral(database.sequelize);
    // 날짜 범위 필터 — 목록에 보이는 날짜(발주일)와 같은 기준
    if (req.query.from || req.query.to) {
      const dateWhere = {};
      if (req.query.from) dateWhere[Op.gte] = new Date(req.query.from + 'T00:00:00');
      if (req.query.to) dateWhere[Op.lte] = new Date(req.query.to + 'T23:59:59');
      where[Op.and] = [...(where[Op.and] || []), database.sequelize.where(orderedAtExpr, dateWhere)];
    }

    const { rows, count } = await PurchaseOrder.findAndCountAll({
      where,
      order: [[orderedAtExpr, 'DESC'], ['id', 'DESC']],
      limit,
      offset,
      distinct: true
    });

    // 모든 PO에 item_count / total_quantity / seller_name / is_external 항상 포함
    // (Staging 페이지: include=items || status=draft 일 때는 items 배열 + seller 객체도 함께)
    const includeItems = req.query.include === 'items' || req.query.status === 'draft';
    const ids = rows.map(p => p.id);

    // Item 집계 (모든 PO 공통)
    const itemAggRows = ids.length ? await PurchaseOrderItem.findAll({
      where: { purchase_order_id: { [Op.in]: ids } },
      attributes: [
        'purchase_order_id',
        [database.sequelize.fn('COUNT', database.sequelize.col('id')), 'item_count'],
        [database.sequelize.fn('SUM', database.sequelize.col('quantity_ordered')), 'total_quantity']
      ],
      group: ['purchase_order_id'],
      raw: true
    }) : [];
    const aggMap = Object.fromEntries(itemAggRows.map(r => [r.purchase_order_id, r]));

    // 판매자 정보 — supplier / brand / foodcourt 전부. (2026-07-12: supplier 만 조회해서
    // 브랜드 발주의 공급업체 이름이 비어 있었다. 해석은 utils/sellerNames 단일 소스.)
    const sellerMap = await resolveSellers(rows);

    // includeItems 일 때만 items 배열 동봉
    let itemsByPo = {};
    if (includeItems && ids.length) {
      // 2026-06-22 (Irene): 품목 이름을 함께 (staging 표시 + WhatsApp/Email 내용). description 스냅샷 우선,
      // 없으면 ingredient.name. (Item #id 만 보이던 문제)
      const allItems = await PurchaseOrderItem.findAll({
        where: { purchase_order_id: { [Op.in]: ids } },
        include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'name'], required: false }]
      });
      const plainItems = [];
      for (const it of allItems) {
        const plain = it.toJSON();
        plain.product_name = plain.description || (plain.ingredient && plain.ingredient.name) || null;
        plainItems.push(plain);
        (itemsByPo[plain.purchase_order_id] = itemsByPo[plain.purchase_order_id] || []).push(plain);
      }
      // 2026-08-27 (Irene): staging 에서 보내는 WhatsApp/이메일에도 공급업체 판매품목명·SKU 가
      // 나가야 한다(받는 쪽이 자기 창고에서 대조 가능하게). 단일 소스 = utils/sellerProductIdentity.
      await attachSellerProductIdentity({ items: plainItems });
      // 직원식 줄 표시 — 재료 분류 파생(utils/poStaffMeal, 2026-10-07 ⑪)
      await require('../utils/poStaffMeal').attachStaffMeal(plainItems);
    }

    // 대조 차이 요약 (2026-09-08 Irene: "차이가 있으면 리스트에서 안내해줘야 해").
    //   실효가 = COALESCE(invoiced_unit_price, unit_price) 이고, 청구가가 들어온 라인 중
    //   발주가와 다른 줄이 몇 개인지 · 금액이 얼마나 늘었는지를 목록에 함께 보낸다.
    //   ⛔ 라인마다 조회하지 않는다 — 이 페이지 분량에 대해 그룹 쿼리 1개.
    const diffMap = {};
    if (rows.length) {
      const diffRows = await database.sequelize.query(
        `SELECT purchase_order_id po_id,
                SUM(invoiced_unit_price IS NOT NULL) invoiced_lines,
                SUM(invoiced_unit_price IS NOT NULL
                    AND ABS(invoiced_unit_price - unit_price) >= 0.005) diff_lines,
                ROUND(SUM(CASE WHEN invoiced_unit_price IS NOT NULL
                    THEN (invoiced_unit_price - unit_price)
                         * COALESCE(invoiced_quantity, quantity_ordered) ELSE 0 END), 2) diff_amount
           FROM purchase_order_items
          WHERE purchase_order_id IN (:ids)
          GROUP BY purchase_order_id`,
        { type: database.sequelize.QueryTypes.SELECT, replacements: { ids: rows.map(r => r.id) } });
      for (const d of diffRows) diffMap[d.po_id] = d;
    }

    // 오너 전체 표 — 어느 매장 발주인지
    const storeNames = {};
    if (req.buyerEntity && req.buyerEntity.type === 'owner' && rows.length) {
      const { Restaurant } = require('../models');
      const rs = await Restaurant.findAll({ where: { id: { [Op.in]: [...new Set(rows.map(r => r.entity_id))] } }, attributes: ['id', 'name'], raw: true });
      for (const r of rs) storeNames[r.id] = r.name;
    }

    // 월결제(monthly SOA) — 발주 단위 Pay 를 화면이 그리지 않게(청구서 목록 pay_via_soa 와 같은 판정, utils/payViaSoa 단일 소스).
    //   판매자↔구매자 쌍마다 한 번만 판정(2026-10-04 Irene «월 결제인데 주문 내역엔 페이 버튼이 나와»).
    const payViaSoaByPo = {};
    const tradeIds = [...new Set(rows.map(r => r.trade_invoice_id).filter(Boolean))];
    if (tradeIds.length) {
      const InvoiceModel = require('../models/Invoice');
      const { payViaSoa } = require('../utils/payViaSoa');
      const invs = await InvoiceModel.findAll({
        where: { id: { [Op.in]: tradeIds } },
        attributes: ['id', 'invoice_category', 'issuer_type', 'issuer_id', 'payer_type', 'payer_id', 'parent_soa_invoice_id'],
      });
      const byId = new Map(invs.map(i => [i.id, i]));
      const memo = new Map();
      for (const r of rows) {
        const inv = r.trade_invoice_id ? byId.get(r.trade_invoice_id) : null;
        if (!inv) continue;
        const key = inv.parent_soa_invoice_id ? `soa:${inv.id}` : `${inv.invoice_category}:${inv.issuer_type}:${inv.issuer_id}:${inv.payer_type}:${inv.payer_id}`;
        if (!memo.has(key)) memo.set(key, await payViaSoa(inv));
        payViaSoaByPo[r.id] = memo.get(key);
      }
    }

    // 공유 메시지 맨 위 «주문한 매장» 이름 — 발주 확정(staging)에서 보내는 왓츠앱도 같은 이름(utils/poBuyerName · 2026-12-03)
    const buyerNames = await require('../utils/poBuyerName').resolveBuyerNames(rows);
    // 만든 사람 이름(2026-12-15 Irene «발주할 때도 스탭들 이름 표시되게») — 목록 한 번에 한 쿼리(행마다 조회 금지)
    const creatorIds = [...new Set(rows.map(r => r.created_by_user_id).filter(Boolean))];
    const creatorRows = creatorIds.length ? await require('../models').User.findAll({ where: { id: { [Op.in]: creatorIds } }, attributes: ['id', 'full_name', 'username'], raw: true }) : [];
    const creatorName = Object.fromEntries(creatorRows.map(u => [u.id, u.full_name || u.username || null]));
    const enriched = rows.map(p => {
      const plain = p.toJSON();
      plain.created_by_name = creatorName[plain.created_by_user_id] || null;
      plain.buyer_name = require('../utils/poBuyerName').buyerNameOf(buyerNames, plain);
      plain.pay_via_soa = !!payViaSoaByPo[p.id];
      if (req.buyerEntity && req.buyerEntity.type === 'owner') plain.restaurant_name = storeNames[plain.entity_id] || null;
      plain.ordered_at = orderedAtOf(plain);
      const agg = aggMap[p.id] || {};
      const diff = diffMap[p.id] || null;
      plain.reconcile_diff_lines = diff ? Number(diff.diff_lines || 0) : 0;
      plain.reconcile_invoiced_lines = diff ? Number(diff.invoiced_lines || 0) : 0;
      plain.reconcile_diff_amount = diff ? Number(diff.diff_amount || 0) : 0;
      plain.item_count = parseInt(agg.item_count || 0, 10);
      plain.total_quantity = parseFloat(agg.total_quantity || 0);
      plain.seller_name = getSellerName(sellerMap, p.seller_type, p.seller_entity_id);
      plain.is_external = isExternalSeller(sellerMap, p.seller_type, p.seller_entity_id);
      // 오너 승인취소 버튼 — revoke-approval 라우트와 같은 판정 함수
      plain.approval_revocable = canRevokeApproval(plain, plain.is_external).ok;
      const payable = payableFrom(plain, plain.is_external);
      plain.payable_amount = payable.amount;
      plain.payable_basis = payable.basis;
      attachAutoReceiveAt(plain); // 배송 완료 뒤 자동 완료 예정 시각(po-auto-complete §2-5)
      attachCloseShortState(plain);
      if (includeItems) {
        plain.items = itemsByPo[p.id] || [];
        plain.seller = getSeller(sellerMap, p.seller_type, p.seller_entity_id);
        Object.assign(plain, require('../utils/poStaffMeal').staffMealTotals(plain.items));
      }
      return plain;
    });
    try { await require('../services/poShortClaim').attachShortClaim(enriched); } catch (e) { console.error('[short-claim] attach failed:', e.message); }

    // 일부 배송 «이어진 주문» 표시 (services/poSplit · 2026-12-25)
    try { await require('../services/poSplit').attachSplitLinks(enriched); } catch (e) { console.error('[split-links] attach failed:', e.message); }

    // 보내기 전 발주(draft)마다 오너 승인 판정 — 제출 게이트(applySubmitGate)와 **같은 함수**(§G-7-4 ④).
    //   화면이 «오너 있음 ∧ 마스터 ON» 을 추측하던 것을 대신한다(예외 규칙이 생기면 추측이 틀린다).
    if (req.query.status === 'draft') {
      const { evaluatePoApproval, isApproverFor } = require('../utils/poOwnerApproval');
      for (const plain of enriched) {
        if (plain.status !== 'draft' || !['restaurant', 'brand'].includes(plain.entity_type)) continue;
        const v = await evaluatePoApproval(plain);
        const byOwner = v.required && await isApproverFor(req.user, plain.entity_type, plain.entity_id);
        plain.approval_preview = {
          required: v.required && !byOwner,
          reason: byOwner ? 'owner_submitter' : v.reason,
          blocking_line_ids: byOwner ? [] : v.blocking_line_ids
        };
      }
    }

    res.json({
      success: true,
      data: enriched,
      pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
    });
  } catch (err) {
    console.error('GET /api/purchase-orders error:', err);
    res.status(500).json({ success: false, message: 'Failed to load purchase orders' });
  }
});

/**
 * 발주 제안 공용 빌더 — 매장·브랜드 두 분기가 같은 함수를 부른다
 *   (2026-11-03 Fable 설계 .claude/fable-design-20261103-stock-foresight-oneclick-po.md §3·§4).
 *   공식 = utils/reorderMath 단일 공식(대시보드 reorder-suggestions 와 같은 입력·같은 답) +
 *   BG 는 «이미 약속한 양»(미출고 매장 주문)을 가용 재고에서 뺀다 + 단계(out·order_now·soon) +
 *   주문 단위 올림 환산 + 판매자 MOQ(400 검사와 같은 함수 minOrderRulesByMapping).
 *   ⛔ ok·no_basis 는 목록에 넣지 않는다(과발주 방지) — 수만 센다.
 *
 * subjects: [{ id, name, unit, on_hand, min_stock, manual_daily_usage, lead_time_days, safety_stock_percent,
 *              min_order, owner_type, is_brand_shared, product_ingredient_id? }]
 */
async function buildSuggestionRows({ subjects, usage, onOrder, committed, links, req, staging = new Map() }) {
  const reorderMath = require('../utils/reorderMath');
  const { minOrderRulesByMapping } = require('../utils/poMinOrder');
  const { sellerOrderLine } = require('../utils/poLineSpec');
  const summary = { out: 0, order_now: 0, soon: 0, ok: 0, no_basis: 0, unlinked: 0, total: subjects.length };
  const noBasisIds = [];   // 재고 화면 «기준 없음» 필터용(id 만 — 목록 행은 싣지 않는다)
  const autoLevels = {};   // 2026-11-10: 숫자를 안 정한(자동) 품목의 발주 기준 — 재고 목록 «발주 기준» 칸 표시용

  // 1) 계산 + 단계
  const rows = [];
  for (const sub of subjects) {
    const link = links.get(sub.id) || null;
    const picked = reorderMath.pickDailyUsage(usage.get(Number(sub.id)), sub.manual_daily_usage);
    const comm = committed.get(Number(sub.id)) || 0;
    const available = Math.round((sub.on_hand - comm) * 100) / 100;
    const oo = onOrder.get(Number(sub.id)) || 0;
    const lead = reorderMath.leadTimeFor(sub, link);
    const r = reorderMath.compute({
      dailyUsage: picked.daily, leadTimeDays: lead, minStock: sub.min_stock,
      safetyStockPercent: sub.safety_stock_percent, onHand: available, onOrder: oo,
    });
    const k = reorderMath.classify({
      available, on_order: oo, daily: picked.daily, min_stock: sub.min_stock, reorder_point: r.reorder_point, committed: comm,
    });
    summary[k.status] = (summary[k.status] || 0) + 1;
    if (k.status === 'no_basis') noBasisIds.push(Number(sub.id));
    if (r.level_source === 'auto') autoLevels[Number(sub.id)] = r.reorder_point;
    if (!['out', 'order_now', 'soon'].includes(k.status)) continue;
    if (!link) summary.unlinked += 1;
    rows.push({ sub, link, picked, comm, available, oo, r, k });
  }

  // 2) 판매자 MOQ · 주문 단위 · 판매자 정보 — 묶음 조회(N+1 금지)
  const linkIds = rows.filter(x => x.link).map(x => x.link.id);
  const moqRules = linkIds.length ? await minOrderRulesByMapping(linkIds) : {};
  const unitByLink = {};
  if (linkIds.length) {
    const [urows] = await database.sequelize.query(`
      SELECT isp.id map_id, isp.seller_type,
             COALESCE(sp.unit, bp.unit, fp.unit) u, COALESCE(sp.base_quantity, bp.base_quantity, fp.base_quantity) bq,
             COALESCE(sp.package_unit, bp.package_unit, fp.package_unit) pkg, COALESCE(sp.order_mode, bp.order_mode) om
        FROM ingredient_seller_products isp
        LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id AND isp.seller_type = 'supplier'
        LEFT JOIN brand_products bp ON bp.id = isp.seller_product_id AND isp.seller_type = 'brand'
        LEFT JOIN foodcourt_products fp ON fp.id = isp.seller_product_id AND isp.seller_type = 'foodcourt'
       WHERE isp.id IN (:ids)`, { replacements: { ids: linkIds } });
    for (const u of urows) {
      if (!u.u && !u.pkg) continue;
      unitByLink[u.map_id] = sellerOrderLine({ unit: u.u, base_quantity: u.bq, package_unit: u.pkg, order_mode: u.om || 'pack' }, null).unit;
    }
  }
  const sellerMap = await resolveSellers(rows.filter(x => x.link).map(x => x.link));

  // 3) 판매자별 묶음
  const order = { out: 0, order_now: 1, soon: 2 };
  rows.sort((a, b) => order[a.k.status] - order[b.k.status]);
  const groups = {};
  for (const x of rows) {
    const { sub, link, picked, comm, available, oo, r, k } = x;
    const key = link ? `${link.seller_type}:${link.seller_entity_id || 0}` : 'unassigned:0';
    if (!groups[key]) {
      const seller = link ? getSeller(sellerMap, link.seller_type, link.seller_entity_id) : null;
      groups[key] = {
        seller_type: link ? link.seller_type : null,
        seller_entity_id: link ? link.seller_entity_id : null,
        seller_name: link ? getSellerName(sellerMap, link.seller_type, link.seller_entity_id) : null,
        delivery_terms: seller && (seller.min_order_amount != null || seller.delivery_fee != null)
          ? { min_order_amount: seller.min_order_amount, delivery_fee: seller.delivery_fee, currency: seller.currency || null }
          : null,
        order_windows: seller ? (seller.order_windows || null) : null,
        items: []
      };
    }
    const conv = link ? (parseFloat(link.unit_conversion) || 1) : 1;
    const rule = link ? moqRules[link.id] : null;
    const oq = link
      ? reorderMath.orderQtyFor({ suggest_stock: r.suggested_qty, item_min_order: sub.min_order, unit_conversion: conv, moq: rule ? rule.min : null })
      : null;
    groups[key].items.push({
      ingredient: {
        id: sub.id, name: sub.name, unit: sub.unit,
        current_stock: sub.on_hand,      // 브랜드 공유 재료면 이 매장의 오버레이 재고
        min_stock: sub.min_stock,
        owner_type: sub.owner_type
      },
      ...(sub.product_ingredient_id ? { product_ingredient_id: sub.product_ingredient_id } : {}),
      is_brand_shared: !!sub.is_brand_shared,
      status: k.status,
      days_of_cover: k.days_of_cover,
      daily_usage: r.daily_usage,
      usage_source: picked.source,
      lead_time_days: r.lead_time_days,
      reorder_point: r.reorder_point,
      on_order: Math.round(oo * 100) / 100,
      // «발주 대기»(아직 안 보낸 초안) 양 — 표시 전용, 위 상태·제안 계산엔 안 들어간다(2026-11-10 Fable §1-3)
      in_staging: Math.round(((staging.get(Number(sub.id)) || {}).stock || 0) * 100) / 100,
      in_staging_order_qty: Math.round(((staging.get(Number(sub.id)) || {}).order || 0) * 100) / 100,
      committed: comm,
      available,
      suggested_stock_qty: r.suggested_qty,                 // 재고 취급단위
      order_qty: oq ? oq.order_qty : null,                  // 주문 단위(올림 + MOQ)
      order_unit: link ? (unitByLink[link.id] || (rule && rule.unit) || sub.unit) : null,
      unit_conversion: link ? conv : null,
      min_order_qty: rule ? rule.min : null,
      min_order_source: rule ? 'seller' : null,
      // 호환 칸 — 화면(useBulkOrder·PurchaseOrdersPage)이 이 값을 quantity_ordered(주문 단위)로 보낸다.
      //   예전엔 취급단위 값이라 unit_conversion ≠ 1 이면 1,500 g 제안이 1,500 pack 발주가 됐다.
      suggested_qty: oq ? oq.order_qty : r.suggested_qty,
      seller_source: link ? {
        id: link.id,
        unit_price: parseFloat(link.unit_price) || 0,
        unit_conversion: conv,
        min_order_quantity: link.min_order_quantity,
        lead_time_days: link.lead_time_days
      } : null
    });
  }
  return { groups: Object.values(groups), summary, no_basis_ids: noBasisIds, auto_levels: autoLevels, computed_at: new Date().toISOString() };
}

const { preferredLinkMap } = require('../utils/reorderMath');   // 대시보드와 같은 함수(2026-11-03 2단계 §6-2)

/**
 * 브랜드 구매자의 발주 제안 — 본사 재고아이템(ProductIngredient) (2026-10-09 Fable 판정 C-1 #5 · 2026-11-03 공용 빌더).
 *   대상 = 그 브랜드 owner 의 활성 재고아이템 전부(min 필터 없음 — 사용량·약속한 양으로도 판단한다).
 *   약속한 양 = 그 owner 가 가진 모든 브랜드의 미출고 판매 주문(같은 재고를 깎는다).
 */
async function brandStockItemSuggestions(req) {
  return brandStockItemSuggestionsFor(req.buyerEntity.id);
}

/** 브랜드 id 하나로 — 라우트와 아침 재고 알림(services/brandStockAlertService)이 같은 답을 쓴다(2단계 §6-9) */
async function brandStockItemSuggestionsFor(brandId) {
  const { ProductIngredient } = require('../models');
  const Brand = require('../models/Brand');
  const reorderMath = require('../utils/reorderMath');
  const b = await Brand.findByPk(brandId, { attributes: ['owner_id'] });
  const ownerUserId = b && b.owner_id ? b.owner_id : null;
  if (!ownerUserId) return { groups: [], summary: null, computed_at: new Date().toISOString() };
  const items = await ProductIngredient.findAll({ where: { owner_user_id: ownerUserId, is_active: true } });
  const ids = items.map(pi => Number(pi.id));
  const brandIds = (await Brand.findAll({ where: { owner_id: ownerUserId }, attributes: ['id'] })).map(x => Number(x.id));
  const [usage, onOrder, committed, linkRows, staging] = await Promise.all([
    reorderMath.ledgerUsageBrand(ids),
    reorderMath.onOrderQtyBrand(ids),
    reorderMath.committedOutboundBrand(brandIds, ids),
    ids.length ? IngredientSellerProduct.findAll({
      where: { product_ingredient_id: { [Op.in]: ids }, is_active: true },
      order: [['is_preferred', 'DESC'], ['unit_price', 'ASC']]
    }) : [],
    reorderMath.stagingQtyBrand(ids)
  ]);
  const links = preferredLinkMap(await orderableLinks(linkRows, { type: 'brand', ids: brandIds }), s => Number(s.product_ingredient_id), () => true);
  const subjects = items.map(pi => ({
    id: Number(pi.id), name: pi.name, unit: pi.unit,
    on_hand: parseFloat(pi.current_stock) || 0,
    min_stock: parseFloat(pi.min_stock) || 0,
    manual_daily_usage: pi.manual_daily_usage,
    lead_time_days: pi.lead_time_days,
    safety_stock_percent: pi.safety_stock_percent,
    min_order: parseFloat(pi.min_order) || 0,
    owner_type: 'bg_stock_item',
    is_brand_shared: false,
    product_ingredient_id: Number(pi.id)
  }));
  return buildSuggestionRows({ subjects, usage, onOrder, committed, links, staging });
}

/**
 * 매장 발주 제안 계산 — GET /api/purchase-orders/suggestions(매장 갈래)와 «할 일» 의 «재고 발주 필요»
 * (services/todos)가 같이 부른다. 2026-12-09 라우트 안에서 함수로 뺐다(계산은 그대로).
 * buyerEntity = requireBuyerRole 이 푼 { type:'restaurant', id }.
 */
async function restaurantSuggestionsFor(buyerEntity) {
  const req = { buyerEntity };
  const rid = parseInt(req.buyerEntity.id, 10);
  const brandId = await parentBrandIdOf(rid);
  const ingredients = await Ingredient.findAll({
    where: {
      [Op.or]: [
        { restaurant_id: rid },
        ...(brandId ? [{ owner_type: 'brand', brand_id: brandId }] : [])
      ],
      is_active: true,
      // 2026-09-01(Q5): track_stock 조건 제거 — 스위치가 꺼졌다고 발주 화면에서 사라지면 안 된다
      // 준비 재료(출처 = 레시피)는 **사는 물건이 아니라 만드는 물건**이라 발주 대상이 아니다
      //   (2026-09-17 Fable 판정 불변식 5). 저재고 경보는 그대로 두되 — 그게 «만들 때» 신호다.
      source_recipe_id: null
    }
  });

  // 브랜드 재료의 재고·임계치는 이 매장의 오버레이가 진실 (지점마다 발주점이 다르다)
  const sugOverlay = await overlayMapFor(rid, ingredients.filter(i => i.owner_type === 'brand').map(i => i.id));
  const reorderMath = require('../utils/reorderMath');
  const ids = ingredients.map(i => Number(i.id));
  const [usage, onOrder, linkRows, staging] = await Promise.all([
    reorderMath.ledgerUsage(rid, ids),
    reorderMath.onOrderQty(rid, ids),
    ids.length ? IngredientSellerProduct.findAll({
      where: { ingredient_id: { [Op.in]: ids }, is_active: true },
      order: [['is_preferred', 'DESC'], ['unit_price', 'ASC']]
    }) : [],
    reorderMath.stagingQty(rid, ids)
  ]);
  // 이 구매자 눈에 보이는 연결만(2026-10-04 — 형제 매장 연결 제외). 같은 순서면
  // 매장이 직접 붙인 연결을 공용 연결보다 먼저 고른다 — 매장이 정한 거래처가 그 매장의 답이다.
  const ingById = new Map(ingredients.map(i => [Number(i.id), i]));
  const links = preferredLinkMap(await orderableLinks(linkRows, req.buyerEntity), s => Number(s.ingredient_id),
    s => sellerLinkVisible(s, ingById.get(Number(s.ingredient_id)), req.buyerEntity));

  const subjects = ingredients.map(ing => {
    const isBrandShared = ing.owner_type === 'brand';
    const overlay = isBrandShared ? sugOverlay[ing.id] : null;
    const eff = effectiveSettings(ing, overlay);
    return {
      id: Number(ing.id), name: ing.name, unit: ing.unit,
      on_hand: isBrandShared ? (overlay ? parseFloat(overlay.current_stock) || 0 : 0) : (parseFloat(ing.current_stock) || 0),
      min_stock: parseFloat(eff.min_stock) || 0,
      manual_daily_usage: eff.manual_daily_usage,
      lead_time_days: eff.lead_time_days,
      safety_stock_percent: eff.safety_stock_percent,
      min_order: parseFloat(ing.min_order) || 0,
      owner_type: ing.owner_type,
      is_brand_shared: isBrandShared
    };
  });
  return buildSuggestionRows({ subjects, usage, onOrder, committed: new Map(), links, req, staging });
}

// ============================================
// 9. GET /api/purchase-orders/suggestions
//    (defined BEFORE /:id to avoid route collision)
// ============================================
router.get('/purchase-orders/suggestions', async (req, res) => {
  try {
    if (!buyerScopeRequired(req, res)) return;

    // 대상 = 내 재료 ∪ 부모 브랜드 표준 재료 (재고관리의 Bulk Order 체크박스와 발주 페이지
    // 제안 패널이 이 라우트를 쓴다 — 대시보드 제안만 고치면 "부족하다고 뜨는데 담을 수가 없는"
    // 반쪽이 된다. Fable 2026-07-13)
    // 2026-11-03: min_stock>0 필터 제거 — 사용량(장부·수동)으로도 판단한다. 기준 없는 품목은 summary.no_basis 로만 센다.
    if (req.buyerEntity.type === 'brand') {
      // 브랜드가 실제로 사는 것은 본사 재고아이템(ProductIngredient)이다 (2026-10-09 Fable 판정 C-1 #5).
      return res.json({ success: true, data: await brandStockItemSuggestions(req) });
    }
    if (req.buyerEntity.type !== 'restaurant') {
      // foodcourt: no foodcourt_id on Ingredient — return empty
      return res.json({ success: true, data: { groups: [], summary: null, computed_at: new Date().toISOString() } });
    }

    const data = await restaurantSuggestionsFor(req.buyerEntity);
    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /api/purchase-orders/suggestions error:', err);
    res.status(500).json({ success: false, message: 'Failed to compute suggestions' });
  }
});

// ============================================
// 2. GET /api/purchase-orders/:id
// ============================================
router.get('/purchase-orders/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }

    const po = await PurchaseOrder.findByPk(id, {
      include: [{
        model: PurchaseOrderItem,
        as: 'items',
        include: [
          { model: Ingredient, as: 'ingredient' },
          { model: IngredientSellerProduct, as: 'sellerSource' }
        ]
      }]
    });
    if (!po) {
      // 초안 합치기로 사라진 번호면 옮겨 간 발주를 알려 준다 — 내 발주일 때만(남의 발주는 아래와 똑같은 404)
      const gone = await PurchaseOrder.findByPk(id, { paranoid: false, attributes: ['id', 'entity_type', 'entity_id', 'tracking_info'] });
      const mergedInto = gone && checkPOOwnership(gone, req) ? Number(gone.tracking_info?.merged_into) : 0;
      if (mergedInto) {
        return res.status(404).json({ success: false, code: 'PO_MERGED', merged_into: mergedInto, message: 'This order was merged into another purchase order' });
      }
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    if (!checkPOOwnership(po, req)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }

    // seller 정보 + is_external 보강 (supplier/brand/foodcourt 동일 규칙 — utils/sellerNames)
    const plain = po.toJSON();
    const sellerMap = await resolveSellers([po]);
    plain.seller_name = getSellerName(sellerMap, po.seller_type, po.seller_entity_id);
    plain.seller = getSeller(sellerMap, po.seller_type, po.seller_entity_id);
    plain.is_external = isExternalSeller(sellerMap, po.seller_type, po.seller_entity_id);
    // 공유 메시지 맨 위 «주문한 매장» 이름(utils/poBuyerName · 2026-12-03 Irene «공급업체가 바로 알아야»)
    {
      const { resolveBuyerNames, buyerNameOf } = require('../utils/poBuyerName');
      plain.buyer_name = buyerNameOf(await resolveBuyerNames([plain]), plain);
    }
    // 오너 승인취소 버튼 — revoke-approval 라우트와 같은 판정 함수
    plain.approval_revocable = canRevokeApproval(plain, plain.is_external).ok;
    const payableOne = payableFrom(plain, plain.is_external);
    plain.payable_amount = payableOne.amount;
    plain.payable_basis = payableOne.basis;
    // 반품 가능 여부·줄별 반품 가능 수량 — 서버 판정 하나(services/poReturnDeduction.attachReturnState · 2026-11-17)
    try { await require('../services/poReturnDeduction').attachReturnState(plain); } catch (e) { console.error('[return-state] attach failed:', e.message); }
    attachAutoReceiveAt(plain); // 배송 완료 뒤 자동 완료 예정 시각(po-auto-complete §2-5)
    attachCloseShortState(plain);
    try { await require('../services/poShortClaim').attachShortClaim(plain); } catch (e) { console.error('[short-claim] attach failed:', e.message); }
    try { await require('../services/poSplit').attachSplitLinks(plain); } catch (e) { console.error('[split-links] attach failed:', e.message); }
    // 구매자 품목 수정 가능 여부 — POST /amend 거부와 같은 함수(utils/poAmend.buyerAmendBlock · 2026-10-15 buyer-po-edit §4-2)
    {
      const { buyerAmendBlock } = require('../utils/poAmend');
      const { isOwnerActorForPo } = require('../utils/poOwnerApproval');
      const blk = buyerAmendBlock(po, plain.items || [], { isExternal: plain.is_external, actorIsOwner: await isOwnerActorForPo(po, req) });
      plain.can_amend = !blk;
      plain.amend_blocked = blk ? blk.code : null;
    }

    // Item-level identity flattening (P0-3): internal name (RA Ingredient or BG
    // ProductIngredient or description) + supplier's own sale-product name/SKU via
    // the sellerSource mapping. So the PO detail screen can show both.
    const items = plain.items || [];
    // 직원식 줄 표시·합계 — 재료 분류 파생(utils/poStaffMeal, 2026-10-07 ⑪)
    {
      const { attachStaffMeal, staffMealTotals } = require('../utils/poStaffMeal');
      await attachStaffMeal(items);
      Object.assign(plain, staffMealTotals(items));
    }
    if (items.length) {
      const { ProductIngredient } = require('../models');
      const pIngIds = [...new Set(items.map(it => it.product_ingredient_id).filter(Boolean))];
      const [, pIngRows] = await Promise.all([
        // 판매품목명·SKU 는 단일 소스(utils/sellerProductIdentity)로 — 인쇄본·공유메시지·
        // 공급업체 수신함이 같은 이름을 쓰게 한다
        attachSellerProductIdentity(plain),
        pIngIds.length ? ProductIngredient.findAll({ where: { id: pIngIds }, attributes: ['id', 'name', 'unit'] }) : []
      ]);
      const pIngMap = Object.fromEntries(pIngRows.map(p => [p.id, p]));
      for (const it of items) {
        it.ingredient_name = (it.ingredient && it.ingredient.name) || (pIngMap[it.product_ingredient_id] && pIngMap[it.product_ingredient_id].name) || it.description || null;
      }
    }

    // 직접 구매 신고자 이름 (2026-11-30 po-approval-paid-flag §2-4) — 상세 배너가 «누가 이미 결제했다고 했는지» 를 보인다
    if (plain.direct_claim_by_user_id) {
      const { User } = require('../models');
      const cu = await User.findByPk(plain.direct_claim_by_user_id, { attributes: ['full_name', 'username'] });
      plain.direct_claim_by_name = cu ? (cu.full_name || cu.username || null) : null;
    }
    // 만든 사람 이름(2026-12-15 Irene «발주할 때도 스탭들 이름 표시되게») — 상세 단계 표 «Draft» 칸 아래에 보인다
    if (plain.created_by_user_id) {
      const { User } = require('../models');
      const mu = await User.findByPk(plain.created_by_user_id, { attributes: ['full_name', 'username'] });
      plain.created_by_name = mu ? (mu.full_name || mu.username || null) : null;
    }

    res.json({ success: true, data: plain });
  } catch (err) {
    console.error('GET /api/purchase-orders/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to load purchase order' });
  }
});

// ============================================
// PO creation core (used by single + bulk endpoints)
// Returns: { ok: true, po } or { ok: false, status, body }
// ============================================
/**
 * Resolve credit_limit for a given (buyer, seller) pair, plus the (issuer,payer)
 * filter needed to total outstanding invoices.
 *
 * Returns: { credit_limit, currency, issuer_type, issuer_id, payer_type, payer_id }
 *  - credit_limit null/0 → no limit (caller passes through)
 */
async function resolveCreditTermsForPair({ buyerEntity, seller_type, seller_entity_id, contract_id }) {
  if (seller_type === 'supplier' && contract_id) {
    const SupplierContract = require('../models/SupplierContract');
    const contract = await SupplierContract.findByPk(contract_id);
    if (!contract?.payment_terms) return null;
    // payer = buyer side (restaurant / brand_manager / foodcourt_manager)
    let payer_type = null, payer_id = null;
    if (buyerEntity.type === 'restaurant') {
      payer_type = 'restaurant'; payer_id = buyerEntity.id;
    } else if (buyerEntity.type === 'brand') {
      const Brand = require('../models/Brand');
      const b = await Brand.findByPk(buyerEntity.id, { attributes: ['owner_id'] });
      if (!b?.owner_id) return null;
      payer_type = 'brand_manager'; payer_id = b.owner_id;
    } else if (buyerEntity.type === 'foodcourt') {
      const Foodcourt = require('../models/Foodcourt');
      const f = await Foodcourt.findByPk(buyerEntity.id, { attributes: ['owner_id'] });
      if (!f?.owner_id) return null;
      payer_type = 'foodcourt_manager'; payer_id = f.owner_id;
    }
    if (!payer_type) return null;
    return {
      credit_limit: contract.payment_terms.credit_limit,
      currency: contract.payment_terms.currency,
      issuer_type: 'supplier',
      issuer_id: contract.supplier_company_id,
      payer_type, payer_id
    };
  }

  if (seller_type === 'brand' && seller_entity_id && buyerEntity.type === 'restaurant') {
    const Restaurant = require('../models/Restaurant');
    const r = await Restaurant.findByPk(buyerEntity.id, {
      attributes: ['id', 'brand_id', 'brand_billing_terms']
    });
    if (!r || r.brand_id !== parseInt(seller_entity_id, 10)) return null;
    if (!r.brand_billing_terms) return null;
    return {
      credit_limit: r.brand_billing_terms.credit_limit,
      currency: r.brand_billing_terms.currency,
      issuer_type: 'brand',
      issuer_id: r.brand_id,
      payer_type: 'restaurant',
      payer_id: r.id
    };
  }

  if (seller_type === 'foodcourt' && seller_entity_id && buyerEntity.type === 'restaurant') {
    const Restaurant = require('../models/Restaurant');
    const r = await Restaurant.findByPk(buyerEntity.id, {
      attributes: ['id', 'foodcourt_id', 'foodcourt_billing_terms']
    });
    if (!r || r.foodcourt_id !== parseInt(seller_entity_id, 10)) return null;
    if (!r.foodcourt_billing_terms) return null;
    return {
      credit_limit: r.foodcourt_billing_terms.credit_limit,
      currency: r.foodcourt_billing_terms.currency,
      issuer_type: 'foodcourt',
      issuer_id: r.foodcourt_id,
      payer_type: 'restaurant',
      payer_id: r.id
    };
  }

  return null;
}

/**
 * Enforce credit limit on PO create.
 * Returns { ok: true } when no limit is configured or under limit.
 * Returns { ok: false, message, hint, outstanding, credit_limit } when blocked.
 */
async function checkCreditLimit({ buyerEntity, seller_type, seller_entity_id, contract_id, newOrderTotal, currency }) {
  const terms = await resolveCreditTermsForPair({ buyerEntity, seller_type, seller_entity_id, contract_id });
  if (!terms) return { ok: true };
  const limit = parseFloat(terms.credit_limit);
  if (!Number.isFinite(limit) || limit <= 0) return { ok: true };

  // Sum outstanding (unpaid / overdue / payment_submitted) trade+SOA invoices for this pair.
  // SOA child invoices have parent_soa_invoice_id set — count only the SOA parent or
  // standalone trade invoices, not both, to avoid double-counting.
  const Invoice = require('../models/Invoice');
  const { Op } = require('sequelize');
  const invoices = await Invoice.findAll({
    where: {
      invoice_category: { [Op.in]: ['trade', 'soa'] },
      issuer_type: terms.issuer_type,
      issuer_id: terms.issuer_id,
      payer_type: terms.payer_type,
      payer_id: terms.payer_id,
      status: { [Op.in]: ['pending_payment', 'overdue', 'payment_submitted'] }
    },
    attributes: ['id', 'total_amount', 'paid_amount', 'invoice_category', 'parent_soa_invoice_id']
  });

  let outstanding = 0;
  for (const inv of invoices) {
    // Skip child trade invoices already bundled into a SOA parent (avoid double count)
    if (inv.invoice_category === 'trade' && inv.parent_soa_invoice_id) continue;
    const total = parseFloat(inv.total_amount) || 0;
    const paid = parseFloat(inv.paid_amount) || 0;
    outstanding += Math.max(0, total - paid);
  }
  outstanding = Math.round(outstanding * 100) / 100;

  const projected = outstanding + (parseFloat(newOrderTotal) || 0);
  if (projected <= limit) return { ok: true };

  const cur = currency || terms.currency || 'MYR';
  const fmt = (n) => `${currencySymbol(cur)} ${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    ok: false,
    outstanding,
    credit_limit: limit,
    currency: cur,
    message: `Credit limit exceeded: outstanding ${fmt(outstanding)} + this order ${fmt(newOrderTotal)} = ${fmt(projected)} > limit ${fmt(limit)}.`,
    hint: outstanding > 0
      ? 'Pay outstanding trade invoices first, then place this order again.'
      : 'Reduce the order total or ask the seller to raise the credit limit.'
  };
}

// enforceMinOrder: 구매자 경로(POST·bulk)는 최소주문을 강제한다. 판매자 대리주문(seller-orders POST /)은
//   같은 core 를 쓰지만 판매자가 규칙의 주인이라 끈다(2026-10-05 Fable 설계 §4-A · utils/poMinOrder.js).
// deliveryFeeWaived: 판매자 «이 주문은 배송비 없이» — payload 가 아니라 별도 인자다(2026-11-20 Fable 설계 D4).
//   구매자 라우트가 req.body 를 payload 로 넘겨도 면제를 주입할 수 없게 한다. 판매자 라우트만 넘긴다.
async function createPurchaseOrderCore({ buyerEntity, userId, payload, transaction, poNumberOffset = 0, mergeDraft = false, enforceMinOrder = true, deliveryFeeWaived = false }) {
  const { seller_type, seller_entity_id, items, expected_delivery_date, delivery_address, notes } = payload || {};
  // 수령 방식 — 'pickup' 만 인정, 그 밖·없음은 'delivery'. POS 카탈로그(system_admin)는 판매자가 없어 항상 delivery.
  const deliveryMethodGiven = payload && (payload.delivery_method === 'pickup' || payload.delivery_method === 'delivery');
  const deliveryMethod = seller_type !== 'system_admin' && payload && payload.delivery_method === 'pickup' ? 'pickup' : 'delivery';
  const feeWaived = deliveryFeeWaived === true;

  // Buyer 엔티티 default 배송지 결정 — payload 미지정 시
  let resolvedDeliveryAddress = delivery_address;
  if (!resolvedDeliveryAddress && buyerEntity) {
    if (buyerEntity.type === 'restaurant') {
      const Restaurant = require('../models/Restaurant');
      const r = await Restaurant.findByPk(buyerEntity.id, { attributes: ['address', 'delivery_address'] });
      if (r) resolvedDeliveryAddress = r.delivery_address || r.address || null;
    } else if (buyerEntity.type === 'brand') {
      const Brand = require('../models/Brand');
      const b = await Brand.findByPk(buyerEntity.id, { attributes: ['address'] }).catch(() => null);
      if (b) resolvedDeliveryAddress = b.address || null;
    } else if (buyerEntity.type === 'foodcourt') {
      const Foodcourt = require('../models/Foodcourt');
      const f = await Foodcourt.findByPk(buyerEntity.id, { attributes: ['address'] }).catch(() => null);
      if (f) resolvedDeliveryAddress = f.address || null;
    }
  }

  if (!VALID_SELLER_TYPES.includes(seller_type)) {
    return { ok: false, status: 400, body: { success: false, message: 'Invalid seller_type' } };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, status: 400, body: { success: false, message: 'At least one item is required' } };
  }

  // 발주 전용(무료) 매장은 **법인 정보가 있어야 발주를 보낸다** (2026-09-12 · docs/BUYER_FREE_TIER_DESIGN.md §2-4).
  //   발주서·청구서가 상대에게 나가는 순간이라 상호·사업자번호 없이 보내면 받는 쪽이 처리할 수 없다.
  //   ⚠ **무료 등급에만** 적용한다 — 기존 유료 매장의 발주를 새로 막으면 운영 회귀다(Irene 「불편함 없게」).
  //   화면도 같은 검사를 하지만(§5-7 «필수 = 서버가 막는 것»), 서버가 단일 기준이다.
  if (buyerEntity && buyerEntity.type === 'restaurant') {
    const Restaurant = require('../models/Restaurant');
    const r = await Restaurant.findByPk(buyerEntity.id, {
      attributes: ['plan_type', 'is_demo', 'legal_name', 'name', 'business_registration', 'address', 'phone']
    });
    const isFreeOrdering = r && !r.is_demo && String(r.plan_type || '').toLowerCase().includes('ordering');
    if (isFreeOrdering) {
      const missing = [];
      if (!r.legal_name && !r.name) missing.push('legal_name');
      if (!r.business_registration) missing.push('business_registration');
      if (!r.address) missing.push('address');
      if (!r.phone) missing.push('phone');
      if (missing.length) {
        return {
          ok: false,
          status: 400,
          body: {
            success: false,
            code: 'BUYER_PROFILE_INCOMPLETE',
            message: 'Add your business details before sending an order.',
            missing
          }
        };
      }
    }
  }

  const relation = await verifySellerRelation(seller_type, seller_entity_id, buyerEntity, userId);
  if (!relation.allowed) {
    return {
      ok: false, status: 400,
      body: { success: false, code: 'NO_ACTIVE_CONTRACT', message: 'No active relation with this seller', reason: relation.reason }
    };
  }
  const contractId = relation.contractId;

  // 본사 재고아이템·프로덕트는 «브랜드 소유자» 명의다 — 발주를 만든 사람 id 하나로만 보면 브랜드 매니저가 전부 막힌다
  //   (2026-12-30 운영: 매니저 계정 «Stock item 181 not accessible to this buyer»). 만든 사람 ∪ 이 구매 브랜드의 소유자.
  //   구매 브랜드는 buyerScope 가 이미 권한을 확인했다. 소유자가 다른 물건은 그대로 막힌다.
  const stockOwnerIds = new Set([Number(userId)]);
  if (buyerEntity && buyerEntity.type === 'brand') {
    const buyerBrand = await require('../models/Brand').findByPk(buyerEntity.id, { attributes: ['owner_id'], transaction });
    if (buyerBrand && buyerBrand.owner_id != null) stockOwnerIds.add(Number(buyerBrand.owner_id));
  }

  // 고른 옵션(공급업체 상품) — 연결 하나와 option_ids 로 스냅샷·조정액을 서버가 낸다(utils/poLineOptions.js).
  //   옵션이 있는 줄은 화면의 unit_price 를 보지 않는다 — 단가 = 연결 단가 + DB 조정액.
  const lineOptionsFor = async (raw, mappingRow) => {
    try {
      return { ok: true, ...(await resolveLineOptions({ mapping: mappingRow, optionIds: raw.option_ids, transaction })) };
    } catch (e) {
      if (e instanceof LineOptionError) return { ok: false, status: 400, body: lineOptionErrorBody(e) };
      throw e;
    }
  };

  const validatedItems = [];
  for (const raw of items) {
    const badLine = poLineError(raw);   // 음수 단가·터무니없는 수량 (2026-12-29 M3)
    if (badLine) return { ok: false, status: 400, body: { success: false, message: badLine } };
    // 2026-09-01: 레시피 없는 프로덕트 = 재고아이템 자체(수량이 프로덕트에 산다).
    // 그전에는 발주 라인이 재료만 가리킬 수 있어 **사온 물건이 프로덕트로 들어올 길이 없었다**
    // → 같은 물건이 프로덕트와 따로 만든 재고아이템으로 갈라졌다(GIT 포장재).
    if (raw.product_id || raw.brand_product_id) {
      const isBrandSide = !!raw.brand_product_id;
      // 2026-12-15 Irene·Fable(.claude/fable-design-20261215-ra-menu-not-stock.md): 매장 메뉴는 발주 대상이 아니다.
      //   그대로 파는 물건은 재고아이템을 사고 메뉴가 그것을 가리킨다(TRADE_STRUCTURE §2-1). 브랜드 쪽은 그대로.
      if (!isBrandSide) {
        return {
          ok: false, status: 400,
          body: { success: false, code: 'MENU_NOT_STOCK_ITEM', message: 'Menu items cannot be ordered — order the stock item the menu uses instead' }
        };
      }
      const targetKey = isBrandSide ? 'brand_product_id' : 'product_id';
      const pid = parseInt(raw[targetKey], 10);
      const qtyP = parseFloat(raw.quantity_ordered);
      if (!Number.isFinite(pid) || !(qtyP > 0)) {
        return { ok: false, status: 400, body: { success: false, message: `Each item requires ${targetKey} and quantity_ordered > 0` } };
      }
      const Model = require(isBrandSide ? '../models/BrandProduct' : '../models/Product');
      const prod = await Model.findByPk(pid, { transaction });
      if (!prod) {
        return { ok: false, status: 400, body: { success: false, message: `Product ${pid} not found` } };
      }
      // 소유권 — 프로덕트는 매장(RA) 또는 BG 오너 소유다. 남의 프로덕트로 입고가 흘러가면 안 된다.
      const owned = isBrandSide
        ? (prod.owner_user_id != null && stockOwnerIds.has(Number(prod.owner_user_id)))
        : (buyerEntity && buyerEntity.type === 'restaurant' && parseInt(prod.restaurant_id, 10) === buyerEntity.id);
      if (!owned) {
        return { ok: false, status: 400, body: { success: false, message: `Product ${pid} not accessible to this buyer` } };
      }
      // 레시피가 있으면 재고는 재료에서 빠진다 — 그런 프로덕트를 재고아이템처럼 사면 이중 계상이 된다.
      // 재고아이템 다이렉트도 같다(docs/TRADE_STRUCTURE.md §2-1): 프로덕트가 재고아이템 하나를
      // 그대로 가리키면 재고는 **그 재고아이템에** 쌓여야 한다. 프로덕트를 사면 같은 물건을 두 곳에 넣는다.
      const hasDirectStock = isBrandSide ? prod.product_ingredient_id != null : prod.ingredient_id != null;
      const hasRecipe = prod.product_recipe_id != null || (!isBrandSide && prod.recipe_id != null);
      if (hasRecipe || hasDirectStock || prod.is_set_menu) {
        return {
          ok: false, status: 400,
          body: { success: false, code: 'PRODUCT_HAS_RECIPE', message: `Product ${pid} has a recipe or a linked stock item (or is a set) — order the stock item instead` }
        };
      }
      let convP = 1, priceP = 0, mappingP = raw.ingredient_seller_product_id || null, mappingRowP = null;
      if (seller_type !== 'system_admin') {
        const mw = { [targetKey]: pid, seller_type, seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null, is_active: true };
        if (raw.ingredient_seller_product_id) mw.id = raw.ingredient_seller_product_id;
        const mapping = await IngredientSellerProduct.findOne({ where: mw, transaction });
        if (!mapping) {
          return { ok: false, status: 400, body: { success: false, code: 'MAPPING_REQUIRED', message: `Product ${pid} is not mapped to this seller` } };
        }
        mappingP = mapping.id; convP = parseFloat(mapping.unit_conversion) || 1; priceP = parseFloat(mapping.unit_price) || 0;
        mappingRowP = mapping;
      }
      const optP = await lineOptionsFor(raw, mappingRowP);
      if (!optP.ok) return optP;
      const fConvP = raw.unit_conversion != null ? (parseFloat(raw.unit_conversion) || 1) : convP;
      const fPriceP = optP.options
        ? Math.round((priceP + optP.adjustment) * 100) / 100
        : (raw.unit_price != null ? (parseFloat(raw.unit_price) || 0) : priceP);
      validatedItems.push({
        ...stockTargetAttrs(targetKey, pid),
        ingredient_seller_product_id: mappingP,
        quantity_ordered: qtyP,
        quantity_received: 0,
        unit: prod.stock_unit || prod.unit || raw.unit || null,   // 공급업체 기준
        unit_price: fPriceP,
        unit_conversion: fConvP,
        line_total: Math.round((qtyP * fPriceP) * 100) / 100,
        options: optP.options,
        notes: raw.notes ? sanitizeString(String(raw.notes)).slice(0, 255) : null,
        description: descriptionWithOptions(prod.name, optP.options)
      });
      continue;
    }

    // BG 재고아이템(ProductIngredient) 라인 — RA ingredient_id 경로와 분리
    if (raw.product_ingredient_id) {
      const piId = parseInt(raw.product_ingredient_id, 10);
      const qtyB = parseFloat(raw.quantity_ordered);
      if (!Number.isFinite(piId) || !(qtyB > 0)) {
        return { ok: false, status: 400, body: { success: false, message: 'Each item requires product_ingredient_id and quantity_ordered > 0' } };
      }
      const ProductIngredient = require('../models/ProductIngredient');
      const pIng = await ProductIngredient.findByPk(piId, { transaction });
      // 소유권: 만든 사람 또는 구매 브랜드의 소유자(위 stockOwnerIds). 공용 모델이라 유저 단위.
      if (!pIng || (pIng.owner_user_id != null && !stockOwnerIds.has(Number(pIng.owner_user_id)))) {
        return { ok: false, status: 400, body: { success: false, message: `Stock item ${piId} not accessible to this buyer` } };
      }
      let convB = 1, priceB = 0, mappingB = raw.ingredient_seller_product_id || null, mappingRowB = null;
      if (seller_type !== 'system_admin') {
        const mw = { product_ingredient_id: piId, seller_type, seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null, is_active: true };
        if (raw.ingredient_seller_product_id) mw.id = raw.ingredient_seller_product_id;
        const mapping = await IngredientSellerProduct.findOne({ where: mw, transaction });
        if (!mapping) {
          return { ok: false, status: 400, body: { success: false, code: 'MAPPING_REQUIRED', message: `Stock item ${piId} is not mapped to this seller` } };
        }
        mappingB = mapping.id; convB = parseFloat(mapping.unit_conversion) || 1; priceB = parseFloat(mapping.unit_price) || 0;
        mappingRowB = mapping;
      }
      const optB = await lineOptionsFor(raw, mappingRowB);
      if (!optB.ok) return optB;
      const fConv = raw.unit_conversion != null ? (parseFloat(raw.unit_conversion) || 1) : convB;
      const fPrice = optB.options
        ? Math.round((priceB + optB.adjustment) * 100) / 100
        : (raw.unit_price != null ? (parseFloat(raw.unit_price) || 0) : priceB);
      validatedItems.push({
        ...stockTargetAttrs('product_ingredient_id', piId),
        ingredient_seller_product_id: mappingB,
        quantity_ordered: qtyB,
        quantity_received: 0,
        ...(await orderLineUnitFields(mappingRowB, pIng, raw, transaction)),   // 공급업체 기준 — 포장단위 + 용량 스냅샷
        unit_price: fPrice,
        unit_conversion: fConv,
        line_total: Math.round((qtyB * fPrice) * 100) / 100,
        options: optB.options,
        notes: raw.notes ? sanitizeString(String(raw.notes)).slice(0, 255) : null,
        description: descriptionWithOptions(pIng.name, optB.options)
      });
      continue;
    }

    const ingredientId = parseInt(raw.ingredient_id, 10);
    const qty = parseFloat(raw.quantity_ordered);
    if (!Number.isFinite(ingredientId) || !(qty > 0)) {
      return { ok: false, status: 400, body: { success: false, message: 'Each item requires ingredient_id and quantity_ordered > 0' } };
    }
    const ing = await ingredientBelongsToBuyer(ingredientId, buyerEntity);
    if (!ing) {
      return { ok: false, status: 400, body: { success: false, message: `Ingredient ${ingredientId} not accessible to this buyer` } };
    }

    let convFallback = 1;
    let priceFallback = 0;
    let resolvedMappingId = raw.ingredient_seller_product_id || null;
    let mappingRow = null;

    if (seller_type !== 'system_admin') {
      const mappingWhere = {
        ingredient_id: ingredientId,
        seller_type,
        seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null,
        is_active: true
      };
      if (raw.ingredient_seller_product_id) mappingWhere.id = raw.ingredient_seller_product_id;
      // 돈 경로 — 형제 매장이 붙인 연결의 단가·환산으로 발주가 만들어지면 안 된다(2026-10-04)
      const mapping = await IngredientSellerProduct.findOne({
        where: { [Op.and]: [mappingWhere, sellerLinkVisibleWhere(ing, buyerEntity)] }, transaction
      });
      if (!mapping) {
        return { ok: false, status: 400, body: { success: false, code: 'MAPPING_REQUIRED', message: `Ingredient ${ingredientId} is not mapped to this seller` } };
      }
      resolvedMappingId = mapping.id;
      mappingRow = mapping;
      convFallback = parseFloat(mapping.unit_conversion) || 1;
      priceFallback = parseFloat(mapping.unit_price) || 0;
    } else if (raw.ingredient_seller_product_id) {
      const sellerSrc = await IngredientSellerProduct.findByPk(raw.ingredient_seller_product_id, { transaction });
      if (sellerSrc && sellerSrc.ingredient_id === ingredientId && sellerLinkVisible(sellerSrc, ing, buyerEntity)) {
        mappingRow = sellerSrc;
        convFallback = parseFloat(sellerSrc.unit_conversion) || 1;
        priceFallback = parseFloat(sellerSrc.unit_price) || 0;
      }
    }

    const optI = await lineOptionsFor(raw, mappingRow);
    if (!optI.ok) return optI;
    const finalConv = raw.unit_conversion != null ? (parseFloat(raw.unit_conversion) || 1) : convFallback;
    const finalPrice = optI.options
      ? Math.round((priceFallback + optI.adjustment) * 100) / 100
      : (raw.unit_price != null ? (parseFloat(raw.unit_price) || 0) : priceFallback);
    validatedItems.push({
      ...stockTargetAttrs('ingredient_id', ingredientId),
      ingredient_seller_product_id: resolvedMappingId,
      quantity_ordered: qty,
      quantity_received: 0,
      ...(await orderLineUnitFields(mappingRow, ing, raw, transaction)),   // 공급업체 기준 — 포장단위 + 용량 스냅샷
      unit_price: finalPrice,
      unit_conversion: finalConv,
      line_total: Math.round((qty * finalPrice) * 100) / 100,
      options: optI.options,
      notes: raw.notes ? sanitizeString(String(raw.notes)).slice(0, 255) : null,
      description: descriptionWithOptions(ing.name, optI.options)
    });
  }

  // ─────────────────────────────────────────────────────────────────
  // Currency 검증 — 구매자 통화 기준. 미설정 또는 공급업체와 불일치 시 차단.
  // ─────────────────────────────────────────────────────────────────
  let buyerCurrency = null;
  if (buyerEntity.type === 'restaurant') {
    const Restaurant = require('../models/Restaurant');
    const r = await Restaurant.findByPk(buyerEntity.id, { attributes: ['currency'] });
    buyerCurrency = r?.currency || null;
  } else if (buyerEntity.type === 'brand') {
    const Brand = require('../models/Brand');
    const b = await Brand.findByPk(buyerEntity.id, { attributes: ['currency'] }).catch(() => null);
    buyerCurrency = b?.currency || null;
  } else if (buyerEntity.type === 'foodcourt') {
    const Foodcourt = require('../models/Foodcourt');
    const f = await Foodcourt.findByPk(buyerEntity.id, { attributes: ['currency'] }).catch(() => null);
    buyerCurrency = f?.currency || null;
  }
  if (!buyerCurrency) {
    return {
      ok: false, status: 400,
      body: {
        success: false,
        code: 'NO_BUYER_CURRENCY',
        message: 'Buyer currency is not set. Please configure currency in payment settings.',
        settingsUrl: '/pos/settings'
      }
    };
  }

  // Seller currency 비교 (supplier / brand / foodcourt)
  let sellerCurrency = null;
  if (seller_type === 'supplier' && seller_entity_id) {
    const SupplierCompany = require('../models/SupplierCompany');
    const s = await SupplierCompany.findByPk(parseInt(seller_entity_id, 10), { attributes: ['currency'] });
    sellerCurrency = s?.currency || null;
  } else if (seller_type === 'brand' && seller_entity_id) {
    const Brand = require('../models/Brand');
    const b = await Brand.findByPk(parseInt(seller_entity_id, 10), { attributes: ['currency'] }).catch(() => null);
    sellerCurrency = b?.currency || null;
  } else if (seller_type === 'foodcourt' && seller_entity_id) {
    const Foodcourt = require('../models/Foodcourt');
    const f = await Foodcourt.findByPk(parseInt(seller_entity_id, 10), { attributes: ['currency'] }).catch(() => null);
    sellerCurrency = f?.currency || null;
  }
  // Compare by ISO code so a display symbol matches its code (RM == MYR). Without
  // normalization a restaurant saved as "RM" and a brand saved as "MYR" — the same
  // currency — were wrongly blocked (with MIN Cafe production report 2026-06-18).
  if (sellerCurrency && !sameCurrency(sellerCurrency, buyerCurrency)) {
    return {
      ok: false, status: 400,
      body: {
        success: false,
        code: 'CURRENCY_MISMATCH',
        message: `Currency mismatch: buyer uses ${normalizeCurrencyCode(buyerCurrency)}, seller uses ${normalizeCurrencyCode(sellerCurrency)}. Align currencies in payment settings or supplier contract before ordering.`,
        buyerCurrency: normalizeCurrencyCode(buyerCurrency),
        sellerCurrency: normalizeCurrencyCode(sellerCurrency),
        settingsUrl: '/pos/settings'
      }
    };
  }

  const totals = await computeTotalsWithDelivery(
    validatedItems,
    { seller_type, seller_entity_id },
    // 배송 지역 (2026-10-07 Fable) — 구매자 주소의 주(州)로 판매자 지역을 고른다
    { orderCurrency: buyerCurrency, buyer: buyerEntity ? { entity_type: buyerEntity.type, entity_id: buyerEntity.id } : null,
      delivery_method: deliveryMethod, delivery_fee_waived: feeWaived }
  );

  // ─────────────────────────────────────────────────────────────────
  // Credit limit 검증 — 미수금 누적 + 신규 PO 총액이 한도 초과면 차단.
  // 한도 미설정(null/0)이면 통과. supplier/brand/foodcourt seller 3종 지원.
  // ─────────────────────────────────────────────────────────────────
  const creditCheck = await checkCreditLimit({
    buyerEntity,
    seller_type,
    seller_entity_id,
    contract_id: contractId,
    newOrderTotal: totals.total_amount,
    currency: buyerCurrency
  });
  if (!creditCheck.ok) {
    return {
      ok: false, status: 400,
      body: {
        success: false,
        code: 'CREDIT_LIMIT_EXCEEDED',
        message: creditCheck.message,
        hint: creditCheck.hint,
        outstanding: creditCheck.outstanding,
        credit_limit: creditCheck.credit_limit,
        currency: creditCheck.currency
      }
    };
  }

  // 2026-06-22 (Irene): 같은 공급업체끼리 합치기. 카트(bulk) 제출 시 동일 buyer+seller 의 draft PO 가
  // 이미 staging 에 있으면 새 PO 를 또 만들지 않고 그 draft 에 품목을 합치고 총액을 누적한다.
  // (이전엔 제출할 때마다 같은 공급업체라도 PO 가 따로따로 쌓였음.) draft 만 대상 — 제출된 PO 는 별개.
  if (mergeDraft) {
    const existing = await PurchaseOrder.findOne({
      where: {
        entity_type: buyerEntity.type,
        entity_id: buyerEntity.id,
        seller_type,
        seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null,
        status: 'draft'
      },
      order: [['created_at', 'ASC']],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (existing) {
      // 2026-08-28 (Irene): 같은 품목을 다시 담으면 **줄이 하나 더 생겼다**.
      //   실제 사고: 어제 담은 draft 에 오늘 같은 품목을 담아 Glass Noddle 이 2줄로 제출됐다
      //   ("내가 주문을 이렇게 지금 다 안넣었는데 왜 글라스누들이 들어있어?").
      //   같은 (재고, 판매자상품) 라인이 이미 있으면 **수량을 합친다**. 줄은 늘리지 않는다.
      const prevItems = await PurchaseOrderItem.findAll({
        where: { purchase_order_id: existing.id }, transaction, lock: transaction.LOCK.UPDATE
      });
      // 고른 옵션이 다르면 다른 줄이다(Whole 과 Sliced 를 합치지 않는다 · utils/poLineOptions.js)
      const keyOf = (it) => [
        it.ingredient_id ?? 'n', it.product_ingredient_id ?? 'n', it.ingredient_seller_product_id ?? 'n', optionsKey(it.options)
      ].join('|');
      const prevByKey = new Map(prevItems.map(it => [keyOf(it), it]));

      const itemsToCreate = [];
      const touched = [];   // 이번에 담은 줄(합친 뒤 수량) — 최소주문은 이 줄들만 본다
      for (const it of validatedItems) {
        const hit = prevByKey.get(keyOf(it));
        if (hit) {
          const qty = Math.round(((parseFloat(hit.quantity_ordered) || 0) + (parseFloat(it.quantity_ordered) || 0)) * 100) / 100;
          const unit = parseFloat(it.unit_price) || parseFloat(hit.unit_price) || 0;
          await hit.update({
            quantity_ordered: qty,
            unit_price: unit,
            line_total: Math.round(qty * unit * 100) / 100
          }, { transaction });
          touched.push({ ...it, quantity_ordered: qty });
        } else {
          itemsToCreate.push({ ...it, purchase_order_id: existing.id });
          touched.push(it);
        }
      }
      // 최소주문 — 합친 수량으로 판정(어제 10 + 오늘 12 = 22 면 통과). 실패 시 호출부가 트랜잭션을 되돌린다.
      // 판매 중지 상품 — 구매자 경로만(enforceMinOrder 와 같은 갈래 · utils/poSellerProductActive.js)
      if (enforceMinOrder) {
        try { await assertLinesMeetMinOrder(touched, { transaction }); await assertLinesSellerProductActive(touched, { transaction, buyer: buyerEntity }); }
        catch (e) {
          if (e instanceof MinOrderError) return { ok: false, status: 400, body: minOrderErrorBody(e) };
          if (e instanceof InactiveSellerProductError) return { ok: false, status: 400, body: inactiveSellerProductErrorBody(e) };
          throw e;
        }
      }
      if (itemsToCreate.length) await PurchaseOrderItem.bulkCreate(itemsToCreate, { transaction });

      // 합산이 생겼으므로 총액은 누적이 아니라 **라인에서 다시 계산**한다(중복 가산 방지)
      // 수령 방식을 이번에 명시했으면 나중 선택이 이긴다(2026-11-20 Fable 설계 §3-2) — 없으면 기존 초안 값 유지.
      const mergedMethod = deliveryMethodGiven ? deliveryMethod : (existing.delivery_method || 'delivery');
      const freshItems = await PurchaseOrderItem.findAll({ where: { purchase_order_id: existing.id }, transaction });
      const recomputed = await computeTotalsWithDelivery(
        freshItems.map(x => ({ quantity_ordered: x.quantity_ordered, unit_price: x.unit_price })),
        existing,
        { orderCurrency: existing.currency, delivery_method: mergedMethod }
      );
      await existing.update({
        delivery_method: mergedMethod,
        subtotal: recomputed.subtotal,
        tax_amount: recomputed.tax_amount,
        delivery_fee: recomputed.delivery_fee,
        delivery_fee_basis: recomputed.delivery_fee_basis,
        total_amount: recomputed.total_amount,
        // 배송지/예정일/메모는 기존 draft 유지(있으면), 없으면 새 값 채움
        expected_delivery_date: existing.expected_delivery_date || expected_delivery_date || null,
        delivery_address: existing.delivery_address || (resolvedDeliveryAddress ? sanitizeString(String(resolvedDeliveryAddress)) : null)
      }, { transaction });
      return { ok: true, po: existing, merged: true };
    }
  }

  // 최소주문 — 판매자 상품 현재 MOQ 미달이면 400 (구매자 경로만 · utils/poMinOrder.js)
  // 판매 중지 상품 — 판매자가 끈 상품은 담을 수 없다(구매자 경로만 · utils/poSellerProductActive.js)
  if (enforceMinOrder) {
    try { await assertLinesMeetMinOrder(validatedItems, { transaction }); await assertLinesSellerProductActive(validatedItems, { transaction, buyer: buyerEntity }); }
    catch (e) {
      if (e instanceof MinOrderError) return { ok: false, status: 400, body: minOrderErrorBody(e) };
      if (e instanceof InactiveSellerProductError) return { ok: false, status: 400, body: inactiveSellerProductErrorBody(e) };
      throw e;
    }
  }

  const poNumber = await generatePoNumber(buyerEntity, poNumberOffset);

  const po = await PurchaseOrder.create({
    po_number: poNumber,
    entity_type: buyerEntity.type,
    entity_id: buyerEntity.id,
    seller_type,
    seller_entity_id: seller_entity_id ? parseInt(seller_entity_id, 10) : null,
    contract_id: contractId,
    status: 'draft',
    subtotal: totals.subtotal,
    tax_amount: totals.tax_amount,
    delivery_fee: totals.delivery_fee,
    delivery_fee_basis: totals.delivery_fee_basis,
    delivery_method: deliveryMethod,
    delivery_fee_waived: feeWaived,
    total_amount: totals.total_amount,
    currency: buyerCurrency,
    expected_delivery_date: expected_delivery_date || null,
    delivery_address: resolvedDeliveryAddress ? sanitizeString(String(resolvedDeliveryAddress)) : null,
    notes: notes ? sanitizeString(String(notes)) : null,
    created_by_user_id: userId
  }, { transaction });

  const itemsToCreate = validatedItems.map(it => ({ ...it, purchase_order_id: po.id }));
  await PurchaseOrderItem.bulkCreate(itemsToCreate, { transaction });

  return { ok: true, po };
}

// ============================================
// 3. POST /api/purchase-orders
// ============================================
router.post('/purchase-orders', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    if (!buyerScopeRequired(req, res)) { await t.rollback(); return; }

    const result = await createPurchaseOrderCore({
      buyerEntity: req.buyerEntity, userId: req.user.id, payload: req.body, transaction: t
    });
    if (!result.ok) {
      await t.rollback();
      return res.status(result.status).json(result.body);
    }

    await t.commit();

    const created = await PurchaseOrder.findByPk(result.po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }]
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/purchase-orders error:', err);
    res.status(500).json({ success: false, message: 'Failed to create purchase order' });
  }
});

// ============================================
// 3b. POST /api/purchase-orders/bulk (Sprint 5 — multi-seller cart)
//   body: { groups: [{ seller_type, seller_entity_id, items, ... }, ...], auto_submit?: boolean }
// ============================================
router.post('/purchase-orders/bulk', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    if (!buyerScopeRequired(req, res)) { await t.rollback(); return; }
    const groups = Array.isArray(req.body?.groups) ? req.body.groups : null;
    if (!groups || groups.length === 0) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'groups[] is required' });
    }
    if (groups.length > 20) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'Too many groups (max 20)' });
    }

    const created = [];
    const mergedIds = new Set();
    // 출처 꼬리표 — 'stock' 만 인정(그 밖은 무시). 재고 화면은 auto_submit 을 보내지 않는다(초안에만 담김).
    const stockSource = req.body?.source === 'stock';
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const result = await createPurchaseOrderCore({
        buyerEntity: req.buyerEntity, userId: req.user.id, payload: g, transaction: t, poNumberOffset: i, mergeDraft: true
      });
      if (!result.ok) {
        await t.rollback();
        return res.status(result.status).json({ ...result.body, group_index: i });
      }
      created.push(result.po);
      if (result.merged) mergedIds.add(result.po.id);   // 같은 판매자 초안에 합쳐짐 — 화면이 알려 준다(2026-11-03 §5-3)
      // 재고 화면에서 담았다는 기록 — 새 칸 없이 tracking_info.events 한 건(2026-11-10 Fable 설계
      //   .claude/fable-design-20261110-stock-order-to-staging.md §1-2). 줄이 카트 줄과 합쳐져도 «그때 재고에서 n 담음» 은 참이다.
      if (stockSource) {
        const poRow = await PurchaseOrder.findByPk(result.po.id, { transaction: t, lock: t.LOCK.UPDATE });
        const poLines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: poRow.id }, transaction: t });
        const keyOf = (x) => [x.ingredient_id ?? 'n', x.product_ingredient_id ?? 'n', x.ingredient_seller_product_id ?? 'n'].join('|');
        const byKey = new Map(poLines.map(l => [keyOf(l), l]));
        const lines = (Array.isArray(g.items) ? g.items : []).map(it => {
          const k = keyOf({
            ingredient_id: it.ingredient_id != null ? Number(it.ingredient_id) : null,
            product_ingredient_id: it.product_ingredient_id != null ? Number(it.product_ingredient_id) : null,
            ingredient_seller_product_id: it.ingredient_seller_product_id != null ? Number(it.ingredient_seller_product_id) : null
          });
          const hit = byKey.get(k);
          return {
            ingredient_id: it.ingredient_id != null ? Number(it.ingredient_id) : null,
            product_ingredient_id: it.product_ingredient_id != null ? Number(it.product_ingredient_id) : null,
            ingredient_seller_product_id: it.ingredient_seller_product_id != null ? Number(it.ingredient_seller_product_id) : null,
            name: hit?.description || null,
            qty: Number(it.quantity_ordered) || 0,
            unit: hit?.unit || null
          };
        });
        const tracking = appendTrackingEvent(poRow, 'draft', `Added from Stock: ${lines.length} item(s)`, null, {
          source: 'stock', buyer_only: true,
          by_user_id: req.user?.id || null, by_name: req.user?.full_name || req.user?.name || null,
          lines
        });
        await poRow.update({ tracking_info: tracking }, { transaction: t });
      }
    }

    await t.commit();

    // Optional auto-submit (Sprint 5: triggered by Inventory bulk-order UX)
    const autoSubmit = !!req.body?.auto_submit;
    const orders = [];
    for (const po of created) {
      if (autoSubmit) {
        try {
          const fresh = await PurchaseOrder.findByPk(po.id);
          if (fresh && fresh.status === 'draft') {
            // 일괄발주(재고관리 Bulk Order)도 **발주가 나가는 경로**다 → 오너 승인 게이트 필수.
            // 예전엔 여기서 submitted 직행이라 승인 ON 이어도 그냥 나갔다 (Fable 2026-07-13).
            // 합쳐진 옛 초안 줄에 판매 중지 상품이 있으면 보내지 않고 초안으로 남긴다(아래 catch).
            const freshItems = await PurchaseOrderItem.findAll({ where: { purchase_order_id: fresh.id } });
            await assertLinesSellerProductActive(freshItems, { buyer: { type: fresh.entity_type, id: fresh.entity_id } });
            // 브랜드 재고 «막기» 설정 — 걸리면 아래 catch 가 초안으로 남긴다(2026-11-03 phase2 §4-3)
            await require('../utils/sellerStockPool').assertLinesWithinBrandStock(freshItems);
            const needsApproval = await applySubmitGate(fresh, null, appendTrackingEvent, req.user);
            if (needsApproval) {
              emitPoEvent(req, fresh, 'seller-order-updated');
              setImmediate(() => fireOwnerApprovalPendingNotification(fresh));
            } else {
              emitPoEvent(req, fresh, 'seller-order-created');
              setImmediate(() => fireSellerSubmittedNotification(fresh));
              setImmediate(() => fireBuyerConfirmNotification(fresh));
            }
          }
        } catch (e) {
          console.error('[bulk] auto-submit error po=' + po.id, e.message);
        }
      }
      const full = await PurchaseOrder.findByPk(po.id, { include: [{ model: PurchaseOrderItem, as: 'items' }] });
      orders.push(full ? { ...full.toJSON(), merged: mergedIds.has(po.id) } : full);
    }

    res.status(201).json({ success: true, data: { orders } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/purchase-orders/bulk error:', err);
    res.status(500).json({ success: false, message: 'Failed to create bulk purchase orders' });
  }
});

// ============================================
// 4. PUT /api/purchase-orders/:id (draft only)
// ============================================
router.put('/purchase-orders/:id', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }

    const po = await PurchaseOrder.findByPk(id, { transaction: t });
    if (!po) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    if (!checkPOOwnership(po, req)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    // Sprint 6: allow editing draft AND submitted (before seller confirm).
    if (!['draft', 'submitted'].includes(po.status)) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'Only draft or submitted orders can be edited' });
    }

    const { items, expected_delivery_date, delivery_address, notes } = req.body;
    const updates = {};

    // 수령 방식(셀프픽업) — 구매자만 · 초안 단계만 바꾼다(2026-11-20 Fable 설계 D4·D5).
    //   delivery_fee_waived 는 판매자 전용이라 여기서 받지 않는다(무시).
    let methodChanged = false;
    if (req.body.delivery_method !== undefined) {
      const m = req.body.delivery_method;
      if (m !== 'delivery' && m !== 'pickup') {
        await t.rollback();
        return res.status(400).json({ success: false, code: 'BAD_DELIVERY_METHOD', message: 'delivery_method must be delivery or pickup' });
      }
      const current = po.delivery_method || 'delivery';
      if (m !== current) {
        if (po.status !== 'draft') {
          await t.rollback();
          return res.status(400).json({ success: false, code: 'DELIVERY_METHOD_LOCKED', message: 'Delivery method can only be changed before the order is sent' });
        }
        if (po.seller_type === 'system_admin') {
          await t.rollback();
          return res.status(400).json({ success: false, code: 'BAD_DELIVERY_METHOD', message: 'Self-pickup is not available for this order' });
        }
        po.delivery_method = m;
        updates.delivery_method = m;
        methodChanged = true;
      }
    }

    if (expected_delivery_date !== undefined) updates.expected_delivery_date = expected_delivery_date || null;
    if (delivery_address !== undefined) updates.delivery_address = delivery_address ? sanitizeString(String(delivery_address)) : null;
    if (notes !== undefined) updates.notes = notes ? sanitizeString(String(notes)) : null;

    if (Array.isArray(items)) {
      // 보낸 발주의 품목은 여기서 못 바꾼다 — 이 길은 승인 게이트를 안 거쳐, 승인된 발주 금액을 승인 없이 바꿀 수 있었다
      //   (2026-12-30 Fable 게이트 F1). 보낸 뒤 수정은 POST /:id/amend 하나(다시 승인 · 승인자 잠금).
      if (po.status !== 'draft') {
        await t.rollback();
        return res.status(400).json({ success: false, code: 'ITEMS_LOCKED_AFTER_SEND', message: 'Items of a sent order can only be changed with Edit order' });
      }
      if (items.length === 0) {
        await t.rollback();
        return res.status(400).json({ success: false, message: 'At least one item is required' });
      }
      const validated = [];
      for (const raw of items) {
        const badLine = poLineError(raw);
        if (badLine) {
          await t.rollback();
          return res.status(400).json({ success: false, message: badLine });
        }
        const ingredientId = parseInt(raw.ingredient_id, 10);
        const qty = parseFloat(raw.quantity_ordered);
        if (!Number.isFinite(ingredientId) || !(qty > 0)) {
          await t.rollback();
          return res.status(400).json({
            success: false, message: 'Each item requires ingredient_id and quantity_ordered > 0'
          });
        }
        const ing = await ingredientBelongsToBuyer(ingredientId, req.buyerEntity);
        if (!ing) {
          await t.rollback();
          return res.status(400).json({
            success: false, message: `Ingredient ${ingredientId} not accessible to this buyer`
          });
        }
        validated.push({
          purchase_order_id: po.id,
          ingredient_id: ingredientId,
          ingredient_seller_product_id: raw.ingredient_seller_product_id || null,
          quantity_ordered: qty,
          quantity_received: 0,
          ...(await orderLineUnitFields(
                  raw.ingredient_seller_product_id
                    ? await IngredientSellerProduct.findByPk(raw.ingredient_seller_product_id, { transaction: t })
                    : null,
                  ing, raw, t)),   // 공급업체 기준 — 포장단위 + 용량 스냅샷
          unit_price: parseFloat(raw.unit_price) || 0,
          unit_conversion: parseFloat(raw.unit_conversion) || 1,
          line_total: Math.round((qty * (parseFloat(raw.unit_price) || 0)) * 100) / 100,
          notes: raw.notes ? sanitizeString(String(raw.notes)).slice(0, 255) : null,
          description: ing.name ? String(ing.name).slice(0, 255) : null
        });
      }
      // 최소주문 — 수정으로 하한 아래로 내리는 길도 막는다 (utils/poMinOrder.js)
      try { await assertLinesMeetMinOrder(validated, { transaction: t }); await assertLinesSellerProductActive(validated, { transaction: t, buyer: { type: po.entity_type, id: po.entity_id } }); }
      catch (e) {
        if (e instanceof MinOrderError) { await t.rollback(); return res.status(400).json(minOrderErrorBody(e)); }
        if (e instanceof InactiveSellerProductError) { await t.rollback(); return res.status(400).json(inactiveSellerProductErrorBody(e)); }
        throw e;
      }
      // Replace items
      await PurchaseOrderItem.destroy({ where: { purchase_order_id: po.id }, transaction: t });
      await PurchaseOrderItem.bulkCreate(validated, { transaction: t });

      const totals = await computeTotalsWithDelivery(validated, po, { orderCurrency: po.currency });
      updates.subtotal = totals.subtotal;
      updates.tax_amount = totals.tax_amount;
      updates.delivery_fee = totals.delivery_fee;
      updates.delivery_fee_basis = totals.delivery_fee_basis;
      updates.total_amount = totals.total_amount;
    } else if (methodChanged) {
      // 품목은 그대로 · 수령 방식만 바뀜 → 현재 줄로 배송비·총액만 다시 낸다
      const cur = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, transaction: t });
      const totals = await computeTotalsWithDelivery(
        cur.map(x => ({ quantity_ordered: x.quantity_ordered, unit_price: x.unit_price })),
        po, { orderCurrency: po.currency, tax_amount: po.tax_amount });
      updates.subtotal = totals.subtotal;
      updates.tax_amount = totals.tax_amount;
      updates.delivery_fee = totals.delivery_fee;
      updates.delivery_fee_basis = totals.delivery_fee_basis;
      updates.total_amount = totals.total_amount;
    }

    await po.update(updates, { transaction: t });
    await t.commit();

    const updated = await PurchaseOrder.findByPk(po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }]
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('PUT /api/purchase-orders/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to update purchase order' });
  }
});

// ============================================
// 5. POST /api/purchase-orders/:id/submit
// ============================================
// ============================================
// GET /api/purchase-orders/:id/pdf — 외부 supplier 발주서 PDF 생성 (HTML 응답, 브라우저에서 인쇄 → PDF)
// ============================================

module.exports = router;

// 판매자가 구매자 대신 주문을 넣는 경로(routes/seller-orders.js POST /)가 **같은 생성 로직**을 쓴다.
// 규칙(판매자 관계 검증·재료 소유·통화·여신한도·배송비·채번·금액식)을 한 벌 더 적는 순간
// 두 경로가 갈라지므로, 파일을 쪼개는 리팩터링 없이 이 함수만 내보낸다.
// (Express router 는 함수라 프로퍼티를 붙여도 `require(...)` 를 라우터로 쓰는 기존 호출부는 그대로다.)
module.exports.createPurchaseOrderCore = createPurchaseOrderCore;
module.exports.brandStockItemSuggestionsFor = brandStockItemSuggestionsFor;
module.exports.restaurantSuggestionsFor = restaurantSuggestionsFor;
