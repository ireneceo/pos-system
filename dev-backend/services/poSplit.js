'use strict';
/**
 * 일부 배송 — «보내지 않는 몫» 을 주문에서 떼어 내기 (2026-12-25 Fable 설계
 *   .claude/fable-design-20261225-partial-delivery-split.md · Irene «권고대로» · 결정 D62).
 *
 * 원칙: 주문 1개 = 배송 1번 = 청구서 1장. 뿌리(원래 주문)는 보내는 것만 남아 지금 있는 «전부 보냄» 길을 그대로 탄다.
 *   later — 남은 몫만 담은 이어진 주문(번호 뒤 -B1)을 «확정» 으로 만든다. 단가 그대로 · 배송비 0 · 오너 승인 다시 안 받음.
 *   drop  — 남은 몫을 빼고 이유를 이력에 남긴다.
 * ⛔ 이어진 주문을 createPurchaseOrderCore 로 만들지 않는다 — 현재가 재계산·최소주문·판매 중지·승인 게이트가 걸려
 *   «같은 약속의 일부» 가 다른 값이 된다.
 */
const { Op } = require('sequelize');
const { splitBlock, isInternalSettlement, lineTotalOf } = require('../utils/poAmend');
const { appendTrackingEvent, actorFields } = require('./poRealtimeService');
const { lowerLineInTx, loweredTotals } = require('./poReceiveClose');

const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round(n * 100) / 100;   // 수량 칸이 DECIMAL(10,2)
const fail = (code, message, http = 400) => Object.assign(new Error(message), { code, http });

/** 요청 본문 split → 검증된 모양. 재고·DB 를 보기 전에 거를 수 있는 것만. */
function parseSplitBody(raw, sanitize = (s) => s) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('BAD_SPLIT', 'split must be an object');
  if (!['later', 'drop'].includes(raw.remainder)) throw fail('BAD_REMAINDER', "remainder must be 'later' or 'drop'");
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) throw fail('BAD_ITEM', 'split.lines is required');
  const plan = new Map();
  for (const l of raw.lines) {
    const itemId = Number(l && l.item_id);
    const v = l ? l.quantity : null;
    const q = v === null || v === undefined || v === '' ? NaN : Number(v);
    if (!Number.isInteger(itemId) || plan.has(itemId) || !Number.isFinite(q) || q < 0) {
      throw fail('BAD_ITEM', 'Each line needs an item of this order (once) and a quantity of 0 or more');
    }
    plan.set(itemId, round2(q));
  }
  const reason = sanitize(String(raw.reason || '').trim()).slice(0, 500);
  if (raw.remainder === 'drop' && reason.length < 3) throw fail('REASON_REQUIRED', 'Please give a reason why the rest cannot be supplied');
  let expectedDate = null;
  if (raw.remainder === 'later' && raw.expected_date) {
    const s = String(raw.expected_date);
    const d = new Date(`${s}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
      throw fail('BAD_DATE', 'expected_date must be YYYY-MM-DD');
    }
    expectedDate = s;
  }
  return { plan, remainder: raw.remainder, expectedDate, reason };
}

/**
 * 뿌리 행을 먼저 잠근다(잠금 순서 = 항상 뿌리 → 이어진 주문). 이어진 주문을 또 나눌 때 차례 번호(B2)가 겹치지 않게.
 * ⚠ 트랜잭션의 **첫 문장**이어야 한다 — 앞에서 잠금 없는 읽기를 하면 그 시점 스냅샷에 묶인다. 뿌리 id 는 안 바뀌는 값이라 밖에서 읽는다.
 */
async function splitRootIdOf(id) {
  const { PurchaseOrder } = require('../models');
  const row = await PurchaseOrder.findByPk(id, { attributes: ['id', 'split_root_po_id'], raw: true });
  return row ? row.split_root_po_id || null : null;
}

/** 지금까지 쓴 가장 큰 차례(지운 주문 포함) — rootId → max */
async function maxSeqByRoot(rootIds, transaction) {
  const { PurchaseOrder } = require('../models');
  if (!rootIds.length) return new Map();
  const rows = await PurchaseOrder.findAll({
    where: { split_root_po_id: { [Op.in]: rootIds } }, attributes: ['split_root_po_id', 'split_seq'], paranoid: false, raw: true, transaction
  });
  const m = new Map();
  for (const r of rows) m.set(Number(r.split_root_po_id), Math.max(m.get(Number(r.split_root_po_id)) || 0, Number(r.split_seq) || 0));
  return m;
}
const childNumber = (rootNumber, seq) => `${rootNumber}-B${seq}`;

/**
 * 호출부가 PO 행(과 뿌리 행)을 잠근 뒤, 재고를 건드리기 전에 부른다.
 * @returns {null | { child, remainder, changes, reason, expectedDate, totalBefore, totalAfter, invoice, invOut }}
 *   null = 남는 것이 없음(전부 전량) → 호출부는 보통 길로 간다.
 */
async function splitRemainderInTx(po, { plan, remainder, expectedDate, reason }, { user, rootId }, t) {
  const { PurchaseOrder, PurchaseOrderItem, PurchaseOrderReturn, Invoice } = require('../models');
  const { serviceLineIdsOf } = require('../utils/orderFulfillment');
  const { sequelize } = require('../config/database');

  const invoice = po.trade_invoice_id ? await Invoice.findByPk(po.trade_invoice_id, { lock: t.LOCK.UPDATE, transaction: t }) : null;
  const soa = invoice && invoice.parent_soa_invoice_id
    ? await Invoice.findByPk(invoice.parent_soa_invoice_id, { attributes: ['id', 'status'], transaction: t }) : null;
  const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
  const svc = await serviceLineIdsOf(sequelize, po.id, t);
  const blk = splitBlock(po, lines.filter(l => !svc.has(Number(l.id))), invoice, soa);
  if (blk) throw fail(blk.code, blk.message, blk.http);

  // ── 검증(전부 변경 전에) ──
  const byId = new Map(lines.map(l => [Number(l.id), l]));
  const cut = [];          // [{ line, ship, left }]
  for (const [itemId, ship] of plan) {
    const line = byId.get(itemId);
    if (!line) throw fail('BAD_ITEM', 'Unknown item for this order');
    const ordered = num(line.quantity_ordered);
    if (ship > ordered + 0.001) throw fail('EXCEEDS_ORDERED', `Cannot send more than ordered (${ordered})`);
    const left = round2(ordered - ship);
    if (left <= 0) continue;
    if (svc.has(itemId)) throw fail('SERVICE_LINE', 'Service lines are not delivered and stay on the order');
    cut.push({ line, ship, left });
  }
  if (cut.length === 0) return null;
  const shipOf = (l) => { const c = cut.find(x => x.line.id === l.id); return c ? c.ship : num(l.quantity_ordered); };
  if (!lines.some(l => !svc.has(Number(l.id)) && shipOf(l) > 0)) {
    throw fail('NOTHING_TO_SHIP', 'Nothing is being delivered — change the delivery date or cancel the order instead');
  }
  const locked = cut.some(c => c.line.shipped_at || num(c.line.quantity_received) > 0)
    || (await PurchaseOrderReturn.count({ where: { purchase_order_item_id: cut.map(c => c.line.id) }, transaction: t })) > 0;
  if (locked) throw fail('LINE_LOCKED', 'An item already sent, received or returned cannot be split');

  const totalBefore = num(po.total_amount);
  const root = rootId ? await PurchaseOrder.findByPk(rootId, { transaction: t, paranoid: false }) : po;
  if (!root) throw fail('NOT_FOUND', 'Order not found', 404);

  // ── 이어진 주문 (뿌리 줄을 줄이기 전에 복제한다) ──
  let child = null;
  if (remainder === 'later') {
    const seq = ((await maxSeqByRoot([root.id], t)).get(Number(root.id)) || 0) + 1;
    const childLines = cut.map(({ line, left }) => {
      const src = line.toJSON();
      const out = {};
      for (const k of CHILD_LINE_COPY) out[k] = src[k];
      return { ...out, quantity_ordered: left, line_total: lineTotalOf(left, num(line.unit_price)) };
    });
    const totals = loweredTotals({ delivery_fee: 0, tax_amount: 0 }, childLines);   // 세금·배송비는 뿌리에 전부 남는다 → 합이 그대로
    const header = {};
    for (const k of CHILD_HEADER_COPY) header[k] = po[k];
    const now = new Date();
    const from = appendTrackingEvent({ tracking_info: null }, 'split_from', `Remaining items of ${po.po_number}`, null, {
      ...actorFields(user), root_po_id: root.id, root_po_number: root.po_number, from_po_id: po.id, from_po_number: po.po_number,
      reason: reason || null, expected_date: expectedDate
    });
    child = await PurchaseOrder.create({
      ...header,
      po_number: childNumber(root.po_number, seq),
      split_root_po_id: root.id,
      split_seq: seq,
      status: 'confirmed',
      subtotal: totals.subtotal, tax_amount: 0, delivery_fee: 0, total_amount: totals.total_amount,
      delivery_fee_waived: true,
      delivery_fee_basis: { rule: 'split', subtotal_at_calc: totals.subtotal, root_po_number: root.po_number, computed_at: now.toISOString() },
      expected_delivery_date: expectedDate,
      notes: [po.notes, `Remaining items of ${po.po_number}`].filter(Boolean).join('\n'),
      tracking_info: appendTrackingEvent({ tracking_info: from }, 'confirmed', 'Order confirmed by seller', null, actorFields(user))
    }, { transaction: t });
    await PurchaseOrderItem.bulkCreate(childLines.map(l => ({ ...l, purchase_order_id: child.id })), { transaction: t });
  }

  // ── 뿌리(지금 주문) 줄이기 ──
  const changes = [];
  for (const { line, ship } of cut) changes.push(await lowerLineInTx(line, ship, 0, t));
  const kept = lines.filter(l => shipOf(l) > 0 && !cut.some(c => c.line.id === l.id && c.ship === 0));
  const totals = loweredTotals(po, kept);
  const totalAfter = num(totals.total_amount);

  // ── 이미 나온 청구서 다시 쓰기 (확정 때·정산 직전에 난 경우) ──
  let invOut = null;
  if (invoice) {
    const { rewriteTradeInvoiceInTx } = require('./tradeInvoiceRewrite');
    invOut = await rewriteTradeInvoiceInTx({
      invoice, po, lines: kept, source: 'seller_split',
      reason: remainder === 'later'
        ? `Part of PO ${po.po_number} continues on ${child.po_number}`
        : `Part of PO ${po.po_number} cannot be supplied: ${reason.slice(0, 300)}`,
      userId: user?.id || null, userName: user?.full_name || user?.username || null
    }, t);
    // 직영 정산 청구서는 처음부터 «결제됨(internal)» — 낸 금액이 자기 총액을 따른다(createTradeInvoice 와 같은 규칙)
    if (isInternalSettlement(po, invoice) && invoice.status === 'paid') {
      await invoice.update({ paid_amount: invOut.total_after }, { transaction: t });
    }
  }

  await po.update({
    subtotal: totals.subtotal, total_amount: totals.total_amount,
    tracking_info: appendTrackingEvent(po, 'split',
      child ? `Remaining items continue on ${child.po_number}` : `Some items cannot be supplied: ${reason.slice(0, 200)}`, null, {
        ...actorFields(user), changes, remainder,
        child_po_id: child ? child.id : null, child_po_number: child ? child.po_number : null,
        expected_date: expectedDate, reason: reason || null,
        total_before: totalBefore, total_after: totalAfter,
        invoice_id: invOut ? invOut.id : null, source: 'seller_split'
      })
  }, { transaction: t });
  return { child, remainder, changes, reason, expectedDate, totalBefore, totalAfter, invoice, invOut };
}

/** 이어진 주문이 물려받는 헤더 칸 — 여기 없는 칸은 비운다(결제·청구서·받음·출고·대조·신고·정기 발주·개인금액). */
const CHILD_HEADER_COPY = [
  'entity_type', 'entity_id', 'seller_type', 'seller_entity_id', 'contract_id', 'currency',
  'delivery_method', 'delivery_address', 'created_by_user_id', 'submitted_at', 'confirmed_at',
  'approval_required', 'approved_by_user_id', 'approved_at'
];
/** 줄에서 물려받는 칸 — 수량·금액은 새로 넣고 출고·준비·받음·불량·대조 칸은 비운다. */
const CHILD_LINE_COPY = [
  'ingredient_id', 'product_ingredient_id', 'product_id', 'brand_product_id', 'ingredient_seller_product_id',
  'description', 'options', 'unit', 'base_quantity', 'base_unit', 'unit_price', 'unit_conversion', 'notes'
];

/**
 * 목록·상세 행에 split_root({id,po_number}) · split_children([{id,po_number,status,expected_delivery_date}]) 를 단다.
 * 이어진 주문은 같은 구매자·판매자라 시야가 갈라지지 않는다. withSeller = 판매자 화면용 can_split·다음 번호까지.
 */
async function attachSplitLinks(objs, { withSeller = false } = {}) {
  const list = (Array.isArray(objs) ? objs : [objs]).filter(Boolean);
  if (!list.length) return objs;
  const { PurchaseOrder, Invoice } = require('../models');
  const rootIdOf = (o) => Number(o.split_root_po_id || o.id);
  const ids = [...new Set(list.map(rootIdOf))];
  const ownIds = new Set(list.map(o => Number(o.id)));
  const missing = ids.filter(id => !ownIds.has(id));
  const [roots, children] = await Promise.all([
    missing.length ? PurchaseOrder.findAll({ where: { id: missing }, attributes: ['id', 'po_number'], raw: true, paranoid: false }) : [],
    PurchaseOrder.findAll({
      where: { split_root_po_id: { [Op.in]: ids } },
      attributes: ['id', 'po_number', 'status', 'expected_delivery_date', 'split_root_po_id', 'split_seq'], order: [['split_seq', 'ASC']], raw: true
    })
  ]);
  const rootById = new Map([...roots, ...list].map(r => [Number(r.id), r.po_number]));
  for (const o of list) {
    o.split_root = o.split_root_po_id ? { id: Number(o.split_root_po_id), po_number: rootById.get(Number(o.split_root_po_id)) || null } : null;
    o.split_children = children.filter(c => Number(c.split_root_po_id) === Number(o.id))
      .map(c => ({ id: c.id, po_number: c.po_number, status: c.status, expected_delivery_date: c.expected_delivery_date }));
  }
  if (!withSeller) return objs;

  const cands = list.filter(o => o.status === 'confirmed');
  const invIds = [...new Set(cands.map(o => o.trade_invoice_id).filter(Boolean))];
  const attrs = ['id', 'status', 'paid_amount', 'payment_method', 'parent_soa_invoice_id'];
  const invs = invIds.length ? await Invoice.findAll({ where: { id: invIds }, attributes: attrs, raw: true }) : [];
  const soaIds = [...new Set(invs.map(i => i.parent_soa_invoice_id).filter(Boolean))];
  const soas = soaIds.length ? await Invoice.findAll({ where: { id: soaIds }, attributes: ['id', 'status'], raw: true }) : [];
  const maxSeq = await maxSeqByRoot([...new Set(cands.map(rootIdOf))]);
  for (const o of list) {
    if (o.status !== 'confirmed') { o.can_split = false; o.split_blocked = { code: 'BAD_STATUS' }; o.split_next_number = null; continue; }
    const inv = invs.find(i => i.id === o.trade_invoice_id) || null;
    const soa = inv ? soas.find(s => s.id === inv.parent_soa_invoice_id) || null : null;
    const goods = Array.isArray(o.items) ? o.items.filter(i => !i.is_service) : [];
    const blk = splitBlock(o, goods, inv, soa);
    o.can_split = !blk;
    o.split_blocked = blk ? { code: blk.code, message: blk.message } : null;
    o.split_next_number = blk ? null : childNumber(rootById.get(rootIdOf(o)) || o.po_number, (maxSeq.get(rootIdOf(o)) || 0) + 1);
  }
  return objs;
}

module.exports = { parseSplitBody, splitRootIdOf, splitRemainderInTx, attachSplitLinks, CHILD_HEADER_COPY, CHILD_LINE_COPY };
