/**
 * 판매 주문 한 건의 버튼·경고 — 한 곳 (2026-11-30 Fable 설계 §3-1
 * `.claude/fable-design-20261130-mobile-sales-stock-products.md`).
 *
 * 조건은 PC 목록 줄(IncomingOrdersView 의 행 버튼)에 있던 것을 **글자 그대로** 옮겼다 — 새 조건 없음.
 * 폰 카드 · 상세 창 아래 버튼 · PC 목록 줄이 모두 이 함수 결과를 그린다(예전엔 목록·상세가 두 벌이라 어긋났다).
 * 화면은 id → 기존 핸들러로 잇기만 한다. 순수 함수 — jest `sellerOrderActions.test.ts`.
 */

export type SellerActionId =
  | 'view' | 'print'
  | 'confirm' | 'reject' | 'amend' | 'correct' | 'return' | 'cancel'
  | 'complete' | 'ship' | 'recordDispatch' | 'shipRemaining' | 'deliver' | 'tracking'
  | 'reviewShort' | 'reviewReturn' | 'refund';

export interface SellerAction {
  id: SellerActionId;
  labelKey: string;
  fallback: string;
  kind: 'primary' | 'default' | 'danger';
  disabled?: boolean;
  /** 못 하는 이유(서버 판정 글) — 폰에서는 글로 보여 준다 */
  reason?: string;
}

/** 이 함수가 읽는 칸만 — 서버 /api/seller-orders 목록 줄 그대로 */
export interface SellerActionRow {
  status: string;
  shipped_at?: string | null;
  is_service_only?: boolean;
  unshipped_count?: number;
  seller_hold?: unknown;
  stock_short_count?: number;
  pending_return_count?: number;
  /** 구매자 부족 신고(2026-12-25 D63) — open 이면 금액 확인이 우리 차례 */
  short_claim?: { state: string; lines?: unknown[] } | null;
  refund?: { pending_amount: number; sent_amount?: number; disputed?: boolean } | null;
  can_correct?: boolean;
  correct_blocked?: { code: string; message: string } | null;
  can_return?: boolean;
  return_blocked?: { code: string; message: string } | null;
  can_cancel?: boolean;
  cancel_blocked?: { code: string; message: string } | null;
}

export interface SellerActionReasons {
  correct?: string;
  return?: string;
  cancel?: string;
  /** 매니저 «보기만»(useManagerAccess) — 보기·인쇄만 남긴다. 다른 역할은 넘기지 않는다 */
  viewOnly?: boolean;
}

const A = (id: SellerActionId, labelKey: string, fallback: string, kind: SellerAction['kind'] = 'default', extra: Partial<SellerAction> = {}): SellerAction =>
  ({ id, labelKey, fallback, kind, ...extra });

/**
 * 조건별 버튼 전부 — PC 목록 줄과 **같은 순서**(바꾸기 전 화면 그대로).
 * reviewShort·reviewReturn·refund(폰 «지금 할 일» 전용)는 여기 넣지 않는다.
 */
export function sellerOrderButtons(row: SellerActionRow, reasons: SellerActionReasons = {}): SellerAction[] {
  const out: SellerAction[] = [];
  out.push(A('view', 'orders.actions.view', 'View'));
  out.push(A('print', 'orders.actions.print', 'Print'));
  if (reasons.viewOnly) return out;
  if (row.status === 'submitted') {
    out.push(A('confirm', 'orders.actions.confirm', 'Confirm', 'primary'));
    out.push(A('reject', 'orders.actions.reject', 'Reject'));
  }
  // 품목 수정 — 출고 전(submitted·confirmed)에만
  if (row.status === 'submitted' || row.status === 'confirmed') {
    out.push(A('amend', 'orders.actions.amend', 'Edit items'));
  }
  // 출고 뒤 수량 정정 — 노출은 서버 판정(BAD_STATUS 가 아니면), 결제된 주문은 이유와 함께 비활성
  if (row.correct_blocked?.code !== 'BAD_STATUS' && row.can_correct !== undefined) {
    out.push(A('correct', 'orders.actions.correct', 'Correct quantities', 'default', { disabled: !row.can_correct, reason: !row.can_correct ? reasons.correct : undefined }));
  }
  if (row.can_return !== undefined && row.return_blocked?.code !== 'BAD_STATUS') {
    out.push(A('return', 'orders.actions.returnItems', 'Return items', 'default', { disabled: !row.can_return, reason: !row.can_return ? reasons.return : undefined }));
  }
  if (row.can_cancel !== undefined && row.cancel_blocked?.code !== 'BAD_STATUS') {
    out.push(A('cancel', 'orders.actions.cancelOrder', 'Cancel order', 'danger', { disabled: !row.can_cancel, reason: !row.can_cancel ? reasons.cancel : undefined }));
  }
  // 서비스 전용 발주는 «완료 처리» 하나로 끝난다
  if (row.status === 'confirmed' && row.is_service_only) {
    out.push(A('complete', 'brand:products.fulfillment.completeAction', 'Mark complete', 'primary'));
  }
  // 한 번에 배송완료 (2026-12-12 Fable 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §4) —
  //   전부 보내면 서버가 곧바로 «고객 확인 대기»(delivered) 로 둔다. 판매자 단추는 «배송완료» 하나.
  if (row.status === 'confirmed' && !row.is_service_only) {
    out.push(A('ship', 'orders.actions.ship', 'Mark delivered', 'primary'));
  }
  // 구매자가 먼저 받은 발주 — 출고 기록
  if (!row.shipped_at && !row.is_service_only && (row.status === 'received' || row.status === 'partial_received')) {
    out.push(A('recordDispatch', 'orders.actions.recordDispatch', 'Record dispatch', 'primary'));
  }
  if (!!row.shipped_at && (row.unshipped_count || 0) > 0) {
    out.push(A('shipRemaining', 'orders.actions.shipRemaining', 'Deliver remaining', 'primary'));
  }
  // «배송완료» — 옛 «배송 시작» 만 누른 주문(shipped · 전부 보냄) 전용. 새 주문은 위 ship 한 번으로 끝난다.
  if (row.status === 'shipped' && !(row.unshipped_count || 0)) {
    out.push(A('deliver', 'orders.actions.deliver', 'Mark delivered', 'primary'));
  }
  if (row.status === 'shipped' || row.status === 'delivered') {
    out.push(A('tracking', 'orders.actions.editTracking', 'Edit tracking'));
  }
  return out;
}

const PRIMARY_ORDER: SellerActionId[] = ['confirm', 'complete', 'ship', 'recordDispatch', 'shipRemaining', 'deliver'];
const MORE_ORDER: SellerActionId[] = ['view', 'print', 'amend', 'tracking', 'correct', 'return', 'reject', 'cancel'];

/**
 * 폰 카드·상세 창: «지금 할 일» 1개 + 나머지(⋯).
 * primary 고르는 순서 — 설계 §3-1 의 1~9.
 */
export function sellerOrderActions(row: SellerActionRow, reasons: SellerActionReasons = {}): { primary: SellerAction | null; more: SellerAction[] } {
  const all = sellerOrderButtons(row, reasons);
  const byId = new Map(all.map(a => [a.id, a]));
  let primary: SellerAction | null = null;
  if (reasons.viewOnly) return { primary, more: all };
  // 구매자가 덜 받았다고 알린 주문은 금액 확인이 먼저 — 출고 기록 등은 ⋯ 로 (2026-12-25)
  if (row.short_claim?.state === 'open') primary = A('reviewShort', 'orders.actions.reviewShort', 'Review shortage', 'primary');
  for (const id of PRIMARY_ORDER) {
    const a = byId.get(id);
    if (a && !primary) { primary = a; break; }
  }
  if (!primary && (row.pending_return_count || 0) > 0) {
    primary = A('reviewReturn', 'orders.actions.reviewReturn', 'Review return', 'primary');
  } else if (!primary && !!row.refund && row.refund.pending_amount > 0) {
    primary = A('refund', 'orders.actions.refund', 'Refund', 'primary');
  }
  const more: SellerAction[] = [];
  for (const id of MORE_ORDER) {
    if (id === 'cancel') continue;
    const a = byId.get(id);
    if (a) more.push(a);
  }
  // primary 후보가 둘 이상인 드문 경우(예: 일부 발송 + 배송 중) — 밖에 못 나온 것도 ⋯ 에서 누를 수 있게
  for (const id of PRIMARY_ORDER) {
    const a = byId.get(id);
    if (a && a !== primary) more.push({ ...a, kind: 'default' });
  }
  const cancel = byId.get('cancel');
  if (cancel) more.push(cancel); // 빨강은 맨 끝
  return { primary, more };
}

export interface SellerAlert {
  id: 'shortClaim' | 'stockShort' | 'refundDisputed' | 'hold' | 'returnRequested' | 'refundDue' | 'needsDispatch' | 'notYetDispatched';
  tone: 'danger' | 'warn';
  labelKey: string;
  fallback: string;
  /** {{count}} / {{amount}} 자리 값(금액은 숫자 — 화면이 통화로 바꾼다) */
  count?: number;
  amount?: number;
}

/** 경고 — 급한 순서(설계 §3-1 표 1~7). 조건은 PC 상태 칸 글자 그대로. */
export function sellerOrderAlerts(row: SellerActionRow): SellerAlert[] {
  const out: SellerAlert[] = [];
  if ((row.stock_short_count || 0) > 0) {
    out.push({ id: 'stockShort', tone: 'danger', labelKey: 'orders.badge.stockShortShort', fallback: 'Stock short · {{count}}', count: row.stock_short_count });
  }
  const pendingRefund = row.refund && row.refund.pending_amount > 0 ? row.refund.pending_amount : 0;
  if (pendingRefund > 0 && row.refund?.disputed) {
    out.push({ id: 'refundDisputed', tone: 'danger', labelKey: 'orders.badge.refundDisputed', fallback: 'Refund not received · {{amount}}', amount: pendingRefund });
  }
  if (row.seller_hold) {
    out.push({ id: 'hold', tone: 'warn', labelKey: 'status.awaitingOwner', fallback: 'Awaiting owner approval' });
  }
  if (row.short_claim?.state === 'open') {
    out.push({ id: 'shortClaim', tone: 'warn', labelKey: 'orders.badge.shortClaim', fallback: 'Shortage reported · {{count}}', count: (row.short_claim.lines || []).length });
  }
  if ((row.pending_return_count || 0) > 0) {
    out.push({ id: 'returnRequested', tone: 'warn', labelKey: 'orders.badge.returnRequested', fallback: 'Return requested' });
  }
  if (pendingRefund > 0 && !row.refund?.disputed) {
    out.push({ id: 'refundDue', tone: 'warn', labelKey: 'orders.badge.refundDue', fallback: 'Refund due · {{amount}}', amount: pendingRefund });
  }
  if (!row.shipped_at && !row.is_service_only && (row.status === 'received' || row.status === 'partial_received')) {
    out.push({ id: 'needsDispatch', tone: 'warn', labelKey: 'orders.badge.needsDispatchShort', fallback: 'Record dispatch needed' });
  }
  if (!!row.shipped_at && (row.unshipped_count || 0) > 0) {
    out.push({ id: 'notYetDispatched', tone: 'warn', labelKey: 'orders.badge.notYetDispatched', fallback: '{{count}} item(s) not yet dispatched', count: row.unshipped_count });
  }
  return out;
}

/** 카드 왼쪽 띠 — 빨강(막힘) > 주황(할 일) > 없음 */
export function sellerOrderAccent(alerts: SellerAlert[]): 'danger' | 'warn' | 'none' {
  if (alerts.some(a => a.tone === 'danger')) return 'danger';
  if (alerts.length > 0) return 'warn';
  return 'none';
}

/**
 * 주문 줄 결제 꼬리표 (2026-12-12 설계 §6-1) — 폰 카드·PC 칸·상세 창이 같이 쓴다.
 *   payment_mode(서버 판정): monthly = 월 정산서로 받음 · internal = 직영(결제 없음) → 회색(미결제 경고색을 쓰지 않는다)
 *   환불(refunded)은 어떤 방식이든 지금 표시 그대로.
 */
export interface SellerPaymentRow {
  payment_status?: string | null;
  payment_mode?: 'per_order' | 'monthly' | 'internal' | string | null;
}
export interface SellerPaymentTag {
  key: string;        // supplier 네임스페이스 `payment.<key>`
  fallback: string;
  tone: 'success' | 'warning' | 'error' | 'info' | 'neutral';
}
export function sellerPaymentTag(row: SellerPaymentRow): SellerPaymentTag {
  const st = row.payment_status || 'unpaid';
  if (st !== 'refunded') {
    if (row.payment_mode === 'internal') return { key: 'internal', fallback: 'Internal · no payment', tone: 'neutral' };
    if (row.payment_mode === 'monthly') return { key: 'monthly', fallback: 'Monthly statement', tone: 'neutral' };
  }
  const tone = st === 'paid' ? 'success' : st === 'unpaid' ? 'warning' : st === 'refunded' ? 'error' : 'info';
  return { key: st, fallback: st, tone };
}
