import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Container, Header, Title, Content,
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell,
  DataTableHeaderCell, DataTableEmpty, DataTableStatus,
  Modal as CommonModal, ModalButton,
  FormGroup, FormLabel, FormTextArea, FormInput
} from '../../components/UI';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import ReceivePayModal, { ReceivePayMode } from '../../components/PurchaseOrders/ReceivePayModal';
import EditPoItemsModal from '../../components/PurchaseOrders/EditPoItemsModal';
import ConfirmModal from '../../components/ConfirmModal';
import DateField from '../../components/Common/DateField';
import { getAuthToken } from '../../utils/auth';
import { formatQuantity, qtyStepForUnit, lineQtyText, inactiveSellerProductText, brandStockShortText } from '../../utils/unitConversion';
import { sharePoViaWhatsApp, sharePoViaEmail, isRealSupplierSku, poItemName, poShareText } from '../../utils/poShare';
import { shareTextViaApps, AppShareResult } from '../../utils/appShare';
import { returnShareText, shareReturnViaWhatsApp, shareReturnViaEmail, printReturnSheet } from '../../utils/returnShare';
import { formatDate, formatDateTime } from '../../utils/timezone';
import DeliveryTimeline from '../../components/Inventory/DeliveryTimeline';
import { renderIframeToPdf } from '../../utils/invoicePdf';
import { useAuth } from '../../contexts/AuthContext';
import { isOwnerRole, withOwnerPoScope } from '../../utils/ownerPoScope';
import RecurringOrderModal from '../../components/PurchaseOrders/RecurringOrderModal';
import AlertDialog from '../../components/Common/AlertDialog';
import ConfirmDialog from '../../components/Common/ConfirmDialog';
import PoFileManageModal from '../../components/PurchaseOrders/PoFileManageModal';
import BuyerRefundCard from './BuyerRefundCard';
import { getCurrencySymbol } from '../../utils/currency';
import { reconcileGap, formatGap, gapColor } from '../../utils/reconcileGap';
import OrderOnlineLink from '../../components/Common/OrderOnlineLink';

// Icon-only buttons (matches PurchaseOrdersPage pattern)
const HeaderIconBtn = styled.button`
  /* 옆에 서는 ThemedButton(기본 padding 12px 20px + font-size 14px)과 높이·모서리를 맞춘다.
     모바일에서 아이콘 버튼만 낮아 줄이 들쭉날쭉해 보이던 것을 없앤다. */
  width: 42px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #C7CED6;
  background: white;
  color: #475569;
  border-radius: 8px;
  cursor: pointer;
  padding: 0;
  transition: all 0.15s;
  &:hover { background: #F1F4F8; border-color: #635BFF; color: #635BFF; }
  svg { width: 18px; height: 18px; }
`;

// Embedded mode 컴팩트 타이틀 (panel body 최상단)
const EmbeddedTitle = styled.div`
  padding: 18px 140px 14px 24px;  /* right reserves space for floating top-right icons */
  border-bottom: 1px solid #C7CED6;
  background: white;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  box-sizing: border-box;

  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    color: #0A2540;
    white-space: nowrap;
  }
`;

// Embedded mode 하단 액션 footer (Modal 패턴 — sticky bottom)
const EmbeddedFooter = styled.div`
  position: sticky;
  bottom: 0;
  left: 0;
  right: 0;
  background: white;
  border-top: 1px solid #C7CED6;
  padding: 16px 24px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
  z-index: 1;
`;

type POStatus = 'draft' | 'pending_approval' | 'submitted' | 'confirmed' | 'shipped' | 'in_transit' | 'delivered' | 'partial_received' | 'received' | 'cancelled' | 'closed' | 'delivery_failed';

// 백엔드 RECEIVABLE_STATUSES(routes/purchase-orders-workflow.js)와 같은 집합.
// 판매자가 배송 상태를 눌러주지 않아도 구매자가 입고할 수 있어야 한다.
// draft·pending_approval 은 제외 — 승인 우회 방지.
const RECEIVABLE_STATUSES: POStatus[] = ['submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received'];

// Sprint 7: discrepancy reasons
type DiscrepancyReason = null | 'short' | 'damaged' | 'wrong_item' | 'pending';

interface POItem {
  id: number;
  ingredient_id: number;
  /** 직원식(비용) 재료 줄 — 재료 분류 파생 (2026-10-07 Fable 판정 ⑪) */
  is_staff_meal?: boolean;
  ingredient_name: string;
  ingredient_unit?: string;
  seller_product_id?: number | null;
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  seller_product_order_url?: string | null;   // 온라인 주문 주소(외부 공급업체 · 2026-12-14)
  // 발주 줄 단위(포장단위, 공급업체 기준) + 주문 시점 용량 스냅샷 «10 kg/BOX» (2026-09-11)
  unit?: string | null;
  base_quantity?: number | string | null;
  base_unit?: string | null;
  quantity_ordered: number | string;
  quantity_received: number | string;
  // 판매자가 이 줄을 보낸 시각 (2026-10-08 품목별 발송 표시) — null = 아직 안 보냄
  shipped_at?: string | null;
  unit_price: number | string;
  line_total?: number | string;
}

interface PODetail {
  id: number;
  /** 직원식 / 일반 합계 — 줄 합(서버 계산, 2026-10-07 ⑪) */
  staff_meal_total?: number;
  regular_total?: number;
  po_number: string;
  auto_receive_at?: string | null;
  status: POStatus;
  seller_type: string;
  seller_id: number;
  seller_name?: string;
  contract_id?: number | null;
  expected_delivery_date?: string | null;
  actual_delivery_date?: string | null;
  delivery_address?: string | null;
  notes?: string | null;
  subtotal?: number | string;
  /** 배송비 (2026-09-17) — 총액 = 품목 합계 + 세금 + 배송비 */
  delivery_fee?: number | string;
  // zone · zone_reason — 배송 지역 (2026-10-07 Fable): 구매자 주소 주(州)로 고른 지역과 사유
  delivery_fee_basis?: { rule?: string; free_above?: number | null; fee?: number | null; zone?: { id: string; name: string; fee: number | null } | null; zone_reason?: string | null } | null;
  tax_amount?: number | string;
  total_amount?: number | string;
  currency?: string;
  created_at?: string | null;
  submitted_at?: string | null;
  confirmed_at?: string | null;
  shipped_at?: string | null;
  received_at?: string | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  rejected_reason?: string | null;
  rejected_at?: string | null;
  approval_required?: boolean;
  /** 매장 품목 수정 가능 여부 — 서버 utils/poAmend.buyerAmendBlock 판정(2026-10-15 buyer-po-edit). 상태 목록을 화면에 두지 않는다. */
  /** 앱을 안 쓰는 외부 공급업체 — 상세 API(utils/sellerNames.isExternalSeller) */
  is_external?: boolean;
  /** 오너 승인취소 가능 — 서버 revoke-approval 라우트와 같은 판정(utils/poOwnerApproval.canRevokeApproval) */
  approval_revocable?: boolean;
  can_amend?: boolean;
  amend_blocked?: string | null;
  tracking_number?: string | null;
  items: POItem[];
}

// Sprint 7: split — 한 line이 여러 운명으로 나뉠 수 있음
interface ReceiveSplit {
  uid: string;                // local-only id for React key
  quantity: number;
  reason: DiscrepancyReason;
  batch_no: string;
  expiry_date: string;
  unit_cost: number;
  discrepancy_note: string;
}

interface ReceiveLine {
  item_id: number;
  ingredient_name: string;
  seller_product_name?: string | null;
  ordered: number;
  alreadyReceived: number;
  remaining: number;
  unit?: string;
  defaultUnitCost: number;
  splits: ReceiveSplit[];
}

const Subtitle = styled.div`
  color: #4B5563;
  font-size: 14px;
  margin-top: 4px;
`;

const HeaderActions = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;

// 헤더 액션 줄. 공용 Header 가 ≤768px 에서 세로 배치로 바뀌므로,
// 그 안의 액션 묶음도 폭 100% 를 잡고 왼쪽 정렬로 흘러야 한다(오른쪽 정렬은 세로 배치에서 무의미).
const HeaderActionBar = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;

  @media (max-width: 768px) {
    width: 100%;
    justify-content: flex-start;
  }
`;

// 품목 표 모바일 밀도. 공용 DataTable 은 셀 min-width 140px 라 좁은 폰에서 한 줄에 하나씩만
// 들어가 품목 1건이 5줄(≈440px)이 됐다. 여기서만 폭 기준을 낮춰 수량·금액이 2열로 서게 한다.
// 품목명은 mobileFullWidth 로 한 줄 차지 → 품목 1건 = 이름 1줄 + 수량 1줄 + 금액 1줄.
const ItemsTableWrap = styled.div`
  @media (max-width: 768px) {
    td[data-label] {
      min-width: 104px;
      flex-basis: calc(50% - 5px);
    }
    td[data-label]:first-child {
      min-width: 100%;
      flex-basis: 100%;
    }
  }
`;

// 접이식 섹션 헤더 — Section 의 h3 와 같은 무게로 보이게 맞춘다.
const AccordionToggle = styled.button`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  text-align: left;
`;

const Section = styled.div`
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 16px;

  h3 {
    margin: 0 0 12px;
    font-size: 16px;
    color: #0A2540;
  }
`;

const Timeline = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
`;

const TimelineItem = styled.div<{ active?: boolean; done?: boolean; cancelled?: boolean }>`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  position: relative;
  padding-left: 4px;

  &::before {
    content: '';
    width: 12px;
    height: 12px;
    border-radius: 50%;
    margin-top: 4px;
    flex-shrink: 0;
    background: ${(p) => p.cancelled ? '#EF4444' : p.active ? '#635BFF' : p.done ? '#10B981' : '#C7CED6'};
    box-shadow: ${(p) => p.active ? '0 0 0 4px rgba(99, 91, 255, 0.15)' : 'none'};
  }
`;

const TimelineContent = styled.div`
  flex: 1;

  strong {
    color: #0A2540;
    font-size: 14px;
  }
  div.meta {
    color: #4B5563;
    font-size: 12px;
    margin-top: 2px;
  }
`;

const KvGrid = styled.div`
  display: grid;
  grid-template-columns: 160px 1fr;
  gap: 8px 16px;
  font-size: 14px;

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
`;

const KvKey = styled.div`
  color: #4B5563;
  font-size: 13px;
`;

const KvValue = styled.div`
  color: #0A2540;
  word-break: break-word;
`;

const ErrorBox = styled.div`
  padding: 10px 14px;
  background: #FEF2F2;
  border: 1px solid #FCA5A5;
  border-radius: 8px;
  color: #DC2626;
  font-size: 13px;
  margin-top: 12px;
`;

const ReceiveRow = styled.div`
  display: grid;
  grid-template-columns: 1.4fr 80px 80px 100px 110px 100px 110px;
  gap: 8px;
  padding: 10px 0;
  align-items: center;
  border-bottom: 1px solid #F1F4F8;
  font-size: 13px;

  &.header {
    font-size: 11px;
    font-weight: 600;
    color: #4B5563;
    text-transform: uppercase;
  }

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
    border-bottom: 1px dashed #C7CED6;
    padding: 12px 0;
  }
`;

// Sprint 7: Receive line container with splits
const ReceiveLineCard = styled.div`
  border: 1px solid #C7CED6;
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 12px;
  background: #FCFCFD;

  .line-head {
    display: flex; justify-content: space-between; align-items: baseline;
    margin-bottom: 12px;
    .name { font-weight: 600; color: #0A2540; font-size: 14px; }
    .stat { font-size: 12px; color: #4B5563; }
  }

  .splits-stack { display: flex; flex-direction: column; gap: 8px; }

  .add-split {
    margin-top: 10px;
    background: none;
    border: 1px dashed #635BFF;
    color: #635BFF;
    padding: 8px 14px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    transition: background 0.15s;
    &:hover { background: rgba(99,91,255,0.06); }
  }

  .summary {
    margin-top: 10px;
    font-size: 12px;
    color: #4B5563;
    .ok { color: #15803D; font-weight: 600; }
    .warn { color: #DC2626; font-weight: 600; }
  }
`;

const SplitRow = styled.div<{ $reason: DiscrepancyReason }>`
  display: grid;
  grid-template-columns: 200px 90px 1fr auto;
  gap: 8px;
  align-items: start;
  padding: 10px;
  border-radius: 10px;
  background: ${p => {
    if (p.$reason === 'damaged' || p.$reason === 'wrong_item') return '#FEF3F2';
    if (p.$reason === 'short' || p.$reason === 'pending') return '#FFFBEB';
    return '#F0EFFF';
  }};
  border: 1px solid ${p => {
    if (p.$reason === 'damaged' || p.$reason === 'wrong_item') return '#FECACA';
    if (p.$reason === 'short' || p.$reason === 'pending') return '#FDE68A';
    return '#E0DEFF';
  }};

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
  }
`;

const Segmented = styled.div`
  display: inline-flex;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  overflow: hidden;
  font-size: 12px;
  width: 200px;

  button {
    padding: 7px 8px;
    background: none;
    border: none;
    cursor: pointer;
    color: #4B5563;
    font-weight: 600;
    flex: 1;
    transition: all 0.15s;
    border-right: 1px solid #C7CED6;
    &:last-child { border-right: none; }
    &.active { background: #635BFF; color: white; }
    &:hover:not(.active) { background: #F1F4F8; }
  }
`;

const SmallInput = styled.input`
  width: 100%;
  padding: 7px 10px;
  border: 1px solid #6B7280;
  border-radius: 6px;
  font-size: 13px;
  &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
`;

const RemoveSplitBtn = styled.button`
  background: none; border: none; cursor: pointer;
  color: #6B7280; font-size: 18px; padding: 4px 8px;
  &:hover { color: #DC2626; }
`;

const AutoReturnHint = styled.div`
  margin-top: 6px;
  padding: 6px 10px;
  background: rgba(220, 38, 38, 0.08);
  color: #991B1B;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
`;

const TotalsBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 16px;
  background: #F1F4F8;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  max-width: 320px;
  margin-left: auto;
  margin-top: 12px;

  > div {
    display: flex;
    justify-content: space-between;
    color: #1F2937;
  }
  > div.total {
    border-top: 1px solid #C7CED6;
    padding-top: 8px;
    margin-top: 4px;
    font-weight: 700;
    color: #0A2540;
    font-size: 16px;
  }
`;

const StatusVariantMap: Record<POStatus, 'success' | 'warning' | 'error' | 'info'> = {
  draft: 'info',
  pending_approval: 'warning',
  closed: 'success',
  delivery_failed: 'error',
  in_transit: 'warning',
  submitted: 'warning',
  confirmed: 'warning',
  shipped: 'info',
  delivered: 'info',
  partial_received: 'warning',
  received: 'success',
  cancelled: 'error'
};

const STAGES: POStatus[] = ['draft', 'submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'received'];

interface PurchaseOrderDetailPageProps {
  embeddedId?: number;        // 패널 내부 렌더용 (없으면 URL 파라미터 사용)
  embedded?: boolean;         // true 면 Container/Header 스킵 — 패널이 자체 헤더 제공
  onClose?: () => void;       // 패널 모드에서 닫기/액션 후 콜백
}

const PurchaseOrderDetailPage: React.FC<PurchaseOrderDetailPageProps> = ({ embeddedId, embedded, onClose }) => {
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const navigate = useNavigate();
  const { id: routeId } = useParams<{ id: string }>();
  const id = embeddedId ?? Number(routeId);
  const { user } = useAuth();
  // 오너 = 보기 + 취소·보내기 (2026-09-24 Fable «오너=슈퍼바이저» §2-A, 2026-10-04 §5·§6) — 조회는 고른 소유 매장 범위로.
  const poRole = user?.role;
  const ownerView = isOwnerRole(poRole);
  // 올린 인보이스 «다시 올리기 · 삭제» 창 (2026-10-30)
  const [invoiceFileOpen, setInvoiceFileOpen] = useState(false);
  const invoiceListPath = (() => {
    // 로그인 정보의 매장 번호는 restaurantId(글자) 로 온다 — restaurant_id 만 보면 비어서 오너 경로로 튕겼다(2026-11-18 실제 테스트)
    if (user?.role === 'Restaurant Admin' || user?.role === 'Staff') {
      const rid = user?.restaurantId || user?.restaurant_id;
      return rid ? `/restaurant/${rid}/invoices` : '/pos/owner/invoices';
    }
    if (user?.role === 'Brand General' || user?.role === 'Brand Manager') return '/pos/brand/invoices';
    if (user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager') return '/pos/foodcourt/invoices';
    if (user?.role === 'Restaurant Owner') return '/pos/owner/invoices';
    return '/pos/admin/invoices';
  })();

  const [detail, setDetail] = useState<PODetail | null>(null);
  // 판매자가 한 줄이라도 보낸 주문에만 품목 «보냄» 칸을 띄운다 (2026-10-08 품목별 발송 표시)
  const showShippedCol = !!detail?.items?.some(it => !!it.shipped_at);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [trackingOpen, setTrackingOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveLines, setReceiveLines] = useState<ReceiveLine[]>([]);
  const [receiveError, setReceiveError] = useState<string | null>(null);
  const [receiveSubmitting, setReceiveSubmitting] = useState(false);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [editItemsOpen, setEditItemsOpen] = useState(false);
  // 결제 모달 (P4-5) — 되돌리기 어려운 3효과 확인창은 공용 부품이 맡는다(staging 과 같은 부품).
  const [payModal, setPayModal] = useState<{ mode: ReceivePayMode } | null>(null);
  const [payNotice, setPayNotice] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  const [shippedOpen, setShippedOpen] = useState(false);
  const [trackingNo, setTrackingNo] = useState('');
  const [alertDlg, setAlertDlg] = useState<{ title: string; message: string } | null>(null);
  // 오너 승인취소 확인창 (2026-10-22 Fable 설계 owner-po-approval-revoke)
  const [revokeOpen, setRevokeOpen] = useState(false);
  // 정기 발주(Standing order) 만들기 창 — 2026-10-22 recurring-po §8-1
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [shippedError, setShippedError] = useState<string | null>(null);
  const [shippedSubmitting, setShippedSubmitting] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  // Sprint 6: Returns
  const [showReturnsModal, setShowReturnsModal] = useState(false);
  const [returnLines, setReturnLines] = useState<Array<{ purchase_order_item_id: number; quantity: string; reason: string }>>([]);
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [existingReturns, setExistingReturns] = useState<any[]>([]);
  // 반품 신청 철회 확인 (2026-11-23) · 환불 카드 다시 읽기 신호
  const [withdrawRet, setWithdrawRet] = useState<any | null>(null);
  const [refundReload, setRefundReload] = useState(0);

  /**
   * 외부(솔루션 미가입) 공급업체 발주인가 — 반품을 밖으로 보내야 하는 경우다 (2026-09-08).
   * `is_external` 은 목록·상세 API 가 판매자 종류로 이미 판정해 내려준다(utils/sellerNames 계열).
   */
  const isExternalSupplier = !!(detail as any)?.is_external && (detail as any)?.seller_type === 'supplier';

  /** 반품서를 왓츠앱·메일·PDF 로 보내고, 보냈다는 사실을 서버에 남긴다. */
  /** 카톡·다른 앱 결과 안내 — PC 는 복사했다고 알려 준다(utils/appShare). */
  const showAppShareResult = useCallback((r: AppShareResult) => {
    if (r === 'copied') setAlertDlg({ title: t('share.copiedTitle', 'Copied') as string, message: t('share.copied', 'The message is copied. Open KakaoTalk (or another chat app), pick the chat and paste it.') as string });
    else if (r === 'failed') setAlertDlg({ title: t('share.apps', 'KakaoTalk / other apps') as string, message: t('share.failed', 'Could not share or copy on this device. Please use PDF or Email.') as string });
  }, [t]);

  const sendReturnTo = useCallback(async (ret: any, channel: 'whatsapp' | 'email' | 'pdf' | 'share') => {
    const item = (detail?.items || []).find((it: any) => it.id === ret.purchase_order_item_id);
    const payload = {
      po_number: detail?.po_number || `#${id}`,
      currency: (detail as any)?.currency || 'MYR',
      seller: (detail as any)?.seller || null,
      buyer_name: (detail as any)?.buyer_name || null,   // 메시지 맨 위 매장 이름(utils/poShare buyerHeadLine)
      lines: [{
        name: (item as any)?.seller_product_name || (item as any)?.description || (item as any)?.ingredient_name || 'Item',
        quantity: ret.quantity, unit: ret.unit, unit_price: ret.unit_price ?? (item as any)?.unit_price, reason: ret.reason
      }]
    };
    // 카톡·다른 앱 — 공유하기 창은 «방금 누름» 이 있어야 열린다(앞에 다른 await 를 두지 말 것).
    if (channel === 'share') {
      const r = await shareTextViaApps(returnShareText(payload), payload.po_number);
      showAppShareResult(r);
      if (r === 'cancelled' || r === 'failed') return;
    } else if (channel === 'whatsapp') shareReturnViaWhatsApp(payload);
    else if (channel === 'pdf') printReturnSheet(payload);
    else if (!shareReturnViaEmail(payload)) {
      setReturnError(t('detail.returns.noSellerEmail', '공급업체 이메일이 등록돼 있지 않습니다') as string);
      return;
    }
    // 보냈다는 사실을 남긴다 — 안 남기면 화면에서 보냈는지 알 수 없다.
    try {
      const token = getAuthToken();
      await fetch(`/api/purchase-orders/${id}/returns/${ret.id}/mark-sent-external`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ channel })
      });
      await loadReturnsRef.current?.();
    } catch (_) { /* 기록 실패가 발송을 되돌리지는 않는다 */ }
  }, [detail, id, t, showAppShareResult]);

  /** 외부 공급업체 반품을 구매자가 닫는다 — 재고가 되돌아간다. */
  const closeReturn = useCallback(async (ret: any) => {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/purchase-orders/${id}/returns/${ret.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}'
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setReturnError(data?.message || (t('detail.returns.closeFailed', '반품을 닫지 못했습니다') as string));
        return;
      }
      await loadReturnsRef.current?.();
      fetchDetailRef.current?.();
      setRefundReload(x => x + 1);   // 결제된 외부 업체 주문 = 환불 카드가 생긴다 (2026-11-23)
    } catch (_) {
      setReturnError(t('detail.returns.networkError', 'Network error') as string);
    }
  }, [id, t]);

  /** 구매자 신청 철회 — requested 일 때만 · 재고·돈 변화 없음 (2026-11-23) */
  const withdrawReturn = useCallback(async (ret: any) => {
    try {
      const res = await fetch(`/api/purchase-orders/${id}/returns/${ret.id}/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: '{}'
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setReturnError(data?.message || (t('detail.returns.withdrawFailed', 'Could not withdraw the request') as string));
        return;
      }
      await loadReturnsRef.current?.();
      fetchDetailRef.current?.();
    } catch (_) {
      setReturnError(t('detail.returns.networkError', 'Network error') as string);
    }
  }, [id, t]);

  const loadReturnsRef = useRef<null | (() => Promise<void>)>(null);
  // 반품 뒤 상세(낼 금액·반품 가능 수량)를 다시 읽는다 — fetchDetail 이 아래에 선언돼 ref 로 부른다
  const fetchDetailRef = useRef<null | (() => Promise<void> | void)>(null);

  const loadReturns = useCallback(async () => {
    if (!Number.isFinite(id)) return;
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${id}/returns`, poRole), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok && data.success) setExistingReturns(Array.isArray(data.data) ? data.data : []);
    } catch (err) { /* ignore */ }
  }, [id, poRole]);

  // 위쪽 콜백들이 최신 loadReturns 를 부를 수 있게 ref 에 담는다(선언 순서와 무관하게).
  loadReturnsRef.current = loadReturns;

  useEffect(() => { loadReturns(); }, [loadReturns]);

  useEffect(() => {
    if (showReturnsModal && detail) {
      // Initialize lines from received items
      const lines = detail.items
        .filter(it => parseFloat(String(it.quantity_received)) > 0 && Number((it as any).returnable_qty ?? 1) > 0)
        .map(it => ({
          purchase_order_item_id: it.id,
          quantity: '',
          reason: ''
        }));
      setReturnLines(lines);
      setReturnError(null);
    }
  }, [showReturnsModal, detail]);

  const submitReturns = useCallback(async () => {
    if (!detail) return;
    const items = returnLines
      .filter(l => parseFloat(l.quantity) > 0)
      .map(l => ({
        purchase_order_item_id: l.purchase_order_item_id,
        quantity: parseFloat(l.quantity),
        reason: l.reason || undefined
      }));
    if (items.length === 0) {
      setReturnError(t('detail.returns.noItems', 'Enter at least one return quantity') as string);
      return;
    }
    setReturnSubmitting(true);
    setReturnError(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/purchase-orders/${detail.id}/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ items })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setReturnError(data?.message || (t('detail.returns.failed', 'Failed to submit return') as string));
        return;
      }
      setShowReturnsModal(false);
      loadReturns();
      fetchDetailRef.current?.();
    } catch (err) {
      setReturnError(t('detail.returns.networkError', 'Network error') as string);
    } finally {
      setReturnSubmitting(false);
    }
  }, [detail, returnLines, t, loadReturns]);

  const fetchDetail = useCallback(async () => {
    if (!Number.isFinite(id)) return;
    setLoading(true);
    setError(null);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${id}`, poRole), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data?.message || (t('detail.loadFailed') as string));
        setDetail(null);
        return;
      }
      setDetail(data.data || null);
    } catch (err) {
      console.error('Failed to fetch PO detail:', err);
      setError(t('detail.loadFailed') as string);
    } finally {
      setLoading(false);
    }
  }, [id, t, poRole]);
  fetchDetailRef.current = fetchDetail;

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  const formatMoney = (amount: number | string | null | undefined) => {
    if (amount == null) return '-';
    const n = Number(amount);
    if (!Number.isFinite(n)) return '-';
    return `${getCurrencySymbol(detail?.currency || 'MYR')} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const subtotal = useMemo(() => {
    if (!detail) return 0;
    if (detail.subtotal != null) return Number(detail.subtotal);
    return detail.items.reduce((sum, it) => sum + Number(it.quantity_ordered) * Number(it.unit_price), 0);
  }, [detail]);
  const tax = useMemo(() => detail?.tax_amount != null ? Number(detail.tax_amount) : 0, [detail]);
  // 배송비는 줄을 지우지 않는다 — 빈 줄이 «무료»로 읽히면 안 된다(2026-09-17 Fable 판정 ⑦).
  const deliveryFee = useMemo(() => detail?.delivery_fee != null ? Number(detail.delivery_fee) : 0, [detail]);
  const deliveryUnset = useMemo(
    () => !detail?.delivery_fee_basis || (detail as any)?.delivery_fee_basis?.rule === 'unset',
    [detail]
  );
  const total = useMemo(() => detail?.total_amount != null ? Number(detail.total_amount) : (subtotal + tax), [detail, subtotal, tax]);

  // Submit (draft → submitted)
  const handleSubmit = async () => {
    if (!detail || submitting) return;
    setSubmitting(true);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${detail.id}/submit`, poRole), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data?.code === 'SELLER_PRODUCT_INACTIVE'
          ? inactiveSellerProductText(data?.data?.lines, t)
          : data?.code === 'BRAND_STOCK_SHORT'
            ? brandStockShortText(data?.data?.lines, t)
            : (data?.message || (t('new.errors.submitFailed') as string)));
        return;
      }
      await fetchDetail();
    } catch (err) {
      console.error('Failed to submit PO:', err);
      setError(t('new.errors.submitFailed') as string);
    } finally {
      setSubmitting(false);
    }
  };

  // Mark Shipped
  const openShipped = () => {
    setShippedError(null);
    setTrackingNo('');
    setShippedOpen(true);
  };
  const handleMarkShipped = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || shippedSubmitting) return;
    setShippedError(null);
    setShippedSubmitting(true);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/purchase-orders/${detail.id}/mark-shipped`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ tracking_number: trackingNo.trim() || null })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setShippedError(data?.message || (t('markShipped.submitFailed') as string));
        return;
      }
      setShippedOpen(false);
      await fetchDetail();
    } catch (err) {
      console.error('Failed to mark shipped:', err);
      setShippedError(t('markShipped.submitFailed') as string);
    } finally {
      setShippedSubmitting(false);
    }
  };

  // Sprint 7: Receive — splits-based UI
  const newSplitId = () => `split-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const openReceive = () => {
    if (!detail) return;
    setReceiveError(null);
    setReceiveLines(detail.items.map(it => {
      const ordered = Number(it.quantity_ordered);
      const already = Number(it.quantity_received);
      const defaultUnitCost = Number(it.unit_price) || 0;
      return {
        item_id: it.id,
        ingredient_name: it.ingredient_name,
        seller_product_name: it.seller_product_name ?? null,
        ordered,
        alreadyReceived: already,
        remaining: Math.max(0, ordered - already),
        unit: it.ingredient_unit,
        defaultUnitCost,
        splits: [{
          uid: newSplitId(),
          quantity: 0,
          reason: null,
          batch_no: '',
          expiry_date: '',
          unit_cost: defaultUnitCost,
          discrepancy_note: ''
        }]
      };
    }));
    setReceiveOpen(true);
  };

  const updateSplit = (itemId: number, splitUid: string, patch: Partial<ReceiveSplit>) => {
    setReceiveLines(prev => prev.map(l =>
      l.item_id === itemId
        ? { ...l, splits: l.splits.map(s => s.uid === splitUid ? { ...s, ...patch } : s) }
        : l
    ));
  };

  const addSplit = (itemId: number, reason: DiscrepancyReason = 'damaged') => {
    setReceiveLines(prev => prev.map(l =>
      l.item_id === itemId
        ? {
          ...l,
          splits: [...l.splits, {
            uid: newSplitId(),
            quantity: 0,
            reason,
            batch_no: '',
            expiry_date: '',
            unit_cost: l.defaultUnitCost,
            discrepancy_note: ''
          }]
        }
        : l
    ));
  };

  const removeSplit = (itemId: number, splitUid: string) => {
    setReceiveLines(prev => prev.map(l =>
      l.item_id === itemId
        ? { ...l, splits: l.splits.filter(s => s.uid !== splitUid) }
        : l
    ));
  };

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || receiveSubmitting) return;
    setReceiveError(null);

    // Sprint 7: filter lines that have at least one non-zero split
    const itemsToSend = receiveLines
      .map(l => ({
        item_id: l.item_id,
        line: l,
        validSplits: l.splits.filter(s => Number(s.quantity) > 0)
      }))
      .filter(x => x.validSplits.length > 0);

    if (itemsToSend.length === 0) {
      setReceiveError(t('receive.noChanges') as string);
      return;
    }

    // Per-line validation: Σ split.quantity ≤ remaining
    for (const x of itemsToSend) {
      const total = x.validSplits.reduce((s, sp) => s + Number(sp.quantity), 0);
      if (total > x.line.remaining + 0.001) {
        setReceiveError(t('receive.exceedsRemaining') as string);
        return;
      }
    }

    setReceiveSubmitting(true);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/purchase-orders/${detail.id}/receive`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          items: itemsToSend.map(x => ({
            item_id: x.item_id,
            splits: x.validSplits.map(s => ({
              quantity: Number(s.quantity),
              reason: s.reason || null,
              unit_cost: s.reason === null ? Number(s.unit_cost) : undefined,
              batch_no: s.reason === null ? (s.batch_no.trim() || null) : undefined,
              expiry_date: s.reason === null ? (s.expiry_date || null) : undefined,
              discrepancy_note: s.reason !== null ? (s.discrepancy_note.trim() || null) : undefined
            }))
          }))
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setReceiveError(data?.message || (t('receive.submitFailed') as string));
        return;
      }
      setReceiveOpen(false);
      await fetchDetail();
    } catch (err) {
      console.error('Failed to receive PO:', err);
      setReceiveError(t('receive.submitFailed') as string);
    } finally {
      setReceiveSubmitting(false);
    }
  };

  // Cancel
  // 오너 승인취소 — 발주를 «승인 전» 으로 되돌린다. fetchAPI 는 실패 본문을 버리므로 직접 fetch.
  const handleRevokeApproval = async () => {
    if (!detail) return;
    setRevokeOpen(false);
    try {
      const res = await fetch(`/api/purchase-orders/${detail.id}/revoke-approval`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setAlertDlg({ title: t('ownerApprovals.revokeFailed') as string, message: data.message || (t('ownerApprovals.actionFailed') as string) });
        return;
      }
      setAlertDlg({ title: t('ownerApprovals.revokeTitle') as string, message: t('ownerApprovals.revoked') as string });
      await fetchDetail();
    } catch {
      setAlertDlg({ title: t('ownerApprovals.revokeFailed') as string, message: t('ownerApprovals.actionFailed') as string });
    }
  };

  const openCancel = () => {
    setCancelReason('');
    setCancelError(null);
    setCancelOpen(true);
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || cancelSubmitting) return;
    if (!cancelReason.trim()) {
      setCancelError(t('cancel.reasonRequired') as string);
      return;
    }
    setCancelError(null);
    setCancelSubmitting(true);
    try {
      const token = getAuthToken();
      // 오너는 소유 매장 전환으로 취소한다(서버 buyerScope 가 ownership 확인 — 2026-10-04 §6). 오너가 아니면 URL 그대로.
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${detail.id}/cancel`, poRole), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ reason: cancelReason.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setCancelError(data?.message || (t('cancel.submitFailed') as string));
        return;
      }
      setCancelOpen(false);
      await fetchDetail();
    } catch (err) {
      console.error('Failed to cancel PO:', err);
      setCancelError(t('cancel.submitFailed') as string);
    } finally {
      setCancelSubmitting(false);
    }
  };

  const renderTimeline = () => {
    if (!detail) return null;
    const status = detail.status;
    const stageIndex = STAGES.indexOf(status === 'partial_received' ? 'in_transit' : status);
    const isCancelled = status === 'cancelled';

    const stageMeta: Record<POStatus, string | null | undefined> = {
      draft: detail.created_at,
      submitted: detail.submitted_at,
      confirmed: detail.confirmed_at,
      shipped: detail.shipped_at,
      delivered: detail.shipped_at,
      partial_received: detail.shipped_at,
      received: detail.received_at,
      cancelled: detail.cancelled_at
    };
    // 단계마다 «누가» (2026-12-15 Irene «발주할 때도 스탭들 이름 표시되게») — 만든 사람은 발주에,
    // 그 밖의 단계는 기록(tracking_info.events)에서 그 단계의 마지막 사람 이름. 옛 기록·자동 처리는 이름이 없어 비워 둔다.
    const evs: any[] = Array.isArray((detail as any).tracking_info?.events) ? (detail as any).tracking_info.events : [];
    const whoAt = (st: string): string | null => {
      if (st === 'draft') return (detail as any).created_by_name || null;
      for (let i = evs.length - 1; i >= 0; i--) if (evs[i]?.status === st && evs[i]?.by_name) return evs[i].by_name;
      return null;
    };

    return (
      <Timeline>
        {STAGES.map((stage, idx) => {
          const active = !isCancelled && (stage === status || (stage === 'shipped' && status === 'partial_received') || (stage === 'delivered' && status === 'partial_received'));
          const done = !isCancelled && idx < stageIndex;
          return (
            <TimelineItem key={stage} active={active} done={done}>
              <TimelineContent>
                <strong>{t(`detail.timeline.${stage}`)}</strong>
                {stageMeta[stage] && (
                  <div className="meta">{formatDate(stageMeta[stage]!)}</div>
                )}
                {(done || active) && whoAt(stage) && (
                  <div className="meta">{t('detail.timeline.by', { defaultValue: 'by {{name}}', name: whoAt(stage) })}</div>
                )}
                {/* 배송 완료 뒤 안 누르면 서버가 자동 완료 — 시각은 서버 계산(2026-10-30 po-auto-complete) */}
                {stage === 'received' && status === 'delivered' && !!detail.auto_receive_at && (
                  <div className="meta">{t('list.badge.autoCompletes', { defaultValue: 'Confirm by {{date}} — completes automatically after', date: formatDateTime(detail.auto_receive_at) })}</div>
                )}
              </TimelineContent>
            </TimelineItem>
          );
        })}
        {isCancelled && (
          <TimelineItem cancelled>
            <TimelineContent>
              <strong>{t('detail.timeline.cancelled')}</strong>
              {detail.cancelled_at && <div className="meta">{formatDate(detail.cancelled_at)}</div>}
              {whoAt('cancelled') && <div className="meta">{t('detail.timeline.by', { defaultValue: 'by {{name}}', name: whoAt('cancelled') })}</div>}
              {detail.cancellation_reason && <div className="meta">{detail.cancellation_reason}</div>}
            </TimelineContent>
          </TimelineItem>
        )}
      </Timeline>
    );
  };

  const handlePrintOrder = async () => {
    if (!detail) return;
    const token = getAuthToken();
    const w = window.open('', '_blank');
    if (!w) return;
    try {
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${detail.id}/pdf`, poRole), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const html = await res.text();
      w.document.write(html);
      w.document.close();
    } catch { w.close(); }
  };

  const handleDownloadOrderPdf = async () => {
    if (!detail) return;
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${detail.id}/pdf`, poRole), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) { setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('detail.pdfLoadFailed', 'Failed to load order') as string }); return; }
      const html = (await res.text()).replace(/<script[\s\S]*?window\.print[\s\S]*?<\/script>/gi, '');
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;height:1123px;border:0;';
      document.body.appendChild(iframe);
      try {
        const doc = iframe.contentDocument!;
        doc.open(); doc.write(html); doc.close();
        await new Promise(r => setTimeout(r, 400));
        await renderIframeToPdf(iframe, `${detail.po_number || 'order'}.pdf`);
      } finally {
        iframe.remove();
      }
    } catch (e) {
      console.error('download order pdf failed:', e);
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('detail.pdfDownloadFailed', 'Failed to download') as string });
    }
  };

  const renderActions = () => {
    if (!detail) return null;
    const s = detail.status;
    const paid = (detail as any).payment_status === 'paid';
    /* 외부공급업체는 시스템이 자동 발송하지 않는다 → 승인/제출 이후 여기서 사람이 보낸다.
       승인 필요 매장에서는 Staging 의 발송 버튼이 잠겨 있으므로 이 경로가 유일한 발송 수단이다.
       오너(승인자)에게도 같은 버튼을 보인다 — 승인한 사람이 바로 보낼 수 있게(2026-10-04 Fable §5-1 ③). */
    const externalShare = detail.is_external && ['submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received'].includes(s) && (
      <>
        <ThemedButton variant="outline" onClick={() => sharePoViaWhatsApp(detail as any, formatQuantity)}>
          {t('detail.actions.whatsapp', 'WhatsApp')}
        </ThemedButton>
        <ThemedButton
          variant="outline"
          onClick={async () => showAppShareResult(await shareTextViaApps(poShareText(detail as any, formatQuantity), detail.po_number || undefined))}
        >
          {t('share.apps', 'KakaoTalk / other apps')}
        </ThemedButton>
        <ThemedButton
          variant="outline"
          onClick={() => {
            const sent = sharePoViaEmail(detail as any, formatQuantity);
            if (!sent) {
              setAlertDlg({
                title: t('detail.noEmailTitle', 'No Email') as string,
                message: t('detail.noEmail', 'No email address is registered for this seller.') as string
              });
            }
          }}
        >
          {t('detail.actions.email', 'Email')}
        </ThemedButton>
      </>
    );
    return (
      <HeaderActions>
        {!ownerView && (<>
        {/* 결제 (P4-5) — 받으면서 내는 것이 주 경로다. 이미 냈으면 되돌리기만 남긴다.
            "수령만"은 기존 [receive] 버튼이 그대로 맡는다(부분수령·차이 처리가 붙어 있다). */}
        {RECEIVABLE_STATUSES.includes(s) && !paid && (
          <ThemedButton variant="primary" onClick={() => setPayModal({ mode: 'receive_and_pay' })}>
            {t('detail.actions.receiveAndPay', 'Receive + pay')}
          </ThemedButton>
        )}
        {!paid && s !== 'draft' && s !== 'cancelled' && s !== 'pending_approval' && (
          <ThemedButton variant="secondary" onClick={() => setPayModal({ mode: 'pay' })}>
            {t('detail.actions.pay', 'Record payment')}
          </ThemedButton>
        )}
        {paid && (
          <ThemedButton variant="danger-outline" onClick={() => setPayModal({ mode: 'refund' })}>
            {t('detail.actions.refund', 'Reverse payment')}
          </ThemedButton>
        )}
        {s === 'draft' && (
          <>
            <ThemedButton
              variant="primary"
              onClick={handleSubmit}
              disabled={submitting}
            >
              {submitting ? t('common.submitting') : t('detail.actions.submit')}
            </ThemedButton>
            <ThemedButton variant="danger-outline" onClick={openCancel}>
              {t('detail.actions.cancel')}
            </ThemedButton>
          </>
        )}
        {s === 'confirmed' && (
          <>
            <ThemedButton variant="primary" onClick={openShipped}>
              {t('detail.actions.markShipped')}
            </ThemedButton>
            <ThemedButton variant="danger-outline" onClick={openCancel}>
              {t('detail.actions.cancel')}
            </ThemedButton>
          </>
        )}
        {RECEIVABLE_STATUSES.includes(s) && (
          <ThemedButton variant="primary" onClick={openReceive}>
            {t('detail.actions.receive')}
          </ThemedButton>
        )}
        {detail.can_amend === true && (
          <ThemedButton variant="outline" onClick={() => setEditItemsOpen(true)}>
            {t('detail.actions.editItems', 'Edit items')}
          </ThemedButton>
        )}
        {(s === 'submitted') && (
          <ThemedButton variant="danger-outline" onClick={openCancel}>
            {t('detail.actions.cancel')}
          </ThemedButton>
        )}
        {/* 오너 승인 대기 — 작성자가 철회할 수 있다(오너 반려를 기다리며 묶이지 않게) */}
        {s === 'pending_approval' && (
          <ThemedButton variant="danger-outline" onClick={openCancel}>
            {t('detail.actions.cancel')}
          </ThemedButton>
        )}
        {externalShare}
        {/* 반품 — 노출·가능 여부는 서버 판정(utils/poAmend.returnMoneyBlock) 그대로. 결제된 주문은 이유를 띄운 채 비활성 (2026-11-17) */}
        {(detail as any).return_blocked?.code !== 'BAD_STATUS' && (detail as any).can_return !== undefined && (
          <ThemedButton
            variant="outline"
            disabled={!(detail as any).can_return}
            onClick={() => setShowReturnsModal(true)}
            title={((detail as any).return_blocked ? t(`detail.returns.blocked.${(detail as any).return_blocked.code}`, (detail as any).return_blocked.message) : t('detail.actions.returns', 'Request Return')) as string}
          >
            {t('detail.actions.returns', 'Request Return')}
          </ThemedButton>
        )}
        </>)}
        {/* 오너 — 초안 제출 + 보내기(외부 공급업체) + 취소. 수령·결제·대조는 매장 몫이라 계속 숨긴다(2026-10-04 Fable ①·§5·§6).
            오너가 제출하면 승인 생략(서버 applySubmitGate). «삭제» 가 아니라 취소다: 행은 cancelled 로 남는다. 조건은 서버 cancel 과 같다(초안·발주됨·승인 대기). */}
        {ownerView && (<>
          {s === 'draft' && (
            <ThemedButton variant="primary" onClick={handleSubmit} disabled={submitting}>
              {submitting ? t('common.submitting') : t('detail.actions.submit')}
            </ThemedButton>
          )}
          {externalShare}
          {detail.can_amend === true && (
            <ThemedButton variant="outline" onClick={() => setEditItemsOpen(true)}>
              {t('detail.actions.editItems', 'Edit items')}
            </ThemedButton>
          )}
          {detail.approval_revocable === true && (
            <ThemedButton variant="danger-outline" onClick={() => setRevokeOpen(true)}>
              {t('ownerApprovals.revoke')}
            </ThemedButton>
          )}
          {['draft', 'submitted', 'pending_approval'].includes(s) && (
            <ThemedButton variant="danger-outline" onClick={openCancel}>
              {t('detail.actions.cancel')}
            </ThemedButton>
          )}
        </>)}
        {/* 정기 발주 — 공급업체 발주를 반복하기 · 정기 발주에서 나온 발주면 관리 화면으로(2026-10-22 recurring-po §8-1·§8-4) */}
        {(detail as any).schedule_id ? (
          <ThemedButton variant="outline" onClick={() => navigate('/pos/purchase-orders/recurring')}
            title={t('recurring.fromScheduleHint', { name: `#${(detail as any).schedule_id}` }) as string}>
            ↻ {t('recurring.fromSchedule')} · {t('recurring.manage')}
          </ThemedButton>
        ) : (detail.seller_type === 'supplier' && s !== 'cancelled' && (
          <ThemedButton variant="outline" onClick={() => setRepeatOpen(true)}>
            ↻ {t('recurring.repeat')}
          </ThemedButton>
        ))}
        {!embedded && (
          <>
            <HeaderIconBtn
              type="button"
              onClick={handlePrintOrder}
              title={t('detail.actions.print', 'Print') as string}
              aria-label={t('detail.actions.print', 'Print') as string}
            >
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M6 9V2H18V9M6 18H4C2.89543 18 2 17.1046 2 16V11C2 9.89543 2.89543 9 4 9H20C21.1046 9 22 9.89543 22 11V16C22 17.1046 21.1046 18 20 18H18M6 14H18V22H6V14Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </HeaderIconBtn>
            <HeaderIconBtn
              type="button"
              onClick={handleDownloadOrderPdf}
              title={t('detail.actions.download', 'Download PDF') as string}
              aria-label={t('detail.actions.download', 'Download PDF') as string}
            >
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </HeaderIconBtn>
          </>
        )}
      </HeaderActions>
    );
  };

  const Outer: any = embedded ? React.Fragment : Container;
  return (
    <Outer>
      {detail && (
        <RecurringOrderModal
          isOpen={repeatOpen}
          sourcePoId={detail.id}
          role={poRole}
          onClose={() => setRepeatOpen(false)}
          onSaved={() => { setRepeatOpen(false); navigate('/pos/purchase-orders/recurring'); }}
        />
      )}
      {embedded ? (
        detail && (
          <EmbeddedTitle>
            <h1>{detail.po_number}</h1>
            <DataTableStatus variant={StatusVariantMap[detail.status] || 'info'}>
              {t(`status.${detail.status}`)}
            </DataTableStatus>
            {detail.seller_name && (
              <span style={{ marginLeft: 8, color: '#4B5563', fontSize: 13 }}>· {detail.seller_name}</span>
            )}
          </EmbeddedTitle>
        )
      ) : (
        <Header>
          <div>
            <Title>
              {detail ? detail.po_number : (loading ? '...' : '')}
              {detail && (
                <span style={{ marginLeft: 12 }}>
                  <DataTableStatus variant={StatusVariantMap[detail.status] || 'info'}>
                    {t(`status.${detail.status}`)}
                  </DataTableStatus>
                </span>
              )}
            </Title>
            <Subtitle>{detail?.seller_name || ''}</Subtitle>
          </div>
          <HeaderActionBar>
            {!ownerView && (
              <ThemedButton variant="outline" onClick={() => navigate('/pos/purchase-orders/new')}>
                {t('detail.orderMore', '+ Order More')}
              </ThemedButton>
            )}
            {renderActions()}
          </HeaderActionBar>
        </Header>
      )}

      <Content>
        {error && <ErrorBox>{error}</ErrorBox>}

        {loading && !detail ? (
          <div style={{ padding: 40, textAlign: 'center', color: '#4B5563' }}>
            {t('list.loading')}
          </div>
        ) : !detail ? null : (
          <>
            {detail.status === 'pending_approval' && (
              <div style={{
                background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8,
                padding: '12px 16px', marginBottom: 16, color: '#92400E', fontSize: 14
              }}>
                {(detail as any).direct_claim_method
                  // 직원이 «이미 사 와서 결제함» 으로 신고한 발주 — 승인하면 입고·결제가 기록된다(2026-11-30 po-approval-paid-flag §3-2)
                  ? t('claim.banner', {
                    method: t(`pay.method.${(detail as any).direct_claim_method === 'bank_transfer' ? 'bank' : (detail as any).direct_claim_method}`, (detail as any).direct_claim_method),
                    name: (detail as any).direct_claim_by_name || '-'
                  })
                  : t('detail.awaitingApproval', 'This purchase order is awaiting Owner approval before it is sent to the supplier.')}
              </div>
            )}
            {detail.status === 'draft' && detail.rejected_reason && (
              <div style={{
                background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8,
                padding: '12px 16px', marginBottom: 16, color: '#991B1B', fontSize: 14
              }}>
                <strong>{t('detail.rejectedByOwner', 'Rejected by Owner')}:</strong> {detail.rejected_reason}
              </div>
            )}
            {/* 판매처가 대신 넣은 주문 — 내가 만들지 않았는데 목록에 있는 이유를 첫 화면에서 밝힌다. */}
            {(() => {
              const events = (detail as any).tracking_info?.events;
              if (!Array.isArray(events)) return null;
              const made = events.find((e: any) => e?.status === 'created' && e?.created_by_seller);
              if (!made) return null;
              return (
                <div style={{
                  background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 8,
                  padding: '12px 16px', marginBottom: 16, color: '#5B21B6', fontSize: 14, lineHeight: 1.6
                }}>
                  <strong>
                    {t('detail.addedBySeller', 'Your seller added this order on your behalf')}
                    {made.at ? ` · ${formatDate(made.at)}` : ''}
                  </strong>
                </div>
              );
            })()}
            {/* 결제된 주문의 반품 환불 (2026-11-23) — 판매자 «보냄» ↔ 구매자 «받았음 / 못 받았음» */}
            <BuyerRefundCard poId={detail.id} formatMoney={(n: number) => formatMoney(n)} reloadKey={refundReload} onChanged={() => fetchDetailRef.current?.()} />
            {/* 판매자가 주문을 취소했을 때 (2026-11-23) — 사유 · 같이 취소된 청구서 */}
            {(() => {
              if (detail.status !== 'cancelled') return null;
              const events = (detail as any).tracking_info?.events;
              const ev = Array.isArray(events) ? [...events].reverse().find((e: any) => e?.status === 'cancelled' && e?.source === 'seller_cancel') : null;
              if (!ev) return null;
              return (
                <div data-testid="po-seller-cancelled" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '12px 16px', marginBottom: 16, color: '#991B1B', fontSize: 14, lineHeight: 1.6 }}>
                  <strong>{t('detail.cancelledBySeller', 'The seller cancelled this order')}{ev.at ? ` · ${formatDate(ev.at)}` : ''}</strong>
                  {ev.reason ? <div style={{ marginTop: 4, color: '#374151' }}>{ev.reason}</div> : null}
                  {ev.invoice_number ? <div style={{ marginTop: 4, fontSize: 13, color: '#374151' }}>{t('detail.cancelledInvoice', 'Invoice {{number}} was cancelled — nothing to pay for this order.', { number: ev.invoice_number })}</div> : null}
                  {Array.isArray(ev.buyer_stock_reversed) && ev.buyer_stock_reversed.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: 13, color: '#374151' }}>{t('detail.cancelledStock', 'Your stock was reduced by what you had received.')}</div>
                  )}
                </div>
              );
            })()}
            {/* 판매자가 품목을 고쳤을 때 — 이력(타임라인)에도 남지만, 금액이 바뀐 일이라 상단에서 먼저 알린다.
                마지막 'amended' 이벤트 기준. 이유는 선택이므로 없으면 문장만 나온다. */}
            {(() => {
              const events = (detail as any).tracking_info?.events;
              if (!Array.isArray(events)) return null;
              const last = [...events].reverse().find((e: any) => e?.status === 'amended' || e?.status === 'corrected' || e?.store_edit_reverted);
              if (!last) return null;
              const when = last.at ? formatDate(last.at) : '';
              // 매장 수정을 되돌린 기록(2026-11-04 운영 일회성 되돌리기) — 옛 «고침» 박스 대신 «되돌림» 한 줄
              if (last.store_edit_reverted) {
                return (
                  <div style={{
                    background: '#EEF2FF', border: '1px solid #C7D2FE', borderRadius: 8,
                    padding: '12px 16px', marginBottom: 16, color: '#3730A3', fontSize: 14, lineHeight: 1.6
                  }}>
                    <strong>
                      {t('detail.amendReverted', 'The store edit was reverted')}
                      {when ? ` · ${when}` : ''}
                    </strong>
                    {typeof last.total_after === 'number' && (
                      <div style={{ marginTop: 4, fontSize: 13 }}>
                        {t('detail.amendedTotal', 'Order total')}: {formatMoney(last.total_after)}
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <div style={{
                  background: '#EEF2FF', border: '1px solid #C7D2FE', borderRadius: 8,
                  padding: '12px 16px', marginBottom: 16, color: '#3730A3', fontSize: 14, lineHeight: 1.6
                }}>
                  <strong>
                    {last.status === 'corrected'
                      ? t('detail.correctedBySeller', 'The seller corrected the delivered quantities')
                      : last.by_owner
                      ? t('detail.amendedByOwner', 'The Owner edited this order')
                      : last.by_buyer
                        ? t('detail.amendedByBuyer', 'This order was edited by the store')
                        : t('detail.amendedBySeller', 'The seller amended this order')}
                    {when ? ` · ${when}` : ''}
                  </strong>
                  {last.reason ? <div style={{ marginTop: 4 }}>{last.reason}</div> : null}
                  {/* 출고 뒤 정정(2026-11-07)이 이미 받은 재고를 줄였으면 한 줄 */}
                  {last.status === 'corrected' && Array.isArray(last.buyer_stock_reversed) && last.buyer_stock_reversed.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: 13 }}>{t('detail.correctedStockAdjusted', 'Your stock was adjusted by the difference.')}</div>
                  )}
                  {Array.isArray(last.changes) && last.changes.length > 0 && (
                    <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
                      {last.changes.map((c: any, i: number) => {
                        const name = (c.after || c.before)?.name || '-';
                        const qtyText = (s: any) => s ? `${s.quantity}${s.unit ? ` ${s.unit}` : ''}` : null;
                        if (c.type === 'added') {
                          return <li key={i}>{t('detail.amendedAdded', 'Added')}: {name} {qtyText(c.after)}</li>;
                        }
                        if (c.type === 'removed') {
                          return <li key={i}>{t('detail.amendedRemoved', 'Removed')}: {name} {qtyText(c.before)}</li>;
                        }
                        return (
                          <li key={i}>
                            {name}: {qtyText(c.before)} → <strong>{qtyText(c.after)}</strong>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {typeof last.total_before === 'number' && typeof last.total_after === 'number' && (
                    <div style={{ marginTop: 6, fontSize: 13 }}>
                      {t('detail.amendedTotal', 'Order total')}:{' '}
                      <span style={{ textDecoration: 'line-through', opacity: 0.7 }}>
                        {formatMoney(last.total_before)}
                      </span>
                      {' → '}
                      <strong>{formatMoney(last.total_after)}</strong>
                    </div>
                  )}
                </div>
              );
            })()}

            <Section>
              <h3>{t('detail.timeline.title')}</h3>
              {renderTimeline()}
            </Section>

            {/* 배송 추적은 위 Status Timeline 과 단계가 겹쳐 보이므로 기본 접어 둔다.
                운송사 이벤트는 정보가 달라 삭제하지 않고 아코디언으로 보존(다중 섹션 = Accordion 표준). */}
            {(detail as any).tracking_info && (
              <Section>
                <AccordionToggle
                  type="button"
                  onClick={() => setTrackingOpen(v => !v)}
                  aria-expanded={trackingOpen}
                >
                  <span>{t('detail.section.tracking', 'Delivery Tracking')}</span>
                  <span aria-hidden="true">{trackingOpen ? '▾' : '▸'}</span>
                </AccordionToggle>
                <div hidden={!trackingOpen}>
                <DeliveryTimeline
                  events={(detail as any).tracking_info?.events}
                  carrier_name={(detail as any).tracking_info?.carrier_name}
                  carrier_code={(detail as any).tracking_info?.carrier_code}
                  tracking_number={(detail as any).tracking_info?.tracking_number}
                  tracking_url={(detail as any).tracking_info?.tracking_url}
                  estimated_arrival={(detail as any).tracking_info?.estimated_arrival}
                />
                </div>
              </Section>
            )}

            <Section>
              <h3>{t('detail.section.items')}</h3>
              <ItemsTableWrap>
              <DataTableContainer>
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left">{t('detail.items.ingredient')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('detail.items.qtyOrdered')}</DataTableHeaderCell>
                      {/* 품목별 발송 (2026-10-08) — 판매자가 한 번이라도 보낸 주문에만 «보냄» 칸 */}
                      {showShippedCol && <DataTableHeaderCell align="center">{t('detail.items.shipped', 'Shipped')}</DataTableHeaderCell>}
                      <DataTableHeaderCell align="right">{t('detail.items.qtyReceived')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('detail.items.unitPrice')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('detail.items.lineTotal')}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {detail.items.length === 0 ? (
                      <tr><td colSpan={showShippedCol ? 6 : 5}><DataTableEmpty>—</DataTableEmpty></td></tr>
                    ) : (
                      detail.items.map(it => {
                        const lineTotal = it.line_total != null
                          ? Number(it.line_total)
                          : Number(it.quantity_ordered) * Number(it.unit_price);
                        const nm = poItemName(it);   // 발주 내용 = 공급업체 상품 이름이 앞 (utils/poShare 단일 소스)
                        return (
                          <DataTableRow key={it.id}>
                            <DataTableCell data-label={t('detail.items.ingredient') as string} mobileFullWidth>
                              {/* 발주 내용은 **판매자(공급업체) 상품 이름**이 앞에 온다
                                  — Irene 2026-09-11 「POs에서부터 발주내용이니까 공급업체 이름으로야」.
                                  우리 재고 이름(«영문(한글)»)은 아래 작은 줄로 남긴다 — 주방이 알아보는 이름이라 빼지 않는다.
                                  판매 상품 연결이 없는 줄(옛 발주·브랜드 판매자)은 우리 이름이 그대로 큰 글씨가 된다. */}
                              <strong>{nm.main}</strong>
                              <OrderOnlineLink url={it.seller_product_order_url} compact />
                              {it.is_staff_meal && (
                                <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: '#F3F4F6', color: '#374151', border: '1px solid #E5E7EB', verticalAlign: 'middle' }}>
                                  {t('detail.items.staffMeal', 'Staff meal')}
                                </span>
                              )}
                              {(nm.sub || isRealSupplierSku(it.seller_product_sku)) && (
                                <div style={{ fontSize: 12, color: '#6B7280' }}>
                                  {nm.sub}
                                  {isRealSupplierSku(it.seller_product_sku) ? `${nm.sub ? ' · ' : ''}SKU: ${it.seller_product_sku}` : ''}
                                </div>
                              )}
                            </DataTableCell>
                            <DataTableCell data-label={t('detail.items.qtyOrdered') as string} align="right">
                              {/* 발주 수량은 **발주 줄 단위**(포장단위)로 센다 — 재료 취급단위(g)는 옛 줄의 폴백.
                                  2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게」 — «10 kg × 2 carton» */}
                              {lineQtyText(it, it.quantity_ordered, it.ingredient_unit)}
                            </DataTableCell>
                            {showShippedCol && (
                              <DataTableCell data-label={t('detail.items.shipped', 'Shipped') as string} align="center">
                                {it.shipped_at
                                  ? <span style={{ color: '#047857', whiteSpace: 'nowrap' }}>✓ {formatDate(it.shipped_at)}</span>
                                  : <span style={{ color: '#B45309' }}>—</span>}
                              </DataTableCell>
                            )}
                            <DataTableCell data-label={t('detail.items.qtyReceived') as string} align="right">
                              {lineQtyText(it, it.quantity_received, it.ingredient_unit)}
                            </DataTableCell>
                            <DataTableCell data-label={t('detail.items.unitPrice') as string} align="right">
                              {formatMoney(it.unit_price)}
                            </DataTableCell>
                            <DataTableCell data-label={t('detail.items.lineTotal') as string} align="right">
                              {formatMoney(lineTotal)}
                            </DataTableCell>
                          </DataTableRow>
                        );
                      })
                    )}
                  </tbody>
                </DataTable>
              </DataTableContainer>
              </ItemsTableWrap>

              <TotalsBox>
                <div>
                  <span>{t('detail.items.subtotal')}</span>
                  <span>{formatMoney(subtotal)}</span>
                </div>
                <div>
                  <span>{t('detail.items.tax')}</span>
                  <span>{formatMoney(tax)}</span>
                </div>
                <div>
                  <span>
                    {t('detail.items.delivery', '배송비')}
                    {deliveryUnset && (
                      <span style={{ color: '#6B7280', marginLeft: 6, fontSize: 12 }}>
                        {t('detail.items.deliveryUnset', '(판매자 미설정)')}
                      </span>
                    )}
                    {detail?.delivery_fee_basis?.rule === 'pickup' ? (
                      <span style={{ color: '#6B7280', marginLeft: 6, fontSize: 12 }}>
                        {t('detail.items.deliveryPickup', '· Self-pickup')}
                      </span>
                    ) : detail?.delivery_fee_basis?.rule === 'waived_by_seller' ? (
                      <span style={{ color: '#6B7280', marginLeft: 6, fontSize: 12 }}>
                        {t('detail.items.deliveryWaived', '· Not charged by seller')}
                      </span>
                    ) : detail?.delivery_fee_basis?.zone?.name && (
                      <span style={{ color: '#6B7280', marginLeft: 6, fontSize: 12 }}>
                        · {detail.delivery_fee_basis.zone.name}
                      </span>
                    )}
                  </span>
                  <span>{formatMoney(deliveryFee)}</span>
                </div>
                <div className="total">
                  <span>{t('detail.items.total')}</span>
                  <span>{formatMoney(total)}</span>
                </div>
                {/* 반품으로 청구에서 뺀 금액 · 실제로 낼 금액(서버 payableFrom) — 2026-11-17 */}
                {Number((detail as any).returned_amount || 0) > 0 && (
                  <div style={{ fontSize: 13, color: '#4B5563' }} data-testid="po-returned-line">
                    <span>{t('detail.returns.returnedLine', 'Returned −{{amount}} · To pay {{pay}}', { amount: formatMoney(Number((detail as any).returned_amount)), pay: formatMoney(Number((detail as any).payable_amount ?? 0)) })}</span>
                  </div>
                )}
                {/* 직원식 / 일반 나눔 — 직원식 줄이 있을 때만 (품목 줄 합 기준, 2026-10-07 ⑪) */}
                {Number(detail.staff_meal_total || 0) > 0 && (
                  <div style={{ fontSize: 12, color: '#4B5563' }}>
                    <span>{t('detail.items.staffMealSplit', 'Staff meal {{staff}} · Regular {{regular}}', { staff: formatMoney(Number(detail.staff_meal_total || 0)), regular: formatMoney(Number(detail.regular_total || 0)) })}</span>
                  </div>
                )}
              </TotalsBox>
            </Section>

            {(((detail as any).external_invoice_url) || ((detail as any).trade_invoice_id)) && (
              <Section>
                <h3>{t('detail.section.invoice', 'Invoice')}</h3>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '12px 16px', background: '#F1F4F8', border: '1px solid #C7CED6',
                  borderRadius: 8
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#635BFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/>
                    </svg>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {(detail as any).external_invoice_url
                          ? ((detail as any).external_invoice_filename || t('detail.invoice.uploadedFile', 'Uploaded invoice'))
                          : `${t('detail.invoice.tradeNo', 'Trade Invoice')} #${(detail as any).trade_invoice_id}`}
                      </div>
                      <div style={{ fontSize: 11, color: '#4B5563', marginTop: 2 }}>
                        {(detail as any).external_invoice_url
                          ? t('detail.invoice.externalLabel', 'Uploaded by buyer (external supplier)')
                          : t('detail.invoice.systemLabel', 'Auto-issued by system')}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    {/* 원가 대조 (2026-09-08) — 인보이스에 적힌 실제 가격을 발주 라인과 맞춰 본다.
                        발주 금액은 바뀌지 않는다. 공급업체 발주에만 뜬다(브랜드 발주는 우리 가격이 원본). */}
                    {!ownerView && detail.seller_type === 'supplier' && (
                      <ThemedButton
                        size="small"
                        variant="outline"
                        onClick={() => navigate(`/pos/purchase-orders/${detail.id}/reconcile`)}
                      >
                        {(detail as any).invoice_reconciled_at
                          ? t('detail.invoice.reconcileAgain', '대조 다시 보기')
                          : t('detail.invoice.reconcile', '원가 대조')}
                      </ThemedButton>
                    )}
                    {/* 대조 결과 — 헤더 기준 갭(청구 총액 − 발주 총액), 목록·결제 창과 같은 식 (§8-6 A-4) */}
                    {!ownerView && detail.seller_type === 'supplier' && (() => {
                      const gap = reconcileGap(detail as any);
                      if (gap == null) return null;
                      const totalOnly = (detail.items || []).length > 0
                        && (detail.items || []).every((it: any) => it.invoiced_unit_price === null || it.invoiced_unit_price === undefined);
                      return (
                        <span style={{ alignSelf: 'center', fontSize: 12, fontWeight: 600, color: gapColor(gap), whiteSpace: 'nowrap' }}>
                          {totalOnly ? t('list.action.totalOnly', 'Total only') : t('list.action.reconciled', '대조 완료')}
                          {Math.abs(gap) >= 0.005 ? ` · ${formatGap(gap, (detail as any).currency)}` : ''}
                        </span>
                      );
                    })()}
                    <ThemedButton
                      size="small"
                      variant="outline"
                      onClick={() => {
                        const url = (detail as any).external_invoice_url;
                        if (url) {
                          window.open(url, '_blank');
                        } else if ((detail as any).trade_invoice_id) {
                          navigate(`${invoiceListPath}?invoice=${(detail as any).trade_invoice_id}`);
                        }
                      }}
                    >
                      {t('detail.invoice.view', 'View')}
                    </ThemedButton>
                    <ThemedButton
                      size="small"
                      variant="outline"
                      onClick={() => {
                        const url = (detail as any).external_invoice_url;
                        if (url) {
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = (detail as any).external_invoice_filename || `invoice-${detail.po_number}.pdf`;
                          document.body.appendChild(a); a.click(); a.remove();
                        } else if ((detail as any).trade_invoice_id) {
                          window.open(`/api/invoices/${(detail as any).trade_invoice_id}/pdf`, '_blank');
                        }
                      }}
                    >
                      {t('detail.invoice.download', 'Download')}
                    </ThemedButton>
                    {!ownerView && (detail as any).external_invoice_url && (
                      <ThemedButton size="small" variant="outline" onClick={() => setInvoiceFileOpen(true)} data-testid="po-detail-invoice-manage">
                        {t('fileManage.manage', 'Re-upload / delete')}
                      </ThemedButton>
                    )}
                  </div>
                </div>
              </Section>
            )}

            <Section>
              <h3>{t('detail.section.delivery')}</h3>
              <KvGrid>
                <KvKey>{t('detail.delivery.expected')}</KvKey>
                <KvValue>{formatDate(detail.expected_delivery_date) || '-'}</KvValue>
                <KvKey>{t('detail.delivery.actual')}</KvKey>
                <KvValue>{formatDate(detail.actual_delivery_date) || '-'}</KvValue>
                <KvKey>{t('detail.delivery.address')}</KvKey>
                <KvValue>{detail.delivery_address || '-'}</KvValue>
              </KvGrid>
            </Section>

            <Section>
              <h3>{t('detail.section.notes')}</h3>
              <div style={{ fontSize: 14, color: '#1F2937', whiteSpace: 'pre-wrap' }}>
                {detail.notes || t('detail.noNotes')}
              </div>
            </Section>
          </>
        )}
      </Content>

      {embedded && detail && (
        <EmbeddedFooter>
          {!ownerView && (
            <ThemedButton variant="outline" onClick={() => navigate('/pos/purchase-orders/new')}>
              {t('detail.orderMore', '+ Order More')}
            </ThemedButton>
          )}
          {renderActions()}
        </EmbeddedFooter>
      )}

      {/* 수령·결제 확인창 (P4-5) — staging 과 같은 공용 부품 */}
      <EditPoItemsModal
        open={editItemsOpen}
        po={detail as any}
        role={poRole}
        zIndex={embedded ? 1200 : undefined}
        onClose={() => setEditItemsOpen(false)}
        onSaved={(saved: any) => {
          setEditItemsOpen(false);
          fetchDetail();
          if (saved?.status === 'pending_approval') {
            setAlertDlg({
              title: t('detail.editItems.savedTitle', 'Changes saved') as string,
              message: t('detail.editItems.savedPendingApproval', 'The change is waiting for Owner approval. The supplier will see it after approval.') as string
            });
          } else if (detail?.is_external) {
            setAlertDlg({
              title: t('detail.editItems.savedTitle', 'Changes saved') as string,
              message: t('detail.editItems.externalResendNote', 'This supplier does not use the app. After saving, send the updated order again by WhatsApp or Email.') as string
            });
          }
        }}
      />
      <ReceivePayModal
        open={!!payModal}
        mode={payModal?.mode || 'pay'}
        po={detail ? {
          id: detail.id,
          po_number: (detail as any).po_number,
          total_amount: (detail as any).total_amount,
          seller_name: (detail as any).seller?.name || null,
          // ⚠ 서버가 정한 «실제로 낼 금액» 을 반드시 넘긴다. 안 넘기면 모달은 발주액을 보여주는데
          //   서랍에서는 청구액이 나가서, 직원이 화면대로 세어 주면 마감이 그 차액만큼 빈다
          //   (2026-09-10 Fable 게이트 적발). 목록 화면과 같은 필드 세트를 쓴다.
          payable_amount: (detail as any).payable_amount,
          payable_basis: (detail as any).payable_basis,
          invoice_total: (detail as any).invoice_total,
          invoice_reconciled_at: (detail as any).invoice_reconciled_at,
          external_invoice_url: (detail as any).external_invoice_url,
        } : null}
        onGoReconcile={detail ? () => {
          const id = detail.id;
          setPayModal(null);
          navigate(`/pos/purchase-orders/${id}/reconcile`);
        } : undefined}
        onClose={() => setPayModal(null)}
        onDone={({ drawerSkipped }) => {
          if (drawerSkipped) {
            // 드로어에 안 들어갔다는 사실을 숨기지 않는다 — 직원이 드로어를 잘못 센다.
            setPayNotice(t('pay.drawerSkipped.desc', 'No shift is open, so this was not recorded as a cash withdrawal from the drawer.') as string);
          }
          fetchDetail();
        }}
      />
      {invoiceFileOpen && detail && (detail as any).external_invoice_url && (
        <PoFileManageModal
          poId={detail.id}
          kind="invoice"
          fileUrl={(detail as any).external_invoice_url}
          fileName={(detail as any).external_invoice_filename}
          canEdit={!ownerView}
          onClose={() => setInvoiceFileOpen(false)}
          onChanged={fetchDetail}
          scopeUrl={(u) => withOwnerPoScope(u, poRole)}
          zIndex={embedded ? 1300 : undefined}
        />
      )}
      {payNotice && (
        <ConfirmModal
          isOpen
          title={t('pay.drawerSkipped.title', 'Payment recorded — drawer not updated') as string}
          message={payNotice}
          onConfirm={() => setPayNotice(null)}
          onCancel={() => setPayNotice(null)}
          confirmText={t('common.ok', 'OK') as string}
          cancelText={t('common.close', 'Close') as string}
          type="warning"
        />
      )}

      {/* Receive Modal */}
      <CommonModal
        zIndex={embedded ? 1200 : undefined}
        isOpen={receiveOpen}
        onClose={() => !receiveSubmitting && setReceiveOpen(false)}
        title={t('receive.modalTitle') as string}
        size="large"
        footer={
          <>
            <ModalButton type="button" onClick={() => setReceiveOpen(false)} disabled={receiveSubmitting}>
              {t('common.cancel')}
            </ModalButton>
            <ModalButton
              type="submit"
              form="po-receive-form"
              variant="primary"
              disabled={receiveSubmitting}
            >
              {receiveSubmitting ? t('receive.submitting') : t('receive.submit')}
            </ModalButton>
          </>
        }
      >
        <form id="po-receive-form" onSubmit={handleReceive}>
          <p style={{ margin: '0 0 16px', color: '#4B5563', fontSize: 13 }}>{t('receive.subtitle')}</p>

          {receiveLines.map(line => {
            const totalSplit = line.splits.reduce((s, sp) => s + Number(sp.quantity || 0), 0);
            const overshoot = totalSplit > line.remaining + 0.001;
            const okQty = line.splits.filter(s => s.reason === null).reduce((s, sp) => s + Number(sp.quantity || 0), 0);
            const damagedQty = line.splits.filter(s => s.reason === 'damaged' || s.reason === 'wrong_item').reduce((s, sp) => s + Number(sp.quantity || 0), 0);
            const issueQty = line.splits.filter(s => s.reason === 'short' || s.reason === 'pending').reduce((s, sp) => s + Number(sp.quantity || 0), 0);

            return (
              <ReceiveLineCard key={line.item_id}>
                <div className="line-head">
                  <div className="name">
                    {/* 입고 줄도 발주 내용이라 공급업체 상품 이름이 앞 (Irene 2026-09-11) · 우리 이름은 괄호로 */}
                    {poItemName(line).main}
                    {poItemName(line).sub && (
                      <span style={{ fontWeight: 400, fontSize: 12, color: '#6B7280', marginLeft: 6 }}>({poItemName(line).sub})</span>
                    )}
                    {line.unit && <span style={{ fontWeight: 400, color: '#6B7280', marginLeft: 6 }}>· {line.unit}</span>}
                  </div>
                  <div className="stat">
                    {t('receive.ordered')}: {line.ordered} · {t('receive.alreadyReceived')}: {line.alreadyReceived} · {t('receive.remaining', 'remaining')}: <strong style={{ color: overshoot ? '#DC2626' : '#0A2540' }}>{(line.remaining - totalSplit).toFixed(2)}</strong>
                  </div>
                </div>

                <div className="splits-stack">
                  {line.splits.map((sp, idx) => (
                    <SplitRow key={sp.uid} $reason={sp.reason}>
                      <div>
                        <Segmented role="radiogroup">
                          <button type="button" className={sp.reason === null ? 'active' : ''} onClick={() => updateSplit(line.item_id, sp.uid, { reason: null })}>{t('receive.normal', 'OK')}</button>
                          <button type="button" className={sp.reason === 'short' ? 'active' : ''} onClick={() => updateSplit(line.item_id, sp.uid, { reason: 'short' })}>{t('receive.short', 'Short')}</button>
                          <button type="button" className={sp.reason === 'damaged' ? 'active' : ''} onClick={() => updateSplit(line.item_id, sp.uid, { reason: 'damaged' })}>{t('receive.damaged', 'Damaged')}</button>
                          <button type="button" className={sp.reason === 'wrong_item' ? 'active' : ''} onClick={() => updateSplit(line.item_id, sp.uid, { reason: 'wrong_item' })}>{t('receive.wrongItem', 'Wrong')}</button>
                          <button type="button" className={sp.reason === 'pending' ? 'active' : ''} onClick={() => updateSplit(line.item_id, sp.uid, { reason: 'pending' })}>{t('receive.pending', 'Pend')}</button>
                        </Segmented>
                      </div>

                      <div>
                        <SmallInput
                          type="number" step={qtyStepForUnit(line.unit)} min="0" inputMode="decimal"
                          placeholder={t('receive.qtyPlaceholder', 'qty') as string}
                          value={sp.quantity || ''}
                          onChange={(e) => updateSplit(line.item_id, sp.uid, { quantity: Number(e.target.value) })}
                        />
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {sp.reason === null && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <SmallInput type="text" placeholder={t('receive.batchNo') as string} value={sp.batch_no} onChange={(e) => updateSplit(line.item_id, sp.uid, { batch_no: e.target.value })} style={{ flex: 1, minWidth: 100 }} />
                            <DateField value={sp.expiry_date} onChange={(v) => updateSplit(line.item_id, sp.uid, { expiry_date: v })} />
                            <SmallInput type="number" step="0.01" placeholder={t('receive.unitCost') as string} value={sp.unit_cost} onChange={(e) => updateSplit(line.item_id, sp.uid, { unit_cost: Number(e.target.value) })} style={{ width: 90 }} />
                          </div>
                        )}
                        {sp.reason !== null && (
                          <SmallInput
                            type="text"
                            placeholder={t('receive.discrepancyNote', 'Note (optional)') as string}
                            value={sp.discrepancy_note}
                            onChange={(e) => updateSplit(line.item_id, sp.uid, { discrepancy_note: e.target.value })}
                          />
                        )}
                        {(sp.reason === 'damaged' || sp.reason === 'wrong_item') && Number(sp.quantity) > 0 && (
                          <AutoReturnHint>
                            ✦ {t('receive.autoReturnHint', { qty: Number(sp.quantity), unit: line.unit || '', defaultValue: 'Auto-return will be created for {{qty}} {{unit}}' })}
                          </AutoReturnHint>
                        )}
                      </div>

                      <div>
                        {line.splits.length > 1 && (
                          <RemoveSplitBtn type="button" onClick={() => removeSplit(line.item_id, sp.uid)} title={t('receive.removeSplit', 'Remove') as string}>×</RemoveSplitBtn>
                        )}
                      </div>
                    </SplitRow>
                  ))}
                </div>

                <button type="button" className="add-split" onClick={() => addSplit(line.item_id, 'damaged')}>
                  ⊕ {t('receive.reportIssue', 'Report issue with this line')}
                </button>

                <div className="summary">
                  <span className={overshoot ? 'warn' : 'ok'}>
                    {okQty > 0 && t('receive.summaryOk', { n: okQty, defaultValue: '{{n}} OK' })}
                    {damagedQty > 0 && ` · ${t('receive.summaryDamaged', { n: damagedQty, defaultValue: '{{n}} damaged/wrong' })}`}
                    {issueQty > 0 && ` · ${t('receive.summaryIssue', { n: issueQty, defaultValue: '{{n}} short/pending' })}`}
                    {totalSplit === 0 && t('receive.noChanges', 'No quantity entered')}
                    {overshoot && ` · ${t('receive.exceedsRemaining', 'exceeds remaining')}`}
                  </span>
                </div>
              </ReceiveLineCard>
            );
          })}

          {receiveError && <ErrorBox>{receiveError}</ErrorBox>}
        </form>
      </CommonModal>

      {/* Cancel Modal */}
      <CommonModal
        zIndex={embedded ? 1200 : undefined}
        isOpen={cancelOpen}
        onClose={() => !cancelSubmitting && setCancelOpen(false)}
        title={t('cancel.modalTitle') as string}
        footer={
          <>
            <ModalButton type="button" onClick={() => setCancelOpen(false)} disabled={cancelSubmitting}>
              {t('common.close')}
            </ModalButton>
            <ModalButton
              type="submit"
              form="po-cancel-form"
              variant="danger"
              disabled={cancelSubmitting}
            >
              {cancelSubmitting ? t('common.submitting') : t('cancel.submit')}
            </ModalButton>
          </>
        }
      >
        <form id="po-cancel-form" onSubmit={handleCancel}>
          <div style={{
            padding: 12,
            background: '#FEF2F2',
            border: '1px solid #FCA5A5',
            borderRadius: 8,
            color: '#991B1B',
            fontSize: 13,
            marginBottom: 16
          }}>
            {t('cancel.warning')}
          </div>
          <FormGroup>
            <FormLabel>{t('cancel.reasonLabel')} *</FormLabel>
            <FormTextArea
              rows={4}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t('cancel.reasonPlaceholder') as string}
              maxLength={500}
              required
            />
          </FormGroup>
          {cancelError && <ErrorBox>{cancelError}</ErrorBox>}
        </form>
      </CommonModal>

      {/* Mark Shipped Modal */}
      <CommonModal
        zIndex={embedded ? 1200 : undefined}
        isOpen={shippedOpen}
        onClose={() => !shippedSubmitting && setShippedOpen(false)}
        title={t('markShipped.modalTitle') as string}
        footer={
          <>
            <ModalButton type="button" onClick={() => setShippedOpen(false)} disabled={shippedSubmitting}>
              {t('common.cancel')}
            </ModalButton>
            <ModalButton
              type="submit"
              form="po-shipped-form"
              variant="primary"
              disabled={shippedSubmitting}
            >
              {shippedSubmitting ? t('common.submitting') : t('markShipped.submit')}
            </ModalButton>
          </>
        }
      >
        <form id="po-shipped-form" onSubmit={handleMarkShipped}>
          <p style={{ margin: '0 0 16px', color: '#4B5563', fontSize: 13 }}>{t('markShipped.hint')}</p>
          <FormGroup>
            <FormLabel>{t('markShipped.trackingLabel')}</FormLabel>
            <FormInput
              type="text"
              value={trackingNo}
              onChange={(e) => setTrackingNo(e.target.value)}
              placeholder={t('markShipped.trackingPlaceholder') as string}
            />
          </FormGroup>
          {shippedError && <ErrorBox>{shippedError}</ErrorBox>}
        </form>
      </CommonModal>

      {/* Sprint 6 — Returns Modal */}
      <CommonModal
        zIndex={embedded ? 1200 : undefined}
        isOpen={showReturnsModal}
        onClose={() => !returnSubmitting && setShowReturnsModal(false)}
        title={t('detail.returns.title', 'Request Return') as string}
        size="medium"
        footer={
          <>
            <ModalButton type="button" onClick={() => setShowReturnsModal(false)} disabled={returnSubmitting}>
              {t('common.close', 'Close')}
            </ModalButton>
            <ModalButton type="button" variant="primary" onClick={submitReturns} disabled={returnSubmitting}>
              {returnSubmitting ? t('common.submitting', 'Submitting…') : t('detail.returns.submit', 'Submit Return')}
            </ModalButton>
          </>
        }
      >
        <div style={{ padding: 12, background: '#FFFBEB', border: '1px solid #F59E0B', borderRadius: 8, fontSize: 13, color: '#78350F', marginBottom: 16 }}>
          {(detail as any)?.return_settlement === 'refund'
            ? (isExternalSupplier
              ? t('detail.returns.hintPaidExternal', 'This order is paid. Send the return note to the supplier and close it here — then mark the refund received once the supplier pays you back.')
              : t('detail.returns.hintPaid', 'This order is paid — once the seller approves, they refund the amount to you. You confirm here when it arrives.'))
            : isExternalSupplier
            ? t('detail.returns.hintExternal', 'Specify return quantity per line. Send the return note to the supplier, then close it here — the amount is taken off the invoice.')
            : t('detail.returns.hintSeller', "Specify return quantity per line. Returns need the seller's approval. Once approved the amount is taken off the invoice.")}
        </div>

        {existingReturns.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6 }}>
              {t('detail.returns.existing', 'Existing returns')}
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {existingReturns.map(r => (
                <div key={r.id} style={{ padding: 8, border: '1px solid #C7CED6', borderRadius: 6, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>
                      R{r.id} · {t('detail.returns.qty', 'Qty')} {r.quantity} {r.unit || ''} · {r.reason || '—'}
                      {' · '}{r.initiated_by === 'seller' ? t('detail.returns.bySeller', 'by seller') : t('detail.returns.byYou', 'by you')}
                      {r.status === 'approved' && Number(r.deducted_amount) > 0 && (
                        <span style={{ color: '#065F46' }}> · {t('detail.returns.deducted', '−{{amount}} off the invoice', { amount: formatMoney(Number(r.deducted_amount)) })}</span>
                      )}
                      {r.status === 'approved' && !!r.refund_id && (
                        <span style={{ color: '#1E40AF' }}> · {t('detail.returns.toRefund', '{{amount}} to be refunded', { amount: formatMoney((Number(r.quantity) || 0) * (Number(r.unit_price) || 0)) })}</span>
                      )}
                      {r.status === 'rejected' && r.rejection_reason ? <span style={{ color: '#991B1B' }}> · {r.rejection_reason}</span> : null}
                    </span>
                    <span style={{
                      padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
                      background: r.status === 'approved' ? '#ECFDF5' : r.status === 'rejected' ? '#FEF2F2' : r.status === 'withdrawn' ? '#F3F4F6' : '#FEF3C7',
                      color: r.status === 'approved' ? '#065F46' : r.status === 'rejected' ? '#991B1B' : r.status === 'withdrawn' ? '#4B5563' : '#92400E'
                    }}>{r.status === 'approved' ? t('detail.returns.status.approved', 'Approved') : r.status === 'rejected' ? t('detail.returns.status.rejected', 'Rejected') : r.status === 'withdrawn' ? t('detail.returns.status.withdrawn', 'Withdrawn') : t('detail.returns.status.requested', 'Requested')}</span>
                  </div>
                  {/* 가입 판매자에게 낸 신청은 승인 전이면 거둘 수 있다 (2026-11-23) */}
                  {!isExternalSupplier && r.status === 'requested' && r.initiated_by !== 'seller' && (
                    <div style={{ marginTop: 6 }}>
                      <ThemedButton size="small" variant="outline" onClick={() => setWithdrawRet(r)}>
                        {t('detail.returns.withdraw', 'Withdraw request')}
                      </ThemedButton>
                    </div>
                  )}

                  {/* 외부 공급업체는 로그인이 없어 시스템에서 승인할 사람이 없다 (2026-09-08 Irene:
                      "외부공급업체는 발주처럼 왓츠앱 메일, pdf 로 보내게 해줘야지").
                      → 반품서를 밖으로 보내고, 시스템 기록은 구매자가 닫는다. */}
                  {isExternalSupplier && r.status === 'requested' && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
                      <ThemedButton size="small" variant="outline" onClick={() => sendReturnTo(r, 'whatsapp')}>
                        {t('detail.returns.sendWhatsapp', 'WhatsApp')}
                      </ThemedButton>
                      <ThemedButton size="small" variant="outline" onClick={() => sendReturnTo(r, 'share')}>
                        {t('share.apps', 'KakaoTalk / other apps')}
                      </ThemedButton>
                      <ThemedButton size="small" variant="outline" onClick={() => sendReturnTo(r, 'email')}>
                        {t('detail.returns.sendEmail', '메일')}
                      </ThemedButton>
                      <ThemedButton size="small" variant="outline" onClick={() => sendReturnTo(r, 'pdf')}>
                        {t('detail.returns.sendPdf', 'PDF')}
                      </ThemedButton>
                      <ThemedButton size="small" variant="primary" onClick={() => closeReturn(r)}>
                        {t('detail.returns.close', '반품 처리함')}
                      </ThemedButton>
                      <span style={{ fontSize: 11, color: r.sent_to_seller_at ? '#047857' : '#6B7280' }}>
                        {r.sent_to_seller_at
                          ? `${t('detail.returns.sent', '보냄')} · ${r.sent_channel || ''}`
                          : t('detail.returns.notSent', '아직 안 보냄')}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {returnLines.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <ThemedButton size="small" variant="outline" data-testid="buyer-return-all"
              onClick={() => setReturnLines(arr => arr.map(l => {
                const it: any = detail?.items.find(x => x.id === l.purchase_order_item_id);
                const max = Number(it?.returnable_qty ?? it?.quantity_received ?? 0);
                return { ...l, quantity: max > 0 ? String(max) : '' };
              }))}>
              {t('detail.returns.returnAll', 'Return all')}
            </ThemedButton>
            <span style={{ fontSize: 13, color: '#4B5563', marginLeft: 'auto' }}>
              {t('detail.returns.total', 'Return total')}: <strong>{formatMoney(returnLines.reduce((sum, l) => {
                const it: any = detail?.items.find(x => x.id === l.purchase_order_item_id);
                const q = parseFloat(l.quantity);
                return sum + (q > 0 ? Math.round(q * Number(it?.invoiced_unit_price ?? it?.unit_price ?? 0) * 100) / 100 : 0);
              }, 0))}</strong>
            </span>
          </div>
        )}
        <div style={{ display: 'grid', gap: 12 }}>
          {returnLines.length === 0 ? (
            <div style={{ padding: 16, textAlign: 'center', color: '#4B5563', fontSize: 13 }}>
              {t('detail.returns.noReceived', 'No received items to return') as string}
            </div>
          ) : returnLines.map((line, idx) => {
            const item = detail?.items.find(it => it.id === line.purchase_order_item_id);
            const maxQty = item ? Number((item as any).returnable_qty ?? parseFloat(String(item.quantity_received))) : 0;
            return (
              <div key={line.purchase_order_item_id} style={{ padding: 12, border: '1px solid #C7CED6', borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>
                  {/* 반품도 발주 내용 — 공급업체 상품 이름이 앞 (Irene 2026-09-11) */}
                  {poItemName(item).main || `Item #${line.purchase_order_item_id}`}
                </div>
                <div style={{ fontSize: 11, color: '#4B5563', marginBottom: 8 }}>
                  {t('detail.returns.received', 'Received')}: {parseFloat(String(item?.quantity_received ?? 0))} {item?.ingredient_unit || ''}
                  {Number((item as any)?.returned_qty || 0) + Number((item as any)?.return_pending_qty || 0) > 0 && (
                    <> · {t('detail.returns.alreadyReturned', 'Already returned')}: {Number((item as any)?.returned_qty || 0) + Number((item as any)?.return_pending_qty || 0)}</>
                  )}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                  <FormInput
                    type="number"
                    min="0"
                    max={maxQty}
                    step={qtyStepForUnit(item?.ingredient_unit)}
                    placeholder={`Max ${maxQty}`}
                    value={line.quantity}
                    onChange={(e) => setReturnLines(arr => arr.map((l, i) => i === idx ? { ...l, quantity: e.target.value } : l))}
                  />
                  <FormInput
                    type="text"
                    placeholder={t('detail.returns.reasonPlaceholder', 'Reason (optional)') as string}
                    value={line.reason}
                    onChange={(e) => setReturnLines(arr => arr.map((l, i) => i === idx ? { ...l, reason: e.target.value } : l))}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {returnError && <ErrorBox style={{ marginTop: 12 }}>{returnError}</ErrorBox>}
      </CommonModal>
      <AlertDialog
        isOpen={!!alertDlg}
        onClose={() => setAlertDlg(null)}
        title={alertDlg?.title || ''}
        message={alertDlg?.message || ''}
      />
      <ConfirmDialog
        isOpen={revokeOpen}
        onClose={() => setRevokeOpen(false)}
        onConfirm={handleRevokeApproval}
        title={t('ownerApprovals.revokeTitle') as string}
        message={detail ? t(detail.is_external ? 'ownerApprovals.revokeConfirmExternal' : 'ownerApprovals.revokeConfirmRegistered', { po: detail.po_number }) as string : ''}
        variant="warning"
        confirmText={t('ownerApprovals.revoke') as string}
      />
      <ConfirmDialog
        isOpen={!!withdrawRet}
        onClose={() => setWithdrawRet(null)}
        onConfirm={() => { const r = withdrawRet; setWithdrawRet(null); if (r) withdrawReturn(r); }}
        title={t('detail.returns.withdrawTitle', 'Withdraw this return request?') as string}
        message={t('detail.returns.withdrawBody', 'The seller is told. Nothing changes in your stock or the bill.') as string}
        variant="warning"
        confirmText={t('detail.returns.withdraw', 'Withdraw request') as string}
      />
    </Outer>
  );
};

export default PurchaseOrderDetailPage;
