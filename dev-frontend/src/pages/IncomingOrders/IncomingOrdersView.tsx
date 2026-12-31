import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCurrency } from '../../utils/currency';
import { io, Socket } from 'socket.io-client';
import { useAuth } from '../../contexts/AuthContext';
import DeliveryTimeline from '../../components/Inventory/DeliveryTimeline';
import styled from 'styled-components';
import { Header, Title } from '../../components/UI/PageComponents';
import { useTranslation } from 'react-i18next';
import {
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell,
  DataTableHeaderCell, DataTableActions, DataTableEmpty, DataTableStatus,
  Modal
} from '../../components/UI';
import { SearchInput } from '../../components/Common/FilterComponents';
import SearchableSelect from '../../components/Common/SearchableSelect';
import { FormGrid3 } from '../../components/UI/FormGrid';
import Pagination from '../../components/UI/Pagination';
import DatePeriodFilter, { PeriodType, calculatePeriodDateRange } from '../../components/Common/DatePeriodFilter';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import DateField from '../../components/Common/DateField';
import ConfirmModal from '../../components/ConfirmModal';
import { getAuthToken } from '../../utils/auth';
import { formatDate, formatDateTime, dayBoundsInTimezone } from '../../utils/timezone';
import { useTabParam } from '../../hooks/useTabParam';
import { lineQtyText, formatQuantity } from '../../utils/unitConversion';
import { supplierFacingName, groupItemsBySellerCategory, shareSellerOrderViaWhatsApp, shareSellerPackingListViaWhatsApp, sellerOrderShareText, sellerPackingListText } from '../../utils/poShare';
import { shareTextViaApps, AppShareResult } from '../../utils/appShare';
import AlertDialog from '../../components/Common/AlertDialog';
import IncomingOrdersBoard from './IncomingOrdersBoard';
import SellerReturnModal, { SellerReturnTarget } from './SellerReturnModal';
import SellerCancelModal, { SellerCancelTarget } from './SellerCancelModal';
import SellerRefundPanel from './SellerRefundPanel';
import SellerShortClaimPanel, { SellerShortClaim } from './SellerShortClaimPanel';
import SellerShipLines, { ShipRest } from './SellerShipLines';
import { shipPlan, shipQtyOf, shipRequestExtra } from './sellerShipPlan';
import SplitOrderTag, { SplitOrderRef } from '../../components/PurchaseOrders/SplitOrderTag';
import { effectiveDeliveryFee, DeliveryTerms } from '../../utils/deliveryFee';
// 폰 요약 카드(2026-11-30 Fable 설계 .claude/fable-design-20261130-mobile-sales-stock-products.md §3)
import useIsPhone from '../../hooks/useIsPhone';
import OverflowMenu from '../../components/UI/OverflowMenu';
import FilterSheetButton from '../../components/UI/FilterSheetButton';
import { MobilePill, MobileSegment, MobileSegmentButton, MobileLineButton } from '../../components/UI/MobileControls';
import { MobileTag, MobileTagTone } from '../../components/UI/MobileListCard';
import IncomingOrdersPhoneList, { toMenuItems, actionLabel } from './IncomingOrdersPhoneList';
import { sellerOrderButtons, sellerOrderActions, sellerOrderAlerts, sellerPaymentTag, SellerPaymentRow, SellerActionId } from './sellerOrderActions';
import { useManagerAccess } from '../../hooks/useManagerAccess';

// Layout / Form / ModalButton primitives are inlined here on purpose.
// Importing them across chunks from `components/UI` triggered a TDZ runtime
// crash ("Cannot access 'X' before initialization") when this lazy page loaded
// before its UI shared chunk had finished evaluating. See memory:
// reference_live_orders_pattern.md.
const Container = styled.div`
  min-height: 100vh;
  background: #F9FAFB;
`;
const Content = styled.div`
  padding: 32px;
  @media (max-width: 768px) { padding: 12px 16px 20px; }
`;

/* ── 폰(≤768px) 전용 조각 (2026-11-30) ── */
const PhoneTitleRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
`;
const PhoneTabsWrap = styled.div`
  position: relative;
  & > div { margin-bottom: 10px !important; }
  &::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 11px;
    width: 28px;
    pointer-events: none;
    background: linear-gradient(to right, rgba(255,255,255,0), var(--pos-bg, #FFFFFF));
  }
`;
const PhoneDetailItem = styled.div`
  padding: 10px 12px;
  border-top: 1px solid #F1F4F8;
  font-size: 13px;
  color: #0A2540;
  .row2 { display: flex; justify-content: space-between; gap: 8px; margin-top: 2px; }
  .sub { font-size: 12px; color: #4B5563; }
`;
const FormGroup = styled.div`margin-bottom: 20px;`;
const FormLabel = styled.label`
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #4B5563;
  margin-bottom: 8px;
`;
const FormInput = styled.input`
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  transition: all 0.15s;
  &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
  &:disabled { background: #F9FAFB; color: #4B5563; cursor: not-allowed; }
  &::placeholder { color: #6B7280; }
`;
const FormSelect = styled.select`
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  background: white;
  cursor: pointer;
  transition: all 0.15s;
  &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
  &:disabled { background: #F9FAFB; color: #4B5563; cursor: not-allowed; }
`;
const FormTextArea = styled.textarea`
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  min-height: 100px;
  resize: vertical;
  transition: all 0.15s;
  &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
  &::placeholder { color: #6B7280; }
`;
const ModalButton = styled.button<{ variant?: 'primary' | 'secondary' | 'danger' }>`
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
  border: ${p => p.variant === 'primary' || p.variant === 'danger' ? 'none' : '1px solid #C7CED6'};
  background: ${p => p.variant === 'primary' ? '#635BFF' : p.variant === 'danger' ? '#EF4444' : 'white'};
  color: ${p => p.variant === 'primary' || p.variant === 'danger' ? 'white' : '#4B5563'};
  &:hover:not(:disabled) {
    background: ${p => p.variant === 'primary' ? '#5A51E6' : p.variant === 'danger' ? '#B91C1C' : '#F1F4F8'};
    transform: translateY(-1px);
  }
  &:disabled {
    background: ${p => p.variant === 'primary' ? '#A5A0FF' : p.variant === 'danger' ? '#FCA5A5' : '#F1F4F8'};
    color: ${p => (p.variant === 'primary' || p.variant === 'danger') ? 'rgba(255,255,255,0.7)' : '#6B7280'};
    cursor: not-allowed;
    transform: none;
  }
`;

/**
 * Shared seller-side Incoming Orders view used by:
 *  - Supplier Admin (`/pos/supplier/orders`)
 *  - Brand General (`/pos/brand/general/incoming-orders`)
 *  - Foodcourt General (`/pos/foodcourt/general/incoming-orders`)
 *
 * All three roles act as the SELLER receiving a PurchaseOrder from a buyer
 * (Restaurant / Brand / Foodcourt). The backend resolves seller scope from
 * the JWT, so the same `/api/seller-orders` endpoint serves all three —
 * we pass `sellerScope` only as a UI hint (currently unused server-side).
 */

type POStatus = 'submitted' | 'confirmed' | 'shipped' | 'delivered' | 'received' | 'cancelled' | 'pending_approval';

/** 이미 받은 주문이 다시 오너 승인 대기로 간 것 — 서버 utils/sellerVisibility.sellerHoldOf 그대로(2026-11-17). 읽기 전용. */
interface SellerHold {
  cause: 'seller_raise' | 'buyer_edit' | 'owner_revoke' | 'other' | string;
  since?: string | null;
  status_before?: string | null;
  total_before?: number | null;
  total_after?: number | null;
}

interface PeriodStats {
  totalRevenue: number | null;
  avgOrder: number | null;
  maxOrder: number | null;
  activeBuyers: number | null;
  avgConfirmHrs: number | null;
}
const EMPTY_PERIOD_STATS: PeriodStats = { totalRevenue: null, avgOrder: null, maxOrder: null, activeBuyers: null, avgConfirmHrs: null };
const LIST_PAGE_SIZE = 100;   // 서버 최대

/**
 * 기간(달력 날짜) → from/to. 하루의 시작·끝으로 넓힌다 — 그대로 쓰면 같은 날은 0초 구간이라 다 빠진다. 목록·통계 공용.
 *   하루의 경계는 날짜를 고른 시간대(판매자)로 잰다 — 브라우저 시간으로 재면 밤 주문이 빠진다(2026-12-26).
 *   null = 기간 제한 없음(«All») — 날짜 끝을 걸면 화면을 켜 둔 채 자정이 지났을 때 새 주문이 빠진다.
 */
function periodParams(range: { start?: string | null; end?: string | null } | null): URLSearchParams {
  const params = new URLSearchParams();
  if (range?.start) params.set('from', dayBoundsInTimezone(range.start, 'Asia/Kuala_Lumpur').start.toISOString());
  if (range?.end) params.set('to', dayBoundsInTimezone(range.end, 'Asia/Kuala_Lumpur').end.toISOString());
  return params;
}

// 2026-12-12 설계 §5-3 — 첫 탭 «할 일»(우리가 아직 손댈 주문) · shipped 탭 자리에 «고객 확인 대기»(delivered)
type TabKey = 'todo' | 'submitted' | 'confirmed' | 'delivered' | 'received' | 'cancelled' | 'all';

interface IncomingOrderItem {
  id: number;
  ingredient_id: number;
  description?: string | null;
  quantity_ordered: number | string;
  unit?: string | null;
  // 주문 시점 용량 스냅샷 «10 kg/BOX» (2026-09-11) — 판매자가 몇 kg 들이 몇 박스인지 바로 읽게
  base_quantity?: number | string | null;
  base_unit?: string | null;
  unit_price?: number | string | null;
  ingredient?: { id: number; name: string; unit: string } | null;
  // Supplier's own sale-product identity — shown to the seller so they recognise
  // their product/code (buyer's internal name is only a reference). P0-3.
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  // 품목별 발송 표시 (2026-10-08) — null = 아직 안 보냄. is_service = 배송 없는 줄(서버 판정)
  shipped_at?: string | null;
  is_service?: boolean;
  // 브랜드 재고 부족(2026-11-03 phase2 §5-2 · 서버 utils/sellerStockPool) — 이 줄 차례에 남아 있던 양·못 채우는 양(주문 단위)
  stock_tracked?: boolean;
  stock_short_units?: number;
  stock_available_units?: number | null;
  // 출고 뒤 수량 정정(2026-11-07) — 이미 받은 양(주문 단위)·줄 금액
  quantity_received?: number | string | null;
  line_total?: number | string | null;
  // 반품(2026-11-17) — 승인 합 · 신청 합 · 아직 반품할 수 있는 양(서버 services/poReturnDeduction.attachReturnState)
  returned_qty?: number;
  return_pending_qty?: number;
  returnable_qty?: number;
}

interface IncomingOrderRow {
  id: number;
  po_number: string;
  buyer_name?: string | null;
  buyer_entity_type?: string | null;
  buyer_entity_id?: number | null;
  buyer?: { id?: number; type?: string; name?: string; email?: string } | null;
  status: POStatus | string;
  /** 오너 승인 대기(hold) — 있으면 판매자는 읽기만(서버가 동작을 409 로 막는다) */
  seller_hold?: SellerHold | null;
  // 결제 상태는 주문 상태와 **따로** 본다 (2026-09-07). 응답에 이미 실려 온다(`po.toJSON()`).
  payment_status?: 'unpaid' | 'paid' | 'refunded' | string | null;
  /** 서버 판정 — per_order(건별) · monthly(월 정산서) · internal(직영 · 결제 없음) (2026-12-12 설계 §6-1) */
  payment_mode?: 'per_order' | 'monthly' | 'internal' | string | null;
  shipped_at?: string | null;
  // 배송이 없는 주문(서비스/기타만 담김) — 서버 utils/orderFulfillment 단일 판정. 2026-09-13
  is_service_only?: boolean;
  // 배송 대상인데 아직 안 보낸 줄 수 (2026-10-08 품목별 발송 — 서버가 센다)
  unshipped_count?: number;
  /** 지금 재고로 못 채우는 미발송 줄 수(브랜드 판매자만) */
  stock_short_count?: number;
  auto_receive_at?: string | null;
  /** 출고 뒤 «실제 보낸 양으로 정정» 가능 여부 — 서버 utils/poAmend.sellerCorrectionBlock 판정 그대로(2026-11-07) */
  can_correct?: boolean;
  correct_blocked?: { code: string; message: string } | null;
  trade_invoice?: { id: number; invoice_number: string; status: string; total_amount: number | string } | null;
  /** 반품 가능 여부 — 서버 utils/poAmend.returnMoneyBlock 판정 그대로(2026-11-17 · 결제된 주문은 막힘) */
  can_return?: boolean;
  return_blocked?: { code: string; message: string } | null;
  /** 승인돼 청구에서 뺀 반품 합 */
  returned_amount?: number | string | null;
  /** 반품 정산 방식 — 'deduct'(결제 전 · 청구서에서 뺌) | 'refund'(결제 후 · 환불) (2026-11-23 utils/poAmend.returnSettlement) */
  return_settlement?: 'deduct' | 'refund' | null;
  /** 구매자 반품 신청 중 건수 */
  pending_return_count?: number;
  /** 구매자 부족 신고 → 우리 확인 (2026-12-25 D63 · 서버 services/poShortClaim.attachShortClaim) */
  short_claim?: SellerShortClaim | null;
  /** 환불 요약(결제 후 반품) */
  refund?: { pending_amount: number; sent_amount: number; confirmed_amount: number; status: 'pending' | 'sent' | 'confirmed' | null; disputed: boolean } | null;
  /** 판매자 주문 취소 가능 여부 — 서버 utils/poAmend.sellerCancelBlock 판정 그대로(2026-11-23) */
  can_cancel?: boolean;
  /** 일부 배송 때 남은 몫을 이어진 주문으로 뗄 수 있나 — 서버 utils/poAmend.splitBlock 판정 그대로(2026-12-25) */
  can_split?: boolean;
  split_blocked?: { code: string; message?: string } | null;
  split_next_number?: string | null;
  split_root?: SplitOrderRef | null;
  split_children?: SplitOrderRef[] | null;
  cancel_blocked?: { code: string; message: string } | null;
  cancelled_reason?: string | null;
  cancelled_at?: string | null;
  item_count?: number;
  items?: IncomingOrderItem[];
  total_amount?: number | string | null;
  subtotal?: number | string | null;
  /** 배송비 · 수령 방식 · 판매자 면제 (2026-11-20) */
  delivery_fee?: number | string | null;
  delivery_method?: 'delivery' | 'pickup' | null;
  delivery_fee_waived?: boolean | number | null;
  currency?: string;
  created_at?: string | null;
  /** 발주일 — 구매자가 보낸 시각(서버 utils/poOrderedAt) */
  ordered_at?: string | null;
  expected_delivery_date?: string | null;
  delivery_address?: string | null;
  tracking_info?: any;
}

/** 판매자 창(주문 추가·품목 수정) 배송비 미리보기 — 서버 deliveryPreviewFor (2026-11-20 Fable 설계 D7) */
interface SellerDeliveryPreview {
  terms: DeliveryTerms | null;
  zone_name: string | null;
  method?: 'delivery' | 'pickup';
  fee_waived?: boolean;
  fee_now?: number;
  subtotal_now?: number;
}

/** 품목 수정 모달이 고르는 판매자 카탈로그 상품 (서버가 구매자 연결까지 걸러서 준다) */
interface AmendProduct {
  ingredient_seller_product_id: number;
  /** 매장이 아직 담지 않은 배포 상품 — 주문 때 서버가 매장 «카탈로그에서 담기» 를 대신한다(2026-09-30).
   *  화면 안에서는 ingredient_seller_product_id 자리에 −brand_product_id 로 둔다(고르기 키). */
  link_brand_product_id?: number | null;
  name: string | null;
  unit_price: number;
  unit: string | null;
  min_order_quantity: number | null;
}

/** 주문을 넣어 줄 수 있는 구매자 */
interface CreateBuyer {
  entity_type: string;
  entity_id: number;
  name: string;
  status?: string;
}

/** 모달에서 편집 중인 한 줄 */
interface AmendLine {
  key: string;
  ingredient_seller_product_id: number | null;
  quantity_ordered: string;
  // 원래 줄이면 그 줄 번호와 고른 옵션 조정액 — 같은 상품으로 남으면 서버가 옵션을 이어 붙인다(2026-10-15)
  item_id?: number;
  orig_seller_product_id?: number | null;
  option_adjustment?: number;
}

interface SellerOrderStats {
  pending?: number;
  confirmed?: number;
  shipped?: number;
  received_this_month?: number;
  /** 지금 재고로 다 못 보내는 열린 주문 수(브랜드 판매자만 · phase2 §5-2) */
  stock_short?: number;
  /** 구매자 부족 신고 확인 대기 */
  short_claims?: number;
}

interface IncomingOrdersViewProps {
  sellerScope: 'supplier' | 'brand' | 'foodcourt';
  i18nNamespace: 'supplier' | 'brand' | 'foodcourt';
}

const Subtitle = styled.div`
  color: #4B5563;
  font-size: 14px;
  margin-top: 4px;
`;

// Sprint 6: Inline copies of Restaurant LiveOrders styled components
// (avoids cross-chunk circular dep that caused TDZ runtime crash).
const AudioToggleButton = styled.button<{ enabled: boolean }>`
  width: 40px;
  height: 40px;
  border-radius: 8px;
  border: none;
  cursor: pointer;
  transition: all 0.15s;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  background: ${props => props.enabled ? '#635BFF' : '#C7CED6'};
  img { width: 22px; height: 22px; filter: ${props => props.enabled ? 'invert(1)' : 'opacity(0.4)'}; }
  &:hover { opacity: 0.85; }
`;

const FilterToolbar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 24px;
  flex-wrap: wrap;
  & > div:first-child > div { margin-bottom: 0 !important; }
  @media (max-width: 768px) { gap: 8px; }
`;

const RLStatusTabs = styled.div`
  /* 2026-11-10 전 역할 통일(R4): 공용 탭(Common/TabComponents·UI/Tabs)과 같은 «한 줄 + 그 줄만 밀기».
     06-15 의 «태블릿 줄바꿈»은 폰에서 2줄로 접히고 밑줄이 어긋나 공용 탭과 함께 바꿨다. */
  display: flex;
  gap: 24px;
  margin-bottom: 32px;
  border-bottom: 1px solid #C7CED6;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  &::-webkit-scrollbar { display: none; }

  & > * { flex-shrink: 0; white-space: nowrap; }

  @media (max-width: 768px) { gap: 16px; margin-bottom: 24px; }
  @media (max-width: 480px) { gap: 12px; margin-bottom: 20px; }
`;

const RLStatusTab = styled.button<{ active?: boolean }>`
  padding: 12px 0;
  background: none;
  border: none;
  font-size: 14px;
  font-weight: 500;
  color: ${props => props.active ? '#635BFF' : '#4B5563'};
  cursor: pointer;
  position: relative;
  transition: all 0.15s;
  white-space: nowrap;
  flex-shrink: 0;
  &:hover { color: #635BFF; }
  &::after {
    content: '';
    position: absolute;
    bottom: -1px;
    left: 0;
    right: 0;
    height: 2px;
    background: ${props => props.active ? '#635BFF' : 'transparent'};
    transition: all 0.15s;
  }
`;

const RLTabBadge = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  margin-left: 8px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
`;

const StatisticsBar = styled.div`
  background: #F1F4F8;
  border-radius: 8px;
  border: 1px solid #C7CED6;
  padding: 12px 20px;
  margin: 16px 0;
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  font-size: 13px;
  color: #4B5563;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  @media (max-width: 768px) { gap: 10px; padding: 10px 14px; font-size: 11px; }
`;

const StatItem = styled.span`
  white-space: nowrap;
  strong { color: #0A2540; font-weight: 600; margin-left: 4px; }
`;

const NewDot = styled.span`
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #DC2626;
  margin-right: 6px;
  animation: redBlink 1.2s infinite;
  @keyframes redBlink {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.5; transform: scale(1.2); }
  }
`;

const NewBadge = styled.span`
  display: inline-block;
  padding: 2px 8px;
  background: #DC2626;
  color: white;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.5px;
`;

const BuyerType = styled.span`
  font-size: 9px;
  padding: 2px 6px;
  background: #F1F4F8;
  color: #4B5563;
  border-radius: 999px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
`;

const InfoLine = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #4B5563;
  margin-top: 6px;
  & .icon { font-size: 13px; flex-shrink: 0; line-height: 1; }
  & .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
`;

const CarrierChip = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  background: #EEF2FF;
  border: 1px solid #635BFF;
  border-radius: 999px;
  color: #4338CA;
  font-size: 11px;
  font-weight: 600;
  text-decoration: none;
  &:hover { background: #DDD6FE; }
`;

const TimeAgoText = styled.div`
  font-size: 11px;
  color: #6B7280;
`;

type TimeAgoT = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;
function timeAgo(iso: string | null | undefined, tf: TimeAgoT): string {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return tf('orders.timeAgo.justNow', 'just now');
  if (diff < 3600) return tf('orders.timeAgo.minutes', '{{n}}m ago', { n: Math.floor(diff / 60) });
  if (diff < 86400) return tf('orders.timeAgo.hours', '{{n}}h ago', { n: Math.floor(diff / 3600) });
  return tf('orders.timeAgo.days', '{{n}}d ago', { n: Math.floor(diff / 86400) });
}

// 단계별 색상 — Restaurant LiveOrders / Reservation 패턴과 일치.
// 대기(주황) → 진행(파랑) → 완료(녹색) / 취소(빨강).
const StatusVariantMap: Record<string, 'success' | 'warning' | 'error' | 'info' | 'default'> = {
  submitted: 'warning',      // 대기 — seller 가 confirm 해야
  // 2026-11-19 Irene «컨펌만 하고 배송전인데 상태 색상이 배송완료랑 같아서 헷갈려» —
  //   확정(아직 안 보냄)은 회색 + «아직 안 보냄» 한 줄. 파랑은 보낸 뒤(배송 중·배송 완료)만.
  confirmed: 'default',      // seller 수락 — 아직 출고 전
  shipped: 'info',           // 배송 중 — 진행
  delivered: 'info',         // 도착 — buyer 가 received 마크 대기
  received: 'success',       // 완료
  partial_received: 'warning',
  cancelled: 'error',
  draft: 'info',
  pending_approval: 'warning'   // 이미 받은 주문의 오너 승인 대기(2026-11-17) — 호박색
};

/**
 * 판매자 관점의 주문 상태 라벨 (2026-09-07 Irene 지시).
 *
 * 왜 그냥 `status` 를 못 쓰나: `received` 는 **구매자** 가 "받았다"고 찍은 것이다.
 *   파는 쪽에서 보면 그 시점에 거래가 **끝난 것**이라 "완료" 로 읽혀야 하는데,
 *   화면이 원문 그대로 "Received" 를 띄워 판매자에게 이상하게 보였다.
 *   (Irene: "배송완료 뒤에 recived가 상태표시는 이상해. 브랜드제너럴에게는 완료가 되어야지")
 * 그 외 단계는 뜻이 같으므로 그대로 둔다.
 */
function sellerStatusKey(status: string, row?: { unshipped_count?: number }): string {
  // 2026-12-12 — 일부만 보낸 shipped 는 «일부 배송»(전량은 곧바로 «고객 확인 대기» 가 된다)
  if (status === 'shipped' && row && (row.unshipped_count || 0) > 0) return 'partlyDelivered';
  if (status === 'received') return 'completed';
  if (status === 'partial_received') return 'partiallyCompleted';
  if (status === 'pending_approval') return 'awaitingOwner';
  return status;
}

/*
 * 결제 상태는 **주문 상태와 따로** 보여준다 (레스토랑 관리자 화면과 같은 방식).
 *   `purchase_orders.payment_status` = 'unpaid' | 'paid' | 'refunded'.
 *   2026-12-12: 월 정산·직영은 회색 «월 정산»·«직영 · 결제 없음» — 판정 sellerPaymentTag(sellerOrderActions.ts) 한 곳.
 */

const TAB_KEYS: TabKey[] = ['todo', 'submitted', 'confirmed', 'delivered', 'received', 'cancelled', 'all'];

function asNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// Sprint 5: simple notification sound (Web Audio API — no asset load)
function playSellerChime() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);       // A5
    osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.12); // E6
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
    setTimeout(() => { try { ctx.close(); } catch {} }, 600);
  } catch (e) {
    // ignore — audio context not available
  }
}

const IncomingOrdersView: React.FC<IncomingOrdersViewProps> = ({ sellerScope, i18nNamespace }) => {
  const canWrite = useManagerAccess().canEdit('operations'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { user, canAccessRoute } = useAuth();
  // 주문 화면은 «보낼 일», 결제는 청구서 화면 «받을 돈» 보기(2026-12-12 설계 §6-2) — 못 들어가는 역할이면 링크 없음
  const paymentsHref = (() => {
    const href = sellerScope === 'brand' ? '/pos/brand/trade-invoices?view=collect'
      : sellerScope === 'foodcourt' ? '/pos/foodcourt/trade-invoices?view=collect'
        : '/pos/supplier/trade-invoices?status=pending_payment';
    try { return canAccessRoute(href.split('?')[0]) ? href : null; } catch { return null; }
  })();

  // 발주서 인쇄본 URL — **공급업체는 전용 경로**를 쓴다. 공급업체 계정에 허용된 경로는
  // `/pos/supplier/*` 뿐이라(AuthContext ROLE_ROUTES) 구매자 경로를 열면 목록으로 튕겼다.
  // 브랜드/푸드코트 판매자는 구매자 경로가 원래 허용돼 있어 기존 URL 을 유지한다. (2026-08-27)
  const printUrlFor = (poId: number | string) =>
    user?.role === 'Supplier Admin'
      ? `/pos/supplier/orders/${poId}/print`
      : `/pos/purchase-orders/${poId}/print?as=seller`;
  // Use 'supplier' namespace for shared keys — Brand/Foodcourt pages still
  // re-use the supplier orders namespace so we don't duplicate strings.
  const { t } = useTranslation([i18nNamespace, 'supplier', 'common']);

  // URL ?tab=<key> 동기화 — 다른 페이지(Suppliers / Trade Invoices 등)와 동일 패턴
  const [rawTab, setActiveTab] = useTabParam<TabKey>('todo');
  // 옛 즐겨찾기(?tab=shipped 등) — 목록에 없는 값이면 «할 일» 로 본다
  const activeTab: TabKey = (TAB_KEYS as string[]).includes(rawTab) ? rawTab : 'todo';
  // 주문 준비 보드(2026-11-05 Fable 판정 .claude/fable-verdict-20261105-bg-order-kds.md) — «보드 / 목록» 보기 전환.
  //   기기마다 마지막 선택을 기억(처음은 목록 — 지금 쓰는 사람 화면이 갑자기 안 바뀌게).
  const viewKey = `incomingOrders.view.${sellerScope}`;
  // 부족 신고만 보기 (2026-12-25) — 할 일의 «부족 신고» 링크(?short_claim=open)가 여기로 온다. 목록에서만 보인다.
  const [claimOnly, setClaimOnly] = useState(() => new URLSearchParams(window.location.search).get('short_claim') === 'open');
  const [viewMode, setViewMode] = useState<'list' | 'board'>(() => {
    if (claimOnly) return 'list';
    try { return localStorage.getItem(viewKey) === 'board' ? 'board' : 'list'; } catch { return 'list'; }
  });
  const changeViewMode = (m: 'list' | 'board') => {
    setViewMode(m);
    try { localStorage.setItem(viewKey, m); } catch { /* 저장 못 해도 화면은 바뀐다 */ }
  };
  // 보드는 자기 자료를 따로 불러온다 — 이 숫자가 바뀌면 다시 불러온다(목록 새로고침·실시간 신호와 같이)
  const [boardReloadKey, setBoardReloadKey] = useState(0);
  const [rows, setRows] = useState<IncomingOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [stats, setStats] = useState<SellerOrderStats>({});
  const [counts, setCounts] = useState<Record<TabKey, number>>({
    todo: 0, submitted: 0, confirmed: 0, delivered: 0, received: 0, cancelled: 0, all: 0
  });

  // Modal state
  const [confirmModalRow, setConfirmModalRow] = useState<IncomingOrderRow | null>(null);
  const [shipModalRow, setShipModalRow] = useState<IncomingOrderRow | null>(null);
  // 'ship' = 새 발송(POST /ship · 품목 체크) / 'tracking' = 최근 발송의 운송 정보만 고침(PUT /tracking)
  const [shipMode, setShipMode] = useState<'ship' | 'tracking'>('ship');
  // 줄별 «이번에 보낼 양»(친 글자 · 안 건드린 줄은 전량) · 남은 것 처리 (2026-12-25)
  const [shipQty, setShipQty] = useState<Record<number, string>>({});
  const [shipRest, setShipRest] = useState<ShipRest>({ remainder: 'later', expectedDate: '', reason: '' });
  const [rejectModalRow, setRejectModalRow] = useState<IncomingOrderRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 품목 수정(amend) — 출고 전 주문의 줄을 판매자가 고친다.
  // 🔒 총액은 구매자가 승인한 금액을 넘길 수 없다(서버가 막고, 여기서도 저장 버튼을 잠근다).
  const [amendModalRow, setAmendModalRow] = useState<IncomingOrderRow | null>(null);
  const [amendLines, setAmendLines] = useState<AmendLine[]>([]);
  const [amendProducts, setAmendProducts] = useState<AmendProduct[]>([]);
  const [amendReason, setAmendReason] = useState('');
  const [amendLoading, setAmendLoading] = useState(false);
  const [amendOriginalTotal, setAmendOriginalTotal] = useState(0);
  // 총액 인상 — 저장 전 확인 1번 · 오너 승인 매장이면 승인 대기로 간다(2026-10-15 Irene «수정이 자유로워야»)
  const [amendRaiseNeedsApproval, setAmendRaiseNeedsApproval] = useState(false);
  const [amendRaiseConfirmOpen, setAmendRaiseConfirmOpen] = useState(false);
  const [amendPendingNotice, setAmendPendingNotice] = useState(false);
  // 배송비 3줄(품목·배송비·총액) · «이 주문은 배송비 없이» (2026-11-20 Fable 설계 §4-2)
  const [amendDelivery, setAmendDelivery] = useState<SellerDeliveryPreview | null>(null);
  const [amendWaive, setAmendWaive] = useState(false);
  // 서버가 TOTAL_EXCEEDS 로 돌려준 실제 앞뒤 총액(미리보기가 어긋났을 때의 안전망 · D9)
  const [amendServerRaise, setAmendServerRaise] = useState<{ before: number; after: number } | null>(null);
  // 출고 뒤 «실제 보낸 양으로 정정» (2026-11-07 Fable 설계 post-delivery-amend §4) — 줄이기만 · 사유 필수
  const [correctRow, setCorrectRow] = useState<IncomingOrderRow | null>(null);
  const [correctItems, setCorrectItems] = useState<IncomingOrderItem[]>([]);
  const [correctQty, setCorrectQty] = useState<Record<number, string>>({});
  const [correctReason, setCorrectReason] = useState('');
  const [correctLoading, setCorrectLoading] = useState(false);
  const [correctDeliveryFee, setCorrectDeliveryFee] = useState(0);
  const [correctConfirmOpen, setCorrectConfirmOpen] = useState(false);
  const [correctSavedOpen, setCorrectSavedOpen] = useState(false);

  // 주문 추가(판매자가 구매자 대신) — 상품 후보는 구매자를 고른 뒤에야 정해진다.
  const [createOpen, setCreateOpen] = useState(false);
  const [createBuyers, setCreateBuyers] = useState<CreateBuyer[]>([]);
  const [createBuyerId, setCreateBuyerId] = useState<number | null>(null);
  const [createLines, setCreateLines] = useState<AmendLine[]>([]);
  const [createProducts, setCreateProducts] = useState<AmendProduct[]>([]);
  const [createNotes, setCreateNotes] = useState('');
  const [createLoading, setCreateLoading] = useState(false);
  const [createDelivery, setCreateDelivery] = useState<SellerDeliveryPreview | null>(null);
  const [createWaive, setCreateWaive] = useState(false);

  // Ship form
  const [carrier, setCarrier] = useState('');
  const [carrierCode, setCarrierCode] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [estArrival, setEstArrival] = useState('');
  const [shipNotes, setShipNotes] = useState('');

  // Sprint 5: carriers catalog
  const [carriers, setCarriers] = useState<Array<{ id: number; code: string; name: string; tracking_url_template: string | null }>>([]);
  useEffect(() => {
    (async () => {
      try {
        const token = getAuthToken();
        const res = await fetch('/api/carriers', { headers: { 'Authorization': `Bearer ${token}` } });
        const data = await res.json();
        if (res.ok && data.success) setCarriers(Array.isArray(data.data) ? data.data : []);
      } catch (e) { /* ignore */ }
    })();
  }, []);

  // Reject form
  const [rejectReason, setRejectReason] = useState('');

  // Sprint 5: detail drawer (PO items + DeliveryTimeline)
  const [detailRow, setDetailRow] = useState<IncomingOrderRow | null>(null);
  const [detailFull, setDetailFull] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [detailReturns, setDetailReturns] = useState<any[]>([]);
  /** 상세 창을 «반품·환불 자리» 로 열기(폰 카드의 «Review return»·«Refund») */
  const [detailFocus, setDetailFocus] = useState<'short' | 'returns' | 'refund' | null>(null);
  // 반품 (2026-11-17) — 판매자 직접 반품 창 · 승인/거절 확인 창 · 끝난 뒤 알림
  const [returnTarget, setReturnTarget] = useState<SellerReturnTarget | null>(null);
  const [returnNote, setReturnNote] = useState<string | null>(null);
  const [approveRid, setApproveRid] = useState<number | null>(null);
  const [rejectRid, setRejectRid] = useState<number | null>(null);
  const [rejectText, setRejectText] = useState('');
  const [returnActionError, setReturnActionError] = useState<string | null>(null);
  // 판매자 주문 취소 (2026-11-23) · 정정 «전부 0» → 취소 안내 · 환불 칸 다시 읽기 신호
  const [cancelTarget, setCancelTarget] = useState<SellerCancelTarget | null>(null);
  const [correctNoLines, setCorrectNoLines] = useState(false);
  const [refundReload, setRefundReload] = useState(0);

  // Sprint 6: must be declared BEFORE fetchList — useCallback deps array
  // reads `dateRange` at definition time. Declaring later → TDZ at component
  // first render ("Cannot access X before initialization").
  const [newPoIds, setNewPoIds] = useState<Set<number>>(new Set());
  // 기본 기간 = 'all'. 입고 발주(B2B)는 며칠씩 대기하는 저빈도 주문이라 '오늘'로 좁히면
  // 탭 카운트(/stats=전체)는 7건인데 목록(created_at=오늘)은 0건이 되어 "숫자만 뜨고 내역 안 나옴".
  // 카운트가 전체 기준이므로 목록 기본도 전체로 맞춰 일치시킨다. (사용자는 필터로 좁힐 수 있음)
  const [activePeriod, setActivePeriod] = useState<PeriodType>('all');
  const [dateRange, setDateRange] = useState(() => calculatePeriodDateRange('all', 'Asia/Kuala_Lumpur'));
  const [isCustomDateRange, setIsCustomDateRange] = useState(false);
  const periodIsDefault = activePeriod === 'all' && !isCustomDateRange;
  const queryRange = periodIsDefault ? null : dateRange;   // 목록·통계에 거는 기간(«All» = 제한 없음)
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('seller_sound_enabled') !== 'false');

  const openDetail = async (row: IncomingOrderRow, focus: 'short' | 'returns' | 'refund' | null = null) => {
    setDetailFocus(focus);
    setDetailRow(row);
    setDetailFull(null);
    setDetailLoading(true);
    setDetailReturns([]);
    try {
      const token = getAuthToken();
      const [poRes, retRes] = await Promise.all([
        fetch(`/api/seller-orders/${row.id}`, { headers: { 'Authorization': `Bearer ${token}` } }),
        fetch(`/api/seller-orders/${row.id}/returns`, { headers: { 'Authorization': `Bearer ${token}` } })
      ]);
      const poData = await poRes.json();
      const retData = await retRes.json();
      if (poRes.ok && poData.success) setDetailFull(poData.data);
      if (retRes.ok && retData.success) setDetailReturns(Array.isArray(retData.data) ? retData.data : []);
    } catch (err) {
      console.error('Failed to load PO detail:', err);
    } finally {
      setDetailLoading(false);
    }
  };
  /** 이어진 주문 열기 — 목록에 없을 수 있어(다른 탭) 그 주문을 읽어 상세로 연다 */
  const openLinked = async (ref: SplitOrderRef) => {
    const here = rows.find(r => r.id === ref.id);
    if (here) { openDetail(here); return; }
    try {
      const r = await fetch(`/api/seller-orders/${ref.id}`, { headers: { 'Authorization': `Bearer ${getAuthToken()}` } });
      const d = await r.json();
      if (r.ok && d.success) openDetail({ ...d.data, buyer_name: d.data.buyer?.name || null });
    } catch (err) { console.error('Failed to open linked order:', err); }
  };
  const closeDetail = () => { setDetailRow(null); setDetailFull(null); setDetailReturns([]); setDetailFocus(null); };
  // «Review return»·«Refund» 로 열었으면 그 자리로 굴린다
  useEffect(() => {
    if (!detailFocus || !detailFull) return;
    const id = window.setTimeout(() => {
      document.getElementById(`seller-detail-${detailFocus}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(id);
  }, [detailFocus, detailFull]);

  const reloadReturns = async () => {
    if (!detailRow) return;
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/seller-orders/${detailRow.id}/returns`, { headers: { 'Authorization': `Bearer ${token}` } });
      const d = await r.json();
      if (r.ok && d.success) setDetailReturns(Array.isArray(d.data) ? d.data : []);
    } catch { /* ignore */ }
  };

  // 승인 = 재고 되돌림 + 청구서에서 금액 차감(서버). 확인은 공용 ConfirmModal(window.confirm 금지).
  const approveReturn = async (rid: number) => {
    if (!detailRow) return;
    setReturnActionError(null);
    const token = getAuthToken();
    const r = await fetch(`/api/seller-orders/${detailRow.id}/returns/${rid}/approve`, {
      method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.success) { reloadReturns(); refreshAll(); openDetail(detailRow); setRefundReload(x => x + 1); }
    else setReturnActionError(d.message || 'Failed to approve return');
  };
  const rejectReturn = async (rid: number, reason: string) => {
    if (!detailRow || !reason.trim()) return;
    setReturnActionError(null);
    const token = getAuthToken();
    const r = await fetch(`/api/seller-orders/${detailRow.id}/returns/${rid}/reject`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason.trim() })
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.success) reloadReturns();
    else setReturnActionError(d.message || 'Failed to reject return');
  };

  // 목록 쪽 — 탭·기간이 바뀌면 저절로 1쪽(열쇠가 달라짐). 되돌리는 효과를 따로 두면 두 번 읽는다.
  const listKey = `${claimOnly ? 'claims' : activeTab}|${queryRange?.start || ''}|${queryRange?.end || ''}`;
  const [pageAt, setPageAt] = useState({ key: '', page: 1 });
  const page = pageAt.key === listKey ? pageAt.page : 1;
  // 기간 통계 — 그 기간에 들어온 주문 전부(취소만 뺌). 탭·쪽과 무관하게 서버(/stats period)가 계산한다.
  //   화면에 받아 둔 줄로 다시 더하지 않는다 — 탭·쪽에 잘려 금액이 모자랐다(2026-12-22). null = 못 읽음(«-»).
  const [periodStats, setPeriodStats] = useState<PeriodStats>(EMPTY_PERIOD_STATS);
  const [listTotal, setListTotal] = useState({ total: 0, totalPages: 1 });
  // 탭·기간을 빨리 바꾸면 늦게 온 옛 응답이 새 것을 덮지 않게 — 마지막 요청만 받는다
  const listSeq = useRef(0);
  const statsSeq = useRef(0);

  const fetchList = useCallback(async (status: TabKey) => {
    const seq = ++listSeq.current;
    setLoading(true);
    try {
      const token = getAuthToken();
      const params = periodParams(queryRange);
      if (claimOnly) params.set('short_claim', 'open');
      else if (status !== 'all') params.set('status', status);
      else params.set('exclude_cancelled', '1');
      params.set('limit', String(LIST_PAGE_SIZE));
      params.set('page', String(page));
      const res = await fetch(`/api/seller-orders?${params.toString()}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (seq !== listSeq.current) return;
      if (!res.ok || !data.success) {
        setRows([]);
        setListTotal({ total: 0, totalPages: 1 });
        return;
      }
      const totalPages = Math.max(1, Number(data.pagination?.totalPages) || 1);
      setListTotal({ total: Number(data.pagination?.total) || 0, totalPages });
      // 처리하고 나니 마지막 쪽이 비었다 — 남은 마지막 쪽으로
      if (page > totalPages) { setPageAt({ key: listKey, page: totalPages }); return; }
      // Sprint 6: normalize buyer object → buyer_name + item_count
      const list = Array.isArray(data.data) ? data.data : [];
      const normalized = list.map((p: any) => ({
        ...p,
        buyer_name: p.buyer?.name || p.buyer_name || null,
        buyer_entity_type: p.buyer?.type || p.entity_type || null,
        buyer_entity_id: p.buyer?.id || p.entity_id || null,
        item_count: Array.isArray(p.items) ? p.items.length : (p.item_count ?? 0)
      }));
      setRows(normalized);
    } catch (err) {
      console.error('Failed to fetch incoming orders:', err);
      if (seq === listSeq.current) setRows([]);
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, [queryRange, page, listKey, claimOnly]);

  const fetchStats = useCallback(async () => {
    const seq = ++statsSeq.current;
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/stats?${periodParams(queryRange).toString()}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (seq !== statsSeq.current) return;
      if (!res.ok || !data.success) { setPeriodStats(EMPTY_PERIOD_STATS); return; }
      const payload = data.data || {};
      setPeriodStats({
        totalRevenue: payload.period?.total_revenue ?? null,
        avgOrder: payload.period?.avg_order ?? null,
        maxOrder: payload.period?.max_order ?? null,
        activeBuyers: payload.period?.active_buyers ?? null,
        avgConfirmHrs: payload.period?.avg_confirm_hours ?? null
      });
      setStats({
        pending: payload.pending ?? payload.submitted ?? 0,
        confirmed: payload.confirmed ?? 0,
        shipped: payload.shipped ?? 0,
        received_this_month: payload.received_this_month ?? payload.received ?? 0,
        stock_short: payload.stock_short ?? 0,
        short_claims: payload.short_claims ?? 0
      });
      if (payload.counts) {
        const c = {
          submitted: payload.counts.submitted ?? 0,
          confirmed: payload.counts.confirmed ?? 0,
          delivered: payload.counts.delivered ?? 0,
          received: payload.counts.received ?? 0,
          cancelled: payload.counts.cancelled ?? 0
        };
        const shippedN = payload.counts.shipped ?? 0;   // 탭은 없지만(«할 일»·«전체» 에 보임) 전체 합에는 든다
        setCounts({ ...c, todo: payload.counts.todo ?? 0, all: c.submitted + c.confirmed + shippedN + c.delivered + c.received });
      }
    } catch (err) {
      console.error('Failed to fetch seller order stats:', err);
      if (seq === statsSeq.current) setPeriodStats(EMPTY_PERIOD_STATS);
    }
  }, [queryRange]);

  useEffect(() => {
    fetchList(activeTab);
  }, [activeTab, fetchList]);

  // (newPoIds / activePeriod / dateRange / isCustomDateRange / soundEnabled
  // declarations were moved above fetchList to satisfy TDZ ordering — see comment there.)

  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    localStorage.setItem('seller_sound_enabled', String(soundEnabled));
  }, [soundEnabled]);

  const fetchListRef = useRef(fetchList);
  const fetchStatsRef = useRef(fetchStats);
  useEffect(() => { fetchListRef.current = fetchList; fetchStatsRef.current = fetchStats; }, [fetchList, fetchStats]);
  const activeTabRef = useRef(activeTab);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);

  // Resolve seller_id from user (sellerScope already known via prop)
  const sellerId = useMemo<number | null>(() => {
    if (!user) return null;
    if (sellerScope === 'supplier') {
      // Supplier Admin: user has supplier_company_id
      const sid = (user as any).supplier_company_id ?? (user as any).supplierCompanyId;
      return sid ? parseInt(String(sid), 10) : null;
    }
    if (sellerScope === 'brand') {
      const bid = (user as any).brand_id ?? (user as any).brandId;
      return bid ? parseInt(String(bid), 10) : null;
    }
    if (sellerScope === 'foodcourt') {
      const fid = (user as any).foodcourt_id ?? (user as any).foodcourtId;
      return fid ? parseInt(String(fid), 10) : null;
    }
    return null;
  }, [user, sellerScope]);

  useEffect(() => {
    if (!user || sellerId == null) return;
    const sock: Socket = io('/orders', { transports: ['websocket', 'polling'], withCredentials: true, auth: { token: getAuthToken() } });
    sock.on('connect', () => {
      sock.emit('join-seller', { seller_type: sellerScope, seller_id: sellerId });
    });
    const refresh = () => {
      fetchListRef.current(activeTabRef.current);
      fetchStatsRef.current();
      setBoardReloadKey(k => k + 1);
    };
    sock.on('seller-order-created', (payload: any) => {
      if (soundEnabledRef.current) playSellerChime();
      if (payload?.id) {
        setNewPoIds(prev => {
          const next = new Set(prev);
          next.add(payload.id);
          return next;
        });
        // Decay highlight after 12s
        setTimeout(() => {
          setNewPoIds(prev => {
            const next = new Set(prev);
            next.delete(payload.id);
            return next;
          });
        }, 12000);
      }
      refresh();
      window.dispatchEvent(new Event('refreshBadgeCounts'));
    });
    sock.on('seller-order-updated', () => {
      refresh();
      window.dispatchEvent(new Event('refreshBadgeCounts'));
    });
    return () => { sock.disconnect(); };
  }, [user, sellerId, sellerScope]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter(r =>
      (r.buyer_name || '').toLowerCase().includes(term) ||
      (r.po_number || '').toLowerCase().includes(term)
    );
  }, [rows, search]);

  const formatMoney = (amount: number | string | null | undefined, currency?: string) => {
    if (amount == null) return '-';
    const n = Number(amount);
    if (!Number.isFinite(n)) return '-';
    return formatCurrency(n, currency || 'MYR');
  };
  // 오너 승인 대기(hold) 원인 한 줄 — 서버 seller_hold.cause 그대로(2026-11-17)
  const holdLine = (h: SellerHold, currency?: string): string => {
    if (h.cause === 'seller_raise' && h.total_before != null && h.total_after != null) {
      return tNs('orders.hold.seller_raise', 'You raised the total {{from}} → {{to}}')
        .replace('{{from}}', formatMoney(h.total_before, currency)).replace('{{to}}', formatMoney(h.total_after, currency));
    }
    if (h.cause === 'buyer_edit') return tNs('orders.hold.buyer_edit', 'The buyer edited this order — not final until their owner approves');
    if (h.cause === 'owner_revoke') return tNs('orders.hold.owner_revoke', 'The owner withdrew approval');
    return tNs('orders.hold.other', "Waiting for the buyer's owner to approve");
  };

  const tNs = (key: string, fallback?: string, vars?: Record<string, string | number>) => {
    // try namespace-scoped first then fall back to supplier namespace
    const local = t(`${i18nNamespace}:${key}`, { defaultValue: '', ...(vars || {}) }) as string;
    if (local) return local;
    return t(`supplier:${key}`, { defaultValue: fallback ?? key, ...(vars || {}) }) as string;
  };

  // «보낸 수량 정정» 막힌 이유 — 서버 코드(utils/poAmend.js sellerCorrectionBlock)를 화면 언어로. 모르는 코드는 서버 문구 그대로.
  const correctBlockedText = (row: { correct_blocked?: { code: string; message: string } | null; trade_invoice?: { status: string } | null }) => {
    const b = row.correct_blocked;
    if (!b) return undefined;
    const key = b.code === 'INVOICE_LOCKED' && row.trade_invoice?.status === 'payment_submitted' ? 'INVOICE_SUBMITTED' : b.code;
    if (!['ALREADY_PAID', 'ALREADY_RECONCILED', 'INVOICE_SUBMITTED', 'INVOICE_LOCKED'].includes(key)) return b.message;
    return tNs(`orders.correct.blocked.${key}`, b.message);
  };

  // 판매자 창(품목 수정·주문 추가) 금액 상자 — 품목 합계 · 배송비 · 주문 총액 3줄 (2026-11-20 Fable 설계 §4-2·4-3)
  //   앞뒤 값이 같으면 한 값, 바뀌면 «옛 → 새». 인상 경고색은 총액 줄에만.
  const renderDeliveryTotals = (o: {
    currency?: string;
    itemsBefore?: number; itemsAfter: number;
    feeBefore?: number; feeAfter: number;
    totalBefore?: number; totalAfter: number;
    rule: string | null; raised?: boolean;
    showWaive: boolean; waived: boolean; onWaive: (v: boolean) => void;
    pickup?: boolean;
  }) => {
    const same = (a: number | undefined, b: number) => a == null || Math.abs(a - b) < 0.005;
    const pair = (before: number | undefined, after: number, strong?: boolean, color?: string) => (
      same(before, after)
        ? (strong ? <strong style={{ fontSize: 15, color }}>{formatMoney(after, o.currency)}</strong> : <span>{formatMoney(after, o.currency)}</span>)
        : (
          <span>
            <span style={{ color: '#9CA3AF', textDecoration: 'line-through' }}>{formatMoney(before, o.currency)}</span>
            {'  →  '}
            {strong ? <strong style={{ fontSize: 15, color }}>{formatMoney(after, o.currency)}</strong> : <span style={{ color }}>{formatMoney(after, o.currency)}</span>}
          </span>
        )
    );
    const tag = o.rule === 'pickup' ? tNs('orders.amend.deliveryPickupTag', 'Self-pickup')
      : o.rule === 'waived_by_seller' ? tNs('orders.amend.deliveryWaivedTag', 'Not charged')
      : o.rule === 'unset' ? tNs('orders.amend.deliveryUnsetTag', 'Not set')
      : null;
    const row: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 14 };
    const label: React.CSSProperties = { fontSize: 13, color: '#6B7280' };
    return (
      <div style={{ background: '#F9FAFB', borderRadius: 8, padding: '12px 14px', margin: '0 0 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={row}>
          <span style={label}>{tNs('orders.amend.itemsTotal', 'Items total')}</span>
          {pair(o.itemsBefore, o.itemsAfter)}
        </div>
        <div style={row}>
          <span style={label}>
            {tNs('orders.amend.deliveryFee', 'Delivery fee')}
            {tag && <span style={{ marginLeft: 6, color: '#6B7280' }}>· {tag}</span>}
          </span>
          {pair(o.feeBefore, o.feeAfter)}
        </div>
        {o.pickup ? (
          <div style={{ fontSize: 12, color: '#6B7280' }}>{tNs('orders.amend.pickupNoFee', 'Self-pickup order — no delivery fee')}</div>
        ) : o.showWaive ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#0A2540', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={o.waived}
              onChange={(e) => o.onWaive(e.target.checked)}
              style={{ width: 16, height: 16, accentColor: '#635BFF' }}
            />
            {tNs('orders.amend.waiveDelivery', 'No delivery fee for this order')}
          </label>
        ) : null}
        <div style={{ ...row, borderTop: '1px solid #E5E7EB', paddingTop: 8 }}>
          <span style={{ ...label, fontWeight: 600, color: '#374151' }}>{tNs('orders.amend.orderTotal', 'Order total')}</span>
          {pair(o.totalBefore, o.totalAfter, true, o.raised ? '#92400E' : '#111827')}
        </div>
      </div>
    );
  };

  // 반품이 막힌 이유 — 서버 code 로 번역, 없으면 서버 문장 (2026-11-17)
  const returnBlockedText = (b?: { code: string; message: string } | null) => (b ? tNs(`orders.returns.blocked.${b.code}`, b.message) : undefined);
  const cancelBlockedText = (b?: { code: string; message: string } | null) => (b ? tNs(`orders.cancel.blocked.${b.code}`, b.message) : undefined);

  // 카톡·다른 앱 결과 — PC 는 복사했다고 알려 준다 (utils/appShare)
  const [shareNote, setShareNote] = useState<{ title: string; message: string } | null>(null);
  const showAppShareResult = (r: AppShareResult) => {
    if (r === 'copied') setShareNote({ title: tNs('orders.detail.shareCopiedTitle', 'Copied'), message: tNs('orders.detail.shareCopied', 'The message is copied. Open KakaoTalk (or another chat app), pick the chat and paste it.') });
    else if (r === 'failed') setShareNote({ title: tNs('orders.detail.shareApps', 'KakaoTalk / other apps'), message: tNs('orders.detail.shareFailed', 'Could not share or copy on this device.') });
  };

  // 보드 카드의 «배송 완료»·«완료 처리» — 목록 단추와 같은 호출(본문 없음)
  const postSimpleAction = async (poId: number, action: 'deliver' | 'complete') => {
    try {
      const r = await fetch(`/api/seller-orders/${poId}/${action}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      if (r.ok) refreshAll();
      else {
        const d = await r.json().catch(() => null);
        setErrorMessage(d?.message || 'Failed');
        setBoardReloadKey(k => k + 1);
      }
    } catch (e) {
      console.error(e);
      setErrorMessage('Network error');
    }
  };

  const refreshAll = () => {
    fetchList(activeTab);
    fetchStats();
    setBoardReloadKey(k => k + 1);
  };

  // ── 폰 요약 카드 · 상세 창 · PC 목록이 같이 쓰는 버튼 실행(2026-11-30 Fable 설계 §3-1) ──
  //   조건은 sellerOrderActions.ts 한 곳. 여기는 id → 기존 핸들러로 잇기만 한다.
  const isPhone = useIsPhone();
  const [needsAttention, setNeedsAttention] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const actionReasons = (row: IncomingOrderRow) => ({
    correct: correctBlockedText(row),
    return: returnBlockedText(row.return_blocked),
    cancel: cancelBlockedText(row.cancel_blocked),
    viewOnly: !canWrite,
  });
  const runAction = (row: IncomingOrderRow, id: SellerActionId, fromDetail = false) => {
    const leave = () => { if (fromDetail) closeDetail(); };
    switch (id) {
      case 'view': openDetail(row); return;
      case 'print': window.open(printUrlFor(row.id), '_blank'); return;
      case 'confirm': leave(); setConfirmModalRow(row); setErrorMessage(null); return;
      case 'reject': leave(); setRejectModalRow(row); setRejectReason(''); setErrorMessage(null); return;
      case 'amend': leave(); openAmendModal(row); return;
      case 'correct': leave(); openCorrectModal(row); return;
      case 'return': leave(); setReturnTarget({ id: row.id, po_number: row.po_number, currency: row.currency }); return;
      case 'cancel': leave(); setCancelTarget({ id: row.id, po_number: row.po_number, currency: row.currency }); return;
      case 'complete': leave(); postSimpleAction(row.id, 'complete'); return;
      case 'deliver': leave(); postSimpleAction(row.id, 'deliver'); return;
      case 'ship':
      case 'recordDispatch':
      case 'shipRemaining': {
        // 상세 창에서는 품목·발송 기록이 다 실린 상세 자료로 연다(예전 «Ship remaining» 과 같게)
        const src = fromDetail && detailFull ? detailFull : row;
        leave(); openShipModal(src); return;
      }
      case 'tracking': leave(); openShipModal(row, 'tracking'); return;
      case 'reviewShort':
        if (fromDetail) document.getElementById('seller-detail-short')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        else openDetail(row, 'short');
        return;
      case 'reviewReturn':
        if (fromDetail) document.getElementById('seller-detail-returns')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        else openDetail(row, 'returns');
        return;
      case 'refund':
        if (fromDetail) document.getElementById('seller-detail-refund')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        else openDetail(row, 'refund');
        return;
    }
  };
  const toneOf = (v?: string): MobileTagTone =>
    v === 'success' ? 'success' : v === 'warning' ? 'warn' : v === 'error' ? 'danger' : v === 'info' ? 'info' : 'neutral';
  /** PC 상태 칸의 회색 안내 줄 — 폰 펼친 곳에 같은 글로 */
  const infoLinesFor = (row: IncomingOrderRow): string[] => {
    const out: string[] = [];
    if (row.seller_hold) out.push(holdLine(row.seller_hold, row.currency));
    if (row.status === 'confirmed' && !row.shipped_at && !row.is_service_only) out.push(tNs('orders.badge.notShippedYet', 'Not shipped yet'));
    if (row.status === 'delivered' && row.auto_receive_at) out.push(tNs('orders.badge.autoCompletes', 'Auto-completes {{date}}').replace('{{date}}', formatDateTime(row.auto_receive_at)));
    if (row.refund && !(row.refund.pending_amount > 0) && row.refund.sent_amount > 0) out.push(tNs('orders.badge.refundSent', 'Refund sent · {{amount}}').replace('{{amount}}', formatMoney(row.refund.sent_amount, row.currency)));
    return out;
  };
  const resetPeriod = () => {
    setActivePeriod('all');
    setIsCustomDateRange(false);
    setDateRange(calculatePeriodDateRange('all', 'Asia/Kuala_Lumpur'));
  };

  const handleConfirm = async () => {
    if (!confirmModalRow) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/${confirmModalRow.id}/confirm`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Failed to confirm order');
        return;
      }
      setConfirmModalRow(null);
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  // 품목별 발송 (2026-10-08 · Irene «배송했다 안했다 개별표시») — 보낼 수 있는 줄 = 배송 대상이고 아직 안 보낸 줄
  const shippableItems = (row: IncomingOrderRow | null) =>
    (row?.items || []).filter(it => !it.is_service && !it.shipped_at);

  const shipState = shipPlan(shippableItems(shipModalRow), shipQty);
  const shipNothing = shipState.nothing;
  const shipNeedsReason = !!shipModalRow?.can_split && shipState.left.length > 0 && shipRest.remainder === 'drop' && shipRest.reason.trim().length < 3;

  const openShipModal = (row: IncomingOrderRow, mode: 'ship' | 'tracking' = 'ship') => {
    setShipModalRow(row);
    setShipMode(mode);
    // 기본은 남은 줄 전량 — 한 번에 다 보내는 사람은 그냥 확인만 누르면 된다
    setShipQty({});
    setShipRest({ remainder: 'later', expectedDate: '', reason: '' });
    const ti: any = row.tracking_info || {};
    // 두 번째 발송부터는 새 송장 — 운송사만 이어받고 송장번호·도착일은 비운다
    const nextShipment = mode === 'ship' && !!row.shipped_at;
    setCarrier(ti.carrier_name || ti.carrier || '');
    setCarrierCode(ti.carrier_code || '');
    setTrackingNumber(nextShipment ? '' : (ti.tracking_number || ''));
    setEstArrival(nextShipment ? '' : (ti.estimated_arrival || ti.est_arrival || ''));
    setShipNotes(nextShipment ? '' : (ti.notes || ''));
    setErrorMessage(null);
  };

  const handleShip = async () => {
    if (!shipModalRow) return;
    // 운송사는 고르지 않아도 된다 — 직접 배달은 적을 게 없다(2026-12-12 설계 §4 · 서버는 빈 값을 받는다)
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      // Sprint 6: 운송 정보 고치기(✎)는 PUT /tracking — 상태 변화 없음.
      //   2026-10-08: 상태가 아니라 «무엇을 눌렀나» 로 가른다. 일부만 보낸 주문의 «나머지 보내기» 는 shipped 상태여도 새 발송(POST)이다.
      const isAmend = shipMode === 'tracking';
      const allItems = shippableItems(shipModalRow);
      if (!isAmend && shipPlan(allItems, shipQty).nothing) {
        setErrorMessage(tNs('orders.ship.selectAtLeastOne', 'Select at least one item'));
        setSubmitting(false);
        return;
      }
      // 전부 보내면 빈 값(옛 요청 그대로) · 남으면 split(나눌 수 있는 주문) 또는 item_ids
      const extra = isAmend ? {} : shipRequestExtra(allItems, shipQty, !!shipModalRow.can_split, shipRest);
      const url = isAmend
        ? `/api/seller-orders/${shipModalRow.id}/tracking`
        : `/api/seller-orders/${shipModalRow.id}/ship`;
      const method = isAmend ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tracking_info: {
            carrier_code: carrierCode || undefined,
            carrier_name: carrier.trim() || undefined,
            tracking_number: trackingNumber.trim() || null,
            estimated_arrival: estArrival || null,
            notes: shipNotes.trim() || null
          },
          ...extra
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Failed to mark shipped');
        return;
      }
      setShipModalRow(null);
      const child = data.data?.split?.child;
      if (child) setReturnNote(tNs('orders.ship.splitDone', 'Delivered. The rest continues on order {{number}}.', { number: child.po_number }));
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!rejectModalRow) return;
    if (!rejectReason.trim()) {
      setErrorMessage(tNs('orders.reject.reason') + ' *');
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/${rejectModalRow.id}/reject`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Failed to reject order');
        return;
      }
      setRejectModalRow(null);
      setRejectReason('');
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── 주문 추가 (판매자가 구매자 대신) ──────────────────────────────────────
  const openCreateModal = async () => {
    setCreateOpen(true);
    setErrorMessage(null);
    setCreateBuyerId(null);
    setCreateProducts([]);
    setCreateNotes('');
    setCreateLines([{ key: `c-${Date.now()}`, ingredient_seller_product_id: null, quantity_ordered: '1' }]);
    setCreateLoading(true);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/seller-orders/buyers', { headers: { 'Authorization': `Bearer ${token}` } });
      const data = await res.json();
      if (data?.success) setCreateBuyers(data.data?.buyers || []);
      else setErrorMessage(data?.message || 'Failed to load buyers');
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setCreateLoading(false);
    }
  };

  // 구매자를 고르면 그 구매자에게 팔 수 있는 상품만 다시 받는다
  // (연결이 없는 상품은 서버가 빼고 준다 — 화면이 규칙을 따로 판단하지 않는다).
  const pickCreateBuyer = async (buyerId: number | null) => {
    setCreateBuyerId(buyerId);
    setCreateProducts([]);
    setCreateDelivery(null);
    setCreateWaive(false);
    setCreateLines([{ key: `c-${Date.now()}`, ingredient_seller_product_id: null, quantity_ordered: '1' }]);
    if (buyerId == null) return;
    setCreateLoading(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch(
        `/api/seller-orders/sellable-products?entity_type=restaurant&entity_id=${buyerId}`,
        { headers: { 'Authorization': `Bearer ${token}` } }
      );
      const data = await res.json();
      // 아직 연결 안 된 배포 상품(ingredient_seller_product_id=null)은 −brand_product_id 를 고르기 키로 쓴다
      if (data?.success) setCreateProducts((data.data?.products || []).map((p: AmendProduct) => (
        p.ingredient_seller_product_id == null && p.link_brand_product_id
          ? { ...p, ingredient_seller_product_id: -Number(p.link_brand_product_id) }
          : p
      )));
      else setErrorMessage(data?.message || 'Failed to load products');
      if (data?.success) setCreateDelivery(data.data?.delivery || null);
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setCreateLoading(false);
    }
  };

  const createProductById = (id: number | null) =>
    id == null ? null : createProducts.find(p => p.ingredient_seller_product_id === id) || null;

  const createSubtotal = createLines.reduce((sum, l) => {
    const p = createProductById(l.ingredient_seller_product_id);
    const qty = parseFloat(l.quantity_ordered);
    if (!p || !Number.isFinite(qty) || qty <= 0) return sum;
    return sum + Math.round(qty * p.unit_price * 100) / 100;
  }, 0);
  const createFeeCalc = effectiveDeliveryFee(createSubtotal, createDelivery?.terms, { waived: createWaive });
  const createFee = createDelivery && createSubtotal > 0 ? createFeeCalc.fee : 0;   // 품목을 고르기 전엔 배송비도 0 으로 보인다
  const createTotal = Math.round((createSubtotal + createFee) * 100) / 100;
  const createHasInvalidLine = createLines.some(l => {
    const qty = parseFloat(l.quantity_ordered);
    return l.ingredient_seller_product_id == null || !Number.isFinite(qty) || qty <= 0;
  });
  const createCanSave = createBuyerId != null && createLines.length > 0
    && !createHasInvalidLine && !submitting && !createLoading;

  const handleCreate = async () => {
    if (!createCanSave) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/seller-orders', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity_type: 'restaurant',
          entity_id: createBuyerId,
          items: createLines.map(l => {
            const p = createProductById(l.ingredient_seller_product_id);
            const key = Number(l.ingredient_seller_product_id);
            return {
              // 음수 키 = 아직 연결 안 된 배포 상품 → 서버가 담은 뒤 줄을 만든다
              ...(key < 0 ? { brand_product_id: -key } : { ingredient_seller_product_id: key }),
              quantity_ordered: parseFloat(l.quantity_ordered),
              unit_price: p ? p.unit_price : 0
            };
          }),
          ...(createNotes.trim() ? { notes: createNotes.trim() } : {}),
          ...(createWaive ? { waive_delivery_fee: true } : {})
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMessage(data.message || 'Failed to create order');
        return;
      }
      setCreateOpen(false);
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── 품목 수정 ────────────────────────────────────────────────────────────
  const openAmendModal = async (row: IncomingOrderRow) => {
    setAmendModalRow(row);
    setAmendReason('');
    setErrorMessage(null);
    setAmendLines([]);
    setAmendProducts([]);
    setAmendOriginalTotal(Number(row.total_amount) || 0);
    setAmendRaiseNeedsApproval(false);
    setAmendDelivery(null);
    setAmendWaive(!!row.delivery_fee_waived);
    setAmendServerRaise(null);
    setAmendLoading(true);
    try {
      const token = getAuthToken();
      const [detailRes, prodRes] = await Promise.all([
        fetch(`/api/seller-orders/${row.id}`, { headers: { 'Authorization': `Bearer ${token}` } }),
        fetch(`/api/seller-orders/${row.id}/amendable-products`, { headers: { 'Authorization': `Bearer ${token}` } })
      ]);
      const detail = await detailRes.json();
      const prods = await prodRes.json();
      // 주문 추가와 같은 규약 — 아직 연결 안 된 배포 상품은 −brand_product_id 를 고르기 키로 쓴다
      if (prods?.success) setAmendProducts((prods.data?.products || []).map((p: AmendProduct) => (
        p.ingredient_seller_product_id == null && p.link_brand_product_id
          ? { ...p, ingredient_seller_product_id: -Number(p.link_brand_product_id) }
          : p
      )));
      if (prods?.success) setAmendRaiseNeedsApproval(prods.data?.raise_requires_approval === true);
      if (prods?.success && prods.data?.delivery) {
        setAmendDelivery(prods.data.delivery);
        setAmendWaive(!!prods.data.delivery.fee_waived);
      }
      const items = detail?.data?.items || [];
      setAmendLines(items.map((it: any, i: number) => {
        const opts = Array.isArray(it.options) ? it.options : [];
        return {
          key: `l${i}-${it.id || i}`,
          ingredient_seller_product_id: it.ingredient_seller_product_id ?? null,
          quantity_ordered: String(Number(it.quantity_ordered) || 0),
          item_id: it.id,
          orig_seller_product_id: it.ingredient_seller_product_id ?? null,
          option_adjustment: opts.reduce((sum: number, o: any) => sum + (Number(o?.price_adjustment) || 0), 0)
        };
      }));
      if (detail?.data?.total_amount != null) setAmendOriginalTotal(Number(detail.data.total_amount) || 0);
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setAmendLoading(false);
    }
  };

  const amendProductById = (id: number | null) =>
    id == null ? null : amendProducts.find(p => p.ingredient_seller_product_id === id) || null;

  // 새 합계 — 서버의 금액 규칙(수량 × 단가, 2자리 반올림)과 같은 식으로 미리 보여 준다.
  // ⚠ 배송비는 서버가 판매자 규칙으로 다시 계산하므로 여기 숫자는 «품목 합계» 다.
  const amendNewSubtotal = amendLines.reduce((sum, l) => {
    const p = amendProductById(l.ingredient_seller_product_id);
    const qty = parseFloat(l.quantity_ordered);
    if (!p || !Number.isFinite(qty) || qty <= 0) return sum;
    // 원래 줄 그대로의 상품이면 고른 옵션 조정액이 단가에 붙는다(서버 규칙과 같게)
    const adj = l.item_id && l.ingredient_seller_product_id === l.orig_seller_product_id ? (l.option_adjustment || 0) : 0;
    return sum + Math.round(qty * (p.unit_price + adj) * 100) / 100;
  }, 0);
  // 배송비 — 서버와 같은 규칙으로 미리 낸다. 비교는 «총액(배송비 포함) 끼리» (2026-11-20 Fable 설계 D8)
  //   전에는 «원래 총액(배송비 포함) → 새 품목 합계(배송비 없음)» 를 비교해 같은 품목인데 배송비만큼 내려가 보였다.
  const amendIsPickup = amendDelivery?.method === 'pickup';
  const amendFeeCalc = effectiveDeliveryFee(amendNewSubtotal, amendDelivery?.terms, {
    orderCurrency: amendModalRow?.currency, pickup: amendIsPickup, waived: amendWaive
  });
  const amendNewFee = amendDelivery ? amendFeeCalc.fee : 0;
  const amendOldSubtotal = amendDelivery?.subtotal_now ?? amendNewSubtotal;
  const amendOldFee = amendDelivery?.fee_now ?? 0;
  const amendNewTotal = Math.round((amendNewSubtotal + amendNewFee) * 100) / 100;
  const amendShowWaive = !!amendDelivery && !amendIsPickup
    && ((Number(amendDelivery.terms?.delivery_fee) || 0) > 0 || amendOldFee > 0 || amendWaive);
  const amendExceeds = amendNewTotal - amendOriginalTotal > 0.005;
  const amendHasInvalidLine = amendLines.some(l => {
    const qty = parseFloat(l.quantity_ordered);
    return l.ingredient_seller_product_id == null || !Number.isFinite(qty) || qty <= 0;
  });
  const amendCanSave = amendLines.length > 0 && !amendHasInvalidLine && !submitting && !amendLoading;
  const amendTotalsText = amendServerRaise
    ? `${formatMoney(amendServerRaise.before, amendModalRow?.currency)} → ${formatMoney(amendServerRaise.after, amendModalRow?.currency)}`
    : `${formatMoney(amendOriginalTotal, amendModalRow?.currency)} → ${formatMoney(amendNewTotal, amendModalRow?.currency)}`;
  const amendRaiseDiff = amendServerRaise
    ? Math.max(0, amendServerRaise.after - amendServerRaise.before)
    : Math.max(0, amendNewTotal - amendOriginalTotal);

  // 올리는 수정이면 확인 창부터 — 확인이 confirm_increase 를 보낸다(서버도 이 값 없이는 인상을 거부한다)
  const handleAmendClick = () => {
    if (!amendModalRow || !amendCanSave) return;
    if (amendExceeds) { setAmendRaiseConfirmOpen(true); return; }
    handleAmend(false);
  };

  const handleAmend = async (confirmIncrease: boolean) => {
    if (!amendModalRow || !amendCanSave) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/${amendModalRow.id}/amend`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: amendLines.map(l => {
            const key = Number(l.ingredient_seller_product_id);
            return {
              ...(key < 0 ? { brand_product_id: -key } : { ingredient_seller_product_id: key }),
              ...(l.item_id ? { item_id: l.item_id } : {}),
              quantity_ordered: parseFloat(l.quantity_ordered)
            };
          }),
          ...(amendReason.trim() ? { reason: amendReason.trim() } : {}),
          ...(amendDelivery && !amendIsPickup ? { waive_delivery_fee: amendWaive } : {}),
          ...(confirmIncrease ? { confirm_increase: true } : {})
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        // 미리보기와 서버 계산이 어긋나 서버가 인상으로 봤다 → 오류 글 대신 서버 숫자로 확인 창(D9)
        if (data?.code === 'TOTAL_EXCEEDS' && !confirmIncrease && data.total_before != null && data.total_after != null) {
          setAmendServerRaise({ before: Number(data.total_before) || 0, after: Number(data.total_after) || 0 });
          if (typeof data.approval_required === 'boolean') setAmendRaiseNeedsApproval(data.approval_required);
          setAmendRaiseConfirmOpen(true);
          return;
        }
        setErrorMessage(data.message || 'Failed to amend order');
        return;
      }
      setAmendModalRow(null);
      if (data.data?.status === 'pending_approval') setAmendPendingNotice(true);
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── 출고 뒤 수량 정정 ─────────────────────────────────────────────────────
  const openCorrectModal = async (row: IncomingOrderRow) => {
    setCorrectRow(row);
    setCorrectReason('');
    setErrorMessage(null);
    setCorrectItems([]);
    setCorrectQty({});
    setCorrectDeliveryFee(0);
    setCorrectLoading(true);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/${row.id}`, { headers: { 'Authorization': `Bearer ${token}` } });
      const detail = await res.json();
      const d = detail?.data || {};
      const items: IncomingOrderItem[] = d.items || [];
      setCorrectItems(items);
      setCorrectQty(Object.fromEntries(items.map(it => [it.id, String(Number(it.quantity_ordered) || 0)])));
      setCorrectDeliveryFee(Number(d.delivery_fee) || 0);
      // 상세의 최신 판정으로 덮는다(목록을 연 뒤 결제됐을 수 있다)
      setCorrectRow(prev => prev ? { ...prev, can_correct: d.can_correct, correct_blocked: d.correct_blocked, trade_invoice: d.trade_invoice, total_amount: d.total_amount } : prev);
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setCorrectLoading(false);
    }
  };
  const correctLineQty = (it: IncomingOrderItem) => {
    const v = parseFloat(correctQty[it.id] ?? '');
    return Number.isFinite(v) ? v : NaN;
  };
  const correctLineExceeds = (it: IncomingOrderItem) => correctLineQty(it) > (Number(it.quantity_ordered) || 0) + 0.005;
  const correctLineInvalid = (it: IncomingOrderItem) => { const q = correctLineQty(it); return !Number.isFinite(q) || q < 0 || correctLineExceeds(it); };
  const correctChanged = correctItems.filter(it => !correctLineInvalid(it) && Math.abs(correctLineQty(it) - (Number(it.quantity_ordered) || 0)) > 0.005);
  const correctItemsBefore = correctItems.reduce((s2, it) => s2 + Math.round((Number(it.quantity_ordered) || 0) * (Number(it.unit_price) || 0) * 100) / 100, 0);
  const correctItemsAfter = correctItems.reduce((s2, it) => {
    const q = correctLineInvalid(it) ? (Number(it.quantity_ordered) || 0) : correctLineQty(it);
    return s2 + Math.round(q * (Number(it.unit_price) || 0) * 100) / 100;
  }, 0);
  const correctTotalAfter = Math.round(((Number(correctRow?.total_amount) || 0) - (correctItemsBefore - correctItemsAfter)) * 100) / 100;
  const correctAllZero = correctItems.length > 0 && correctItems.every(it => !correctLineInvalid(it) && correctLineQty(it) <= 0.005);
  // 이미 받은 양보다 적게 적은 줄 — 구매자 재고가 그 차이만큼 준다(서버 규칙 미리 보기)
  const correctReducesBuyerStock = correctItems.some(it => !correctLineInvalid(it) && (Number(it.quantity_received) || 0) > correctLineQty(it) + 0.005);
  const correctCanSave = !!correctRow?.can_correct && !correctLoading && !submitting
    && correctChanged.length > 0 && !correctItems.some(correctLineInvalid) && !correctAllZero && correctReason.trim().length >= 3;

  const handleCorrect = async () => {
    if (!correctRow || !correctCanSave) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/seller-orders/${correctRow.id}/correct-delivery`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: correctChanged.map(it => ({ item_id: it.id, quantity: correctLineQty(it) })),
          reason: correctReason.trim()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setCorrectNoLines(data.code === 'NO_LINES');
        setErrorMessage(data.code === 'NO_LINES'
          ? tNs('orders.correct.noLines', 'To remove every item, cancel the order instead.')
          : (data.message || 'Failed to correct quantities'));
        return;
      }
      setCorrectNoLines(false);
      setCorrectRow(null);
      setCorrectSavedOpen(true);
      refreshAll();
    } catch (err) {
      console.error(err);
      setErrorMessage('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  // 상세 창 반품·환불 칸(위치만 폰/PC 다르게 — 내용은 하나)
  const detailUrgent = !!detailRow && ((detailRow.pending_return_count || 0) > 0 || (!!detailRow.refund && detailRow.refund.pending_amount > 0) || detailReturns.some((r: any) => r.status === 'requested'));
  const renderReturnsRefund = () => !detailFull ? null : (
          <>
            {/* Sprint 6: Returns */}
            {detailReturns.length > 0 && (
              <div id="seller-detail-returns" style={{ scrollMarginTop: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>
                  {tNs('orders.returns.listTitle', 'Returns')}
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {detailReturns.map((r: any) => (
                    <div key={r.id} style={{
                      padding: 12, border: '1px solid #C7CED6', borderRadius: 8,
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap'
                    }}>
                      <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540' }}>
                          R{r.id} · {tNs('orders.returns.qty', 'Qty')} {r.quantity} {r.unit || ''}
                          <span style={{ fontWeight: 400, color: '#6B7280' }}>
                            {' · '}{r.initiated_by === 'seller' ? tNs('orders.returns.bySeller', 'by you') : tNs('orders.returns.byBuyer', 'by buyer')}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: '#4B5563', marginTop: 2 }}>
                          {r.reason || '—'}
                        </div>
                        {r.status === 'approved' && !!r.refund_id && (
                          <div style={{ fontSize: 11, color: '#1E40AF', marginTop: 2 }}>
                            {tNs('orders.returns.toRefund', '{{amount}} to refund to the buyer', { amount: formatMoney((Number(r.quantity) || 0) * (Number(r.unit_price) || 0), detailFull?.currency) })}
                          </div>
                        )}
                        {r.status === 'approved' && Number(r.deducted_amount) > 0 && (
                          <div style={{ fontSize: 11, color: '#065F46', marginTop: 2 }}>
                            {tNs('orders.returns.deducted', '−{{amount}} taken off the invoice', { amount: formatMoney(r.deducted_amount, detailFull?.currency) })}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{
                          fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 999,
                          background: r.status === 'approved' ? '#ECFDF5' : r.status === 'rejected' ? '#FEF2F2' : r.status === 'withdrawn' ? '#F3F4F6' : '#FEF3C7',
                          color: r.status === 'approved' ? '#065F46' : r.status === 'rejected' ? '#991B1B' : r.status === 'withdrawn' ? '#4B5563' : '#92400E'
                        }}>{r.status === 'approved' ? tNs('orders.returns.status.approved', 'Approved') : r.status === 'rejected' ? tNs('orders.returns.status.rejected', 'Rejected') : r.status === 'withdrawn' ? tNs('orders.returns.status.withdrawn', 'Withdrawn by buyer') : tNs('orders.returns.status.requested', 'Requested')}</span>
                        {r.status === 'requested' && (
                          canWrite && <>
                            <ThemedButton size="small" variant="primary" disabled={detailRow?.can_return === false} title={returnBlockedText(detailRow?.return_blocked)} onClick={() => { setReturnActionError(null); setApproveRid(r.id); }}>
                              {tNs('orders.returns.approve', 'Approve')}
                            </ThemedButton>
                            <ThemedButton size="small" variant="danger-outline" onClick={() => { setReturnActionError(null); setRejectText(''); setRejectRid(r.id); }}>
                              {tNs('orders.returns.reject', 'Reject')}
                            </ThemedButton>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {returnActionError && <div style={{ color: '#DC2626', fontSize: 13, marginTop: 8 }}>{returnActionError}</div>}
              </div>
            )}

            {/* 결제 후 반품 환불 (2026-11-23) — 판매자 «보냄» ↔ 구매자 «받았음 / 못 받았음» */}
            <div id="seller-detail-refund" style={{ scrollMarginTop: 8 }}>
            <SellerRefundPanel
              poId={detailFull.id}
              currency={detailFull.currency}
              reloadKey={refundReload}
              onChanged={refreshAll}
              tNs={tNs}
              formatMoney={formatMoney}
            />
            </div>
          </>
  );
  const audioToggle = (
        <AudioToggleButton
          enabled={soundEnabled}
          onClick={() => {
            setSoundEnabled(prev => {
              const next = !prev;
              localStorage.setItem('seller_sound_enabled', String(next));
              return next;
            });
          }}
          title={soundEnabled ? tNs('orders.soundOn', 'Sound ON') : tNs('orders.soundOff', 'Sound OFF')}
          style={isPhone ? { width: 44, height: 44, flexShrink: 0 } : undefined}
        >
          <img src={soundEnabled ? '/speaker-on.svg' : '/speaker-off.svg'} alt={soundEnabled ? tNs('orders.soundOn', 'Sound ON') : tNs('orders.soundOff', 'Sound OFF')} />
        </AudioToggleButton>
  );
  // 폰: 목록에 보이는 주문을 «손볼 것 있는 것만» 으로 — 화면에서 거르기만(서버 무접촉)
  const shownRows = isPhone && needsAttention ? filteredRows.filter(r => sellerOrderAlerts(r).length > 0) : filteredRows;
  const attentionCount = isPhone ? filteredRows.filter(r => sellerOrderAlerts(r).length > 0).length : 0;

  return (
    <Container>
      {isPhone ? (
      <Header style={{ padding: '12px 16px', gap: 8, flexDirection: 'row', alignItems: 'center' }} data-testid="incoming-orders-phone-head">
        <PhoneTitleRow>
          <Title style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2, fontSize: 18 }}>{tNs('orders.title', 'Live Orders')}</Title>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <MobileSegment role="group" aria-label={tNs('orders.board.viewLabel', 'View') as string} data-testid="incoming-orders-view-toggle" style={{ width: 'auto' }}>
              <MobileSegmentButton type="button" $on={viewMode === 'board'} aria-pressed={viewMode === 'board'} onClick={() => changeViewMode('board')} style={{ minHeight: 44, padding: '0 8px', fontSize: 13 }}>
                {tNs('orders.board.viewBoard', 'Board')}
              </MobileSegmentButton>
              <MobileSegmentButton type="button" $on={viewMode === 'list'} aria-pressed={viewMode === 'list'} onClick={() => changeViewMode('list')} style={{ minHeight: 44, padding: '0 8px', fontSize: 13 }}>
                {tNs('orders.board.viewList', 'List')}
              </MobileSegmentButton>
            </MobileSegment>
            {audioToggle}
            {canWrite && (<ThemedButton
              variant="primary"
              onClick={openCreateModal}
              aria-label={tNs('orders.create.action', 'Add order') as string}
              title={tNs('orders.create.action', 'Add order') as string}
              style={{ minHeight: 44, minWidth: 44, padding: 0, fontSize: 22, lineHeight: 1 }}
              data-testid="incoming-orders-add"
            >
              +
            </ThemedButton>)}
          </div>
        </PhoneTitleRow>
      </Header>
      ) : (
      <Header>
        <div>
          <Title>{tNs('orders.title', 'Live Orders')}</Title>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* 보기 전환 — 보드(진행 중 주문을 단계별 칸에) / 목록(표·필터·통계) */}
          <div role="group" aria-label={tNs('orders.board.viewLabel', 'View') as string} style={{ display: 'inline-flex', gap: 4 }} data-testid="incoming-orders-view-toggle">
            <ThemedButton variant={viewMode === 'board' ? 'primary' : 'outline'} onClick={() => changeViewMode('board')} aria-pressed={viewMode === 'board'}>
              {tNs('orders.board.viewBoard', 'Board')}
            </ThemedButton>
            <ThemedButton variant={viewMode === 'list' ? 'primary' : 'outline'} onClick={() => changeViewMode('list')} aria-pressed={viewMode === 'list'}>
              {tNs('orders.board.viewList', 'List')}
            </ThemedButton>
          </div>
          {/* 판매자가 구매자 대신 주문을 넣는다 — 전화·메신저로 받은 주문을 여기서 올린다. */}
          {canWrite && (<ThemedButton variant="primary" onClick={openCreateModal}>
            {tNs('orders.create.action', 'Add order')}
          </ThemedButton>)}
        </div>
        {audioToggle}
      </Header>
      )}

      <Content>
        {isPhone ? (
        <>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <SearchInput
            type="text"
            placeholder={tNs('orders.search.placeholder', 'Search buyer or PO #')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 0, maxWidth: 'none', flex: 1 }}
          />
          {viewMode === 'list' && (
            <FilterSheetButton activeCount={periodIsDefault ? 0 : 1} onClear={resetPeriod} data-testid="incoming-orders-filters">
              {/* 이 기간 통계 — 폰에서는 여기(목록 위 한 줄은 재고 부족 알림 자리) */}
              <div style={{ fontSize: 13, color: '#4B5563', lineHeight: 1.7 }} data-testid="incoming-orders-phone-stats">
                <div>{tNs('orders.stats.totalRevenue', 'Total Revenue')} <strong style={{ color: '#0A2540' }}>{formatMoney(periodStats.totalRevenue)}</strong></div>
                <div>{tNs('orders.stats.avgOrder', 'Avg Order')} <strong style={{ color: '#0A2540' }}>{formatMoney(periodStats.avgOrder)}</strong> · {tNs('orders.stats.maxOrder', 'Largest Order')} <strong style={{ color: '#0A2540' }}>{formatMoney(periodStats.maxOrder)}</strong></div>
                <div>{tNs('orders.stats.activeBuyers', 'Active Buyers')} <strong style={{ color: '#0A2540' }}>{periodStats.activeBuyers ?? '-'}</strong> · {tNs('orders.stats.avgConfirmTime', 'Avg Confirm Time')} <strong style={{ color: '#0A2540' }}>{periodStats.avgConfirmHrs == null ? '—' : `${periodStats.avgConfirmHrs.toFixed(1)}h`}</strong></div>
              </div>
              <DatePeriodFilter
                activePeriod={activePeriod}
                dateRange={dateRange}
                isCustomDateRange={isCustomDateRange}
                onPeriodChange={(period) => {
                  setActivePeriod(period);
                  setIsCustomDateRange(false);
                  setDateRange(calculatePeriodDateRange(period, 'Asia/Kuala_Lumpur'));
                }}
                onCalendarRangeSelect={(start, end) => {
                  setActivePeriod('all');
                  setIsCustomDateRange(true);
                  setDateRange({ start, end });
                }}
                includeToday
              />
            </FilterSheetButton>
          )}
        </div>
        {viewMode === 'list' && !periodIsDefault && (
          <div style={{ marginBottom: 8 }}>
            <MobileTag $tone="info" as="button" type="button" onClick={resetPeriod} style={{ border: 'none', minHeight: 32, cursor: 'pointer' }} aria-label={tNs('orders.phone.clearPeriod', 'Clear period') as string}>
              {dateRange.start} ~ {dateRange.end} ×
            </MobileTag>
          </div>
        )}
        </>
        ) : (
        <FilterToolbar>
          {viewMode === 'list' && (<div>
            <DatePeriodFilter
              activePeriod={activePeriod}
              dateRange={dateRange}
              isCustomDateRange={isCustomDateRange}
              onPeriodChange={(period) => {
                setActivePeriod(period);
                setIsCustomDateRange(false);
                setDateRange(calculatePeriodDateRange(period, 'Asia/Kuala_Lumpur'));
              }}
              onCalendarRangeSelect={(start, end) => {
                setActivePeriod('all');
                setIsCustomDateRange(true);
                setDateRange({ start, end });
              }}
              includeToday
            />
          </div>)}
          <SearchInput
            type="text"
            placeholder={tNs('orders.search.placeholder', 'Search buyer or PO #')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </FilterToolbar>
        )}

        {viewMode === 'list' && (() => { const tabs = (<RLStatusTabs>
          {(claimOnly || (stats.short_claims || 0) > 0) && (
            <RLStatusTab active={claimOnly} onClick={() => setClaimOnly(v => !v)} type="button" aria-pressed={claimOnly} data-testid="incoming-orders-short-claims">
              {tNs('orders.tabs.shortClaims', 'Shortage reported')}
              <RLTabBadge>{stats.short_claims ?? 0}</RLTabBadge>
            </RLStatusTab>
          )}
          {TAB_KEYS.map(tab => (
            <RLStatusTab
              key={tab}
              active={!claimOnly && activeTab === tab}
              onClick={() => { setClaimOnly(false); setActiveTab(tab); }}
              type="button"
            >
              {/* 탭 이름도 같은 단어로 — `received` 탭은 판매자에게 "완료" 다. */}
              {tNs(`orders.tabs.${sellerStatusKey(tab)}`, tab.charAt(0).toUpperCase() + tab.slice(1))}
              <RLTabBadge>{counts[tab] ?? 0}</RLTabBadge>
            </RLStatusTab>
          ))}
        </RLStatusTabs>); return isPhone ? <PhoneTabsWrap>{tabs}</PhoneTabsWrap> : tabs; })()}
        {viewMode === 'list' && paymentsHref && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', margin: isPhone ? '-4px 0 8px' : '-8px 0 12px' }}>
            <a href={paymentsHref} style={{ color: '#635BFF', fontWeight: 600, fontSize: 13 }} data-testid="incoming-orders-payments-link">
              {tNs('orders.paymentLink', 'Payments →')}
            </a>
          </div>
        )}


        {!isPhone && sellerScope === 'brand' && (stats.stock_short || 0) > 0 && (
          <div style={{ margin: '0 0 12px', padding: '10px 14px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', fontSize: 13, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span>{tNs('orders.stockShortLine', "{{count}} open order(s) can't be fully shipped from current stock").replace('{{count}}', String(stats.stock_short))}</span>
            <a href="/pos/brand-inventory?tab=list&filter=fs_out" style={{ color: '#635BFF', fontWeight: 600 }}>{tNs('orders.stockShortLink', 'Go to inventory →')}</a>
          </div>
        )}
        {viewMode === 'board' ? (
          <IncomingOrdersBoard
            tNs={tNs}
            reloadKey={boardReloadKey}
            search={search}
            newPoIds={newPoIds}
            timeZone="Asia/Kuala_Lumpur"
            timeAgo={(iso) => timeAgo(iso, tNs)}
            onOpenDetail={(row) => openDetail(row)}
            onOpenLinked={openLinked}
            onConfirm={(row) => { setConfirmModalRow(row); setErrorMessage(null); }}
            onReject={(row) => { setRejectModalRow(row); setRejectReason(''); setErrorMessage(null); }}
            onShip={(row) => openShipModal(row)}
            onEditTracking={(row) => openShipModal(row, 'tracking')}
            onDeliver={(row) => postSimpleAction(row.id, 'deliver')}
            onComplete={(row) => postSimpleAction(row.id, 'complete')}
            onChanged={() => { fetchStats(); window.dispatchEvent(new Event('refreshBadgeCounts')); }}
          />
        ) : (<>
        {isPhone && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <MobilePill type="button" $on={needsAttention} aria-pressed={needsAttention} onClick={() => setNeedsAttention(v => !v)} data-testid="incoming-orders-attention">
              {tNs('orders.phone.needsAttention', 'Needs attention')} ({attentionCount})
            </MobilePill>
            {sellerScope === 'brand' && (stats.stock_short || 0) > 0 ? (
              <MobileLineButton type="button" $tone="danger" style={{ margin: 0, flex: 1, minWidth: 0 }} onClick={() => { window.location.href = '/pos/brand-inventory?tab=list&filter=fs_out'; }} data-testid="incoming-orders-stock-short">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tNs('orders.phone.shortOnStock', '{{count}} short on stock').replace('{{count}}', String(stats.stock_short))}</span>
                <span aria-hidden="true">›</span>
              </MobileLineButton>
            ) : (
              <MobileLineButton type="button" $tone="muted" style={{ margin: 0, flex: 1, minWidth: 0 }} aria-expanded={statsOpen} onClick={() => setStatsOpen(v => !v)} data-testid="incoming-orders-stats-toggle">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tNs('orders.phone.total', 'Total')} {formatMoney(periodStats.totalRevenue)}</span>
                <span aria-hidden="true">{statsOpen ? '▴' : '▾'}</span>
              </MobileLineButton>
            )}
          </div>
        )}
        {/* StatisticsBar: 사업 KPI (탭 카운트와 중복 X). 기간 필터에 따라 자동 갱신. 폰은 접힘(누르면 펼침). */}
        {(!isPhone || (statsOpen && !(sellerScope === 'brand' && (stats.stock_short || 0) > 0))) && <StatisticsBar style={isPhone ? { margin: '0 0 8px' } : undefined}>
          <StatItem>{tNs('orders.stats.totalRevenue', 'Total Revenue')}<strong>{formatMoney(periodStats.totalRevenue)}</strong></StatItem>
          <StatItem>{tNs('orders.stats.avgOrder', 'Avg Order')}<strong>{formatMoney(periodStats.avgOrder)}</strong></StatItem>
          <StatItem>{tNs('orders.stats.maxOrder', 'Largest Order')}<strong>{formatMoney(periodStats.maxOrder)}</strong></StatItem>
          <StatItem>{tNs('orders.stats.activeBuyers', 'Active Buyers')}<strong>{periodStats.activeBuyers ?? '-'}</strong></StatItem>
          <StatItem>{tNs('orders.stats.avgConfirmTime', 'Avg Confirm Time')}<strong>{periodStats.avgConfirmHrs == null ? '—' : `${periodStats.avgConfirmHrs.toFixed(1)}h`}</strong></StatItem>
        </StatisticsBar>}

        {isPhone ? (
          <IncomingOrdersPhoneList
            rows={shownRows}
            loading={loading}
            emptyText={needsAttention ? tNs('orders.phone.nothingNeedsAttention', 'Nothing needs attention.') : activeTab === 'todo' ? tNs('orders.emptyTodo', 'Nothing to do right now.') : tNs('orders.empty', 'No orders found in this status.')}
            newPoIds={newPoIds}
            tNs={tNs}
            formatMoney={formatMoney}
            timeAgo={(iso) => timeAgo(iso, tNs)}
            statusLabel={(r) => { const k = sellerStatusKey(r.status, r as { unshipped_count?: number }); return tNs(`status.${k}`, k); }}
            statusTone={(r) => toneOf(StatusVariantMap[r.status] || 'info')}
            paymentLabel={(r) => { const g = sellerPaymentTag(r as SellerPaymentRow); return tNs(`payment.${g.key}`, g.fallback); }}
            paymentTone={(r) => toneOf(sellerPaymentTag(r as SellerPaymentRow).tone)}
            buyerTypeLabel={(r) => tNs(`orders.buyerType.${r.buyer_entity_type || 'buyer'}`, r.buyer_entity_type || 'buyer')}
            itemName={(it) => it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)}
            itemQty={(it) => lineQtyText(it, it.quantity_ordered)}
            infoLines={(r) => infoLinesFor(r as IncomingOrderRow)}
            reasonsFor={(r) => actionReasons(r as IncomingOrderRow)}
            onAction={(r, id) => runAction(r as IncomingOrderRow, id)}
          />
        ) : (
        <DataTableContainer>
          <DataTable data-card-upto="1280">
            <DataTableHead>
              <tr>
                <DataTableHeaderCell align="left">{tNs('orders.table.poNumber', 'PO #')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{tNs('orders.table.buyer', 'Buyer')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{tNs('orders.table.items', 'Items')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{tNs('orders.table.delivery', 'Delivery')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{tNs('orders.table.status', 'Status')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{tNs('orders.table.payment', 'Payment')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{tNs('orders.table.time', 'Time')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{tNs('orders.table.amount', 'Amount')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right" isActions>{tNs('orders.table.actions', 'Actions')}</DataTableHeaderCell>
              </tr>
            </DataTableHead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8}><DataTableEmpty>{tNs('orders.loading', 'Loading…')}</DataTableEmpty></td></tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <DataTableEmpty>
                      {activeTab === 'todo' ? tNs('orders.emptyTodo', 'Nothing to do right now.') : tNs('orders.empty', 'No orders found in this status.')}
                    </DataTableEmpty>
                  </td>
                </tr>
              ) : (
                filteredRows.map(row => {
                  const isNew = newPoIds.has(row.id);
                  const items = row.items || [];
                  const ti: any = row.tracking_info || {};
                  return (
                    <DataTableRow
                      key={row.id}
                      onClick={() => openDetail(row)}
                      style={{
                        cursor: 'pointer',
                        backgroundColor: isNew ? '#EEF2FF' : undefined
                      }}
                    >
                      <DataTableCell data-label="PO #">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {isNew && <NewDot />}
                          <strong>{row.po_number}</strong>
                          {isNew && <NewBadge>NEW</NewBadge>}
                        </div>
                        <SplitOrderTag order={row} onOpen={openLinked} />
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.buyer', 'Buyer') as string}>
                        {/* 2026-09-29 Irene 「Buyer가 2열로 나오는게 너무 보기 안좋아. 위아래로」 — 종류 배지 위, 이름 아래 */}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
                          <BuyerType>{tNs(`orders.buyerType.${row.buyer_entity_type || 'buyer'}`, row.buyer_entity_type || 'buyer')}</BuyerType>
                          <strong style={{ color: '#0A2540' }}>{row.buyer_name || '—'}</strong>
                        </div>
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.items', 'Items') as string}>
                        <div style={{ fontSize: 13, color: '#0A2540', fontWeight: 600 }}>{items.length} {tNs('orders.table.itemsUnit', 'items')}</div>
                        {items.length > 0 && (
                          <div style={{ fontSize: 11, color: '#4B5563', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 }}>
                            {items.slice(0, 2).map(it => it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)).join(', ')}
                            {items.length > 2 && ` +${items.length - 2}`}
                          </div>
                        )}
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.delivery', 'Delivery') as string}>
                        {row.delivery_method === 'pickup' ? (
                          <InfoLine>
                            <span className="text" style={{ maxWidth: 160, fontWeight: 600, color: '#0A2540' }}>
                              {tNs('orders.list.selfPickup', 'Self-pickup')}
                            </span>
                          </InfoLine>
                        ) : row.delivery_address && (
                          <InfoLine>
                            <span className="text" style={{ maxWidth: 160 }}>{row.delivery_address}</span>
                          </InfoLine>
                        )}
                        {(ti.carrier_name || ti.carrier_code) ? (
                          ti.tracking_url ? (
                            <CarrierChip
                              href={ti.tracking_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {ti.carrier_name || ti.carrier_code}
                              {ti.tracking_number ? ` · ${ti.tracking_number}` : ''}
                            </CarrierChip>
                          ) : (
                            <span style={{ fontSize: 11, color: '#1F2937', fontWeight: 600 }}>
                              {ti.carrier_name || ti.carrier_code}
                              {ti.tracking_number ? ` · ${ti.tracking_number}` : ''}
                            </span>
                          )
                        ) : !row.delivery_address && row.delivery_method !== 'pickup' ? (
                          <span style={{ color: '#6B7280', fontSize: 12 }}>—</span>
                        ) : null}
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.status', 'Status') as string} align="center">
                        <DataTableStatus variant={StatusVariantMap[row.status] || 'info'}>
                          {tNs(`status.${sellerStatusKey(row.status, row)}`, sellerStatusKey(row.status, row))}
                          {/* 이미 받은 주문의 오너 승인 대기 — 원인 한 줄(2026-11-17 seller hold) */}
                          {!!row.seller_hold && (
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#B45309', marginTop: 2 }}>
                              {holdLine(row.seller_hold, row.currency)}
                            </div>
                          )}
                          {row.status === 'confirmed' && !row.shipped_at && !row.is_service_only && (
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#B45309', marginTop: 2 }}>
                              {tNs('orders.badge.notShippedYet', 'Not shipped yet')}
                            </div>
                          )}
                          {/* 구매자가 먼저 받은 발주 — 출고를 안 누르면 우리 재고가 안 빠진다(2026-09-01 Q6) */}
                          {!row.shipped_at && !row.is_service_only && (row.status === 'received' || row.status === 'partial_received') && (
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#B45309', marginTop: 2 }}>
                              {tNs('orders.badge.needsDispatch', 'Buyer confirmed receipt — record dispatch')}
                            </div>
                          )}
                          {/* 배송 완료 뒤 구매자가 안 누르면 서버가 자동 완료 — 시각은 서버 계산(2026-10-30 po-auto-complete) */}
                          {row.status === 'delivered' && !!row.auto_receive_at && (
                            <div style={{ fontSize: '11px', fontWeight: 500, color: '#6B7280', marginTop: 2 }}>
                              {tNs('orders.badge.autoCompletes', 'Auto-completes {{date}}').replace('{{date}}', formatDateTime(row.auto_receive_at))}
                            </div>
                          )}
                          {/* 브랜드 재고 부족 — 지금 재고로 못 채우는 줄(phase2 §5-2 · Irene «재고없음 표시되서 문제 인지하게») */}
                          {(row.stock_short_count || 0) > 0 && (
                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#EF4444', marginTop: 2 }}>
                              {tNs('orders.badge.stockShort', 'Stock short · {{count}} item(s)').replace('{{count}}', String(row.stock_short_count))}
                            </div>
                          )}
                          {/* 품목별 발송 (2026-10-08) — 일부만 보낸 주문 */}
                          {!!row.shipped_at && (row.unshipped_count || 0) > 0 && (
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#B45309', marginTop: 2 }}>
                              {tNs('orders.badge.notYetDispatched', '{{count}} item(s) not yet dispatched').replace('{{count}}', String(row.unshipped_count))}
                            </div>
                          )}
                          {/* 반품 신청이 와 있음 · 돌려줄 환불 (2026-11-23) — 화면을 안 열어도 보이게 */}
                          {row.short_claim?.state === 'open' && (
                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#B45309', marginTop: 2 }} data-testid="seller-short-tag">
                              {tNs('orders.badge.shortClaim', 'Shortage reported · {{count}}').replace('{{count}}', String((row.short_claim.lines || []).length))}
                            </div>
                          )}
                          {(row.pending_return_count || 0) > 0 && (
                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#B45309', marginTop: 2 }}>
                              {tNs('orders.badge.returnRequested', 'Return requested')}
                            </div>
                          )}
                          {!!row.refund && row.refund.pending_amount > 0 && (
                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#B45309', marginTop: 2 }}>
                              {(row.refund.disputed ? tNs('orders.badge.refundDisputed', 'Refund not received · {{amount}}') : tNs('orders.badge.refundDue', 'Refund due · {{amount}}')).replace('{{amount}}', formatMoney(row.refund.pending_amount, row.currency))}
                            </div>
                          )}
                          {!!row.refund && !(row.refund.pending_amount > 0) && row.refund.sent_amount > 0 && (
                            <div style={{ fontSize: '11px', fontWeight: 500, color: '#6B7280', marginTop: 2 }}>
                              {tNs('orders.badge.refundSent', 'Refund sent · {{amount}}').replace('{{amount}}', formatMoney(row.refund.sent_amount, row.currency))}
                            </div>
                          )}
                        </DataTableStatus>
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.payment', 'Payment') as string} align="center">
                        {(() => { const g = sellerPaymentTag(row); return (
                        <DataTableStatus variant={g.tone === 'neutral' ? 'default' : g.tone}>
                          {tNs(`payment.${g.key}`, g.fallback)}
                        </DataTableStatus>); })()}
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.time', 'Time') as string}>
                        <TimeAgoText>{timeAgo(row.ordered_at || row.created_at, tNs)}</TimeAgoText>
                      </DataTableCell>
                      <DataTableCell data-label={tNs('orders.table.amount', 'Amount') as string} align="right">
                        <strong>{formatMoney(row.total_amount, row.currency)}</strong>
                        {Number(row.delivery_fee) > 0 && (
                          <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2, whiteSpace: 'nowrap' }}>
                            {tNs('orders.list.inclDelivery', 'incl. delivery {{fee}}', { fee: formatMoney(row.delivery_fee, row.currency) })}
                          </div>
                        )}
                      </DataTableCell>
                      <DataTableCell align="right" mobileFullWidth onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                        <DataTableActions>
                          {/* 버튼 조건은 sellerOrderActions.ts 한 곳(2026-11-30) — 순서·글자·모양은 예전 줄 그대로 */}
                          {sellerOrderButtons(row, actionReasons(row)).map(a => (
                            <ThemedButton
                              key={a.id}
                              size="small"
                              variant={a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'danger-outline' : 'outline'}
                              disabled={a.disabled}
                              title={a.id === 'tracking' ? (tNs('orders.actions.editTracking', 'Edit tracking') as string) : a.reason}
                              onClick={() => runAction(row, a.id)}
                            >
                              {a.id === 'tracking' ? '✎' : actionLabel(a, tNs)}
                            </ThemedButton>
                          ))}
                        </DataTableActions>
                      </DataTableCell>
                    </DataTableRow>
                  );
                })
              )}
            </tbody>
          </DataTable>
        </DataTableContainer>
        )}
        <Pagination page={page} totalPages={listTotal.totalPages} total={listTotal.total} pageSize={LIST_PAGE_SIZE} onChange={(p) => setPageAt({ key: listKey, page: p })} label="" />
        </>)}
      </Content>

      {/* Confirm Modal */}
      <Modal
        isOpen={!!confirmModalRow}
        onClose={() => setConfirmModalRow(null)}
        title={tNs('orders.confirm.title', 'Confirm Order')}
        size="small"
        footer={
          <>
            <ModalButton onClick={() => setConfirmModalRow(null)} disabled={submitting}>
              {tNs('orders.confirm.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="primary" onClick={handleConfirm} disabled={submitting}>
              {tNs('orders.confirm.submit', 'Confirm Order')}
            </ModalButton>
          </>
        }
      >
        <p style={{ margin: 0, color: '#1F2937' }}>
          {tNs('orders.confirm.message', 'Confirm this purchase order?')}
        </p>
        {confirmModalRow && (
          <div style={{ marginTop: 12, padding: 12, background: '#F1F4F8', borderRadius: 8, fontSize: 13, color: '#4B5563' }}>
            <div><strong>{tNs('orders.table.poNumber', 'PO #')}:</strong> {confirmModalRow.po_number}</div>
            <div><strong>{tNs('orders.table.buyer', 'Buyer')}:</strong> {confirmModalRow.buyer_name || '-'}</div>
            <div><strong>{tNs('orders.table.total', 'Total')}:</strong> {formatMoney(confirmModalRow.total_amount, confirmModalRow.currency)}</div>
          </div>
        )}
        {errorMessage && (
          <div style={{ marginTop: 12, color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
        )}
      </Modal>

      {/* Ship Modal */}
      <Modal
        isOpen={!!shipModalRow}
        onClose={() => setShipModalRow(null)}
        title={shipMode === 'tracking' ? tNs('orders.actions.editTracking', 'Edit tracking') : tNs('orders.ship.title', 'Mark as delivered')}
        size="medium"
        footer={
          <>
            <ModalButton onClick={() => setShipModalRow(null)} disabled={submitting}>
              {tNs('orders.ship.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="primary" onClick={handleShip}
              disabled={submitting || (shipMode === 'ship' && (shipNothing || shipNeedsReason))}>
              {shipMode === 'tracking' ? tNs('orders.ship.save', 'Save') : tNs('orders.ship.submit', 'Mark delivered')}
            </ModalButton>
          </>
        }
      >
        {/* 재고 부족 줄을 보내면 재고가 마이너스로 — 안내만, 막지 않는다(phase2 §5-2 · 현행 출고 규칙) */}
        {shipMode === 'ship' && (() => {
          const shortN = (shipModalRow?.items || []).filter(it => !it.shipped_at && (it.stock_short_units || 0) > 0 && shipQtyOf(it, shipQty) > (it.stock_available_units ?? 0)).length;
          return shortN > 0 ? (
            <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #F59E0B', color: '#92400E', fontSize: 12 }}>
              {tNs('orders.ship.stockShortNote', '{{count}} item(s) short — stock will go negative').replace('{{count}}', String(shortN))}
            </div>
          ) : null;
        })()}
        {shipMode === 'ship' && (
          <div style={{ marginBottom: 12, fontSize: 13, color: '#4B5563' }} data-testid="ship-after-note">
            {tNs('orders.ship.afterNote', 'The order moves to «Awaiting buyer». If the buyer does not confirm within 3 days it completes automatically.')}
          </div>
        )}
        {/* 품목 · 이번에 보낼 양 · 남은 것 처리 (2026-12-25 일부 배송 나누기) */}
        {shipMode === 'ship' && (shipModalRow?.items || []).some(it => !it.is_service) && (
          <SellerShipLines
            tNs={tNs}
            items={(shipModalRow?.items || []).filter(it => !it.is_service)}
            itemName={(it) => it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)}
            qtyText={(it) => lineQtyText(it, it.quantity_ordered)}
            canSplit={!!shipModalRow?.can_split}
            blockedCode={shipModalRow?.split_blocked?.code}
            nextNumber={shipModalRow?.split_next_number}
            texts={shipQty}
            onTexts={setShipQty}
            rest={shipRest}
            onRest={setShipRest}
            disabled={submitting}
          />
        )}
        <FormGroup>
          <FormLabel>{tNs('orders.ship.carrier', 'Carrier')}</FormLabel>
          {carriers.length > 0 && (
            <FormSelect
              value={carrierCode}
              onChange={(e) => {
                const code = e.target.value;
                setCarrierCode(code);
                const match = carriers.find(c => c.code === code);
                if (match) setCarrier(match.name);
              }}
              style={{ marginBottom: 8 }}
            >
              <option value="">{tNs('orders.ship.carrierSelect', '— Select carrier or type custom name —')}</option>
              {carriers.map(c => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </FormSelect>
          )}
          <FormInput
            type="text"
            placeholder={tNs('orders.ship.carrierPlaceholder', 'Custom carrier name (optional)')}
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
          />
        </FormGroup>
        <FormGroup>
          <FormLabel>{tNs('orders.ship.trackingNumber', 'Tracking Number')}</FormLabel>
          <FormInput
            type="text"
            placeholder={tNs('orders.ship.trackingPlaceholder', '')}
            value={trackingNumber}
            onChange={(e) => setTrackingNumber(e.target.value)}
          />
        </FormGroup>
        <FormGroup>
          <FormLabel>{tNs('orders.ship.estArrival', 'Estimated Arrival')}</FormLabel>
          <DateField value={estArrival} onChange={setEstArrival} />
        </FormGroup>
        <FormGroup>
          <FormLabel>{tNs('orders.ship.notes', 'Notes')}</FormLabel>
          <FormTextArea
            rows={3}
            value={shipNotes}
            onChange={(e) => setShipNotes(e.target.value)}
          />
        </FormGroup>
        {errorMessage && (
          <div style={{ color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
        )}
      </Modal>

      {/* Reject Modal */}
      <Modal
        isOpen={!!rejectModalRow}
        onClose={() => setRejectModalRow(null)}
        title={tNs('orders.reject.title', 'Reject Order')}
        size="small"
        footer={
          <>
            <ModalButton onClick={() => setRejectModalRow(null)} disabled={submitting}>
              {tNs('orders.reject.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="danger" onClick={handleReject} disabled={submitting}>
              {tNs('orders.reject.submit', 'Reject Order')}
            </ModalButton>
          </>
        }
      >
        <FormGroup>
          <FormLabel>{tNs('orders.reject.reason', 'Reason')} *</FormLabel>
          <FormTextArea
            rows={4}
            placeholder={tNs('orders.reject.reasonPlaceholder', '')}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
        </FormGroup>
        {errorMessage && (
          <div style={{ color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
        )}
      </Modal>

      {/* Create (주문 추가) Modal — 판매자가 구매자 대신 */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title={tNs('orders.create.title', 'Add an order for a buyer')}
        size="large"
        footer={
          <>
            <ModalButton onClick={() => setCreateOpen(false)} disabled={submitting}>
              {tNs('orders.create.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="primary" onClick={handleCreate} disabled={!createCanSave}>
              {tNs('orders.create.submit', 'Create order')}
            </ModalButton>
          </>
        }
      >
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6B7280', lineHeight: 1.6 }}>
          {tNs('orders.create.hint', 'The buyer is told you added this order on their behalf. If their Owner approval is on, it waits for that approval first.')}
        </p>

        <FormGroup>
          <FormLabel>{tNs('orders.create.buyer', 'Buyer')} *</FormLabel>
          <SearchableSelect
            options={createBuyers.map(b => ({
              value: b.entity_id,
              label: b.name,
              subLabel: b.status && b.status !== 'active' ? b.status : undefined
            }))}
            value={createBuyerId}
            onChange={(v) => pickCreateBuyer(v === null ? null : Number(v))}
            placeholder={tNs('orders.create.buyerPlaceholder', 'Search a buyer')}
            noOptionsMessage={tNs('orders.create.noBuyers', 'No buyers are linked to you yet')}
            allowClear
          />
        </FormGroup>

        {createBuyerId != null && (
          <>
            {createLoading ? (
              <div style={{ padding: 20, textAlign: 'center', color: '#6B7280', fontSize: 14 }}>
                {tNs('orders.amend.loading', 'Loading…')}
              </div>
            ) : createProducts.length === 0 ? (
              <div style={{ padding: 16, color: '#92400E', background: '#FFFBEB', borderRadius: 8, fontSize: 13, lineHeight: 1.6 }}>
                {tNs('orders.create.noProductsForBuyer', 'None of your products are linked to this buyer’s stock yet, so an order cannot be created for them.')}
              </div>
            ) : (
              <>
                {createLines.map((line, idx) => {
                  const prod = createProductById(line.ingredient_seller_product_id);
                  const qty = parseFloat(line.quantity_ordered);
                  const lineTotal = prod && Number.isFinite(qty) && qty > 0
                    ? Math.round(qty * prod.unit_price * 100) / 100 : 0;
                  return (
                    <div
                      key={line.key}
                      style={{
                        display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap',
                        padding: '10px 0', borderBottom: '1px solid #F3F4F6'
                      }}
                    >
                      <div style={{ flex: '2 1 240px', minWidth: 0 }}>
                        <FormLabel>{tNs('orders.amend.item', 'Item')}</FormLabel>
                        <SearchableSelect
                          options={createProducts.map(p => ({
                            value: p.ingredient_seller_product_id,
                            label: p.name || '-',
                            subLabel: `${formatMoney(p.unit_price)}${p.unit ? ` / ${p.unit}` : ''}`
                          }))}
                          value={line.ingredient_seller_product_id}
                          onChange={(v) => setCreateLines(prev => prev.map((l, i) =>
                            i === idx ? { ...l, ingredient_seller_product_id: v === null ? null : Number(v) } : l
                          ))}
                          placeholder={tNs('orders.amend.choose', 'Search a product')}
                          noOptionsMessage={tNs('orders.amend.noProducts', 'No matching product')}
                          allowClear
                        />
                      </div>
                      <div style={{ flex: '0 1 110px' }}>
                        <FormLabel>{tNs('orders.amend.qty', 'Qty')}</FormLabel>
                        <FormInput
                          type="number" min="0" step="any"
                          value={line.quantity_ordered}
                          onChange={(e) => setCreateLines(prev => prev.map((l, i) =>
                            i === idx ? { ...l, quantity_ordered: e.target.value } : l))}
                        />
                      </div>
                      <div style={{ flex: '0 1 110px', textAlign: 'right', paddingBottom: 8, fontSize: 13, color: '#374151' }}>
                        {formatMoney(lineTotal)}
                      </div>
                      <div style={{ paddingBottom: 4 }}>
                        <ModalButton
                          variant="danger"
                          onClick={() => setCreateLines(prev => prev.filter((_, i) => i !== idx))}
                          disabled={createLines.length <= 1}
                          title={tNs('orders.amend.removeLine', 'Remove this line') as string}
                        >
                          ✕
                        </ModalButton>
                      </div>
                    </div>
                  );
                })}

                <div style={{ margin: '12px 0 16px' }}>
                  <ModalButton
                    onClick={() => setCreateLines(prev => [...prev, {
                      key: `c-${Date.now()}-${prev.length}`,
                      ingredient_seller_product_id: null,
                      quantity_ordered: '1'
                    }])}
                  >
                    + {tNs('orders.amend.addLine', 'Add item')}
                  </ModalButton>
                </div>

                {renderDeliveryTotals({
                  itemsAfter: createSubtotal,
                  feeAfter: createFee,
                  totalAfter: createTotal,
                  rule: createDelivery ? createFeeCalc.rule : null,
                  showWaive: !!createDelivery && ((Number(createDelivery.terms?.delivery_fee) || 0) > 0 || createWaive),
                  waived: createWaive, onWaive: setCreateWaive
                })}

                <FormGroup>
                  <FormLabel>{tNs('orders.create.notes', 'Note (optional)')}</FormLabel>
                  <FormTextArea
                    rows={2}
                    placeholder={tNs('orders.create.notesPlaceholder', 'Anything the buyer should know about this order.') as string}
                    value={createNotes}
                    onChange={(e) => setCreateNotes(e.target.value)}
                  />
                </FormGroup>
              </>
            )}
          </>
        )}

        {errorMessage && (
          <div style={{ color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
        )}
      </Modal>

      {/* Amend (품목 수정) Modal */}
      <Modal
        isOpen={!!amendModalRow}
        onClose={() => setAmendModalRow(null)}
        title={tNs('orders.amend.title', 'Edit order items')}
        size="large"
        footer={
          <>
            <ModalButton onClick={() => setAmendModalRow(null)} disabled={submitting}>
              {tNs('orders.amend.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="primary" onClick={handleAmendClick} disabled={!amendCanSave}>
              {tNs('orders.amend.submit', 'Save changes')}
            </ModalButton>
          </>
        }
      >
        {amendLoading ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#6B7280', fontSize: 14 }}>
            {tNs('orders.amend.loading', 'Loading…')}
          </div>
        ) : (
          <>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6B7280', lineHeight: 1.6 }}>
              {tNs('orders.amend.hint', "The buyer is told what changed. Raising the total asks you to confirm; if the buyer's Owner approval is on, the new total waits for that approval.")}
            </p>

            {amendLines.map((line, idx) => {
              const prod = amendProductById(line.ingredient_seller_product_id);
              const qty = parseFloat(line.quantity_ordered);
              const lineTotal = prod && Number.isFinite(qty) && qty > 0
                ? Math.round(qty * prod.unit_price * 100) / 100 : 0;
              return (
                <div
                  key={line.key}
                  style={{
                    display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap',
                    padding: '10px 0', borderBottom: '1px solid #F3F4F6'
                  }}
                >
                  <div style={{ flex: '2 1 240px', minWidth: 0 }}>
                    <FormLabel>{tNs('orders.amend.item', 'Item')}</FormLabel>
                    {/* 카탈로그가 수백 줄이라 그냥 select 로는 못 고른다 — 이름으로 검색해 고른다.
                        공용 SearchableSelect(발주 담기 화면과 같은 것). */}
                    <SearchableSelect
                      options={amendProducts.map(p => ({
                        value: p.ingredient_seller_product_id,
                        label: p.name || '-',
                        subLabel: `${formatMoney(p.unit_price, amendModalRow?.currency)}${p.unit ? ` / ${p.unit}` : ''}`
                      }))}
                      value={line.ingredient_seller_product_id}
                      onChange={(v) => setAmendLines(prev => prev.map((l, i) =>
                        i === idx ? { ...l, ingredient_seller_product_id: v === null ? null : Number(v) } : l
                      ))}
                      placeholder={tNs('orders.amend.choose', 'Search a product')}
                      noOptionsMessage={tNs('orders.amend.noProducts', 'No matching product in your catalogue')}
                      allowClear
                    />
                  </div>
                  <div style={{ flex: '0 1 110px' }}>
                    <FormLabel>{tNs('orders.amend.qty', 'Qty')}</FormLabel>
                    <FormInput
                      type="number"
                      min="0"
                      step="any"
                      value={line.quantity_ordered}
                      onChange={(e) => setAmendLines(prev => prev.map((l, i) => i === idx ? { ...l, quantity_ordered: e.target.value } : l))}
                    />
                  </div>
                  <div style={{ flex: '0 1 110px', textAlign: 'right', paddingBottom: 8, fontSize: 13, color: '#374151' }}>
                    {formatMoney(lineTotal, amendModalRow?.currency)}
                  </div>
                  <div style={{ paddingBottom: 4 }}>
                    <ModalButton
                      variant="danger"
                      onClick={() => setAmendLines(prev => prev.filter((_, i) => i !== idx))}
                      disabled={amendLines.length <= 1}
                      title={tNs('orders.amend.removeLine', 'Remove this line') as string}
                    >
                      ✕
                    </ModalButton>
                  </div>
                </div>
              );
            })}

            <div style={{ margin: '12px 0 16px' }}>
              <ModalButton
                onClick={() => setAmendLines(prev => [...prev, {
                  key: `new-${Date.now()}-${prev.length}`,
                  ingredient_seller_product_id: null,
                  quantity_ordered: '1'
                }])}
              >
                + {tNs('orders.amend.addLine', 'Add item')}
              </ModalButton>
            </div>

            {renderDeliveryTotals({
              currency: amendModalRow?.currency,
              itemsBefore: amendOldSubtotal, itemsAfter: amendNewSubtotal,
              feeBefore: amendOldFee, feeAfter: amendNewFee,
              totalBefore: amendOriginalTotal, totalAfter: amendNewTotal,
              rule: amendDelivery ? amendFeeCalc.rule : null,
              raised: amendExceeds,
              showWaive: amendShowWaive, waived: amendWaive, onWaive: setAmendWaive,
              pickup: amendIsPickup
            })}

            {amendExceeds && (
              <div style={{
                background: '#FFFBEB', borderLeft: '4px solid #F59E0B', borderRadius: '0 8px 8px 0',
                color: '#92400E', fontSize: 13, padding: '10px 14px', margin: '0 0 16px', lineHeight: 1.6
              }}>
                <div>{tNs('orders.amend.raiseNotice', 'Order total rises {{totals}}. The buyer will be notified of the change.', { totals: amendTotalsText })}</div>
                {amendRaiseNeedsApproval && (
                  <div style={{ marginTop: 4 }}>
                    {tNs('orders.amend.raiseNeedsApproval', "This buyer requires Owner approval for the new total — the order leaves your list until it is approved.")}
                  </div>
                )}
              </div>
            )}

            <FormGroup>
              <FormLabel>{tNs('orders.amend.reason', 'Reason (optional)')}</FormLabel>
              <FormTextArea
                rows={3}
                placeholder={tNs('orders.amend.reasonPlaceholder', 'The buyer always sees what changed. Add a note if it helps.') as string}
                value={amendReason}
                onChange={(e) => setAmendReason(e.target.value)}
              />
            </FormGroup>

            {errorMessage && (
              <div style={{ color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
            )}
          </>
        )}
      </Modal>

      {/* 총액 인상 확인 — 확인하면 confirm_increase 로 저장 */}
      <ConfirmModal
        isOpen={amendRaiseConfirmOpen}
        title={tNs('orders.amend.confirmRaiseTitle', 'Raise the order total?')}
        message={
          tNs('orders.amend.confirmRaiseBody', '{{totals}} (+{{diff}}). The buyer is told what changed.', {
            totals: amendTotalsText,
            diff: formatMoney(amendRaiseDiff, amendModalRow?.currency)
          }) + (amendRaiseNeedsApproval
            ? '\n\n' + tNs('orders.amend.confirmRaiseApprovalBody', "The buyer's Owner must approve the new total. Until then the order is not in your list. If declined, it returns to the buyer as a draft and the buyer reorders. Once approved it comes back as Submitted — confirm it again.")
            : '')
        }
        confirmText={tNs('orders.amend.confirmRaiseOk', 'Raise total') as string}
        cancelText={tNs('orders.amend.cancel', 'Cancel') as string}
        type="warning"
        onConfirm={() => { setAmendRaiseConfirmOpen(false); handleAmend(true); }}
        onCancel={() => { setAmendRaiseConfirmOpen(false); setAmendServerRaise(null); }}
      />
      <ConfirmModal
        isOpen={amendPendingNotice}
        title={tNs('orders.amend.savedTitle', 'Order updated')}
        message={tNs('orders.amend.savedPendingApproval', "Saved — waiting for the buyer's Owner to approve the new total.")}
        confirmText={tNs('orders.amend.ok', 'OK') as string}
        type="info"
        singleButton
        onConfirm={() => setAmendPendingNotice(false)}
        onCancel={() => setAmendPendingNotice(false)}
      />

      {/* 출고 뒤 «실제 보낸 양으로 정정» Modal (2026-11-07) */}
      <Modal
        isOpen={!!correctRow}
        onClose={() => setCorrectRow(null)}
        title={tNs('orders.correct.title', 'Correct delivered quantities')}
        size="large"
        footer={
          <>
            <ModalButton onClick={() => setCorrectRow(null)} disabled={submitting}>
              {tNs('orders.correct.cancel', 'Cancel')}
            </ModalButton>
            <ModalButton variant="primary" onClick={() => setCorrectConfirmOpen(true)} disabled={!correctCanSave}>
              {tNs('orders.correct.submit', 'Save correction')}
            </ModalButton>
          </>
        }
      >
        {correctLoading ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#6B7280', fontSize: 14 }}>
            {tNs('orders.amend.loading', 'Loading…')}
          </div>
        ) : (
          <>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6B7280', lineHeight: 1.6 }}>
              {tNs('orders.correct.hint', 'Enter what was actually delivered. Quantities can only go down. The order total and the invoice are updated and the buyer is told.')}
            </p>
            {correctRow && !correctRow.can_correct && correctRow.correct_blocked && (
              <div style={{ color: '#DC2626', fontSize: 13, margin: '0 0 12px' }}>{correctBlockedText(correctRow)}</div>
            )}

            {correctItems.map((it) => {
              const ordered = Number(it.quantity_ordered) || 0;
              const q = correctLineQty(it);
              const price = Number(it.unit_price) || 0;
              const before = Math.round(ordered * price * 100) / 100;
              const after = correctLineInvalid(it) ? before : Math.round(q * price * 100) / 100;
              const exceeds = correctLineExceeds(it);
              return (
                <div key={it.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid #F3F4F6' }}>
                  <div style={{ flex: '2 1 220px', minWidth: 0 }}>
                    <FormLabel>{tNs('orders.correct.item', 'Item')}</FormLabel>
                    <div style={{ fontSize: 14, color: '#111827', paddingBottom: 8 }}>{it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)}</div>
                  </div>
                  <div style={{ flex: '0 1 130px' }}>
                    <FormLabel>{tNs('orders.correct.ordered', 'Ordered')}</FormLabel>
                    <div style={{ fontSize: 14, color: '#6B7280', paddingBottom: 8 }}>{lineQtyText(it, it.quantity_ordered)}</div>
                  </div>
                  <div style={{ flex: '0 1 120px' }}>
                    <FormLabel>{tNs('orders.correct.delivered', 'Delivered')}</FormLabel>
                    <FormInput
                      type="number"
                      min="0"
                      max={String(ordered)}
                      step="any"
                      value={correctQty[it.id] ?? ''}
                      style={exceeds ? { borderColor: '#DC2626' } : undefined}
                      onChange={(e) => setCorrectQty(prev => ({ ...prev, [it.id]: e.target.value }))}
                    />
                    {exceeds && (
                      <div style={{ color: '#DC2626', fontSize: 12, marginTop: 4 }}>{tNs('orders.correct.exceedsOrdered', 'Cannot exceed the ordered quantity')}</div>
                    )}
                  </div>
                  <div style={{ flex: '0 1 150px', textAlign: 'right', paddingBottom: 8, fontSize: 13, color: '#374151' }}>
                    <div style={{ fontSize: 11, color: '#9CA3AF' }}>{tNs('orders.correct.lineTotal', 'Line total')}</div>
                    {Math.abs(after - before) > 0.005
                      ? <><span style={{ color: '#9CA3AF', textDecoration: 'line-through' }}>{formatMoney(before, correctRow?.currency)}</span>{' → '}<strong>{formatMoney(after, correctRow?.currency)}</strong></>
                      : formatMoney(before, correctRow?.currency)}
                  </div>
                </div>
              );
            })}

            <div style={{ background: '#F9FAFB', borderRadius: 8, padding: '12px 14px', margin: '16px 0', fontSize: 13, color: '#6B7280', lineHeight: 1.7 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span>{tNs('orders.correct.itemsTotal', 'Items total')}</span>
                <span style={{ fontSize: 14 }}>
                  <span style={{ color: '#9CA3AF', textDecoration: 'line-through' }}>{formatMoney(correctItemsBefore, correctRow?.currency)}</span>
                  {'  →  '}
                  <strong style={{ color: '#111827' }}>{formatMoney(correctItemsAfter, correctRow?.currency)}</strong>
                </span>
              </div>
              {correctDeliveryFee > 0 && (
                <div>{tNs('orders.correct.deliveryUnchanged', 'Delivery fee {{fee}} stays the same', { fee: formatMoney(correctDeliveryFee, correctRow?.currency) })}</div>
              )}
              {correctRow?.trade_invoice && (
                <div>{tNs('orders.correct.invoiceWillUpdate', 'Invoice {{number}} will be updated', { number: correctRow.trade_invoice.invoice_number })}</div>
              )}
            </div>

            {correctReducesBuyerStock && (
              <div style={{ background: '#FFFBEB', borderLeft: '4px solid #F59E0B', borderRadius: '0 8px 8px 0', color: '#92400E', fontSize: 13, padding: '10px 14px', margin: '0 0 16px', lineHeight: 1.6 }}>
                {tNs('orders.correct.receivedNotice', "The buyer has already received this order — their stock will be reduced by the difference.")}
              </div>
            )}
            {correctAllZero && (
              <div style={{ color: '#DC2626', fontSize: 13, margin: '0 0 12px' }}>{tNs('orders.correct.keepOneLine', 'An order must keep at least one item')}</div>
            )}

            <FormGroup>
              <FormLabel>{tNs('orders.correct.reason', 'Reason (required)')}</FormLabel>
              <FormTextArea
                rows={3}
                placeholder={tNs('orders.correct.reasonPlaceholder', 'e.g. Shipped 1 kg instead of 2 kg') as string}
                value={correctReason}
                onChange={(e) => setCorrectReason(e.target.value)}
              />
            </FormGroup>

            {errorMessage && (
              <div style={{ color: '#DC2626', fontSize: 13 }}>{errorMessage}</div>
            )}
            {correctNoLines && correctRow && (
              <div style={{ marginTop: 8 }}>
                <ThemedButton size="small" variant="danger-outline" onClick={() => { const r = correctRow; setCorrectRow(null); setCorrectNoLines(false); setErrorMessage(null); setCancelTarget({ id: r.id, po_number: r.po_number, currency: r.currency }); }}>
                  {tNs('orders.correct.cancelInstead', 'Cancel order instead')}
                </ThemedButton>
              </div>
            )}
          </>
        )}
      </Modal>
      <ConfirmModal
        isOpen={correctConfirmOpen}
        title={tNs('orders.correct.confirmTitle', 'Lower the order to {{total}}?', { total: formatMoney(correctTotalAfter, correctRow?.currency) })}
        message={
          tNs('orders.correct.confirmBody', '{{count}} item(s) changed. The buyer is notified.', { count: correctChanged.length })
          + (correctRow?.trade_invoice ? '\n\n' + tNs('orders.correct.invoiceWillUpdate', 'Invoice {{number}} will be updated', { number: correctRow.trade_invoice.invoice_number }) : '')
        }
        confirmText={tNs('orders.correct.confirmOk', 'Save correction') as string}
        cancelText={tNs('orders.correct.cancel', 'Cancel') as string}
        type="warning"
        onConfirm={() => { setCorrectConfirmOpen(false); handleCorrect(); }}
        onCancel={() => setCorrectConfirmOpen(false)}
      />
      <ConfirmModal
        isOpen={correctSavedOpen}
        title={tNs('orders.correct.savedTitle', 'Quantities corrected')}
        message={tNs('orders.correct.saved', 'The order and its invoice were updated, and the buyer was told.')}
        confirmText={tNs('orders.correct.ok', 'OK') as string}
        type="info"
        singleButton
        onConfirm={() => setCorrectSavedOpen(false)}
        onCancel={() => setCorrectSavedOpen(false)}
      />

      {/* Sprint 5: Detail drawer — items + DeliveryTimeline */}
      <Modal
        isOpen={!!detailRow}
        onClose={closeDetail}
        title={detailRow ? `${detailRow.po_number}` : ''}
        size="large"
        phoneFullScreen
        footer={isPhone ? (detailRow ? (() => {
          // 폰: 한 줄 — [지금 할 일] [Share] [⋯] (지금 할 일이 없으면 [Share] [⋯] [Close]) · 2026-11-30 설계 §3-4
          const acts = sellerOrderActions(detailRow, actionReasons(detailRow));
          // 상세 창 안에서는 반품·환불 칸이 이미 맨 위(실제 Approve·Reject·환불 버튼은 그 칸) — 아래 줄에 «Review return»·«Refund» 를 또 두지 않는다(Fable 보완 3)
          const primary = acts.primary && (acts.primary.id === 'reviewReturn' || acts.primary.id === 'refund') ? null : acts.primary;
          const detailMore = acts.more.filter(a => a.id !== 'view');
          const shareItems = detailFull ? [
            { id: 'wa', label: tNs('orders.detail.shareWhatsApp', 'Share via WhatsApp'), onClick: () => shareSellerOrderViaWhatsApp(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')) },
            { id: 'apps', label: tNs('orders.detail.shareApps', 'KakaoTalk / other apps'), onClick: async () => showAppShareResult(await shareTextViaApps(sellerOrderShareText(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')), detailFull.po_number || undefined)) },
            { id: 'pack', label: tNs('orders.detail.sharePackingList', 'Packing list (no prices)'), onClick: () => shareSellerPackingListViaWhatsApp(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')) },
            { id: 'packApps', label: tNs('orders.detail.sharePackingApps', 'Packing list → KakaoTalk / other apps'), onClick: async () => showAppShareResult(await shareTextViaApps(sellerPackingListText(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')), detailFull.po_number || undefined)) },
          ] : [];
          return (
            <div style={{ display: 'flex', gap: 8, width: '100%', alignItems: 'center' }} data-testid="seller-detail-phone-footer">
              {primary && (
                <ThemedButton variant="primary" style={{ flex: 1, minHeight: 44 }} onClick={() => runAction(detailRow, primary.id, true)} data-testid="seller-detail-primary">
                  {actionLabel(primary, tNs)}
                </ThemedButton>
              )}
              {shareItems.length > 0 && (
                <OverflowMenu presentation="sheet" triggerSize={44} triggerLabel={tNs('orders.phone.share', 'Share')} ariaLabel={tNs('orders.phone.share', 'Share')} sheetTitle={tNs('orders.phone.share', 'Share')} closeLabel={tNs('orders.detail.close', 'Close')} items={shareItems} />
              )}
              {detailMore.length > 0 && (
                <OverflowMenu presentation="sheet" triggerSize={44} ariaLabel={tNs('orders.phone.more', 'More actions')} sheetTitle={detailRow.po_number} closeLabel={tNs('orders.detail.close', 'Close')} items={toMenuItems(detailMore, tNs, (id) => runAction(detailRow, id, true))} />
              )}
              {!primary && (
                <ThemedButton variant="outline" style={{ flex: 1, minHeight: 44 }} onClick={closeDetail}>{tNs('orders.detail.close', 'Close')}</ThemedButton>
              )}
            </div>
          );
        })() : undefined) : (
          <>
            <ModalButton variant="secondary" onClick={closeDetail}>
              {tNs('orders.detail.close', 'Close')}
            </ModalButton>
            {/* 2026-09-29 Irene 「그룹챗에 항상 넘기는데 주문이 많으면 캡쳐가 안돼」 — 상세에서 바로 WhatsApp 공유 */}
            {detailFull && (
              <ModalButton
                onClick={() => shareSellerOrderViaWhatsApp(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other'))}
              >
                {tNs('orders.detail.shareWhatsApp', 'Share via WhatsApp')}
              </ModalButton>
            )}
            {detailFull && (
              <ModalButton
                variant="secondary"
                onClick={async () => showAppShareResult(await shareTextViaApps(sellerOrderShareText(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')), detailFull.po_number || undefined))}
              >
                {tNs('orders.detail.shareApps', 'KakaoTalk / other apps')}
              </ModalButton>
            )}
            {/* 2026-10-05 Irene 「가격말고 딱 일하게 배송준비해야하는 정보만」 — 직원용: 품목·수량·배송지만 */}
            {detailFull && (
              <ModalButton
                variant="secondary"
                onClick={() => shareSellerPackingListViaWhatsApp(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other'))}
              >
                {tNs('orders.detail.sharePackingList', 'Packing list (no prices)')}
              </ModalButton>
            )}
            {detailFull && (
              <ModalButton
                variant="secondary"
                onClick={async () => showAppShareResult(await shareTextViaApps(sellerPackingListText(detailFull, formatQuantity, tNs('orders.detail.uncategorized', 'Other')), detailFull.po_number || undefined))}
              >
                {tNs('orders.detail.sharePackingApps', 'Packing list → KakaoTalk / other apps')}
              </ModalButton>
            )}
            {/* 조건별 버튼 — 목록 줄과 같은 함수(sellerOrderActions.ts · 2026-11-30). 예전엔 두 벌이라 거절·품목 수정·출고 기록·송장 수정이 빠져 있었다. */}
            {detailRow && sellerOrderButtons(detailRow, actionReasons(detailRow))
              .filter(a => a.id !== 'view' && a.id !== 'print')
              .map(a => (
                <ModalButton
                  key={a.id}
                  disabled={a.disabled}
                  title={a.reason}
                  onClick={() => runAction(detailRow, a.id, true)}
                >
                  {actionLabel(a, tNs)}
                </ModalButton>
              ))}
          </>
        )}
      >
        {detailLoading ? (
          <div style={{ padding: 32, textAlign: 'center', color: '#4B5563' }}>
            {tNs('orders.detail.loading', 'Loading…')}
          </div>
        ) : !detailFull ? (
          <div style={{ padding: 32, textAlign: 'center', color: '#4B5563' }}>
            {tNs('orders.detail.notFound', 'Not found')}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            {/* 오너 승인 대기(hold) 안내 띠 — 판매자는 읽기만(2026-11-17 seller hold) */}
            {!!detailFull.seller_hold && (
              <div role="status" style={{ padding: '10px 12px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', fontSize: 13, lineHeight: 1.5 }}>
                <strong>{tNs('status.awaitingOwner', 'Awaiting owner approval')}</strong> — {holdLine(detailFull.seller_hold, detailFull.currency)}
                <div style={{ marginTop: 2 }}>{tNs('orders.hold.banner', "Waiting for the buyer's owner to approve this change. Don't prepare or ship until it is approved.")}</div>
              </div>
            )}
            {detailFull.short_claim && (
              <div id="seller-detail-short" style={{ scrollMarginTop: 8 }}>
                <SellerShortClaimPanel
                  key={`${detailFull.id}-${detailFull.short_claim.state}`}
                  poId={detailFull.id}
                  claim={detailFull.short_claim}
                  currency={detailFull.currency}
                  shipped={!!detailFull.shipped_at}
                  invoiceStatus={detailFull.trade_invoice?.status}
                  onDone={() => { refreshAll(); if (detailRow) openDetail(detailRow); setRefundReload(x => x + 1); window.dispatchEvent(new Event('refreshBadgeCounts')); }}
                  tNs={tNs}
                  formatMoney={formatMoney}
                />
              </div>
            )}
            {/* 일부 배송으로 이어진 주문 (2026-12-25) */}
            {(detailFull.split_root || (detailFull.split_children || []).length > 0) && (
              <div style={{ padding: '8px 12px', borderRadius: 8, background: '#F0EFFF', border: '1px solid #C7D2FE' }}>
                <SplitOrderTag order={detailFull} onOpen={openLinked} full />
              </div>
            )}
            {/* Header summary — 폰은 한 상자(구매자 · 상태 · 합계) */}
            {isPhone ? (
              <div style={{ padding: 12, background: '#F9FAFB', borderRadius: 8, display: 'grid', gap: 6 }} data-testid="seller-detail-phone-summary">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                  <strong style={{ fontSize: 15, color: '#0A2540', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detailFull.buyer?.name || '—'}</strong>
                  <strong style={{ fontSize: 16, color: '#0A2540', whiteSpace: 'nowrap' }}>{formatMoney(detailFull.total_amount, detailFull.currency)}</strong>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <MobileTag $tone={toneOf(StatusVariantMap[detailFull.status] || 'info')}>{tNs(`status.${sellerStatusKey(detailFull.status, detailFull)}`, sellerStatusKey(detailFull.status, detailFull))}</MobileTag>
                  {detailRow && (() => { const g = sellerPaymentTag(detailRow); return <MobileTag $tone={toneOf(g.tone)}>{tNs(`payment.${g.key}`, g.fallback)}</MobileTag>; })()}
                  {detailFull.buyer?.type && <span style={{ fontSize: 12, color: '#6B7280' }}>{tNs(`orders.buyerType.${detailFull.buyer.type}`, detailFull.buyer.type)}</span>}
                </div>
                {detailRow && infoLinesFor({ ...detailRow, ...detailFull }).map((l, i) => <div key={i} style={{ fontSize: 12, color: '#B45309', fontWeight: 600 }}>{l}</div>)}
                {Number(detailFull.returned_amount) > 0 && (
                  <div style={{ fontSize: 12, color: '#4B5563' }}>
                    {tNs('orders.returns.returnedLine', 'Returned −{{amount}}', { amount: formatMoney(detailFull.returned_amount, detailFull.currency) })}
                    {' · '}
                    <strong style={{ color: '#0A2540' }}>{tNs('orders.returns.netLine', 'Net {{amount}}', { amount: formatMoney(Math.max(0, (Number(detailFull.total_amount) || 0) - (Number(detailFull.returned_amount) || 0)), detailFull.currency) })}</strong>
                  </div>
                )}
              </div>
            ) : (
            <FormGrid3>
              <div style={{ padding: 12, background: '#F9FAFB', borderRadius: 8 }}>
                <div style={{ fontSize: 11, color: '#4B5563', fontWeight: 600, textTransform: 'uppercase' }}>
                  {tNs('orders.detail.buyer', 'Buyer')}
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0A2540', marginTop: 2 }}>
                  {detailFull.buyer?.name || '—'}
                </div>
                <div style={{ fontSize: 11, color: '#6B7280' }}>
                  {detailFull.buyer?.type || ''}
                </div>
              </div>
              <div style={{ padding: 12, background: '#F9FAFB', borderRadius: 8 }}>
                <div style={{ fontSize: 11, color: '#4B5563', fontWeight: 600, textTransform: 'uppercase' }}>
                  {tNs('orders.detail.status', 'Status')}
                </div>
                {/* 목록과 **같은 단어**를 쓴다 — 목록은 "완료", 열면 "수령" 이면 같은 주문을 두 말로 부르게 된다. */}
                <DataTableStatus variant={StatusVariantMap[detailFull.status] || 'info'}>
                  {tNs(`status.${sellerStatusKey(detailFull.status, detailFull)}`, sellerStatusKey(detailFull.status, detailFull))}
                </DataTableStatus>
                {detailFull.status === 'confirmed' && !detailFull.shipped_at && !(detailRow?.is_service_only ?? detailFull.is_service_only) && (
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#B45309', marginTop: 4 }}>
                    {tNs('orders.badge.notShippedYet', 'Not shipped yet')}
                  </div>
                )}
                {!!detailFull.seller_hold && (
                  <div style={{ fontSize: 11, fontWeight: 600, color: '#B45309', marginTop: 4 }}>
                    {holdLine(detailFull.seller_hold, detailFull.currency)}
                  </div>
                )}
                {detailFull.status === 'delivered' && !!detailFull.auto_receive_at && (
                  <div style={{ fontSize: 11, color: '#6B7280', marginTop: 4 }}>
                    {tNs('orders.badge.autoCompletes', 'Auto-completes {{date}}').replace('{{date}}', formatDateTime(detailFull.auto_receive_at))}
                  </div>
                )}
              </div>
              <div style={{ padding: 12, background: '#F9FAFB', borderRadius: 8 }}>
                <div style={{ fontSize: 11, color: '#4B5563', fontWeight: 600, textTransform: 'uppercase' }}>
                  {tNs('orders.detail.total', 'Total')}
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#0A2540', marginTop: 2 }}>
                  {formatMoney(detailFull.total_amount, detailFull.currency)}
                </div>
                {Number(detailFull.returned_amount) > 0 && (
                  <div style={{ fontSize: 12, color: '#4B5563', marginTop: 4, lineHeight: 1.6 }}>
                    <div>{tNs('orders.returns.returnedLine', 'Returned −{{amount}}', { amount: formatMoney(detailFull.returned_amount, detailFull.currency) })}</div>
                    <div style={{ fontWeight: 600, color: '#0A2540' }}>{tNs('orders.returns.netLine', 'Net {{amount}}', { amount: formatMoney(Math.max(0, (Number(detailFull.total_amount) || 0) - (Number(detailFull.returned_amount) || 0)), detailFull.currency) })}</div>
                  </div>
                )}
              </div>
            </FormGrid3>
            )}

            {isPhone && detailUrgent && renderReturnsRefund()}

            {/* Items — 폰은 표 대신 줄(이름 / 수량×단가 · 금액 / 발송·수령) */}
            {isPhone ? (
              <div data-testid="seller-detail-phone-items">
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>
                  {tNs('orders.detail.items', 'Items')} ({(detailFull.items || []).length})
                </div>
                <div style={{ border: '1px solid #C7CED6', borderRadius: 8, overflow: 'hidden' }}>
                  {groupItemsBySellerCategory<any>(detailFull.items).map((g, _gi, all) => (
                    <React.Fragment key={g.key}>
                      {(g.name || all.length > 1) && (
                        <div style={{ padding: '6px 12px', background: '#F1F4F8', fontSize: 12, fontWeight: 700, color: '#0A2540' }}>
                          {g.name || tNs('orders.detail.uncategorized', 'Other')} <span style={{ color: '#4B5563', fontWeight: 600 }}>({g.items.length})</span>
                        </div>
                      )}
                      {g.items.map((it: any) => (
                        <PhoneDetailItem key={it.id}>
                          <strong>{it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)}</strong>
                          <div className="row2">
                            <span className="sub">{lineQtyText(it, it.quantity_ordered)} × {formatMoney(it.unit_price, detailFull.currency)}</span>
                            <strong>{formatMoney(it.line_total, detailFull.currency)}</strong>
                          </div>
                          <div className="sub">
                            {!it.is_service && (
                              <span style={{ color: it.shipped_at ? '#047857' : '#B45309' }}>
                                {it.shipped_at ? `${tNs('orders.detail.shipped', 'Shipped')} ✓ ${formatDate(it.shipped_at)}` : tNs('orders.detail.notShipped', 'Not dispatched yet')}
                              </span>
                            )}
                            {' · '}{tNs('orders.detail.received', 'Received')}: {Number(it.quantity_received) || 0}
                          </div>
                          {it.stock_tracked && !it.shipped_at && it.stock_available_units != null && (
                            <div className="sub" style={{ fontWeight: (it.stock_short_units || 0) > 0 ? 700 : 400, color: (it.stock_short_units || 0) > 0 ? '#EF4444' : '#6B7280' }}>
                              {(it.stock_short_units || 0) > 0
                                ? tNs('orders.detail.stockShort', 'Available now {{available}} · short {{short}}').replace('{{available}}', String(it.stock_available_units)).replace('{{short}}', String(it.stock_short_units))
                                : tNs('orders.detail.stockOk', 'Available now {{available}}').replace('{{available}}', String(it.stock_available_units))}
                            </div>
                          )}
                        </PhoneDetailItem>
                      ))}
                    </React.Fragment>
                  ))}
                </div>
              </div>
            ) : (
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>
                {tNs('orders.detail.items', 'Items')}
              </div>
              <div style={{ border: '1px solid #C7CED6', borderRadius: 8, overflow: 'hidden' }}>
                <div style={{
                  display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr',
                  padding: '8px 12px', background: '#F9FAFB',
                  fontSize: 11, fontWeight: 600, color: '#4B5563', textTransform: 'uppercase'
                }}>
                  <div>{tNs('orders.detail.ingredient', 'Ingredient')}</div>
                  <div style={{ textAlign: 'right' }}>{tNs('orders.detail.qty', 'Qty')}</div>
                  <div style={{ textAlign: 'right' }}>{tNs('orders.detail.unitPrice', 'Unit Price')}</div>
                  <div style={{ textAlign: 'right' }}>{tNs('orders.detail.lineTotal', 'Total')}</div>
                </div>
                {/* 2026-09-29 Irene 「카테고리별로 묶어서 주문관리하게」 — 판매자 카테고리 묶음, 묶음 안은 주문 순서 */}
                {groupItemsBySellerCategory<any>(detailFull.items).map((g, _gi, all) => (
                  <React.Fragment key={g.key}>
                  {/* 카테고리가 하나도 없는 주문(연결 없는 옛 발주)은 제목 줄 없이 예전 모양 그대로 */}
                  {(g.name || all.length > 1) && <div style={{
                    padding: '6px 12px', borderTop: '1px solid #C7CED6', background: '#F1F4F8',
                    fontSize: 12, fontWeight: 700, color: '#0A2540'
                  }}>
                    {g.name || tNs('orders.detail.uncategorized', 'Other')} <span style={{ color: '#4B5563', fontWeight: 600 }}>({g.items.length})</span>
                  </div>}
                {g.items.map((it: any) => (
                  <div key={it.id} style={{
                    display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr',
                    padding: '10px 12px', borderTop: '1px solid #F1F4F8',
                    fontSize: 13, color: '#0A2540', alignItems: 'center'
                  }}>
                    <div>
                      {/* 공급업체가 보는 화면 — 판매 상품 이름은 저장된 그대로, 연결 없는 줄의 우리 재고 이름만 한글 괄호를 뗀다.
                          우리 내부명(Buyer ref)은 싣지 않는다(2026-09-11 Irene · 인쇄/WhatsApp 2026-08-31 과 같은 원칙). SKU 는 이 판매자 자기 목록의 번호라 그대로. */}
                      <strong>{it.seller_product_name || supplierFacingName(it.ingredient?.name || it.description || `#${it.ingredient_id}`)}</strong>
                      {it.seller_product_sku && (
                        <div style={{ fontSize: 11, color: '#6B7280' }}>SKU: {it.seller_product_sku}</div>
                      )}
                      <div style={{ fontSize: 11, color: '#4B5563' }}>
                        {tNs('orders.detail.received', 'Received')}: {Number(it.quantity_received) || 0}
                      </div>
                      {/* 품목별 발송 표시 (2026-10-08) */}
                      {!it.is_service && (
                        <div style={{ fontSize: 11, color: it.shipped_at ? '#047857' : '#B45309' }}>
                          {it.shipped_at
                            ? `${tNs('orders.detail.shipped', 'Shipped')} ✓ ${formatDate(it.shipped_at)}`
                            : tNs('orders.detail.notShipped', 'Not dispatched yet')}
                        </div>
                      )}
                      {it.stock_tracked && !it.shipped_at && it.stock_available_units != null && (
                        <div
                          style={{ fontSize: 11, fontWeight: (it.stock_short_units || 0) > 0 ? 700 : 400, color: (it.stock_short_units || 0) > 0 ? '#EF4444' : '#6B7280' }}
                          title={tNs('orders.detail.stockHint', 'Counted after earlier orders. For recipe products, the scarcest ingredient decides.') as string}
                        >
                          {(it.stock_short_units || 0) > 0
                            ? tNs('orders.detail.stockShort', 'Available now {{available}} · short {{short}}').replace('{{available}}', String(it.stock_available_units)).replace('{{short}}', String(it.stock_short_units))
                            : tNs('orders.detail.stockOk', 'Available now {{available}}').replace('{{available}}', String(it.stock_available_units))}
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      {/* 2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게」 — «10 kg × 2 carton» */}
                      {lineQtyText(it, it.quantity_ordered)}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      {formatMoney(it.unit_price, detailFull.currency)}
                    </div>
                    <div style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatMoney(it.line_total, detailFull.currency)}
                    </div>
                  </div>
                ))}
                  </React.Fragment>
                ))}
              </div>
            </div>
            )}

            {/* DeliveryTimeline */}
            {detailFull.tracking_info && isPhone && ['received', 'partial_received', 'delivered', 'cancelled'].includes(detailFull.status) && (
              <details data-testid="seller-detail-phone-timeline">
                <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', fontSize: 13, fontWeight: 600, color: '#0A2540', cursor: 'pointer' }}>
                  {tNs('orders.phone.deliveryHistory', 'Delivery history')} <span aria-hidden="true" style={{ marginLeft: 6, color: '#6B7280' }}>▾</span>
                </summary>
                <DeliveryTimeline
                  events={(detailFull.tracking_info?.events || []).filter((e: any) => !e?.buyer_only)}
                  carrier_name={detailFull.tracking_info?.carrier_name}
                  carrier_code={detailFull.tracking_info?.carrier_code}
                  tracking_number={detailFull.tracking_info?.tracking_number}
                  tracking_url={detailFull.tracking_info?.tracking_url}
                  estimated_arrival={detailFull.tracking_info?.estimated_arrival}
                />
              </details>
            )}
            {detailFull.tracking_info && !(isPhone && ['received', 'partial_received', 'delivered', 'cancelled'].includes(detailFull.status)) && (
              <DeliveryTimeline
                events={(detailFull.tracking_info?.events || []).filter((e: any) => !e?.buyer_only)}
                carrier_name={detailFull.tracking_info?.carrier_name}
                carrier_code={detailFull.tracking_info?.carrier_code}
                tracking_number={detailFull.tracking_info?.tracking_number}
                tracking_url={detailFull.tracking_info?.tracking_url}
                estimated_arrival={detailFull.tracking_info?.estimated_arrival}
              />
            )}

            {/* 반품·환불 — 폰에서 처리할 것이 있으면 위로 올라간다(2026-11-30 설계 §3-4) */}
            {!(isPhone && detailUrgent) && renderReturnsRefund()}

            {/* 취소된 주문 — 사유 · 같이 취소된 청구서 (2026-11-23) */}
            {detailFull.status === 'cancelled' && (
              <div style={{ background: '#FEF2F2', borderLeft: '4px solid #DC2626', borderRadius: '0 8px 8px 0', padding: '10px 14px', fontSize: 13, color: '#374151', lineHeight: 1.6 }}>
                <div style={{ fontWeight: 600, color: '#991B1B' }}>{tNs('orders.cancel.cancelledTitle', 'Cancelled')}{detailFull.cancelled_at ? ` · ${formatDateTime(detailFull.cancelled_at)}` : ''}</div>
                {detailFull.cancelled_reason && <div>{detailFull.cancelled_reason}</div>}
                {detailFull.trade_invoice?.status === 'cancelled' && (
                  <div style={{ color: '#6B7280' }}>{tNs('orders.cancel.invoiceWasCancelled', 'Invoice {{number}} was cancelled', { number: detailFull.trade_invoice.invoice_number })}</div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* 반품 (2026-11-17) — 판매자 직접 반품 창 · 승인 확인 · 거절 사유 · 끝난 뒤 알림 */}
      <SellerReturnModal
        target={returnTarget}
        onClose={() => setReturnTarget(null)}
        onDone={(msg) => { setReturnTarget(null); setReturnNote(msg); refreshAll(); }}
        tNs={tNs}
        formatMoney={formatMoney}
      />
      <SellerCancelModal
        target={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onDone={(msg) => { setCancelTarget(null); setReturnNote(msg); refreshAll(); }}
        tNs={tNs}
        formatMoney={formatMoney}
      />
      <ConfirmModal
        isOpen={approveRid != null}
        title={tNs('orders.returns.approveTitle', 'Approve this return?')}
        message={detailRow?.return_settlement === 'refund'
          ? tNs('orders.returns.approveBodyRefund', "This order is paid. The buyer's stock goes down, your stock comes back, and the amount becomes a refund you send to the buyer.")
          : tNs('orders.returns.approveBody', "The buyer's stock goes down, your stock comes back, and the amount is taken off the invoice.")}
        confirmText={tNs('orders.returns.approve', 'Approve') as string}
        cancelText={tNs('orders.correct.cancel', 'Cancel') as string}
        type="warning"
        onConfirm={() => { const rid = approveRid; setApproveRid(null); if (rid != null) approveReturn(rid); }}
        onCancel={() => setApproveRid(null)}
      />
      <Modal
        isOpen={rejectRid != null}
        onClose={() => setRejectRid(null)}
        title={tNs('orders.returns.rejectTitle', 'Reject this return?')}
        footer={
          <>
            <ThemedButton variant="outline" onClick={() => setRejectRid(null)}>{tNs('orders.correct.cancel', 'Cancel')}</ThemedButton>
            <ThemedButton variant="danger" disabled={rejectText.trim().length < 1} onClick={() => { const rid = rejectRid; setRejectRid(null); if (rid != null) rejectReturn(rid, rejectText); }}>
              {tNs('orders.returns.reject', 'Reject')}
            </ThemedButton>
          </>
        }
      >
        <FormGroup>
          <FormLabel>{tNs('orders.returns.rejectReason', 'Rejection reason:')}</FormLabel>
          <FormTextArea rows={3} value={rejectText} onChange={(e) => setRejectText(e.target.value)} />
        </FormGroup>
      </Modal>
      <ConfirmModal
        isOpen={!!returnNote}
        title={tNs('orders.returns.doneTitle', 'Return processed')}
        message={returnNote || ''}
        confirmText={tNs('orders.correct.ok', 'OK') as string}
        type="info"
        singleButton
        onConfirm={() => setReturnNote(null)}
        onCancel={() => setReturnNote(null)}
      />

      {/* sellerScope is preserved as a prop so the backend can later branch
          if it ever needs to disambiguate seller_type from a hint. */}
      <input type="hidden" data-seller-scope={sellerScope} />
      <AlertDialog
        isOpen={!!shareNote}
        onClose={() => setShareNote(null)}
        title={shareNote?.title || ''}
        message={shareNote?.message || ''}
      />
    </Container>
  );
};

export default IncomingOrdersView;
