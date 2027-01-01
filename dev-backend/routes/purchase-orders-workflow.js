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
const { currencySymbol } = require('../utils/currency');
const { optionsAdjustment } = require('../utils/poLineOptions');
const { escapeHtml: esc, escapeHtmlMultiline: escMl, printDocCsp } = require('../utils/htmlEscape');
const router = express.Router();
const { Op } = require('sequelize');
const database = require('../config/database');
const {
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderReturn,
  IngredientSellerProduct,
  Ingredient,
  ProductIngredient,
  SupplierContract,
  SupplierCompany,
  StockAlert,
  Restaurant,
} = require('../models');
// 재고 반영은 services/purchaseOrderReceive 로 갔다 — 이 파일은 stockFor(표시용 현재고 조회)만 쓴다
const { stockFor } = require('../utils/brandStockAccess');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { sanitizeString } = require('../middleware/validation');
const { appendTrackingEvent, actorFields, emitPoEvent } = require('../services/poRealtimeService');
const { approverLabel, isApprovalRequiredForRestaurant, applySubmitGate } = require('../utils/poOwnerApproval');
const { MinOrderError, minOrderErrorBody } = require('../utils/poMinOrder');
const { assertLinesSellerProductActive, InactiveSellerProductError, inactiveSellerProductErrorBody } = require('../utils/poSellerProductActive');
const { assertLinesWithinBrandStock, BrandStockShortError, brandStockShortErrorBody } = require('../utils/sellerStockPool');
const { fireSellerSubmittedNotification, fireOwnerApprovalPendingNotification, fireBuyerConfirmNotification, fireBuyerReceivedNotification, fireShortClaimNotification } = require('../services/poNotifications');
// 수령 시 재고 반영 단일 소스 — /receive 와 mark-received 가 같은 함수를 쓴다(P4-2, 복제 금지)
const { applyReceipt, markAllReceived } = require('../services/purchaseOrderReceive');

// 수령이 끝난 발주에 거래 청구서를 발행한다 — 단일 소스는 services/purchaseOrderService (2026-09-29 이동, 세 경로 공용)
const { previewClose, closeWithReceivedInTx } = require('../services/poReceiveClose');
const { openClaimInTx, previewClaim } = require('../services/poShortClaim');
const { buyerCloseShortMode } = require('../utils/poAmend');
const { resolveSellers, isExternalSeller } = require('../utils/sellerNames');
const { issueTradeInvoiceAfterCommit, submitDraftInTx } = require('../services/purchaseOrderService');
const { sendExternalPoEmail } = require('../services/poExternalEmail');

// 결제·되돌리기 단일 소스 (P4-3) — 발주 행 기록 + 현금이면 드로어 이동. 마감 공식은 자동으로 잡는다.
const { recordPayment, reversePayment, reimbursePersonalPayment, PAYMENT_METHODS } = require('../services/purchaseOrderPayment');
const { completeDirectPurchase } = require('../services/poDirectPurchase');
// 보내면서 선금 기록 (2026-12-26 Fable 설계 po-prepaid) — submit · mark-sent-external 이 같이 쓴다
const { readPaidAt, parsePrepaidInput, assertPrepayable, applyPrepaid, prepaidResponse } = require('../services/poPrepaid');
const { removePoFileIfUnused } = require('../utils/poUploadedFile');
const { discardDraftPo } = require('../utils/poDiscard');

// Path-level guards so unrelated /api/* fall-throughs aren't blocked by buyer-role.
router.use('/purchase-orders', authenticateToken, requireBuyerRole);

// ============================================
// Helpers
// ============================================

const VALID_SELLER_TYPES = ['system_admin', 'brand', 'foodcourt', 'supplier'];

// 입고 가능한 상태 — mark-received(전량 lite)와 receive(splits 정식)가 같은 집합을 쓴다.
// 판매자가 shipped/delivered 를 눌러주지 않는 매장이 많아(운영 PO 전건이 submitted 에 머묾)
// 구매자가 물건을 받았으면 그 시점 상태와 무관하게 입고할 수 있어야 한다.
// draft·pending_approval 은 계속 막는다 — 승인 우회 방지(2026-07-13 판정).
// 화면도 같은 목록을 봐야 해서 공용 상수로 뺐다(P4-5) — 복사본을 두면 상태가 늘 때 갈라진다.
const { RECEIVABLE_STATUSES } = require('../utils/poStatuses');

// 레시피 없는 프로덕트로의 입고(2026-09-01)·BG 재고아이템·재료 입고는 전부
// services/purchaseOrderReceive.js 로 옮겼다(P4-2). /receive 와 mark-received 가 같은 구현을 쓴다 —
// 예전에는 두 벌이라 한쪽만 고치면 조용히 갈라졌다(P1 에서 게이트를 두 곳 따로 지워야 했다).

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

/** Verify ingredient is owned by the buyer entity. */
async function ingredientBelongsToBuyer(ingredientId, buyerEntity) {
  const ing = await Ingredient.findByPk(ingredientId);
  if (!ing) return null;
  if (!buyerEntity) return ing; // SA without override: allow
  if (buyerEntity.type === 'restaurant') {
    if (parseInt(ing.restaurant_id, 10) === buyerEntity.id) return ing;
  } else if (buyerEntity.type === 'brand') {
    if (parseInt(ing.brand_id, 10) === buyerEntity.id) return ing;
  } else if (buyerEntity.type === 'foodcourt') {
    // Phase 2 (2026-04-29): foodcourt 도 ingredient 소유 (owner_type='foodcourt')
    if (parseInt(ing.foodcourt_id, 10) === buyerEntity.id) return ing;
  }
  return null;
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
async function verifySellerRelation(sellerType, sellerEntityId, buyerEntity) {
  if (!buyerEntity) return { allowed: false, contractId: null, reason: 'NO_BUYER_SCOPE' };

  if (sellerType === 'system_admin') {
    return { allowed: true, contractId: null };
  }

  const sellerId = parseInt(sellerEntityId, 10);
  if (!Number.isFinite(sellerId)) {
    return { allowed: false, contractId: null, reason: 'INVALID_SELLER' };
  }

  if (sellerType === 'supplier') {
    const contract = await SupplierContract.findOne({
      where: {
        supplier_company_id: sellerId,
        entity_type: buyerEntity.type,
        entity_id: buyerEntity.id,
        status: 'active'
      }
    });
    if (!contract) return { allowed: false, contractId: null, reason: 'NO_ACTIVE_CONTRACT' };
    return { allowed: true, contractId: contract.id };
  }

  // brand / foodcourt sellers: only Restaurant buyers can purchase from them.
  if (buyerEntity.type !== 'restaurant') {
    return { allowed: false, contractId: null, reason: 'BG_FG_RESTAURANT_ONLY' };
  }

  const restaurant = await Restaurant.findByPk(buyerEntity.id);
  if (!restaurant) return { allowed: false, contractId: null, reason: 'RESTAURANT_NOT_FOUND' };

  if (sellerType === 'brand') {
    if (parseInt(restaurant.brand_id, 10) !== sellerId) {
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

// 발주 총액 공식은 `utils/purchaseOrderTotals.js` **한 곳**에만 있다 (2026-09-17 Fable 판정 ⑦).
//   여기에 있던 복제본(computeTotals)은 crud.js 의 것과 글자까지 같았고, 배송비가 총액에 들어가는
//   순간 두 벌이 갈라진다. 총액을 다시 쓰는 자리는 전부 아래 함수를 쓴다.
const { computeTotalsWithDelivery } = require('../utils/purchaseOrderTotals');

// ============================================
// 1. GET /api/purchase-orders
// ============================================
// PO workflow: pdf + mark-sent-external/upload-invoice/mark-received/submit/mark-shipped/receive/discrepancy/cancel
// split from purchase-orders.js (2026-05-03)

router.get('/purchase-orders/:id/pdf', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });
    const po = await PurchaseOrder.findByPk(id, { include: [{ model: PurchaseOrderItem, as: 'items' }] });
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });

    // Seller 정보 — supplier/brand/foodcourt 공통 해석기(utils/sellerNames).
    // 예전엔 supplier 만 조회해서 브랜드 발주서의 공급업체 칸이 비었다.
    const { resolveSellers, getSeller } = require('../utils/sellerNames');
    const sellerMap = await resolveSellers([po]);
    const seller = getSeller(sellerMap, po.seller_type, po.seller_entity_id);

    // Buyer 정보 — 구매자는 restaurant / brand / foodcourt 3종.
    // (2026-07-12: 존재하지 않는 `po.buyer_entity_type` 을 보고 있어 조건이 항상 거짓 →
    //  공급업체에게 나가는 발주서의 구매자 이름·주소가 늘 비어 있었다. 실제 컬럼은 entity_type/entity_id.)
    let buyerName = '';
    let buyerAddress = '';
    const buyerModels = {
      restaurant: require('../models/Restaurant'),
      brand: require('../models/Brand'),
      foodcourt: require('../models/Foodcourt')
    };
    const BuyerModel = buyerModels[po.entity_type];
    if (BuyerModel && po.entity_id) {
      const b = await BuyerModel.findByPk(po.entity_id).catch(() => null);
      if (b) { buyerName = b.name || ''; buyerAddress = b.address || ''; }
    }

    // Internal item names (RA Ingredient + BG ProductIngredient) and — for the
    // supplier-facing document — the supplier's OWN sale-product name + SKU so the
    // supplier can find it in their warehouse. Design P0-3.
    const { ProductIngredient, IngredientSellerProduct, SupplierProduct } = require('../models');
    const ingIds = [...new Set((po.items || []).map(i => i.ingredient_id).filter(Boolean))];
    const pIngIds = [...new Set((po.items || []).map(i => i.product_ingredient_id).filter(Boolean))];
    const ispIds = [...new Set((po.items || []).map(i => i.ingredient_seller_product_id).filter(Boolean))];
    const [ings, pIngs, isps] = await Promise.all([
      ingIds.length ? Ingredient.findAll({ where: { id: { [Op.in]: ingIds } }, attributes: ['id', 'name', 'unit'] }) : [],
      pIngIds.length ? ProductIngredient.findAll({ where: { id: { [Op.in]: pIngIds } }, attributes: ['id', 'name', 'unit'] }) : [],
      ispIds.length ? IngredientSellerProduct.findAll({ where: { id: { [Op.in]: ispIds } }, attributes: ['id', 'seller_type', 'seller_product_id'] }) : []
    ]);
    const ingMap = Object.fromEntries(ings.map(i => [i.id, i]));
    const pIngMap = Object.fromEntries(pIngs.map(i => [i.id, i]));
    const spIds = [...new Set(isps.filter(m => m.seller_type === 'supplier' && m.seller_product_id).map(m => m.seller_product_id))];
    const spMap = spIds.length ? Object.fromEntries((await SupplierProduct.findAll({ where: { id: { [Op.in]: spIds } }, attributes: ['id', 'name', 'sku'], paranoid: false })).map(s => [s.id, s])) : {};
    const ispMap = Object.fromEntries(isps.map(m => {
      const sp = m.seller_type === 'supplier' ? spMap[m.seller_product_id] : null;
      return [m.id, sp ? { name: sp.name, sku: sp.sku } : null];
    }));

    const items = (po.items || []).map(it => {
      const internal = ingMap[it.ingredient_id] || pIngMap[it.product_ingredient_id];
      const internalName = internal?.name || it.description || `Item #${it.ingredient_id || it.product_ingredient_id || ''}`;
      const sp = it.ingredient_seller_product_id ? ispMap[it.ingredient_seller_product_id] : null;
      const qty = parseFloat(it.quantity_ordered) || 0;
      const unitPrice = parseFloat(it.unit_price) || 0;
      return {
        // Supplier's own product name is primary (they receive this doc).
        // 2026-09-11 Irene — 공급업체 상품 이름은 저장된 그대로(「New Seoul Mart 만 영어(한글)」) · 연결 없는 줄의 우리 재고 이름만 끝의 한글 괄호를 뗀다.
        //   인쇄 화면·WhatsApp 과 같은 원칙(2026-08-31): 우리 내부명 «Buyer ref» 는 싣지 않고, 우리 자동채번 SKU(SP-…)는 숨긴다.
        name: sp?.name || require('../utils/sellerProductIdentity').supplierFacingName(internalName),
        sku: sp?.sku && !/^SP-\d+-\d+$/i.test(String(sp.sku).trim()) ? sp.sku : '',
        // 발주 내역 수량 «10 kg × 2 carton» — 줄 스냅샷에서만 (utils/poLineSpec.js lineQtyText). 옛 줄은 «2 carton».
        //   Irene 2026-09-11 「1 kg X 2pack 발주할 때 내역은 이렇게 … 1kg/pack 이 표기는 아이템/상품 정보에」
        qty_text: require('../utils/poLineSpec').lineQtyText(it, it.quantity_ordered, internal?.unit),
        // 발주 줄 단위(공급업체 기준, 서버 resolveOrderUnit 가 저장)가 우선이다. 재료 취급단위(g)는
        // 옛 줄에 단위가 비어 있을 때만 쓴다 — 공급업체가 받는 문서에 우리 레시피 단위가 찍히면 안 된다.
        unit: it.unit || internal?.unit || '',
        qty,
        unit_price: unitPrice,
        line_total: qty * unitPrice
      };
    });
    const subtotal = items.reduce((s, i) => s + i.line_total, 0);
    // 배송비는 «품목 합계 / 배송비 / 총액» 3줄로 항상 보인다 (2026-09-17 Fable 판정 ⑦).
    //   판매자가 배송 조건을 안 적었으면 줄을 지우지 말고 «0.00 (not set)» 으로 남긴다 —
    //   빈 줄이 «무료»로 읽히면 안 된다.
    const deliveryFee = Number(po.delivery_fee || 0);
    const deliveryUnset = !po.delivery_fee_basis || po.delivery_fee_basis.rule === 'unset';
    // 셀프픽업 · 판매자 면제 (2026-11-20 Fable 설계 §3-5) — 줄 꼬리표로 «왜 0인가» 를 남긴다
    const isPickup = po.delivery_method === 'pickup';
    const deliveryTag = isPickup ? ' (self-pickup)' : (po.delivery_fee_waived ? ' (not charged)' : (deliveryUnset ? ' (not set)' : ''));

    const cspNonce = require('crypto').randomBytes(16).toString('base64');
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>PO ${esc(po.po_number || po.id)}</title>
<style>
* { box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0A2540; padding: 32px; max-width: 800px; margin: 0 auto; }
h1 { font-size: 24px; margin: 0 0 4px; }
.meta { color: #6B7280; font-size: 13px; margin-bottom: 28px; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 28px; }
.party { padding: 14px; border: 1px solid #E6EBF1; border-radius: 8px; }
.party h3 { margin: 0 0 8px; font-size: 12px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.4px; }
.party .name { font-weight: 600; font-size: 15px; }
.party .line { font-size: 13px; color: #374151; margin-top: 4px; }
table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
th { background: #F8FAFC; text-align: left; padding: 10px 12px; font-size: 11px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.4px; border-bottom: 1px solid #E6EBF1; }
th.num, td.num { text-align: right; }
td { padding: 10px 12px; border-bottom: 1px solid #F3F4F6; font-size: 13px; }
.total-row td { font-weight: 700; font-size: 15px; border-bottom: none; padding-top: 16px; }
.notes { padding: 14px; background: #F8FAFC; border-radius: 8px; font-size: 13px; color: #374151; line-height: 1.5; margin-bottom: 20px; }
.notes h3 { margin: 0 0 6px; font-size: 12px; color: #6B7280; text-transform: uppercase; letter-spacing: 0.4px; }
.footer { font-size: 11px; color: #9CA3AF; margin-top: 28px; padding-top: 16px; border-top: 1px solid #F1F5F9; }
@media print { body { padding: 0; } }
</style>
</head>
<body>
<h1>Purchase Order</h1>
<div class="meta">
  <strong>${esc(po.po_number || `#${po.id}`)}</strong> · ${new Date(require('../utils/poOrderedAt').orderedAtOf(po) || Date.now()).toLocaleDateString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' })}
  ${po.expected_delivery_date ? ` · Expected delivery: ${esc(require('../utils/supplierDate').supplierDateText(po.expected_delivery_date))}` : ''}
</div>
<div class="parties">
  <div class="party">
    <h3>From (Buyer)</h3>
    <div class="name">${esc(buyerName) || '—'}</div>
    ${buyerAddress ? `<div class="line">${esc(buyerAddress)}</div>` : ''}
    ${isPickup ? `<div class="line"><strong>Self-pickup</strong> — the buyer collects this order</div>` : (po.delivery_address ? `<div class="line"><strong>Deliver to:</strong> ${esc(po.delivery_address)}</div>` : '')}
  </div>
  <div class="party">
    <h3>To (Supplier)</h3>
    <div class="name">${esc(seller?.name) || '—'}</div>
    ${seller?.phone ? `<div class="line">Phone: ${esc(seller.phone)}</div>` : ''}
    ${seller?.email ? `<div class="line">Email: ${esc(seller.email)}</div>` : ''}
    ${seller?.address ? `<div class="line">${esc(seller.address)}</div>` : ''}
  </div>
</div>
<table>
  <thead><tr><th>Item</th><th>SKU</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Total</th></tr></thead>
  <tbody>
    ${items.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.sku) || '—'}</td><td class="num">${esc(i.qty_text)}</td><td class="num">${i.unit_price.toFixed(2)}</td><td class="num">${i.line_total.toFixed(2)}</td></tr>`).join('')}
    <tr><td colspan="4" class="num">Subtotal</td><td class="num">${subtotal.toFixed(2)}</td></tr>
    <tr><td colspan="4" class="num">Delivery${deliveryTag}</td><td class="num">${deliveryFee.toFixed(2)}</td></tr>
    <tr class="total-row"><td colspan="4" class="num">Total (${currencySymbol(po.currency || 'MYR')})</td><td class="num">${(subtotal + deliveryFee).toFixed(2)}</td></tr>
  </tbody>
</table>
${po.notes ? `<div class="notes"><h3>Notes</h3>${escMl(po.notes)}</div>` : ''}
<div class="footer">Generated via PurpleHere · ${new Date().toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' })}</div>
<script nonce="${cspNonce}">window.onload = function() { setTimeout(() => window.print(), 300); };</script>
</body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', printDocCsp(cspNonce));
    res.send(html);
  } catch (err) {
    console.error('GET /purchase-orders/:id/pdf error:', err);
    res.status(500).json({ success: false, message: 'Failed to render PDF' });
  }
});

// ============================================
// POST /api/purchase-orders/:id/mark-sent-external — 외부 PO 수동 발송 완료 마킹 (status='submitted')
// ============================================
router.post('/purchase-orders/:id/mark-sent-external', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    // 본문에 payment 가 있으면 선금 (services/poPrepaid). 돈이 실리므로 그때는 행을 잠근다 — 두 번 눌러도 금고 출금은 한 번.
    const payment = parsePrepaidInput(req.body);
    const po = await PurchaseOrder.findByPk(id, { transaction: t, ...(payment ? { lock: t.LOCK.UPDATE } : {}) });
    if (!po) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }
    if (!checkPOOwnership(po, req)) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }
    if (po.status !== 'draft') { await t.rollback(); return res.status(400).json({ success: false, message: 'Only draft can be marked sent' }); }
    // 판매 중지 상품 — 수동전송도 발주가 나가는 경로다(utils/poSellerProductActive.js)
    try {
      const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, transaction: t });
      await assertLinesSellerProductActive(lines, { transaction: t, buyer: { type: po.entity_type, id: po.entity_id } });
      await assertLinesWithinBrandStock(lines, { transaction: t });   // 브랜드 재고 «막기» 설정(phase2 §4-3)
    } catch (e) {
      if (e instanceof InactiveSellerProductError) { await t.rollback(); return res.status(400).json(inactiveSellerProductErrorBody(e)); }
      if (e instanceof BrandStockShortError) { await t.rollback(); return res.status(400).json(brandStockShortErrorBody(e)); }
      throw e;
    }

    // 외부업체 수동 전송도 **발주가 나가는 경로**다 → 오너 승인 게이트를 반드시 탄다.
    // (예전엔 draft → submitted 직행이라 승인 ON 이어도 그냥 나갔다 — Fable 2026-07-13)
    if (payment) await assertPrepayable(po);
    const needsApproval = await applySubmitGate(po, t, (p, st, note, _x, ev) =>
      appendTrackingEvent(p, st, note, { source: 'external_manual_send', method: req.body?.method || 'manual' }, ev)
    , req.user);
    const prepaid = payment ? await applyPrepaid(po, { needsApproval, payment, actor: req.user }, t) : null;
    await t.commit();

    if (needsApproval) {
      emitPoEvent(req, po, 'seller-order-updated');
      setImmediate(() => fireOwnerApprovalPendingNotification(po));
    }
    res.json({ success: true, data: po, ...prepaidResponse(prepaid) });
  } catch (err) {
    if (!t.finished) await t.rollback();
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('mark-sent-external error:', err);
    res.status(500).json({ success: false, message: 'Failed' });
  }
});

// ============================================
// POST /api/purchase-orders/:id/send-external-email — 계정 없는 외부 공급업체에게 발주서 메일 발송
//
// 2026-08-30 신설. 그전까지 외부 공급업체 경로는 `mark-sent-external`(사람이 밖에서 보낸 뒤 "보냈음" 마킹)뿐이라
// **시스템이 메일을 한 통도 보내지 않았다.** 이건 자동 발송이 아니라 **구매자가 누르는 명시 액션**이다.
// 언어는 'en' 고정 — 계정이 없어 수신자 언어 축이 존재하지 않는다(없는 축을 만들지 않는다).
// 발송은 `sendPlatformEmail` 경유 — placeholder/미인증 차단·바운스 차단 가드를 그대로 탄다.
// ============================================
router.post('/purchase-orders/:id/send-external-email', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });
    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });
    // 본문 = services/poExternalEmail.sendExternalPoEmail (정기 발주 자동 발송과 같은 길 — 2026-10-22)
    const r = await sendExternalPoEmail(po);
    if (r.code === 'SUPPLIER_NOT_FOUND') return res.status(404).json({ success: false, message: r.reason });
    if (r.code && r.code !== 'GUARD') return res.status(400).json({ success: false, message: r.reason });
    if (!r.sent) {
      return res.json({ success: true, data: { sent: false, reason: r.reason }, message: 'Email not sent (blocked by guard)' });
    }
    res.json({ success: true, data: { sent: true, to: r.to } });
  } catch (err) {
    console.error('send-external-email error:', err);
    res.status(500).json({ success: false, message: 'Failed to send email' });
  }
});

// ============================================
// ============================================
// POST /api/purchase-orders/:id/refresh-prices — 판매자 **현재가**로 줄 단가를 다시 맞춘다
// ============================================
//   Irene 「지금 내가 2개 정도 판매가 바꿨거든. 지난 발주들에도 가격이 정정될 수 있게 처리해줘.」(2026-09-20)
//
//   왜 필요한가: 발주 줄의 `unit_price` 는 **담을 때의 사본**이다. 줄은 판매자 상품을 직접 가리키지
//   않고(`brand_product_id` 운영 252줄 중 0건) 매핑(`ingredient_seller_product_id`)만 들고 있어서,
//   판매자가 가격을 고쳐도 아무도 갱신하지 않는다(`services/costSync.js:137` 주석과 같은 사정).
//
//   ⛔ **초안(draft)만 고친다.** 이미 보낸 발주는 판매자가 그 금액으로 받은 주문이고,
//      받았거나 결제한 발주를 소급해 고치면 재고 장부·청구서·마감이 뒤에서 바뀐다.
//      보낸 뒤 금액이 다른 것은 **인보이스 대조**(`invoiced_unit_price`)가 이미 담당한다.
//   ⛔ 자동 반영이 아니다 — 사람이 발주 화면에서 눌러야 바뀐다. 가격은 판매자 사정으로 오르내리는데
//      장바구니가 조용히 바뀌면 사람이 모르는 금액으로 주문이 나간다.
router.post('/purchase-orders/:id/refresh-prices', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }

    const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
    if (!po || !checkPOOwnership(po, req)) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }
    if (po.status !== 'draft') {
      await t.rollback();
      return res.status(400).json({ success: false, code: 'BAD_STATUS',
        message: 'Only a draft purchase order can be re-priced. For a sent order, use invoice reconciliation.' });
    }

    const items = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, transaction: t });
    if (!items.length) { await t.rollback(); return res.status(400).json({ success: false, code: 'EMPTY_ITEMS', message: 'Purchase order has no items' }); }

    // 판매자 현재가 — costSync 와 **같은 조인**을 쓴다(사본이 아니라 판매자 상품의 현재 값).
    const mapIds = items.map(i => i.ingredient_seller_product_id).filter(Boolean);
    const priceByMap = {};
    if (mapIds.length) {
      const [rows] = await database.sequelize.query(`
        SELECT isp.id map_id,
               COALESCE(sp.unit_price, bp.unit_price, fp.unit_price) s_price
          FROM ingredient_seller_products isp
          LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id AND isp.seller_type = 'supplier'
          LEFT JOIN brand_products bp ON bp.id = isp.seller_product_id AND isp.seller_type = 'brand'
          LEFT JOIN foodcourt_products fp ON fp.id = isp.seller_product_id AND isp.seller_type = 'foodcourt'
         WHERE isp.id IN (:ids)`, { replacements: { ids: mapIds }, transaction: t });
      rows.forEach(r => { priceByMap[r.map_id] = r.s_price === null ? null : Number(r.s_price); });
    }

    const changed = [];
    for (const it of items) {
      const live = priceByMap[it.ingredient_seller_product_id];
      // 현재가가 없거나 0 이면 건드리지 않는다 — 0 은 「공짜」가 아니라 「아직 안 정함」이다.
      if (live === undefined || live === null || !(live > 0)) continue;
      // 고른 옵션이 있는 줄 = 현재 기본가 + 담을 때 고른 옵션 조정액(스냅샷 · utils/poLineOptions.js)
      const target = Math.round((live + optionsAdjustment(it.options)) * 100) / 100;
      const before = Number(it.unit_price) || 0;
      if (Math.abs(before - target) < 0.005) continue;
      const qty = Number(it.quantity_ordered) || 0;
      await it.update({ unit_price: target, line_total: Math.round(qty * target * 100) / 100 }, { transaction: t });
      changed.push({ item_id: it.id, name: it.description, from: before, to: target });
    }

    if (!changed.length) { await t.rollback(); return res.json({ success: true, data: po, changed: [], message: 'Already up to date' }); }

    // 총액은 **기존 계산기**로 다시 낸다(배송비 규칙 포함) — 여기서 새로 더하지 않는다.
    const fresh = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, transaction: t });
    const totals = await computeTotalsWithDelivery(fresh, po, { orderCurrency: po.currency });
    const tracking = appendTrackingEvent(po, po.status,
      `Prices refreshed to current seller prices (${changed.length} line(s))`, { source: 'refresh_prices' }, actorFields(req.user));
    await po.update({
      subtotal: totals.subtotal, tax_amount: totals.tax_amount,
      delivery_fee: totals.delivery_fee, delivery_fee_basis: totals.delivery_fee_basis,
      total_amount: totals.total_amount, tracking_info: tracking,
    }, { transaction: t });

    await t.commit();
    res.json({ success: true, data: po, changed });
  } catch (err) {
    await t.rollback();
    console.error('POST /api/purchase-orders/:id/refresh-prices error:', err);
    res.status(500).json({ success: false, message: 'Failed to refresh prices' });
  }
});

// ============================================
// POST /api/purchase-orders/:id/reimburse — 개인금액을 그 사람에게 갚음 (2026-09-18 Fable ⑨)
// ============================================
//   Irene 「개인돈으로 쓴 건 비용처리가 안되고 개인에게 돈을 줘야 하는 거야.」
//   결제 때는 회사 돈이 안 나갔다. **여기서 나간다** — 현금이면 드로어 out(source='reimbursement'),
//   이체면 드로어 무접촉. 두 번 갚기는 409 로 막는다.
router.post('/purchase-orders/:id/reimburse', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    const method = (req.body && req.body.reimbursement_method) || 'cash';

    const result = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      return reimbursePersonalPayment(po, {
        method,
        userId: req.user && req.user.id,
        reason: req.body && req.body.reason ? sanitizeString(String(req.body.reason)).slice(0, 255) : null,
      }, t);
    });

    res.json({
      success: true,
      data: result.po,
      ...(result.movement ? { cash_movement_id: result.movement.id } : {}),
      ...(result.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    if (['NOT_PERSONAL', 'NOT_PAID', 'INVALID_REIMBURSEMENT_METHOD'].includes(err.code)) {
      return res.status(400).json({ success: false, code: err.code, message: err.message });
    }
    console.error('POST /api/purchase-orders/:id/reimburse error:', err);
    res.status(500).json({ success: false, message: 'Failed to record reimbursement' });
  }
});

// ============================================
// POST /api/purchase-orders/:id/upload-receipt — 영수증 (2026-09-18)
// ============================================
//   Irene 「캐시랑 개인비용 쓴 거에 영수증 넣게 해야 하지 않아? 인보이스랑 다르잖아.
//           영수증은 이미 사용한 돈이니까.」
//   ⚠ 인보이스 업로드(`/upload-invoice`)와 **다른 것**이다 —
//     인보이스는 «앞으로 낼 청구서»라 외부 공급업체 발주에만 붙고 대조(reconcile)를 탄다.
//     영수증은 «이미 나간 돈의 증빙»이라 **결제된 발주면** 판매자 종류와 무관하게 붙는다.
//   파일은 `/api/upload/files` 로 먼저 올리고 그 상대경로를 여기로 보낸다(인보이스와 같은 방식).
router.post('/purchase-orders/:id/upload-receipt', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });

    const { url, filename } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ success: false, code: 'RECEIPT_URL_REQUIRED', message: 'Receipt URL required' });
    }
    if (!url.startsWith('/uploads/')) {
      return res.status(400).json({ success: false, code: 'INVALID_RECEIPT_URL', message: 'Invalid receipt URL' });
    }

    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });
    // 영수증은 «이미 나간 돈»의 증빙이다 — 아직 결제되지 않은 발주에는 붙일 것이 없다.
    if (po.payment_status !== 'paid') {
      return res.status(400).json({ success: false, code: 'NOT_PAID', message: 'A receipt can only be attached to a paid purchase order' });
    }

    const prevUrl = po.receipt_url;
    await po.update({
      receipt_url: url,
      receipt_filename: filename || url.split('/').pop(),
      receipt_uploaded_at: new Date(),
      receipt_uploaded_by_user_id: (req.user && req.user.id) || null,
    });
    // 다시 올리기 — 옛 파일은 더는 아무도 안 가리키면 지운다 (2026-10-30)
    if (prevUrl && prevUrl !== url) await removePoFileIfUnused(prevUrl);

    res.json({ success: true, data: po });
  } catch (err) {
    console.error('upload-receipt error:', err);
    res.status(500).json({ success: false, message: 'Failed to save receipt' });
  }
});

// DELETE /api/purchase-orders/:id/upload-receipt — 붙인 영수증 떼기 (2026-10-30)
//   결제 기록은 그대로 — 증빙 파일만 뗀다. 결제 상태와 무관하게 뗄 수 있다(잘못 붙인 것도 떼야 하므로).
router.delete('/purchase-orders/:id/upload-receipt', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });
    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });
    if (!po.receipt_url) return res.status(400).json({ success: false, code: 'NO_RECEIPT', message: 'No receipt attached' });

    const prevUrl = po.receipt_url;
    await po.update({ receipt_url: null, receipt_filename: null, receipt_uploaded_at: null, receipt_uploaded_by_user_id: null });
    await removePoFileIfUnused(prevUrl);
    res.json({ success: true, data: po });
  } catch (err) {
    console.error('delete receipt error:', err);
    res.status(500).json({ success: false, message: 'Failed to remove receipt' });
  }
});

// POST /api/purchase-orders/:id/upload-invoice — 외부 공급업체 인보이스 파일 URL 저장
//   url 은 /api/upload/files 호출로 사전 업로드된 결과 (relativePath, originalName 포함)
// ============================================
router.post('/purchase-orders/:id/upload-invoice', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });

    const { url, filename } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ success: false, message: 'Invoice URL required' });
    }
    if (!url.startsWith('/uploads/')) {
      return res.status(400).json({ success: false, message: 'Invalid invoice URL' });
    }

    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });

    // 외부 공급업체만 업로드 허용
    if (po.seller_type !== 'supplier') {
      return res.status(400).json({ success: false, message: 'Invoice upload only available for supplier orders' });
    }
    const SupplierCompany = require('../models/SupplierCompany');
    const supplier = await SupplierCompany.findByPk(po.seller_entity_id);
    if (!supplier || supplier.is_system_registered) {
      return res.status(400).json({ success: false, message: 'Invoice upload only for external (non-system) suppliers' });
    }

    const prevUrl = po.external_invoice_url;
    await po.update({
      external_invoice_url: url,
      external_invoice_filename: filename || url.split('/').pop(),
      external_invoice_uploaded_at: new Date()
    });
    // 다시 올리기 — 옛 파일은 더는 아무도 안 가리키면 지운다 (2026-10-30)
    if (prevUrl && prevUrl !== url) await removePoFileIfUnused(prevUrl);

    res.json({ success: true, data: po });
  } catch (err) {
    console.error('upload-invoice error:', err);
    res.status(500).json({ success: false, message: 'Failed to save invoice' });
  }
});

// DELETE /api/purchase-orders/:id/upload-invoice — 올린 인보이스 파일 떼기 (2026-10-30)
//   파일만 뗀다 — 적어 둔 대조·총액 기록(invoice_number·invoice_total·invoiced_unit_price·invoice_reconciled_at)은
//   그대로 둔다(파일은 증거, 숫자는 장부 · 2026-10-09 판정 A-3 과 같은 원칙).
router.delete('/purchase-orders/:id/upload-invoice', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Not found' });
    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Not found' });
    if (!checkPOOwnership(po, req)) return res.status(404).json({ success: false, message: 'Not found' });
    if (!po.external_invoice_url) return res.status(400).json({ success: false, code: 'NO_INVOICE_FILE', message: 'No invoice file attached' });

    const prevUrl = po.external_invoice_url;
    await po.update({ external_invoice_url: null, external_invoice_filename: null, external_invoice_uploaded_at: null });
    await removePoFileIfUnused(prevUrl);
    res.json({ success: true, data: po });
  } catch (err) {
    console.error('delete invoice file error:', err);
    res.status(500).json({ success: false, message: 'Failed to remove invoice file' });
  }
});

// ============================================
// ─────────────────────────────────────────────────────────────────────────────
// 결제 (P4-3) — 설계 docs/PURCHASE_ORDER_SYSTEM.md §5-3
// 결제 사실은 **발주 행**에 남고, 현금이면 그 시프트 드로어에서 나간다.
// 마감 기대금액 공식은 손대지 않는다 — 그 공식이 source 를 안 보고 시프트로만 묶기 때문에
// 여기서 만든 이동이 자동으로 잡힌다(cash-management.js:258).
// ─────────────────────────────────────────────────────────────────────────────

// POST /api/purchase-orders/:id/pay — 이미 받은(또는 아직 안 받은) 발주의 결제만 기록
router.post('/purchase-orders/:id/pay', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    const method = req.body && req.body.payment_method;
    const result = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      // 취소된 발주에 돈을 기록하지 않는다(되돌릴 대상이 없는 돈이 생긴다)
      if (po.status === 'cancelled') { const e = new Error('Cannot pay a cancelled purchase order'); e.code = 'BAD_STATUS'; throw e; }
      // 아직 안 나간 발주(초안·승인 대기)는 여기서 내지 않는다 — 승인 통제·선금 신고와 겹쳐 두 번 결제가 된다 (2026-12-26 po-prepaid §1-6)
      if (po.status === 'draft' || po.status === 'pending_approval') {
        const e = new Error('Cannot record a payment before the order is sent'); e.code = 'BAD_STATUS'; throw e;
      }
      return recordPayment(po, {
        method,
        userId: req.user && req.user.id,
        reason: req.body && req.body.reason ? sanitizeString(String(req.body.reason)).slice(0, 255) : null,
        paidAt: req.body && req.body.paid_at,
      }, t);
    });
    res.json({
      success: true,
      data: result.po,
      ...(result.movement ? { cash_movement_id: result.movement.id } : {}),
      ...(result.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/pay error:', err);
    res.status(500).json({ success: false, message: 'Failed to record payment' });
  }
});

// POST /api/purchase-orders/:id/refund-payment — **명시 결제취소**(발주 상태는 건드리지 않는다).
// 왜 필요한가: 주 결제 순간은 `receive-and-pay`(받으면서 지불)인데, 수령 뒤에는 발주 취소가
// 불가능하다(cancel 은 draft/submitted/pending_approval 만). 그래서 이 라우트가 없으면
// **가장 흔한 결제를 잘못 눌러도 되돌릴 길이 없다** — 드로어 out 만 남고 발주는 paid 로 굳는다.
// 되돌리기는 삭제가 아니라 반대 방향 `in` 이동이다(설계 §5-3, 감사 기록 보존).
router.post('/purchase-orders/:id/refund-payment', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    const result = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (po.payment_status !== 'paid') {
        const e = new Error('This purchase order is not paid'); e.code = 'NOT_PAID'; e.statusCode = 409; throw e;
      }
      // 환불 기록이 있는 주문은 결제를 되돌리지 않는다 (2026-11-23 Fable gate H1 · 실호출 재현: 200 → 청구서 미수 복귀,
      //   낼 금액은 반품만큼 줄고 환불도 남아 같은 돈이 두 번 빠진다). 상태 무관 — 환불은 환불 흐름으로 닫는다.
      {
        const { PurchaseOrderRefund } = require('../models');
        const n = await PurchaseOrderRefund.count({ where: { purchase_order_id: po.id }, transaction: t });
        if (n > 0) {
          const e = new Error('This order has a refund for returned items — settle it through the refund instead of reversing the payment');
          e.code = 'HAS_REFUND'; e.statusCode = 409; throw e;
        }
      }
      // 판매자가 입금을 확인한 결제(청구서 쪽 confirm-payment·카드 → 발주에 paid_by_user_id 없음)는 구매자 혼자 못 되돌린다
      //   (2026-11-23 실호출 재현: 구매자 «Reverse payment» 200 → 발주 refunded · 청구서 미수로 복귀). 반품·환불로 간다.
      //   구매자가 발주 Pay 로 직접 적은 결제(paid_by_user_id 있음)·직영 정산(reversePayment 가 막음)은 그대로.
      //   외부(미가입) 공급업체 주문은 판매자 로그인이 없어 구매자가 청구서 쪽에서 직접 «결제함» 을 적는다 — 막지 않는다.
      let externalSeller = false;
      if (po.seller_type === 'supplier' && po.seller_entity_id) {
        const sc = await require('../models/SupplierCompany').findByPk(po.seller_entity_id, { attributes: ['id', 'is_system_registered'], transaction: t });
        externalSeller = !!sc && !sc.is_system_registered;
      }
      if (!po.paid_by_user_id && po.payment_method !== 'internal' && !externalSeller) {
        const e = new Error('The seller has confirmed this payment — request a return/refund instead');
        e.code = 'SELLER_CONFIRMED'; e.statusCode = 409; throw e;
      }
      return reversePayment(po, {
        userId: req.user && req.user.id,
        reason: req.body && req.body.reason ? sanitizeString(String(req.body.reason)).slice(0, 255) : null,
      }, t);
    });
    res.json({
      success: true,
      data: result.po,
      ...(result.movement ? { cash_movement_id: result.movement.id } : {}),
      ...(result.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/refund-payment error:', err);
    res.status(500).json({ success: false, message: 'Failed to reverse payment' });
  }
});

// POST /api/purchase-orders/:id/receive-and-pay — 수령 + 결제를 **한 트랜잭션**으로.
// 프론트가 receive 다음 pay 를 따로 부르면 중간 실패 때 "받았는데 미결제"가 남는다(설계 §5-3).
// 수령 본체는 mark-received 와 **같은 applyReceipt** 를 쓴다 — 복제 금지.
router.post('/purchase-orders/:id/receive-and-pay', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    const method = req.body && req.body.payment_method;
    const result = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!RECEIVABLE_STATUSES.includes(po.status)) {
        const e = new Error(po.status === 'pending_approval'
          ? `Purchase order is awaiting ${approverLabel(po.entity_type)} approval`
          : `Cannot receive a ${po.status} purchase order`);
        e.code = 'BAD_STATUS'; throw e;
      }

      // 수령 절차는 mark-received 와 **같은 함수**를 쓴다(복제 금지 — P4-3 Fable 지적)
      const rcv = await markAllReceived(po, {
        userId: req.user.id,
        note: `PO ${po.po_number} receive-and-pay`,
        trackingSource: 'receive_and_pay_action',
      }, t);
      if (!rcv.ok) { const e = new Error(rcv.message); e.code = 'BAD_STATUS'; throw e; }

      // 결제가 실패하면 수령도 통째로 롤백된다 — 그게 이 라우트가 존재하는 이유다.
      return recordPayment(po, {
        method,
        userId: req.user && req.user.id,
        reason: req.body && req.body.reason ? sanitizeString(String(req.body.reason)).slice(0, 255) : null,
        paidAt: req.body && req.body.paid_at,
      }, t);
    });
    // 수령 사실을 판매자에게 알린다(mark-received 와 같은 규칙 — non-blocking)
    setImmediate(() => fireBuyerReceivedNotification(result.po));
    // 거래 청구서 발행 — `result.po` 는 결제까지 반영된 인스턴스라 청구서가 **결제됨**으로 나간다.
    issueTradeInvoiceAfterCommit(result.po);
    res.json({
      success: true,
      data: result.po,
      ...(result.movement ? { cash_movement_id: result.movement.id } : {}),
      ...(result.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/receive-and-pay error:', err);
    res.status(500).json({ success: false, message: 'Failed to receive and pay' });
  }
});

// ============================================
// POST /api/purchase-orders/:id/direct-purchase — **직접 사왔을 때** (2026-09-18 Fable 판정)
// ============================================
//   Irene 「Receive + pay 버튼만 추가되면 되는 거지. 직접 사왔을 때 사용할 거.」
//   매장이 발주서를 보내지 않고 직접 가서 사 온 경우 — 초안 한 줄을 「보냄 → 받음 → 결제」로 한 번에 닫는다.
//
//   ⛔ 초안을 `RECEIVABLE_STATUSES` 에 넣는 방식은 **금지**(Fable 기각):
//      그러면 mark-received·/receive·receive-and-pay 세 길이 전부 초안을 받게 되어
//      2026-07-13 에 닫은 **오너 승인 우회**가 다시 열리고, 판매자 포털에 **존재하지 않는 주문**이
//      received 로 튀어나온다. 그래서 여기서는 기존 함수 3개를 **순서대로 재사용**한다(복제 0).
//
//   순서(한 트랜잭션): applySubmitGate → markAllReceived → recordPayment.
//   승인이 켜진 매장이면 게이트가 `pending_approval` 로 돌아오므로 **통째로 롤백**하고 400 을 준다 —
//   직접 구매도 지출이라 승인 통제를 우회시키지 않는다.
router.post('/purchase-orders/:id/direct-purchase', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    const method = req.body && req.body.payment_method;
    // 승인 매장의 «이미 사 왔고 결제함» 신고 (2026-11-30 Fable 설계 po-approval-paid-flag §2-1).
    //   플래그가 없으면 지금과 100% 같다(승인 필요 → 400 APPROVAL_REQUIRED 롤백).
    const sendForApproval = !!(req.body && req.body.send_for_approval === true);
    const reasonIn = req.body && req.body.reason ? sanitizeString(String(req.body.reason)).slice(0, 255) : null;
    if (sendForApproval && !PAYMENT_METHODS.includes(method)) {
      // 상태를 바꾸기 전에 거절한다 — 잘못된 수단으로 승인 대기에 들어가면 승인 때 결제가 실패한다.
      return res.status(400).json({ success: false, code: 'INVALID_PAYMENT_METHOD', message: `payment_method must be one of: ${PAYMENT_METHODS.join(', ')}` });
    }
    const paidAt = readPaidAt(req.body && req.body.paid_at);   // 창에서 고른 결제일 — 틀리면 상태를 바꾸기 전에 400
    let claimed = false;

    const result = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (po.status !== 'draft') {
        const e = new Error('Only a draft can be recorded as a direct purchase');
        e.code = 'BAD_STATUS'; throw e;
      }
      const itemCount = await PurchaseOrderItem.count({ where: { purchase_order_id: po.id }, transaction: t });
      if (itemCount === 0) { const e = new Error('Purchase order has no items'); e.code = 'EMPTY_ITEMS'; throw e; }

      // ① 보냄 — 승인 게이트를 **거친다**(우회 금지). 승인 필요면 롤백(신고 플래그가 있으면 승인 대기로 신고만 남긴다).
      const needsApproval = await applySubmitGate(po, t, (pp, st, note, _x, ev) => (
        sendForApproval && st === 'pending_approval'
          ? appendTrackingEvent(pp, st, `${note} — marked as already paid (${method})`,
            { source: 'direct_purchase', method }, { ...(ev || {}), direct_claim: true })
          : appendTrackingEvent(pp, st, note, { source: 'direct_purchase', method: method || 'manual' }, ev)
      ), req.user);
      if (needsApproval) {
        if (!sendForApproval) {
          const e = new Error(po.entity_type === 'brand'
            ? 'This order needs Brand General approval. Mark as Sent → after approval use Receive & pay.'
            : '이 매장은 발주에 오너 승인이 필요합니다. Mark as Sent → 승인 후 이력에서 Receive & pay 하세요.');
          e.code = 'APPROVAL_REQUIRED'; throw e;
        }
        // 신고만 적는다 — 받음·결제(재고·금고·payment_status)는 오너 승인 순간에(approve 라우트가 같은 함수로) 기록한다.
        await po.update({
          direct_claim_method: method,
          direct_claim_at: paidAt || new Date(),
          direct_claim_by_user_id: req.user.id,
          direct_claim_note: reasonIn,
          direct_claim_kind: null,
        }, { transaction: t });
        claimed = true;
        return { po };
      }

      // ②③ 받음 + 결제 — 승인 때와 같은 함수(services/poDirectPurchase). 실패하면 ①까지 통째로 롤백된다.
      return completeDirectPurchase(po, {
        method,
        userId: req.user && req.user.id,
        reason: reasonIn,
        paidAt,
        note: `PO ${po.po_number} direct-purchase`,
        trackingSource: 'direct_purchase',
      }, t);
    });

    if (claimed) {
      // 승인 대기로 들어갔다 — 오너에게만 알린다(신고 한 줄은 메일이 direct_claim_* 을 보고 붙인다).
      //   판매자 통지·seller-order-created 는 내보내지 않는다(§G-5 — 승인 전 발주는 판매자에게 없다).
      setImmediate(() => fireOwnerApprovalPendingNotification(result.po));
      return res.json({ success: true, data: result.po, approval_pending: true });
    }

    // 커밋 뒤 — 판매자에게는 「받았다」만 알린다. 이미 받은 주문에 「확인해 주세요」는 무의미하므로
    //   fireSellerSubmittedNotification·fireBuyerConfirmNotification 은 보내지 않는다(Fable 판정).
    setImmediate(() => fireBuyerReceivedNotification(result.po));
    issueTradeInvoiceAfterCommit(result.po);
    emitPoEvent(req, result.po, 'seller-order-created');

    res.json({
      success: true,
      data: result.po,
      ...(result.movement ? { cash_movement_id: result.movement.id } : {}),
      ...(result.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'APPROVAL_REQUIRED') return res.status(400).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'EMPTY_ITEMS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/direct-purchase error:', err);
    res.status(500).json({ success: false, message: 'Failed to record direct purchase' });
  }
});

// POST /api/purchase-orders/:id/mark-received — 수령 완료 (간단 마킹, /receive 의 lite 버전)
//   /receive 는 품목별 수량 검증 + GeneralStock 업데이트가 있어 무거움. 단순 수령 확인용.
// ============================================
router.post('/purchase-orders/:id/mark-received', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }

    // 행 잠금 — 자동 완료(services/poAutoReceiveService)·다른 수령 길과 같은 순간에 겹쳐도 재고는 한 번(2026-10-30 Fable 게이트)
    const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
    if (!po) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }
    if (!checkPOOwnership(po, req)) { await t.rollback(); return res.status(404).json({ success: false, message: 'Not found' }); }
    // 수령은 **발주가 실제로 나간 뒤**에만 가능하다. 예전엔 received/cancelled 만 막아서
    // **승인 대기(pending_approval) 발주를 입고 처리로 끝낼 수** 있었다(승인 우회 — Fable 2026-07-13).
    if (!RECEIVABLE_STATUSES.includes(po.status)) {
      await t.rollback();
      return res.status(400).json({
        success: false,
        message: po.status === 'pending_approval'
          ? `Purchase order is awaiting ${approverLabel(po.entity_type)} approval`
          : `Cannot receive a ${po.status} purchase order`
      });
    }

    // 전량 수령 처리(라인 재고 반영 + 상태·시각·tracking)는 **services 단일 소스**를 쓴다(P4-3).
    // receive-and-pay 도 같은 함수를 부른다 — 절차를 두 벌로 적으면 다음에 한쪽만 바뀐다.
    const rcv = await markAllReceived(po, {
      userId: req.user.id,
      note: `PO ${po.po_number} mark-received`,
      trackingSource: 'mark_received_action',
    }, t);
    if (!rcv.ok) {
      await t.rollback();
      return res.status(400).json({ success: false, message: rcv.message });
    }

    await t.commit();
    // 2026-09-01(Q6): 구매자가 받았다는 사실을 판매자에게 알린다.
    // 판매자 재고는 "출고"에서만 빠지는데 구매자가 먼저 받는 경로가 실제로는 유일했다
    // → 알려주지 않으면 판매자 재고가 영영 안 빠진다. 발송 실패가 수령을 막지 않도록 non-blocking.
    setImmediate(() => fireBuyerReceivedNotification(po));
    // 거래 청구서 발행 — 이 경로가 매장이 실제로 쓰는 길인데 종전에 빠져 있었다.
    issueTradeInvoiceAfterCommit(po);
    res.json({ success: true, data: po });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('mark-received error:', err);
    res.status(500).json({ success: false, message: 'Failed to mark received' });
  }
});

router.post('/purchase-orders/:id/submit', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    // 본문 = services/purchaseOrderService.submitDraftInTx (정기 발주 스케줄러와 같은 길 — 2026-10-22)
    // 본문에 payment 가 있으면 «이미 결제함 · 아직 안 받음(선금)» — 보내기와 한 트랜잭션 (services/poPrepaid)
    const payment = parsePrepaidInput(req.body);
    let prepaid = null;
    po = await database.sequelize.transaction(async (t) => {
      const r = await submitDraftInTx(id, t, {
        canAccess: (p) => checkPOOwnership(p, req), actor: req.user,
        ...(payment ? { beforeGate: assertPrepayable } : {}),
      });
      if (payment) prepaid = await applyPrepaid(r.po, { needsApproval: r.needsApproval, payment, actor: req.user }, t);
      return r.po;
    });

    if (po.status === 'pending_approval') {
      // Do NOT notify seller yet — wait for Owner approval. Notify Owner instead.
      emitPoEvent(req, po, 'seller-order-updated');
      setImmediate(() => fireOwnerApprovalPendingNotification(po));
    } else {
      emitPoEvent(req, po, 'seller-order-created');
      // Notify seller asynchronously — don't block response
      setImmediate(() => fireSellerSubmittedNotification(po));
      setImmediate(() => fireBuyerConfirmNotification(po));
    }

    res.json({ success: true, data: po, ...prepaidResponse(prepaid) });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    if (err.code === 'EMPTY_ITEMS') return res.status(400).json({ success: false, message: err.message });
    if (err instanceof MinOrderError) return res.status(400).json(minOrderErrorBody(err));
    if (err instanceof InactiveSellerProductError) return res.status(400).json(inactiveSellerProductErrorBody(err));
    if (err instanceof BrandStockShortError) return res.status(400).json(brandStockShortErrorBody(err));
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/submit error:', err);
    res.status(500).json({ success: false, message: 'Failed to submit purchase order' });
  }
});

// ============================================
// 6. POST /api/purchase-orders/:id/mark-shipped
// ============================================
router.post('/purchase-orders/:id/mark-shipped', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (!checkPOOwnership(po, req)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    // External suppliers only — system supplier shipping must go through seller flow
    // (so SupplierProduct stock decrement + InventoryTransaction는 seller-orders.js 에서 처리)
    if (po.seller_type === 'supplier' && po.seller_entity_id) {
      const supplier = await SupplierCompany.findByPk(po.seller_entity_id, { attributes: ['is_system_registered'] });
      if (supplier && supplier.is_system_registered) {
        return res.status(403).json({
          success: false,
          message: 'System supplier orders must be shipped by the seller. Buyer mark-shipped is only allowed for external suppliers.'
        });
      }
    }
    if (po.status !== 'confirmed') {
      return res.status(400).json({
        success: false,
        message: 'Only confirmed orders can be marked shipped'
      });
    }

    const newTracking = appendTrackingEvent(po, 'shipped', 'Marked shipped by buyer', null, actorFields(req.user));
    const shippedNow = new Date();
    await po.update({ status: 'shipped', shipped_at: shippedNow, tracking_info: newTracking });
    // 품목별 발송 표시(2026-10-08) — 외부 공급업체는 한 번에 전부 보낸 것으로 줄에도 표시(재고 차감 없음, 전과 같음)
    await PurchaseOrderItem.update({ shipped_at: shippedNow }, { where: { purchase_order_id: po.id, shipped_at: null } });
    emitPoEvent(req, po, 'seller-order-updated');
    res.json({ success: true, data: po });
  } catch (err) {
    console.error('POST /api/purchase-orders/:id/mark-shipped error:', err);
    res.status(500).json({ success: false, message: 'Failed to mark shipped' });
  }
});

// ============================================
// 7. POST /api/purchase-orders/:id/receive
// ============================================
router.post('/purchase-orders/:id/receive', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    // 행 잠금(발주 행만) — 자동 완료·다른 수령 길과 겹쳐도 재고는 한 번(2026-10-30 Fable 게이트)
    const po = await PurchaseOrder.findByPk(id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }],
      lock: { level: t.LOCK.UPDATE, of: PurchaseOrder },
      transaction: t
    });
    if (!po) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    if (!checkPOOwnership(po, req)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    if (!RECEIVABLE_STATUSES.includes(po.status)) {
      await t.rollback();
      return res.status(400).json({
        success: false,
        message: po.status === 'pending_approval'
          ? `Purchase order is awaiting ${approverLabel(po.entity_type)} approval`
          : `Cannot receive a ${po.status} purchase order`
      });
    }

    const { items: receivedItems } = req.body;
    if (!Array.isArray(receivedItems) || receivedItems.length === 0) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'items array is required' });
    }

    // Map for fast lookup
    const itemMap = new Map();
    for (const it of po.items) itemMap.set(it.id, it);

    // ── 새 본문 «받은 양 하나만» (2026-12-25 Fable 설계 po-receive-different-qty §3-1) ──────────────
    //   { items: [{ item_id, quantity_received(0 이상), batch_no?, expiry_date?, shortfall_reason?, shortfall_note? }],
    //     remainder: 'open' | 'close', preview? }
    //   remainder 도 shortfall_reason 도 없으면 옛 본문 — 아래 옛 길을 한 글자도 바꾸지 않는다(재고 화면 Receive 가 쓴다).
    const simple = req.body.remainder !== undefined && req.body.remainder !== null
      || receivedItems.some(r => r && r.shortfall_reason);
    const remainder = simple ? (req.body.remainder || 'open') : null;
    const shortfalls = [];
    let closeMode = null;   // 'direct' 외부 업체 | 'seller_confirm' 계정 있는 판매자 (utils/poAmend.buyerCloseShortMode)
    if (simple) {
      const bad = async (code, message, http = 400) => { await t.rollback(); return res.status(http).json({ success: false, code, message }); };
      if (!['open', 'close'].includes(remainder)) return bad('BAD_REMAINDER', "remainder must be 'open' or 'close'");
      if (receivedItems.some(r => Array.isArray(r && r.splits))) return bad('BAD_BODY', 'splits cannot be combined with remainder');
      const targets = new Map(po.items.map(l => [Number(l.id), parseFloat(l.quantity_received) || 0]));
      const seen = new Set();
      let sum = 0;
      for (const r of receivedItems) {
        const itemId = parseInt(r && r.item_id, 10);
        const line = itemMap.get(itemId);
        const q = Math.round(Number(r && r.quantity_received) * 100) / 100;
        if (!line || seen.has(itemId) || !Number.isFinite(q) || q < 0) return bad('BAD_ITEM', 'Each line needs an item of this order (once) and a quantity of 0 or more');
        seen.add(itemId);
        const left = Math.round(((parseFloat(line.quantity_ordered) || 0) - targets.get(itemId)) * 100) / 100;
        if (q > left + 0.001) return bad('EXCEEDS_REMAINING', `item ${itemId}: total quantity ${q} exceeds remaining ${left}`);
        const reason = r.shortfall_reason || null;
        if (reason && !['short', 'damaged', 'wrong_item'].includes(reason)) return bad('BAD_REASON', `Invalid shortfall_reason: ${reason}`);
        r.quantity_received = q;
        targets.set(itemId, Math.round((targets.get(itemId) + q) * 100) / 100);
        sum += q;
        if (reason && q < left) {
          shortfalls.push({
            item_id: itemId, name: line.description || null, unit: line.unit || null, reason,
            quantity: Math.round((left - q) * 100) / 100,
            note: r.shortfall_note ? sanitizeString(String(r.shortfall_note)).slice(0, 500) : null
          });
        }
      }
      if (remainder === 'close') {
        if (seen.size !== po.items.length) return bad('CLOSE_NEEDS_ALL_LINES', 'Closing the order needs a received quantity for every line');
        const isExternal = isExternalSeller(await resolveSellers([po]), po.seller_type, po.seller_entity_id);
        const returns = await PurchaseOrderReturn.findAll({
          where: { purchase_order_id: po.id }, attributes: ['purchase_order_item_id', 'quantity', 'status'], transaction: t
        });
        const { block, mode } = buyerCloseShortMode(po, po.items, { isExternal, targets, returns });
        if (block) return bad(block.code, block.message, block.http);
        closeMode = mode;
      } else if (sum <= 0) {
        // 받은 것이 없으면 이유가 있어도 상태를 바꾸지 않는다 — «일부 수령 · 받은 양 0» 은 취소도 끝내기도 안 되는 막다른 길이었다(Fable gate R1)
        return bad('NOTHING_RECEIVED', 'Enter at least one received quantity');
      }
      if (req.body.preview === true) {
        const data = closeMode === 'direct' ? previewClose(po, po.items, targets)
          : closeMode === 'seller_confirm' ? await previewClaim(po, po.items, targets, t)
          : { total_before: Number(po.total_amount) || 0, total_after: Number(po.total_amount) || 0 };
        await t.rollback();
        return res.json({ success: true, data });
      }
      // 모자란 이유는 줄 모양(재료·재고아이템·메뉴)과 무관하게 여기서 적는다. 반품 행은 만들지 않는다 —
      //   들어온 적 없는 양이라 반품 승인이 구매자 재고를 되돌리면 틀린다.
      for (const s of shortfalls) {
        await PurchaseOrderItem.update({
          discrepancy_reason: s.reason, discrepancy_note: s.note,
          discrepancy_reported_at: new Date(), discrepancy_reported_by_user_id: req.user.id
        }, { where: { id: s.item_id }, transaction: t });
      }
    }

    const affectedIngredientIds = new Set();
    const autoReturns = [];          // Sprint 7: damaged/wrong_item auto-generated
    const discrepancyLines = [];      // Sprint 7: short/pending 보고만

    // Sprint 7: each item can have splits[] — backward compat with quantity_received-only payload
    // - Old payload: { item_id, quantity_received, unit_cost?, batch_no?, expiry_date? }
    // - New payload: { item_id, splits: [{ quantity, reason, unit_cost?, batch_no?, expiry_date?, discrepancy_note? }, ...] }
    const normalizeItemPayload = (r) => {
      if (Array.isArray(r.splits)) return r.splits.map(s => ({
        quantity: parseFloat(s.quantity),
        reason: s.reason ?? null,
        unit_cost: s.unit_cost,
        batch_no: s.batch_no,
        expiry_date: s.expiry_date,
        discrepancy_note: s.discrepancy_note
      }));
      // Legacy single-split (정상 수령) — backward compat
      return [{
        quantity: parseFloat(r.quantity_received),
        reason: null,
        unit_cost: r.unit_cost,
        batch_no: r.batch_no,
        expiry_date: r.expiry_date
      }];
    };

    for (const r of receivedItems) {
      const itemId = parseInt(r.item_id, 10);
      if (!Number.isFinite(itemId)) {
        await t.rollback();
        return res.status(400).json({ success: false, message: 'item_id is required' });
      }
      const item = itemMap.get(itemId);
      if (!item) {
        await t.rollback();
        return res.status(400).json({
          success: false, message: `item_id ${itemId} does not belong to this PO`
        });
      }

      if (simple && r.quantity_received === 0) continue;   // 하나도 못 받은 줄 — 이유는 위에서 적었다

      const splits = normalizeItemPayload(r);
      const totalSplitQty = splits.reduce((sum, s) => sum + (Number.isFinite(s.quantity) ? s.quantity : 0), 0);
      if (!(totalSplitQty > 0)) {
        await t.rollback();
        return res.status(400).json({ success: false, message: `item ${itemId}: total split quantity must be > 0` });
      }

      // Validate Σ split.quantity ≤ remaining
      const ordered = parseFloat(item.quantity_ordered) || 0;
      const alreadyReceived = parseFloat(item.quantity_received) || 0;
      const remaining = ordered - alreadyReceived;
      if (totalSplitQty > remaining + 0.001) {
        await t.rollback();
        return res.status(400).json({
          success: false,
          message: `item ${itemId}: total quantity ${totalSplitQty} exceeds remaining ${remaining}`
        });
      }

      // Validate reason ENUM
      const ALLOWED = new Set([null, 'short', 'damaged', 'wrong_item', 'pending']);
      for (const s of splits) {
        if (!ALLOWED.has(s.reason)) {
          await t.rollback();
          return res.status(400).json({ success: false, message: `Invalid discrepancy_reason: ${s.reason}` });
        }
        if (!(s.quantity > 0)) {
          await t.rollback();
          return res.status(400).json({ success: false, message: 'Each split requires quantity > 0' });
        }
      }

      // 문제분(파손·오배송 → 자동 반품 / 부족·보류 → 줄에 기록) — 매장 재료 줄과 BG 재고아이템 줄이 **같은 블록**을 쓴다
      //   (2026-10-09 Fable 판정 C-1 #1). 예전 BG 줄은 정상분만 처리하고 나머지를 조용히 버려, 반품도 기록도 없이
      //   발주가 partial_received 에 영원히 머물렀다(화면은 5버튼·«자동 반품» 안내를 그대로 보여 줬다). 재고는 안 건드린다.
      const recordDiscrepancy = async (split, fallbackUnit) => {
        const qty = split.quantity;
        const reason = split.reason;
        if (reason === 'damaged' || reason === 'wrong_item') {
          const sourceEvent = reason === 'damaged' ? 'receive_damage' : 'receive_wrong_item';
          const ar = await PurchaseOrderReturn.create({
            purchase_order_id: po.id,
            purchase_order_item_id: item.id,
            // 발주 라인과 같은 모양으로 — BG 본사 라인은 ingredient_id 가 없다(예전엔 500)
            ingredient_id: item.ingredient_id,
            product_ingredient_id: item.product_ingredient_id || null,
            quantity: qty,
            unit: item.unit || fallbackUnit,
            unit_price: parseFloat(item.unit_price) || 0,
            reason: split.discrepancy_note || `Auto-generated: ${reason} on receive`,
            status: 'requested',
            requested_by_user_id: req.user.id,
            auto_generated: true,
            source_event: sourceEvent
          }, { transaction: t });
          autoReturns.push({
            id: ar.id, item_id: item.id, ingredient_id: item.ingredient_id,
            product_ingredient_id: item.product_ingredient_id || null,
            quantity: qty, reason
          });
        } else if (reason === 'short' || reason === 'pending') {
          // 보고만 — discrepancy 컬럼 update
          await PurchaseOrderItem.update({
            discrepancy_reason: reason,
            discrepancy_note: split.discrepancy_note || null,
            discrepancy_reported_at: new Date(),
            discrepancy_reported_by_user_id: req.user.id
          }, { where: { id: item.id }, transaction: t });
          discrepancyLines.push({ item_id: item.id, quantity: qty, reason });
        }
      };

      // 레시피 없는 프로덕트 수령 — 정상분만 프로덕트 수량에 더한다(2026-09-01).
      // 재고 반영은 applyReceipt 단일 소스(P4-2). 파손·부족분은 재고에 안 넣는다(재료 경로와 같은 규칙).
      if (item.product_id || item.brand_product_id) {
        let normalP = 0;
        for (const split of splits) {
          if (split.reason !== null) continue;
          normalP = Math.round((normalP + split.quantity) * 100) / 100;
          const r = await applyReceipt({
            item, po, quantity: split.quantity, userId: req.user.id, t,
            note: `PO ${po.po_number} receive`
          });
          if (!r.ok) { await t.rollback(); return res.status(400).json({ success: false, message: r.message }); }
        }
        // 라인 수령량은 applyReceipt 가 이미 썼다(2026-09-03 단일화) — 여기서 또 쓰면 이중 가산.
        continue;
      }

      // BG 재고아이템(ProductIngredient) 수령 — 정상분만 재고 반영 (split/damage 미적용, RA Ingredient 경로와 분리)
      if (item.product_ingredient_id) {
        // 행을 잠그고(FIFO 차감 경합 방지) 같은 인스턴스를 split 마다 물려준다 — 재고 반영은 applyReceipt(P4-2).
        const pIng = await ProductIngredient.findByPk(item.product_ingredient_id, { lock: t.LOCK.UPDATE, transaction: t });
        if (!pIng) {
          await t.rollback();
          return res.status(400).json({ success: false, message: `Product ingredient ${item.product_ingredient_id} not found` });
        }
        let normalB = 0;
        for (const split of splits) {
          // 재고는 정상분만. 문제분은 매장 줄과 같은 블록으로 반품·기록(2026-10-09 Fable C-1 #1)
          if (split.reason !== null) { await recordDiscrepancy(split, pIng.unit); continue; }
          normalB = Math.round((normalB + split.quantity) * 100) / 100;
          const r = await applyReceipt({
            item, po, quantity: split.quantity, userId: req.user.id, t,
            note: `PO ${po.po_number} receive`, pIng
          });
          if (!r.ok) { await t.rollback(); return res.status(400).json({ success: false, message: r.message }); }
        }
        // 라인 수령량은 applyReceipt 가 이미 썼다(2026-09-03 단일화) — 여기서 또 쓰면 이중 가산.
        continue;
      }

      // Lock ingredient row to prevent race with FIFO deduction
      const ingredient = await Ingredient.findByPk(item.ingredient_id, {
        lock: t.LOCK.UPDATE,
        transaction: t
      });
      if (!ingredient) {
        await t.rollback();
        return res.status(400).json({
          success: false, message: `Ingredient ${item.ingredient_id} not found`
        });
      }

      const conv = parseFloat(item.unit_conversion) || 1;
      let currentStock = po.entity_type === 'restaurant'
        ? await stockFor(ingredient, po.entity_id, t)
        : parseFloat(ingredient.current_stock) || 0;
      let normalQtyTotal = 0;             // sum of split.quantity where reason === null
      let lastDiscrepancyReason = null;   // 마지막 short/pending split 기록 — UI에서 표시용

      // ─── Sprint 7: process splits ───────────────────────
      for (const split of splits) {
        const qty = split.quantity;
        const reason = split.reason;

        if (reason === null) {
          // 정상 수령 — 배치 + 원장 + 가중평균원가 + 오버레이. 전부 applyReceipt 단일 소스(P4-2).
          //   split 사이에서 currentStock 을 물려준다(한 라인에 정상분이 여러 번 올 수 있다).
          normalQtyTotal = Math.round((normalQtyTotal + qty) * 100) / 100;
          const r = await applyReceipt({
            item, po, quantity: qty, userId: req.user.id, t,
            note: `PO ${po.po_number} receive`,
            unitCost: split.unit_cost != null ? parseFloat(split.unit_cost) : null,
            batchNumber: split.batch_no || null,
            expiryDate: split.expiry_date || null,
            ingredientRow: ingredient,
            currentStock,
          });
          if (!r.ok) { await t.rollback(); return res.status(400).json({ success: false, message: r.message }); }
          currentStock = r.stockAfter;
        } else {
          // 파손·오배송 → 자동 반품 / 부족·보류 → 줄에 기록 (공용 블록 — BG 재고아이템 줄과 같음)
          await recordDiscrepancy(split, ingredient.unit);
          if (reason === 'short' || reason === 'pending') lastDiscrepancyReason = reason;
        }
      }

      // 라인 수령량은 `applyReceipt` 가 이미 썼다(2026-09-03 단일화). 여기서 다시 쓰면
      // 같은 수량이 두 번 더해진다. 아래 allReceived 판정이 최신값을 읽도록 다시 읽기만 한다.
      if (normalQtyTotal > 0) {
        await item.reload({ transaction: t });
      }
      // (legacy block removed — splits 처리로 대체됨 below)
      affectedIngredientIds.add(item.ingredient_id);
    }

    // Determine PO completion status
    const allReceived = po.items.every(it =>
      (parseFloat(it.quantity_received) || 0) >= (parseFloat(it.quantity_ordered) || 0)
    );

    const newStatus = allReceived ? 'received' : 'partial_received';
    let claimOpened = false;
    if (closeMode === 'direct') {
      await closeWithReceivedInTx(po, { user: req.user, shortfalls }, t);
    } else if (closeMode === 'seller_confirm') {
      claimOpened = await openClaimInTx(po, { user: req.user }, t);
    } else {
      const newTracking = appendTrackingEvent(po, newStatus,
        allReceived ? 'Order received in full' : 'Order partially received', null,
        { ...actorFields(req.user), ...(shortfalls.length ? { shortfalls } : {}) });
      const updates = allReceived
        ? { status: 'received', received_at: new Date(), tracking_info: newTracking }
        : { status: 'partial_received', tracking_info: newTracking };
      await po.update(updates, { transaction: t });
    }

    // Resolve stock alerts (best-effort, restaurant-scoped — Sprint 7: brand/foodcourt 미지원, restaurant only)
    if (po.entity_type === 'restaurant' && affectedIngredientIds.size > 0) {
      await StockAlert.update(
        { is_resolved: true, resolved_at: new Date() },
        {
          where: {
            restaurant_id: po.entity_id,
            ingredient_id: { [Op.in]: Array.from(affectedIngredientIds) },
            is_resolved: false
          },
          transaction: t
        }
      );
    }

    await t.commit();

    const updated = await PurchaseOrder.findByPk(po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }]
    });

    // Sprint 5: emit realtime event to seller + buyer rooms
    emitPoEvent(req, updated, 'seller-order-updated');

    // Sprint 7: response includes auto_returns + discrepancy_lines for UI feedback
    res.locals.sprint7Extra = { auto_returns: autoReturns, discrepancy_lines: discrepancyLines };

    // Sprint 4: 전량 수령이면 거래 청구서 자동 발행 (헬퍼 = 세 경로 공용)
    issueTradeInvoiceAfterCommit(updated);

    // 2026-09-01(Q6): mark-received 와 같은 규칙 — 구매자 수령을 판매자에게 알린다
    //   부족 신고가 열렸으면 «받음» 대신 «확인해 주세요» 한 통(두 통 금지 · 2026-12-25 D63)
    setImmediate(() => (claimOpened ? fireShortClaimNotification(updated) : fireBuyerReceivedNotification(updated)));
    res.json({
      success: true,
      data: updated,
      auto_returns: autoReturns,
      discrepancy_lines: discrepancyLines
    });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/purchase-orders/:id/receive error:', err);
    res.status(500).json({ success: false, message: 'Failed to receive purchase order' });
  }
});

// ============================================
// Sprint 7 — PUT /api/purchase-orders/:id/items/:itemId/discrepancy
// 사후 차이 보고/변경 (예: pending → damaged 발견)
// ============================================
router.put('/purchase-orders/:id/items/:itemId/discrepancy', async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const id = parseInt(req.params.id, 10);
    const itemId = parseInt(req.params.itemId, 10);
    if (!Number.isFinite(id) || !Number.isFinite(itemId)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Not found' });
    }

    const po = await PurchaseOrder.findByPk(id, { transaction: t });
    if (!po || !checkPOOwnership(po, req)) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Not found' });
    }

    const item = await PurchaseOrderItem.findByPk(itemId, { transaction: t });
    if (!item || item.purchase_order_id !== po.id) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const ALLOWED = new Set([null, 'short', 'damaged', 'wrong_item', 'pending']);
    const reason = req.body?.reason ?? null;
    if (!ALLOWED.has(reason)) {
      await t.rollback();
      return res.status(400).json({ success: false, message: `Invalid reason: ${reason}` });
    }
    const note = (req.body?.note != null) ? String(req.body.note).slice(0, 500) : null;
    const qty = req.body?.quantity != null ? parseFloat(req.body.quantity) : null;

    // Update line discrepancy fields
    await PurchaseOrderItem.update({
      discrepancy_reason: reason,
      discrepancy_note: note,
      discrepancy_reported_at: reason ? new Date() : null,
      discrepancy_reported_by_user_id: reason ? req.user.id : null
    }, { where: { id: itemId }, transaction: t });

    // damaged/wrong_item으로 사후 변경 시 auto-return 자동 생성 (qty 필수)
    let autoReturn = null;
    if ((reason === 'damaged' || reason === 'wrong_item') && qty > 0) {
      const sourceEvent = reason === 'damaged' ? 'receive_damage' : 'receive_wrong_item';
      autoReturn = await PurchaseOrderReturn.create({
        purchase_order_id: po.id,
        purchase_order_item_id: itemId,
        // 발주 라인과 같은 모양으로 — BG 본사 라인은 ingredient_id 가 없다(예전엔 500)
        ingredient_id: item.ingredient_id,
        product_ingredient_id: item.product_ingredient_id || null,
        quantity: qty,
        unit: item.unit,
        unit_price: parseFloat(item.unit_price) || 0,
        reason: note || `Auto-generated (post-receive): ${reason}`,
        status: 'requested',
        requested_by_user_id: req.user.id,
        auto_generated: true,
        source_event: sourceEvent
      }, { transaction: t });
    }

    await t.commit();
    emitPoEvent(req, po, 'seller-order-updated');
    res.json({
      success: true,
      data: { item_id: itemId, reason, note, quantity: qty },
      auto_return: autoReturn ? { id: autoReturn.id, quantity: qty, reason } : null
    });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('PUT discrepancy error:', err);
    res.status(500).json({ success: false, message: 'Failed to update discrepancy' });
  }
});

// ============================================
// 8. POST /api/purchase-orders/:id/cancel
// ============================================
router.post('/purchase-orders/:id/cancel', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Purchase order not found' });
    }
    const reason = req.body.reason ? sanitizeString(String(req.body.reason)) : null;
    let cancelDrawerSkipped = false;   // 열린 시프트가 없어 드로어로 되돌리지 못한 경우 안내용
    po = await database.sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      // pending_approval 도 철회 가능 — 오너가 반려할 때까지 묶여 있으면 안 된다
      if (!['draft', 'submitted', 'pending_approval'].includes(locked.status)) {
        const e = new Error(`Cannot cancel order in status '${locked.status}'. Use returns flow after delivery.`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      // 오너가 소유 매장 전환으로 취소하면 기록에 «Owner» 로 남긴다(2026-10-04 §6) — 누가 취소했는지 추적.
      const who = req.buyerIsOwnerView ? 'Owner' : 'buyer';
      const tracking = appendTrackingEvent(locked, 'cancelled', reason ? `Cancelled by ${who}: ${reason.slice(0, 200)}` : `Cancelled by ${who}`, null, actorFields(req.user));
      await locked.update({
        status: 'cancelled',
        cancelled_at: new Date(),
        cancelled_reason: reason,
        tracking_info: tracking
      }, { transaction: t });
      // 낸 돈이 있으면 되돌린다 — **삭제가 아니라 반대 방향 이동**(감사 기록 보존, P4-3).
      // 안 낸 발주면 noop 이라 취소 흐름 자체는 그대로다.
      const rev = await reversePayment(locked, { userId: req.user && req.user.id, reason: `Cancelled PO ${locked.po_number}` }, t);
      if (rev.drawerSkipped) cancelDrawerSkipped = true;
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');

    res.json({ success: true, data: po, ...(cancelDrawerSkipped ? { drawerSkipped: true } : {}) });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    if (err.code === 'MULTIPLE_OPEN_SHIFTS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/cancel error:', err);
    res.status(500).json({ success: false, message: 'Failed to cancel purchase order' });
  }
});

// ============================================
// DELETE /api/purchase-orders/:id — DRAFT 전용 폐기(완전 삭제). 2026-06-22 (Irene)
// staging 은 cart 가 아니라 "발송 전 draft 검토" 영역인데, 카트 제출마다 draft 가 쌓이기만 하고
// 개별 제거 수단이 없었다. cancel 은 'cancelled' 기록을 남겨 history 를 더럽히므로, 발송 안 한
// draft 는 라인아이템과 함께 완전 삭제한다. draft 외 상태는 거부(발송된 PO 는 cancel/returns 사용).
// owner-scoped (checkPOOwnership) — 남의 PO 는 404.
// ============================================
router.delete('/purchase-orders/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });
    // 본문 = utils/poDiscard 한 곳(오너 «반려하고 삭제» 와 같은 손). 결제·입고 기록이 있으면 409 PO_HAS_HISTORY.
    await database.sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, {
        lock: t.LOCK.UPDATE, include: [{ model: PurchaseOrderItem, as: 'items' }], transaction: t
      });
      if (!locked || !checkPOOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      await discardDraftPo(locked, t, { actor: req.user, note: 'Discarded by buyer' });
    });
    res.json({ success: true });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('DELETE /api/purchase-orders/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to discard purchase order' });
  }
});

// ============================================
// DELETE /api/purchase-orders/:id/items/:itemId — DRAFT PO 의 개별 품목 삭제. 2026-06-22 (Irene)
// 총액 재계산. 마지막 품목 삭제 시 빈 PO 는 함께 삭제(빈 발주서 방지). draft 전용 + owner-scoped.
// ============================================
router.delete('/purchase-orders/:id/items/:itemId', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const itemId = parseInt(req.params.itemId, 10);
    if (!Number.isFinite(id) || !Number.isFinite(itemId)) return res.status(404).json({ success: false, message: 'Not found' });
    const out = await database.sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkPOOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (po.status !== 'draft') { const e = new Error(`Only draft order items can be removed (status '${po.status}').`); e.code = 'BAD_STATUS'; throw e; }
      const item = await PurchaseOrderItem.findOne({ where: { id: itemId, purchase_order_id: id }, transaction: t });
      if (!item) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      await item.destroy({ transaction: t });
      const remaining = await PurchaseOrderItem.findAll({ where: { purchase_order_id: id }, transaction: t });
      if (remaining.length === 0) {
        await po.destroy({ transaction: t });
        return { po_deleted: true };
      }
      // 품목이 줄었으니 배송비 규칙도 다시 본다 — 기준 미만으로 떨어지면 배송비가 붙는다.
      const totals = await computeTotalsWithDelivery(remaining, po, { orderCurrency: po.currency });
      await po.update({
        subtotal: totals.subtotal,
        tax_amount: totals.tax_amount,
        delivery_fee: totals.delivery_fee,
        delivery_fee_basis: totals.delivery_fee_basis,
        total_amount: totals.total_amount
      }, { transaction: t });
      return { po_deleted: false, total_amount: totals.total_amount, delivery_fee: totals.delivery_fee };
    });
    res.json({ success: true, data: out });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    console.error('DELETE /api/purchase-orders/:id/items/:itemId error:', err);
    res.status(500).json({ success: false, message: 'Failed to remove item' });
  }
});

// ============================================
// POST /api/purchase-orders/consolidate-drafts — 같은 공급업체(buyer+seller)의 draft PO 들을
// 하나로 합친다(가장 오래된 PO 로 품목 이동 + 총액 누적, 나머지 삭제). 2026-06-22 (Irene
// "같은 공급업체는 합쳐라"). 발주 전(draft) 만 — 제출된 PO 는 손대지 않음. owner-scoped.
// 이후 카트 제출(bulk mergeDraft)이 단일 draft 를 유지한다.
// ============================================
router.post('/purchase-orders/consolidate-drafts', async (req, res) => {
  try {
    if (!req.buyerEntity) return res.status(400).json({ success: false, message: 'Buyer context required' });
    const { Op } = require('sequelize');
    const result = await database.sequelize.transaction(async (t) => {
      const drafts = await PurchaseOrder.findAll({
        where: { entity_type: req.buyerEntity.type, entity_id: req.buyerEntity.id, status: 'draft' },
        order: [['created_at', 'ASC']],
        lock: t.LOCK.UPDATE, transaction: t
      });
      // group by seller_type:seller_entity_id
      const groups = {};
      for (const d of drafts) {
        const key = `${d.seller_type}:${d.seller_entity_id == null ? 'null' : d.seller_entity_id}`;
        (groups[key] = groups[key] || []).push(d);
      }
      let mergedGroups = 0, removed = 0;
      for (const key of Object.keys(groups)) {
        const list = groups[key];
        if (list.length < 2) continue;
        const primary = list[0]; // oldest
        // 지워지는 초안의 «재고에서 담음» 기록은 남는 초안으로 옮긴다(2026-11-10 Fable 설계 §1-2)
        const evOf = (p) => (p.tracking_info && typeof p.tracking_info === 'object' && Array.isArray(p.tracking_info.events)) ? p.tracking_info.events : [];
        const moved = [];
        for (let i = 1; i < list.length; i++) {
          const dup = list[i];
          moved.push(...evOf(dup).filter(e => e && e.source === 'stock'));
          await PurchaseOrderItem.update({ purchase_order_id: primary.id }, { where: { purchase_order_id: dup.id }, transaction: t });
          // 어디로 합쳐졌는지 남긴다 — 옛 번호로 연 상세가 남은 초안으로 간다(GET /purchase-orders/:id · PO_MERGED)
          const dupInfo = (dup.tracking_info && typeof dup.tracking_info === 'object' && !Array.isArray(dup.tracking_info)) ? dup.tracking_info : {};
          await dup.update({ tracking_info: { ...dupInfo, merged_into: primary.id } }, { transaction: t });
          await dup.destroy({ transaction: t });
          removed++;
        }
        if (moved.length) {
          const base = (primary.tracking_info && typeof primary.tracking_info === 'object' && !Array.isArray(primary.tracking_info)) ? { ...primary.tracking_info } : {};
          const events = [...evOf(primary), ...moved].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
          await primary.update({ tracking_info: { ...base, events } }, { transaction: t });
        }
        // 반려된 초안이 섞이면 반려 표시(사유)를 남는 초안이 이어받는다 — 표시 없이 다시 올라가지 않게 (2027-01-01 §G-10)
        if (!primary.rejected_at) {
          const rej = list.slice(1).filter(d => d.rejected_at).sort((a, b) => new Date(b.rejected_at) - new Date(a.rejected_at))[0];
          if (rej) await primary.update({ rejected_by_user_id: rej.rejected_by_user_id, rejected_at: rej.rejected_at, rejected_reason: rej.rejected_reason }, { transaction: t });
        }
        // recompute primary total from all its items
        const items = await PurchaseOrderItem.findAll({ where: { purchase_order_id: primary.id }, transaction: t });
        const totals = await computeTotalsWithDelivery(items, primary, { orderCurrency: primary.currency });
        await primary.update({
          subtotal: totals.subtotal,
          tax_amount: totals.tax_amount,
          delivery_fee: totals.delivery_fee,
          delivery_fee_basis: totals.delivery_fee_basis,
          total_amount: totals.total_amount
        }, { transaction: t });
        mergedGroups++;
      }
      return { mergedGroups, removed };
    });
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('POST /api/purchase-orders/consolidate-drafts error:', err);
    res.status(500).json({ success: false, message: 'Failed to consolidate drafts' });
  }
});

module.exports = router;
