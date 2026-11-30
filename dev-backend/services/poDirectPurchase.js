/**
 * 직접 구매 «받음 + 결제» 마무리 — **단일 소스** (2026-11-30 Fable 설계 po-approval-paid-flag §2-2).
 *
 * 두 곳이 같은 함수를 부른다(복제 금지):
 *   - `POST /purchase-orders/:id/direct-purchase` — 승인 불필요 매장(보냄 게이트를 통과한 뒤)
 *   - `POST /purchase-orders/:id/approve` — 승인 매장에서 직원이 «이미 사 왔고 결제함» 으로 신고한 발주(direct_claim_*)
 *
 * 순서(호출자의 트랜잭션 안): markAllReceived → recordPayment. 하나라도 던지면 호출자 트랜잭션 전체가 롤백된다.
 * 돈 규칙(금고 출금·개인금액·이중 결제 409)은 전부 recordPayment 가 그대로 맡는다 — 여기서 다시 적지 않는다.
 */
const { markAllReceived } = require('./purchaseOrderReceive');
const { recordPayment } = require('./purchaseOrderPayment');

function badStatus(message) {
  const e = new Error(message);
  e.code = 'BAD_STATUS';
  return e;
}

/**
 * @param {PurchaseOrder} po - 잠근 발주 인스턴스(이미 보냄 상태)
 * @param {{method:string, userId:number, reason?:string|null, paidAt?:Date|null, note:string, trackingSource:string}} opts
 * @returns {Promise<{po, movement, drawerSkipped, payable}>}
 */
async function completeDirectPurchase(po, { method, userId, reason = null, paidAt = null, note, trackingSource }, t) {
  const rcv = await markAllReceived(po, { userId, note, trackingSource }, t);
  if (!rcv.ok) throw badStatus(rcv.message);
  return recordPayment(po, {
    method,
    userId,
    reason,
    ...(paidAt ? { paidAt } : {}),
  }, t);
}

module.exports = { completeDirectPurchase };
