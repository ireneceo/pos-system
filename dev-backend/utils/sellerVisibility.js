/**
 * 판매자에게 이 발주가 보이는가 — 단일 판정 (2026-11-17 Fable 설계 «seller hold»,
 * docs/SELLER_ORDER_MANAGEMENT_SYSTEM.md «오너 승인 대기 중에도 판매자에게 남는 주문»).
 *
 * 계약: 판매자가 **한 번도 받은 적 없는** 승인 전 주문(draft · 첫 승인 대기)은 판매자에게 존재하지 않는다.
 *       이미 받은 주문이 다시 승인 대기로 간 것(판매자 인상 · 매장이 보낸 뒤 수정 · 오너 승인취소)은
 *       «오너 승인 대기» 로 보이되 판매자는 아무 동작도 못 한다(409 AWAITING_OWNER_APPROVAL).
 *
 * 판정은 tracking_info 이력에서 계산한다 — 새 컬럼·ENUM 없음. 쓰는 쪽(게이트 3개·승인 라우트)은 바뀌지 않는다.
 * 숨김 목록은 이 파일 하나(seller-orders · poRealtimeService · supplier 대시보드가 같이 읽는다).
 */
const SELLER_HIDDEN = ['draft', 'pending_approval'];

// purchase_orders.status ENUM 값(models/PurchaseOrder.js) — 이 밖의 이벤트 이름(amended·corrected 등)은 상태 변화가 아니다.
const PO_STATUSES = [
  'draft', 'pending_approval', 'submitted', 'confirmed', 'shipped', 'in_transit',
  'delivered', 'partial_received', 'received', 'cancelled', 'closed', 'delivery_failed'
];

function eventsOf(po) {
  let t = po && po.tracking_info;
  if (typeof t === 'string') { try { t = JSON.parse(t); } catch (_) { t = null; } }
  return (t && typeof t === 'object' && Array.isArray(t.events)) ? t.events : [];
}

/**
 * 이번 승인 대기가 «판매자에게 보이던 상태» 에서 시작했는가.
 * @returns {null | { cause, since, status_before, total_before, total_after }}
 */
function sellerHoldOf(po) {
  if (!po || po.status !== 'pending_approval') return null;
  const events = eventsOf(po);
  let start = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev || !PO_STATUSES.includes(ev.status)) continue;      // amended 등 — 건너뜀
    if (ev.status === 'pending_approval') { start = ev; continue; } // 모으며 더 거슬러 감
    break;                                                         // 다른 상태 = 이번 대기의 앞
  }
  if (!start) return null;
  const before = start.status_before;
  if (!before || SELLER_HIDDEN.includes(before) || !PO_STATUSES.includes(before)) return null;
  const cause = start.raised_by_seller ? 'seller_raise'
    : start.edited_by_buyer ? 'buyer_edit'
      : start.approval_revoked ? 'owner_revoke'
        : 'other';
  return {
    cause,
    since: start.at || null,
    status_before: before,
    total_before: start.total_before != null ? Number(start.total_before) : null,
    total_after: start.total_after != null ? Number(start.total_after) : null
  };
}

function isVisibleToSeller(po) {
  if (!po) return false;
  return !SELLER_HIDDEN.includes(po.status) || !!sellerHoldOf(po);
}

/**
 * 판매자 동작 라우트 공용 가드. 주문을 읽은 직후(소유권 확인 뒤) 부른다.
 *   숨김이고 hold 아님 → 404 · hold → 409 AWAITING_OWNER_APPROVAL · 그 밖 → null(라우트의 기존 상태 검사)
 */
function sellerActionBlock(po) {
  if (!po || !SELLER_HIDDEN.includes(po.status)) return null;
  if (sellerHoldOf(po)) {
    return { http: 409, code: 'AWAITING_OWNER_APPROVAL', message: "This order is waiting for the buyer's owner to approve the change" };
  }
  return { http: 404, code: 'NOT_FOUND', message: 'Order not found' };
}

/** 가드를 Error 로 — 트랜잭션 안에서 throw 하고 catch 에서 sendSellerBlock 으로 응답한다. */
function sellerBlockError(po) {
  const b = sellerActionBlock(po);
  if (!b) return null;
  const e = new Error(b.message);
  e.code = b.code; e.http = b.http; e.sellerBlock = true;
  return e;
}

/** catch 맨 위에서: 가드 오류면 응답하고 true. */
function sendSellerBlock(res, err) {
  if (!err || !err.sellerBlock) return false;
  res.status(err.http).json({ success: false, code: err.code, message: err.message });
  return true;
}

/**
 * 목록·대시보드 where. 이 판매자의 승인 대기 주문만 읽어(소수) hold id 를 고르고 SQL 조건으로 넣는다
 * — 쪽수·건수가 SQL 로 정해지게(JS 뒤거르기 금지).
 * @param {object} baseWhere - 판매자 범위 where (seller_type·seller_entity_id)
 * @param {string|undefined} statusParam - 화면이 고른 상태 탭
 * @returns {Promise<{ where: object, holdIds: number[] }>}
 */
async function sellerVisibleWhere(baseWhere, statusParam) {
  const { Op } = require('sequelize');
  const { PurchaseOrder } = require('../models');
  const base = { ...(baseWhere || {}) };
  const waiting = await PurchaseOrder.findAll({
    where: { ...base, status: 'pending_approval' },
    attributes: ['id', 'status', 'tracking_info']
  });
  const holdIds = waiting.filter(p => sellerHoldOf(p)).map(p => p.id);
  const status = (statusParam && !SELLER_HIDDEN.includes(statusParam)) ? statusParam : null;
  let statusCond;
  if (!status) {
    statusCond = holdIds.length
      ? { [Op.or]: [{ status: { [Op.notIn]: SELLER_HIDDEN } }, { id: { [Op.in]: holdIds } }] }
      : { status: { [Op.notIn]: SELLER_HIDDEN } };
  } else if (status === 'todo') {
    statusCond = await sellerTodoCond(base, holdIds);
  } else if (status === 'submitted') {
    // hold 는 «새 주문» 자리 — 승인되면 어디서 왔든 submitted 로 돌아와 판매자가 다시 확인한다
    statusCond = holdIds.length
      ? { [Op.or]: [{ status: 'submitted' }, { id: { [Op.in]: holdIds } }] }
      : { status: 'submitted' };
  } else {
    statusCond = { status };
  }
  return { where: { [Op.and]: [base, statusCond] }, holdIds };
}

/**
 * 판매자가 «보내야 할» 주문 조건 (2026-12-14 Irene «우리가 배송을 했으면 완료 · 고객이 받고 안받고는 상관없어»).
 *   submitted·confirmed = 아직 보내지 않음 → 할 일.
 *   shipped = **아직 안 보낸 물건 줄이 남은 일부 발송**만 할 일. 다 보낸 옛 «배송 시작» 주문(줄 표시 없음 · 백필 전 전량 출고)과
 *   물건 줄을 다 보낸 주문은 우리 일이 끝났다 — 고객 수령 대기일 뿐.
 *   «일부 발송» = 보낸 줄이 하나 이상 있고(새 방식 줄 단위 발송) 안 보낸 물건 줄(서비스 줄 제외)이 하나 이상 남음.
 *   서비스 줄 판정은 utils/orderFulfillment.serviceLineIdsOf 와 같은 JOIN.
 * @param {string[]} [statuses] 이 중에서만 고른다(기본 SELLER_TODO_STATUSES)
 * @returns {object[]} [Op.or] 에 펼칠 조건들
 */
function sellerShipTodoConds(statuses) {
  const { Op } = require('sequelize');
  const { sequelize } = require('../config/database');
  const { SELLER_TODO_STATUSES } = require('./poStatuses');
  const want = statuses || SELLER_TODO_STATUSES;
  const out = [];
  const plain = want.filter(s => s !== 'shipped');
  if (plain.length) out.push({ status: { [Op.in]: plain } });
  if (want.includes('shipped')) {
    out.push({ [Op.and]: [
      { status: 'shipped' },
      { id: { [Op.in]: sequelize.literal(
        `(SELECT poi.purchase_order_id FROM purchase_order_items poi
            LEFT JOIN ingredient_seller_products m ON m.id = poi.ingredient_seller_product_id
            LEFT JOIN brand_products bp ON bp.id = m.seller_product_id AND m.seller_type = 'brand'
            LEFT JOIN supplier_products sp ON sp.id = m.seller_product_id AND m.seller_type = 'supplier'
           WHERE poi.shipped_at IS NULL
             AND COALESCE(bp.product_kind, '') <> 'service' AND COALESCE(sp.product_kind, '') <> 'service')`) } },
      { id: { [Op.in]: sequelize.literal('(SELECT purchase_order_id FROM purchase_order_items WHERE shipped_at IS NOT NULL)') } },
    ] });
  }
  return out;
}

/**
 * 판매자 «할 일» 조건 (2026-12-12 설계 §5-1) — 목록 탭·통계 counts.todo 가 같이 쓴다.
 *   ① 보낼 주문(sellerShipTodoConds — submitted·confirmed·아직 남은 줄이 있는 shipped) ② 오너 승인 대기 hold ③ 반품 신청 걸림 ④ 환불할 돈 남음
 *   ⑤ 고객이 먼저 받아 출고 기록이 필요한 것(최근 30일 · 서비스 전용 제외)
 *   ⛔ delivered(고객 확인 대기)·깨끗한 received 는 넣지 않는다 — 우리 일이 끝났다(Irene 2026-12-12).
 */
async function sellerTodoCond(base, holdIds) {
  const { Op } = require('sequelize');
  const { PurchaseOrder, PurchaseOrderReturn, PurchaseOrderRefund } = require('../models');
  const { sequelize } = require('../config/database');
  const qt = (M) => sequelize.getQueryInterface().quoteIdentifier(String(M.getTableName()));
  const or = [
    ...sellerShipTodoConds(),
    { id: { [Op.in]: sequelize.literal(`(SELECT purchase_order_id FROM ${qt(PurchaseOrderReturn)} WHERE status = 'requested')`) } },
    { id: { [Op.in]: sequelize.literal(`(SELECT purchase_order_id FROM ${qt(PurchaseOrderRefund)} WHERE status = 'pending')`) } },
  ];
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const cands = await PurchaseOrder.findAll({
    where: { ...base, status: { [Op.in]: ['received', 'partial_received'] }, shipped_at: null, received_at: { [Op.gte]: since } },
    attributes: ['id']
  });
  if (cands.length) {
    const { isServiceOnlyOrder } = require('./orderFulfillment');
    const need = [];
    for (const c of cands) { if (!(await isServiceOnlyOrder(sequelize, c.id))) need.push(c.id); }
    if (need.length) or.push({ id: { [Op.in]: need } });
  }
  // 반품·환불 서브쿼리는 판매자 범위(base) 안에서만 의미가 있다 — 바깥 [Op.and] 의 base 가 거른다
  const visible = { [Op.and]: [{ status: { [Op.notIn]: SELLER_HIDDEN } }, { [Op.or]: or }] };
  return holdIds.length ? { [Op.or]: [visible, { id: { [Op.in]: holdIds } }] } : visible;
}

module.exports = {
  SELLER_HIDDEN, sellerHoldOf, isVisibleToSeller, sellerActionBlock, sellerShipTodoConds,
  sellerBlockError, sendSellerBlock, sellerVisibleWhere
};
