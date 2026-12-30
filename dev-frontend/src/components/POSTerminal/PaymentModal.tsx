import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ModalButton as Button, FormLabel as Label } from '../UI/Modal';
import {
  Section,
  RadioGroup,
  RadioButton,
  TotalSection,
  TotalLabel,
  TotalPrice
} from '../Common/Modal';
import styled from 'styled-components';
import { formatCurrency } from '../../utils/currency';
import { resolvePaymentSubtype, CARD_TYPE_OPTIONS, EWALLET_TYPE_LABELS } from '../../constants';
import { useStore } from '../../contexts/StoreContext';
import { useOffline } from '../../contexts/OfflineContext';
import { isOfflineMainPos } from '../../utils/offlineMainPos';
import DiscountPinModal from './DiscountPinModal';

import { getAuthToken } from '../../utils/auth';
import { getEcrBridge } from '../../utils/nativeEcr';
import { runTerminalSale, recordTerminalManually, saveTerminalHost, voidTerminalTxn, terminalRef, TerminalPhase, TerminalTxn } from '../../utils/terminalSale';
import { setPendingTerminalLink } from '../../utils/terminalPaymentLink';
import TerminalPanel from './TerminalPanel';
import StaffMealLimitPanel, { useStaffMealInfo, limitOnFromSettings, StaffMealQuote, StaffMealTender } from './StaffMealLimitPanel';
import { savedUnitNames } from '../../utils/staffMealNames';
import StaffMealNamePicker, { staffMealNamesComplete } from './StaffMealNamePicker';
const OrderSummary = styled.div`
  background: linear-gradient(to bottom, #F1F4F8, #F1F5F9);
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 20px;
  border: 1px solid #E2E8F0;
`;

const SummaryRow = styled.div`
  display: flex;
  justify-content: space-between;
  margin-bottom: 16px;
  font-size: 15px;

  &:last-child {
    margin-bottom: 0;
  }
`;

const SummaryLabel = styled.span`
  color: #4B5563;
`;

const SummaryValue = styled.span`
  font-weight: 500;
  color: #1F2937;
`;

const InputSection = styled.div`
  margin-bottom: 20px;
`;

const AmountInput = styled.input`
  width: 100%;
  padding: 12px 16px;
  font-size: 18px;
  font-weight: 600;
  border: 2px solid #C7CED6;
  border-radius: 8px;
  text-align: center;
  color: #1F2937;
  transition: all 0.15s;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &::placeholder {
    color: #6B7280;
    font-weight: 400;
  }
`;

const QuickAmountGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-top: 12px;
`;

const QuickAmountBtn = styled.button<{ selected?: boolean }>`
  padding: 10px;
  border: 1px solid ${props => props.selected ? '#635BFF' : '#C7CED6'};
  background: ${props => props.selected ? 'rgba(99, 91, 255, 0.1)' : 'white'};
  color: ${props => props.selected ? '#635BFF' : '#1F2937'};
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  
  &:hover {
    border-color: ${props => props.selected ? '#635BFF' : '#6B7280'};
    background: ${props => props.selected ? 'rgba(99, 91, 255, 0.1)' : '#F9FAFB'};
  }
`;

const ChangeDisplay = styled.div`
  background: #F0FDF4;
  border: 1px solid #86EFAC;
  border-radius: 8px;
  padding: 16px;
  text-align: center;
  margin-top: 16px;
`;

const ChangeLabel = styled.div`
  font-size: 14px;
  color: #059669;
  margin-bottom: 4px;
`;

const ChangeAmount = styled.div`
  font-size: 24px;
  font-weight: 700;
  color: #047857;
`;

const DiscountRow = styled(SummaryRow)`
  color: #10B981;
`;

const PointsSection = styled.div`
  background: #F9FAFB;
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 20px;
`;

const PointsHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px;
  background: #F9FAFB;
  border-radius: 8px;
  margin-bottom: 12px;
`;

const PointsTitle = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
`;

const PointsTier = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const PointsBalance = styled.div`
  font-size: 20px;
  font-weight: 700;
  color: #635BFF;
`;

const PointsToggle = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  margin-bottom: 12px;

  input {
    width: 18px;
    height: 18px;
    accent-color: #635BFF;
  }

  span {
    font-size: 14px;
    font-weight: 500;
    color: #1F2937;
  }
`;

const PointsSlider = styled.input`
  width: 100%;
  height: 8px;
  border-radius: 4px;
  background: #C7CED6;
  accent-color: #635BFF;
  cursor: pointer;
`;

const PointsInfo = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12px;
  padding: 12px;
  background: #EFF6FF;
  border-radius: 8px;
`;

const PointsUsing = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
`;

const PointsConversion = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const PointsDiscount = styled.div`
  font-weight: 700;
  color: #059669;
  font-size: 16px;
`;

// Helper function to get fetch options with auth token
const getFetchOptionsForModal = (options: RequestInit = {}): RequestInit => {
  const token = getAuthToken();
  return {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  };
};

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  total: number;
  subtotal: number;
  tax: number;
  serviceCharge?: number;
  takeawayCharge?: number;
  discountAmount?: number;
  couponDiscount?: number;
  onConfirmPayment: (paymentMethod: string, amountReceived?: number, change?: number, pointsUsed?: number, pointDiscount?: number, cardType?: string, staffNames?: string[][], ewalletType?: string) => void;
  paymentMethods?: any;
  taxRate?: number;
  serviceChargeRate?: number;
  taxEnabled?: boolean;
  serviceChargeEnabled?: boolean;
  cashierName?: string;       // Current cashier name to display
  // Points props - can use customerId/restaurantId OR direct values
  customerId?: number;        // If provided, modal will fetch data internally
  restaurantId?: number;      // Required if customerId is provided
  customerPoints?: number;    // Direct value (used by POS Terminal)
  customerTier?: string;      // Direct value (used by POS Terminal)
  membershipSettings?: any;   // Direct value or will be fetched if restaurantId provided
  // POS Terminal 모드: 회원이 선택됐는지 표시 (자체 fetch는 트리거 안 함)
  // 이 값이 truthy면 포인트 섹션을 항상 표시 (0 pts여도 안내 보임)
  selectedCustomerId?: number;
  onPointsChange?: (pointsUsed: number, discount: number) => void;
  // Split bill — 한 주문 아이템 나눠서 결제 (Phase 2).
  orderId?: number;                         // 부분 결제 endpoint 호출용
  orderItems?: Array<{ name: string; quantity: number; price: number; menuItem?: any }>;
  existingAmountPaid?: number;              // 이미 누적 결제된 금액 (남은 결제 자동 계산용)
  // 모든 비례 분할 대상 변수 (split bill 정확한 금액 계산용).
  // originalTotal 안에 이미 적용되어 있어 splitTotal 합산은 정확하지만, breakdown UI 노출을 위해 전달.
  discountPolicyAmount?: number;            // 할인 정책 (별개)
  pointDiscount?: number;                   // 포인트 결제
  onPartialPaymentComplete?: (payment: any, remaining: number) => void;  // 부분 결제 1회 완료 콜백
}

const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  onClose,
  total: originalTotal,
  subtotal,
  tax,
  serviceCharge = 0,
  takeawayCharge = 0,
  discountAmount = 0,
  couponDiscount = 0,
  onConfirmPayment,
  paymentMethods,
  taxRate = 6,
  serviceChargeRate = 10,
  taxEnabled = true,
  serviceChargeEnabled = false,
  cashierName,
  customerId,
  restaurantId,
  customerPoints: propCustomerPoints = 0,
  customerTier: propCustomerTier = 'Bronze',
  membershipSettings: propMembershipSettings,
  selectedCustomerId,
  onPointsChange,
  orderId,
  orderItems = [],
  existingAmountPaid = 0,
  discountPolicyAmount = 0,
  pointDiscount: pointDiscountProp = 0,
  onPartialPaymentComplete
}) => {
  const { operationSettings, getStoreInfo } = useStore();
  const { t: tPos } = useTranslation('pos');
  const { isOffline } = useOffline();

  // Internal state for fetched data (when customerId/restaurantId are provided)
  const [fetchedPoints, setFetchedPoints] = useState<number>(0);
  const [fetchedTier, setFetchedTier] = useState<string>('Bronze');
  const [fetchedMembershipSettings, setFetchedMembershipSettings] = useState<any>(null);
  const [isLoadingPoints, setIsLoadingPoints] = useState(false);

  // Use fetched values if customerId is provided, otherwise use props
  const customerPoints = customerId ? fetchedPoints : propCustomerPoints;
  const customerTier = customerId ? fetchedTier : propCustomerTier;
  const membershipSettings = customerId && !propMembershipSettings ? fetchedMembershipSettings : propMembershipSettings;

  // Fetch membership settings and customer points when modal opens with customerId
  useEffect(() => {
    if (!isOpen || !customerId || !restaurantId) {
      return;
    }

    const fetchData = async () => {
      setIsLoadingPoints(true);
      try {
        // Fetch membership settings if not provided
        if (!propMembershipSettings) {
          const settingsResponse = await fetch(
            `/api/membership/settings/${restaurantId}`,
            getFetchOptionsForModal()
          );
          const settingsResult = await settingsResponse.json();
          if (settingsResult.success && settingsResult.data) {
            setFetchedMembershipSettings(settingsResult.data);
          }
        }

        // Fetch customer points
        const pointsResponse = await fetch(
          `/api/membership/customer/${restaurantId}/${customerId}`,
          getFetchOptionsForModal()
        );
        const pointsResult = await pointsResponse.json();
        if (pointsResult.success && pointsResult.data) {
          setFetchedPoints(pointsResult.data.points || 0);
          setFetchedTier(pointsResult.data.loyalty_tier || 'Bronze');
        }
      } catch (error) {
        console.error('PaymentModal: Failed to fetch membership data:', error);
      } finally {
        setIsLoadingPoints(false);
      }
    };

    fetchData();
  }, [isOpen, customerId, restaurantId, propMembershipSettings]);

  // Points state
  const [usePoints, setUsePoints] = useState(false);
  const [pointsToUse, setPointsToUse] = useState(0);
  const [pointDiscount, setPointDiscount] = useState(0);

  // Calculate max points that can be used
  const maxPointsForOrder = React.useMemo(() => {
    if (!membershipSettings || !membershipSettings.is_active || customerPoints <= 0) return 0;

    const minPointsToUse = membershipSettings.min_points_to_use || 100;
    const maxPercentage = parseFloat(membershipSettings.max_points_per_order_percent) || 50;
    const pointsToCurrency = parseFloat(membershipSettings.points_to_currency) || 100;

    // Max discount based on percentage
    const maxDiscountByPercent = (subtotal - discountAmount - couponDiscount) * (maxPercentage / 100);
    // Convert to points
    const maxPointsByPercent = Math.floor(maxDiscountByPercent * pointsToCurrency);

    // Can't use more points than available
    const maxUsable = Math.min(customerPoints, maxPointsByPercent);

    // Must meet minimum threshold
    if (customerPoints < minPointsToUse) return 0;

    return maxUsable;
  }, [membershipSettings, customerPoints, subtotal, discountAmount, couponDiscount]);

  // Calculate point discount when pointsToUse changes
  useEffect(() => {
    if (membershipSettings && pointsToUse > 0) {
      const pointsToCurrency = parseFloat(membershipSettings.points_to_currency) || 100;
      const discount = pointsToUse / pointsToCurrency;
      setPointDiscount(discount);
      onPointsChange?.(pointsToUse, discount);
    } else {
      setPointDiscount(0);
      onPointsChange?.(0, 0);
    }
  }, [pointsToUse, membershipSettings, onPointsChange]);

  // Reset points when modal closes
  useEffect(() => {
    if (!isOpen) {
      setUsePoints(false);
      setPointsToUse(0);
      setPointDiscount(0);
      // Reset fetched data for next open
      setFetchedPoints(0);
      setFetchedTier('Bronze');
      setFetchedMembershipSettings(null);
      // Reset discount-at-payment state
      setDiscountInput('');
      setDiscountMode('amount');
      setLiveTotalOverride(null);
    }
  }, [isOpen]);

  // 2026-05-31 (Irene). Payment-time discount state — MUST be declared before
  // `total` below (which reads liveTotalOverride). Declaring it after `total`
  // caused a TDZ crash that broke the whole payment modal in production.
  // Applies via the server-side apply-discount endpoint which recomputes with
  // computeOrderTotals (single source of truth); the returned total overrides
  // the displayed/charged total so it's always correct.
  const [discountInput, setDiscountInput] = useState('');
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const [liveTotalOverride, setLiveTotalOverride] = useState<number | null>(null);
  const [showDiscountPin, setShowDiscountPin] = useState(false);  // #5 결제창 할인 PIN 승인

  // 2026-06-28 (Irene): Staff Meal — '직원 이름'을 품목의 **수량(단위)만큼** 입력(같은 메뉴 2개=2명).
  // unitNames[itemIdx] = [unit0 이름, unit1 이름, ...]. 이미 쓴 이름은 datalist 로 추천.
  const [unitNames, setUnitNames] = useState<Record<number, string[]>>({});
  const [staffNameOptions, setStaffNameOptions] = useState<string[]>([]);
  // 2026-12-19 Irene «필수로 해 … 다른 사람이면 other 선택해서 입력» — «Other» 를 고른 칸(`${idx}:${u}`)
  const [otherUnits, setOtherUnits] = useState<Record<string, boolean>>({});
  const [savingStaffNames, setSavingStaffNames] = useState(false);
  // 스탭밀 한도(2026-12-11 · docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §5-1) — 한도 켠 매장에서만 쓰인다.
  const [smQuote, setSmQuote] = useState<StaffMealQuote | null>(null);
  const [smQuoteLoading, setSmQuoteLoading] = useState(false);
  const [smTender, setSmTender] = useState<StaffMealTender>({ method: '', cash: '', cardType: '', ewalletType: '' });

  // Adjusted total after point discount
  // total = full payment 모드일 때 결제할 금액 (point discount 적용)
  // splitMode 면 선택 아이템 합계가 결제 amount
  const total = liveTotalOverride != null ? liveTotalOverride : originalTotal - pointDiscount;

  // 실제 할인 적용(서버 apply-discount). PIN 승인 후/불필요 시 호출.
  const doApplyPaymentDiscount = async () => {
    if (!orderId || applyingDiscount) return;
    const raw = parseFloat(discountInput);
    if (isNaN(raw) || raw < 0) return;
    const d = discountMode === 'percent' ? (subtotal * raw) / 100 : raw;
    setApplyingDiscount(true);
    try {
      const tk = getAuthToken();
      const res = await fetch(`/api/orders/${orderId}/apply-discount`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
        body: JSON.stringify({ discount: Math.round(d * 100) / 100 })
      });
      const j = await res.json();
      if (j.success && j.totals) setLiveTotalOverride(Number(j.totals.total));
    } catch (e) {
      console.error('apply payment discount failed', e);
    }
    setApplyingDiscount(false);
  };

  // Apply a manual discount (amount or %) to this existing order at payment time.
  // 매장 설정 'PIN 승인 필요' ON + 실제 할인(>0) 이면 PIN 모달 먼저(#5). POS 할인과 동일 정책.
  const handleApplyPaymentDiscount = async () => {
    if (!orderId || applyingDiscount) return;
    const raw = parseFloat(discountInput);
    if (isNaN(raw) || raw < 0) return;
    if (raw > 0 && !!(operationSettings as any)?.requirePinForDiscount) {
      setShowDiscountPin(true);
      return;
    }
    doApplyPaymentDiscount();
  };

  // Get available payment methods for POS
  const getAvailablePaymentMethods = () => {
    if (!paymentMethods) {
      return [];
    }

    // Use saved order if available, otherwise iterate all keys
    const savedOrder = paymentMethods._order;
    const allKeys = Object.keys(paymentMethods).filter(k => k !== '_order');
    const methodOrder = savedOrder && Array.isArray(savedOrder)
      ? savedOrder.filter((k: string) => k !== '_order')
      : allKeys;

    // Add any keys not in saved order (e.g. newly added payment methods)
    const missingKeys = allKeys.filter(k => !methodOrder.includes(k));
    const fullOrder = [...methodOrder, ...missingKeys];

    const methods: any[] = [];

    fullOrder.forEach((key: string) => {
      const method = paymentMethods[key];
      if (method && method.enabled && method.availableIn && method.availableIn.includes('pos')) {
        methods.push({
          key,
          label: method.label
        });
      }
    });

    return methods;
  };

  const availableMethods = getAvailablePaymentMethods();
  const [paymentMethod, setPaymentMethod] = useState<string>(availableMethods[0]?.key || 'cash');

  // Update selected payment method when paymentMethods load/change
  useEffect(() => {
    if (availableMethods.length > 0 && !availableMethods.find(m => m.key === paymentMethod)) {
      setPaymentMethod(availableMethods[0].key);
    }
  }, [paymentMethods]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cashAmount, setCashAmount] = useState('');
  const [cardType, setCardType] = useState<string>('');
  const [ewalletType, setEwalletType] = useState<string>('');
  // 결제수단 서브타입(카드 종류 / 이월렛 종류) — 카드·이월렛 완전 동일 규칙 (2026-07-24).
  //   accepted 0개: 카드=기본 목록 표시(회귀 방지) · 이월렛=UI 없음(캡처 안 함)
  //   accepted 1개: 자동 태깅(캐셔 선택 불필요)
  //   accepted 2개↑: 캐셔가 선택. requireType 이면 필수(미선택 시 결제 차단), 아니면 건너뛰기 허용
  //   ⚠ 아래 auto-tag useEffect 가 참조하므로 반드시 그 앞에서 선언(TDZ 방지 — 2026-07-23 크래시 교훈).
  const cardCfg = resolvePaymentSubtype('card', paymentMethods as any);
  const ewalletCfg = resolvePaymentSubtype('ewallet', paymentMethods as any);
  const acceptedCards: string[] = cardCfg.accepted;
  const acceptedEwallets: string[] = ewalletCfg.accepted;
  const ewalletNeedsChoice = ewalletCfg.needsChoice;
  const EWALLET_LABELS = EWALLET_TYPE_LABELS;
  const CARD_LABELS: Record<string, string> = Object.fromEntries(CARD_TYPE_OPTIONS.map(o => [o.k, o.label]));
  // Discount-at-payment (incl. deferred payment from Live Orders / Floor Plan).

  // ─── 카드단말기 ECR 자동연동 (2026-10-01 GHL · .claude/fable-design-20261001-ghl-ecr.md §3-3) ───
  //   켜는 조건: 카드 + 매장 설정 card.terminal 켜짐 + 이 기기가 계산대 앱(브릿지 있음) + 온라인.
  //   하나라도 아니면 오늘과 똑같이 «카드 기록만» 한다(회귀 0).
  const terminalCfg = (paymentMethods as any)?.card?.terminal;
  const terminalOn = !!(terminalCfg?.enabled && String(terminalCfg?.host || '').trim());
  const ecrBridgeReady = !!getEcrBridge();
  const useTerminal = paymentMethod === 'card' && terminalOn && ecrBridgeReady && !isOffline;
  // 단말기 화면 DuitNow QR(C01A) — 매장 설정 card.terminal.duitnow 를 켠 경우만 선택지가 보인다(기본 = 오늘과 같은 카드·손님 QR)
  const terminalDuitnowOn = terminalCfg?.duitnow === true;

  const [terminalProduct, setTerminalProduct] = useState<'' | 'duitnow'>('');
  const [terminalBusy, setTerminalBusy] = useState<TerminalPhase | null>(null);
  const [terminalIssue, setTerminalIssue] = useState<{ kind: 'declined' | 'unknown' | 'error' | 'choose' | 'voided'; message: string; txnId?: number; hosts?: string[]; retry?: boolean } | null>(null);
  const [terminalNote, setTerminalNote] = useState('');
  // 수동 기록(단말기 결과 미확인) — 응답이 없으니 카드인지 지갑인지 캐셔가 영수증을 보고 고른다
  const [manualTender, setManualTender] = useState<{ method: '' | 'card' | 'ewallet'; sub: string }>({ method: '', sub: '' });
  const terminalRestaurantId = (): number | null => {
    const fromPath = window.location.pathname.match(/\/restaurant\/(\d+)/);
    const id = restaurantId || (fromPath ? Number(fromPath[1]) : null) || Number(getStoreInfo()?.restaurantId) || null;
    return id && Number.isFinite(id) ? id : null;
  };

  // ─── Split bill state ───
  const splitEligible = !!(orderId && orderItems.length > 0);
  // 이미 결제 진행 중인 주문이면 Split mode 기본 ON — cashier 가 토글 안 켜도 즉시 paid items 가시.
  const [splitMode, setSplitMode] = useState(() => splitEligible && existingAmountPaid > 0);
  // ── 스탭밀 한도 ──
  const { info: smInfo, loading: smInfoLoading, failed: smInfoFailed, retry: smInfoRetry } = useStaffMealInfo(isOpen && paymentMethod === 'staffMeal' && !isOffline, restaurantId);
  // 한도 켬 = 매장 결제 설정(이미 들고 있음) 또는 서버 목록 응답. 설정만 켬이고 목록을 못 읽었으면 막는다(옛 화면으로 떨어지지 않음 · Fable gate F2).
  const smLimitOn = limitOnFromSettings(paymentMethods) || (!!smInfo && smInfo.limit.mode !== 'none' && Number(smInfo.limit.amount) > 0);
  const smActive = paymentMethod === 'staffMeal' && smLimitOn;
  const smTerminal = terminalOn && ecrBridgeReady && !isOffline;
  const smBlockedReason: string | null = !smActive ? null
    : isOffline ? tPos('staffMealLimit.blockedOffline', 'Staff meal with a limit needs internet — the daily total is kept on the server.')
    : splitMode ? tPos('staffMealLimit.blockedSplit', 'Staff meal with a limit cannot be used in split payment. Turn off split first.')
    : (Number(existingAmountPaid) || 0) > 0 ? tPos('staffMealLimit.blockedPartial', 'This order is already partly paid. Staff meal with a limit is not available.')
    : !smInfo ? (smInfoLoading ? tPos('staffMealLimit.loading', 'Loading staff list...') : tPos('staffMealLimit.loadFailed', 'Could not load the staff list. Check the connection and try again.'))
    : null;
  const smTenderMethods = availableMethods
    .filter((m: any) => m.key === 'cash' || m.key === 'card' || m.key === 'ewallet')
    .map((m: any) => ({ key: m.key as 'cash' | 'card' | 'ewallet', label: m.key === 'card' && smTerminal ? tPos('cardTerminal.methodLabel') : m.label }));
  const smCardOptions = (acceptedCards.length ? acceptedCards : CARD_TYPE_OPTIONS.map(o => o.k)).map(k => ({ k, label: CARD_LABELS[k] || k }));
  const smEwalletOptions = acceptedEwallets.map(k => ({ k, label: EWALLET_LABELS[k] || k }));
  /** 1인분마다 고른 이름(수량만큼) */
  const smNames = (): string[][] => orderItems.map((it, idx) =>
    Array.from({ length: Math.max(1, it.quantity || 1) }, (_, u) => (unitNames[idx]?.[u] || '').trim()));
  const smCanConfirm = (): boolean => {
    if (!smActive || smBlockedReason || smQuoteLoading || !smQuote) return false;
    if (!(smInfo && smInfo.staff.length)) return false;
    if (smQuote.excess <= 0.004) return true;
    if (!smTender.method) return false;
    if (smTender.method === 'cash') return (parseFloat(smTender.cash) || 0) >= smQuote.excess;
    if (smTender.method === 'card') {
      if (smTerminal) return !terminalIssue;
      return !cardCfg.requireType || smCardOptions.length <= 1 || !!smTender.cardType;
    }
    if (smTender.method === 'ewallet') return !(smEwalletOptions.length > 1 && ewalletCfg.requireType) || !!smTender.ewalletType;
    return false;
  };
  // 체크된 아이템 인덱스 (orderItems 기준)
  const [splitSelected, setSplitSelected] = useState<Set<number>>(new Set());
  /** 스탭밀 이름을 받을 품목 — 분할 결제면 체크한 품목만 */
  const staffMealIdxs: number[] = splitMode
    ? Array.from(splitSelected).sort((a, b) => a - b)
    : orderItems.map((_, i) => i);
  const [splitSubmitting, setSplitSubmitting] = useState(false);
  const [splitError, setSplitError] = useState<string | null>(null);
  // 부분 결제 후 모달 안 닫음 → 누적 결제 표시
  const [localPaidExtra, setLocalPaidExtra] = useState(0);
  // 이미 결제된 아이템 인덱스 (paid_items 의 idx 기반)
  const [paidItemIndices, setPaidItemIndices] = useState<Set<number>>(new Set());
  // 부분 결제 history — 각 receipt 의 method + amount (cashier 즉시 확인용)
  const [paidReceipts, setPaidReceipts] = useState<Array<{ receipt_number: string; payment_method: string; card_type?: string; amount: number }>>([]);
  // amount_paid 누적 (DB 값) — overpaid 가능
  const totalReceived = existingAmountPaid + localPaidExtra;
  // 표시용 — PAID items 정확 비례 기반. 옛 결제 amount 가 비례 안 맞는 경우 (cashier 가 정확
  // 비례 외 임의 amount 입력) 안 PAID items 합과 표시 remaining 일치 보장.
  const paidSubtotalFromItems = orderItems.reduce((sum, item, idx) => {
    if (!paidItemIndices.has(idx)) return sum;
    return sum + (Number(item.price) || 0) * (Number(item.quantity) || 1);
  }, 0);
  const paidPortion = subtotal > 0 ? paidSubtotalFromItems * (originalTotal / subtotal) : 0;
  // 표시: PAID items 비례 (옛 cashier 가 더 받은 부분 무시) vs 실제 received (db amount_paid)
  // 둘 다 노출해서 매장 cashier 가 차이 인지.
  const totalPaidAlready = paidPortion > 0 ? paidPortion : totalReceived;
  const remainingAmount = Math.max(0, originalTotal - totalPaidAlready);
  // 옛 결제가 비례 보다 더 받았는지 (overpaid 표시용)
  const overpaidAmount = Math.max(0, totalReceived - paidPortion);

  // 이미 결제된 아이템 + receipts fetch (split UI 표시용)
  // idx 매칭 (신규 결제 형식) + id/name 매칭 (옛 결제 형식 fallback) 둘 다 처리.
  useEffect(() => {
    if (!isOpen || !orderId) return;
    (async () => {
      try {
        const res = await fetch(`/api/orders/${orderId}/payments`);
        const json = await res.json();
        const paid = new Set<number>();
        const receipts: Array<any> = [];
        const allPaidItems: any[] = [];
        // 2026-05-27: pre-mark every idx-tagged paidItem as "accounted for" so the
        // legacy fallback below cannot re-match the same paid item against a
        // *different* orderItem of identical name/price/quantity. The previous
        // version did NOT pre-mark, so two identical items (e.g. two Milo Bingsu)
        // — only one of which was paid — both ended up flagged paid in the UI.
        // Cashier saw "all paid", clicked Done, but order.amount_paid was short by
        // one item → payment_status stayed 'partial' and the order never closed.
        (json?.data || []).forEach((p: any) => {
          if (Array.isArray(p.items_paid)) {
            p.items_paid.forEach((it: any) => {
              if (typeof it?.idx === 'number') {
                paid.add(it.idx);
                it._matchedKey = `${it.id || it.name}_${it.idx}`;
              }
              allPaidItems.push(it);
            });
          }
          receipts.push({
            receipt_number: p.receipt_number,
            payment_method: p.payment_method,
            card_type: p.card_type,
            amount: Number(p.amount) || 0
          });
        });
        // Fallback for legacy receipts (no idx). Skip any paidItem already
        // accounted for via idx — fixes the duplicate-name bug above.
        const usedItemIds = new Set<string>();
        allPaidItems.forEach((p: any) => { if (p._matchedKey) usedItemIds.add(p._matchedKey); });
        orderItems.forEach((item, idx) => {
          if (paid.has(idx)) return;
          for (const paidItem of allPaidItems) {
            if (paidItem._matchedKey && usedItemIds.has(paidItem._matchedKey)) continue;
            const sameId = paidItem.id && item.id && String(paidItem.id) === String(item.id);
            const sameNamePrice = !sameId
              && paidItem.name === item.name
              && Number(paidItem.price) === Number(item.price)
              && Number(paidItem.quantity || 1) === Number(item.quantity || 1);
            if (sameId || sameNamePrice) {
              paid.add(idx);
              const key = `${paidItem.id || paidItem.name}_${idx}`;
              paidItem._matchedKey = key;
              usedItemIds.add(key);
              break;
            }
          }
        });
        setPaidItemIndices(paid);
        setPaidReceipts(receipts);
      } catch { /* ignore */ }
    })();
  }, [isOpen, orderId, localPaidExtra, orderItems]);

  // Split 선택 — 비례 계산. 단순 item price 합이 아니라 tax/service/discount/coupon/takeaway 비례 적용.
  const splitSubtotal = orderItems.reduce((sum, item, idx) => {
    if (!splitSelected.has(idx)) return sum;
    return sum + (Number(item.price) || 0) * (Number(item.quantity) || 1);
  }, 0);
  const ratio = subtotal > 0 ? splitSubtotal / subtotal : 0;
  const splitDiscount = (Number(discountAmount) || 0) * ratio;
  const splitCoupon = (Number(couponDiscount) || 0) * ratio;
  const splitDiscountPolicy = (Number(discountPolicyAmount) || 0) * ratio;
  const splitPointDiscount = (Number(pointDiscountProp) || 0) * ratio;
  const splitTax = (Number(tax) || 0) * ratio;
  const splitService = (Number(serviceCharge) || 0) * ratio;
  const splitTakeaway = (Number(takeawayCharge) || 0) * ratio;
  // 핵심 항등식: splitTotal === splitSubtotal × (originalTotal / subtotal)
  // → 모든 변수 (tax/service/discount/coupon/policy/point/takeaway) 자동 비례.
  // splitTotal = originalTotal × ratio 와 동일.
  const splitTotal = Math.max(0,
    splitSubtotal - splitDiscount - splitCoupon - splitDiscountPolicy - splitPointDiscount
    + splitTax + splitService + splitTakeaway
  );

  useEffect(() => {
    if (!isOpen) {
      setTerminalBusy(null);
      setTerminalIssue(null);
      setTerminalNote('');
      setManualTender({ method: '', sub: '' });
      setSplitMode(false);
      setSplitSelected(new Set());
      setSplitError(null);
      setLocalPaidExtra(0);
      setPaidItemIndices(new Set());
      setPaidReceipts([]);
    } else if (splitEligible && existingAmountPaid > 0) {
      // 진입 시 이미 결제된 상태면 자동 Split mode
      setSplitMode(true);
    }
  }, [isOpen, splitEligible, existingAmountPaid]);

  const quickAmounts = [50, 100, 150, 200];
  
  // paymentMethod 초기화 (availableMethods가 변경되면)
  useEffect(() => {
    if (availableMethods.length > 0) {
      if (!paymentMethod || !availableMethods.find(m => m.key === paymentMethod)) {
        setPaymentMethod(availableMethods[0].key);
      }
    }
  }, [availableMethods, paymentMethod]);

  // 2026-07-23: 이월렛이 매장 설정에 1개만이면 서브타입 자동 태깅(캐셔 선택 불필요). 초기·재열림 대비.
  // 2026-07-24: 카드도 동일 규칙(취급 카드 1종만 지정한 매장은 캐셔가 매번 누를 필요 없다).
  useEffect(() => {
    if (paymentMethod === 'ewallet' && ewalletCfg.autoTag && ewalletType !== ewalletCfg.autoTag) {
      setEwalletType(ewalletCfg.autoTag);
    }
    if (paymentMethod === 'card' && cardCfg.autoTag && cardType !== cardCfg.autoTag) {
      setCardType(cardCfg.autoTag);
    }
  }, [paymentMethod, ewalletCfg.autoTag, ewalletType, cardCfg.autoTag, cardType]);

  // 모달이 새로 열리면 직원이름 입력 초기화 (이전 주문 값 잔존 방지).
  useEffect(() => {
    if (isOpen) {
      setUnitNames({});
      setOtherUnits({});
      setSmQuote(null);
      setSmTender({ method: '', cash: '', cardType: '', ewalletType: '' });
    }
  }, [isOpen, orderId]);

  // 이미 주문에 저장된 스탭밀 이름을 채운다 — 다시 고르지 않게 (2026-12-30).
  //   비어 있는 칸만 채운다(고르던 값은 그대로). 등록 직원이 아닌 이름은 이름 고르기에서 «Other» 로 보인다.
  //   위 초기화 뒤에 돌아야 한다(순서 바꾸지 말 것). 주문 내용이 늦게 오면 savedStaffNamesKey 가 바뀌어 다시 채운다.
  const savedStaffNamesKey = JSON.stringify(orderItems.map(savedUnitNames));
  useEffect(() => {
    if (!isOpen) return;
    const saved: string[][] = JSON.parse(savedStaffNamesKey);
    if (!saved.some(arr => arr.some(Boolean))) return;
    setUnitNames(prev => {
      const next = { ...prev };
      saved.forEach((arr, idx) => {
        if (arr.some(Boolean)) next[idx] = arr.map((n, u) => (prev[idx]?.[u] || '').trim() ? prev[idx][u] : n);
      });
      return next;
    });
  }, [isOpen, orderId, savedStaffNamesKey]);

  // Staff Meal 선택 시 과거 직원 이름 자동완성 목록 로드 (1회).
  useEffect(() => {
    if (!isOpen || paymentMethod !== 'staffMeal' || !restaurantId) return;
    if (staffNameOptions.length > 0) return;
    const tk = getAuthToken();
    if (!tk) return;
    let alive = true;
    fetch(`/api/dashboard/restaurant/${restaurantId}/staff-meal-names`, {
      headers: { 'Authorization': `Bearer ${tk}` }
    })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (alive && j?.success && Array.isArray(j.data)) setStaffNameOptions(j.data); })
      .catch(() => { /* 자동완성 실패는 비치명 */ });
    return () => { alive = false; };
  }, [isOpen, paymentMethod, restaurantId, staffNameOptions.length]);

  const handleCashAmountChange = (value: string) => {
    const cleanValue = value.replace(/[^0-9.]/g, '');
    setCashAmount(cleanValue);
  };
  
  const calculateChange = () => {
    const amount = parseFloat(cashAmount) || 0;
    return Math.max(0, amount - total);
  };
  
  // Split bill — 선택 아이템만 부분 결제 (POST /api/orders/:id/payments)
  // splitTotal 을 그대로 보냄 (정확한 비례 결제). backend 가 amount_paid 를 order.total
  // 로 cap. order_payments row 의 amount 는 실제 받은 그대로 (통계/회계 정확).
  //   manual = 단말기 결과 미확인 → 캐셔가 «수동 기록»(서버 감사기록)을 마친 뒤에만 넘어온다(handleTerminalManual).
  const handleSplitConfirm = async (manual?: { method: 'card' | 'ewallet'; sub: string }) => {
    if (!orderId || splitSelected.size === 0) return;
    const amount = splitTotal;
    if (paymentMethod === 'cash') {
      const received = parseFloat(cashAmount) || 0;
      if (received < amount) {
        setSplitError(`Received amount must be at least ${amount.toFixed(2)}`);
        return;
      }
    }
    if (paymentMethod === 'staffMeal' && !staffMealNamesComplete(orderItems, unitNames, staffMealIdxs)) return;
    setSplitSubmitting(true);
    setSplitError(null);
    try {
      // 2026-12-19 Irene «무조건 이름 나오게» — 분할로 스탭밀을 낼 때도 체크한 품목의 이름을 먼저 저장(안 되면 결제 안 함)
      if (paymentMethod === 'staffMeal') {
        const names = orderItems.map((it, idx) => splitSelected.has(idx)
          ? Array.from({ length: Math.max(1, it.quantity || 1) }, (_, u) => (unitNames[idx]?.[u] || '').trim())
          : []);
        const r = await fetch(`/api/orders/${orderId}/staff-meal-names`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ staff_names: names })
        }).catch(() => null);
        if (!r || !r.ok) { setSplitError(tPos('staffMealNames.saveFailed', 'Could not save the staff names. Check the connection and try again.')); return; }
      }
      // idx 포함 — 다음 split 결제 시 paid items 추적 + disabled UI 용
      const itemsPaid = orderItems
        .map((item, idx) => splitSelected.has(idx) ? { idx, ...item } : null)
        .filter(Boolean);
      const body: any = {
        amount,
        payment_method: paymentMethod,
        items_paid: itemsPaid,
        cashier_name: cashierName
      };
      if (paymentMethod === 'cash') {
        body.amount_received = parseFloat(cashAmount) || amount;
        body.change_amount = Math.max(0, body.amount_received - amount);
      }
      if (paymentMethod === 'card' && cardType) body.card_type = cardType;
      if (paymentMethod === 'ewallet' && ewalletType) body.ewallet_type = ewalletType;
      // 단말기 연동이면 이 몫을 단말기에서 먼저 승인받는다 — 승인 아니면 기록하지 않는다(전액 경로와 같은 규칙, Fable 게이트 R1)
      //   거절·미확인 상태에서는 «다시 시도»(패널) 또는 «수동 기록»(감사기록) 외에는 기록하지 않는다.
      if (useTerminal) {
        if (manual) {
          applyTenderToBody(body, manual.method, manual.method === 'card' ? manual.sub : null, manual.method === 'ewallet' ? manual.sub : null);
        } else if (!terminalIssue) {
          const txn = await runTerminal(amount, orderId);
          if (!txn) return;
          // 단말기 응답이 정한 수단 — 카드 탭이면 card, 손님 QR(지갑)이면 ewallet
          applyTenderToBody(body, txn.tender_method, txn.card_type, txn.ewallet_type);
          body.transaction_id = terminalRef(txn);
        } else {
          return;
        }
      }

      // 오프라인(메인 POS) — 서버 왕복 없이 split 부분 결제를 op 로그에 기록(재생 시 동일 POST /orders/:id/payments).
      // split = PARTIAL 결제 → settle_full 절대 설정 안 함(전액 결제 아님). 온라인 경로는 이 블록 아래로 무변경.
      if (isOffline && isOfflineMainPos()) {
        const { recordOfflineOp } = await import('../../utils/offlineOps');
        await recordOfflineOp('pay', { serverId: orderId }, {
          amount,
          payment_method: paymentMethod,
          items_paid: itemsPaid,
          // 2026-07-24: 오프라인 분할결제도 서브타입을 보존한다. 온라인 분할결제(위 body)와
          // 전액결제 오프라인 경로(FloorPlan/LiveOrders)는 이미 보내고 있었는데 여기만 빠져 있어서,
          // 오프라인 중 나눠 낸 결제만 카드/이월렛 종류가 유실됐다(재생해도 복구 불가).
          ...(paymentMethod === 'card' && cardType ? { card_type: cardType } : {}),
          ...(paymentMethod === 'ewallet' && ewalletType ? { ewallet_type: ewalletType } : {}),
          ...(body.amount_received != null ? { amount_received: body.amount_received } : {}),
          ...(body.change_amount != null ? { change_amount: body.change_amount } : {}),
          cashier_name: cashierName
        });
        const newRemaining = Math.max(0, remainingAmount - amount);
        setLocalPaidExtra(prev => prev + amount);
        setSplitSelected(new Set());
        setCashAmount('');
        onPartialPaymentComplete && onPartialPaymentComplete({ amount, payment_method: paymentMethod, offline: true }, newRemaining);
        if (newRemaining <= 0.005) onClose();
        return;
      }

      const res = await fetch(`/api/orders/${orderId}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setSplitError(json.message || 'Payment failed');
        return;
      }
      const payment = json.data.payment;
      const orderInfo = json.data.order;
      const newRemaining = Number(orderInfo.remaining);
      setLocalPaidExtra(prev => prev + amount);
      setSplitSelected(new Set());
      setCashAmount('');
      onPartialPaymentComplete && onPartialPaymentComplete(payment, newRemaining);
      // 완전 결제면 모달 닫기
      if (newRemaining <= 0.005) onClose();
    } catch (e: any) {
      setSplitError(e?.message || 'Network error');
    } finally {
      setSplitSubmitting(false);
    }
  };

  // Staff Meal 확정: 품목별 직원이름을 (1) 이미 존재하는 주문이면 전용 엔드포인트로 저장,
  // (2) POS 신규주문(orderId 없음)이면 onConfirmPayment 로 넘겨 생성 items 에 실음.
  const confirmStaffMeal = async () => {
    // 품목별 수량만큼의 이름 배열(같은 메뉴 2개=2명). names[itemIdx] = [unit0, unit1, ...].
    const names = orderItems.map((it, idx) =>
      Array.from({ length: Math.max(1, it.quantity || 1) }, (_, u) => (unitNames[idx]?.[u] || '').trim())
    );
    // 2026-12-19 Irene «필수로 해 … 무조건 이름 나오게» — 빈 칸이 있으면 진행하지 않는다(Confirm 도 잠김).
    if (!staffMealNamesComplete(orderItems, unitNames)) return;
    if (orderId) {
      try {
        setSavingStaffNames(true);
        const tk = getAuthToken();
        const r = await fetch(`/api/orders/${orderId}/staff-meal-names`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${tk}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ staff_names: names })
        });
        if (!r.ok) { alert(tPos('staffMealNames.saveFailed', 'Could not save the staff names. Check the connection and try again.')); return; }
      } catch {
        alert(tPos('staffMealNames.saveFailed', 'Could not save the staff names. Check the connection and try again.'));
        return;
      } finally { setSavingStaffNames(false); }
    }
    onConfirmPayment(paymentMethod, undefined, undefined, 0, 0, undefined, names);
  };

  /**
   * 스탭밀 한도 켠 매장 확정 — 차액이 없으면 Staff Meal, 있으면 차액을 받은 수단으로 결제한다.
   * 이름은 수단과 상관없이 품목에 실린다(새 주문: onConfirmPayment 7번째 인자 · 있는 주문: 이름 먼저 저장).
   * 회사 부담·직원 부담 금액은 서버가 결제 완료 순간 다시 계산한다(화면 값은 미리보기).
   */
  const confirmStaffMealLimited = async () => {
    if (!smQuote) return;
    const names = smNames();
    if (orderId) {
      try {
        setSavingStaffNames(true);
        const r = await fetch(`/api/orders/${orderId}/staff-meal-names`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ staff_names: names })
        });
        if (!r.ok) return; // 이름이 저장 안 되면 회사 부담을 계산할 수 없다 — 결제하지 않는다
      } catch { return; }
      finally { setSavingStaffNames(false); }
    }
    if (smQuote.excess <= 0.004) {
      onConfirmPayment('staffMeal', undefined, undefined, 0, 0, undefined, names);
      return;
    }
    if (smTender.method === 'cash') {
      // 받은 돈·거스름은 넘기지 않는다 — 영수증에 «총액 22 / 받은 돈 10» 처럼 찍히지 않게(설계 §5-1)
      onConfirmPayment('cash', undefined, undefined, 0, 0, undefined, names);
    } else if (smTender.method === 'card') {
      if (smTerminal) {
        const txn = await runTerminal(smQuote.excess, orderId);
        if (!txn) return;
        if (!orderId) setPendingTerminalLink(txn.id, total);
        if (txn.tender_method === 'ewallet') onConfirmPayment('ewallet', undefined, undefined, 0, 0, undefined, names, txn.ewallet_type || undefined);
        else onConfirmPayment('card', undefined, undefined, 0, 0, txn.card_type || undefined, names);
      } else {
        onConfirmPayment('card', undefined, undefined, 0, 0, smTender.cardType || (smCardOptions.length === 1 ? smCardOptions[0].k : undefined), names);
      }
    } else if (smTender.method === 'ewallet') {
      onConfirmPayment('ewallet', undefined, undefined, 0, 0, undefined, names, smTender.ewalletType || (smEwalletOptions.length === 1 ? smEwalletOptions[0].k : undefined));
    }
  };

  /** 분할 결제 본문에 단말기(또는 수동 기록)가 정한 수단을 싣는다. */
  function applyTenderToBody(body: any, method?: string | null, card?: string | null, ewallet?: string | null) {
    body.payment_method = method === 'ewallet' ? 'ewallet' : 'card';
    delete body.card_type; delete body.ewallet_type;
    if (body.payment_method === 'card' && card) body.card_type = card;
    if (body.payment_method === 'ewallet' && ewallet) body.ewallet_type = ewallet;
  }

  // 단말기 사용 중(BUSY) 자동 재시도를 캐셔가 멈출 때 — 다음 3초 대기 뒤 루프가 읽는다
  const terminalStopRef = React.useRef(false);

  /** 단말기 판매 1건 — 승인되면 그 거래를, 아니면 null(안내는 terminalIssue 로). */
  const runTerminal = async (amount: number, forOrderId?: number | null): Promise<TerminalTxn | null> => {
    const rid = terminalRestaurantId();
    if (!rid) { setTerminalIssue({ kind: 'error', message: 'reason:cannotStart' }); return null; }
    setTerminalIssue(null);
    setTerminalBusy('starting');
    try {
      terminalStopRef.current = false;
      const out = await runTerminalSale({ restaurantId: rid, orderId: forOrderId || null, amount, cashierName, onPhase: setTerminalBusy, shouldStop: () => terminalStopRef.current,
        product: terminalDuitnowOn && terminalProduct === 'duitnow' ? 'duitnow' : null });
      if (out.kind === 'approved') {
        // 승인은 됐지만 이 주문엔 이미 다른 승인이 있다 — 기록하지 않고 단말기에서 하나를 취소하라고 알린다(R2)
        if (out.linkError === 'DOUBLE_APPROVAL') { setTerminalIssue({ kind: 'error', message: 'reason:doubleApproval', txnId: out.txn.id }); return null; }
        return out.txn;
      }
      if (out.kind === 'choose') { setTerminalIssue({ kind: 'choose', message: out.message, hosts: out.hosts }); return null; }
      setTerminalIssue({ kind: out.kind, message: out.message, txnId: out.kind === 'error' ? undefined : out.txn.id });
      return null;
    } finally {
      setTerminalBusy(null);
    }
  };

  /** 단말기 결과를 알 수 없을 때 캐셔가 단말기 영수증을 보고 기록 — 서버 감사기록 뒤 오늘 경로로 결제 기록. */
  const handleTerminalManual = async () => {
    if (!terminalIssue?.txnId || terminalNote.trim().length < 3) return;
    if (!manualTender.method) return;
    setTerminalBusy('starting');
    const sub = manualTender.sub || undefined;
    const r = await recordTerminalManually(terminalIssue.txnId, terminalNote.trim(), {
      tender_method: manualTender.method,
      ...(manualTender.method === 'card' ? { card_type: sub } : { ewallet_type: sub }),
    });
    setTerminalBusy(null);
    if (!r.ok) { setTerminalIssue({ ...terminalIssue, message: r.message || 'reason:cannotStart' }); return; }
    if (splitMode) { handleSplitConfirm({ method: manualTender.method, sub: manualTender.sub }); return; }
    if (!orderId) setPendingTerminalLink(terminalIssue.txnId, total);
    // 스탭밀 한도 차액을 단말기로 받다가 수동 기록한 경우 — 이름을 같이 실어야 서버가 회사 부담을 나눈다
    const smN = smActive ? smNames() : undefined;
    const pts = smActive ? 0 : pointsToUse;
    const pd = smActive ? 0 : pointDiscount;
    if (manualTender.method === 'ewallet') onConfirmPayment('ewallet', undefined, undefined, pts, pd, undefined, smN, sub);
    else onConfirmPayment('card', undefined, undefined, pts, pd, sub, smN);
  };

  /**
   * 이 거래를 단말기에서 취소(Void A2) — 이중 승인 «이 결제 취소» · 결과 미확인 «안전 취소»(Fable 설계 2026-10-04 §3-3).
   * 이중 승인 뒤엔 Confirm 잠김 유지(결제는 첫 승인으로 기록돼 있다). 미확인 뒤엔 «다시 시도» 가 새 결제를 만든다.
   */
  const handleTerminalVoid = async () => {
    const issue = terminalIssue;
    const rid = terminalRestaurantId();
    if (!issue?.txnId || !rid || terminalBusy) return;
    const fromUnknown = issue.kind === 'unknown';
    setTerminalBusy('voiding');
    try {
      const r = await voidTerminalTxn(issue.txnId, rid);
      if (r.kind === 'voided') {
        setTerminalIssue({ kind: 'voided', retry: fromUnknown, message: r.already ? 'reason:voidAlready' : fromUnknown ? 'reason:voidDoneRetry' : 'reason:voidDoneDouble' });
      } else if (r.kind === 'notFound' && r.parent?.status === 'declined') {
        setTerminalIssue({ kind: 'voided', retry: true, message: 'reason:voidNoRecord' });
      } else {
        setTerminalIssue({ ...issue, message: r.message || 'reason:voidFailed' });
      }
    } finally {
      setTerminalBusy(null);
    }
  };

  /** 와이파이에서 단말기가 여러 대 응답했을 때 캐셔가 고른 주소를 저장하고 같은 결제를 다시 시작한다. */
  const handlePickTerminal = async (host: string) => {
    const rid = terminalRestaurantId();
    if (!rid) return;
    setTerminalBusy('starting');
    const ok = await saveTerminalHost(rid, host);
    setTerminalBusy(null);
    if (!ok) { setTerminalIssue({ kind: 'error', message: 'reason:cannotStart' }); return; }
    setTerminalIssue(null);
    // 저장된 주소는 다음 거래 생성부터 서버가 내려준다
    setTimeout(() => { handleConfirm(); }, 0);
  };

  const handleConfirm = async () => {
    if (terminalBusy) return;
    if (smActive) {
      if (smCanConfirm()) await confirmStaffMealLimited();
      return;
    }
    if (splitMode) {
      handleSplitConfirm();
      return;
    }
    if (useTerminal) {
      const txn = await runTerminal(total, orderId);
      if (!txn) return;
      // POS 신규 주문은 아직 주문이 없다 — 주문이 만들어지는 순간(OrderContext.addOrder) 연결한다
      if (!orderId) setPendingTerminalLink(txn.id, total);
      // 단말기 응답이 정한 수단으로 기록 — 손님이 지갑 QR 을 보여 줬으면 이월렛(Fable 추가 판정 C-2)
      if (txn.tender_method === 'ewallet') {
        onConfirmPayment('ewallet', undefined, undefined, pointsToUse, pointDiscount, undefined, undefined, txn.ewallet_type || undefined);
      } else {
        onConfirmPayment('card', undefined, undefined, pointsToUse, pointDiscount, txn.card_type || undefined);
      }
      return;
    }
    if (paymentMethod === 'cash') {
      const amount = parseFloat(cashAmount) || 0;
      if (amount >= total) {
        onConfirmPayment(paymentMethod, amount, calculateChange(), pointsToUse, pointDiscount);
      }
    } else if (paymentMethod === 'card') {
      onConfirmPayment(paymentMethod, undefined, undefined, pointsToUse, pointDiscount, cardType);
    } else if (paymentMethod === 'ewallet') {
      onConfirmPayment(paymentMethod, undefined, undefined, pointsToUse, pointDiscount, undefined, undefined, ewalletType);
    } else if (paymentMethod === 'staffMeal') {
      confirmStaffMeal();
    } else {
      onConfirmPayment(paymentMethod, undefined, undefined, pointsToUse, pointDiscount);
    }
  };

  // 카드 결제 시 카드종류 선택 필수 여부 (매장 Payment 설정 card.requireType, 구 키 requireCardType 폴백).
  // 1종만 취급하는 매장은 위 auto-tag 로 이미 채워지므로 필수여도 캐셔 입력이 없다.
  const requireCardType = cardCfg.requireType;
  // 이월렛 필수 여부 — 카드와 동일하게 매장이 켜고 끈다(기본 true = 도입 전 동작 유지).
  const requireEwalletType = ewalletCfg.requireType;

  const canConfirm = () => {
    if (!paymentMethods || availableMethods.length === 0) return false;
    if (terminalBusy) return false;
    if (savingStaffNames) return false;
    if (smActive) return smCanConfirm();
    // 2026-12-19 Irene «필수로 해» — 한도 끈 매장도 스탭밀은 1인분마다 이름이 있어야 진행
    if (paymentMethod === 'staffMeal' && !staffMealNamesComplete(orderItems, unitNames, staffMealIdxs)) return false;
    if (splitMode) {
      if (splitSelected.size === 0 || splitTotal <= 0) return false;
      if (paymentMethod === 'cash') {
        const amount = parseFloat(cashAmount) || 0;
        return amount >= splitTotal;
      }
      if (paymentMethod === 'card') {
        // 단말기 연동이면 거절·미확인 뒤엔 패널의 «다시 시도»/«수동 기록» 으로만 진행한다(R1)
        if (useTerminal) return !terminalIssue;
        return !requireCardType || !!cardType;
      }
      if (paymentMethod === 'ewallet') {
        return !(ewalletNeedsChoice && requireEwalletType) || !!ewalletType;
      }
      return true;
    }
    if (paymentMethod === 'cash') {
      const amount = parseFloat(cashAmount) || 0;
      return amount >= total;
    }
    if (paymentMethod === 'card') {
      // 단말기 연동이면 카드종류는 단말기가 알려준다 — 캐셔 선택 불필요
      if (useTerminal && !terminalIssue) return true;
      // 단말기 연동에서 거절·미확인·취소 뒤엔 Confirm 잠김 — 패널의 «다시 시도»/«수동 기록» 으로만 진행(분할 R1 과 같은 규칙).
      //   2026-10-05 운영 실측: 거절 뒤 Confirm 이 열려 있어 «승인 안 됨인데 Confirm 이 눌린다»(실은 새 결제를 다시 보냄)로 보였다.
      if (useTerminal) return false;
      // 매장 설정(payment_settings.card.requireCardType)이 켜져 있으면 카드종류 선택 필수.
      return !requireCardType || !!cardType;
    }
    if (paymentMethod === 'ewallet') {
      // 매장 설정(payment_settings.ewallet.requireType)이 켜져 있고 취급 이월렛이 2개 이상일 때만 필수.
      // 꺼져 있으면 캐셔가 건너뛸 수 있다(카드와 동일 규칙).
      return !(ewalletNeedsChoice && requireEwalletType) || !!ewalletType;
    }
    return true;
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={onClose} disabled={!!terminalBusy}>
        {tPos('pos:paymentModal.cancel', 'Cancel')}
      </Button>
      <Button variant="primary" onClick={handleConfirm} disabled={!canConfirm()}>
        {tPos('pos:paymentModal.confirmPayment', 'Confirm Payment')}
      </Button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={tPos('pos:paymentModal.payment', 'Payment')}
      footer={footer}
    >
      {/* Split bill toggle + UI (Phase 2) */}
      {splitEligible && (
        <div style={{
          padding: '12px 16px',
          background: splitMode ? '#F0F4FF' : '#F1F4F8',
          border: `1px solid ${splitMode ? '#DDD9FF' : '#C7CED6'}`,
          borderRadius: 8,
          marginBottom: 16
        }}>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540' }}>
                {tPos('pos:paymentModal.splitByItems', 'Split bill (pay by items)')}
              </div>
              <div style={{ fontSize: 11, color: '#4B5563', marginTop: 2 }}>
                Select items to pay this round. Remaining items can be paid separately.
                {totalPaidAlready > 0 && (
                  <>
                    <span style={{ color: '#3B30D9', fontWeight: 600 }}>
                      {' · Paid: '}{formatCurrency(totalPaidAlready, operationSettings.currency)}
                    </span>
                    <span style={{ color: remainingAmount > 0.005 ? '#F59E0B' : '#059669', fontWeight: 600 }}>
                      {' · Remaining: '}{formatCurrency(remainingAmount, operationSettings.currency)}
                    </span>
                  </>
                )}
              </div>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={splitMode}
              onChange={(e) => { setSplitMode(e.target.checked); setSplitSelected(new Set()); setCashAmount(''); setSplitError(null); }}
              style={{ width: 18, height: 18, cursor: 'pointer' }}
            />
          </label>

          {splitMode && paidReceipts.length > 0 && (
            <div style={{
              marginTop: 12, padding: '8px 10px',
              background: 'white',
              border: '1px solid #C7CED6', borderRadius: 6,
              fontSize: 11
            }}>
              <div style={{ fontWeight: 600, color: '#0A2540', marginBottom: 4 }}>
                Already paid ({paidReceipts.length} receipt{paidReceipts.length > 1 ? 's' : ''})
              </div>
              {paidReceipts.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', padding: '2px 0' }}>
                  <span>
                    <span style={{ color: '#3B30D9', fontWeight: 600 }}>{r.receipt_number}</span>
                    {' · '}{r.payment_method}{r.card_type ? ` (${r.card_type})` : ''}
                  </span>
                  <span style={{ color: '#0A2540', fontWeight: 600 }}>
                    {formatCurrency(r.amount, operationSettings.currency)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {splitMode && (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {orderItems.map((item, idx) => {
                const itemTotal = (Number(item.price) || 0) * (Number(item.quantity) || 1);
                const alreadyPaid = paidItemIndices.has(idx);
                const checked = alreadyPaid || splitSelected.has(idx);
                return (
                  <label
                    key={idx}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '8px 10px',
                      background: alreadyPaid ? '#C7CED6' : (checked ? 'white' : 'transparent'),
                      border: `1px solid ${alreadyPaid ? '#6B7280' : (checked ? '#635BFF' : '#C7CED6')}`,
                      borderRadius: 6,
                      cursor: alreadyPaid ? 'not-allowed' : 'pointer',
                      opacity: alreadyPaid ? 0.6 : 1
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={alreadyPaid}
                        onChange={(e) => {
                          if (alreadyPaid) return;
                          const next = new Set(splitSelected);
                          if (e.target.checked) next.add(idx); else next.delete(idx);
                          setSplitSelected(next);
                        }}
                        style={{ width: 16, height: 16, cursor: alreadyPaid ? 'not-allowed' : 'pointer' }}
                      />
                      <div style={{ fontSize: 13, color: '#0A2540', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: alreadyPaid ? 'line-through' : 'none' }}>
                        {item.name} × {item.quantity}
                      </div>
                      {alreadyPaid && (
                        <span style={{
                          fontSize: 10, fontWeight: 700, color: '#059669',
                          background: '#D1FAE5', padding: '2px 6px', borderRadius: 4,
                          letterSpacing: 0.3
                        }}>
                          {tPos('pos:paymentModal.paid', 'PAID')}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: alreadyPaid ? '#4B5563' : '#0A2540', whiteSpace: 'nowrap', textDecoration: alreadyPaid ? 'line-through' : 'none' }}>
                      {formatCurrency(itemTotal, operationSettings.currency)}
                    </div>
                  </label>
                );
              })}

              {/* Breakdown — 비례 적용 결과 명시 (cashier 가 손님에게 정확한 금액 안내) */}
              {splitSelected.size > 0 && (
                <div style={{
                  marginTop: 8, padding: '10px 12px',
                  background: 'white',
                  border: '1px solid #C7CED6',
                  borderRadius: 6,
                  fontSize: 12
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                    <span>{tPos('pos:paymentModal.itemsSubtotal', 'Items subtotal')}</span>
                    <span>{formatCurrency(splitSubtotal, operationSettings.currency)}</span>
                  </div>
                  {splitDiscount > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>{tPos('pos:paymentModal.discountProportional', 'Discount (proportional)')}</span>
                      <span>−{formatCurrency(splitDiscount, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitCoupon > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>{tPos('pos:paymentModal.couponProportional', 'Coupon (proportional)')}</span>
                      <span>−{formatCurrency(splitCoupon, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitDiscountPolicy > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>{tPos('pos:paymentModal.policyProportional', 'Discount policy (proportional)')}</span>
                      <span>−{formatCurrency(splitDiscountPolicy, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitPointDiscount > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>{tPos('pos:paymentModal.pointsProportional', 'Points (proportional)')}</span>
                      <span>−{formatCurrency(splitPointDiscount, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitTakeaway > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>{tPos('pos:paymentModal.takeawayCharge', 'Takeaway charge')}</span>
                      <span>+{formatCurrency(splitTakeaway, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitService > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>Service ({serviceChargeRate}%)</span>
                      <span>+{formatCurrency(splitService, operationSettings.currency)}</span>
                    </div>
                  )}
                  {splitTax > 0.005 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                      <span>Tax ({taxRate}%)</span>
                      <span>+{formatCurrency(splitTax, operationSettings.currency)}</span>
                    </div>
                  )}
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    marginTop: 6, paddingTop: 8, borderTop: '1px solid #C7CED6'
                  }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#0A2540' }}>{tPos('pos:paymentModal.thisPayment', 'This payment')}</span>
                    <span style={{ fontSize: 16, fontWeight: 700, color: splitTotal - remainingAmount > 0.01 ? '#DC2626' : '#3B30D9' }}>
                      {formatCurrency(splitTotal, operationSettings.currency)}
                    </span>
                  </div>
                </div>
              )}

              {splitError && (
                <div style={{
                  marginTop: 4, padding: '6px 8px',
                  background: '#FEE2E2', color: '#B91C1C',
                  fontSize: 12, borderRadius: 6
                }}>
                  {splitError}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <OrderSummary>
        {cashierName && (
          <SummaryRow>
            <SummaryLabel>{tPos('pos:paymentModal.cashier', 'Cashier')}</SummaryLabel>
            <SummaryValue>{cashierName}</SummaryValue>
          </SummaryRow>
        )}
        <SummaryRow>
          <SummaryLabel>{tPos('pos:paymentModal.subtotal', 'Subtotal')}</SummaryLabel>
          <SummaryValue>{formatCurrency(subtotal, operationSettings.currency)}</SummaryValue>
        </SummaryRow>
        {takeawayCharge > 0 && (
          <SummaryRow>
            <SummaryLabel>{tPos('pos:paymentModal.takeawayCharge2', 'Takeaway Charge')}</SummaryLabel>
            <SummaryValue>{formatCurrency(takeawayCharge, operationSettings.currency)}</SummaryValue>
          </SummaryRow>
        )}
        {discountAmount > 0 && (
          <DiscountRow>
            <SummaryLabel>{tPos('pos:paymentModal.discount', 'Discount')}</SummaryLabel>
            <SummaryValue>{formatCurrency(-discountAmount, operationSettings.currency)}</SummaryValue>
          </DiscountRow>
        )}
        {couponDiscount > 0 && (
          <DiscountRow>
            <SummaryLabel>{tPos('pos:paymentModal.couponDiscount', 'Coupon Discount')}</SummaryLabel>
            <SummaryValue>{formatCurrency(-couponDiscount, operationSettings.currency)}</SummaryValue>
          </DiscountRow>
        )}
        {pointDiscount > 0 && (
          <DiscountRow>
            <SummaryLabel>Points Discount ({pointsToUse.toLocaleString()} pts)</SummaryLabel>
            <SummaryValue>{formatCurrency(-pointDiscount, operationSettings.currency)}</SummaryValue>
          </DiscountRow>
        )}
        {serviceCharge > 0 && (
          <SummaryRow>
            <SummaryLabel>Service Charge ({serviceChargeRate}%)</SummaryLabel>
            <SummaryValue>{formatCurrency(serviceCharge, operationSettings.currency)}</SummaryValue>
          </SummaryRow>
        )}
        {tax > 0 && (
          <SummaryRow>
            <SummaryLabel>Tax ({taxRate}%)</SummaryLabel>
            <SummaryValue>{formatCurrency(tax, operationSettings.currency)}</SummaryValue>
          </SummaryRow>
        )}
      </OrderSummary>

      {/* Discount at payment (2026-05-31 Irene) — for an existing order (incl. deferred
          payment from Live Orders / Floor Plan). Server recomputes via computeOrderTotals. */}
      {orderId && !splitMode && (
        <InputSection>
          <Label>{tPos('pos:paymentModal.discount', 'Discount')}</Label>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'stretch' }}>
            <div style={{ display: 'flex', border: '1px solid #C7CED6', borderRadius: 8, overflow: 'hidden' }}>
              {(['amount', 'percent'] as const).map(m => (
                <button key={m} type="button" onClick={() => setDiscountMode(m)}
                  style={{ padding: '0 12px', border: 0, cursor: 'pointer', fontWeight: 600, fontSize: 14,
                    background: discountMode === m ? '#635BFF' : '#fff', color: discountMode === m ? '#fff' : '#0A2540' }}>
                  {m === 'amount' ? (operationSettings.currency === 'MYR' ? 'RM' : operationSettings.currency) : '%'}
                </button>
              ))}
            </div>
            <input type="number" inputMode="decimal" value={discountInput}
              onChange={(e) => setDiscountInput(e.target.value)} placeholder="0"
              style={{ flex: 1, minWidth: 0, padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: 8, fontSize: 16 }} />
            <button type="button" onClick={handleApplyPaymentDiscount} disabled={applyingDiscount || !discountInput.trim()}
              style={{ padding: '10px 16px', background: '#635BFF', color: '#fff', border: 0, borderRadius: 8, fontWeight: 600, cursor: 'pointer', opacity: (applyingDiscount || !discountInput.trim()) ? 0.5 : 1 }}>
              {applyingDiscount ? '...' : 'Apply'}
            </button>
          </div>
          {liveTotalOverride != null && (
            <div style={{ marginTop: 8, fontSize: 13, borderTop: '1px dashed #C7CED6', paddingTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#4B5563', marginBottom: 4 }}>
                <span>{tPos('pos:paymentModal.beforeDiscount', 'Before discount')}</span>
                <span style={{ textDecoration: 'line-through' }}>{formatCurrency(originalTotal, operationSettings.currency)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669', fontWeight: 600, marginBottom: 4 }}>
                <span>{tPos('pos:paymentModal.discountApplied', 'Discount applied')}</span>
                <span>-{formatCurrency(Math.max(0, originalTotal - liveTotalOverride), operationSettings.currency)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#0A2540', fontWeight: 700 }}>
                <span>{tPos('pos:paymentModal.newTotal', 'New total')}</span>
                <span>{formatCurrency(liveTotalOverride, operationSettings.currency)}</span>
              </div>
            </div>
          )}
        </InputSection>
      )}

      <TotalSection>
        <TotalLabel>{splitEligible && totalPaidAlready > 0 ? 'Order Total' : 'Total Amount'}</TotalLabel>
        <TotalPrice>{formatCurrency(total, operationSettings.currency)}</TotalPrice>
      </TotalSection>

      {/* Partial 결제 진행 중 — Paid + Remaining 명확 표시 (Total Amount 와 시각 분리) */}
      {splitEligible && totalPaidAlready > 0 && (
        <div style={{
          marginTop: 8, marginBottom: 20, padding: '10px 14px',
          background: '#FEF3C7', border: '1px solid #FDE68A',
          borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 4
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#92400E' }}>
            <span>{tPos('pos:paymentModal.alreadyPaid', 'Already paid (proportional)')}</span>
            <span style={{ fontWeight: 600 }}>{formatCurrency(totalPaidAlready, operationSettings.currency)}</span>
          </div>
          {overpaidAmount > 0.01 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#92400E', fontStyle: 'italic' }}>
              <span>{tPos('pos:paymentModal.receivedOver', 'Received over proportional')}</span>
              <span>+{formatCurrency(overpaidAmount, operationSettings.currency)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, color: '#92400E' }}>
            <span>{tPos('pos:paymentModal.remaining', 'Remaining to pay')}</span>
            <span>{formatCurrency(remainingAmount, operationSettings.currency)}</span>
          </div>
        </div>
      )}

      {/* Points Section - Show loading state or points info */}
      {isLoadingPoints && customerId && (
        <PointsSection>
          <PointsHeader>
            <div>
              <PointsTitle>{tPos('pos:paymentModal.loadingPoints', 'Loading Points...')}</PointsTitle>
              <PointsTier>{tPos('pos:paymentModal.pleaseWait', 'Please wait')}</PointsTier>
            </div>
          </PointsHeader>
        </PointsSection>
      )}
      {!isLoadingPoints && membershipSettings?.is_active && (customerPoints > 0 || selectedCustomerId || customerId) && (
        <PointsSection>
          {/* Points Info Header */}
          <PointsHeader>
            <div>
              <PointsTitle>{tPos('pos:paymentModal.availablePoints', 'Available Points')}</PointsTitle>
              <PointsTier>{customerTier} Member</PointsTier>
            </div>
            <PointsBalance>{customerPoints.toLocaleString()} pts</PointsBalance>
          </PointsHeader>

          {maxPointsForOrder > 0 ? (
            <>
              <PointsToggle>
                <input
                  type="checkbox"
                  checked={usePoints}
                  onChange={(e) => {
                    setUsePoints(e.target.checked);
                    if (!e.target.checked) {
                      setPointsToUse(0);
                    } else {
                      setPointsToUse(maxPointsForOrder);
                    }
                  }}
                />
                <span>{tPos('pos:paymentModal.usePoints', 'Use points for this order')}</span>
              </PointsToggle>

              {usePoints && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#4B5563', marginBottom: '8px' }}>
                    <span>{membershipSettings?.min_points_to_use || 100} pts</span>
                    <span>{maxPointsForOrder.toLocaleString()} pts (max)</span>
                  </div>
                  <PointsSlider
                    type="range"
                    min={membershipSettings?.min_points_to_use || 100}
                    max={maxPointsForOrder}
                    value={pointsToUse}
                    onChange={(e) => setPointsToUse(Number(e.target.value))}
                  />
                  <PointsInfo>
                    <div>
                      <PointsUsing>Using: {pointsToUse.toLocaleString()} pts</PointsUsing>
                      <PointsConversion>({membershipSettings?.points_to_currency || 100} pts = {formatCurrency(1, operationSettings.currency)})</PointsConversion>
                    </div>
                    <PointsDiscount>
                      -{formatCurrency(pointDiscount, operationSettings.currency)}
                    </PointsDiscount>
                  </PointsInfo>
                </>
              )}
            </>
          ) : (
            <div style={{ fontSize: '13px', color: '#4B5563', textAlign: 'center', padding: '12px' }}>
              Minimum {membershipSettings?.min_points_to_use || 100} points required to use
            </div>
          )}

          {/* Points earning preview */}
          {membershipSettings?.points_per_currency && (
            <div style={{
              marginTop: '12px',
              padding: '12px',
              background: '#FEF3C7',
              borderRadius: '8px',
              fontSize: '13px',
              color: '#92400E'
            }}>
              {(() => {
                const bonusRate = customerTier === 'VIP' ? parseFloat(membershipSettings.vip_bonus_rate) :
                  customerTier === 'Gold' ? parseFloat(membershipSettings.gold_bonus_rate) :
                  customerTier === 'Silver' ? parseFloat(membershipSettings.silver_bonus_rate) :
                  parseFloat(membershipSettings.bronze_bonus_rate);
                const orderAmount = subtotal - discountAmount - couponDiscount - pointDiscount;
                const earnedPoints = Math.floor(orderAmount * parseFloat(membershipSettings.points_per_currency) * bonusRate);
                const pointValue = earnedPoints / parseFloat(membershipSettings.points_to_currency);
                return (
                  <>
                    You will earn approximately <strong>{earnedPoints.toLocaleString()}</strong> pts
                    {' '}({formatCurrency(pointValue, operationSettings.currency)} value) from this order
                    {customerTier !== 'Bronze' && ` (${customerTier} ${bonusRate}x bonus)`}
                  </>
                );
              })()}
            </div>
          )}
        </PointsSection>
      )}

      {/* Points earning preview - only show for logged-in customers with 0 points (not for guests) */}
      {!isLoadingPoints && membershipSettings?.is_active && (customerId || selectedCustomerId) && customerPoints === 0 && membershipSettings?.points_per_currency && (
        <div style={{
          marginBottom: '16px',
          padding: '12px',
          background: '#F0FDF4',
          borderRadius: '8px',
          fontSize: '13px',
          color: '#166534',
          border: '1px solid #BBF7D0'
        }}>
          {(() => {
            const orderAmount = subtotal - discountAmount - couponDiscount;
            const earnedPoints = Math.floor(orderAmount * parseFloat(membershipSettings.points_per_currency));
            const pointValue = earnedPoints / parseFloat(membershipSettings.points_to_currency);
            return (
              <>
                Members earn: <strong>{earnedPoints.toLocaleString()}</strong> pts
                {' '}({formatCurrency(pointValue, operationSettings.currency)} value)
              </>
            );
          })()}
        </div>
      )}

      <Section>
        <Label>{tPos('pos:paymentModal.paymentMethod', 'Payment Method')}</Label>
        {!paymentMethods ? (
          <div style={{ color: '#4B5563', fontSize: '14px', padding: '12px 0' }}>
            {tPos('pos:paymentModal.loadingMethods', 'Loading payment methods...')}
          </div>
        ) : availableMethods.length === 0 ? (
          <div style={{ color: '#E25950', fontSize: '14px', padding: '12px 0' }}>
            No payment methods enabled for POS. Please configure in Settings → Payment.
          </div>
        ) : (
        <RadioGroup>
          {availableMethods.map(method => (
            <RadioButton
              key={method.key}
              selected={paymentMethod === method.key}
              onClick={() => { setPaymentMethod(method.key); setCardType(''); setEwalletType(method.key === 'ewallet' && acceptedEwallets.length === 1 ? acceptedEwallets[0] : ''); }}
            >
              <div>{method.key === 'card' && terminalOn && ecrBridgeReady && !isOffline ? tPos('cardTerminal.methodLabel') : method.label}</div>
            </RadioButton>
          ))}
        </RadioGroup>
        )}
      </Section>

      {paymentMethod === 'card' && terminalOn && (
        <InputSection>
          <TerminalPanel
            busy={terminalBusy}
            onStopWaiting={() => { terminalStopRef.current = true; }}
            duitnowOn={terminalDuitnowOn}
            product={terminalDuitnowOn ? terminalProduct : ''}
            onProduct={setTerminalProduct}
            ready={useTerminal}
            reason={!ecrBridgeReady ? 'no-bridge' : isOffline ? 'offline' : null}
            issue={terminalIssue}
            note={terminalNote}
            onNote={setTerminalNote}
            onManual={handleTerminalManual}
            onRetry={() => { setTerminalIssue(null); setTerminalNote(''); }}
            onPickTerminal={handlePickTerminal}
            onVoid={handleTerminalVoid}
            manualTender={manualTender}
            onManualTender={setManualTender}
            cardOptions={acceptedCards.length ? acceptedCards : CARD_TYPE_OPTIONS.map(o => o.k)}
            ewalletOptions={acceptedEwallets.length ? acceptedEwallets : Object.keys(EWALLET_LABELS)}
            cardLabels={CARD_LABELS}
            ewalletLabels={EWALLET_LABELS}
            subRequired={manualTender.method === 'ewallet' ? requireEwalletType : requireCardType}
          />
        </InputSection>
      )}

      {paymentMethod === 'card' && acceptedCards.length >= 1 && !(useTerminal && !terminalIssue) && (
        <InputSection>
          {/* 2026-07-24: 카드 종류도 이월렛과 동일 규칙 — 매장이 취급 카드(acceptedTypes)를 지정하고,
              1종이면 자동 태깅(캐셔 무입력), 2종↑이면 선택. 미지정 매장은 기본 5종 그대로(회귀 0).
              Card types on a SINGLE row (2026-05-31 Irene) — was a wrapping grid. */}
          {cardCfg.needsChoice ? (
            <>
              <Label>{requireCardType ? 'Card Type *' : 'Card Type (Optional)'}</Label>
              <div style={{ display: 'flex', gap: '6px' }}>
                {acceptedCards.map(type => (
                  <QuickAmountBtn
                    key={type}
                    selected={cardType === type}
                    onClick={() => setCardType(cardType === type ? '' : type)}
                    style={{ flex: 1, minWidth: 0, padding: '10px 2px' }}
                  >
                    {CARD_LABELS[type] || type}
                  </QuickAmountBtn>
                ))}
              </div>
              {requireCardType && !cardType && (
                <div style={{ marginTop: '8px', fontSize: '12px', fontWeight: 500, color: '#FF6B6B' }}>
                  {tPos('pos:paymentModal.selectCardType', 'Please select a card type to continue.')}
                </div>
              )}
            </>
          ) : (
            <div style={{ fontSize: '13px', color: '#425466' }}>
              Card Type: <strong>{CARD_LABELS[acceptedCards[0]] || acceptedCards[0]}</strong>
            </div>
          )}
        </InputSection>
      )}

      {paymentMethod === 'ewallet' && acceptedEwallets.length >= 1 && (
        <InputSection>
          {/* 2026-07-23: 이월렛 서브타입 — 몰 매출보고 tng 구분용. 매장이 설정에서 취급 이월렛(acceptedTypes)을
              지정. 2개↑일 때만 캐셔 선택(카드 Card Type UI 대칭). 1개면 위에서 자동 태깅 → 이 블록은 2개↑에서만. */}
          {ewalletNeedsChoice ? (
            <>
              <Label>{requireEwalletType ? 'E-Wallet Type *' : 'E-Wallet Type (Optional)'}</Label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {acceptedEwallets.map(k => (
                  <QuickAmountBtn
                    key={k}
                    selected={ewalletType === k}
                    onClick={() => setEwalletType(ewalletType === k ? '' : k)}
                    style={{ flex: '1 1 30%', minWidth: 0, padding: '10px 2px' }}
                  >
                    {EWALLET_LABELS[k] || k}
                  </QuickAmountBtn>
                ))}
              </div>
              {requireEwalletType && !ewalletType && (
                <div style={{ marginTop: '8px', fontSize: '12px', fontWeight: 500, color: '#FF6B6B' }}>
                  {tPos('pos:paymentModal.selectEwallet', 'Please select an e-wallet type to continue.')}
                </div>
              )}
            </>
          ) : (acceptedEwallets.length === 1 ? (
            <div style={{ fontSize: '13px', color: '#425466' }}>
              E-Wallet Type: <strong>{EWALLET_LABELS[acceptedEwallets[0]] || acceptedEwallets[0]}</strong>
            </div>
          ) : null)}
        </InputSection>
      )}

      {smActive && !smInfo && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '12px 14px', fontSize: 13, color: '#B91C1C', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span>{smBlockedReason}</span>
          {!isOffline && smInfoFailed && !smInfoLoading && (
            <Button type="button" variant="secondary" onClick={smInfoRetry}>{tPos('staffMealLimit.retry', 'Try again')}</Button>
          )}
        </div>
      )}

      {smActive && smInfo && (
        <StaffMealLimitPanel
          info={smInfo}
          restaurantId={restaurantId as any}
          orderId={orderId || null}
          total={total}
          orderItems={orderItems}
          unitNames={unitNames}
          setUnitNames={setUnitNames}
          currency={operationSettings.currency}
          tenderMethods={smTenderMethods}
          tender={smTender}
          setTender={setSmTender}
          cardOptions={smCardOptions}
          ewalletOptions={smEwalletOptions}
          cardTerminal={smTerminal}
          quote={smQuote}
          onQuote={(q, loading) => { setSmQuote(q); setSmQuoteLoading(loading); }}
          blockedReason={smBlockedReason}
        />
      )}

      {smActive && smTender.method === 'card' && smTerminal && (smQuote?.excess || 0) > 0.004 && (terminalBusy || terminalIssue) && (
        <InputSection>
          <TerminalPanel
            busy={terminalBusy}
            onStopWaiting={() => { terminalStopRef.current = true; }}
            duitnowOn={terminalDuitnowOn}
            product={terminalDuitnowOn ? terminalProduct : ''}
            onProduct={setTerminalProduct}
            ready={smTerminal}
            reason={null}
            issue={terminalIssue}
            note={terminalNote}
            onNote={setTerminalNote}
            onManual={handleTerminalManual}
            onRetry={() => { setTerminalIssue(null); setTerminalNote(''); }}
            onPickTerminal={handlePickTerminal}
            onVoid={handleTerminalVoid}
            manualTender={manualTender}
            onManualTender={setManualTender}
            cardOptions={acceptedCards.length ? acceptedCards : CARD_TYPE_OPTIONS.map(o => o.k)}
            ewalletOptions={acceptedEwallets.length ? acceptedEwallets : Object.keys(EWALLET_LABELS)}
            cardLabels={CARD_LABELS}
            ewalletLabels={EWALLET_LABELS}
            subRequired={manualTender.method === 'ewallet' ? requireEwalletType : requireCardType}
          />
        </InputSection>
      )}

      {paymentMethod === 'staffMeal' && !smActive && (
        <div>
          <div style={{
            background: '#FFF7ED',
            border: '1px solid #FDBA74',
            borderRadius: '8px',
            padding: '12px 16px',
            fontSize: '13px',
            color: '#9A3412',
            lineHeight: '1.5',
            marginBottom: orderItems.length > 0 ? '12px' : 0
          }}>
            Staff meal is recorded at full price but excluded from revenue reports.
          </div>
          {orderItems.length > 0 && (
            <StaffMealNamePicker
              orderItems={orderItems}
              idxs={staffMealIdxs}
              unitNames={unitNames}
              setUnitNames={setUnitNames}
              otherUnits={otherUnits}
              setOtherUnits={setOtherUnits}
              staffLabels={(smInfo?.staff || []).map(s => s.label)}
              pastNames={staffNameOptions}
            />
          )}
        </div>
      )}

      {paymentMethod === 'cash' && (
        <InputSection>
          <Label>{tPos('pos:paymentModal.cashAmount', 'Cash Amount')}</Label>
          <AmountInput
            type="text"
            placeholder={tPos('pos:paymentModal.enterReceived', 'Enter amount received')}
            value={cashAmount}
            onChange={(e) => handleCashAmountChange(e.target.value)}
            autoFocus
          />
          <QuickAmountGrid>
            {quickAmounts.map(amount => (
              <QuickAmountBtn
                key={amount}
                selected={cashAmount === amount.toString()}
                onClick={() => setCashAmount(amount.toString())}
              >
                {formatCurrency(amount, operationSettings.currency)}
              </QuickAmountBtn>
            ))}
          </QuickAmountGrid>

          {parseFloat(cashAmount) >= total && (
            <ChangeDisplay>
              <ChangeLabel>{tPos('pos:paymentModal.change', 'Change')}</ChangeLabel>
              <ChangeAmount>{formatCurrency(calculateChange(), operationSettings.currency)}</ChangeAmount>
            </ChangeDisplay>
          )}
        </InputSection>
      )}
      <DiscountPinModal
        show={showDiscountPin}
        restaurantId={restaurantId as any}
        title={tPos('pos:paymentModal.discountApproval', 'Discount Approval')}
        onClose={() => setShowDiscountPin(false)}
        onApproved={() => { setShowDiscountPin(false); doApplyPaymentDiscount(); }}
      />
    </Modal>
  );
};

export default PaymentModal;