/**
 * 발주할 때 «이미 결제함 · 아직 안 받음(선금)» — 보내기에 결제를 얹는 공용 손
 * (2026-12-26 Irene «직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.» · Fable 설계 .claude/fable-design-20261226-po-prepaid.md §1-1).
 *
 * 부르는 곳: `POST /purchase-orders/:id/submit` · `/mark-sent-external` (본문 `payment: { method, paid_at?, reason? }`).
 *   승인 필요 없음(또는 오너 본인) → 같은 트랜잭션에서 결제만 기록 → submitted + paid. 재고는 받을 때.
 *   승인 필요 → 돈을 적지 않고 선금 신고(direct_claim_* + direct_claim_kind='prepaid')만. 결제는 오너 승인 순간에.
 * 돈 규칙(금고 출금·시프트·개인금액·낼 금액)은 전부 recordPayment — 여기서 다시 적지 않는다.
 */
const { recordPayment, PAYMENT_METHODS } = require('./purchaseOrderPayment');
const { appendTrackingEvent, actorFields } = require('./poRealtimeService');
const { sanitizeString } = require('../middleware/validation');
const { parsePaidAt } = require('../utils/paidAtInput');

const PREPAID = 'prepaid';

function httpError(message, code, statusCode = 400) {
  const e = new Error(message);
  e.code = code; e.statusCode = statusCode;
  return e;
}

/** 결제일 입력 검사 — 트랜잭션 전에 거절한다. 값이 없으면 null. */
function readPaidAt(raw) {
  const r = parsePaidAt(raw);
  if (!r.ok) throw httpError(r.message, r.code);
  return r.value;
}

/** 본문의 payment 를 읽는다. 없으면 null(= 평소 보내기). */
function parsePrepaidInput(body) {
  const p = body && body.payment;
  if (p === undefined || p === null) return null;
  if (typeof p !== 'object' || !PAYMENT_METHODS.includes(p.method)) {
    throw httpError(`payment_method must be one of: ${PAYMENT_METHODS.join(', ')}`, 'INVALID_PAYMENT_METHOD');
  }
  return {
    method: p.method,
    paidAt: readPaidAt(p.paid_at),
    reason: p.reason ? sanitizeString(String(p.reason)).slice(0, 255) : null,
  };
}

/** 발주 단위로 낼 수 있는 거래인가 — 직영(결제 없음)·월결제(정산서)는 막는다. 상태를 바꾸기 전에 부른다. */
async function assertPrepayable(po) {
  const mode = await require('./purchaseOrderService').settlementModeForPo(po);
  if (mode === 'internal') {
    throw httpError('Brand-operated store — no payment is needed for this order', 'INTERNAL_SETTLEMENT');
  }
  if (mode === 'monthly_soa') {
    throw httpError('This order is billed monthly. Pay it through the Statement of Account (SOA).', 'PAY_VIA_SOA');
  }
}

/** 승인 게이트를 지난 발주에 선금을 적는다(같은 트랜잭션). 던지면 보내기까지 통째로 롤백된다. */
async function applyPrepaid(po, { needsApproval, payment, actor }, t) {
  if (needsApproval) {
    await po.update({
      direct_claim_method: payment.method,
      direct_claim_at: payment.paidAt || new Date(),
      direct_claim_by_user_id: actor.id,
      direct_claim_note: payment.reason,
      direct_claim_kind: PREPAID,
      tracking_info: appendTrackingEvent(po, po.status, `Marked as paid in advance (${payment.method})`, null,
        { ...actorFields(actor), direct_claim: true }),
    }, { transaction: t });
    return { claimed: true };
  }
  const r = await recordPayment(po, {
    method: payment.method, userId: actor.id, reason: payment.reason, paidAt: payment.paidAt,
  }, t);
  await po.update({
    tracking_info: appendTrackingEvent(po, po.status, `Paid in advance (${payment.method})`, null, actorFields(actor)),
  }, { transaction: t });
  return { claimed: false, movement: r.movement, drawerSkipped: r.drawerSkipped };
}

/** 두 보내기 라우트의 응답에 얹는 칸(선금이 없으면 빈 객체 — 예전 응답 그대로). */
function prepaidResponse(r) {
  if (!r) return {};
  if (r.claimed) return { approval_pending: true, prepaid_claim: true };
  return {
    payment_recorded: true,
    ...(r.movement ? { cash_movement_id: r.movement.id } : {}),
    ...(r.drawerSkipped ? { drawerSkipped: true } : {}),
  };
}

module.exports = { PREPAID, readPaidAt, parsePrepaidInput, assertPrepayable, applyPrepaid, prepaidResponse };
