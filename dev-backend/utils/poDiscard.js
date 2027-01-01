/**
 * 안 보낸 발주(초안) 버리기 — 한 곳 (2027-01-01 Fable 설계 .claude/fable-design-20270101-po-reject-merge.md §A-1).
 *   쓰는 곳: DELETE /purchase-orders/:id · 반려하면서 없애기(reject discard) · 반려된 초안 지우기(discard-rejected).
 *   돈·재고·다른 주문과 이어진 발주는 지우지 않는다 — Cancel 로 남겨야 한다(409 PO_HAS_HISTORY).
 */
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { actorFields } = require('../services/poRealtimeService');

const HISTORY_MESSAGE = 'This order has payment or receiving records, so it cannot be deleted. Send it back instead, or cancel it from the order details.';

// 이 발주를 가리키는 기록. 표가 늘면 여기에 더한다.
const REF_TABLES = ['inventory_transactions', 'inventory_batches', 'cash_movements', 'purchase_order_returns', 'purchase_order_refunds'];

/** 다른 기록이 가리키는 발주 번호 + 이어진 주문의 부모 번호. 목록에서도 쿼리 한 번. */
async function referencedPoIds(ids, t) {
  const list = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (!list.length) return { refs: new Set(), splitParents: new Set() };
  const sql = REF_TABLES.map(tbl => `SELECT DISTINCT purchase_order_id id, 'ref' k FROM ${tbl} WHERE purchase_order_id IN (:ids)`)
    .concat("SELECT DISTINCT split_root_po_id id, 'split' k FROM purchase_orders WHERE split_root_po_id IN (:ids)")
    .join(' UNION ALL ');
  const rows = await sequelize.query(sql, { replacements: { ids: list }, type: QueryTypes.SELECT, transaction: t });
  return {
    refs: new Set(rows.filter(r => r.k === 'ref').map(r => Number(r.id))),
    splitParents: new Set(rows.filter(r => r.k === 'split').map(r => Number(r.id)))
  };
}

/** 발주 한 건(품목 포함)에 돈·입고·청구 흔적이 있는가 — refs 는 referencedPoIds 결과. */
function hasMoneyOrStock(po, refs) {
  return (po.payment_status && po.payment_status !== 'unpaid')
    || !!po.paid_at || !!po.cash_movement_id || !!po.trade_invoice_id || !!po.received_at
    || (po.items || []).some(it => Number(it.quantity_received) > 0 || !!it.shipped_at)
    || refs.refs.has(Number(po.id));
}
const isSplitLinked = (po, refs) => !!po.split_root_po_id || refs.splitParents.has(Number(po.id));

/** 지울 수 없는 까닭 — null 이면 지워도 된다. po.items 가 실려 있어야 한다. */
function discardBlockWith(po, refs) {
  return hasMoneyOrStock(po, refs) || isSplitLinked(po, refs)
    ? { code: 'PO_HAS_HISTORY', message: HISTORY_MESSAGE } : null;
}
async function discardBlockOf(po, t) {
  return discardBlockWith(po, await referencedPoIds([po.id], t));
}

const lineSummary = (items) => (items || []).map(it => ({
  description: it.description || null,
  quantity_ordered: Number(it.quantity_ordered),
  unit: it.unit || null,
  unit_price: Number(it.unit_price)
}));

/** 잠근 초안(품목 포함)을 지운다. 품목은 진짜로 지워지므로 무엇이었는지 발주 행에 적어 둔다. */
async function discardDraftPo(po, t, { actor, note }) {
  if (po.status !== 'draft') {
    throw Object.assign(new Error(`Only draft orders can be discarded (current: '${po.status}').`), { code: 'BAD_STATUS' });
  }
  const block = await discardBlockOf(po, t);
  if (block) throw Object.assign(new Error(block.message), { code: block.code, statusCode: 409 });
  const PurchaseOrderItem = require('../models/PurchaseOrderItem');
  const base = (po.tracking_info && typeof po.tracking_info === 'object' && !Array.isArray(po.tracking_info)) ? po.tracking_info : {};
  await po.update({
    tracking_info: { ...base, discarded: { at: new Date().toISOString(), ...actorFields(actor), note: note || null, lines: lineSummary(po.items) } }
  }, { transaction: t });
  await PurchaseOrderItem.destroy({ where: { purchase_order_id: po.id }, transaction: t });
  await po.destroy({ transaction: t });
}

module.exports = { referencedPoIds, hasMoneyOrStock, isSplitLinked, discardBlockWith, discardBlockOf, discardDraftPo, lineSummary };
