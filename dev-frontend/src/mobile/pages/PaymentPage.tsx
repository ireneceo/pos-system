import React, { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import MobileLayout from '../components/common/MobileLayout';
import { isKioskMode, setPaymentInFlight } from '../utils/kioskMode';
import { useMobileOrder } from '../contexts/MobileOrderContext';
import { useCustomer } from '../../contexts/CustomerContext';
import { resolvePaymentSubtype, EWALLET_TYPE_LABELS } from '../../constants';
import { useStore } from '../../contexts/StoreContext';
import CustomerModal from '../../components/Customer/CustomerModal';
import api from '../services/api';
import { formatCurrency } from '../../utils/currency';
import PhoneInput from '../components/common/PhoneInput';
import { mobileFetch } from '../utils/mobileApi';
import { rememberGuestOrder } from '../utils/orderViewKey';
import { enqueueOrder, getStableIdempotencyKey, cartSignature, clearStableIdempotencyKey, fetchWithTimeout } from '../../utils/offlineOrderQueue';
import { getActiveTable } from '../utils/tableSession';
import { hasKioskToken } from '../../utils/kioskDevice';
import { methodOpenIn, KIOSK_HIDDEN_METHODS } from '../../utils/paymentChannel';
import { Button } from '../../components/UI/Button';
import { getEcrBridge } from '../../utils/nativeEcr';
import { runTerminalSale, TerminalPhase } from '../../utils/terminalSale';
import KioskCardPanel, { KioskCardIssue } from '../components/KioskCardPanel';
import { KioskCartAside, KioskSplit, KioskMain, useKioskSplit } from '../components/KioskCartAside';
import { KioskActionBar, kioskBarButtonStyle } from '../components/common/KioskLayout';

/* $twoCol: 가로 키오스크(2칸)에서 폭 1280 이상이면 왼쪽 입력 섹션을 2열로 — 아래 절반 빈칸을 줄인다(Fable 20261010 kiosk-fullscreen D7) */
const Container = styled.div<{ $twoCol?: boolean }>`
  padding-bottom: var(--mo-pay-pad-b, 100px);
  max-width: 100%;
  box-sizing: border-box;
  /* 2026-10-11 Irene «카드형인데 높이값이 안 맞아서 중간중간 비는 공간» — 격자(줄 맞춤) 대신 열마다 위에서부터 쌓는다 */
  ${p => p.$twoCol && `
    @media (min-width: 1280px) {
      column-count: 2;
      column-gap: 16px;
      > * { break-inside: avoid; -webkit-column-break-inside: avoid; display: block; box-sizing: border-box; margin-top: 0; margin-bottom: 16px; }
      > .span-all { column-span: all; }
    }
  `}
`;

const Section = styled.div`
  background: white;
  border-radius: 12px;
  padding: var(--mo-section-pad, 16px);
  margin-bottom: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
  max-width: 100%;
  box-sizing: border-box;
  overflow: hidden;
`;

const SectionTitle = styled.h3`
  font-size: var(--mo-section-title, 15px);
  font-weight: 600;
  color: #1F2937;
  margin: 0 0 12px 0;
`;


const QuickOrderCheckbox = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  cursor: pointer;
  margin-bottom: 16px;
  transition: all 0.2s;

  input[type="checkbox"] {
    width: var(--mo-check, 18px);
    height: var(--mo-check, 18px);
    accent-color: #635BFF;
    cursor: pointer;
  }

  span {
    font-size: var(--mo-opt-font, 14px);
    font-weight: 500;
    color: #1F2937;
  }
`;

const CustomerChoiceContainer = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
`;

const CustomerChoiceButton = styled.button<{ selected?: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px 12px;
  min-height: var(--mo-choice-h, 0px);
  border: 1px solid ${props => props.selected ? '#635BFF' : '#C7CED6'};
  border-radius: var(--mo-opt-radius-sm, 6px);
  cursor: pointer;
  transition: all 0.2s;
  background: ${props => props.selected ? 'rgba(99, 91, 255, 0.05)' : 'white'};
  width: 100%;
  gap: 6px;

  &:hover {
    border-color: #635BFF;
    background: rgba(99, 91, 255, 0.05);
  }

  &:active {
    transform: scale(0.98);
  }
`;

const ChoiceTitle = styled.div`
  font-size: var(--mo-choice-title, 14px);
  font-weight: 600;
  color: #1F2937;
  text-align: center;
`;

const ChoiceSubtitle = styled.div`
  font-size: var(--mo-choice-sub, 11px);
  color: #4B5563;
  text-align: center;
`;

const PaymentMethods = styled.div<{ $twoCol?: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 키오스크 한 칸(세로) — 폭이 넉넉하면 결제수단 타일 2열(목록이 짧아져 아래 고정 버튼에 덜 가린다) */
  ${p => p.$twoCol && `
    @media (min-width: 600px) {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
  `}
`;

// 키오스크는 손가락으로 누르는 큰 타일 — 새 버튼을 만들지 않고 같은 라벨을 토큰(KioskLayout)으로 키운다(64px · 18px)
const PaymentMethod = styled.label<{ selected: boolean }>`
  display: flex;
  align-items: center;
  padding: var(--mo-method-pad, 12px);
  min-height: var(--mo-method-h, auto);
  box-sizing: border-box;
  border: ${props => props.selected ? 'var(--mo-opt-sel-border, 1px)' : '1px'} solid ${props => props.selected ? '#635BFF' : '#C7CED6'};
  border-radius: var(--mo-opt-radius-sm, 6px);
  cursor: pointer;
  transition: all 0.2s;
  background: ${props => props.selected ? 'rgba(99, 91, 255, 0.05)' : 'white'};

  &:active {
    transform: scale(0.98);
  }
`;

/** 키오스크 결제 화면 안내 줄(고정이 아닌 제자리) — 결제 버튼 바로 위·결제수단 아래 */
const InlineNote = styled.div<{ $tone?: 'warn' | 'info' }>`
  background: ${p => (p.$tone === 'info' ? '#F0EFFF' : '#FEF3C7')};
  color: ${p => (p.$tone === 'info' ? '#4B45C6' : '#92400E')};
  border: 1px solid ${p => (p.$tone === 'info' ? '#DDD9FF' : '#FCD34D')};
  border-radius: 10px;
  padding: 10px 12px;
  font-size: var(--mo-note-font, 13px);
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
`;

/** 가로 키오스크 오른쪽 패널 아래칸 — 합계 · 결제수단 · 결제 버튼 */
const PanelTotals = styled.div`
  border-top: 1px solid #E5E8EC;
  padding-top: 10px;
  > div { margin-bottom: 4px; }
  > div.total { margin-top: 6px; padding-top: 6px; margin-bottom: 0; }
`;

/** 패널 안 결제수단 — 키오스크엔 아래 바가 없어 패널 높이가 넉넉하다(타일은 토큰 64px 그대로, 2026-10-10) */
const PanelMethods = styled.div``;

const PanelTitle = styled.div`
  font-size: var(--mo-section-title, 15px);
  font-weight: 700;
  color: #0A2540;
  margin-bottom: 8px;
`;

const RadioInput = styled.input`
  width: var(--mo-check, 18px);
  height: var(--mo-check, 18px);
  margin-right: 12px;
  accent-color: #635BFF;
`;

const MethodInfo = styled.div`
  flex: 1;
`;

const MethodName = styled.div`
  font-size: var(--mo-method-font, 14px);
  font-weight: var(--mo-method-weight, 500);
  color: #1F2937;
`;

const OrderSummary = styled.div`
  background: white;
  border-radius: 12px;
  padding: var(--mo-section-pad, 16px);
  margin-bottom: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
`;

const SummaryRow = styled.div`
  display: flex;
  justify-content: space-between;
  font-size: var(--mo-summary-row, 14px);
  margin-bottom: 8px;
  color: #4B5563;

  &.total {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #C7CED6;
    font-size: var(--mo-summary-total, 18px);
    font-weight: 600;
    color: #1F2937;
    margin-bottom: 0;
  }
`;

const ItemsList = styled.div`
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid #C7CED6;
`;

const ItemRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;

const ItemInfo = styled.div`
  flex: 1;
`;

const ItemName = styled.div`
  font-size: var(--mo-cart-name, 14px);
  font-weight: 500;
  color: #1F2937;
  margin-bottom: 2px;
`;

const ItemQuantity = styled.div`
  font-size: var(--mo-cart-meta, 14px);
  font-weight: 700;
  color: #1F2937;
  font-variant-numeric: tabular-nums;
`;

const ItemSetItems = styled.div`
  font-size: var(--mo-cart-meta-sm, 12px);
  color: #667eea;
  margin-top: 4px;
  font-weight: 500;
`;

const ItemPrice = styled.div`
  font-size: var(--mo-cart-price, 14px);
  font-weight: 600;
  color: #1F2937;
  margin-left: 12px;
`;

const CardForm = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
`;

const Input = styled.input`
  width: 100%;
  min-height: var(--mo-input-h, 0px);
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: var(--mo-input-font, 16px); /* Prevents iOS auto-zoom on focus */
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }

  &::placeholder {
    color: #6B7280;
  }
`;

const CardRow = styled.div`
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 12px;
`;

const ErrorMessage = styled.div`
  background: #FEE2E2;
  border: 1px solid #FECACA;
  color: #DC2626;
  padding: 12px;
  border-radius: 8px;
  font-size: var(--mo-opt-font, 14px);
  margin-bottom: 16px;
`;

// 2026-06-25 (Irene): 결제버튼이 비활성화일 때 "왜 안 되는지" 손님에게 안내(테이블/정보/결제수단
// 미충족). 회색 버튼만 덩그러니 떠서 손님이 알 수 없던 불친절 해결. PayButton 바로 위 고정 안내바.
const PayHint = styled.div`
  position: fixed;
  box-sizing: border-box; /* width:100% 에 좌우 패딩이 더해져 칸보다 넓게 걸치던 것(2026-10-10) */
  bottom: 122px; /* PayButton(68px) 바로 위 */
  left: 8px;
  right: 8px;
  background: #FEF3C7;
  color: #92400E;
  border: 1px solid #FCD34D;
  border-radius: 10px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 600;
  text-align: center;
  line-height: 1.35;
  z-index: 102;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);

  @media (min-width: 768px) {
    max-width: 600px;
    left: 50%;
    right: auto;
    width: 100%; /* max-width 가 실제로 적용되게 */
    transform: translateX(-50%);
    bottom: 138px;
  }
`;

/* 폰 전용 화면 아래 고정 결제 버튼 — 키오스크는 KioskActionBar(sticky)로 같은 조각을 꽂는다 */
const PayButton = styled.button`
  position: fixed;
  bottom: 68px; /* Space for bottom navigation */
  left: 0;
  right: 0;
  background: #635BFF;
  color: white;
  border: none;
  padding: 16px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.1);
  z-index: 101;

  /* Tablet support */
  @media (min-width: 768px) {
    max-width: 600px;
    left: 50%;
    /* right:auto + width:100% 를 같이 줘야 max-width 가 적용된다. */
    right: auto;
    width: 100%;
    transform: translateX(-50%);
    border-radius: 12px;
    bottom: 80px;
  }

  &:active {
    background: #635BFF;
  }

  &:disabled {
    background: #6B7280;
    cursor: not-allowed;
  }

  svg {
    width: 20px;
    height: 20px;
  }
`;

const LoadingSpinner = styled.div`
  width: 20px;
  height: 20px;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-radius: 50%;
  border-top-color: white;
  animation: spin 0.8s linear infinite;
  
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
`;

const TableSection = styled.div`
  background: white;
  border-radius: 12px;
  padding: var(--mo-section-pad, 16px);
  margin-bottom: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
`;

const TableSelect = styled.select`
  width: 100%;
  min-height: var(--mo-input-h, 0px);
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: var(--mo-input-font, 14px);
  background: white;
  cursor: pointer;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const CustomerInfoBox = styled.div`
  margin-top: 12px;
  padding: 12px;
  background: #F9FAFB;
  border-radius: 8px;
  display: flex;
  justify-content: space-between;
  align-items: center;
`;

const CustomerInfoContent = styled.div`
  flex: 1;
`;

const CustomerInfoName = styled.div`
  font-size: var(--mo-opt-font, 14px);
  font-weight: 600;
  color: #1F2937;
  margin-bottom: 4px;
`;

const CustomerInfoDetails = styled.div`
  font-size: var(--mo-opt-price, 12px);
  color: #4B5563;
`;

const ClearButton = styled.button`
  background: none;
  border: none;
  color: #6B7280;
  font-size: 18px;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  border-radius: 50%;
  transition: all 0.2s;
  flex-shrink: 0;
  margin-left: 8px;

  &:hover {
    background: #C7CED6;
    color: #4B5563;
  }

  &:active {
    transform: scale(0.95);
  }
`;

const TextArea = styled.textarea`
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: var(--mo-input-font, 16px); /* Prevent iOS zoom on focus */
  box-sizing: border-box;
  resize: vertical;
  min-height: 80px;
  font-family: inherit;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }

  &::placeholder {
    color: #6B7280;
  }
`;

const FormGroup = styled.div`
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;

const Label = styled.label`
  display: block;
  font-size: var(--mo-label-font, 13px);
  font-weight: 600;
  color: #1F2937;
  margin-bottom: 6px;
`;

const ZoneCard = styled.button<{ selected: boolean }>`
  width: 100%;
  background: ${props => props.selected ? '#EFF6FF' : 'white'};
  border: 2px solid ${props => props.selected ? '#635BFF' : '#C7CED6'};
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 8px;
  cursor: pointer;
  transition: all 0.2s;
  text-align: left;

  &:hover {
    border-color: #635BFF;
    transform: translateY(-1px);
  }

  &:active {
    transform: translateY(0);
  }

  &:last-child {
    margin-bottom: 0;
  }
`;

const ZoneName = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
  margin-bottom: 4px;
`;

const ZoneDetails = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
`;

const ZoneDescription = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const ZoneFee = styled.div`
  font-size: 14px;
  font-weight: 700;
  color: #635BFF;
`;

const InfoBox = styled.div`
  background: #FEF3C7;
  border: 1px solid #FCD34D;
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 12px;
  font-size: 12px;
  color: #92400E;
`;

// Coupon validation API endpoint
const validateCouponAPI = async (code: string, restaurantId: number, orderAmount: number, orderType: string, customerId?: number) => {
  const response = await fetch(`${process.env.REACT_APP_API_URL}/api/coupons/validate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      code,
      restaurant_id: restaurantId,
      order_amount: orderAmount,
      order_type: orderType,
      customer_id: customerId || null
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error || errorData.message || 'Invalid coupon');
  }

  return response.json();
};

const PaymentPage: React.FC = () => {
  const kiosk = isKioskMode();
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { cartItems, cartTotal, clearCart, setCurrentOrder, currentStore, setCurrentStore, currency } = useMobileOrder();
  const {
    currentCustomer,
    guestInfo,
    updateCustomerOrderStats,
    updateCustomer,
    setGuestInfo,
    logoutCustomer,
    loginCustomer,
    registerCustomer
  } = useCustomer();
  const { getTakeawayCharge, operationSettings, updateSettings } = useStore();

  // ── 등록된 키오스크(Fable 판정 2026-10-07 D3·D5) ──
  // 이 기기가 매장에 등록된 키오스크인가(토큰). `?kiosk=1` 만으로 연 화면은 아니다 — 결제수단은 모바일과 같다.
  const kioskDevice = hasKioskToken();
  const splitView = useKioskSplit();
  // 가로 키오스크 결제 패널: 결제수단을 아직 안 골랐으면 패널을 결제수단까지 내려 둔다(낮은 화면에서 줄·합계 아래로 숨지 않게)
  const panelMethodsRef = React.useRef<HTMLDivElement>(null);
  // 키오스크 카드 = 카드단말기. 앱 브릿지가 있고 서버가 이 기기의 단말기를 «켜짐» 으로 줄 때만 카드를 보인다.
  //   앱은 브릿지를 페이지가 열린 뒤 끼워 넣으므로(계산대와 같은 이유) 처음 몇 초는 다시 본다.
  const [kioskTerminalReady, setKioskTerminalReady] = useState(false);
  React.useEffect(() => {
    if (!kioskDevice || !currentStore?.id) return;
    let stop = false;
    let tries = 0;
    const check = async () => {
      if (stop) return;
      if (!getEcrBridge()) {
        if (++tries < 10) setTimeout(check, 700);
        return;
      }
      try {
        const r = await fetch(`/api/terminal/config?restaurant_id=${currentStore.id}`);
        const j = await r.json().catch(() => null);
        if (!stop) setKioskTerminalReady(!!(r.ok && j?.data?.enabled));
      } catch { /* 단말기 결제만 숨긴다 */ }
    };
    check();
    return () => { stop = true; };
  }, [kioskDevice, currentStore?.id]);
  // 키오스크 모양인데 등록 안 된 태블릿 + 매장이 키오스크를 켜 둠 → «이 태블릿은 등록되지 않았습니다» 한 줄
  //   (Irene 10-10 «페이먼트 설정 넣었는데 바뀌지도 않아» — 미등록 화면은 Mobile 열을 따른다는 걸 화면이 말하지 않았다)
  const [kioskStoreEnabled, setKioskStoreEnabled] = useState(false);
  React.useEffect(() => {
    if (!kiosk || kioskDevice || !currentStore?.slug) return;
    let stop = false;
    fetch(`/api/mobile/store/${currentStore.slug}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stop) setKioskStoreEnabled((j?.data || j)?.kioskEnabled === true); })
      .catch(() => {});
    return () => { stop = true; };
  }, [kiosk, kioskDevice, currentStore?.slug]);
  const kioskUnregistered = kiosk && !kioskDevice && kioskStoreEnabled;
  const [kioskPay, setKioskPay] = useState<null | { orderId: number; orderNumber: string | null; amount: number; phase: TerminalPhase | 'recording' | null; issue: KioskCardIssue | null }>(null);
  const kioskFinishRef = React.useRef<(() => Promise<void>) | null>(null);
  const kioskStopRef = React.useRef(false);
  const [paymentMethods, setPaymentMethods] = useState<any>(null);
  // 2026-07-24: 이월렛 서브타입(몰 매출보고 tng 구분) — POS 와 완전히 같은 규칙을 공용 헬퍼로 공유한다.
  //   취급 이월렛 1개 = 손님 입력 없이 자동 태깅 / 2개↑ = 손님이 선택 / 0개 = 캡처 안 함(기존 동작).
  //   ⚠ 아래 auto-tag useEffect 가 참조하므로 반드시 그 앞에서 선언(TDZ 방지 — POS 2026-07-23 교훈).
  const mobileEwalletCfg = resolvePaymentSubtype('ewallet', paymentMethods);
  const [ewalletType, setEwalletType] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);

  // 결제 요청이 나가 있는 동안에는 키오스크 유휴 리셋이 화면을 치우지 않게 표시만 남긴다.
  //   ⛔ 결제 로직·금액·API 는 건드리지 않는다 — sessionStorage 플래그 하나를 거울처럼 따라갈 뿐이다.
  //   읽는 쪽은 `MobileLayout` 의 키오스크 유휴 감시 하나뿐(`isPaymentInFlight`).
  //   이 파일은 react 에서 useState 만 import 하고 훅은 React.* 로 쓴다 — 관례를 따른다.
  React.useEffect(() => {
    setPaymentInFlight(isProcessing);
    return () => setPaymentInFlight(false);
  }, [isProcessing]);

  // 취급 이월렛이 1개면 자동 태깅(손님이 고를 필요 없음). POS PaymentModal 과 동일 규칙.
  // 이 파일은 react 에서 useState 만 import 하고 훅은 React.* 로 쓴다 — 관례를 따른다.
  React.useEffect(() => {
    if (mobileEwalletCfg.autoTag && ewalletType !== mobileEwalletCfg.autoTag) {
      setEwalletType(mobileEwalletCfg.autoTag);
    }
  }, [mobileEwalletCfg.autoTag, ewalletType]);
  const [error, setError] = useState('');

  // Card form state
  const [cardNumber, setCardNumber] = useState('');
  const [cardName, setCardName] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [cvv, setCvv] = useState('');

  // Table selection
  const [availableTables, setAvailableTables] = useState<string[]>([]);
  const [selectedTable, setSelectedTable] = useState('');
  // When ON, a dine-in order must carry a table number (table_settings.tableNumberRequired).
  const [tableRequired, setTableRequired] = useState(false);

  // Coupon code
  const [couponCode, setCouponCode] = useState('');
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponError, setCouponError] = useState('');
  // Partner coupon — auto-applied via External QR (?table=Hotel ABC). When set, manual coupon
  // input is locked and the partner discount is recomputed every time subtotal changes.
  const [partnerCoupon, setPartnerCoupon] = useState<{
    qrName: string;
    code: string;
    name: string | null;
    type: string;
    value: number;
  } | null>(null);

  // Delivery address state
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  // 2026-06-26 (#11 리마크): 주문 전체 메모 — 전 주문유형(dine-in/takeaway/pickup/delivery).
  // delivery_info.notes(배송 기사용)와 별개의 주방/매장용 주문 메모.
  const [orderNote, setOrderNote] = useState('');
  const [selectedZone, setSelectedZone] = useState<string | null>(null);
  const [deliveryZones, setDeliveryZones] = useState<Array<{id: string; name: string; fee: number; description: string}>>([]);

  // Pickup time state
  const [selectedPickupTime, setSelectedPickupTime] = useState<string | null>(null);
  const [isImmediatePickup, setIsImmediatePickup] = useState(true);
  const [availablePickupSlots, setAvailablePickupSlots] = useState<string[]>([]);
  // Business-hours pickup slots grouped by day (from /pickup-slots). null = legacy (today-only) mode.
  const [pickupDays, setPickupDays] = useState<Array<{ date: string; dow: number; times: string[] }> | null>(null);

  // Guest info inline form state — restore from localStorage via guestInfo
  const [guestName, setGuestName] = useState(() => guestInfo?.name || '');
  const [guestPhone, setGuestPhone] = useState(() => guestInfo?.phone || '');
  const [guestEmail, setGuestEmail] = useState(() => (guestInfo as any)?.email || '');
  // 비회원 번호로 로그인하면 서버가 옛 이름을 비워서 준다(guestSafe) → 이번 주문에 쓸 이름을 손님에게 직접 받는다
  const needsName = !!currentCustomer && !currentCustomer.name?.trim();
  const [typedName, setTypedName] = useState('');
  React.useEffect(() => { setTypedName(''); }, [currentCustomer?.id]);
  const [showGuestForm, setShowGuestForm] = useState(false);
  const [showMemberForm, setShowMemberForm] = useState(false);

  // Registration state
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirmPassword, setRegisterConfirmPassword] = useState('');

  // Member login state
  const [memberPassword, setMemberPassword] = useState('');
  const [memberLoginError, setMemberLoginError] = useState('');
  const [guestFormError, setGuestFormError] = useState('');
  const [memberLoginType, setMemberLoginType] = useState<'phone' | 'email'>('phone');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberPhone, setMemberPhone] = useState('');

  // Active customer tab: which info to use at Pay time
  const [activeCustomerTab, setActiveCustomerTab] = useState<'guest' | 'member' | null>(null);

  // Points state
  const [availablePoints, setAvailablePoints] = useState(0);
  const [pointsToUse, setPointsToUse] = useState(0);
  const [pointDiscount, setPointDiscount] = useState(0);
  const [membershipSettings, setMembershipSettings] = useState<any>(null);
  const [usePoints, setUsePoints] = useState(false);
  const [customerTier, setCustomerTier] = useState<string>('Bronze');

  // Load membership settings and customer points
  React.useEffect(() => {
    const loadMembershipData = async () => {
      if (!currentStore?.id) return;

      try {
        // Load membership settings
        const settingsResponse = await fetch(`/api/membership/settings/${currentStore.id}`);
        if (settingsResponse.ok) {
          const settingsData = await settingsResponse.json();
          if (settingsData.success && settingsData.data) {
            setMembershipSettings(settingsData.data);
            console.log('✅ Membership settings loaded:', settingsData.data);
          }
        }

        // Load customer points if logged in
        if (currentCustomer?.id) {
          const customerResponse = await mobileFetch(`/api/membership/customer/${currentStore.id}/${currentCustomer.id}`);
          if (customerResponse.ok) {
            const customerData = await customerResponse.json();
            if (customerData.success && customerData.data) {
              setAvailablePoints(customerData.data.points || 0);
              setCustomerTier(customerData.data.loyalty_tier || 'Bronze');
              console.log('✅ Customer points loaded:', customerData.data.points, 'Tier:', customerData.data.loyalty_tier);
            }
          }
        } else {
          // Reset points if not logged in
          setAvailablePoints(0);
          setPointsToUse(0);
          setPointDiscount(0);
          setUsePoints(false);
        }
      } catch (error) {
        console.error('Failed to load membership data:', error);
      }
    };

    loadMembershipData();
  }, [currentStore?.id, currentCustomer?.id]);

  // Calculate point discount when pointsToUse changes
  React.useEffect(() => {
    if (membershipSettings && pointsToUse > 0) {
      const pointsToCurrency = parseFloat(membershipSettings.points_to_currency) || 100;
      const discount = pointsToUse / pointsToCurrency;
      setPointDiscount(discount);
    } else {
      setPointDiscount(0);
    }
  }, [pointsToUse, membershipSettings]);

  // Calculate takeaway charge (using existing function from StoreContext)
  // localStorage (shares lifecycle with cart) — see MobileOrderContext lifecycle note.
  const orderType = localStorage.getItem('orderType') as 'dine-in' | 'takeaway' | 'pickup' | 'delivery' || 'dine-in';
  // 2026-06-25 (Irene "3 테이블 모바일 주문 못함"): orderType 형식 정규화 — 'dine-in'/'dine_in' 둘 다
  // 다인으로 취급. Floor Plan QR/세션/구버전이 'dine_in'(언더스코어)으로 들어오면 테이블 선택칸이
  // 숨고(조건이 'dine-in' 하이픈만 봄) 결제버튼이 잠겨 손님이 갇히던 문제 방지. 테이블칸·결제 게이트 공용.
  const isDineIn = orderType === 'dine-in' || orderType === 'dine_in';

  // Get scheduled pickup time from state (not sessionStorage anymore)
  // Convert time slot (HH:mm) to full datetime for today
  const getScheduledPickupDateTime = () => {
    if (orderType !== 'pickup' || isImmediatePickup || !selectedPickupTime) {
      return null;
    }
    // Business-hours slots carry a date ("YYYY-MM-DDTHH:MM"); legacy slots are "HH:MM" = today.
    // Either way we build a local-time instant — the server re-validates against the store
    // timezone (isValidPickupTime), so an out-of-hours pick is rejected server-side.
    if (selectedPickupTime.includes('T')) {
      const dt = new Date(selectedPickupTime);
      return isNaN(dt.getTime()) ? null : dt.toISOString();
    }
    const today = new Date();
    const [hour, min] = selectedPickupTime.split(':').map(Number);
    today.setHours(hour, min, 0, 0);
    return today.toISOString();
  };
  const scheduledPickupTime = getScheduledPickupDateTime();
  const calculateTakeawayCharge = () => {
    // Apply takeaway charge for both takeaway and pickup orders
    if ((orderType !== 'takeaway' && orderType !== 'pickup') || !operationSettings.takeawayPricing.enabled) {
      return 0;
    }

    let charge = 0;
    if (operationSettings.takeawayPricing.pricingType === 'per-item') {
      // Flat per-item charge (same for every item)
      const totalQuantity = cartItems.reduce((sum, item) => sum + item.quantity, 0);
      charge = totalQuantity * operationSettings.takeawayPricing.perItemCharge;
    } else {
      // per-category and per-item-individual: getTakeawayCharge inspects the menu item.
      // Pass both the category (legacy per-category) and takeaway_charge (per-item-individual) via the item shim.
      cartItems.forEach(item => {
        const mi = item.menuItem as any;
        const itemCharge = getTakeawayCharge({
          category: mi.categoryId || mi.category,
          takeaway_charge: mi.takeaway_charge
        });
        charge += itemCharge * item.quantity;
      });
    }
    return charge;
  };

  // Calculate delivery fee
  const calculateDeliveryFee = () => {
    if (orderType !== 'delivery' || !selectedZone) {
      return 0;
    }

    // Get selected zone's fee
    const zone = deliveryZones.find(z => z.id === selectedZone);
    if (!zone) return 0;

    // Check if order qualifies for free delivery
    const deliveryPricing = operationSettings.deliveryPricing;
    const freeAbove = deliveryPricing?.freeAbove || 999999;

    if (subtotal >= freeAbove) {
      console.log('✅ Order qualifies for free delivery (subtotal >= freeAbove)');
      return 0;
    }

    return zone.fee;
  };

  // Rounding settings
  const cashRounding = currentStore?.cash_rounding;
  const roundingApplyTo = currentStore?.rounding_apply_to || 'cash_only';

  // 캐시리스 매장 — 메뉴에 있던 안내 배너를 결제 화면으로 이동(#9). 결제 직전 손님이 인지하게.
  // 판정: payment_settings.cash.enabled === false (메뉴 뱃지와 동일 기준) + context 폴백.
  const isCashless = (paymentMethods?.cash && paymentMethods.cash.enabled === false) || !!currentStore?.cashless;

  // Helper function for rounding
  const applyRounding = (amount: number): number => {
    if (!cashRounding) return amount;
    // Round to nearest cash_rounding value
    return Math.round(amount / cashRounding) * cashRounding;
  };

  const subtotal = cartTotal;
  const takeawayCharge = calculateTakeawayCharge();
  const deliveryFee = calculateDeliveryFee();

  // 2026-10-09 (Fable 판정 s1-repricing §4-7): POS·서버(utils/orderTotals)와 같은 공식 —
  //   base = 소계 + 포장비, 쿠폰을 뺀 금액에 세금·서비스차지, 포인트는 세금 뒤에 뺀다.
  //   서버가 손님 주문 금액을 이 공식으로 다시 계산해 저장하므로, 화면 합계도 같아야 «본 금액 = 청구 금액».
  // Points discount only applies when member is logged in
  const activePointDiscount = currentCustomer ? pointDiscount : 0;
  const discountedSubtotal = Math.max(0, subtotal + takeawayCharge - couponDiscount);

  // Apply tax from operation settings (on discounted amount - consistent with POS)
  const tax = operationSettings.taxEnabled ? discountedSubtotal * (operationSettings.taxRate / 100) : 0;

  // Apply service charge from operation settings (on discounted amount - consistent with POS).
  // SC 는 보통 매장 식사에만 — Settings "Exclude takeaway" 토글 (default true) 시 takeaway 면 0.
  const scExcludeTakeaway = (operationSettings as any).serviceChargeExcludeTakeaway ?? true;
  const scApplies = operationSettings.serviceChargeEnabled && !(orderType === 'takeaway' && scExcludeTakeaway);
  const serviceCharge = scApplies ? discountedSubtotal * (operationSettings.serviceChargeRate / 100) : 0;

  const totalBeforeRounding = discountedSubtotal + tax + serviceCharge + deliveryFee - activePointDiscount;

  // Apply rounding based on settings
  const total = roundingApplyTo === 'all' && cashRounding
    ? applyRounding(totalBeforeRounding)
    : totalBeforeRounding;

  // Calculate max points that can be used for this order
  const maxPointsForOrder = React.useMemo(() => {
    if (!membershipSettings || !membershipSettings.is_active) return 0;

    const minPointsToUse = membershipSettings.min_points_to_use || 100;
    const maxPercentage = parseFloat(membershipSettings.max_points_per_order_percent) || 50;
    const pointsToCurrency = parseFloat(membershipSettings.points_to_currency) || 100;

    // Max discount based on percentage
    const maxDiscountByPercent = (subtotal - couponDiscount) * (maxPercentage / 100);
    // Convert to points
    const maxPointsByPercent = Math.floor(maxDiscountByPercent * pointsToCurrency);

    // Can't use more points than available
    const maxUsable = Math.min(availablePoints, maxPointsByPercent);

    // Must meet minimum threshold
    if (availablePoints < minPointsToUse) return 0;

    return maxUsable;
  }, [membershipSettings, availablePoints, subtotal, couponDiscount]);

  // Get available payment methods for mobile - recalculates when paymentMethods changes
  const availableMethods = React.useMemo(() => {
    // If payment methods haven't loaded yet, return empty array
    if (!paymentMethods) {
      console.log('⚠️ paymentMethods is null/undefined, returning empty array');
      return [];
    }

    console.log('🔍 Filtering payment methods for mobile. Raw paymentMethods:', JSON.stringify(paymentMethods, null, 2));

    const methods: any[] = [];

    // Use saved order if available, otherwise use Object.keys
    const savedOrder = paymentMethods._order;
    const methodKeys = savedOrder && Array.isArray(savedOrder)
      ? savedOrder.filter((k: string) => k !== '_order' && paymentMethods[k])
      : Object.keys(paymentMethods).filter(k => k !== '_order');

    methodKeys.forEach((key: string) => {
      const method = paymentMethods[key];
      if (!method) return;

      console.log(`🔍 Checking ${key}:`, {
        enabled: method.enabled,
        availableIn: method.availableIn,
        passesCheck: method.enabled && method.availableIn && method.availableIn.includes('mobile')
      });

      // Only show enabled methods that are available in this channel — 등록된 키오스크는 Kiosk 열, 그 외(폰·미등록 태블릿)는 Mobile 열
      //   (utils/paymentChannel — 서버 paymentMethodGuard 와 같은 규칙. 키오스크 카드는 단말기가 이 기기에 닿을 때만)
      const channel = kioskDevice ? 'kiosk' : 'mobile';
      // 키오스크 모양 화면은 등록 여부와 무관하게 공용기기 부적합 수단(현금·카운터 결제 등)을 숨긴다 — 더 숨기기만 하므로
      //   서버(미등록 = Mobile 열 검사)와 어긋날 수 없다(Fable 20261010 D2)
      if (kiosk && KIOSK_HIDDEN_METHODS.includes(key)) return;
      if (key === 'card' && channel === 'kiosk' && !kioskTerminalReady) return;
      if (method.enabled && methodOpenIn(paymentMethods, key, channel)) {
        // Per-order-type filter (data-driven, replaces the old hardcoded `delivery ≠ payAtCounter` rule).
        // Missing/empty `allowed_order_types` → allowed for all order types (backward compatible).
        if (Array.isArray(method.allowed_order_types) && method.allowed_order_types.length > 0) {
          const canonical = orderType === 'dine_in' ? 'dine-in' : orderType;
          const normalizedAllowed = method.allowed_order_types.map((t: string) => t === 'dine_in' ? 'dine-in' : t);
          if (!canonical || !normalizedAllowed.includes(canonical)) {
            console.log(`❌ ${key} excluded — not allowed for order_type=${orderType}`);
            return;
          }
        }

        console.log(`✅ ${key} passed filter - adding to available methods`);
        // Use DB keys directly - no transformation needed
        methods.push({
          key: key,
          label: method.label,
          ...method
        });
      } else {
        console.log(`❌ ${key} failed filter - excluded from mobile`);
      }
    });

    console.log('🔍 Final available methods for mobile:', methods.map(m => m.key));
    return methods;
  }, [paymentMethods, orderType, kiosk, kioskDevice, kioskTerminalReady]);

  const [paymentMethod, setPaymentMethod] = useState<string>(''); // No default - user must select (unless only 1 option remains)

  // Auto-select when filter leaves only 1 method (eliminates choice paralysis for pinned
  // order types like "takeaway → counter only"). Also clears the selection if the previously
  // chosen method got filtered out (order_type change mid-flow).
  React.useEffect(() => {
    if (!availableMethods || availableMethods.length === 0) return;
    if (availableMethods.length === 1 && paymentMethod !== availableMethods[0].key) {
      setPaymentMethod(availableMethods[0].key);
      return;
    }
    if (paymentMethod && !availableMethods.some(m => m.key === paymentMethod)) {
      setPaymentMethod('');
    }
  }, [availableMethods, paymentMethod]);

  // Load restaurant info from slug
  React.useEffect(() => {
    const loadRestaurant = async () => {
      if (slug) {
        console.log('🏪 Loading restaurant from slug:', slug);
        try {
          // Load restaurant by slug from API
          const response = await fetch(`/api/restaurants/slug/${slug}`);
          if (response.ok) {
            const result = await response.json();
            if (result.success && result.data) {
              const restaurant = result.data;
              console.log('✅ Restaurant loaded from slug API:', restaurant);
              setCurrentStore({
                id: restaurant.id.toString(),
                name: restaurant.name,
                slug: restaurant.slug,
                description: restaurant.description || '',
                logo: restaurant.logo_url || '',
                isOpen: restaurant.status === 'active',
                openingHours: restaurant.opening_hours || ''
              });
            }
          } else {
            console.error('Failed to load restaurant by slug:', response.status);
          }
        } catch (error) {
          console.error('Failed to load restaurant:', error);
        }
      }
    };
    loadRestaurant();
  }, [slug, setCurrentStore]);

  // Set Quick Order as default on page load, but not if logged in or disabled
  React.useEffect(() => {
    if (currentCustomer) {
      // If logged in, clear Quick Order guest info and auto-select member tab
      if (guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone) {
        setGuestInfo(null);
      }
      if (!activeCustomerTab) setActiveCustomerTab('member');
    } else if (operationSettings.allowQuickOrder === false) {
      // Quick Order disabled — clear auto-set Guest info so customer must provide info
      if (guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone) {
        setGuestInfo(null);
      }
    } else if (!guestInfo && !activeCustomerTab) {
      // Quick Order enabled and no customer info — auto-set as Guest
      setGuestInfo({
        name: 'Guest',
        phone: ''
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCustomer, operationSettings.allowQuickOrder]);

  // Auto-sync guest form inputs to guestInfo when guest tab is active
  React.useEffect(() => {
    if (activeCustomerTab === 'guest' && showGuestForm && !showRegisterForm) {
      if (guestName.trim() || guestPhone.trim()) {
        // Save as soon as either field has input
        setGuestInfo({ name: guestName.trim() || 'Guest', phone: guestPhone.trim() });
      } else {
        // Both empty — clear guestInfo so Pay button stays disabled
        if (guestInfo && guestInfo.name !== 'Guest') {
          setGuestInfo(null);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestName, guestPhone, activeCustomerTab, showGuestForm, showRegisterForm]);

  // Load payment settings from restaurant
  React.useEffect(() => {
    const loadPaymentSettings = async () => {
      try {
        // Use currentStore.id from MobileOrderContext
        if (!currentStore?.id) {
          console.warn('⚠️ No currentStore.id available, cannot load payment settings');
          return;
        }

        console.log('💳 Loading payment settings for restaurant slug:', currentStore.slug);
        const response = await fetch(`/api/restaurants/slug/${currentStore.slug}`);
        if (response.ok) {
          const data = await response.json();
          const restaurant = data.data || data;
          if (restaurant.payment_settings) {
            console.log('✅ Payment settings loaded:', restaurant.payment_settings);
            setPaymentMethods(restaurant.payment_settings);
          } else {
            console.warn('⚠️ No payment_settings found in restaurant data');
          }
          // Sync operation_settings to StoreContext (for allowQuickOrder, tax, etc.)
          if (restaurant.operation_settings) {
            updateSettings({ operations: { ...operationSettings, ...restaurant.operation_settings } });
          }
        }
      } catch (error) {
        console.error('Failed to load payment settings:', error);
      }
    };

    loadPaymentSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStore?.id]);

  // Load available tables from restaurant settings
  React.useEffect(() => {
    const loadTableSettings = async () => {
      try {
        if (!currentStore?.id) {
          console.warn('⚠️ No currentStore.id available, cannot load table settings');
          return;
        }

        console.log('🍽️ Loading table settings for restaurant slug:', currentStore.slug);
        const response = await fetch(`/api/restaurants/slug/${currentStore.slug}`);
        if (response.ok) {
          const data = await response.json();
          const restaurant = data.data || data;
          // Settings live in table_settings (source of truth); operation_settings
          // is a legacy fallback for older records.
          const ts = restaurant.table_settings || {};
          const os = restaurant.operation_settings || {};
          const tablesEnabled = (ts.enableTableNumbers ?? os.enableTableNumbers) !== false;
          const required = tablesEnabled && !!(ts.tableNumberRequired ?? os.tableNumberRequired);
          setTableRequired(required);

          // Prefer the actual Floor Plan tables (labels) so the chosen table maps
          // to a real Floor Plan table — the order then lands on that table card
          // instead of showing up table-less. Fall back to the generated prefix
          // list when no Floor Plan tables are registered.
          const fpTables = Array.isArray(restaurant.floor_plan?.tables)
            ? restaurant.floor_plan.tables
                // 주방·카운터·입구 같은 시설물은 앉는 자리가 아니라 뺀다 (POS 와 같은 기준)
                .filter((tt: any) => tt && (!tt.tableType || tt.tableType === 'table'))
                .map((tt: any) => (tt && tt.label != null ? String(tt.label)
                  : (tt && tt.tableNumber != null ? String(tt.tableNumber) : null)))
                .filter(Boolean)
            : [];

          if (fpTables.length > 0) {
            console.log('✅ Floor Plan tables loaded:', fpTables.length);
            setAvailableTables(fpTables);
          } else if (tablesEnabled) {
            const totalTables = ts.totalTables ?? os.totalTables ?? 0;
            const tablePrefix = ts.tablePrefix ?? os.tablePrefix ?? 'T';
            const tables = [];
            for (let i = 1; i <= totalTables; i++) {
              tables.push(`${tablePrefix}${String(i).padStart(3, '0')}`);
            }
            console.log('✅ Table settings loaded (legacy generated):', { totalTables, tablePrefix });
            setAvailableTables(tables);
          } else {
            console.log('ℹ️ Table numbers not enabled for this restaurant');
            setAvailableTables([]);
          }
        }
      } catch (error) {
        console.error('Failed to load table settings:', error);
      }
    };

    loadTableSettings();

    // Check if table was pre-selected from QR code. Prefer THIS tab's scan
    // (sessionStorage) over the shared durable value so a stale tab can't change
    // which table this order submits to. See utils/tableSession.
    const preSelectedTable = getActiveTable();
    if (preSelectedTable) {
      setSelectedTable(preSelectedTable);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStore?.id]);

  // Partner coupon auto-detect: External QR (?table=...) → linked Coupon → auto-apply.
  // Runs once when restaurant + table become known.
  React.useEffect(() => {
    const rid = currentStore?.id;
    const tableName = selectedTable;
    if (!rid || !tableName) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${process.env.REACT_APP_API_URL}/api/restaurants/${rid}/external-qr-coupon?name=${encodeURIComponent(tableName)}`
        );
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        if (json?.data?.linked && json.data.coupon) {
          const c = json.data.coupon;
          setPartnerCoupon({
            qrName: tableName,
            code: c.code,
            name: c.name || null,
            type: c.type,
            value: Number(c.value)
          });
          setCouponCode(c.code);
        } else {
          setPartnerCoupon(null);
        }
      } catch { /* ignore — fall back to manual coupon flow */ }
    })();
    return () => { cancelled = true; };
  }, [currentStore?.id, selectedTable]);

  // Recompute partner-coupon discount whenever subtotal / orderType / customer changes
  React.useEffect(() => {
    if (!partnerCoupon || !currentStore?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await validateCouponAPI(
          partnerCoupon.code,
          parseInt(currentStore.id as string, 10),
          subtotal,
          orderType,
          currentCustomer?.id ? parseInt(currentCustomer.id as string, 10) : undefined
        );
        if (cancelled) return;
        if (result.valid && result.data) {
          setCouponDiscount(result.data.discountAmount);
          setCouponError('');
        } else {
          setCouponDiscount(0);
          setCouponError(result.error || 'Partner discount unavailable for this order');
        }
      } catch {
        if (!cancelled) setCouponDiscount(0);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partnerCoupon?.code, subtotal, orderType, currentCustomer?.id, currentStore?.id]);

  // Load delivery zones from operationSettings
  React.useEffect(() => {
    console.log('🔍 Delivery zone effect triggered');
    console.log('Order type:', orderType);
    console.log('operationSettings.deliveryPricing:', operationSettings.deliveryPricing);

    if (orderType === 'delivery') {
      if (operationSettings.deliveryPricing && operationSettings.deliveryPricing.zones && operationSettings.deliveryPricing.zones.length > 0) {
        const zones = operationSettings.deliveryPricing.zones;
        console.log('🚚 Loading delivery zones:', zones);
        setDeliveryZones(zones);
        // Don't set default zone - let customer choose
      } else {
        console.log('ℹ️ No delivery zones configured - delivery zone selection not required');
        setDeliveryZones([]);
      }
    }
  }, [orderType, operationSettings.deliveryPricing]);

  // Load member's saved address for delivery and sync phone from customer/guest
  React.useEffect(() => {
    if (orderType === 'delivery') {
      // For logged-in members
      if (currentCustomer) {
        console.log('📍 Loading member address:', currentCustomer);

        // Get default address or first address from addresses array
        const defaultAddress = currentCustomer.addresses?.find(addr => addr.isDefault) || currentCustomer.addresses?.[0];

        if (defaultAddress) {
          setDeliveryAddress(defaultAddress.address || '');
        }

        setDeliveryPhone(currentCustomer.phone || '');
        // Note: delivery_notes would be stored at order level, not customer level
      }
      // For guest orders
      else if (guestInfo && guestInfo.phone) {
        console.log('📍 Syncing guest phone for delivery:', guestInfo.phone);
        setDeliveryPhone(guestInfo.phone);
      }
    }
  }, [currentCustomer, guestInfo, orderType]);

  // Handle Quick Order + Delivery conflict
  React.useEffect(() => {
    // If Quick Order is enabled but order type is delivery, disable Quick Order
    if (orderType === 'delivery' && guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone) {
      console.log('⚠️ Quick Order not allowed for delivery - clearing guest info');
      setGuestInfo(null);
    }
  }, [orderType, guestInfo, setGuestInfo]);

  // Generate pickup time slots for pre-order pickup
  React.useEffect(() => {
    if (orderType !== 'pickup') return;

    const generateTimeSlots = () => {
      const slots: string[] = [];
      const now = new Date();

      // Get opening/closing times from operationSettings or use defaults
      const openingTime = operationSettings.openingTime || '09:00';
      const closingTime = operationSettings.closingTime || '22:00';

      const [openHour, openMin] = openingTime.split(':').map(Number);
      const [closeHour, closeMin] = closingTime.split(':').map(Number);

      // Start from the next 30-minute slot after now (at least 30 mins from now)
      let currentMinutes = now.getHours() * 60 + now.getMinutes();
      const nextSlot = Math.ceil((currentMinutes + 30) / 30) * 30;

      const openMinutes = openHour * 60 + openMin;
      const closeMinutes = closeHour * 60 + closeMin;

      // Start from either opening time or next available slot (whichever is later)
      let startMinutes = Math.max(openMinutes, nextSlot);
      startMinutes = Math.ceil(startMinutes / 30) * 30;

      // Get break times from currentStore (loaded from API)
      const breakTimes = currentStore?.breakTimes || [];

      for (let mins = startMinutes; mins < closeMinutes; mins += 30) {
        const hour = Math.floor(mins / 60);
        const min = mins % 60;
        const timeStr = `${hour.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`;

        // Check if this slot falls within any break time
        const isInBreak = breakTimes.some((bt: any) => {
          if (!bt.start || !bt.end) return false;
          const [btStartH, btStartM] = bt.start.split(':').map(Number);
          const [btEndH, btEndM] = bt.end.split(':').map(Number);
          const btStartMins = btStartH * 60 + btStartM;
          const btEndMins = btEndH * 60 + btEndM;
          return mins >= btStartMins && mins < btEndMins;
        });

        if (!isInBreak) {
          slots.push(timeStr);
        }
      }

      return slots;
    };

    // Prefer business-hours-constrained slots from the server (single source =
    // backend businessHours.getPickupSlots). Falls back to the legacy today-only
    // generator when the gate is OFF (enabled:false).
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(`/api/mobile/pickup-slots/${slug}`);
        const result = await resp.json();
        if (cancelled) return;
        if (result?.success && result.data?.enabled) {
          setPickupDays((result.data.slots || []).map((g: any) => ({ date: g.date, dow: g.dow, times: g.times })));
          setAvailablePickupSlots([]);
          // Store closed right now → hide "as soon as possible", force a scheduled time.
          const canAsap = !currentStore?.ordering?.enabled || !!currentStore?.ordering?.canOrder;
          if (!canAsap) setIsImmediatePickup(false);
          return;
        }
      } catch (e) {
        // fall through to legacy
      }
      if (cancelled) return;
      setPickupDays(null);
      const slots = generateTimeSlots();
      setAvailablePickupSlots(slots);
    })();
    return () => { cancelled = true; };
  }, [orderType, operationSettings, currentStore, slug]);

  // Helper function to save delivery address to member profile
  const saveDeliveryAddressToMember = async () => {
    if (!currentCustomer || orderType !== 'delivery' || !deliveryAddress.trim()) {
      return;
    }

    try {
      console.log('💾 Saving delivery address to member profile...');

      // Check if address already exists
      const existingAddresses = currentCustomer.addresses || [];
      const addressExists = existingAddresses.some(addr => addr.address === deliveryAddress);

      if (!addressExists) {
        // Create new address entry
        const newAddress = {
          id: `addr_${Date.now()}`,
          label: 'Delivery Address',
          address: deliveryAddress,
          isDefault: existingAddresses.length === 0 // Set as default if it's the first address
        };

        // Update customer with new address
        await updateCustomer(currentCustomer.id, {
          addresses: [...existingAddresses, newAddress]
        });

        console.log('✅ Delivery address saved to member profile');
      } else {
        console.log('ℹ️ Address already exists in member profile');
      }
    } catch (error) {
      console.error('❌ Failed to save delivery address:', error);
      // Don't block order completion if address save fails
    }
  };

  // Helper function to get option names - now options are already stored as names
  // 서버 재계산용 옵션 번호 — 일반 상품은 고른 옵션, 세트는 세트 자체 옵션(2026-10-09 S1)
  const orderOptionIds = (item: typeof cartItems[0]): number[] => {
    const ids = (item.selectedOptionsData && item.selectedOptionsData.length)
      ? item.selectedOptionsData.map(o => o.id)
      : (item.setOptionIds || []);
    return ids.map(id => Number(id)).filter(Boolean);
  };

  const getOptionNames = (item: typeof cartItems[0]): string[] => {
    // selectedOptions now contains option names directly
    return item.selectedOptions || [];
  };

  // 키오스크 카드 결제 — 계산대와 같은 단말기 흐름(utils/terminalSale), 기록은 서버가 승인 거래에서 금액·수단을 읽는다.
  const runKioskCardPayment = async (orderId: number, orderNumber: string | null, amount: number) => {
    kioskStopRef.current = false;
    setKioskPay({ orderId, orderNumber, amount, phase: 'starting', issue: null });
    setPaymentInFlight(true);
    const out = await runTerminalSale({
      restaurantId: Number(currentStore?.id), orderId, amount, cashierName: 'Kiosk',
      onPhase: (p) => setKioskPay(k => (k ? { ...k, phase: p } : k)),
      shouldStop: () => kioskStopRef.current,
    });
    if (out.kind === 'approved') {
      setKioskPay(k => (k ? { ...k, phase: 'recording' } : k));
      let recorded = false;
      for (let i = 0; i < 3 && !recorded; i++) {
        try {
          const r = await fetch(`/api/orders/${orderId}/payments`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ terminal_transaction_id: out.txn.id }),
          });
          recorded = r.ok;
        } catch { /* 네트워크 — 다시 */ }
        if (!recorded) await new Promise(res => setTimeout(res, 1500));
      }
      setPaymentInFlight(false);
      if (recorded) {
        setKioskPay(null);
        await kioskFinishRef.current?.();
        return;
      }
      // 승인은 됐는데 기록 실패 — 다시 긁으면 안 된다. 직원이 같은 주문에 카드를 고르면 재청구 없이 기록된다.
      setKioskPay(k => (k ? { ...k, phase: null, issue: { kind: 'paidNotRecorded' } } : k));
      return;
    }
    setPaymentInFlight(false);
    const issue: KioskCardIssue = out.kind === 'declined' || out.kind === 'error'
      ? (out.message === 'reason:alreadyApproved' ? { kind: 'paidNotRecorded' } : { kind: 'retryable', message: out.message })
      : { kind: 'askStaff', message: out.message };
    setKioskPay(k => (k ? { ...k, phase: null, issue } : k));
  };

  // 카운터에서 결제 — 주문은 결제 전(outstanding)으로 남는다. 직원이 FloorPlan·LiveOrders 에서 받는다.
  const kioskPayAtCounter = async () => {
    setKioskPay(null);
    setPaymentInFlight(false);
    await kioskFinishRef.current?.();
  };

  const handlePayment = async () => {
    console.log('🔵🔵🔵 PAY BUTTON CLICKED! 🔵🔵🔵');
    console.log('Payment method selected:', paymentMethod);
    console.log('Cart items count:', cartItems.length);
    console.log('Active customer tab:', activeCustomerTab);

    setError('');

    // Check if payment method is selected
    if (!paymentMethod) {
      setError('Please select a payment method');
      return;
    }

    // 2026-07-24: 매장이 취급 이월렛을 2개 이상 지정하고 "필수"로 설정한 경우에만 종류를 요구한다.
    // 1개 지정 매장은 자동 태깅되어 여기 걸리지 않고, 미지정 매장은 기존과 동일하게 묻지 않는다.
    if ((paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment')
        && mobileEwalletCfg.needsChoice && mobileEwalletCfg.requireType && !ewalletType) {
      setError(t('common:ewalletTypeQuestion', { defaultValue: 'Which e-wallet are you paying with?' }));
      return;
    }

    // 2026-06-01: never fall back to restaurant_id=1. If the store context isn't
    // resolved, a `currentStore?.id || 1` default attached the order to the wrong
    // restaurant (id 1) and it never showed in the real store's POS. Block submit
    // and ask the customer to reload instead of silently mis-routing the order.
    if (!currentStore?.id) {
      setError(t('common:storeNotLoaded', 'Store is still loading. Please wait a moment and try again.'));
      return;
    }
    const resolvedRestaurantId = currentStore.id;

    // Dine-in table requirement — the store mandates a table number. Button is
    // already disabled in this state, but double-check so a stale render can't slip through.
    if (tableRequired && isDineIn && !selectedTable) {
      setError(t('common:selectTableToContinue', 'Please select your table to continue.'));
      return;
    }

    // Tab switching already clears the other state, so just use what's available
    const useGuest = !currentCustomer;
    const orderCustomer = currentCustomer && needsName ? { ...currentCustomer, name: typedName.trim() } : currentCustomer || null;
    const orderGuestInfo = !currentCustomer ? guestInfo : null;

    // Customer info check — button is already disabled, but double-check
    if ((!orderCustomer && !orderGuestInfo) || (needsName && !typedName.trim())) {
      return;
    }

    setIsProcessing(true);
    // 카트-안정 멱등키 — 이 주문 시도 전체(재탭·새로고침·재시도)에서 같은 키를 써서 서버가
    // 한 주문으로 합치게 한다(중복주문 방지 핵심). 카트가 바뀌면 다른 키.
    const stableIdemKey = getStableIdempotencyKey(cartSignature(cartItems, orderType, total));

    try {
      // Validate cart
      console.log('🔵 Step 1: Validating cart...');
      const validationResponse = await api.validateCart(
        cartItems.map(item => ({
          id: item.menuItem.id,
          quantity: item.quantity,
          price: item.totalPrice / item.quantity,
          options: item.selectedOptions
        })),
        resolvedRestaurantId // ⛔ `|| '1'` 폴백 금지(위 게이트가 이미 미해결 상태를 차단) — 타 매장 메뉴로 검증되던 잔재
      );

      console.log('🔵 Step 2: Validation response:', validationResponse);

      if (!validationResponse.success || !validationResponse.data.isValid) {
        const errorMsg = 'Some items in your cart have changed. Please review your order.';
        console.error('❌ Validation failed:', errorMsg);
        setError(errorMsg);
        setIsProcessing(false);
        return;
      }

      console.log('🔵 Step 3: Preparing order...');
      console.log('Order type:', orderType);
      console.log('Payment method:', paymentMethod);

      // Process payment
      console.log('🔵 Step 4: Processing payment for method:', paymentMethod);

        // 등록된 키오스크의 카드 = 카드단말기. 주문은 카운터 결제와 같은 길로 만들고(승인 전 주방 X — 서버가 outstanding),
        //   만든 뒤 이 자리에서 단말기 결제를 돌린다(Fable 판정 2026-10-07 D5).
        const kioskCard = paymentMethod === 'card' && kioskDevice;
        if (paymentMethod === 'payAtCounter' || paymentMethod === 'counter' || kioskCard) {
          console.log('🔵 Processing counter payment...');

          // Validate delivery info for delivery orders
          if (orderType === 'delivery') {
            // Check if customer/guest info is provided
            if (!orderCustomer && (!orderGuestInfo || !orderGuestInfo.phone)) {
              setError('Please enter your contact information (Guest Order or Member)');
              setIsProcessing(false);
              return;
            }

            if (!deliveryAddress.trim()) {
              setError('Please enter your delivery address');
              setIsProcessing(false);
              return;
            }
            if (!deliveryPhone.trim()) {
              setError('Please enter your phone number in Customer Information');
              setIsProcessing(false);
              return;
            }
            // Only validate zone if zones are configured
            if (deliveryZones.length > 0 && !selectedZone) {
              setError('Please select a delivery zone');
              setIsProcessing(false);
              return;
            }
          }

          // Create order in DATABASE (without order_number - let backend generate it)
          try {
            // Get delivery zone name for delivery orders
            let deliveryZoneName = null;
            if (orderType === 'delivery' && selectedZone && deliveryZones.length > 0) {
              const zone = deliveryZones.find(z => z.id === selectedZone);
              deliveryZoneName = zone?.name || null;
            }

            const dbOrderData = {
              restaurant_id: resolvedRestaurantId,
              // order_number will be auto-generated by backend
              customer_name: orderCustomer ? orderCustomer.name : (orderGuestInfo ? orderGuestInfo.name || 'Guest' : 'Guest'),
              customer_phone: orderCustomer ? orderCustomer.phone : (orderGuestInfo ? orderGuestInfo.phone || null : null),
              table_number: selectedTable || null,
              subtotal: subtotal,
              total_amount: total,
              tax: tax,
              tax_rate: operationSettings.taxEnabled ? operationSettings.taxRate : 0,
              service_charge: serviceCharge,
              service_charge_rate: scApplies ? operationSettings.serviceChargeRate : 0,
              takeaway_charge: takeawayCharge,
              delivery_fee: deliveryFee,
              points_used: !useGuest && pointsToUse > 0 ? pointsToUse : null,
              point_discount: !useGuest && pointDiscount > 0 ? pointDiscount : null,
              coupon_code: couponCode && couponDiscount > 0 ? couponCode : null,
              coupon_discount: couponDiscount > 0 ? couponDiscount : null,
              // Store delivery info as JSON object
              delivery_info: orderType === 'delivery' ? {
                address: deliveryAddress,
                phone: deliveryPhone,
                notes: deliveryNotes,
                zoneName: deliveryZoneName,
                zoneId: selectedZone
              } : null,
              scheduled_pickup_time: orderType === 'pickup' && scheduledPickupTime ? scheduledPickupTime : null,
              customer_id: orderCustomer ? orderCustomer.id : null,
              status: 'outstanding',
              order_type: orderType === 'dine-in' ? 'dine_in' : orderType,
              source: 'mobile',  // Mobile order source (등록된 키오스크면 서버가 'kiosk' 로 바꾼다)
              payment_method: kioskCard ? 'card' : 'counter',
              // 키오스크 카드는 그 자리에서 낸 이 주문만의 계산서 — 같은 테이블의 미결제 계산서에 합치면 남의 금액까지 긁게 된다
              ...(kioskCard ? { skipAutoMerge: true } : {}),
              payment_status: 'pending',
              kitchen_ready: false,
              order_date: new Date(),
              notes: orderNote.trim() || null,  // #11 리마크 주문 메모 (전 주문유형)
              order_items: cartItems.map(item => {
                // Calculate unit price including options
                const unitPriceWithOptions = item.totalPrice / item.quantity;
                // Get option prices for storage
                const optionDetails = item.selectedOptionsData?.map(opt => ({
                  name: opt.name,
                  price: opt.price
                })) || [];
                return {
                  name: item.menuItem.code ? `${item.menuItem.code} ${item.menuItem.name}` : item.menuItem.name,
                  quantity: item.quantity,
                  price: unitPriceWithOptions,  // Unit price including options
                  basePrice: item.menuItem.price,  // Base menu price
                  // 서버 재계산용 번호(2026-10-09 S1) — 서버가 이 번호로 메뉴 가격을 찾는다(없으면 이름으로)
                  menu_item_id: Number(item.menuItem.id) || undefined,
                  option_ids: orderOptionIds(item),
                  optionPrice: unitPriceWithOptions - item.menuItem.price,  // Total option price per unit
                  options: getOptionNames(item),
                  optionDetails: optionDetails,  // Full option data with prices
                  special_instructions: item.specialInstructions || null,
                  is_set_menu: (item.menuItem as any).is_set_menu || false,
                  set_items: (item.menuItem as any).set_items || [],
                  set_components: (item as any).setComponents || []
                };
              })
            };

            console.log('💾 Saving order to DATABASE...');
            // #9 오프라인 큐 — 카트-안정 멱등키(재전송/더블탭/새로고침 중복생성 방지) + 네트워크 끊김/타임아웃 시 큐잉.
            dbOrderData.idempotency_key = stableIdemKey;
            let response: Response;
            try {
              response = await fetchWithTimeout('/api/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(dbOrderData)
              }, 20000);
            } catch (netErr) {
              // 키오스크 카드는 연결이 있어야 낼 수 있다 — 큐에 넣지 않는다(결제 없는 카드 주문이 나중에 생기지 않게)
              if (kioskCard) {
                setError(t('menu:kiosk.pay.noConnection') as string);
                setIsProcessing(false);
                return;
              }
              // 연결 끊김 — 주문을 잃지 않게 로컬 큐에 저장. 재연결 시 자동 전송(서버 멱등으로 중복 0).
              enqueueOrder('/api/orders', dbOrderData);
              setError(t('common:offlineQueued', { defaultValue: 'No connection — your order is saved and will be placed automatically once you are back online.' }) as string);
              setIsProcessing(false);
              return;
            }

            if (!response.ok) {
              throw new Error('Failed to save order to database');
            }

            const result = await response.json();
            const savedOrder = result.data;
            console.log('✅ Order saved to DB with ID:', savedOrder.id);

            // Get order number and pickup number from backend response
            const backendOrderNumber = savedOrder.order_number;
            const backendPickupNumber = backendOrderNumber ? backendOrderNumber.split('-')[1] : '001';

            const finishOrder = async () => {
            // Update customer stats if member
            if (orderCustomer) {
              updateCustomerOrderStats(orderCustomer.id, total);
            }

            // Save delivery address to member profile if delivery order
            if (orderCustomer) await saveDeliveryAddressToMember();

            // Save order ID (+ view key) to localStorage for customer order history
            rememberGuestOrder(savedOrder);

            // Set order as current and clear cart
            setCurrentOrder({
              id: savedOrder.id,
              pickupNumber: backendPickupNumber,
              items: cartItems,
              total: total,
              status: 'outstanding',
              createdAt: new Date(),
              estimatedPickupTime: new Date(Date.now() + 30 * 60000), // 30 minutes from now
              paymentStatus: 'pending'
            });
            clearStableIdempotencyKey(); // 주문 확정 → 다음 주문은 새 키
            clearCart();

            // Navigate to order tracking
            navigate(`/mobile/${slug}/order/${savedOrder.id}`);
            };

            if (kioskCard) {
              // 키오스크 카드 — 주문은 만들어졌다. 단말기 결제 뒤(또는 «카운터에서 결제» 선택 뒤) 위 마무리를 한다.
              kioskFinishRef.current = finishOrder;
              await runKioskCardPayment(savedOrder.id, backendOrderNumber || null, parseFloat(savedOrder.total_amount) || total);
              return;
            }
            await finishOrder();
          } catch (error) {
            console.error('❌ Failed to save order to DB:', error);
            setError('Failed to create order. Please try again.');
            setIsProcessing(false);
            return;
          }
        } else if (paymentMethod === 'bankTransfer' || paymentMethod === 'bank_transfer' || paymentMethod === 'bank' ||
                   paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment') {
          console.log('🔵 Processing QR / Bank Transfer payment - NOT saving order yet...');

          // Validate delivery info for delivery orders
          if (orderType === 'delivery') {
            console.log('🚚 Delivery validation check:', {
              orderCustomer: !!orderCustomer,
              orderGuestInfo,
              deliveryAddress,
              deliveryPhone,
              selectedZone
            });

            // Check if customer/guest info is provided
            if (!orderCustomer && (!orderGuestInfo || !orderGuestInfo.phone)) {
              console.log('❌ Validation failed: No customer/guest info');
              setError('Please enter your contact information (Guest Order or Member)');
              setIsProcessing(false);
              return;
            }

            if (!deliveryAddress.trim()) {
              console.log('❌ Validation failed: No delivery address');
              setError('Please enter your delivery address');
              setIsProcessing(false);
              return;
            }
            if (!deliveryPhone.trim()) {
              console.log('❌ Validation failed: No delivery phone');
              setError('Please enter your phone number in Customer Information');
              setIsProcessing(false);
              return;
            }
            // Only validate zone if zones are configured
            if (deliveryZones.length > 0 && !selectedZone) {
              console.log('❌ Validation failed: No delivery zone selected');
              setError('Please select a delivery zone');
              setIsProcessing(false);
              return;
            }
            console.log('✅ Delivery validation passed');
          }

          // Get delivery zone name for delivery orders
          let deliveryZoneName = null;
          if (orderType === 'delivery' && selectedZone && deliveryZones.length > 0) {
            const zone = deliveryZones.find(z => z.id === selectedZone);
            deliveryZoneName = zone?.name || null;
          }

          // Don't create order yet - just store data for the payment confirmation page
          // #9 오프라인 큐 — 멱등키를 미리 부여(QR/Bank 결제확인 페이지가 이 payload 를 그대로 전송 →
          // 재전송/더블탭 시 서버가 같은 key 로 중복생성 방지).
          const pendingOrderData = {
            idempotency_key: stableIdemKey,
            restaurant_id: resolvedRestaurantId,
            customer_name: orderCustomer ? orderCustomer.name : (orderGuestInfo ? orderGuestInfo.name || 'Guest' : 'Guest'),
            customer_phone: orderCustomer ? orderCustomer.phone : (orderGuestInfo ? orderGuestInfo.phone || null : null),
            table_number: selectedTable || null,
            subtotal: subtotal,
            total_amount: total,
            tax: tax,
            tax_rate: operationSettings.taxEnabled ? operationSettings.taxRate : 0,
            service_charge: serviceCharge,
            service_charge_rate: scApplies ? operationSettings.serviceChargeRate : 0,
            takeaway_charge: takeawayCharge,
            delivery_fee: deliveryFee,
            points_used: !useGuest && pointsToUse > 0 ? pointsToUse : null,
            point_discount: !useGuest && pointDiscount > 0 ? pointDiscount : null,
            coupon_code: couponCode && couponDiscount > 0 ? couponCode : null,
            coupon_discount: couponDiscount > 0 ? couponDiscount : null,
            // Store delivery info as JSON object
            delivery_info: orderType === 'delivery' ? {
              address: deliveryAddress,
              phone: deliveryPhone,
              notes: deliveryNotes,
              zoneName: deliveryZoneName,
              zoneId: selectedZone
            } : null,
            scheduled_pickup_time: orderType === 'pickup' && scheduledPickupTime ? scheduledPickupTime : null,
            customer_id: orderCustomer ? orderCustomer.id : null,
            status: 'outstanding',
            order_type: orderType === 'dine-in' ? 'dine_in' : orderType,
            source: 'mobile',
            payment_method: (paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment') ? 'ewallet' : 'bankTransfer',
            // 이월렛 서브타입 — 매장이 취급 이월렛을 지정했을 때만 채운다(미지정이면 null = 기존 동작).
            // 이 payload 는 QR/계좌이체 확인 페이지로 그대로 넘어가므로 그 경로에도 함께 반영된다.
            ewallet_type: (paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment')
              ? (ewalletType || null) : null,
            payment_status: 'pending',
            kitchen_ready: false,
            order_date: new Date(),
            order_items: cartItems.map(item => {
              const unitPriceWithOptions = item.totalPrice / item.quantity;
              const optionDetails = item.selectedOptionsData?.map(opt => ({
                name: opt.name,
                price: opt.price
              })) || [];
              return {
                name: item.menuItem.code ? `${item.menuItem.code} ${item.menuItem.name}` : item.menuItem.name,
                quantity: item.quantity,
                price: unitPriceWithOptions,
                basePrice: item.menuItem.price,
                menu_item_id: Number(item.menuItem.id) || undefined,
                option_ids: orderOptionIds(item),
                optionPrice: unitPriceWithOptions - item.menuItem.price,
                options: getOptionNames(item),
                optionDetails: optionDetails,
                special_instructions: item.specialInstructions || null,
                is_set_menu: (item.menuItem as any).is_set_menu || false,
                set_items: (item.menuItem as any).set_items || [],
                set_components: (item as any).setComponents || []
              };
            })
          };

          // Store pending order data in sessionStorage (will be created after payment confirmation)
          sessionStorage.setItem('pendingOrderData', JSON.stringify(pendingOrderData));

          // Navigate to QR or Bank Transfer page
          const targetPath = (paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment')
            ? `/mobile/${slug}/payment/qr`
            : `/mobile/${slug}/payment/bank-transfer`;

          console.log('🔵 Navigating to:', targetPath);
          navigate(targetPath);
          setIsProcessing(false);
        } else if (paymentMethod === 'online') {
          console.log('🔵 Processing online payment (Stripe/PayPal)...');

          // Validate delivery info for delivery orders (online payment)
          if (orderType === 'delivery') {
            if (!orderCustomer && (!orderGuestInfo || !orderGuestInfo.phone)) {
              setError('Please enter your contact information (Guest Order or Member)');
              setIsProcessing(false);
              return;
            }
            if (!deliveryAddress.trim()) {
              setError('Please enter your delivery address');
              setIsProcessing(false);
              return;
            }
            if (!deliveryPhone.trim()) {
              setError('Please enter your phone number in Customer Information');
              setIsProcessing(false);
              return;
            }
            if (deliveryZones.length > 0 && !selectedZone) {
              setError('Please select a delivery zone');
              setIsProcessing(false);
              return;
            }
          }

          // Create order in DATABASE first (with pending payment status)
          try {
            let deliveryZoneName = null;
            if (orderType === 'delivery' && selectedZone && deliveryZones.length > 0) {
              const zone = deliveryZones.find(z => z.id === selectedZone);
              deliveryZoneName = zone?.name || null;
            }

            const dbOrderData = {
              restaurant_id: resolvedRestaurantId,
              customer_id: orderCustomer ? orderCustomer.id : null,
              customer_name: orderCustomer ? orderCustomer.name : (orderGuestInfo ? orderGuestInfo.name || 'Guest' : 'Guest'),
              customer_phone: orderCustomer ? orderCustomer.phone : (orderGuestInfo ? orderGuestInfo.phone || null : null),
              table_number: selectedTable || null,
              subtotal: subtotal,
              total_amount: total,
              tax: tax,
              tax_rate: operationSettings.taxEnabled ? operationSettings.taxRate : 0,
              service_charge: serviceCharge,
              service_charge_rate: scApplies ? operationSettings.serviceChargeRate : 0,
              takeaway_charge: takeawayCharge,
              delivery_fee: deliveryFee,
              points_used: !useGuest && pointsToUse > 0 ? pointsToUse : null,
              point_discount: !useGuest && pointDiscount > 0 ? pointDiscount : null,
              coupon_code: couponCode && couponDiscount > 0 ? couponCode : null,
              coupon_discount: couponDiscount > 0 ? couponDiscount : null,
              delivery_info: orderType === 'delivery' ? {
                address: deliveryAddress,
                phone: deliveryPhone,
                notes: deliveryNotes,
                zoneName: deliveryZoneName,
                zoneId: selectedZone
              } : null,
              scheduled_pickup_time: orderType === 'pickup' && scheduledPickupTime ? scheduledPickupTime : null,
              status: 'outstanding',
              order_type: orderType === 'dine-in' ? 'dine_in' : orderType,
              source: 'mobile',
              payment_method: 'online',
              payment_status: 'pending',
              kitchen_ready: false,
              order_date: new Date(),
              notes: orderNote.trim() || null,  // #11 리마크 주문 메모 (전 주문유형)
              order_items: cartItems.map(item => {
                const unitPriceWithOptions = item.totalPrice / item.quantity;
                const optionDetails = item.selectedOptionsData?.map(opt => ({
                  name: opt.name,
                  price: opt.price
                })) || [];
                return {
                  name: item.menuItem.code ? `${item.menuItem.code} ${item.menuItem.name}` : item.menuItem.name,
                  quantity: item.quantity,
                  price: unitPriceWithOptions,
                  basePrice: item.menuItem.price,
                  menu_item_id: Number(item.menuItem.id) || undefined,
                  option_ids: orderOptionIds(item),
                  optionPrice: unitPriceWithOptions - item.menuItem.price,
                  options: getOptionNames(item),
                  optionDetails: optionDetails,
                  special_instructions: item.specialInstructions || null,
                  is_set_menu: (item.menuItem as any).is_set_menu || false,
                  set_items: (item.menuItem as any).set_items || [],
                  set_components: (item as any).setComponents || []
                };
              })
            };

            console.log('💾 Creating order for online payment...');
            // #9 오프라인 큐 — 카트-안정 멱등키(재전송/더블탭/새로고침 중복생성 방지).
            dbOrderData.idempotency_key = stableIdemKey;
            const response = await fetchWithTimeout('/api/orders', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(dbOrderData)
            }, 20000);

            if (!response.ok) {
              throw new Error('Failed to create order');
            }

            const result = await response.json();
            const savedOrder = result.data;
            console.log('✅ Order created with ID:', savedOrder.id);

            const backendOrderNumber = savedOrder.order_number;
            const backendPickupNumber = backendOrderNumber ? backendOrderNumber.split('-')[1] : '001';

            // Update customer stats if member
            if (orderCustomer) {
              updateCustomerOrderStats(orderCustomer.id, total);
            }
            if (orderCustomer) await saveDeliveryAddressToMember();

            // Save order ID (+ view key) to localStorage
            rememberGuestOrder(savedOrder);

            // Determine provider from restaurant payment settings
            const onlineSettings = paymentMethods?.online;
            const provider = onlineSettings?.provider || 'stripe';

            // Store payment data in sessionStorage for OnlinePaymentPage
            sessionStorage.setItem('pendingOnlinePayment', JSON.stringify({
              orderId: savedOrder.id,
              total: total,
              provider: provider,
              currency: currency,
              pickupNumber: backendPickupNumber,
              items: cartItems
            }));

            console.log('✅ Navigating to online payment page...');
            navigate(`/mobile/${slug}/payment/online`);
          } catch (error) {
            console.error('❌ Failed to create order:', error);
            setError('Failed to create order. Please try again.');
            setIsProcessing(false);
            return;
          }
        } else {
          // Invalid payment method
          console.error('❌ Invalid payment method:', paymentMethod);
          setError('Invalid payment method selected.');
          setIsProcessing(false);
        }
    } catch (err: any) {
      const errorMsg = err?.message || 'Payment failed. Please try again.';
      console.error('❌❌❌ PAYMENT ERROR CAUGHT ❌❌❌');
      console.error('Error details:', err);
      console.error('Error message:', errorMsg);
      setError(errorMsg);
    } finally {
      console.log('🔵 Finally block executing...');
      console.log('Current processing state:', isProcessing);
      setIsProcessing(false);
      console.log('✅ Finally block complete');
    }
  };
  
  const formatCardNumber = (value: string) => {
    const v = value.replace(/\s+/g, '').replace(/[^0-9]/gi, '');
    const matches = v.match(/\d{4,16}/g);
    const match = (matches && matches[0]) || '';
    const parts = [];
    
    for (let i = 0, len = match.length; i < len; i += 4) {
      parts.push(match.substring(i, i + 4));
    }
    
    if (parts.length) {
      return parts.join(' ');
    } else {
      return value;
    }
  };
  
  const formatExpiryDate = (value: string) => {
    const v = value.replace(/\s+/g, '').replace(/[^0-9]/gi, '');
    if (v.length >= 2) {
      return v.slice(0, 2) + '/' + v.slice(2, 4);
    }
    return v;
  };
  
  const handleApplyCoupon = async () => {
    setCouponError('');

    if (!couponCode) {
      setCouponError('Please enter a coupon code');
      return;
    }

    if (!currentStore?.id) {
      setCouponError('Store not found');
      return;
    }

    try {
      const result = await validateCouponAPI(
        couponCode,
        parseInt(currentStore.id as string, 10),
        subtotal,
        orderType,
        currentCustomer?.id ? parseInt(currentCustomer.id as string, 10) : undefined
      );

      if (result.valid && result.data) {
        setCouponDiscount(result.data.discountAmount);
        setCouponError('');
      } else {
        setCouponError(result.error || 'Invalid coupon');
        setCouponDiscount(0);
      }
    } catch (error: any) {
      setCouponError(error.message || 'Failed to validate coupon');
      setCouponDiscount(0);
    }
  };
  
  // ── 결제 화면 조각 — 폰·세로 키오스크(한 칸)와 가로 키오스크 오른쪽 패널(2칸)이 **같은 조각**을 꽂는다.
  //    라벨·비활성 조건·안내 문장을 두 벌로 베끼면 두 화면이 다른 말을 한다(Fable 20261010 §3).
  const summaryRows = (
    <>
            <SummaryRow>
              <span>Subtotal</span>
              <span>{formatCurrency(subtotal, currency)}</span>
            </SummaryRow>
            {couponDiscount > 0 && (
              <SummaryRow>
                <span>Coupon Discount</span>
                <span style={{ color: '#059669' }}>-{formatCurrency(couponDiscount, currency)}</span>
              </SummaryRow>
            )}
            {pointDiscount > 0 && currentCustomer && (
              <SummaryRow>
                <span>Points Discount ({pointsToUse} pts)</span>
                <span style={{ color: '#059669' }}>-{formatCurrency(pointDiscount, currency)}</span>
              </SummaryRow>
            )}
            {takeawayCharge > 0 && (
              <SummaryRow>
                <span>Takeaway Charge</span>
                <span>{formatCurrency(takeawayCharge, currency)}</span>
              </SummaryRow>
            )}
            {deliveryFee > 0 && (
              <SummaryRow>
                <span>Delivery Fee</span>
                <span>{formatCurrency(deliveryFee, currency)}</span>
              </SummaryRow>
            )}
            {serviceCharge > 0 && (
              <SummaryRow>
                <span>Service Charge ({operationSettings.serviceChargeRate}%)</span>
                <span>{formatCurrency(serviceCharge, currency)}</span>
              </SummaryRow>
            )}
            {tax > 0 && (
              <SummaryRow>
                <span>Tax ({operationSettings.taxRate}%)</span>
                <span>{formatCurrency(tax, currency)}</span>
              </SummaryRow>
            )}
            <SummaryRow className="total">
              <span>Total</span>
              <span>{formatCurrency(total, currency)}</span>
            </SummaryRow>
    </>
  );

  const paymentMethodBody = (
    <>
            {availableMethods.length === 0 && paymentMethods && (
              <div style={{
                fontSize: '13px',
                color: '#92400E',
                marginBottom: '12px',
                padding: '12px 16px',
                background: '#FEF3C7',
                borderRadius: '8px',
                border: '1px solid #FCD34D',
                lineHeight: 1.5
              }}>
                {kioskUnregistered
                  ? t('menu:kiosk.pay.unregistered')
                  : `No payment method is configured for ${orderType ? orderType.replace('-', ' ') : 'this'} orders. Please contact the restaurant.`}
              </div>
            )}
            {/* 가로 키오스크(패널)에선 이 직원용 안내를 왼쪽 칸 맨 위로 — 패널 높이를 결제수단에 쓴다(2026-10-11) */}
            {kioskUnregistered && !splitView && availableMethods.length > 0 && (
              <InlineNote $tone="info" style={{ marginBottom: 10, textAlign: 'left', fontSize: 13, padding: '6px 10px' }}>{t('menu:kiosk.pay.unregistered')}</InlineNote>
            )}
            {/* 키오스크는 결제 버튼 위 안내가 같은 문장을 이미 보인다 — 두 번 보이지 않게 */}
            {!kiosk && availableMethods.length > 1 && !paymentMethod && (
              <div style={{
                fontSize: '13px',
                color: '#DC2626',
                marginBottom: '12px',
                padding: '8px 12px',
                background: '#FEE2E2',
                borderRadius: '8px'
              }}>
                Please select a payment method to continue
              </div>
            )}
            {/* 키오스크 패널엔 쓸 수 있는 수단만 보이므로 «현금 안 받음» 안내는 생략(낮은 화면에서 결제수단을 가렸다) */}
            {isCashless && !splitView && (
              <div role="note" style={{
                background: '#F0EFFF',
                border: '1px solid #DDD9FF',
                borderLeft: '4px solid #635BFF',
                borderRadius: '8px',
                padding: '12px 16px',
                marginBottom: '16px',
                color: '#4B45C6',
                fontSize: '14px',
                fontWeight: 600,
                lineHeight: 1.45,
                display: 'flex',
                flexDirection: 'column',
                gap: '2px'
              }}>
                {t('common:storeBadge.cashlessNoticeTitle', { defaultValue: 'Cashless store — cash not accepted' })}
                <span style={{ fontSize: '12px', fontWeight: 500, color: '#635BFF' }}>
                  {t('common:storeBadge.cashlessNoticeSub', { defaultValue: 'Please pay by card or e-wallet only.' })}
                </span>
              </div>
            )}
            <PaymentMethods $twoCol={kiosk && !splitView}>
              {availableMethods.map(method => {
                const hint =
                  method.key === 'card' || method.key === 'stripe'
                    ? 'Pay instantly with credit or debit card.'
                    : method.key === 'paypal'
                      ? 'Pay via PayPal account or card. You will be redirected to PayPal.'
                      : method.key === 'bankTransfer' || method.key === 'bank_transfer'
                        ? 'Transfer to the merchant\'s account. Confirmation may take up to a few hours.'
                        : method.key === 'qr' || method.key === 'qrPayment' || method.key === 'qr_payment'
                          ? 'Scan the QR code with your bank or e-wallet app.'
                          : method.key === 'counter' || method.key === 'cash'
                            ? 'Pay in cash at the counter when collecting your order.'
                            : '';
                return (
                  <PaymentMethod key={method.key} selected={paymentMethod === method.key}>
                    <RadioInput
                      type="radio"
                      name="payment"
                      checked={paymentMethod === method.key}
                      onChange={() => {
                        setPaymentMethod(method.key);
                        setError('');
                      }}
                    />
                    <MethodInfo>
                      <MethodName>{method.label}</MethodName>
                      {hint && !kiosk && <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2, lineHeight: 1.5 }}>{hint}</div>}
                    </MethodInfo>
                  </PaymentMethod>
                );
              })}
            </PaymentMethods>
          
            {/* 2026-07-24: 취급 이월렛이 2개 이상인 매장만 손님에게 종류를 묻는다.
                1개면 위 auto-tag 가 채우므로 이 블록은 뜨지 않는다(손님 입력 0). */}
            {(paymentMethod === 'ewallet' || paymentMethod === 'qr' || paymentMethod === 'qrPayment' || paymentMethod === 'qr_payment')
              && mobileEwalletCfg.needsChoice && (
              <div style={{ marginTop: 12, marginBottom: 4 }}>
                <div style={{ fontSize: 'var(--mo-opt-font, 14px)', fontWeight: 600, color: '#111827', marginBottom: 8 }}>
                  {t('common:ewalletTypeQuestion', { defaultValue: 'Which e-wallet are you paying with?' })}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {mobileEwalletCfg.accepted.map((k) => {
                    const on = ewalletType === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setEwalletType(on ? '' : k)}
                        style={{
                          padding: '12px 16px', borderRadius: 8, cursor: 'pointer',
                          fontSize: 'var(--mo-opt-font, 14px)', fontWeight: 600, minHeight: 'var(--mo-tap, 44px)',
                          border: on ? '1px solid #635BFF' : '1px solid #D1D5DB',
                          background: on ? '#635BFF' : '#FFFFFF',
                          color: on ? '#FFFFFF' : '#374151'
                        }}
                      >
                        {EWALLET_TYPE_LABELS[k] || k}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {paymentMethod === 'card' && kioskDevice && (
              <InlineNote $tone="info" style={{ marginTop: 12 }}>{t('menu:kiosk.pay.cardHint')}</InlineNote>
            )}
            {paymentMethod === 'card' && !kioskDevice && (
              <CardForm>
                <Input
                  type="text"
                  placeholder="Card Number"
                  value={cardNumber}
                  onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                  maxLength={19}
                />
                <Input
                  type="text"
                  placeholder="Cardholder Name"
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value)}
                />
                <CardRow>
                  <Input
                    type="text"
                    placeholder="MM/YY"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(formatExpiryDate(e.target.value))}
                    maxLength={5}
                  />
                  <Input
                    type="text"
                    placeholder="CVV"
                    value={cvv}
                    onChange={(e) => setCvv(e.target.value.replace(/\D/g, ''))}
                    maxLength={3}
                  />
                </CardRow>
              </CardForm>
            )}
    </>
  );

  React.useEffect(() => {
    if (!splitView || paymentMethod) return;
    const el = panelMethodsRef.current;
    if (!el) return;
    // 패널 안 스크롤 칸만 움직인다(화면 전체는 그대로)
    let sc: HTMLElement | null = el.parentElement;
    while (sc && getComputedStyle(sc).overflowY !== 'auto') sc = sc.parentElement;
    if (!sc) return;
    const over = el.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom;
    if (over > 0) sc.scrollTop += over + 4;
  }, [splitView, paymentMethod, availableMethods.length, cartItems.length]);

  // 결제 버튼이 왜 안 눌리는지(첫 미충족 항목)
  const payHintText = (() => {
    if (isProcessing) return '';
    if (cartItems.length === 0) return t('common:cartEmptyHint', 'Your cart is empty.');
    if (tableRequired && isDineIn && !selectedTable) return t('common:selectTableToContinue', 'Please select your table to continue.');
    if (!currentCustomer && !guestInfo) return t('common:enterContactToContinue', 'Please enter your name and phone to continue.');
    if (needsName && !typedName.trim()) return t('common:enterNameToContinue', 'Please enter your name to continue.');
    if (!paymentMethod) return t('common:selectPaymentToContinue', 'Please select a payment method to continue.');
    return '';
  })();
  const payDisabled = isProcessing || cartItems.length === 0 || !paymentMethod || (!currentCustomer && !guestInfo) || (needsName && !typedName.trim()) || (tableRequired && isDineIn && !selectedTable);
  const payButtonContent = isProcessing ? (
    <>
      <LoadingSpinner />
      Processing...
    </>
  ) : (() => {
    // 결제수단별 버튼 라벨 — 카운터결제인데 "Pay"라 결제하는 줄 알던 혼란 해결.
    // 카운터/현금: 결제 안 하고 주문만 생성 → "Place Order"(금액 표기 X).
    const m = (paymentMethod || '').toLowerCase();
    if (m === 'counter' || m === 'cash' || m === 'payatcounter') return 'Place Order';
    if (m === 'qr' || m === 'qrpayment' || m === 'qr_payment' || m === 'ewallet') return 'Scan to Pay';
    if (m === 'banktransfer' || m === 'bank_transfer' || m === 'bank') return 'Continue to Bank Transfer';
    if (m === 'paypal') return `Pay with PayPal ${formatCurrency(total, currency)}`;
    if (m === 'card' && kioskDevice) return `${t('menu:kiosk.pay.payByCard')} ${formatCurrency(total, currency)}`;
    // card / stripe / online / 기본
    return `Pay ${formatCurrency(total, currency)}`;
  })();

  return (
    <MobileLayout title="Payment" showBack onBack={() => navigate(splitView ? `/mobile/${slug}/menu` : `/mobile/${slug}/cart`)}>
      {/* 키오스크 넓은 화면: 결제 중에도 오른쪽 장바구니를 그대로 둔다(2026-10-07 Irene) — 여기서도 수량을 고칠 수 있고 합계가 같이 바뀐다 */}
      <KioskSplit $split={splitView}>
      <KioskMain>
      <Container $twoCol={splitView}>
        {/* 가로 키오스크(2칸)는 품목·합계를 오른쪽 패널 하나에만 둔다 — 한 화면에 합계 두 개 금지(Fable 20261010 D3) */}
        {!splitView && (
        <OrderSummary>
          <ItemsList>
            {cartItems.map((item, index) => (
              <ItemRow key={index}>
                <ItemInfo>
                  <ItemName>{item.menuItem.emoji} {item.menuItem.code ? `${item.menuItem.code} ` : ''}{item.menuItem.name}</ItemName>
                  <ItemQuantity>Qty: {item.quantity}</ItemQuantity>
                  {item.menuItem.is_set_menu && item.menuItem.set_items && item.menuItem.set_items.length > 0 && (
                    <ItemSetItems>
                      🍱 Includes: {item.menuItem.set_items.map((setItem: any) =>
                        `${setItem.name} x${setItem.quantity}`
                      ).join(', ')}
                    </ItemSetItems>
                  )}
                  {/* 2026-06-25 (Irene): 손님이 주문 시 고른 옵션을 결제화면에도 표시(이전엔 누락) */}
                  {(() => {
                    const raw = (Array.isArray((item as any).selectedOptions) && (item as any).selectedOptions.length)
                      ? (item as any).selectedOptions
                      : (Array.isArray((item as any).selectedOptionsData) ? (item as any).selectedOptionsData : []);
                    const names = raw.map((o: any) => typeof o === 'string' ? o : (o?.name || o?.optionName || '')).filter(Boolean);
                    return names.length > 0 ? <ItemSetItems>{names.join(', ')}</ItemSetItems> : null;
                  })()}
                  {(item as any).specialInstructions && String((item as any).specialInstructions).trim() && (
                    <ItemSetItems>* {(item as any).specialInstructions}</ItemSetItems>
                  )}
                </ItemInfo>
                <ItemPrice>{formatCurrency(item.totalPrice, currency)}</ItemPrice>
              </ItemRow>
            ))}
          </ItemsList>

          {summaryRows}
        </OrderSummary>
        )}
        
        {/* 가로 키오스크는 결제 실패 문구를 오른쪽 패널 결제 버튼 위에 둔다(Fable 20261010 gate §3-3) */}
        {error && !splitView && <ErrorMessage>{error}</ErrorMessage>}
        {kioskUnregistered && splitView && availableMethods.length > 0 && (
          <InlineNote className="span-all" $tone="info" style={{ marginBottom: 16, textAlign: 'left' }}>{t('menu:kiosk.pay.unregistered')}</InlineNote>
        )}
        
        {/* Customer Information - wait for settings to load to prevent flash */}
        {paymentMethods && (
        <Section>
          <SectionTitle>Customer Information{operationSettings.allowQuickOrder === false ? ' *' : ''}</SectionTitle>

          {/* Quick Order 체크박스 - hidden if disabled in settings, disabled for delivery */}
          {operationSettings.allowQuickOrder !== false && (
          <QuickOrderCheckbox style={{ opacity: orderType === 'delivery' ? 0.5 : 1 }}>
            <input
              type="checkbox"
              checked={!!(guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone)}
              disabled={orderType === 'delivery'}
              onChange={(e) => {
                if (e.target.checked) {
                  // Quick Order 체크 - 아무 정보 없이 바로 게스트로 등록
                  setGuestInfo({
                    name: 'Guest',
                    phone: ''
                  });
                  // Reset Guest/Member button selection
                  setActiveCustomerTab(null);
                  setShowGuestForm(false);
                  setShowMemberForm(false);
                  setShowRegisterForm(false);
                } else {
                  // 체크 해제 - guestInfo 초기화
                  setGuestInfo(null);
                  setActiveCustomerTab(null);
                }
              }}
            />
            <span>Quick Order (No customer info required){orderType === 'delivery' ? ' - Not available for delivery' : ''}</span>
          </QuickOrderCheckbox>
          )}

          <CustomerChoiceContainer>
            <CustomerChoiceButton
              selected={activeCustomerTab === 'guest'}
              onClick={() => {
                setActiveCustomerTab('guest');
                setShowGuestForm(true);
                setShowMemberForm(false);
                // Clear Quick Order if active
                if (guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone) {
                  setGuestInfo(null);
                }
                // Restore saved guest info to form fields
                const savedGuest = localStorage.getItem('mobile_guest');
                if (savedGuest) {
                  try {
                    const parsed = JSON.parse(savedGuest);
                    if (parsed.name && parsed.name !== 'Guest') setGuestName(parsed.name);
                    if (parsed.phone) setGuestPhone(parsed.phone);
                    if (parsed.email) setGuestEmail(parsed.email);
                  } catch {}
                }
                // Clear member state
                if (currentCustomer) logoutCustomer();
              }}
            >
              <ChoiceTitle>Guest Or Register</ChoiceTitle>
              <ChoiceSubtitle>Order as guest or sign up</ChoiceSubtitle>
            </CustomerChoiceButton>

            <CustomerChoiceButton
              selected={activeCustomerTab === 'member'}
              onClick={() => {
                setActiveCustomerTab('member');
                setShowMemberForm(!currentCustomer);
                setShowGuestForm(false);
                setShowRegisterForm(false);
                // Clear guest state from context but keep localStorage for later restore
                const savedMobileGuest = localStorage.getItem('mobile_guest');
                setGuestInfo(null);
                if (savedMobileGuest) localStorage.setItem('mobile_guest', savedMobileGuest);
                setGuestName('');
                setGuestPhone('');
                setGuestEmail('');
                setGuestFormError('');
              }}
            >
              <ChoiceTitle>Member</ChoiceTitle>
              <ChoiceSubtitle>Login</ChoiceSubtitle>
            </CustomerChoiceButton>
          </CustomerChoiceContainer>

          {/* Guest Form - Inline */}
          {showGuestForm && activeCustomerTab === 'guest' && (
            <div style={{ marginTop: '16px' }}>
              {/* Registration checkbox - 멤버십 활성 시에만 노출 */}
              {membershipSettings?.is_active && (
                <QuickOrderCheckbox>
                  <input
                    type="checkbox"
                    checked={showRegisterForm}
                    onChange={(e) => setShowRegisterForm(e.target.checked)}
                  />
                  <span>Register as a Member (Earn points & benefits)</span>
                </QuickOrderCheckbox>
              )}

              <FormGroup>
                <Label>Name *</Label>
                <Input
                  type="text"
                  placeholder="Enter your name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                />
              </FormGroup>
              <FormGroup>
                <Label>Phone Number *</Label>
                <PhoneInput
                  value={guestPhone}
                  onChange={setGuestPhone}
                  defaultCountryCode={currentStore?.country}
                  placeholder="Phone number"
                />
              </FormGroup>
              <FormGroup>
                <Label>Email {showRegisterForm ? '*' : '(Optional)'}</Label>
                <Input
                  type="email"
                  placeholder="your.email@example.com"
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                />
              </FormGroup>

              {/* Show password fields only if registering */}
              {showRegisterForm && (
                <>
                  <FormGroup>
                    <Label>Password *</Label>
                    <Input
                      type="password"
                      placeholder="Enter password"
                      value={registerPassword}
                      onChange={(e) => setRegisterPassword(e.target.value)}
                    />
                  </FormGroup>
                  <FormGroup>
                    <Label>Confirm Password *</Label>
                    <Input
                      type="password"
                      placeholder="Confirm password"
                      value={registerConfirmPassword}
                      onChange={(e) => setRegisterConfirmPassword(e.target.value)}
                    />
                  </FormGroup>
                </>
              )}

              {/* Register button — only shown when registering */}
              {guestFormError && (
                <div style={{ fontSize: '13px', color: '#DC2626', marginBottom: '8px' }}>
                  {guestFormError}
                </div>
              )}
              {showRegisterForm && (
                <button
                  onClick={async () => {
                    setGuestFormError('');
                    if (!guestName.trim() || !guestPhone.trim()) {
                      setGuestFormError('Please enter name and phone number.');
                      return;
                    }
                    if (!guestEmail.trim()) {
                      setGuestFormError('Email is required for member registration.');
                      return;
                    }
                    if (!registerPassword.trim()) {
                      setGuestFormError('Password is required for member registration.');
                      return;
                    }
                    if (registerPassword !== registerConfirmPassword) {
                      setGuestFormError('Passwords do not match.');
                      return;
                    }

                    try {
                      const customer = await registerCustomer({
                        name: guestName,
                        phone: guestPhone,
                        email: guestEmail,
                        password: registerPassword
                      } as any, currentStore?.id);
                      console.log('✅ Customer registered:', customer);
                      // Switch to member tab after successful registration
                      setActiveCustomerTab('member');
                      setShowGuestForm(false);
                      setShowRegisterForm(false);
                      setShowMemberForm(false);
                      setGuestName('');
                      setGuestPhone('');
                      setGuestEmail('');
                      setRegisterPassword('');
                      setRegisterConfirmPassword('');
                      setGuestFormError('');
                    } catch (error: any) {
                      console.error('Registration failed:', error);
                      setGuestFormError(error.message || 'Registration failed. Please try again.');
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '12px',
                    background: '#635BFF',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '14px',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  Register & Continue
                </button>
              )}

              {/* Guest info auto-saved indicator */}
              {!showRegisterForm && (guestName.trim() || guestPhone.trim()) && (
                <div style={{ fontSize: '12px', color: '#16A34A', textAlign: 'center', marginTop: '4px' }}>
                  ✓ Guest info saved
                </div>
              )}
            </div>
          )}

          {/* Member Form - Inline */}
          {showMemberForm && activeCustomerTab === 'member' && !currentCustomer && (
            <div style={{ marginTop: '16px' }}>
              {/* Phone / Email tab */}
              <div style={{
                display: 'flex', background: '#F1F4F8', borderRadius: '10px',
                padding: '4px', marginBottom: '16px'
              }}>
                <button type="button" onClick={() => { setMemberLoginType('phone'); setMemberLoginError(''); }} style={{
                  flex: 1, padding: '8px', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                  background: memberLoginType === 'phone' ? 'white' : 'transparent',
                  color: memberLoginType === 'phone' ? '#1F2937' : '#4B5563',
                  boxShadow: memberLoginType === 'phone' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}>Phone</button>
                <button type="button" onClick={() => { setMemberLoginType('email'); setMemberLoginError(''); }} style={{
                  flex: 1, padding: '8px', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                  background: memberLoginType === 'email' ? 'white' : 'transparent',
                  color: memberLoginType === 'email' ? '#1F2937' : '#4B5563',
                  boxShadow: memberLoginType === 'email' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}>Email</button>
              </div>

              {memberLoginType === 'phone' ? (
                <FormGroup>
                  <Label>Phone Number *</Label>
                  <PhoneInput
                    value={memberPhone}
                    onChange={setMemberPhone}
                    defaultCountryCode={currentStore?.country}
                    placeholder="Phone number"
                  />
                </FormGroup>
              ) : (
                <FormGroup>
                  <Label>Email Address *</Label>
                  <Input
                    type="email"
                    placeholder="Enter your email"
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                  />
                </FormGroup>
              )}
              <FormGroup>
                <Label>Password *</Label>
                <Input
                  type="password"
                  placeholder="Enter your password"
                  value={memberPassword}
                  onChange={(e) => setMemberPassword(e.target.value)}
                />
              </FormGroup>
              {memberLoginError && (
                <div style={{ fontSize: '13px', color: '#DC2626', marginBottom: '8px' }}>
                  {memberLoginError}
                </div>
              )}
              <button
                onClick={async () => {
                  setMemberLoginError('');
                  const identifier = memberLoginType === 'phone' ? memberPhone : memberEmail;
                  if (!identifier.trim()) {
                    setMemberLoginError(memberLoginType === 'phone'
                      ? 'Please enter your phone number.'
                      : 'Please enter your email.');
                    return;
                  }
                  if (!memberPassword.trim()) {
                    setMemberLoginError('Please enter your password.');
                    return;
                  }
                  try {
                    const customer = await loginCustomer(identifier, memberPassword, currentStore?.id);
                    if (customer) {
                      console.log('✅ Member logged in:', customer);
                      setActiveCustomerTab('member');
                      setShowMemberForm(false);
                      setMemberPassword('');
                      setMemberPhone('');
                      setMemberEmail('');
                      setMemberLoginError('');
                    } else {
                      setMemberLoginError('Login failed. Please check your credentials and try again.');
                    }
                  } catch (error) {
                    console.error('Login error:', error);
                    setMemberLoginError('Login failed. Please try again.');
                  }
                }}
                style={{
                  width: '100%',
                  padding: '12px',
                  background: '#635BFF',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  marginBottom: '12px'
                }}
              >
                Login as Member
              </button>
              <div style={{ fontSize: '13px', color: '#4B5563', textAlign: 'center', marginBottom: '8px' }}>
                <span
                  onClick={() => navigate(`/mobile/${slug}/forgot-password`)}
                  style={{ color: '#635BFF', cursor: 'pointer', textDecoration: 'underline' }}
                >
                  Forgot password?
                </span>
              </div>
              <div style={{ fontSize: '13px', color: '#4B5563', textAlign: 'center' }}>
                Not a member yet?{' '}
                <span
                  onClick={() => {
                    setShowMemberForm(false);
                    setShowGuestForm(true);
                    setShowRegisterForm(true);
                  }}
                  style={{ color: '#635BFF', cursor: 'pointer', textDecoration: 'underline' }}
                >
                  Sign up here
                </span>
              </div>
            </div>
          )}

          {/* Show logged-in member info */}
          {currentCustomer && (
            <CustomerInfoBox>
              <CustomerInfoContent>
                <CustomerInfoName>{currentCustomer.name}</CustomerInfoName>
                <CustomerInfoDetails>
                  {currentCustomer.phone}
                  {currentCustomer.email && ` • ${currentCustomer.email}`}
                </CustomerInfoDetails>
              </CustomerInfoContent>
              <ClearButton
                onClick={() => {
                  logoutCustomer();
                  setShowMemberForm(true);
                }}
                title="Clear customer info"
              >
                ×
              </ClearButton>
            </CustomerInfoBox>
          )}
          {needsName && (
            <FormGroup style={{ marginTop: '16px' }}>
              <Label htmlFor="order-name">Name *</Label>
              <Input
                id="order-name"
                type="text"
                maxLength={100}
                placeholder="Enter your name"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
              />
            </FormGroup>
          )}
        </Section>
        )}

        {/* Delivery Address Section - only show for delivery orders */}
        {orderType === 'delivery' && (
          <Section>
            <SectionTitle>Delivery Information *</SectionTitle>

            {/* Disable Quick Order for delivery */}
            {guestInfo && guestInfo.name === 'Guest' && !guestInfo.phone && (
              <InfoBox>
                ⚠️ Quick Order is not available for delivery. Please enter your contact information and address.
              </InfoBox>
            )}

            {/* Show minimum order warning if applicable */}
            {operationSettings.deliveryPricing?.minimumOrder > 0 && subtotal < operationSettings.deliveryPricing.minimumOrder && (
              <InfoBox>
                ℹ️ Minimum order for delivery: {formatCurrency(operationSettings.deliveryPricing.minimumOrder, currency)}
              </InfoBox>
            )}

            <FormGroup>
              <Label>Delivery Address *</Label>
              <TextArea
                placeholder="Enter your full delivery address..."
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
              />
            </FormGroup>

            <FormGroup>
              <Label>Delivery Notes (Optional)</Label>
              <TextArea
                placeholder="E.g., Gate code, landmark, special instructions..."
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
                style={{ minHeight: '60px' }}
              />
            </FormGroup>

            {deliveryZones.length > 0 && (
              <FormGroup>
                <Label>Select Delivery Zone *</Label>
                {deliveryZones.map(zone => (
                  <ZoneCard
                    key={zone.id}
                    selected={selectedZone === zone.id}
                    onClick={() => setSelectedZone(zone.id)}
                    type="button"
                  >
                    <ZoneName>{zone.name}</ZoneName>
                    <ZoneDetails>
                      <ZoneDescription>{zone.description}</ZoneDescription>
                      <ZoneFee>
                        {operationSettings.deliveryPricing?.freeAbove && subtotal >= operationSettings.deliveryPricing.freeAbove
                          ? 'FREE'
                          : formatCurrency(zone.fee, currency)}
                      </ZoneFee>
                    </ZoneDetails>
                  </ZoneCard>
                ))}
              </FormGroup>
            )}
          </Section>
        )}

        {/* Pre-order Pickup Time Section - only show for pickup orders */}
        {orderType === 'pickup' && (
          <Section>
            <SectionTitle>Pickup Time *</SectionTitle>

            {/* "As soon as possible" — only when the store is open right now (gate off or canOrder). */}
            {(!currentStore?.ordering?.enabled || currentStore?.ordering?.canOrder) && (
              <button
                type="button"
                onClick={() => {
                  setIsImmediatePickup(true);
                  setSelectedPickupTime(null);
                }}
                style={{
                  width: '100%',
                  padding: '16px',
                  marginBottom: '12px',
                  border: `1px solid ${isImmediatePickup ? '#635BFF' : '#C7CED6'}`,
                  borderRadius: '8px',
                  background: isImmediatePickup ? '#F0F4FF' : 'white',
                  color: isImmediatePickup ? '#635BFF' : '#0A2540',
                  fontSize: '15px',
                  fontWeight: '500',
                  cursor: 'pointer',
                  transition: 'all 0.15s'
                }}
              >
                Ready as soon as possible
              </button>
            )}

            <div style={{ fontSize: '14px', fontWeight: '600', color: '#0A2540', marginBottom: '12px', textAlign: 'center' }}>
              {pickupDays ? 'Choose a pickup time within opening hours' : 'Or schedule a pickup time'}
            </div>

            {(() => {
              const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
              const fmtRange = (timeStr: string) => {
                const [hour, min] = timeStr.split(':').map(Number);
                const startPeriod = hour >= 12 ? 'PM' : 'AM';
                const startHour12 = hour % 12 || 12;
                const endMinutes = hour * 60 + min + 30;
                const endHour = Math.floor(endMinutes / 60) % 24;
                const endMin = endMinutes % 60;
                const endPeriod = endHour >= 12 ? 'PM' : 'AM';
                const endHour12 = endHour % 12 || 12;
                const startTime = `${startHour12}:${min.toString().padStart(2, '0')}`;
                const endTime = `${endHour12}:${endMin.toString().padStart(2, '0')}`;
                return startPeriod === endPeriod
                  ? `${startTime} - ${endTime} ${endPeriod}`
                  : `${startTime} ${startPeriod} - ${endTime} ${endPeriod}`;
              };
              const slotButton = (value: string, timeStr: string) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => { setIsImmediatePickup(false); setSelectedPickupTime(value); }}
                  style={{
                    padding: '12px 8px',
                    border: `1px solid ${!isImmediatePickup && selectedPickupTime === value ? '#635BFF' : '#C7CED6'}`,
                    borderRadius: '8px',
                    background: !isImmediatePickup && selectedPickupTime === value ? '#F0F4FF' : 'white',
                    color: !isImmediatePickup && selectedPickupTime === value ? '#635BFF' : '#0A2540',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer',
                    transition: 'all 0.15s'
                  }}
                >
                  {fmtRange(timeStr)}
                </button>
              );

              // Business-hours mode: slots grouped by day; each value carries its date (YYYY-MM-DDTHH:MM).
              if (pickupDays) {
                if (pickupDays.length === 0) {
                  return (
                    <div style={{ textAlign: 'center', color: '#4B5563', padding: '20px' }}>
                      No available pickup times
                    </div>
                  );
                }
                const now = new Date();
                const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                return pickupDays.map(day => (
                  <div key={day.date} style={{ marginBottom: '16px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: '#4B5563', marginBottom: '8px' }}>
                      {day.date === todayStr ? 'Today' : `${WEEKDAYS[day.dow]} ${day.date.slice(5)}`}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                      {day.times.map(tm => slotButton(`${day.date}T${tm}`, tm))}
                    </div>
                  </div>
                ));
              }

              // Legacy mode: today-only flat grid.
              if (availablePickupSlots.length === 0) {
                return (
                  <div style={{ textAlign: 'center', color: '#4B5563', padding: '20px' }}>
                    No available pickup times for today
                  </div>
                );
              }
              return (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                  {availablePickupSlots.map(slot => slotButton(slot, slot))}
                </div>
              );
            })()}
          </Section>
        )}

        {/* 2026-06-26 (#11 리마크): 주문 메모 — 전 주문유형 공통. 품목별 메모와 별개. */}
        <Section>
          <SectionTitle>{t('payment.orderNote', 'Order Note (Optional)')}</SectionTitle>
          <TextArea
            placeholder={t('payment.orderNotePlaceholder', 'e.g. allergy info, no cutlery, birthday…') as string}
            value={orderNote}
            onChange={(e) => setOrderNote(e.target.value)}
            maxLength={500}
            style={{ minHeight: 'var(--mo-note-h, 60px)' }}
          />
        </Section>

        <Section>
          <SectionTitle>Coupon Code</SectionTitle>
          {partnerCoupon ? (
            /* Partner discount — auto-applied via External QR. Not removable. */
            <div style={{
              padding: '14px 16px',
              background: '#F0F0FF',
              border: '1px solid #C7D2FE',
              borderRadius: '8px'
            }}>
              <div style={{ fontWeight: 600, color: '#3730A3', fontSize: '14px', marginBottom: '4px' }}>
                {partnerCoupon.qrName} partner discount
              </div>
              <div style={{ fontSize: '13px', color: '#4338CA', lineHeight: 1.5 }}>
                {partnerCoupon.type === 'percentage'
                  ? `${partnerCoupon.value}% off`
                  : `${formatCurrency(partnerCoupon.value, currency)} off`}
                {' '}automatically applied
                {couponDiscount > 0 ? (
                  <> — saving {formatCurrency(couponDiscount, currency)}</>
                ) : couponError ? (
                  <> — {couponError}</>
                ) : null}
              </div>
              <div style={{ marginTop: '6px', fontSize: '12px', color: '#4B5563' }}>
                Manual coupon input disabled while partner discount is in effect.
              </div>
            </div>
          ) : couponDiscount > 0 ? (
            /* Show applied coupon with remove button */
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px 16px',
              background: '#F0FDF4',
              border: '1px solid #86EFAC',
              borderRadius: '8px'
            }}>
              <div>
                <div style={{ fontWeight: 600, color: '#166534', fontSize: '14px' }}>
                  {couponCode}
                </div>
                <div style={{ fontSize: '12px', color: '#15803D', marginTop: '2px' }}>
                  -{formatCurrency(couponDiscount, currency)} applied
                </div>
              </div>
              <button
                onClick={() => {
                  setCouponCode('');
                  setCouponDiscount(0);
                  setCouponError('');
                }}
                style={{
                  padding: '6px 12px',
                  background: 'white',
                  color: '#DC2626',
                  border: '1px solid #DC2626',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Remove
              </button>
            </div>
          ) : (
            /* Show input field when no coupon applied */
            <>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Input
                  type="text"
                  placeholder="Enter coupon code"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  style={{ flex: 1 }}
                />
                <button
                  onClick={handleApplyCoupon}
                  style={{
                    padding: '12px 20px',
                    background: '#635BFF',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: 'var(--mo-opt-font, 14px)',
                    fontWeight: '600',
                    cursor: 'pointer',
                    transition: 'all 0.15s'
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.background = '#5A51E6'}
                  onMouseLeave={(e) => e.currentTarget.style.background = '#635BFF'}
                >
                  Apply
                </button>
              </div>
              {couponError && (
                <div style={{ color: '#DC2626', fontSize: '12px', marginTop: '8px' }}>
                  {couponError}
                </div>
              )}
            </>
          )}
        </Section>

        {/* Points Section - Only show for logged in members with active membership */}
        {currentCustomer && membershipSettings?.is_active && (
          <Section>
            <SectionTitle>Use Points</SectionTitle>

            {/* Points Info */}
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px',
              background: '#F9FAFB',
              borderRadius: '8px',
              marginBottom: '12px'
            }}>
              <div>
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#1F2937' }}>
                  Available Points
                </div>
                <div style={{ fontSize: '12px', color: '#4B5563' }}>
                  {customerTier} Member
                </div>
              </div>
              <div style={{ fontSize: '20px', fontWeight: '700', color: '#635BFF' }}>
                {availablePoints.toLocaleString()} pts
              </div>
            </div>

            {/* Points usage toggle and slider */}
            {availablePoints >= (membershipSettings?.min_points_to_use || 100) ? (
              <>
                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '12px',
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={usePoints}
                    onChange={(e) => {
                      setUsePoints(e.target.checked);
                      if (!e.target.checked) {
                        setPointsToUse(0);
                      } else {
                        // Default to max points
                        setPointsToUse(maxPointsForOrder);
                      }
                    }}
                    style={{ width: '18px', height: '18px', accentColor: '#635BFF' }}
                  />
                  <span style={{ fontSize: '14px', fontWeight: '500', color: '#1F2937' }}>
                    Use points for this order
                  </span>
                </label>

                {usePoints && maxPointsForOrder > 0 && (
                  <div>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '13px',
                      color: '#4B5563',
                      marginBottom: '8px'
                    }}>
                      <span>{membershipSettings?.min_points_to_use || 100} pts</span>
                      <span>{maxPointsForOrder.toLocaleString()} pts (max)</span>
                    </div>
                    <input
                      type="range"
                      min={membershipSettings?.min_points_to_use || 100}
                      max={maxPointsForOrder}
                      value={pointsToUse}
                      onChange={(e) => setPointsToUse(Number(e.target.value))}
                      style={{
                        width: '100%',
                        height: '8px',
                        borderRadius: '4px',
                        background: '#C7CED6',
                        accentColor: '#635BFF'
                      }}
                    />
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginTop: '12px',
                      padding: '12px',
                      background: '#EFF6FF',
                      borderRadius: '8px'
                    }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '600', color: '#1F2937' }}>
                          Using: {pointsToUse.toLocaleString()} pts
                        </div>
                        <div style={{ fontSize: '12px', color: '#4B5563' }}>
                          ({membershipSettings?.points_to_currency || 100} pts = {formatCurrency(1, currency)})
                        </div>
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: '700', color: '#059669' }}>
                        -{formatCurrency(pointDiscount, currency)}
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{
                fontSize: '13px',
                color: '#4B5563',
                textAlign: 'center',
                padding: '12px'
              }}>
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
                  const earnedPoints = Math.floor((subtotal - couponDiscount) * parseFloat(membershipSettings.points_per_currency) * bonusRate);
                  const pointValue = earnedPoints / parseFloat(membershipSettings.points_to_currency);
                  return (
                    <>
                      You will earn approximately <strong>{earnedPoints.toLocaleString()}</strong> points
                      {' '}({formatCurrency(pointValue, currency)} value) from this order
                      {customerTier !== 'Bronze' && ` (${customerTier} ${bonusRate}x bonus)`}
                    </>
                  );
                })()}
              </div>
            )}
          </Section>
        )}

        {isDineIn && (availableTables.length > 0 || tableRequired) && (
          <TableSection>
            <SectionTitle>Table Number{tableRequired ? ' *' : ''}</SectionTitle>
            <TableSelect
              value={selectedTable}
              onChange={(e) => setSelectedTable(e.target.value)}
              style={tableRequired && !selectedTable ? { borderColor: '#DC2626' } : undefined}
            >
              {/* When a table is mandatory, no "Free Seating" — the customer must pick a real table. */}
              <option value="">{tableRequired ? t('common:selectYourTable', 'Select your table') : 'Free Seating'}</option>
              {availableTables.map(table => (
                <option key={table} value={table}>{table}</option>
              ))}
            </TableSelect>
            {tableRequired && !selectedTable && (
              <div style={{ fontSize: '13px', color: '#DC2626', marginTop: '6px' }}>
                {t('common:selectTableToContinue', 'Please select your table to continue.')}
              </div>
            )}
          </TableSection>
        )}
        
        {!splitView && (
        <Section>
          <SectionTitle>Payment Method *</SectionTitle>
          {paymentMethodBody}
        </Section>
        )}
      </Container>
      {/* 키오스크 한 칸(세로): 결제 안내 + 결제 버튼을 본문 안 sticky 바로 — 고정 바가 결제수단을 가리던 것(Fable D7·P4) */}
      {kiosk && !splitView && (
        <KioskActionBar>
          {payHintText && <InlineNote>{payHintText}</InlineNote>}
          <Button variant="primary" size="large" onClick={handlePayment} disabled={payDisabled} style={{ ...kioskBarButtonStyle, gap: 8 }}>
            {payButtonContent}
          </Button>
        </KioskActionBar>
      )}
      </KioskMain>
      {splitView && (
        <KioskCartAside
          readOnly={isProcessing || !!kioskPay}
          footer={(
            <>
              <PanelTotals>{summaryRows}</PanelTotals>
              <PanelMethods ref={panelMethodsRef}>
                <PanelTitle>Payment Method</PanelTitle>
                {paymentMethodBody}
              </PanelMethods>
            </>
          )}
          action={(
            <>
              {error && <ErrorMessage style={{ marginBottom: 0 }}>{error}</ErrorMessage>}
              {payHintText && <InlineNote style={{ padding: '8px 12px', fontSize: 15 }}>{payHintText}</InlineNote>}
              <Button
                variant="primary"
                size="large"
                onClick={handlePayment}
                disabled={payDisabled}
                style={{ width: '100%', minHeight: 64, borderRadius: 14, fontSize: 19, fontWeight: 700, gap: 8, flexShrink: 0 }}
              >
                {payButtonContent}
              </Button>
            </>
          )}
        />
      )}
      </KioskSplit>

      {/* 2026-06-25 (Irene): 결제버튼 비활성화 사유를 손님에게 안내(첫 미충족 항목). 가로 키오스크는 오른쪽 패널 안에 둔다. */}
      {!kiosk && payHintText && <PayHint>{payHintText}</PayHint>}

      {!kiosk && (
      <PayButton onClick={handlePayment} disabled={payDisabled}>
        {payButtonContent}
      </PayButton>
      )}
      
      <CustomerModal />
      {kioskPay && (
        <KioskCardPanel
          phase={kioskPay.phase}
          issue={kioskPay.issue}
          orderNumber={kioskPay.orderNumber}
          amountText={formatCurrency(kioskPay.amount, currency)}
          onRetry={() => runKioskCardPayment(kioskPay.orderId, kioskPay.orderNumber, kioskPay.amount)}
          onPayAtCounter={kioskPayAtCounter}
          onStopWaiting={() => { kioskStopRef.current = true; }}
        />
      )}
    </MobileLayout>
  );
};

export default PaymentPage;