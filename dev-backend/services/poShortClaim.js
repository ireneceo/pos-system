'use strict';
/**
 * 받은 양 부족 → 판매자 확인 (2026-12-25 D63 · Fable 설계 .claude/fable-design-20261225-po-short-seller-confirm.md)
 *   구매자 «더 안 와요»(계정 있는 판매자): 재고 = 받은 양 · 주문 «받음» · 신고 open. 금액·청구서·판매자 재고는 그대로.
 *   판매자 «신고대로 반영»: 그 순간의 돈 상태(utils/poAmend.shortClaimSettlement)로 — 결제 전 = 줄·청구서 고침(services/poCorrection),
 *     결제 후 = 청구서 그대로 + 돌려줄 돈(services/poRefund). 크레딧 문서는 만들지 않는다.
 *   판매자 «그대로 둠»: 사유만 남긴다. 무응답 규칙은 없다(Irene «따로 정할 테니»).
 */
const { appendTrackingEvent, actorFields } = require('./poRealtimeService');
const { shortClaimSettlement } = require('../utils/poAmend');

/** «확인 대기» 조건 하나 — 판매자 목록 거르기·건수·할 일이 같이 쓴다 */
const OPEN_CLAIM = Object.freeze({ short_claim_state: 'open', status: 'received' });

const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fail = (code, message, http = 400) => { const e = new Error(message); e.code = code; e.http = http; return e; };

/** 모자란 줄 — 주문량 > 받은 양. 금액 = 모자란 양 × 단가 */
function shortLinesOf(lines) {
  return (lines || []).map(l => {
    const ordered = num(l.quantity_ordered);
    const received = num(l.quantity_received);
    const short = Math.round((ordered - received) * 1000) / 1000;
    return {
      item_id: Number(l.id), name: l.seller_product_name || l.description || null, unit: l.unit || null,
      ordered, received, short, reason: l.discrepancy_reason || 'short', note: l.discrepancy_note || null,
      amount: round2(short * num(l.unit_price))
    };
  }).filter(x => x.short > 0.005);
}

const sumAmount = (shorts) => round2(shorts.reduce((s, x) => s + x.amount, 0));
/** 판매자 재고를 되돌릴지 기본값 — 전부 «안 옴» 이면 안 보낸 물건으로 본다. 파손·오배송이 섞이면 보낸 것이라 그대로 */
const defaultRestore = (shorts) => shorts.every(x => x.reason === 'short');

/**
 * 구매자가 덜 받은 채 끝낸다. 호출부가 PO 행 잠금·판정·이번 수령분 재고 반영을 마친 뒤 부른다. 줄은 낮추지 않는다.
 * @returns {boolean} 신고가 열렸는가(모자란 줄이 없으면 보통 «받음»)
 */
async function openClaimInTx(po, { user }, t) {
  const { PurchaseOrderItem } = require('../models');
  const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
  const shorts = shortLinesOf(lines);
  const now = new Date();
  for (const s of shorts) {
    const l = lines.find(x => Number(x.id) === s.item_id);
    if (!l.discrepancy_reason || l.discrepancy_reason === 'pending') {
      await l.update({ discrepancy_reason: 'short', discrepancy_reported_at: now, discrepancy_reported_by_user_id: user?.id || null }, { transaction: t });
      s.reason = 'short';
    }
  }
  let tracking = po.tracking_info;
  if (shorts.length) {
    tracking = appendTrackingEvent(po, 'short_claimed', 'Closed with fewer items than ordered — waiting for the seller to confirm', null,
      { lines: shorts, amount: sumAmount(shorts), ...actorFields(user) });
  }
  tracking = appendTrackingEvent({ tracking_info: tracking }, 'received', 'Order received', null, actorFields(user));
  await po.update({
    status: 'received', received_at: now, actual_delivery_date: now, tracking_info: tracking,
    ...(shorts.length ? { short_claim_state: 'open', short_claim_at: now } : {})
  }, { transaction: t });
  return shorts.length > 0;
}

/** 청구서·정산서를 잠그고 읽는다 */
async function lockMoneyDocs(po, t) {
  const { Invoice } = require('../models');
  const opt = { lock: t.LOCK.UPDATE, transaction: t };
  const invoice = po.trade_invoice_id ? await Invoice.findByPk(po.trade_invoice_id, opt) : null;
  const soa = invoice && invoice.parent_soa_invoice_id ? await Invoice.findByPk(invoice.parent_soa_invoice_id, opt) : null;
  return { invoice, soa };
}

/** 구매자 미리보기 — 지금 판매자가 반영하면 어떻게 되는지(돈은 아직 안 움직인다) */
async function previewClaim(po, lines, targets, t) {
  const { Invoice } = require('../models');
  const { previewClose } = require('./poReceiveClose');
  const invoice = po.trade_invoice_id ? await Invoice.findByPk(po.trade_invoice_id, { transaction: t }) : null;
  const soa = invoice && invoice.parent_soa_invoice_id ? await Invoice.findByPk(invoice.parent_soa_invoice_id, { transaction: t }) : null;
  const p = previewClose(po, lines, targets);
  // 반영은 «받음» 상태에서 일어난다 — 상태 말고 돈 조건만 본다
  const s = shortClaimSettlement({ payment_status: po.payment_status, payment_method: po.payment_method, status: 'received' }, invoice, soa);
  return { total_before: p.total_before, total_if_accepted: p.total_after, settlement_now: s.mode || null };
}

/** 판매자 «신고대로 반영». PO 행은 호출부가 잠갔다. */
async function acceptClaimInTx(po, { restoreStock, reason, user }, t) {
  if (po.short_claim_state !== 'open' || po.status !== 'received') throw fail('NO_OPEN_CLAIM', 'There is no open shortage report on this order', 409);
  const { PurchaseOrderItem } = require('../models');
  const { invoice, soa } = await lockMoneyDocs(po, t);
  const settle = shortClaimSettlement(po, invoice, soa);
  if (settle.block) throw fail(settle.block.code, settle.block.message, settle.block.http);

  const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
  const shorts = shortLinesOf(lines);
  if (!shorts.length) throw fail('NO_OPEN_CLAIM', 'There is no open shortage report on this order', 409);
  const restore = typeof restoreStock === 'boolean' ? restoreStock : defaultRestore(shorts);
  const why = reason || 'Buyer reported short receipt';
  const byId = new Map(lines.map(l => [Number(l.id), l]));

  if (settle.mode === 'refund') {
    const { sequelize } = require('../config/database');
    const { addShortClaimToPending } = require('./poRefund');
    const restored = [];
    if (restore) {
      const { serviceLineIdsOf } = require('../utils/orderFulfillment');
      const { restoreSellerStock } = require('./poStockReversal');
      const svc = await serviceLineIdsOf(sequelize, po.id, t);
      const legacyAllShipped = !!po.shipped_at && !lines.some(l => l.shipped_at);
      for (const s of shorts) {
        const item = byId.get(s.item_id);
        if (svc.has(s.item_id) || !(item.shipped_at || legacyAllShipped)) continue;
        const ok = await restoreSellerStock({
          po, item, qty: s.short, t, userId: user?.id || null,
          note: `Short receipt on PO ${po.po_number} — ${why.slice(0, 200)}`,
          ledgerType: 'adjustment', reasonCode: 'seller_correction', supplierReason: 'po_correction'
        });
        if (ok) restored.push({ item_id: s.item_id, qty: s.short });
      }
    }
    const r = await addShortClaimToPending({ po, shorts, t, actor: user, eventFields: { reason: why, seller_stock_restored: restored } });
    await po.update({ short_claim_state: 'accepted', short_claim_resolved_at: new Date(), short_claim_amount: r.amount }, { transaction: t });
    return { settlement: 'refund', amount: r.amount, refund: r.refund, invoice, invOut: null, restored: restored.length };
  }

  const { correctDeliveredInTx } = require('./poCorrection');
  const out = await correctDeliveredInTx({
    po, invoice, lines, wanted: new Map(shorts.map(s => [s.item_id, s.received])),
    reason: why, source: 'short_claim', restoreSellerStock: restore, user,
    event: {
      status: 'short_claim_accepted', note: 'Seller confirmed the shortage — order lowered to the received quantities',
      extra: { settlement: settle.mode }
    }
  }, t);
  if (invoice) {
    if (settle.mode === 'internal') await require('./tradeInvoiceRewrite').syncInternalPaidAmount({ po, invoice, total: out.invOut.total_after }, t);
    // 이미 반품으로 뺀 금액과 합쳐 0원이 된 청구서는 닫는다(0원 연체 방지 — 반품과 같은 함수)
    else await require('./poReturnDeduction').closeIfFullyReturned({ po, invoice, t });
  }
  return {
    settlement: settle.mode, amount: round2(out.totalBefore - out.totalAfter), refund: null, invoice,
    invOut: out.invOut, totalBefore: out.totalBefore, totalAfter: out.totalAfter, restored: out.sellerRestored.length
  };
}

/** 판매자 «그대로 둠» — 금액·재고 무접촉 */
async function declineClaimInTx(po, { reason, user }, t) {
  if (po.short_claim_state !== 'open' || po.status !== 'received') throw fail('NO_OPEN_CLAIM', 'There is no open shortage report on this order', 409);
  if (!reason || reason.length < 3) throw fail('REASON_REQUIRED', 'Please tell the buyer why the amount stays the same');
  await po.update({
    short_claim_state: 'declined', short_claim_resolved_at: new Date(),
    tracking_info: appendTrackingEvent(po, 'short_claim_declined', `Seller kept the order as it is: ${reason.slice(0, 200)}`, null, { reason, ...actorFields(user) })
  }, { transaction: t });
}

/**
 * 읽기 칸 short_claim — 구매자·판매자 목록·상세 공용. 판정은 POST 와 같은 함수. 청구서·정산서는 한 번에 모아 읽는다.
 *   { state, at, resolved_at, amount, reason, settlement, blocked, lines, amount_if_accepted, restore_default }
 */
async function attachShortClaim(objs) {
  const list = (Array.isArray(objs) ? objs : [objs]).filter(Boolean);
  const open = list.filter(o => o.short_claim_state === 'open' && o.status === 'received');
  let invById = new Map(); let soaById = new Map();
  if (open.length) {
    const { Invoice } = require('../models');
    const attributes = ['id', 'status', 'paid_amount', 'payment_method', 'parent_soa_invoice_id'];
    const ids = [...new Set(open.map(o => o.trade_invoice_id).filter(Boolean))];
    const invs = ids.length ? await Invoice.findAll({ where: { id: ids }, attributes }) : [];
    invById = new Map(invs.map(i => [i.id, i]));
    const sids = [...new Set(invs.map(i => i.parent_soa_invoice_id).filter(Boolean))];
    soaById = new Map((sids.length ? await Invoice.findAll({ where: { id: sids }, attributes }) : []).map(i => [i.id, i]));
  }
  for (const o of list) {
    if (!o.short_claim_state || o.status === 'cancelled') { o.short_claim = null; continue; }
    const events = Array.isArray(o.tracking_info?.events) ? o.tracking_info.events : [];
    const done = [...events].reverse().find(e => e && ['short_claim_accepted', 'short_claim_declined'].includes(e.status)) || null;
    const c = {
      state: o.short_claim_state, at: o.short_claim_at, resolved_at: o.short_claim_resolved_at,
      amount: o.short_claim_amount == null ? null : Number(o.short_claim_amount),
      reason: done && done.reason ? done.reason : null, settlement: done && done.settlement ? done.settlement : null,
      total_before: done && done.total_before != null ? done.total_before : null, total_after: done && done.total_after != null ? done.total_after : null
    };
    if (c.state === 'open') {
      const inv = invById.get(o.trade_invoice_id) || null;
      const settle = shortClaimSettlement(o, inv, inv ? soaById.get(inv.parent_soa_invoice_id) || null : null);
      c.settlement = settle.mode || null;
      c.blocked = settle.block ? { code: settle.block.code, message: settle.block.message } : null;
      c.lines = shortLinesOf(o.items);
      c.amount_if_accepted = sumAmount(c.lines);
      c.restore_default = defaultRestore(c.lines);
    }
    o.short_claim = c;
  }
  return objs;
}

module.exports = { OPEN_CLAIM, openClaimInTx, previewClaim, acceptClaimInTx, declineClaimInTx, attachShortClaim, shortLinesOf };
