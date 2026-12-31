/**
 * InvoiceReconcilePage — 발주 ↔ 인보이스 원가 대조
 * 설계: docs/PURCHASE_ORDER_SYSTEM.md 끝 절 (§1 입력 3층 · §2 저장 · §3 전파)
 *
 * 현장의 기본형은 **종이를 찍은 사진**이다(운영 실측: 올라온 인보이스 2장 모두 이미지 PDF).
 * 그래서 이 화면의 주 경로는 자동 판독이 아니라 —
 *   왼쪽에 사진, 오른쪽에 발주 라인 기본값. **다른 줄만 사람이 고친다.**
 * 글자로 받은 인보이스(왓츠앱·메일)는 붙여넣기 칸에 넣으면 매칭기가 채워준다.
 *
 * ⛔ 매칭 결과는 제안일 뿐이다. 사람이 저장을 눌러야 서버로 간다(설계 §1).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrencySymbol } from '../../utils/currency';
import styled from 'styled-components';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Container, Content, Modal as CommonModal, ModalButton } from '../../components/UI';
import { formatGap, gapColor } from '../../utils/reconcileGap';
import { Button } from '../../components/UI/Button';
import { ThemedInput } from '../../components/Theme/ThemedButton';
import { getAuthToken } from '../../utils/auth';
import { formatDateTime } from '../../utils/dateFormat';
import { useStore } from '../../contexts/StoreContext';
import AlertDialog from '../../components/Common/AlertDialog';
import {
  parseInvoiceText, parseInvoiceHeader, matchInvoiceToPo, shouldAutoFill, MatchResult, MatchReason, PoLine,
  aliasFor, aliasToRemember, inferNotInvoiced,
} from '../../utils/invoiceMatcher';
import { readInvoiceText } from '../../utils/invoiceOcr';
import { lineQtyText } from '../../utils/unitConversion';
import DateField from '../../components/Common/DateField';
import ReceivePayModal from '../../components/PurchaseOrders/ReceivePayModal';
import { useManagerAccess } from '../../hooks/useManagerAccess';

interface ReconcileItem extends PoLine {
  quantity_received: string | number;
  line_total: string | number;
  invoiced_unit_price: string | number | null;
  invoiced_quantity: string | number | null;
  ingredient_seller_product_id: number | null;
  seller_product_id: number | null;
  /** 그 판매자가 자기 인보이스에 찍는 이름 — 매칭기가 최우선으로 본다 */
  seller_invoice_name?: string | null;
  /** 주문 시점 용량 스냅샷 «10 kg/BOX» (2026-09-11) */
  base_quantity?: string | number | null;
  base_unit?: string | null;
  /** 현재 발주처 상품가 — «이 가격으로» 기본값을 이 값과 비교한다 (2026-11-20 D7) */
  seller_unit_price?: string | number | null;
  /** 이 구매자가 그 상품가를 고칠 수 있나(내가 등록한 외부 공급업체) — 서버 isOwnedExternalSupplier (D8) */
  seller_price_editable?: boolean;
}

interface ReconcilePo {
  id: number; po_number: string; status: string; currency?: string | null;
  total_amount: string | number;
  seller_is_external: boolean; seller_name: string | null;
  external_invoice_url: string | null; external_invoice_filename: string | null;
  external_invoice_uploaded_at: string | null;
  invoice_number: string | null; invoice_date: string | null;
  invoice_total: string | number | null; invoice_tax: string | number | null;
  invoice_delivery: string | number | null; invoice_discount: string | number | null;
  /** 발주 때 계산된 «예상» 배송비 — 청구 배송비(invoice_delivery)와는 다른 사실 (2026-09-17) */
  delivery_fee?: string | number | null;
  invoice_reconciled_at: string | null;
  /** 지난번이 «총액만 맞춤» 이었나 — 서버가 줄 값으로 도출해 내려준다 */
  total_only?: boolean;
  payment_status?: string;
  /** 대조 화면에서 바로 결제 (2026-10-29 Fable 설계 invoice-pay-flow R-3) — 낼 금액·월결제 판정은 서버 단일 소스 */
  payment_method?: string | null;
  paid_at?: string | null;
  trade_invoice_id?: number | null;
  payable_amount?: number | string | null;
  payable_basis?: 'purchase_order' | 'supplier_invoice' | null;
  pay_via_soa?: boolean;
  entity_type?: string;
}

/** 라인마다 사람이 확정할 값 — 기본은 발주 라인 값이다(§1 "다른 줄만 고침"). */
interface LineDraft {
  invoiced_unit_price: string;
  invoiced_quantity: string;
  /**
   * 이 줄이 **인보이스에서 어떤 이름으로 불렸는지.** 저장하면 서버가 그 판매자 상품에 기록하고,
   * 다음 인보이스부터 그 이름으로 자동 매칭한다(`supplier_products.invoice_name`).
   * 우리 이름과 안 겹치는 경우가 실측 19줄 중 6줄이었다(Yellow Onion ↔ BAWANG HOLLAND).
   */
  invoice_line_name?: string;
  apply_to_seller_price: boolean;
  /**
   * 사람이 «이 가격으로» 를 직접 만졌나 (2026-11-20 D7 · Irene «권고대로» A).
   * 안 만졌으면 체크 값은 **파생**이다 — 내 외부 공급업체이고 청구 단가가 현재 상품가와 다르면 켜짐.
   * 한 번 만지면 그 값으로 고정한다.
   */
  apply_touched?: boolean;
  /** 인보이스에 없는 줄로 자동 판정됐나 (D5 — 화면 배지용, 저장 값은 청구 수량 0) */
  auto_not_invoiced?: boolean;
  /** 과거 발주에도 이 가격을 소급할지 — **기본 꺼짐**(설계 §4). 결제·수령된 발주는 대상이 아니다. */
  retro_apply: boolean;
}

const Split = styled.div`
  display: grid;
  grid-template-columns: minmax(300px, 5fr) minmax(380px, 7fr);
  gap: 20px;
  align-items: start;
  /* 태블릿 세로(769~1024)에서 두 칸을 유지하면 오른쪽 표가 눌려 못 읽는다 → 위아래로 쌓는다.
     이 구간 규칙이 없던 것이 «반응형이 엉망»의 원인이었다(2026-09-08 Irene). */
  @media (max-width: 1200px) { grid-template-columns: 1fr; }
`;

const Panel = styled.div`
  background: #FFFFFF;
  border: 1px solid #E3E8EF;
  border-radius: 10px;
  padding: 16px;
`;

const PanelTitle = styled.h3`
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
`;

const Viewer = styled.div`
  width: 100%;
  box-sizing: border-box;
  height: 560px;
  border: 1px solid #E3E8EF;
  border-radius: 8px;
  overflow: hidden;
  background: #F8FAFC;
  iframe, img { width: 100%; height: 100%; border: 0; object-fit: contain; }
  @media (max-width: 1024px) { height: 360px; }
`;

/**
 * 업로드 파일 주소에 버전을 붙인다 — **낡은 캐시를 피하기 위해서다.**
 *
 * 2026-09-09 까지 nginx 가 `/uploads` 응답을 «1년간 안 바뀜(immutable)» 으로 못박고 있었다.
 * `immutable` 은 브라우저에 «재검증하지 말라» 는 지시라, 그 시절 응답을 한 번이라도 받은
 * 브라우저는 **새로고침으로도 안 풀린다**(2026-09-10 에 서버는 고쳤지만 이미 캐시된 것은 그대로).
 * 그때 응답에는 `X-Frame-Options: DENY` 가 실려 있어 PDF 가 iframe 에서 통째로 막힌다.
 *
 * 주소 뒤에 업로드 시각을 붙이면 **캐시 열쇠가 달라져** 오염된 항목을 건너뛰고 새로 받아온다.
 * 파일은 업로드 시각이 바뀌지 않는 한 같은 주소라 캐시 이득도 그대로다.
 */
const fileSrc = (url: string, uploadedAt?: string | null): string => {
  const v = uploadedAt ? Date.parse(uploadedAt) : 0;
  if (!Number.isFinite(v) || v <= 0) return url;
  return url + (url.includes('?') ? '&' : '?') + 'v=' + v;
};

const PasteArea = styled.textarea`
  width: 100%;
  box-sizing: border-box; /* 없으면 padding+border 만큼 패널 밖으로 나간다(실측 +25px) */
  min-height: 120px;
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: #FFFFFF;
  font-size: 13px;
  font-family: inherit;
  resize: vertical;
`;

const Row = styled.div`
  display: grid;
  /* 마지막 칸을 auto 로 두면 «Apply to open orders too» 한 줄이 그대로 폭이 돼
     금액 칸을 밀어붙여 «95.00» 이 «95.0» 으로 잘렸다. 상한을 두어 라벨이 줄바꿈하게 하고,
     금액·수량 칸에는 숫자가 다 보이는 최소 폭을 준다. */
  grid-template-columns: 1.4fr 0.8fr minmax(96px, 1fr) minmax(88px, 1fr) minmax(120px, 150px);
  gap: 10px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #EEF2F6;
  &:last-child { border-bottom: 0; }

  /* 표가 아니라 **카드**로 접는 조건이 둘이다 — 기준은 «화면 폭»이 아니라 «이 표가 쓸 수 있는 폭».
       ① ≤900px : 화면 자체가 좁다.
       ② 1201~1500px : 화면은 넓지만 위 Split 이 2단이라 표가 오른쪽 7/12 만 쓴다.
          1366(가장 흔한 노트북)에서 표에 남는 폭이 ~504px 뿐이라 5칸을 우겨넣으면
          «ORDERED PRICE»·«INVOICED PRICE» 머리글이 서로 붙어 읽을 수 없었다.
     ≤1200 은 Split 이 1단이라 표가 전체 폭을 쓰므로 표 그대로 둔다.
     (인보이스 미리보기를 옆에 두고 대조하는 것이 이 화면의 목적이라, 2단 자체는 유지한다.) */
  @media (max-width: 900px), (min-width: 1201px) and (max-width: 1500px) {
    grid-template-columns: 1fr 1fr;
    row-gap: 8px;
    padding: 12px 0;
    > *:first-child { grid-column: 1 / -1; }
    > *[data-label]::before {
      content: attr(data-label);
      display: block;
      font-size: 10px;
      font-weight: 600;
      color: #6B7280;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-bottom: 2px;
    }
  }
`;

const HeadRow = styled(Row)`
  /* 카드형으로 접히면 머리글이 의미가 없다 — 각 칸이 자기 라벨을 갖는다.
     조건은 Row 의 카드 전환과 반드시 같아야 한다(어긋나면 머리글만 남아 어긋난 표가 된다). */
  @media (max-width: 900px), (min-width: 1201px) and (max-width: 1500px) { display: none; }
  padding-bottom: 6px;
  border-bottom: 1px solid #D8DEE6;
  font-size: 11px;
  font-weight: 600;
  color: #4B5563;
  text-transform: uppercase;
  letter-spacing: 0.03em;
`;

const Cell = styled.div`
  min-width: 0;
  font-size: 13px;
  color: #0A2540;

  /* 🔴 겹침의 원인 — 공용 ThemedInput 에는 width 가 없어 고유 폭(~150px)을 유지한다.
     칸(Cell)은 min-width:0 이라 줄어드는데 입력칸은 안 줄어드니, 줄어든 칸 밖으로 삐져나와
     **옆 칸(원가 반영 체크박스)을 덮었다.** 칸 폭에 맞추고 padding·border 를 폭 안에 넣는다.
     체크박스는 제외한다(고정 크기라 늘리면 안 된다). */
  input:not([type='checkbox']):not([type='radio']) {
    width: 100%;
    box-sizing: border-box;
    padding-left: 8px;
    padding-right: 8px;
  }

  /* 숫자칸의 위아래 화살표(스피너)를 없앤다.
     화살표가 폭을 ~15px 먹어서 노트북 폭(1366)에서 «38.00» 이 «38.0» 으로 잘렸다.
     POS 는 터치·숫자입력이 전제라 화살표를 쓸 일이 없다(메모리 touchscreen_no_keyboard). */
  input[type='number'] {
    -moz-appearance: textfield;
    appearance: textfield;
  }
  input[type='number']::-webkit-outer-spin-button,
  input[type='number']::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  /* 체크박스 라벨은 줄바꿈을 허용한다 — 한 줄로 버티면 그 폭이 칸 폭이 돼 옆 칸을 밀어낸다. */
  label {
    white-space: normal;
    align-items: flex-start;
  }
`;

const Muted = styled.div`
  font-size: 11px;
  color: #6B7280;
  margin-top: 2px;
`;

/** 상태 표식은 기하 글리프로 — RA 표준(이모지·lucide 아님). */
const StateTag = styled.span<{ tone: 'ok' | 'warn' | 'none' }>`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  color: ${(p) => (p.tone === 'ok' ? '#047857' : p.tone === 'warn' ? '#B45309' : '#6B7280')};
`;

const FieldGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
`;

const Field = styled.label`
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #4B5563;
`;

const Note = styled.div`
  padding: 10px 12px;
  background: #F1F4F8;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 12px;
  color: #0A2540;
  line-height: 1.6;
  margin-bottom: 16px;
`;

const Actions = styled.div`
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
  flex-wrap: wrap;
`;

/** 대조 허용 차액 — 서버 services/reconcileInvoiceSync.js 의 RECONCILE_TOLERANCE 와 같은 값(통화 주 단위 1). 서버가 게이트다. */
const RECONCILE_TOLERANCE = 1.00;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const InvoiceReconcilePage: React.FC = () => {
  const canWrite = useManagerAccess().canEdit('operations'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // 청구서 창에서 들어오면 «그 발주의 주인» 스코프가 붙어 온다 (2026-10-09 Fable 판정 A-5) — 그대로 서버에 넘긴다.
  //   오너·둘째 브랜드가 이걸로 그 실체 자격이 된다. 쿼리가 없으면 오늘과 같다(발주 목록·상세에서 오는 길).
  const scopeQS = useMemo(() => {
    const sp = new URLSearchParams(location.search);
    const type = sp.get('entity_type');
    const eid = sp.get('entity_id');
    return type && eid ? `?entity_type=${encodeURIComponent(type)}&entity_id=${encodeURIComponent(eid)}` : '';
  }, [location.search]);
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const { getStoreInfo } = useStore() as any;
  const timeZone = getStoreInfo?.()?.timeZone;

  const [po, setPo] = useState<ReconcilePo | null>(null);
  // 청구서 창(스코프 붙은 길)에서 왔으면 그 창으로 돌아간다 — 발주 상세는 오너·둘째 브랜드가 이 스코프로 못 연다 (2026-10-09)
  const goBack = () => { if (scopeQS && window.history.length > 1) navigate(-1); else if (po) navigate(`/pos/purchase-orders/${po.id}`); };
  const [items, setItems] = useState<ReconcileItem[]>([]);
  const [drafts, setDrafts] = useState<Record<number, LineDraft>>({});
  const [header, setHeader] = useState({ number: '', date: '', total: '', tax: '', delivery: '', discount: '' });
  // 발주 때 계산된 예상 배송비 (읽기 전용 사실) — 저장하는 값과 섞지 않는다
  const [expectedDelivery, setExpectedDelivery] = useState<number | null>(null);
  /**
   * 배송비·추가 비용 칸의 값이 어디서 왔나 (2026-11-20 D4) — 읽은 «Extra Charges» 가 덮어도 되는지 가른다.
   *   saved 저장된 청구 배송비 · human 사람이 고침 → 덮지 않는다 / expected 발주 때 예상 · empty 빈 칸 · read 읽은 값 → 덮는다
   */
  const deliverySource = useRef<'saved' | 'human' | 'expected' | 'empty' | 'read'>('empty');
  const [pasted, setPasted] = useState('');
  const [matches, setMatches] = useState<Record<number, MatchResult>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // 총액이 줄 합계와 안 맞아 막혔을 때 — 「총액대로만 저장」 선택지를 그 자리에 띄운다.
  const [totalMismatch, setTotalMismatch] = useState<{ message: string; diff?: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  // 자동 읽기 (2026-09-10 Fable D1·D2) — 올려 둔 인보이스를 브라우저에서 읽어 오른쪽을 채운다.
  const [ocr, setOcr] = useState<{ running: boolean; progress: number; error: string | null; done: boolean }>(
    { running: false, progress: 0, error: null, done: false });
  const [ocrLines, setOcrLines] = useState<string[]>([]);   // 못 찾은 줄에 사람이 골라 붙이도록
  /**
   * 읽은 결과 상태 (2026-09-11 Fable 판정 A · 게이트 보정) — 셋으로 나눈다.
   *   'no_lines' 파서가 품목 줄로 인정한 줄 0 → 손글씨·흐린 사진(운영 발주 32). 노랑 «자동으로 읽지 못했습니다» + 목록 없음
   *   'no_match' 읽힌 줄은 있는데 발주와 짝 0 → 노랑 «읽었지만 맞는 줄을 찾지 못했습니다» + **목록은 보인다**
   *   'ok'       짝 1개 이상 → 초록 그대로
   * ⛔ 'no_match' 에서 목록을 숨기지 말 것 — 그 목록이 «저장하면 이 이름을 기억합니다» 로 이름 사전을 처음 가르치는
   *    유일한 자리다. 숨기면 이름이 안 겹치는 공급업체(말레이어 인쇄명 등)는 영원히 자동 읽기를 못 쓴다(Fable 게이트).
   */
  const [readResult, setReadResult] = useState<'ok' | 'no_lines' | 'no_match'>('ok');
  const ocrCancelled = useRef(false);
  const ocrStartedFor = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/purchase-orders/${id}/reconcile${scopeQS}`, {
        headers: { Authorization: `Bearer ${getAuthToken()}` }
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message || t('reconcile.loadFailed', '불러오지 못했습니다'));
      const p: ReconcilePo = body.data.purchase_order;
      const its: ReconcileItem[] = body.data.items;
      setPo(p);
      setItems(its);
      setExpectedDelivery(p.delivery_fee != null ? Number(p.delivery_fee) : null);
      deliverySource.current = p.invoice_delivery != null ? 'saved'
        : (p.delivery_fee != null && Number(p.delivery_fee) > 0 ? 'expected' : 'empty');
      setHeader({
        number: p.invoice_number || '',
        date: p.invoice_date ? String(p.invoice_date).slice(0, 10) : '',
        total: p.invoice_total != null ? String(p.invoice_total) : '',
        tax: p.invoice_tax != null ? String(p.invoice_tax) : '',
        // 청구 배송비가 아직 없으면 **발주 때 계산된 예상 배송비**로 미리 채운다 (2026-09-17).
        //   그래도 저장되는 값의 뜻은 그대로 «공급업체가 실제로 청구한 배송비» 다.
        delivery: p.invoice_delivery != null ? String(p.invoice_delivery)
          : (p.delivery_fee != null && Number(p.delivery_fee) > 0 ? String(p.delivery_fee) : ''),
        discount: p.invoice_discount != null ? String(p.invoice_discount) : ''
      });
      // 기본값 = 발주 라인 값. 이미 대조된 라인은 그 값을 그대로 이어받는다.
      const d: Record<number, LineDraft> = {};
      for (const it of its) {
        // DB 는 단가 4자리·수량 3자리로 저장한다(DECIMAL(12,4)/(12,3)). 그대로 쓰면 저장 후
        // 다시 들어왔을 때 «18.0000» 처럼 보인다(2026-09-10 Irene 지적). **발주 쪽 자릿수에 맞춘다.**
        const fit = (v: unknown, ref: unknown) => {
          const n = Number(v);
          if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '';
          const refStr = String(ref ?? '');
          const dot = refStr.indexOf('.');
          const dec = Math.max(2, dot < 0 ? 0 : refStr.length - dot - 1);
          return n.toFixed(dec);
        };
        d[it.id] = {
          invoiced_unit_price: fit(it.invoiced_unit_price ?? it.unit_price, it.unit_price),
          invoiced_quantity: fit(it.invoiced_quantity ?? it.quantity_ordered, it.quantity_ordered),
          apply_to_seller_price: false,
          retro_apply: false
        };
      }
      setDrafts(d);
    } catch (e: any) {
      setAlert({ title: t('reconcile.loadFailed', '불러오지 못했습니다'), message: e?.message || t('reconcile.unknownError', '알 수 없는 오류') });
    } finally {
      setLoading(false);
    }
  }, [id, scopeQS]);

  useEffect(() => { load(); }, [load]);

  /** 발주 쪽 값이 몇 자리로 적혀 있는지 — 표시 형식을 그쪽에 맞추기 위해 본다. */
  const decimalsOf = (v: string | number | null | undefined, min = 2): number => {
    const str = String(v ?? '');
    const dot = str.indexOf('.');
    return Math.max(min, dot < 0 ? 0 : str.length - dot - 1);
  };

  /**
   * 읽어낸(또는 붙여넣은) 글자를 매칭기에 태우고 **오른쪽 칸을 채운다.**
   *
   * 안전 한계 (2026-09-10 Fable D2):
   *   matched      → 값 채움
   *   needs_check  → 값 채움 (화면에서 노랑)
   *   unmatched    → **비워 둔다.** 발주 값이 그대로 남고, 사람이 옆 목록에서 골라 붙인다.
   * 어느 경우에도 **자동 저장은 하지 않는다.**
   */
  const applyText = useCallback((text: string) => {
    const parsed = parseInvoiceText(text);
    const results = matchInvoiceToPo(items, parsed);
    // 짝 결과 — 자동 채움 문에 막힌 줄은 «못 찾음» 으로 내린다. 상태 갱신 함수 **밖에서** 먼저 정한다
    //   (갱신 함수는 늦게 돌 수 있어, 아래 «인보이스에 없는 줄» 판정이 빈 map 을 볼 수 있었다 — 2026-11-20).
    // 돈 칸의 마지막 문 — 규칙은 `utils/invoiceMatcher.ts` 의 `shouldAutoFill` 하나뿐이다.
    // 화면에서 다시 판단하지 않는다(순수 함수라 계약 테스트로 지켜진다).
    const map: Record<number, MatchResult> = {};
    for (const r of results) {
      const poLine = items.find((it) => it.id === r.poLineId);
      map[r.poLineId] = (r.state !== 'unmatched' && r.parsed && poLine && !shouldAutoFill(r, poLine))
        ? { ...r, parsed: null, state: 'unmatched', reason: 'no_candidate' }
        : r;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      for (const r0 of results) {
        const r = map[r0.poLineId];
        if (r.state === 'unmatched' || !r.parsed) continue;   // 못 찾은 줄·문에 막힌 줄은 손대지 않는다
        const poLine = items.find((it) => it.id === r.poLineId);
        // 자릿수를 **발주 쪽과 맞춘다** — 왼쪽이 «7.00» 인데 오른쪽이 «7» 이면 같은 값인데도
        // 다르게 보인다(2026-09-10 Irene 지적). 값은 그대로고 보이는 형식만 맞춘다.
        next[r.poLineId] = {
          ...next[r.poLineId],
          invoiced_unit_price: r.parsed.unitPrice != null
            ? r.parsed.unitPrice.toFixed(decimalsOf(poLine?.unit_price, 2))
            : next[r.poLineId]?.invoiced_unit_price,
          // D6 (2026-11-20): 금액 검산이 안 맞는 줄은 **수량을 믿지 않는다** — 발주 수량을 그대로 둔다.
          //   단위 옆 빈 네모가 수량으로 읽혀(식용유 2→1) 틀린 수량이 총액 불일치로 저장을 막던 경로의 이중 방어.
          invoiced_quantity: r.parsed.quantity != null && r.reason !== 'amount_mismatch'
            ? r.parsed.quantity.toFixed(decimalsOf(poLine?.quantity_ordered, 2))
            : next[r.poLineId]?.invoiced_quantity,
          auto_not_invoiced: false,
          // 저장 시 이름 사전에 기록된다 — **정규화한 값**만, 그리고 **사전으로 붙은 줄은 갱신하지 않는다**
          //   (안 그러면 깨끗한 사전을 이번에 읽힌 잡음으로 덮어써 학습이 퇴화한다. 2026-09-24)
          invoice_line_name: aliasToRemember(r),
        };
      }
      return next;
    });
    setMatches(map);
    // 품질 게이트 — 읽힌 줄 수와 칸을 채운 줄(짝 + 자동채움 문 통과) 수로 상태를 가른다.
    //   칸을 채운 줄은 위 setDrafts 안의 판단과 같은 규칙을 **바깥에서 한 번 더 센다**(업데이트 함수는 늦게 돌 수 있다).
    //   목록 숨김 기준은 «읽힌 줄 0» 뿐이다 — 전화번호·주소 같은 쓰레기 줄은 파서 상식 검사가 이미 거른다.
    //   발주 기본값(수량·단가)은 어느 경우에도 그대로 둔다: 사람이 왼쪽 원본을 보고 다른 줄만 고친다(invoiceMatcher 머리 주석 ①).
    const usable = results.filter((r) => {
      if (r.state === 'unmatched' || !r.parsed) return false;
      const poLine = items.find((it) => it.id === r.poLineId);
      return !!poLine && shouldAutoFill(r, poLine);
    }).length;
    setReadResult(parsed.length === 0 ? 'no_lines' : usable === 0 ? 'no_match' : 'ok');
    setOcrLines(parsed.map((p) => p.raw));

    // 머리 칸(번호·일자·총액)도 채운다 — 사람 눈에 바로 보이는 칸이라 안전하다.
    // 사람이 이미 적어 둔 값은 덮지 않는다.
    const h = parseInvoiceHeader(text);
    // D4: 읽은 추가 비용(Extra Charges·Delivery…)은 배송비·추가 비용 칸으로 — 저장된 값·사람이 고친 값은 덮지 않는다
    const takeCharges = h.charges != null && ['expected', 'empty', 'read'].includes(deliverySource.current);
    if (takeCharges) deliverySource.current = 'read';
    setHeader((prev) => ({
      ...prev,
      number: prev.number || h.number || '',
      date: prev.date || h.date || '',
      total: prev.total || (h.total != null ? h.total.toFixed(2) : ''),
      delivery: takeCharges ? (h.charges as number).toFixed(2) : prev.delivery,
    }));

    // D5: 짝 붙은 줄 합 + 추가 비용 = 읽은 총액인데 못 붙은 발주 줄이 남으면 → 인보이스에 없는 줄. 청구 수량 0 으로.
    //   (위에서 자동 채움 문에 막힌 줄은 map 에서 unmatched 로 내려가 있다 — 그 결과로 판정한다)
    const notInvoiced = inferNotInvoiced(items.map((it) => map[it.id] || {
      poLineId: it.id, parsed: null, state: 'unmatched', score: 0, reason: 'no_candidate',
    } as MatchResult), items, { total: h.total, charges: h.charges });
    if (notInvoiced.length) {
      setDrafts((prev) => {
        const next = { ...prev };
        for (const lineId of notInvoiced) {
          next[lineId] = { ...next[lineId], invoiced_quantity: '0', auto_not_invoiced: true, invoice_line_name: undefined };
        }
        return next;
      });
    }
    return results;
  }, [items]);

  /** 붙여넣은 글자를 매칭기에 태운다. 결과는 제안일 뿐 — 저장은 사람이 누른다. */
  const runMatch = useCallback(() => { applyText(pasted); }, [pasted, applyText]);

  /**
   * 올려 둔 인보이스를 **자동으로 읽는다.** 화면이 열릴 때 «업로드 있음 + 미대조» 면 1회.
   * 실패하면 조용히 붙여넣기 경로로 떨어진다 — 업로드·대조 자체를 막지 않는다(Fable D1).
   */
  const runOcr = useCallback(async () => {
    if (!po?.external_invoice_url) return;
    ocrCancelled.current = false;
    setOcr({ running: true, progress: 0, error: null, done: false });
    try {
      const text = await readInvoiceText(
        fileSrc(po.external_invoice_url, po.external_invoice_uploaded_at),
        (pr) => { if (!ocrCancelled.current) setOcr((o) => ({ ...o, progress: pr.progress })); },
      );
      if (ocrCancelled.current) { setOcr({ running: false, progress: 0, error: null, done: false }); return; }
      applyText(text);
      setOcr({ running: false, progress: 1, error: null, done: true });
    } catch (e: any) {
      if (ocrCancelled.current) { setOcr({ running: false, progress: 0, error: null, done: false }); return; }
      setOcr({ running: false, progress: 0, error: e?.message || 'ocr_failed', done: false });
    }
  }, [po, applyText]);

  // 자동 1회 — 이미 대조를 마친 발주는 사람이 확정한 값이 있으므로 건드리지 않는다.
  useEffect(() => {
    if (!po || !items.length) return;
    if (!po.external_invoice_url || po.invoice_reconciled_at) return;
    if (ocrStartedFor.current === po.id) return;
    ocrStartedFor.current = po.id;
    runOcr();
  }, [po, items, runOcr]);

  /** 매칭기가 준 사유 코드를 사람 말로. 유틸은 hook 을 못 쓰므로 여기서 옮긴다. */
  const reasonText = (r: MatchReason): string => {
    switch (r) {
      case 'no_candidate': return t('reconcile.reason.noCandidate', '이름이 비슷한 줄을 못 찾았습니다 — 발주 값으로 두고 직접 고치세요');
      case 'no_lines': return t('reconcile.reason.noLines', '읽어들인 줄이 없습니다');
      case 'ok': return t('reconcile.reason.ok', '이름과 금액이 맞습니다 — 확인만 해주세요');
      case 'amount_mismatch': return t('reconcile.reason.amountMismatch', '금액이 수량×단가와 맞지 않습니다');
      case 'name_unsure': return t('reconcile.reason.nameUnsure', '이름이 확실하지 않습니다');
      case 'same_price': return t('reconcile.reason.samePrice', 'Price and quantity match the order — the invoice name will be remembered on save');
      default: return '';
    }
  };

  /**
   * «이 가격으로»(발주처 상품가도 바꾸기) — 화면에 보이고 저장에 실리는 **실제 값** (2026-11-20 D7 · Irene «권고대로» A).
   *   사람이 만졌으면 그 값. 안 만졌으면 파생: 내가 등록한 외부 공급업체(서버 판정) + 인보이스에 있는 줄 +
   *   청구 단가가 현재 발주처 상품가와 0.005 이상 다르면 켜짐. 가입 공급업체 줄은 늘 꺼짐(서버도 막는다).
   */
  const autoApply = (it: ReconcileItem, d: LineDraft | undefined): boolean => {
    // 이미 대조한 줄은 파생 켜짐 없음 — 옛 인보이스 가격이 지금 발주처 가격을 되돌리지 않게 (Fable 게이트 2026-11-20).
    //   줄 단위로 본다: «총액만» 으로 먼저 확정한 발주는 줄 값이 null 이라 나중 줄 대조 때 기본 켜짐이 살아 있다.
    if (it.invoiced_unit_price != null) return false;
    if (!it.seller_price_editable || !it.seller_product_id || !d) return false;
    if (d.invoiced_quantity !== '' && d.invoiced_quantity != null && num(d.invoiced_quantity) === 0) return false;
    if (d.invoiced_unit_price === '' || d.invoiced_unit_price == null) return false;
    const current = it.seller_unit_price != null && it.seller_unit_price !== '' ? num(it.seller_unit_price) : num(it.unit_price);
    return Math.abs(num(d.invoiced_unit_price) - current) >= 0.005;
  };
  const applyEffective = (it: ReconcileItem, d: LineDraft | undefined): boolean =>
    (d?.apply_touched ? !!d.apply_to_seller_price : autoApply(it, d));

  /** 고르기 목록 표시 — «이름 40자 · 수량 × 단가 = 금액» (D6 · 예전엔 앞 60자라 숫자가 잘려 고를 수 없었다) */
  const pickLabel = (raw: string): string => {
    const p = parseInvoiceText(raw)[0];
    if (!p) return raw.slice(0, 60);
    const nm = p.name.length > 40 ? `${p.name.slice(0, 40)}…` : p.name;
    return `${nm} · ${p.quantity ?? '?'} × ${p.unitPrice != null ? p.unitPrice.toFixed(2) : '?'} = ${p.amount != null ? p.amount.toFixed(2) : '?'}`;
  };

  /** 줄의 «발주 금액»(수량×단가). 청구 쪽은 입력값 기준. */
  const orderedLineTotal = (it: ReconcileItem): number => num(it.quantity_ordered) * num(it.unit_price);
  const invoicedLineTotal = (it: ReconcileItem): number => {
    const d = drafts[it.id];
    if (!d) return orderedLineTotal(it);
    const qty = d.invoiced_quantity === '' || d.invoiced_quantity == null
      ? num(it.quantity_ordered) : num(d.invoiced_quantity);
    const price = d.invoiced_unit_price === '' || d.invoiced_unit_price == null
      ? num(it.unit_price) : num(d.invoiced_unit_price);
    return qty * price;
  };

  /**
   * 줄 차이(%) — **줄 금액 기준**이다.
   * 2026-09-10 이전에는 단가만 비교해서, 단가가 같고 **수량이 다른** 줄
   * («3개 시켰는데 2개 왔다»)이 «다른 줄» 로 안 잡혔다. 현장에서 가장 흔한 차이가 그것이다.
   */
  const diffOf = (it: ReconcileItem): number => {
    const ordered = orderedLineTotal(it);
    const invoiced = invoicedLineTotal(it);
    if (!(ordered > 0)) return 0;
    return Math.round(((invoiced - ordered) / ordered) * 1000) / 10;
  };

  /** 발주 총액 · 입력한 줄들의 합 · 인보이스에 적힌 총액 — 셋을 나란히 본다. */
  const totals = useMemo(() => {
    const orderedSum = items.reduce((s, it) => s + orderedLineTotal(it), 0);
    const invoicedSum = items.reduce((s, it) => s + invoicedLineTotal(it), 0);
    const headerTotal = header.total === '' ? null : num(header.total);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const lines = r2(invoicedSum);
    // 금액 기준 = 적은 인보이스 총액 (2026-09-11 §8-3 B-3). 서버(computeReconciledTotal)와 같은 식:
    //   줄 합 + 세금 + 배송 − 할인. 서버가 게이트고 화면은 거울이다 — 1 넘게 다르면 저장이 400 으로 막힌다.
    const extra = (v: string) => (v === '' ? 0 : num(v));
    const computed = r2(lines + extra(header.tax) + extra(header.delivery) - extra(header.discount));
    const headerR = headerTotal == null ? null : r2(headerTotal);
    const diff = headerR == null ? null : r2(headerR - computed);
    return {
      ordered: r2(orderedSum),
      lines,
      header: headerR,
      computed,
      diff,
      blocked: diff != null && Math.abs(diff) > RECONCILE_TOLERANCE,
    };
  }, [items, drafts, header.total, header.tax, header.delivery, header.discount]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 이미 어떤 발주 줄이 가져간 인보이스 줄 — 다른 줄의 선택 목록에서는 뺀다. */
  const usedRawLines = useMemo(
    () => new Set(Object.values(matches).map((m) => m?.parsed?.raw).filter(Boolean) as string[]),
    [matches]);

  const changedCount = useMemo(
    () => items.filter((it) => Math.abs(diffOf(it)) >= 0.05).length,
    [items, drafts] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const save = async (totalOnly = false) => {
    setSaving(true);
    if (!totalOnly) setTotalMismatch(null);
    try {
      const res = await fetch(`/api/purchase-orders/${id}/reconcile${scopeQS}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({
          // 총액만 저장 — 줄 단가는 **원가에 반영되지 않는다**(서버가 줄 값을 비운다).
          ...(totalOnly ? { total_only: true } : {}),
          invoice: {
            number: header.number || null,
            date: header.date || null,
            total: header.total === '' ? null : header.total,
            tax: header.tax === '' ? null : header.tax,
            delivery: header.delivery === '' ? null : header.delivery,
            discount: header.discount === '' ? null : header.discount
          },
          lines: items.map((it) => ({
            item_id: it.id,
            invoiced_unit_price: drafts[it.id]?.invoiced_unit_price,
            invoiced_quantity: drafts[it.id]?.invoiced_quantity,
            apply_to_seller_price: applyEffective(it, drafts[it.id]),
            retro_apply: !!drafts[it.id]?.retro_apply,
            invoice_line_name: drafts[it.id]?.invoice_line_name
          }))
        })
      });
      const body = await res.json();
      // 총액이 줄 합계와 안 맞을 때 — 사진 판독이 엉망이어도 «적은 총액대로» 저장·결제할 길을 준다.
      //   버튼을 따로 만들지 않고, 막힌 그 자리에 한 번 더 누를 선택지를 띄운다.
      if (!res.ok && body?.code === 'TOTAL_MISMATCH') {
        setTotalMismatch({ message: body.message || '', diff: body?.data?.diff });
        return;
      }
      if (!res.ok || !body.success) throw new Error(body.message || t('reconcile.saveFailed', '저장하지 못했습니다'));
      setTotalMismatch(null);

      // 전파가 왜 안 움직였는지까지 사람에게 보여준다 — 조용히 0 만 주면 결함처럼 보인다.
      const moved = (body.data.propagated || []).reduce((a: number, p: any) => a + (p.moved || 0), 0);
      // 2026-09-14: 서버가 보내는 사유를 **코드로 번역**한다. 예전엔 서버 한글 문장이 그대로 나와
      //   영어 화면에 한글이 섞였다(Irene 신고). reason_code 가 없으면 옛 문장을 그대로 쓴다(하위호환).
      const reasonText = (tg: any) => {
        switch (tg.reason_code) {
          case 'REGISTERED_SUPPLIER_PRICE_IS_THEIRS':
            return t('reconcile.skipReason.registeredSupplier', 'Only the supplier can change a registered supplier price — the invoiced value was saved');
          case 'NOT_MY_EXTERNAL_SUPPLIER':
            return t('reconcile.skipReason.notMyExternal', 'Not a supplier you registered — the invoiced value was saved');
          default:
            return tg.reason;
        }
      };
      const skipped = (body.data.propagated || [])
        .flatMap((p: any) => (p.targets || []).filter((t: any) => !t.changed).map(reasonText))
        .filter(Boolean);
      const failed = body.data.propagation_failed || [];
      const parts = [t('reconcile.result.lines', '청구값 {{n}}줄을 저장했습니다.', { n: body.data.lines_saved })];
      if (body.data.propagated?.length) parts.push(t('reconcile.result.moved', '원가 {{n}}건이 새 가격을 따라갔습니다.', { n: moved }));
      if (skipped.length) parts.push(t('reconcile.result.skipped', '따라가지 않은 것: {{list}}', { list: [...new Set(skipped)].join(' · ') }));
      if (failed.length) parts.push(t('reconcile.result.failed', '전파 실패 {{n}}건 — 대조 기록은 저장됐습니다.', { n: failed.length }));
      // 청구서를 고치지 않았으면 그 사유를 그대로 보여준다 (§8-3 B-4 — 선불로 이미 낸 청구서 등).
      //   조용히 넘어가면 대조 금액과 청구서 금액이 어긋난 채 남는다.
      if (body.data.invoice_sync && !body.data.invoice_sync.synced && body.data.invoice_sync.reason) {
        parts.push(t('reconcile.result.invoiceNotSynced', '청구서는 고치지 않았습니다 — {{reason}}', { reason: body.data.invoice_sync.reason }));
      }
      const retroApplied = (body.data.retro || []).reduce((a: number, r: any) => a + (r.applied || 0), 0);
      if (retroApplied) parts.push(t('reconcile.result.retro', '과거 발주 {{n}}줄에도 이 가격을 반영했습니다(결제·수령분 제외).', { n: retroApplied }));
      setAlert({ title: t('reconcile.saved', '대조를 저장했습니다'), message: parts.join('\n') });
      await load();
    } catch (e: any) {
      setAlert({ title: t('reconcile.saveFailed', '저장하지 못했습니다'), message: e?.message || t('reconcile.unknownError', '알 수 없는 오류') });
    } finally {
      setSaving(false);
    }
  };

  // 이미 저장된 줄 단가 수 — 총액 확정은 이것들을 지운다(서버가 줄 전부 null 화). 모르고 지우지 않게 묻는다(A-3).
  const savedLineCount = items.filter((it: any) => it.invoiced_unit_price !== null && it.invoiced_unit_price !== undefined).length;
  const onConfirmTotal = () => {
    if (header.total === '') return;
    if (savedLineCount > 0) { setConfirmClear(true); return; }
    save(true);
  };

  if (loading) {
    return <Container><Content><Panel>{t('reconcile.loading', '불러오는 중…')}</Panel></Content></Container>;
  }
  if (!po) {
    return <Container><Content><Panel>{t('reconcile.notFound', '발주를 찾을 수 없습니다.')}</Panel></Content></Container>;
  }

  const currency = po.currency || 'MYR';
  // 저장·비교는 ISO 코드(MYR), 사람이 보는 자리는 기호(RM). 아래 표시들은 전부 이 값을 쓴다.
  const currencySym = getCurrencySymbol(currency);
  // 입력 중인 총액의 갭 — 저장 전에도 보인다. 저장 뒤 목록·상세는 같은 식(utils/reconcileGap)으로 계산한다.
  const headerGap = header.total === '' ? null : Math.round((num(header.total) - num(po.total_amount)) * 100) / 100;

  return (
    <Container>
      <Content>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0A2540' }}>
              {t('reconcile.title', '인보이스 대조')} · {po.po_number}
            </h1>
            <Muted>
              {po.seller_name || t('reconcile.supplier', '공급업체')}
              {po.seller_is_external ? ` · ${t('reconcile.externalOriginal', '외부 공급업체 — 업로드된 인보이스가 원본입니다')}` : ''}
              {po.invoice_reconciled_at
                ? ` · ${t('reconcile.lastReconciled', '마지막 대조')} ${formatDateTime(po.invoice_reconciled_at, timeZone)}`
                : ` · ${t('reconcile.neverReconciled', '아직 대조하지 않았습니다')}`}
            </Muted>
          </div>
          <Button variant="secondary" onClick={goBack}>
            {scopeQS ? t('reconcile.backToInvoices', 'Back to invoices') : t('reconcile.backToPo', 'Back to order')}
          </Button>
        </div>

        {/* 지난번이 «총액만 맞춤» 이었으면 그 사실을 드러낸다 — 줄 단가가 비어 있는 이유이자,
            원가에 반영되지 않았다는 안내. 판정은 서버가 한다(새 칸 없이 도출). */}
        {po.total_only && (
          <div style={{
            margin: '0 0 12px', padding: '10px 14px', borderRadius: 8,
            background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 13, lineHeight: 1.6
          }}>
            {t('reconcile.totalOnlyBanner', 'Total matched only — line prices were not saved and do not affect cost. Reconcile the lines when you can.')}
          </div>
        )}

        <Note>
          {t('reconcile.help.prefilled', '발주에 적힌 값이 이미 채워져 있습니다.')}{' '}
          <strong>{t('reconcile.help.editDiff', '공급업체 인보이스와 다른 줄만 고치세요.')}</strong>{' '}
          {t('reconcile.help.poUnchanged', '저장해도 발주 금액은 바뀌지 않습니다 — 예상(발주)과 실제(청구)를 나란히 남기는 것이 이 화면의 목적입니다.')}
          {po.seller_is_external && ` ${t('reconcile.help.externalPayHere', 'For an outside supplier, pay them as usual, then record the payment right here after confirming the total.')}`}
        </Note>

        {/* ① 총액 우선 (§8-6 A) — 줄을 하나하나 맞추지 않아도 청구 총액으로 확정할 수 있다.
            예전에는 이 길이 «줄 합이 안 맞아 막힌 뒤» 맨 아래에만 나타나 아무도 몰랐다. */}
        <Panel style={{ marginBottom: 16 }}>
            <PanelTitle>{t('reconcile.step1.title', '1 · Invoice total')}</PanelTitle>
            <FieldGrid>
              <Field>{t('reconcile.field.number', '인보이스 번호')}
                <ThemedInput value={header.number} onChange={(e) => setHeader({ ...header, number: e.target.value })} placeholder="INV-0001" />
              </Field>
              <Field>{t('reconcile.field.date', '인보이스 일자')}
                {/* 브라우저 기본 날짜칸은 **브라우저 언어대로** mm/dd/yyyy 로 보인다(2026-09-10 Irene 지적).
                    말레이시아는 dd/mm 이라 헷갈린다. 프로젝트 표준 DateField 는 «Sep 08, 2026» 처럼
                    월을 글자로 보여 줘서 순서 오해가 생기지 않는다. */}
                <DateField value={header.date} onChange={(v) => setHeader({ ...header, date: v || '' })} />
              </Field>
              <Field>{t('reconcile.field.total', '총액')} ({currencySym})
                <ThemedInput type="number" step="0.01" value={header.total} onChange={(e) => setHeader({ ...header, total: e.target.value })} />
                {/* 갭 = 청구 총액 − 발주 총액(품목+세금+배송) — 헤더 기준 한 줄 (§8-6 A-1·A-4).
                    목록·상세·결제 창과 같은 기준(utils/reconcileGap). */}
                {headerGap != null && (
                  <Muted style={{ display: 'block', marginTop: 6, lineHeight: 1.8 }}>
                    {t('reconcile.gap.line', 'Ordered {{ordered}} → Invoiced {{invoiced}} =', {
                      ordered: `${currencySym} ${num(po.total_amount).toFixed(2)}`,
                      invoiced: `${currencySym} ${num(header.total).toFixed(2)}`,
                    })}{' '}
                    <strong style={{ color: gapColor(headerGap) }}>{formatGap(headerGap, currency)}</strong>
                  </Muted>
                )}
              </Field>
              <Field>{t('reconcile.field.tax', '세금')}
                <ThemedInput type="number" step="0.01" value={header.tax} onChange={(e) => setHeader({ ...header, tax: e.target.value })} />
              </Field>
              <Field>{t('reconcile.field.deliveryAndCharges', 'Delivery & extra charges')}
                <ThemedInput type="number" step="0.01" value={header.delivery} onChange={(e) => { deliverySource.current = 'human'; setHeader({ ...header, delivery: e.target.value }); }} />
                {/* 발주 때 예상한 배송비와 실제 청구액의 차이 — 숫자만 보고는 «많이 나왔나» 를 알 수 없다 */}
                {expectedDelivery != null && (
                  <div style={{ fontSize: 11, color: '#4B5563', marginTop: 4 }}>
                    {t('reconcile.field.deliveryExpected', '발주 때 예상 {{amount}}', { amount: expectedDelivery.toFixed(2) })}
                    {header.delivery !== '' && Math.abs(Number(header.delivery) - expectedDelivery) >= 0.01 && (
                      <span style={{ color: '#B45309', marginLeft: 6 }}>
                        · {t('reconcile.field.deliveryDiff', '차이 {{diff}}', {
                          diff: (Number(header.delivery) - expectedDelivery >= 0 ? '+' : '')
                            + (Number(header.delivery) - expectedDelivery).toFixed(2)
                        })}
                      </span>
                    )}
                  </div>
                )}
              </Field>
              <Field>{t('reconcile.field.discount', '할인')}
                <ThemedInput type="number" step="0.01" value={header.discount} onChange={(e) => setHeader({ ...header, discount: e.target.value })} />
              </Field>
            </FieldGrid>
            <Muted style={{ marginTop: -8, marginBottom: 16 }}>
              {t('reconcile.taxNotInUnitPrice', '세금·배송·할인은 품목 단가에 섞지 않습니다. 따로 기록해 두어야 원가가 부풀지 않습니다.')}
            </Muted>
            <Actions style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              {canWrite && (<Button onClick={onConfirmTotal} disabled={saving || header.total === ''}>
                {saving ? t('reconcile.saving', '저장 중…') : t('reconcile.step1.confirm', 'Confirm this total (lines later)')}
              </Button>)}
              <Muted style={{ alignSelf: 'center' }}>
                {header.total === ''
                  ? t('reconcile.step1.needTotal', 'Enter the invoice total to confirm it.')
                  : t('reconcile.step1.hint', 'No need to match every line. Payment and the invoice use this total; line prices are not saved and do not change cost.')}
              </Muted>
              {/* 결제 (2026-10-29 Irene «Confirm this total 이 버튼 옆에» · Fable 설계 invoice-pay-flow R-3) —
                  청구서 문 하나(mark-paid-external)로 낸다: 매장·직원·오너·둘째 브랜드가 같은 길. 발주 문(/pay)은 여기서 안 쓴다.
                  가입 공급업체는 그쪽 청구서 Pay 경로라 여기엔 아무것도 없다. 선불 허용(§8-3 B-4) — 확정 전 결제도 막지 않는다. */}
              {po.seller_is_external && (() => {
                if (po.payment_status === 'paid') {
                  return (
                    <Muted style={{ alignSelf: 'center', color: '#047857', fontWeight: 600 }}>
                      {[
                        t('list.payment.paid', 'Paid'),
                        po.payment_method ? t(`pay.method.${po.payment_method === 'bank_transfer' ? 'bank' : po.payment_method}`, po.payment_method) : null,
                        po.paid_at ? formatDateTime(po.paid_at, timeZone) : null,
                      ].filter(Boolean).join(' · ')}
                    </Muted>
                  );
                }
                if (po.pay_via_soa) {
                  return <Muted style={{ alignSelf: 'center' }}>{t('list.action.payViaSoa', 'Monthly · SOA')}</Muted>;
                }
                if (['draft', 'cancelled', 'pending_approval'].includes(po.status)) return null;
                if (!po.trade_invoice_id) {
                  return (
                    <Muted style={{ alignSelf: 'center', width: '100%' }}>
                      {t('reconcile.pay.notReceived', 'Receive the order first — pay from Order history (Receive & pay), or from here after receiving.')}
                    </Muted>
                  );
                }
                const unconfirmed = header.total !== '' && (!po.invoice_reconciled_at
                  || po.invoice_total == null || Math.abs(Number(header.total) - Number(po.invoice_total)) >= 0.005);
                return (
                  <>
                    {canWrite && (<Button variant="success" onClick={() => setPayOpen(true)} disabled={saving}>
                      {t('reconcile.pay.button', 'Record payment')}
                    </Button>)}
                    {unconfirmed && (
                      <Muted style={{ alignSelf: 'center', color: '#B45309' }}>
                        {t('reconcile.pay.confirmFirst', 'Confirm the total first so the payment uses the invoice amount.')}
                      </Muted>
                    )}
                  </>
                );
              })()}
              {/* 2026-09-30 — 이미 결제된 외부 공급업체 발주: 확정하면 현금관리 차액·청구서 금액이 같이 맞춰진다(서버 adjustPaidAmount). */}
              {po.payment_status === 'paid' && po.seller_is_external && (
                <Muted style={{ alignSelf: 'center', width: '100%', color: '#635BFF' }}>
                  {t('reconcile.step1.paidAdjust', 'Already paid — confirming this total also corrects the paid amount: the difference is added in Cash Management automatically.')}
                </Muted>
              )}
            </Actions>
          </Panel>

        <Split>
          <Panel>
            <PanelTitle>{t('reconcile.invoicePanel2', '인보이스 내용 넣기')}</PanelTitle>

            {/* 자동 읽기 상태 (2026-09-10) — 올려 둔 인보이스를 브라우저에서 읽는다.
                서버로 보내지 않고, 실패해도 아래 붙여넣기로 그대로 진행할 수 있다. */}
            {po.external_invoice_url && (
              <div style={{
                background: ocr.error || (ocr.done && readResult !== 'ok') ? '#FFFBEB' : ocr.done ? '#ECFDF5' : '#F8FAFC',
                border: `1px solid ${ocr.error || (ocr.done && readResult !== 'ok') ? '#FCD34D' : ocr.done ? '#A7F3D0' : '#E2E8F0'}`,
                borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12.5, lineHeight: 1.7,
              }}>
                {ocr.running && (
                  <>
                    <div style={{ fontWeight: 700, color: '#0A2540' }}>
                      {t('reconcile.ocr.reading', '올려 둔 인보이스를 읽는 중입니다…')} {Math.round(ocr.progress * 100)}%
                    </div>
                    <div style={{ height: 6, background: '#E2E8F0', borderRadius: 3, margin: '6px 0' }}>
                      <div style={{ height: 6, width: `${Math.round(ocr.progress * 100)}%`, background: '#635BFF', borderRadius: 3 }} />
                    </div>
                    <Button variant="secondary" onClick={() => { ocrCancelled.current = true; }}>
                      {t('reconcile.ocr.cancel', '그만 읽기')}
                    </Button>
                  </>
                )}
                {!ocr.running && ocr.done && readResult === 'no_lines' && (
                  <>
                    {/* 2026-09-11 Fable 판정 A — 손글씨 인보이스는 무료 OCR 로 못 읽는다. 거짓 성공 대신 정직하게 알린다. */}
                    <strong style={{ color: '#B45309' }}>{t('reconcile.ocr.unusable', '이 인보이스는 자동으로 읽지 못했습니다(손글씨·흐린 사진).')}</strong>{' '}
                    {t('reconcile.ocr.unusableHint', '왼쪽 원본을 보면서 발주 값과 다른 줄만 고쳐 주세요.')}
                    <div style={{ marginTop: 6 }}>
                      <Button variant="secondary" onClick={runOcr}>{t('reconcile.ocr.again', '다시 읽기')}</Button>
                    </div>
                  </>
                )}
                {!ocr.running && ocr.done && readResult === 'no_match' && (
                  <>
                    {/* 읽기는 됐는데 이름이 하나도 안 겹친 경우 — 목록에서 골라 붙이면 이름을 기억해 다음부터 자동으로 붙는다 */}
                    <strong style={{ color: '#B45309' }}>{t('reconcile.ocr.noMatch', '읽었지만 발주와 맞는 줄을 찾지 못했습니다. 아래 목록에서 골라 붙이거나 직접 입력하세요.')}</strong>
                    <div style={{ marginTop: 6 }}>
                      <Button variant="secondary" onClick={runOcr}>{t('reconcile.ocr.again', '다시 읽기')}</Button>
                    </div>
                  </>
                )}
                {!ocr.running && ocr.done && readResult === 'ok' && (
                  <>
                    <strong style={{ color: '#047857' }}>{t('reconcile.ocr.done', '인보이스를 읽어 오른쪽을 채웠습니다.')}</strong>{' '}
                    {t('reconcile.ocr.checkHint', '초록은 확실한 줄, 노랑은 확인이 필요한 줄입니다. 비어 있는 줄은 아래 목록에서 골라 붙이세요.')}
                    <div style={{ marginTop: 6 }}>
                      <Button variant="secondary" onClick={runOcr}>{t('reconcile.ocr.again', '다시 읽기')}</Button>
                    </div>
                  </>
                )}
                {!ocr.running && !ocr.done && (
                  <>
                    {ocr.error
                      ? t('reconcile.ocr.failed', '자동으로 읽지 못했습니다 — 아래에 붙여넣거나 오른쪽에 직접 입력하세요.')
                      : t('reconcile.ocr.idle', '올려 둔 인보이스를 읽어 오른쪽을 채울 수 있습니다.')}
                    <div style={{ marginTop: 6 }}>
                      <Button variant="secondary" onClick={runOcr}>{t('reconcile.ocr.start', '인보이스 읽기')}</Button>
                    </div>
                  </>
                )}
              </div>
            )}
            {/* 사진·PDF 는 글자를 읽어주지 못한다(설계 §0). 그래서 **직접 입력 칸을 맨 위**에 둔다 —
                미리보기가 안 열리는 브라우저에서도 일이 막히지 않게 (2026-09-08 Irene:
                "이미지 자동으로 못 불러오면 텍스트를 넣게 해달라고 했잖아"). */}
            <PasteArea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={t('reconcile.pastePlaceholder', '왓츠앱·메일로 받은 내역을 그대로 붙여넣으세요.\n예) Australian Beef Rib   5   43.00   215.00')}
            />
            <Actions style={{ justifyContent: 'flex-start' }}>
              <Button onClick={runMatch} disabled={!pasted.trim()}>{t('reconcile.runMatch', '줄 맞춰보기')}</Button>
              {po.external_invoice_url && (
                <Button variant="secondary" onClick={() => window.open(fileSrc(po.external_invoice_url!, po.external_invoice_uploaded_at), '_blank')}>
                  {t('reconcile.openInNewTab', '새 창에서 크게 보기')}
                </Button>
              )}
            </Actions>
            <Muted style={{ marginBottom: 16 }}>
              {t('reconcile.matchIsSuggestion', '맞춰본 결과는 제안일 뿐입니다. 오른쪽 값을 확인하고 저장을 눌러야 반영됩니다.')}
            </Muted>

            {po.external_invoice_url ? (
              <>
                <Viewer>
                  {/\.(png|jpe?g|gif|webp)$/i.test(po.external_invoice_url)
                    ? <img src={fileSrc(po.external_invoice_url, po.external_invoice_uploaded_at)} alt={po.external_invoice_filename || t('reconcile.invoice', '인보이스')} />
                    : (
                      // `<object>` 는 브라우저가 조용히 폴백으로 떨어지는 일이 잦다(2026-09-08 실측:
                      // 헤더는 SAMEORIGIN 인데 화면엔 폴백 문구만 떴다). iframe 이 PDF 를 더 확실히 그린다.
                      <iframe
                        src={fileSrc(po.external_invoice_url, po.external_invoice_uploaded_at)}
                        title={po.external_invoice_filename || t('reconcile.invoice', '인보이스')}
                      />
                    )}
                </Viewer>
                <Muted>
                  {po.external_invoice_filename || t('reconcile.uploadedInvoice', '업로드된 인보이스')}
                  {po.external_invoice_uploaded_at ? ` · ${formatDateTime(po.external_invoice_uploaded_at, timeZone)}` : ''}
                  {' · '}
                  {t('reconcile.previewHint', '안 보이면 «새 창에서 크게 보기»로 열어 보면서 오른쪽에 입력하세요.')}
                </Muted>
              </>
            ) : (
              <Muted>{t('reconcile.noFile', '업로드된 인보이스 파일이 없습니다. 위 칸에 붙여넣거나 오른쪽에서 직접 입력하세요.')}</Muted>
            )}
          </Panel>

          <Panel>

            <PanelTitle>{t('reconcile.step2.title', '2 · Match the lines (updates cost)')}</PanelTitle>
            <HeadRow>
              <Cell>{t('reconcile.itemsPanel', '품목')}</Cell>
              <Cell>{t('reconcile.col.ordered', '발주 단가')}</Cell>
              <Cell>{t('reconcile.col.invoiced', '청구 단가')}</Cell>
              <Cell>{t('reconcile.col.invoicedQty', '청구 수량')}</Cell>
              <Cell>{t('reconcile.col.apply', '원가 반영')}</Cell>
            </HeadRow>
            {items.map((it) => {
              const d = drafts[it.id];
              const m = matches[it.id];
              const diff = diffOf(it);
              return (
                <Row key={it.id}>
                  <Cell>
                    <div style={{ fontWeight: 600 }}>{it.seller_product_name || it.description || `#${it.id}`}</div>
                    <Muted>
                      {/* 2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게」 — «발주 10 kg × 2 carton» */}
                      {t('reconcile.orderedQty', '발주')} {lineQtyText(it, it.quantity_ordered)}
                      {/* 3-way(2026-10-08 · Fable 판정 Ⅱ-4): 주문 · 수령 · 청구 세 수량 — 받은 양과 청구 양이 다르면 표시 */}
                      {' · '}{t('reconcile.receivedQty', '수령')} {lineQtyText(it, it.quantity_received)}
                      {(() => {
                        const billed = d?.invoiced_quantity !== undefined && d?.invoiced_quantity !== '' ? num(d.invoiced_quantity)
                          : (it.invoiced_quantity != null ? num(it.invoiced_quantity) : null);
                        return billed !== null && num(it.quantity_received) > 0 && Math.abs(billed - num(it.quantity_received)) > 0.0001
                          ? <> · <StateTag tone="warn">◐ {t('reconcile.receivedMismatch', '청구 수량 ≠ 받은 수량')}</StateTag></>
                          : null;
                      })()}
                      {d?.auto_not_invoiced && num(d.invoiced_quantity) === 0 ? (
                        <> · <StateTag tone="warn">◐ {t('reconcile.state.notInvoiced', 'Not on invoice — qty 0')}</StateTag></>
                      ) : m && (() => {
                        // 짝은 확실(matched)해도 청구 값이 발주와 다르면 «맞음» 이 아니다 — 지금 칸 값으로 단가·수량을 비교한다 (2026-11-23 Irene).
                        const priceDiffers = d?.invoiced_unit_price !== undefined && d?.invoiced_unit_price !== ''
                          && Math.abs(num(d.invoiced_unit_price) - num(it.unit_price)) >= 0.005;
                        const qtyDiffers = d?.invoiced_quantity !== undefined && d?.invoiced_quantity !== ''
                          && Math.abs(num(d.invoiced_quantity) - num(it.quantity_ordered)) > 0.0001;
                        const differs = m.state === 'matched' && (priceDiffers || qtyDiffers);
                        return (
                          <> · <StateTag tone={differs ? 'warn' : m.state === 'matched' ? 'ok' : m.state === 'needs_check' ? 'warn' : 'none'}>
                            {differs && priceDiffers ? `◐ ${t('reconcile.state.priceDiff', 'Price differs')}`
                              : differs ? `◐ ${t('reconcile.state.amountDiff', 'Amount differs')}`
                              : m.state === 'matched' && m.reason === 'same_price' ? `● ${t('reconcile.state.samePrice', 'Same price — linked')}`
                              : m.state === 'matched' ? `● ${t('reconcile.state.matched', '맞음')}`
                              : m.state === 'needs_check' ? `◐ ${t('reconcile.state.needsCheck', '확인 필요')}`
                              : `○ ${t('reconcile.state.unmatched', '미매칭')}`}
                          </StateTag> {differs && priceDiffers ? t('reconcile.reason.priceDiff', 'The invoiced unit price differs from the order — please check it')
                            : differs ? t('reconcile.reason.amountDiff', 'The invoiced quantity differs from the order, so the line amount differs — please check it')
                            : reasonText(m.reason)}</>
                        );
                      })()}
                    </Muted>
                  </Cell>
                  <Cell data-label={t('reconcile.col.ordered', '발주 단가')}>{num(it.unit_price).toFixed(2)}</Cell>
                  <Cell data-label={t('reconcile.col.invoiced', '청구 단가')}>
                    {/* 3단 색 (2026-09-10 Fable D2): 초록=확실 · 노랑=확인 필요 · 색없음=사람이 채울 자리 */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ThemedInput
                      type="number" step="0.0001" value={d?.invoiced_unit_price ?? ''}
                      style={m?.state === 'matched' ? { borderColor: '#10B981', background: '#ECFDF5' }
                        : m?.state === 'needs_check' ? { borderColor: '#F59E0B', background: '#FFFBEB' }
                        : undefined}
                      onChange={(e) => setDrafts({ ...drafts, [it.id]: { ...d, invoiced_unit_price: e.target.value } })}
                    />
                      {it.unit && (
                        <span style={{ fontSize: 12.5, color: '#4B5563', whiteSpace: 'nowrap' }}>/{it.unit}</span>
                      )}
                    </div>
                    {/* 인보이스 줄 고르기 (2026-09-10 Irene 지적 2건):
                        ① 한 번 고르면 다시 못 고쳤다 → **언제나 보이게** 하고 고른 줄을 값으로 표시한다.
                        ② 이미 다른 줄이 가져간 인보이스 줄이 목록에 남아 있었다 → 뺀다(내가 고른 것은 남긴다). */}
                    {ocrLines.length > 0 && (
                      <select
                        style={{ marginTop: 6, width: '100%', fontSize: 12, padding: '4px 6px',
                                 border: '1px solid #E3E8EF', borderRadius: 6,
                                 background: m?.state === 'unmatched' ? '#FFFBEB' : '#FFFFFF' }}
                        value={m?.parsed?.raw ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (!raw) {
                            // 선택 해제 — 발주 값으로 되돌리고 못 찾은 상태로 둔다
                            setDrafts({ ...drafts, [it.id]: {
                              ...d,
                              invoiced_unit_price: String(num(it.unit_price).toFixed(decimalsOf(it.unit_price, 2))),
                              invoiced_quantity: String(it.quantity_ordered ?? ''),
                              invoice_line_name: undefined,
                            } });
                            setMatches({ ...matches, [it.id]: {
                              poLineId: it.id, parsed: null, state: 'unmatched', score: 0, reason: 'no_candidate' } });
                            return;
                          }
                          const one = parseInvoiceText(raw)[0];
                          if (!one) return;
                          setDrafts({ ...drafts, [it.id]: {
                            ...d,
                            invoiced_unit_price: one.unitPrice != null
                              ? one.unitPrice.toFixed(decimalsOf(it.unit_price, 2)) : (d?.invoiced_unit_price ?? ''),
                            invoiced_quantity: one.quantity != null
                              ? one.quantity.toFixed(decimalsOf(it.quantity_ordered, 2)) : (d?.invoiced_quantity ?? ''),
                            invoice_line_name: aliasFor(one.name),   // 사람이 고른 것은 항상 갱신(정규화해서)
                          } });
                          setMatches({ ...matches, [it.id]: {
                            poLineId: it.id, parsed: one, state: 'needs_check', score: 0, reason: 'name_unsure' } });
                        }}
                      >
                        <option value="">{t('reconcile.pickLine', '인보이스에서 이 줄 고르기…')}</option>
                        {ocrLines
                          .filter((raw) => raw === m?.parsed?.raw || !usedRawLines.has(raw))
                          .map((raw, i) => (
                            <option key={i} value={raw}>{pickLabel(raw)}</option>
                          ))}
                      </select>
                    )}
                    {d?.invoice_line_name && (
                      <Muted style={{ display: 'block', marginTop: 4, color: '#047857' }}>
                        {t('reconcile.willRemember', '저장하면 «{{name}}» 을 이 상품의 인보이스 이름으로 기억합니다', {
                          name: String(d.invoice_line_name).slice(0, 40),
                        })}
                      </Muted>
                    )}
                    {Math.abs(diff) >= 0.05 && (
                      <Muted style={{ color: diff > 0 ? '#B45309' : '#047857' }}>
                        {diff > 0 ? '▲' : '▼'} {Math.abs(diff)}% {diff > 0 ? t('reconcile.pricier', '비쌈') : t('reconcile.cheaper', '쌈')}
                      </Muted>
                    )}
                  </Cell>
                  <Cell data-label={t('reconcile.col.invoicedQty', '청구 수량')}>
                    {/* 단위를 숫자 옆에 붙인다 (2026-09-10 Irene: «입력란 옆에 단위가 명확해야»).
                        인보이스 단위는 우리 것과 다를 수 있어 매칭이 안 되므로, **발주한 단위**를 보여 준다.
                        예: 발주가 kg 이면 여기 적는 수량도 kg 기준이라는 뜻이다. */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ThemedInput
                      type="number" step="0.001" value={d?.invoiced_quantity ?? ''}
                      onChange={(e) => setDrafts({ ...drafts, [it.id]: { ...d, invoiced_quantity: e.target.value, auto_not_invoiced: false } })}
                    />
                      {it.unit && (
                        <span style={{ fontSize: 12.5, color: '#4B5563', whiteSpace: 'nowrap', fontWeight: 600 }}>
                          {it.unit}
                        </span>
                      )}
                    </div>
                    {/* D5 (2026-11-20): 인보이스에 없는 줄(발주했지만 청구 안 됨) — 청구 수량 0 ↔ 발주 수량.
                        수량 0 줄은 서버가 원가·발주처 가격·이름 사전에 쓰지 않는다(D9). */}
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#6B7280', marginTop: 4 }}>
                      <input
                        type="checkbox"
                        checked={d?.invoiced_quantity !== '' && d?.invoiced_quantity != null && num(d.invoiced_quantity) === 0}
                        onChange={(e) => setDrafts({ ...drafts, [it.id]: {
                          ...d,
                          invoiced_quantity: e.target.checked ? '0' : String(num(it.quantity_ordered).toFixed(decimalsOf(it.quantity_ordered, 2))),
                          auto_not_invoiced: false,
                          invoice_line_name: e.target.checked ? undefined : d?.invoice_line_name,
                        } })}
                      />
                      {t('reconcile.notOnInvoice', 'Not on invoice')}
                    </label>
                  </Cell>
                  <Cell data-label={t('reconcile.col.apply', '원가 반영')}>
                    {/* D7 (2026-11-20): 내 외부 공급업체 + 가격이 다르면 기본 켜짐 — 발주처 상품가·재료 원가가 같이 맞는다.
                        가입 공급업체 가격은 그 업체 것이라 여기서 못 바꾼다 → 체크박스 대신 글자. */}
                    {it.seller_product_id && !it.seller_price_editable ? (
                      <span style={{ fontSize: 12, color: '#6B7280' }}>
                        {t('reconcile.applyLocked', "Supplier's price — can't change here")}
                      </span>
                    ) : (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#4B5563' }}>
                        <input
                          type="checkbox"
                          checked={applyEffective(it, d)}
                          disabled={!it.seller_product_id}
                          onChange={(e) => setDrafts({ ...drafts, [it.id]: { ...d, apply_to_seller_price: e.target.checked, apply_touched: true } })}
                        />
                        {it.seller_product_id ? t('reconcile.applyYes', '이 가격으로') : t('reconcile.applyNone', '연결 없음')}
                      </label>
                    )}
                    {/* 과거 발주 소급 (설계 §4) — 기본 꺼짐. 결제·수령이 끝난 발주는 대상이 아니다
                        (이미 결제·마감·정산에 쓰인 금액을 나중에 바꾸면 원장이 깨진다). */}
                    {it.ingredient_seller_product_id && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#6B7280', marginTop: 4 }}>
                        <input
                          type="checkbox"
                          checked={!!d?.retro_apply}
                          onChange={(e) => setDrafts({ ...drafts, [it.id]: { ...d, retro_apply: e.target.checked } })}
                        />
                        {t('reconcile.retroApply', '아직 안 받은 발주에도')}
                      </label>
                    )}
                  </Cell>
                </Row>
              );
            })}

            <Actions>
              <Muted style={{ marginRight: 'auto', alignSelf: 'center' }}>
                {t('reconcile.changedLines', '발주와 다른 줄 {{n}}개', { n: changedCount })}
                {Math.abs(totals.lines - totals.ordered) >= 0.005 && (
                  <span style={{ color: totals.lines > totals.ordered ? '#B45309' : '#047857', fontWeight: 700 }}>
                    {' · '}
                    {totals.lines > totals.ordered ? '▲' : '▼'} {currencySym} {Math.abs(totals.lines - totals.ordered).toFixed(2)}
                  </span>
                )}
              </Muted>
              <Button variant="secondary" onClick={goBack}>{t('reconcile.cancel', '취소')}</Button>
              {canWrite && (<Button onClick={() => save()} disabled={saving || totals.blocked}>{saving ? t('reconcile.saving', '저장 중…') : t('reconcile.save', '대조 저장')}</Button>)}
            </Actions>
            {/* 줄 합계가 총액과 1 넘게 다르면 줄 저장은 잠긴다(서버 TOTAL_MISMATCH 와 같은 기준 — 서버는 안전망).
                예비 버튼은 두지 않는다 — 길은 위 ① «이 총액으로 확정» 하나다(§8-6 A-2). */}
            {(totals.blocked || totalMismatch) && (
              <Muted style={{ display: 'block', marginTop: 10, color: '#B45309' }}>
                {t('reconcile.step2.blocked', 'The lines add up to {{c}}, {{d}} away from the total — fix the lines, or use «Confirm this total» above.', {
                  c: `${currencySym} ${totals.computed.toFixed(2)}`,
                  d: `${currencySym} ${Math.abs(totals.diff ?? totalMismatch?.diff ?? 0).toFixed(2)}`,
                })}
              </Muted>
            )}
            {!totals.blocked && totals.diff != null && Math.abs(totals.diff) >= 0.005 && (
              <Muted style={{ display: 'block', marginTop: 10, color: '#B45309' }}>
                {t('reconcile.total.rounding', '반올림 조정 {{d}} 로 적은 총액에 맞춥니다', {
                  d: `${totals.diff > 0 ? '+' : '-'}${currencySym} ${Math.abs(totals.diff).toFixed(2)}`,
                })}
              </Muted>
            )}
          </Panel>
        </Split>

        {confirmClear && (
          <CommonModal isOpen onClose={() => setConfirmClear(false)} size="small"
            title={t('reconcile.step1.clearTitle', 'Confirm the total only?')}
            footer={<>
              <ModalButton onClick={() => setConfirmClear(false)}>{t('reconcile.cancel', '취소')}</ModalButton>
              <ModalButton variant="primary" disabled={saving} onClick={() => { setConfirmClear(false); save(true); }}>
                {t('reconcile.step1.confirm', 'Confirm this total (lines later)')}
              </ModalButton>
            </>}>
            <p style={{ fontSize: 14, color: '#0A2540', margin: 0, lineHeight: 1.6 }}>
              {t('reconcile.step1.clearBody', '{{n}} saved line prices will be cleared and will not affect cost.', { n: savedLineCount })}
            </p>
          </CommonModal>
        )}

        {alert && (
          <AlertDialog
            isOpen
            title={alert.title}
            message={alert.message}
            onClose={() => setAlert(null)}
          />
        )}

        <ReceivePayModal
          open={payOpen}
          mode="pay"
          po={{
            id: po.id, po_number: po.po_number, total_amount: po.total_amount, seller_name: po.seller_name,
            payable_amount: po.payable_amount, payable_basis: po.payable_basis,
            invoice_total: po.invoice_total, invoice_reconciled_at: po.invoice_reconciled_at,
            external_invoice_url: po.external_invoice_url,
          }}
          invoiceId={po.trade_invoice_id}
          buyerIsRestaurant={(po.entity_type || 'restaurant') === 'restaurant'}
          onClose={() => setPayOpen(false)}
          onDone={({ drawerSkipped }) => {
            setPayOpen(false);
            if (drawerSkipped) {
              setAlert({
                title: t('pay.drawerSkipped.title', 'Recorded without a drawer movement') as string,
                message: t('pay.drawerSkipped.desc', 'No shift is open, so this was not recorded as a cash withdrawal from the drawer.') as string,
              });
            }
            load();
          }}
        />
      </Content>
    </Container>
  );
};

export default InvoiceReconcilePage;
