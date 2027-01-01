/**
 * PurchaseOrderStagingPage — 발주 대기 리스트 (Cart submit 후 1차 staging).
 *
 * Cart 제출 → status='draft' 로 모든 PO 생성 → 이 페이지 진입.
 * 외부 supplier (is_system_registered=false) PO 는 PDF 다운로드 / WhatsApp / 마킹 액션 노출.
 * 시스템 supplier 는 자동 발송 안내만 표시.
 *
 * 모든 처리 후 "전체 발주 확정" 버튼 → 시스템 PO submit (자동 알림) + 외부 PO mark-sent-external.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Header, Title, HeaderRight } from '../../components/UI/PageComponents';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import RecurringOrderModal from '../../components/PurchaseOrders/RecurringOrderModal';
import { isOwnerRole, getOwnerPoRestaurantId, withOwnerPoScope } from '../../utils/ownerPoScope';
import { approverKey } from '../../utils/poApproverWord';
import { sharePoViaWhatsApp, sharePoViaEmail, isRealSupplierSku, poShareText } from '../../utils/poShare';
import { shareTextViaApps } from '../../utils/appShare';
import { useNavigate } from 'react-router-dom';
import { Container, Content } from '../../components/UI';
import { Button } from '../../components/UI/Button';
import { IconButton } from '../../components/UI/TableComponents';
import { Modal } from '../../components/UI/Modal';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { getAuthToken } from '../../utils/auth';
import { formatQuantity, lineQtyText, minOrderViolationText, inactiveSellerProductText, brandStockShortText } from '../../utils/unitConversion';
import { formatDateTime } from '../../utils/dateFormat';
import { useStore } from '../../contexts/StoreContext';
import { renderIframeToPdf } from '../../utils/invoicePdf';
import AlertDialog from '../../components/Common/AlertDialog';
import ConfirmModal from '../../components/ConfirmModal';
import OrderCutoffBadge, { useMinuteNow } from '../../components/PurchaseOrders/OrderCutoffBadge';
import { OrderWindows, cutoffState, cutoffClock, cutoffWhen, dateInTz, deliveryText, intlLocale } from '../../utils/orderCutoff';
import ReceivePayModal, { ReceivePayMode } from '../../components/PurchaseOrders/ReceivePayModal';
import { getCurrencySymbol } from '../../utils/currency';
import OrderOnlineLink from '../../components/Common/OrderOnlineLink';
import { deliveryGapOf, topUpOptions, topUpPayload, TopUpOption } from '../../utils/deliveryTopUp';
import { useManagerAccess } from '../../hooks/useManagerAccess';

interface POItem {
  id: number; ingredient_id: number; quantity_ordered: string; unit_price: string; created_at?: string | null;
  product_id?: number | null;
  brand_product_id?: number | null;
  options?: unknown;
  // 수량을 따라다니는 단위(kg/g/L/piece…). 발주 라인에 이미 저장돼 있는데 이 화면만 안 쓰고 있었다.
  unit?: string | null;
  // 주문 시점 용량 스냅샷 «10 kg/BOX» 의 10 kg (2026-09-11, utils/unitConversion lineSpecText)
  base_quantity?: string | number | null;
  base_unit?: string | null;
  line_total?: string | number | null;
  // 공급업체 자기 판매품목 정체성 — 목록 API 가 이미 내려준다(utils/sellerProductIdentity).
  // 내부 재고명과 실제로 다르다: 우리 `Cheddar Cheese` ↔ 공급업체 `Fresh Whole Milk`.
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  seller_product_order_url?: string | null;   // 온라인 주문 주소(외부 공급업체 · 2026-12-14)
  product_name?: string | null;
  ingredient_name?: string | null;
  product_ingredient_id?: number | null;
  ingredient_seller_product_id?: number | null;
}

/**
 * «재고에서 담음» 표시 — 초안의 tracking_info.events 중 source:'stock' 의 lines 와 맞는 줄
 *   (2026-11-10 Fable 설계 .claude/fable-design-20261110-stock-order-to-staging.md §2-4). 칸을 새로 만들지 않았다.
 *   키 = ingredient_id | product_ingredient_id | ingredient_seller_product_id. 같은 줄을 여러 번 담았으면 마지막 기록 + 횟수.
 */
type StockMark = { by: string | null; at: string | null; qty: number; unit: string | null; times: number };
const stockKey = (x: { ingredient_id?: number | null; product_ingredient_id?: number | null; ingredient_seller_product_id?: number | null }) =>
  [x.ingredient_id ?? 'n', x.product_ingredient_id ?? 'n', x.ingredient_seller_product_id ?? 'n'].join('|');
function stockMarksOf(po: { tracking_info?: any }): Map<string, StockMark> {
  const out = new Map<string, StockMark>();
  const events = Array.isArray(po?.tracking_info?.events) ? po.tracking_info.events : [];
  for (const ev of events) {
    if (!ev || ev.source !== 'stock' || !Array.isArray(ev.lines)) continue;
    for (const ln of ev.lines) {
      const k = stockKey(ln);
      const prev = out.get(k);
      out.set(k, { by: ev.by_name || null, at: ev.at || null, qty: (prev?.qty || 0) + (Number(ln.qty) || 0), unit: ln.unit || null, times: (prev?.times || 0) + 1 });
    }
  }
  return out;
}

/**
 * 품목 표시 기준 — 2026-08-31 Irene: "공급업체 상품명으로 표시 또는 우리 재고명으로 표시
 * 라는 표시방법 2가지 따로 있으면 안돼?"
 * 기본값은 `seller` — 이 화면에서 하는 일이 **공급업체에 발주를 보내는 것**이라,
 * 받는 쪽이 자기 창고에서 대조할 이름이 기본으로 보여야 한다.
 * 선택은 브라우저에 기억시킨다(사용자별 편의값 — 서버 상태가 아니다).
 */
type NameMode = 'seller' | 'internal';
const NAME_MODE_KEY = 'po.staging.nameMode';
function loadNameMode(): NameMode {
  try {
    const v = localStorage.getItem(NAME_MODE_KEY);
    return v === 'internal' ? 'internal' : 'seller';
  } catch { return 'seller'; }
}
interface POSeller { id: number; name: string; phone?: string | null; email?: string | null; is_system_registered: boolean;
  // 발주 마감 (2026-10-27 Fable) — 서버 resolveSellers 가 함께 내려 준다. null = 일정 없음
  order_windows?: OrderWindows | null; }
interface POStaging {
  id: number;
  po_number: string;
  /** 구매자 종류 — 승인자를 부르는 말(오너 / 브랜드 제너럴)을 고른다 */
  entity_type?: string;
  seller_type: string;
  seller_entity_id: number | null;
  seller?: POSeller | null;
  status: string;
  total_amount: string;
  currency: string;
  /** 배송비 · 수령 방식 (2026-11-20 Fable 설계 §4-5) */
  delivery_fee?: string | number | null;
  delivery_fee_basis?: { rule?: string; free_above?: number | null; fee?: number | null; rule_without_override?: string | null } | null;
  delivery_method?: 'delivery' | 'pickup' | null;
  subtotal?: string | number | null;
  expected_delivery_date?: string | null;
  delivery_address?: string | null;
  // 2026-08-30 Irene: "담은 날짜가 안 보인다" — 스키마에 이미 있던 값을 표시만 한다(신설 없음).
  created_at?: string | null;
  /** 승인자가 돌려보낸 초안 (2027-01-01 §G-10) */
  rejected_at?: string | null;
  rejected_reason?: string | null;
  items?: POItem[];
  /** 진행 기록 — 재고 화면에서 담은 기록(source:'stock')을 줄 꼬리표로 보여 준다 */
  tracking_info?: any;
  // 결제 (P4) — 목록에서 "냈는지"가 보여야 두 번 내지 않는다
  payment_status?: 'unpaid' | 'paid' | 'refunded' | null;
  payment_method?: string | null;
  seller_name?: string | null;
  // 오너 승인 판정 — 서버가 제출 게이트와 같은 함수로 발주마다 준다(2026-11-01 §G-7-4 ④). 레스토랑 발주만.
  approval_preview?: { required: boolean; reason: string; blocking_line_ids: number[] } | null;
}


const POList = styled.div` display: flex; flex-direction: column; gap: 16px; max-width: 920px; margin: 0 auto; padding: 24px 0; `;

const POCard = styled.div<{ $external: boolean }>`
  background: white;
  border: 1px solid ${p => p.$external ? '#FBCFE8' : '#C7CED6'};
  border-radius: 12px;
  padding: 18px 22px;
  border-left: 4px solid ${p => p.$external ? '#DB2777' : '#635BFF'};
`;
const POHead = styled.div` display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; flex-wrap: wrap; gap: 10px; `;
const POSellerBox = styled.div``;
const POSellerName = styled.div` font-size: 16px; font-weight: 600; color: #0A2540; `;
const POMeta = styled.div` font-size: 12px; color: #4B5563; margin-top: 3px; `;
const POBadge = styled.span<{ $external: boolean }>`
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  background: ${p => p.$external ? '#FCE7F3' : '#EEF2FF'};
  color: ${p => p.$external ? '#9D174D' : '#635BFF'};
  margin-left: 8px;
`;
const POAmount = styled.div`
  font-size: 18px;
  font-weight: 700;
  color: #0A2540;
`;
const ItemsBlock = styled.div`
  font-size: 13px;
  color: #475569;
  padding: 10px 12px;
  background: #F1F4F8;
  border-radius: 8px;
  margin-bottom: 12px;
  line-height: 1.6;
`;
const Actions = styled.div` display: flex; gap: 8px; flex-wrap: wrap; `;
const InfoLine = styled.div`
  font-size: 12px;
  color: #635BFF;
  background: #EEF2FF;
  padding: 8px 12px;
  border-radius: 6px;
  margin-bottom: 8px;
`;

/** 오너 승인 판정 한 줄 (2026-11-01 §G-7-6 ③) — 서버 approval_preview 를 그대로 보여 준다.
 *  예외면 «승인 필요 없음(사유)», 승인 대상인데 일부 줄만 막으면 그 줄 이름. 오너 미연결·마스터 OFF·오너 본인은 아무것도 안 보인다. */
const ApprovalPreviewLine: React.FC<{ po: POStaging; itemLabel: (it: POItem) => string }> = ({ po, itemLabel }) => {
  const { t } = useTranslation('purchaseOrders');
  const pv = po.approval_preview;
  if (!pv) return null;
  if (!pv.required) {
    if (pv.reason !== 'exempt_seller' && pv.reason !== 'exempt_lines') return null;
    return (
      <div style={{ fontSize: 12, color: '#6B7280', margin: '0 0 8px' }}>
        {pv.reason === 'exempt_seller'
          ? t('approvalRules.previewExemptSeller', 'Owner approval not required — this supplier is exempt.')
          : t('approvalRules.previewExemptLines', 'Owner approval not required — every item is exempt.')}
      </div>
    );
  }
  const items = po.items || [];
  const blocking = items.filter(it => pv.blocking_line_ids.includes(it.id));
  if (!blocking.length || blocking.length === items.length) return null;   // 전부 막힘 = 평소 승인 — 아래 기존 안내로 충분
  return (
    <div style={{ fontSize: 12, color: '#92400E', margin: '0 0 8px' }}>
      {t(approverKey('approvalRules.previewBlocking', po.entity_type), 'Needs Owner approval because of:')} {blocking.map(itemLabel).join(', ')}
    </div>
  );
};

/** 무료배송 기준 미달 요약 — 화면 맨 위 (2026-12-20) */
const BelowMinSummary = styled.div`
  font-size: 13px;
  color: #92400E;
  background: #FFFBEB;
  border: 1px solid #FCD34D;
  border-radius: 10px;
  padding: 12px 16px;
  ul { margin: 6px 0 0; padding-left: 18px; }
  li { margin: 2px 0; }
`;
const BelowMinPanel = styled.div`
  font-size: 12px;
  color: #92400E;
  background: #FFFBEB;
  border: 1px solid #FCD34D;
  border-radius: 8px;
  padding: 10px 12px;
  margin: 0 0 10px;
`;
const TopUpRow = styled.div` display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 6px; color: #0A2540; `;

/**
 * 판매자 카드 안 «기준 미달» 칸 — 지금 합계·기준·배송비·모자란 금액, 그리고 맞출 수 있으면 «이 줄 N개 더».
 * 판정은 서버가 저장한 delivery_fee_basis(rule=below_threshold)를 그대로 읽는다(utils/deliveryTopUp).
 */
const BelowMinBox: React.FC<{
  po: POStaging;
  onPick: (opt: TopUpOption) => void;
  onAddOther: () => void;
  itemLabel: (it: POItem) => string;
}> = ({ po, onPick, onAddOther, itemLabel }) => {
  const { t } = useTranslation('purchaseOrders');
  const gap = deliveryGapOf(po);
  if (!gap) return null;
  const cur = getCurrencySymbol(po.currency || 'MYR');
  const money = (n: number) => `${cur} ${n.toFixed(2)}`;
  const options = topUpOptions(po);
  return (
    <BelowMinPanel>
      <div style={{ fontWeight: 600 }}>
        {t('staging.belowMin.line', {
          subtotal: money(gap.subtotal), min: money(gap.freeAbove), fee: money(gap.fee),
          defaultValue: 'Below the free-delivery minimum: items {{subtotal}} of {{min}} — delivery fee {{fee}} is added.'
        })}
      </div>
      <div style={{ marginTop: 2 }}>
        {t('staging.belowMin.gap', { gap: money(gap.gap), defaultValue: 'Add {{gap}} more from this supplier for free delivery.' })}
      </div>
      {options.map(opt => (
        <TopUpRow key={opt.line.id}>
          <span>
            {t('staging.belowMin.option', {
              qty: lineQtyText(opt.line as POItem, opt.addQty),
              item: itemLabel(opt.line as POItem),
              extra: money(opt.extra),
              subtotal: money(opt.newSubtotal),
              defaultValue: '+{{qty}} {{item}} (+{{extra}}) → items {{subtotal}}, free delivery'
            })}
          </span>
          <ThemedButton variant="outline" size="small" onClick={() => onPick(opt)}>
            {t('staging.belowMin.addBtn', 'Add')}
          </ThemedButton>
        </TopUpRow>
      ))}
      <TopUpRow>
        <span style={{ color: '#4B5563' }}>
          {options.length > 0
            ? t('staging.belowMin.otherHint', 'Or add other items from this supplier on the order screen — they join this draft.')
            : t('staging.belowMin.noOption', 'Add other items from this supplier on the order screen — they join this draft.')}
        </span>
        <ThemedButton variant="outline" size="small" onClick={onAddOther}>
          {t('staging.belowMin.addOther', 'Order screen')}
        </ThemedButton>
      </TopUpRow>
    </BelowMinPanel>
  );
};

/**
 * 합계·전체제출 바 — 2026-08-31 Irene: "이 내용은 푸터에 하단에 붙어서 계속 하단 따라다녀야지."
 *
 * `position: sticky; bottom: 0` 만으로는 부족했다. 스티키는 **자기 컨테이닝 블록 안에서만** 움직이는데,
 * 이 바는 `Container` 의 마지막 자식이라 컨테이너 끝(= 콘텐츠 끝)이 곧 정착점이 된다.
 * 그래서 목록이 짧으면 화면 중간에 떠 있고, 스크롤을 끝까지 내리기 전에는 하단에 붙지 않았다.
 * → `Container` 를 flex column 으로 만들고 `Content` 에 flex:1 을 줘서, 목록이 짧든 길든
 *   바가 항상 뷰포트 하단에 오도록 한다(짧을 때는 밀려서 바닥, 길 때는 스티키로 고정).
 * z-index 는 카드 위에 뜨게. 아이폰 홈바 대비 safe-area 패딩.
 */
/**
 * 발주 대기 줄 수량 −/+ (2026-12-20 Irene «PO's에서 수량을 올리고 내릴 수도 … 발주금액 맞추려면»).
 * 한 번 누름 = 1(판매 단위) · 숫자 칸 직접 입력은 Enter/칸 벗어날 때 저장 · 0 으로 내리기는 × 삭제.
 * 저장은 PATCH /purchase-orders/:id/items/:itemId — 단가·배송비·총액은 서버가 다시 계산한다.
 */
const LineQtyStepper: React.FC<{
  value: number;
  busy: boolean;
  onCommit: (next: number) => Promise<boolean>;
}> = ({ value, busy, onCommit }) => {
  const { t } = useTranslation('purchaseOrders');
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commitText = () => {
    const n = Math.round((parseFloat(text) || 0) * 100) / 100;
    if (!(n > 0) || n === value) { setText(String(value)); return; }
    onCommit(n).then((ok) => { if (!ok) setText(String(value)); });
  };
  const minusTo = Math.round((value - 1) * 100) / 100;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flex: '0 0 auto' }}>
      <IconButton type="button" disabled={busy || !(minusTo > 0)} onClick={() => onCommit(minusTo)}
        title={t('staging.qtyDecrease', 'Decrease quantity') as string} aria-label={t('staging.qtyDecrease', 'Decrease quantity') as string}
        style={{ background: '#FFFFFF', border: '1px solid #C7CED6', color: '#0A2540', opacity: busy || !(minusTo > 0) ? 0.45 : 1 }}>−</IconButton>
      <input
        type="number" inputMode="decimal" min={0} step="any" value={text} disabled={busy}
        aria-label={t('staging.qtyLabel', 'Quantity') as string}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        style={{ width: 56, height: 32, boxSizing: 'border-box', textAlign: 'center', border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, color: '#0A2540' }}
      />
      <IconButton type="button" disabled={busy} onClick={() => onCommit(Math.round((value + 1) * 100) / 100)}
        title={t('staging.qtyIncrease', 'Increase quantity') as string} aria-label={t('staging.qtyIncrease', 'Increase quantity') as string}
        style={{ background: '#FFFFFF', border: '1px solid #C7CED6', color: '#0A2540', opacity: busy ? 0.45 : 1 }}>+</IconButton>
    </span>
  );
};

const SubmitBar = styled.div`
  position: sticky;
  bottom: 0;
  z-index: 5;
  background: white;
  border-top: 1px solid #C7CED6;
  padding: 16px 32px;
  padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  display: flex;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.08);

  @media (max-width: 768px) {
    padding: 12px 16px;
    padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  }
`;

/**
 * 품목명 표시방법 전환 (공급업체 상품명 ↔ 우리 재고명).
 * ⚠ 버튼은 **공용 `components/UI/Button`** 을 쓴다 — 페이지 안에서 버튼 스타일 컴포넌트를
 *   새로 만드는 것은 CLAUDE.md "🎨 디자인 단일 기준" 위반이고 design-guard 가 잡는다.
 *   여기서는 두 버튼을 한 덩어리로 묶는 래퍼(div)만 만든다.
 */
const NameModeToggle = styled.div`
  display: inline-flex;
  gap: 6px;
`;
const Empty = styled.div`
  text-align: center;
  padding: 80px 24px;
  color: #4B5563;
  font-size: 14px;
`;

const PdfActions = styled.div`
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
`;

// 발주서 문서 미리보기 — A4 비율. 서버가 주는 인쇄용 HTML 을 그대로 띄운다.
const PdfFrame = styled.iframe`
  width: 100%;
  height: 60vh;
  min-height: 420px;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  background: white;
`;

const PurchaseOrderStagingPage: React.FC = () => {
  const canWrite = useManagerAccess().canEdit('operations'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t, i18n } = useTranslation('purchaseOrders');
  const navigate = useNavigate();
  // 오너 = 고른 소유 매장 자격으로 초안을 다룬다 (2026-10-04 Fable owner-po-on-behalf ①). 매장을 안 골랐으면 작성 화면에서 먼저 고른다.
  const { user } = useAuth();
  const isOwner = isOwnerRole(user?.role);
  // 정기 발주 만들기 — 이 초안을 틀로(2026-10-22 recurring-po §8-1)
  const [repeatPoId, setRepeatPoId] = useState<number | null>(null);
  const ownerRid = isOwner ? getOwnerPoRestaurantId() : null;
  useEffect(() => {
    if (isOwner && !ownerRid) navigate('/pos/purchase-orders', { replace: true });
  }, [isOwner, ownerRid, navigate]);
  // 날짜 표시는 브라우저 로컬이 아니라 **매장 타임존** 기준(프로젝트 절대 규칙).
  const { operationSettings } = useStore();
  const storeTimeZone = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';
  const [pos, setPos] = useState<POStaging[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alertDlg, setAlertDlg] = useState<{ title: string; message: string } | null>(null);
  const [discardTarget, setDiscardTarget] = useState<POStaging | null>(null);
  /**
   * 🔴 2026-08-31 — "전체 제출" 확인창.
   * 이 버튼은 화면의 **모든 발주를 한 번에** 공급업체로 보낸다(되돌릴 수 없다).
   * 그런데 같은 날 합계바를 하단 고정으로 바꾸면서 버튼이 **항상 손가락 밑**에 오게 됐다
   * (Irene 요청 "푸터에 붙어서 따라다녀야지"). 편해진 만큼 오발 위험이 커졌으므로
   * 건수·금액을 보여주고 한 번 묻는다. 개별 Mark as Sent 는 한 건이라 묻지 않는다.
   */
  const [confirmSubmitAll, setConfirmSubmitAll] = useState(false);
  // 무료배송 기준 맞추기 — «이 줄 N개 더» 확인창 (2026-12-20)
  const [topUpAsk, setTopUpAsk] = useState<{ po: POStaging; opt: TopUpOption } | null>(null);
  const [topUpBusy, setTopUpBusy] = useState(false);
  // 발주 마감 (2026-10-27 Fable M-4 ③) — 실제로 보내는 곳. 시계는 페이지에 하나(1분)
  const nowMs = useMinuteNow();
  // 받을 발주 (P4-5) — 보낸 뒤 아직 안 받은 발주를 여기서 바로 수령·결제한다.
  //   그전에는 이 화면이 draft 만 조회해서, 받는 동작을 하려면 발주 목록으로 나가야 했다.
  const [payModal, setPayModal] = useState<{ po: POStaging; mode: ReceivePayMode } | null>(null);
  // 승인 매장의 «이미 결제함» 신고 확인 (2026-11-30 Fable 설계 po-approval-paid-flag §3-1) — Receive + pay 가 400 APPROVAL_REQUIRED 면 묻는다
  const [claimAsk, setClaimAsk] = useState<{ po: POStaging; method: string; reason: string; paidAt?: string } | null>(null);
  const [claimBusy, setClaimBusy] = useState(false);
  const sendClaim = async () => {
    if (!claimAsk || claimBusy) return;
    const { po, method, reason, paidAt } = claimAsk;
    setClaimBusy(true);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}/direct-purchase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ payment_method: method, send_for_approval: true, ...(paidAt ? { paid_at: paidAt } : {}), ...(reason ? { reason } : {}) }),
      });
      const j = await res.json().catch(() => null);
      setClaimAsk(null);
      if (!res.ok || !j?.success) {
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: j?.message || (t('pay.error.failed', 'Could not complete this action.') as string) });
        return;
      }
      fetchDrafts({ silent: true });
      setAlertDlg({ title: t(approverKey('staging.claim.title', po.entity_type), 'Owner approval needed') as string, message: t(approverKey('staging.claim.sent', po.entity_type), 'Sent to the Owner — marked as already paid.') as string });
    } catch {
      setClaimAsk(null);
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('pay.error.network', 'Network error. Please try again.') as string });
    } finally {
      setClaimBusy(false);
    }
  };
  const [discarding, setDiscarding] = useState(false);
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  // PDF 미리보기 — 열자마자 인쇄창이 뜨지 않고 문서를 먼저 보여준다(2026-07-12 Irene).
  const [pdfPreview, setPdfPreview] = useState<{ po: POStaging; html: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [nameMode, setNameMode] = useState<NameMode>(loadNameMode);

  const changeNameMode = (m: NameMode) => {
    setNameMode(m);
    try { localStorage.setItem(NAME_MODE_KEY, m); } catch { /* 사생활 모드 등 — 저장 실패해도 화면은 동작 */ }
  };

  /**
   * 한 줄에 보일 품목명.
   * `seller` 모드라도 공급업체 판매품목 매핑이 없는 라인(외부 판매자·옛 발주)은 내부명으로 폴백한다 —
   * 빈칸이 되면 무엇을 주문했는지조차 안 보인다.
   */
  const itemLabel = (it: POItem): string => {
    const internal = it.product_name || it.ingredient_name || `Item #${it.ingredient_id}`;
    if (nameMode === 'internal') return internal;
    return it.seller_product_name || internal;
  };


  /**
   * 목록 새로고침.
   *
   * 🔴 2026-08-31 Irene: "내가 마크센트를 하나의 공급업체만 눌렀는데 모든 POs가 다 없어졌어 …
   *   다같이 사라지지 않게 해."
   *   실측: 서버 데이터는 **한 건만** submitted 였다(나머지는 draft 유지). 즉 처리 로직은 정상이고,
   *   문제는 이 함수였다 — 조회가 실패하면 `setPos([])` 로 **화면을 통째로 비웠다.**
   *   그래서 "한 건 눌렀는데 전부 사라짐"으로 보였다. 앞의 consolidate-drafts 왕복이 하나 더 있어
   *   그 사이 실패/지연 확률도 높았다.
   *   → **실패하면 이전 목록을 그대로 둔다.** 화면을 비우는 건 "서버가 정상 응답했는데 0건"일 때만.
   *     화면에서 사라지는 것은 사용자에게 "지워졌다"로 읽히므로, 확신 없는 비움은 하지 않는다.
   */
  const fetchDrafts = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const token = getAuthToken();
      // 2026-06-22 (Irene "같은 공급업체는 합쳐라"): 열 때마다 같은 공급업체 draft 를 한 PO 로 통합한 뒤 조회.
      try { await fetch(withOwnerPoScope('/api/purchase-orders/consolidate-drafts', user?.role), { method: 'POST', headers: { Authorization: `Bearer ${token}` } }); } catch { /* non-fatal */ }
      const res = await fetch(withOwnerPoScope('/api/purchase-orders?status=draft', user?.role), {
        headers: { Authorization: `Bearer ${token}` }
      });
      const j = await res.json();
      if (res.ok && j.success && Array.isArray(j.data)) {
        setPos(j.data);            // 서버가 확실히 답했을 때만 목록을 교체한다
      } else {
        // 조회 실패 — 목록은 건드리지 않는다(이전 상태 유지). 사라진 것처럼 보이지 않게.
        setError(t('staging.refreshFailed', 'Could not refresh the list. Showing the last loaded state.') as string);
      }
    } catch {
      setError(t('staging.refreshFailed', 'Could not refresh the list. Showing the last loaded state.') as string);
    }
    finally { if (!opts?.silent) setLoading(false); }
  }, [t, user?.role]);

  useEffect(() => { fetchDrafts(); }, [fetchDrafts]);

  /** 판매자 현재가로 줄 단가를 다시 맞춘다 (초안만 — 서버가 상태를 검사한다) */
  const refreshPrices = async (po: POStaging) => {
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${po.id}/refresh-prices`, user?.role), {
        method: 'POST', headers: { Authorization: `Bearer ${token}` },
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.success) {
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: j?.message || (t('staging.refreshPricesFailed', '가격을 갱신하지 못했습니다') as string) });
        return;
      }
      const changed = Array.isArray(j.changed) ? j.changed : [];
      setAlertDlg({
        title: t('staging.refreshPrices', '현재가로 갱신') as string,
        message: changed.length === 0
          ? (t('staging.refreshPricesNone', '이미 현재가입니다 — 바뀐 줄이 없습니다.') as string)
          : (t('staging.refreshPricesDone', '{{count}}줄이 바뀌었습니다: {{lines}}', {
              count: changed.length,
              lines: changed.slice(0, 5).map((c: any) => `${c.name} ${Number(c.from).toFixed(2)} → ${Number(c.to).toFixed(2)}`).join(', '),
            }) as string),
      });
      fetchDrafts({ silent: true });
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.refreshPricesFailed', '가격을 갱신하지 못했습니다') as string });
    }
  };

  // draft PO 폐기 — staging 에 쌓인 발송 전 draft 를 개별 제거(완전 삭제). 카트와 달리 staging 은
  // 누적 검토 영역이라 빼는 수단이 필요. DELETE /purchase-orders/:id (draft 전용, 서버 가드).
  const doDiscard = async () => {
    if (!discardTarget) return;
    setDiscarding(true);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${discardTarget.id}`, user?.role), {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` }
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) {
        setPos(prev => prev.filter(p => p.id !== discardTarget.id));
        setDiscardTarget(null);
      } else {
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: j?.code === 'PO_HAS_HISTORY'
          ? t('staging.discardHasHistory', 'This order has payment or receiving records, so it cannot be deleted. Open its details and cancel it instead.') as string
          : j?.message || (t('staging.discardFailed', 'Failed to discard PO') as string) });
      }
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.discardFailed', 'Failed to discard PO') as string });
    } finally { setDiscarding(false); }
  };

  const externalPOs = useMemo(() => pos.filter(p => p.seller && !p.seller.is_system_registered), [pos]);
  const systemPOs = useMemo(() => pos.filter(p => !p.seller || p.seller.is_system_registered), [pos]);
  const grandTotal = useMemo(() => pos.reduce((s, p) => s + (parseFloat(p.total_amount) || 0), 0), [pos]);
  // 기준 미달로 배송비가 붙는 판매자 — 화면 맨 위 요약·합계 바·«Submit All» 확인창에 같은 목록을 쓴다
  const belowMinSellers = useMemo(() => pos
    .map(p => ({ po: p, gap: deliveryGapOf(p) }))
    .filter((x): x is { po: POStaging; gap: NonNullable<ReturnType<typeof deliveryGapOf>> } => !!x.gap), [pos]);
  const belowMinFeeTotal = useMemo(() => Math.round(belowMinSellers.reduce((s, x) => s + x.gap.fee, 0) * 100) / 100, [belowMinSellers]);
  const deliveryFeeTotal = useMemo(() => Math.round(pos.reduce((s, p) => s + (Number(p.delivery_fee) || 0), 0) * 100) / 100, [pos]);

  // 발주서 미리보기 — 서버 HTML 을 그대로 쓰되 auto-print 스크립트는 제거한다.
  // (예전엔 새 탭을 열자마자 브라우저 인쇄창이 떴다. 문서를 먼저 보고 다운로드/인쇄를 고르게 한다.)
  const openPdfPreview = async (po: POStaging) => {
    setPdfBusy(true);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${po.id}/pdf`, user?.role), { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfFailed', 'Failed to load the purchase order document') as string });
        return;
      }
      const html = (await res.text()).replace(/<script[\s\S]*?window\.print[\s\S]*?<\/script>/gi, '');
      setPdfPreview({ po, html });
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfFailed', 'Failed to load the purchase order document') as string });
    } finally {
      setPdfBusy(false);
    }
  };

  // 실제 PDF 파일로 저장 (인쇄창의 'PDF로 저장'이 아니라 파일 다운로드) — 상세 페이지와 동일 유틸
  const downloadPdfFile = async () => {
    const frame = pdfFrameRef.current;
    if (!frame || !pdfPreview) return;
    setPdfBusy(true);
    try {
      await renderIframeToPdf(frame, `${pdfPreview.po.po_number || `PO-${pdfPreview.po.id}`}.pdf`);
    } catch (e) {
      console.error('download PO pdf failed:', e);
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.pdfDownloadFailed', 'Failed to download PDF') as string });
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

  // 공유 메시지 빌더는 utils/poShare 단일 소스 — 발주 상세도 같은 함수를 쓴다(문구 갈라짐 방지)
  const shareViaWhatsApp = (po: POStaging) => sharePoViaWhatsApp(po as any, formatQuantity);
  // 카톡·다른 앱 — 휴대폰은 공유하기 창, PC 는 복사 후 안내 (utils/appShare)
  const shareViaApps = async (po: POStaging) => {
    const r = await shareTextViaApps(poShareText(po as any, formatQuantity), po.po_number || undefined);
    if (r === 'copied') setAlertDlg({ title: t('share.copiedTitle', 'Copied') as string, message: t('share.copied', 'The message is copied. Open KakaoTalk (or another chat app), pick the chat and paste it.') as string });
    else if (r === 'failed') setAlertDlg({ title: t('share.apps', 'KakaoTalk / other apps') as string, message: t('share.failed', 'Could not share or copy on this device. Please use PDF or Email.') as string });
  };

  const shareViaEmail = (po: POStaging) => {
    const sent = sharePoViaEmail(po as any, formatQuantity);
    if (!sent) {
      setAlertDlg({
        title: t('staging.noEmailTitle', 'No Email') as string,
        message: t('staging.noEmail', 'No email address is registered for this seller.') as string
      });
    }
  };

  // 보내는 주소 한 곳 — 시스템 PO: /submit (자동 알림) · 외부 PO: /mark-sent-external (수동 보냄 표시). 선금도 같은 주소로 나간다.
  const isExternalPo = (po: POStaging) => !!(po.seller && !po.seller.is_system_registered);
  const sendUrl = (po: POStaging) =>
    withOwnerPoScope(`/api/purchase-orders/${po.id}/${isExternalPo(po) ? 'mark-sent-external' : 'submit'}`, user?.role);

  const submitAll = async () => {
    if (pos.length === 0) return;
    setConfirmSubmitAll(false);
    setSubmitting(true);
    setError(null);
    try {
      const token = getAuthToken();
      const tasks = pos.map(po => {
        return fetch(sendUrl(po), { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
          .then(r => r.ok ? null : `PO #${po.id} failed (${r.status})`);
      });
      const results = await Promise.all(tasks);
      const errors = results.filter(Boolean) as string[];
      if (errors.length) setError(errors.join(' / '));
      navigate('/pos/purchase-orders/history');
    } catch (e: any) {
      setError(e?.message || (t('common:error.network', 'Network error') as string));
    } finally {
      setSubmitting(false);
    }
  };

  // 업체별 개별 제출 (2026-07-12 Irene): PO 는 업체별로 따로 발행·인보이스도 따로다.
  // 따라서 카드마다 자기 발주만 완료할 수 있어야 한다. 엔드포인트는 submitAll 과 동일
  // (시스템 = /submit 자동발송, 외부 = /mark-sent-external 수동발송 표시).
  const submitOne = async (po: POStaging) => {
    setSubmittingId(po.id);
    setError(null);
    try {
      const token = getAuthToken();
      const res = await fetch(sendUrl(po), { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        // 최소주문 미달(옛 초안·담은 뒤 판매자가 최소주문을 올린 경우) — 이 화면에선 수량을 못 고치므로
        //   줄을 지우고 다시 담으라고 안내한다(Fable 설계 §4-A ⑥ · 대기 화면 수량 편집은 만들지 않는다).
        const msg = j?.code === 'BELOW_MIN_ORDER'
          ? `${minOrderViolationText(j?.data?.violations, t)}. ${t('staging.belowMinRetry', 'Remove this line and add it again from the order screen.')}`
          : j?.code === 'SELLER_PRODUCT_INACTIVE'
            ? inactiveSellerProductText(j?.data?.lines, t)
            : j?.code === 'BRAND_STOCK_SHORT'   // 브랜드가 «보내기 막기» 를 켬 — 남은 양 이하로 줄여 다시(phase2 §4-3)
              ? `${brandStockShortText(j?.data?.lines, t)} ${t('staging.belowMinRetry', 'Remove this line and add it again from the order screen.')}`
              : (j?.message || (t('staging.submitFailed', 'Failed to submit this purchase order') as string));
        setAlertDlg({
          title: t('common:error.title', 'Error') as string,
          message: msg
        });
        return;
      }
      // 제출된 카드만 사라진다. 남은 draft 가 없으면 발주 내역으로 이동.
      //
      // 🔴 2026-08-31 Irene: "Mark as Sent는 혼자 서브밋 되는 거잖아 … 다같이 사라지지 않게 해."
      //   전에는 성공 즉시 fetchDrafts() 로 **목록 전체를 다시 그렸다**. 그 새로고침이 실패하면
      //   화면이 통째로 비어 "하나 눌렀는데 전부 사라졌다"가 됐다(서버 데이터는 멀쩡했다).
      //   → 보낸 카드만 **로컬에서 먼저 제거**해 나머지는 흔들리지 않게 하고,
      //     새로고침은 조용히(silent) 뒤따르게 한다. 실패해도 위 fetchDrafts 가 목록을 비우지 않는다.
      const remaining = pos.filter(p => p.id !== po.id);
      setPos(remaining);
      // 2026-09-18: 보낸 발주는 이 화면에서 **사라지고 발주 이력으로 간다**(「To receive」 블록 제거).
      //   2026-09-14 에 넣었던 «위에 리시브 뜨게» 는 그 블록이 있을 때의 처리였다.
      if (remaining.length === 0) { navigate('/pos/purchase-orders/history'); return; }
      fetchDrafts({ silent: true });
    } catch (e: any) {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: e?.message || (t('common:error.network', 'Network error') as string) });
    } finally {
      setSubmittingId(null);
    }
  };

  // 무료배송 기준 맞추기 — 기존 담기 경로(bulk · 같은 판매자 초안·같은 줄이면 수량 합침 · 배송비 서버 재계산)를 그대로 쓴다.
  //   이 화면이 금액을 정하지 않는다: 담은 뒤 목록을 다시 받아 서버가 저장한 배송비를 보여 준다.
  const applyTopUp = async () => {
    if (!topUpAsk || topUpBusy) return;
    const { po, opt } = topUpAsk;
    setTopUpBusy(true);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope('/api/purchase-orders/bulk', user?.role), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          groups: [{ seller_type: po.seller_type, seller_entity_id: po.seller_entity_id, items: [topUpPayload(opt.line, opt.addQty)] }],
          auto_submit: false
        })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        const msg = j?.code === 'BELOW_MIN_ORDER'
          ? minOrderViolationText(j?.data?.violations, t)
          : j?.code === 'SELLER_PRODUCT_INACTIVE'
            ? inactiveSellerProductText(j?.data?.lines, t)
            : j?.code === 'BRAND_STOCK_SHORT'
              ? brandStockShortText(j?.data?.lines, t)
              : (j?.message || (t('staging.topUp.failed', 'Could not add the item.') as string));
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: msg });
        return;
      }
      setTopUpAsk(null);
      fetchDrafts({ silent: true });
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.topUp.failed', 'Could not add the item.') as string });
    } finally {
      setTopUpBusy(false);
    }
  };

  // 줄 수량 바꾸기 (draft) — 서버가 단가 그대로 줄금액·배송비·총액을 다시 계산한다. 같은 줄 중복 저장 막음.
  const [qtySavingId, setQtySavingId] = useState<number | null>(null);
  const changeQty = async (poId: number, itemId: number, qty: number): Promise<boolean> => {
    if (qtySavingId != null) return false;
    setQtySavingId(itemId);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${poId}/items/${itemId}`, user?.role), {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity_ordered: qty })
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) { await fetchDrafts({ silent: true }); return true; }
      else {
        const msg = j?.code === 'BELOW_MIN_ORDER'
          ? minOrderViolationText(j?.data?.violations, t)
          : (j?.message || (t('staging.qtyUpdateFailed', 'Could not change the quantity.') as string));
        setAlertDlg({ title: t('common:error.title', 'Error') as string, message: msg });
        fetchDrafts({ silent: true });
        return false;
      }
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.qtyUpdateFailed', 'Could not change the quantity.') as string });
      return false;
    } finally {
      setQtySavingId(null);
    }
  };

  // 아이템별 삭제 (draft). 마지막 품목이면 서버가 PO 도 함께 삭제 → 목록 갱신.
  const removeItem = async (poId: number, itemId: number) => {
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${poId}/items/${itemId}`, user?.role), { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) { fetchDrafts(); }
      else setAlertDlg({ title: t('common:error.title', 'Error') as string, message: j?.message || (t('staging.removeItemFailed', 'Failed to remove item') as string) });
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: t('staging.removeItemFailed', 'Failed to remove item') as string });
    }
  };

  // 셀프픽업 바꾸기 — 초안만(서버가 제출 뒤 변경을 400 으로 막는다). 바꾼 뒤 목록·합계를 새로 받는다.
  const [pickupSavingId, setPickupSavingId] = useState<number | null>(null);
  const setPickup = async (po: POStaging, pickup: boolean) => {
    setPickupSavingId(po.id);
    try {
      const token = getAuthToken();
      const res = await fetch(withOwnerPoScope(`/api/purchase-orders/${po.id}`, user?.role), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ delivery_method: pickup ? 'pickup' : 'delivery' })
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success) fetchDrafts({ silent: true });
      else setAlertDlg({ title: t('common:error.title', 'Error') as string, message: j?.message || 'Failed to update' });
    } catch {
      setAlertDlg({ title: t('common:error.title', 'Error') as string, message: 'Network error' });
    } finally {
      setPickupSavingId(null);
    }
  };

  // 오늘 마감이 이미 지나 다음 배송분으로 넘어가는 판매자 — «Submit All» 확인 창에 덧붙인다
  const lateCutoffWarning = (() => {
    const tt = t as unknown as (k: string, d: string, o?: Record<string, unknown>) => string;
    const locale = intlLocale(i18n.language);
    const today = dateInTz(nowMs, storeTimeZone);
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const po of pos) {
      const st = cutoffState(po.seller?.order_windows, nowMs, storeTimeZone);
      const k = `${po.seller_type}:${po.seller_entity_id}`;
      if (!st || !st.missedToday || !st.missedAt || seen.has(k)) continue;
      if (dateInTz(Date.parse(st.window.cutoff_at), storeTimeZone) === today) continue;
      seen.add(k);
      lines.push(tt('orderCutoff.lateConfirmLine', "{{seller}}: today's cutoff ({{time}}) has passed — this goes to the next delivery ({{date}}).", {
        seller: po.seller?.name || '—', time: cutoffClock(st.missedAt, storeTimeZone, locale),
        date: deliveryText(st.window, locale, tt) || cutoffWhen(st.window, nowMs, storeTimeZone, locale, tt)
      }));
    }
    return lines.length ? ` ${tt('orderCutoff.lateConfirmTitle', 'Some cutoffs have passed:')} ${lines.join(' ')}` : '';
  })();

  // 오너 승인이 필요한 발주면 **승인 전에 공급업체로 보내면 안 된다** — 서버 판정(approval_preview)을 발주마다 그대로 쓴다.
  //   (예전엔 «오너 있음 ∧ 설정 ON» 을 화면이 추측해 전부 잠갔다 — 승인 예외 규칙이 생기면 틀린다 · §G-7-4 ④)
  const renderPO = (po: POStaging, isExternal: boolean) => {
    const needsOwnerApproval = !!po.approval_preview?.required;
    // 보내기 단추 두 개는 같은 동작이고 뒤의 것만 «결제했음» 을 얹는다 — 이름도 한 쌍으로 둔다 (2026-12-28 Irene «이름이 안헷갈리게»)
    const sendLabel = needsOwnerApproval
      ? t('staging.submitForApproval', 'Submit for approval')
      : isExternal ? t('staging.markSent', 'Mark as Sent') : t('staging.submitOne', 'Submit');
    const sendPaidLabel = needsOwnerApproval
      ? t('staging.submitForApprovalPaid', 'Submit for approval + Paid')
      : isExternal ? t('staging.markSentPaid', 'Mark as Sent + Paid') : t('staging.submitOnePaid', 'Submit + Paid');
    return (
    <POCard key={po.id} $external={isExternal}>
      {po.rejected_at && (
        <div data-testid="po-rejected-banner" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '10px 14px', marginBottom: 12, color: '#991B1B', fontSize: 14, overflowWrap: 'anywhere' }}>
          <strong>{t(approverKey('detail.rejectedByOwner', po.entity_type), 'Rejected by Owner')}:</strong> {po.rejected_reason || '—'}
          <div style={{ fontSize: 12, marginTop: 2 }}>{formatDateTime(po.rejected_at, storeTimeZone)}</div>
        </div>
      )}
      <POHead>
        <POSellerBox>
          <POSellerName>
            {po.seller?.name || '—'}
            <POBadge $external={isExternal}>
              {isExternal ? t('staging.externalBadge', 'External — manual send') : t('staging.systemBadge', 'Auto-send on submit')}
            </POBadge>
          </POSellerName>
          <POMeta>
            {po.po_number || `#${po.id}`}
            {po.created_at ? ` · ${t('staging.addedAt', 'Added')}: ${formatDateTime(po.created_at, storeTimeZone)}` : ''}
            {po.expected_delivery_date ? ` · ${t('staging.expected', 'Expected')}: ${po.expected_delivery_date}` : ''}
          </POMeta>
          {po.seller?.order_windows && (
            <div style={{ marginTop: 4 }}>
              <OrderCutoffBadge windows={po.seller.order_windows} nowMs={nowMs} storeTimeZone={storeTimeZone} />
            </div>
          )}
        </POSellerBox>
        <POAmount>{getCurrencySymbol(po.currency || 'MYR')} {parseFloat(po.total_amount || '0').toFixed(2)}</POAmount>
      </POHead>

      {(po.items || []).length > 0 && (
        <ItemsBlock>
          {(() => { const marks = stockMarksOf(po); return (po.items || []).map(it => { const mk = marks.get(stockKey(it)); return (
            <div key={it.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span>
                · <strong>{itemLabel(it)}</strong>
                {mk && (
                  <span
                    title={t('staging.fromStockHint', { defaultValue: 'Added from Stock by {{name}} · {{when}} · {{qty}} {{unit}}', name: mk.by || '—', when: mk.at ? formatDateTime(mk.at, storeTimeZone) : '—', qty: mk.qty, unit: mk.unit || '' }) as string}
                    style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, padding: '1px 8px', borderRadius: 999, background: '#F1F4F8', color: '#4B5563', border: '1px solid #C7CED6', whiteSpace: 'nowrap' }}
                  >
                    {t('staging.fromStock', 'From Stock')}
                  </span>
                )}
                {/* 공급업체 실제 품목코드만 — 우리 자동채번(SP-…)은 받는 쪽이 모르는 번호라 숨긴다.
                    판정은 단일 소스 utils/poShare.isRealSupplierSku (왓츠앱·메일과 같은 규칙). */}
                {isRealSupplierSku(it.seller_product_sku) && (
                  <span style={{ color: '#6B7280' }}> [{it.seller_product_sku}]</span>
                )}
                <OrderOnlineLink url={it.seller_product_order_url} compact />
                {/* 2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게 나오면 되지. 1kg/pack 이 표기는 아이템/상품 정보에」 — «10 kg × 2 carton» */}
                {' '}· {lineQtyText(it, it.quantity_ordered)} @ {parseFloat(it.unit_price).toFixed(2)}
                {' '}= {(it.line_total != null ? Number(it.line_total) : Number(it.quantity_ordered) * Number(it.unit_price)).toFixed(2)}
              </span>
              {canWrite && (<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '0 0 auto' }}>
                <LineQtyStepper value={Number(it.quantity_ordered) || 0} busy={qtySavingId === it.id}
                  onCommit={(n) => changeQty(po.id, it.id, n)} />
                <button type="button" onClick={() => removeItem(po.id, it.id)} title={t('staging.removeItem', 'Remove item') as string}
                  style={{ border: 'none', background: 'transparent', color: '#9CA3AF', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 4px' }}>×</button>
              </span>)}
            </div>
          ); }); })()}
        </ItemsBlock>
      )}

      {po.seller_type !== 'system_admin' && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 12, color: '#4B5563', margin: '4px 0 8px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#0A2540', cursor: pickupSavingId === po.id ? 'wait' : 'pointer' }}>
            <input
              type="checkbox"
              checked={po.delivery_method === 'pickup'}
              disabled={!canWrite || (pickupSavingId === po.id)}
              onChange={(e) => setPickup(po, e.target.checked)}
              style={{ width: 16, height: 16, accentColor: '#635BFF' }}
            />
            {t('staging.selfPickup', 'Self-pickup (no delivery fee)')}
          </label>
          <span>
            {po.delivery_method === 'pickup'
              ? t('staging.pickupNoFee', 'Self-pickup · no delivery fee')
              : (!po.delivery_fee_basis || po.delivery_fee_basis.rule === 'unset')
              ? `${t('newPo.deliveryFee', 'Delivery fee')} · ${t('newPo.deliveryUnset', 'Not set by seller')}`
              : po.delivery_fee_basis.rule === 'free_threshold_met'
              ? t('staging.freeMinMet', { defaultValue: 'Free delivery — minimum {{min}} reached', min: `${getCurrencySymbol(po.currency || 'MYR')} ${Number(po.delivery_fee_basis.free_above || 0).toFixed(2)}` })
              : t('staging.deliveryFee', { defaultValue: 'Delivery fee {{fee}}', fee: `${getCurrencySymbol(po.currency || 'MYR')} ${Number(po.delivery_fee || 0).toFixed(2)}` })}
          </span>
        </div>
      )}

      {po.seller_type !== 'system_admin' && (canWrite && <BelowMinBox po={po} onPick={(opt) => setTopUpAsk({ po, opt })} onAddOther={() => navigate('/pos/purchase-orders')} itemLabel={itemLabel} />)}

      <ApprovalPreviewLine po={po} itemLabel={itemLabel} />

      {isExternal ? (
        <>
          <InfoLine>
            {needsOwnerApproval
              ? t(approverKey('staging.externalHintApproval', po.entity_type), 'This purchase order needs Owner approval before it can be sent to the supplier. Sharing is enabled once approved.')
              : t('staging.externalHint', 'Send this PO to the supplier via PDF / WhatsApp / email. The system will not auto-send.')}
          </InfoLine>
          <Actions>
            {/* 판매자가 가격을 고쳐도 담아 둔 초안은 **담을 때 가격**을 그대로 들고 있다.
                보내기 전에 현재가로 맞출 수 있게 한다 (2026-09-20 Irene). 보낸 발주는 서버가 거부한다. */}
            {canWrite && (<ThemedButton variant="outline" size="small" onClick={() => refreshPrices(po)}
              title={t('staging.refreshPricesHint', '판매자의 현재 가격으로 줄 단가를 다시 맞춥니다 (보내기 전 초안만)') as string}>
              {t('staging.refreshPrices', '현재가로 갱신')}
            </ThemedButton>)}
            <ThemedButton variant="outline" size="small" onClick={() => openPdfPreview(po)}>
              {t('staging.downloadPdf', 'PDF')}
            </ThemedButton>
            {/* 승인 필요 매장에서는 승인 전 발송을 화면이 권하지 않는다 — 승인 후 상세 페이지에서 발송한다 */}
            {canWrite && (<ThemedButton
              variant="outline"
              size="small"
              onClick={() => shareViaWhatsApp(po)}
              disabled={needsOwnerApproval}
              title={needsOwnerApproval ? (t(approverKey('staging.sendAfterApproval', po.entity_type), 'Available after Owner approval') as string) : undefined}
            >
              {t('staging.whatsapp', 'WhatsApp')}
            </ThemedButton>)}
            {canWrite && (<ThemedButton
              variant="outline"
              size="small"
              onClick={() => shareViaApps(po)}
              disabled={needsOwnerApproval}
              title={needsOwnerApproval ? (t(approverKey('staging.sendAfterApproval', po.entity_type), 'Available after Owner approval') as string) : undefined}
            >
              {t('share.apps', 'KakaoTalk / other apps')}
            </ThemedButton>)}
            {canWrite && (<ThemedButton
              variant="outline"
              size="small"
              onClick={() => shareViaEmail(po)}
              disabled={needsOwnerApproval}
              title={needsOwnerApproval ? (t(approverKey('staging.sendAfterApproval', po.entity_type), 'Available after Owner approval') as string) : undefined}
            >
              {t('staging.email', 'Email')}
            </ThemedButton>)}
            {canWrite && (<Button variant="primary" size="small" onClick={() => submitOne(po)} disabled={submittingId === po.id}>
              {submittingId === po.id
                ? t('staging.submitting', 'Submitting…')
                : sendLabel}
            </Button>)}
            {/* 보내기 + 결제함 — 창에서 «물건도 받았음(직접 사 옴)» / «아직 안 받음(선금)» 을 고른다 (2026-12-26 Irene). 오너는 선금만(받음은 매장 몫) */}
            {canWrite && (<Button variant="success" size="small" onClick={() => setPayModal({ po, mode: 'direct_purchase' })}>
              {sendPaidLabel}
            </Button>)}
            {po.seller_type === 'supplier' && (
              canWrite && <ThemedButton variant="outline" size="small" onClick={() => setRepeatPoId(po.id)}>
                ↻ {t('recurring.repeat')}
              </ThemedButton>
            )}
            {canWrite && (<Button variant="danger-outline" size="small" onClick={() => setDiscardTarget(po)}>
              {t('staging.discard', 'Discard')}
            </Button>)}
          </Actions>
        </>
      ) : (
        <>
          <InfoLine>
            {t('staging.systemHint', 'This PO will be auto-sent to the supplier upon final submit.')}
          </InfoLine>
          <Actions>
            {canWrite && (<ThemedButton variant="outline" size="small" onClick={() => refreshPrices(po)}
              title={t('staging.refreshPricesHint', '판매자의 현재 가격으로 줄 단가를 다시 맞춥니다 (보내기 전 초안만)') as string}>
              {t('staging.refreshPrices', '현재가로 갱신')}
            </ThemedButton>)}
            {canWrite && (<Button variant="primary" size="small" onClick={() => submitOne(po)} disabled={submittingId === po.id}>
              {submittingId === po.id
                ? t('staging.submitting', 'Submitting…')
                : sendLabel}
            </Button>)}
            {/* 보내기 + 결제함 — 창에서 «물건도 받았음(직접 사 옴)» / «아직 안 받음(선금)» 을 고른다 (2026-12-26 Irene). 오너는 선금만(받음은 매장 몫) */}
            {canWrite && (<Button variant="success" size="small" onClick={() => setPayModal({ po, mode: 'direct_purchase' })}>
              {sendPaidLabel}
            </Button>)}
            {po.seller_type === 'supplier' && (
              canWrite && <ThemedButton variant="outline" size="small" onClick={() => setRepeatPoId(po.id)}>
                ↻ {t('recurring.repeat')}
              </ThemedButton>
            )}
            {canWrite && (<Button variant="danger-outline" size="small" onClick={() => setDiscardTarget(po)}>
              {t('staging.discard', 'Discard')}
            </Button>)}
          </Actions>
        </>
      )}
    </POCard>
    );
  };

  return (
    // flex column + Content flex:1 — 목록이 짧아도 SubmitBar 가 하단에 붙어 있게 (위 SubmitBar 주석 참조)
    <Container style={{ display: 'flex', flexDirection: 'column' }}>
      <RecurringOrderModal
        isOpen={repeatPoId != null}
        sourcePoId={repeatPoId}
        role={user?.role}
        onClose={() => setRepeatPoId(null)}
        onSaved={() => { setRepeatPoId(null); navigate('/pos/purchase-orders/recurring'); }}
      />
      {/* 단추가 많아 두 줄로 접히면 80px 고정 머리에서 위가 잘렸다(1360px · 2026-12-29) */}
      <Header style={{ height: 'auto', maxHeight: 'none' }}>
        <div>
          <Title>{t('staging.title', 'Pending Purchase Orders')}</Title>
        </div>
        <HeaderRight>
          {/* 표시방법 2가지 — 공급업체 상품명 / 우리 재고명 (2026-08-31 Irene) */}
          <NameModeToggle role="group" aria-label={t('staging.nameMode.label', 'Item name display') as string}>
            <Button
              type="button"
              size="small"
              variant={nameMode === 'seller' ? 'primary' : 'secondary'}
              onClick={() => changeNameMode('seller')}
            >
              {t('staging.nameMode.seller', 'Supplier product name')}
            </Button>
            <Button
              type="button"
              size="small"
              variant={nameMode === 'internal' ? 'primary' : 'secondary'}
              onClick={() => changeNameMode('internal')}
            >
              {t('staging.nameMode.internal', 'Our stock name')}
            </Button>
          </NameModeToggle>
          <ThemedButton variant="outline" size="small" onClick={() => navigate('/pos/purchase-orders/recurring')}>
            ↻ {t('recurring.link')}
          </ThemedButton>
          <ThemedButton variant="ghost" onClick={() => navigate('/pos/purchase-orders')}>
            {t('staging.back', '← Back to Cart')}
          </ThemedButton>
        </HeaderRight>
      </Header>

      <Content style={{ flex: 1, paddingBottom: 120 }}>
        {/* 「To receive」 블록은 2026-09-18 제거했다 (Irene 「이게 왜 여기 남아? … 그냥 오더히스토리에
            들어가면 되는 건데」 · Fable 판정).
            이 화면은 **아직 안 보낸 것(초안)만** 다룬다. 보낸 뒤의 수령·결제·되돌리기는
            발주 이력(`/pos/purchase-orders/history`) 행과 상세 화면에 이미 전부 있다(2026-09-10 B1).
            알림 성격의 목록을 여기 다시 두면 같은 혼동을 자리만 옮기는 것이라 대체물도 두지 않는다. */}

        {loading && pos.length === 0 ? (
          <Empty>{t('common:loading', 'Loading…')}</Empty>
        ) : pos.length === 0 ? (
          <Empty>
            <strong>{t('staging.empty.title', 'No pending POs')}</strong>
            <div style={{ marginTop: 8, fontSize: 12 }}>
              {t('staging.empty.desc', 'Submit a cart on the Purchase Order page to create draft POs.')}
            </div>
          </Empty>
        ) : (
          <POList>
            {belowMinSellers.length > 0 && (
              <BelowMinSummary role="status">
                <strong>
                  {t('staging.belowMinSummary.title', {
                    count: belowMinSellers.length,
                    fee: `${getCurrencySymbol(belowMinSellers[0].po.currency || 'MYR')} ${belowMinFeeTotal.toFixed(2)}`,
                    defaultValue: '{{count}} supplier(s) below the free-delivery minimum — delivery fees {{fee}}'
                  })}
                </strong>
                <ul>
                  {belowMinSellers.map(({ po, gap }) => {
                    const cur = getCurrencySymbol(po.currency || 'MYR');
                    return (
                      <li key={po.id}>
                        {t('staging.belowMinSummary.line', {
                          seller: po.seller?.name || '—',
                          fee: `${cur} ${gap.fee.toFixed(2)}`,
                          gap: `${cur} ${gap.gap.toFixed(2)}`,
                          defaultValue: '{{seller}}: delivery fee {{fee}} · add {{gap}} more for free delivery'
                        })}
                      </li>
                    );
                  })}
                </ul>
              </BelowMinSummary>
            )}
            {externalPOs.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#9D174D', textTransform: 'uppercase', letterSpacing: 0.5, padding: '0 4px' }}>
                  {t('staging.externalSection', 'External Suppliers — Manual Send')} ({externalPOs.length})
                </div>
                {externalPOs.map(p => renderPO(p, true))}
              </>
            )}
            {systemPOs.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#635BFF', textTransform: 'uppercase', letterSpacing: 0.5, padding: '0 4px', marginTop: externalPOs.length > 0 ? 16 : 0 }}>
                  {t('staging.systemSection', 'System Suppliers — Auto Send')} ({systemPOs.length})
                </div>
                {systemPOs.map(p => renderPO(p, false))}
              </>
            )}
          </POList>
        )}
      </Content>

      {pos.length > 0 && (
        <SubmitBar data-bottom-bar>
          <div>
            <div style={{ fontSize: 12, color: '#4B5563' }}>
              {t('staging.summary', { count: pos.length, defaultValue: '{{count}} POs' })}
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#0A2540', marginTop: 2 }}>
              RM {grandTotal.toFixed(2)}
            </div>
            {deliveryFeeTotal > 0 && (
              <div style={{ fontSize: 12, color: belowMinSellers.length > 0 ? '#92400E' : '#4B5563', marginTop: 2 }}>
                {t('staging.inclDelivery', { defaultValue: 'incl. delivery fees RM {{fee}}', fee: deliveryFeeTotal.toFixed(2) })}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {error && <div style={{ fontSize: 12, color: '#991B1B' }}>{error}</div>}
            {canWrite && (<ThemedButton variant="primary" onClick={() => setConfirmSubmitAll(true)} disabled={submitting}>
              {submitting
                ? t('staging.submitting', 'Submitting…')
                : t('staging.submitAll', 'Submit All')}
            </ThemedButton>)}
          </div>
        </SubmitBar>
      )}
      {/* 수령·결제 확인창 (P4-5) — 되돌리기 어려운 3효과를 먼저 적어 보여 준다 */}
      <ReceivePayModal
        open={!!payModal}
        mode={payModal?.mode || 'receive_and_pay'}
        po={payModal ? {
          id: payModal.po.id,
          po_number: payModal.po.po_number,
          total_amount: payModal.po.total_amount,
          seller_name: payModal.po.seller_name || payModal.po.seller?.name || null,
          // 위 상세 화면과 같은 이유 — 표시 금액과 서랍 출금액이 갈리면 마감이 빈다.
          payable_amount: (payModal.po as any).payable_amount,
          payable_basis: (payModal.po as any).payable_basis,
          invoice_total: (payModal.po as any).invoice_total,
          invoice_reconciled_at: (payModal.po as any).invoice_reconciled_at,
          external_invoice_url: (payModal.po as any).external_invoice_url,
        } : null}
        onGoReconcile={payModal ? () => {
          const id = payModal.po.id;
          setPayModal(null);
          navigate(`/pos/purchase-orders/${id}/reconcile`);
        } : undefined}
        onClose={() => setPayModal(null)}
        onApprovalRequired={payModal ? ({ method, reason, paidAt }) => setClaimAsk({ po: payModal.po, method, reason, paidAt }) : undefined}
        prepaidEndpoint={payModal ? sendUrl(payModal.po) : undefined}
        allowReceived={!isOwner}
        externalSeller={!!payModal && isExternalPo(payModal.po)}
        needsOwnerApproval={!isOwner && !!payModal?.po.approval_preview?.required}
        buyerType={payModal?.po.entity_type}
        onDone={({ drawerSkipped, prepaid, approvalPending }) => {
          fetchDrafts({ silent: true });
          if (prepaid) {
            const lines = approvalPending
              ? [t(approverKey('staging.prepaid.sentForApproval', payModal?.po.entity_type), 'Sent to the Owner — marked as paid in advance.')]
              : [
                t('staging.prepaid.done', 'Sent and recorded as paid in advance.'),
                ...(payModal && isExternalPo(payModal.po) ? [t('staging.prepaid.nowSend', 'Send the order to the supplier from Order history.')] : []),
                ...(drawerSkipped ? [t('pay.drawerSkipped.desc', 'No shift is open, so this was not recorded as a cash withdrawal from the drawer.')] : []),
              ];
            setAlertDlg({ title: t('pay.title.alreadyPaid', 'Order already paid') as string, message: lines.join(' ') });
            return;
          }
          // 서버가 드로어에 못 넣었으면 **숨기지 않고 알린다** — 직원이 드로어를 잘못 센다.
          if (drawerSkipped) {
            setAlertDlg({
              title: t('pay.drawerSkipped.title', 'Payment recorded — drawer not updated') as string,
              message: t('pay.drawerSkipped.desc', 'No shift is open, so this was not recorded as a cash withdrawal from the drawer.') as string,
            });
          }
        }}
      />

      {/* 승인 매장 — «이미 결제함» 으로 오너에게 승인 요청 (돈·재고는 오너 승인 순간에 기록) */}
      <ConfirmModal
        isOpen={!!claimAsk}
        title={t(approverKey('staging.claim.title', claimAsk?.po.entity_type), 'Owner approval needed') as string}
        message={t(approverKey('staging.claim.body', claimAsk?.po.entity_type), {
          method: claimAsk ? t(`pay.method.${claimAsk.method === 'bank_transfer' ? 'bank' : claimAsk.method}`, claimAsk.method) : '',
          defaultValue: 'Send this to the Owner marked as already paid ({{method}})? Stock and payment are recorded when the Owner approves.'
        }) as string}
        confirmText={t('staging.claim.confirm', 'Send for approval') as string}
        cancelText={t('common:button.cancel', 'Cancel') as string}
        type="info"
        onConfirm={sendClaim}
        onCancel={() => { if (!claimBusy) setClaimAsk(null); }}
      />

      {/* «Submit All» 마감 지남 경고 — 경고만, 버튼은 그대로(안내 전용 · M-0 ④) */}
      <ConfirmModal
        isOpen={confirmSubmitAll}
        title={t('staging.submitAllConfirm.title', 'Send all purchase orders?') as string}
        message={t('staging.submitAllConfirm.desc', {
          count: pos.length,
          amount: `${getCurrencySymbol(pos[0]?.currency || 'MYR')} ${grandTotal.toFixed(2)}`,
          defaultValue: '{{count}} purchase order(s) totalling {{amount}} will be sent to the suppliers. This cannot be undone.'
        }) as string + (belowMinSellers.length > 0 ? ` ${t('staging.belowMinConfirm', {
          sellers: belowMinSellers.map(x => x.po.seller?.name || '—').join(', '),
          fee: `${getCurrencySymbol(pos[0]?.currency || 'MYR')} ${belowMinFeeTotal.toFixed(2)}`,
          defaultValue: 'Below the free-delivery minimum: {{sellers}} — delivery fees {{fee}} are included.'
        })}` : '') + lateCutoffWarning}
        confirmText={t('common:button.confirm', 'Confirm') as string}
        cancelText={t('common:button.cancel', 'Cancel') as string}
        onConfirm={submitAll}
        onCancel={() => setConfirmSubmitAll(false)}
      />
      <ConfirmModal
        isOpen={!!topUpAsk}
        title={t('staging.topUp.confirmTitle', 'Add to reach free delivery?') as string}
        message={topUpAsk ? t('staging.topUp.confirmDesc', {
          item: itemLabel(topUpAsk.opt.line as POItem),
          qty: lineQtyText(topUpAsk.opt.line as POItem, topUpAsk.opt.addQty),
          extra: `${getCurrencySymbol(topUpAsk.po.currency || 'MYR')} ${topUpAsk.opt.extra.toFixed(2)}`,
          subtotal: `${getCurrencySymbol(topUpAsk.po.currency || 'MYR')} ${topUpAsk.opt.newSubtotal.toFixed(2)}`,
          fee: `${getCurrencySymbol(topUpAsk.po.currency || 'MYR')} ${Number(topUpAsk.po.delivery_fee || 0).toFixed(2)}`,
          defaultValue: 'Add {{qty}} more of {{item}} (+{{extra}})? Items total becomes {{subtotal}}, so the delivery fee {{fee}} is removed. Only this draft changes — nothing is sent yet.'
        }) as string : ''}
        confirmText={topUpBusy ? (t('staging.topUp.adding', 'Adding…') as string) : (t('staging.topUp.confirm', 'Add') as string)}
        cancelText={t('common:button.cancel', 'Cancel') as string}
        onConfirm={applyTopUp}
        onCancel={() => { if (!topUpBusy) setTopUpAsk(null); }}
      />
      <AlertDialog
        isOpen={!!alertDlg}
        onClose={() => setAlertDlg(null)}
        title={alertDlg?.title || ''}
        message={alertDlg?.message || ''}
      />

      <ConfirmModal
        isOpen={!!discardTarget}
        title={t('staging.discardConfirm.title', 'Discard this PO?') as string}
        message={t('staging.discardConfirm.desc', 'This draft PO will be permanently removed. It has not been sent to the supplier.') as string}
        onConfirm={doDiscard}
        onCancel={() => !discarding && setDiscardTarget(null)}
        confirmText={(discarding ? t('staging.discarding', 'Discarding…') : t('staging.discard', 'Discard')) as string}
        cancelText={t('common:cancel', 'Cancel') as string}
        type="danger"
      />

      {/* 발주서 미리보기 — 문서를 먼저 보여주고, 다운로드/인쇄는 위·아래 양쪽에서 고른다 */}
      <Modal
        isOpen={!!pdfPreview}
        onClose={() => setPdfPreview(null)}
        title={`${t('staging.pdfPreview', 'Purchase Order')} · ${pdfPreview?.po.po_number || ''}`}
        maxWidth="900px"
        headerActions={
          <PdfActions>
            <Button variant="primary" size="small" onClick={downloadPdfFile} disabled={pdfBusy}>
              {t('staging.pdfDownload', 'Download PDF')}
            </Button>
            <Button variant="secondary" size="small" onClick={printPdfPreview} disabled={pdfBusy}>
              {t('staging.pdfPrint', 'Print')}
            </Button>
          </PdfActions>
        }
        footer={
          <PdfActions>
            <Button variant="primary" onClick={downloadPdfFile} disabled={pdfBusy}>
              {t('staging.pdfDownload', 'Download PDF')}
            </Button>
            <Button variant="secondary" onClick={printPdfPreview} disabled={pdfBusy}>
              {t('staging.pdfPrint', 'Print')}
            </Button>
          </PdfActions>
        }
      >
        <PdfFrame
          ref={pdfFrameRef}
          title={pdfPreview?.po.po_number || 'purchase-order'}
          srcDoc={pdfPreview?.html || ''}
        />
      </Modal>
    </Container>
  );
};

export default PurchaseOrderStagingPage;
