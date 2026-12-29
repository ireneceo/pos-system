/**
 * Purchase Order Service (Sprint 4 — Supply Chain Design 4)
 *
 * Trade Invoice auto-issuance on PO receive.
 * Idempotent (skip if already invoiced).
 */
const {
  PurchaseOrder, PurchaseOrderItem, Invoice, InvoiceItem,
  SupplierContract, SupplierCompany, Brand, Foodcourt, Restaurant, User
} = require('../models');
const { finalizeInvoice } = require('../utils/invoiceCalculation');
// 공급업체 판매품목명 해석 단일 소스 — 화면·인쇄본·공유메시지·인보이스가 같은 이름을 써야 한다.
const { attachSellerProductIdentity } = require('../utils/sellerProductIdentity');
const { isInternalSettlement } = require('../utils/paymentTerms');

/**
 * Compute payer_type, payer_id, restaurant_id from PO buyer side.
 */
async function resolvePayer(po) {
  if (po.entity_type === 'restaurant') {
    return { payer_type: 'restaurant', payer_id: po.entity_id, restaurant_id: po.entity_id };
  }
  if (po.entity_type === 'brand') {
    const brand = await Brand.findByPk(po.entity_id);
    return { payer_type: 'brand_manager', payer_id: brand?.owner_id || null, restaurant_id: null };
  }
  if (po.entity_type === 'foodcourt') {
    const foodcourt = await Foodcourt.findByPk(po.entity_id);
    return { payer_type: 'foodcourt_manager', payer_id: foodcourt?.owner_id || null, restaurant_id: null };
  }
  return { payer_type: 'external', payer_id: null, restaurant_id: null };
}

/**
 * Compute due_date from payment terms.
 *  - Immediate / COD / NET_X → invoice date + N days (default 7)
 *  - Monthly SOA → next month's payment_due_day
 */
function computeDueDate(paymentTerms, invoiceDate = new Date()) {
  const terms = paymentTerms || {};
  const cycle = terms.invoice_cycle || 'immediate';

  if (cycle === 'monthly_soa') {
    const dueDay = parseInt(terms.payment_due_day, 10) || 15;
    const next = new Date(invoiceDate.getFullYear(), invoiceDate.getMonth() + 1, dueDay);
    return next;
  }

  // Immediate variants
  let netDays = 7;
  if (terms.terms === 'NET_15') netDays = 15;
  else if (terms.terms === 'NET_30') netDays = 30;
  else if (terms.terms === 'NET_60') netDays = 60;
  else if (terms.terms === 'COD') netDays = 0;

  const due = new Date(invoiceDate);
  due.setDate(due.getDate() + netDays);
  return due;
}

/**
 * Generate trade invoice number.
 *  TRD-{TYPE_PREFIX}{seller_id}-{YYYYMMDD}-{seq}
 */
async function generateTradeInvoiceNumber(po) {
  const prefix = po.seller_type === 'supplier' ? 'SUP'
    : po.seller_type === 'brand' ? 'BRD'
    : po.seller_type === 'foodcourt' ? 'FC'
    : 'SA';
  const sellerId = po.seller_entity_id || 0;
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const baseNumber = `TRD-${prefix}${sellerId}-${dateStr}`;

  // 다음 번호 = 가장 큰 끝 번호 + 1 (2026-12-29 Fable 판정 M8).
  //   예전엔 «개수 + 1» 이라 가운데 번호가 지워지면 이미 있는 번호가 또 나왔고, 그 청구서는 조용히 안 만들어졌다.
  const [row] = await Invoice.sequelize.query(
    `SELECT MAX(CAST(SUBSTRING_INDEX(invoice_number, '-', -1) AS UNSIGNED)) AS last FROM invoices WHERE invoice_number LIKE :p`,
    { replacements: { p: `${baseNumber}-%` }, type: Invoice.sequelize.QueryTypes.SELECT });
  const seq = String((Number(row && row.last) || 0) + 1).padStart(3, '0');
  return `${baseNumber}-${seq}`;
}

/**
 * Get payment_terms from PO context.
 *  - supplier seller → SupplierContract.payment_terms
 *  - brand seller + restaurant buyer → Restaurant.brand_billing_terms
 *  - foodcourt seller + restaurant buyer → Restaurant.foodcourt_billing_terms
 *  - others (system_admin, BG/FG buyer with brand/foodcourt seller) → default Immediate
 *
 * BG/FG → Restaurant trade billing terms — see docs/BG_FG_TRADE_BILLING.md.
 * Restaurant.{brand,foodcourt}_billing_terms uses the same JSON schema as
 * SupplierContract.payment_terms, so it can be returned as-is.
 */
async function resolvePaymentTerms(po) {
  // Supplier seller — existing behavior
  if (po.seller_type === 'supplier' && po.contract_id) {
    const contract = await SupplierContract.findByPk(po.contract_id);
    if (contract?.payment_terms) return contract.payment_terms;
  }

  // Brand / Foodcourt seller → Restaurant buyer-only billing terms.
  // BG/FG buyers (BG buying from another brand) keep default — that scenario isn't a use case.
  if (po.entity_type === 'restaurant' && po.entity_id) {
    if (po.seller_type === 'brand' && po.seller_entity_id) {
      const r = await Restaurant.findByPk(po.entity_id, {
        attributes: ['id', 'brand_id', 'brand_billing_terms']
      });
      // Sanity: only honor terms if buyer's brand_id matches the seller brand
      if (r && r.brand_id === po.seller_entity_id && r.brand_billing_terms) {
        return r.brand_billing_terms;
      }
    } else if (po.seller_type === 'foodcourt' && po.seller_entity_id) {
      const r = await Restaurant.findByPk(po.entity_id, {
        attributes: ['id', 'foodcourt_id', 'foodcourt_billing_terms']
      });
      if (r && r.foodcourt_id === po.seller_entity_id && r.foodcourt_billing_terms) {
        return r.foodcourt_billing_terms;
      }
    }
  }

  // 합의된 결제조건이 없다. `agreed:false` 로 표시해 두면 마감일을 붙일지 말지를
  // 부르는 쪽이 정할 수 있다 — 외부 공급업체는 마감일 자체를 비운다(아래 resolveDueDate).
  return { terms: 'NET_15', invoice_cycle: 'immediate', currency: po.currency || 'MYR', agreed: false };
}

/**
 * 이 발주의 판매자가 **외부(미가입) 공급업체이고 합의된 결제조건이 없는가.**
 *
 * 왜 필요한가 (2026-09-10 Fable 판정):
 *   `payment_terms` 는 `supplier_contracts` — 즉 **우리 솔루션에 가입한** 공급업체의 계약 —
 *   에만 있다. 외부 공급업체는 계약 행 자체가 없어 결제조건을 넣을 자리가 구조적으로 없고,
 *   그래서 위 폴백 `NET_15` 를 탔다. 그건 **합의한 적 없는 지어낸 값**이다.
 *   외부 공급업체 청구서는 받을 쪽이 시스템 안에 없는 «매입채무 기록»이므로 마감일을 비운다.
 *
 * ⛔ 브랜드·푸드코트 판매자는 여기 해당하지 않는다 — `brand_billing_terms` 가 비었을 때의
 *    NET_15 는 **내부 판매자 정책**이라 그대로 둔다.
 */
async function isExternalSupplierWithoutTerms(po) {
  if (po.seller_type !== 'supplier' || !po.seller_entity_id) return false;
  const sc = await SupplierCompany.findByPk(po.seller_entity_id, {
    attributes: ['id', 'is_system_registered']
  });
  if (!sc || sc.is_system_registered) return false;
  // 외부 업체 계약의 payment_terms 는 구매자가 적은 «청구 방식»(월별 정산서 등, 2026-10-07)일 수 있다.
  //   그건 NET 합의가 아니다 — 월별이어도 건별 청구서 마감일은 비우고 정산서에만 마감일을 붙인다(Fable 판정 A-7).
  //   NET 키(terms)가 실제로 있을 때만 합의된 조건으로 본다.
  if (po.contract_id) {
    const contract = await SupplierContract.findByPk(po.contract_id);
    if (contract?.payment_terms?.terms) return false;
  }
  return true;
}

/**
 * 그 발주가 배송 완료된 시각 — 추적 기록의 마지막 «delivered», 없으면 받은 시각(received_at), 둘 다 없으면 null.
 * 미래 시각은 쓰지 않는다(잘못된 기록이 발행일을 앞으로 밀지 않게).
 */
function deliveredAtOf(po) {
  let info = po.tracking_info;
  if (typeof info === 'string') { try { info = JSON.parse(info); } catch { info = null; } }
  const events = Array.isArray(info?.events) ? info.events : [];
  const delivered = events.filter((e) => e && e.status === 'delivered' && e.at).map((e) => new Date(e.at)).filter((d) => !isNaN(d));
  const at = delivered.length ? delivered[delivered.length - 1] : (po.received_at ? new Date(po.received_at) : null);
  if (!at || isNaN(at) || at > new Date()) return null;
  return at;
}

/**
 * Create Trade Invoice for a received PO.
 * Idempotent: skip if po.trade_invoice_id is already set.
 */
/**
 * 거래 청구서 한 줄의 모양 — createTradeInvoice 와 «출고 뒤 수량 정정»(seller-orders correct-delivery)이 같이 쓴다
 *   (2026-11-07 Fable 설계 §3-3 · 같은 줄 모양을 두 곳에 복제하지 않기 위한 기계적 추출 — 동작 변경 0).
 * @param item  attachSellerProductIdentity 를 거친 평문 발주 줄(seller_product_name 이 있으면 그 이름)
 */
function tradeInvoiceLineAttrs(invoiceId, item) {
  // 늘 주문량대로 청구한다 (2026-12-25 D63 — 2026-10-08 «받은 양으로 청구» 를 바꿈).
  //   덜 받은 주문은 판매자가 부족 신고를 반영할 때 줄·청구서가 같이 내려간다(services/poShortClaim).
  return {
    invoice_id: invoiceId,
    description: item.seller_product_name || item.description || `Item #${item.id}`,
    quantity: item.quantity_ordered,
    unit: item.unit || null,
    unit_price: item.unit_price,
    calculated_amount: item.line_total,
    total_amount: item.line_total,
    tax_amount: 0,
    item_type: 'product',
    calculation_method: 'fixed'
  };
}

/**
 * 거래 청구서의 발행자(issuer_type·issuer_id) — createTradeInvoice 와 settlementModeForPo 가 같이 쓴다(값을 두 번 적지 않는다).
 */
function tradeIssuerOf(po) {
  return {
    issuer_type: po.seller_type === 'system_admin' ? 'system_admin' : po.seller_type,
    issuer_id: po.seller_entity_id || 1, // SA defaults to 1
  };
}

/**
 * 청구서가 생기기 전 발주의 정산 방식 — 'internal' | 'monthly_soa' | 'per_order'
 * (2026-12-19 Fable 설계 po-approve-and-pay §1-2).
 * 승인 순간에는 거래 청구서가 아직 없어 recordPayment 의 월결제 검사(연결 청구서 기준)가 돌지 않는다.
 * 그래서 청구서가 나중에 받게 될 값과 같은 답을 발주로 미리 낸다 — 기존 함수만 조합한다.
 *   internal    : createTradeInvoice 의 isInternalSettlement(resolvePaymentTerms) 와 같다
 *   monthly_soa : utils/payViaSoa.monthlySoaTermsFor 에 청구서가 가질 발행자·낼 쪽을 넣은 결과
 */
async function settlementModeForPo(po) {
  const paymentTerms = await resolvePaymentTerms(po);
  if (isInternalSettlement(paymentTerms)) return 'internal';
  const payer = await resolvePayer(po);
  const { monthlySoaTermsFor } = require('../utils/payViaSoa');
  const monthly = await monthlySoaTermsFor({
    invoice_category: 'trade',
    ...tradeIssuerOf(po),
    payer_type: payer.payer_type,
    payer_id: payer.payer_id,
  });
  return monthly ? 'monthly_soa' : 'per_order';
}

/**
 * 발주 1건 = 청구서 1장. 같은 발주를 두 곳이 동시에 부르면(수령 직후 발행 ↔ 정산서 채우기) 두 장이 나올 수 있어
 * 발주 번호로 이름 붙인 DB 잠금 하나를 잡고 줄을 세운다(2026-12-29 Fable 판정 M8).
 *   발주 행을 FOR UPDATE 로 잠그지 않는 까닭: 안쪽(finalizeInvoice·반품 붙이기·발주 갱신)이 각자 자기 연결로 써서
 *   행 잠금이면 자기 자신을 기다린다. 이름 잠금은 행을 막지 않고, 연결이 끊기면 저절로 풀린다.
 *   ⚠ 여전히 **커밋 뒤**에 부른다(아래 issueTradeInvoiceAfterCommit 설명).
 */
async function createTradeInvoice(po) {
  const { sequelize } = Invoice;
  const lockName = `trade_invoice_po_${po.id}`;
  const one = (sql, transaction) => sequelize.query(sql, { replacements: { n: lockName }, type: sequelize.QueryTypes.SELECT, transaction });
  return sequelize.transaction(async (t) => {           // 잠금이 한 연결에 묶이게 연결을 붙잡아 두는 용도
    const [got] = await one('SELECT GET_LOCK(:n, 20) AS ok', t);
    if (Number(got.ok) !== 1) throw new Error(`Trade invoice for PO ${po.id} is being issued by another request`);
    try {
      return await issueTradeInvoice(po);
    } finally {
      await one('SELECT RELEASE_LOCK(:n) AS ok', t);
    }
  });
}

/** 번호가 겹치면(다른 발주와 동시 발행) 다시 뽑아 최대 5번. 그래도 안 되면 오류를 올린다 — 삼키지 않는다. */
async function createInvoiceWithNumber(po, attrs) {
  for (let attempt = 1; ; attempt++) {
    const invoice_number = await generateTradeInvoiceNumber(po);
    try {
      return await Invoice.create({ ...attrs, invoice_number });
    } catch (e) {
      const taken = e.name === 'SequelizeUniqueConstraintError' && (e.errors || []).some(x => String(x.path).includes('invoice_number'));
      if (!taken || attempt >= 5) throw e;
      console.warn(`[trade-invoice] number ${invoice_number} taken, retry ${attempt}/5`);
      await new Promise(r => setTimeout(r, 20 + Math.random() * 80));
    }
  }
}

async function issueTradeInvoice(po) {
  // Reload with items to ensure freshness
  const fullPo = await PurchaseOrder.findByPk(po.id, {
    include: [{ model: PurchaseOrderItem, as: 'items' }]
  });
  if (!fullPo) return null;

  // Idempotency check
  if (fullPo.trade_invoice_id) {
    const existing = await Invoice.findByPk(fullPo.trade_invoice_id);
    if (existing) return existing;
  }

  const paymentTerms = await resolvePaymentTerms(fullPo);
  const payer = await resolvePayer(fullPo);
  const invoiceDate = new Date();
  // 발행일 = **배송 완료일** (2026-10-30 Irene «배송완료일 기준으로 다 발행일 맞춰») — 늦게 만든 청구서
  //   (구매자가 며칠 뒤 «받았어요» · 정산서 직전 채우기)도 그 물건이 간 날로 찍는다. 배송 기록이 없으면
  //   받은 날, 그것도 없으면(확정 시점 발행 등) 만드는 날. 마감일은 만드는 날 기준 그대로 — 소급하면
  //   만들자마자 연체가 된다.
  const issuedAt = deliveredAtOf(fullPo) || invoiceDate;
  // 외부 공급업체 + 합의된 결제조건 없음 → **마감일 없음(NULL)**. 지어낸 NET_15 를 쓰지 않는다.
  const noAgreedTerms = await isExternalSupplierWithoutTerms(fullPo);
  const dueDate = noAgreedTerms ? null : computeDueDate(paymentTerms, invoiceDate);

  // Resolve issued_by user (NOT NULL):
  //  - supplier seller → SupplierCompany.owner_id
  //  - brand seller → Brand.owner_id
  //  - foodcourt seller → Foodcourt.owner_id
  //  - system_admin → fallback to po.created_by_user_id (SA-issued via PO creator)
  let issuedBy = fullPo.created_by_user_id || 1;
  if (fullPo.seller_type === 'supplier' && fullPo.seller_entity_id) {
    const sc = await SupplierCompany.findByPk(fullPo.seller_entity_id);
    if (sc?.owner_id) issuedBy = sc.owner_id;
  } else if (fullPo.seller_type === 'brand' && fullPo.seller_entity_id) {
    const b = await Brand.findByPk(fullPo.seller_entity_id);
    if (b?.owner_id) issuedBy = b.owner_id;
  } else if (fullPo.seller_type === 'foodcourt' && fullPo.seller_entity_id) {
    const fc = await Foodcourt.findByPk(fullPo.seller_entity_id);
    if (fc?.owner_id) issuedBy = fc.owner_id;
  }

  // 발주가 이미 결제된 건이면(=`receive-and-pay` · `/pay`) 청구서도 **결제됨**으로 낸다.
  //   왜: 돈은 이미 서랍(cash_movement)에서 나갔다. 미수로 내면 그게 거짓이고,
  //   `soaScheduler.issueSoaForPair` 가 미결제 여부를 안 보므로 **다음 달 SOA 에 또 실린다**.
  //   원장 규칙(2026-09-07 Fable): 먼저 기록된 원장을 다른 원장이 거울처럼 따른다.
  //   여기서 1차 기록은 발주(`payment_status`)이고 청구서가 거울이다.
  const alreadyPaid = fullPo.payment_status === 'paid';
  // 직영(결제조건 INTERNAL — 브랜드·푸드코트가 직접 운영하는 매장): 청구서는 지금처럼 내되(금액·통계는 그대로)
  //   처음부터 «결제됨(internal)» · 마감일 없음 → 연체·배지·미지급 합계·결제 버튼·정산서·신용한도가 상태 목록을
  //   건드리지 않고 자연히 빠진다(2026-11-02 Irene «직영점이라서 납품한 금액들을 결제할 필요가 없거든» ·
  //   Fable 설계 direct-store-billing §1-2). 발주를 이미 현금 등으로 냈으면 그 기록이 우선이다(alreadyPaid).
  const internal = !alreadyPaid && isInternalSettlement(paymentTerms);

  // 수령일은 **매장 타임존** 기준이다. `toISOString()` 은 UTC 라, 말레이시아(+8)에서
  // 아침 8시 전에 받은 물건이 **전날 날짜**로 청구서 비고에 박힌다 — 배송 수령은 대개 오전이다.
  // (CLAUDE.md 타임존 절대규칙. 2026-09-07 Fable 게이트 적발.)
  let receivedOn = null;
  if (fullPo.received_at) {
    let tz = 'Asia/Kuala_Lumpur';                     // 구매자가 브랜드·푸드코트면 폴백
    if (fullPo.entity_type === 'restaurant' && fullPo.entity_id) {
      try {
        const { getRestaurantTimezone } = require('../utils/dateTimeHelper');
        const buyer = await Restaurant.findByPk(fullPo.entity_id, { attributes: ['id', 'operation_settings'] });
        if (buyer) tz = getRestaurantTimezone(buyer);
      } catch (e) { /* 타임존 조회 실패가 청구서 발행을 막지 않는다 — 폴백으로 간다 */ }
    }
    receivedOn = new Date(fullPo.received_at).toLocaleDateString('en-CA', { timeZone: tz });
  }

  // Create Invoice
  const invoice = await createInvoiceWithNumber(fullPo, {
    type: 'automatic',
    invoice_category: 'trade',
    category_display_name: 'Purchase Order',
    ...tradeIssuerOf(fullPo),
    issued_by: issuedBy,
    issued_at: issuedAt,
    payer_type: payer.payer_type,
    payer_id: payer.payer_id,
    restaurant_id: payer.restaurant_id,
    contract_id: fullPo.contract_id || null,
    // 구입 청구서에 «기간» 은 없다 — **발주가 나간 날 → 받은 날** (2026-09-11 §8-3 C-1 ·
    //   Irene 「발주한 날자랑 받은 날짜 등으로 해야지 구입한 건. 왜 구독기간처럼 표시해?」).
    //   예전엔 두 칸 다 발행 시각이라 구독 청구서처럼 보였다. 발행일(issued_at)은 배송 완료일(위 issuedAt · 2026-10-30).
    billing_period_start: fullPo.submitted_at || fullPo.approved_at || fullPo.created_at || invoiceDate,
    billing_period_end: fullPo.received_at || invoiceDate,
    due_date: internal ? null : dueDate,
    subtotal: fullPo.subtotal || 0,
    tax_amount: fullPo.tax_amount || 0,
    discount_amount: 0,
    total_amount: fullPo.total_amount || 0,
    currency: fullPo.currency || 'MYR',
    status: (alreadyPaid || internal) ? 'paid' : 'pending_payment',
    paid_amount: (alreadyPaid || internal) ? (fullPo.total_amount || 0) : 0,
    paid_at: alreadyPaid ? (fullPo.paid_at || new Date()) : (internal ? issuedAt : null),
    payment_method: alreadyPaid ? (fullPo.payment_method || null) : (internal ? 'internal' : null),
    payment_notes: internal ? 'Internal settlement — brand-operated store, no payment required' : null,
    // 발행일은 배송 완료일(위 issuedAt). 구매자가 받은 날은 비고에 남긴다.
    notes: receivedOn
      ? `Purchase Order: ${fullPo.po_number} / received ${receivedOn}`
      : `Purchase Order: ${fullPo.po_number}`
  });

  // Create InvoiceItems from PO items
  //
  // 2026-08-31 Irene: "인보이스는 모두 공급업체에 보내는 건 모두 공급업체 상품표시" /
  //                   "공급업체에 보내는 건 우리 표시이름은 없어도 되지 않아?"
  // 그전까지 라인 이름이 `item.description` = **우리 내부 재고명 스냅샷**이라, 받는 공급업체가
  // 자기 창고 품목과 대조할 수 없었다. 실제로 이름이 다르다 —
  // 우리 `Cheddar Cheese` ↔ 공급업체 `Fresh Whole Milk` / 우리 `Beef Rib` ↔ `Australian Beef Rib`.
  // 판매품목명 해석은 단일 소스(utils/sellerProductIdentity) 경유 — 화면·인쇄본·메일과 같은 답을 내야 한다.
  // 매핑 없는 라인(외부 판매자·옛 발주)은 내부명으로 폴백해 빈칸이 되지 않게 한다.
  const poItems = (fullPo.items || []).map(i => (typeof i.toJSON === 'function' ? i.toJSON() : i));
  try {
    await attachSellerProductIdentity({ items: poItems });
  } catch (e) {
    // 이름 해석 실패가 인보이스 발행 자체를 막으면 안 된다 — 내부명 폴백으로 계속 간다.
    console.error('[purchaseOrderService] seller identity attach failed:', e.message);
  }
  for (const item of poItems) {
    await InvoiceItem.create(tradeInvoiceLineAttrs(invoice.id, item));
  }

  // 배송비는 **품목 단가에 섞지 않는다** — 세금이 사는 곳과 같은 자리(header.additional_charges)에
  //   별도 줄로 앉힌다 (2026-09-17 Fable 판정 ⑦). finalizeInvoice 가 총액을
  //   «소계 − 할인 + Σ additional_charges» 로 다시 계산하므로 **finalize 전에** 넣어야 한다.
  //   대조(reconcileInvoiceSync)는 나중에 공급업체가 실제 청구한 배송비로 이 줄을 덮어쓴다.
  const poDeliveryFee = Number(fullPo.delivery_fee || 0);
  if (poDeliveryFee > 0) {
    const charges = Array.isArray(invoice.additional_charges) ? [...invoice.additional_charges] : [];
    if (!charges.some(c => c && String(c.name).toLowerCase() === 'delivery')) {
      charges.push({ name: 'Delivery', amount: poDeliveryFee });
      await invoice.update({ additional_charges: charges });
    }
  }

  // 승인 때 청구서가 없어 아직 안 뺀 반품 — 요금 줄로 붙인다 (2026-11-17 반품 Fable gate ② · services/poReturnDeduction).
  //   안 붙이면 발주 «낼 금액» 은 뺀 금액인데 청구서·정산서는 전액이 된다.
  let returnsAttached = 0;
  try {
    returnsAttached = await require('./poReturnDeduction').attachPendingReturnsToInvoice({ poId: fullPo.id, invoice });
  } catch (e) {
    console.error('[purchaseOrderService] attach pending returns error:', e.message);
  }

  // Finalize (recompute totals using existing helper)
  try { await finalizeInvoice(invoice.id); } catch (e) {
    console.error('[purchaseOrderService] finalizeInvoice error:', e.message);
  }
  if (returnsAttached && !(alreadyPaid || internal)) {
    try {
      await invoice.reload();
      await require('./poReturnDeduction').closeIfFullyReturned({ po: await PurchaseOrder.findByPk(fullPo.id), invoice });
    } catch (e) { console.error('[purchaseOrderService] close fully-returned error:', e.message); }
  }

  // 🔴 낸 금액은 **청구서 자기 총액**을 따른다 (2026-09-07 Fable 게이트).
  //   `finalizeInvoice` 가 `total_amount` 를 **품목 합**으로 다시 계산한다. 발주 헤더 금액을
  //   `paid_amount` 에 넣으면 둘이 갈려 "총액 0, 낸 돈 30" 같은 청구서가 나온다
  //   (dev 백필 실측에서 실제로 나왔다). finalize 뒤 값을 읽어 맞춘다.
  if (alreadyPaid || internal) {
    await invoice.reload();
    const finalTotal = Number(invoice.total_amount || 0);
    if (Number(invoice.paid_amount || 0) !== finalTotal) {
      await invoice.update({ paid_amount: finalTotal });
    }
  }

  // Link back to PO — 직영이면 발주도 «결제됨(internal)» 으로 거울한다(청구서가 1차 · recordPayment 는 돈이
  //   움직이는 결제 전제라 쓰지 않는다). 이미 낸 발주·환불된 발주는 건드리지 않는다(unpaid 일 때만).
  const poLink = { trade_invoice_id: invoice.id };
  if (internal && fullPo.payment_status === 'unpaid') {
    Object.assign(poLink, { payment_status: 'paid', payment_method: 'internal', paid_at: issuedAt });
  }
  await fullPo.update(poLink);

  return invoice;
}

// ──────────────────────────────────────────────────────────────────────────────
// 발주 단계가 끝난 뒤 거래 청구서를 발행한다 — **모든 발행 경로의 단일 소스**.
//
// 왜 헬퍼인가 (2026-09-07): 수령으로 끝나는 길이 셋인데(`/receive` · `/mark-received` ·
//   `/receive-and-pay`) 발행하는 곳이 `/receive` 하나뿐이었다. 매장이 실제로 쓰는 길은
//   나머지 둘이라, 운영에 **청구서 없는 수령 발주 14건(RM 4,020.57)** 이 쌓였고
//   SOA 는 묶을 자식이 없어 0장이었다(= 브랜드 매출 기록이 통째로 비었다).
// 2026-09-29 (soa §추가 판정): 판매자 «주문 확정» 도 발행 시점이 될 수 있다(브랜드 청구 조건
//   invoice_trigger='on_confirmed'). 게이트를 인자로 일반화했다 — 복제 금지, 같은 함수를 쓴다.
//   route 파일에 있던 것을 seller-orders 도 쓰도록 여기로 옮겼다.
//
// ⚠ **반드시 커밋 이후에 부른다.** `createTradeInvoice` 는 트랜잭션 인자를 받지 않고
//   자기 커넥션으로 `po.update({trade_invoice_id})` 까지 한다 — 트랜잭션 안에서 부르면
//   잠긴 PO 행을 두고 자기 자신과 락 대기에 걸린다.
// 멱등: `trade_invoice_id` 가 이미 있으면 기존 것을 돌려준다(확정 때 낸 청구서는 수령 때 다시 안 생긴다).
// 비차단: 발행 실패가 응답을 막지 않는다(상태 변경은 이미 커밋됐다).
function issueTradeInvoiceAfterCommit(po, { when = 'received' } = {}) {
  if (!po || po.status !== when) return Promise.resolve();
  return new Promise((done) => setImmediate(async () => {   // 기다릴 필요 없다 — 두 장을 잇달아 낼 때만(seller-orders 나누기) 순서를 세운다
    try {
      await createTradeInvoice(po);
    } catch (e) {
      console.error('[trade-invoice] 자동 발행 실패:', po.po_number, e.message);
    }
    done();
  }));
}

/**
 * 판매자가 확정한 순간 청구서를 낼 발주인가 — 브랜드가 판매자이고, 구매 매장의 브랜드 청구 조건이
 * `invoice_trigger === 'on_confirmed'` 일 때만(2026-09-29). 외부/일반 공급업체·푸드코트는 이번 범위 밖(기본 = 입고 시).
 */
async function invoiceOnConfirm(po) {
  if (!po || po.seller_type !== 'brand' || po.entity_type !== 'restaurant' || !po.entity_id) return false;
  const r = await Restaurant.findByPk(po.entity_id, { attributes: ['id', 'brand_id', 'brand_billing_terms'] });
  if (!r || Number(r.brand_id) !== Number(po.seller_entity_id)) return false;
  return r.brand_billing_terms?.invoice_trigger === 'on_confirmed';
}

/**
 * 초안(draft) 발주를 판매자에게 내보내는 **한 길** — 잠금 → 상태/줄 검사 → 최소주문 → 판매 중지 → 배송비 재계산 → 승인 게이트.
 * 2026-10-22 Fable 설계 recurring-po §3-1: `POST /purchase-orders/:id/submit` 본문을 그대로 옮겼다.
 * 라우트와 정기 발주 스케줄러가 같은 함수를 쓴다(복붙하면 한쪽만 고쳐진다 — 2026-07-13 사고).
 * 커밋 뒤 알림(판매자/오너/구매자)은 호출부가 쏜다.
 *
 * @param {number} id  - 발주 id
 * @param {object} t   - transaction
 * @param {object} opts - { canAccess(po) → bool, actor, preApproved, beforeGate(po, t) — 승인 게이트 직전 검사(선금 · 던지면 롤백) }
 * @returns {Promise<{po, needsApproval}>}
 *   throw: e.code NOT_FOUND / BAD_STATUS / EMPTY_ITEMS · MinOrderError · InactiveSellerProductError
 */
async function submitDraftInTx(id, t, { canAccess, actor, preApproved, beforeGate } = {}) {
  const { assertLinesMeetMinOrder } = require('../utils/poMinOrder');
  const { assertLinesSellerProductActive } = require('../utils/poSellerProductActive');
  const { computeTotalsWithDelivery } = require('../utils/purchaseOrderTotals');
  const { applySubmitGate } = require('../utils/poOwnerApproval');
  const { appendTrackingEvent } = require('./poRealtimeService');

  const locked = await PurchaseOrder.findByPk(id, {
    lock: t.LOCK.UPDATE,
    include: [{ model: PurchaseOrderItem, as: 'items' }],
    transaction: t
  });
  if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
  if (canAccess && !canAccess(locked)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
  if (locked.status !== 'draft') {
    const e = new Error('Only draft orders can be submitted');
    e.code = 'BAD_STATUS';
    throw e;
  }
  if (!locked.items || locked.items.length === 0) {
    const e = new Error('Purchase order has no items');
    e.code = 'EMPTY_ITEMS';
    throw e;
  }
  // 최소주문 — 옛 초안·담은 뒤 판매자가 MOQ 를 올린 경우의 안전망 (utils/poMinOrder.js · MinOrderError 로 던진다)
  await assertLinesMeetMinOrder(locked.items, { transaction: t });
  // 판매 중지 상품 — 담은 뒤 판매자가 끈 경우(utils/poSellerProductActive.js)
  await assertLinesSellerProductActive(locked.items, { transaction: t, buyer: { type: locked.entity_type, id: locked.entity_id } });
  // 브랜드 재고 «막기» 설정이면 보내는 순간 검사(utils/sellerStockPool · BRAND_STOCK_SHORT) — 2026-11-03 phase2 §4-3
  await require('../utils/sellerStockPool').assertLinesWithinBrandStock(locked.items, { transaction: t });
  // 배송비 제출 때 1회 재계산 (2026-10-07 Fable 배송 지역) — 담은 뒤 매장 주소(주)·판매자 지역이 바뀌었으면
  //   제출 시점 값으로 맞춘다. 품목은 그대로라 subtotal 은 같아야 한다. 판매자 확인 후 동결 규칙은 그대로.
  const subTotals = await computeTotalsWithDelivery(locked.items, locked,
    { orderCurrency: locked.currency, tax_amount: locked.tax_amount });
  if (Math.abs((parseFloat(locked.subtotal) || 0) - subTotals.subtotal) > 0.005) {
    console.warn(`[po-submit] PO ${locked.id} subtotal ${locked.subtotal} → ${subTotals.subtotal} (라인 기준으로 맞춤)`);
  }
  await locked.update({
    subtotal: subTotals.subtotal,
    delivery_fee: subTotals.delivery_fee,
    delivery_fee_basis: subTotals.delivery_fee_basis,
    total_amount: subTotals.total_amount
  }, { transaction: t });
  if (beforeGate) await beforeGate(locked, t);
  // Owner approval gate — restaurant POs only, when an Owner is connected
  // and operation_settings.requirePoOwnerApproval !== false (default ON).
  // 승인 게이트는 utils/poOwnerApproval 단일 소스 (submit / bulk / 외부전송 / 정기 발주 경로 공유)
  const needsApproval = await applySubmitGate(locked, t, appendTrackingEvent, actor, preApproved ? { preApproved } : {});
  return { po: locked, needsApproval };
}

module.exports = {
  tradeInvoiceLineAttrs,
  submitDraftInTx,
  createTradeInvoice,
  deliveredAtOf,
  issueTradeInvoiceAfterCommit,
  invoiceOnConfirm,
  resolvePayer,
  resolvePaymentTerms,
  settlementModeForPo,
  tradeIssuerOf,
  isExternalSupplierWithoutTerms,
  computeDueDate,
  generateTradeInvoiceNumber
};
