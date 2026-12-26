'use strict';
/**
 * 보낸 양 정정의 몸통 — 판매자 «출고 뒤 정정»(seller-orders correct-delivery)에서 그대로 뽑았다
 *   (2026-12-25 Fable 설계 .claude/fable-design-20261225-po-short-seller-confirm.md §3-3).
 * 부족 신고 «신고대로 반영»(services/poShortClaim)이 같은 함수를 쓴다 — 줄·총액·재고·청구서 고치는 길은 하나다.
 * 호출부가 ①PO·청구서 행을 잠그고 ②판정(sellerCorrectionBlock / shortClaimSettlement)을 통과시킨 뒤 부른다.
 */
const num = (v) => parseFloat(v) || 0;
const fail = (code, message, http = 400) => { const e = new Error(message); e.code = code; e.http = http; return e; };

/**
 * @param wanted              Map<item_id, 새 수량(0 = 줄 삭제)> — 바뀌는 줄만
 * @param restoreSellerStock  줄어든 만큼 판매자 재고를 되돌릴지(기본 true — 안 보낸 물건)
 * @param event               이력 이벤트 {status, note, extra}
 */
async function correctDeliveredInTx({
  po, invoice, lines, wanted, reason, source = 'seller_correction', restoreSellerStock: restore = true, user, event
}, t) {
  const { sequelize } = require('../config/database');
  const { PurchaseOrderReturn } = require('../models');
  const { serviceLineIdsOf } = require('../utils/orderFulfillment');
  const { reverseBuyerStock, restoreSellerStock } = require('./poStockReversal');
  const { lowerLineInTx, loweredTotals } = require('./poReceiveClose');
  const { appendTrackingEvent, actorFields } = require('./poRealtimeService');
  const userId = user?.id || user?.userId || null;
  const userName = user?.full_name || user?.username || null;
  const byId = new Map(lines.map(l => [Number(l.id), l]));

  if (lines.length - [...wanted.values()].filter(q => q === 0).length < 1) throw fail('NO_LINES', 'To remove every item, cancel the order instead');

  const rets = await PurchaseOrderReturn.findAll({
    where: { purchase_order_item_id: [...wanted.keys()] }, attributes: ['purchase_order_item_id', 'quantity', 'status'], transaction: t
  });
  for (const [itemId, q] of wanted) {
    const mine = rets.filter(r => Number(r.purchase_order_item_id) === itemId);
    const open = mine.filter(r => ['requested', 'approved'].includes(r.status)).reduce((s, r) => s + num(r.quantity), 0);
    if (open > q + 0.005 || (q === 0 && mine.length > 0)) {
      throw fail('LINE_HAS_RETURNS', `Returns on this line total ${Math.round(open * 100) / 100} — the quantity cannot go below that`);
    }
  }

  // ── 줄마다 재고·수량 (§3-1 ⑤) ─────────────────────
  const svc = await serviceLineIdsOf(sequelize, po.id, t);
  const legacyAllShipped = !!po.shipped_at && !lines.some(l => l.shipped_at);
  const note = `Correction on PO ${po.po_number} — shipped less than ordered: ${reason.slice(0, 200)}`;
  const sellerRestored = [];
  const buyerReversed = [];
  const changes = [];
  for (const [itemId, nq] of wanted) {
    const item = byId.get(itemId);
    const oldQ = num(item.quantity_ordered);
    const isService = svc.has(itemId);
    const shipped = !!item.shipped_at || legacyAllShipped;
    const deltaOrdered = Math.round((oldQ - nq) * 1000) / 1000;
    if (restore && shipped && !isService && deltaOrdered > 0) {
      const ok = await restoreSellerStock({
        po, item, qty: deltaOrdered, t, userId, note,
        ledgerType: 'adjustment', reasonCode: 'seller_correction', supplierReason: 'po_correction'
      });
      if (ok) sellerRestored.push({ item_id: itemId, qty: deltaOrdered });
    }
    const recv = num(item.quantity_received);
    let newRecv = recv;
    if (recv > nq + 0.005) {
      if (!isService) {
        const r = await reverseBuyerStock({
          po, item, qty: Math.round((recv - nq) * 1000) / 1000, unitPrice: item.unit_price, t, userId, note,
          ledgerType: 'adjustment', reasonCode: 'seller_correction'
        });
        if (r) buyerReversed.push({ item_id: itemId, qty: Math.round((recv - nq) * 1000) / 1000, moved: r.moved });
      }
      newRecv = nq;
    }
    changes.push(await lowerLineInTx(item, nq, newRecv, t));
    if (nq === 0) byId.delete(itemId);
  }

  // ── 총액 — 배송비·세금 그대로 (computeTotalsWithDelivery 금지 · §2-1) ──
  const remaining = [...byId.values()];
  const totals = loweredTotals(po, remaining);
  const totalBefore = num(po.total_amount);
  const totalAfter = num(totals.total_amount);

  // ── 청구서 다시 쓰기 (§3-1 ⑧) ──────────────────────
  let invOut = null;
  if (invoice) {
    const { rewriteTradeInvoiceInTx } = require('./tradeInvoiceRewrite');   // 일부 배송 나누기와 공용 (2026-12-25)
    invOut = await rewriteTradeInvoiceInTx({
      invoice, po, lines: remaining, source, userId, userName,
      reason: `Delivered quantities corrected by seller — PO ${po.po_number}: ${reason.slice(0, 300)}`
    }, t);
  }

  const tracking = appendTrackingEvent(
    po, event?.status || 'corrected', event?.note || `Delivered quantities corrected by seller: ${reason.slice(0, 200)}`, null,
    {
      changes, reason, by_user_id: userId, ...actorFields(user), total_before: totalBefore, total_after: totalAfter,
      source, seller_stock_restored: sellerRestored, buyer_stock_reversed: buyerReversed,
      invoice_id: invOut ? invOut.id : null,
      invoice_total_before: invOut ? invOut.total_before : null,
      invoice_total_after: invOut ? invOut.total_after : null,
      delivery_fee_kept: true,
      ...(event?.extra || {})
    }
  );
  // 부족 신고가 열려 있던 주문의 모든 줄이 받은 양까지 내려왔으면 신고는 반영된 것 — 여기 한 곳에서 닫는다(보통 정정·신고 반영 공용)
  const claimDone = po.short_claim_state === 'open'
    && remaining.every(l => num(l.quantity_ordered) <= num(l.quantity_received) + 0.005);
  // ⚠ status 는 바꾸지 않는다 — 'corrected' 는 이력 이벤트 이름일 뿐이다(amend 의 'amended' 와 같다).
  await po.update({
    subtotal: totals.subtotal, total_amount: totals.total_amount, tracking_info: tracking,
    ...(claimDone ? {
      short_claim_state: 'accepted', short_claim_resolved_at: new Date(),
      short_claim_amount: Math.round((totalBefore - totalAfter) * 100) / 100
    } : {})
  }, { transaction: t });

  return { po, invoice, changes, reason, totalBefore, totalAfter, invOut, sellerRestored, buyerReversed };
}

module.exports = { correctDeliveredInTx };
