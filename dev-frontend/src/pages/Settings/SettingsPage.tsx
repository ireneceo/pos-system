import React, { useState, useEffect, useRef, useCallback } from 'react';
import styled from 'styled-components';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { TabContainer, Tab, OrderControls } from '../../components/UI';
import { Modal as CommonModal } from '../../components/UI/Modal';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { useMenu } from '../../contexts/MenuContext';
import { useBrandTheme } from '../../contexts/BrandThemeContext';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import ImageUploadDropzone from '../../components/Common/ImageUploadDropzone';
import { CARD_TYPE_OPTIONS, EWALLET_TYPE_OPTIONS } from '../../constants';
import PhoneInput from '../../components/Common/PhoneInput';
import PageHeader from '../../components/Common/PageHeader';
import AutoSaveField, { AutoSaveHandle } from '../../components/Common/AutoSaveField';
import { findPrinterSetupGaps } from '../../utils/printerSetupGaps';
import { PrinterAutoSave, PrinterLockContext, PrinterScopeBar, SetupDeviceModal, OtherDeviceModal, usePrinterDeviceScope, buildPrinterDevice, deviceKindLabel, SetupDeviceTag } from './PrinterDeviceScope';
import DateField from '../../components/Common/DateField';
import ItemScheduleEditor from '../MenuManagement/ItemScheduleEditor';
import ScheduleChannelSelect from '../MenuManagement/ScheduleChannelSelect';
import { CategoryDiscountList, ItemDiscountList } from './MenuDiscountLists';
import { priceRuleError } from '../../utils/menuPricing';
import type { CategoryPriceRule } from '../../utils/menuPricing';
import ReservationSettingsTab from '../../components/Settings/ReservationSettingsTab';
import AutoPrintPreviewModal from '../../components/Settings/AutoPrintPreviewModal';
import ZonesAndGroupsCard from './components/ZonesAndGroupsCard';
import AddressFields from '../../components/Form/AddressFields';
import ConfirmModal from '../../components/ConfirmModal';
import { useTabParam } from '../../hooks/useTabParam';
import { getPrinterMode, setPrinterMode, connectQZTray, disconnectQZTray, isQZTrayConnected, getQZTrayPrinters, qzTrayTestPrint, getActiveWorkstationId, setActiveWorkstationId, runQZDiagnostic, printHTMLContent, printTableQR } from '../../utils/billPrint';
import { getCurrencySymbol } from '../../utils/currency';
import { getRestaurantTimezone } from '../../utils/timezone';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import PrintSelfDiagnosePanel from '../../components/Settings/PrintSelfDiagnosePanel';
import MallSalesIntegrationSettings from './MallSalesIntegrationSettings';
import CardTerminalSettings from './CardTerminalSettings';
import { AndroidPrinterSetupCard, AndroidPrintGuide, AndroidPrintReadiness, NativeSetupBridge } from './AndroidPrinterSetup';
import { DeviceLine, SetupConnPicker, SetupSteps, RecommendAppBox, IpadBox, TwoPrintersBlock, TextFold, GuideFold, saveDeviceOverride, useSetupConn } from './PrinterSetupGuide';
import { detectSetupDevice } from '../../utils/printDiagnostics';
import KioskDevicesCard from './KioskDevicesCard';
import { Button as UIButton } from '../../components/UI/Button';
import { methodOpenIn, splitKioskFromMobile, KIOSK_HIDDEN_METHODS } from '../../utils/paymentChannel';
import { isOfflineMainPos, setOfflineMainPos } from '../../utils/offlineMainPos';
import { openCustomerDisplay, isAutoOpenEnabled, setAutoOpenEnabled, resetCustomerDisplayPosition } from '../../utils/customerDisplay';
import OwnerApprovalRulesPanel from '../../components/PurchaseOrders/OwnerApprovalRulesPanel';
// 스타일 컴포넌트
const SettingsContainer = styled.div`
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background-color: #F9FAFB;
  min-height: 100vh;

  input::placeholder, textarea::placeholder, select::placeholder {
    color: #C7D2E0;
  }
`;


const SaveButton = styled.button`
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  border: none;
  background: #635BFF;
  color: white;

  &:hover {
    background: #5A51E6;
    transform: translateY(-1px);
  }

  &:disabled {
    background: #635BFF;
    color: white;
    cursor: not-allowed;
    opacity: 0.6;
    transform: none;
  }
`;

const Button = styled.button`
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  border: none;
  background: #635BFF;
  color: white;
  
  &:hover {
    background: #5A51E6;
  }
  
  &:disabled {
    background: #C7CED6;
    color: #8898AA;
    cursor: not-allowed;
  }
`;

const Content = styled.main`
  padding: 32px;

  @media (max-width: 768px) {
    padding: 20px 16px;
  }
`;

// TabContainer and Tab components now imported from ../../components/UI

const SettingsGrid = styled.div`
  display: grid;
  /* 2026-11-10 반응형 점검: 1fr 은 안쪽 내용 폭보다 줄지 않아 폰에서 카드가 화면(343px 칸)보다 넓어져 오른쪽이 잘렸다 */
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
  align-items: start;      /* 카드가 행 높이에 늘어나 내부에 빈 공간 생기는 것 방지(높이 제각각 정렬) */
  grid-auto-flow: row dense; /* 반폭 카드 사이 단일 셀 빈칸을 뒤 카드로 메움 */

  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

/* Mobile Order 탭 — 두 기둥 쌓기(2026-12-14). 칸마다 카드가 위에서부터 붙어 쌓여 옆 칸 높이 차이로 빈 구멍이 생기지 않는다. 폰에서는 한 줄. */
const MobileOrderColumns = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
  align-items: start;

  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const MobileOrderColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
`;

/* 시간 제한 일정 상자 — 넓은 화면에서 여러 개를 나란히(칸 최소 360px), 폰에서는 한 줄. 상자 아래 여백은 격자 간격이 맡음 */
const ScheduleEntryGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 12px;
  align-items: start;
  & > div { margin-bottom: 0 !important; }
  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const SettingsCard = styled.div`
  background: white;
  padding: 24px;
  border-radius: 8px;
  border: 1px solid #C7CED6;
  box-sizing: border-box;
`;

const CardTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
`;

const FormGroup = styled.div`
  margin-bottom: 20px;
  
  &:last-child {
    margin-bottom: 0;
  }
`;

const Label = styled.label`
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #4B5563;
  margin-bottom: 8px;
  text-transform: uppercase;
  letter-spacing: 0.3px;
`;

const Input = styled.input`
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  color: #0A2540;
  background: white;
  transition: all 0.15s;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &:hover {
    border-color: #C7D2FE;
  }

  &::placeholder {
    color: #C7D2E0;
  }

  &:disabled {
    background: #F4F6F9;
    color: #8898AA;
    cursor: not-allowed;
  }
`;

const Select = styled.select`
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  color: #0A2540;
  background: white;
  transition: all 0.15s;
  cursor: pointer;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &:hover {
    border-color: #C7D2FE;
  }
`;

const Toggle = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
`;

const ToggleLabel = styled.span`
  font-size: 14px;
  font-weight: 500;
  color: #0A2540;
`;

const ToggleSwitch = styled.label`
  position: relative;
  display: inline-block;
  width: 48px;
  height: 24px;
`;

const ToggleInput = styled.input`
  opacity: 0;
  width: 0;
  height: 0;
`;

const ToggleSlider = styled.span`
  position: absolute;
  cursor: pointer;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #C7CED6;
  transition: 0.3s;
  border-radius: 24px;

  &:before {
    position: absolute;
    content: "";
    height: 18px;
    width: 18px;
    left: 3px;
    bottom: 3px;
    background-color: white;
    transition: 0.3s;
    border-radius: 50%;
  }

  ${ToggleInput}:checked + & {
    background-color: #635BFF;
  }

  ${ToggleInput}:focus + & {
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  ${ToggleInput}:checked + &:before {
    transform: translateX(24px);
  }
`;

const Divider = styled.hr`
  border: none;
  border-top: 1px solid #F4F6F9;
  margin: 20px 0;
`;

const HelpText = styled.p`
  font-size: 12px;
  color: #8898AA;
  margin-top: 4px;
`;

// Unused styled component - kept for reference
// const TabContentWrapper = styled.div`
//   position: relative;
//   min-height: 500px;
// `;

const SaveButtonContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  margin-top: 32px;
  padding-top: 24px;
  border-top: 1px solid #C7CED6;
`;

const PaymentMethodCard = styled.div`
  background: #F4F6F9;
  padding: 20px;
  border-radius: 6px;
  margin-bottom: 16px;

  @media (max-width: 480px) {
    padding: 16px 12px;
  }
`;

const FeeInput = styled(Input)`
  width: 100px;
  display: inline-block;
  margin-right: 8px;

  @media (max-width: 480px) {
    width: 80px;
    margin-right: 4px;
  }
`;

const TablesGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 16px;
  margin-top: 20px;

  @media (max-width: 480px) {
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 12px;
  }
`;

const TableItem = styled.div`
  border: 1px solid #C7CED6;
  border-radius: 8px;
  padding: 16px;
  text-align: center;
  transition: all 0.15s;
  
  &:hover {
    border-color: #C7D2FE;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  }
`;

const TableNumber = styled.div`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 8px;
`;

const QRContainer = styled.div`
  margin: 12px 0;
  display: flex;
  justify-content: center;
`;

// 2026-12-16 단추 4개(복사·SVG·PNG·인쇄)가 180px 카드 밖으로 나가고 «인쇄» 가 세로로 꺾였음 —
// 줄바꿈 허용 + 단추 글자는 꺾지 않음.
const TableActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: center;
  margin-top: 8px;
`;

const ActionButton = styled.button`
  padding: 4px 10px;
  font-size: 12px;
  white-space: nowrap;
  border: 1px solid #C7CED6;
  background: white;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s;
  color: #4B5563;

  &:hover {
    border-color: #635BFF;
    color: #635BFF;
  }
`;

// 타입 정의
type TabType = 'store' | 'operations' | 'tablesQr' | 'payment' | 'printer' | 'kitchenStations' | 'mobileOrder' | 'reservation' | 'company' | 'brands' | 'billing' | 'managers' | 'membership' | 'salesReporting' | 'kiosk';

interface Table {
  id: string;
  number: number;
  qrCode: string;
  isActive: boolean;
}

interface StoreSettings {
  name: string;
  phone: string;          // Mobile phone (POS notifications only — never printed on bills)
  telephone: string;      // Store landline — printed on bills if provided
  email: string;
  address: string;
  address_line_2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  logo: string;
  delivery_address: string;  // empty = use store address
}

// 국가 목록 (ISO 코드 기준)
const COUNTRIES = [
  { code: 'MY', name: 'Malaysia', timezone: 'Asia/Kuala_Lumpur' },
  { code: 'SG', name: 'Singapore', timezone: 'Asia/Singapore' },
  { code: 'KR', name: 'South Korea', timezone: 'Asia/Seoul' },
  { code: 'JP', name: 'Japan', timezone: 'Asia/Tokyo' },
  { code: 'CN', name: 'China', timezone: 'Asia/Shanghai' },
  { code: 'TH', name: 'Thailand', timezone: 'Asia/Bangkok' },
  { code: 'VN', name: 'Vietnam', timezone: 'Asia/Ho_Chi_Minh' },
  { code: 'PH', name: 'Philippines', timezone: 'Asia/Manila' },
  { code: 'ID', name: 'Indonesia', timezone: 'Asia/Jakarta' },
  { code: 'IN', name: 'India', timezone: 'Asia/Kolkata' },
  { code: 'AU', name: 'Australia', timezone: 'Australia/Sydney' },
  { code: 'US', name: 'United States', timezone: 'America/New_York' },
  { code: 'GB', name: 'United Kingdom', timezone: 'Europe/London' },
  { code: 'AE', name: 'United Arab Emirates', timezone: 'Asia/Dubai' },
  { code: 'SA', name: 'Saudi Arabia', timezone: 'Asia/Riyadh' },
];

interface CompanySettings {
  name: string;
  businessRegistration: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  website: string;
  logo: string;
  taxId: string;
  industry: string;
}

interface Brand {
  id: string;
  name: string;
  description: string;
  logo: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  isActive: boolean;
  restaurantCount: number;
  restaurants: Array<{
    id: string;
    name: string;
    branchName: string;
    location: string;
  }>;
}

interface BrandSettings {
  brands: Brand[];
}

interface BreakTime {
  id: string;
  start: string;
  end: string;
}

// 요일별 운영시간 + 라스트오더 게이트 (operation_settings.businessHours).
// enabled:false → 시간 게이트 없음(레거시). 모바일 주문 차단은 backend businessHours 가 단일소스.
type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
interface DayHours {
  closed: boolean;
  open?: string;
  lastOrder?: string;
  close?: string;
}
interface BusinessHours {
  enabled: boolean;
  days: Partial<Record<DayKey, DayHours>>;
}

interface OperationSettings {
  openingTime: string;
  closingTime: string;
  timeZone: string;
  orderNumberReset: 'daily' | 'weekly' | 'monthly' | 'never';
  defaultPreparationTime: number;
  prepTimeTracking: boolean;
  defaultPreparationTimePerItem: number;
  prepUrgentThreshold: number;
  taxEnabled: boolean;
  taxRate: number;
  serviceChargeEnabled: boolean;
  serviceChargeRate: number;
  serviceChargeExcludeTakeaway: boolean;
  mobileOrderProcessing: {
    requirePaymentBeforeKitchen: boolean;
  };
  pagerSystem: {
    enabled: boolean;
    totalPagers: number;
  };
  takeawayPricing: {
    enabled: boolean;
    pricingType: 'per-item' | 'per-category' | 'per-item-individual';
    perItemCharge: number;
    defaultPerItemCharge: number;
    categoryCharges: {
      food: number;
      beverage: number;
      dessert: number;
      other: number;
    };
  };
  mobileOrderAlerts: {
    bannerEnabled: boolean;
    soundEnabled: boolean;
    soundType: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep';
  };
  orderSounds?: {
    newOrder?: { enabled: boolean; type: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep' };
    itemReady?: { enabled: boolean; type: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep' };
    liveOrders?: { enabled: boolean; type: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep' };
    floorPlan?: { enabled: boolean; type: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep' };
    floorPlanReady?: { enabled: boolean; type: 'bell' | 'beep' | 'triple' | 'urgent' | 'melody' | 'deep' };
  };
  deliveryPricing: {
    enabled: boolean;
    minimumOrder: number;
    freeAbove: number;
    zones: Array<{
      id: string;
      name: string;
      fee: number;
      description: string;
    }>;
  };
  loyaltyTiers: {
    enabled: boolean;
    bronze: {
      minOrders: number;
      minSpent: number;
    };
    silver: {
      minOrders: number;
      minSpent: number;
    };
    gold: {
      minOrders: number;
      minSpent: number;
    };
    vip: {
      minOrders: number;
      minSpent: number;
    };
  };
  orderTypes: {
    dineIn: boolean;
    takeaway: boolean;
    pickup: boolean;
    delivery: boolean;
  };
  // Informational settings shown to mobile customers when they select Pickup/Takeaway.
  // Independent of takeawayPricing (which controls per-item packaging fees, not used in UI yet).
  pickupSettings: {
    prepMinutes: number;
    locationNote: string;
    confirmationRequired: boolean;
  };
  takeawaySettings: {
    prepMinutes: number;
    packagingNote: string;
  };
  allowQuickOrder: boolean;
  crossSellEnabled?: boolean;
  breakTimes: BreakTime[];
  businessHours: BusinessHours;
}

// PaymentSettings interface removed - not used

interface Manager {
  id: string;
  name: string;
  email: string;
  role: string;
  company: string;
  phone: string;
  isPrimary: boolean;
}

interface MembershipSettings {
  is_active: boolean;
  points_per_currency: number;
  points_to_currency: number;
  min_points_to_use: number;
  max_points_per_order_percent: number;
  silver_threshold: number;
  gold_threshold: number;
  vip_threshold: number;
  bronze_bonus_rate: number;
  silver_bonus_rate: number;
  gold_bonus_rate: number;
  vip_bonus_rate: number;
  bronze_discount_percent: number;
  silver_discount_percent: number;
  gold_discount_percent: number;
  vip_discount_percent: number;
  points_expiry_days: number;
  welcome_points: number;
}

const defaultMembershipSettings: MembershipSettings = {
  is_active: true,
  points_per_currency: 1,
  points_to_currency: 100,
  min_points_to_use: 100,
  max_points_per_order_percent: 50,
  silver_threshold: 500,
  gold_threshold: 2000,
  vip_threshold: 5000,
  bronze_bonus_rate: 1.0,
  silver_bonus_rate: 1.2,
  gold_bonus_rate: 1.5,
  vip_bonus_rate: 2.0,
  bronze_discount_percent: 0,
  silver_discount_percent: 0,
  gold_discount_percent: 5,
  vip_discount_percent: 10,
  points_expiry_days: 0,
  welcome_points: 0
};

// ─────────────────────────────────────────────────────────────────────────
// Native desktop printer picker (2026-07-07, MIN Cafe live blocker).
// In the Windows desktop app (window.__NATIVE_PRINT) the OS printer list is
// available via listPrinters() with no QZ Tray / IP setup. This replaces the
// confusing "method select + IP-first input" with ONE dropdown per printer:
//   · This PC's default printer (automatic)   → method='qztray', address=''
//   · <each detected OS printer name>          → method='qztray', address=name
//   · Network printer (enter IP)…              → method='qztray', address=IP
// A picked printer NAME or LAN IP saves method='qztray' (dispatch routes an OS
// printer name or LAN socket). "OS default" (empty address) saves method='browser'
// instead — because the qztray dispatch guards `if(!address) return false` (bill
// 2024 / kitchen 2705 / station 3596), so empty+qztray would NOT print; browser
// routes to the OS default via printTicketHTML. Callers apply this rule as
// `method = address ? 'qztray' : 'browser'`. No dispatch change — a shop can point
// bill / kitchen1 / kitchen2 at three different USB printers on one PC.
// Defined at MODULE scope (not inside render) so it is a stable component type
// and does not remount/lose focus on every parent re-render.
const NATIVE_IP_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$/;

interface NativePrinterSelectProps {
  address: string;
  printers: string[];
  onChange: (address: string) => void; // caller sets method='qztray' + this address
  onTest: () => void;
  onAutoSave: () => void;              // = handleSave (persists printer_settings)
  t: (k: string, o?: any) => string;
  testLabel: string;
  size?: 'sm' | 'md';
  // Android has no OS print spooler, so "this device's default printer" would fall
  // back to the system print dialog (a PDF chooser) — unusable in a shop. On Android
  // a printer is always chosen by name (design §8-2).
  hideOsDefault?: boolean;
}

const NativePrinterSelect: React.FC<NativePrinterSelectProps> = ({ address, printers, onChange, onTest, onAutoSave, t, testLabel, size = 'md', hideOsDefault = false }) => {
  const addr = address || '';
  const isIp = !!addr && NATIVE_IP_RE.test(addr);
  const [netMode, setNetMode] = useState(isIp);
  // Keep network mode in sync if the saved address is/becomes an IP (e.g. the
  // DB value loads after first mount).
  useEffect(() => { if (isIp) setNetMode(true); }, [isIp]);

  const inList = !!addr && !isIp && printers.includes(addr);
  const savedButUndetected = !!addr && !isIp && !inList; // named printer offline / list not yet loaded

  let selValue: string;
  if (netMode) selValue = '__NETWORK__';
  else if (!addr) selValue = hideOsDefault ? '__NONE__' : '__DEFAULT__';
  else if (inList) selValue = addr;
  else selValue = '__SAVED__';

  const handleSelect = (v: string) => {
    if (v === '__NETWORK__') {
      setNetMode(true);
      if (!NATIVE_IP_RE.test(addr)) onChange(''); // clear a named printer so the IP field starts empty
    } else if (v === '__DEFAULT__' || v === '__NONE__') {
      setNetMode(false);
      onChange('');
    } else if (v === '__SAVED__') {
      setNetMode(false); // keep the current saved name unchanged
    } else {
      setNetMode(false);
      onChange(v);
    }
  };

  const sm = size === 'sm';
  const fs = sm ? '13px' : '14px';
  const pad = sm ? '7px 10px' : '8px 12px';

  return (
    <div>
      <PrinterAutoSave onSave={onAutoSave} type="select">
      <select
        value={selValue}
        onChange={(e) => handleSelect(e.target.value)}
        style={{ width: '100%', padding: pad, border: '1px solid #6B7280', borderRadius: '6px', fontSize: fs, background: '#fff' }}
      >
        {hideOsDefault
          ? <option value="__NONE__">{t('settings:printer.native.choosePrinter', { defaultValue: 'Select a printer…' })}</option>
          : <option value="__DEFAULT__">{t('settings:printer.native.osDefault', { defaultValue: 'This PC’s default printer (automatic)' })}</option>}
        {savedButUndetected && (
          <option value="__SAVED__">{addr} — {t('settings:printer.native.savedNotDetected', { defaultValue: 'saved (not detected now)' })}</option>
        )}
        {printers.map((p) => (<option key={p} value={p}>{p}</option>))}
        <option value="__NETWORK__">{t('settings:printer.native.networkIp', { defaultValue: 'Network printer (enter IP)…' })}</option>
      </select>
      </PrinterAutoSave>

      {netMode && (
        <div style={{ marginTop: '6px' }}>
          <PrinterAutoSave onSave={onAutoSave}>
          <input
            type="text"
            value={addr}
            onChange={(e) => onChange(e.target.value)}
            placeholder="192.168.1.101:9100"
            style={{ width: '100%', padding: pad, border: '1px solid #6B7280', borderRadius: '6px', fontSize: fs, fontFamily: 'monospace', boxSizing: 'border-box' }}
          />
          </PrinterAutoSave>
        </div>
      )}

      <button
        type="button"
        onClick={onTest}
        style={{ marginTop: '8px', padding: sm ? '6px 12px' : '7px 14px', fontSize: sm ? '12px' : '13px', border: '1px solid #6B7280', borderRadius: '6px', background: '#fff', color: '#1F2937', cursor: 'pointer', whiteSpace: 'nowrap' }}
      >{testLabel}</button>
    </div>
  );
};

// Android tablet: this device's printers (2026-07-13, design §8-2) — card + 5-step guide +
// auto-find + «ready to auto-print» check live in ./AndroidPrinterSetup (2026-11-02).

const SettingsPage: React.FC = () => {
  const { t } = useTranslation('settings');
  const { user } = useAuth();
  // 2026-06-25 (Irene): 프린터 설정은 레스토랑 관리자(또는 System Admin)만 변경 가능.
  // 백엔드(routes/store.js)도 동일하게 강제 — 비-RA 저장 시 printer_settings 통째 무시.
  const canEditPrinterSettings = user?.role === 'Restaurant Admin' || user?.role === 'System Admin';
  // 주방 스테이션(카테고리·메뉴 배정)도 같은 기준 — 서버 kitchen-stations POST/PUT/DELETE 와 같은 역할.
  const canEditStations = canEditPrinterSettings;
  const { updateSettings } = useStore();
  const { categories } = useMenu();
  const { setTheme, resetTheme, isDefaultTheme } = useBrandTheme();

  // Use custom hook for tab URL parameter management
  const defaultTab: TabType = (['Foodcourt General', 'Brand General', 'Foodcourt Manager', 'Brand Manager'].includes(user?.role || '') ? 'company' : 'store') as TabType;
  const [activeTab, handleTabChange] = useTabParam<TabType>(defaultTab);
  // 이 화면은 **매장 설정**이다. 매니저 역할(브랜드/푸드코트 총괄)은 자기 restaurantId 가 없어
  // ProtectedRoute(requireRestaurantMatch)가 진입을 막는다 → 매니저 전용 분기는 존재할 이유가 없다.
  // 2026-07-11 이전엔 여기에 하드코딩된 Company/Brands/Billing 탭(회사명·브랜드 목록·"다음 청구일
  // January 15, 2025")이 있었지만 **아무도 볼 수 없는 죽은 코드**였다. 실기능은 각 전용 페이지에 있다.

  const [hasChanges, setHasChanges] = useState(false);
  const [, setSaveStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  // Debounce timer for AddressFields onChange — avoids hammering /api on every keystroke.
  const addressSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveCallbackRef = useRef<(() => Promise<void>) | null>(null);

  const markChanged = () => {
    setHasChanges(true);
    setAutoSaveStatus('idle');
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      setAutoSaveStatus('saving');
      if (saveCallbackRef.current) saveCallbackRef.current();
    }, 2000);
  };

  // Operations tab AutoSave refs (toggles & list)
  const breakTimesRef = useRef<AutoSaveHandle>(null);
  const businessHoursRef = useRef<AutoSaveHandle>(null);
  const prepTrackingToggleRef = useRef<AutoSaveHandle>(null);
  const taxToggleRef = useRef<AutoSaveHandle>(null);
  const serviceChargeToggleRef = useRef<AutoSaveHandle>(null);
  const serviceChargeExcludeTakeawayRef = useRef<AutoSaveHandle>(null);
  const takeawayChargesToggleRef = useRef<AutoSaveHandle>(null);
  const pagerSystemToggleRef = useRef<AutoSaveHandle>(null);
  const enableTableNumbersToggleRef = useRef<AutoSaveHandle>(null);
  const tableNumberRequiredToggleRef = useRef<AutoSaveHandle>(null);
  const clearTableOnPaymentToggleRef = useRef<AutoSaveHandle>(null);

  // Mobile Order tab AutoSave refs (toggles & lists)
  const mobileOrderDineInRef = useRef<AutoSaveHandle>(null);
  const mobileOrderTakeawayRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPickupRef = useRef<AutoSaveHandle>(null);
  const mobileOrderDeliveryRef = useRef<AutoSaveHandle>(null);
  const requirePaymentBeforeKitchenRef = useRef<AutoSaveHandle>(null);
  const requirePinForDiscountRef = useRef<AutoSaveHandle>(null);  // #5 할인 PIN 승인 토글
  const requireVoidPinRef = useRef<AutoSaveHandle>(null);  // 삭제/취소 PIN 승인 토글 (손실방지)
  const requirePinForCashMgmtRef = useRef<AutoSaveHandle>(null);  // 2026-06-28 (3-1) 현금관리 PIN 승인 토글
  const cashDrawerAutoOpenRef = useRef<AutoSaveHandle>(null);  // 2026-07-08 서랍 자동열림 매장 → 수동 '서랍 열기' 버튼 숨김
  const cashFloatRef = useRef<AutoSaveHandle>(null);  // 개시 시재 모드 (이월/고정)
  const requireCancelReasonRef = useRef<AutoSaveHandle>(null);  // 취소/삭제 사유 off|optional|required
  const requirePoOwnerApprovalRef = useRef<AutoSaveHandle>(null);  // 발주 오너 승인 (오너 연결 시 기본 ON)
  // 오너가 연결된 매장이면 이 스위치는 오너만 바꾼다(2026-11-01 Irene «권고대로» · Fable §G-7-8 A안) — 서버도 같은 규칙으로 막는다
  const [poMasterLocked, setPoMasterLocked] = useState(false);
  useEffect(() => {
    const rid = user?.restaurantId;
    if (!rid) return;
    let alive = true;
    fetch(`/api/purchase-orders/approval-exemptions?restaurant_id=${rid}`, { headers: { Authorization: `Bearer ${getAuthToken()}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (alive && j?.success) setPoMasterLocked(!!j.has_owner && !j.can_edit); })
      .catch(() => { /* 못 읽으면 예전처럼 — 서버가 어차피 막는다 */ });
    return () => { alive = false; };
  }, [user?.restaurantId]);
  const mobileOrderQuickOrderRef = useRef<AutoSaveHandle>(null);
  const crossSellEnabledRef = useRef<AutoSaveHandle>(null);
  const mobileOrderShowFeaturedRef = useRef<AutoSaveHandle>(null);
  const mobileOrderShowPopularRef = useRef<AutoSaveHandle>(null);
  const mobileOrderCategorySchedulesRef = useRef<AutoSaveHandle>(null);
  const mobileOrderCategoryDiscountsRef = useRef<AutoSaveHandle>(null);
  const mobileOrderDeliveryEnabledRef = useRef<AutoSaveHandle>(null);
  const mobileOrderReservationRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPickupPrepRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPickupLocationRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPickupConfirmRef = useRef<AutoSaveHandle>(null);
  const mobileOrderTakeawayPrepRef = useRef<AutoSaveHandle>(null);
  const mobileOrderTakeawayPackagingRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPauseRef = useRef<AutoSaveHandle>(null);
  const kioskEnabledRef = useRef<AutoSaveHandle>(null);
  const kioskMenuModeRef = useRef<AutoSaveHandle>(null);
  const mobileOrderPauseMessageRef = useRef<AutoSaveHandle>(null);
  // Reservation 활성 토글은 reservation_settings.enabled 와 동일한 필드 (Reservation 탭과 sync).
  // mobileOrder Order Types 섹션에서 빠르게 on/off 할 수 있도록 노출.
  // 새로고침 시 false → true 깜빡임 방지를 위해 restaurant 별 localStorage 캐시에서 초기값 복원.
  const reservationCacheKey = `mobile_reservation_enabled_${user?.restaurantId || 'unknown'}`;
  const [reservationEnabled, setReservationEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem(reservationCacheKey) === 'true'; }
    catch { return false; }
  });

  // Payment / Printer / KitchenStations / Membership / Company tab AutoSave refs
  // Payment tab: dynamic refs for each payment method's toggles/fields
  const paymentRefsMap = useRef<Map<string, AutoSaveHandle>>(new Map());
  // Printer tab: printer mode radio refs (per option)
  const printerModeRefs = useRef<Map<string, AutoSaveHandle>>(new Map());
  const billPrinterToggleRef = useRef<AutoSaveHandle>(null);
  const billPrinterAutoPrintRef = useRef<AutoSaveHandle>(null);
  const kitchenPrinterAutoPrintRef = useRef<AutoSaveHandle>(null);
  const kitchenPrinterToggleRef = useRef<AutoSaveHandle>(null);
  const printPerItemToggleRef = useRef<AutoSaveHandle>(null);
  const receiptMembershipToggleRef = useRef<AutoSaveHandle>(null);
  const membershipActiveToggleRef = useRef<AutoSaveHandle>(null);
  const checkoutDisplayPhoneRef = useRef<AutoSaveHandle>(null);
  const qrPositionRef = useRef<AutoSaveHandle>(null);
  const qrModeRef = useRef<AutoSaveHandle>(null);
  const qrModeSessionRef = useRef<AutoSaveHandle>(null);
  const receiptLogoRef = useRef<AutoSaveHandle>(null);
  const customQrImageRef = useRef<AutoSaveHandle>(null);
  const ewalletQrRef = useRef<AutoSaveHandle>(null);
  const requireCardTypeRef = useRef<AutoSaveHandle>(null);
  const acceptedCardsRef = useRef<AutoSaveHandle>(null);
  const cardTerminalRef = useRef<AutoSaveHandle>(null);
  const requireEwalletTypeRef = useRef<AutoSaveHandle>(null);   // 취급 이월렛 칩 목록 저장용
  const requireEwalletToggleRef = useRef<AutoSaveHandle>(null); // 이월렛 필수 여부 토글
  const companyLogoRef = useRef<AutoSaveHandle>(null);
  const storeLogoRef = useRef<AutoSaveHandle>(null);
  const [deleteStationConfirm, setDeleteStationConfirm] = useState<{ isOpen: boolean; stationId: number | null; stationName: string }>({ isOpen: false, stationId: null, stationName: '' });

  // Payment settings state - start with null, will be loaded from DB
  const [paymentMethods, setPaymentMethods] = useState<any>(null);
  const [paymentOrder, setPaymentOrder] = useState<string[]>([]);

  // Printer settings state — each printer has its own `method` (browser/qztray/rawbt).
  // Legacy top-level `printerMode` is still used as a fallback when method is missing
  // (see Restaurant.printer_settings.get on the backend for the migration logic).
  type PrinterMethod = 'browser' | 'qztray' | 'rawbt';
  const [printerSettings, setPrinterSettings] = useState({
    billPrinter: {
      enabled: false,
      name: '',
      autoPrint: false,
      address: '',
      method: 'browser' as PrinterMethod
    },
    kitchenPrinter: {
      enabled: false,
      name: '',
      autoPrint: false,
      printPerItem: false,
      address: '',
      mirrorToBillPrinter: false,           // 키친 ticket 을 카운터(빌) 프린터에도 동시 인쇄
      printCancellationTicket: true,        // 주문 취소 시 키친에 "CANCELLED" ticket 자동 인쇄
      method: 'qztray' as PrinterMethod
    },
    kitchenStationPrinters: {} as Record<string, { name: string; autoPrint: boolean; address?: string; method?: PrinterMethod; copies?: number }>,
    workstations: [] as Array<{ id: string; name: string; billPrinter: { enabled: boolean; name: string; autoPrint: boolean; method: PrinterMethod; address: string } }>,
    // Consolidated Order Ticket — whole order on ONE ticket to a chosen printer
    // (e.g. kitchen main), printed ALONGSIDE per-station kitchen tickets. Fully
    // independent of the existing auto-print path (own poller + print-state).
    consolidatedOrderTicket: {
      enabled: false,
      method: 'qztray' as PrinterMethod,
      address: '',
      autoPrint: false
    },
    // Emergency Routing Mode — single flag, no backup/restore dance. When true,
    // runtime print routing redirects every kitchen ticket to the active bill
    // (counter) printer. Toggle OFF instantly restores original routing because
    // we never mutated the kitchen routing data itself.
    emergencyMode: false,
    emergencyEnabledAt: null as string | null,
    // 2026-07-09: Print Format — how tickets/receipts are rendered on the printer.
    // 'auto' (default) = system auto-detects per printer; 'graphic' = logo/design as
    // image; 'text' = plain text, logo replaced by store-name text (for text-only /
    // cheap USB printers that print blank with graphic mode). Store-level.
    printFormat: 'auto' as 'auto' | 'graphic' | 'text'
  });

  // Receipt customization state
  const [receiptSettings, setReceiptSettings] = useState({
    receiptLogo: '' as string,
    footerMessage: 'Thank you for dining with us!',
    showMembership: false,
    customQrImage: '' as string,
    customQrText: '' as string,
    customQrPosition: 'back' as 'front' | 'back',
    // 2026-05-26: F&B standard — counter copy + customer copy. Default 2 (most shops).
    copiesAfterPayment: 2 as number,
    // 2026-05-26: cash drawer pulse after every cash payment (kicks the drawer open).
    autoOpenDrawer: true as boolean
  });

  // Printer mode state (rawbt, browser, or qztray)
  // Initialize from localStorage to prevent flicker on page load
  const [printerMode, setPrinterModeState] = useState<'rawbt' | 'browser' | 'qztray'>(() => {
    const saved = localStorage.getItem('printerMode');
    if (saved === 'browser' || saved === 'rawbt' || saved === 'qztray') return saved;
    return 'rawbt';
  });
  const [printerSettingsLoading, setPrinterSettingsLoading] = useState(true);
  // 2026-06-26 (item 7): printer settings failed to load from the server (a
  // connection blip returned non-OK / threw). We must NOT render the default
  // all-off cards as if they were real (staff misread it as "printers gone") and
  // must keep save blocked so a blind AutoSave can't persist the empty defaults
  // over the live DB config. true = "couldn't load — connection issue, retry".
  const [printerSettingsError, setPrinterSettingsError] = useState(false);
  const [qzTrayStatus, setQzTrayStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  // 2026-05-27: 1-click self-test for the QZ Tray pipeline. Replaces the
  // manual "download cert → find folder → restart → cross fingers" flow with a
  // single button that probes every link in the chain and reports per-step status.
  const [qzDiagSteps, setQzDiagSteps] = useState<Array<{key: string; label: string; status: 'ok'|'failed'; detail?: string}>>([]);
  const [qzDiagSummary, setQzDiagSummary] = useState<any>(null);
  const [qzDiagRunning, setQzDiagRunning] = useState(false);
  const [qzDiagSending, setQzDiagSending] = useState(false);
  const [qzDiagTicket, setQzDiagTicket] = useState<string | null>(null);
  // 2026-11-08 (Fable design .claude/fable-design-20261108-printer-setup-guide.md D1): the
  // «Which method?» table + Browser/RawBT/QZ tabs are gone — the device decides the guide.
  // Device kind is detected (app bridges / UA / PWA); browsers can correct it ("Not right?").
  // Guide text only — never written to printer_settings.
  const [setupDev, setSetupDev] = useState(() => detectSetupDevice());
  const changeSetupDevice = useCallback((d: any) => { saveDeviceOverride(d); setSetupDev(detectSetupDevice()); }, []);
  const [setupConn, setSetupConn] = useSetupConn();
  const [emergencyEffectOpen, setEmergencyEffectOpen] = useState(false);
  // 오프라인 메인 POS 지정 — 기기(브라우저) 단위 localStorage(DB 아님). 오프라인 중 이 기기 1대만 주문 접수.
  const [offlineMainPosOn, setOfflineMainPosOnState] = useState<boolean>(() => isOfflineMainPos());
  const [autoPrintPreviewOpen, setAutoPrintPreviewOpen] = useState(false);
  const [showPrinterTroubleshoot, setShowPrinterTroubleshoot] = useState(false);
  const [qzTrayPrinters, setQzTrayPrinters] = useState<string[]>([]);
  // Native desktop app (Electron) prints directly — no QZ Tray to install. In the
  // app we hide the QZ install/connect steps and show a clean "direct printing" note.
  const isNativePrint = typeof window !== 'undefined' && !!(window as any).__NATIVE_PRINT;
  // Android tablet app only (design §8-2). Windows never injects this object, so the
  // Windows app and the browser render exactly as before.
  const nativeSetup: NativeSetupBridge | null =
    typeof window !== 'undefined' ? ((window as any).__NATIVE_PRINT_SETUP || null) : null;
  // Native desktop: auto-load the OS printer list on mount (listPrinters() via the
  // bridge — no QZ Tray, no "Find Printers" click). Populates the per-printer
  // dropdowns below so a shop just picks each USB printer by name.
  // `printerListNonce` lets the Android setup card force a reload after a printer is
  // registered/removed, so the new name shows up in the dropdowns immediately.
  const [printerListNonce, setPrinterListNonce] = useState(0);
  const reloadNativePrinters = useCallback(() => setPrinterListNonce((n) => n + 1), []);
  useEffect(() => {
    if (!isNativePrint) return;
    let cancelled = false;
    (async () => {
      try {
        const printers = await getQZTrayPrinters();
        if (cancelled || !Array.isArray(printers)) return;
        // Windows: only ever ADD to the list — the Electron listPrinters() can return
        // [] transiently (e.g. while the main window reloads after a crash), and
        // wiping the dropdown then would look like every printer vanished.
        // Android: an empty result is real (the last registered printer was removed),
        // so the dropdown must reflect it.
        if (printers.length || nativeSetup) setQzTrayPrinters(printers);
      } catch { /* non-fatal — dropdown still offers the network-IP option */ }
    })();
    return () => { cancelled = true; };
  }, [isNativePrint, printerListNonce, nativeSetup]);
  // 2026-11-08: the self-diagnose panel now sits in §4 «When printing fails» (bottom of the
  // printer tab). The failure banner deep-links here with ?diag=1 and the panel auto-runs —
  // scroll §4 into view once so the result isn't off-screen.
  const diagScrolledRef = useRef(false);
  useEffect(() => {
    if (diagScrolledRef.current || activeTab !== 'printer' || printerSettingsLoading) return;
    if (new URLSearchParams(window.location.search).get('diag') !== '1') return;
    diagScrolledRef.current = true;
    document.getElementById('printer-sec-emergency')?.scrollIntoView({ block: 'start' });
  }, [activeTab, printerSettingsLoading]);
  const [infoModal, setInfoModal] = useState<{ open: boolean; title: string; message: string }>({ open: false, title: '', message: '' });

  // Multi-POS: this device's bound workstation (localStorage-backed). Triggers UI re-render
  // when `setActiveWorkstationId()` fires the 'workstation-changed' event.
  const [activeWorkstationId, _setActiveWorkstationIdState] = useState<string | null>(() => getActiveWorkstationId());
  useEffect(() => {
    const handler = (e: Event) => _setActiveWorkstationIdState(((e as CustomEvent).detail?.id) || null);
    window.addEventListener('workstation-changed', handler);
    return () => window.removeEventListener('workstation-changed', handler);
  }, []);

  // «프린터 설정 기기» (2026-11-10 · Fable 설계 .claude/fable-design-20261110-printer-settings-device-scope.md · PrinterDeviceScope.tsx)
  // 매장 프린터 설정은 한 벌 — 바로 바꾸는 곳은 이 꼬리표의 기기 한 대. 꼬리표는 printerSettings 상태와 따로 둔다(저장 본문에 섞이지 않게).
  const [setupDeviceTag, setSetupDeviceTag] = useState<SetupDeviceTag | null>(null);
  const [printerScopeNotice, setPrinterScopeNotice] = useState<string | null>(null);
  const [scopeSetupOpen, setScopeSetupOpen] = useState(false);
  const [scopeOtherOpen, setScopeOtherOpen] = useState(false);
  const [scopeBusy, setScopeBusy] = useState(false);
  const printerScope = usePrinterDeviceScope({ canEdit: canEditPrinterSettings, tag: setupDeviceTag, loading: printerSettingsLoading, error: printerSettingsError });
  const printerEditable = printerScope.editable;

  // Kitchen Stations state — hybrid mode (v3.44+): category default + per-menu override
  const [kitchenStations, setKitchenStations] = useState<any[]>([]);
  const [itemMergeTimeLimit, setItemMergeTimeLimit] = useState<number>(0);
  const [itemMergeMaxCount, setItemMergeMaxCount] = useState<number>(0);
  const [kitchenStationsLoading, setKitchenStationsLoading] = useState(true);
  const [showStationModal, setShowStationModal] = useState(false);
  const [editingStation, setEditingStation] = useState<any>(null);
  const [stationForm, setStationForm] = useState({ name: '', category_ids: [] as number[], product_ids: [] as number[], alert_sound: 'bell' as string });
  const [allCategories, setAllCategories] = useState<any[]>([]);
  const [allProducts, setAllProducts] = useState<any[]>([]);
  const [stationSaving, setStationSaving] = useState(false);
  // 2026-11-10 (Irene «권고대로»): 서버가 스테이션 저장·삭제를 RA/SA 만 허용(routes/kitchen-stations.js requireRole).
  // 예전엔 응답을 안 보고 창을 닫아 직원 계정(안드로이드 앱)에서 «저장됐는데 안 바뀜» 으로 보였다 → 실패를 보여 준다.
  const [stationError, setStationError] = useState<string | null>(null);
  // Takeaway per-item-individual: combobox + highlight last-added row
  const [showTakeawayAddModal, setShowTakeawayAddModal] = useState(false);
  const [takeawayAddSearch, setTakeawayAddSearch] = useState('');
  const [takeawayJustAddedId, setTakeawayJustAddedId] = useState<number | null>(null);
  const takeawayInputRef = useRef<HTMLInputElement | null>(null);
  // Item Time Restrictions (per-item mobile availability) — mirrors the takeaway override UX.
  const [showItemSchedAdd, setShowItemSchedAdd] = useState(false);
  const [itemSchedAddSearch, setItemSchedAddSearch] = useState('');
  const [itemSchedJustAddedId, setItemSchedJustAddedId] = useState<number | null>(null);
  const itemSchedInputRef = useRef<HTMLInputElement | null>(null);

  // Load settings from localStorage or use defaults
  const loadSettings = () => {
    // 기본값 정의
    const defaultSettings = {
      store: {
        name: 'FOODCOURT CENTRAL',
        phone: '+60 3-1234-5678',
        telephone: '',
        email: 'contact@foodcourt.com',
        address: '123 Main Street, City Center',
        address_line_2: '',
        city: 'Kuala Lumpur',
        state: 'Wilayah Persekutuan',
        postalCode: '50000',
        country: 'MY',
        logo: '',
        delivery_address: ''
      },
      operations: {
        openingTime: '09:00',
        closingTime: '22:00',
        timeZone: 'Asia/Kuala_Lumpur',
        orderNumberReset: 'daily',
        defaultPreparationTime: 15,
        prepTimeTracking: false,
        defaultPreparationTimePerItem: 10,
        prepUrgentThreshold: 80,
        taxEnabled: true,
        taxRate: 6,
        serviceChargeEnabled: false,
        serviceChargeRate: 10,
        serviceChargeExcludeTakeaway: true,
        mobileOrderProcessing: {
          // default OFF — 신규 매장 + 미설정 운영 매장은 기존 동작 그대로 (자동 키친 진입). ON 시 결제 후 키친.
          requirePaymentBeforeKitchen: false
        },
        currency: 'MYR',
        cashRounding: 0.05,
        roundingApplyTo: 'cash_only',
        pagerSystem: {
          enabled: false,
          totalPagers: 50
        },
        takeawayPricing: {
          enabled: false,
          pricingType: 'per-item',
          perItemCharge: 0.50,
          defaultPerItemCharge: 0.50,
          categoryCharges: {
            food: 1.00,
            beverage: 0.50,
            dessert: 0.50,
            other: 0.50
          }
        },
        mobileOrderAlerts: {
          bannerEnabled: true,
          soundEnabled: true,
          soundType: 'bell'
        },
        orderSounds: {
          newOrder: { enabled: true, type: 'bell' },
          itemReady: { enabled: true, type: 'triple' }
        },
        deliveryPricing: {
          enabled: false,
          minimumOrder: 0,
          freeAbove: 999999,
          zones: []
        },
        loyaltyTiers: {
          enabled: true,
          bronze: {
            minOrders: 0,
            minSpent: 0
          },
          silver: {
            minOrders: 5,
            minSpent: 500
          },
          gold: {
            minOrders: 15,
            minSpent: 1500
          },
          vip: {
            minOrders: 30,
            minSpent: 3000
          }
        },
        orderTypes: {
          dineIn: true,
          takeaway: true,
          pickup: false,
          delivery: false
        },
        pickupSettings: {
          prepMinutes: 30,
          locationNote: '',
          confirmationRequired: true
        },
        takeawaySettings: {
          prepMinutes: 15,
          packagingNote: ''
        },
        allowQuickOrder: true,
        crossSellEnabled: false,
        breakTimes: [],
        businessHours: { enabled: false, days: {} }
      }
    };

    // localStorage에서 저장된 설정 로드 후 기본값과 안전하게 머지
    const savedSettings = localStorage.getItem('storeSettings');
    if (savedSettings) {
      try {
        const parsed = JSON.parse(savedSettings);
        return {
          store: { ...defaultSettings.store, ...(parsed.store || {}) },
          operations: {
            ...defaultSettings.operations,
            ...(parsed.operations || {}),
            pagerSystem: {
              ...defaultSettings.operations.pagerSystem,
              ...((parsed.operations && parsed.operations.pagerSystem) || {})
            },
            takeawayPricing: {
              ...defaultSettings.operations.takeawayPricing,
              ...((parsed.operations && parsed.operations.takeawayPricing) || {}),
              categoryCharges: {
                ...defaultSettings.operations.takeawayPricing.categoryCharges,
                ...((parsed.operations?.takeawayPricing?.categoryCharges) || {})
              }
            },
            deliveryPricing: {
              ...defaultSettings.operations.deliveryPricing,
              ...((parsed.operations && parsed.operations.deliveryPricing) || {}),
              zones: parsed.operations?.deliveryPricing?.zones || defaultSettings.operations.deliveryPricing.zones
            },
            loyaltyTiers: {
              ...defaultSettings.operations.loyaltyTiers,
              ...((parsed.operations && parsed.operations.loyaltyTiers) || {}),
              bronze: {
                ...defaultSettings.operations.loyaltyTiers.bronze,
                ...((parsed.operations?.loyaltyTiers?.bronze) || {})
              },
              silver: {
                ...defaultSettings.operations.loyaltyTiers.silver,
                ...((parsed.operations?.loyaltyTiers?.silver) || {})
              },
              gold: {
                ...defaultSettings.operations.loyaltyTiers.gold,
                ...((parsed.operations?.loyaltyTiers?.gold) || {})
              },
              vip: {
                ...defaultSettings.operations.loyaltyTiers.vip,
                ...((parsed.operations?.loyaltyTiers?.vip) || {})
              }
            },
            orderTypes: {
              ...defaultSettings.operations.orderTypes,
              ...((parsed.operations && parsed.operations.orderTypes) || {})
            },
            pickupSettings: {
              ...defaultSettings.operations.pickupSettings,
              ...((parsed.operations && parsed.operations.pickupSettings) || {})
            },
            takeawaySettings: {
              ...defaultSettings.operations.takeawaySettings,
              ...((parsed.operations && parsed.operations.takeawaySettings) || {})
            },
            breakTimes: parsed.operations?.breakTimes || defaultSettings.operations.breakTimes
          }
        };
      } catch (e) {
        console.error('Failed to parse localStorage storeSettings:', e);
      }
    }
    return defaultSettings;
  };

  const [storeSettings, setStoreSettings] = useState<StoreSettings>(loadSettings().store);
  const [operationSettings, setOperationSettings] = useState<OperationSettings>(loadSettings().operations);
  const [mobileSettings, setMobileSettings] = useState<{
    show_featured: boolean;
    show_popular: boolean;
    popular_excluded_category_ids: number[];
    category_schedules: Array<{ category_id: number; start_time: string; end_time: string; days?: number[]; start_date?: string | null; end_date?: string | null; display?: 'hide' | 'disable'; apply_to?: 'mobile' | 'pos' | 'both' }>;
    // 카테고리 할인(할인율만) — utils/menuPricing. 2026-12-15
    category_price_rules: CategoryPriceRule[];
    pause_ordering: boolean;
    pause_message: string;
    kiosk_enabled: boolean;
    // 키오스크 메뉴 보기 방식 — 'browse' 둘러보기(기본) / 'guided' 한 화면에 하나씩 (2026-10-11 Fable kiosk-two-modes)
    kiosk_menu_mode: 'browse' | 'guided';
  }>({ show_featured: true, show_popular: true, popular_excluded_category_ids: [], category_schedules: [], category_price_rules: [], pause_ordering: false, pause_message: '', kiosk_enabled: false, kiosk_menu_mode: 'browse' });
  const [brandInfo, setBrandInfo] = useState<{
    brand_id: number | null;
    brand_name: string | null;
  }>({ brand_id: null, brand_name: null });

  // Initialize currencySettings from operationSettings (will be overridden by DB values in useEffect)
  const defaultOps = loadSettings().operations;
  const [currencySettings, setCurrencySettings] = useState({
    currency: defaultOps.currency || 'MYR',
    cashRounding: defaultOps.cashRounding !== null && defaultOps.cashRounding !== undefined ? defaultOps.cashRounding : null,
    roundingApplyTo: defaultOps.roundingApplyTo || 'cash_only' as 'cash_only' | 'all'
  });
  
  // Table management state
  const [restaurantSlug, setRestaurantSlug] = useState<string>('');
  const [tableSettings, setTableSettings] = useState({
    enableTableNumbers: true,
    tableNumberRequired: false,
    clearTableOnPayment: false,
    tablePrefix: 'T',
    totalTables: 20,
    qrCodeBaseUrl: window.location.origin,
    qrMode: 'static' as 'static' | 'session',
    qrExpirationMinutes: 180,
    externalQRs: [] as Array<string | { name: string; coupon_id?: number }>
  });
  const [newExternalQR, setNewExternalQR] = useState('');
  const [activeCoupons, setActiveCoupons] = useState<Array<{ id: number; code: string; name?: string; type: string; value: number }>>([]);
  
  const [tables, setTables] = useState<Table[]>([]);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [loadingManagers, setLoadingManagers] = useState(false);
  const [membershipSettings, setMembershipSettings] = useState<MembershipSettings>(defaultMembershipSettings);
  const [loadingMembership, setLoadingMembership] = useState(false);
  const [supportedCurrencies, setSupportedCurrencies] = useState<string[]>([]);

  // Load supported currencies from system settings
  useEffect(() => {
    const fetchSupportedCurrencies = async () => {
      try {
        const token = getAuthToken();
        const response = await fetch('/api/currencies/supported', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          if (data.success && Array.isArray(data.data)) {
            setSupportedCurrencies(data.data.map((c: any) => c.code || c));
          }
        }
      } catch (error) {
        console.error('Failed to fetch supported currencies:', error);
      }
    };
    fetchSupportedCurrencies();
  }, []);

  // Load store data from restaurants API on mount
  useEffect(() => {
    const loadStoreData = async () => {
      if (user?.restaurantId) {
        try {
          const response = await fetch(`/api/restaurants/${user.restaurantId}`);
          if (response.ok) {
            const data = await response.json();
            const restaurant = data.data || data;

            console.log('🔍 RAW API Response for restaurant:', {
              currency: restaurant.currency,
              cash_rounding: restaurant.cash_rounding,
              rounding_apply_to: restaurant.rounding_apply_to,
              raw_cash_rounding_type: typeof restaurant.cash_rounding
            });

            // Update store settings with restaurant data
            setStoreSettings({
              name: restaurant.name || '',
              phone: restaurant.phone || '',
              telephone: restaurant.telephone || '',
              email: restaurant.email || '',
              address: restaurant.address || '',
              address_line_2: restaurant.address_line_2 || '',
              city: restaurant.city || '',
              state: restaurant.state || '',
              postalCode: restaurant.postal_code || '',
              country: (restaurant.country || 'MY').toString().toUpperCase(),
              logo: restaurant.logo_url || '',
              delivery_address: restaurant.delivery_address || ''
            });

            // Update brand info
            setBrandInfo({
              brand_id: restaurant.brand_id || null,
              brand_name: restaurant.brand?.name || null
            });

            // Store restaurant slug for QR code generation
            if (restaurant.slug) {
              setRestaurantSlug(restaurant.slug);
            }

            // Load payment settings - use DB values directly (no merge)
            if (restaurant.payment_settings) {
              console.log('✅ Loading payment settings from DB:', JSON.stringify(restaurant.payment_settings).substring(0, 200));

              // Use DB values directly - no merging with defaults
              setPaymentMethods(restaurant.payment_settings);

              // Load payment order - use saved order or default to current keys
              const savedOrder = restaurant.payment_settings._order;
              const methodKeys = Object.keys(restaurant.payment_settings).filter(k => k !== '_order' && k !== '_kioskSplit');
              if (savedOrder && Array.isArray(savedOrder)) {
                // Make sure all keys are in the order array (add any missing at the end)
                const completeOrder = [...savedOrder.filter((k: string) => methodKeys.includes(k))];
                methodKeys.forEach(k => {
                  if (!completeOrder.includes(k)) completeOrder.push(k);
                });
                setPaymentOrder(completeOrder);
              } else {
                setPaymentOrder(methodKeys);
              }

              console.log('✅ Loaded payment methods:', Object.keys(restaurant.payment_settings));
            } else {
              console.log('⚠️  No payment settings found in DB, using default values');
            }

            // Load operation settings from DB
            const defaultOps = loadSettings().operations;

            // Merge operation_settings from DB
            const mergedSettings = restaurant.operation_settings ? {
              ...defaultOps,
              ...restaurant.operation_settings,
              pagerSystem: {
                ...defaultOps.pagerSystem,
                ...(restaurant.operation_settings.pagerSystem || {})
              },
              takeawayPricing: {
                ...defaultOps.takeawayPricing,
                ...(restaurant.operation_settings.takeawayPricing || {}),
                categoryCharges: {
                  ...defaultOps.takeawayPricing.categoryCharges,
                  ...((restaurant.operation_settings.takeawayPricing && restaurant.operation_settings.takeawayPricing.categoryCharges) || {})
                }
              },
              deliveryPricing: {
                ...defaultOps.deliveryPricing,
                ...(restaurant.operation_settings.deliveryPricing || {}),
                zones: restaurant.operation_settings.deliveryPricing?.zones || []
              },
              loyaltyTiers: {
                ...defaultOps.loyaltyTiers,
                ...(restaurant.operation_settings.loyaltyTiers || {}),
                bronze: {
                  ...defaultOps.loyaltyTiers.bronze,
                  ...((restaurant.operation_settings.loyaltyTiers && restaurant.operation_settings.loyaltyTiers.bronze) || {})
                },
                silver: {
                  ...defaultOps.loyaltyTiers.silver,
                  ...((restaurant.operation_settings.loyaltyTiers && restaurant.operation_settings.loyaltyTiers.silver) || {})
                },
                gold: {
                  ...defaultOps.loyaltyTiers.gold,
                  ...((restaurant.operation_settings.loyaltyTiers && restaurant.operation_settings.loyaltyTiers.gold) || {})
                },
                vip: {
                  ...defaultOps.loyaltyTiers.vip,
                  ...((restaurant.operation_settings.loyaltyTiers && restaurant.operation_settings.loyaltyTiers.vip) || {})
                }
              },
              orderTypes: {
                ...defaultOps.orderTypes,
                ...(restaurant.operation_settings.orderTypes || {})
              },
              mobileOrderProcessing: {
                ...((defaultOps as any).mobileOrderProcessing || {}),
                ...((restaurant.operation_settings as any).mobileOrderProcessing || {})
              },
              pickupSettings: {
                ...defaultOps.pickupSettings,
                ...(restaurant.operation_settings.pickupSettings || {})
              },
              takeawaySettings: {
                ...defaultOps.takeawaySettings,
                ...(restaurant.operation_settings.takeawaySettings || {})
              },
              allowQuickOrder: restaurant.operation_settings.allowQuickOrder !== undefined
                ? restaurant.operation_settings.allowQuickOrder : defaultOps.allowQuickOrder,
              crossSellEnabled: restaurant.operation_settings.crossSellEnabled !== undefined
                ? restaurant.operation_settings.crossSellEnabled : defaultOps.crossSellEnabled,
              breakTimes: restaurant.operation_settings.breakTimes || defaultOps.breakTimes,
              businessHours: restaurant.operation_settings.businessHours || defaultOps.businessHours
            } : defaultOps;

            // Override with currency settings from restaurant table (these take priority)
            // Individual columns (currency, cash_rounding, rounding_apply_to) are the source of truth
            const currencyFromDB = restaurant.currency || 'MYR';
            // null means rounding is disabled - preserve null, don't default to 0.05
            const cashRoundingFromDB = restaurant.cash_rounding !== null && restaurant.cash_rounding !== undefined
              ? parseFloat(restaurant.cash_rounding)
              : null;
            const roundingApplyToFromDB = restaurant.rounding_apply_to || 'cash_only';

            const finalOperationSettings = {
              ...mergedSettings,
              currency: currencyFromDB,
              cashRounding: cashRoundingFromDB,
              roundingApplyTo: roundingApplyToFromDB
            };

            console.log('✅ Loading currency from DB:', {
              currency: currencyFromDB,
              cashRounding: cashRoundingFromDB,
              roundingApplyTo: roundingApplyToFromDB,
              raw_cash_rounding: restaurant.cash_rounding
            });
            console.log('✅ Final operation settings with currency:', finalOperationSettings);
            setOperationSettings(finalOperationSettings);

            // Also update currencySettings state for the UI (same values as operationSettings)
            setCurrencySettings({
              currency: currencyFromDB,
              cashRounding: restaurant.cash_rounding !== null && restaurant.cash_rounding !== undefined ? parseFloat(restaurant.cash_rounding) : null,
              roundingApplyTo: roundingApplyToFromDB
            });

            // Load table settings from DB
            if (restaurant.table_settings) {
              console.log('✅ Loading table settings from DB:', restaurant.table_settings);
              setTableSettings({
                enableTableNumbers: restaurant.table_settings.enableTableNumbers ?? true,
                tableNumberRequired: restaurant.table_settings.tableNumberRequired ?? false,
                clearTableOnPayment: restaurant.table_settings.clearTableOnPayment ?? false,
                tablePrefix: restaurant.table_settings.tablePrefix || 'T',
                totalTables: restaurant.table_settings.totalTables || 20,
                qrCodeBaseUrl: restaurant.table_settings.qrCodeBaseUrl || window.location.origin,
                qrMode: restaurant.table_settings.qrMode || 'static',
                qrExpirationMinutes: restaurant.table_settings.qrExpirationMinutes || 180,
                externalQRs: Array.isArray(restaurant.table_settings.externalQRs) ? restaurant.table_settings.externalQRs : []
              });
            }

            // Reservation enabled 토글 — Reservation 탭의 enabled 와 동일 source
            // localStorage 캐시도 동기화하여 다음 새로고침 시 깜빡임 0
            {
              const enabled = !!(restaurant.reservation_settings && restaurant.reservation_settings.enabled);
              setReservationEnabled(enabled);
              try { localStorage.setItem(reservationCacheKey, String(enabled)); } catch (_) {}
            }

            // Load mobile settings from DB
            if (restaurant.mobile_settings) {
              setMobileSettings({
                show_featured: restaurant.mobile_settings.show_featured ?? true,
                show_popular: restaurant.mobile_settings.show_popular ?? true,
                popular_excluded_category_ids: Array.isArray(restaurant.mobile_settings.popular_excluded_category_ids) ? restaurant.mobile_settings.popular_excluded_category_ids : [],
                category_schedules: Array.isArray(restaurant.mobile_settings.category_schedules) ? restaurant.mobile_settings.category_schedules : [],
                category_price_rules: Array.isArray(restaurant.mobile_settings.category_price_rules) ? restaurant.mobile_settings.category_price_rules : [],
                pause_ordering: !!restaurant.mobile_settings.pause_ordering,
                pause_message: restaurant.mobile_settings.pause_message || '',
                // 키오스크 사용 여부(Fable 판정 2026-10-07 settings-entry D2) — 없으면 꺼짐
                kiosk_enabled: !!restaurant.mobile_settings.kiosk_enabled,
                kiosk_menu_mode: restaurant.mobile_settings.kiosk_menu_mode === 'guided' ? 'guided' : 'browse'
              });
            }
          }
        } catch (error) {
          console.error('Failed to load store data:', error);
        }
      }
    };

    loadStoreData();
  }, [user?.restaurantId]);

  // Load managers from API
  useEffect(() => {
    const loadManagers = async () => {
      if (user?.restaurantId) {
        setLoadingManagers(true);
        try {
          const response = await fetch(`/api/restaurants/${user.restaurantId}`);
          if (response.ok) {
            const data = await response.json();
            const restaurant = data.data || data;
            if (restaurant.managers && Array.isArray(restaurant.managers)) {
              setManagers(restaurant.managers.map((m: any) => ({
                id: m.id.toString(),
                name: m.name || m.full_name || m.username,
                email: m.email,
                role: m.role,
                company: m.company || '',
                phone: m.phone || '',
                isPrimary: m.isPrimary || false
              })));
            }
          }
        } catch (error) {
          console.error('Failed to load managers:', error);
        } finally {
          setLoadingManagers(false);
        }
      }
    };

    if (activeTab === 'managers') {
      loadManagers();
    }
  }, [activeTab, user?.restaurantId]);

  // Load printer settings from DB
  const loadPrinterSettings = useCallback(async (): Promise<boolean> => {
      if (!user?.restaurantId) return false;

      setPrinterSettingsLoading(true);
      setPrinterSettingsError(false);
      try {
        const token = getAuthToken();
        const response = await fetch(`/api/restaurants/${user.restaurantId}`, {
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          }
        });

        if (!response.ok) {
          // Server reachable but returned an error (auth blip / 5xx). Do NOT silently
          // keep the all-off defaults — flag the error so the UI shows a retry banner
          // and save stays blocked (item 7). Throw into the catch for one handler.
          throw new Error(`HTTP ${response.status}`);
        }
        {
          const restaurant = await response.json();
          setSetupDeviceTag((restaurant.printer_settings && restaurant.printer_settings.setupDevice && restaurant.printer_settings.setupDevice.id) ? restaurant.printer_settings.setupDevice : null);
          if (restaurant.printer_settings) {
            const dbSettings = restaurant.printer_settings;
            const rawMode = dbSettings.printerMode || 'rawbt';
            const mode = (rawMode === 'browser' || rawMode === 'qztray') ? rawMode : 'rawbt';
            setPrinterModeState(mode as 'rawbt' | 'browser' | 'qztray');
            setPrinterMode(mode);
            setPrinterSettings({
              billPrinter: {
                enabled: dbSettings.billPrinter?.enabled ?? false,
                name: dbSettings.billPrinter?.name || '',
                autoPrint: dbSettings.billPrinter?.autoPrint ?? false,
                address: dbSettings.billPrinter?.address || '',
                // 2026-11-08 b (Fable 점검 M3 — 기존 결함): 저장된 연결 방식을 버리지 않는다. 버리면 화면은 qztray 로 보이고
                // 다음 아무 저장 때 method 가 빠져 서버가 옛 printerMode 로 되돌린다. 서버 값이 있을 때만(새 기본값을 만들지 않음).
                ...(dbSettings.billPrinter?.method ? { method: dbSettings.billPrinter.method } : {})
              },
              kitchenPrinter: {
                enabled: dbSettings.kitchenPrinter?.enabled ?? false,
                name: dbSettings.kitchenPrinter?.name || '',
                autoPrint: dbSettings.kitchenPrinter?.autoPrint ?? false,
                printPerItem: dbSettings.kitchenPrinter?.printPerItem ?? false,
                address: dbSettings.kitchenPrinter?.address || '',
                mirrorToBillPrinter: dbSettings.kitchenPrinter?.mirrorToBillPrinter ?? false,
                printCancellationTicket: dbSettings.kitchenPrinter?.printCancellationTicket ?? true,
                ...(dbSettings.kitchenPrinter?.method ? { method: dbSettings.kitchenPrinter.method } : {}) // M3 (위와 같음)
              },
              kitchenStationPrinters: dbSettings.kitchenStationPrinters || {},
              // 2026-05-27: workstations was missing from this setState — so a refresh
              // after Add/Edit Workstation appeared to wipe the change. Now hydrated
              // from DB, and the next handleSave/PUT round-trips it back intact.
              workstations: Array.isArray(dbSettings.workstations) ? dbSettings.workstations : [],
              consolidatedOrderTicket: {
                enabled: dbSettings.consolidatedOrderTicket?.enabled ?? false,
                method: dbSettings.consolidatedOrderTicket?.method || 'qztray',
                address: dbSettings.consolidatedOrderTicket?.address || '',
                autoPrint: dbSettings.consolidatedOrderTicket?.autoPrint ?? false
              },
              emergencyMode: !!dbSettings.emergencyMode,
              emergencyEnabledAt: dbSettings.emergencyEnabledAt || null,
              // 2026-07-09: Print Format (store-level). Missing = 'auto'.
              printFormat: dbSettings.printFormat || 'auto'
            } as any);
            // Load receipt customization settings (migrate legacy showQrCode/showPointsInfo → showMembership)
            if (dbSettings.receiptSettings) {
              const rs = dbSettings.receiptSettings;
              const migrated = { ...rs } as any;
              if ('showQrCode' in rs || 'showPointsInfo' in rs) {
                migrated.showMembership = rs.showQrCode !== false || rs.showPointsInfo !== false;
                delete migrated.showQrCode;
                delete migrated.showPointsInfo;
              }
              setReceiptSettings(prev => ({ ...prev, ...migrated }));
            }
            // Also sync to localStorage for billPrint.js
            localStorage.setItem('printerMode', mode);
            localStorage.setItem('printerSettings', JSON.stringify({
              billPrinter: dbSettings.billPrinter || { enabled: false, name: '', autoPrint: false, address: '' },
              kitchenPrinter: dbSettings.kitchenPrinter || { enabled: false, name: '', autoPrint: false, printPerItem: false, address: '' },
              ...(dbSettings.kitchenStationPrinters ? { kitchenStationPrinters: dbSettings.kitchenStationPrinters } : {}),
              // 2026-06-12: workstations 누락이 통합티켓 회귀를 만들던 구멍 — StoreContext 의
              // sync 는 workstations 를 포함하는데 여기서 빼고 덮어써, 설정 페이지를 한 번
              // 방문하면 localStorage 에서 consolidatedTicket/consolidatedStations 가 사라져
              // billPrint 가 레거시(풀오더 mirror) 폴백으로 떨어졌다. StoreContext 와 동일 구성 유지.
              ...(Array.isArray(dbSettings.workstations) ? { workstations: dbSettings.workstations } : {}),
              ...(dbSettings.consolidatedOrderTicket ? { consolidatedOrderTicket: dbSettings.consolidatedOrderTicket } : {}),
              // 2026-07-09: printFormat mirrored so billPrint.js can read it. Missing = 'auto'.
              printFormat: dbSettings.printFormat || 'auto'
            }));
          }
        }
      } catch (e) {
        console.error('Failed to load printer settings from DB:', e);
        // 2026-06-26 (item 7): couldn't load from the server. Flag the error so the
        // printer tab shows a clear "couldn't load — retry" banner instead of the
        // all-off defaults, and so save stays blocked (the strengthened guard below
        // checks printerSettingsError too). We still hydrate from localStorage for a
        // best-effort display, but it's treated as non-authoritative (not saved).
        setPrinterSettingsError(true);
        const savedPrinterSettings = localStorage.getItem('printerSettings');
        if (savedPrinterSettings) {
          try {
            const parsed = JSON.parse(savedPrinterSettings);
            setPrinterSettings(prev => ({
              billPrinter: { ...prev.billPrinter, ...parsed.billPrinter },
              kitchenPrinter: { ...prev.kitchenPrinter, ...parsed.kitchenPrinter },
              kitchenStationPrinters: parsed.kitchenStationPrinters || prev.kitchenStationPrinters
            }));
          } catch (err) {
            console.error('Failed to parse printer settings:', err);
          }
        }
        setPrinterModeState(getPrinterMode());
        return false;
      } finally {
        setPrinterSettingsLoading(false);
      }
      return true;
  }, [user?.restaurantId]);

  useEffect(() => {
    loadPrinterSettings();
  }, [loadPrinterSettings]);

  // «프린터 설정 기기» 동작 (PrinterDeviceScope.tsx · 서버 utils/printerSetupDevice.js)
  const thisWorkstationName: string = ((printerSettings.workstations || []).find((w: any) => w.id === activeWorkstationId) as any)?.name || '';
  const defaultScopeDeviceName = `${deviceKindLabel(t, printerScope.device.kind)}${thisWorkstationName ? ' · ' + thisWorkstationName : ''}`.slice(0, 40);
  const printerDevicePayload = () => buildPrinterDevice(printerScope.device, defaultScopeDeviceName, printerScope.state === 'O' && printerScope.unlocked);
  const handlePrinterSettingsSkipped = () => {
    printerScope.setUnlocked(false);
    setPrinterScopeNotice(t('settings:printer.deviceScope.skippedNotice', 'Printer settings were not saved — the printer setup device has changed.'));
    loadPrinterSettings();
  };
  const postPrinterScope = async (path: string, body: any): Promise<any | null> => {
    if (!user?.restaurantId) return null;
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/store/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ restaurantId: user.restaurantId, ...body }),
      });
      const d = await r.json().catch(() => ({}));
      return r.ok && d && d.success ? d : null;
    } catch { return null; }
  };
  const confirmSetupDevice = async (name: string) => {
    setScopeBusy(true);
    const d = await postPrinterScope('printer-setup-device', { device: buildPrinterDevice(printerScope.device, name || defaultScopeDeviceName, false) });
    setScopeBusy(false);
    if (!d) { setPrinterScopeNotice(t('settings:printer.deviceScope.setFailed', 'Could not set the printer setup device. Try again.')); return; }
    setScopeSetupOpen(false);
    setPrinterScopeNotice(null);
    printerScope.setUnlocked(false);
    await loadPrinterSettings();
  };
  const confirmOtherDevice = async (takeOver: boolean) => {
    setScopeBusy(true);
    if (takeOver) {
      const d = await postPrinterScope('printer-setup-device', { device: buildPrinterDevice(printerScope.device, defaultScopeDeviceName, false) });
      if (!d) { setScopeBusy(false); setPrinterScopeNotice(t('settings:printer.deviceScope.setFailed', 'Could not set the printer setup device. Try again.')); return; }
    }
    // 서버에서 다시 불러온 뒤 연다 — 잠긴 동안 이 화면에 남은 옛 값이 실려 가지 않게. 불러오기 실패면 열지 않는다.
    const loaded = await loadPrinterSettings();
    setScopeBusy(false);
    setScopeOtherOpen(false);
    if (!loaded) return;
    setPrinterScopeNotice(null);
    if (!takeOver) printerScope.setUnlocked(true);
  };

  // Load active coupons for External QR partner-discount linking
  useEffect(() => {
    const rid = user?.restaurantId;
    if (!rid) return;
    (async () => {
      try {
        const token = getAuthToken();
        const res = await fetch(`/api/coupons?restaurantId=${rid}&active=true`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data?.coupons) ? data.coupons
                   : Array.isArray(data?.data?.coupons) ? data.data.coupons
                   : Array.isArray(data?.data) ? data.data
                   : Array.isArray(data) ? data : [];
        setActiveCoupons(list.map((c: any) => ({
          id: c.id, code: c.code, name: c.name,
          type: c.type, value: Number(c.value)
        })));
      } catch { /* ignore */ }
    })();
  }, [user?.restaurantId]);

  // Printer settings changes are now handled by AutoSaveField refs (billPrinterToggleRef etc.)
  // No useEffect-based markChanged needed for printer tab

  // Load kitchen stations
  const loadKitchenStations = async () => {
    if (!user?.restaurantId) return;
    setKitchenStationsLoading(true);
    try {
      const token = getAuthToken();
      const authHeaders = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };

      // 2026-06-17 매장 critical fix: 이전엔 Promise.all 로 4개 fetch 를 묶어서, categories/menu/
      // restaurant 중 **하나라도** 실패하거나(페이지 self-reload 시 fetch abort 포함) reject 되면
      // 전체가 catch 로 빠져 setKitchenStations 가 호출되지 않았다 → kitchenStations=[] → 주방
      // 스테이션 프린터 카드(KQ1/KQ2 등)가 통째로 사라져 "프린터 설정이 날아간 것처럼" 보였다
      // (DB 데이터는 멀쩡 — 표시만 소실). allSettled 로 각 fetch 를 독립 처리해, menu 등이 실패해도
      // 스테이션 목록은 자기 fetch 만 성공하면 항상 로드된다. 모든 매장 공통 회귀 차단.
      const [stationsRes, categoriesRes, productsRes, restaurantRes] = await Promise.allSettled([
        fetch(`/api/kitchen-stations?restaurant_id=${user.restaurantId}`, { headers: authHeaders }),
        fetch(`/api/categories?restaurant_id=${user.restaurantId}`, { headers: authHeaders }),
        fetch(`/api/menu?restaurant_id=${user.restaurantId}`, { headers: authHeaders }),
        fetch(`/api/restaurants/${user.restaurantId}`, { headers: authHeaders })
      ]);

      // Each block is independent — a failure in one fetch never blocks the others.
      if (stationsRes.status === 'fulfilled' && stationsRes.value.ok) {
        try {
          const stationsData = await stationsRes.value.json();
          setKitchenStations(stationsData.data?.stations || []);
        } catch (e) { console.error('parse kitchen-stations failed:', e); }
      }
      if (categoriesRes.status === 'fulfilled' && categoriesRes.value.ok) {
        try {
          const catData = await categoriesRes.value.json();
          setAllCategories(Array.isArray(catData) ? catData : (catData.data || []));
        } catch (e) { console.error('parse categories failed:', e); }
      }
      if (productsRes.status === 'fulfilled' && productsRes.value.ok) {
        try {
          const prodData = await productsRes.value.json();
          const items = prodData.data?.items || prodData.data || [];
          setAllProducts(Array.isArray(items) ? items : []);
        } catch (e) { console.error('parse menu failed:', e); }
      }
      if (restaurantRes.status === 'fulfilled' && restaurantRes.value.ok) {
        try {
          const restData = await restaurantRes.value.json();
          const restaurant = restData.data || restData;
          if (restaurant.kitchen_item_merge) {
            setItemMergeTimeLimit(restaurant.kitchen_item_merge.time_limit || 0);
            setItemMergeMaxCount(restaurant.kitchen_item_merge.max_count || 0);
          }
        } catch (e) { console.error('parse restaurant failed:', e); }
      }
    } catch (error) {
      console.error('Failed to load kitchen stations:', error);
    } finally {
      setKitchenStationsLoading(false);
    }
  };

  useEffect(() => {
    loadKitchenStations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.restaurantId]);

  // 2026-05-28 매장 critical: Auto-seed kitchenStationPrinters entries for every
  // KitchenStation row. Previously an entry was only persisted when the user
  // touched that station's printer form. If they never touched it, the entry
  // was missing — the kitchen ticket router (printKitchenTicketsByStation)
  // saw `stationPrinters[stationId]` as undefined and bucketed all its items
  // into "unmapped" → piled onto the first station's printer. BARPR (3rd
  // station at The Fire) never received anything.
  //
  // Now: as soon as kitchenStations load, every station gets a default entry
  // (autoPrint=ON, address='', method='qztray', stationName mirrored from
  // DB). Sidebar device gets the merged result on next load.
  const stationSeedDoneRef = useRef(false);
  useEffect(() => {
    if (!user?.restaurantId) return;
    // 2026-11-08 b (Fable 판정 §9): 프린터 설정을 다 불러오기 전에는 시드하지 않는다. 스테이션 목록이 먼저 오면
    // 빈 설정을 보고 «모두 빠짐» 으로 시드 → 60ms 뒤 저장(이때 printer_settings 는 자물쇠로 빠지고 나머지 매장 설정만 PUT)되던 경합.
    // 불러온 뒤 진짜 빠진 스테이션만 시드한다(2026-06-17 의도 그대로) — 쓰기는 줄어들기만 한다.
    if (printerSettingsLoading || printerSettingsError) return;
    if (!Array.isArray(kitchenStations) || kitchenStations.length === 0) return;
    if (stationSeedDoneRef.current) return;
    const current = printerSettings.kitchenStationPrinters || {};
    const missing = kitchenStations.filter((s: any) => !current[s.id]);
    if (missing.length === 0) {
      stationSeedDoneRef.current = true;
      return;
    }
    stationSeedDoneRef.current = true;
    // 2026-11-10 (Fable 설계 §4-2): 통째 저장(handleSave) 대신 «빠진 칸만 더하는» 전용 길(②) — 설정 기기 잠금과 무관하게
    // 5-28 사고 수리(빠진 칸 → 첫 스테이션 프린터로 몰림)는 계속 돈다. 관리자만(서버도 같은 판정). 응답 값으로 화면을 채운다.
    if (!canEditPrinterSettings) return;
    (async () => {
      const d = await postPrinterScope('printer-station-seed', {});
      const ksp = d && d.data && d.data.printer_settings && d.data.printer_settings.kitchenStationPrinters;
      if (ksp && typeof ksp === 'object') {
        setPrinterSettings(prev => ({ ...prev, kitchenStationPrinters: ksp }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kitchenStations, user?.restaurantId, printerSettingsLoading, printerSettingsError]);

  // Load membership settings
  useEffect(() => {
    const loadMembershipSettings = async () => {
      if (!user?.restaurantId) return;

      setLoadingMembership(true);
      try {
        const token = getAuthToken();
        const response = await fetch(`/api/membership/settings/${user.restaurantId}`, {
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          }
        });

        if (response.ok) {
          const result = await response.json();
          if (result.success && result.data) {
            setMembershipSettings({
              is_active: result.data.is_active ?? true,
              points_per_currency: parseFloat(result.data.points_per_currency) || 1,
              points_to_currency: parseFloat(result.data.points_to_currency) || 100,
              min_points_to_use: result.data.min_points_to_use || 100,
              max_points_per_order_percent: parseFloat(result.data.max_points_per_order_percent) || 50,
              silver_threshold: parseFloat(result.data.silver_threshold) || 500,
              gold_threshold: parseFloat(result.data.gold_threshold) || 2000,
              vip_threshold: parseFloat(result.data.vip_threshold) || 5000,
              bronze_bonus_rate: parseFloat(result.data.bronze_bonus_rate) || 1.0,
              silver_bonus_rate: parseFloat(result.data.silver_bonus_rate) || 1.2,
              gold_bonus_rate: parseFloat(result.data.gold_bonus_rate) || 1.5,
              vip_bonus_rate: parseFloat(result.data.vip_bonus_rate) || 2.0,
              bronze_discount_percent: parseFloat(result.data.bronze_discount_percent) || 0,
              silver_discount_percent: parseFloat(result.data.silver_discount_percent) || 0,
              gold_discount_percent: parseFloat(result.data.gold_discount_percent) || 5,
              vip_discount_percent: parseFloat(result.data.vip_discount_percent) || 10,
              points_expiry_days: result.data.points_expiry_days || 0,
              welcome_points: result.data.welcome_points || 0
            });
          }
        }
      } catch (error) {
        console.error('Failed to load membership settings:', error);
      } finally {
        setLoadingMembership(false);
      }
    };

    if (activeTab === 'membership') {
      loadMembershipSettings();
    }
  }, [activeTab, user?.restaurantId]);

  // Load table settings
  useEffect(() => {
    const savedTableSettings = localStorage.getItem('tableSettings');
    if (savedTableSettings) {
      let parsedSettings: any;
      try {
        parsedSettings = JSON.parse(savedTableSettings);
      } catch {
        // 손상된 캐시 → 크래시 대신 무시(설정 페이지 mount 보호). 형제 파서(:951,:1479)와 동일 패턴.
        return;
      }
      // Merge with current defaults so newly-added fields (e.g. externalQRs) are
      // not lost when loading legacy localStorage payloads that pre-date them.
      setTableSettings(prev => ({
        ...prev,
        ...parsedSettings,
        externalQRs: Array.isArray(parsedSettings?.externalQRs) ? parsedSettings.externalQRs : [],
      }));
    }
  }, []);

  // Generate/update tables when restaurantSlug is available
  useEffect(() => {
    if (!restaurantSlug) return;

    // Generate tables with correct slug-based URLs.
    // Table QRs are physically attached to tables → always dine-in.
    const newTables: Table[] = [];
    for (let i = 1; i <= tableSettings.totalTables; i++) {
      const tableNumber = `${tableSettings.tablePrefix}${String(i).padStart(3, '0')}`;
      const qrData = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?table=${tableNumber}&order_type=dine-in`;
      newTables.push({
        id: `table-${i}`,
        number: i,
        qrCode: qrData,
        isActive: true
      });
    }
    setTables(newTables);
  }, [restaurantSlug, tableSettings.totalTables, tableSettings.tablePrefix, tableSettings.qrCodeBaseUrl]);

  // generateTables function removed - not used

  const handleGenerateQRCodes = () => {
    if (!restaurantSlug) {
      console.error('Restaurant slug not available for QR code generation');
      return;
    }
    const newTables: Table[] = [];
    for (let i = 1; i <= tableSettings.totalTables; i++) {
      const tableNumber = `${tableSettings.tablePrefix}${String(i).padStart(3, '0')}`;
      const qrData = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?table=${tableNumber}&order_type=dine-in`;
      newTables.push({
        id: `table-${i}`,
        number: i,
        qrCode: qrData,
        isActive: true
      });
    }
    setTables(newTables);
  };
  
  const handleDownloadQR = (table: Table) => {
    const tableNumber = `${tableSettings.tablePrefix}${String(table.number).padStart(3, '0')}`;
    const qrCanvas = document.getElementById(`qr-${table.id}`) as HTMLCanvasElement;

    if (qrCanvas) {
      // Create new canvas with table number label + QR code
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const padding = 20;
      const labelHeight = 50;
      const qrSize = qrCanvas.width || 100;

      canvas.width = qrSize + padding * 2;
      canvas.height = qrSize + padding * 2 + labelHeight;

      // White background
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Draw table number label at top
      ctx.fillStyle = '#0A2540';
      ctx.font = 'bold 28px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tableNumber, canvas.width / 2, padding + labelHeight / 2);

      // Draw QR code below label
      ctx.drawImage(qrCanvas, padding, padding + labelHeight);

      // Download
      const url = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${tableNumber}-qr.png`;
      link.href = url;
      link.click();
    }
  };
  
  const handlePrintQR = (table: Table) => {
    const tableNumber = `${tableSettings.tablePrefix}${String(table.number).padStart(3, '0')}`;
    const storeName = storeSettings.name || 'Restaurant';
    const svgElement = document.getElementById(`qr-svg-${table.id}`);

    if (svgElement) {
      // Hidden-iframe print (popup-blocker proof — was window.open).
      const svgData = new XMLSerializer().serializeToString(svgElement);
      const html = `<!DOCTYPE html><html><head><title>Print QR - ${tableNumber}</title><style>
        body { margin:0; padding:20px; display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:100vh; font-family:Arial,sans-serif; }
        .store-name { font-size:18px; font-weight:600; color:#0A2540; margin-bottom:8px; }
        .table-number { font-size:32px; font-weight:bold; color:#0A2540; margin-bottom:16px; }
        .qr-container { padding:20px; background:white; }
        .qr-container svg { width:200px; height:200px; }
        @media print { body { padding:0; } .qr-container svg { width:250px; height:250px; } }
      </style></head><body>
        <div class="store-name">${storeName}</div>
        <div class="table-number">${tableNumber}</div>
        <div class="qr-container">${svgData}</div>
      </body></html>`;
      printHTMLContent(html, `QR ${tableNumber}`);
    }
  };

  const handleDownloadSVG = (table: Table) => {
    const tableNumber = `${tableSettings.tablePrefix}${String(table.number).padStart(3, '0')}`;
    const storeName = storeSettings.name || 'Restaurant';
    const svgElement = document.getElementById(`qr-svg-${table.id}`);

    if (svgElement) {
      // Clone SVG and add styling
      const clonedSvg = svgElement.cloneNode(true) as SVGElement;

      // Create a new SVG with table number included
      const svgWrapper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgWrapper.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgWrapper.setAttribute('width', '300');
      svgWrapper.setAttribute('height', '350');
      svgWrapper.setAttribute('viewBox', '0 0 300 350');

      // Add white background
      const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      bg.setAttribute('width', '300');
      bg.setAttribute('height', '350');
      bg.setAttribute('fill', 'white');
      svgWrapper.appendChild(bg);

      // Add store name
      const storeText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      storeText.setAttribute('x', '150');
      storeText.setAttribute('y', '30');
      storeText.setAttribute('text-anchor', 'middle');
      storeText.setAttribute('font-family', 'Arial, sans-serif');
      storeText.setAttribute('font-size', '16');
      storeText.setAttribute('font-weight', '600');
      storeText.setAttribute('fill', '#0A2540');
      storeText.textContent = storeName;
      svgWrapper.appendChild(storeText);

      // Add table number
      const tableText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      tableText.setAttribute('x', '150');
      tableText.setAttribute('y', '60');
      tableText.setAttribute('text-anchor', 'middle');
      tableText.setAttribute('font-family', 'Arial, sans-serif');
      tableText.setAttribute('font-size', '28');
      tableText.setAttribute('font-weight', 'bold');
      tableText.setAttribute('fill', '#0A2540');
      tableText.textContent = tableNumber;
      svgWrapper.appendChild(tableText);

      // Create a group for the QR code and position it
      const qrGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      qrGroup.setAttribute('transform', 'translate(50, 80)');

      // Get inner content of QR SVG
      clonedSvg.setAttribute('width', '200');
      clonedSvg.setAttribute('height', '200');
      qrGroup.appendChild(clonedSvg);
      svgWrapper.appendChild(qrGroup);

      // Convert to blob and download
      const svgData = new XMLSerializer().serializeToString(svgWrapper);
      const blob = new Blob([svgData], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = `${tableNumber}-qr.svg`;
      link.href = url;
      link.click();
      URL.revokeObjectURL(url);
    }
  };

  // ─── External QR (custom-named QR codes for partner shops, hotel lobbies, etc.) ───
  // Stored as `tableSettings.externalQRs: Array<{name, coupon_id?}>`.
  // Legacy string[] is auto-normalized below for backward compatibility.
  // The name is sent as `?table={name}`, identical to internal table numbers —
  // orders record it as `order.table_number` exactly the same way.
  // When coupon_id is set, mobile order entry auto-applies that coupon (partner discount).
  const externalQRRef = useRef<AutoSaveHandle>(null);
  // 'reservation' is a special-case pin — it doesn't take the menu path, it routes
  // to /reservation directly. The partner name still saves to DB for operator labeling
  // but is not passed in the URL (no order is created).
  const VALID_EXT_ORDER_TYPES = ['dine-in', 'takeaway', 'pickup', 'delivery', 'reservation'] as const;
  type ExtOrderType = typeof VALID_EXT_ORDER_TYPES[number];
  const externalQRUrl = (name: string, orderType?: string | null) => {
    if (orderType === 'reservation') {
      return `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}/reservation`;
    }
    const base = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?table=${encodeURIComponent(name)}`;
    return orderType ? `${base}&order_type=${orderType}` : base;
  };

  // Normalize: string → {name}; pass-through {name, coupon_id?, order_type?}
  const normalizeQREntries = (raw: any): Array<{ name: string; coupon_id?: number; order_type?: ExtOrderType }> => {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((e: any) => {
        if (typeof e === 'string') return { name: e };
        if (e && typeof e === 'object' && typeof e.name === 'string') {
          const out: { name: string; coupon_id?: number; order_type?: ExtOrderType } = { name: e.name };
          if (e.coupon_id != null && Number.isInteger(Number(e.coupon_id))) {
            out.coupon_id = Number(e.coupon_id);
          }
          if (typeof e.order_type === 'string' && (VALID_EXT_ORDER_TYPES as readonly string[]).includes(e.order_type)) {
            out.order_type = e.order_type as ExtOrderType;
          }
          return out;
        }
        return null;
      })
      .filter((e: any): e is { name: string; coupon_id?: number; order_type?: ExtOrderType } => e !== null);
  };

  const handleAddExternalQR = () => {
    const name = newExternalQR.trim();
    if (!name) return;
    if (name.length > 20) {
      setInfoModal({ open: true, title: t('settings:settingsPage.externalQRInvalidTitle', 'Invalid Name'), message: t('settings:settingsPage.externalQRTooLong', 'Name must be 20 characters or less.') });
      return;
    }
    const current = normalizeQREntries(tableSettings.externalQRs);
    if (current.some(e => e.name === name)) {
      setInfoModal({ open: true, title: t('settings:settingsPage.externalQRDuplicateTitle', 'Duplicate Name'), message: t('settings:settingsPage.externalQRDuplicate', 'This name already exists.') });
      return;
    }
    const newEntry: { name: string; coupon_id?: number } = { name };
    setTableSettings({ ...tableSettings, externalQRs: [...current, newEntry] });
    setNewExternalQR('');
    externalQRRef.current?.triggerSave();
  };

  const handleRemoveExternalQR = (name: string) => {
    const current = normalizeQREntries(tableSettings.externalQRs);
    setTableSettings({
      ...tableSettings,
      externalQRs: current.filter(e => e.name !== name)
    });
    externalQRRef.current?.triggerSave();
  };

  const handleChangeExternalQRCoupon = (name: string, couponId: number | null) => {
    const current = normalizeQREntries(tableSettings.externalQRs);
    const next = current.map(e => {
      if (e.name !== name) return e;
      if (couponId == null) {
        const { coupon_id, ...rest } = e;
        return rest;
      }
      return { ...e, coupon_id: couponId };
    });
    setTableSettings({ ...tableSettings, externalQRs: next });
    externalQRRef.current?.triggerSave();
  };

  const handleChangeExternalQROrderType = (name: string, orderType: ExtOrderType | null) => {
    const current = normalizeQREntries(tableSettings.externalQRs);
    const next = current.map(e => {
      if (e.name !== name) return e;
      if (orderType == null) {
        const { order_type, ...rest } = e;
        return rest;
      }
      return { ...e, order_type: orderType };
    });
    setTableSettings({ ...tableSettings, externalQRs: next });
    externalQRRef.current?.triggerSave();
  };

  const handleDownloadExternalPNG = (name: string, idx: number) => {
    const qrCanvas = document.getElementById(`qr-ext-${idx}`) as HTMLCanvasElement;
    if (!qrCanvas) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const padding = 20;
    const labelHeight = 50;
    const qrSize = qrCanvas.width || 100;
    canvas.width = qrSize + padding * 2;
    canvas.height = qrSize + padding * 2 + labelHeight;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0A2540';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, canvas.width / 2, padding + labelHeight / 2);
    ctx.drawImage(qrCanvas, padding, padding + labelHeight);
    const url = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `${name}-qr.png`;
    link.href = url;
    link.click();
  };

  const handleDownloadExternalSVG = (name: string, idx: number) => {
    const storeName = storeSettings.name || 'Restaurant';
    const svgElement = document.getElementById(`qr-svg-ext-${idx}`);
    if (!svgElement) return;
    const clonedSvg = svgElement.cloneNode(true) as SVGElement;
    const svgWrapper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgWrapper.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svgWrapper.setAttribute('width', '300');
    svgWrapper.setAttribute('height', '350');
    svgWrapper.setAttribute('viewBox', '0 0 300 350');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '300');
    bg.setAttribute('height', '350');
    bg.setAttribute('fill', 'white');
    svgWrapper.appendChild(bg);
    const storeText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    storeText.setAttribute('x', '150');
    storeText.setAttribute('y', '30');
    storeText.setAttribute('text-anchor', 'middle');
    storeText.setAttribute('font-family', 'Arial, sans-serif');
    storeText.setAttribute('font-size', '16');
    storeText.setAttribute('font-weight', '600');
    storeText.setAttribute('fill', '#0A2540');
    storeText.textContent = storeName;
    svgWrapper.appendChild(storeText);
    const nameText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    nameText.setAttribute('x', '150');
    nameText.setAttribute('y', '60');
    nameText.setAttribute('text-anchor', 'middle');
    nameText.setAttribute('font-family', 'Arial, sans-serif');
    nameText.setAttribute('font-size', '24');
    nameText.setAttribute('font-weight', 'bold');
    nameText.setAttribute('fill', '#0A2540');
    nameText.textContent = name;
    svgWrapper.appendChild(nameText);
    const qrGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    qrGroup.setAttribute('transform', 'translate(50, 80)');
    clonedSvg.setAttribute('width', '200');
    clonedSvg.setAttribute('height', '200');
    qrGroup.appendChild(clonedSvg);
    svgWrapper.appendChild(qrGroup);
    const svgData = new XMLSerializer().serializeToString(svgWrapper);
    const blob = new Blob([svgData], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = `${name}-qr.svg`;
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintExternalQR = (name: string, idx: number) => {
    const storeName = storeSettings.name || 'Restaurant';
    const svgElement = document.getElementById(`qr-svg-ext-${idx}`);
    if (!svgElement) return;
    const svgData = new XMLSerializer().serializeToString(svgElement);
    // Hidden-iframe print (popup-blocker proof — was window.open).
    const html = `<!DOCTYPE html><html><head><title>Print QR - ${name}</title><style>
      body { margin:0; padding:20px; display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:100vh; font-family:Arial,sans-serif; }
      .store-name { font-size:18px; font-weight:600; color:#0A2540; margin-bottom:8px; }
      .ext-name { font-size:28px; font-weight:bold; color:#0A2540; margin-bottom:16px; }
      .qr-container { padding:20px; background:white; }
      .qr-container svg { width:200px; height:200px; }
      @media print { body { padding:0; } .qr-container svg { width:250px; height:250px; } }
    </style></head><body>
      <div class="store-name">${storeName}</div>
      <div class="ext-name">${name}</div>
      <div class="qr-container">${svgData}</div>
    </body></html>`;
    printHTMLContent(html, `QR ${name}`);
  };

  const handlePaymentToggle = (methodKey: string, platform: 'pos' | 'mobile' | 'kiosk', enabled: boolean, refKey?: string) => {
    setPaymentMethods((prevRaw: any) => {
      // 키오스크 열을 처음 만지면 지금 보이던 값(= 모바일 값)을 키오스크 값으로 굳히고 그 뒤로 따로 저장한다(utils/paymentChannel)
      const prev = platform === 'kiosk' ? splitKioskFromMobile(prevRaw) : prevRaw;
      const currentMethod = prev[methodKey];
      let newAvailableIn = [...(currentMethod.availableIn || [])];

      if (enabled) {
        if (!newAvailableIn.includes(platform)) {
          newAvailableIn.push(platform);
        }
      } else {
        newAvailableIn = newAvailableIn.filter((p: string) => p !== platform);
      }

      return {
        ...prev,
        [methodKey]: {
          ...currentMethod,
          availableIn: newAvailableIn,
          enabled: newAvailableIn.length > 0
        }
      };
    });
    if (refKey) paymentRefsMap.current.get(refKey)?.triggerSave();
  };

  const handlePaymentSettingChange = (methodKey: string, field: string, value: any) => {
    setPaymentMethods((prev: any) => ({
      ...prev,
      [methodKey]: { ...prev[methodKey], [field]: value }
    }));
  };

  // Per-order-type allow toggle on a payment method. `null` allowed_order_types ≡ all allowed;
  // we materialize the full list on first toggle so unchecking one creates a meaningful restriction.
  // 'reservation' is treated as a virtual order-type for deposit eligibility configuration.
  const handlePaymentOrderTypeToggle = (methodKey: string, orderType: 'dine-in' | 'takeaway' | 'pickup' | 'delivery' | 'reservation', refKey?: string) => {
    setPaymentMethods((prev: any) => {
      const m = prev[methodKey] || {};
      const allTypes = ['dine-in', 'takeaway', 'pickup', 'delivery', 'reservation'];
      const current: string[] = Array.isArray(m.allowed_order_types) && m.allowed_order_types.length > 0
        ? [...m.allowed_order_types]
        : [...allTypes];
      const idx = current.indexOf(orderType);
      let next;
      if (idx >= 0) {
        next = current.filter(t => t !== orderType);
      } else {
        next = [...current, orderType];
      }
      // Empty array would block all order types — disallow. Treat as "no restriction" (delete field).
      const update = { ...m };
      if (next.length === 0 || next.length === allTypes.length) {
        delete update.allowed_order_types;
      } else {
        update.allowed_order_types = next;
      }
      return { ...prev, [methodKey]: update };
    });
    if (refKey) paymentRefsMap.current.get(refKey)?.triggerSave();
  };

  const isOrderTypeAllowed = (method: any, orderType: string): boolean => {
    if (!Array.isArray(method?.allowed_order_types) || method.allowed_order_types.length === 0) return true;
    return method.allowed_order_types.includes(orderType);
  };

  const handlePaymentConfigChange = (methodKey: string, configField: string, value: any) => {
    setPaymentMethods((prev: any) => ({
      ...prev,
      [methodKey]: {
        ...prev[methodKey],
        config: { ...prev[methodKey].config, [configField]: value }
      }
    }));
  };

  // Payment method ordering functions
  const movePaymentMethod = (methodKey: string, direction: 'up' | 'down') => {
    setPaymentOrder(prev => {
      const currentIndex = prev.indexOf(methodKey);
      if (currentIndex === -1) return prev;

      const newIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
      if (newIndex < 0 || newIndex >= prev.length) return prev;

      const newOrder = [...prev];
      [newOrder[currentIndex], newOrder[newIndex]] = [newOrder[newIndex], newOrder[currentIndex]];
      return newOrder;
    });
  };

  const handleSave = async () => {
    console.log('🔄 handleSave called');
    console.log('📊 user?.restaurantId:', user?.restaurantId);

    try {
      // Save all settings to localStorage for operations
      const allSettings = {
        store: storeSettings,
        operations: operationSettings
      };

      localStorage.setItem('storeSettings', JSON.stringify(allSettings));

      // Save table settings
      localStorage.setItem('tableSettings', JSON.stringify(tableSettings));
      localStorage.setItem('tables', JSON.stringify(tables));

      // Trigger storage event for other tabs/components
      window.dispatchEvent(new Event('storage'));

      console.log('✅ localStorage saved');

      // Save store info and payment settings to restaurants table
      if (user?.restaurantId) {
        console.log('📤 Preparing PUT request to /api/restaurants/' + user.restaurantId);

        // Save payment methods - save ALL methods (enabled and disabled)
        // Don't filter out disabled methods - we need to keep them in DB to preserve their config
        const normalizedPaymentMethods: any = {};
        if (paymentMethods) {
          Object.keys(paymentMethods).forEach((key) => {
            // Skip the _order key when copying payment methods
            if (key === '_order') return;
            // Save all methods with their current state (enabled or disabled)
            normalizedPaymentMethods[key] = paymentMethods[key];
          });
          // Save the payment order
          normalizedPaymentMethods._order = paymentOrder;
        }

        const requestBody = {
          name: storeSettings.name,
          phone: storeSettings.phone,
          telephone: storeSettings.telephone,
          email: storeSettings.email,
          address: storeSettings.address,
          address_line_2: storeSettings.address_line_2,
          delivery_address: storeSettings.delivery_address.trim() || null,
          city: storeSettings.city,
          state: storeSettings.state,
          postal_code: storeSettings.postalCode,
          country: storeSettings.country,
          logo_url: storeSettings.logo,
          payment_settings: normalizedPaymentMethods,
          operation_settings: operationSettings,
          table_settings: tableSettings,
          mobile_settings: mobileSettings,
          currency: currencySettings.currency,
          cash_rounding: currencySettings.cashRounding,
          rounding_apply_to: currencySettings.roundingApplyTo,
          kitchen_item_merge: { time_limit: itemMergeTimeLimit, max_count: itemMergeMaxCount },
          // 2026-06-25 Lock① (thefire kitchenPrinter wipe): printer_settings 가 DB 에서
          // 완전히 로드되기 전(printerSettingsLoading)에는 저장 payload 에서 제외한다. 무관한
          // AutoSaveField(결제 토글 등)가 로드 완료 전에 handleSave 를 발동하면, 화면 초기
          // 기본값(올-off kitchenPrinter)이 그대로 PUT 돼 운영 프린터 설정을 덮어쓰던 사고의
          // 근본 차단. 로드 완료 후에는 state 가 DB 값과 동일하므로 포함해도 안전하다.
          // 2026-06-26 (item 7): 로드 실패(printerSettingsError)도 동일하게 제외 —
          // localStorage 폴백은 비권위적이라 운영 DB 를 덮어쓰면 안 됨.
          // 2026-11-10 자물쇠④ «프린터 설정 기기»: 이 기기에서 프린터 설정을 바꿀 수 없으면(설정 기기 아님·확인 안 함·직원)
          // 어떤 저장에도 printer_settings 를 싣지 않는다 — 다른 기기의 결제 토글 저장이 예전에 불러온 프린터 설정을 되돌리던 길.
          ...((printerSettingsLoading || printerSettingsError || !printerEditable) ? {} : {
            printer_device: printerDevicePayload(),
            printer_settings: {
              printerMode: printerMode,
              billPrinter: printerSettings.billPrinter,
              kitchenPrinter: printerSettings.kitchenPrinter,
              kitchenStationPrinters: printerSettings.kitchenStationPrinters,
              workstations: printerSettings.workstations || [],  // CRITICAL: was missing — every AutoSaveField save wiped workstations from DB
              consolidatedOrderTicket: (printerSettings as any).consolidatedOrderTicket || { enabled: false, method: 'qztray', address: '', autoPrint: false },
              emergencyMode: !!(printerSettings as any).emergencyMode,
              emergencyEnabledAt: (printerSettings as any).emergencyEnabledAt || null,
              // 2026-07-09: Print Format (store-level). Missing = 'auto'.
              printFormat: (printerSettings as any).printFormat || 'auto',
              receiptSettings: receiptSettings
            }
          })
        };
        if (printerSettingsLoading || printerSettingsError) {
          console.warn('⏳ [Lock①] printer_settings not loaded (loading/error) — excluded from save to protect live printer config');
        } else if (!printerEditable) {
          console.warn('🔒 [Lock④] printer_settings excluded — this device is not the printer setup device (or view-only)');
        }

        console.log('📦 Request body (first 500 chars):', JSON.stringify(requestBody).substring(0, 500));
        console.log('💳 Payment settings being saved:', JSON.stringify(paymentMethods).substring(0, 300));
        console.log('⚙️ Operation settings being saved:', JSON.stringify(operationSettings));
        console.log('💰 Currency settings being saved:', {
          currency: currencySettings.currency,
          cashRounding: currencySettings.cashRounding,
          roundingApplyTo: currencySettings.roundingApplyTo
        });

        const token = getAuthToken();
        console.log('🔑 Auth token length:', token?.length || 0);
        console.log('👤 User restaurantId:', user.restaurantId);
        console.log('📡 Sending PUT request to:', `/api/store/settings?restaurantId=${user.restaurantId}`);

        const response = await fetch(`/api/store/settings?restaurantId=${user.restaurantId}&_t=${Date.now()}`, {
          method: 'PUT',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify(requestBody)
        });

        console.log('📨 Response received:', response.status, response.statusText);
        console.log('📨 Response headers:', Object.fromEntries(response.headers.entries()));

        if (!response.ok) {
          const errorText = await response.text();
          console.error('❌ Failed to save store info to database. Status:', response.status, 'Error:', errorText);
          console.error('❌ Full error response:', errorText);
          setSaveStatus({ type: 'error', message: `Failed to save settings to database (${response.status}: ${response.statusText})` });

          // Auto-clear error message after 8 seconds
          setTimeout(() => {
            setSaveStatus(null);
          }, 8000);
          return;
        }

        const result = await response.json();
        console.log('✅ Database save successful:', result);
        if (result && result.printerSettingsSkipped) handlePrinterSettingsSkipped();

        // Update StoreContext with new operation settings (including currency settings)
        console.log('🔄 Updating StoreContext with new operation settings');
        updateSettings({
          store: storeSettings,
          operations: {
            ...operationSettings,
            currency: currencySettings.currency,
            cashRounding: currencySettings.cashRounding || 0.05,
            roundingApplyTo: currencySettings.roundingApplyTo
          }
        });

        // Reload data from DB to verify it was saved correctly
        console.log('🔄 Reloading settings from DB to verify...');
        const verifyResponse = await fetch(`/api/restaurants/${user.restaurantId}`);
        if (verifyResponse.ok) {
          const verifyData = await verifyResponse.json();
          const verifyRestaurant = verifyData.data || verifyData;
          if (verifyRestaurant.payment_settings) {
            console.log('✅ Verified payment settings from DB:', JSON.stringify(verifyRestaurant.payment_settings).substring(0, 200));
            setPaymentMethods(verifyRestaurant.payment_settings);
          } else {
            console.log('⚠️  Payment settings not found in DB after save!');
          }

          // Reload currency settings from DB
          console.log('✅ Verified currency settings from DB:', {
            currency: verifyRestaurant.currency,
            cash_rounding: verifyRestaurant.cash_rounding,
            rounding_apply_to: verifyRestaurant.rounding_apply_to
          });
          setCurrencySettings({
            currency: verifyRestaurant.currency || 'MYR',
            cashRounding: verifyRestaurant.cash_rounding !== null && verifyRestaurant.cash_rounding !== undefined ? parseFloat(verifyRestaurant.cash_rounding) : null,
            roundingApplyTo: verifyRestaurant.rounding_apply_to || 'cash_only'
          });
        }
      } else {
        console.log('⚠️  No restaurantId found, skipping database save');
      }

      // Sync printer settings to localStorage for billPrint.js
      localStorage.setItem('printerMode', printerMode);
      localStorage.setItem('printerSettings', JSON.stringify(printerSettings));
      localStorage.setItem('receiptSettings', JSON.stringify(receiptSettings));

      // 성공 시 알림 없이 처리 (UI 디자인 가이드 준수)
      setHasChanges(false);
      setSaveStatus(null);
      console.log('✅ Save completed successfully');
    } catch (error) {
      console.error('❌ Error saving settings:', error);
      setSaveStatus({ type: 'error', message: 'Failed to save settings' });

      // Auto-clear error message after 8 seconds
      setTimeout(() => {
        setSaveStatus(null);
      }, 8000);
    }
  };

  const handleSaveMembership = async () => {
    if (!user?.restaurantId) return;

    try {
      const token = getAuthToken();
      const response = await fetch(`/api/membership/settings/${user.restaurantId}`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(membershipSettings)
      });

      if (!response.ok) {
        throw new Error('Failed to save membership settings');
      }

      // 성공 시 알림 없이 처리 (UI 디자인 가이드 준수)
      setHasChanges(false);
      setSaveStatus(null);
    } catch (error) {
      console.error('Failed to save membership settings:', error);
      setSaveStatus({ type: 'error', message: 'Failed to save membership settings' });

      setTimeout(() => {
        setSaveStatus(null);
      }, 8000);
    }
  };

  // Keep saveCallbackRef updated with latest save function
  saveCallbackRef.current = async () => {
    try {
      if (activeTab === 'membership') {
        await handleSaveMembership();
      } else {
        await handleSave();
      }
      setAutoSaveStatus('saved');
      setTimeout(() => setAutoSaveStatus('idle'), 3000);
    } catch (e) {
      setAutoSaveStatus('error');
      setTimeout(() => setAutoSaveStatus('idle'), 5000);
    }
  };

  // Page header title — defaults to "Store Settings" for the 3 core RA tabs (and the BG/FG branch).
  // Sub-pages (Payment / Printer / KitchenStations / MobileOrder / Reservation / Membership) get
  // their own title so the standalone landing reads as a dedicated page, not as a tab.
  const PAGE_TITLE_BY_TAB: Partial<Record<TabType, string>> = {
    payment: 'Payment Methods',
    printer: 'Printer',
    kitchenStations: 'Kitchen Stations',
    mobileOrder: t('settings:settingsPage.mobileCards.pageTitle', 'Mobile Order'),
    kiosk: 'Kiosk',
    reservation: 'Reservation',
    membership: 'Membership'
  };
  const pageTitle = PAGE_TITLE_BY_TAB[activeTab] || t('common:nav.storeSettings', 'Store Settings');

  return (
    <>
      <SettingsContainer>
        <PageHeader title={pageTitle} />

        <Content>

          {/* Tab bar shows only the 3 core tabs for Restaurant Admin (Store Info / Operations / Managers).
              Other sections (Payment, Printer, KitchenStations, MobileOrder, Reservation, Membership)
              are accessed via dedicated sidebar entries — when those URLs are active, the tab bar hides
              entirely so each section looks like a standalone page. */}
          {(() => {
            const CORE_RA_TABS: TabType[] = ['store', 'operations', 'managers'];
            const showTabs = CORE_RA_TABS.includes(activeTab);
            if (!showTabs) return null;
            return (
              <TabContainer>
                {(
                  <>
                    <Tab active={activeTab === 'store'} onClick={() => handleTabChange('store')}>
                      {t('settings:ui.settings.tabStore')}
                    </Tab>
                    <Tab active={activeTab === 'operations'} onClick={() => handleTabChange('operations')}>
                      {t('settings:ui.settings.tabOperations')}
                    </Tab>
                    <Tab active={activeTab === 'managers'} onClick={() => handleTabChange('managers')}>
                      {t('settings:ui.settings.tabManagers')}
                    </Tab>
                  </>
                )}
              </TabContainer>
            );
          })()}


          {activeTab === 'payment' && (
            <>
            <SettingsCard>
              <CardTitle>{t('settings:settingsPage.paymentMethods')}</CardTitle>
              <p style={{ color: '#4B5563', marginBottom: '24px', fontSize: '14px' }}>
                Configure payment methods for POS Terminal and Mobile Order
              </p>

              {!paymentMethods ? (
                <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
                  Loading payment settings...
                </div>
              ) : paymentOrder.map((key, index) => {
                const method = paymentMethods[key];
                if (!method || typeof method !== 'object' || key === '_order') return null;
                return (
                <PaymentMethodCard key={key}>
                  <div style={{ marginBottom: method.enabled ? '16px' : '0' }}>
                    {/* Header Row: Order buttons + Title on left, Checkboxes on right */}
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: method.enabled ? '16px' : '0',
                      flexWrap: 'wrap',
                      gap: '8px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`${key}-order`, h); }} onSave={handleSave} type="list">
                          <OrderControls
                            onMoveUp={() => { movePaymentMethod(key, 'up'); paymentRefsMap.current.get(`${key}-order`)?.triggerSave(); }}
                            onMoveDown={() => { movePaymentMethod(key, 'down'); paymentRefsMap.current.get(`${key}-order`)?.triggerSave(); }}
                            disableUp={index === 0}
                            disableDown={index === paymentOrder.length - 1}
                          />
                        </AutoSaveField>
                        <ToggleLabel>{method.label}</ToggleLabel>
                      </div>

                      <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
                        {/* POS Terminal Toggle */}
                        {!['counter', 'online'].includes(key) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{
                            fontSize: '13px',
                            fontWeight: '500',
                            color: method.availableIn?.includes('pos') ? '#0A2540' : '#4B5563',
                            whiteSpace: 'nowrap'
                          }}>
                            POS
                          </span>
                          <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`${key}-pos`, h); }} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={method.availableIn?.includes('pos') || false}
                              onChange={(e) => handlePaymentToggle(key, 'pos', e.target.checked, `${key}-pos`)}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </div>
                        )}

                        {/* Mobile Orders Toggle */}
                        {!['cash', 'card', 'staffMeal'].includes(key) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{
                            fontSize: '13px',
                            fontWeight: '500',
                            color: method.availableIn?.includes('mobile') ? '#0A2540' : '#4B5563',
                            whiteSpace: 'nowrap'
                          }}>
                            Mobile
                          </span>
                          <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`${key}-mobile`, h); }} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={method.availableIn?.includes('mobile') || false}
                              onChange={(e) => handlePaymentToggle(key, 'mobile', e.target.checked, `${key}-mobile`)}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </div>
                        )}

                        {/* Kiosk Toggle — 등록된 매장 태블릿. 따로 정하기 전까지 모바일과 같다(utils/paymentChannel) */}
                        {mobileSettings.kiosk_enabled && !KIOSK_HIDDEN_METHODS.includes(key) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }} title={t('settings:settingsPage.kioskDevices.columnHint')}>
                          <span style={{
                            fontSize: '13px',
                            fontWeight: '500',
                            color: methodOpenIn(paymentMethods, key, 'kiosk') ? '#0A2540' : '#4B5563',
                            whiteSpace: 'nowrap'
                          }}>
                            Kiosk
                          </span>
                          <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`${key}-kiosk`, h); }} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={methodOpenIn(paymentMethods, key, 'kiosk')}
                              onChange={(e) => handlePaymentToggle(key, 'kiosk', e.target.checked, `${key}-kiosk`)}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Per-order-type filter for mobile-enabled methods.
                      Progressive disclosure: only renders when Mobile = ON. Chips hidden for order types
                      the restaurant has disabled (operation_settings.orderTypes), so operators don't see
                      orphan options. All-on (or all-off) = no restriction stored (back-compat). */}
                  {method.availableIn?.includes('mobile') && !['cash', 'card', 'staffMeal'].includes(key) && (() => {
                    // Order types + reservation (deposit). Reservation appears when reservationEnabled —
                    // currently informational (deposit flow not yet wired) but operator can pre-configure
                    // which payment methods will be eligible once deposit lands.
                    type ChipKey = 'dine-in' | 'takeaway' | 'pickup' | 'delivery' | 'reservation';
                    const orderTypeChips: Array<{ key: ChipKey; label: string; enabled: boolean }> = [
                      { key: 'dine-in',     label: 'Dine In',     enabled: !!operationSettings.orderTypes?.dineIn },
                      { key: 'takeaway',    label: 'Takeaway',    enabled: !!operationSettings.orderTypes?.takeaway },
                      { key: 'pickup',      label: 'Pickup',      enabled: !!operationSettings.orderTypes?.pickup },
                      { key: 'delivery',    label: 'Delivery',    enabled: !!operationSettings.orderTypes?.delivery },
                      { key: 'reservation', label: 'Reservation', enabled: !!reservationEnabled }
                    ].filter(c => c.enabled);
                    if (orderTypeChips.length === 0) return null;
                    return (
                      <div style={{
                        borderTop: '1px solid #C7CED6',
                        paddingTop: '14px',
                        marginTop: '14px',
                        marginBottom: '18px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                      }}>
                        <div style={{ fontSize: '12px', color: '#4B5563', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                          Available order types
                          <span
                            style={{ marginLeft: '6px', color: '#6B7280', fontWeight: 400, textTransform: 'none', letterSpacing: 0, cursor: 'help' }}
                            title="Leave all selected to allow this method for every mobile order type. External QR scans inherit the pinned order type's settings — no separate config. Reservation deposits are not yet collected by this system."
                          >ⓘ</span>
                        </div>
                        <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`${key}-ot`, h); }} onSave={handleSave} type="toggle">
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            {orderTypeChips.map(c => {
                              const active = isOrderTypeAllowed(method, c.key);
                              return (
                                <button type="button"
                                  key={c.key}
                                  type="button"
                                  onClick={() => handlePaymentOrderTypeToggle(key, c.key, `${key}-ot`)}
                                  aria-pressed={active}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '6px 12px',
                                    borderRadius: '999px',
                                    border: '1px solid ' + (active ? '#635BFF' : '#C7CED6'),
                                    background: active ? '#F0EFFF' : '#F9FAFB',
                                    color: active ? '#635BFF' : '#4B5563',
                                    fontSize: '13px',
                                    fontWeight: 500,
                                    cursor: 'pointer',
                                    transition: 'all 0.15s'
                                  }}
                                >
                                  {active ? '✓' : ''} {c.label}
                                </button>
                              );
                            })}
                          </div>
                        </AutoSaveField>
                      </div>
                    );
                  })()}

                  {/* Card - POS only, no PG config needed (online payments use Online Payment method) */}

                  {/* Card Settings — 취급 카드 지정 + 필수 여부 (2026-07-24: 이월렛과 동일 구조로 통일) */}
                  {key === 'card' && method.enabled && (
                    <div style={{ borderTop: '1px solid #C7CED6', paddingTop: '16px' }}>
                      {/* 취급 카드 종류 — 미지정이면 기본 5종이 결제화면에 그대로 표시(기존 동작 유지) */}
                      <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540' }}>
                        {t('settings:settingsPage.acceptedCards', { defaultValue: 'Accepted card types' })}
                      </div>
                      <div style={{ fontSize: '12px', color: '#6B7C93', marginTop: '2px', marginBottom: '10px' }}>
                        {t('settings:settingsPage.acceptedCardsHint', { defaultValue: 'Select the card types you accept. Pick one and it is tagged automatically at payment; pick two or more and the cashier chooses at checkout. Leave all unselected to show the default list.' })}
                      </div>
                      <AutoSaveField ref={acceptedCardsRef} onSave={handleSave} type="toggle">
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                          {CARD_TYPE_OPTIONS.map(opt => {
                            const list: string[] = Array.isArray(method.acceptedTypes) ? method.acceptedTypes : [];
                            const on = list.includes(opt.k);
                            return (
                              <button
                                key={opt.k}
                                type="button"
                                aria-pressed={on}
                                onClick={() => {
                                  const next = on ? list.filter((x: string) => x !== opt.k) : [...list, opt.k];
                                  handlePaymentSettingChange(key, 'acceptedTypes', next);
                                  acceptedCardsRef.current?.triggerSave();
                                }}
                                style={{
                                  padding: '8px 14px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600,
                                  border: on ? '1px solid #635BFF' : '1px solid #C7CED6',
                                  background: on ? '#635BFF' : '#FFFFFF', color: on ? '#FFFFFF' : '#425466',
                                }}
                              >
                                {on ? '\u2713 ' : ''}{opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </AutoSaveField>

                      {/* 필수 여부 — 구 키 requireCardType 을 계속 쓴다(기존 매장 설정 보존) */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginTop: '16px' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540' }}>
                            {t('settings:settingsPage.requireCardType', { defaultValue: 'Require card type selection' })}
                          </div>
                          <div style={{ fontSize: '12px', color: '#6B7C93', marginTop: '2px' }}>
                            {t('settings:settingsPage.requireCardTypeHint', { defaultValue: 'When on, the cashier must pick a card type before completing a card payment. If you accept only one card type, it is filled in automatically.' })}
                          </div>
                        </div>
                        <AutoSaveField ref={requireCardTypeRef} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={typeof method.requireType === 'boolean' ? method.requireType : !!method.requireCardType}
                              onChange={(e) => {
                                // 구·신 키를 함께 기록 — 이전 버전 번들(SW 캐시)이 남아 있어도 동작 동일
                                handlePaymentSettingChange(key, 'requireType', e.target.checked);
                                handlePaymentSettingChange(key, 'requireCardType', e.target.checked);
                                requireCardTypeRef.current?.triggerSave();
                              }}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                        </AutoSaveField>
                      </div>

                      {/* 카드 단말기 연동(GHL ECR, 2026-10-01) — payment_settings.card.terminal */}
                      <AutoSaveField ref={cardTerminalRef} onSave={handleSave} type="toggle">
                        <CardTerminalSettings
                          value={method.terminal}
                          restaurantId={user?.restaurantId}
                          onChange={(next, saveNow) => {
                            handlePaymentSettingChange(key, 'terminal', next);
                            if (saveNow) cardTerminalRef.current?.triggerSave();
                          }}
                          toggle={(checked, onToggle) => (
                            <ToggleSwitch>
                              <ToggleInput type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
                              <ToggleSlider />
                            </ToggleSwitch>
                          )}
                        />
                      </AutoSaveField>
                    </div>
                  )}

                  {/* E-Wallet Settings - QR Code Image */}
                  {key === 'ewallet' && method.enabled && (
                    <div style={{ borderTop: '1px solid #C7CED6', paddingTop: '16px' }}>
                      <AutoSaveField ref={ewalletQrRef} onSave={handleSave} type="image">
                        <ImageUploadDropzone
                          value={method.qrImage || ''}
                          onChange={(base64) => { handlePaymentSettingChange(key, 'qrImage', base64); ewalletQrRef.current?.triggerSave(); }}
                          label="E-Wallet QR Code"
                          helpText="Upload your e-wallet QR code image for customers to scan and make payment (TNG, GrabPay, Boost, etc.)"
                          changeButtonText="Change QR Code"
                          removeButtonText="Remove QR Code"
                          imageAltText="E-Wallet QR Code"
                        />
                      </AutoSaveField>
                      {/* 2026-07-23: 취급 이월렛 지정(몰 매출보고 tng 구분용). 1개 선택=주문 시 자동 태깅(캐셔 선택 불필요),
                          2개 이상=결제 시 캐셔가 선택. 미선택=서브타입 캡처 안 함(기존 동작). */}
                      <div style={{ marginTop: '16px' }}>
                        <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540' }}>
                          {t('settings:settingsPage.acceptedEwallets', { defaultValue: 'Accepted e-wallets' })}
                        </div>
                        <div style={{ fontSize: '12px', color: '#6B7C93', marginTop: '2px', marginBottom: '10px' }}>
                          {t('settings:settingsPage.acceptedEwalletsHint', { defaultValue: 'Select the e-wallets you accept. Pick one and it is tagged automatically at payment; pick two or more and the cashier chooses at checkout. Used to report Touch ‘n Go separately for mall sales.' })}
                        </div>
                        <AutoSaveField ref={requireEwalletTypeRef} onSave={handleSave} type="toggle">
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            {EWALLET_TYPE_OPTIONS.map(opt => {
                              const list: string[] = Array.isArray(method.acceptedTypes) ? method.acceptedTypes : [];
                              const on = list.includes(opt.k);
                              return (
                                <button
                                  key={opt.k}
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => {
                                    const next = on ? list.filter((x: string) => x !== opt.k) : [...list, opt.k];
                                    handlePaymentSettingChange(key, 'acceptedTypes', next);
                                    requireEwalletTypeRef.current?.triggerSave();
                                  }}
                                  style={{
                                    padding: '8px 14px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600,
                                    border: on ? '1px solid #635BFF' : '1px solid #C7CED6',
                                    background: on ? '#635BFF' : '#FFFFFF', color: on ? '#FFFFFF' : '#425466',
                                  }}
                                >
                                  {on ? '✓ ' : ''}{opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </AutoSaveField>
                      </div>

                      {/* 필수 여부 — 카드와 동일. 기본 true(도입 전 동작 = 2개 이상이면 무조건 필수) */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginTop: '16px' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540' }}>
                            {t('settings:settingsPage.requireEwalletType', { defaultValue: 'Require e-wallet type selection' })}
                          </div>
                          <div style={{ fontSize: '12px', color: '#6B7C93', marginTop: '2px' }}>
                            {t('settings:settingsPage.requireEwalletTypeHint', { defaultValue: 'When on, the cashier must pick an e-wallet type before completing the payment. If you accept only one e-wallet, it is filled in automatically.' })}
                          </div>
                        </div>
                        <AutoSaveField ref={requireEwalletToggleRef} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={typeof method.requireType === 'boolean' ? method.requireType : true}
                              onChange={(e) => { handlePaymentSettingChange(key, 'requireType', e.target.checked); requireEwalletToggleRef.current?.triggerSave(); }}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                        </AutoSaveField>
                      </div>
                    </div>
                  )}

                  {/* Bank Transfer Settings */}
                  {key === 'bankTransfer' && method.enabled && (
                    <div style={{ borderTop: '1px solid #C7CED6', paddingTop: '16px' }}>
                      <FormGroup>
                        <Label>{t('settings:settingsPage.bankName')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <Input type="text" placeholder="e.g., Maybank, CIMB, Public Bank"
                            value={method.bankName || ''}
                            onChange={(e) => handlePaymentSettingChange(key, 'bankName', e.target.value)} />
                        </AutoSaveField>
                      </FormGroup>
                      <FormGroup>
                        <Label>{t('settings:settingsPage.accountNumber')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <Input type="text" placeholder="Enter Bank Account Number"
                            value={method.accountNumber || ''}
                            onChange={(e) => handlePaymentSettingChange(key, 'accountNumber', e.target.value)} />
                        </AutoSaveField>
                      </FormGroup>
                      <FormGroup>
                        <Label>{t('settings:settingsPage.accountName')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <Input type="text" placeholder="Enter Account Holder Name"
                            value={method.accountName || ''}
                            onChange={(e) => handlePaymentSettingChange(key, 'accountName', e.target.value)} />
                        </AutoSaveField>
                      </FormGroup>
                    </div>
                  )}

                  {/* Staff Meal Info */}
                  {key === 'staffMeal' && method.enabled && (
                    <div style={{ borderTop: '1px solid #C7CED6', paddingTop: '16px' }}>
                      <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: '1.5' }}>
                        Staff meals are recorded at full price but excluded from revenue reports.
                        Use this in POS when processing staff meals to keep accurate records.
                      </div>
                      {/* 스탭밀 한도 (2026-12-11 · docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §1-1) — 넘는 금액은 직원이 결제(일반 매출) */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginTop: '14px' }}>
                        <FormGroup>
                          <Label>{t('settings:settingsPage.staffMealLimitType', 'Staff meal limit')}</Label>
                          <AutoSaveField onSave={handleSave} type="select">
                            <Select value={method.limit?.mode || 'none'}
                              onChange={(e) => handlePaymentSettingChange(key, 'limit', { mode: e.target.value, amount: Number(method.limit?.amount) || 0 })}>
                              <option value="none">{t('settings:settingsPage.staffMealLimitNone', 'No limit')}</option>
                              <option value="per_meal">{t('settings:settingsPage.staffMealLimitPerMeal', 'Per person per meal')}</option>
                              <option value="per_day">{t('settings:settingsPage.staffMealLimitPerDay', 'Per person per day')}</option>
                            </Select>
                          </AutoSaveField>
                        </FormGroup>
                        {method.limit?.mode && method.limit.mode !== 'none' && (
                          <FormGroup>
                            <Label>{t('settings:settingsPage.staffMealLimitAmount', 'Limit amount')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <Input type="number" min="0" step="0.01" inputMode="decimal"
                                value={method.limit?.amount ?? ''}
                                onChange={(e) => handlePaymentSettingChange(key, 'limit', { mode: method.limit?.mode || 'none', amount: e.target.value === '' ? '' : Number(e.target.value) })} />
                            </AutoSaveField>
                          </FormGroup>
                        )}
                      </div>
                      {method.limit?.mode && method.limit.mode !== 'none' && (
                        <div style={{ fontSize: '12px', color: '#4B5563', lineHeight: '1.5', marginTop: '6px' }}>
                          {t('settings:settingsPage.staffMealLimitHint', 'Staff pick their name from the staff list at POS. Anything above the limit is paid by the staff member (cash, card or e-wallet) and counted as normal sales.')}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Online Payment Settings */}
                  {key === 'online' && method.enabled && (
                    <div style={{ borderTop: '1px solid #C7CED6', paddingTop: '16px' }}>
                      <FormGroup>
                        <Label>{t('settings:settingsPage.paymentProvider')}</Label>
                        <AutoSaveField onSave={handleSave} type="select">
                          <Select value={method.provider || 'stripe'}
                            onChange={(e) => handlePaymentSettingChange(key, 'provider', e.target.value)}>
                            <option value="stripe">{t('settings:settingsPage.stripe')}</option>
                            <option value="paypal">{t('settings:settingsPage.paypal')}</option>
                            <option value="both">{t('settings:settingsPage.bothStripePaypal')}</option>
                          </Select>
                        </AutoSaveField>
                      </FormGroup>

                      {(method.provider === 'stripe' || method.provider === 'both') && (
                        <>
                          <FormGroup>
                            <Label>{t('settings:settingsPage.stripePublicKey')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <Input type="text" placeholder="pk_live_..."
                                value={method.config?.stripePublicKey || ''}
                                onChange={(e) => handlePaymentConfigChange(key, 'stripePublicKey', e.target.value)} />
                            </AutoSaveField>
                          </FormGroup>
                          <FormGroup>
                            <Label>{t('settings:settingsPage.stripeSecretKey')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <Input type="password" placeholder="sk_live_..."
                                value={method.config?.stripeSecretKey || ''}
                                onChange={(e) => handlePaymentConfigChange(key, 'stripeSecretKey', e.target.value)} />
                            </AutoSaveField>
                          </FormGroup>
                        </>
                      )}

                      {(method.provider === 'paypal' || method.provider === 'both') && (
                        <>
                          <FormGroup>
                            <Label>{t('settings:settingsPage.paypalClientId')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <Input type="text" placeholder="Enter PayPal Client ID"
                                value={method.config?.paypalClientId || ''}
                                onChange={(e) => handlePaymentConfigChange(key, 'paypalClientId', e.target.value)} />
                            </AutoSaveField>
                          </FormGroup>
                          <FormGroup>
                            <Label>{t('settings:settingsPage.paypalClientSecret')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <Input type="password" placeholder="Enter PayPal Client Secret"
                                value={method.config?.paypalClientSecret || ''}
                                onChange={(e) => handlePaymentConfigChange(key, 'paypalClientSecret', e.target.value)} />
                            </AutoSaveField>
                          </FormGroup>
                        </>
                      )}
                    </div>
                  )}

                  {/* FPX removed - absorbed into Online Payment */}
                </PaymentMethodCard>
                );
              })}

            </SettingsCard>
            </>
          )}

          {activeTab === 'store' && (
            <>
              {/* Section banner — explains the Bill vs Invoice split so users know where each field lands. */}
              <div style={{
                background: '#F0F4FF', border: '1px solid #C7D2FE', borderRadius: 8,
                padding: '12px 16px', marginBottom: 16, fontSize: 13, color: '#3730A3'
              }}>
                <strong>{t('settings:settingsPage.storeInfoBannerTitle', 'Store info — printed on customer bills/receipts')}</strong>
                <div style={{ marginTop: 4, color: '#4F46E5' }}>
                  {t('settings:settingsPage.storeInfoBannerDesc', 'Your customer-facing brand. For company/legal info shown on invoices, edit Company Information.')}
                </div>
              </div>
              <SettingsGrid>
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.basicInformation')}</CardTitle>
                <FormGroup>
                  <Label>{t('settings:settingsPage.storeName', 'Store / Brand Name')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <Input type="text" value={storeSettings.name}
                      onChange={(e) => setStoreSettings(prev => ({ ...prev, name: e.target.value }))}
                      placeholder="K-Dine Korean BBQ" />
                  </AutoSaveField>
                  <HelpText>{t('settings:settingsPage.storeNameHelp', 'The customer-facing brand printed at the top of bills and shown in mobile orders.')}</HelpText>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.telephone', 'Store Telephone (for bills)')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <PhoneInput value={storeSettings.telephone}
                      onChange={(value) => setStoreSettings(prev => ({ ...prev, telephone: value }))}
                      defaultCountry={storeSettings.country} />
                  </AutoSaveField>
                  <HelpText>{t('settings:settingsPage.telephoneHelp', 'Landline shown on bills/receipts. Leave empty to hide.')}</HelpText>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.mobilePhone', 'Mobile Phone (for POS notifications)')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <PhoneInput value={storeSettings.phone}
                      onChange={(value) => setStoreSettings(prev => ({ ...prev, phone: value }))}
                      defaultCountry={storeSettings.country} />
                  </AutoSaveField>
                  <HelpText>{t('settings:settingsPage.mobilePhoneHelp', 'Used for system notifications only. Never printed on bills.')}</HelpText>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.email')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <Input type="email" value={storeSettings.email}
                      onChange={(e) => setStoreSettings(prev => ({ ...prev, email: e.target.value }))}
                      placeholder="contact@foodcourt.com" />
                  </AutoSaveField>
                </FormGroup>

                <AutoSaveField ref={storeLogoRef} onSave={handleSave} type="image">
                  <ImageUploadDropzone value={storeSettings.logo}
                    onChange={(base64) => { setStoreSettings(prev => ({ ...prev, logo: base64 })); storeLogoRef.current?.triggerSave(); }}
                    label={t('settings:ui.settings.brandLogo')}
                    helpText={t('settings:ui.settings.brandLogoHelp')}
                    changeButtonText={t('settings:ui.settings.changeLogo')} removeButtonText={t('settings:ui.settings.removeLogo')} imageAltText={t('settings:ui.settings.brandLogo')} />
                </AutoSaveField>
              </SettingsCard>

              <SettingsCard>
                <CardTitle>{t('settings:settingsPage.location')}</CardTitle>
                {/*
                  Unified address input — same `<AddressFields>` component used
                  across Admin/Manager/Brand/Foodcourt/Suppliers pages, so the
                  6 canonical fields (line1, line2, city, state, postal, ISO
                  country) stay 1:1 with the DB columns. Edits are persisted
                  via the existing handleSave with a 600 ms debounce so each
                  keystroke does not hammer the API.
                */}
                <AddressFields
                  value={{
                    address: storeSettings.address,
                    address_line_2: storeSettings.address_line_2,
                    city: storeSettings.city,
                    state: storeSettings.state,
                    postal_code: storeSettings.postalCode,
                    country: storeSettings.country
                  }}
                  onChange={(addr) => {
                    const newCountry = (addr.country || '').toUpperCase();
                    const next: StoreSettings = {
                      ...storeSettings,
                      address: addr.address || '',
                      address_line_2: addr.address_line_2 || '',
                      city: addr.city || '',
                      state: addr.state || '',
                      postalCode: addr.postal_code || '',
                      country: newCountry
                    };
                    setStoreSettings(next);
                    setHasChanges(true);
                    if (newCountry !== storeSettings.country) {
                      const countryInfo = COUNTRIES.find(c => c.code === newCountry);
                      if (countryInfo) setOperationSettings(prev => ({ ...prev, timeZone: countryInfo.timezone }));
                    }
                    if (addressSaveTimerRef.current) clearTimeout(addressSaveTimerRef.current);
                    addressSaveTimerRef.current = setTimeout(() => { handleSave(); }, 600);
                  }}
                  defaultCountry={storeSettings.country || 'MY'}
                />

                {/* 발주 배송지 — 매장 주소와 같으면 NULL, 다르면 별도 textarea */}
                <div style={{ marginTop: 18, paddingTop: 18, borderTop: '1px solid #F1F5F9' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#0A2540' }}>
                    <input
                      type="checkbox"
                      checked={!storeSettings.delivery_address || !storeSettings.delivery_address.trim()}
                      onChange={(e) => {
                        const useStore = e.target.checked;
                        setStoreSettings(prev => ({ ...prev, delivery_address: useStore ? '' : (prev.delivery_address || prev.address || '') }));
                        setHasChanges(true);
                        if (addressSaveTimerRef.current) clearTimeout(addressSaveTimerRef.current);
                        addressSaveTimerRef.current = setTimeout(() => { handleSave(); }, 600);
                      }}
                      style={{ width: 16, height: 16, accentColor: '#635BFF' }}
                    />
                    {t('settings:settingsPage.deliveryUseStore', 'Use store address as delivery address')}
                  </label>

                  {storeSettings.delivery_address && storeSettings.delivery_address.trim() && (
                    <div style={{ marginTop: 10 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                        {t('settings:settingsPage.deliveryAddress', 'Delivery address')}
                      </div>
                      <textarea
                        value={storeSettings.delivery_address}
                        onChange={(e) => {
                          setStoreSettings(prev => ({ ...prev, delivery_address: e.target.value }));
                          setHasChanges(true);
                          if (addressSaveTimerRef.current) clearTimeout(addressSaveTimerRef.current);
                          addressSaveTimerRef.current = setTimeout(() => { handleSave(); }, 600);
                        }}
                        placeholder={t('settings:settingsPage.deliveryAddressPlaceholder', 'Warehouse / branch address (only if different from store)') as string}
                        rows={3}
                        style={{
                          width: '100%',
                          padding: '12px 16px',
                          border: '1px solid #C7CED6',
                          borderRadius: 8,
                          fontSize: 13,
                          fontFamily: 'inherit',
                          resize: 'vertical',
                          outline: 'none'
                        }}
                      />
                    </div>
                  )}
                </div>
              </SettingsCard>
              </SettingsGrid>

              {/* Brand (read-only) */}
              {brandInfo.brand_id && (
                <SettingsCard style={{ marginTop: '24px' }}>
                  <CardTitle>{t('settings:settingsPage.brand')}</CardTitle>
                  <FormGroup>
                    <div style={{
                      padding: '12px 16px',
                      background: '#F4F6F9',
                      borderRadius: '6px',
                      fontSize: '14px',
                      color: '#0A2540',
                      border: '1px solid #C7CED6'
                    }}>
                      {brandInfo.brand_name || '-'}
                    </div>
                  </FormGroup>
                </SettingsCard>
              )}

            </>
          )}

          {activeTab === 'operations' && (
            <>
              <SettingsGrid style={{ alignItems: 'stretch' }}>
              {/* 2026-10-04 Irene «빈 영역이 왜 이렇게 많아? 높이 비슷한 아이들을 같은 행으로» — 1440 폭 실측 높이로 짝지음:
                  운영시간(332)·주문설정(354) / 영업시간·라스트오더(214)·휴게시간(178) / 세금·봉사료(319)·개시시재(253) / 관리자 PIN(630) 한 줄 전체.
                  행 안 카드는 같은 높이로 늘린다(stretch) — 짝이 비슷해 안쪽 여백이 작다. */}
                <SettingsCard>
                <CardTitle>{t('settings:settingsPage.operatingHours')}</CardTitle>
                <FormGroup>
                  <Label>{t('settings:settingsPage.openingTime')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <Input
                      type="time"
                      value={operationSettings.openingTime}
                      onChange={(e) => {
                        setOperationSettings(prev => ({ ...prev, openingTime: e.target.value }));
                      }}
                    />
                  </AutoSaveField>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.closingTime')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <Input
                      type="time"
                      value={operationSettings.closingTime}
                      onChange={(e) => {
                        setOperationSettings(prev => ({ ...prev, closingTime: e.target.value }));
                      }}
                    />
                  </AutoSaveField>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.timeZone')}</Label>
                  <AutoSaveField onSave={handleSave} type="select">
                    <Select
                      value={operationSettings.timeZone}
                      onChange={(e) => {
                        setOperationSettings(prev => ({ ...prev, timeZone: e.target.value }));
                      }}
                    >
                      <option value="Asia/Kuala_Lumpur">Asia/Kuala_Lumpur (GMT+8)</option>
                      <option value="Asia/Singapore">Asia/Singapore (GMT+8)</option>
                      <option value="Asia/Jakarta">Asia/Jakarta (GMT+7)</option>
                    </Select>
                  </AutoSaveField>
                </FormGroup>
              </SettingsCard>

              <SettingsCard>
                <CardTitle>{t('settings:settingsPage.orderSettings')}</CardTitle>
                <FormGroup>
                  <Label>{t('settings:settingsPage.orderNumberReset')}</Label>
                  <AutoSaveField onSave={handleSave} type="select">
                    <Select
                      value={operationSettings.orderNumberReset}
                      onChange={(e) => {
                        setOperationSettings(prev => ({ ...prev, orderNumberReset: e.target.value as any }));
                      }}
                    >
                      <option value="daily">{t('settings:settingsPage.daily')}</option>
                      <option value="weekly">{t('settings:settingsPage.weekly')}</option>
                      <option value="monthly">{t('settings:settingsPage.monthly')}</option>
                      <option value="never">{t('settings:settingsPage.never')}</option>
                    </Select>
                  </AutoSaveField>
                </FormGroup>
                <FormGroup>
                  <Label>{t('settings:settingsPage.defaultPreparationTime')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <FeeInput
                      type="number"
                      value={operationSettings.defaultPreparationTime}
                      onChange={(e) => {
                        setOperationSettings(prev => ({ ...prev, defaultPreparationTime: Number(e.target.value) }));
                      }}
                    />
                  </AutoSaveField>
                  <span style={{ color: '#4B5563', fontSize: '14px' }}>{t('settings:settingsPage.minutesOrderTotal', { defaultValue: 'minutes (whole order target)' })}</span>
                </FormGroup>

                <Toggle>
                  <ToggleLabel>{t('settings:settingsPage.prepTimeTracking', { defaultValue: 'Preparation Time Tracking' })}</ToggleLabel>
                  <AutoSaveField ref={prepTrackingToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={operationSettings.prepTimeTracking}
                        onChange={(e) => {
                          setOperationSettings(prev => ({ ...prev, prepTimeTracking: e.target.checked }));
                          prepTrackingToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>
                <p style={{ color: '#6B7C93', fontSize: '13px', marginTop: '-4px', marginBottom: operationSettings.prepTimeTracking ? '8px' : '0' }}>
                  {t('settings:settingsPage.prepTimeTrackingHint', { defaultValue: 'Show per-item and per-order timers on Kitchen Display and Floor Plan. Only overdue items pulse red — calm until something runs late.' })}
                </p>

                {operationSettings.prepTimeTracking && (
                  <>
                    <FormGroup style={{ marginLeft: '16px', marginTop: '8px' }}>
                      <Label>{t('settings:settingsPage.defaultPreparationTimePerItem', { defaultValue: 'Default Preparation Time (per item)' })}</Label>
                      <AutoSaveField onSave={handleSave}>
                        <FeeInput
                          type="number"
                          value={operationSettings.defaultPreparationTimePerItem}
                          onChange={(e) => {
                            setOperationSettings(prev => ({ ...prev, defaultPreparationTimePerItem: Number(e.target.value) }));
                          }}
                        />
                      </AutoSaveField>
                      <span style={{ color: '#4B5563', fontSize: '14px' }}>{t('settings:settingsPage.minutesPerItemHint', { defaultValue: 'minutes (used when a menu item has no prep time set)' })}</span>
                    </FormGroup>
                    <FormGroup style={{ marginLeft: '16px', marginTop: '8px' }}>
                      <Label>{t('settings:settingsPage.prepUrgentThreshold', { defaultValue: 'Urgent threshold' })}</Label>
                      <AutoSaveField onSave={handleSave}>
                        <FeeInput
                          type="number"
                          value={operationSettings.prepUrgentThreshold}
                          onChange={(e) => {
                            const v = Math.min(100, Math.max(0, Number(e.target.value)));
                            setOperationSettings(prev => ({ ...prev, prepUrgentThreshold: v }));
                          }}
                        />
                      </AutoSaveField>
                      <span style={{ color: '#4B5563', fontSize: '14px' }}>{t('settings:settingsPage.prepUrgentThresholdHint', { defaultValue: '% of target — turns amber here, red when over 100%' })}</span>
                    </FormGroup>
                  </>
                )}
              </SettingsCard>

              {/* Business Hours (per-day) + Last Order — gates mobile customer ordering by time.
                  Counter (POS) orders are never blocked; pickup pre-orders are guided to a valid time. */}
              <SettingsCard>
                <CardTitle>{t('settings:settingsPage.businessHours.title', 'Business Hours & Last Order')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  {t('settings:settingsPage.businessHours.description', 'Set opening hours per day and a last-order time. When on, mobile customers can order only during opening hours (until last order). Counter (POS) orders are never blocked; pickup pre-orders are guided to a valid time.')}
                </p>
                <AutoSaveField ref={businessHoursRef} onSave={handleSave} type="list">
                  {(() => {
                    const DAYS: { key: DayKey; label: string }[] = [
                      { key: 'mon', label: t('settings:settingsPage.businessHours.weekday.mon', 'Monday') },
                      { key: 'tue', label: t('settings:settingsPage.businessHours.weekday.tue', 'Tuesday') },
                      { key: 'wed', label: t('settings:settingsPage.businessHours.weekday.wed', 'Wednesday') },
                      { key: 'thu', label: t('settings:settingsPage.businessHours.weekday.thu', 'Thursday') },
                      { key: 'fri', label: t('settings:settingsPage.businessHours.weekday.fri', 'Friday') },
                      { key: 'sat', label: t('settings:settingsPage.businessHours.weekday.sat', 'Saturday') },
                      { key: 'sun', label: t('settings:settingsPage.businessHours.weekday.sun', 'Sunday') }
                    ];
                    const bh: BusinessHours = operationSettings.businessHours || { enabled: false, days: {} };
                    const getDay = (k: DayKey): DayHours => bh.days[k] || { closed: false, open: '', lastOrder: '', close: '' };
                    const commit = (next: BusinessHours) => {
                      setOperationSettings(prev => ({ ...prev, businessHours: next }));
                      businessHoursRef.current?.triggerSave();
                    };
                    const updateDay = (k: DayKey, patch: Partial<DayHours>) => {
                      commit({ ...bh, days: { ...bh.days, [k]: { ...getDay(k), ...patch } } });
                    };
                    const setEnabled = (val: boolean) => {
                      let days = bh.days;
                      if (val && Object.keys(days).length === 0) {
                        const seedOpen = operationSettings.openingTime || '09:00';
                        const seedClose = operationSettings.closingTime || '22:00';
                        days = Object.fromEntries(DAYS.map(d => [d.key, { closed: false, open: seedOpen, lastOrder: '', close: seedClose }])) as BusinessHours['days'];
                      }
                      commit({ enabled: val, days });
                    };
                    const copyMonToAll = () => {
                      const mon = getDay('mon');
                      const days = Object.fromEntries(DAYS.map(d => [d.key, { ...mon }])) as BusinessHours['days'];
                      commit({ ...bh, days });
                    };
                    return (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: bh.enabled ? '16px' : '0' }}>
                          <ToggleLabel>{t('settings:settingsPage.businessHours.enableLabel', 'Manage mobile ordering by business hours')}</ToggleLabel>
                          <ToggleSwitch>
                            <ToggleInput type="checkbox" checked={!!bh.enabled} onChange={(e) => setEnabled(e.target.checked)} />
                            <ToggleSlider />
                          </ToggleSwitch>
                        </div>

                        {bh.enabled && (
                          <>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
                              <button type="button" onClick={copyMonToAll}
                                style={{ padding: '6px 12px', background: 'white', color: '#635BFF', border: '1px solid #635BFF', borderRadius: '6px', cursor: 'pointer', fontSize: '13px' }}>
                                {t('settings:settingsPage.businessHours.copyMon', 'Apply Monday to all days')}
                              </button>
                            </div>

                            {DAYS.map(d => {
                              const day = getDay(d.key);
                              return (
                                <div key={d.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px', padding: '10px 12px', background: '#F1F4F8', borderRadius: '8px', opacity: day.closed ? 0.6 : 1 }}>
                                  <div style={{ width: '92px', fontSize: '14px', fontWeight: 500, color: '#0A2540' }}>{d.label}</div>
                                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#4B5563', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                    <input type="checkbox" checked={!!day.closed} onChange={(e) => updateDay(d.key, { closed: e.target.checked })} />
                                    {t('settings:settingsPage.businessHours.closed', 'Closed')}
                                  </label>
                                  {!day.closed && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, flexWrap: 'wrap' }}>
                                      <Input type="time" aria-label={`${d.label} open`} value={day.open || ''} onChange={(e) => updateDay(d.key, { open: e.target.value })} style={{ width: '108px' }} />
                                      <span style={{ color: '#9CA3AF' }}>—</span>
                                      <Input type="time" aria-label={`${d.label} last order`} value={day.lastOrder || ''} onChange={(e) => updateDay(d.key, { lastOrder: e.target.value })} style={{ width: '108px' }} />
                                      <span style={{ color: '#9CA3AF' }}>—</span>
                                      <Input type="time" aria-label={`${d.label} close`} value={day.close || ''} onChange={(e) => updateDay(d.key, { close: e.target.value })} style={{ width: '108px' }} />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                            <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '4px' }}>
                              {t('settings:settingsPage.businessHours.columnsHint', 'Columns: open — last order — close. Leave last order empty to use the closing time.')}
                            </p>
                          </>
                        )}
                      </>
                    );
                  })()}
                </AutoSaveField>
              </SettingsCard>

              <SettingsCard>
                <CardTitle>{t('settings:settingsPage.breakTimes')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  Set break times when orders cannot be picked up
                </p>
                <AutoSaveField ref={breakTimesRef} onSave={handleSave} type="list">
                  {(operationSettings.breakTimes || []).map((breakTime, index) => (
                    <div key={breakTime.id} style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      marginBottom: '12px',
                      padding: '12px',
                      background: '#F1F4F8',
                      borderRadius: '8px'
                    }}>
                      <Input
                        type="time"
                        value={breakTime.start}
                        onChange={(e) => {
                          const newBreakTimes = [...operationSettings.breakTimes];
                          newBreakTimes[index] = { ...newBreakTimes[index], start: e.target.value };
                          setOperationSettings(prev => ({ ...prev, breakTimes: newBreakTimes }));
                          breakTimesRef.current?.triggerSave();
                        }}
                        style={{ flex: 1 }}
                      />
                      <span style={{ color: '#4B5563' }}>to</span>
                      <Input
                        type="time"
                        value={breakTime.end}
                        onChange={(e) => {
                          const newBreakTimes = [...operationSettings.breakTimes];
                          newBreakTimes[index] = { ...newBreakTimes[index], end: e.target.value };
                          setOperationSettings(prev => ({ ...prev, breakTimes: newBreakTimes }));
                          breakTimesRef.current?.triggerSave();
                        }}
                        style={{ flex: 1 }}
                      />
                      <button type="button"
                        onClick={() => {
                          const newBreakTimes = operationSettings.breakTimes.filter((_, i) => i !== index);
                          setOperationSettings(prev => ({ ...prev, breakTimes: newBreakTimes }));
                          breakTimesRef.current?.triggerSave();
                        }}
                        style={{
                          padding: '8px 12px',
                          background: '#FEE2E2',
                          color: '#DC2626',
                          border: 'none',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontSize: '14px'
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                  <button type="button"
                    onClick={() => {
                      const newBreakTime: BreakTime = {
                        id: Date.now().toString(),
                        start: '14:00',
                        end: '15:00'
                      };
                      setOperationSettings(prev => ({
                        ...prev,
                        breakTimes: [...(prev.breakTimes || []), newBreakTime]
                      }));
                      breakTimesRef.current?.triggerSave();
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 16px',
                      background: 'white',
                      color: '#635BFF',
                      border: '1px dashed #635BFF',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontSize: '14px',
                      width: '100%',
                      justifyContent: 'center'
                    }}
                  >
                    Add Break Time
                  </button>
                </AutoSaveField>
              </SettingsCard>

              <SettingsCard>
                <CardTitle>{t('settings:settingsPage.taxServiceCharge')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  Configure tax and service charge applied to orders
                </p>
                <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.tax')}</ToggleLabel>
                    <AutoSaveField ref={taxToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={operationSettings.taxEnabled}
                        onChange={(e) => {
                          setOperationSettings(prev => ({
                            ...prev,
                            taxEnabled: e.target.checked
                          }));
                          taxToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>

                {operationSettings.taxEnabled && (
                  <FormGroup style={{ marginLeft: '16px', marginTop: '8px' }}>
                    <Label>Tax Rate (%)</Label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <AutoSaveField onSave={handleSave}>
                        <FeeInput
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={operationSettings.taxRate}
                          onChange={(e) => {
                            setOperationSettings(prev => ({ ...prev, taxRate: Number(e.target.value) }));
                          }}
                        />
                      </AutoSaveField>
                      <span style={{ color: '#4B5563', fontSize: '14px' }}>%</span>
                    </div>
                  </FormGroup>
                )}

                <Divider />

                <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.serviceCharge')}</ToggleLabel>
                    <AutoSaveField ref={serviceChargeToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={operationSettings.serviceChargeEnabled}
                        onChange={(e) => {
                          setOperationSettings(prev => ({
                            ...prev,
                            serviceChargeEnabled: e.target.checked
                          }));
                          serviceChargeToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>

                {operationSettings.serviceChargeEnabled && (
                  <>
                    <FormGroup style={{ marginLeft: '16px', marginTop: '8px' }}>
                      <Label>Service Charge Rate (%)</Label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <AutoSaveField onSave={handleSave}>
                          <FeeInput
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            value={operationSettings.serviceChargeRate}
                            onChange={(e) => {
                              setOperationSettings(prev => ({ ...prev, serviceChargeRate: Number(e.target.value) }));
                            }}
                          />
                        </AutoSaveField>
                        <span style={{ color: '#4B5563', fontSize: '14px' }}>%</span>
                      </div>
                    </FormGroup>
                    <FormGroup style={{ marginLeft: '16px', marginTop: '4px' }}>
                      <AutoSaveField ref={serviceChargeExcludeTakeawayRef} onSave={handleSave} type="toggle">
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#1F2937' }}>
                          <input
                            type="checkbox"
                            checked={operationSettings.serviceChargeExcludeTakeaway ?? true}
                            onChange={(e) => {
                              setOperationSettings(prev => ({ ...prev, serviceChargeExcludeTakeaway: e.target.checked }));
                              serviceChargeExcludeTakeawayRef.current?.triggerSave();
                            }}
                            style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#635BFF' }}
                          />
                          {t('settings:operations.excludeTakeawayLabel')}
                          <span style={{ color: '#6B7280', fontSize: '12px' }}>{t('settings:operations.excludeTakeawayHint')}</span>
                        </label>
                      </AutoSaveField>
                    </FormGroup>
                  </>
                )}
              </SettingsCard>

              {/* 개시 시재 모드 — 교대 시작 시 개시현금 기본값을 직전 마감액 이월(carryover) 또는 매일 고정금액(fixed)으로. (2026-06-23) */}
              <SettingsCard>
                <CardTitle>{t('settings:operations.openingFloatTitle', { defaultValue: 'Opening Cash Float' })}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  {t('settings:operations.openingFloatDesc', { defaultValue: 'How the opening cash in the drawer is set when a cashier starts a shift.' })}
                </p>
                <div style={{ marginBottom: '4px' }}>
                  <ToggleLabel style={{ marginBottom: '4px', display: 'block' }}>{t('settings:operations.openingFloatModeLabel', { defaultValue: 'Opening float mode' })}</ToggleLabel>
                  <p style={{ fontSize: '12px', color: '#4B5563', margin: '0 0 8px' }}>
                    {t('settings:operations.openingFloatModeDesc', { defaultValue: 'Carryover = the next shift starts with the previous shift’s closing cash. Fixed = every shift starts with the same amount you set below.' })}
                  </p>
                  <AutoSaveField ref={cashFloatRef} onSave={handleSave} type="toggle">
                    <div style={{ display: 'inline-flex', border: '1px solid #E6EBF1', borderRadius: '8px', overflow: 'hidden' }}>
                      {[
                        { v: 'carryover', label: t('settings:operations.floatModeCarryover', { defaultValue: 'Carry over' }) },
                        { v: 'fixed', label: t('settings:operations.floatModeFixed', { defaultValue: 'Fixed daily' }) }
                      ].map(opt => {
                        const cur = ((operationSettings as any).cashFloat?.openingMode) || 'carryover';
                        const active = cur === opt.v;
                        return (
                          <button
                            key={opt.v}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setOperationSettings(prev => ({ ...prev, cashFloat: { ...(prev as any).cashFloat, openingMode: opt.v } } as any));
                              cashFloatRef.current?.triggerSave();
                            }}
                            style={{
                              padding: '8px 16px', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600,
                              background: active ? '#635BFF' : 'white', color: active ? 'white' : '#6B7C93'
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </AutoSaveField>
                </div>
                {((operationSettings as any).cashFloat?.openingMode === 'fixed') && (
                  <div style={{ marginTop: '14px' }}>
                    <ToggleLabel style={{ marginBottom: '4px', display: 'block' }}>{t('settings:operations.fixedFloatAmountLabel', { defaultValue: 'Fixed opening amount' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: '0 0 8px' }}>
                      {t('settings:operations.fixedFloatAmountDesc', { defaultValue: 'Every shift will start pre-filled with this amount. Staff can still adjust if their count differs.' })}
                    </p>
                    <AutoSaveField ref={cashFloatRef} onSave={handleSave} type="text">
                      <Input
                        type="text"
                        inputMode="decimal"
                        style={{ maxWidth: '200px' }}
                        value={String((operationSettings as any).cashFloat?.fixedAmount ?? '')}
                        placeholder="0.00"
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9.]/g, '');
                          setOperationSettings(prev => ({ ...prev, cashFloat: { ...(prev as any).cashFloat, openingMode: 'fixed', fixedAmount: raw } } as any));
                        }}
                        onBlur={() => cashFloatRef.current?.triggerSave()}
                      />
                    </AutoSaveField>
                  </div>
                )}
              </SettingsCard>

              {/* 관리자 PIN 승인 — 손실방지/보안 정책 (할인 + 삭제·취소). POS 카운터 동작이라 운영 탭에 배치. */}
              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:operations.managerApprovalsTitle', { defaultValue: 'Manager PIN Approvals' })}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  {t('settings:operations.managerApprovalsDesc', { defaultValue: 'Require an authorized PIN before sensitive counter actions, to prevent and track misuse. The login account does not change — the PIN only confirms who approved.' })}
                </p>

                {/* 할인 PIN 승인 토글 */}
                <Toggle>
                  <div style={{ flex: 1 }}>
                    <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:operations.requirePinForDiscountLabel', { defaultValue: 'Require PIN approval for discounts' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                      {t('settings:operations.requirePinForDiscountDesc', { defaultValue: 'When on, applying a discount requires a manager PIN.' })}
                    </p>
                  </div>
                  <AutoSaveField ref={requirePinForDiscountRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={!!(operationSettings as any).requirePinForDiscount}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setOperationSettings(prev => ({ ...prev, requirePinForDiscount: v } as any));
                          requirePinForDiscountRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>

                {/* 삭제/취소 PIN 승인 토글 — 손실방지(직원 횡령 감시). 로그인 계정은 바뀌지 않음. */}
                <Toggle>
                  <div style={{ flex: 1 }}>
                    <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:operations.requireVoidPinLabel', { defaultValue: 'Require PIN approval to void / cancel' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                      {t('settings:operations.requireVoidPinDesc', { defaultValue: 'When on, deleting an item or cancelling an order needs an authorized PIN. The login account does not change.' })}
                    </p>
                  </div>
                  <AutoSaveField ref={requireVoidPinRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={!!(operationSettings as any).requireVoidPin}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setOperationSettings(prev => ({ ...prev, requireVoidPin: v } as any));
                          requireVoidPinRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>

                {/* 2026-06-28 (3-1): 현금관리 PIN 승인 토글 — 결제권한 직원 PIN 필요(손실방지). 기본 OFF. */}
                <Toggle>
                  <div style={{ flex: 1 }}>
                    <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:operations.requirePinForCashMgmtLabel', { defaultValue: 'Require PIN for cash management' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                      {t('settings:operations.requirePinForCashMgmtDesc', { defaultValue: 'When on, opening/closing the cash drawer, pay-in/out and adjustments need a payment-authorized PIN. The login account does not change.' })}
                    </p>
                  </div>
                  <AutoSaveField ref={requirePinForCashMgmtRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={!!(operationSettings as any).requirePinForCashMgmt}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setOperationSettings(prev => ({ ...prev, requirePinForCashMgmt: v } as any));
                          requirePinForCashMgmtRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>

                {/* 2026-07-08: 캐시서랍 자동열림 매장 — 프린터가 인쇄 시 서랍을 자동으로 여는 매장이면
                    현금관리 화면의 수동 '서랍 열기' 버튼을 숨긴다(중복 방지). 기본 OFF(수동 버튼 표시). */}
                <Toggle>
                  <div style={{ flex: 1 }}>
                    <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:operations.cashDrawerAutoOpenLabel', { defaultValue: 'Cash drawer opens automatically' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                      {t('settings:operations.cashDrawerAutoOpenDesc', { defaultValue: 'Turn on if your printer opens the cash drawer automatically on print. The manual “Open drawer” button in Cash Management is then hidden to avoid a redundant control.' })}
                    </p>
                  </div>
                  <AutoSaveField ref={cashDrawerAutoOpenRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={!!(operationSettings as any).cashDrawerAutoOpen}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setOperationSettings(prev => ({ ...prev, cashDrawerAutoOpen: v } as any));
                          cashDrawerAutoOpenRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>

                {/* 취소/삭제 사유 — off | optional | required (기본 required). 사유는 Void & Cancel 로그로 모임. */}
                <div style={{ marginTop: '4px' }}>
                  <ToggleLabel style={{ marginBottom: '4px', display: 'block' }}>{t('settings:operations.requireCancelReasonLabel', { defaultValue: 'Reason for void / cancel' })}</ToggleLabel>
                  <p style={{ fontSize: '12px', color: '#4B5563', margin: '0 0 8px' }}>
                    {t('settings:operations.requireCancelReasonDesc', { defaultValue: 'Whether staff must give a reason when deleting an item or cancelling an order. Reasons feed the void & cancel log.' })}
                  </p>
                  <AutoSaveField ref={requireCancelReasonRef} onSave={handleSave} type="toggle">
                    <div style={{ display: 'inline-flex', border: '1px solid #E6EBF1', borderRadius: '8px', overflow: 'hidden' }}>
                      {[
                        { v: 'off', label: t('settings:operations.cancelReasonOff', { defaultValue: 'Off' }) },
                        { v: 'optional', label: t('settings:operations.cancelReasonOptional', { defaultValue: 'Optional' }) },
                        { v: 'required', label: t('settings:operations.cancelReasonRequired', { defaultValue: 'Required' }) }
                      ].map(opt => {
                        const cur = (operationSettings as any).requireCancelReason || 'required';
                        const active = cur === opt.v;
                        return (
                          <button
                            key={opt.v}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setOperationSettings(prev => ({ ...prev, requireCancelReason: opt.v } as any));
                              requireCancelReasonRef.current?.triggerSave();
                            }}
                            style={{
                              padding: '8px 16px', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600,
                              background: active ? '#635BFF' : 'white', color: active ? 'white' : '#6B7C93'
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </AutoSaveField>
                </div>

                {/* 발주 오너 승인 — 오너가 연결된 매장에서 발주를 공급처로 보내기 전 오너 승인 필요. 오너 연결 시 기본 ON. */}
                <Toggle style={{ marginTop: '4px' }}>
                  <div style={{ flex: 1 }}>
                    <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:operations.requirePoOwnerApprovalLabel', { defaultValue: 'Require Owner approval for purchase orders' })}</ToggleLabel>
                    <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                      {t('settings:operations.requirePoOwnerApprovalDesc', { defaultValue: 'When on and an Owner is connected, purchase orders need Owner approval before they are sent to the supplier. Default on when an Owner is connected.' })}
                    </p>
                    {poMasterLocked && (
                      <p style={{ fontSize: '12px', color: '#9CA3AF', margin: '4px 0 0' }}>
                        {t('settings:operations.requirePoOwnerApprovalLocked', { defaultValue: 'Only the Owner can change this — PO Approvals → Approval rules.' })}
                      </p>
                    )}
                  </div>
                  <AutoSaveField ref={requirePoOwnerApprovalRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={(operationSettings as any).requirePoOwnerApproval !== false}
                        disabled={poMasterLocked}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setOperationSettings(prev => ({ ...prev, requirePoOwnerApproval: v } as any));
                          requirePoOwnerApprovalRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                  </AutoSaveField>
                </Toggle>
                {/* 오너가 정한 승인 예외(공급업체·카테고리·품목) — 읽기 전용, 편집은 오너 화면 (2026-11-01 §G-7-6 ②) */}
                {user?.restaurantId && (operationSettings as any).requirePoOwnerApproval !== false && (
                  <OwnerApprovalRulesPanel restaurantId={Number(user.restaurantId)} readOnly />
                )}
              </SettingsCard>

              {/* 주문 알림음 — 새 주문(전 화면 공통) + 서빙 준비완료. (주방은 주방 스테이션 섹션에서 별도) */}
              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:settingsPage.orderSounds', 'Order Notification Sounds')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  {t('settings:settingsPage.orderSoundsHint', 'New-order sound (all screens: Live Orders, Floor Plan, and other pages) and item-ready (serving) sound. Kitchen station sounds are set per station in the Kitchen Stations section. Each device can still mute locally with its speaker icon.')}
                </p>
                {(['newOrder', 'itemReady'] as const).map((screen) => {
                  const defType = screen === 'itemReady' ? 'triple' : 'bell';
                  const cur = operationSettings.orderSounds?.[screen] || { enabled: true, type: defType as any };
                  const screenLabel = screen === 'newOrder'
                    ? t('settings:settingsPage.soundNewOrder', 'New Order (all screens)')
                    : t('settings:settingsPage.soundItemReady', 'Item Ready (serving)');
                  const setScreen = (patch: Partial<{ enabled: boolean; type: any }>) => setOperationSettings(prev => {
                    const base = prev.orderSounds || { newOrder: { enabled: true, type: 'bell' }, itemReady: { enabled: true, type: 'triple' } };
                    return { ...prev, orderSounds: { ...base, [screen]: { ...(base as any)[screen], ...patch } } };
                  });
                  return (
                    <div key={screen} style={{ paddingBottom: '8px', marginBottom: '8px', borderBottom: screen !== 'itemReady' ? '1px solid #EEF1F5' : undefined }}>
                      <Toggle>
                        <ToggleLabel>{screenLabel}</ToggleLabel>
                        <AutoSaveField onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput type="checkbox" checked={cur.enabled !== false}
                              onChange={(e) => setScreen({ enabled: e.target.checked })} />
                            <ToggleSlider />
                          </ToggleSwitch>
                        </AutoSaveField>
                      </Toggle>
                      {cur.enabled !== false && (
                        <FormGroup style={{ marginLeft: '16px', marginTop: '6px' }}>
                          <Label>{t('settings:settingsPage.alertSound', 'Alert sound')}</Label>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <AutoSaveField onSave={handleSave} type="select">
                              <Select value={cur.type || 'bell'} onChange={(e) => setScreen({ type: e.target.value as any })} style={{ flex: 1, maxWidth: '240px' }}>
                                <option value="bell">Bell</option>
                                <option value="beep">Double Beep</option>
                                <option value="triple">Triple</option>
                                <option value="urgent">Urgent</option>
                                <option value="melody">Melody</option>
                                <option value="deep">Deep</option>
                              </Select>
                            </AutoSaveField>
                            <button type="button"
                              onClick={async () => { const { playPresetSound } = await import('../../utils/notificationSound'); playPresetSound((cur.type || 'bell') as any, 0.8); }}
                              style={{ padding: '8px 14px', background: '#EEF2FF', color: '#635BFF', border: '1px solid #C7D2FE', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}>
                              {t('settings:settingsPage.testSound', 'Test sound')}
                            </button>
                          </div>
                        </FormGroup>
                      )}
                    </div>
                  );
                })}
              </SettingsCard>

              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:settingsPage.currencyRoundingSettings')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '24px', fontSize: '14px' }}>
                  Configure currency and cash rounding for payments
                </p>

                <FormGroup>
                  <Label>{t('settings:settingsPage.currency')}</Label>
                  <AutoSaveField onSave={handleSave} type="select">
                    <Select
                      value={currencySettings.currency === 'RM' ? 'MYR' : currencySettings.currency}
                      onChange={(e) => {
                        setCurrencySettings(prev => ({ ...prev, currency: e.target.value }));
                      }}
                    >
                    {(() => {
                      const allCurrencies: Record<string, string> = {
                        'MYR': 'Malaysian Ringgit (RM)',
                        'RM': 'Malaysian Ringgit (RM)',
                        'USD': 'US Dollar ($)',
                        'SGD': 'Singapore Dollar (S$)',
                        'JPY': 'Japanese Yen (¥)',
                        'THB': 'Thai Baht (฿)',
                        'KRW': 'Korean Won (₩)',
                        'EUR': 'Euro (€)',
                        'GBP': 'British Pound (£)',
                        'AUD': 'Australian Dollar (A$)',
                        'CNY': 'Chinese Yuan (¥)',
                        'INR': 'Indian Rupee (₹)',
                        'PHP': 'Philippine Peso (₱)',
                        'VND': 'Vietnamese Dong (₫)',
                        'IDR': 'Indonesian Rupiah (Rp)',
                        'TWD': 'Taiwan Dollar (NT$)',
                        'HKD': 'Hong Kong Dollar (HK$)'
                      };
                      const currencies = supportedCurrencies.length > 0
                        ? supportedCurrencies
                        : Object.keys(allCurrencies);
                      const seen = new Set<string>();
                      return currencies.map(code => {
                        // Store the ISO code as the value (RM is a display symbol → MYR).
                        // Saving "RM" caused PO currency-mismatch vs brands saved as "MYR".
                        const iso = code === 'RM' ? 'MYR' : code;
                        if (seen.has(iso)) return null;
                        seen.add(iso);
                        return (
                          <option key={iso} value={iso}>
                            {allCurrencies[iso] || allCurrencies[code] || iso}
                          </option>
                        );
                      });
                    })()}
                    </Select>
                  </AutoSaveField>
                </FormGroup>

                <FormGroup>
                  <Label>{t('settings:settingsPage.cashRounding')}</Label>
                  <AutoSaveField onSave={handleSave} type="select">
                    <Select
                      value={currencySettings.cashRounding !== null ? currencySettings.cashRounding.toFixed(2) : ''}
                      onChange={(e) => {
                        const value = e.target.value ? parseFloat(e.target.value) : null;
                        setCurrencySettings(prev => ({ ...prev, cashRounding: value }));
                      }}
                    >
                      <option value="">{t('settings:settingsPage.disabledNoRounding')}</option>
                      <option value="0.05">0.05 (5 sen/cent)</option>
                      <option value="0.10">0.10 (10 sen/cent)</option>
                      <option value="0.50">0.50 (50 sen/cent)</option>
                      <option value="1.00">1.00 (1 dollar/ringgit)</option>
                    </Select>
                  </AutoSaveField>
                  <HelpText>Round total amount to nearest value (e.g., RM 12.52 → RM 12.50 with 0.05 rounding)</HelpText>
                </FormGroup>

                <FormGroup>
                  <Label>{t('settings:settingsPage.applyRoundingTo')}</Label>
                  <AutoSaveField onSave={handleSave} type="select">
                    <Select
                      value={currencySettings.roundingApplyTo}
                      onChange={(e) => {
                        setCurrencySettings(prev => ({ ...prev, roundingApplyTo: e.target.value as 'cash_only' | 'all' }));
                      }}
                      disabled={!currencySettings.cashRounding}
                    >
                      <option value="cash_only">{t('settings:settingsPage.cashPaymentsOnly')}</option>
                      <option value="all">{t('settings:settingsPage.allPayments')}</option>
                    </Select>
                  </AutoSaveField>
                  <HelpText>{t('settings:settingsPage.chooseWhetherToApplyRoundingToCashOnlyOrAllPaymentMethods')}</HelpText>
                </FormGroup>
              </SettingsCard>

              {operationSettings.orderTypes?.takeaway && (
              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:settingsPage.takeawayPricingSettings')}</CardTitle>
                <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.enableTakeawayCharges')}</ToggleLabel>
                    <AutoSaveField ref={takeawayChargesToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={operationSettings.takeawayPricing.enabled}
                        onChange={(e) => {
                          setOperationSettings(prev => ({
                            ...prev,
                            takeawayPricing: { ...prev.takeawayPricing, enabled: e.target.checked }
                          }));
                          takeawayChargesToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>
                
                {operationSettings.takeawayPricing.enabled && (
                  <>
                    <Divider />
                    <FormGroup>
                      <Label>{t('settings:settingsPage.pricingType')}</Label>
                      <AutoSaveField onSave={handleSave} type="select">
                        <Select
                          value={operationSettings.takeawayPricing.pricingType}
                          onChange={(e) => {
                            setOperationSettings(prev => ({
                              ...prev,
                              takeawayPricing: { ...prev.takeawayPricing, pricingType: e.target.value as any }
                            }));
                          }}
                        >
                          <option value="per-item">{t('settings:settingsPage.perItemFixedChargePerItem')}</option>
                          <option value="per-category">{t('settings:settingsPage.perCategoryDifferentChargesByCategory')}</option>
                          <option value="per-item-individual">{t('settings:settingsPage.perItemIndividualChargePerMenu', 'Per Menu Item (set individually)')}</option>
                        </Select>
                      </AutoSaveField>
                    </FormGroup>

                    {operationSettings.takeawayPricing.pricingType === 'per-item' && (
                      <FormGroup>
                        <Label>{t('settings:settingsPage.chargePerItem')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <FeeInput
                            type="number"
                            step="0.10"
                            value={operationSettings.takeawayPricing.perItemCharge}
                            onChange={(e) => {
                              setOperationSettings(prev => ({
                                ...prev,
                                takeawayPricing: { ...prev.takeawayPricing, perItemCharge: Number(e.target.value) }
                              }));
                            }}
                          />
                        </AutoSaveField>
                        <span style={{ color: '#4B5563', fontSize: '14px' }}>{getCurrencySymbol(currencySettings.currency)}</span>
                        <HelpText>{t('settings:settingsPage.thisAmountWillBeAddedToEachItemForTakeawayOrders')}</HelpText>
                      </FormGroup>
                    )}

                    {operationSettings.takeawayPricing.pricingType === 'per-category' && (
                      <>
                        <Label style={{ marginBottom: '16px' }}>{t('settings:settingsPage.categoryCharges')}</Label>
                        <SettingsGrid>
                          {categories.map(category => (
                            <FormGroup key={category.id}>
                              <Label>{category.emoji} {category.name}</Label>
                              <AutoSaveField onSave={handleSave}>
                                <FeeInput
                                  type="number"
                                  step="0.10"
                                  value={operationSettings.takeawayPricing.categoryCharges[category.id.toLowerCase()] || 0}
                                  onChange={(e) => {
                                    setOperationSettings(prev => ({
                                      ...prev,
                                      takeawayPricing: {
                                        ...prev.takeawayPricing,
                                        categoryCharges: {
                                          ...prev.takeawayPricing.categoryCharges,
                                          [category.id.toLowerCase()]: Number(e.target.value)
                                        }
                                      }
                                    }));
                                  }}
                                />
                              </AutoSaveField>
                              <span style={{ color: '#4B5563', fontSize: '14px' }}>{getCurrencySymbol(currencySettings.currency)}</span>
                            </FormGroup>
                          ))}
                        </SettingsGrid>
                        <HelpText>{t('settings:settingsPage.theseAmountsWillBeAddedToItemsBasedOnTheirCategoryForTakeawayOrders')}</HelpText>
                      </>
                    )}

                    {operationSettings.takeawayPricing.pricingType === 'per-item-individual' && (() => {
                      // null = no override (use default); number (incl. 0) = explicit override.
                      // Sort: just-added row pinned to top while highlighted, then updatedAt DESC
                      // so the most recently added/modified row stays visible.
                      const overrideProducts = allProducts
                        .filter((p: any) => p.takeaway_charge !== null && p.takeaway_charge !== undefined)
                        .slice()
                        .sort((a: any, b: any) => {
                          if (takeawayJustAddedId === a.id) return -1;
                          if (takeawayJustAddedId === b.id) return 1;
                          const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
                          const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
                          return tb - ta;
                        });
                      const currencySymbol = getCurrencySymbol(currencySettings.currency);
                      const defaultFee = Number(operationSettings.takeawayPricing.defaultPerItemCharge ?? 0);
                      const categoryById = new Map<string, any>(categories.map((c: any) => [String(c.id), c]));
                      const getCatFor = (prod: any) => categoryById.get(String(prod.categoryId ?? prod.category_id ?? prod.category));
                      return (
                        <>
                          {/* Default packaging fee */}
                          <FormGroup>
                            <Label>{t('settings:settingsPage.defaultPackagingFee', 'Default packaging fee')}</Label>
                            <AutoSaveField onSave={handleSave}>
                              <FeeInput
                                type="number"
                                step="0.10"
                                min="0"
                                value={operationSettings.takeawayPricing.defaultPerItemCharge}
                                onChange={(e) => {
                                  setOperationSettings(prev => ({
                                    ...prev,
                                    takeawayPricing: { ...prev.takeawayPricing, defaultPerItemCharge: Number(e.target.value) }
                                  }));
                                }}
                              />
                            </AutoSaveField>
                            <span style={{ color: '#4B5563', fontSize: '14px' }}>{currencySymbol}</span>
                            <HelpText>{t('settings:settingsPage.defaultPackagingFeeHelp', 'Applied to every menu item unless a custom fee is set below.')}</HelpText>
                          </FormGroup>

                          <Divider />

                          {/* Custom fee per item — override list */}
                          {(() => {
                            const eligibleProducts = allProducts.filter((p: any) => p.takeaway_charge === null || p.takeaway_charge === undefined);
                            const searchLower = takeawayAddSearch.trim().toLowerCase();
                            const filtered = searchLower
                              ? eligibleProducts.filter((p: any) =>
                                  (p.name && p.name.toLowerCase().includes(searchLower)) ||
                                  (p.code && String(p.code).toLowerCase().includes(searchLower))
                                )
                              : eligibleProducts;
                            const addOverride = async (prod: any) => {
                              setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, takeaway_charge: defaultFee } : p));
                              setTakeawayAddSearch('');
                              setShowTakeawayAddModal(false);
                              takeawayInputRef.current?.blur();
                              setTakeawayJustAddedId(prod.id);
                              setTimeout(() => setTakeawayJustAddedId((cur) => cur === prod.id ? null : cur), 1800);
                              const token = getAuthToken();
                              await fetch(`/api/menu/product/${prod.id}?restaurantId=${user?.restaurantId}`, {
                                method: 'PUT',
                                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                                body: JSON.stringify({ takeaway_charge: defaultFee })
                              });
                            };
                            const dropdownOpen = showTakeawayAddModal;
                            return (
                              <>
                                <Label style={{ marginBottom: '10px' }}>{t('settings:settingsPage.customFeePerItem', 'Custom fee per item')}</Label>
                                <div style={{ position: 'relative', marginBottom: '12px' }}>
                                  <input
                                    ref={takeawayInputRef}
                                    type="text"
                                    placeholder={t('settings:settingsPage.searchMenuToAdd', 'Search menu to add custom fee...') as string}
                                    value={takeawayAddSearch}
                                    onChange={(e) => setTakeawayAddSearch(e.target.value)}
                                    onFocus={() => setShowTakeawayAddModal(true)}
                                    onBlur={() => { setTimeout(() => setShowTakeawayAddModal(false), 200); }}
                                    onKeyDown={(e) => { if (e.key === 'Escape') { setTakeawayAddSearch(''); (e.target as HTMLInputElement).blur(); } }}
                                    disabled={eligibleProducts.length === 0 && !takeawayAddSearch}
                                    style={{
                                      width: '100%',
                                      padding: '10px 12px 10px 36px',
                                      border: `1px solid ${dropdownOpen ? '#635BFF' : '#C7CED6'}`,
                                      borderRadius: '8px',
                                      fontSize: '14px',
                                      outline: 'none',
                                      boxSizing: 'border-box',
                                      background: eligibleProducts.length === 0 && !takeawayAddSearch
                                        ? `#F9FAFB url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23B0B7C3' stroke-width='2'><circle cx='11' cy='11' r='7'/><line x1='21' y1='21' x2='16.65' y2='16.65'/></svg>") no-repeat 12px center`
                                        : `white url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%236B7280' stroke-width='2'><circle cx='11' cy='11' r='7'/><line x1='21' y1='21' x2='16.65' y2='16.65'/></svg>") no-repeat 12px center`,
                                      boxShadow: dropdownOpen ? '0 0 0 3px rgba(99, 91, 255, 0.1)' : 'none',
                                      transition: 'border-color 0.15s, box-shadow 0.15s'
                                    }}
                                  />
                                  {dropdownOpen && (
                                    <div
                                      onMouseDown={(e) => e.preventDefault()}
                                      style={{
                                        position: 'absolute',
                                        top: 'calc(100% + 4px)',
                                        left: 0,
                                        right: 0,
                                        maxHeight: '280px',
                                        overflowY: 'auto',
                                        background: 'white',
                                        border: '1px solid #C7CED6',
                                        borderRadius: '8px',
                                        boxShadow: '0 8px 16px rgba(0,0,0,0.12)',
                                        zIndex: 100
                                      }}
                                    >
                                      {eligibleProducts.length === 0 ? (
                                        <div style={{ padding: '14px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>
                                          {t('settings:settingsPage.allMenuItemsAlreadyAdded', 'All menu items already have a custom fee.')}
                                        </div>
                                      ) : filtered.length === 0 ? (
                                        <div style={{ padding: '14px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>
                                          {t('settings:settingsPage.noMatchingMenuItems', 'No matching menu items.')}
                                        </div>
                                      ) : (
                                        filtered.slice(0, 20).map((item: any) => {
                                          const cat = getCatFor(item);
                                          return (
                                            <div
                                              key={item.id}
                                              onClick={() => addOverride(item)}
                                              style={{
                                                padding: '12px 16px',
                                                cursor: 'pointer',
                                                fontSize: '13px',
                                                color: '#0A2540',
                                                borderBottom: '1px solid #F1F4F8',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '12px',
                                                background: 'white',
                                                transition: 'background 0.1s'
                                              }}
                                              onMouseEnter={(e) => e.currentTarget.style.background = '#F5F3FF'}
                                              onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                                            >
                                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {cat && <span style={{ color: '#4B5563', marginRight: '6px' }}>{cat.emoji}</span>}
                                                <span style={{ fontWeight: 500 }}>{item.name}</span>
                                              </span>
                                              <span style={{ color: '#635BFF', fontWeight: 500, flexShrink: 0 }}>
                                                + {defaultFee.toFixed(2)}{currencySymbol}
                                              </span>
                                            </div>
                                          );
                                        })
                                      )}
                                    </div>
                                  )}
                                </div>
                              </>
                            );
                          })()}

                          {overrideProducts.length === 0 ? (
                            <div style={{ padding: '24px', background: '#F9FAFB', border: '1px dashed #C7CED6', borderRadius: '8px', textAlign: 'center', color: '#4B5563', fontSize: '13px', lineHeight: 1.5 }}>
                              {t('settings:settingsPage.allItemsUseDefaultFee', 'All items use the default fee of {{fee}}{{currency}}.', { fee: defaultFee.toFixed(2), currency: currencySymbol })}
                              <br />
                              {allProducts.length === 0
                                ? t('settings:settingsPage.noMenuItemsYet', 'No menu items yet. Add menu items first to set per-item packaging fees.')
                                : t('settings:settingsPage.addCustomFeeHint', 'Click "Add menu item" if a specific menu needs a different packaging fee.')}
                            </div>
                          ) : (
                            <>
                              <div style={{ border: '1px solid #C7CED6', borderRadius: '8px', overflow: 'hidden' }}>
                                {overrideProducts.map((prod: any) => {
                                  const cat = getCatFor(prod);
                                  return (
                                    <div
                                      key={prod.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '12px',
                                        padding: '12px 16px',
                                        borderBottom: '1px solid #F1F4F8',
                                        background: takeawayJustAddedId === prod.id ? '#EEF2FF' : 'white',
                                        transition: 'background 1.2s ease'
                                      }}
                                    >
                                      <div style={{ flex: 1, minWidth: 0, fontSize: '14px', color: '#0A2540' }}>
                                        {cat && <span style={{ color: '#4B5563', marginRight: '6px' }}>{cat.emoji} {cat.name} ·</span>}
                                        <span style={{ fontWeight: 500 }}>{prod.name}</span>
                                      </div>
                                      <AutoSaveField
                                        type="list"
                                        debounceMs={1500}
                                        onSave={async () => {
                                          const cur = allProducts.find((p: any) => p.id === prod.id);
                                          const charge = cur?.takeaway_charge;
                                          const token = getAuthToken();
                                          await fetch(`/api/menu/product/${prod.id}?restaurantId=${user?.restaurantId}`, {
                                            method: 'PUT',
                                            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ takeaway_charge: charge == null ? null : Number(charge) })
                                          });
                                        }}
                                      >
                                        <FeeInput
                                          type="number"
                                          step="0.10"
                                          min="0"
                                          value={prod.takeaway_charge ?? 0}
                                          onChange={(e) => {
                                            const v = Number(e.target.value);
                                            setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, takeaway_charge: v } : p));
                                          }}
                                          style={{ width: '90px' }}
                                        />
                                      </AutoSaveField>
                                      <span style={{ color: '#4B5563', fontSize: '13px', minWidth: '24px' }}>{currencySymbol}</span>
                                      <button type="button"
                                        type="button"
                                        title={t('settings:settingsPage.removeOverride', 'Remove custom fee (use default)') as string}
                                        onClick={async () => {
                                          setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, takeaway_charge: null } : p));
                                          const token = getAuthToken();
                                          await fetch(`/api/menu/product/${prod.id}?restaurantId=${user?.restaurantId}`, {
                                            method: 'PUT',
                                            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ takeaway_charge: null })
                                          });
                                        }}
                                        style={{ width: '28px', height: '28px', border: '1px solid #C7CED6', borderRadius: '6px', background: 'white', cursor: 'pointer', color: '#4B5563', fontSize: '14px', lineHeight: 1 }}
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                              <HelpText style={{ marginTop: '8px' }}>
                                {t('settings:settingsPage.overrideCount', '{{count}} item override the default fee.', { count: overrideProducts.length })}
                              </HelpText>
                            </>
                          )}
                        </>
                      );
                    })()}
                  </>
                )}
              </SettingsCard>
              )}

              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:settingsPage.pagerSystemSettings')}</CardTitle>
                <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.enablePagerSystem')}</ToggleLabel>
                    <AutoSaveField ref={pagerSystemToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={operationSettings?.pagerSystem?.enabled || false}
                        onChange={(e) => {
                          setOperationSettings(prev => ({
                            ...prev,
                            pagerSystem: {
                              enabled: e.target.checked,
                              totalPagers: prev?.pagerSystem?.totalPagers || 50
                            }
                          }));
                          pagerSystemToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>

                {operationSettings?.pagerSystem?.enabled && (
                  <>
                    <Divider />
                    <FormGroup>
                      <Label>{t('settings:settingsPage.totalNumberOfPagers')}</Label>
                      <AutoSaveField onSave={handleSave}>
                        <Input
                          type="number"
                          min="1"
                          max="999"
                          value={operationSettings?.pagerSystem?.totalPagers || 50}
                          onChange={(e) => {
                            setOperationSettings(prev => ({
                              ...prev,
                              pagerSystem: {
                                enabled: prev?.pagerSystem?.enabled || false,
                                totalPagers: Number(e.target.value)
                              }
                            }));
                          }}
                        />
                      </AutoSaveField>
                    </FormGroup>
                    <HelpText>
                      Set the total number of pager devices available in your restaurant.
                      The POS Terminal will allow staff to assign pager numbers to orders.
                    </HelpText>
                  </>
                )}
              </SettingsCard>

              </SettingsGrid>

              {/* Customer Display (Dual Monitor) — operations 탭 안에 배치.
                  하드웨어 (프린터) 가 아니라 운영 흐름 (영업 시작 시 듀얼 모니터 켜기) 에 속하는 설정이라
                  Operation 탭이 자연스러운 위치. 2026-05-27 이동. */}
              <SettingsCard style={{ marginTop: '24px' }}>
                <CardTitle>{t('settings:settingsPage.customerDisplay.title', 'Customer Display (Dual Monitor)')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '20px', fontSize: '14px', lineHeight: 1.5 }}>
                  {t('settings:settingsPage.customerDisplay.description', 'Show order details on a second monitor facing the customer (POS rear screen). Click Open Now after connecting the secondary monitor — your browser will ask once for permission, then remember it.')}
                </p>

                <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
                  <button type="button"
                    onClick={async () => {
                      const result = await openCustomerDisplay(user?.restaurantId || '');
                      if (result.title && result.message) {
                        setInfoModal({ open: true, title: result.title, message: result.message });
                      }
                    }}
                    style={{
                      padding: '10px 20px', fontSize: '14px', fontWeight: 500,
                      background: '#635BFF', color: 'white', border: 'none',
                      borderRadius: '6px', cursor: 'pointer'
                    }}
                  >
                    {t('settings:settingsPage.customerDisplay.openNow', 'Open Now')}
                  </button>

                  <button type="button"
                    onClick={async () => {
                      resetCustomerDisplayPosition();
                      await openCustomerDisplay(user?.restaurantId || '');
                      setInfoModal({
                        open: true,
                        title: t('settings:settingsPage.customerDisplay.resetDoneTitle', 'Drag to Second Monitor'),
                        message: t('settings:settingsPage.customerDisplay.resetDoneMessage', 'Customer Display just opened on your main screen. Drag the popup to your second monitor, then close it. The new position will be saved — next time it will open there automatically.'),
                      });
                    }}
                    title={t('settings:settingsPage.customerDisplay.resetPositionTitle', 'Use this if the popup opens off-screen after disconnecting or rearranging monitors')}
                    style={{
                      padding: '10px 20px', fontSize: '14px', fontWeight: 500,
                      background: 'white', color: '#635BFF', border: '1px solid #C7CED6',
                      borderRadius: '6px', cursor: 'pointer'
                    }}
                  >
                    {t('settings:settingsPage.customerDisplay.resetPosition', 'Reset Position')}
                  </button>

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, color: '#0A2540' }}>
                    <input
                      type="checkbox"
                      defaultChecked={isAutoOpenEnabled()}
                      onChange={(e) => setAutoOpenEnabled(e.target.checked)}
                      style={{ width: 16, height: 16, accentColor: '#635BFF' }}
                    />
                    {t('settings:settingsPage.customerDisplay.autoOpenLabel', 'Auto-reopen when POS Terminal starts — payment staff only (not order-only servers)')}
                  </label>
                </div>

                <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '8px', padding: '16px', marginTop: 8 }}>
                  <div style={{ fontWeight: 600, color: '#075985', marginBottom: 10, fontSize: 14 }}>
                    {t('settings:settingsPage.customerDisplay.kioskGuideTitle', 'Want it 100% automatic on Windows boot? (Optional setup)')}
                  </div>
                  <div style={{ fontSize: 13, color: '#0C4A6E', lineHeight: 1.7 }}>
                    <div>{t('settings:settingsPage.customerDisplay.kioskStep1', '1. Right-click your desktop → New → Shortcut')}</div>
                    <div style={{ background: 'white', border: '1px solid #BAE6FD', borderRadius: 4, padding: '8px 10px', margin: '6px 0', fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>
                      {`"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --kiosk --new-window --window-position=1920,0 https://purplehere.com/restaurant/${user?.restaurantId || 'YOUR_ID'}/checkout-display`}
                    </div>
                    <div>{t('settings:settingsPage.customerDisplay.kioskStep2', '2. Adjust --window-position=X,Y to your second monitor coordinates (X = primary monitor width, Y = 0 for top-left)')}</div>
                    <div>{t('settings:settingsPage.customerDisplay.kioskStep3', '3. Press Win+R → type shell:startup → drag the shortcut into that folder')}</div>
                    <div>{t('settings:settingsPage.customerDisplay.kioskStep4', '4. Reboot — Chrome will launch the customer display fullscreen on the rear monitor automatically')}</div>
                  </div>
                </div>
              </SettingsCard>
            </>
          )}

          {/* ───── Tables & QR 탭 — Zones/Groups + Table Management + Quick-entry QR + External QR ───── */}
          {activeTab === 'tablesQr' && (
            <>
              <SettingsGrid>
              {user?.restaurantId && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <ZonesAndGroupsCard
                    restaurantId={Number(user.restaurantId)}
                    restaurantName={storeSettings.name}
                    authToken={getAuthToken()}
                    qrCodeBaseUrl={tableSettings.qrCodeBaseUrl}
                    restaurantSlug={restaurantSlug}
                    timeZone={operationSettings.timeZone}
                  />
                </div>
              )}

              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:settingsPage.tableManagement')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '20px', fontSize: '14px' }}>
                  {t('settings:tablesQr.tableManagementDesc')}
                </p>
                <SettingsGrid>
                  <div>
                    <FormGroup>
                        <Toggle>
                          <ToggleLabel>{t('settings:settingsPage.enableTableNumbers')}</ToggleLabel>
                          <AutoSaveField ref={enableTableNumbersToggleRef} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput type="checkbox" checked={tableSettings.enableTableNumbers}
                              onChange={(e) => { setTableSettings({...tableSettings, enableTableNumbers: e.target.checked}); enableTableNumbersToggleRef.current?.triggerSave(); }} />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </Toggle>
                      <HelpText>{t('settings:settingsPage.allowCustomersToSelectTableNumbersWhenOrdering')}</HelpText>
                    </FormGroup>
                    <FormGroup>
                        <Toggle>
                          <ToggleLabel>{t('settings:settingsPage.tableNumberRequired')}</ToggleLabel>
                          <AutoSaveField ref={tableNumberRequiredToggleRef} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput type="checkbox" checked={tableSettings.tableNumberRequired}
                              onChange={(e) => { setTableSettings({...tableSettings, tableNumberRequired: e.target.checked}); tableNumberRequiredToggleRef.current?.triggerSave(); }}
                              disabled={!tableSettings.enableTableNumbers} />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </Toggle>
                      <HelpText>{t('settings:settingsPage.makeTableNumberSelectionMandatoryForDineinOrders')}</HelpText>
                    </FormGroup>
                    <FormGroup>
                        <Toggle>
                          <ToggleLabel>{t('settings:settingsPage.clearTableOnPayment')}</ToggleLabel>
                          <AutoSaveField ref={clearTableOnPaymentToggleRef} onSave={handleSave} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput type="checkbox" checked={tableSettings.clearTableOnPayment}
                              onChange={(e) => { setTableSettings({...tableSettings, clearTableOnPayment: e.target.checked}); clearTableOnPaymentToggleRef.current?.triggerSave(); }} />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                        </Toggle>
                      <HelpText>{t('settings:settingsPage.clearTableOnPaymentHelp')}</HelpText>
                    </FormGroup>
                  </div>
                  <div>
                    <div style={{ padding: '14px', background: '#F9FAFB', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '13px', color: '#4B5563', lineHeight: 1.5 }}>
                      {t('settings:zonesGroups.legacyHint')}
                    </div>
                  </div>
                </SettingsGrid>
                <FormGroup>
                  <Label>{t('settings:settingsPage.qrCodeBaseUrl')}</Label>
                  <AutoSaveField onSave={handleSave}>
                    <Input type="text" value={tableSettings.qrCodeBaseUrl}
                      onChange={(e) => { setTableSettings({...tableSettings, qrCodeBaseUrl: e.target.value}); }}
                      placeholder="https://yourdomain.com" />
                  </AutoSaveField>
                  <HelpText>{t('settings:settingsPage.baseUrlForQrCodesUsuallyYourDomain')}</HelpText>
                </FormGroup>

                {/* QR Code Mode */}
                <FormGroup>
                  <Label>{t('settings:settingsPage.qrCodeMode')}</Label>
                  <div style={{ display: 'flex', gap: '12px' }}>
                    <AutoSaveField ref={qrModeRef} onSave={handleSave} type="toggle" style={{ flex: 1 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '12px', border: '1px solid ' + (tableSettings.qrMode === 'static' ? '#635BFF' : '#C7CED6'), borderRadius: '8px', cursor: 'pointer', background: tableSettings.qrMode === 'static' ? '#F0F0FF' : 'white' }}>
                      <input type="radio" name="qrMode" value="static" checked={tableSettings.qrMode === 'static'} onChange={() => { setTableSettings({...tableSettings, qrMode: 'static'}); qrModeRef.current?.triggerSave(); }} />
                      <div>
                        <div style={{ fontWeight: 500 }}>{t('settings:settingsPage.static')}</div>
                        <div style={{ fontSize: '12px', color: '#4B5563' }}>{t('settings:settingsPage.permanentQrNoExpiration')}</div>
                      </div>
                    </label>
                    </AutoSaveField>
                    <AutoSaveField ref={qrModeSessionRef} onSave={handleSave} type="toggle" style={{ flex: 1 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '12px', border: '1px solid ' + (tableSettings.qrMode === 'session' ? '#635BFF' : '#C7CED6'), borderRadius: '8px', cursor: 'pointer', background: tableSettings.qrMode === 'session' ? '#F0F0FF' : 'white' }}>
                      <input type="radio" name="qrMode" value="session" checked={tableSettings.qrMode === 'session'} onChange={() => { setTableSettings({...tableSettings, qrMode: 'session'}); qrModeSessionRef.current?.triggerSave(); }} />
                      <div>
                        <div style={{ fontWeight: 500 }}>{t('settings:settingsPage.session')}</div>
                        <div style={{ fontSize: '12px', color: '#4B5563' }}>{t('settings:settingsPage.expiringQrGeneratedPerVisit')}</div>
                      </div>
                    </label>
                    </AutoSaveField>
                  </div>
                </FormGroup>

                {tableSettings.qrMode === 'session' && (
                  <FormGroup>
                    <Label>{t('settings:settingsPage.qrExpirationTimeHours')}</Label>
                    <AutoSaveField onSave={handleSave}>
                      <Input
                        type="number"
                        min="1"
                        max="24"
                        value={Math.round(tableSettings.qrExpirationMinutes / 60)}
                        onChange={(e) => { setTableSettings({...tableSettings, qrExpirationMinutes: parseInt(e.target.value) * 60 || 180}); }}
                      />
                    </AutoSaveField>
                    <HelpText>{t('settings:settingsPage.qrCodesExpireAutomaticallyAfterThisTime')}</HelpText>
                  </FormGroup>
                )}
                {tableSettings.qrMode === 'session' && (
                  <div style={{ marginTop: '24px', padding: '16px', background: '#F0F0FF', borderRadius: '8px', color: '#635BFF', fontSize: '14px' }}>
                    {t('settings:tablesQr.sessionModePrefix')}<strong>{t('settings:settingsPage.floorPlan')}</strong>{t('settings:tablesQr.sessionModeSuffix')}{' '}
                    {t('settings:tablesQr.staticHintPrefix')}<strong>{t('settings:zonesGroups.title')}</strong>{t('settings:tablesQr.staticHintSuffix')}
                  </div>
                )}
                {tableSettings.qrMode === 'static' && (
                  <div style={{ marginTop: '16px', padding: '12px 14px', background: '#F9FAFB', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '13px', color: '#4B5563' }}>
                    {t('settings:tablesQr.staticHintPrefix')}<strong>{t('settings:zonesGroups.title')}</strong>{t('settings:tablesQr.staticHintSuffix')}
                  </div>
                )}
              </SettingsCard>

              {/* Quick-entry QR codes — direct-deep-link QRs that skip the order-type picker.
                  Independent of table QR (works regardless of qrMode or table usage). Includes:
                  - Dine-in: walk-in customers who haven't picked a specific table yet
                  - Takeaway / Pickup / Delivery: order-type-pinned menu entry
                  - Reservation: direct entry to the booking flow (no menu)
                  Each card auto-hides when its prerequisite setting is off. Empty grid → whole card hidden. */}
              {(() => {
                // label = QR 인쇄 종이에 찍히는 이름(그대로 영어 — 인쇄 내용 무접촉) · displayLabel = 화면 표시용 번역
                type EntryCard = { key: string; label: string; displayLabel: string; description: string; url: string };
                const cards: EntryCard[] = [];
                const baseUrl = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}`;

                // 온라인 메뉴판 링크는 **Mobile Order 탭**으로 옮겼다(2026-09-12 Irene:
                // 「모바일오더하는 링크만 있는데?」). 손님에게 보내는 주소는 한자리에 모은다 —
                // 여기(Tables & QR)에도 두면 같은 링크가 두 군데가 되어 다시 흩어진다.

                if (operationSettings.orderTypes?.dineIn) {
                  cards.push({
                    key: 'dine-in',
                    label: 'Dine-in QR',
                    displayLabel: t('settings:tablesQr.dineInLabel'),
                    description: t('settings:tablesQr.dineInDesc'),
                    url: `${baseUrl}?order_type=dine-in`
                  });
                }
                if (operationSettings.orderTypes?.takeaway) {
                  cards.push({
                    key: 'takeaway',
                    label: 'Takeaway QR',
                    displayLabel: t('settings:tablesQr.takeawayLabel'),
                    description: t('settings:tablesQr.takeawayDesc'),
                    url: `${baseUrl}?order_type=takeaway`
                  });
                }
                if (operationSettings.orderTypes?.pickup) {
                  cards.push({
                    key: 'pickup',
                    label: 'Pickup QR',
                    displayLabel: t('settings:tablesQr.pickupLabel'),
                    description: t('settings:tablesQr.pickupDesc'),
                    url: `${baseUrl}?order_type=pickup`
                  });
                }
                if (operationSettings.orderTypes?.delivery) {
                  cards.push({
                    key: 'delivery',
                    label: 'Delivery QR',
                    displayLabel: t('settings:tablesQr.deliveryLabel'),
                    description: t('settings:tablesQr.deliveryDesc'),
                    url: `${baseUrl}?order_type=delivery`
                  });
                }
                if (reservationEnabled) {
                  cards.push({
                    key: 'reservation',
                    label: 'Reservation QR',
                    displayLabel: t('settings:tablesQr.reservationLabel'),
                    description: t('settings:tablesQr.reservationDesc'),
                    url: `${baseUrl}/reservation`
                  });
                }

                if (cards.length === 0) return null;
                return (
                  <SettingsCard style={{ gridColumn: '1 / -1' }}>
                    <CardTitle>{t('settings:operations.quickEntryQrTitle', 'Quick-entry QR codes')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:operations.quickEntryQrDesc')}
                      <br /><span style={{ color: '#6B7280' }}>{t('settings:operations.quickEntryQrHintPrefix')}<button type="button" onClick={() => handleTabChange('mobileOrder')} style={{ background: 'none', border: 'none', color: '#635BFF', textDecoration: 'underline', cursor: 'pointer', padding: 0, font: 'inherit' }}>{t('settings:operations.quickEntryQrHintLink')}</button>{t('settings:operations.quickEntryQrHintSuffix')}</span>
                    </p>
                    <TablesGrid>
                      {cards.map(card => {
                        const idSafe = `qe-${card.key}`;
                        return (
                          <TableItem key={idSafe}>
                            <TableNumber>{card.displayLabel}</TableNumber>
                            <div style={{ fontSize: '11px', color: '#6B7280', textAlign: 'center', marginBottom: '6px' }}>{card.description}</div>
                            <QRContainer>
                              <QRCodeCanvas id={`qr-${idSafe}`} value={card.url} size={100} level="H" includeMargin={true} style={{ display: 'none' }} />
                              <QRCodeSVG id={`qr-svg-${idSafe}`} value={card.url} size={100} level="H" includeMargin={true} />
                            </QRContainer>
                            <TableActions>
                              <ActionButton onClick={() => { navigator.clipboard?.writeText(card.url).catch(() => {}); }} title={t('settings:zonesGroups.copyTitle')}>{t('settings:zonesGroups.copy')}</ActionButton>
                              <ActionButton
                                onClick={() => {
                                  const svg = document.getElementById(`qr-svg-${idSafe}`);
                                  if (!svg) return;
                                  const svgData = new XMLSerializer().serializeToString(svg);
                                  const blob = new Blob([svgData], { type: 'image/svg+xml' });
                                  const a = document.createElement('a');
                                  a.href = URL.createObjectURL(blob);
                                  a.download = `${card.key}-qr.svg`;
                                  a.click();
                                  URL.revokeObjectURL(a.href);
                                }}
                                title={t('settings:tablesQr.downloadSvg')}
                              >SVG</ActionButton>
                              <ActionButton
                                onClick={() => {
                                  const canvas = document.getElementById(`qr-${idSafe}`) as HTMLCanvasElement;
                                  if (!canvas) return;
                                  const a = document.createElement('a');
                                  a.href = canvas.toDataURL('image/png');
                                  a.download = `${card.key}-qr.png`;
                                  a.click();
                                }}
                                title={t('settings:tablesQr.downloadPng')}
                              >PNG</ActionButton>
                              {/* 고정 QR 영수증 프린터 인쇄 — 테이블 QR 과 동일한 printTableQR (이 단말 활성 빌 프린터). */}
                              <ActionButton
                                onClick={() => {
                                  const canvas = document.getElementById(`qr-${idSafe}`) as HTMLCanvasElement | null;
                                  if (!canvas) return;
                                  printTableQR(card.label, canvas, storeSettings.name || 'Restaurant', null, operationSettings.timeZone || null, false);
                                }}
                                title={t('settings:zonesGroups.printTitle', { defaultValue: 'Print this QR on the receipt printer' })}
                              >{t('settings:zonesGroups.print', { defaultValue: 'Print' })}</ActionButton>
                            </TableActions>
                          </TableItem>
                        );
                      })}
                    </TablesGrid>
                  </SettingsCard>
                );
              })()}

              {/* External QR — custom-named QR codes for partner shops, hotel lobbies, etc. */}
              <SettingsCard style={{ gridColumn: '1 / -1' }}>
                <CardTitle>{t('settings:operations.externalQrTitle', 'External QR')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                  {t('settings:tablesQr.externalDesc')}
                  <br />
                  <span style={{ color: '#6B7280' }}>
                    {t('settings:tablesQr.externalDescHint')}
                  </span>
                </p>

                <FormGroup>
                  <Label>{t('settings:tablesQr.addCustomQr')}</Label>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'stretch' }}>
                    <AutoSaveField ref={externalQRRef} onSave={handleSave} style={{ flex: 1 }}>
                      <Input
                        type="text"
                        value={newExternalQR}
                        onChange={(e) => setNewExternalQR(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddExternalQR(); } }}
                        placeholder={t('settings:tablesQr.customQrPlaceholder')}
                        maxLength={20}
                      />
                    </AutoSaveField>
                    <button type="button"
                      type="button"
                      onClick={handleAddExternalQR}
                      style={{ padding: '10px 20px', background: '#635BFF', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}
                    >
                      {t('settings:tablesQr.add')}
                    </button>
                  </div>
                  <HelpText>
                    {t('settings:tablesQr.customQrHelp')}
                  </HelpText>
                </FormGroup>

                {normalizeQREntries(tableSettings.externalQRs).length > 0 && (
                  <>
                    <Divider />
                    <div style={{ marginTop: '24px' }}>
                      <h4 style={{ fontSize: '16px', fontWeight: 600, color: '#0A2540', marginBottom: '16px' }}>
                        {t('settings:tablesQr.externalListTitle', { count: normalizeQREntries(tableSettings.externalQRs).length })}
                      </h4>
                      <TablesGrid>
                        {normalizeQREntries(tableSettings.externalQRs).map((entry, idx) => {
                          const name = entry.name;
                          const qrUrl = externalQRUrl(name, entry.order_type);
                          const hasCoupon = !!entry.coupon_id;
                          const hasOrderTypePin = !!entry.order_type;
                          // Fallback option when the linked coupon is no longer in the active list
                          // (deactivated/expired). Avoids select value-mismatch and avoids a separate
                          // "Coupon unavailable" badge that would flicker while activeCoupons loads.
                          const optionExists = entry.coupon_id
                            ? activeCoupons.some(c => c.id === entry.coupon_id)
                            : true;
                          return (
                            <TableItem key={`ext-${idx}-${name}`} style={{
                              position: 'relative',
                              borderLeft: hasCoupon ? '4px solid #F59E0B' : undefined
                            }}>
                              <button type="button"
                                type="button"
                                onClick={() => handleRemoveExternalQR(name)}
                                title={t('settings:zonesGroups.delete')}
                                style={{
                                  position: 'absolute', top: '8px', right: '8px',
                                  width: '24px', height: '24px',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  background: 'transparent', border: 'none', borderRadius: '4px',
                                  color: '#6B7280', fontSize: '16px', lineHeight: 1, cursor: 'pointer',
                                  transition: 'all 0.15s'
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = '#FEE2E2'; e.currentTarget.style.color = '#DC2626'; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#6B7280'; }}
                              >
                                ✕
                              </button>
                              <TableNumber>{name}</TableNumber>
                              <QRContainer>
                                <QRCodeCanvas id={`qr-ext-${idx}`} value={qrUrl} size={100} level="H" includeMargin={true} style={{ display: 'none' }} />
                                <QRCodeSVG id={`qr-svg-ext-${idx}`} value={qrUrl} size={100} level="H" includeMargin={true} />
                              </QRContainer>
                              <AutoSaveField onSave={handleSave}>
                                <select
                                  value={entry.coupon_id ?? ''}
                                  onChange={(e) => handleChangeExternalQRCoupon(name, e.target.value ? Number(e.target.value) : null)}
                                  style={{
                                    width: '100%', padding: '6px 8px',
                                    border: '1px solid ' + (hasCoupon ? '#F59E0B' : '#C7CED6'),
                                    background: hasCoupon ? '#FFFBEB' : '#fff',
                                    borderRadius: '4px', fontSize: '12px'
                                  }}
                                  title={t('settings:tablesQr.couponSelectTitle')}
                                >
                                  <option value="">{t('settings:tablesQr.noDiscount')}</option>
                                  {activeCoupons.map(c => (
                                    <option key={c.id} value={c.id}>
                                      {c.code} ({c.type === 'percentage' ? `${c.value}%` : c.value})
                                    </option>
                                  ))}
                                  {entry.coupon_id && !optionExists && (
                                    <option value={entry.coupon_id} disabled>
                                      {t('settings:tablesQr.linkedCouponInactive')}
                                    </option>
                                  )}
                                </select>
                              </AutoSaveField>
                              <AutoSaveField onSave={handleSave}>
                                <select
                                  value={entry.order_type ?? ''}
                                  onChange={(e) => handleChangeExternalQROrderType(name, e.target.value ? (e.target.value as ExtOrderType) : null)}
                                  style={{
                                    width: '100%', padding: '6px 8px',
                                    border: '1px solid ' + (hasOrderTypePin ? '#635BFF' : '#C7CED6'),
                                    background: hasOrderTypePin ? '#F0EFFF' : '#fff',
                                    borderRadius: '4px', fontSize: '12px',
                                    marginTop: '6px'
                                  }}
                                  title={t('settings:tablesQr.orderTypeSelectTitle')}
                                >
                                  <option value="">{t('settings:tablesQr.customerPicks')}</option>
                                  <option value="dine-in" disabled={!operationSettings.orderTypes?.dineIn}>{t('settings:tablesQr.optDineIn')}</option>
                                  <option value="takeaway" disabled={!operationSettings.orderTypes?.takeaway}>{t('settings:tablesQr.optTakeaway')}</option>
                                  <option value="pickup" disabled={!operationSettings.orderTypes?.pickup}>{t('settings:tablesQr.optPickup')}</option>
                                  <option value="delivery" disabled={!operationSettings.orderTypes?.delivery}>{t('settings:tablesQr.optDelivery')}</option>
                                  <option value="reservation" disabled={!reservationEnabled}>{t('settings:tablesQr.optReservation')}</option>
                                </select>
                              </AutoSaveField>
                              <TableActions style={{ marginTop: '12px' }}>
                                <ActionButton onClick={() => handleDownloadExternalSVG(name, idx)} title={t('settings:tablesQr.downloadSvg')}>SVG</ActionButton>
                                <ActionButton onClick={() => handleDownloadExternalPNG(name, idx)} title={t('settings:tablesQr.downloadPng')}>PNG</ActionButton>
                                <ActionButton onClick={() => handlePrintExternalQR(name, idx)} title={t('settings:zonesGroups.printTitle')}>{t('settings:zonesGroups.print')}</ActionButton>
                              </TableActions>
                            </TableItem>
                          );
                        })}
                      </TablesGrid>
                    </div>
                  </>
                )}
              </SettingsCard>

              </SettingsGrid>
            </>
          )}

          {activeTab === 'mobileOrder' && (
            <>
              <SettingsGrid>
                {restaurantSlug && (
                  <SettingsCard>
                    <CardTitle>{t('settings:settingsPage.mobileOrderAccess')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.mobileOrderAccessHint')}
                    </p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 280 }}>
                        {/* 2026-12-14 카드가 반폭이 되어 한 줄 입력칸이면 주소 끝이 잘림 — 줄바꿈되는 읽기 전용 상자로 */}
                        <div style={{ fontSize: '13px', fontFamily: 'monospace', background: '#F8F9FC', border: '1px solid #C7CED6', borderRadius: '8px', padding: '10px 12px', color: '#0A2540', wordBreak: 'break-all', userSelect: 'all' }}>
                          {`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}`}
                        </div>
                        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                          <button type="button"
                            type="button"
                            onClick={() => {
                              const url = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}`;
                              navigator.clipboard?.writeText(url).then(() => {
                                setInfoModal({ open: true, title: t('common:done', 'Done'), message: t('settings:settingsPage.urlCopied') });
                              }).catch(() => {});
                            }}
                            style={{ padding: '8px 14px', background: '#635BFF', color: 'white', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}
                          >
                            {t('settings:settingsPage.copyUrl')}
                          </button>
                          <button type="button"
                            type="button"
                            onClick={() => handleTabChange('tablesQr')}
                            style={{ padding: '8px 14px', background: '#EEF2FF', color: '#635BFF', border: '1px solid #C7D2FE', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}
                          >
                            {t('settings:settingsPage.openQrManager')} →
                          </button>
                        </div>
                      </div>
                      <div style={{ padding: '8px', background: 'white', border: '1px solid #C7CED6', borderRadius: '8px' }}>
                        <QRCodeSVG value={`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}`} size={104} level="H" includeMargin={true} />
                      </div>
                    </div>
                  </SettingsCard>
                )}

                {/* 온라인 메뉴판 — **보여주기 전용**(주문·장바구니·손님정보 없음).
                    2026-09-12 Irene: 「모바일오더하는 링크만 있는데?」 — 이 링크가 Tables & QR 탭의
                    QR 묶음에 묻혀 있어 아무도 못 찾았다. 손님에게 보내는 주소는 **한자리에** 둔다. */}
                {restaurantSlug && (
                  <SettingsCard>
                    <CardTitle>{t('settings:settingsPage.entryCards.menuBoardLabel', 'Online menu (view only)')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.entryCards.menuBoardDesc', 'Share anywhere for promotion. Shows the menu and options only — no ordering, no customer details.')}
                    </p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 280 }}>
                        {/* 2026-12-14 카드가 반폭이 되어 한 줄 입력칸이면 주소 끝이 잘림 — 줄바꿈되는 읽기 전용 상자로 */}
                        <div style={{ fontSize: '13px', fontFamily: 'monospace', background: '#F8F9FC', border: '1px solid #C7CED6', borderRadius: '8px', padding: '10px 12px', color: '#0A2540', wordBreak: 'break-all', userSelect: 'all' }}>
                          {`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?menu=1`}
                        </div>
                        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const url = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?menu=1`;
                              navigator.clipboard?.writeText(url).then(() => {
                                setInfoModal({ open: true, title: t('common:done', 'Done'), message: t('settings:settingsPage.urlCopied') });
                              }).catch(() => {});
                            }}
                            style={{ padding: '8px 14px', background: '#635BFF', color: 'white', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}
                          >
                            {t('settings:settingsPage.copyUrl')}
                          </button>
                          <button
                            type="button"
                            onClick={() => { window.open(`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?menu=1`, '_blank'); }}
                            style={{ padding: '8px 14px', background: '#EEF2FF', color: '#635BFF', border: '1px solid #C7D2FE', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}
                          >
                            {t('common:shopLink.open', 'Open')}
                          </button>
                        </div>
                      </div>
                      <div style={{ padding: '8px', background: 'white', border: '1px solid #C7CED6', borderRadius: '8px' }}>
                        <QRCodeSVG value={`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?menu=1`} size={104} level="H" includeMargin={true} />
                      </div>
                    </div>
                  </SettingsCard>
                )}

                {/* Pause ordering — emergency stop, placed 2nd right under Mobile Order entry */}
                <SettingsCard style={{ gridColumn: '1 / -1', borderLeft: mobileSettings.pause_ordering ? '4px solid #DC2626' : undefined }}>
                  <CardTitle>{t('settings:settingsPage.pauseOrdering')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.pauseOrderingHint')}
                  </p>
                  <Toggle>
                    <ToggleLabel>
                      {t('settings:settingsPage.pauseOrderingActive')}
                    </ToggleLabel>
                    <AutoSaveField ref={mobileOrderPauseRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={mobileSettings.pause_ordering}
                          onChange={(e) => { setMobileSettings(prev => ({ ...prev, pause_ordering: e.target.checked })); mobileOrderPauseRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>
                  {mobileSettings.pause_ordering && (
                    <FormGroup style={{ marginTop: '16px' }}>
                      <Label>{t('settings:settingsPage.pauseMessageLabel')}</Label>
                      <AutoSaveField ref={mobileOrderPauseMessageRef} onSave={handleSave}>
                        <Input type="text"
                          placeholder={t('settings:settingsPage.pauseMessagePlaceholder')}
                          value={mobileSettings.pause_message}
                          onChange={(e) => { setMobileSettings(prev => ({ ...prev, pause_message: e.target.value })); }} />
                      </AutoSaveField>
                      <HelpText style={{ marginTop: '6px' }}>{t('settings:settingsPage.pauseMessageDefaultPreview')}</HelpText>
                    </FormGroup>
                  )}
                </SettingsCard>

                {/* 2026-12-14 카드 정리(Irene «카드들 정리 좀 해줘. 엉망이야»): 줄 맞춤 격자 대신 두 기둥으로 쌓는다 —
                    높이 제각각 카드가 옆 칸에 큰 빈 구멍을 만들던 것 해소 · 왼쪽 = 주문 받기(유형·유형별 설정·처리·빠른 주문) · 오른쪽 = 손님 화면·알림. */}
                <div style={{ gridColumn: '1 / -1' }}>
                <MobileOrderColumns>
                <MobileOrderColumn>
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.orderTypes')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.mobileCards.orderTypesHint', 'Choose which order types customers can use on mobile ordering')}
                  </p>
                  <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.dineIn')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.orderTypeHintDineIn')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderDineInRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.orderTypes?.dineIn ?? true}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, orderTypes: { ...prev.orderTypes, dineIn: e.target.checked } })); mobileOrderDineInRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.takeaway')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.orderTypeHintTakeaway')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderTakeawayRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.orderTypes?.takeaway ?? true}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, orderTypes: { ...prev.orderTypes, takeaway: e.target.checked } })); mobileOrderTakeawayRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.preorderPickup')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.orderTypeHintPickup')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderPickupRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.orderTypes?.pickup ?? false}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, orderTypes: { ...prev.orderTypes, pickup: e.target.checked } })); mobileOrderPickupRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.delivery')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.orderTypeHintDelivery')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderDeliveryRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.orderTypes?.delivery ?? false}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, orderTypes: { ...prev.orderTypes, delivery: e.target.checked } })); mobileOrderDeliveryRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.mobileCards.reservation', 'Reservation')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.mobileCards.reservationHint', 'Customers can book a table from the mobile order page')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField
                        ref={mobileOrderReservationRef}
                        onSave={async () => {
                          const token = getAuthToken();
                          // 현재 reservation_settings 가져와서 enabled 만 갱신 (다른 필드 보존)
                          const cur = await fetch(`/api/store/settings?restaurantId=${user?.restaurantId}`, {
                            headers: { Authorization: `Bearer ${token}` }
                          }).then(r => r.json()).catch(() => null);
                          const existing = cur?.data?.reservation_settings || {};
                          await fetch(`/api/store/settings?restaurantId=${user?.restaurantId}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                            body: JSON.stringify({
                              reservation_settings: { ...existing, enabled: reservationEnabled }
                            })
                          });
                          try { localStorage.setItem(reservationCacheKey, String(reservationEnabled)); } catch (_) {}
                        }}
                        type="toggle"
                      >
                      <ToggleSwitch>
                        <ToggleInput
                          type="checkbox"
                          checked={reservationEnabled}
                          onChange={(e) => {
                            setReservationEnabled(e.target.checked);
                            try { localStorage.setItem(reservationCacheKey, String(e.target.checked)); } catch (_) {}
                            mobileOrderReservationRef.current?.triggerSave();
                          }}
                        />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  {!(operationSettings.orderTypes?.dineIn ?? true) &&
                    !(operationSettings.orderTypes?.takeaway ?? true) &&
                    !(operationSettings.orderTypes?.pickup ?? false) &&
                    !(operationSettings.orderTypes?.delivery ?? false) && (
                    <div style={{
                      marginTop: '12px',
                      padding: '12px 14px',
                      background: '#FFF4E5',
                      border: '1px solid #FFB74D',
                      borderRadius: '8px',
                      color: '#7A4F0E',
                      fontSize: '13px',
                      lineHeight: 1.5
                    }}>
                      <strong>{t('settings:settingsPage.mobileCards.allTypesOffTitle', 'Mobile ordering is now disabled.')}</strong> {t('settings:settingsPage.mobileCards.allTypesOffBody', 'Customers scanning your QR code will see a "currently unavailable" message instead of the order page. Enable at least one order type to accept mobile orders.')}
                    </div>
                  )}
                </SettingsCard>

                {operationSettings.orderTypes?.pickup && (
                  <SettingsCard>
                    <CardTitle>{t('settings:settingsPage.pickupSettings')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.pickupSettingsHint')}
                    </p>
                    <FormGroup>
                      <Label>{t('settings:settingsPage.prepMinutes')}</Label>
                      <AutoSaveField ref={mobileOrderPickupPrepRef} onSave={handleSave}>
                        <Input type="number" min="0" step="5"
                          value={operationSettings.pickupSettings?.prepMinutes ?? 30}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, pickupSettings: { ...prev.pickupSettings, prepMinutes: Number(e.target.value) } })); }} />
                      </AutoSaveField>
                      <span style={{ color: '#4B5563', fontSize: '14px', marginLeft: '8px' }}>{t('settings:settingsPage.prepMinutesUnit')}</span>
                    </FormGroup>
                    <FormGroup>
                      <Label>{t('settings:settingsPage.pickupLocationNote')}</Label>
                      <AutoSaveField ref={mobileOrderPickupLocationRef} onSave={handleSave}>
                        <Input type="text"
                          placeholder={t('settings:settingsPage.pickupLocationPlaceholder')}
                          value={operationSettings.pickupSettings?.locationNote || ''}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, pickupSettings: { ...prev.pickupSettings, locationNote: e.target.value } })); }} />
                      </AutoSaveField>
                    </FormGroup>
                    <Toggle>
                      <ToggleLabel>
                        {t('settings:settingsPage.confirmationRequired')}
                        <span style={{ fontSize: 12, color: '#6B7280', fontWeight: 400, marginLeft: 8 }}>
                          ({t('settings:settingsPage.confirmationRequiredHint')})
                        </span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderPickupConfirmRef} onSave={handleSave} type="toggle">
                        <ToggleSwitch>
                          <ToggleInput type="checkbox"
                            checked={operationSettings.pickupSettings?.confirmationRequired ?? true}
                            onChange={(e) => { setOperationSettings(prev => ({ ...prev, pickupSettings: { ...prev.pickupSettings, confirmationRequired: e.target.checked } })); mobileOrderPickupConfirmRef.current?.triggerSave(); }} />
                          <ToggleSlider />
                        </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  </SettingsCard>
                )}

                {operationSettings.orderTypes?.takeaway && (
                  <SettingsCard>
                    <CardTitle>{t('settings:settingsPage.takeawaySettings')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.takeawaySettingsHint')}
                    </p>
                    <FormGroup>
                      <Label>{t('settings:settingsPage.prepMinutes')}</Label>
                      <AutoSaveField ref={mobileOrderTakeawayPrepRef} onSave={handleSave}>
                        <Input type="number" min="0" step="5"
                          value={operationSettings.takeawaySettings?.prepMinutes ?? 15}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, takeawaySettings: { ...prev.takeawaySettings, prepMinutes: Number(e.target.value) } })); }} />
                      </AutoSaveField>
                      <span style={{ color: '#4B5563', fontSize: '14px', marginLeft: '8px' }}>{t('settings:settingsPage.prepMinutesUnit')}</span>
                    </FormGroup>
                    <FormGroup>
                      <Label>{t('settings:settingsPage.packagingNote')}</Label>
                      <AutoSaveField ref={mobileOrderTakeawayPackagingRef} onSave={handleSave}>
                        <Input type="text"
                          placeholder={t('settings:settingsPage.packagingPlaceholder')}
                          value={operationSettings.takeawaySettings?.packagingNote || ''}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, takeawaySettings: { ...prev.takeawaySettings, packagingNote: e.target.value } })); }} />
                      </AutoSaveField>
                    </FormGroup>
                  </SettingsCard>
                )}

                {operationSettings.orderTypes?.delivery && (
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.deliveryPricingSettings')}</CardTitle>
                  <Toggle>
                      <ToggleLabel>{t('settings:settingsPage.enableDeliveryService')}</ToggleLabel>
                      <AutoSaveField ref={mobileOrderDeliveryEnabledRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.deliveryPricing?.enabled || false}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, enabled: e.target.checked } })); mobileOrderDeliveryEnabledRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>

                  {operationSettings.deliveryPricing?.enabled && (
                    <>
                      <Divider />
                      <FormGroup>
                        <Label>{t('settings:settingsPage.minimumOrderAmount')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <FeeInput type="number" step="1.00" value={operationSettings.deliveryPricing.minimumOrder}
                            onChange={(e) => { setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, minimumOrder: Number(e.target.value) } })); }} />
                        </AutoSaveField>
                        <span style={{ color: '#4B5563', fontSize: '14px' }}>{getCurrencySymbol(currencySettings.currency)}</span>
                        <HelpText>{t('settings:settingsPage.mobileCards.minimumOrderHelp', 'Minimum subtotal required for delivery orders (0 = no minimum)')}</HelpText>
                      </FormGroup>
                      <FormGroup>
                        <Label>{t('settings:settingsPage.freeDeliveryAbove')}</Label>
                        <AutoSaveField onSave={handleSave}>
                          <FeeInput type="number" step="1.00" value={operationSettings.deliveryPricing.freeAbove}
                            onChange={(e) => { setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, freeAbove: Number(e.target.value) } })); }} />
                        </AutoSaveField>
                        <span style={{ color: '#4B5563', fontSize: '14px' }}>{getCurrencySymbol(currencySettings.currency)}</span>
                        <HelpText>{t('settings:settingsPage.mobileCards.freeAboveHelp', 'Waive delivery fee if order subtotal exceeds this amount (999999 = never free)')}</HelpText>
                      </FormGroup>
                      <Divider />
                      <Label style={{ marginBottom: '16px' }}>{t('settings:settingsPage.deliveryZones')}</Label>
                      <HelpText style={{ marginBottom: '16px' }}>{t('settings:settingsPage.configureDeliveryZonesAndTheirCorrespondingFees')}</HelpText>
                          {(operationSettings.deliveryPricing.zones || []).map((zone: any, index: number) => (
                            <div key={index} style={{ background: '#F9FAFB', padding: '16px', borderRadius: '8px', marginBottom: '12px', border: '1px solid #C7CED6' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                <Label style={{ margin: 0 }}>{t('settings:settingsPage.mobileCards.zoneN', 'Zone {{n}}', { n: index + 1 })}</Label>
                                <button type="button" onClick={() => {
                                  const zones = [...(operationSettings.deliveryPricing.zones || [])]; zones.splice(index, 1);
                                  setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, zones } }));
                                  setTimeout(() => handleSave(), 300);
                                }} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: '14px', padding: '4px 8px' }}>{t('settings:settingsPage.remove')}</button>
                              </div>
                              <FormGroup><Label>{t('settings:settingsPage.zoneName')}</Label><AutoSaveField onSave={handleSave}><Input type="text" placeholder={t('settings:settingsPage.mobileCards.zoneNamePlaceholder', 'e.g., Zone A (City Center)') as string} value={zone.name}
                                onChange={(e) => { const zones = [...(operationSettings.deliveryPricing.zones || [])]; zones[index] = { ...zones[index], name: e.target.value };
                                  setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, zones } })); }} /></AutoSaveField></FormGroup>
                              <FormGroup><Label>{t('settings:settingsPage.description')}</Label><AutoSaveField onSave={handleSave}><Input type="text" placeholder={t('settings:settingsPage.mobileCards.zoneDescPlaceholder', 'e.g., 3km radius') as string} value={zone.description}
                                onChange={(e) => { const zones = [...(operationSettings.deliveryPricing.zones || [])]; zones[index] = { ...zones[index], description: e.target.value };
                                  setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, zones } })); }} /></AutoSaveField></FormGroup>
                              <FormGroup><Label>{t('settings:settingsPage.deliveryFee')}</Label><AutoSaveField onSave={handleSave}><FeeInput type="number" step="0.50" value={zone.fee}
                                onChange={(e) => { const zones = [...(operationSettings.deliveryPricing.zones || [])]; zones[index] = { ...zones[index], fee: Number(e.target.value) };
                                  setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, zones } })); }} /></AutoSaveField>
                                <span style={{ color: '#4B5563', fontSize: '14px' }}>{getCurrencySymbol(currencySettings.currency)}</span></FormGroup>
                            </div>
                          ))}
                          <button type="button" onClick={() => {
                            const zones = [...(operationSettings.deliveryPricing.zones || [])]; zones.push({ id: `zone-${Date.now()}`, name: '', description: '', fee: 0 });
                            setOperationSettings(prev => ({ ...prev, deliveryPricing: { ...prev.deliveryPricing, zones } }));
                            setTimeout(() => handleSave(), 300);
                          }} style={{ width: '100%', padding: '12px', background: '#F0F4FF', border: '1px dashed #635BFF', borderRadius: '8px', color: '#635BFF', fontSize: '14px', fontWeight: '500', cursor: 'pointer', transition: 'all 0.2s' }}>
                            {t('settings:settingsPage.mobileCards.addDeliveryZone', 'Add Delivery Zone')}
                          </button>
                    </>
                  )}
                </SettingsCard>
                )}

                <SettingsCard>
                  <CardTitle>{t('settings:mobileOrder.orderProcessingTitle')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:mobileOrder.orderProcessingDesc')}
                  </p>
                  <Toggle>
                    <div style={{ flex: 1 }}>
                      <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:mobileOrder.requirePaymentLabel')}</ToggleLabel>
                      <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                        {t('settings:mobileOrder.requirePaymentDescOff')}<br/>
                        {t('settings:mobileOrder.requirePaymentDescOn')}
                      </p>
                    </div>
                    {/* 2026-05-27: UI 토글 의미 반전 — 매장 직원 직관에 맞춤.
                        ON  (체크) = "즉시 키친 발송" (사용자가 자연스럽게 기대하는 방향)
                        OFF (해제) = "결제 후 키친 발송" (안전 모드)
                        DB 컬럼 (`requirePaymentBeforeKitchen`) 의미는 그대로 — 단지 표시만 뒤집어
                        토글 ON 시 DB 에 false 저장. 라벨/설명도 함께 바뀜. */}
                    <AutoSaveField ref={requirePaymentBeforeKitchenRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput
                          type="checkbox"
                          checked={!(operationSettings.mobileOrderProcessing?.requirePaymentBeforeKitchen ?? false)}
                          onChange={(e) => {
                            // UI ON = 즉시 발송 = DB false
                            const sendImmediately = e.target.checked;
                            setOperationSettings(prev => ({
                              ...prev,
                              mobileOrderProcessing: { ...prev.mobileOrderProcessing, requirePaymentBeforeKitchen: !sendImmediately }
                            }));
                            requirePaymentBeforeKitchenRef.current?.triggerSave();
                          }}
                        />
                        <ToggleSlider />
                      </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>

                </SettingsCard>

                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.quickOrder')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.mobileCards.quickOrderHint', 'Allow customers to order without providing contact information')}
                  </p>
                  <Toggle>
                      <ToggleLabel>
                        <span>{t('settings:settingsPage.allowQuickOrder')}</span>
                        <span style={{ fontSize: '12px', color: '#6B7280', fontWeight: 400, marginLeft: '8px' }}>({t('settings:settingsPage.mobileCards.quickOrderNoInfo', 'No customer info required')})</span>
                      </ToggleLabel>
                      <AutoSaveField ref={mobileOrderQuickOrderRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.allowQuickOrder !== false}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, allowQuickOrder: e.target.checked })); mobileOrderQuickOrderRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '8px' }}>
                    {operationSettings.allowQuickOrder !== false
                      ? t('settings:settingsPage.mobileCards.quickOrderOn', 'Customers can place orders without entering their name or phone number')
                      : t('settings:settingsPage.mobileCards.quickOrderOff', 'Customers must sign in as Guest or Member to place an order')}
                  </p>
                  {operationSettings.allowQuickOrder !== false && (
                    <div style={{
                      marginTop: '12px',
                      padding: '12px 14px',
                      background: '#EEF2FF',
                      border: '1px solid #C7D2FE',
                      borderRadius: '8px',
                      color: '#3730A3',
                      fontSize: '13px',
                      lineHeight: 1.5
                    }}>
                      {t('settings:settingsPage.quickOrderCallout')}
                    </div>
                  )}
                </SettingsCard>
                </MobileOrderColumn>
                <MobileOrderColumn>
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.displayOptions')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.mobileCards.displayHint', 'Control which sections appear on the mobile menu')}
                  </p>
                  <Toggle>
                      <ToggleLabel>{t('settings:settingsPage.showFeaturedMenu')}</ToggleLabel>
                      <AutoSaveField ref={mobileOrderShowFeaturedRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={mobileSettings.show_featured}
                          onChange={(e) => { setMobileSettings(prev => ({ ...prev, show_featured: e.target.checked })); mobileOrderShowFeaturedRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '4px', marginBottom: '12px' }}>
                    {t('settings:settingsPage.mobileCards.featuredHint', 'Display recommended items in a dedicated tab (set in Menu Management)')}
                  </p>
                  <Toggle>
                      <ToggleLabel>{t('settings:settingsPage.showPopularMenu')}</ToggleLabel>
                      <AutoSaveField ref={mobileOrderShowPopularRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={mobileSettings.show_popular}
                          onChange={(e) => { setMobileSettings(prev => ({ ...prev, show_popular: e.target.checked })); mobileOrderShowPopularRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </Toggle>
                  <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '4px' }}>
                    {t('settings:settingsPage.mobileCards.popularHint', 'Show best-selling items based on recent order history')}
                  </p>

                  {/* Source categories — a sub-setting of "Show Popular Menu", shown only when it's on. */}
                  {mobileSettings.show_popular && categories.length > 0 && (
                    <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid #E6EBF1' }}>
                      <Label style={{ marginBottom: '4px' }}>{t('settings:settingsPage.popularMenuCategories')}</Label>
                      <p style={{ color: '#6B7280', fontSize: '12px', marginTop: 0, marginBottom: '12px' }}>
                        {t('settings:settingsPage.popularMenuCategoriesHint')}
                      </p>
                      {categories.map((cat: any) => {
                        const isExcluded = (mobileSettings.popular_excluded_category_ids || []).includes(cat.id);
                        return (
                          <Toggle key={cat.id}>
                            <ToggleLabel style={{ fontSize: '13px' }}>{cat.emoji || '🍽️'} {cat.name}</ToggleLabel>
                            <AutoSaveField ref={(h: AutoSaveHandle | null) => { if (h) paymentRefsMap.current.set(`popular-${cat.id}`, h); }} onSave={handleSave} type="toggle">
                            <ToggleSwitch>
                              <ToggleInput type="checkbox" checked={!isExcluded}
                                onChange={(e) => {
                                  setMobileSettings(prev => {
                                    const ids = prev.popular_excluded_category_ids.filter(id => id !== cat.id);
                                    if (!e.target.checked) ids.push(cat.id);
                                    return { ...prev, popular_excluded_category_ids: ids };
                                  });
                                  paymentRefsMap.current.get(`popular-${cat.id}`)?.triggerSave();
                                }} />
                              <ToggleSlider />
                            </ToggleSwitch>
                            </AutoSaveField>
                          </Toggle>
                        );
                      })}
                    </div>
                  )}
                </SettingsCard>

                {/* #11c 모바일 애드온(크로스셀) 추천 마스터 토글 */}
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.crossSell', 'Add-on Recommendations')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.crossSellHint', 'Show a "You might also like" suggestion (e.g. desserts, drinks) after a customer adds an item on mobile ordering.')}
                  </p>
                  <Toggle>
                    <ToggleLabel>
                      <span>{t('settings:settingsPage.crossSellEnable', 'Show add-on recommendations')}</span>
                    </ToggleLabel>
                    <AutoSaveField ref={crossSellEnabledRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={operationSettings.crossSellEnabled === true}
                          onChange={(e) => { setOperationSettings(prev => ({ ...prev, crossSellEnabled: e.target.checked })); crossSellEnabledRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>
                  <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '8px' }}>
                    {operationSettings.crossSellEnabled === true
                      ? t('settings:settingsPage.crossSellOnHint', 'Recommendations are shown. Items from the same category as the viewed product are skipped automatically.')
                      : t('settings:settingsPage.crossSellOffHint', 'No add-on suggestions are shown on mobile ordering.')}
                  </p>
                </SettingsCard>

                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.mobileOrderAlerts', 'Mobile Order Alerts')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.mobileOrderAlertsHint', 'How staff are notified when a new mobile/QR order arrives. Sidebar badge and Floor Plan dot are always shown.')}
                  </p>
                  <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.alertBannerOnAllPages', 'Show notification banner on all pages')}</ToggleLabel>
                    <AutoSaveField onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput
                          type="checkbox"
                          checked={operationSettings.mobileOrderAlerts?.bannerEnabled !== false}
                          onChange={(e) => {
                            setOperationSettings(prev => ({
                              ...prev,
                              mobileOrderAlerts: { ...(prev.mobileOrderAlerts || { bannerEnabled: true, soundEnabled: true, soundType: 'bell' }), bannerEnabled: e.target.checked }
                            }));
                          }}
                        />
                        <ToggleSlider />
                      </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>
                  <p style={{ color: '#6B7C93', fontSize: '13px', marginTop: '8px' }}>
                    {t('settings:settingsPage.mobileAlertSoundMoved', 'The new-order alert sound is now set in Operations → Order Notification Sounds (shared across all screens).')}
                  </p>
                </SettingsCard>
                </MobileOrderColumn>
                </MobileOrderColumns>
                </div>

                {/* Time restrictions — 2026-12-14: 두 장을 나란히 두면 일정 많은 쪽 때문에 옆 카드 아래가 크게 비어(AI 테스트 e035070f) 각각 한 줄 전체로 펴고, 안의 일정 상자는 격자로 나란히. */}
                <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '24px' }}>
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.categoryTimeRestrictions')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('menu:menuManagementPage.categoryScheduleIntro', 'Limit categories to certain hours. Choose where each schedule applies. Categories without a schedule are always available.')}
                  </p>
                  <AutoSaveField ref={mobileOrderCategorySchedulesRef} onSave={handleSave} type="list">
                    <>
                      {/* Add-schedule control pinned at the TOP (mirrors Item Time Restrictions
                          search placement) so it's always reachable without scrolling past the list. */}
                      {(() => {
                        const scheduledIds = new Set((mobileSettings.category_schedules || []).map(s => s.category_id?.toString()));
                        const availableCats = categories.filter((c: any) => !scheduledIds.has(c.id?.toString()));
                        if (availableCats.length === 0) return (
                          <p style={{ color: '#6B7280', fontSize: '13px', textAlign: 'center', padding: '12px' }}>{t('settings:settingsPage.allCategoriesHaveSchedulesAssigned')}</p>
                        );
                        return (
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '16px', maxWidth: '560px' }}>
                            <select
                              id="add-schedule-cat"
                              style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '12px 16px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: 'white' }}
                            >
                              {availableCats.map((cat: any) => (
                                <option key={cat.id} value={cat.id}>{cat.emoji || '🍽️'} {cat.name}</option>
                              ))}
                            </select>
                            <button type="button" onClick={() => {
                              const sel = document.getElementById('add-schedule-cat') as HTMLSelectElement;
                              if (!sel?.value) return;
                              const catId = parseInt(sel.value);
                              setMobileSettings(prev => ({
                                ...prev,
                                category_schedules: [...prev.category_schedules, { category_id: catId, start_time: '09:00', end_time: '22:00', days: [], display: 'hide', apply_to: 'mobile' }]
                              }));
                              mobileOrderCategorySchedulesRef.current?.triggerSave();
                            }} style={{ padding: '10px 16px', background: '#F0F4FF', border: '1px dashed #635BFF', borderRadius: '8px', color: '#635BFF', fontSize: '14px', fontWeight: '500', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                              {t('settings:settingsPage.mobileCards.addSchedule', 'Add Schedule')}
                            </button>
                          </div>
                        );
                      })()}
                      <ScheduleEntryGrid>
                      {(mobileSettings.category_schedules || []).map((sched, index) => {
                        const cat = categories.find((c: any) => c.id === sched.category_id || c.id?.toString() === sched.category_id?.toString());
                        return (
                          <div key={index} style={{ background: '#F9FAFB', padding: '16px', borderRadius: '8px', marginBottom: '12px', border: '1px solid #C7CED6' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                              <Label style={{ margin: 0 }}>{cat ? `${cat.emoji || '🍽️'} ${cat.name}` : t('settings:settingsPage.mobileCards.categoryN', 'Category #{{id}}', { id: sched.category_id })}</Label>
                              <button type="button" onClick={() => {
                                setMobileSettings(prev => ({ ...prev, category_schedules: prev.category_schedules.filter((_, i) => i !== index) }));
                                mobileOrderCategorySchedulesRef.current?.triggerSave();
                              }} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: '14px', padding: '4px 8px' }}>{t('settings:settingsPage.remove')}</button>
                            </div>
                            <div style={{ display: 'flex', gap: '10px', flexDirection: 'column', alignItems: 'stretch' }}>
                              <FormGroup style={{ flex: 1, marginBottom: 0 }}>
                                <Label>{t('settings:settingsPage.availableFrom')}</Label>
                                <Input type="time" value={sched.start_time}
                                  onChange={(e) => {
                                    setMobileSettings(prev => {
                                      const arr = [...prev.category_schedules];
                                      arr[index] = { ...arr[index], start_time: e.target.value };
                                      return { ...prev, category_schedules: arr };
                                    });
                                    mobileOrderCategorySchedulesRef.current?.triggerSave();
                                  }} />
                              </FormGroup>
                              <FormGroup style={{ flex: 1, marginBottom: 0 }}>
                                <Label>{t('settings:settingsPage.availableUntil')}</Label>
                                <Input type="time" value={sched.end_time}
                                  onChange={(e) => {
                                    setMobileSettings(prev => {
                                      const arr = [...prev.category_schedules];
                                      arr[index] = { ...arr[index], end_time: e.target.value };
                                      return { ...prev, category_schedules: arr };
                                    });
                                    mobileOrderCategorySchedulesRef.current?.triggerSave();
                                  }} />
                              </FormGroup>
                            </div>

                            {/* Days of week — none selected = every day */}
                            <div style={{ marginTop: '12px' }}>
                              <Label>{t('settings:settingsPage.scheduleDays', 'Days')}</Label>
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                {[0, 1, 2, 3, 4, 5, 6].map(d => {
                                  const days = Array.isArray(sched.days) ? sched.days : [];
                                  const on = days.includes(d);
                                  return (
                                    <button key={d} type="button"
                                      onClick={() => {
                                        setMobileSettings(prev => {
                                          const arr = [...prev.category_schedules];
                                          const cur = Array.isArray(arr[index].days) ? arr[index].days! : [];
                                          const next = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d].sort((a, b) => a - b);
                                          arr[index] = { ...arr[index], days: next };
                                          return { ...prev, category_schedules: arr };
                                        });
                                        mobileOrderCategorySchedulesRef.current?.triggerSave();
                                      }}
                                      style={{ width: '42px', height: '36px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 500,
                                        border: on ? '1px solid #635BFF' : '1px solid #C7CED6',
                                        background: on ? '#635BFF' : '#FFFFFF', color: on ? '#FFFFFF' : '#4B5563' }}>
                                      {t('settings:settingsPage.weekdayShortList', 'Su,Mo,Tu,We,Th,Fr,Sa').split(',')[d]}
                                    </button>
                                  );
                                })}
                              </div>
                              {(!sched.days || sched.days.length === 0) && (
                                <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{t('settings:settingsPage.everyDay', 'Every day')}</div>
                              )}
                            </div>

                            {/* Event date range — optional, for limited-time events */}
                            <div style={{ marginTop: '12px', display: 'flex', gap: '10px', flexDirection: 'column' }}>
                              <FormGroup style={{ flex: 1, marginBottom: 0 }}>
                                <Label>{t('settings:settingsPage.eventStart', 'Event start (optional)')}</Label>
                                <DateField value={sched.start_date || ''} placeholder={t('settings:settingsPage.noDateLimit', 'No limit')}
                                  onChange={(v) => {
                                    setMobileSettings(prev => {
                                      const arr = [...prev.category_schedules];
                                      arr[index] = { ...arr[index], start_date: v || null };
                                      return { ...prev, category_schedules: arr };
                                    });
                                    mobileOrderCategorySchedulesRef.current?.triggerSave();
                                  }} />
                              </FormGroup>
                              <FormGroup style={{ flex: 1, marginBottom: 0 }}>
                                <Label>{t('settings:settingsPage.eventEnd', 'Event end (optional)')}</Label>
                                <DateField value={sched.end_date || ''} placeholder={t('settings:settingsPage.noDateLimit', 'No limit')}
                                  onChange={(v) => {
                                    setMobileSettings(prev => {
                                      const arr = [...prev.category_schedules];
                                      arr[index] = { ...arr[index], end_date: v || null };
                                      return { ...prev, category_schedules: arr };
                                    });
                                    mobileOrderCategorySchedulesRef.current?.triggerSave();
                                  }} />
                              </FormGroup>
                            </div>

                            {/* Where this schedule applies — mobile & kiosk / POS / both (absent = mobile) */}
                            <div style={{ marginTop: '12px' }}>
                              <ScheduleChannelSelect value={sched.apply_to}
                                onChange={(a) => {
                                  setMobileSettings(prev => {
                                    const arr = [...prev.category_schedules];
                                    arr[index] = { ...arr[index], apply_to: a };
                                    return { ...prev, category_schedules: arr };
                                  });
                                  mobileOrderCategorySchedulesRef.current?.triggerSave();
                                }}
                                labelStyle={{ fontSize: '14px', fontWeight: 500, color: '#0A2540', marginBottom: '8px' }}
                                inputStyle={{ width: '100%', boxSizing: 'border-box', padding: '12px 16px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: 'white' }} />
                            </div>

                            {/* Off-schedule display mode (mobile only — hidden for POS-only schedules) */}
                            {sched.apply_to !== 'pos' && (
                            <FormGroup style={{ marginTop: '12px', marginBottom: 0 }}>
                              <Label>{t('settings:settingsPage.whenOffSchedule', 'When off-schedule')}</Label>
                              <select value={sched.display || 'hide'}
                                onChange={(e) => {
                                  setMobileSettings(prev => {
                                    const arr = [...prev.category_schedules];
                                    arr[index] = { ...arr[index], display: e.target.value as 'hide' | 'disable' };
                                    return { ...prev, category_schedules: arr };
                                  });
                                  mobileOrderCategorySchedulesRef.current?.triggerSave();
                                }}
                                style={{ width: '100%', padding: '12px 16px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: 'white' }}>
                                <option value="hide">{t('settings:settingsPage.offScheduleHide', 'Hide from menu')}</option>
                                <option value="disable">{t('settings:settingsPage.offScheduleDisable', 'Show as unavailable')}</option>
                              </select>
                            </FormGroup>
                            )}
                            {(sched.apply_to === 'pos' || sched.apply_to === 'both') && (
                              <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '6px' }}>
                                {t('menu:menuManagementPage.schedulePosAlwaysGrey', 'On POS, off-schedule items are always shown greyed out and cannot be added.')}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      </ScheduleEntryGrid>
                    </>
                  </AutoSaveField>
                </SettingsCard>

                {/* Category discounts (mobile_settings.category_price_rules — discount % only). 2026-12-15 */}
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.categoryDiscounts', 'Category Discounts')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.categoryDiscountsHint', 'Take a % off every item in a category — always, or only at certain times (happy hour, events). A discount set on the item itself wins over the category discount.')}
                  </p>
                  <AutoSaveField ref={mobileOrderCategoryDiscountsRef} onSave={handleSave} type="list">
                    <CategoryDiscountList
                      rules={mobileSettings.category_price_rules || []}
                      categories={categories as any}
                      Grid={ScheduleEntryGrid as any}
                      onChange={(next) => {
                        setMobileSettings(prev => ({ ...prev, category_price_rules: next }));
                        // 잘못된 값(빈 칸 등)이 있으면 저장하지 않는다 — 칸 아래 안내가 보이고, 고치면 저장된다.
                        if (next.every(r => !priceRuleError(r))) mobileOrderCategoryDiscountsRef.current?.triggerSave();
                      }} />
                  </AutoSaveField>
                </SettingsCard>

                {/* By Item — per-item availability (Product.availability). Mirrors the By Category list. */}
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.itemTimeRestrictions', 'Item Time Restrictions')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.itemTimeRestrictionsHint', 'Restrict individual menu items to certain hours or days (e.g. a weekday-only dish). Choose where each schedule applies — mobile menu & kiosk, POS, or both. Items without a schedule are always available.')}
                  </p>
                  {(() => {
                    const scheduled = allProducts.filter((p: any) => p.availability && typeof p.availability === 'object');
                    const eligible = allProducts.filter((p: any) => !p.availability);
                    const searchLower = itemSchedAddSearch.trim().toLowerCase();
                    const filtered = searchLower
                      ? eligible.filter((p: any) => (p.name && p.name.toLowerCase().includes(searchLower)) || (p.code && String(p.code).toLowerCase().includes(searchLower)))
                      : eligible;
                    const catById = new Map<string, any>(categories.map((c: any) => [String(c.id), c]));
                    const getCatFor = (prod: any) => catById.get(String(prod.categoryId ?? prod.category_id ?? prod.category));
                    const dropdownOpen = showItemSchedAdd;
                    const defaultSched = { start_time: '09:00', end_time: '22:00', days: [], display: 'hide' as const, apply_to: 'mobile' as const };
                    const putAvail = async (id: number, availability: any) => {
                      const token = getAuthToken();
                      await fetch(`/api/menu/product/${id}?restaurantId=${user?.restaurantId}`, {
                        method: 'PUT',
                        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                        body: JSON.stringify({ availability })
                      });
                    };
                    const addSched = async (prod: any) => {
                      setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, availability: defaultSched } : p));
                      setItemSchedAddSearch(''); setShowItemSchedAdd(false); itemSchedInputRef.current?.blur();
                      setItemSchedJustAddedId(prod.id);
                      setTimeout(() => setItemSchedJustAddedId((cur) => cur === prod.id ? null : cur), 1800);
                      await putAvail(prod.id, defaultSched);
                    };
                    return (
                      <>
                        <div style={{ position: 'relative', marginBottom: '12px', maxWidth: '560px' }}>
                          <input
                            ref={itemSchedInputRef}
                            type="text"
                            placeholder={t('settings:settingsPage.searchItemToSchedule', 'Search menu item to schedule...') as string}
                            value={itemSchedAddSearch}
                            onChange={(e) => setItemSchedAddSearch(e.target.value)}
                            onFocus={() => setShowItemSchedAdd(true)}
                            onBlur={() => { setTimeout(() => setShowItemSchedAdd(false), 200); }}
                            onKeyDown={(e) => { if (e.key === 'Escape') { setItemSchedAddSearch(''); (e.target as HTMLInputElement).blur(); } }}
                            disabled={eligible.length === 0 && !itemSchedAddSearch}
                            style={{
                              width: '100%', padding: '10px 12px 10px 36px',
                              border: `1px solid ${dropdownOpen ? '#635BFF' : '#C7CED6'}`,
                              borderRadius: '8px', fontSize: '14px', outline: 'none', boxSizing: 'border-box',
                              background: `white url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%236B7280' stroke-width='2'><circle cx='11' cy='11' r='7'/><line x1='21' y1='21' x2='16.65' y2='16.65'/></svg>") no-repeat 12px center`,
                              boxShadow: dropdownOpen ? '0 0 0 3px rgba(99, 91, 255, 0.1)' : 'none',
                              transition: 'border-color 0.15s, box-shadow 0.15s'
                            }}
                          />
                          {dropdownOpen && (
                            <div onMouseDown={(e) => e.preventDefault()} style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: '280px', overflowY: 'auto', background: 'white', border: '1px solid #C7CED6', borderRadius: '8px', boxShadow: '0 8px 16px rgba(0,0,0,0.12)', zIndex: 100 }}>
                              {eligible.length === 0 ? (
                                <div style={{ padding: '14px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>
                                  {t('settings:settingsPage.allItemsScheduled', 'All menu items already have a schedule.')}
                                </div>
                              ) : filtered.length === 0 ? (
                                <div style={{ padding: '14px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>
                                  {t('settings:settingsPage.noMatchingMenuItems', 'No matching menu items.')}
                                </div>
                              ) : (
                                filtered.slice(0, 20).map((item: any) => {
                                  const cat = getCatFor(item);
                                  return (
                                    <div key={item.id} onClick={() => addSched(item)}
                                      style={{ padding: '12px 16px', cursor: 'pointer', fontSize: '13px', color: '#0A2540', borderBottom: '1px solid #F1F4F8', display: 'flex', alignItems: 'center', gap: '12px', background: 'white', transition: 'background 0.1s' }}
                                      onMouseEnter={(e) => e.currentTarget.style.background = '#F5F3FF'}
                                      onMouseLeave={(e) => e.currentTarget.style.background = 'white'}>
                                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {cat && <span style={{ color: '#4B5563', marginRight: '6px' }}>{cat.emoji}</span>}
                                        <span style={{ fontWeight: 500 }}>{item.name}</span>
                                      </span>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>

                        {scheduled.length === 0 ? (
                          <div style={{ padding: '24px', background: '#F9FAFB', border: '1px dashed #C7CED6', borderRadius: '8px', textAlign: 'center', color: '#4B5563', fontSize: '13px', lineHeight: 1.5 }}>
                            {allProducts.length === 0
                              ? t('settings:settingsPage.noMenuItemsForSchedule', 'No menu items yet. Add menu items first to set per-item schedules.')
                              : t('settings:settingsPage.noItemSchedulesHint', 'No items are time-restricted. Search above to schedule a specific item.')}
                          </div>
                        ) : (
                          <ScheduleEntryGrid>
                          {scheduled.map((prod: any) => {
                            const cat = getCatFor(prod);
                            return (
                              <div key={prod.id} style={{ background: itemSchedJustAddedId === prod.id ? '#EEF2FF' : '#F9FAFB', padding: '16px', borderRadius: '8px', marginBottom: '12px', border: '1px solid #C7CED6', transition: 'background 1.2s ease' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                  <Label style={{ margin: 0 }}>{cat ? `${cat.emoji || '🍽️'} ` : ''}{prod.name}</Label>
                                  <button type="button"
                                    title={t('settings:settingsPage.removeItemSchedule', 'Remove schedule (always available)') as string}
                                    onClick={async () => {
                                      setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, availability: null } : p));
                                      await putAvail(prod.id, null);
                                    }}
                                    style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: '14px', padding: '4px 8px' }}>
                                    {t('settings:settingsPage.remove')}
                                  </button>
                                </div>
                                <AutoSaveField type="list" debounceMs={1200} onSave={async () => {
                                  const cur = allProducts.find((p: any) => p.id === prod.id);
                                  await putAvail(prod.id, cur?.availability ?? null);
                                }}>
                                  <ItemScheduleEditor hideToggle value={prod.availability} onChange={(v) => {
                                    setAllProducts(prev => prev.map((p: any) => p.id === prod.id ? { ...p, availability: v } : p));
                                  }} />
                                </AutoSaveField>
                              </div>
                            );
                          })}
                          </ScheduleEntryGrid>
                        )}
                      </>
                    );
                  })()}
                </SettingsCard>

                {/* Item discounts / event prices — products.price_rule, the same field as the menu form. 2026-12-15 */}
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.itemDiscounts', 'Item Discounts / Event Prices')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.itemDiscountsHint', 'Give a menu item a % discount or a different price — always, or only at certain times. Customers see the original price crossed out. You can also set this in the menu item form.')}
                  </p>
                  <ItemDiscountList
                    products={allProducts}
                    setProducts={setAllProducts}
                    categories={categories as any}
                    Grid={ScheduleEntryGrid as any}
                    AutoSave={AutoSaveField}
                    formatMoney={(n) => `RM ${n.toFixed(2)}`}
                    saveRule={async (id, rule) => {
                      try {
                        const res = await fetch(`/api/menu/product/${id}?restaurantId=${user?.restaurantId}`, {
                          method: 'PUT',
                          headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
                          body: JSON.stringify({ price_rule: rule })
                        });
                        if (res.ok) return null;
                        const j = await res.json().catch(() => null);
                        return j?.message || j?.error?.message || t('menu:menuManagementPage.saveFailedMessage', { defaultValue: 'Failed to save menu item.' });
                      } catch {
                        return t('menu:menuManagementPage.saveFailedMessage', { defaultValue: 'Failed to save menu item.' });
                      }
                    }} />
                </SettingsCard>
                </div>

              </SettingsGrid>
            </>
          )}

          {/* 설정 › Kiosk (Fable 판정 .claude/fable-verdict-20261007-kiosk-settings-entry.md D2) —
              ① 키오스크 사용 스위치 ② 등록된 태블릿 ③ (선택) 등록 없이 여는 주소. 켜야 결제수단에 Kiosk 열이 생긴다. */}
          {activeTab === 'kiosk' && (
            <>
              <SettingsGrid>
                <SettingsCard style={{ gridColumn: '1 / -1', borderLeft: mobileSettings.kiosk_enabled ? '4px solid #635BFF' : undefined }}>
                  <CardTitle>{t('settings:settingsPage.kioskTab.enableTitle')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:settingsPage.kioskTab.enableHint')}
                  </p>
                  <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.kioskTab.enableLabel')}</ToggleLabel>
                    <AutoSaveField ref={kioskEnabledRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={mobileSettings.kiosk_enabled}
                          onChange={(e) => { setMobileSettings(prev => ({ ...prev, kiosk_enabled: e.target.checked })); kioskEnabledRef.current?.triggerSave(); }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                    </AutoSaveField>
                  </Toggle>
                  {mobileSettings.kiosk_enabled && (
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '16px' }}>
                      <UIButton variant="outline" size="small" onClick={() => handleTabChange('payment')}>{t('settings:settingsPage.kioskTab.goPayment')}</UIButton>
                      <UIButton variant="outline" size="small" onClick={() => handleTabChange('payment')}>{t('settings:settingsPage.kioskTab.goTerminal')}</UIButton>
                    </div>
                  )}
                </SettingsCard>

                {/* 키오스크 메뉴 보기 방식 — 둘러보기(기본) / 한 화면에 하나씩. 폰·메뉴판은 영향 없음 (Fable kiosk-two-modes §2) */}
                {mobileSettings.kiosk_enabled && (
                  <SettingsCard style={{ gridColumn: '1 / -1' }}>
                    <CardTitle>{t('settings:settingsPage.kioskTab.menuModeTitle', 'Kiosk menu view')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.kioskTab.menuModeHint', 'The view a kiosk shows first. It can also be switched on the kiosk screen itself (the tablet remembers it). Phones are not affected.')}
                    </p>
                    <AutoSaveField ref={kioskMenuModeRef} onSave={handleSave} type="toggle">
                      <div role="radiogroup" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                        {(['browse', 'guided'] as const).map(mode => {
                          const on = mobileSettings.kiosk_menu_mode === mode;
                          return (
                            <label key={mode} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '14px 16px', borderRadius: '10px', cursor: 'pointer', border: `1px solid ${on ? '#635BFF' : '#C7CED6'}`, background: on ? '#F0EFFF' : '#FFFFFF' }}>
                              <input type="radio" name="kiosk_menu_mode" checked={on} style={{ marginTop: '3px' }}
                                onChange={() => { setMobileSettings(prev => ({ ...prev, kiosk_menu_mode: mode })); kioskMenuModeRef.current?.triggerSave(); }} />
                              <span>
                                <span style={{ display: 'block', fontWeight: 600, color: '#0A2540', fontSize: '14px' }}>
                                  {mode === 'browse'
                                    ? t('settings:settingsPage.kioskTab.menuModeBrowse', 'Browse (default)')
                                    : t('settings:settingsPage.kioskTab.menuModeGuided', 'One step at a time')}
                                </span>
                                <span style={{ display: 'block', color: '#4B5563', fontSize: '13px', marginTop: '4px' }}>
                                  {mode === 'browse'
                                    ? t('settings:settingsPage.kioskTab.menuModeBrowseHint', 'Categories on the side, menu grid and cart on one screen.')
                                    : t('settings:settingsPage.kioskTab.menuModeGuidedHint', 'Big category tiles, then one choice per screen: category › subcategory › item › each option › final price.')}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </AutoSaveField>
                  </SettingsCard>
                )}

                {/* ② 등록된 키오스크 태블릿 — 꺼져 있어도 목록·해제는 보인다(잃어버린 기기를 끊을 수 있게) */}
                <SettingsCard style={{ gridColumn: '1 / -1' }}>
                  <KioskDevicesCard restaurantId={user?.restaurantId} timeZone={operationSettings.timeZone} enabled={mobileSettings.kiosk_enabled} />
                </SettingsCard>

                {/* ③ 등록 없이 화면만 키오스크 모양으로 여는 주소(선택) — 결제수단은 모바일과 같다(서버가 토큰으로 판정) */}
                {restaurantSlug && mobileSettings.kiosk_enabled && (
                  <SettingsCard style={{ gridColumn: '1 / -1' }}>
                    <CardTitle>{t('settings:settingsPage.kioskTab.urlCardTitle')}</CardTitle>
                    <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                      {t('settings:settingsPage.kioskAccessHint')}
                    </p>
                    {/* 2026-10-10 Irene «페이먼트 설정 넣었는데 바뀌지도 않아» — 이 주소 화면은 Kiosk 열을 읽지 않는다는 걸 설정 자리에서 한 줄로 */}
                    <p style={{ color: '#4B45C6', background: '#F0EFFF', border: '1px solid #DDD9FF', borderRadius: '8px', padding: '10px 12px', marginBottom: '16px', fontSize: '13px', fontWeight: 600 }}>
                      {t('settings:settingsPage.kioskTab.urlMobileColumnNote')}
                    </p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 280 }}>
                        <Input
                          readOnly
                          value={`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?kiosk=1`}
                          style={{ fontSize: '13px', fontFamily: 'monospace', background: '#F8F9FC' }}
                        />
                        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const url = `${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?kiosk=1`;
                              navigator.clipboard?.writeText(url).then(() => {
                                setInfoModal({ open: true, title: t('common:done', 'Done'), message: t('settings:settingsPage.urlCopied') });
                              }).catch(() => {});
                            }}
                            style={{ padding: '8px 14px', background: '#635BFF', color: 'white', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 500, cursor: 'pointer' }}
                          >
                            {t('settings:settingsPage.copyUrl')}
                          </button>
                        </div>
                      </div>
                      <div style={{ padding: '8px', background: 'white', border: '1px solid #C7CED6', borderRadius: '8px' }}>
                        <QRCodeSVG value={`${tableSettings.qrCodeBaseUrl}/mobile/${restaurantSlug}?kiosk=1`} size={104} level="H" includeMargin={true} />
                      </div>
                    </div>
                  </SettingsCard>
                )}

              </SettingsGrid>
            </>
          )}

          {activeTab === 'reservation' && (
            <ReservationSettingsTab />
          )}

          {activeTab === 'printer' && (
            <PrinterLockContext.Provider value={!printerEditable}><>
              {/* 2026-11-10 «프린터 설정 기기» 상태 줄 (관리자·SA) — 직원은 아래 옛 안내 그대로(보기 전용). */}
              {canEditPrinterSettings && !printerSettingsLoading && !printerSettingsError && (
                <PrinterScopeBar
                  t={t} state={printerScope.state} tag={setupDeviceTag} unlocked={printerScope.unlocked}
                  timeZone={operationSettings.timeZone} notice={printerScopeNotice}
                  onSetup={() => setScopeSetupOpen(true)} onChangeHere={() => setScopeOtherOpen(true)}
                  onRelock={() => printerScope.setUnlocked(false)}
                />
              )}
              {!canEditPrinterSettings && (<>
                {/* 2026-06-25 (Irene): 프린터 설정 변경 권한 안내 — 레스토랑 관리자 전용.
                  백엔드(routes/store.js)에서도 비-RA 저장 시 printer_settings 를 무시한다. */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                padding: '10px 14px', marginBottom: 16,
                background: canEditPrinterSettings ? '#F3F4F6' : '#FEF3F2',
                border: `1px solid ${canEditPrinterSettings ? '#E5E7EB' : '#FECDCA'}`,
                borderRadius: 8, fontSize: 13,
                color: canEditPrinterSettings ? '#374151' : '#B42318'
              }}>
                <span>
                  {canEditPrinterSettings
                    ? t('settings:printer.adminOnlyNotice', 'Printer settings can only be changed by the Restaurant Admin.')
                    : t('settings:printer.adminOnlyReadonly', 'View only — printer settings can only be changed by the Restaurant Admin, so these fields are locked. Staff can still turn on Emergency Routing Mode (in "When printing fails").')}
                </span>
              </div>
              </>)}
              <SetupDeviceModal
                t={t} isOpen={scopeSetupOpen} onClose={() => setScopeSetupOpen(false)} onConfirm={confirmSetupDevice}
                hasId={printerScope.hasId} deviceKind={printerScope.device.kind} defaultName={defaultScopeDeviceName}
                wsName={thisWorkstationName}
                notPrintingSeat={(() => {
                  const wsl: any[] = printerSettings.workstations || [];
                  if (wsl.length < 2) return null;
                  const mine = wsl.find((w: any) => w.id === activeWorkstationId);
                  if (mine && mine.billPrinter?.autoPrint) return null;
                  const printing = wsl.filter((w: any) => w.billPrinter?.autoPrint).map((w: any) => w.name).join(', ');
                  return printing || null;
                })()}
                busy={scopeBusy}
              />
              <OtherDeviceModal
                t={t} isOpen={scopeOtherOpen} onClose={() => setScopeOtherOpen(false)} onConfirm={confirmOtherDevice}
                tag={setupDeviceTag} hasId={printerScope.hasId} deviceKind={printerScope.device.kind}
                timeZone={operationSettings.timeZone} busy={scopeBusy}
              />
              {/* 2026-06-26 (item 7): load-state banner. A connection blip can make the
                  server return non-OK; without this the tab silently rendered the all-off
                  defaults, which staff misread as "the printers disappeared" (the DB was
                  fine). Show an explicit loading / error state and, on error, a Retry that
                  re-fetches. Save is independently blocked while loading or errored. */}
              {printerSettingsLoading && (
                <div style={{
                  padding: '10px 14px', marginBottom: 16, borderRadius: 8, fontSize: 13,
                  background: '#F3F4F6', border: '1px solid #E5E7EB', color: '#374151'
                }}>
                  {t('settings:printer.loading', 'Loading printer settings…')}
                </div>
              )}
              {!printerSettingsLoading && printerSettingsError && (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                  padding: '12px 14px', marginBottom: 16, borderRadius: 8, fontSize: 13,
                  background: '#FEF3F2', border: '1px solid #FECDCA', color: '#B42318'
                }}>
                  <span>
                    {t('settings:printer.loadError', "Couldn't load printer settings — check the connection and retry. The values shown may not be your saved settings, and changes will not be saved until this succeeds.")}
                  </span>
                  <button
                    type="button"
                    onClick={() => loadPrinterSettings()}
                    style={{
                      flexShrink: 0, padding: '6px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
                      cursor: 'pointer', background: '#B42318', color: '#fff', border: 'none'
                    }}
                  >
                    {t('common:retry', 'Retry')}
                  </button>
                </div>
              )}
              {/* 2026-11-08 (Irene «프린터 설정하러 들어갔는데 맨 아래에 설정이 있으면 어쩌라는 거야?» · Fable 설계):
                  탭을 일하는 순서 4절로 — §1 이 기기와 프린터 연결 → §2 자리마다 프린터 지정 → §3 인쇄물 내용 → §4 안 될 때.
                  §1 «Find Printers» 결과(qzTrayPrinters)가 §2 드롭다운을 채우므로 §1 은 반드시 §2 위. 카드 안쪽은 그대로 옮기기만 함. */}
              {!printerSettingsLoading && !!(printerSettings as any).emergencyMode && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 14px', marginBottom: 16, borderRadius: 8, fontSize: 13, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B42318' }}>
                  <span>{t('settings:printer.sections.emergencyOnBanner', 'Emergency mode is ON — every ticket is printing at the counter (receipt) printer.')}</span>
                  <UIButton variant="danger" size="small" onClick={() => document.getElementById('printer-sec-emergency')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                    {t('settings:printer.sections.emergencyOnGo', 'Open')}
                  </UIButton>
                </div>
              )}
              {/* 2026-11-12 (Irene «설정 안된 거 있으면 정확히 알려줘서 미싱 못하게»): 프린터가 안 정해진 주방 — 인쇄 코드와 같은 판정(utils/printerSetupGaps) */}
              {!printerSettingsLoading && !printerSettingsError && (() => {
                const gaps = findPrinterSetupGaps(printerSettings as any, (printerSettings as any).printerMode, kitchenStations.length > 0 ? kitchenStations.filter((st: any) => st.is_active !== false) : null);
                if (gaps.length === 0) return null;
                return (
                  <div data-testid="printer-gap-box" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '12px 14px', marginBottom: 16, borderRadius: 8, fontSize: 13, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>
                    <div style={{ flex: '1 1 260px' }}>
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>{t('settings:printer.gaps.title', 'These kitchens have no printer — their tickets will not print')}</div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {gaps.map((g) => (
                          <li key={g.kind === 'station' ? g.stationId : 'k'}>
                            {g.kind === 'station' ? g.name : t('settings:printer.gaps.kitchenMain', 'Kitchen printer')}
                          </li>
                        ))}
                      </ul>
                      {!canEditPrinterSettings && (
                        <div style={{ marginTop: 6 }}>{t('settings:printer.gaps.staff', 'Only the restaurant admin can choose printers — please tell them.')}</div>
                      )}
                    </div>
                    {canEditPrinterSettings && (
                      <UIButton variant="primary" size="small" onClick={() => document.getElementById('printer-sec-assign')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                        {t('settings:printer.gaps.go', 'Choose printers')}
                      </UIButton>
                    )}
                  </div>
                );
              })()}
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#6B7280', marginBottom: 8 }}>{t('settings:printer.sections.stripTitle', 'Set up in this order')}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {([
                    { n: 1, id: 'printer-sec-connect', label: t('settings:printer.sections.connect.title', 'Connect this device to the printers'), danger: false },
                    { n: 2, id: 'printer-sec-assign', label: t('settings:printer.sections.assign.title', 'Choose a printer for each place'), danger: false },
                    { n: 3, id: 'printer-sec-output', label: t('settings:printer.sections.output.title', 'What gets printed'), danger: false },
                    { n: 4, id: 'printer-sec-emergency', label: t('settings:printer.sections.emergency.title', 'When printing fails'), danger: true },
                  ] as const).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      style={{ flex: '1 1 180px', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: '#FAFBFF', border: '1px solid #E2E8F0', borderRadius: 10, cursor: 'pointer', textAlign: 'left' }}
                    >
                      <span style={{ flexShrink: 0, width: 24, height: 24, borderRadius: '50%', background: s.danger ? '#B42318' : '#635BFF', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{s.n}</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: '#0A2540' }}>{s.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div id="printer-sec-connect" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '8px 0 12px' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#635BFF', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>1</span>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#0A2540' }}>{t('settings:printer.sections.connect.title', 'Connect this device to the printers')}</div>
                    <div style={{ fontSize: 13, color: '#4B5563', marginTop: 2 }}>{t('settings:printer.sections.connect.sub', 'Find the printers this device can reach')}</div>
                  </div>
                </div>
              </div>
              {/* Android 앱: 따라 하기 5단계 + «자동 인쇄 준비» 점검을 §1 첫 카드(2026-11-02 맨 위로 올림 · 2026-11-08 단계 절 §1 첫 카드).
                  프린터 등록·자동 찾기 카드는 아래 «프린터 연결» 카드 안에 그대로. */}
              {!printerSettingsLoading && nativeSetup && (
                <SettingsCard style={{ marginBottom: '24px' }}>
                  <DeviceLine t={t} device={setupDev.device} detected={setupDev.detected} os={setupDev.os} standalone={setupDev.standalone} overridable={setupDev.overridable} onChange={changeSetupDevice} />
                  <AndroidPrintGuide t={t} />
                  <AndroidPrintReadiness
                    t={t}
                    printerNames={qzTrayPrinters}
                    kitchenAutoPrint={printerSettings.kitchenPrinter.enabled !== false && !!printerSettings.kitchenPrinter.autoPrint}
                    kitchenTargets={kitchenStations.length > 0
                      ? kitchenStations.map((st: any) => ({ label: st.name, address: (printerSettings.kitchenStationPrinters?.[st.id]?.address || printerSettings.kitchenPrinter.address || '') /* 스테이션 칸이 비면 인쇄는 주방 기본 프린터로 간다(billPrint sendToRawBTPrinter 폴백) */ }))
                      : (printerSettings.kitchenPrinter.enabled ? [{ label: t('settings:printer.androidReady.kitchen', { defaultValue: 'Kitchen' }), address: printerSettings.kitchenPrinter.address || '' }] : [])}
                    billTarget={(() => {
                      const wsList = printerSettings.workstations || [];
                      const ws = wsList.find((w: any) => w.id === activeWorkstationId) || (wsList.length <= 1 ? wsList[0] : null);
                      const bp: any = ws ? ws.billPrinter : printerSettings.billPrinter;
                      if (!bp || bp.enabled === false || (!ws && !printerSettings.billPrinter?.enabled)) return null;
                      return { label: t('settings:printer.androidReady.counter', { defaultValue: 'Counter (bill)' }), address: bp.address || '' };
                    })()}
                    workstationCount={(printerSettings.workstations || []).length}
                    appVersion={(window as any).__NATIVE_PRINT?.version || null}
                    thisDeviceIsPrintStation={(() => {
                      const ws = (printerSettings.workstations || []).find((w: any) => w.id === activeWorkstationId);
                      return !!ws && ws.billPrinter?.autoPrint !== false;
                    })()}
                  />
                  <TwoPrintersBlock
                    t={t}
                    workstations={(printerSettings.workstations || []) as any}
                    activeWorkstationId={activeWorkstationId}
                    kitchenAutoPrint={printerSettings.kitchenPrinter.enabled !== false && !!printerSettings.kitchenPrinter.autoPrint}
                  />
                </SettingsCard>
              )}
              {/* §1 안내 카드 — 2026-11-08 b (Irene «박스 안에 박스 … 가독성 엉망» · Fable 설계 .claude/fable-design-20261108b-printer-guide-ux-audit.md):
                  상자 0개 · 기기 줄 → 고르기 두 줄 → 번호 목록 하나 → 글 접힘. QZ Tray 설치·확인·찾기는 «인쇄 도우미» 단계의 버튼 줄.
                  버튼 핸들러·상태는 예전 QZ 상자 3개의 것 그대로(동작·호출 순서 변경 0). 안드로이드 앱은 위 카드가 안내, 이 카드는 등록 도구. */}
              <SettingsCard style={{ marginBottom: '24px' }}>
                {nativeSetup && (
                  <AndroidPrinterSetupCard bridge={nativeSetup} onRegistryChange={reloadNativePrinters} t={t} />
                )}
                {!nativeSetup && (<>
                  <DeviceLine t={t} device={setupDev.device} detected={setupDev.detected} os={setupDev.os} standalone={setupDev.standalone} overridable={setupDev.overridable} onChange={changeSetupDevice} />
                  {setupDev.device === 'android-browser' && (<>
                    <RecommendAppBox t={t} />
                    <TextFold title={t('settings:printer.setupGuide.rawbtFold', 'Keep using the browser instead (RawBT app)')}>
                      <div style={{ marginBottom: '6px' }}>{t('settings:printer.methodGuide.rawbtDesc')}</div>
                      <ol style={{ margin: '0 0 6px 18px', padding: 0 }}>
                        <li>{t('settings:printer.methodGuide.rawbtStep1')}</li>
                        <li>{t('settings:printer.methodGuide.rawbtStep2')}</li>
                        <li>{t('settings:printer.methodGuide.rawbtStep3')}</li>
                        <li>{t('settings:printer.methodGuide.rawbtStep4')}</li>
                        <li>{t('settings:printer.methodGuide.rawbtStep5')}</li>
                      </ol>
                      <div style={{ color: '#6B7280' }}>{t('settings:printer.methodGuide.rawbtNote')}</div>
                    </TextFold>
                  </>)}
                  {setupDev.device === 'ipad-browser' && (<>
                    <IpadBox t={t} />
                    <GuideFold t={t} testId="ipad-guide-fold">
                    <div style={{ fontSize: '12px', color: '#4B5563', lineHeight: 1.6, maxWidth: 760 }}>
                      <div style={{ marginBottom: '6px' }}>{t('settings:printer.methodGuide.browserDesc')}</div>
                      <ol style={{ margin: '0 0 0 18px', padding: 0 }}>
                        <li>{t('settings:printer.methodGuide.browserStep1')}</li>
                        <li>{t('settings:printer.methodGuide.browserStep2')}</li>
                        <li>{t('settings:printer.methodGuide.browserStep3')}</li>
                      </ol>
                    </div>
                    </GuideFold>
                  </>)}
                  {(setupDev.device === 'pc-browser' || setupDev.device === 'windows-app') && (<>
                    {/* 2026-11-09 Irene «접혀있게 해. 보고 싶은 사람만»: 도구 줄(설치·연결 확인·프린터 찾기)은 늘 보이고, 단계별 설정 방법만 접힘 */}
                          <div data-testid="setup-helper-row">
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                              {!isNativePrint && (<>
                                <UIButton variant="primary" size="small" onClick={() => window.open('/api/qz-tray/installer?os=windows', '_blank')}>
                                  {t('settings:printer.methodGuide.qzStep1WinBtn', 'Download Printer Setup (Windows)')}
                                </UIButton>
                                <UIButton variant="secondary" size="small" onClick={() => window.open('/api/qz-tray/installer?os=mac', '_blank')}>
                                  {t('settings:printer.methodGuide.qzStep1MacBtn', 'macOS')}
                                </UIButton>
                                <UIButton variant="secondary" size="small" disabled={qzDiagRunning}
                                  onClick={async () => {
                            setQzDiagRunning(true);
                            setQzDiagSteps([]);
                            setQzDiagTicket(null);
                            try {
                              const result = await runQZDiagnostic();
                              setQzDiagSteps(result.steps);
                              setQzDiagSummary(result.summary);
                              if (result.summary?.connected) setQzTrayStatus('connected');
                              if (result.ok) {
                                try {
                                  const printers = await getQZTrayPrinters();
                                  setQzTrayPrinters(printers);
                                } catch { /* non-fatal */ }
                              }
                            } catch (e: any) {
                              setQzDiagSteps([{ key: 'crash', label: t('settings:printer.methodGuide.qzDiagCrashed', 'Diagnostic crashed'), status: 'failed', detail: String(e?.message || e) }]);
                            } finally {
                              setQzDiagRunning(false);
                            }
                          }}
                                >{qzDiagRunning ? t('settings:printer.methodGuide.qzAutoTestRunning', 'Checking…') : t('settings:printer.methodGuide.qzStep2Btn', 'Check Connection')}</UIButton>
                              </>)}
                              <UIButton variant="secondary" size="small"
                                onClick={async () => {
                            setQzTrayStatus('connecting');
                            try {
                              if (isQZTrayConnected()) await disconnectQZTray();
                              const ok = await connectQZTray();
                              setQzTrayStatus(ok ? 'connected' : 'disconnected');
                              if (ok) {
                                const printers = await getQZTrayPrinters();
                                setQzTrayPrinters(printers);
                              }
                            } catch { setQzTrayStatus('disconnected'); }
                          }}
                              >{qzTrayStatus === 'connecting'
                                  ? t('settings:printer.methodGuide.qzConnectingBtn')
                                  : isNativePrint
                                    ? t('settings:printer.setupGuide.pc.reloadPrinters', 'Reload printers')
                                    : t('settings:printer.methodGuide.qzStep3Btn', 'Find Printers')}</UIButton>
                            </div>
                            {/* 상태 한 줄 — 앱은 QZ 가 없으니 «연결» 대신 찾은 프린터만 */}
                            <div data-testid="setup-helper-status" style={{ fontSize: '12px', color: '#4B5563', marginTop: '6px' }}>
                              {isNativePrint
                                ? (qzTrayPrinters.length > 0
                                    ? <>{t('settings:printer.methodGuide.qzDetectedPrinters')} <strong>{qzTrayPrinters.join(', ')}</strong></>
                                    : t('settings:printer.setupGuide.pc.noPrintersYet', 'No printers found on this PC yet.'))
                                : (<>
                                    <span style={{ color: qzTrayStatus === 'connected' ? '#059669' : qzTrayStatus === 'connecting' ? '#B45309' : '#6B7280', fontWeight: 600 }}>
                                      {qzTrayStatus === 'connected' ? '● ' : '○ '}
                                      {qzTrayStatus === 'connected'
                                        ? t('settings:printer.setupGuide.pc.qzConnected', 'Connected')
                                        : qzTrayStatus === 'connecting'
                                          ? t('settings:printer.methodGuide.qzStatusConnecting')
                                          : t('settings:printer.setupGuide.pc.qzNotConnected', 'Not connected — install, then “Check Connection”')}
                                    </span>
                                    {qzTrayPrinters.length > 0 && (<> · {t('settings:printer.methodGuide.qzDetectedPrinters')} <strong>{qzTrayPrinters.join(', ')}</strong></>)}
                                  </>)}
                            </div>
                            {/* 연결 확인 결과 — 평문 ✓/✗ 줄(상자 없음) */}
                            {!isNativePrint && qzDiagSteps.length > 0 && (
                              <div style={{ marginTop: '6px' }}>
                                {qzDiagSteps.map((st) => (
                                  <div key={st.key} style={{ fontSize: '12px', lineHeight: 1.6, color: st.status === 'ok' ? '#065F46' : '#B91C1C' }}>
                                    {st.status === 'ok' ? '✓ ' : '✗ '}<strong>{st.label}</strong>{st.detail ? ` — ${st.detail}` : ''}
                                  </div>
                                ))}
                                {qzDiagSteps.every((st) => st.status === 'ok') && (
                                  <div style={{ fontSize: '12px', color: '#065F46', fontWeight: 600 }}>
                                    {t('settings:printer.methodGuide.qzAutoTestAllOk', '✓ All good — receipts will print silently with no permission prompt.')}
                                  </div>
                                )}
                                {qzDiagSteps.some((st) => st.status === 'failed') && (
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginTop: '4px' }}>
                                    <UIButton variant="secondary" size="small" disabled={qzDiagSending || !!qzDiagTicket}
                                      onClick={async () => {
                                  setQzDiagSending(true);
                                  try {
                                    const r = await fetch('/api/qz-tray/diagnose', {
                                      method: 'POST',
                                      headers: { 'Authorization': `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
                                      body: JSON.stringify(qzDiagSummary || {})
                                    });
                                    const d = await r.json();
                                    setQzDiagTicket(d?.data?.ticketNumber || 'sent');
                                  } catch {
                                    setQzDiagTicket('error');
                                  } finally {
                                    setQzDiagSending(false);
                                  }
                                }}
                                    >{qzDiagSending
                                        ? t('settings:printer.methodGuide.qzSendingDiag', 'Sending…')
                                        : qzDiagTicket === 'error'
                                          ? t('settings:printer.methodGuide.qzSendDiagRetry', 'Send failed — retry')
                                          : qzDiagTicket
                                            ? t('settings:printer.methodGuide.qzSendDiagSent', 'Sent — support will reply')
                                            : t('settings:printer.methodGuide.qzSendDiagBtn', 'Send diagnostics to support')}</UIButton>
                                    {qzDiagTicket && qzDiagTicket !== 'error' && (
                                      <span style={{ fontSize: '12px', color: '#6B7280' }}>
                                        {t('settings:printer.methodGuide.qzTicketRef', 'Reference')}: <code>{qzDiagTicket}</code>
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                    <GuideFold t={t} testId="setup-guide-fold">
                      <SetupConnPicker t={t} conn={setupConn} onChange={setSetupConn} />
                      {setupConn && (
                        <SetupSteps t={t} device={setupDev.device} conn={setupConn} />
                      )}
                    </GuideFold>
                  </>)}
                  {setupDev.device === 'pc-browser' && (
                    <TextFold title={t('settings:printer.setupGuide.browserFold', 'No auto-print needed? Print with the browser’s print window instead')}>
                      <div style={{ marginBottom: '6px' }}>{t('settings:printer.methodGuide.browserDesc')}</div>
                      <ol style={{ margin: '0 0 0 18px', padding: 0 }}>
                        <li>{t('settings:printer.methodGuide.browserStep1')}</li>
                        <li>{t('settings:printer.methodGuide.browserStep2')}</li>
                        <li>{t('settings:printer.methodGuide.browserStep3')}</li>
                      </ol>
                    </TextFold>
                  )}
                  <TwoPrintersBlock
                    t={t}
                    workstations={(printerSettings.workstations || []) as any}
                    activeWorkstationId={activeWorkstationId}
                    kitchenAutoPrint={printerSettings.kitchenPrinter.enabled !== false && !!printerSettings.kitchenPrinter.autoPrint}
                  />
                </>)}
              </SettingsCard>

              <div id="printer-sec-assign" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '32px 0 12px' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#635BFF', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>2</span>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#0A2540' }}>{t('settings:printer.sections.assign.title', 'Choose a printer for each place')}</div>
                    <div style={{ fontSize: 13, color: '#4B5563', marginTop: 2 }}>{t('settings:printer.sections.assign.sub', 'Bill printer per POS · kitchen and station printers · test print · auto-print')}</div>
                  </div>
                </div>
                {/* Auto-Print Preview — opens the LAST 10 orders' per-station breakdown (preview only, no print). Moved 2026-11-08 to the §2 header. */}
                <button
                  type="button"
                  onClick={() => setAutoPrintPreviewOpen(true)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 8,
                    border: '1px solid #635BFF',
                    background: '#F0EFFF',
                    color: '#635BFF',
                    fontWeight: 600,
                    fontSize: 14,
                    cursor: 'pointer'
                  }}
                >
                  {t('settings:autoPrintPreview.title')}
                </button>
              </div>
              {canEditPrinterSettings && !printerSettingsLoading && !printerSettingsError && printerScope.state !== 'M' && (
                <PrinterScopeBar
                  compact t={t} state={printerScope.state} tag={setupDeviceTag} unlocked={printerScope.unlocked}
                  onSetup={() => setScopeSetupOpen(true)} onChangeHere={() => setScopeOtherOpen(true)}
                  onRelock={() => printerScope.setUnlocked(false)}
                />
              )}
              {!printerSettingsLoading && (
              <SettingsGrid>
                {/* Workstations Section — multi-POS bill printers (replaces single Bill Printer card).
                    2026-05-27: removed gridColumn:'1/-1' so this sits side-by-side with the
                    Kitchen Printer card on wide screens (2-column grid). Below 768px the parent
                    SettingsGrid collapses to a single column automatically. */}
                <SettingsCard>
                  <CardTitle>{t('settings:printer.workstations.title')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '16px', fontSize: '14px' }}>
                    {t('settings:printer.workstations.desc')}
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {(printerSettings.workstations || []).map((ws, wsIdx) => {
                      const wsBillMethod = (ws.billPrinter?.method || 'browser') as 'browser' | 'qztray' | 'rawbt';
                      const wsBillAddr = ws.billPrinter?.address || '';
                      const isActiveWs = activeWorkstationId === ws.id;
                      const canDelete = (printerSettings.workstations || []).length > 1;
                      const updateWs = (patch: any) => {
                        setPrinterSettings(prev => ({
                          ...prev,
                          workstations: (prev.workstations || []).map((w: any) => w.id === ws.id ? { ...w, ...patch, billPrinter: { ...w.billPrinter, ...(patch.billPrinter || {}) } } : w)
                        }));
                      };
                      const deleteWs = async () => {
                        if (!window.confirm(t('settings:printer.workstations.deleteConfirm', { name: ws.name }))) return;
                        // Compute new state and persist it atomically (handleSave's closure is stale here)
                        const newPS = {
                          ...printerSettings,
                          workstations: (printerSettings.workstations || []).filter((w: any) => w.id !== ws.id)
                        };
                        setPrinterSettings(newPS);
                        if (user?.restaurantId) {
                          try {
                            const token = getAuthToken();
                            const r = await fetch(`/api/restaurants/${user.restaurantId}`, {
                              method: 'PUT',
                              headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                              body: JSON.stringify({ printer_settings: newPS, printer_device: printerDevicePayload() })
                            });
                            const d = await r.json();
                            if (d && d.printerSettingsSkipped) handlePrinterSettingsSkipped();
                            setSaveStatus({ type: d.success ? 'success' : 'error', message: d.success ? 'Workstation deleted' : 'Delete failed' });
                          } catch { setSaveStatus({ type: 'error', message: 'Delete failed' }); }
                          setTimeout(() => setSaveStatus(null), 2000);
                        }
                      };
                      return (
                        <div key={ws.id} style={{ padding: '16px 20px', background: isActiveWs ? '#F5F3FF' : '#FFFFFF', border: isActiveWs ? '2px solid #635BFF' : '1px solid #C7CED6', borderRadius: '10px' }}>
                          {/* Header row: name input + active badge + action buttons.
                              Input gets flex: 1 1 100% so it always claims its own row first,
                              then buttons sit below in their own flex-shrink:0 row. This avoids
                              any overflow in the 2-column SettingsGrid where each card can be
                              ~440px wide on 10-inch tablets. */}
                          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', rowGap: '10px' }}>
                            <PrinterAutoSave onSave={handleSave} style={{ flex: '1 1 100%', minWidth: 0 }}>
                            <input
                              type="text"
                              value={ws.name || ''}
                              onChange={(e) => updateWs({ name: e.target.value })}
                              placeholder={t('settings:printer.workstations.nameInputPlaceholder')}
                              style={{ width: '100%', padding: '8px 12px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '14px', fontWeight: 600, boxSizing: 'border-box' }}
                            />
                            </PrinterAutoSave>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
                              {isActiveWs && (
                                <span style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 700, color: '#635BFF', background: '#EDE9FE', border: '1px solid #C4B5FD', borderRadius: '12px', letterSpacing: '0.3px', whiteSpace: 'nowrap' }}>{t('settings:printer.workstations.thisDevice')}</span>
                              )}
                              {!isActiveWs && (
                                <button type="button"
                                  onClick={() => setActiveWorkstationId(ws.id)}
                                  style={{ padding: '6px 12px', fontSize: '12px', border: '1px solid #635BFF', borderRadius: '6px', background: '#fff', color: '#635BFF', cursor: 'pointer', fontWeight: 500, whiteSpace: 'nowrap' }}
                                >{t('settings:printer.workstations.useOnDevice')}</button>
                              )}
                              <button type="button"
                                onClick={deleteWs}
                                disabled={!canDelete || !printerEditable}
                                title={canDelete ? t('settings:printer.workstations.deleteConfirm', { name: ws.name }) : t('settings:printer.workstations.atLeastOneRequired')}
                                style={{ padding: '6px 10px', fontSize: '12px', border: '1px solid #FCA5A5', borderRadius: '6px', background: '#fff', color: '#DC2626', cursor: canDelete ? 'pointer' : 'not-allowed', opacity: canDelete ? 1 : 0.4, whiteSpace: 'nowrap' }}
                              >{t('settings:printer.workstations.deleteBtn')}</button>
                            </div>
                          </div>

                          {/* Enabled toggle */}
                          <PrinterAutoSave onSave={handleSave} type="toggle">
                          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={ws.billPrinter?.enabled !== false}
                              onChange={(e) => updateWs({ billPrinter: { enabled: e.target.checked } })}
                              style={{ width: '16px', height: '16px', accentColor: '#635BFF' }}
                            />
                            <span style={{ fontSize: '13px', color: '#1F2937', fontWeight: 500 }}>{t('settings:printer.workstations.billEnabled')}</span>
                          </label>
                          </PrinterAutoSave>

                          {ws.billPrinter?.enabled !== false && (
                            <>
                              {/* Native desktop app: single printer dropdown (auto-loaded OS list). */}
                              {isNativePrint && (
                                <div style={{ marginBottom: '10px' }}>
                                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#1F2937', marginBottom: '4px' }}>{t('settings:printer.native.printerLabel', { defaultValue: 'Printer' })}</label>
                                  <NativePrinterSelect
                                    address={wsBillAddr}
                                    printers={qzTrayPrinters}
                                    hideOsDefault={!!nativeSetup}
                                    onChange={(address) => updateWs({ billPrinter: { method: address ? 'qztray' : 'browser', address } })}
                                    onTest={async () => {
                                      const ok = await qzTrayTestPrint(wsBillAddr || '');
                                      setSaveStatus({ type: ok ? 'success' : 'error', message: ok ? `Test print sent to ${ws.name}!` : `Failed to send test print to ${ws.name}.` });
                                      setTimeout(() => setSaveStatus(null), 3000);
                                    }}
                                    onAutoSave={handleSave}
                                    t={t}
                                    testLabel={t('settings:printer.stations.testBtn')}
                                    size="sm"
                                  />
                                </div>
                              )}
                              {/* Web / QZ Tray path (unchanged) — method select + IP + detected dropdown. */}
                              {!isNativePrint && (<>
                              {/* Method select */}
                              <div style={{ marginBottom: '10px' }}>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#1F2937', marginBottom: '4px' }}>{t('settings:printer.assign.methodLabel', 'Connection method')}</label>
                                <PrinterAutoSave onSave={handleSave} type="select">
                                <select
                                  value={wsBillMethod}
                                  onChange={(e) => updateWs({ billPrinter: { method: e.target.value as any } })}
                                  style={{ width: '100%', padding: '7px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '13px', background: '#fff' }}
                                >
                                  <option value="browser">{t('settings:printer.assign.optBrowser', 'Browser print window (this device’s default printer)')}</option>
                                  <option value="qztray">{t('settings:printer.assign.optQz', 'Printer name or IP (PC print helper QZ Tray)')}</option>
                                  <option value="rawbt">{t('settings:printer.assign.optRawbt', 'RawBT (Android browser)')}</option>
                                </select>
                                </PrinterAutoSave>
                              </div>

                              {/* QZ Tray: address + detected dropdown + Test */}
                              {wsBillMethod === 'qztray' && (
                                <div>
                                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '6px', rowGap: '8px', alignItems: 'stretch' }}>
                                    <PrinterAutoSave onSave={handleSave} style={{ flex: '1 1 240px', minWidth: 0 }}>
                                    <input
                                      type="text"
                                      value={wsBillAddr}
                                      onChange={(e) => updateWs({ billPrinter: { address: e.target.value } })}
                                      placeholder={t('settings:printer.assign.wsAddrPlaceholder', 'Blank = this device’s default printer · or 192.168.1.100:9100')}
                                      style={{ width: '100%', padding: '7px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '13px', fontFamily: 'monospace', boxSizing: 'border-box' }}
                                    />
                                    </PrinterAutoSave>
                                    <button type="button"
                                      onClick={async () => {
                                        const addr = wsBillAddr;
                                        // Empty address = use OS default on this device
                                        const ok = await qzTrayTestPrint(addr || (await (window as any).qz?.printers?.getDefault?.() || ''));
                                        setSaveStatus({ type: ok ? 'success' : 'error', message: ok ? `Test print sent to ${ws.name}!` : `Failed to send test print to ${ws.name}.` });
                                        setTimeout(() => setSaveStatus(null), 3000);
                                      }}
                                      style={{ padding: '7px 12px', fontSize: '12px', border: '1px solid #6B7280', borderRadius: '6px', background: '#fff', color: '#1F2937', cursor: 'pointer', whiteSpace: 'nowrap' }}
                                    >{t('settings:printer.stations.testBtn')}</button>
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#4B5563', marginBottom: '6px' }}>
                                    {t('settings:printer.assign.wsAddrTip', 'Tip: leave blank so each POS device uses its own default printer — or type a printer name, or IP:9100 for a network printer.')}
                                  </div>
                                  {qzTrayPrinters.length > 0 && (
                                    <div>
                                      <label style={{ fontSize: '11px', color: '#4B5563', marginBottom: '3px', display: 'block' }}>{t('settings:printer.assign.pickDetectedThis', 'Or pick a printer found on this device:')}</label>
                                      <PrinterAutoSave onSave={handleSave} type="select">
                                      <select
                                        value={wsBillAddr}
                                        onChange={(e) => updateWs({ billPrinter: { address: e.target.value } })}
                                        style={{ width: '100%', padding: '6px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '12px' }}
                                      >
                                        <option value="">-- Use OS default --</option>
                                        {qzTrayPrinters.map(p => (
                                          <option key={p} value={p}>{p}</option>
                                        ))}
                                      </select>
                                      </PrinterAutoSave>
                                    </div>
                                  )}
                                </div>
                              )}

                              {wsBillMethod === 'browser' && (
                                <div style={{ fontSize: '11px', color: '#4B5563' }}>{t('settings:printer.assign.wsBrowserInfo', 'Uses the default printer of the device that tapped “Use on this device” for this POS place.')}</div>
                              )}
                              {wsBillMethod === 'rawbt' && (
                                <div style={{ fontSize: '11px', color: '#4B5563' }}>{t('settings:printer.assign.wsRawbtInfo', 'Prints to the printer set inside the RawBT app on this Android device.')}</div>
                              )}
                              </>)}

                              {/* AutoPrint toggle */}
                              <PrinterAutoSave onSave={handleSave} type="toggle">
                              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={!!ws.billPrinter?.autoPrint}
                                  onChange={(e) => updateWs({ billPrinter: { autoPrint: e.target.checked } })}
                                  style={{ width: '16px', height: '16px', accentColor: '#635BFF' }}
                                />
                                <span style={{ fontSize: '13px', color: '#1F2937' }}>{t('settings:printer.workstations.autoPrintAfterPayment')}</span>
                              </label>
                              </PrinterAutoSave>
                              {/* M4 (Fable 점검): POS 자리 2개 이상이면 이 토글이 «주방 티켓을 찍는 기기» 도 정한다(폴러 판정 그대로 — 글만) */}
                              {(printerSettings.workstations || []).length >= 2 && (
                                <div style={{ fontSize: '11px', color: '#6B7280', lineHeight: 1.5, margin: '4px 0 0 26px' }}>
                                  {t('settings:printer.assign.wsAutoPrintHint', 'With 2 or more POS places: the device that tapped “Use on this device” on a place with this switch ON also prints the kitchen tickets. Switch it off on places that only take orders.')}
                                </div>
                              )}

                              {/* Auto-print sub-controls: copies + cash drawer. Shop-wide (receiptSettings),
                                  but shown here so cashier finds them right next to the trigger toggle. */}
                              {ws.billPrinter?.autoPrint && (
                                <div style={{ marginTop: '10px', marginLeft: '26px', padding: '10px 12px', background: '#F8F7FF', border: '1px solid #E5E3FF', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '13px', color: '#1F2937' }}>{t('settings:printer.workstations.copiesAfterPayment')}</span>
                                    <div style={{ display: 'flex', gap: '4px' }}>
                                      {[1, 2, 3].map(n => (
                                        <PrinterAutoSave key={n} onSave={handleSave} type="toggle">
                                        <button type="button"
                                          onClick={() => setReceiptSettings(prev => ({ ...prev, copiesAfterPayment: n }))}
                                          style={{
                                            minWidth: '36px', padding: '6px 10px', fontSize: '13px', fontWeight: 600,
                                            border: `1px solid ${receiptSettings.copiesAfterPayment === n ? '#635BFF' : '#C7CED6'}`,
                                            background: receiptSettings.copiesAfterPayment === n ? '#635BFF' : '#fff',
                                            color: receiptSettings.copiesAfterPayment === n ? '#fff' : '#1F2937',
                                            borderRadius: '6px', cursor: 'pointer'
                                          }}
                                        >{n}</button>
                                        </PrinterAutoSave>
                                      ))}
                                    </div>
                                    <span style={{ fontSize: '11px', color: '#6B7280' }}>{t('settings:printer.workstations.copiesHint')}</span>
                                  </div>
                                  <PrinterAutoSave onSave={handleSave} type="toggle">
                                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                                    <input
                                      type="checkbox"
                                      checked={receiptSettings.autoOpenDrawer !== false}
                                      onChange={(e) => setReceiptSettings(prev => ({ ...prev, autoOpenDrawer: e.target.checked }))}
                                      style={{ width: '16px', height: '16px', accentColor: '#635BFF' }}
                                    />
                                    <span style={{ fontSize: '13px', color: '#1F2937' }}>{t('settings:printer.workstations.autoOpenDrawer', 'Auto-open cash drawer on cash payment')}</span>
                                  </label>
                                  </PrinterAutoSave>
                                  <div style={{ fontSize: '11px', color: '#9CA3AF', fontStyle: 'italic' }}>{t('settings:printer.workstations.shopWideHint')}</div>
                                </div>
                              )}

                              {/* Full-order (consolidated) ticket to THIS POS. 2026-06-09 (Irene):
                                  one toggle per POS row — replaces the separate "Consolidated Order
                                  Ticket" card AND the redundant mirror-to-counter checkbox, and scales
                                  to any number of POS (add more with "+ Add Workstation"). */}
                              <PrinterAutoSave onSave={handleSave} type="toggle">
                              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginTop: '12px', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={!!(ws as any).consolidatedTicket}
                                  onChange={(e) => updateWs({ consolidatedTicket: e.target.checked })}
                                  style={{ width: '16px', height: '16px', accentColor: '#635BFF', marginTop: '2px' }}
                                />
                                <span style={{ fontSize: '13px', color: '#1F2937' }}>
                                  {t('settings:printer.workstations.consolidatedTicket', 'Print full order ticket here')}
                                  <span style={{ display: 'block', fontSize: '11px', fontWeight: 400, color: '#6B7280', marginTop: '2px' }}>
                                    {t('settings:printer.workstations.consolidatedTicketHint', 'Print the whole order on one ticket to this POS, alongside the per-station kitchen tickets — it does not replace them.')}
                                  </span>
                                </span>
                              </label>
                              </PrinterAutoSave>

                              {/* 2026-06-12 (Irene): 통합티켓 스테이션 범위 — 주방 쪽 워크스테이션은
                                  바 메뉴를 뺀(=선택한 주방 스테이션 메뉴만 모은) 통합티켓이 필요.
                                  미선택(전체) = 기존과 동일한 전체 주문 티켓. */}
                              {!!(ws as any).consolidatedTicket && kitchenStations.length > 0 && (
                                <div style={{ marginTop: '8px', marginLeft: '26px' }}>
                                  <div style={{ fontSize: '12px', color: '#6B7280', marginBottom: '6px' }}>
                                    {t('settings:printer.workstations.consolidatedStations', 'Ticket scope — kitchen stations')}
                                    <span style={{ display: 'block', fontSize: '11px', color: '#9CA3AF', marginTop: '1px' }}>
                                      {t('settings:printer.workstations.consolidatedStationsHint', 'Select stations to print only their items on this ticket. Nothing selected = full order.')}
                                    </span>
                                  </div>
                                  <PrinterAutoSave onSave={handleSave} type="toggle">
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                    {(() => {
                                      const sel: number[] = Array.isArray((ws as any).consolidatedStations) ? (ws as any).consolidatedStations : [];
                                      const allOn = sel.length === 0;
                                      const chip = (active: boolean): React.CSSProperties => ({
                                        padding: '6px 12px', borderRadius: '16px', fontSize: '12px', fontWeight: 600,
                                        cursor: 'pointer', border: `1px solid ${active ? '#C7D2FE' : '#E5E7EB'}`,
                                        background: active ? '#F0EFFF' : 'white', color: active ? '#4F46E5' : '#6B7280'
                                      });
                                      return (
                                        <>
                                          <button type="button" style={chip(allOn)}
                                            onClick={() => updateWs({ consolidatedStations: [] })}>
                                            {t('settings:printer.workstations.allStations', 'Full order')}
                                          </button>
                                          {kitchenStations.map((st: any) => {
                                            const on = sel.includes(Number(st.id));
                                            return (
                                              <button key={st.id} type="button" style={chip(on)}
                                                onClick={() => {
                                                  const next = on ? sel.filter(id => id !== Number(st.id)) : [...sel, Number(st.id)];
                                                  updateWs({ consolidatedStations: next });
                                                }}>
                                                {st.name}
                                              </button>
                                            );
                                          })}
                                        </>
                                      );
                                    })()}
                                  </div>
                                  </PrinterAutoSave>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* + Add Workstation — persist atomically with the new state */}
                  <button type="button"
                    disabled={!printerEditable}
                    onClick={async () => {
                      const newId = 'ws_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
                      const newName = `POS ${(printerSettings.workstations || []).length + 1}`;
                      const newPS = {
                        ...printerSettings,
                        workstations: [...(printerSettings.workstations || []), { id: newId, name: newName, billPrinter: { enabled: true, name: '', autoPrint: false, method: 'browser', address: '' } }]
                      };
                      setPrinterSettings(newPS);
                      if (user?.restaurantId) {
                        setSaveStatus({ type: 'success', message: 'Adding workstation…' });
                        try {
                          const token = getAuthToken();
                          const r = await fetch(`/api/restaurants/${user.restaurantId}`, {
                            method: 'PUT',
                            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                            body: JSON.stringify({ printer_settings: newPS, printer_device: printerDevicePayload() })
                          });
                          const d = await r.json();
                          if (d && d.printerSettingsSkipped) handlePrinterSettingsSkipped();
                          setSaveStatus({ type: d.success ? 'success' : 'error', message: d.success ? 'Workstation added' : 'Add failed' });
                        } catch { setSaveStatus({ type: 'error', message: 'Add failed' }); }
                        setTimeout(() => setSaveStatus(null), 2000);
                      }
                    }}
                    style={{ marginTop: '12px', padding: '10px 16px', fontSize: '13px', border: '1px dashed #635BFF', borderRadius: '8px', background: '#F5F3FF', color: '#635BFF', cursor: 'pointer', fontWeight: 600, width: '100%' }}
                  >{t('settings:printer.workstations.addBtn')}</button>
                </SettingsCard>

                {/* Kitchen Printer Card — Station 유무 관계없이 동일 */}
                <SettingsCard>
                  <CardTitle>{t('settings:settingsPage.kitchenPrinter')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '20px', fontSize: '14px' }}>
                    {t('settings:printer.kitchenPrinterDesc')}
                  </p>

                  <Toggle>
                    <ToggleLabel>{t('settings:settingsPage.enableKitchenPrinter')}</ToggleLabel>
                    <PrinterAutoSave ref={kitchenPrinterToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={printerSettings.kitchenPrinter.enabled}
                        onChange={(e) => {
                          setPrinterSettings(prev => ({
                            ...prev,
                            kitchenPrinter: { ...prev.kitchenPrinter, enabled: e.target.checked }
                          }));
                          kitchenPrinterToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </PrinterAutoSave>
                  </Toggle>

                  {/* 2026-06-17 매장 critical fix: per-station kitchen printer config (KQ1→KITCHEN 1 등)이
                      단일 "Enable Kitchen Printer" 토글 뒤에 숨겨져 있었다. 스테이션 기반 인쇄를 쓰는 매장은
                      이 토글이 OFF 라서 — 실제 station 프린터 설정이 DB 에 멀쩡히 있어도 — 화면에서 통째로
                      사라져 "프린터 설정이 날아간 것처럼" 보였다(스테이션을 쓰는 모든 매장 공통). 스테이션이
                      하나라도 있으면 토글과 무관하게 station 프린터 설정을 항상 표시한다. */}
                  {(printerSettings.kitchenPrinter.enabled || kitchenStations.length > 0) && (
                    <>
                      {/* Native desktop: master auto-print gate visibility. When OFF, NOTHING
                          auto-prints regardless of which printer is picked (measured MIN Cafe
                          state, 2026-07-07). Surface it clearly with a one-tap enable that
                          reuses the exact backlog-cutoff logic of the toggle below. */}
                      {isNativePrint && !printerSettings.kitchenPrinter.autoPrint && (
                        <div style={{ marginTop: '16px', padding: '12px 16px', background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: '8px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ fontSize: '13px', color: '#92400E', lineHeight: 1.5, flex: '1 1 240px' }}>
                            <strong>{t('settings:printer.native.autoPrintOffTitle', { defaultValue: 'Auto-print is off' })}</strong><br />
                            {t('settings:printer.native.autoPrintOffDesc', { defaultValue: 'Kitchen tickets will not print automatically when orders arrive. Turn it on so new orders print by themselves.' })}
                          </div>
                          <button type="button"
                            onClick={() => {
                              try { localStorage.setItem('kitchenAutoPrintEnabledAt', String(Date.now())); } catch { /* localStorage may be blocked */ }
                              setPrinterSettings(prev => ({ ...prev, kitchenPrinter: { ...prev.kitchenPrinter, autoPrint: true } }));
                              kitchenPrinterAutoPrintRef.current?.triggerSave();
                            }}
                            disabled={!printerEditable}
                            style={{ padding: '8px 16px', fontSize: '13px', fontWeight: 700, border: 'none', borderRadius: '8px', background: '#635BFF', color: '#fff', cursor: 'pointer', whiteSpace: 'nowrap' }}
                          >{t('settings:printer.native.autoPrintOnBtn', { defaultValue: 'Turn on auto-print' })}</button>
                        </div>
                      )}
                      {/* Native desktop app, no stations: single printer dropdown (auto-loaded OS list). */}
                      {isNativePrint && kitchenStations.length === 0 && (
                        <div style={{ marginTop: '16px' }}>
                          <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#1F2937', marginBottom: '6px' }}>{t('settings:printer.native.printerLabel', { defaultValue: 'Printer' })}</label>
                          <NativePrinterSelect
                            address={printerSettings.kitchenPrinter.address || ''}
                            printers={qzTrayPrinters}
                            hideOsDefault={!!nativeSetup}
                            onChange={(address) => setPrinterSettings(prev => ({ ...prev, kitchenPrinter: { ...prev.kitchenPrinter, method: address ? 'qztray' : 'browser', address } }))}
                            onTest={async () => {
                              const ok = await qzTrayTestPrint(printerSettings.kitchenPrinter.address || '');
                              setSaveStatus({ type: ok ? 'success' : 'error', message: ok ? 'Test print sent to kitchen printer!' : 'Failed to send test print.' });
                              setTimeout(() => setSaveStatus(null), 3000);
                            }}
                            onAutoSave={handleSave}
                            t={t}
                            testLabel="Test Print"
                          />
                        </div>
                      )}
                      {/* Per-printer method selector (default for kitchen + when no stations).
                          Each station can override below. Web / QZ Tray path (unchanged). */}
                      {kitchenStations.length === 0 && !isNativePrint && (
                        <div style={{ marginTop: '16px' }}>
                          <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#1F2937', marginBottom: '6px' }}>
                            {t('settings:printer.assign.methodLabel', 'Connection method')}
                          </label>
                          <PrinterAutoSave onSave={handleSave} type="select">
                          <select
                            value={printerSettings.kitchenPrinter.method || 'qztray'}
                            onChange={(e) => setPrinterSettings(prev => ({
                              ...prev,
                              kitchenPrinter: { ...prev.kitchenPrinter, method: e.target.value as any }
                            }))}
                            style={{ width: '100%', padding: '8px 12px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '14px', background: '#fff' }}
                          >
                            <option value="browser">{t('settings:printer.assign.optBrowser', 'Browser print window (this device’s default printer)')}</option>
                            <option value="qztray">{t('settings:printer.assign.optQz', 'Printer name or IP (PC print helper QZ Tray)')}</option>
                            <option value="rawbt">{t('settings:printer.assign.optRawbt', 'RawBT (Android browser)')}</option>
                          </select>
                          </PrinterAutoSave>
                        </div>
                      )}

                      {!(isNativePrint && kitchenStations.length === 0) && (
                      <div style={{ marginTop: '12px', padding: '12px 16px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '6px', fontSize: '13px', color: '#075985', lineHeight: '1.5' }}>
                        {kitchenStations.length > 0 ? (
                          <>{t('settings:printer.stations.eachStationOwnMethod')}</>
                        ) : printerSettings.kitchenPrinter.method === 'qztray' ? (
                          <>{t('settings:settingsPage.sendKitchenTicketsDirectlyToANetworkPrinterViaQzTray')}<br />{t('settings:settingsPage.enterTheKitchenPrintersNetworkIpAddressBelow')}</>
                        ) : printerSettings.kitchenPrinter.method === 'browser' ? (
                          <>{t('settings:settingsPage.opensBrowserPrintDialogForKitchenOrderTickets')}</>
                        ) : (
                          <>
                            Use a separate device for kitchen printing:<br />
                            1. Open Kitchen Display on a kitchen tablet<br />
                            2. Set RawBT default printer to your kitchen printer on that device<br />
                            3. Order tickets will auto-print when new orders arrive
                          </>
                        )}
                      </div>
                      )}

                      {(kitchenStations.length > 0 || (!isNativePrint && printerSettings.kitchenPrinter.method === 'qztray')) && (
                        <div style={{ marginTop: '16px' }}>
                          {kitchenStations.length > 0 ? (
                            /* Station별 프린터: 각 station 에 method select + IP/dropdown + Test */
                            <>
                              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#1F2937', marginBottom: '10px' }}>
                                {t('settings:printer.stations.title')}
                              </label>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                {kitchenStations.map((station: any) => {
                                  const sp = printerSettings.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true };
                                  const spMethod = (sp.method || 'qztray') as 'browser' | 'qztray' | 'rawbt';
                                  return (
                                    <div key={station.id} style={{ padding: '12px 16px', background: '#F1F4F8', border: '1px solid #E2E8F0', borderRadius: '6px' }}>
                                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#1F2937', marginBottom: '8px' }}>
                                        {station.name}
                                      </div>

                                      {/* Native desktop app: single printer dropdown (auto-loaded OS list). */}
                                      {isNativePrint && (
                                        <div style={{ marginBottom: '8px' }}>
                                          <label style={{ display: 'block', fontSize: '12px', color: '#4B5563', marginBottom: '4px' }}>{t('settings:printer.native.printerLabel', { defaultValue: 'Printer' })}</label>
                                          <NativePrinterSelect
                                            address={sp.address || ''}
                                            printers={qzTrayPrinters}
                                            hideOsDefault={!!nativeSetup}
                                            onChange={(address) => setPrinterSettings(prev => ({
                                              ...prev,
                                              kitchenStationPrinters: {
                                                ...prev.kitchenStationPrinters,
                                                [station.id]: {
                                                  ...(prev.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true }),
                                                  method: address ? 'qztray' : 'browser',
                                                  address,
                                                  stationName: station.name
                                                } as any
                                              }
                                            }))}
                                            onTest={async () => {
                                              const ok = await qzTrayTestPrint(sp.address || '');
                                              setSaveStatus({ type: ok ? 'success' : 'error', message: ok ? `Test print sent to ${station.name}!` : `Failed to send test print to ${station.name}.` });
                                              setTimeout(() => setSaveStatus(null), 3000);
                                            }}
                                            onAutoSave={handleSave}
                                            t={t}
                                            testLabel="Test"
                                            size="sm"
                                          />
                                          {/* 2026-07-09 (Irene, with MIN BAR): a station with NO printer picked is
                                              SILENTLY SKIPPED by the kitchen router (billPrint sendToRawBTPrinter:
                                              qztray + empty address → return false), so its tickets never print — the
                                              exact reason BAR came out blank. Make the required action visible instead
                                              of failing silently. Assigning a printer here writes address + method. */}
                                          {!sp.address && (
                                            <div style={{ marginTop: '6px', padding: '8px 10px', background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: '6px', fontSize: '12px', color: '#92400E', lineHeight: 1.45 }}>
                                              {t('settings:printer.stations.noPrinterWarning', { defaultValue: 'No printer selected — this station will NOT print. Pick a printer above (e.g. your USB thermal) so its tickets come out.' })}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      {/* Web / QZ Tray path (unchanged) — method select. */}
                                      {!isNativePrint && (
                                      <div style={{ marginBottom: '8px' }}>
                                        <label style={{ display: 'block', fontSize: '12px', color: '#4B5563', marginBottom: '4px' }}>{t('settings:printer.assign.methodLabel', 'Connection method')}</label>
                                        <PrinterAutoSave onSave={handleSave} type="select">
                                        <select
                                          value={spMethod}
                                          onChange={(e) => setPrinterSettings(prev => ({
                                            ...prev,
                                            kitchenStationPrinters: {
                                              ...prev.kitchenStationPrinters,
                                              [station.id]: {
                                                ...(prev.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true }),
                                                method: e.target.value as any,
                                                stationName: station.name
                                              } as any
                                            }
                                          }))}
                                          style={{ width: '100%', padding: '6px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '13px', background: '#fff' }}
                                        >
                                          <option value="browser">{t('settings:printer.assign.optBrowser', 'Browser print window (this device’s default printer)')}</option>
                                          <option value="qztray">{t('settings:printer.assign.optQz', 'Printer name or IP (PC print helper QZ Tray)')}</option>
                                          <option value="rawbt">{t('settings:printer.assign.optRawbt', 'RawBT (Android browser)')}</option>
                                        </select>
                                        </PrinterAutoSave>
                                      </div>
                                      )}

                                      {/* #6 주방 스테이션 인쇄 매수 (1~3장) — 인쇄 방식/라우팅 무변경, 같은 ticket 을 N번 발행 */}
                                      <div style={{ marginBottom: '8px' }}>
                                        <label style={{ display: 'block', fontSize: '12px', color: '#4B5563', marginBottom: '4px' }}>{t('settings:printer.kitchenCopies', { defaultValue: 'Print Copies' })}</label>
                                        <PrinterAutoSave onSave={handleSave} type="select">
                                        <select
                                          value={String(sp.copies || 1)}
                                          onChange={(e) => setPrinterSettings(prev => ({
                                            ...prev,
                                            kitchenStationPrinters: {
                                              ...prev.kitchenStationPrinters,
                                              [station.id]: {
                                                ...(prev.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true }),
                                                copies: parseInt(e.target.value, 10) || 1,
                                                stationName: station.name
                                              } as any
                                            }
                                          }))}
                                          style={{ width: '100%', padding: '6px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '13px', background: '#fff' }}
                                        >
                                          <option value="1">{t('settings:printer.copies1', { defaultValue: '1 copy' })}</option>
                                          <option value="2">{t('settings:printer.copies2', { defaultValue: '2 copies' })}</option>
                                          <option value="3">{t('settings:printer.copies3', { defaultValue: '3 copies' })}</option>
                                        </select>
                                        </PrinterAutoSave>
                                      </div>

                                      {/* Web / QZ Tray path (unchanged): per-method IP / detected dropdown / info. */}
                                      {!isNativePrint && (<>
                                      {/* QZ Tray: IP input + detected printer dropdown + Test */}
                                      {spMethod === 'qztray' && (
                                        <>
                                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                            <PrinterAutoSave onSave={handleSave} style={{ flex: '1 1 160px', minWidth: 0 }}>
                                            <input
                                              type="text"
                                              value={sp.address || ''}
                                              onChange={(e) => setPrinterSettings(prev => ({
                                                ...prev,
                                                kitchenStationPrinters: {
                                                  ...prev.kitchenStationPrinters,
                                                  [station.id]: {
                                                    ...(prev.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true }),
                                                    address: e.target.value,
                                                    stationName: station.name
                                                  } as any
                                                }
                                              }))}
                                              placeholder={t('settings:printer.stations.addressPlaceholder')}
                                              style={{
                                                width: '100%', padding: '7px 10px', border: '1px solid #6B7280', borderRadius: '6px',
                                                fontSize: '13px', fontFamily: 'monospace', boxSizing: 'border-box'
                                              }}
                                            />
                                            </PrinterAutoSave>
                                            <button type="button"
                                              onClick={async () => {
                                                const addr = sp.address;
                                                if (!addr) { setSaveStatus({ type: 'error', message: t('settings:printer.stations.testNeedsPrinter', 'Pick a printer for this station first.') }); setTimeout(() => setSaveStatus(null), 3000); return; } // M6: 빈 주소면 말없이 끝나지 않게
                                                const ok = await qzTrayTestPrint(addr);
                                                if (ok) {
                                                  setSaveStatus({ type: 'success', message: `Test print sent to ${station.name}!` });
                                                } else {
                                                  setSaveStatus({ type: 'error', message: `Failed to send test print to ${station.name}.` });
                                                }
                                                setTimeout(() => setSaveStatus(null), 3000);
                                              }}
                                              style={{
                                                padding: '7px 12px', fontSize: '12px', border: '1px solid #6B7280', borderRadius: '6px',
                                                background: '#fff', color: '#1F2937', cursor: 'pointer', whiteSpace: 'nowrap'
                                              }}
                                            >
                                              {t('settings:printer.stations.testBtn')}
                                            </button>
                                          </div>
                                          {qzTrayPrinters.length > 0 && (
                                            <div style={{ marginTop: '6px' }}>
                                              <label style={{ fontSize: '11px', color: '#4B5563', marginBottom: '3px', display: 'block' }}>{t('settings:printer.assign.pickDetected', 'Or pick a printer found on this device:')}</label>
                                              <PrinterAutoSave onSave={handleSave} type="select">
                                              <select
                                                value={sp.address || ''}
                                                onChange={(e) => setPrinterSettings(prev => ({
                                                  ...prev,
                                                  kitchenStationPrinters: {
                                                    ...prev.kitchenStationPrinters,
                                                    [station.id]: {
                                                      ...(prev.kitchenStationPrinters?.[station.id] || { name: '', autoPrint: true }),
                                                      address: e.target.value,
                                                      stationName: station.name
                                                    } as any
                                                  }
                                                }))}
                                                style={{ width: '100%', padding: '6px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '12px' }}
                                              >
                                                <option value="">{t('settings:printer.assign.selectPrinter', '-- Select printer --')}</option>
                                                {qzTrayPrinters.map(p => (
                                                  <option key={p} value={p}>{p}</option>
                                                ))}
                                              </select>
                                              </PrinterAutoSave>
                                            </div>
                                          )}
                                        </>
                                      )}

                                      {spMethod === 'browser' && (
                                        <div style={{ fontSize: '11px', color: '#6B7280' }}>
                                          {t('settings:printer.assign.stBrowserInfo', { defaultValue: 'Uses this device’s default printer — set the default printer of the printing device to the {{station}} printer.', station: station.name })}
                                        </div>
                                      )}
                                      {spMethod === 'rawbt' && (
                                        <div style={{ fontSize: '11px', color: '#6B7280' }}>
                                          {t('settings:printer.assign.stRawbtInfo', 'Prints to the printer set inside the RawBT app on this Android device.')}
                                        </div>
                                      )}
                                      </>)}
                                    </div>
                                  );
                                })}
                              </div>
                              <div style={{ fontSize: '11px', color: '#6B7280', marginTop: '6px' }}>
                                {t('settings:printer.stations.routingHint')}
                              </div>
                            </>
                          ) : (
                            /* Station 없을 때 단일 IP */
                            <>
                              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#1F2937', marginBottom: '6px' }}>
                                {t('settings:printer.assign.addrLabel', 'Printer address')}
                              </label>
                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <PrinterAutoSave onSave={handleSave} style={{ flex: '1 1 180px', minWidth: 0 }}>
                                <input
                                  type="text"
                                  value={printerSettings.kitchenPrinter.address || ''}
                                  onChange={(e) => setPrinterSettings(prev => ({
                                    ...prev,
                                    kitchenPrinter: { ...prev.kitchenPrinter, address: e.target.value }
                                  }))}
                                  placeholder="192.168.1.101:9100"
                                  style={{
                                    width: '100%', padding: '8px 12px', border: '1px solid #6B7280', borderRadius: '6px',
                                    fontSize: '14px', fontFamily: 'monospace', boxSizing: 'border-box'
                                  }}
                                />
                                </PrinterAutoSave>
                                <button type="button"
                                  onClick={async () => {
                                    const addr = printerSettings.kitchenPrinter.address;
                                    if (!addr) { setSaveStatus({ type: 'error', message: t('settings:printer.stations.testNeedsPrinter', 'Pick a printer for this station first.') }); setTimeout(() => setSaveStatus(null), 3000); return; } // M6: 빈 주소면 말없이 끝나지 않게
                                    const ok = await qzTrayTestPrint(addr);
                                    if (ok) {
                                      setSaveStatus({ type: 'success', message: 'Test print sent to kitchen printer!' });
                                    } else {
                                      setSaveStatus({ type: 'error', message: 'Failed to send test print. Check QZ Tray connection and printer address.' });
                                    }
                                    setTimeout(() => setSaveStatus(null), 3000);
                                  }}
                                  style={{
                                    padding: '8px 14px', fontSize: '13px', border: '1px solid #6B7280', borderRadius: '6px',
                                    background: '#fff', color: '#1F2937', cursor: 'pointer', whiteSpace: 'nowrap'
                                  }}
                                >
                                  {t('settings:printer.assign.testPrint', 'Test Print')}
                                </button>
                              </div>
                              <div style={{ fontSize: '11px', color: '#6B7280', marginTop: '4px' }}>
                                IP:Port (e.g. 192.168.1.101:9100) or OS printer name
                              </div>
                            </>
                          )}
                          {qzTrayPrinters.length > 0 && kitchenStations.length === 0 && (
                            <div style={{ marginTop: '8px' }}>
                              <label style={{ fontSize: '12px', color: '#4B5563', marginBottom: '4px', display: 'block' }}>{t('settings:printer.assign.pickDetected', 'Or pick a printer found on this device:')}</label>
                              <PrinterAutoSave onSave={handleSave} type="select">
                              <select
                                value={printerSettings.kitchenPrinter.address || ''}
                                onChange={(e) => setPrinterSettings(prev => ({
                                  ...prev,
                                  kitchenPrinter: { ...prev.kitchenPrinter, address: e.target.value }
                                }))}
                                style={{ width: '100%', padding: '6px 10px', border: '1px solid #6B7280', borderRadius: '6px', fontSize: '13px' }}
                              >
                                <option value="">{t('settings:printer.assign.selectPrinter', '-- Select printer --')}</option>
                                {qzTrayPrinters.map(p => (
                                  <option key={p} value={p}>{p}</option>
                                ))}
                              </select>
                              </PrinterAutoSave>
                            </div>
                          )}
                        </div>
                      )}

                      <PrinterAutoSave ref={kitchenPrinterAutoPrintRef} onSave={handleSave} type="toggle">
                      <label style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '16px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={printerSettings.kitchenPrinter.autoPrint}
                          onChange={(e) => {
                            // 2026-06-04 (Irene, docs/PRINT_RULES_MATRIX § 8.7): backlog cutoff.
                            // Record the EXACT moment autoPrint turns ON so the poller only
                            // auto-prints orders created from this point forward — switching
                            // ON must NOT flush the backlog that piled up while it was OFF.
                            // Cleared on OFF so the next ON starts a fresh cutoff.
                            try {
                              if (e.target.checked) localStorage.setItem('kitchenAutoPrintEnabledAt', String(Date.now()));
                              else localStorage.removeItem('kitchenAutoPrintEnabledAt');
                            } catch { /* localStorage may be blocked */ }
                            setPrinterSettings(prev => ({
                              ...prev,
                              kitchenPrinter: { ...prev.kitchenPrinter, autoPrint: e.target.checked }
                            }));
                            kitchenPrinterAutoPrintRef.current?.triggerSave();
                          }}
                          style={{ width: '18px', height: '18px', accentColor: '#635BFF' }}
                        />
                        <span style={{ fontSize: '14px', color: '#1F2937' }}>{t('settings:settingsPage.autoprintOnNewOrder')}</span>
                      </label>
                      </PrinterAutoSave>
                    </>
                  )}
                </SettingsCard>
              </SettingsGrid>
              )}

              <div id="printer-sec-output" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '32px 0 12px' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#635BFF', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>3</span>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#0A2540' }}>{t('settings:printer.sections.output.title', 'What gets printed')}</div>
                    <div style={{ fontSize: 13, color: '#4B5563', marginTop: 2 }}>{t('settings:printer.sections.output.sub', 'Print format · kitchen ticket options · receipt design')}</div>
                  </div>
                </div>
              </div>
              {canEditPrinterSettings && !printerSettingsLoading && !printerSettingsError && printerScope.state !== 'M' && (
                <PrinterScopeBar
                  compact t={t} state={printerScope.state} tag={setupDeviceTag} unlocked={printerScope.unlocked}
                  onSetup={() => setScopeSetupOpen(true)} onChangeHere={() => setScopeOtherOpen(true)}
                  onRelock={() => printerScope.setUnlocked(false)}
                />
              )}
              {/* ★ Print Format — store-level. How tickets/receipts render on the
                  printer. 'auto' works for most; 'text' rescues text-only / cheap USB
                  printers that print blank with graphic mode. Additive setting saved
                  through the normal printer_settings path (handleSave). */}
              {!printerSettingsLoading && (
                <SettingsCard style={{ marginBottom: '24px' }}>
                  <CardTitle style={{ marginBottom: '10px' }}>
                    {t('settings:printer.printFormat.title', 'Print Format')}
                  </CardTitle>
                  <FormGroup>
                    <Label>{t('settings:printer.printFormat.label', 'Print format')}</Label>
                    <PrinterAutoSave onSave={handleSave} type="select">
                      <Select
                        value={(printerSettings as any).printFormat || 'auto'}
                        onChange={(e) => {
                          const val = e.target.value as 'auto' | 'graphic' | 'text';
                          setPrinterSettings(prev => ({ ...prev, printFormat: val } as any));
                        }}
                        disabled={!canEditPrinterSettings}
                      >
                        <option value="auto">{t('settings:printer.printFormat.optionAuto', 'Auto (recommended)')}</option>
                        <option value="graphic">{t('settings:printer.printFormat.optionGraphic', 'Graphic')}</option>
                        <option value="text">{t('settings:printer.printFormat.optionText', 'Text')}</option>
                      </Select>
                    </PrinterAutoSave>
                    <HelpText>{t('settings:printer.printFormat.help', 'Auto: the system decides the best format for your printer — leave it here for most setups. Graphic: prints your logo and design as an image (for printers that can print images). Text: prints as plain text without a logo — choose this for text-only / cheap USB printers whose receipts come out blank; the logo is replaced by your store-name text.')}</HelpText>
                  </FormGroup>
                </SettingsCard>
              )}
              {/* Kitchen Ticket Options - Always visible regardless of printer mode */}
              {!printerSettingsLoading && (
                <SettingsCard style={{ marginTop: '24px' }}>
                  <CardTitle>{t('settings:settingsPage.kitchenTicketOptions')}</CardTitle>
                  <p style={{ color: '#4B5563', marginBottom: '20px', fontSize: '14px' }}>
                    {t('settings:printer.kitchenTicketOptionsDesc')}
                  </p>

                  <Toggle>
                    <div style={{ flex: 1 }}>
                      <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:settingsPage.printSeparateTicketForEachItem')}</ToggleLabel>
                      <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                        {t('settings:printer.printPerItemDesc')}
                      </p>
                    </div>
                    <PrinterAutoSave ref={printPerItemToggleRef} onSave={handleSave} type="toggle">
                    <ToggleSwitch>
                      <ToggleInput
                        type="checkbox"
                        checked={printerSettings.kitchenPrinter.printPerItem || false}
                        onChange={(e) => {
                          setPrinterSettings(prev => ({
                            ...prev,
                            kitchenPrinter: { ...prev.kitchenPrinter, printPerItem: e.target.checked }
                          }));
                          printPerItemToggleRef.current?.triggerSave();
                        }}
                      />
                      <ToggleSlider />
                    </ToggleSwitch>
                    </PrinterAutoSave>
                  </Toggle>

                  {/* 2026-06-09 (Irene): the "mirror full order to counter" checkbox was removed —
                      it duplicated the consolidated ticket. Full-order printing is now a per-POS
                      toggle in the Workstations section ("Print full order ticket here"). */}
                  {/* 2026-06-02 확정 스펙 v2: 취소 티켓은 설정 토글 없이 항상 발송
                      (취소·이동은 주방이 무조건 알아야 함). printCancellationTicket 설정 삭제. */}
                </SettingsCard>
              )}

              {/* Receipt Customization */}
              <SettingsCard style={{ marginTop: '24px' }}>
                <CardTitle>{t('settings:settingsPage.receiptCustomization')}</CardTitle>
                <p style={{ color: '#4B5563', marginBottom: '20px', fontSize: '14px' }}>
                  {t('settings:receipt.description')}
                </p>

                <div className="receipt-grid" style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '0' }}>
                  {/* Left column: Logo + Footer + Membership */}
                  <div className="receipt-col-left" style={{ display: 'flex', flexDirection: 'column', gap: '20px', paddingRight: '24px' }}>
                    {/* Receipt Logo */}
                    <PrinterAutoSave ref={receiptLogoRef} onSave={handleSave} type="image">
                    <ImageUploadDropzone
                      value={receiptSettings.receiptLogo}
                      onChange={(value) => { setReceiptSettings(prev => ({ ...prev, receiptLogo: value })); receiptLogoRef.current?.triggerSave(); }}
                      label={t('settings:printer.receiptLogo')}
                      helpText={t('settings:printer.receiptLogoHint')}
                    />
                    </PrinterAutoSave>

                    {/* Membership Info */}
                    <Toggle>
                      <div style={{ flex: 1 }}>
                        <ToggleLabel style={{ marginBottom: '4px' }}>{t('settings:settingsPage.membershipInfoOnReceipt')}</ToggleLabel>
                        <p style={{ fontSize: '12px', color: '#4B5563', margin: 0 }}>
                          {t('settings:receipt.membershipHelpText')}
                        </p>
                      </div>
                      <PrinterAutoSave ref={receiptMembershipToggleRef} onSave={handleSave} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput type="checkbox" checked={receiptSettings.showMembership} onChange={(e) => {
                          setReceiptSettings(prev => ({ ...prev, showMembership: e.target.checked }));
                          receiptMembershipToggleRef.current?.triggerSave();
                        }} />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </PrinterAutoSave>
                    </Toggle>

                    {/* Footer Message */}
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>{t('settings:settingsPage.footerMessage')}</label>
                      <PrinterAutoSave onSave={handleSave}>
                      <input type="text" value={receiptSettings.footerMessage} onChange={(e) => setReceiptSettings(prev => ({ ...prev, footerMessage: e.target.value }))} placeholder={t('settings:receipt.footerMessagePlaceholder')} maxLength={100} style={{ width: '100%', padding: '8px 12px', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }} />
                      </PrinterAutoSave>
                    </div>
                  </div>

                  {/* Vertical divider — hidden on mobile */}
                  <div className="receipt-divider" style={{ width: '1px', background: '#C7CED6', margin: '0' }} />

                  {/* Right column: Custom QR / Promotion */}
                  <div className="receipt-col-right" style={{ display: 'flex', flexDirection: 'column', gap: '20px', paddingLeft: '24px' }}>
                    <PrinterAutoSave ref={customQrImageRef} onSave={handleSave} type="image">
                    <ImageUploadDropzone
                      value={receiptSettings.customQrImage}
                      onChange={(value) => { setReceiptSettings(prev => ({ ...prev, customQrImage: value })); customQrImageRef.current?.triggerSave(); }}
                      label={t('settings:receipt.customQrLabel')}
                      helpText={t('settings:receipt.customQrHelpText')}
                    />
                    </PrinterAutoSave>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>{t('settings:settingsPage.guideText')}</label>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <PrinterAutoSave onSave={handleSave}>
                        <input type="text" value={receiptSettings.customQrText} onChange={(e) => setReceiptSettings(prev => ({ ...prev, customQrText: e.target.value }))} placeholder={t('settings:receipt.customQrTextPlaceholder')} maxLength={100} style={{ flex: 1, padding: '8px 12px', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }} />
                        </PrinterAutoSave>
                        <PrinterAutoSave ref={qrPositionRef} onSave={handleSave} type="toggle">
                        <div style={{ display: 'flex', gap: '8px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', padding: '8px 10px', borderRadius: '6px', border: `1px solid ${receiptSettings.customQrPosition === 'front' ? '#635BFF' : '#C7CED6'}`, background: receiptSettings.customQrPosition === 'front' ? '#F8F7FF' : 'white', fontSize: '12px', whiteSpace: 'nowrap' }}>
                          <input type="radio" name="customQrPosition" checked={receiptSettings.customQrPosition === 'front'} onChange={() => { setReceiptSettings(prev => ({ ...prev, customQrPosition: 'front' })); qrPositionRef.current?.triggerSave(); }} style={{ margin: 0 }} />
                          <span style={{ fontWeight: 500, color: '#0A2540' }}>{t('settings:settingsPage.beforeQr')}</span>
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', padding: '8px 10px', borderRadius: '6px', border: `1px solid ${receiptSettings.customQrPosition === 'back' ? '#635BFF' : '#C7CED6'}`, background: receiptSettings.customQrPosition === 'back' ? '#F8F7FF' : 'white', fontSize: '12px', whiteSpace: 'nowrap' }}>
                          <input type="radio" name="customQrPosition" checked={receiptSettings.customQrPosition === 'back'} onChange={() => { setReceiptSettings(prev => ({ ...prev, customQrPosition: 'back' })); qrPositionRef.current?.triggerSave(); }} style={{ margin: 0 }} />
                          <span style={{ fontWeight: 500, color: '#0A2540' }}>{t('settings:settingsPage.afterQr')}</span>
                        </label>
                        </div>
                        </PrinterAutoSave>
                      </div>
                    </div>
                  </div>
                </div>
                {/* Responsive: stack columns + hide divider on small screens */}
                <style>{`
                  @media (max-width: 768px) {
                    .receipt-grid { grid-template-columns: minmax(0, 1fr) !important; }
                    .receipt-grid > * { min-width: 0; }
                    .receipt-grid input, .receipt-grid textarea { max-width: 100%; box-sizing: border-box; }
                    .receipt-divider { display: none !important; }
                    .receipt-col-left { padding-right: 0 !important; padding-bottom: 20px !important; border-bottom: 1px solid #C7CED6 !important; }
                    .receipt-col-right { padding-left: 0 !important; padding-top: 20px !important; }
                  }
                `}</style>
              </SettingsCard>

              <div id="printer-sec-emergency" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', margin: '32px 0 12px' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#B42318', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>4</span>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#0A2540' }}>{t('settings:printer.sections.emergency.title', 'When printing fails')}</div>
                    <div style={{ fontSize: 13, color: '#4B5563', marginTop: 2 }}>{t('settings:printer.sections.emergency.sub', 'Run a check · switch on emergency routing · set the offline main POS')}</div>
                  </div>
                </div>
              </div>
              {/* Print Self-Diagnose (docs/PRINT_SELF_DIAGNOSE_DESIGN.md §5-1) —
                  one button merges server checks + this device's checks into a plain
                  list with causes, guides, safe recovery buttons and test prints. */}
              {!printerSettingsLoading && (
                <PrintSelfDiagnosePanel restaurantId={user?.restaurantId} />
              )}
              {/* ★ Emergency Routing Mode — §4 «When printing fails» (2026-11-08 — its ON state shows as the red strip at the top of the tab). Formerly the top of the tab so it was the
                  first thing staff see when something breaks. Red when ON. The
                  flag is a single boolean; print routing checks it at runtime and
                  redirects every kitchen ticket to the active bill printer. We
                  never mutate the original kitchen station routing data, so
                  toggling OFF restores the normal flow instantly. */}
              {(() => {
                const isEm = !!(printerSettings as any).emergencyMode;
                const enabledAt = (printerSettings as any).emergencyEnabledAt;
                const minutesOn = enabledAt ? Math.max(0, Math.round((Date.now() - new Date(enabledAt).getTime()) / 60000)) : 0;

                // Detect the active workstation's cashier printer config so we
                // can pre-flight what the user will get when they toggle ON.
                const wsList = (printerSettings as any).workstations || [];
                const activeWs = wsList.find((w: any) => w.id === activeWorkstationId) || wsList[0];
                const wsName = activeWs?.name || '—';
                const cMethod: string = activeWs?.billPrinter?.method || 'browser';
                const cAddress: string = (activeWs?.billPrinter?.address || '').trim();
                // 실제 영수증(빌) 프린터 이름. "cashier" 추상어 대신 매장이 아는 진짜
                // 이름(예: POS-80C)을 카드에 노출 — 비상시 어디로 나가는지 명확히.
                const cName: string = (activeWs?.billPrinter?.name || '').trim();
                const cPrinterLabel: string = cName
                  || t('settings:printer.emergency.workstationReceiptPrinter', 'this workstation’s receipt printer');
                // Crude "LAN-ish" heuristic: an IP-or-host:port suggests LAN/Wi-Fi.
                const looksLan = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(cAddress) || /:\d+$/.test(cAddress);
                let envBand: 'good' | 'ok' | 'partial' = 'good';
                let envReadyKey = 'settings:printer.emergency.row2Ready';
                let envBehaviourKey = 'settings:printer.emergency.row2Behaviour';
                let envMethodLabel = '';
                if (cMethod === 'rawbt') {
                  envBand = 'good';
                  envReadyKey = 'settings:printer.emergency.row4Ready';
                  envBehaviourKey = 'settings:printer.emergency.row4Behaviour';
                  envMethodLabel = t('settings:printer.emergency.row4Method');
                } else if (cMethod === 'qztray') {
                  if (looksLan) {
                    envBand = 'partial';
                    envReadyKey = 'settings:printer.emergency.row3Ready';
                    envBehaviourKey = 'settings:printer.emergency.row3Behaviour';
                    envMethodLabel = t('settings:printer.emergency.row3Method');
                  } else {
                    envBand = 'good';
                    envReadyKey = 'settings:printer.emergency.row2Ready';
                    envBehaviourKey = 'settings:printer.emergency.row2Behaviour';
                    envMethodLabel = t('settings:printer.emergency.row2Method');
                  }
                } else {
                  envBand = 'ok';
                  envReadyKey = 'settings:printer.emergency.row1Ready';
                  envBehaviourKey = 'settings:printer.emergency.row1Behaviour';
                  envMethodLabel = t('settings:printer.emergency.row1Method');
                }
                const envBg = envBand === 'good' ? '#ECFDF5' : envBand === 'partial' ? '#FFFBEB' : '#F0F9FF';
                const envBorder = envBand === 'good' ? '#A7F3D0' : envBand === 'partial' ? '#FDE68A' : '#BAE6FD';
                const envFg = envBand === 'good' ? '#065F46' : envBand === 'partial' ? '#92400E' : '#075985';

                const toggleEmergency = async (next: boolean) => {
                  const nowIso = new Date().toISOString();
                  const newPS = {
                    ...printerSettings,
                    emergencyMode: next,
                    emergencyEnabledAt: next ? nowIso : null
                  };
                  setPrinterSettings(newPS as any);
                  if (!user?.restaurantId) return;
                  try {
                    // 2026-11-10: 비상 스위치는 비상 두 칸만 쓰는 전용 길(③) — 프린터 설정 통째 전송 없앰(설정 기기 잠금과 무관 · 직원도).
                    const d = await postPrinterScope('printer-emergency', { on: next });
                    if (!d) throw new Error('save failed');
                    const sp = d.data && d.data.printer_settings;
                    if (sp) setPrinterSettings(prev => ({ ...prev, emergencyMode: !!sp.emergencyMode, emergencyEnabledAt: sp.emergencyEnabledAt || null } as any));
                    // Inform the user — Setup Modal style, NOT alert/toast.
                    setInfoModal({
                      open: true,
                      title: next
                        ? t('settings:printer.emergency.modalOnTitle', 'Emergency Mode Enabled')
                        : t('settings:printer.emergency.modalOffTitle', 'Emergency Mode Disabled'),
                      message: next
                        ? t('settings:printer.emergency.modalOnMessage',
                            'All order tickets (POS and mobile) will print from {{printer}} — the receipt/bill printer on this workstation. Staff must hand-deliver tickets to each station.\n\nIf internet is down, connect this POS to a mobile hotspot. Old PCs without Wi-Fi: use a USB Wi-Fi dongle (TP-Link Nano / Mercusys / ASUS USB Adapter). Hotspot is for internet only — keep kitchen printers OFF the hotspot.',
                            { printer: cPrinterLabel })
                        : t('settings:printer.emergency.modalOffMessage',
                            'Original printer routing restored. Each station prints to its own printer again.')
                    });
                  } catch {
                    setInfoModal({ open: true, title: 'Save failed', message: 'Could not update emergency mode. Try again or check your connection.' });
                  }
                };

                const testCashierPrint = async () => {
                  try {
                    const { printBillViaRawBT } = await import('../../utils/billPrint');
                    const sample = {
                      orderNumber: 'TEST-EM',
                      items: [{ menuItem: { name: t('settings:printer.emergency.testItem', 'Cashier Printer Test') }, quantity: 1, price: 0 }],
                      total: 0, subtotal: 0, tax: 0,
                      paymentMethod: 'TEST'
                    };
                    await printBillViaRawBT(sample as any, { name: 'PurpleHere' } as any);
                  } catch (e: any) {
                    setInfoModal({ open: true, title: 'Test print failed', message: e?.message || 'Could not reach the cashier printer.' });
                  }
                };

                return (
                  <SettingsCard
                    style={{
                      marginBottom: '24px',
                      background: isEm ? '#FEF2F2' : '#FFFFFF',
                      border: isEm ? '2px solid #DC2626' : '1px solid #C7CED6'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          width: '28px', height: '28px', borderRadius: '50%',
                          background: isEm ? '#DC2626' : '#9CA3AF', color: '#fff',
                          fontSize: '16px', fontWeight: 700
                        }} aria-hidden="true">!</span>
                        <CardTitle style={{ margin: 0, color: isEm ? '#7F1D1D' : '#0A2540' }}>
                          {isEm
                            ? t('settings:printer.emergency.titleOn', 'Emergency Mode — ALL ORDERS ROUTED TO CASHIER')
                            : t('settings:printer.emergency.titleOff', 'Emergency Routing Mode')}
                        </CardTitle>
                        <button
                          type="button"
                          onClick={() => setShowPrinterTroubleshoot(true)}
                          style={{
                            padding: '4px 10px', fontSize: '11px', fontWeight: 600,
                            border: '1px solid #C7CED6', borderRadius: '12px',
                            background: '#fff', color: '#4B5563', cursor: 'pointer'
                          }}
                          title={t('settings:printer.troubleshoot.openTitle', 'Open the printer troubleshooting guide')}
                        >
                          {t('settings:printer.troubleshoot.openBtn', 'Troubleshooting guide ?')}
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {!isEm && (
                          <button
                            type="button"
                            onClick={testCashierPrint}
                            style={{
                              padding: '10px 16px', fontSize: '13px', fontWeight: 500,
                              border: '1px solid #6B7280', borderRadius: '8px',
                              background: '#fff', color: '#1F2937', cursor: 'pointer'
                            }}
                          >
                            {t('settings:printer.emergency.testCashier', 'Test Cashier Printer')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleEmergency(!isEm)}
                          style={{
                            padding: '10px 20px', fontSize: '14px', fontWeight: 700,
                            border: 'none', borderRadius: '8px', cursor: 'pointer',
                            background: isEm ? '#DC2626' : '#10B981', color: '#fff',
                            minWidth: '140px'
                          }}
                        >
                          {isEm
                            ? t('settings:printer.emergency.turnOff', 'Turn OFF')
                            : t('settings:printer.emergency.turnOn', 'Turn ON')}
                        </button>
                      </div>
                    </div>

                    <p style={{ fontSize: '13px', color: isEm ? '#7F1D1D' : '#4B5563', lineHeight: 1.6, margin: '0 0 12px' }}>
                      {isEm
                        ? t('settings:printer.emergency.descOn',
                            'Every order ticket — POS and mobile — is printing from {{printer}} (the receipt/bill printer on this workstation) regardless of station mapping. Staff must hand-deliver tickets to each station. Click "Turn OFF" once your kitchen printers / network are back to normal.',
                            { printer: cPrinterLabel })
                        : t('settings:printer.emergency.descOff',
                            'One-click escape hatch for kitchen printer or network failures. Activating reroutes every order ticket (POS and mobile) to {{printer}} — the receipt/bill printer on this workstation. Original station routing is preserved — turning OFF restores it instantly. No manual reconfiguration.',
                            { printer: cPrinterLabel })}
                    </p>

                    {/* "How it works + recommended setup" — combined accordion.
                        Merges the old "effect by method" table and the old prereq
                        bullets into a single collapsed-by-default block, with the
                        core idea + recommendation up front so most users don't
                        need to expand the table at all. */}
                    <div style={{ border: '1px solid #FDE68A', borderRadius: '8px', overflow: 'hidden', marginBottom: '12px' }}>
                      <button
                        type="button"
                        onClick={() => setEmergencyEffectOpen(v => !v)}
                        aria-expanded={emergencyEffectOpen}
                        style={{
                          width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          padding: '12px 16px', background: '#FFFBEB', border: 'none', cursor: 'pointer',
                          fontSize: '13px', fontWeight: 600, color: '#92400E', textAlign: 'left'
                        }}
                      >
                        <span>{t('settings:printer.emergency.howItWorksTitle', 'How emergency mode works + recommended cashier setup')}</span>
                        <span style={{ fontSize: '14px', color: '#92400E', transform: emergencyEffectOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>▾</span>
                      </button>
                      {emergencyEffectOpen && (
                        <div style={{ padding: '14px 16px', background: '#FFFFFF', borderTop: '1px solid #FDE68A' }}>
                          <p style={{ fontSize: '13px', color: '#1F2937', lineHeight: 1.7, margin: '0 0 10px' }}>
                            <strong>{t('settings:printer.emergency.coreIdea', 'Core idea: emergency mode just redirects EVERY ticket to the cashier printer. So how reliable it is depends entirely on how the cashier printer is connected.')}</strong>
                          </p>
                          <p style={{ fontSize: '13px', color: '#1F2937', lineHeight: 1.7, margin: '0 0 14px' }}>
                            {t('settings:printer.emergency.coreRecommendation', '👉 Recommended: connect the cashier printer directly via USB or Bluetooth (router-independent). Keep kitchen printers on LAN as normal. This way, even if the router or kitchen printers die, the cashier alone keeps the shop running.')}
                          </p>

                          <div style={{ fontSize: '12px', fontWeight: 600, color: '#4B5563', marginBottom: '6px' }}>
                            {t('settings:printer.emergency.effectByMethodTitle', 'Behaviour by cashier method')}
                          </div>
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', color: '#1F2937', minWidth: '480px' }}>
                              <thead>
                                <tr style={{ background: '#F9FAFB' }}>
                                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #E5E7EB' }}>{t('settings:printer.emergency.colCashierMethod', 'Cashier printer method')}</th>
                                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #E5E7EB' }}>{t('settings:printer.emergency.colBehaviour', 'Behaviour during emergency')}</th>
                                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #E5E7EB' }}>{t('settings:printer.emergency.colReady', 'Emergency-ready?')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row1Method')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row1Behaviour')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row1Ready')}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row2Method')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row2Behaviour')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top', color: '#047857', fontWeight: 600 }}>{t('settings:printer.emergency.row2Ready')}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row3Method')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top' }}>{t('settings:printer.emergency.row3Behaviour')}</td>
                                  <td style={{ padding: '8px 10px', borderBottom: '1px solid #F1F4F8', verticalAlign: 'top', color: '#92400E', fontWeight: 600 }}>{t('settings:printer.emergency.row3Ready')}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: '8px 10px', verticalAlign: 'top' }}>{t('settings:printer.emergency.row4Method')}</td>
                                  <td style={{ padding: '8px 10px', verticalAlign: 'top' }}>{t('settings:printer.emergency.row4Behaviour')}</td>
                                  <td style={{ padding: '8px 10px', verticalAlign: 'top', color: '#047857', fontWeight: 600 }}>{t('settings:printer.emergency.row4Ready')}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Live comparison — two columns showing "now" vs "ON" */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '10px', alignItems: 'stretch', marginBottom: '12px' }}>
                      {/* LEFT — Current / Normal routing */}
                      <div style={{
                        padding: '12px 14px',
                        background: isEm ? '#F9FAFB' : '#F1F4F8',
                        border: '1px solid #D1D5DB',
                        borderRadius: '8px',
                        opacity: isEm ? 0.6 : 1
                      }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#4B5563', marginBottom: '8px', letterSpacing: '0.4px' }}>
                          {isEm
                            ? t('settings:printer.emergency.leftLabelOn', 'NORMAL (PAUSED)')
                            : t('settings:printer.emergency.leftLabelOff', 'NOW — NORMAL')}
                        </div>
                        <div style={{ fontSize: '12px', color: '#1F2937', lineHeight: 1.7 }}>
                          <div>
                            <strong>{t('settings:printer.emergency.activeWorkstation', 'Active workstation')}:</strong> {wsName}
                          </div>
                          <div>
                            <strong>{t('settings:printer.emergency.cashierMethodLabel', 'Cashier method')}:</strong> {envMethodLabel}{cAddress ? ` · ${cAddress}` : ''}
                          </div>
                          <div>
                            <strong>{t('settings:printer.emergency.routing', 'Routing')}:</strong> {t('settings:printer.emergency.routingNormal', 'Each station → its own printer (bar / kitchen / dessert separate)')}
                          </div>
                        </div>
                      </div>

                      {/* Arrow */}
                      <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '28px', color: isEm ? '#DC2626' : '#9CA3AF', fontWeight: 700 }}>
                        →
                      </div>

                      {/* RIGHT — Emergency routing */}
                      <div style={{
                        padding: '12px 14px',
                        background: isEm ? '#FEE2E2' : envBg,
                        border: `${isEm ? '2px' : '1px'} solid ${isEm ? '#DC2626' : envBorder}`,
                        borderRadius: '8px'
                      }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: isEm ? '#7F1D1D' : envFg, marginBottom: '8px', letterSpacing: '0.4px' }}>
                          {isEm
                            ? t('settings:printer.emergency.rightLabelOn', '🟢 RIGHT NOW — EMERGENCY ACTIVE')
                            : t('settings:printer.emergency.rightLabelOff', '⚡ IF YOU TURN ON')}
                        </div>
                        <div style={{ fontSize: '12px', color: isEm ? '#7F1D1D' : envFg, lineHeight: 1.7 }}>
                          <div style={{ fontSize: '13px', fontWeight: 700, marginBottom: '2px' }}>
                            → {cPrinterLabel}
                          </div>
                          <div style={{ fontSize: '11px', opacity: 0.85, marginBottom: '6px' }}>
                            {t('settings:printer.emergency.destinationHint', 'Receipt (bill) printer on workstation “{{ws}}”', { ws: wsName })}
                          </div>
                          <div>
                            <strong>{t('settings:printer.emergency.routing', 'Routing')}:</strong> {t('settings:printer.emergency.routingEmergency2', 'Every order ticket (all stations) prints here', {})}
                          </div>
                          <div>
                            <strong>{isEm
                              ? t('settings:printer.emergency.currentBehaviour', 'Behaviour now')
                              : t('settings:printer.emergency.expectedBehaviour', 'If turned ON')}:</strong> {t(envBehaviourKey)}
                          </div>
                          <div>
                            <strong>{t('settings:printer.emergency.fitness', 'Emergency fitness')}:</strong> {t(envReadyKey)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {isEm && enabledAt && (
                      <div style={{ fontSize: '12px', color: '#7F1D1D', marginBottom: '10px' }}>
                        {t('settings:printer.emergency.enabledFor', 'Active for {{minutes}} minute(s)', { minutes: minutesOn })} · {new Date(enabledAt).toLocaleString('en-MY', { timeZone: getRestaurantTimezone(operationSettings) })}
                      </div>
                    )}

                  </SettingsCard>
                );
              })()}
              {/* ★ Offline Main POS — device-level designation (localStorage, not DB).
                  When the internet is down, only the device marked here keeps taking
                  orders + printing; every other device is locked (OfflineLockOverlay).
                  No print-routing change — this only decides which one device is the
                  hub while offline. Turn it ON for the counter POS wired to the printer. */}
              {(() => {
                const on = offlineMainPosOn;
                const toggleMainPos = (next: boolean) => {
                  setOfflineMainPos(next);
                  setOfflineMainPosOnState(next);
                  setInfoModal({
                    open: true,
                    title: next
                      ? t('settings:printer.offlineMainPos.modalOnTitle', 'This device is now the Offline Main POS')
                      : t('settings:printer.offlineMainPos.modalOffTitle', 'Offline Main POS turned off'),
                    message: next
                      ? t('settings:printer.offlineMainPos.modalOnMessage',
                          'If the internet goes down, this device keeps taking orders and printing, and all other devices are paused so nothing is lost or duplicated. Set this ON for only ONE device — the counter POS connected to your printer.')
                      : t('settings:printer.offlineMainPos.modalOffMessage',
                          'This device will no longer act as the offline hub. Make sure another device is set as the Offline Main POS, or no device will take orders while offline.')
                  });
                };
                return (
                  <SettingsCard
                    style={{
                      marginBottom: '24px',
                      background: on ? '#ECFDF5' : '#FFFFFF',
                      border: on ? '2px solid #10B981' : '1px solid #C7CED6'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          width: '28px', height: '28px', borderRadius: '50%',
                          background: on ? '#10B981' : '#9CA3AF', color: '#fff',
                          fontSize: '15px', fontWeight: 700
                        }} aria-hidden="true">●</span>
                        <CardTitle style={{ margin: 0, color: on ? '#065F46' : '#0A2540' }}>
                          {on
                            ? t('settings:printer.offlineMainPos.titleOn', 'This device is the Offline Main POS')
                            : t('settings:printer.offlineMainPos.titleOff', 'Offline Main POS (this device)')}
                        </CardTitle>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleMainPos(!on)}
                        style={{
                          padding: '10px 20px', fontSize: '14px', fontWeight: 700,
                          border: 'none', borderRadius: '8px', cursor: 'pointer',
                          background: on ? '#DC2626' : '#10B981', color: '#fff',
                          minWidth: '140px'
                        }}
                      >
                        {on
                          ? t('settings:printer.offlineMainPos.turnOff', 'Turn OFF')
                          : t('settings:printer.offlineMainPos.turnOn', 'Set this device')}
                      </button>
                    </div>
                    <p style={{ fontSize: '13px', color: on ? '#065F46' : '#4B5563', lineHeight: 1.6, margin: 0 }}>
                      {t('settings:printer.offlineMainPos.desc',
                        'If the internet goes down, only ONE device — the Offline Main POS — keeps taking orders and printing all tickets; every other device is paused with an on-screen notice. Set this ON for the counter POS connected to your printer (one device only).')}
                    </p>
                  </SettingsCard>
                );
              })()}

              {/* Auto-print preview modal — opened from the button at the top of
                  the printer tab. Shows the actual bucketing of last orders by
                  station + warnings for missing printer configs. Preview only. */}
              {autoPrintPreviewOpen && user?.restaurantId && (
                <AutoPrintPreviewModal
                  restaurantId={user.restaurantId}
                  onClose={() => setAutoPrintPreviewOpen(false)}
                />
              )}

              {/* Printer troubleshooting modal — opened from Emergency card.
                  Covers the most common pain points reported on the floor. */}
              {showPrinterTroubleshoot && (
                <div
                  onClick={(e) => { if (e.target === e.currentTarget) setShowPrinterTroubleshoot(false); }}
                  style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 20px', overflowY: 'auto' }}
                >
                  <div style={{ background: '#fff', borderRadius: '12px', maxWidth: '640px', width: '100%', padding: '28px', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                      <h2 style={{ margin: 0, fontSize: '18px', color: '#1F2937' }}>
                        {t('settings:printer.troubleshoot.title', 'Printer Troubleshooting Guide')}
                      </h2>
                      <button type="button" onClick={() => setShowPrinterTroubleshoot(false)} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#4B5563', padding: '4px' }}>&times;</button>
                    </div>

                    {/* Scenario 1 — QZ Tray prompt keeps appearing */}
                    <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: '#92400E', marginBottom: '8px' }}>
                        {t('settings:printer.troubleshoot.s1Title', 'Permission prompt keeps appearing, or the "Don\'t ask again" checkbox is disabled')}
                      </div>
                      <p style={{ fontSize: '12px', color: '#92400E', lineHeight: 1.6, margin: '0 0 10px' }}>
                        {t('settings:printer.troubleshoot.s1Why', 'This happens when a "denied" record from a previous attempt is cached in QZ Tray. Even if the new certificate validates correctly, the old denial takes priority. Clear the cache and reinstall from scratch in one go.')}
                      </p>
                      <ol style={{ margin: '8px 0 0 18px', padding: 0, fontSize: '12px', color: '#7C2D12', lineHeight: 1.8 }}>
                        <li>{t('settings:printer.troubleshoot.s1Step1', 'Right-click the QZ Tray tray icon → Tools → Manage Sites → "Remove" every PurpleHere / dev.purplehere.com / purplehere.com entry')}</li>
                        <li>{t('settings:printer.troubleshoot.s1Step2', 'Right-click the QZ Tray tray icon → Exit (fully quit)')}</li>
                        <li>{t('settings:printer.troubleshoot.s1Step3', 'In the browser, press Ctrl+Shift+R (hard refresh)')}</li>
                        <li>{t('settings:printer.troubleshoot.s1Step4', 'On the QZ Tray tab, download "One-click install (.bat)" → double-click → confirm "Certificate installed" then close')}</li>
                        <li>{t('settings:printer.troubleshoot.s1Step5', 'Launch QZ Tray again from the Start menu')}</li>
                        <li>{t('settings:printer.troubleshoot.s1Step6', 'On the QZ Tray tab, click "Test QZ Tray connection" → check "remember" in the prompt + Allow → done')}</li>
                      </ol>
                    </div>

                    {/* Scenario 2 — Kitchen printer doesn't print */}
                    <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: '#7F1D1D', marginBottom: '8px' }}>
                        {t('settings:printer.troubleshoot.s2Title', 'Tickets not printing at the kitchen printer (cashier printer is fine)')}
                      </div>
                      <p style={{ fontSize: '12px', color: '#7F1D1D', lineHeight: 1.6, margin: '0 0 10px' }}>
                        {t('settings:printer.troubleshoot.s2Why', 'This is likely a kitchen printer power, connection, or IP setting issue. Until it is fixed, turn on the emergency mode above so business does not stop — all tickets will be routed to the cashier printer.')}
                      </p>
                      <ol style={{ margin: '8px 0 0 18px', padding: 0, fontSize: '12px', color: '#7F1D1D', lineHeight: 1.8 }}>
                        <li>{t('settings:printer.troubleshoot.s2Step1', 'Check the kitchen printer power / paper')}</li>
                        <li>{t('settings:printer.troubleshoot.s2Step2', 'On the POS PC, open Command Prompt → "ping 192.168.x.x" (the kitchen printer IP) and confirm it responds')}</li>
                        <li>{t('settings:printer.troubleshoot.s2Step3', 'Click the "Test" button on the Settings → Printer → Kitchen Printer card')}</li>
                        <li>{t('settings:printer.troubleshoot.s2Step4', 'If it still does not print → turn emergency mode ON → print to the cashier printer to keep the store running → inspect after business hours')}</li>
                      </ol>
                    </div>

                    {/* Scenario 3 — Network down */}
                    <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '8px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: '#075985', marginBottom: '8px' }}>
                        {t('settings:printer.troubleshoot.s3Title', 'Internet is down or the router is offline')}
                      </div>
                      <p style={{ fontSize: '12px', color: '#075985', lineHeight: 1.6, margin: '0 0 10px' }}>
                        {t('settings:printer.troubleshoot.s3Why', 'If the cashier printer is connected directly via USB / Bluetooth, just turning emergency mode ON keeps you running. If you only have LAN printers, connect to a hotspot.')}
                      </p>
                      <ol style={{ margin: '8px 0 0 18px', padding: 0, fontSize: '12px', color: '#0C4A6E', lineHeight: 1.8 }}>
                        <li>{t('settings:printer.troubleshoot.s3Step1', 'Connect the POS to your phone\'s mobile hotspot (so it can call the PurpleHere API)')}</li>
                        <li>{t('settings:printer.troubleshoot.s3Step2', 'Older PC without Wi-Fi: plug in a USB Wi-Fi dongle (TP-Link Nano / Mercusys / ASUS USB Adapter) and connect to the hotspot')}</li>
                        <li>{t('settings:printer.troubleshoot.s3Step3', 'If the cashier printer is connected directly via USB, it can still print as usual. LAN printers cannot be used until the router is restored.')}</li>
                        <li>{t('settings:printer.troubleshoot.s3Step4', 'Turn emergency mode ON → all tickets route to the cashier → staff hand them over directly')}</li>
                      </ol>
                    </div>

                    {/* Scenario 4 — printer not silent */}
                    <div style={{ marginBottom: '8px', padding: '14px 16px', background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '8px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: '#1F2937', marginBottom: '8px' }}>
                        {t('settings:printer.troubleshoot.s4Title', 'An OS dialog appears on every print (you have to press Enter)')}
                      </div>
                      <p style={{ fontSize: '12px', color: '#4B5563', lineHeight: 1.6, margin: 0 }}>
                        {t('settings:printer.troubleshoot.s4Why', 'This is because the current connection method is "Browser printing". If you need silent printing, switch to QZ Tray (Windows) or RawBT (Android). Check the recommended method for your store setup in the "Which method should I choose?" table above.')}
                      </p>
                    </div>

                    <div style={{ marginTop: '16px', textAlign: 'right' }}>
                      <button type="button" onClick={() => setShowPrinterTroubleshoot(false)} style={{ padding: '10px 20px', fontSize: '14px', fontWeight: 600, background: '#635BFF', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
                        {t('settings:printer.troubleshoot.close', 'Close')}
                      </button>
                    </div>
                  </div>
                </div>
              )}

            </></PrinterLockContext.Provider>
          )}

          {activeTab === 'kitchenStations' && (
            <>
              {/* Info Banner */}
              <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '8px', padding: '16px', marginBottom: '24px' }}>
                <p style={{ margin: 0, fontSize: '14px', color: '#075985', lineHeight: '1.5' }}>
                  Register kitchen stations to filter orders by station in Kitchen Display and print separate order tickets per station.
                  If no stations are registered, everything works the same as before. Printer settings are configured in the Printer tab.
                </p>
              </div>

              {/* Item Merge Settings */}
              <SettingsCard style={{ marginBottom: '24px' }}>
                <CardTitle>{t('settings:settingsPage.itemViewMergeSettings')}</CardTitle>
                <p style={{ fontSize: '13px', color: '#4B5563', margin: '0 0 16px' }}>
                  Control how same-name items are grouped in Kitchen Display Item View. Leave empty or 0 for unlimited merging (default).
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', maxWidth: '400px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#1F2937', marginBottom: '8px' }}>{t('settings:settingsPage.timeLimitMinutes')}</label>
                    <AutoSaveField onSave={handleSave}>
                    <input type="number" min="0" value={itemMergeTimeLimit || ''} placeholder="0 = unlimited"
                      onChange={(e) => setItemMergeTimeLimit(parseInt(e.target.value) || 0)}
                      style={{ width: '100%', padding: '8px 12px', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }} />
                    </AutoSaveField>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#1F2937', marginBottom: '8px' }}>{t('settings:settingsPage.maxCountPerGroup')}</label>
                    <AutoSaveField onSave={handleSave}>
                    <input type="number" min="0" value={itemMergeMaxCount || ''} placeholder="0 = unlimited"
                      onChange={(e) => setItemMergeMaxCount(parseInt(e.target.value) || 0)}
                      style={{ width: '100%', padding: '8px 12px', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box' }} />
                    </AutoSaveField>
                  </div>
                </div>
              </SettingsCard>

              {/* Single-station simplified notice — routing mode is irrelevant when only 1 station exists */}
              {!kitchenStationsLoading && kitchenStations.length <= 1 && (
                <SettingsCard style={{ marginBottom: '24px', background: '#F0FDF4', borderColor: '#BBF7D0' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                    <span style={{ fontSize: '20px' }}>✓</span>
                    <div>
                      <div style={{ fontWeight: 600, color: '#065F46', fontSize: '14px', marginBottom: '4px' }}>
                        You have 1 kitchen station. All orders will be routed here.
                      </div>
                      <div style={{ color: '#047857', fontSize: '13px' }}>
                        No setup needed. Add more stations below only if you want to split orders by preparation area.
                      </div>
                    </div>
                  </div>
                </SettingsCard>
              )}

              {/* Routing explainer — only relevant with 2+ stations */}
              {kitchenStations.length > 1 && (
                <SettingsCard style={{ marginBottom: '24px', background: '#F0F9FF', borderColor: '#BAE6FD' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                    <span style={{ fontSize: '20px' }}>i</span>
                    <div>
                      <div style={{ fontWeight: 600, color: '#075985', fontSize: '14px', marginBottom: '4px' }}>
                        {t('settings:settingsPage.hybridAssignmentTitle')}
                      </div>
                      <div style={{ color: '#0369A1', fontSize: '13px', lineHeight: 1.5 }}>
                        {t('settings:settingsPage.hybridAssignmentDesc')}
                      </div>
                    </div>
                  </div>
                </SettingsCard>
              )}

              {/* Stations List */}
              <SettingsCard>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                  <CardTitle style={{ marginBottom: 0 }}>{t('settings:settingsPage.stations')}</CardTitle>
                  {canEditStations && (
                  <SaveButton onClick={() => {
                    setEditingStation(null);
                    setStationForm({ name: '', category_ids: [], product_ids: [], alert_sound: 'bell' });
                    setStationError(null);
                    setShowStationModal(true);
                  }}>
                    Add Station
                  </SaveButton>
                  )}
                </div>
                {!canEditStations && (
                  <div style={{ padding: '10px 14px', marginBottom: 16, background: '#FEF3F2', border: '1px solid #FECDCA', borderRadius: 8, fontSize: 13, color: '#B42318' }}>
                    {t('settings:settingsPage.stationsAdminOnlyReadonly')}
                  </div>
                )}
                {stationError && !showStationModal && (
                  <div role="alert" style={{ padding: '10px 14px', marginBottom: 16, background: '#FEF3F2', border: '1px solid #FECDCA', borderRadius: 8, fontSize: 13, color: '#B42318' }}>
                    {stationError}
                  </div>
                )}

                {kitchenStationsLoading ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('settings:settingsPage.loading')}</div>
                ) : kitchenStations.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
                    <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '8px' }}>{t('settings:settingsPage.noKitchenStationsYet')}</div>
                    <div style={{ fontSize: '14px' }}>{t('settings:settingsPage.addStationsToSplitOrdersByKitchenArea')}</div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {kitchenStations.map((station: any) => {
                      const assignedCats = station.categories || [];
                      const assignedProds = station.products || [];
                      const hasAssignment = assignedCats.length > 0 || assignedProds.length > 0;
                      const statusColor = !station.is_active ? '#EF4444' : hasAssignment ? '#10B981' : '#F59E0B';
                      return (
                        <div key={station.id} style={{ background: '#F4F6F9', borderRadius: '8px', padding: '16px', border: '1px solid #C7CED6' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: statusColor }} />
                              <span style={{ fontWeight: 600, color: '#0A2540', fontSize: '15px' }}>{station.name}</span>
                              <span style={{ fontSize: '11px', background: '#F0F0FF', color: '#635BFF', padding: '2px 8px', borderRadius: '10px', fontWeight: 500 }}>
                                {({ bell: 'Bell', beep: 'Double Beep', triple: 'Triple', urgent: 'Urgent', melody: 'Melody', deep: 'Deep' } as Record<string, string>)[station.alert_sound || 'bell'] || 'Bell'}
                              </span>
                              {!station.is_active && (
                                <span style={{ fontSize: '11px', background: '#FEE2E2', color: '#EF4444', padding: '2px 8px', borderRadius: '10px', fontWeight: 500 }}>{t('settings:settingsPage.inactive')}</span>
                              )}
                            </div>
                            {canEditStations && (
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button type="button"
                                onClick={() => {
                                  setStationError(null);
                                  setEditingStation(station);
                                  setStationForm({
                                    name: station.name,
                                    category_ids: assignedCats.map((c: any) => c.id),
                                    product_ids: assignedProds.map((p: any) => p.id),
                                    alert_sound: station.alert_sound || 'bell'
                                  });
                                  setShowStationModal(true);
                                }}
                                style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #C7CED6', background: 'white', cursor: 'pointer', fontSize: '13px', color: '#4B5563' }}
                              >
                                Edit
                              </button>
                              <button type="button"
                                onClick={() => setDeleteStationConfirm({ isOpen: true, stationId: station.id, stationName: station.name })}
                                style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #FECACA', background: '#FEF2F2', cursor: 'pointer', fontSize: '13px', color: '#EF4444' }}
                              >
                                Delete
                              </button>
                            </div>
                            )}
                          </div>
                          {/* Assignment info */}
                          <div style={{ marginTop: '8px', fontSize: '13px', color: '#4B5563' }}>
                            {assignedCats.length > 0 && (
                              <div>Categories: {assignedCats.map((c: any) => `${c.emoji || ''} ${c.name}`.trim()).join(', ')}</div>
                            )}
                            {assignedProds.length > 0 && (
                              <div>Menu Items: {assignedProds.map((p: any) => p.name).join(', ')}</div>
                            )}
                            {!hasAssignment && (
                              <div style={{ color: '#F59E0B' }}>{t('settings:settingsPage.noItemsAssigned')}</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Unassigned Warning (hybrid) — items with no category station AND no per-item override */}
                {kitchenStations.length > 1 && (() => {
                  // Build cat → stationId map from stations data
                  const catToStation = new Map<number, number>();
                  kitchenStations.forEach((s: any) => {
                    (s.categories || []).forEach((c: any) => catToStation.set(Number(c.id), s.id));
                  });
                  // Per-item overrides
                  const productToStation = new Map<number, number>();
                  kitchenStations.forEach((s: any) => {
                    (s.products || []).forEach((p: any) => productToStation.set(Number(p.id), s.id));
                  });

                  // 카테고리 없는 아이템 찾기 (Uncategorized)
                  const validCatIds = new Set(allCategories.map((c: any) => Number(c.id)));
                  const uncategorizedProds = allProducts.filter((p: any) => {
                    const catId = p.categoryId ?? p.category_id;
                    return catId == null || !validCatIds.has(Number(catId));
                  });

                  // hybrid 미배정: product 자체 override 없고 + 속한 카테고리도 station 매핑 없는 것
                  // 2026-06-25 (Irene): 세트메뉴(is_set_menu)는 제외 — 세트는 한 주방에 지정하는 게 아니라
                  // 구성품(set_components)마다 각자 주방으로 라우팅된다(stationEnrichment + billPrint 버킷팅).
                  // 따라서 세트 부모를 "미배정"으로 경고하거나 주방에 선택하게 하면 안 된다(잘못된 안내).
                  const trulyUnassignedProds = allProducts.filter((p: any) => {
                    if (p.is_set_menu || p.isSetMenu || p.set_menu) return false;
                    if (productToStation.has(Number(p.id))) return false;
                    const catId = Number(p.categoryId ?? p.category_id);
                    return !catToStation.has(catId);
                  }).filter((p: any) => !uncategorizedProds.some((u: any) => u.id === p.id));

                  const warnings: React.ReactElement[] = [];

                  if (trulyUnassignedProds.length > 0) {
                    warnings.push(
                      <div key="unassigned" style={{ padding: '12px 16px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', fontSize: '13px', color: '#92400E' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <strong>{trulyUnassignedProds.length} unassigned menu {trulyUnassignedProds.length === 1 ? 'item' : 'items'}</strong>
                        </div>
                        <div>{trulyUnassignedProds.slice(0, 10).map((p: any) => p.name).join(', ')}{trulyUnassignedProds.length > 10 ? ` +${trulyUnassignedProds.length - 10} more` : ''}</div>
                        <div style={{ marginTop: '6px', color: '#B45309', fontSize: '12px' }}>{t('settings:settingsPage.assignCategoryOrItemOverride')}</div>
                      </div>
                    );
                  }
                  if (uncategorizedProds.length > 0) {
                    warnings.push(
                      <div key="uncategorized" style={{ padding: '12px 16px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', fontSize: '13px', color: '#991B1B' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                          <strong>{uncategorizedProds.length} uncategorized menu {uncategorizedProds.length === 1 ? 'item' : 'items'}</strong>
                        </div>
                        <div>{uncategorizedProds.map((p: any) => p.name).join(', ')}</div>
                        <div style={{ marginTop: '6px', color: '#B91C1C', fontSize: '12px' }}>{t('settings:settingsPage.theseItemsHaveNoCategoryAndCannotBeAssignedToAStation')}<a href={`/restaurant/${user?.restaurantId}/menu`} style={{ color: '#B91C1C', textDecoration: 'underline' }}>{t('settings:settingsPage.assignACategoryInMenuManagement')}</a>.</div>
                      </div>
                    );
                  }

                  if (warnings.length === 0) return null;
                  return <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>{warnings}</div>;
                })()}
              </SettingsCard>

              <ConfirmModal
                isOpen={deleteStationConfirm.isOpen}
                title="Delete Station"
                message={`Are you sure you want to delete "${deleteStationConfirm.stationName}"?\nAssigned categories and menu items will be unassigned.`}
                confirmText="Delete"
                cancelText="Cancel"
                type="danger"
                onConfirm={async () => {
                  const id = deleteStationConfirm.stationId;
                  setDeleteStationConfirm({ isOpen: false, stationId: null, stationName: '' });
                  if (!id) return;
                  const token = getAuthToken();
                  setStationError(null);
                  try {
                    const res = await fetch(`/api/kitchen-stations/${id}`, {
                      method: 'DELETE',
                      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
                    });
                    if (!res.ok) {
                      setStationError(res.status === 403
                        ? t('settings:settingsPage.stationSaveDenied')
                        : t('settings:settingsPage.stationSaveFailed'));
                    }
                  } catch (e) {
                    setStationError(t('settings:settingsPage.stationSaveFailed'));
                  }
                  loadKitchenStations();
                }}
                onCancel={() => setDeleteStationConfirm({ isOpen: false, stationId: null, stationName: '' })}
              />

              {/* Station Add/Edit Modal */}
              {showStationModal && (
                <CommonModal
                  isOpen={true}
                  title={editingStation ? `Edit Station: ${editingStation.name}` : 'Add Kitchen Station'}
                  onClose={() => { setShowStationModal(false); setStationError(null); }}
                  maxWidth="640px"
                  footer={
                    <>
                      <button type="button"
                        onClick={() => { setShowStationModal(false); setStationError(null); }}
                        style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #C7CED6', background: 'white', cursor: 'pointer', fontSize: '14px', color: '#4B5563' }}
                      >
                        Cancel
                      </button>
                      <SaveButton
                        disabled={!stationForm.name.trim() || stationSaving}
                        onClick={async () => {
                          setStationSaving(true);
                          setStationError(null);
                          try {
                            const token = getAuthToken();
                            const authHeaders = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };

                            let res: Response;
                            if (editingStation) {
                              res = await fetch(`/api/kitchen-stations/${editingStation.id}`, {
                                method: 'PUT',
                                headers: authHeaders,
                                body: JSON.stringify({
                                  name: stationForm.name.trim(),
                                  category_ids: stationForm.category_ids,
                                  product_ids: stationForm.product_ids,
                                  alert_sound: stationForm.alert_sound
                                })
                              });
                            } else {
                              res = await fetch('/api/kitchen-stations', {
                                method: 'POST',
                                headers: authHeaders,
                                body: JSON.stringify({
                                  restaurant_id: user?.restaurantId,
                                  name: stationForm.name.trim(),
                                  category_ids: stationForm.category_ids,
                                  product_ids: stationForm.product_ids,
                                  alert_sound: stationForm.alert_sound
                                })
                              });
                            }

                            if (!res.ok) {
                              // 창은 열어 둔다 — 고른 내용이 그대로 남고, 왜 안 됐는지 바로 보인다.
                              let msg = '';
                              try { const body = await res.json(); msg = (res.status === 400 && (body?.message || '')) || ''; } catch { /* 본문 없음 */ }
                              setStationError(res.status === 403
                                ? t('settings:settingsPage.stationSaveDenied')
                                : (msg || t('settings:settingsPage.stationSaveFailed')));
                              return;
                            }

                            setShowStationModal(false);
                            loadKitchenStations();
                          } catch (error) {
                            console.error('Failed to save station:', error);
                            setStationError(t('settings:settingsPage.stationSaveFailed'));
                          } finally {
                            setStationSaving(false);
                          }
                        }}
                      >
                        {stationSaving ? 'Saving...' : (editingStation ? 'Save Changes' : 'Add Station')}
                      </SaveButton>
                    </>
                  }
                >
                    {stationError && (
                      <div role="alert" style={{ padding: '10px 14px', marginBottom: 16, background: '#FEF3F2', border: '1px solid #FECDCA', borderRadius: 8, fontSize: 13, color: '#B42318' }}>
                        {stationError}
                      </div>
                    )}
                    <FormGroup>
                      <Label>Station Name *</Label>
                      <Input
                        value={stationForm.name}
                        onChange={(e) => setStationForm({ ...stationForm, name: e.target.value })}
                        placeholder="e.g., Grill Station"
                      />
                    </FormGroup>

                    <FormGroup>
                      <Label>{t('settings:settingsPage.alertSound')}</Label>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <select
                          value={stationForm.alert_sound}
                          onChange={(e) => setStationForm({ ...stationForm, alert_sound: e.target.value })}
                          style={{ flex: 1, padding: '8px 12px', borderRadius: '6px', border: '1px solid #C7CED6', fontSize: '14px', color: '#0A2540', background: 'white' }}
                        >
                          {[
                            { value: 'bell', label: 'Bell' },
                            { value: 'beep', label: 'Double Beep' },
                            { value: 'triple', label: 'Triple' },
                            { value: 'urgent', label: 'Urgent' },
                            { value: 'melody', label: 'Melody' },
                            { value: 'deep', label: 'Deep' },
                          ].map(s => (
                            <option key={s.value} value={s.value}>{s.label}</option>
                          ))}
                        </select>
                        <button type="button"
                          type="button"
                          onClick={() => {
                            import('../../utils/notificationSound').then(({ playPresetSound }) => {
                              playPresetSound(stationForm.alert_sound as any);
                            });
                          }}
                          style={{ padding: '8px 14px', borderRadius: '6px', border: '1px solid #C7CED6', background: 'white', cursor: 'pointer', fontSize: '13px', color: '#4B5563', whiteSpace: 'nowrap' }}
                        >
                          ▶ Test
                        </button>
                      </div>
                    </FormGroup>

                    {/* Categories (default routing) */}
                    <FormGroup>
                      <Label>{t('settings:settingsPage.assignCategories')}</Label>
                      <div style={{ fontSize: '12px', color: '#6B7280', marginBottom: '8px' }}>
                        {t('settings:settingsPage.assignCategoriesHint')}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', maxHeight: '240px', overflowY: 'auto' }}>
                        {allCategories.filter((cat: any) => {
                          // 2026-06-12 (Irene): 세트메뉴만 있는 카테고리는 스테이션 라우팅 비대상 —
                          // 세트는 구성품이 각자 스테이션으로 라우팅되므로 여기 떠 있으면 혼동만 준다.
                          const catProds = allProducts.filter((p: any) => String(p.categoryId ?? p.category_id ?? p.category) === String(cat.id));
                          return catProds.length === 0 || catProds.some((p: any) => !p.is_set_menu);
                        }).map((cat: any) => {
                          const isChecked = stationForm.category_ids.includes(cat.id);
                          // Check if assigned to another station
                          const otherStation = kitchenStations.find((s: any) =>
                            s.id !== editingStation?.id && (s.categories || []).some((c: any) => c.id === cat.id)
                          );
                          return (
                            <label key={cat.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px', borderRadius: '6px', cursor: otherStation ? 'not-allowed' : 'pointer', background: isChecked ? '#F8F7FF' : 'white', border: `1px solid ${isChecked ? '#C7D2FE' : '#C7CED6'}`, opacity: otherStation ? 0.5 : 1 }}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!!otherStation}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setStationForm({ ...stationForm, category_ids: [...stationForm.category_ids, cat.id] });
                                  } else {
                                    setStationForm({ ...stationForm, category_ids: stationForm.category_ids.filter(id => id !== cat.id) });
                                  }
                                }}
                              />
                              <span style={{ fontSize: '14px', color: '#0A2540' }}>{cat.emoji || ''} {cat.name}</span>
                              {otherStation && <span style={{ fontSize: '11px', color: '#8898AA' }}>({otherStation.name})</span>}
                            </label>
                          );
                        })}
                      </div>
                    </FormGroup>

                    {/* Per-menu overrides */}
                    <FormGroup>
                      <Label>{t('settings:settingsPage.menuItemOverrides')}</Label>
                      <div style={{ fontSize: '12px', color: '#6B7280', marginBottom: '8px' }}>
                        {t('settings:settingsPage.menuItemOverridesHint')}
                      </div>
                      {(() => {
                        // Build cat → currently-assigned station map (across all stations + this form's draft)
                        const catToStation = new Map<number, { id: number; name: string }>();
                        kitchenStations.forEach((s: any) => {
                          (s.categories || []).forEach((c: any) => {
                            // skip current station's saved cats — pretend draft is truth for this station
                            if (s.id === editingStation?.id) return;
                            catToStation.set(Number(c.id), { id: s.id, name: s.name });
                          });
                        });
                        // overlay current draft
                        stationForm.category_ids.forEach((cid) => {
                          catToStation.set(Number(cid), { id: editingStation?.id ?? -1, name: stationForm.name || t('settings:settingsPage.thisStation') });
                        });

                        // Group products by category
                        // 2026-06-12 (Irene): 세트메뉴는 스테이션 배정 비대상(구성품이 각자 라우팅) → 목록 제외.
                        // 세트 구성 전용 단품(set_only)은 배정 대상이므로 그대로 표시.
                        const grouped = new Map<string, { catName: string; emoji: string; items: any[] }>();
                        allProducts.filter((p: any) => !p.is_set_menu).forEach((p: any) => {
                          const catId = String(p.categoryId ?? p.category_id ?? p.category ?? '');
                          const catMeta = allCategories.find((c: any) => String(c.id) === catId);
                          const key = catMeta ? String(catMeta.id) : '__uncategorized__';
                          if (!grouped.has(key)) {
                            grouped.set(key, {
                              catName: catMeta?.name || t('settings:settingsPage.uncategorized'),
                              emoji: catMeta?.emoji || '',
                              items: []
                            });
                          }
                          grouped.get(key)!.items.push({ ...p, _catId: catMeta ? Number(catMeta.id) : null });
                        });

                        return (
                          <div style={{ maxHeight: '320px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {Array.from(grouped.entries()).map(([key, group]) => {
                              const catId = key === '__uncategorized__' ? null : Number(key);
                              const defaultStation = catId != null ? catToStation.get(catId) : null;
                              return (
                                <div key={key}>
                                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <span>{group.emoji} {group.catName}</span>
                                    {defaultStation ? (
                                      <span style={{ fontSize: '11px', color: '#8898AA', fontWeight: 400 }}>
                                        {t('settings:settingsPage.routedToByCategory', { station: defaultStation.name })}
                                      </span>
                                    ) : (
                                      <span style={{ fontSize: '11px', color: '#F59E0B', fontWeight: 400 }}>
                                        {t('settings:settingsPage.noCategoryRouting')}
                                      </span>
                                    )}
                                  </div>
                                  {/* 2026-06-03: 카테고리가 이미 스테이션에 배정(라우팅)됐으면 개별 메뉴 목록을
                                      숨긴다 — 카테고리 배정만으로 그 안 메뉴가 전부 자동 라우팅되므로(혼란 방지).
                                      라우팅 안 된 카테고리만 개별 항목을 펼쳐 예외 지정용으로 보여준다. */}
                                  {/* 2026-06-12 (Irene/thefire02): 라우팅된 카테고리 안에 "다른 스테이션을
                                      가리키는 개별 배정"이 숨어 있으면(개별 우선이라 실제 라우팅을 지배)
                                      보이지 않아 혼동 — 예외만 경고로 노출한다. 잉여(같은 스테이션) 개별
                                      배정은 저장 시 백엔드가 자동 정리. */}
                                  {defaultStation && (() => {
                                    const conflicts = group.items.filter((prod: any) =>
                                      prod.kitchen_station_id != null && Number(prod.kitchen_station_id) !== Number(defaultStation.id));
                                    if (conflicts.length === 0) return null;
                                    return (
                                      <div style={{ paddingLeft: '4px', marginBottom: '4px' }}>
                                        {conflicts.map((prod: any) => {
                                          const st = kitchenStations.find((s: any) => Number(s.id) === Number(prod.kitchen_station_id));
                                          return (
                                            <div key={prod.id} style={{ fontSize: '12px', color: '#B45309', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '6px', padding: '5px 8px', marginBottom: '4px' }}>
                                              ⚠ {t('settings:settingsPage.stationOverrideNotice', { item: prod.name, station: st?.name || `#${prod.kitchen_station_id}`, defaultValue: '{{item}} is individually routed to {{station}} (overrides this category)' })}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    );
                                  })()}
                                  {!defaultStation && (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '4px' }}>
                                    {group.items.map((prod: any) => {
                                      const isChecked = stationForm.product_ids.includes(prod.id);
                                      const otherStation = kitchenStations.find((s: any) =>
                                        s.id !== editingStation?.id && (s.products || []).some((p: any) => p.id === prod.id)
                                      );
                                      return (
                                        <label key={prod.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', borderRadius: '6px', cursor: otherStation ? 'not-allowed' : 'pointer', background: isChecked ? '#F8F7FF' : 'white', border: `1px solid ${isChecked ? '#C7D2FE' : '#E5E7EB'}`, opacity: otherStation ? 0.5 : 1 }}>
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            disabled={!!otherStation}
                                            onChange={(e) => {
                                              if (e.target.checked) {
                                                setStationForm({ ...stationForm, product_ids: [...stationForm.product_ids, prod.id] });
                                              } else {
                                                setStationForm({ ...stationForm, product_ids: stationForm.product_ids.filter(id => id !== prod.id) });
                                              }
                                            }}
                                          />
                                          <span style={{ fontSize: '14px', color: '#0A2540' }}>{prod.name}</span>
                                          {prod.set_only && <span style={{ fontSize: '11px', color: '#7C3AED', background: '#F0EFFF', padding: '1px 6px', borderRadius: '4px' }}>{t('settings:settingsPage.setOnlyBadge', 'Set only')}</span>}
                                          {otherStation && <span style={{ fontSize: '11px', color: '#8898AA' }}>({t('settings:settingsPage.overriddenBy', { station: otherStation.name })})</span>}
                                        </label>
                                      );
                                    })}
                                  </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </FormGroup>
                </CommonModal>
              )}
            </>
          )}

          {activeTab === 'managers' && (
            <div>
              <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '8px', padding: '16px', marginBottom: '24px' }}>
                <p style={{ margin: 0, fontSize: '14px', color: '#075985', lineHeight: '1.5' }}>
                  View all managers connected to this restaurant. Managers can assist with operations, reporting, and business management.
                </p>
              </div>

              {loadingManagers ? (
                <SettingsCard>
                  <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
                    Loading managers...
                  </div>
                </SettingsCard>
              ) : managers.length === 0 ? (
                <SettingsCard>
                  <div style={{ textAlign: 'center', padding: '40px' }}>
                    <h3 style={{ fontSize: '18px', fontWeight: '600', color: '#0A2540', marginBottom: '8px' }}>
                      No Managers Connected
                    </h3>
                    <p style={{ color: '#4B5563', fontSize: '14px' }}>
                      No managers are currently assigned to this restaurant.
                    </p>
                  </div>
                </SettingsCard>
              ) : (
                <SettingsGrid>
                  {managers.map((manager) => {
                    const getRoleBadgeColor = (role: string) => {
                      switch (role) {
                        case 'Foodcourt General':
                          return { bg: '#ECFDF5', color: '#059669', border: '#A7F3D0' };
                        case 'Brand General':
                          return { bg: '#F0F9FF', color: '#0284C7', border: '#BAE6FD' };
                        case 'Foodcourt Manager':
                          return { bg: '#FEF3C7', color: '#D97706', border: '#FDE68A' };
                        case 'Brand Manager':
                          return { bg: '#FAE8FF', color: '#A855F7', border: '#E9D5FF' };
                        case 'Restaurant Owner':
                          return { bg: '#EEF2FF', color: '#635BFF', border: '#C7D2FE' };
                        default:
                          return { bg: '#F1F4F8', color: '#4B5563', border: '#C7CED6' };
                      }
                    };

                    const badgeColors = getRoleBadgeColor(manager.role);

                    return (
                      <SettingsCard key={manager.id}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '16px' }}>
                          <div style={{
                            width: '56px',
                            height: '56px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #667EEA 0%, #764BA2 100%)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'white',
                            fontSize: '24px',
                            fontWeight: '600',
                            flexShrink: 0
                          }}>
                            {manager.name.charAt(0).toUpperCase()}
                          </div>

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                              <h4 style={{ margin: 0, fontSize: '16px', fontWeight: '600', color: '#0A2540' }}>
                                {manager.name}
                              </h4>
                              {manager.isPrimary && (
                                <span style={{
                                  padding: '2px 8px',
                                  borderRadius: '12px',
                                  fontSize: '11px',
                                  fontWeight: '600',
                                  background: '#FEF3C7',
                                  color: '#D97706',
                                  border: '1px solid #FDE68A'
                                }}>
                                  PRIMARY
                                </span>
                              )}
                            </div>

                            <p style={{ margin: '0 0 4px 0', fontSize: '14px', color: '#4B5563', wordBreak: 'break-all' }}>
                              {manager.email}
                            </p>

                            {manager.company && (
                              <p style={{ margin: '0 0 4px 0', fontSize: '14px', color: '#4B5563' }}>
                                {manager.company}
                              </p>
                            )}

                            {manager.phone && (
                              <p style={{ margin: '0 0 8px 0', fontSize: '14px', color: '#4B5563' }}>
                                {manager.phone}
                              </p>
                            )}

                            <div style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '4px 12px',
                              borderRadius: '6px',
                              fontSize: '13px',
                              fontWeight: '500',
                              background: badgeColors.bg,
                              color: badgeColors.color,
                              border: `1px solid ${badgeColors.border}`
                            }}>
                              {manager.role}
                            </div>
                          </div>
                        </div>
                      </SettingsCard>
                    );
                  })}
                </SettingsGrid>
              )}

            </div>
          )}

          {activeTab === 'salesReporting' && user?.restaurantId && (
            <MallSalesIntegrationSettings
              restaurantId={Number(user.restaurantId)}
              timeZone={operationSettings.timeZone}
            />
          )}

          {activeTab === 'membership' && (
            <div>
              <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: '8px', padding: '16px', marginBottom: '24px' }}>
                <p style={{ margin: 0, fontSize: '14px', color: '#075985', lineHeight: '1.5' }}>
                  Configure membership and loyalty point settings for your customers. Points are earned on purchases and can be redeemed for discounts.
                </p>
              </div>

              {loadingMembership ? (
                <SettingsCard>
                  <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
                    Loading membership settings...
                  </div>
                </SettingsCard>
              ) : (
                <>
                  {/* Customer Display Membership Entry — phone keypad on customer-facing screen */}
                  <SettingsCard style={{ marginBottom: 24 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 16 }}>
                      <div style={{ flex: 1 }}>
                        <CardTitle style={{ marginBottom: 4 }}>{t('settings:settingsPage.membershipDisplayEntry.title', 'Customer Display — Membership Entry')}</CardTitle>
                        <p style={{ color: '#4B5563', margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                          {t('settings:settingsPage.membershipDisplayEntry.description', 'Show a phone-number keypad on the customer-facing screen (Customer Display) so guests can enter their phone for points / membership.')}
                        </p>
                      </div>
                      <AutoSaveField ref={checkoutDisplayPhoneRef} onSave={async () => {
                        const rid = user?.restaurantId;
                        if (!rid) return;
                        const enabled = (operationSettings as any)?.checkout_display?.show_phone_input !== false;
                        const token = getAuthToken();
                        const r = await fetch(`/api/restaurants/${rid}`, { headers: { Authorization: `Bearer ${token}` } });
                        const j = await r.json();
                        const cur = (j.data || j)?.operation_settings || {};
                        const nextOp = { ...cur, checkout_display: { ...(cur.checkout_display || {}), show_phone_input: enabled } };
                        await fetch(`/api/restaurants/${rid}`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                          body: JSON.stringify({ operation_settings: nextOp })
                        });
                      }} type="toggle">
                      <ToggleSwitch>
                        <ToggleInput
                          type="checkbox"
                          checked={(operationSettings as any)?.checkout_display?.show_phone_input !== false}
                          onChange={(e) => {
                            const enabled = e.target.checked;
                            setOperationSettings((prev: any) => ({
                              ...prev,
                              checkout_display: { ...((prev as any)?.checkout_display || {}), show_phone_input: enabled }
                            } as any));
                            checkoutDisplayPhoneRef.current?.triggerSave();
                          }}
                        />
                        <ToggleSlider />
                      </ToggleSwitch>
                      </AutoSaveField>
                    </div>
                  </SettingsCard>

                  <SettingsGrid>
                    {/* Points Settings */}
                    <SettingsCard>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                        <CardTitle style={{ marginBottom: 0 }}>{t('settings:settingsPage.pointsSettings')}</CardTitle>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <AutoSaveField ref={membershipActiveToggleRef} onSave={handleSaveMembership} type="toggle">
                          <ToggleSwitch>
                            <ToggleInput
                              type="checkbox"
                              checked={membershipSettings.is_active}
                              onChange={(e) => {
                                setMembershipSettings({ ...membershipSettings, is_active: e.target.checked });
                                membershipActiveToggleRef.current?.triggerSave();
                              }}
                            />
                            <ToggleSlider />
                          </ToggleSwitch>
                          </AutoSaveField>
                          <span style={{ fontSize: '14px', fontWeight: '500', color: membershipSettings.is_active ? '#635BFF' : '#4B5563' }}>
                            {membershipSettings.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                      </div>

                      <FormGroup>
                        <Label>Earn Rate (%)</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          Percentage of order value earned as points value
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="0.1"
                          min="0"
                          max="100"
                          value={membershipSettings.points_per_currency && membershipSettings.points_to_currency
                            ? ((membershipSettings.points_per_currency / membershipSettings.points_to_currency) * 100).toFixed(1)
                            : 1}
                          onChange={(e) => {
                            const earnRatePercent = parseFloat(e.target.value) || 0;
                            const pointsPerCurrency = (earnRatePercent * membershipSettings.points_to_currency) / 100;
                            setMembershipSettings({
                              ...membershipSettings,
                              points_per_currency: pointsPerCurrency
                            });
                          }}
                        />
                        </AutoSaveField>
                        <p style={{ margin: '8px 0 0 0', fontSize: '11px', color: '#4B5563' }}>
                          e.g., {((membershipSettings.points_per_currency / membershipSettings.points_to_currency) * 100).toFixed(1)}% earn rate:
                          {getCurrencySymbol(currencySettings.currency)} 100 spent = {Math.round(100 * membershipSettings.points_per_currency)} points = {getCurrencySymbol(currencySettings.currency)} {(100 * membershipSettings.points_per_currency / membershipSettings.points_to_currency).toFixed(2)} value
                        </p>
                      </FormGroup>

                      <FormGroup>
                        <Label>{t('settings:settingsPage.pointsValue')}</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          How many points equal {getCurrencySymbol(currencySettings.currency)} 1 when redeeming
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="1"
                          min="1"
                          value={membershipSettings.points_to_currency}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, points_to_currency: parseFloat(e.target.value) || 100 })}
                        />
                        </AutoSaveField>
                        <p style={{ margin: '8px 0 0 0', fontSize: '11px', color: '#4B5563' }}>
                          {membershipSettings.points_to_currency} points = {getCurrencySymbol(currencySettings.currency)} 1
                        </p>
                      </FormGroup>

                      <FormGroup>
                        <Label>{t('settings:settingsPage.minimumPointsToUse')}</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          Minimum points required before customer can redeem
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="1"
                          min="0"
                          value={membershipSettings.min_points_to_use}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, min_points_to_use: parseInt(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <FormGroup>
                        <Label>Max Points Per Order (%)</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          Maximum percentage of order that can be paid with points
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="1"
                          min="0"
                          max="100"
                          value={membershipSettings.max_points_per_order_percent}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, max_points_per_order_percent: parseFloat(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <FormGroup>
                        <Label>{t('settings:settingsPage.pointsExpiryDays')}</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          Number of days until points expire (0 = never)
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="1"
                          min="0"
                          value={membershipSettings.points_expiry_days}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, points_expiry_days: parseInt(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <FormGroup>
                        <Label>{t('settings:settingsPage.welcomePoints')}</Label>
                        <p style={{ margin: '0 0 8px 0', fontSize: '12px', color: '#8898AA' }}>
                          Points given to new members on registration
                        </p>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="1"
                          min="0"
                          value={membershipSettings.welcome_points}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, welcome_points: parseInt(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>
                    </SettingsCard>

                    {/* Tier Settings */}
                    <SettingsCard>
                      <CardTitle>{t('settings:settingsPage.tierThresholds')}</CardTitle>
                      <p style={{ margin: '0 0 16px 0', fontSize: '12px', color: '#8898AA' }}>
                        Total spending required to reach each tier
                      </p>

                      <FormGroup>
                        <Label>Silver Threshold ({getCurrencySymbol(currencySettings.currency)})</Label>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="100"
                          min="0"
                          value={membershipSettings.silver_threshold}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, silver_threshold: parseFloat(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <FormGroup>
                        <Label>Gold Threshold ({getCurrencySymbol(currencySettings.currency)})</Label>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="100"
                          min="0"
                          value={membershipSettings.gold_threshold}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, gold_threshold: parseFloat(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <FormGroup>
                        <Label>VIP Threshold ({getCurrencySymbol(currencySettings.currency)})</Label>
                        <AutoSaveField onSave={handleSaveMembership}>
                        <Input
                          type="number"
                          step="100"
                          min="0"
                          value={membershipSettings.vip_threshold}
                          onChange={(e) => setMembershipSettings({ ...membershipSettings, vip_threshold: parseFloat(e.target.value) || 0 })}
                        />
                        </AutoSaveField>
                      </FormGroup>

                      <CardTitle style={{ marginTop: '24px' }}>{t('settings:settingsPage.bonusRates')}</CardTitle>
                      <p style={{ margin: '0 0 16px 0', fontSize: '12px', color: '#8898AA' }}>
                        Point earning multiplier for each tier
                      </p>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <FormGroup>
                          <Label>{t('settings:settingsPage.bronzeX')}</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="0.1"
                            min="1"
                            value={membershipSettings.bronze_bonus_rate}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, bronze_bonus_rate: parseFloat(e.target.value) || 1 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>{t('settings:settingsPage.silverX')}</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="0.1"
                            min="1"
                            value={membershipSettings.silver_bonus_rate}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, silver_bonus_rate: parseFloat(e.target.value) || 1 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>{t('settings:settingsPage.goldX')}</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="0.1"
                            min="1"
                            value={membershipSettings.gold_bonus_rate}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, gold_bonus_rate: parseFloat(e.target.value) || 1 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>{t('settings:settingsPage.vipX')}</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="0.1"
                            min="1"
                            value={membershipSettings.vip_bonus_rate}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, vip_bonus_rate: parseFloat(e.target.value) || 1 })}
                          />
                          </AutoSaveField>
                        </FormGroup>
                      </div>

                      <CardTitle style={{ marginTop: '24px' }}>Tier Discounts (%)</CardTitle>
                      <p style={{ margin: '0 0 16px 0', fontSize: '12px', color: '#8898AA' }}>
                        Automatic discount for each tier
                      </p>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                        <FormGroup>
                          <Label>Bronze (%)</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={membershipSettings.bronze_discount_percent}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, bronze_discount_percent: parseFloat(e.target.value) || 0 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>Silver (%)</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={membershipSettings.silver_discount_percent}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, silver_discount_percent: parseFloat(e.target.value) || 0 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>Gold (%)</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={membershipSettings.gold_discount_percent}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, gold_discount_percent: parseFloat(e.target.value) || 0 })}
                          />
                          </AutoSaveField>
                        </FormGroup>

                        <FormGroup>
                          <Label>VIP (%)</Label>
                          <AutoSaveField onSave={handleSaveMembership}>
                          <Input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={membershipSettings.vip_discount_percent}
                            onChange={(e) => setMembershipSettings({ ...membershipSettings, vip_discount_percent: parseFloat(e.target.value) || 0 })}
                          />
                          </AutoSaveField>
                        </FormGroup>
                      </div>
                    </SettingsCard>
                  </SettingsGrid>

                  {/* Point Policy Reference — info only, below save button */}
                  <SettingsCard style={{ marginTop: '24px', background: '#F1F4F8', border: '1px solid #E2E8F0' }}>
                    <CardTitle style={{ fontSize: '14px', color: '#475569' }}>{t('settings:settingsPage.pointSystemPolicyReference')}</CardTitle>
                    <div style={{ fontSize: '13px', color: '#475569', lineHeight: '1.8' }}>
                      <p style={{ marginBottom: '12px', fontWeight: '500', color: '#475569' }}>
                        These are the system rules that cannot be changed:
                      </p>
                      <ul style={{ margin: 0, paddingLeft: '20px' }}>
                        <li><strong>Point Earning:</strong> Points are earned when an order status changes to "Completed"</li>
                        <li><strong>Point Calculation:</strong> (Order Amount) × (Earn Rate %) × (Tier Bonus Rate)</li>
                        <li><strong>Setting Changes:</strong> New settings apply to orders placed after the change</li>
                        <li><strong>Existing Points:</strong> Previously earned points are not affected by setting changes</li>
                        <li><strong>Point Redemption:</strong> Points can only be redeemed up to the maximum % of order total</li>
                        <li><strong>Tier Calculation:</strong> Customer tier is based on total spending at your restaurant</li>
                        <li><strong>Point Expiry:</strong> Expired points are automatically deducted (if expiry is set)</li>
                      </ul>
                      <p style={{ marginTop: '12px', fontSize: '12px', color: '#64748B' }}>
                        Current setting: {((membershipSettings.points_per_currency / membershipSettings.points_to_currency) * 100).toFixed(1)}% earn rate
                        ({membershipSettings.points_to_currency} points = {getCurrencySymbol(currencySettings.currency)} 1)
                      </p>
                    </div>
                  </SettingsCard>
                </>
              )}
            </div>
          )}

        </Content>
      </SettingsContainer>

      <ConfirmModal
        isOpen={infoModal.open}
        title={infoModal.title}
        message={infoModal.message}
        onConfirm={() => setInfoModal({ open: false, title: '', message: '' })}
        onCancel={() => setInfoModal({ open: false, title: '', message: '' })}
        confirmText={t('common:ok', 'OK')}
        type="info"
        singleButton
      />

    </>
  );
};

// ImportDataTab moved to /components/Settings/ImportDataTab.tsx
// Accessed via System Settings > Import Data tab

export default SettingsPage;
