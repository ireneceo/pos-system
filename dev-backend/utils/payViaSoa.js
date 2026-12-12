/**
 * 월결제(monthly_soa) 판별 — 단일 소스 (2026-09-29 Fable 판정 soa2 §5-B)
 *
 * > Irene: "월 결제 설정한 고객은 … 모든 주문리스트는 인보이스 페이가 안나오고 SOA에만 토탈 결제 시키는 거야."
 *
 * 전에는 이 판별이 `GET /purchase-invoices/soa/current` 안에만 있었고, 인보이스 화면·결제 라우트는
 * `parent_soa_invoice_id`(이미 묶였나)만 봤다. 그래서 월중(묶이기 전)에는 개별 Pay 가 떴고 실제로 낼 수 있었다.
 * 이제 목록(pay_via_soa)·결제 라우트(400)·soa/current 가 **이 함수 하나**를 쓴다.
 *
 * 조건: 정산서에 들어가는 청구서(거래 청구서 · 브랜드/푸드코트가 손으로 넣은 청구서 — 아래 soaBundleKind) ·
 *   그 구매자에 대한 조건이 monthly_soa. 공급업체는 거래 청구서만.
 * 외부(미가입) 공급업체도 구매자가 계약 조건에 monthly_soa 를 켜면 정산서로만 낸다(2026-10-07 Fable 판정 ⑩).
 *   돈은 여전히 «결제함» 체크만(게이트웨이 없음) — 그 체크를 정산서에서 한 번 한다.
 */
const { Op } = require('sequelize');
const { SupplierContract, SupplierCompany, Brand, Foodcourt } = require('../models');
const Restaurant = require('../models/Restaurant');

/**
 * 정산서에 들어가는 청구서 (2026-11-29 Fable 설계 `.claude/fable-design-20261129-soa-include-service.md` §2)
 *
 * > Irene: «별도로 넣은 인보이스도 SOA로 묶여야 하는데 왜 안되는 거야? … 기능이 연결되지 않았어.»
 *
 *   (가) 거래 청구서 — invoice_category = 'trade' (규칙 그대로 · 공급업체·브랜드·푸드코트)
 *   (나) 손으로 넣은 청구서 — type = 'manual' · 카테고리가 soa/credit_note/trade 아님 ·
 *        발행자 brand/foodcourt · 낼 쪽 restaurant · 금액 > 0 (소속·monthly_soa 는 monthlySoaTermsFor 가 본다)
 *   요금제(brand_plan)·임대료처럼 type='automatic' 인 자동 청구서는 묶지 않는다.
 *   카테고리 «목록» 이 아니라 type 으로 가른다 — 카테고리는 늘어나는 표라 목록으로 적으면 또 빠진다.
 */
const MANUAL_EXCLUDED_CATEGORIES = ['soa', 'credit_note', 'trade'];
// 손 청구서는 보낸 것·미납인 것만 묶는다 — draft(안 보냄) · payment_submitted(이미 낱개로 증빙 냄 → 두 번 청구) 제외
const MANUAL_BUNDLE_STATUSES = ['pending_payment', 'overdue'];

/** @returns {'trade'|'manual'|null} 행만 보고 아는 조건 */
function soaBundleKind(inv) {
  if (!inv) return null;
  // trade 검사가 먼저 — 여러 호출부가 type 칸 없이 일부 칸만 넘긴다(전부 거래 청구서).
  if (inv.invoice_category === 'trade') return 'trade';
  if (inv.type !== 'manual') return null;
  if (MANUAL_EXCLUDED_CATEGORIES.includes(inv.invoice_category)) return null;
  if (inv.issuer_type !== 'brand' && inv.issuer_type !== 'foodcourt') return null;
  if (inv.payer_type !== 'restaurant') return null;
  if (!(Number(inv.total_amount) > 0)) return null;
  return 'manual';
}

/** 정산서 발행 때 손 청구서를 모으는 조건(행 조건 + 상태). 판정과 같은 상수를 쓴다. */
function manualBundleWhere() {
  return {
    type: 'manual',
    invoice_category: { [Op.notIn]: MANUAL_EXCLUDED_CATEGORIES },
    total_amount: { [Op.gt]: 0 },
    status: { [Op.in]: MANUAL_BUNDLE_STATUSES }
  };
}

/**
 * 살아 있는 정산서에 묶인 손 청구서인가 — 낱개 수정·상태 변경·삭제를 막는다(§2-3).
 * 바로잡는 길: 정산서 취소(자식이 풀림) → 수정 → 다시 발행. 거래 자식·정산서 자신은 해당 없음.
 */
async function lockedInLiveSoa(inv) {
  if (!inv || !inv.parent_soa_invoice_id) return false;
  if (inv.invoice_category === 'trade' || inv.invoice_category === 'soa') return false;
  const Invoice = require('../models/Invoice');
  const parent = await Invoice.findByPk(inv.parent_soa_invoice_id, { attributes: ['id', 'status'] });
  return !!(parent && parent.status !== 'cancelled');
}

/**
 * 이 청구서에 적용되는 월결제 조건을 돌려준다. 월결제가 아니면 null.
 * @returns {Promise<null | { seller_type: 'supplier'|'brand'|'foodcourt', payment_terms: object, contract_id?: number }>}
 */
async function monthlySoaTermsFor(inv) {
  const kind = soaBundleKind(inv);
  if (!kind || !inv.issuer_id) return null;

  if (inv.issuer_type === 'supplier') {
    if (kind !== 'trade') return null; // 공급업체는 손 청구서 길이 없다
    const sc = await SupplierCompany.findByPk(inv.issuer_id, { attributes: ['id', 'is_system_registered'] });
    if (!sc) return null;
    let entityType = null;
    let entityId = null;
    if (inv.payer_type === 'restaurant') {
      entityType = 'restaurant'; entityId = inv.payer_id;
    } else if (inv.payer_type === 'brand_manager') {
      const b = await Brand.findOne({ where: { owner_id: inv.payer_id }, attributes: ['id'] });
      if (b) { entityType = 'brand'; entityId = b.id; }
    } else if (inv.payer_type === 'foodcourt_manager') {
      const f = await Foodcourt.findOne({ where: { owner_id: inv.payer_id }, attributes: ['id'] });
      if (f) { entityType = 'foodcourt'; entityId = f.id; }
    }
    if (!entityType) return null;
    const contract = await SupplierContract.findOne({
      where: { supplier_company_id: inv.issuer_id, entity_type: entityType, entity_id: entityId, status: 'active' }
    });
    if (!contract || contract.payment_terms?.invoice_cycle !== 'monthly_soa') return null;
    return { seller_type: 'supplier', payment_terms: contract.payment_terms, contract_id: contract.id };
  }

  if (inv.issuer_type === 'brand' || inv.issuer_type === 'foodcourt') {
    if (inv.payer_type !== 'restaurant') return null;
    const { ownerField, termsField } = restaurantTermsFields(inv);
    const restaurant = await Restaurant.findByPk(inv.payer_id, { attributes: ['id', ownerField, termsField] });
    return monthlyTermsOfRestaurant(inv, restaurant);
  }

  return null;
}

/** 브랜드·푸드코트 청구서가 읽는 매장 칸 이름 */
function restaurantTermsFields(inv) {
  const isBrand = inv.issuer_type === 'brand';
  return { ownerField: isBrand ? 'brand_id' : 'foodcourt_id', termsField: isBrand ? 'brand_billing_terms' : 'foodcourt_billing_terms' };
}

/**
 * 브랜드·푸드코트 → 매장 청구서의 월결제 판정(동기) — 매장 행을 이미 읽은 쪽(청구서 목록 collect_mode)이 같이 쓴다.
 *   (2026-12-12 설계 §6-2 — monthlySoaTermsFor 에서 기계적으로 뽑음, 동작 변경 0)
 */
function monthlyTermsOfRestaurant(inv, restaurant) {
  if (!inv || !restaurant) return null;
  if (inv.issuer_type !== 'brand' && inv.issuer_type !== 'foodcourt') return null;
  if (inv.payer_type !== 'restaurant') return null;
  const { ownerField, termsField } = restaurantTermsFields(inv);
  if (restaurant[ownerField] !== inv.issuer_id) return null; // 그 매장의 판매자가 아니면 조건이 없다
  const terms = restaurant[termsField];
  if (terms?.invoice_cycle !== 'monthly_soa') return null;
  return { seller_type: inv.issuer_type, payment_terms: terms };
}

/** 개별 결제 대신 정산서(SOA)로만 내야 하는 청구서인가. */
async function payViaSoa(inv) {
  if (!inv) return false;
  if (inv.parent_soa_invoice_id) return true;
  return !!(await monthlySoaTermsFor(inv));
}

/**
 * 게이트웨이·결제 제출 라우트 앞에 세우는 가드. 화면에서 버튼을 숨겨도 서버가 다시 막는다.
 * @returns {Promise<boolean>} true 면 이미 응답을 보냈으므로 호출부는 return 해야 한다.
 */
async function blockPayViaSoa(invoice, res) {
  if (!(await payViaSoa(invoice))) return false;
  res.status(400).json({
    success: false,
    code: 'pay_via_soa',
    message: 'This invoice is billed monthly. Pay it through the Statement of Account (SOA).'
  });
  return true;
}

/**
 * 판매자 청구서 목록 «받을 돈» 구분 (2026-12-12 설계 §6-2) — 표시·거르기용.
 *   'statement' 월 정산서 · 'internal' 직영(결제 없음) · 'monthly' 월 정산 고객의 건별 청구서(정산서로 받음) · 'per_order' 건별로 받을 돈
 *   restaurant = 이미 읽은 매장 행(ownerField·termsField 칸 포함) — 줄마다 쿼리하지 않는다.
 */
function collectModeOf(inv, restaurant) {
  if (!inv) return 'per_order';
  if (inv.invoice_category === 'soa') return 'statement';
  if (inv.payment_method === 'internal') return 'internal';
  if (inv.parent_soa_invoice_id) return 'monthly';
  if (monthlyTermsOfRestaurant(inv, restaurant)) return 'monthly';
  return 'per_order';
}

module.exports = { collectModeOf, restaurantTermsFields, monthlySoaTermsFor, monthlyTermsOfRestaurant, payViaSoa, blockPayViaSoa, soaBundleKind, manualBundleWhere, lockedInLiveSoa, MANUAL_EXCLUDED_CATEGORIES, MANUAL_BUNDLE_STATUSES };
