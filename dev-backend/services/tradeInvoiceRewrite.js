'use strict';
/**
 * 이미 나온 거래 청구서를 «지금 주문 줄» 로 다시 쓰기 — 판매자 «출고 뒤 정정»(correct-delivery)에서 그대로 뽑았다
 * (2026-12-25). 일부 배송 «나누기»(services/poSplit)가 같은 함수를 쓴다. 요금 줄(배송비·반품)은 청구서에 남아 있어 그대로다.
 */
const num = (v) => parseFloat(v) || 0;

/**
 * @param lines  남은 PurchaseOrderItem 들
 * @param reason 수정 이력에 남길 문장(완성된 글) · source 이력 출처
 * @returns {{id, invoice_number, total_before, total_after}}
 */
async function rewriteTradeInvoiceInTx({ invoice, po, lines, reason, source, userId = null, userName = null }, t) {
  const { InvoiceItem } = require('../models');
  const { tradeInvoiceLineAttrs } = require('./purchaseOrderService');
  const { finalizeInvoice } = require('../utils/invoiceCalculation');
  const { attachSellerProductIdentity } = require('../utils/sellerProductIdentity');
  const totalBefore = num(invoice.total_amount);
  const plain = lines.map(l => (typeof l.toJSON === 'function' ? l.toJSON() : l));
  try { await attachSellerProductIdentity({ items: plain }); } catch (e) {
    console.error(`[${source}] seller identity attach failed:`, e.message);   // 이름 폴백으로 계속(createTradeInvoice 와 같다)
  }
  await InvoiceItem.destroy({ where: { invoice_id: invoice.id }, transaction: t });
  for (const l of plain) {
    await InvoiceItem.create(tradeInvoiceLineAttrs(invoice.id, l), { transaction: t });
  }
  await finalizeInvoice(invoice.id, t);
  await invoice.reload({ transaction: t });
  const totalAfter = num(invoice.total_amount);
  if (Math.abs(totalAfter - totalBefore) > 0.005) {
    let history = invoice.modification_history;
    if (typeof history === 'string') { try { history = JSON.parse(history); } catch { history = []; } }
    history = Array.isArray(history) ? [...history] : [];
    history.push({
      modified_at: new Date().toISOString(), modified_by: userId, modified_by_name: userName,
      changes: { total_amount: { from: totalBefore, to: totalAfter } }, reason, source
    });
    await invoice.update({ modification_history: history, is_modified: true }, { transaction: t });
  }
  return { id: invoice.id, invoice_number: invoice.invoice_number, total_before: totalBefore, total_after: totalAfter };
}

/** 직영 정산 청구서는 처음부터 «결제됨(internal)» — 낸 금액이 자기 총액을 따른다(createTradeInvoice 와 같은 규칙) */
async function syncInternalPaidAmount({ po, invoice, total }, t) {
  const { isInternalSettlement } = require('../utils/poAmend');
  if (isInternalSettlement(po, invoice) && invoice.status === 'paid') await invoice.update({ paid_amount: total }, { transaction: t });
}

/** 커밋 뒤: 정산서에 묶인 청구서면 정산서 합계가 따라간다(자기 트랜잭션 — 안에서 부르지 않는다). */
async function followRewriteToSoa(invoice, invOut, user, label) {
  if (!invoice || !invoice.parent_soa_invoice_id || !invOut || Math.abs(invOut.total_after - invOut.total_before) <= 0.005) return null;
  try {
    const { followChildToSoa } = require('./externalSoa');
    const r = await followChildToSoa(invoice, {
      prevChildTotal: invOut.total_before,
      actorId: user?.id || null, actorName: user?.full_name || user?.username || null
    });
    return r && r.soa_locked ? { soa_locked: true, soa_id: r.soa_id } : (r && r.followed ? { soa_id: r.soa_id, total: r.total } : null);
  } catch (e) {
    console.error(`[${label}] SOA follow failed:`, e.message);
    return { error: e.message };
  }
}

module.exports = { rewriteTradeInvoiceInTx, syncInternalPaidAmount, followRewriteToSoa };
