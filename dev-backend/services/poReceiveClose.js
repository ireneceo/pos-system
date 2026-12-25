'use strict';
/**
 * 주문을 «실제 양» 으로 낮추기 — 줄·총액·이력 diff 공용 조각 + 구매자 «받은 만큼으로 끝내기»
 *   (2026-12-25 Fable 설계 .claude/fable-design-20261225-po-receive-different-qty.md §3-2).
 *
 * lowerLineInTx · loweredTotals 는 판매자 «출고 뒤 정정»(seller-orders correct-delivery)에서 그대로 뽑은 것이라
 * 두 길이 같은 줄 모양·같은 총액식을 쓴다. 배송비·세금은 다시 계산하지 않는다(computeTotalsWithDelivery 금지).
 */
const { lineTotalOf } = require('../utils/poAmend');
const { computePurchaseOrderTotals } = require('../utils/purchaseOrderTotals');
const { appendTrackingEvent, actorFields } = require('./poRealtimeService');

const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round(n * 100) / 100;

const snapLine = (l, qty) => ({
  name: l.description || null, quantity: qty, unit: l.unit || null,
  unit_price: num(l.unit_price), line_total: lineTotalOf(qty, num(l.unit_price))
});

/** 줄 하나를 nq 로 낮춘다(0 = 줄 삭제). 이력용 diff 를 돌려준다. 재고는 건드리지 않는다. */
async function lowerLineInTx(item, nq, quantityReceived, t) {
  const oldQ = num(item.quantity_ordered);
  const change = nq === 0
    ? { type: 'removed', before: snapLine(item, oldQ), after: null }
    : { type: 'changed', before: snapLine(item, oldQ), after: snapLine(item, nq) };
  if (nq === 0) {
    await item.destroy({ transaction: t });
  } else {
    await item.update({
      quantity_ordered: nq, line_total: lineTotalOf(nq, num(item.unit_price)), quantity_received: quantityReceived
    }, { transaction: t });
  }
  return change;
}

/** 남은 줄로 총액 — 배송비·세금은 주문 값 그대로 */
const loweredTotals = (po, lines) =>
  computePurchaseOrderTotals(lines, { delivery_fee: po.delivery_fee, tax_amount: po.tax_amount });

/** 끝내기 미리보기 — 실제 끝내기와 같은 총액식(화면은 식을 갖지 않는다). targets: Map<item_id, 끝낸 뒤 받은 양> */
function previewClose(po, lines, targets) {
  const after = lines
    .map(l => ({ unit_price: l.unit_price, quantity_ordered: Math.min(num(l.quantity_ordered), targets.get(Number(l.id)) || 0) }))
    .filter(l => l.quantity_ordered > 0);
  return { total_before: num(po.total_amount), total_after: num(loweredTotals(po, after).total_amount) };
}

/**
 * 받은 양으로 주문을 낮추고 «받음» 으로 끝낸다. 호출부가 ①PO 행을 잠그고 ②buyerCloseShortBlock 을 통과시키고
 * ③이번에 받은 양을 재고에 넣은 뒤 부른다. 재고·청구서는 여기서 안 건드린다(청구서는 커밋 뒤 기존 발행 길).
 * @param shortfalls 줄별 이유 [{item_id, name, quantity, unit, reason, note}] — 이력에만 남긴다
 */
async function closeWithReceivedInTx(po, { user, shortfalls = [] }, t) {
  const { PurchaseOrderItem } = require('../models');
  const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
  const changes = [];
  const kept = [];
  for (const l of lines) {
    const recv = round2(num(l.quantity_received));
    if (recv < num(l.quantity_ordered)) changes.push(await lowerLineInTx(l, recv, recv, t));
    if (recv > 0) kept.push(l);
  }
  const totalBefore = num(po.total_amount);
  const totals = loweredTotals(po, kept);
  const totalAfter = num(totals.total_amount);
  const now = new Date();
  let tracking = po.tracking_info;
  if (changes.length) {
    tracking = appendTrackingEvent(po, 'closed_with_received', 'Closed with the quantities actually received', null, {
      changes, shortfalls, ...actorFields(user), total_before: totalBefore, total_after: totalAfter, source: 'buyer_close'
    });
  }
  tracking = appendTrackingEvent({ tracking_info: tracking }, 'received', 'Order received', null, actorFields(user));
  await po.update({
    subtotal: totals.subtotal, total_amount: totals.total_amount,
    status: 'received', received_at: now, actual_delivery_date: now, tracking_info: tracking
  }, { transaction: t });
  return { changes, totalBefore, totalAfter };
}

module.exports = { lowerLineInTx, loweredTotals, previewClose, closeWithReceivedInTx };
