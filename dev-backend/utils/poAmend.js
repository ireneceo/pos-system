/**
 * 판매자 주문 수정(amend) — 판정 단일 소스.
 *
 * 원칙 (2026-10-15 Fable 설계 — Irene «브랜드제너럴이 추가하고 수정하는게 자유로워야 해» 로 09-24 원칙 대체):
 *   **발주서는 구매자의 돈 약속이다. 판매자는 그 약속을 줄이거나 바꿀 수 있고, 늘릴 때는
 *   ①판매자가 확인하고(confirm_increase) ②구매자에게 전후 금액이 안내되며
 *   ③오너 승인이 켜진 매장이면 새 주문과 같은 승인을 다시 받는다(poOwnerApproval.applyAmendRaiseGate).**
 *   (옛 원칙 2026-09-24: «구매자 동의 없이 늘릴 수 없다» — 대리 주문 추가는 상한이 없는데 인상만 막아 일관성이 없었다.)
 *
 * ⚠ 왜 판정이 여기 한 곳인가: 후보 목록(GET amendable-products)과 실제 수정(POST amend)이
 *   **서로 다른 조건**을 쓰면 "화면엔 떴는데 저장하면 400" 이거나 그 반대가 된다.
 *   둘 다 이 파일의 `mappingUsableBy` 를 부른다. (메모리 feedback_check_and_fix_same_sql)
 */

const { Ingredient, Product, IngredientSellerProduct } = require('../models');
const { resolveStockTarget, stockTargetAttrs } = require('./stockTarget');
const { readableIngredient, sellerLinkVisible } = require('./brandStockAccess');
const { resolveOrderLine } = require('./poLineSpec');
const { attachSellerProductActive } = require('./poSellerProductActive');
const { attachSellerProductIdentity, supplierFacingName } = require('./sellerProductIdentity');
const { optionsArray, optionsAdjustment, optionsKey, descriptionWithOptions } = require('./poLineOptions');

/** 판매자가 고칠 수 있는 상태 = 출고 전. shipped 이후는 물건이 이미 나갔다. */
const AMENDABLE_STATUSES = ['submitted', 'confirmed'];

/** 발주에서 구매자 주체를 꺼낸다 (판매자 라우트에는 req.buyerEntity 가 없다). */
function buyerEntityOf(po) {
  return { type: po.entity_type, id: parseInt(po.entity_id, 10) };
}

/**
 * 이 매핑(판매자 상품 ↔ 구매자 재고 대상)을 이 주문에 쓸 수 있는가.
 * @returns {{ok:true, target:object, stockRow:object}} | {{ok:false, code:string, message:string}}
 */
async function mappingUsableBy(mapping, po, buyerEntity, transaction) {
  if (!mapping) {
    return { ok: false, code: 'PRODUCT_NOT_FOUND', message: 'Seller product not found' };
  }
  if (mapping.is_active === false) {
    return { ok: false, code: 'PRODUCT_INACTIVE', message: 'That seller product is no longer active' };
  }

  // ① 판매자 일치 — 남의 카탈로그 상품을 이 주문에 끼워 넣지 못하게.
  const sameSellerType = String(mapping.seller_type) === String(po.seller_type);
  const mapSellerId = mapping.seller_entity_id === null ? null : parseInt(mapping.seller_entity_id, 10);
  const poSellerId = po.seller_entity_id === null ? null : parseInt(po.seller_entity_id, 10);
  if (!sameSellerType || mapSellerId !== poSellerId) {
    return { ok: false, code: 'PRODUCT_NOT_YOURS', message: 'That product belongs to a different seller' };
  }

  // ② 재고 타깃 해석 — 넷 중 정확히 하나(utils/stockTarget.js 가 단일 소스).
  let target;
  try {
    target = resolveStockTarget(mapping);
  } catch (e) {
    return { ok: false, code: 'STOCK_TARGET_INVALID', message: e.message };
  }

  // ③ 구매자에게 그 재고 자리가 있는가 — 수령한 물건이 들어갈 곳이 없으면 줄을 만들면 안 된다.
  //    지원 범위는 구매자 수정 라우트(PUT /purchase-orders/:id, ingredient 전용)와 같거나 조금 넓다.
  //    product_ingredient / brand_product(=BG 가 구매자인 경우)는 이번 범위 밖 — 조용히 통과시키지 않고 거부한다.
  if (target.kind === 'ingredient') {
    const ing = await readableIngredient(target.id, buyerEntity, transaction);
    // 형제 매장이 브랜드 재료에 붙인 연결은 이 구매자의 연결이 아니다(2026-10-04)
    if (!ing || !sellerLinkVisible(mapping, ing, buyerEntity)) {
      return { ok: false, code: 'NOT_LINKED_TO_BUYER', message: 'Buyer has no stock item linked to this product' };
    }
    return { ok: true, target, stockRow: ing };
  }
  if (target.kind === 'product' && buyerEntity.type === 'restaurant') {
    const prod = await Product.findByPk(target.id, { transaction });
    if (!prod || parseInt(prod.restaurant_id, 10) !== buyerEntity.id) {
      return { ok: false, code: 'NOT_LINKED_TO_BUYER', message: 'Buyer has no stock item linked to this product' };
    }
    return { ok: true, target, stockRow: prod };
  }

  return {
    ok: false,
    code: 'UNSUPPORTED_STOCK_TARGET',
    message: `Amending a '${target.kind}' line is not supported yet — reject the order and ask the buyer to reorder`
  };
}

/**
 * 이 주문에 쓸 수 있는 판매자 상품 후보.
 * 판매자 카탈로그 ∩ 이 구매자에게 연결된 것. 화면 선택지와 저장 검증이 같은 답을 보게 한다.
 */
async function listAmendableProducts(po, buyerEntity, transaction, { keepMappingIds = [] } = {}) {
  const where = { seller_type: po.seller_type, is_active: true };
  if (po.seller_entity_id === null || po.seller_entity_id === undefined) {
    where.seller_entity_id = null;
  } else {
    where.seller_entity_id = parseInt(po.seller_entity_id, 10);
  }

  const mappings = await IngredientSellerProduct.findAll({ where, transaction });
  // 판매자가 끈 상품은 고르는 목록에서 뺀다 — 판정은 구매자 발주와 같은 함수(sellerProductOff).
  //   이 주문에 이미 들어 있는 줄의 상품은 남긴다(줄 이름·합계가 그 항목을 찾아야 한다).
  const keep = new Set((keepMappingIds || []).map(Number).filter(Number.isFinite));
  const srcs = mappings.map(m => ({ seller_type: m.seller_type, seller_product_id: m.seller_product_id }));
  await attachSellerProductActive(srcs);

  const candidates = [];
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    if (srcs[i].seller_product_active === false && !keep.has(m.id)) continue;
    const check = await mappingUsableBy(m, po, buyerEntity, transaction);
    if (!check.ok) continue;
    candidates.push({ m, check });
  }

  // 같은 판매자 상품이 구매자 재고 자리 둘에 연결돼 있으면(브랜드 공유 재료 + 매장 자기 재료 등) 한 줄만 보인다
  //   (2026-10-12 Irene «같은 이름이 2개씩 나와»). 고르는 순서: 이 주문이 쓰는 연결 → 구매자 자기 재고 자리 →
  //   선호 연결 → 최신 연결. 다른 판매자 상품끼리는 이름이 같아도 그대로 둔다.
  const ownRow = (c) => (c.check.target.kind === 'product'
    || parseInt(c.check.stockRow.restaurant_id, 10) === buyerEntity.id) ? 1 : 0;
  const rank = (c) => [keep.has(c.m.id) ? 1 : 0, ownRow(c), c.m.is_preferred ? 1 : 0, c.m.id];
  const better = (a, b) => {
    const ra = rank(a); const rb = rank(b);
    for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k] > rb[k];
    return false;
  };
  const bySp = new Map();
  const picked = [];
  for (const c of candidates) {
    if (c.m.seller_product_id == null || keep.has(c.m.id)) { picked.push(c); continue; }
    const key = String(c.m.seller_product_id);
    const cur = bySp.get(key);
    if (!cur || better(c, cur)) bySp.set(key, c);
  }
  const keptSp = new Set(picked.filter(c => c.m.seller_product_id != null).map(c => String(c.m.seller_product_id)));
  for (const [key, c] of bySp) if (!keptSp.has(key)) picked.push(c);

  const out = [];
  for (const { m, check } of picked) {
    const spec = await resolveOrderLine(m, check.stockRow, transaction);
    out.push({
      ingredient_seller_product_id: m.id,
      name: check.stockRow.name || null,
      unit_price: parseFloat(m.unit_price) || 0,
      unit_conversion: parseFloat(m.unit_conversion) || 1,
      min_order_quantity: m.min_order_quantity === null ? null : parseFloat(m.min_order_quantity),
      unit: spec.unit || null,
      base_quantity: spec.base_quantity,
      base_unit: spec.base_unit,
      stock_target: check.target.kind,
      // 구매자 수정 화면은 자기 재고 이름으로 고른다(2026-10-15 buyer-po-edit §4-1). 판매자 화면은 name 그대로.
      stock_name: check.stockRow.name || null
    });
  }
  // 판매자가 고르는 목록 — 이름은 **판매자 자기 상품명**(받은 주문 목록·상세와 같은 단일 소스).
  //   구매자 재고 이름을 쓰면 한 재고에 연결된 다른 상품 둘(옛 이름·새 이름)이 같은 이름으로 보인다.
  await attachSellerProductIdentity({ items: out });
  for (const p of out) p.name = p.seller_product_name || supplierFacingName(p.name) || null;
  out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  return out;
}

/** 금액 한 줄 — 반올림 규칙은 구매자 경로와 같아야 한다. */
function lineTotalOf(qty, unitPrice) {
  return Math.round((qty * unitPrice) * 100) / 100;
}

/**
 * 요청 줄 → PurchaseOrderItem 생성 attrs.
 * ⚠ 단가는 **판매자 카탈로그의 현재 값**을 서버가 채운다 — 요청 본문의 unit_price 는 믿지 않는다.
 */
async function buildAmendedLine(po, raw, mapping, stockRow, target, transaction, carriedOptions = null) {
  const qty = parseFloat(raw.quantity_ordered);
  // 남는 줄의 고른 옵션은 그대로 따라간다 — 단가 = 연결 현재가 + 그 줄 스냅샷 조정액(utils/poLineOptions.js).
  //   수정 화면은 옵션을 고르지 못하므로 새로 넣는 줄은 옵션 없음.
  const options = optionsArray(carriedOptions).length ? optionsArray(carriedOptions) : null;
  const unitPrice = Math.round(((parseFloat(mapping.unit_price) || 0) + optionsAdjustment(options)) * 100) / 100;
  const spec = await resolveOrderLine(mapping, stockRow, transaction);
  return {
    purchase_order_id: po.id,
    ...stockTargetAttrs(target.key, target.id),
    ingredient_seller_product_id: mapping.id,
    quantity_ordered: qty,
    quantity_received: 0,
    unit: spec.unit || null,
    base_quantity: spec.base_quantity,
    base_unit: spec.base_unit,
    unit_price: unitPrice,
    unit_conversion: parseFloat(mapping.unit_conversion) || 1,
    line_total: lineTotalOf(qty, unitPrice),
    options,
    notes: raw.notes ? String(raw.notes).slice(0, 255) : null,
    description: descriptionWithOptions(stockRow.name, options)
  };
}


/**
 * 무엇이 바뀌었는지 — 이유가 비어도 구매자는 이걸 보고 안다(그래서 이유는 선택, diff 는 항상).
 * 같은 상품이 여러 줄일 수 있으므로 «상품 + 순서» 로 짝짓지 않고 상품 기준으로 합쳐 비교한다.
 */
function diffLines(beforeRows, afterAttrs) {
  const keyOf = (r) => {
    const t = ['ingredient_id', 'product_ingredient_id', 'product_id', 'brand_product_id']
      .map((k) => (r[k] ? `${k}:${r[k]}` : null)).filter(Boolean)[0] || 'unknown';
    return `${t}|${r.ingredient_seller_product_id || 0}|${optionsKey(r.options)}`;
  };
  const snap = (r) => ({
    name: r.description || null,
    quantity: parseFloat(r.quantity_ordered) || 0,
    unit: r.unit || null,
    unit_price: parseFloat(r.unit_price) || 0,
    line_total: parseFloat(r.line_total) || 0
  });

  const before = new Map();
  for (const r of beforeRows) before.set(keyOf(r), snap(r));
  const after = new Map();
  for (const r of afterAttrs) after.set(keyOf(r), snap(r));

  const changes = [];
  for (const [k, b] of before) {
    const a = after.get(k);
    if (!a) { changes.push({ type: 'removed', before: b, after: null }); continue; }
    if (a.quantity !== b.quantity || a.unit_price !== b.unit_price) {
      changes.push({ type: 'changed', before: b, after: a });
    }
  }
  for (const [k, a] of after) {
    if (!before.has(k)) changes.push({ type: 'added', before: null, after: a });
  }
  return changes;
}

// ============================================
// 구매자(매장) 쪽 수정 — 2026-10-15 Fable 설계 .claude/fable-design-20261015-buyer-po-edit.md §3
// ============================================

/**
 * 구매자가 고칠 수 있는 상태 = 판매자가 확인하기 전. (판매자 AMENDABLE_STATUSES 와 다르다 — 판매자는 confirmed 도 고친다)
 *   외부 공급업체는 confirm 이 없어 수령 전까지 submitted 에 머문다 → 사실상 «언제나»(Irene R1).
 *   Irene Q1(설계 §10) 답이 «승인 뒤엔 불가» 면 isExternal=false 쪽에서 'submitted' 를 뺀다 — 이 한 줄.
 *   draft 는 Staging(품목 빼기·장바구니)이 맡는다.
 */
// eslint-disable-next-line no-unused-vars
function buyerAmendableStatuses(isExternal) {
  return ['pending_approval', 'submitted'];
}

/**
 * 이 발주가 지금 «오너가 손을 댄 채» 나가 있는가 — 마지막 'submitted' 이력이 오너 승인·오너 사전승인(정기 발주)·오너 직접 보냄인가.
 * 마지막 것만 본다: 반려·승인취소 뒤 매장이 다시 보낸 발주는 오너 손을 다시 거치지 않았으면 매장 것이다.
 * 새 이력은 owner_signed:true 를 달고(approve 라우트·applySubmitGate), 옛 이력은 그 세 곳이 쓰는 문구로 가린다.
 */
const OWNER_SIGNED_NOTE = /^(Approved by Owner|Pre-approved by Owner|Submitted by Owner)/;
function ownerSignedOff(po) {
  let ti = po && po.tracking_info;
  if (typeof ti === 'string') { try { ti = JSON.parse(ti); } catch { ti = null; } }
  const events = ti && Array.isArray(ti.events) ? ti.events : [];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || e.status !== 'submitted') continue;
    return e.owner_signed === true || OWNER_SIGNED_NOTE.test(String(e.note || ''));
  }
  return false;
}

/**
 * 구매자 수정을 막는 조건 — 첫 번째 걸리는 것 하나. null 이면 고칠 수 있다.
 * ⚠ 상세 GET 의 can_amend/amend_blocked 와 POST amend 거부가 **이 함수 하나**를 부른다.
 * @returns {null | {code:string, message:string, http:number}}
 */
function buyerAmendBlock(po, lines, { isExternal, actorIsOwner } = {}) {
  if (!buyerAmendableStatuses(!!isExternal).includes(po.status)) {
    return { code: 'BAD_STATUS', http: 400, message: `Cannot edit an order in status '${po.status}'` };
  }
  // 오너가 이미 승인했거나 오너가 직접 보낸 발주는 매장이 고치지 못한다 (2026-11-04 Irene «오너가 했으면 아이템 추가 안되어야지»).
  //   승인 대기(pending_approval) 중에는 오너가 아직 정하지 않았으니 매장이 고칠 수 있다. 오너 본인은 계속 고칠 수 있다.
  //   매장이 고쳐야 하면 오너가 «승인 취소»(승인 대기로 되돌림)한 뒤 고친다.
  if (!actorIsOwner && po.status !== 'pending_approval' && ownerSignedOff(po)) {
    return {
      code: 'OWNER_APPROVED', http: 400,
      message: 'The Owner has already approved or placed this order — ask the Owner to edit it or to revoke the approval first'
    };
  }
  if (po.trade_invoice_id) {
    return { code: 'ALREADY_INVOICED', http: 400, message: 'Cannot edit an order that already has an invoice' };
  }
  if (po.invoice_reconciled_at) {
    return { code: 'ALREADY_RECONCILED', http: 400, message: 'Cannot edit an order whose supplier invoice is reconciled' };
  }
  // 낸 돈과 발주 총액이 어긋나면 장부가 갈라진다 — «Reverse payment» 뒤에 고친다. (ENUM: unpaid·paid·refunded)
  if (po.payment_status === 'paid') {
    return { code: 'ALREADY_PAID', http: 400, message: 'Cannot edit a paid order — reverse the payment first' };
  }
  const rows = lines || [];
  if (rows.some(r => (parseFloat(r.quantity_received) || 0) > 0)) {
    return { code: 'ALREADY_RECEIVED', http: 400, message: 'Cannot edit an order that already has received quantities' };
  }
  if (rows.some(r => r.shipped_at)) {
    return { code: 'ALREADY_SHIPPED', http: 409, message: 'Cannot edit an order that already has dispatched items' };
  }
  return null;
}

/**
 * 출고 뒤 «실제 보낸 양으로 정정»(POST /api/seller-orders/:id/correct-delivery)을 막는 조건 — 첫 번째 걸리는 것 하나.
 *   (2026-11-07 Fable 설계 .claude/fable-design-20261107-post-delivery-amend.md §2-2)
 * ⚠ 목록·상세의 can_correct/correct_blocked 와 POST 거부가 **이 함수 하나**를 부른다(«화면엔 떴는데 저장하면 400» 금지).
 * 허용 = 출고 뒤 ~ 결제 전. 수령 전·후 모두(Irene «고객이 받은 거 완료하거나 인보이스 결제 전»).
 * @param invoice  po.trade_invoice_id 의 청구서(없으면 null — 청구서 없는 옛 건도 정정 가능)
 * @returns {null | {code:string, message:string, http:number}}
 */
const CORRECTABLE_STATUSES = ['shipped', 'in_transit', 'delivered', 'partial_received', 'received'];
// eslint-disable-next-line no-unused-vars
function sellerCorrectionBlock(po, lines, invoice) {
  if (!CORRECTABLE_STATUSES.includes(po.status)) {
    return { code: 'BAD_STATUS', http: 400, message: `Quantities can be corrected only after dispatch (current status '${po.status}')` };
  }
  // 돈이 오간 뒤(paid·refunded)의 정정은 원장을 사람이 봐야 한다 — «unpaid» 만 통과
  if (po.payment_status !== 'unpaid') {
    return { code: 'ALREADY_PAID', http: 400, message: 'This order has been paid — reverse the payment before correcting quantities' };
  }
  if (po.invoice_reconciled_at) {
    return { code: 'ALREADY_RECONCILED', http: 400, message: 'The supplier invoice for this order is already reconciled' };
  }
  if (invoice && ['paid', 'payment_submitted', 'cancelled'].includes(invoice.status)) {
    return {
      code: 'INVOICE_LOCKED', http: 409,
      message: invoice.status === 'payment_submitted'
        ? 'The buyer has submitted payment for this invoice — reject the payment submission first'
        : `The invoice is ${invoice.status} and cannot be rewritten`
    };
  }
  return null;
}

/**
 * 구매자 «받은 만큼으로 끝내기»(POST /purchase-orders/:id/receive · remainder:'close')를 막는 조건 — 첫 번째 걸리는 것 하나.
 *   (2026-12-25 Fable 설계 .claude/fable-design-20261225-po-receive-different-qty.md §3-2)
 * ⚠ 상세·목록의 can_close_short/close_short_blocked 와 POST 거부가 **이 함수 하나**를 부른다.
 * 끝내는 방식 둘 (2026-12-25 D63):
 *   direct         — 외부 공급업체(상대 계정 없음): 누르는 즉시 주문 금액이 받은 만큼으로 줄어든다(services/poReceiveClose).
 *   seller_confirm — 계정 있는 판매자: 재고만 받은 만큼, 금액은 판매자가 확인할 때(services/poShortClaim). 결제·청구서 유무로 막지 않는다.
 * @param isExternal utils/sellerNames.isExternalSeller 판정값
 * @param targets    Map<item_id, 끝낸 뒤 받은 양> — 줄 검사(POST 때만). 없으면 주문 단위 조건만 본다
 * @param returns    이 발주의 반품 행들(targets 와 같이)
 * @returns {{block:{code:string, message:string, http:number}} | {mode:'direct'|'seller_confirm'}}
 */
function buyerCloseShortMode(po, lines, opts = {}) {
  const block = closeShortBlockOf(po, lines, opts);
  return block ? { block } : { mode: opts.isExternal ? 'direct' : 'seller_confirm' };
}

function closeShortBlockOf(po, lines, { isExternal, targets = null, returns = [] } = {}) {
  const { RECEIVABLE_STATUSES } = require('./poStatuses');
  if (!RECEIVABLE_STATUSES.includes(po.status)) {
    return { code: 'BAD_STATUS', http: 400, message: `Cannot receive a ${po.status} purchase order` };
  }
  if (!isExternal) {
    if (po.short_claim_state) return { code: 'CLAIM_EXISTS', http: 409, message: 'A shortage was already reported on this order' };
    if (targets && !(lines || []).some(l => (targets.get(Number(l.id)) || 0) > 0)) {
      return { code: 'NO_LINES', http: 400, message: 'Nothing was received — ask the seller to cancel the order' };
    }
    return null;
  }
  if (po.payment_status !== 'unpaid') {
    return { code: 'ALREADY_PAID', http: 400, message: 'This order has a payment recorded — reverse the payment first, then close it with what you received' };
  }
  if (po.invoice_reconciled_at) {
    return { code: 'ALREADY_RECONCILED', http: 400, message: 'The supplier invoice for this order is already reconciled' };
  }
  if (po.trade_invoice_id) {
    return { code: 'HAS_INVOICE', http: 400, message: 'This order already has an invoice' };
  }
  if (!targets) return null;
  const rows = lines || [];
  if (!rows.some(l => (targets.get(Number(l.id)) || 0) > 0)) {
    return { code: 'NO_LINES', http: 400, message: 'Nothing was received — cancel the order instead' };
  }
  for (const l of rows) {
    const q = targets.get(Number(l.id)) || 0;
    if (q >= (parseFloat(l.quantity_ordered) || 0)) continue;
    const mine = returns.filter(r => Number(r.purchase_order_item_id) === Number(l.id));
    const open = mine.filter(r => ['requested', 'approved'].includes(r.status)).reduce((s, r) => s + (parseFloat(r.quantity) || 0), 0);
    if (open > q + 0.005 || (q === 0 && mine.length > 0)) {
      return { code: 'LINE_HAS_RETURNS', http: 400, message: `Returns on this line total ${Math.round(open * 100) / 100} — the quantity cannot go below that` };
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 반품 — 돈 판정 하나 (2026-11-17 · .claude/fable-design-20261117-po-returns-seller-and-deduct.md §2)
//   구매자 신청 · 판매자 직접 반품 · 승인 · 목록/상세 can_return 이 전부 이 함수를 부른다.
//   Irene «결제가 된 경우 말고는 되어야 해» — 결제된 주문은 반품이 청구를 줄일 수 없으니 막는다.
//   refunded(결제를 되돌린 것)·직영 정산(INTERNAL — 실제 결제 아님)·대조 끝난 외부 업체 주문은 통과.
// ─────────────────────────────────────────────────────────────────────────────
const RETURNABLE_STATUSES = ['received', 'partial_received', 'delivered'];
const isInternalSettlement = (po, invoice) =>
  po.payment_method === 'internal' && (!invoice || invoice.payment_method === 'internal');

/**
 * 반품 정산 방식 판정 (2026-11-23 · .claude/fable-design-20261123-seller-order-cancel-edit-refund.md §4-2)
 *   { block } — 반품 불가 / { mode: 'deduct' } — 청구서에서 뺀다(결제 전) / { mode: 'refund' } — 돌려줄 돈을 적는다(결제 후).
 *   Irene «고객이 돌려보내거나 환불요청 하는 거 … 서로 승인하고 대응하게» — 결제된 주문도 반품 → 환불로 간다
 *   (11-17 에는 ALREADY_PAID 로 막았다). 낸 청구서·정산서는 건드리지 않는다.
 */
function returnSettlement(po, invoice, soa) {
  if (!RETURNABLE_STATUSES.includes(po.status)) {
    return { block: { code: 'BAD_STATUS', http: 400, message: `Returns are only possible after delivery (current status '${po.status}')` } };
  }
  if (isInternalSettlement(po, invoice)) return { mode: 'deduct' };   // 직영 정산 — 돈이 오간 적 없다
  if (invoice && invoice.status === 'payment_submitted') {
    return { block: { code: 'INVOICE_LOCKED', http: 409, message: 'Payment for this invoice has been submitted — reject the payment submission first' } };
  }
  if (soa && soa.status === 'payment_submitted') {
    return { block: { code: 'SOA_LOCKED', http: 409, message: 'Payment for the statement that contains this invoice has been submitted — wait until it is confirmed or rejected' } };
  }
  if (invoice && invoice.status === 'cancelled') {
    return { block: { code: 'INVOICE_LOCKED', http: 409, message: 'The invoice is cancelled and cannot be reduced' } };
  }
  if (po.payment_status === 'paid' || (invoice && invoice.status === 'paid') || (soa && soa.status === 'paid')) {
    return { mode: 'refund' };
  }
  if (invoice && Number(invoice.paid_amount) > 0) {
    return { block: { code: 'INVOICE_LOCKED', http: 409, message: 'This invoice is partly paid and cannot be reduced' } };
  }
  return { mode: 'deduct' };
}

/**
 * 부족 신고 «신고대로 반영» 의 돈 방식 — 반품 판정(returnSettlement)을 그대로 쓰고 이름만 옮긴다 (2026-12-25 D63).
 *   { block } / { mode:'refund' } 청구서 그대로 + 돌려줄 돈 / { mode:'rewrite' } 줄·청구서 고침 / { mode:'internal' } 직영 정산(돈 이동 없음)
 *   결제를 되돌린(refunded) 주문은 판매자가 쥔 돈이 없어 rewrite — 보통 정정(sellerCorrectionBlock)이 막는 것과 다르다(설계 §10).
 */
function shortClaimSettlement(po, invoice, soa) {
  const r = returnSettlement(po, invoice, soa);
  if (r.mode !== 'deduct') return r;
  return { mode: isInternalSettlement(po, invoice) ? 'internal' : 'rewrite' };
}

/** 예전 이름 그대로(부르는 곳 무접촉) — 반품을 막는 이유만 돌려준다. 결제된 주문은 이제 막지 않는다(환불로 간다). */
function returnMoneyBlock(po, invoice, soa) {
  const r = returnSettlement(po, invoice, soa);
  return r.block || null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 판매자 주문 취소 판정 (2026-11-23 · 설계 §2-1)
//   Irene «주문 삭제하는 게 없어. 배송완료해도 수정이나 삭제가 필요한 경우 해야 해. 인보이스도 같이 바뀌어야 하고 결제 안된 건.»
//   목록·상세 can_cancel/cancel_blocked 와 POST /seller-orders/:id/cancel 거부가 이 함수 하나를 부른다.
//   submitted 는 기존 «Reject», closed·cancelled 는 끝난 것. 결제된 주문은 반품→환불로.
// ─────────────────────────────────────────────────────────────────────────────
const SELLER_CANCELLABLE_STATUSES = ['confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received', 'received', 'delivery_failed'];

/**
 * @param returns  이 발주의 반품 행들(status 만 있으면 된다)
 * @returns {null | {code:string, message:string, http:number}}
 */
function sellerCancelBlock(po, invoice, soa, returns) {
  if (!SELLER_CANCELLABLE_STATUSES.includes(po.status)) {
    return { code: 'BAD_STATUS', http: 400, message: `This order cannot be cancelled in status '${po.status}'` };
  }
  const rs = Array.isArray(returns) ? returns : [];
  if (rs.some(r => r.status === 'requested')) {
    return { code: 'RETURN_PENDING', http: 409, message: 'Approve or reject the pending return request first' };
  }
  if (rs.some(r => r.status === 'approved')) {
    return { code: 'HAS_RETURNS', http: 400, message: 'This order already has processed returns — use Return items for the rest' };
  }
  if (isInternalSettlement(po, invoice)) return null;   // 직영 정산 — 돈이 오간 적 없다
  if (po.payment_status === 'paid') {
    return { code: 'ALREADY_PAID', http: 400, message: 'This order is paid — use Return items to refund it' };
  }
  if (invoice && (['paid', 'payment_submitted'].includes(invoice.status) || Number(invoice.paid_amount) > 0)) {
    return {
      code: 'INVOICE_LOCKED', http: 409,
      message: invoice.status === 'payment_submitted'
        ? 'The buyer has submitted payment for this invoice — reject the payment submission first'
        : 'The invoice for this order is already paid — use Return items to refund it'
    };
  }
  if (soa && ['paid', 'payment_submitted'].includes(soa.status)) {
    return { code: 'SOA_LOCKED', http: 409, message: 'The statement that contains this invoice is already paid or submitted' };
  }
  return null;
}

/**
 * 일부 배송 때 «남은 몫 떼어 내기»(POST /seller-orders/:id/ship 의 split)를 막는 조건 — 첫 번째 걸리는 것 하나.
 *   (2026-12-25 Fable 설계 .claude/fable-design-20261225-partial-delivery-split.md §4)
 * ⚠ 목록·상세 can_split 과 POST 거부가 **이 함수 하나**를 부른다. 막힌 주문은 옛 길(같은 주문에 남겨 두고 나중에 보냄)로 간다.
 * 결제된 주문은 돈이 주문 전체로 치러졌으니 나누지 않는다. 직영 정산(INTERNAL)은 돈이 오간 적이 없어 통과.
 * @param goods 배송 대상 줄(서비스 줄 뺀 것)
 */
function splitBlock(po, goods, invoice, soa) {
  if (po.shipped_at || po.status === 'delivered') {
    return { code: 'ALREADY_SHIPPED', http: 409, message: 'Already shipped' };
  }
  if (po.status !== 'confirmed') {
    return { code: 'BAD_STATUS', http: 400, message: `Cannot split an order in status '${po.status}'` };
  }
  if (!(goods || []).some(l => !l.shipped_at)) {
    return { code: 'NOTHING_TO_SHIP', http: 400, message: 'This order has nothing to deliver' };
  }
  if (po.invoice_reconciled_at) {
    return { code: 'ALREADY_RECONCILED', http: 400, message: 'The supplier invoice for this order is already reconciled' };
  }
  if (isInternalSettlement(po, invoice)) return null;
  if (po.payment_status !== 'unpaid') {
    return { code: 'ALREADY_PAID', http: 400, message: 'This order is already paid — remaining items stay on this order' };
  }
  if (invoice && (['paid', 'payment_submitted', 'cancelled'].includes(invoice.status) || Number(invoice.paid_amount) > 0)) {
    return { code: 'INVOICE_LOCKED', http: 409, message: 'The invoice for this order is already paid or submitted — remaining items stay on this order' };
  }
  if (soa && ['paid', 'payment_submitted'].includes(soa.status)) {
    return { code: 'SOA_LOCKED', http: 409, message: 'The statement that contains this invoice is already paid or submitted' };
  }
  return null;
}

module.exports = {
  splitBlock,
  CORRECTABLE_STATUSES,
  sellerCorrectionBlock,
  buyerCloseShortMode,
  shortClaimSettlement,
  RETURNABLE_STATUSES,
  returnMoneyBlock,
  returnSettlement,
  SELLER_CANCELLABLE_STATUSES,
  sellerCancelBlock,
  isInternalSettlement,
  buyerAmendableStatuses,
  buyerAmendBlock,
  ownerSignedOff,
  AMENDABLE_STATUSES,
  buyerEntityOf,
  mappingUsableBy,
  listAmendableProducts,
  buildAmendedLine,
  diffLines,
  lineTotalOf
};
