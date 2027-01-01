/**
 * 승인 대기 발주 합치기 (2027-01-01 Fable 설계 .claude/fable-design-20270101-po-reject-merge.md §B).
 *   같은 구매자·같은 판매자의 «판매자가 아직 모르는 첫 승인 대기» 끼리만. 승인은 따로 — 합친 총액을 본 뒤 누른다.
 *   판정은 이 파일 하나 — 목록이 merge_block·merge_key 로 싣고, 화면은 규칙을 다시 쓰지 않는다.
 */
const { sellerHoldOf } = require('./sellerVisibility');
const { referencedPoIds, hasMoneyOrStock, isSplitLinked, lineSummary } = require('./poDiscard');
const { optionsKey } = require('./poLineOptions');
const { computeTotalsWithDelivery } = require('./purchaseOrderTotals');

const MAX_MERGE = 10;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const eventsOf = (po) => (po.tracking_info && Array.isArray(po.tracking_info.events)) ? po.tracking_info.events : [];

/** 합칠 수 없는 까닭(code) — null 이면 합쳐도 된다. */
function mergeBlockWith(po, refs) {
  if (po.status !== 'pending_approval') return 'NOT_PENDING';
  // 판매자가 이미 그 번호로 본 주문 — 합치면 판매자 쪽 주문이 사라진다
  if (sellerHoldOf(po) || po.submitted_at || po.delivery_fee_waived || eventsOf(po).some(e => e && e.created_by_seller)) return 'SELLER_KNOWS';
  if (po.direct_claim_method) return 'HAS_CLAIM';
  if (hasMoneyOrStock(po, refs) || po.receipt_url || po.external_invoice_url) return 'HAS_MONEY_OR_STOCK';
  if (po.schedule_id) return 'STANDING';
  if (isSplitLinked(po, refs)) return 'SPLIT';
  return null;
}

const mergeKeyOf = (po) => [
  `${po.entity_type}:${po.entity_id}`, `${po.seller_type}:${po.seller_entity_id == null ? '' : po.seller_entity_id}`,
  po.currency || '', po.contract_id || '', po.delivery_method || 'delivery'
].join('|');

/** 같은 물건·같은 가격·같은 단위인 줄만 한 줄로 — 하나라도 다르면 따로 둔다(가격을 고르지 않는다). */
const lineKeyOf = (it) => {
  const n = (v) => (v == null ? '' : Number(v));
  return [
    n(it.ingredient_id), n(it.product_ingredient_id), n(it.product_id), n(it.brand_product_id), n(it.ingredient_seller_product_id),
    optionsKey(it.options), it.unit || '', n(it.unit_price), n(it.unit_conversion), n(it.base_quantity), it.base_unit || ''
  ].join('|');
};
// 가리키는 물건이 없는 손글씨 줄 — 키만으로 같은 물건인지 알 수 없어 합치지 않는다
const hasTarget = (it) => !!(it.ingredient_id || it.product_ingredient_id || it.product_id || it.brand_product_id);

const joinDistinct = (list, sep) => [...new Set(list.map(v => String(v || '').trim()).filter(Boolean))].join(sep) || null;
const fail = (code, statusCode, message, meta) => Object.assign(new Error(message), { code, statusCode, meta });

/**
 * 잠근 발주들(품목 포함)을 하나로 합친다. 소유권·판 대조는 부르는 쪽(라우트)이 먼저 한다.
 * @returns {{ kept, removed: [] }}
 */
async function mergePendingInTx(pos, t, { actorFields, approverLabel }) {
  const { appendTrackingEvent } = require('../services/poRealtimeService');
  const refs = await referencedPoIds(pos.map(p => p.id), t);
  for (const po of pos) {
    const block = mergeBlockWith(po, refs);
    if (block) throw fail('NOT_MERGEABLE', 409, `${po.po_number} cannot be merged`, { id: po.id, block });
  }
  const key = mergeKeyOf(pos[0]);
  const odd = pos.find(p => mergeKeyOf(p) !== key);
  if (odd) throw fail('NOT_MERGEABLE', 409, 'Only orders from the same store to the same supplier can be merged', { id: odd.id, block: 'DIFFERENT_GROUP' });

  const sorted = [...pos].sort((a, b) => (new Date(a.created_at) - new Date(b.created_at)) || (a.id - b.id));
  const [kept, ...removed] = sorted;
  const totalBefore = round2(sorted.reduce((s, p) => s + Number(p.total_amount || 0), 0));
  const mergedFrom = removed.map(p => ({
    id: p.id, po_number: p.po_number, total_amount: Number(p.total_amount), created_by_user_id: p.created_by_user_id, lines: lineSummary(p.items)
  }));

  const lines = [...kept.items];
  for (const po of removed) {
    for (const it of po.items) {
      const same = hasTarget(it) ? lines.find(x => hasTarget(x) && lineKeyOf(x) === lineKeyOf(it)) : null;
      if (same) {
        const quantity = round2(Number(same.quantity_ordered) + Number(it.quantity_ordered));
        const notes = joinDistinct([same.notes, it.notes], ' / ');
        await same.update({
          quantity_ordered: quantity,
          line_total: round2(quantity * Number(same.unit_price)),
          notes: notes ? notes.slice(0, 255) : null
        }, { transaction: t });
        await it.destroy({ transaction: t });
      } else {
        await it.update({ purchase_order_id: kept.id }, { transaction: t });
        lines.push(it);
      }
    }
  }

  const totals = await computeTotalsWithDelivery(lines, kept, { orderCurrency: kept.currency });
  // 지워지는 발주의 «재고에서 담음» 기록은 남는 발주로(초안 합치기와 같은 규칙)
  const stockEvents = removed.flatMap(p => eventsOf(p).filter(e => e && e.source === 'stock'));
  const info = (kept.tracking_info && typeof kept.tracking_info === 'object' && !Array.isArray(kept.tracking_info)) ? kept.tracking_info : {};
  const events = [...eventsOf(kept), ...stockEvents].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  // 이름 'merged' 는 상태가 아니다 — sellerHoldOf 가 상태 이름만 세므로 승인 대기 판정이 그대로다
  const tracking = appendTrackingEvent({ tracking_info: { ...info, events } }, 'merged',
    `Merged ${sorted.length} orders by ${approverLabel}`, null,
    { ...actorFields, merged_from: mergedFrom, total_before: totalBefore, total_after: Number(totals.total_amount) });
  const firstOf = (k) => (sorted.find(p => p[k]) || {})[k] || null;
  await kept.update({
    subtotal: totals.subtotal,
    tax_amount: totals.tax_amount,
    delivery_fee: totals.delivery_fee,
    delivery_fee_basis: totals.delivery_fee_basis,
    total_amount: totals.total_amount,
    notes: joinDistinct(sorted.map(p => p.notes), '\n'),
    expected_delivery_date: firstOf('expected_delivery_date'),
    delivery_address: firstOf('delivery_address'),
    tracking_info: tracking
  }, { transaction: t });

  for (const po of removed) {
    const base = (po.tracking_info && typeof po.tracking_info === 'object' && !Array.isArray(po.tracking_info)) ? po.tracking_info : {};
    await po.update({ tracking_info: { ...base, merged_into: kept.id } }, { transaction: t });
    await po.destroy({ transaction: t });
  }
  return { kept, removed };
}

module.exports = { MAX_MERGE, mergeBlockWith, mergeKeyOf, mergePendingInTx };
