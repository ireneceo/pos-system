/**
 * ReceivePayModal — 발주 "수령 + 결제" / "수령만" / "결제만" / "결제 취소" 한 곳 (P4-5, 2026-09-02).
 * 설계: docs/PURCHASE_ORDER_SYSTEM.md §5-3
 *
 * 왜 확인창이 필요한가: 이 동작들은 **되돌리기가 쉽지 않다.** 한 번에 세 가지가 일어난다 —
 *   ① 재고가 실제로 늘고 ② 결제가 기록되고 ③ 현금이면 드로어에서 돈이 나간다.
 * 그래서 무엇이 일어나는지 **먼저 적어 보여 주고** 누르게 한다.
 *
 * 서버가 돌려주는 두 가지 사정을 그대로 전한다(숨기면 직원이 드로어를 잘못 센다):
 *   - `drawerSkipped` → 시프트가 열려 있지 않아 드로어 출금으로 기록되지 않음
 *   - `MULTIPLE_OPEN_SHIFTS` → 열린 시프트가 둘 이상이라 서버가 거절(임의로 고르지 않는다)
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatGap, gapColor } from '../../utils/reconcileGap';
import { Modal, ModalButton, FormGroup, FormLabel, FormInput, FormSelect } from '../UI/Modal';
import { getAuthToken } from '../../utils/auth';
import { approverKey } from '../../utils/poApproverWord';

// `direct_purchase` — 직접 사왔을 때(초안 한 줄을 보냄·받음·결제로 한 번에 닫는다).
//   2026-09-18 Irene 「Receive + pay 버튼만 추가되면 되는 거지. 직접 사왔을 때 사용할 거.」
export type ReceivePayMode = 'receive_and_pay' | 'receive_only' | 'pay' | 'refund' | 'direct_purchase';

interface Props {
  open: boolean;
  mode: ReceivePayMode;
  /** 구매자 종류 — 승인자를 부르는 말(오너 / 브랜드 제너럴)만 고른다 (2026-12-30) */
  buyerType?: string | null;
  po: {
    id: number; po_number?: string | null; total_amount?: number | string | null; seller_name?: string | null;
    /** 서버가 정한 «실제로 낼 금액» — 규칙은 services/purchaseOrderPayment.js 가 단일 소스다.
     *  화면에서 다시 계산하지 않는다(두 곳이 다른 답을 내면 드로어가 틀어진다). */
    payable_amount?: number | string | null;
    payable_basis?: 'purchase_order' | 'supplier_invoice' | null;
    invoice_total?: number | string | null;
    invoice_reconciled_at?: string | null;
    external_invoice_url?: string | null;
  } | null;
  /** 「먼저 대조하기」를 눌렀을 때. 없으면 그 링크를 띄우지 않는다. */
  onGoReconcile?: () => void;
  /** 구매자가 매장일 때만 드로어(현금서랍)가 있다 — BG·푸드코트는 현금이어도 드로어 이동이 없다. */
  buyerIsRestaurant?: boolean;
  /** 성공 후. drawerSkipped 면 부모가 안내를 띄운다. */
  onDone: (result: { drawerSkipped?: boolean; prepaid?: boolean; approvalPending?: boolean }) => void;
  onClose: () => void;
  /** 받는 청구서 화면에서 열 때만(§8-5 E-2′) — mode `pay` 가 **청구서 문** `POST /invoices/:id/mark-paid-external` 로 들어간다.
   *  권한이 청구서 payer 로 정해져 다매장 오너·BG 두 번째 브랜드도 같은 경로로 낸다. 안에서 쓰는 손은 같은 recordPayment.
   *  없으면(발주 목록·대조) 오늘과 동일하게 발주 문 `/purchase-orders/:id/pay`. */
  invoiceId?: number | string | null;
  /** mode `direct_purchase` 에서 서버가 400 APPROVAL_REQUIRED(오너 승인 매장)를 주면 — 창을 닫고 고른 수단·사유를 넘긴다.
   *  부모가 «이미 결제함으로 승인 요청» 확인 창을 띄운다(2026-11-30 Fable 설계 po-approval-paid-flag §3-1). 없으면 오류 문구 그대로. */
  onApprovalRequired?: (claim: { method: string; reason: string; paidAt?: string }) => void;
  /** mode `direct_purchase` 의 «아직 안 받음(선금)» — 평소 보내기 주소(submit · mark-sent-external)에 payment 를 얹어 부른다
   *  (2026-12-26 Irene «직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.» · Fable 설계 po-prepaid §2-2). */
  prepaidEndpoint?: string;
  /** false = 선금만(오너 — 받음 처리는 매장 몫) */
  allowReceived?: boolean;
  /** 오너 승인이 필요한 발주 — 결제는 승인 순간에 기록된다는 줄을 먼저 보인다 */
  needsOwnerApproval?: boolean;
  /** 외부(미가입) 업체 — 시스템이 발주서를 보내지 않는다. 선금 설명 줄이 «직접 보내세요» 로 바뀐다 */
  externalSeller?: boolean;
}

// 2026-09-14 (Irene): 「기본적으로 은행송금이 먼저 나오게 해줘」 — 목록 맨 위 + 기본값.
//   부수 효과(의도한 것): 기본이 현금이 아니게 되어 실수로 시재에서 빠지는 일이 줄어든다.
// 오너 승인 창(OwnerPoApprovalsPage «지금 결제도 기록»)도 이 목록·기본값을 같이 쓴다 — 복제 금지 (2026-12-19)
export const METHODS: Array<{ value: string; labelKey: string; fallback: string }> = [
  { value: 'bank_transfer', labelKey: 'pay.method.bank', fallback: 'Bank transfer' },
  { value: 'cash', labelKey: 'pay.method.cash', fallback: 'Cash' },
  { value: 'card', labelKey: 'pay.method.card', fallback: 'Card' },
  // 개인금액 — 개인 돈으로 산 것. 회사 금고는 **갚을 때** 움직인다 (2026-09-18 Irene).
  { value: 'personal', labelKey: 'pay.method.personal', fallback: 'Personal money' },
];
export const DEFAULT_METHOD = 'bank_transfer';
// 직접 사왔을 때는 현금으로 사 온 경우가 대부분이라 기본을 현금으로 둔다 (2026-09-18 Irene
//   「POs에서 Receive + pay 이 버튼을 눌렀을 때는 디폴트가 Cash인걸로 해줘」).
//   다른 모드(보낸 발주 수령·결제)는 계좌이체 기본 그대로.
const DEFAULT_METHOD_BY_MODE: Record<string, string> = { direct_purchase: 'cash' };
const defaultMethodFor = (m: string) => DEFAULT_METHOD_BY_MODE[m] || DEFAULT_METHOD;
/** 오늘(그 사람 기기 기준) — 날짜 칸 기본값·최대값 */
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function ReceivePayModal({ open, mode, po, buyerIsRestaurant = true, onDone, onClose, onGoReconcile, invoiceId, onApprovalRequired, prepaidEndpoint, allowReceived = true, needsOwnerApproval = false, externalSeller = false, buyerType = null }: Props) {
  const { t } = useTranslation('purchaseOrders');
  const [method, setMethod] = useState(() => defaultMethodFor(mode));
  // 결제일 — 2026-09-14 (Irene): 「날짜도 넣게 해줘」. 기본은 오늘, 미래 날짜는 못 고르게 막는다.
  const [paidAt, setPaidAt] = useState(todayStr);
  const [reason, setReason] = useState('');
  const canPrepay = mode === 'direct_purchase' && !!prepaidEndpoint;
  const [prepaid, setPrepaid] = useState(canPrepay && !allowReceived);
  // 사람이 수단을 직접 고른 뒤에는 «받았음/선금» 을 바꿔도 덮어쓰지 않는다
  const [methodTouched, setMethodTouched] = useState(false);
  const chooseGoods = (v: boolean) => {
    setPrepaid(v); setError(null);
    if (!methodTouched) setMethod(v ? DEFAULT_METHOD : defaultMethodFor(mode));
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const startPrepaid = canPrepay && !allowReceived;
    setPrepaid(startPrepaid); setMethodTouched(false);
    setMethod(startPrepaid ? DEFAULT_METHOD : defaultMethodFor(mode)); setPaidAt(todayStr()); setReason(''); setError(null);
  }, [open, po?.id, mode, canPrepay, allowReceived]);

  if (!open || !po) return null;

  const needsMethod = mode === 'receive_and_pay' || mode === 'pay' || mode === 'direct_purchase';
  const cashFromDrawer = needsMethod && method === 'cash' && buyerIsRestaurant;

  const titleFor: Record<ReceivePayMode, string> = {
    receive_and_pay: t('pay.title.receiveAndPay', 'Receive and pay') as string,
    receive_only: t('pay.title.receiveOnly', 'Receive without paying') as string,
    pay: t('pay.title.pay', 'Record payment') as string,
    refund: t('pay.title.refund', 'Reverse this payment') as string,
    direct_purchase: t('pay.title.alreadyPaid', 'Order already paid') as string,
  };

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const viaInvoice = mode === 'pay' && invoiceId != null && invoiceId !== '';
      const endpoint =
        prepaid && prepaidEndpoint ? prepaidEndpoint
        : mode === 'direct_purchase' ? `/api/purchase-orders/${po.id}/direct-purchase`
        : mode === 'receive_and_pay' ? `/api/purchase-orders/${po.id}/receive-and-pay`
        : mode === 'receive_only' ? `/api/purchase-orders/${po.id}/mark-received`
        : viaInvoice ? `/api/invoices/${invoiceId}/mark-paid-external`
        : mode === 'pay' ? `/api/purchase-orders/${po.id}/pay`
        : `/api/purchase-orders/${po.id}/refund-payment`;
      const body: any = {};
      if (needsMethod) body.payment_method = method;
      // 결제일 — 오늘이면 굳이 보내지 않는다(서버가 현재시각을 쓰게 두어 기존 동작과 같게).
      if (needsMethod && paidAt && paidAt !== todayStr()) body.paid_at = paidAt;
      if (reason.trim()) body[viaInvoice ? 'notes' : 'reason'] = reason.trim();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify(prepaid ? { payment: { method, ...(body.paid_at ? { paid_at: body.paid_at } : {}), ...(body.reason ? { reason: body.reason } : {}) } } : body),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        if (mode === 'direct_purchase' && !prepaid && j?.code === 'APPROVAL_REQUIRED' && onApprovalRequired) {
          const claim = { method, reason: reason.trim(), ...(body.paid_at ? { paidAt: body.paid_at as string } : {}) };
          setBusy(false);
          onClose();
          onApprovalRequired(claim);
          return;
        }
        // 서버 사정을 그대로 보여 준다 — 특히 "열린 시프트가 둘 이상" 은 사람이 정리해야 풀린다.
        setError(j?.code === 'MULTIPLE_OPEN_SHIFTS'
          ? (t('pay.error.multipleShifts', 'More than one shift is open — close one before recording a cash payment.') as string)
          : j?.code === 'ALREADY_PAID'
            // 연결 청구서가 이미 결제됨 — 두 번 내지 않았다는 것과 할 일을 사람 말로 (2026-10-29 Fable 설계 invoice-pay-flow R-4)
            ? (t('pay.error.alreadyPaid', "This order's invoice is already marked paid, so it was not charged again. Refresh the list — the order will show as paid.") as string)
            : j?.code === 'SELLER_CONFIRMED'
              // 판매자가 입금을 확인한 결제 — 구매자 혼자 못 되돌린다. 반품·환불로 (2026-11-23)
              ? (t('pay.error.sellerConfirmed', 'The seller has confirmed this payment, so it cannot be reversed here. Request a return — the seller then refunds you.') as string)
              : j?.code === 'HAS_REFUND'
                ? (t('pay.error.hasRefund', 'This order has a refund for returned items, so the payment cannot be reversed. Settle it through the refund in the order.') as string)
                : (j?.message || (t('pay.error.failed', 'Could not complete this action.') as string)));
        setBusy(false);
        return;
      }
      onDone({ drawerSkipped: !!j.drawerSkipped, ...(prepaid ? { prepaid: true, approvalPending: !!j.approval_pending } : {}) });
      onClose();
    } catch {
      setError(t('pay.error.network', 'Network error. Please try again.') as string);
    } finally {
      setBusy(false);
    }
  };

  // 낼 금액은 **서버가 정한 값**을 쓴다. 없으면(옛 응답) 발주 금액으로 떨어진다.
  const ordered = Number(po.total_amount || 0);
  const payable = po.payable_amount != null ? Number(po.payable_amount) : ordered;
  const amount = payable.toFixed(2);
  const paysInvoice = po.payable_basis === 'supplier_invoice';
  const amountsDiffer = paysInvoice && Math.abs(payable - ordered) >= 0.005;
  // 인보이스는 올렸는데 아직 안 맞춰봤다 — 막지 않고 알리기만 한다(급할 때 결제를 못 하게 하면 안 된다).
  const uploadedNotReconciled = !!po.external_invoice_url && !po.invoice_reconciled_at;

  return (
    <Modal isOpen onClose={onClose} title={titleFor[mode]} size="small"
      footer={<>
        <ModalButton variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel', 'Cancel')}</ModalButton>
        <ModalButton variant="primary" onClick={submit} disabled={busy}>
          {busy ? '…' : t('pay.confirm', 'Confirm')}
        </ModalButton>
      </>}
    >
      {error && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#DC2626', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>
          {error}
        </div>
      )}
      <div style={{ fontSize: 13, color: '#4B5563', marginBottom: 12 }}>
        <strong style={{ color: '#0A2540' }}>{po.po_number || `#${po.id}`}</strong>
        {po.seller_name ? ` · ${po.seller_name}` : ''} · RM {amount}
        {amountsDiffer && (
          <div style={{ marginTop: 6, fontSize: 12.5, color: '#334155' }}>
            {t('pay.amount.invoiced', 'Supplier invoice')}: <strong>RM {payable.toFixed(2)}</strong>
            {' · '}
            {t('pay.amount.ordered', 'Ordered')}: <span style={{ textDecoration: 'line-through', color: '#6B7280' }}>RM {ordered.toFixed(2)}</span>
            {/* 갭 — 목록·상세와 같은 헤더 기준(청구 − 발주) (§8-6 A-4) */}
            {' · '}
            <strong style={{ color: gapColor(payable - ordered) }}>{formatGap(Math.round((payable - ordered) * 100) / 100, 'MYR')}</strong>
          </div>
        )}
      </div>

      {uploadedNotReconciled && needsMethod && (
        <div style={{ background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12.5, lineHeight: 1.7 }}>
          {t('pay.notReconciledWarning', 'A supplier invoice has been uploaded but not compared yet — this pays the ordered amount.')}
          {onGoReconcile && (
            <>
              {' '}
              <button type="button" onClick={onGoReconcile}
                style={{ background: 'none', border: 'none', padding: 0, color: '#B45309', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', fontSize: 12.5 }}>
                {t('pay.compareFirst', 'Compare first')}
              </button>
            </>
          )}
        </div>
      )}

      {/* 물건을 받았는지 — 하나는 직접 사 온 것(재고까지), 하나는 선금(결제만) */}
      {canPrepay && (allowReceived ? (
        <FormGroup role="radiogroup" aria-label={t('pay.goods.label', 'Goods') as string}>
          <FormLabel as="div">{t('pay.goods.label', 'Goods')}</FormLabel>
          {[
            { v: false, label: t('pay.goods.received', 'Already received (bought it directly)') },
            { v: true, label: t('pay.goods.notYet', 'Not received yet (paid in advance)') },
          ].map(({ v, label }) => (
            <label key={String(v)} style={{
              display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '8px 12px', marginBottom: 8, boxSizing: 'border-box',
              border: `1px solid ${prepaid === v ? '#635BFF' : '#C7CED6'}`, borderRadius: 8, background: prepaid === v ? '#F5F3FF' : 'white',
              fontSize: 14, color: '#0A2540', cursor: 'pointer',
            }}>
              <input type="radio" name="po-goods" checked={prepaid === v} onChange={() => chooseGoods(v)}
                style={{ width: 18, height: 18, flexShrink: 0, accentColor: '#635BFF' }} />
              <span>{label}</span>
            </label>
          ))}
        </FormGroup>
      ) : (
        <div style={{ fontSize: 13, color: '#4B5563', marginBottom: 12 }}>
          {t('pay.goods.ownerNote', 'Recorded as paid in advance. The store marks the goods as received when they arrive.')}
        </div>
      ))}

      {/* 되돌리기 어려운 동작이라 **무엇이 일어나는지 먼저 적는다** */}
      <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: '10px 12px', marginBottom: 14, fontSize: 12.5, color: '#334155', lineHeight: 1.7 }}>
        <div style={{ fontWeight: 700, marginBottom: 4, color: '#0A2540' }}>{t('pay.effects.title', 'What this does')}</div>
        {prepaid && needsOwnerApproval && (
          <div>· {t(approverKey('pay.effects.prepaidApproval', buyerType), 'This order needs Owner approval. The payment is recorded when the Owner approves.')}</div>
        )}
        {prepaid && <div>· {externalSeller
          ? t('pay.effects.prepaidSendExternal', 'The order is marked as sent. Send the order sheet to the supplier yourself.')
          : t('pay.effects.prepaidSend', 'The order is sent to the supplier as usual.')}</div>}
        {prepaid && <div>· {t('pay.effects.prepaidStock', 'Stock does not change now — it goes up when you receive the goods.')}</div>}
        {mode === 'direct_purchase' && !prepaid && (
          <div>· {t('pay.effects.directSubmit', '발주가 «보냄»으로 확정됩니다 (직접 구매).')}</div>
        )}
        {(mode === 'receive_and_pay' || mode === 'receive_only' || (mode === 'direct_purchase' && !prepaid)) && (
          <div>· {t('pay.effects.stock', 'Stock goes up by the ordered quantity.')}</div>
        )}
        {needsMethod && <div>· {t('pay.effects.payment', 'The order is marked as paid.')}</div>}
        {needsMethod && method === 'personal' && (
          <>
            <div>· {t('pay.effects.personalNoDrawer', '회사 금고에서는 나가지 않습니다 — 개인 돈이니까요.')}</div>
            <div>· {t('pay.effects.personalOwed', '«개인금액 미정산» 목록에 남고, 그 사람에게 갚을 때 비용으로 잡힙니다.')}</div>
          </>
        )}
        {needsMethod && paysInvoice && (
          <div>· {t('pay.effects.paysInvoice', 'The compared supplier invoice amount is paid, not the ordered amount.')}</div>
        )}
        {cashFromDrawer && <div>· {t('pay.effects.drawer', { amount, defaultValue: 'RM {{amount}} is taken out of the open shift cash drawer.' })}</div>}
        {mode === 'refund' && <div>· {t('pay.effects.refund', 'A matching cash-in movement is created — the payment is reversed, not deleted. Stock and receipt are not touched.')}</div>}
      </div>

      {needsMethod && method === 'personal' && (
        <div style={{ fontSize: 12.5, color: '#92400E', background: '#FEF3C7', border: '1px solid #FDE68A',
                      borderRadius: 8, padding: '8px 12px', marginBottom: 12 }}>
          {t('pay.personal.paidByHint', '지금 로그인한 사람이 «낸 사람»으로 기록됩니다.')}
        </div>
      )}

      {needsMethod && (
        <FormGroup>
          <FormLabel>{t('pay.method.label', 'Payment method')}</FormLabel>
          <FormSelect value={method} onChange={(e) => { setMethod(e.target.value); setMethodTouched(true); }}>
            {METHODS.map(m => <option key={m.value} value={m.value}>{t(m.labelKey, m.fallback)}</option>)}
          </FormSelect>
          {method !== 'cash' && (
            <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 4 }}>
              {t('pay.method.nonCashNote', 'Non-cash payments are recorded on the order only — the cash drawer is not touched.')}
            </div>
          )}
        </FormGroup>
      )}

      {needsMethod && (
        <FormGroup>
          <FormLabel>{t('pay.paidAt', 'Payment date')}</FormLabel>
          <FormInput type="date" value={paidAt} max={todayStr()}
            onChange={(e) => setPaidAt(e.target.value)} />
          <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 4 }}>
            {t('pay.paidAtNote', 'The day the money actually went out. Defaults to today.')}
          </div>
        </FormGroup>
      )}

      <FormGroup>
        <FormLabel>{t('pay.reason', 'Note')}</FormLabel>
        <FormInput type="text" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={t('pay.reasonPlaceholder', 'Optional — shown on the cash movement') as string} />
      </FormGroup>
    </Modal>
  );
}
