import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatCurrency } from '../../utils/currency';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import {
  Container, Header, Title, Content,
  StatsGrid, StatCard, StatValue, StatLabel,
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell,
  DataTableHeaderCell, DataTableActions, DataTableEmpty, DataTableStatus,
  ModalOverlay, ModalContent, ModalHeader, ModalTitle, CloseButton, ModalBody, ModalFooter,
  FormGroup, FormLabel
} from '../../components/UI';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import AlertDialog from '../../components/Common/AlertDialog';
import { Modal, FormInput, FormSelect } from '../../components/UI/Modal';
import ConfirmModal from '../../components/ConfirmModal';
import { METHODS as PAY_METHODS, DEFAULT_METHOD as DEFAULT_PAY_METHOD } from '../../components/PurchaseOrders/ReceivePayModal';
import { Button } from '../../components/UI/Button';
import { getAuthToken } from '../../utils/auth';
import { formatDate, formatDateTime } from '../../utils/timezone';
import { formatQuantity } from '../../utils/unitConversion';
import { renderIframeToPdf } from '../../utils/invoicePdf';
import { sharePoViaWhatsApp, sharePoViaEmail, poShareText } from '../../utils/poShare';
import { shareTextViaApps } from '../../utils/appShare';
import { setOwnerPoRestaurantId } from '../../utils/ownerPoScope';
import OwnerPoTabs from '../../components/PurchaseOrders/OwnerPoTabs';
import OwnerRejectedPanel from '../../components/PurchaseOrders/OwnerRejectedPanel';
import MergePendingModal from '../../components/PurchaseOrders/MergePendingModal';
import OwnerApprovalRulesPanel from '../../components/PurchaseOrders/OwnerApprovalRulesPanel';
import BrandApprovalSwitchPanel from '../../components/PurchaseOrders/BrandApprovalSwitchPanel';
import { approverKey } from '../../utils/poApproverWord';
import { useAuth } from '../../contexts/AuthContext';
import OrderCutoffBadge, { useMinuteNow } from '../../components/PurchaseOrders/OrderCutoffBadge';
import type { OrderWindows } from '../../utils/orderCutoff';
import { useStore } from '../../contexts/StoreContext';

interface PendingPO {
  id: number;
  po_number: string;
  restaurant_name: string | null;
  /** 구매자 종류 · 이름(매장 또는 브랜드) · 올린 사람 — 브랜드 발주 승인(2026-12-30) */
  entity_type?: string;
  buyer_name?: string | null;
  created_by_name?: string | null;
  seller_name?: string | null;
  seller_type?: string;
  seller_entity_id?: number | null;
  item_count?: number;
  items?: Array<{ id: number }>;
  total_amount: number | string;
  currency?: string;
  created_at: string;
  /** 오너가 본 판 — 승인 때 보내서, 그 사이 매장이 고쳤으면 서버가 409 PO_CHANGED 로 막는다(2026-11-04) */
  updated_at?: string;
  /** 발주 주인 매장 — 상세·PDF 를 그 매장 전환(?entity_type=restaurant&entity_id=)으로 연다 */
  entity_id: number;
  /** 외부(앱 미사용) 공급업체 — 서버 목록·상세와 같은 해석기(utils/sellerNames.isExternalSeller) */
  is_external?: boolean;
  /** 정기 발주에서 만든 발주(2026-10-22 recurring-po) — 마지막 승인 대기 사유(허용폭 밖 등)를 같이 보인다 */
  schedule_id?: number | null;
  tracking_info?: any;
  /** 발주 마감 (2026-10-27 Fable) — 늦게 승인하면 마감을 넘긴다. null = 판매자 일정 없음 */
  seller_order_windows?: OrderWindows | null;
  /** 직원이 «이미 사 왔고 결제함» 으로 신고(2026-11-30 Fable 설계 po-approval-paid-flag) — 승인하면 입고·결제가 기록된다 */
  direct_claim_method?: string | null;
  direct_claim_at?: string | null;
  direct_claim_note?: string | null;
  direct_claim_by_name?: string | null;
  /** 'prepaid' = 선금(결제만 · 물건은 아직) · 없으면 이미 사 왔고 결제함 (2026-12-26 po-prepaid) */
  direct_claim_kind?: string | null;
  /** 실제 결제 기록(드문 경우 — 판매자 인상 수정으로 되돌아온 결제된 발주) */
  payment_status?: string | null;
  payment_method?: string | null;
  paid_at?: string | null;
  paid_by_name?: string | null;
  receipt_url?: string | null;
  received_at?: string | null;
  /** 정산 방식(서버 settlementModeForPo · 2026-12-19 po-approve-and-pay) — per_order 일 때만 «지금 결제도 기록» 칸을 보인다.
   *  null = 판정 실패 → 칸 안 보임(서버도 승인 때 다시 판정한다) */
  settlement_mode?: 'per_order' | 'monthly_soa' | 'internal' | null;
  /** 낼 금액 — 서버 payableFrom 그대로(화면에서 다시 계산하지 않는다) */
  payable_amount?: number | string | null;
  /** 합치기 (2027-01-01 §G-11) — 서버 utils/poPendingMerge 판정. merge_block 이 null 이고 merge_key 가 같은 것끼리만 합친다 */
  merge_block?: string | null;
  merge_key?: string;
  notes?: string | null;
  expected_delivery_date?: string | null;
  delivery_address?: string | null;
}

/** 오늘(기기 기준) — 결제 창(ReceivePayModal)과 같은 규칙: 기본값·최대값 */
const payToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** 승인 창에서 결제를 같이 적을 수 있는 발주인가 — 신고 발주·이미 결제·월결제·직영은 아니다 */
const canPayOnApprove = (r: PendingPO | null) =>
  !!r && !r.direct_claim_method && r.payment_status !== 'paid' && r.settlement_mode === 'per_order';

/** 정기 발주 발주의 마지막 «Standing order #N: …» 사유 — 서버 poScheduleService 가 tracking 에 남긴다. */
function scheduleReason(row: PendingPO): string | null {
  const events = row?.tracking_info?.events;
  if (!row.schedule_id || !Array.isArray(events)) return null;
  const last = [...events].reverse().find((e: any) => typeof e?.note === 'string' && e.note.startsWith('Standing order #'));
  return last ? String(last.note).replace(/^Standing order #\d+:\s*/, '') : null;
}

/**
 * 오너 승인 화면 = «승인 뒤 보내기»까지 끝나는 화면 (2026-10-04 Fable 판정 owner-po-on-behalf §5).
 *  - 가입 공급업체: 승인 = 공급업체 앱으로 전달(서버 통지) + 급할 땐 WhatsApp·카톡·이메일로도 직접 알릴 수 있게 같은 단추를 보인다(2026-12-05).
 *  - 외부 공급업체: 시스템이 보내지 않는다 → 승인 뒤 이 화면(또는 상세)에서 WhatsApp·PDF·이메일로 보낸다.
 *  - 승인 전에는 WhatsApp·Email 잠금(승인 안 된 발주를 공급업체에 보내지 않는다). PDF 보기는 검토용으로 열림.
 *  - 방금 승인한 행은 화면 상태로만 남는다(새 DB 칸 0) — 떠나면 사라지고 이후는 «승인 완료» 목록의 공유 단추·상세 화면에서 보낸다(2026-12-26).
 */
const scopedUrl = (url: string, row: { entity_type?: string; entity_id: number }) =>
  `${url}${url.includes('?') ? '&' : '?'}entity_type=${row.entity_type || 'restaurant'}&entity_id=${row.entity_id}`;

// 발주서 문서 미리보기 — 발주 확정(Staging) 화면과 같은 틀(A4 비율, 서버 인쇄용 HTML 그대로)
const PdfFrame = styled.iframe`
  width: 100%;
  height: 60vh;
  min-height: 420px;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  background: white;
`;

const PdfActions = styled.div`
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
`;

/** 표 위 한 줄 — 반려 결과 안내 · 합치기 고른 것 */
const NoticeBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  margin-bottom: 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: #F8FAFC;
  font-size: 14px;
  color: #1F2937;
`;

const ReasonTextarea = styled.textarea`
  width: 100%;
  min-height: 96px;
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  font-family: inherit;
  color: #1F2937;
  background: #FFFFFF;
  box-sizing: border-box;
  resize: vertical;
  &:focus { outline: none; border-color: #635BFF; }
  &::placeholder { color: #9CA3AF; }
`;


/** 마지막 승인 대기 이벤트가 «매장이 보낸 뒤 고침» 인가 (서버 utils/poOwnerApproval.applyBuyerAmendGate 가 edited_by_buyer 를 단다). */
function editedByBuyer(row: any): boolean {
  const events = row?.tracking_info?.events;
  if (!Array.isArray(events)) return false;
  const last = [...events].reverse().find((e: any) => e?.status === 'pending_approval');
  return !!(last && last.edited_by_buyer);
}

const OwnerPoApprovalsPage: React.FC = () => {
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const nowMs = useMinuteNow();
  const { operationSettings } = useStore();
  const storeTimeZone = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';
  const navigate = useNavigate();
  // 브랜드 제너럴 = 매니저가 보낸 브랜드 발주를 같은 화면에서 승인(2026-12-30 Fable 설계 brand-po-approval §3-2)
  const { user } = useAuth();
  const brandMode = user?.role === 'Brand General';
  const [rows, setRows] = useState<PendingPO[]>([]);
  // 방금 승인한 발주 — id → 공유용 상세(판매자 연락처·품목명). 상세를 미리 받아 두어야
  // WhatsApp 클릭이 동기 호출이 되어 팝업 차단에 안 걸린다.
  const [approved, setApproved] = useState<Record<number, any | null>>({});
  const [pdfPreview, setPdfPreview] = useState<{ row: PendingPO; html: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [searchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const view = viewParam === 'rules' || viewParam === 'rejected' ? viewParam : 'pending';
  const [approveTarget, setApproveTarget] = useState<PendingPO | null>(null);
  // 승인 창의 «다음부터 이 공급업체는 묻지 않기» — 켜고 승인하면 공급업체 예외 규칙을 먼저 만든다(§G-7-6 ①)
  const [skipSellerNext, setSkipSellerNext] = useState(false);
  // 승인하면서 바로 결제 (2026-12-19 Fable 설계 po-approve-and-pay §2) — 기본 꺼짐(실수 결제 방지)
  const [payNow, setPayNow] = useState(false);
  const [payMethod, setPayMethod] = useState(DEFAULT_PAY_METHOD);
  const [payDate, setPayDate] = useState(payToday);
  const [payNote, setPayNote] = useState('');
  // 이 화면에서 방금 승인+결제한 줄 — «승인·결제 되돌리기» 단추는 이 줄에만
  const [paidNow, setPaidNow] = useState<Record<number, boolean>>({});
  const [undoTarget, setUndoTarget] = useState<PendingPO | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PendingPO | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  // 반려 두 갈래 — 돌려보내기(기본) / 반려하고 삭제 (2027-01-01 §G-10)
  const [rejectRemove, setRejectRemove] = useState(false);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectedNotice, setRejectedNotice] = useState<{ po: string; removed: boolean } | null>(null);
  // 합치기 (§G-11)
  const [mergeIds, setMergeIds] = useState<number[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergedId, setMergedId] = useState<number | null>(null);
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/purchase-orders/pending-approval', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await res.json();
      setRows(res.ok && json.success && Array.isArray(json.data) ? json.data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const formatMoney = (amount: number | string | null | undefined, currency?: string) => {
    if (amount == null) return '-';
    const n = Number(amount);
    if (!Number.isFinite(n)) return '-';
    return formatCurrency(n, currency || 'MYR');
  };

  // 결제수단 이름 — 결제 창과 같은 키(pay.method.*). bank_transfer 만 키 이름이 bank 다.
  const methodLabel = (m?: string | null) => (m ? t(`pay.method.${m === 'bank_transfer' ? 'bank' : m}`, m) as string : '');
  const when = (d?: string | null) => (d ? formatDateTime(d, operationSettings, { year: undefined }) : '');

  const itemCount = (r: PendingPO) => r.item_count ?? (Array.isArray(r.items) ? r.items.length : 0);

  const openApprove = (row: PendingPO) => {
    setPayNow(false); setPayMethod(DEFAULT_PAY_METHOD); setPayDate(payToday()); setPayNote('');
    setApproveTarget(row);
  };
  const closeApprove = () => { setApproveTarget(null); setSkipSellerNext(false); setPayNow(false); };

  const doApprove = async () => {
    if (!approveTarget) return;
    const target = approveTarget;
    const addSellerRule = skipSellerNext;
    // 결제 칸 — 켜져 있고 결제할 수 있는 발주일 때만 보낸다. 오늘이면 날짜는 안 보낸다(서버가 지금 시각을 쓴다).
    const payment = payNow && canPayOnApprove(target)
      ? {
        method: payMethod,
        ...(payDate && payDate !== payToday() ? { paid_at: payDate } : {}),
        ...(payNote.trim() ? { reason: payNote.trim() } : {})
      }
      : null;
    setApproveTarget(null);
    setSkipSellerNext(false);
    setPayNow(false);
    setBusyId(target.id);
    try {
      const token = getAuthToken();
      if (addSellerRule) {
        const rr = await fetch('/api/purchase-orders/approval-exemptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            restaurant_id: Number(target.entity_id), scope: 'seller',
            seller_type: target.seller_type, target_id: target.seller_entity_id ?? 0
          })
        });
        if (!rr.ok) setAlert({ title: t('approvalRules.tab', 'Approval rules'), message: t('approvalRules.saveFailed', 'Could not save the rule.') as string });
      }
      const res = await fetch(`/api/purchase-orders/${target.id}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_updated_at: target.updated_at || null, ...(payment ? { payment } : {}) })
      });
      if (res.status === 409) {
        // 화면을 연 뒤 매장이 고친 발주 — 바뀐 판을 다시 보여 주고 오너가 다시 고르게 한다
        setAlert({ title: t('ownerApprovals.approve'), message: t(approverKey('ownerApprovals.changedSinceOpened', target.entity_type)) });
        await load();
        return;
      }
      if (!res.ok) {
        // 신고 발주 승인 때 결제 기록이 거절되면(예: 열린 시프트 2개) 승인 전체가 되돌려진다 — 서버 문구를 그대로 보인다
        // 승인+결제에서 결제가 거절돼도(열린 시프트 2개·월결제·직영 등) 승인 전체가 되돌려진다 — 줄은 승인 대기 그대로
        let msg: string | null = null;
        let code: string | null = null;
        try { const j = await res.json(); msg = j && j.message ? String(j.message) : null; code = j && j.code ? String(j.code) : null; } catch { /* 본문 없음 */ }
        if (code === 'MULTIPLE_OPEN_SHIFTS') msg = t('pay.error.multipleShifts') as string;
        setAlert({ title: t('ownerApprovals.approve'), message: msg || (t('ownerApprovals.actionFailed') as string) });
        return;
      }
      const prepaidClaim = !!target.direct_claim_method && target.direct_claim_kind === 'prepaid';
      if (payment || prepaidClaim) {
        // 결제까지 기록됨 — 결제 칩을 바로 바꾸고, 시프트가 없어 금고에 안 적혔으면 알린다(결제 창과 같은 문구)
        let body: any = null;
        try { body = await res.json(); } catch { /* 본문 없음 */ }
        const d = body && body.data ? body.data : null;
        setRows(prev => prev.map(r => r.id === target.id ? {
          ...r,
          payment_status: 'paid',
          payment_method: payment ? payment.method : target.direct_claim_method,
          // 선금 신고는 승인으로 끝났다(서버도 지운다) — 그 뒤는 평소 승인한 발주처럼 보내기 단추·안내가 보인다. kind 는 «결제 기록함» 안내용으로 남긴다
          ...(prepaidClaim ? { direct_claim_method: null } : {}),
          // 누가·언제 줄은 다음 목록 읽기 때 서버 이름으로 — 지금은 칩만(이름 없이 «-» 를 보이지 않게)
          updated_at: d && d.updated_at ? d.updated_at : r.updated_at
        } : r));
        // 되돌리기 단추는 내가 적은 결제에만 — 선금은 낸 사람이 직원이라 서버가 거절한다
        if (payment) setPaidNow(prev => ({ ...prev, [target.id]: true }));
        if (body && body.drawerSkipped) {
          setAlert({ title: t('pay.drawerSkipped.title') as string, message: t('pay.drawerSkipped.desc') as string });
        }
      }
      // 행을 지우지 않고 «방금 승인» 띠로 남긴다(목록 재조회 안 함 — 재조회하면 승인된 행이 빠진다)
      setApproved(prev => ({ ...prev, [target.id]: null }));
      try {
        const dres = await fetch(scopedUrl(`/api/purchase-orders/${target.id}`, target), {
          headers: { Authorization: `Bearer ${token}` }
        });
        const djson = await dres.json();
        if (dres.ok && djson.success && djson.data) {
          setApproved(prev => ({ ...prev, [target.id]: djson.data }));
        }
      } catch { /* 공유 상세를 못 받아도 승인은 끝났다 — 상세 화면에서 보낼 수 있다 */ }
    } catch {
      setAlert({ title: t('ownerApprovals.approve'), message: t('ownerApprovals.actionFailed') });
    } finally {
      setBusyId(null);
    }
  };

  // 승인·결제 되돌리기 (§1-4) — 승인 대기로 돌아오고 결제는 되돌려진다(현금이면 열린 시프트 금고에 in)
  const doUndoPaid = async () => {
    if (!undoTarget) return;
    const target = undoTarget;
    setUndoTarget(null);
    setBusyId(target.id);
    try {
      const res = await fetch(`/api/purchase-orders/${target.id}/revoke-approval`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reverse_payment: true })
      });
      let body: any = null;
      try { body = await res.json(); } catch { /* 본문 없음 */ }
      if (!res.ok || !body || !body.success) {
        const msg = body && body.code === 'MULTIPLE_OPEN_SHIFTS'
          ? (t('pay.error.multipleShifts') as string)
          : (body && body.message ? String(body.message) : (t('ownerApprovals.actionFailed') as string));
        setAlert({ title: t('ownerApprovals.pay.undo') as string, message: msg });
        return;
      }
      const d = body.data || {};
      setRows(prev => prev.map(r => r.id === target.id ? {
        ...r,
        payment_status: d.payment_status || 'refunded',
        updated_at: d.updated_at || r.updated_at
      } : r));
      setApproved(prev => { const n = { ...prev }; delete n[target.id]; return n; });
      setPaidNow(prev => { const n = { ...prev }; delete n[target.id]; return n; });
      setAlert({ title: t('ownerApprovals.pay.undo') as string, message: t('ownerApprovals.pay.undone') as string });
    } catch {
      setAlert({ title: t('ownerApprovals.pay.undo') as string, message: t('ownerApprovals.actionFailed') as string });
    } finally {
      setBusyId(null);
    }
  };

  const openDetail = (row: { id: number; entity_type?: string; entity_id: number }) => {
    if (row.entity_type === 'brand') {
      navigate(scopedUrl(`/pos/purchase-orders/${row.id}`, row));
      return;
    }
    setOwnerPoRestaurantId(Number(row.entity_id));
    navigate(`/pos/purchase-orders/${row.id}`);
  };

  const openPdfPreview = async (row: PendingPO) => {
    setPdfBusy(true);
    try {
      const token = getAuthToken();
      const res = await fetch(scopedUrl(`/api/purchase-orders/${row.id}/pdf`, row), {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        setAlert({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfFailed') as string });
        return;
      }
      const html = (await res.text()).replace(/<script[\s\S]*?window\.print[\s\S]*?<\/script>/gi, '');
      setPdfPreview({ row, html });
    } catch {
      setAlert({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfFailed') as string });
    } finally {
      setPdfBusy(false);
    }
  };

  const downloadPdfFile = async () => {
    const frame = pdfFrameRef.current;
    if (!frame || !pdfPreview) return;
    setPdfBusy(true);
    try {
      await renderIframeToPdf(frame, `${pdfPreview.row.po_number || `PO-${pdfPreview.row.id}`}.pdf`);
    } catch {
      setAlert({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfDownloadFailed') as string });
    } finally {
      setPdfBusy(false);
    }
  };

  const printPdfPreview = () => {
    const win = pdfFrameRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  const shareEmail = (row: PendingPO) => {
    const d = approved[row.id];
    if (!d) return;
    if (!sharePoViaEmail(d, formatQuantity)) {
      setAlert({ title: t('staging.noEmailTitle') as string, message: t('staging.noEmail') as string });
    }
  };

  // 카톡·다른 앱 — 휴대폰은 공유하기 창, PC 는 복사 후 안내 (utils/appShare)
  const shareApps = async (row: PendingPO) => {
    const d = approved[row.id];
    if (!d) return;
    const r = await shareTextViaApps(poShareText(d, formatQuantity), row.po_number || undefined);
    if (r === 'copied') setAlert({ title: t('share.copiedTitle') as string, message: t('share.copied') as string });
    else if (r === 'failed') setAlert({ title: t('share.apps') as string, message: t('share.failed') as string });
  };

  const openReject = (row: PendingPO) => { setRejectReason(''); setRejectRemove(false); setRejectError(null); setRejectTarget(row); };
  const closeReject = () => { if (busyId === null) setRejectTarget(null); };

  const doReject = async () => {
    if (!rejectTarget) return;
    const reason = rejectReason.trim();
    if (!reason) return;
    const target = rejectTarget;
    setBusyId(target.id);
    setRejectError(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/purchase-orders/${target.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason, ...(rejectRemove ? { discard: true } : {}) })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setRejectError(j?.code === 'PO_HAS_HISTORY' ? t('ownerApprovals.hasHistory') as string : t('ownerApprovals.actionFailed') as string);
        return;
      }
      setRejectTarget(null);
      setRejectedNotice({ po: target.po_number, removed: rejectRemove });
      setMergeIds(prev => prev.filter(id => id !== target.id));
      await load();
    } catch {
      setRejectError(t('ownerApprovals.actionFailed') as string);
    } finally {
      setBusyId(null);
    }
  };

  // 합칠 짝이 있는 행만 체크 상자가 보인다 — 규칙은 서버가 준 merge_block·merge_key 뿐
  const mergeGroups = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach(r => { if (!(r.id in approved) && r.merge_block === null && r.merge_key) m.set(r.merge_key, (m.get(r.merge_key) || 0) + 1); });
    return m;
  }, [rows, approved]);
  const mergeCount = (r: PendingPO) => (!(r.id in approved) && r.merge_block === null && r.merge_key ? mergeGroups.get(r.merge_key) || 0 : 0);
  const mergeRows = rows.filter(r => mergeIds.includes(r.id) && mergeCount(r) > 1);
  const mergeKey = mergeRows[0]?.merge_key;

  const doMerge = async () => {
    if (mergeRows.length < 2 || mergeBusy) return;
    setMergeBusy(true);
    try {
      const res = await fetch('/api/purchase-orders/merge-pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ ids: mergeRows.map(r => r.id), expected: Object.fromEntries(mergeRows.map(r => [r.id, r.updated_at])) })
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) {
        setMergedId(j.data.id);
      } else {
        const msg = j?.code === 'PO_CHANGED' ? 'ownerApprovals.merge.changed' : j?.code === 'NOT_MERGEABLE' ? 'ownerApprovals.merge.notMergeable' : 'ownerApprovals.actionFailed';
        setAlert({ title: t('ownerApprovals.merge.action') as string, message: t(msg) as string });
      }
      setMergeOpen(false);
      setMergeIds([]);
      await load();
    } catch {
      setMergeOpen(false);
      setAlert({ title: t('ownerApprovals.merge.action') as string, message: t('ownerApprovals.actionFailed') as string });
    } finally {
      setMergeBusy(false);
    }
  };

  const pendingCount = useMemo(() => rows.filter(r => !(r.id in approved)).length, [rows, approved]);

  if (view === 'rules') {
    return (
      <Container>
        <Header>
          <div>
            <Title>{t('ownerApprovals.title')}</Title>
            <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
              {brandMode ? t('brandApproval.subtitle') : t('approvalRules.subtitle', 'Choose which suppliers, categories or items can be ordered without your approval.')}
            </div>
          </div>
        </Header>
        <Content>
          <OwnerPoTabs active="rules" pendingCount={pendingCount} />
          {brandMode ? <BrandApprovalSwitchPanel /> : <OwnerApprovalRulesPanel timeZone={storeTimeZone} />}
        </Content>
      </Container>
    );
  }

  if (view === 'rejected') {
    return (
      <Container>
        <Header>
          <div>
            <Title>{t('ownerApprovals.title')}</Title>
            <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>{t(brandMode ? 'ownerApprovals.rejectedEmptyHintBrand' : 'ownerApprovals.rejectedEmptyHint')}</div>
          </div>
        </Header>
        <Content>
          <OwnerPoTabs active="rejected" pendingCount={pendingCount} />
          <OwnerRejectedPanel brandMode={brandMode} onOpen={openDetail} />
        </Content>
      </Container>
    );
  }

  return (
    <Container>
      <Header>
        <div>
          <Title>{t('ownerApprovals.title')}</Title>
          <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
            {t(brandMode ? 'ownerApprovals.subtitleBrand' : 'ownerApprovals.subtitle')}
          </div>
        </div>
      </Header>

      <Content>
        <OwnerPoTabs active="pending" pendingCount={pendingCount} />
        <StatsGrid>
          <StatCard>
            <StatValue>{pendingCount}</StatValue>
            <StatLabel>{t('ownerApprovals.pending')}</StatLabel>
          </StatCard>
        </StatsGrid>

        {rejectedNotice && (
          <NoticeBar role="status">
            <span>{t(rejectedNotice.removed ? 'ownerApprovals.noticeRemoved' : 'ownerApprovals.noticeSentBack', { po: rejectedNotice.po })}</span>
            {!rejectedNotice.removed && (
              <ThemedButton size="small" variant="outline" onClick={() => navigate('?view=rejected')}>{t('ownerApprovals.seeRejected')}</ThemedButton>
            )}
          </NoticeBar>
        )}
        {mergeRows.length > 0 && (
          <NoticeBar data-testid="merge-bar">
            <span>
              {mergeRows.length < 2
                ? t('ownerApprovals.merge.pickMore')
                : t('ownerApprovals.merge.selected', { n: mergeRows.length, amount: formatMoney(mergeRows.reduce((x, r) => x + Number(r.total_amount || 0), 0), mergeRows[0].currency) })}
            </span>
            <span style={{ display: 'inline-flex', gap: 8 }}>
              <Button size="small" variant="primary" disabled={mergeRows.length < 2} onClick={() => setMergeOpen(true)}>{t('ownerApprovals.merge.action')}</Button>
              <Button size="small" variant="secondary" onClick={() => setMergeIds([])}>{t('ownerApprovals.merge.clear')}</Button>
            </span>
          </NoticeBar>
        )}

        <DataTableContainer>
          <DataTable data-card-upto="1280">
            <DataTableHead>
              <tr>
                <DataTableHeaderCell>{t('ownerApprovals.table.poNumber')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t(brandMode ? 'ownerApprovals.table.brand' : 'ownerApprovals.table.restaurant')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('ownerApprovals.table.seller')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('ownerApprovals.table.items')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('ownerApprovals.table.total')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('list.table.status')}</DataTableHeaderCell>
                <DataTableHeaderCell>{t('ownerApprovals.table.createdAt')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('ownerApprovals.table.actions')}</DataTableHeaderCell>
              </tr>
            </DataTableHead>
            <tbody>
              {loading && rows.length === 0 ? (
                <tr><td colSpan={8}><DataTableEmpty>{t('ownerApprovals.loading')}</DataTableEmpty></td></tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <DataTableEmpty>
                      <div style={{ marginBottom: 8, fontSize: 16, fontWeight: 600, color: '#1F2937' }}>
                        {t('ownerApprovals.empty.title')}
                      </div>
                      <div style={{ fontSize: 13, color: '#4B5563' }}>
                        {t(brandMode ? 'ownerApprovals.empty.hintBrand' : 'ownerApprovals.empty.hint')}
                      </div>
                    </DataTableEmpty>
                  </td>
                </tr>
              ) : (
                rows.map(row => {
                  const isApproved = row.id in approved;
                  const shareDetail = approved[row.id];
                  // 승인 전에는 보내기 잠금 · 승인 직후엔 공유 상세를 받은 뒤 열린다
                  const shareDisabled = !isApproved || !shareDetail;
                  const shareTitle = !isApproved ? (t('ownerApprovals.sendAfterApprove') as string) : undefined;
                  return (
                  <React.Fragment key={row.id}>
                  <DataTableRow>
                    <DataTableCell data-label={t('ownerApprovals.table.poNumber') as string}>
                      {mergeCount(row) > 1 ? (
                        // 상자와 번호를 한 누름 자리로 — 폰 카드에서도 첫 줄에 온다
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minHeight: 40, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            style={{ width: 20, height: 20, accentColor: '#635BFF', flex: '0 0 auto' }}
                            aria-label={t('ownerApprovals.merge.pick', { po: row.po_number }) as string}
                            checked={mergeIds.includes(row.id)}
                            disabled={mergeBusy || (!!mergeKey && mergeKey !== row.merge_key)}
                            onChange={(e) => setMergeIds(prev => e.target.checked ? [...prev, row.id] : prev.filter(id => id !== row.id))}
                          />
                          <span style={{ fontWeight: 700, color: '#1F2937' }}>{row.po_number}</span>
                        </label>
                      ) : <span style={{ fontWeight: 700, color: '#1F2937' }}>{row.po_number}</span>}
                      {mergedId === row.id && !isApproved && (
                        <div style={{ fontSize: 12, color: '#047857', marginTop: 2 }}>{t('ownerApprovals.merge.done')}</div>
                      )}
                      {row.schedule_id && (
                        <span style={{ marginLeft: 6, fontSize: 10, padding: '2px 6px', background: '#EEF2FF', color: '#4338CA', borderRadius: 999, fontWeight: 700 }}>
                          ↻ {t('recurring.fromSchedule')}
                        </span>
                      )}
                      {scheduleReason(row) && (
                        <div style={{ fontSize: 12, color: '#92400E', marginTop: 2 }}>{scheduleReason(row)}</div>
                      )}
                    </DataTableCell>
                    <DataTableCell data-label={t(brandMode ? 'ownerApprovals.table.brand' : 'ownerApprovals.table.restaurant') as string}>
                      {(brandMode ? row.buyer_name : row.restaurant_name) || '-'}
                      {brandMode && row.created_by_name && (
                        <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>{row.created_by_name}</div>
                      )}
                    </DataTableCell>
                    <DataTableCell data-label={t('ownerApprovals.table.seller') as string}>
                      {row.seller_name || '-'}
                      {mergeCount(row) > 1 && (
                        <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>{t('ownerApprovals.merge.sameSupplier', { n: mergeCount(row) })}</div>
                      )}
                      {row.seller_order_windows && (
                        <div style={{ marginTop: 4 }}>
                          <OrderCutoffBadge windows={row.seller_order_windows} nowMs={nowMs} storeTimeZone={storeTimeZone} />
                        </div>
                      )}
                    </DataTableCell>
                    <DataTableCell data-label={t('ownerApprovals.table.items') as string} align="center">
                      {itemCount(row)}
                    </DataTableCell>
                    <DataTableCell data-label={t('ownerApprovals.table.total') as string} align="right">
                      {formatMoney(row.total_amount, row.currency)}
                      {row.direct_claim_method ? (
                        <div style={{ marginTop: 4 }}>
                          {/* 칩은 inline — 칸 정렬을 따른다(표 = 오른쪽 · 폰 카드 = 왼쪽) */}
                          <div style={{ lineHeight: '28px', whiteSpace: 'normal' }}>
                            <DataTableStatus variant="info">{t('claim.chip', { method: methodLabel(row.direct_claim_method) })}</DataTableStatus>{' '}
                            {/* 신고 = 이미 사 와서 손에 있음. 재고 기록은 승인 순간(설계 §0) */}
                            {row.direct_claim_kind === 'prepaid'
                              ? <DataTableStatus variant="default">{t('ownerApprovals.notReceivedYet', 'Not received yet')}</DataTableStatus>
                              : <DataTableStatus variant="info">{t('ownerApprovals.goodsInHand', 'Goods in hand')}</DataTableStatus>}
                          </div>
                          <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                            {t('claim.byLine', { name: row.direct_claim_by_name || '-', date: when(row.direct_claim_at) })}
                          </div>
                          {row.direct_claim_note && (
                            <div title={row.direct_claim_note} style={{ fontSize: 12, color: '#6B7280', marginTop: 2, maxWidth: 220, marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {row.direct_claim_note}
                            </div>
                          )}
                        </div>
                      ) : (
                        // 결제·입고 두 가지를 늘 같이 보인다 (2026-12-01 Irene «결제를 하고 물건도 받은 건지 아닌지 알아야 해»)
                        // — 신고가 없는 발주는 «안 함» 이 사실이다(직원이 결제·입고를 아직 적지 않음).
                        <div style={{ marginTop: 4 }}>
                          {/* 칩은 inline — 칸 정렬을 따른다(표 = 오른쪽 · 폰 카드 = 왼쪽) */}
                          <div style={{ lineHeight: '28px', whiteSpace: 'normal' }}>
                            {row.payment_status === 'paid'
                              ? <DataTableStatus variant="info">{t('ownerApprovals.paidChip', { method: methodLabel(row.payment_method) })}</DataTableStatus>
                              : <DataTableStatus variant="default">{t('ownerApprovals.notPaidChip', 'Not paid')}</DataTableStatus>}
                            {' '}
                            {row.received_at
                              ? <DataTableStatus variant="info">{t('ownerApprovals.receivedChip', 'Received')}</DataTableStatus>
                              : <DataTableStatus variant="default">{t('ownerApprovals.notReceivedChip', 'Not received')}</DataTableStatus>}
                          </div>
                          {row.payment_status === 'paid' && (row.paid_by_name || row.paid_at) && (
                            <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                              {t('claim.byLine', { name: row.paid_by_name || '-', date: when(row.paid_at) })}
                            </div>
                          )}
                        </div>
                      )}
                      {row.receipt_url && (
                        <div style={{ marginTop: 2 }}>
                          <a href={row.receipt_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: '#635BFF' }}>
                            {t('ownerApprovals.receipt')}
                          </a>
                        </div>
                      )}
                    </DataTableCell>
                    <DataTableCell data-label={t('list.table.status') as string} align="center">
                      {isApproved
                        ? <DataTableStatus variant="success">{t('ownerApprovals.approvedBadge')}</DataTableStatus>
                        : editedByBuyer(row)
                          // 매장이 보낸 뒤 고쳐 다시 승인 대기 — 무엇이 바뀌었는지는 Details(상세) 상단 박스가 보여 준다(2026-10-15 buyer-po-edit §5-2)
                          ? <DataTableStatus variant="warning">{t('ownerApprovals.editedBadge', 'Edited · awaiting re-approval')}</DataTableStatus>
                          : <DataTableStatus variant="warning">{t('status.pending_approval')}</DataTableStatus>}
                    </DataTableCell>
                    <DataTableCell data-label={t('ownerApprovals.table.createdAt') as string}>
                      {formatDate(row.created_at) || '-'}
                    </DataTableCell>
                    <DataTableCell data-label="" align="right" mobileFullWidth>
                      {/* 순서 고정: 상세 · PDF · WhatsApp · 카톡/다른 앱 · Email · 승인 · 반려 — RA 발주 화면과 같은 공용 버튼.
                          가입(앱 사용) 업체도 보인다 — 앱으로 자동 전달되지만 급할 땐 오너가 직접 알릴 수 있게(2026-12-05 Irene).
                          손으로 여는 공유 창일 뿐 자동 발송 아님. */}
                      <DataTableActions>
                        <ThemedButton size="small" variant="outline" onClick={() => openDetail(row)}>
                          {t('ownerApprovals.details')}
                        </ThemedButton>
                        <ThemedButton size="small" variant="outline" disabled={pdfBusy} onClick={() => openPdfPreview(row)}>
                          {t('ownerApprovals.pdf')}
                        </ThemedButton>
                        {!(isApproved && row.direct_claim_method) && (
                          <>
                            <ThemedButton
                              size="small"
                              variant="outline"
                              disabled={shareDisabled}
                              title={shareTitle}
                              onClick={() => { if (shareDetail) sharePoViaWhatsApp(shareDetail, formatQuantity); }}
                            >
                              {t('ownerApprovals.whatsapp')}
                            </ThemedButton>
                            <ThemedButton
                              size="small"
                              variant="outline"
                              disabled={shareDisabled}
                              title={shareTitle}
                              onClick={() => shareApps(row)}
                            >
                              {t('share.apps')}
                            </ThemedButton>
                            <ThemedButton
                              size="small"
                              variant="outline"
                              disabled={shareDisabled}
                              title={shareTitle}
                              onClick={() => shareEmail(row)}
                            >
                              {t('ownerApprovals.email')}
                            </ThemedButton>
                          </>
                        )}
                        {!isApproved && (
                          <>
                            <ThemedButton
                              size="small"
                              variant="primary"
                              disabled={busyId === row.id}
                              onClick={() => openApprove(row)}
                            >
                              {t('ownerApprovals.approve')}
                            </ThemedButton>
                            <ThemedButton
                              size="small"
                              variant="outline"
                              disabled={busyId === row.id}
                              onClick={() => openReject(row)}
                            >
                              {t('ownerApprovals.reject')}
                            </ThemedButton>
                          </>
                        )}
                        {isApproved && paidNow[row.id] && (
                          <ThemedButton
                            size="small"
                            variant="outline"
                            disabled={busyId === row.id}
                            onClick={() => setUndoTarget(row)}
                          >
                            {t('ownerApprovals.pay.undo')}
                          </ThemedButton>
                        )}
                      </DataTableActions>
                    </DataTableCell>
                  </DataTableRow>
                  {/* «방금 승인 — 보내기» 띠: 같은 자리에 남아 무엇을 해야 하는지 알려 준다(화면 상태만) */}
                  {isApproved && (
                    <tr>
                      <td colSpan={8} style={{ padding: '8px 16px', background: '#ECFDF5', borderBottom: '1px solid #A7F3D0', fontSize: 13, color: '#065F46' }}>
                        {(paidNow[row.id] || row.direct_claim_kind === 'prepaid') && <>{t('ownerApprovals.pay.done')}{' '}</>}
                        {row.direct_claim_method
                          ? t('ownerApprovals.justApprovedClaim')
                          : row.is_external ? t('ownerApprovals.justApprovedExternal') : t('ownerApprovals.justApprovedSystem')}
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                  );
                })
              )}
            </tbody>
          </DataTable>
        </DataTableContainer>
      </Content>

      {/* 승인 확인 — «다음부터 이 공급업체는 묻지 않기» 체크(§G-7-6 ①) */}
      <Modal
        isOpen={!!approveTarget}
        onClose={closeApprove}
        title={t('ownerApprovals.approveTitle') as string}
        maxWidth="460px"
        footer={
          <>
            <Button variant="secondary" onClick={closeApprove}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={doApprove}>
              {payNow && canPayOnApprove(approveTarget) ? t('ownerApprovals.pay.approveAndPay') : t('ownerApprovals.approve')}
            </Button>
          </>
        }
      >
        <div style={{ fontSize: 14, color: '#374151', lineHeight: 1.5 }}>
          {(approveTarget?.direct_claim_method
            ? t(approveTarget.direct_claim_kind === 'prepaid' ? 'ownerApprovals.approveConfirmPrepaid' : 'ownerApprovals.approveConfirmClaim', {
              po: approveTarget.po_number || '',
              method: methodLabel(approveTarget.direct_claim_method),
              name: approveTarget.direct_claim_by_name || '-'
            })
            : approveTarget?.is_external
            ? t('ownerApprovals.approveConfirmExternal', { po: approveTarget?.po_number || '' })
            : t('ownerApprovals.approveConfirm', { po: approveTarget?.po_number || '' })) as string}
        </div>
        {/* 예외 규칙은 매장 전용 — 브랜드 발주에는 없다 */}
        {approveTarget && approveTarget.entity_type !== 'brand' && !brandMode && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 16, fontSize: 13, color: '#4B5563', cursor: 'pointer' }}>
            <input type="checkbox" checked={skipSellerNext} onChange={(e) => setSkipSellerNext(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              {t('approvalRules.skipSellerNext', { seller: approveTarget.seller_name || '', defaultValue: "Don't ask again for purchase orders to {{seller}}" }) as string}
            </span>
          </label>
        )}
        {/* 승인하면서 바로 결제 (2026-12-19 Fable 설계 po-approve-and-pay §2-1) — 신고 발주는 지금 문구 그대로(칸 없음) */}
        {approveTarget && !approveTarget.direct_claim_method && approveTarget.payment_status !== 'paid' && (
          approveTarget.settlement_mode === 'monthly_soa' || approveTarget.settlement_mode === 'internal' ? (
            <div style={{ marginTop: 16, fontSize: 13, color: '#6B7280' }}>
              {approveTarget.settlement_mode === 'monthly_soa' ? t('ownerApprovals.pay.monthly') : t('ownerApprovals.pay.internal')}
            </div>
          ) : canPayOnApprove(approveTarget) ? (
            <div style={{ marginTop: 16, borderTop: '1px solid #E5E7EB', paddingTop: 14 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#0A2540', fontWeight: 600, cursor: 'pointer' }}>
                <input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} />
                <span>{t('ownerApprovals.pay.toggle')}</span>
              </label>
              {payNow && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 13, color: '#374151', marginBottom: 12 }}>
                    {t('ownerApprovals.pay.amount', { amount: formatMoney(approveTarget.payable_amount ?? approveTarget.total_amount, approveTarget.currency) }) as string}
                  </div>
                  <FormGroup>
                    <FormLabel>{t('pay.method.label')}</FormLabel>
                    <FormSelect value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                      {PAY_METHODS.map(m => <option key={m.value} value={m.value}>{t(m.labelKey, m.fallback) as string}</option>)}
                    </FormSelect>
                  </FormGroup>
                  <FormGroup>
                    <FormLabel>{t('ownerApprovals.pay.date')}</FormLabel>
                    <FormInput type="date" value={payDate} max={payToday()} onChange={(e) => setPayDate(e.target.value)} />
                  </FormGroup>
                  <FormGroup>
                    <FormLabel>{t('pay.reason')}</FormLabel>
                    <FormInput type="text" value={payNote} maxLength={255} placeholder={t('pay.reasonPlaceholder') as string}
                      onChange={(e) => setPayNote(e.target.value)} />
                  </FormGroup>
                  {payMethod === 'cash' && (
                    <div style={{ fontSize: 12.5, color: '#334155' }}>
                      {t('pay.effects.drawer', { amount: Number(approveTarget.payable_amount ?? approveTarget.total_amount ?? 0).toFixed(2) }) as string}
                    </div>
                  )}
                  {payMethod === 'personal' && (
                    <div style={{ fontSize: 12.5, color: '#334155' }}>{t('pay.effects.personalNoDrawer') as string}</div>
                  )}
                </div>
              )}
            </div>
          ) : null
        )}
      </Modal>

      {/* 승인·결제 되돌리기 확인 (§2-2) */}
      <ConfirmModal
        isOpen={!!undoTarget}
        title={t('ownerApprovals.pay.undo') as string}
        message={t('ownerApprovals.pay.undoConfirm', { po: undoTarget?.po_number || '' }) as string}
        onConfirm={doUndoPaid}
        onCancel={() => setUndoTarget(null)}
        confirmText={t('ownerApprovals.pay.undo') as string}
        cancelText={t('common.cancel') as string}
        type="warning"
      />

      {/* 반려 사유 입력 */}
      {rejectTarget && (
        <ModalOverlay onClick={closeReject}>
          <ModalContent onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <ModalHeader>
              <ModalTitle>{t('ownerApprovals.rejectTitle')}</ModalTitle>
              <CloseButton onClick={closeReject}>&times;</CloseButton>
            </ModalHeader>
            <ModalBody>
              {rejectError && (
                <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '10px 12px', marginBottom: 12, color: '#991B1B', fontSize: 13 }}>{rejectError}</div>
              )}
              <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 12 }}>
                {rejectTarget.po_number} · {rejectTarget.buyer_name || rejectTarget.restaurant_name || ''}
              </div>
              <div role="radiogroup" aria-label={t('ownerApprovals.rejectTitle') as string} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                {[false, true].map(remove => (
                  <label key={String(remove)} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                    border: `1px solid ${rejectRemove === remove ? '#635BFF' : '#C7CED6'}`
                  }}>
                    <input type="radio" name="reject-mode" checked={rejectRemove === remove} onChange={() => { setRejectRemove(remove); setRejectError(null); }}
                      style={{ marginTop: 3, accentColor: '#635BFF' }} />
                    <span>
                      <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: '#1F2937' }}>
                        {t(remove ? 'ownerApprovals.rejectModeRemove' : approverKey('ownerApprovals.rejectModeBack', rejectTarget.entity_type))}
                      </span>
                      <span style={{ display: 'block', fontSize: 12.5, color: '#6B7280', marginTop: 2 }}>
                        {t(approverKey(remove ? 'ownerApprovals.rejectModeRemoveHint' : 'ownerApprovals.rejectModeBackHint', rejectTarget.entity_type))}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <FormGroup>
                <FormLabel>{t('ownerApprovals.rejectReasonLabel')} *</FormLabel>
                <ReasonTextarea
                  value={rejectReason}
                  autoFocus
                  placeholder={t(approverKey('ownerApprovals.rejectReasonPlaceholder', rejectTarget.entity_type)) as string}
                  onChange={(e) => setRejectReason(e.target.value)}
                />
              </FormGroup>
            </ModalBody>
            <ModalFooter>
              <ThemedButton variant="outline" onClick={closeReject}>
                {t('common.cancel')}
              </ThemedButton>
              <ThemedButton
                variant={rejectRemove ? 'danger' : 'primary'}
                disabled={!rejectReason.trim() || busyId === rejectTarget.id}
                onClick={doReject}
              >
                {t(rejectRemove ? 'ownerApprovals.rejectModeRemove' : 'ownerApprovals.sendBack')}
              </ThemedButton>
            </ModalFooter>
          </ModalContent>
        </ModalOverlay>
      )}

      <MergePendingModal rows={mergeRows} isOpen={mergeOpen && mergeRows.length > 1} busy={mergeBusy} onConfirm={doMerge} onClose={() => setMergeOpen(false)} />

      {/* 발주서 미리보기 — 승인 전 검토용으로도 연다 */}
      <Modal
        isOpen={!!pdfPreview}
        onClose={() => setPdfPreview(null)}
        title={`${t('staging.pdfPreview')} · ${pdfPreview?.row.po_number || ''}`}
        maxWidth="900px"
        footer={
          <PdfActions>
            <Button variant="primary" onClick={downloadPdfFile} disabled={pdfBusy}>
              {t('staging.pdfDownload')}
            </Button>
            <Button variant="secondary" onClick={printPdfPreview} disabled={pdfBusy}>
              {t('staging.pdfPrint')}
            </Button>
          </PdfActions>
        }
      >
        <PdfFrame
          ref={pdfFrameRef}
          title={pdfPreview?.row.po_number || 'purchase-order'}
          srcDoc={pdfPreview?.html || ''}
        />
      </Modal>

      <AlertDialog
        isOpen={!!alert}
        onClose={() => setAlert(null)}
        title={alert?.title || ''}
        message={alert?.message || ''}
      />
    </Container>
  );
};

export default OwnerPoApprovalsPage;
