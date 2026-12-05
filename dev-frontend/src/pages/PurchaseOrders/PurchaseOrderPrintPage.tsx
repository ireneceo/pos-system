/**
 * Purchase Order Print Page — Sprint 6 (2026-04-27).
 *
 * Renders a printable A4-friendly view of a PO.
 * Triggers window.print() automatically once data loads.
 * No PDF dependency — relies on browser print + @media print CSS.
 */
import React, { useEffect, useState } from 'react';
import { getCurrencySymbol } from '../../utils/currency';
import styled from 'styled-components';
import { useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAuthToken } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';
import { withOwnerPoScope } from '../../utils/ownerPoScope';
import { isRealSupplierSku, supplierFacingName, supplierDateText, SUPPLIER_DATE_TZ } from '../../utils/poShare';
import { lineQtyText } from '../../utils/unitConversion';

interface POItem {
  id: number;
  ingredient_id: number;
  description: string | null;
  quantity_ordered: number | string;
  quantity_received: number | string;
  unit: string | null;
  base_quantity?: number | string | null;   // 주문 시점 용량 스냅샷(2026-09-11)
  base_unit?: string | null;
  unit_price: number | string;
  line_total: number | string;
  ingredient?: { id: number; name: string; unit: string };
  /**
   * 공급업체 자기 판매품목 정체성(백엔드 utils/sellerProductIdentity 가 붙여준다).
   * 매핑이 없는 라인·브랜드/푸드코트 판매자는 null → 내부명으로 폴백한다.
   */
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  ingredient_name?: string | null;
}
interface PODetail {
  id: number;
  po_number: string;
  status: string;
  entity_type: string;
  entity_id: number;
  seller_type: string;
  seller_entity_id: number | null;
  seller_name?: string | null;
  subtotal: number | string;
  total_amount: number | string;
  tax_amount: number | string;
  currency: string;
  expected_delivery_date: string | null;
  delivery_address: string | null;
  notes: string | null;
  created_at: string;
  submitted_at: string | null;
  items: POItem[];
  buyer?: { name?: string; email?: string };
  tracking_info?: any;
}

const PrintRoot = styled.div`
  background: white;
  color: #0A2540;
  padding: 32px;
  max-width: 800px;
  margin: 0 auto;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  /**
   * 🔴 2026-08-31 Irene: "PDF도 다음 장 2번째 장부터 맨 위로 들러붙어. 여백이 들어가야 하는 거
   *   아니야? 페이지 잘 나눠야지"
   *   원인: 여백을 컨테이너 padding 으로만 줬다. padding 은 **첫 페이지 콘텐츠 박스에만** 걸려서
   *   2페이지부터는 종이 맨 위에 붙는다. 종이 여백은 @page 의 margin 이 유일한 정답이다.
   *   ⚠ 이 주석 안에 백틱을 쓰면 styled 템플릿 리터럴이 그 자리에서 닫혀 파일이 깨진다(실제로 겪음).
   */
  @page {
    size: A4;
    margin: 14mm 12mm;
  }

  @media print {
    /* 여백은 @page 가 준다. 여기서 padding 을 또 주면 첫 장만 더 들어가 어긋난다. */
    padding: 0;
    max-width: 100%;
    margin: 0;
  }
`;

const HeaderRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  border-bottom: 2px solid #0A2540;
  padding-bottom: 16px;
  margin-bottom: 24px;
`;

const Heading = styled.h1`
  font-size: 26px;
  margin: 0;
  letter-spacing: 1px;
  color: #0A2540;
`;

const Subhead = styled.div`
  font-size: 13px;
  color: #4B5563;
  margin-top: 4px;
`;

const KvBox = styled.div`
  text-align: right;
  font-size: 13px;
  color: #4B5563;
  & strong { color: #0A2540; display: block; font-size: 14px; }
`;

const TwoCol = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  margin-bottom: 24px;
`;

const InfoBox = styled.div`
  border: 1px solid #C7CED6;
  padding: 12px 16px;
  border-radius: 8px;
  & .lbl { font-size: 11px; color: #4B5563; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
  & .val { font-size: 14px; color: #0A2540; margin-top: 4px; }
`;

const Table = styled.table`
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 24px;
  font-size: 13px;
  th, td { padding: 10px 12px; border-bottom: 1px solid #C7CED6; text-align: left; }
  th { background: #F9FAFB; font-weight: 600; color: #4B5563; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; }
  td.num, th.num { text-align: right; font-feature-settings: 'tnum'; }

  /* 2026-08-31 — 여러 장으로 넘어갈 때 읽을 수 있게.
     ①머리글을 매 장 반복(2장부터 무슨 칸인지 모르던 것) ②한 품목 줄이 장 경계에서 잘리지 않게. */
  @media print {
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th { background: #F9FAFB !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
`;

const Totals = styled.div`
  display: flex;
  justify-content: flex-end;
  margin-bottom: 24px;
  & > div {
    width: 280px;
  }
  & .row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
  & .row.total { border-top: 2px solid #0A2540; padding-top: 8px; margin-top: 8px; font-size: 16px; font-weight: 700; }

  /* 합계 블록이 장 경계에서 쪼개지면 금액을 못 읽는다 — 통째로 다음 장으로 넘긴다. */
  @media print { break-inside: avoid; page-break-inside: avoid; }
`;

const NoPrint = styled.div`
  @media print { display: none; }
  margin-bottom: 16px;
  display: flex;
  gap: 8px;
  justify-content: center;
`;

const PrintBtn = styled.button`
  padding: 8px 18px;
  background: #635BFF;
  color: white;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  &:hover { opacity: 0.9; }
`;

const SecBtn = styled.button`
  padding: 8px 18px;
  background: white;
  color: #0A2540;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
`;

// 인쇄물에도 코드(MYR)가 아니라 기호(RM) — Irene 「MYR 안쓴다니까. RM이라고」 (2026-09-17)
const formatMoney = (v: number | string | null | undefined, ccy = 'MYR') => {
  const sym = getCurrencySymbol(ccy);
  if (v == null || v === '') return `${sym} 0.00`;
  const n = Number(v);
  if (!Number.isFinite(n)) return `${sym} 0.00`;
  return `${sym} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface PrintPageProps {
  /**
   * 공급업체 전용 경로(`/pos/supplier/orders/:id/print`)에서 켠다.
   * 판매자 모드를 **경로로 강제**한다 — 쿼리 파라미터에만 맡기면 `?as=seller` 가 빠진 접근이
   * 구매자 엔드포인트를 때려 403 화면이 된다. (2026-08-27)
   */
  forceSellerView?: boolean;
}

const PurchaseOrderPrintPage: React.FC<PrintPageProps> = ({ forceSellerView = false }) => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  // ?as=seller — BG/FG 수신함에서 print 할 때 seller endpoint 사용.
  // 공급업체는 전용 경로가 forceSellerView 로 강제한다(쿼리 없이도 판매자 모드).
  const isSellerView = forceSellerView || searchParams.get('as') === 'seller';
  const { t } = useTranslation('purchaseOrders');
  const { user } = useAuth();
  const poRole = user?.role; // 오너는 고른 소유 매장 범위로 조회 (utils/ownerPoScope)
  const [data, setData] = useState<PODetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = getAuthToken();
        const url = isSellerView ? `/api/seller-orders/${id}` : withOwnerPoScope(`/api/purchase-orders/${id}`, poRole);
        const r = await fetch(url, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const d = await r.json();
        if (cancelled) return;
        if (!r.ok || !d.success) {
          setError(d?.message || 'Failed to load purchase order');
          return;
        }
        setData(d.data);
      } catch (err) {
        if (!cancelled) setError('Network error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id, isSellerView, poRole]);

  // Auto-trigger print once data loaded (small delay so DOM is painted)
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => {
      try { window.print(); } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(timer);
  }, [data]);

  if (loading) {
    return <PrintRoot>{t('print.loading', 'Loading…')}</PrintRoot>;
  }
  if (error || !data) {
    return <PrintRoot>{error || t('print.notFound', 'Not found')}</PrintRoot>;
  }

  const ccy = data.currency || 'MYR';
  const items = Array.isArray(data.items) ? data.items : [];

  return (
    <PrintRoot>
      <NoPrint>
        <PrintBtn onClick={() => window.print()}>{t('print.printButton', 'Print')}</PrintBtn>
        <SecBtn onClick={() => window.history.back()}>{t('print.back', 'Back')}</SecBtn>
      </NoPrint>

      <HeaderRow>
        <div>
          <Heading>{t('print.title', 'PURCHASE ORDER')}</Heading>
          <Subhead>{data.po_number}</Subhead>
        </div>
        <KvBox>
          <strong>{data.status.toUpperCase()}</strong>
          {/* 발주일 = 보낸 시각(submitted_at). 장바구니에 담은 시각(created_at)은 발주일이 아니다 — 안 보낸 초안만 그걸로 (2026-09-21 Irene) */}
          <div>{t('print.orderDate', 'Order date')}: {supplierDateText(data.submitted_at || data.created_at)}</div>
        </KvBox>
      </HeaderRow>

      <TwoCol>
        <InfoBox>
          <div className="lbl">{t('print.buyer', 'Buyer')}</div>
          <div className="val">{data.buyer?.name || `${data.entity_type} #${data.entity_id}`}</div>
          {data.delivery_address && (
            <div style={{ marginTop: 8, fontSize: 12, color: '#4B5563' }}>
              {data.delivery_address}
            </div>
          )}
        </InfoBox>
        <InfoBox>
          <div className="lbl">{t('print.seller', 'Seller')}</div>
          <div className="val">
            {data.seller_name
              || (data.seller_type === 'system_admin' ? 'POS Catalog' : '')
              || `${data.seller_type}${data.seller_entity_id ? ' #' + data.seller_entity_id : ''}`}
          </div>
          {data.expected_delivery_date && (
            <div style={{ marginTop: 8, fontSize: 12, color: '#4B5563' }}>
              {t('print.expectedDelivery', 'Expected delivery')}: {supplierDateText(data.expected_delivery_date)}
            </div>
          )}
        </InfoBox>
      </TwoCol>

      <Table>
        <thead>
          <tr>
            <th>{t('print.item', 'Item')}</th>
            <th>{t('print.sku', 'SKU')}</th>
            <th className="num">{t('print.qty', 'Qty')}</th>
            <th className="num">{t('print.unitPrice', 'Unit Price')}</th>
            <th className="num">{t('print.lineTotal', 'Line Total')}</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr><td colSpan={5} style={{ textAlign: 'center', color: '#6B7280' }}>—</td></tr>
          ) : items.map(it => {
            const lt = it.line_total != null
              ? Number(it.line_total)
              : Number(it.quantity_ordered) * Number(it.unit_price);
            // 이 문서는 **공급업체가 받는 문서**다 → 공급업체 자기 판매품목명·SKU 만 쓴다.
            // 🔴 2026-08-31 Irene: "공급업체에게 보내는 건데 우리 이름 저장한 것까지 보낼 필요 있어?"
            //   그전에는 이름이 다를 때 'Buyer ref: 우리내부명' 을 아래 줄에 병기했다. 받는 쪽엔
            //   쓸모없고(자기 창고엔 그 이름이 없다) 우리 내부 명명 규칙만 노출된다 → 제거.
            //   같은 원칙: 왓츠앱/메일 공유(utils/poShare) · 거래 인보이스 · 발주 알림 메일.
            //   매핑 없는 라인(외부 판매자·옛 발주)만 내부명으로 폴백한다(빈칸 방지).
            const internalName = it.ingredient_name || it.ingredient?.name || it.description || `#${it.ingredient_id}`;
            // 2026-09-11 Irene — 공급업체 상품 이름은 저장된 그대로(New Seoul Mart 만 «영어(한글)»), 연결 없는 줄의 우리 재고 이름만 한글을 뗀다.
            //   수량은 「1 kg X 2pack 발주할 때 내역은 이렇게」 — «10 kg × 2 carton» (규격 «1 kg/pack» 은 상품 정보에만)
            const mainName = it.seller_product_name || supplierFacingName(internalName);
            return (
              <tr key={it.id}>
                <td>
                  {mainName}
                </td>
                {/* 우리 자동채번(SP-…)은 공급업체가 모르는 번호라 숨긴다 — utils/poShare 와 같은 규칙 */}
                <td>{isRealSupplierSku(it.seller_product_sku) ? it.seller_product_sku : '—'}</td>
                <td className="num">{lineQtyText(it, it.quantity_ordered, it.ingredient?.unit)}</td>
                <td className="num">{formatMoney(it.unit_price, ccy)}</td>
                <td className="num">{formatMoney(lt, ccy)}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <Totals>
        <div>
          <div className="row">
            <span>{t('print.subtotal', 'Subtotal')}</span>
            <span>{formatMoney(data.subtotal, ccy)}</span>
          </div>
          <div className="row">
            <span>{t('print.tax', 'Tax')}</span>
            <span>{formatMoney(data.tax_amount, ccy)}</span>
          </div>
          <div className="row total">
            <span>{t('print.total', 'Total')}</span>
            <span>{formatMoney(data.total_amount, ccy)}</span>
          </div>
        </div>
      </Totals>

      {data.notes && (
        <InfoBox>
          <div className="lbl">{t('print.notes', 'Notes')}</div>
          <div className="val" style={{ whiteSpace: 'pre-wrap' }}>{data.notes}</div>
        </InfoBox>
      )}

      {data.tracking_info?.carrier_name && (
        <div style={{ marginTop: 16, padding: 12, background: '#F9FAFB', borderRadius: 8, fontSize: 12, color: '#4B5563' }}>
          <strong style={{ color: '#0A2540' }}>{t('print.tracking', 'Tracking')}: </strong>
          {data.tracking_info.carrier_name}
          {data.tracking_info.tracking_number && ` · ${data.tracking_info.tracking_number}`}
          {data.tracking_info.estimated_arrival && ` · ETA ${data.tracking_info.estimated_arrival}`}
        </div>
      )}

      <div style={{ marginTop: 32, paddingTop: 16, borderTop: '1px solid #C7CED6', textAlign: 'center', fontSize: 11, color: '#6B7280' }}>
        {t('print.generated', 'Generated')} {new Date().toLocaleString('en-GB', { timeZone: SUPPLIER_DATE_TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
      </div>
    </PrintRoot>
  );
};

export default PurchaseOrderPrintPage;
