/**
 * NewPurchaseOrderPage — 발주 풀스크린 페이지 (POS Terminal 패턴, 2026-04-29 재설계).
 *
 * Layout:
 *   ┌─────────────────────────────────────────────────────────┐
 *   │ Header — 새 주문 [Submit]                                │
 *   ├──────────────────────────────────────┬──────────────────┤
 *   │ Tab: 내 재료 / 공급업체 상품          │  Cart            │
 *   │ Filter: search + supplier + 카테고리  │                  │
 *   ├──────────────────────────────────────┤   row × N        │
 *   │   상품 카드 그리드                     │                  │
 *   │   (POS terminal 패턴 — 클릭=cart 추가) │   total + submit │
 *   └──────────────────────────────────────┴──────────────────┘
 *
 *   Tab 1: 내 재료 (매핑 ingredient — 카테고리 chip)
 *   Tab 2: 공급업체 상품 (active contract supplier 카탈로그 — 카테고리 + supplier 필터)
 *   카드 클릭 = cart 추가. 카탈로그 클릭 시 ingredient 자동 생성 + 매핑.
 *   Submit → POST /purchase-orders/bulk → vendor 별 PO 자동 생성.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Header, Title, HeaderRight } from '../../components/UI/PageComponents';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { poCartStorageKey, poCartNamespacedKey, hydratePoCart } from '../../utils/poCart';
import { useTabParam } from '../../hooks/useTabParam';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import DateField from '../../components/Common/DateField';
import { useAuth } from '../../contexts/AuthContext';
import { isOwnerRole, getOwnerPoRestaurantId, setOwnerPoRestaurantId, withOwnerPoScope } from '../../utils/ownerPoScope';
import { getAuthToken } from '../../utils/auth';
import { isStockActive } from '../../utils/activeStock';
import useIsPhone from '../../hooks/useIsPhone';
import FilterSheetButton from '../../components/UI/FilterSheetButton';
import OverflowMenu, { type OverflowMenuItem } from '../../components/UI/OverflowMenu';
import { IconButton } from '../../components/UI/TableComponents';
import { effectiveDeliveryFee, amountToFreeDelivery } from '../../utils/deliveryFee';
import DeliveryTermsText from '../../components/Common/DeliveryTermsText';
import BottomNoticeSpacer from '../../components/Common/BottomNoticeSpacer';
import SupplierOptionModal, { SupplierOptionGroup, SelectedOption } from './SupplierOptionModal';
import { useManagerAccess } from '../../hooks/useManagerAccess';
import ConnectSellerModal from '../../components/Common/ConnectSellerModal';
import SearchableSelect from '../../components/Common/SearchableSelect';
import ConfirmDialog from '../../components/Common/ConfirmDialog';
import OrderOnlineLink from '../../components/Common/OrderOnlineLink';
import { Modal as UIModal } from '../../components/UI/Modal';
import OrderCutoffBadge, { useMinuteNow } from '../../components/PurchaseOrders/OrderCutoffBadge';
import OrderCutoffSummary from '../../components/PurchaseOrders/OrderCutoffSummary';
import { useParSuggestions, ParSuggestionsBadge, ParSuggestionsPanel } from '../../components/PurchaseOrders/ParSuggestions';
import type { OrderWindows } from '../../utils/orderCutoff';
import { useStore } from '../../contexts/StoreContext';
import { qtyStepForUnit, parseMinOrderQty, formatQuantity, sellerOrderUnitOf, sellerSpecText, defaultLinkConversion, minQtyOf, minOrderViolationText, inactiveSellerProductText, buyBasisOf, buyBasisStockText, type OrderMode } from '../../utils/unitConversion';

type SellerType = 'system_admin' | 'brand' | 'foodcourt' | 'supplier';

interface SellerOpt {
  id: number;
  seller_product_id: number;
  seller_type: SellerType;
  seller_entity_id: number | null;
  seller_name: string;
  // 배송 조건 (2026-09-17) — 판매자별 두 숫자. null = 미설정(«무료» 아님)
  seller_min_order_amount?: number | null;
  seller_delivery_fee?: number | null;
  seller_currency?: string | null;
  // 배송 가능 지역 안내 글(2026-09-28 Fable) — 배송비 줄 아래 한 줄로만 보인다. 계산에 넣지 않는다.
  seller_delivery_policy?: string | null;
  // 배송 지역 (2026-10-07 Fable) — 서버가 이 매장 주소의 주(州)로 고른 지역. 없으면 기본 배송비
  seller_delivery_zone?: { id: string; name: string; fee: number | null } | null;
  seller_delivery_zone_reason?: 'no_zones' | 'buyer_location_unknown' | 'no_match' | null;
  // 발주 마감·배송일 (2026-10-27 Fable) — 서버(utils/orderSchedule.js)가 계산한 지난/다음/그다음 마감. null = 일정 없음
  seller_order_windows?: OrderWindows | null;
  unit_price: number;
  unit_conversion: number;
  min_order_quantity: number;
  lead_time_days: number;
  is_preferred: boolean;
  option_groups?: SupplierOptionGroup[];
  has_options?: boolean;
  // 공급업체 판매품목 정체성(공급업체 것) — 내부 재고명(우리 것)과 별개.
  // 백엔드 ?include=sellers 가 SupplierProduct join 으로 채움(공급업체 타입만 값, 아니면 null).
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  // 온라인 주문 주소(외부 공급업체 · 2026-12-30) — 서버 utils/poSellerProductActive 가 싣는다. 없으면 링크가 안 보인다.
  seller_product_order_url?: string | null;
  // 판매자가 이 상품을 껐는가(2026-10-09) — 서버 utils/poSellerProductActive.js 가 싣는다. false 면 담을 수 없다.
  seller_product_active?: boolean;
  // 브랜드 재고 — 이미 들어온 주문을 뺀 뒤 남은 양(2026-11-03 phase2 §5-1 · 서버 utils/sellerStockPool). 브랜드 줄만, 세지 않는 상품은 null.
  seller_stock?: SellerStock | null;
  // 규격·주문방식 (2026-08-30 단위주문). 백엔드 ?include=sellers 가 supplier_products 에서 채운다.
  // order_mode 는 supplier_products 에만 있는 컬럼이라 브랜드·푸드코트 판매자는 'pack' 로 온다.
  seller_unit?: string | null;
  base_quantity?: number;
  // 기준단위(포장) — «10 kg/BOX × 3 BOX» 의 BOX (2026-09-11). 판매 상품 package_unit.
  seller_package_unit?: string | null;
  order_mode?: OrderMode;
}

interface MyIngredientRow {
  id: number;
  name: string;
  unit?: string | null;
  ingredient_category_id?: number | null;
  ingredientCategory?: { id: number; name: string; emoji?: string | null; is_staff_meal?: boolean } | null;
  sellers: SellerOpt[];
  // 판매자가 판매를 중지한 연결(2026-10-09) — sellers 에서 빼고 «판매 중지» 표시에만 쓴다.
  discontinued_sellers?: SellerOpt[];
  // 지금 남아 있는 재고 — "얼마나 남았나"를 보고 발주량을 정하게 목록에 같이 보여준다.
  current_stock?: number | null;
  created_at?: string | null;
  // BG (brands) only — set when this row is a BG ProductIngredient (Stock Item),
  // not a brand ingredient. Carried into the cart so submit can emit product_ingredient_id.
  product_ingredient_id?: number;
  is_product_ingredient?: boolean;
  // 매장이 보는 부모 브랜드의 표준 재료 — 발주는 되지만 공급처 연결/해제는 브랜드 전용(읽기전용).
  is_brand_shared?: boolean;
  // 2026-09-02(P3-②) 레시피 없는 프로덕트 = **그 자체가 재고아이템**(수량이 프로덕트 행에 산다).
  //   재료와 같은 목록에 섞어 보여주되, 담을 때·보낼 때는 이 타깃으로 나간다.
  //   P1 이 서버·컬럼을 열어 뒀는데 이 화면이 재료만 보여줘서 **프로덕트를 살 수가 없었다.**
  product_id?: number;        // RA — products.id
  brand_product_id?: number;  // BG — brand_products.id
}

/** 브랜드 재고 안내 — available_units 는 주문 단위(0 이하 = 브랜드 품절) · policy block = 브랜드가 «보내기 막기» 를 켬 */
interface SellerStock { tracked: boolean; available_units: number; status: 'ok' | 'out'; policy: 'warn' | 'block'; }

/** 브랜드 재고 안내 글씨 — 폰은 12px 이상 */
const StockNoteText = styled.div`
  font-size: 11px;
  margin-top: 2px;
  @media (max-width: 768px) { font-size: 12px; }
`;

/** 브랜드 재고 한 줄 — 카탈로그 카드·내 재고 행·장바구니 줄이 같은 문구(phase2 §5-1) */
const BrandStockNote: React.FC<{ ss?: SellerStock | null; qty?: number; unit?: string | null; t: (k: string, o?: any) => any }> = ({ ss, qty, unit, t }) => {
  if (!ss) return null;
  const u = unit ? ` ${unit}` : '';
  const over = qty != null && qty > Math.max(0, ss.available_units);
  if (ss.status === 'out' || over) {
    const block = ss.policy === 'block';
    const text = ss.status === 'out' && !over
      ? (block ? t('newPo.brandStock.outBlock', 'Out at brand — not accepting now') : t('newPo.brandStock.outWarn', 'Out at brand — order still accepted, brand will restock'))
      : ss.status === 'out'
        ? (block ? t('newPo.brandStock.outBlock', 'Out at brand — not accepting now') : t('newPo.brandStock.outWarn', 'Out at brand — order still accepted, brand will restock'))
        : (block
          ? t('newPo.brandStock.overBlock', { defaultValue: 'Brand accepts up to {{n}}{{u}} right now', n: ss.available_units, u })
          : t('newPo.brandStock.overWarn', { defaultValue: 'Only {{n}}{{u}} at the brand right now — the rest ships when restocked', n: ss.available_units, u }));
    return <StockNoteText style={{ fontWeight: 600, color: block ? '#EF4444' : '#B45309' }}>{text}</StockNoteText>;
  }
  return <StockNoteText style={{ color: '#6B7280' }}>{t('newPo.brandStock.left', { defaultValue: 'Brand stock: {{n}}{{u}} left', n: ss.available_units, u })}</StockNoteText>;
};

interface CatalogRow {
  id: number;
  name: string;
  sku?: string | null;
  unit?: string | null;
  unit_price: number;
  min_order_quantity?: number;
  image_url?: string | null;
  order_url?: string | null;   // 온라인 주문 주소(외부 공급업체)
  category_id?: number | null;
  category_name?: string | null;
  supplier?: { id: number; name: string; seller_type?: 'supplier' | 'brand' | 'foodcourt' } | null;
  already_mapped: boolean;
  mapped_ingredient_id?: number | null;
  has_options?: boolean;
  option_groups?: SupplierOptionGroup[];
  /** 주문 방식 (2026-08-30 단위주문). 카탈로그 응답의 supplier_products 값. 없으면 'pack'. */
  order_mode?: OrderMode;
  base_quantity?: number;
  package_unit?: string | null;
  /** 브랜드 상품 행의 브랜드 재고(phase2 §5-1) */
  seller_stock?: SellerStock | null;
  /** 공급업체가 나에게만 열어 둔 상품(맞춤 제작·견적 · 2026-11-28 docs/TRADE_STRUCTURE.md §2-6) */
  is_exclusive?: boolean;
}

interface CartRow {
  cart_key: string;  // ingredient_id + 옵션 조합 hash (같은 재료 다른 옵션 = 별도 row)
  ingredient_id: number;
  ingredient_name: string;
  ingredient_unit: string;
  selected_seller_id: number;
  quantity: number;
  available_sellers: SellerOpt[];
  selected_options?: SelectedOption[];
  adjusted_unit_price?: number;  // base + 옵션 price_adjustment 합
  // 담을 때의 남은 재고 — 카트에서 "얼마 남았는지 보면서" 수량을 정하려면 필요하다.
  // (2026-08-25 Irene: "재고수량 보면서 발주해야 하는데 장바구니에선 안 보인다")
  current_stock?: number | null;
  // BG (brands) only — set when the source row is a BG ProductIngredient (Stock Item).
  // submit emits { product_ingredient_id, ... } instead of { ingredient_id, ... }.
  product_ingredient_id?: number;
  // 레시피 없는 프로덕트 라인 — submit 이 { product_id } / { brand_product_id } 로 보낸다.
  product_id?: number;
  brand_product_id?: number;
}

// 저장된 장바구니의 매장 메뉴 줄(product_id)은 버린다 — 2026-12-15 매장 메뉴는 발주 대상이 아니다(서버도 400 MENU_NOT_STOCK_ITEM).
//   product_id 는 매장 메뉴만 쓴다(브랜드는 brand_product_id). 옛 줄 하나 때문에 장바구니 전체가 막히지 않게.
const dropMenuCartRow = (r: CartRow | null | undefined): boolean => !!r && !r.product_id;

const PageWrap = styled.div`
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #F9FAFB;

  @media (max-width: 768px) {
    /* 폰 앱 머리줄 = 80px(두 줄) · 주소창이 나타나고 사라지는 만큼은 dvh 로 따라간다 (2026-12-25) */
    height: calc(100vh - 80px);
    @supports (height: 100dvh) { height: calc(100dvh - 80px); }
  }
`;

/* ── 폰 머리줄 한 줄(52px) — 공용 Header 는 전 화면이 쓰므로 여기서만 덮는다.
      2026-12-25 Fable 설계 .claude/fable-design-20261225-po-mobile.md */
const PoHeader = styled(Header)`
  flex-shrink: 0;
  @media (max-width: 768px) {
    flex-direction: row;
    align-items: center;
    min-height: 52px;
    padding: 4px 12px 4px 16px;
    gap: 8px;
  }
`;
const PoTitle = styled(Title)`
  @media (max-width: 768px) {
    flex: 1;
    min-width: 0;
    font-size: 18px;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 360 폭에서 영어 제목이 두 단추에 밀려 «Purchase Or…» 로 잘리지 않게 */
  @media (max-width: 380px) { font-size: 16px; }
`;
const PoHeaderRight = styled(HeaderRight)`
  @media (max-width: 768px) {
    width: auto;
    flex-shrink: 0;
    flex-wrap: nowrap;
    justify-content: flex-end;
    gap: 6px;
  }
`;
const PHONE_HEAD_BTN: React.CSSProperties = { height: 44, minHeight: 44, padding: '0 8px', fontSize: 13, whiteSpace: 'nowrap' };
const TOP_FOLD_KEY = 'po_top_folded';


/** 오너 «어느 매장의 발주인가» 줄 — 헤더와 같은 좌우 여백(32px · 폰 16px) (2026-10-05). */
const OwnerPickBar = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 32px;
  background: white;
  border-bottom: 1px solid #C7CED6;
  flex-shrink: 0;

  @media (max-width: 768px) {
    padding: 6px 16px;
    flex-wrap: nowrap;
    & > span { flex-shrink: 0; }
    & > div { flex: 1; min-width: 0; }
    & input { font-size: 16px; }
  }
`;


/** 우측 카트 폭은 사람이 끌어서 정한다 — 품목명이 길어 기본 380px 로는 늘 모자랐다.
 *  (2026-08-25 Irene: "우측 패널 사이즈를 리사이징 가능하게, 더 넓게 해야 할 때가 많다") */
/**
 * 공급업체 판매품목명에 붙어 있는 **포장 표기**만 뽑는다.
 *   "TK 1000 (A1000) ... (50SETS X 5PKTS/CTN)"  →  "50SETS X 5PKTS/CTN"
 *   "PP SHEET LID 8511 780/850/1000CC (50PCS X 12PKTS)" → "50PCS X 12PKTS"
 * 발주는 팩 단위로 넣는데 매입은 CTN 단위로 오는 일이 많아, "몇 팩이 한 박스인지"를
 * 주문하는 자리에서 바로 봐야 한다. (2026-08-25 Irene 요청)
 * 표기 규칙이 공급업체마다 제각각이라 **해석하지 않고 그대로 보여준다** — 잘못 계산해
 * 틀린 수량을 권하느니, 적힌 것을 정확히 옮기는 편이 안전하다.
 */
const packSpecOf = (sellerProductName?: string | null): string => {
  if (!sellerProductName) return '';
  const parts = String(sellerProductName).match(/\(([^()]*)\)/g) || [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const inner = parts[i].slice(1, -1).trim();
    if (/\d/.test(inner) && /(PKT|PCS|SET|CTN|BOX|ROLL|BTL|PACK|BUNDLE|GRAM)/i.test(inner)) return inner;
  }
  // 괄호 없이 "… | 900ml x 12btl/ctn" 처럼 뒤에 붙는 형태
  const tail = String(sellerProductName).split('|').pop() || '';
  const m = tail.match(/[\w.]+\s*x\s*\d+\s*[A-Za-z]+\s*\/?\s*[A-Za-z]*/i);
  return m && /\d/.test(m[0]) ? m[0].trim() : '';
};

/**
 * 규격 표시 단일 소스 — "5kg/포대" 처럼 1 주문단위에 담긴 양을 보여준다.
 *
 * 판매자가 등록한 구조화 값(base_quantity + seller_unit)을 **먼저** 쓴다.
 * 그 값이 없거나 1 이면 예전 방식(상품 이름에 박힌 "(900ml x 12btl)")으로 떨어진다 —
 * 이름 오염은 규격 필드가 없던 시절의 흔적이라 새로 만들지 않되, 기존 데이터는 계속 읽는다.
 *
 * 무게·부피로 주문하는 상품(order_mode='measure')은 규격이 의미 없다(낱개로 무게를 산다) → 빈 문자열.
 */
const specTextOf = (seller?: Partial<SellerOpt> | null): string => {
  if (!seller) return '';
  if (seller.order_mode === 'measure') return '';
  // 2026-09-11: 구조화 값의 문구는 공용 규칙(«10 kg/BOX»)을 쓴다 — 서버 발주 줄 스냅샷과 같은 답.
  return sellerSpecText(seller) || packSpecOf(seller.seller_product_name);
};

/** 같은 판매자인지 — 판매자 종류 + 번호(연결·상품이 달라도 같은 판매자). */
const sellerIdentityKey = (s: Pick<SellerOpt, 'seller_type' | 'seller_entity_id' | 'seller_name'>) =>
  `${s.seller_type}:${s.seller_entity_id ?? s.seller_name}`;

/**
 * 장바구니 판매자 고르기 글 — 같은 판매자의 상품이 둘 이상이면(규격별 상품 · 2026-10-15 Fable D6)
 * «판매자 · 규격(없으면 판매자 상품명) · 가격», 하나면 지금처럼 «판매자 가격».
 */
const sellerChoiceLabel = (s: SellerOpt, all: SellerOpt[]): string => {
  const price = s.unit_price.toFixed(2);
  const sameSeller = all.filter(o => sellerIdentityKey(o) === sellerIdentityKey(s)).length > 1;
  if (!sameSeller) return `${s.seller_name} ${price}`;
  const spec = specTextOf(s) || s.seller_product_name || '';
  return spec ? `${s.seller_name} · ${spec} · ${price}` : `${s.seller_name} ${price}`;
};

/**
 * 단위당 가격 — 업체 비교의 유일하게 공정한 축.
 * 규격이 다르면(5kg 포대 vs 1kg 봉지) 표시가격끼리는 비교가 안 된다.
 * measure 는 이미 단위당 가격이므로 그대로.
 */
const perUnitPriceOf = (seller?: Partial<SellerOpt> | null): number => {
  if (!seller) return 0;
  const price = parseFloat(String(seller.unit_price)) || 0;
  if (seller.order_mode === 'measure') return price;
  const bq = Number(seller.base_quantity);
  return Number.isFinite(bq) && bq > 0 ? price / bq : price;
};

/**
 * 발주 화면에서 쓰는 **주문 단위** — 발주는 공급업체 기준이다.
 *   Irene 2026-09-07: "발주정보는 공급업체 기준. 발주페이지는 다 포장단위여야 하네"
 * ⛔ 재고 표시(`row.unit` = 취급단위)와 섞지 말 것. 재고는 g 으로 세고 주문은 kg 으로 한다 —
 *    같은 칸에 넣으면 "재고 2000 kg" 같은 거짓말이 된다.
 * 서버도 같은 규칙으로 라인 단위를 정한다(dev-backend/utils/poLineSpec.js sellerOrderLine).
 * 2026-09-11: 포장단위(BOX)가 있으면 그것 — «수량에 포장단위가 붙는거고»(Irene). 규칙 = utils/unitConversion sellerOrderUnitOf.
 */
const orderUnitOf = (sellers?: SellerOpt[] | null, fallbackUnit?: string | null): string => {
  const lead = sellers?.find(s => s.is_preferred) || sellers?.[0];
  return sellerOrderUnitOf(lead, fallbackUnit);
};

/**
 * 단위 설정이 덜 끝난 링크인가 — **판정 기준은 인스펙션 R-SC-007 과 동일**하다.
 *   (dev-backend/scripts/inspection/suites/supply-chain.js)
 * ⛔ 프론트에 별도 판정 로직을 만들지 말 것 — 화면과 검사기가 서로 다른 말을 하게 된다.
 *
 *   measure + 재고가 개수 단위  → 1kg 주문이 재고 +1개로 들어간다 (환산 미확정)
 *   measure + 재고가 연속 단위  → conv 가 단위계수와 맞아야 한다
 *   pack    + 재고가 개수 단위  → conv=1 이 정상 (주문 = 팩 수)
 *   pack    + 재고가 연속 단위  → conv 가 base×단위계수와 맞아야 한다
 */
// ⚠ **차원(질량/부피)을 구분한다.** kg 와 L 은 둘 다 계수 1000 이라 한 표에 담으면
//    `kg ↔ L` 이 want=1 로 "계산됨" 처리되어 통과한다 — 질량↔부피는 밀도를 알아야 하므로
//    기계가 정할 수 없다(2026-08-30 실측: Test Oil kg↔L conv=1 이 조용히 통과하고 있었다).
const UNIT_DIM: Record<string, 'mass' | 'vol'> = { g: 'mass', kg: 'mass', ml: 'vol', l: 'vol' };
const UNIT_FACTOR: Record<string, number> = { g: 1, kg: 1000, ml: 1, l: 1000 };
const dimOf = (u?: string | null) => UNIT_DIM[String(u || '').trim().toLowerCase()];
const isContinuousUnit = (u?: string | null) => !!dimOf(u);
const sameDim = (a?: string | null, b?: string | null) => !!dimOf(a) && dimOf(a) === dimOf(b);
const unitFactor = (u?: string | null) => UNIT_FACTOR[String(u || '').trim().toLowerCase()];

const needsUnitSetup = (seller?: Partial<SellerOpt> | null, stockUnit?: string | null): boolean => {
  if (!seller || !seller.seller_unit || !stockUnit) return false;
  const stockCont = isContinuousUnit(stockUnit);
  const conv = Number(seller.unit_conversion);
  if (!Number.isFinite(conv)) return true;
  if (seller.order_mode === 'measure') {
    if (!stockCont) return true;                       // 개수로 세는데 무게로 주문 = 환산 불가
    if (!sameDim(seller.seller_unit, stockUnit)) return true;   // 질량↔부피 = 사람만 앎
    const want = unitFactor(seller.seller_unit)! / unitFactor(stockUnit)!;
    return Math.abs(conv - want) > 1e-6;
  }
  if (!stockCont) return false;                        // pack × 개수재고 = 정상
  if (isContinuousUnit(seller.seller_unit)) {
    if (!sameDim(seller.seller_unit, stockUnit)) return true;   // 질량↔부피 = 사람만 앎
    const want = Number(seller.base_quantity) * unitFactor(seller.seller_unit)! / unitFactor(stockUnit)!;
    return Math.abs(conv - want) > 1e-6;
  }
  return conv === 1;                                   // 재고는 무게인데 판매 단위가 개수
};

const CART_WIDTH_KEY = 'po_cart_width';
const CART_WIDTH_DEFAULT = 380;
const CART_WIDTH_MIN = 320;
const CART_WIDTH_MAX = 760;

const Layout = styled.div<{ $cartWidth: number }>`
  display: grid;
  grid-template-columns: minmax(0, 1fr) ${p => p.$cartWidth}px;
  gap: 0;
  flex: 1;
  min-height: 0;
  background: #F9FAFB;
  overflow: hidden;

  /* 좁은 화면: 카트에 50vh 를 고정 배분하던 것을 없앤다.
     담기 전 카트는 정보가 0인데 화면 절반을 먹었고, 정작 담아야 할 상품 목록이 눌렸다
     (360×740 실측: 카드 영역 55px — 카드 최소 높이 180px 이라 한 장도 못 들어감).
     이제 본문이 전부 쓰고, 카트는 하단 고정 바 + 접이식 시트로 띄운다. */
  @media (max-width: 1024px) {
    grid-template-columns: minmax(0, 1fr);
    /* 2026-11-10 반응형 점검(R13): 장바구니 띠를 화면 전체 고정(left:0)에서 «이 내용 칸 맨 아래 줄»로 —
       고정이면 목록 마지막 줄과 1024 폭 사이드바 아래(Logout·Reports)를 덮었다. 띠 높이만큼 목록이 줄어든다. */
    grid-template-rows: minmax(0, 1fr) auto;
  }
  /* 폰: 편 장바구니가 이 칸 전체를 덮는 기준 */
  @media (max-width: 768px) { position: relative; }
`;

const MainPane = styled.div`
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid #C7CED6;
  background: white;

  @media (max-width: 1024px) {
    border-right: none;   /* 아래 선은 장바구니 띠의 윗선 하나로 — 두 줄로 겹쳐 보였다 */
  }
`;

const TabBar = styled.div`
  display: flex;
  height: 49px;
  box-sizing: border-box;
  border-bottom: 1px solid #C7CED6;
  background: white;
  flex-shrink: 0;
  @media (max-width: 768px) { height: 45px; }  /* 누르는 곳 44 + 아래 선 1 */
`;

const TabBtn = styled.button<{ $active: boolean }>`
  flex: 1;
  box-sizing: border-box;
  padding: 14px 20px;
  background: transparent;
  border: none;
  border-bottom: 2px solid ${p => p.$active ? '#635BFF' : 'transparent'};
  color: ${p => p.$active ? '#635BFF' : '#4B5563'};
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
  &:hover { color: #635BFF; }
  @media (max-width: 768px) { padding: 0 8px; }
`;

const FilterRow = styled.div`
  display: flex;
  gap: 10px;
  padding: 14px 24px;
  border-bottom: 1px solid #F1F5F9;
  flex-wrap: wrap;
  align-items: center;
  flex-shrink: 0;
  @media (max-width: 768px) { padding: 4px 12px; gap: 8px; flex-wrap: nowrap; }
`;

const SearchBox = styled.input`
  flex: 1;
  min-width: 220px;
  max-width: 280px;
  padding: 9px 14px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 13px;
  outline: none;
  &:focus { border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
  /* 16px 미만이면 아이폰이 누를 때 화면을 확대한다 */
  @media (max-width: 768px) { min-width: 0; max-width: none; height: 44px; font-size: 16px; box-sizing: border-box; }
`;

const FilterSel = styled.select`
  padding: 9px 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 13px;
  background: white;
  cursor: pointer;
  outline: none;
  &:focus { border-color: #635BFF; }
  @media (max-width: 768px) { height: 44px; font-size: 16px; }
`;

/** 폰 Filters 창 안 한 칸(이름 + 고르기) */
const SheetField = styled.label`
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  font-weight: 700;
  color: #4B5563;
`;

// 검색 가능한 고급 셀렉트(SearchableSelect)를 필터 행에서 인라인으로 쓰기 위한 폭 래퍼.
const FilterSelectBox = styled.div`
  width: 200px;
  min-width: 170px;
  flex-shrink: 0;
`;

const CategoryRow = styled.div`
  display: flex;
  gap: 6px;
  padding: 10px 24px 14px;
  overflow-x: auto;
  border-bottom: 1px solid #F1F5F9;
  flex-shrink: 0;
  &::-webkit-scrollbar { height: 4px; }
  &::-webkit-scrollbar-thumb { background: #C7CED6; border-radius: 2px; }
`;

const CategoryChip = styled.button<{ $active: boolean }>`
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid ${p => p.$active ? '#635BFF' : '#C7CED6'};
  background: ${p => p.$active ? '#EEF2FF' : 'white'};
  color: ${p => p.$active ? '#635BFF' : '#1F2937'};
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s;
  &:hover { border-color: #635BFF; }
`;

const ScrollArea = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 18px 24px;
  @media (max-width: 768px) { padding: 8px 12px 12px; }
`;

const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 14px;
`;

// 보기 컨테이너 — 카드 그리드 / 리스트 중 하나. 행 요소(Card ↔ ListRow)만 갈아끼우고
// 안의 내용(뱃지·이름·가격·옵션 버튼)은 그대로 재사용한다(두 벌 유지 금지).
const ItemContainer = styled.div<{ $list: boolean }>`
  ${p => (p.$list
    ? `display: flex; flex-direction: column; border: 1px solid #E6EBF1; border-radius: 8px; overflow: hidden; background: #fff;
       container-type: inline-size; container-name: polist;`
    : `display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px;`)}
`;

// 리스트(행) 보기 — 카드와 같은 데이터를 한 줄로. 많은 품목을 훑을 때 카드보다 빠르다.
const List = styled.div`
  display: flex;
  flex-direction: column;
  border: 1px solid #E6EBF1;
  border-radius: 8px;
  overflow: hidden;
  background: #fff;
`;

const ListRow = styled.button<{ $disabled?: boolean; $actionsWidth?: number; $phone?: boolean }>`
  /* 열과 자식이 1:1 (이름+배지 / 분류·단위 / 공급처 / 가격 / 액션).
     행마다 grid 가 따로라 auto 열은 행별 폭이 달라진다 → 가격·액션은 고정폭으로 정렬을 보장.
     폭 판단은 뷰포트가 아니라 **리스트 컨테이너**(@container) — 이 화면은 우측 카트 패널이
     폭을 먹어서 뷰포트 기준으론 이름 열이 찌그러진다. */
  display: grid;
  /* 분류·단위·재고는 더 이상 별도 열이 아니라 **이름 아래 줄**이다. 예전엔 분류가 열이라
     컨테이너 900px 이하에서 통째로 display:none 됐고(우측 카트 패널 때문에 사실상 항상
     숨김), 이름도 1줄 말줄임이라 긴 상품명이 잘렸다. 열을 하나 줄여 이름에 폭을 준다. */
  grid-template-columns: minmax(0, 2.4fr) minmax(0, 1fr) 96px ${p => p.$actionsWidth || 96}px;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 6px 14px;
  text-align: left;
  background: #fff;
  border: none;
  border-bottom: 1px solid #F1F4F8;
  cursor: ${p => (p.$disabled ? 'default' : 'pointer')};
  opacity: ${p => (p.$disabled ? 0.55 : 1)};
  transition: background 0.15s;
  font-family: inherit;

  &:last-child { border-bottom: none; }
  &:hover { background: ${p => (p.$disabled ? '#fff' : '#F8FAFF')}; }

  /* 좁아지면 공급처를 접는다 (이름·가격·액션 우선). 분류·재고는 이름 아래라 안 사라진다. */
  @container polist (max-width: 680px) {
    grid-template-columns: minmax(0, 1fr) 96px ${p => p.$actionsWidth || 96}px;
  }

  /* 가장 좁을 때만 2줄 */
  @container polist (max-width: 460px) {
    grid-template-columns: minmax(0, 1fr) ${p => p.$actionsWidth || 96}px;
    row-gap: 6px;
  }

  /* 폰(≤768): 글은 왼쪽 칸에 모으고 가격·단추만 오른쪽 — 어느 컨테이너 폭에서도 같다 */
  ${p => (p.$phone ? `
    &&& {
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: 10px;
      row-gap: 0;
      align-items: start;
      min-height: 56px;
      padding: 8px 12px;
    }
  ` : '')}
`;
/** 폰 줄 오른쪽 칸 — 가격 위, 단추 아래 */
const PhoneRowSide = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
`;
const PhonePrice = styled.div`
  font-size: 14px;
  font-weight: 700;
  color: #0A2540;
  white-space: nowrap;
`;
/** 폰: 공급처가 없는 품목 안내 — 두 줄까지 */
const PhoneNoSeller = styled.div`
  font-size: 12px;
  line-height: 1.35;
  color: #92400E;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
`;
/** 이름 칸 = 제목줄(이름+배지) + 정보줄(분류·단위·재고) 2단 */
const ListName = styled.div`
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0;
  @media (max-width: 768px) { padding: 0; }
`;
const ListNameTop = styled.div`
  min-width: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: #0A2540;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  flex-wrap: wrap;
`;
/* 제목은 2줄까지 보여준다 — 한 줄 말줄임이라 긴 상품명이 앞부분만 남던 것 해소 */
const ListNameText = styled.span`
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.35;
  word-break: break-word;
`;
/** 분류 · 단위 · 재고 — 이름 아래, 어느 폭에서도 사라지지 않는다 */
const ListMeta = styled.div`
  min-width: 0;
  font-size: 11.5px;
  color: #6B7C93;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  @media (max-width: 768px) { font-size: 12px; }
`;
/** 공급처(+최소주문) — 두 번째로 접히는 열 */
const ListVendor = styled.div`
  min-width: 0;
  font-size: 12px;
  color: #6B7C93;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  @container polist (max-width: 680px) { display: none; }
`;
const ListPrice = styled.div`
  font-size: 13px;
  font-weight: 700;
  color: #0A2540;
  text-align: right;
  white-space: nowrap;

  @container polist (max-width: 460px) {
    grid-column: 2;
    grid-row: 2;
  }
`;
const ListNoSeller = styled.div`
  font-size: 12px;
  color: #92400E;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  @container polist (max-width: 460px) {
    grid-column: 2;
    grid-row: 2;
  }
`;
const ListActions = styled.div`
  display: flex;
  gap: 6px;
  justify-content: flex-end;
  flex-wrap: wrap;   /* 버튼 2개(옵션+담기)면 좁을 때 세로로 접힌다 */

  @container polist (max-width: 460px) {
    grid-column: 2;
    grid-row: 1;
  }
`;

/** 옵션 버튼 — 카드/리스트가 같은 모양을 쓴다(카드에 인라인으로 박혀 있던 것을 승격). */
const OptionsButton = styled.button`
  padding: 6px 12px;
  border: 1px solid #635BFF;
  border-radius: 8px;
  background: #EEF2FF;
  color: #635BFF;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  align-self: flex-start;
  font-family: inherit;
  white-space: nowrap;
  @media (max-width: 768px) { min-height: 44px; }
`;

/** 리스트 행 썸네일 — 카탈로그 상품 이미지(작게). */
const ListThumb = styled.img`
  width: 26px;
  height: 26px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
  background: #F1F4F8;
  @media (max-width: 768px) { width: 40px; height: 40px; border-radius: 6px; }
`;

const AddToStockButton = styled.button`
  padding: 6px 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: #FFFFFF;
  color: #0A2540;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
`;


const ViewToggle = styled.div`
  display: flex;
  margin-left: auto;   /* 필터 줄 오른쪽 끝 */
  background: #F1F4F8;
  border-radius: 6px;
  padding: 2px;
  flex-shrink: 0;
`;

const ViewBtn = styled.button<{ $active: boolean }>`
  padding: 5px 14px;
  border: none;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
  background: ${p => (p.$active ? '#FFFFFF' : 'transparent')};
  color: ${p => (p.$active ? '#0A2540' : '#4B5563')};
  box-shadow: ${p => (p.$active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none')};
  flex-shrink: 0;
  white-space: nowrap;
`;

const Card = styled.button<{ $disabled?: boolean }>`
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 10px;
  padding: 12px;
  text-align: left;
  cursor: ${p => p.$disabled ? 'default' : 'pointer'};
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-family: inherit;
  transition: all 0.15s;
  position: relative;
  opacity: ${p => p.$disabled ? 0.85 : 1};
  user-select: none;

  &:hover {
    ${p => p.$disabled ? '' : `
      border-color: #635BFF;
      box-shadow: 0 4px 14px rgba(99, 91, 255, 0.12);
      transform: translateY(-1px);
    `}
  }
`;

const ProductImage = styled.div`
  width: 100%;
  aspect-ratio: 4 / 3;
  border-radius: 6px;
  overflow: hidden;
  background: #F1F4F8;
  border: 1px solid #F1F5F9;
  margin-bottom: 4px;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
`;

const CardName = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
  line-height: 1.3;
`;

const CardMeta = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const CardPrice = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: #635BFF;
  margin-top: 4px;
`;

const BadgeRow = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  min-height: 18px;
`;

const Badge = styled.span<{ $variant?: 'success' | 'cart' | 'warning' | 'options' | 'brand' | 'foodcourt' | 'shared' }>`
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  background: ${p => {
    switch (p.$variant) {
      case 'success': return '#DCFCE7';
      case 'warning': return '#FEF3C7';
      case 'options': return '#7C3AED';
      case 'brand': return '#EDE9FE';
      case 'foodcourt': return '#FCE7F3';
      case 'shared': return '#F3F4F6';
      default: return '#EEF2FF';
    }
  }};
  color: ${p => {
    switch (p.$variant) {
      case 'success': return '#166534';
      case 'warning': return '#92400E';
      case 'options': return 'white';
      case 'brand': return '#6D28D9';
      case 'shared': return '#4B5563';
      case 'foodcourt': return '#9D174D';
      default: return '#635BFF';
    }
  }};
  @media (max-width: 768px) { font-size: 12px; padding: 1px 7px; }
`;

const Empty = styled.div`
  text-align: center;
  padding: 60px 20px;
  color: #4B5563;
  font-size: 13px;
  line-height: 1.6;
`;

// ── Cart sidebar ──
const CartPane = styled.div<{ $sheetOpen?: boolean }>`
  background: white;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;

  /* ≤1024px = 하단 시트. 접히면 헤더 줄만 보이고, 펼치면 내용만큼 자라되 60vh 를 넘지 않는다
     (펼쳐도 상품 목록 상단이 보여 맥락이 유지된다). 데스크탑 사이드바는 무접촉. */
  @media (max-width: 1024px) {
    position: relative;
    z-index: 30;
    border-top: 1px solid #C7CED6;
    box-shadow: 0 -2px 12px rgba(10, 37, 64, 0.10);
    max-height: ${p => (p.$sheetOpen ? '60vh' : 'auto')};
  }
  /* 폰: 펴면 목록 칸 전체를 덮는다(반씩 나누면 둘 다 못 쓴다) */
  @media (max-width: 768px) {
    ${p => (p.$sheetOpen ? 'position: absolute; inset: 0; height: 100%; max-height: none;' : '')}
  }
`;

/** 하단 시트 헤더 = 접힘 상태의 유일한 표시. 담긴 수·합계가 여기서 즉시 갱신되는 것이
 *  "담겼다"의 피드백이다(카트가 안 보이므로 이 피드백이 없으면 카드를 연타하게 된다).
 *  넓은 화면에서는 기존 CartHeader 가 그대로 쓰이므로 이 버튼은 숨긴다. */
const CartSheetBar = styled.button`
  display: none;

  @media (max-width: 1024px) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    padding: 0 16px;
    border: 0;
    background: white;
    cursor: pointer;
    font-family: inherit;
    text-align: left;
  }
`;

const CartSheetCount = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
`;

const CartSheetBadge = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 11px;
  background: #635BFF;
  color: white;
  font-size: 12px;
  font-weight: 700;
`;

const CartSheetTotal = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 700;
  color: #0A2540;
`;

/** 시트가 접혔을 때 본문(카트 목록·푸터)을 숨긴다. 넓은 화면에서는 항상 보인다. */
const CartBody = styled.div<{ $sheetOpen?: boolean }>`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;

  @media (max-width: 1024px) {
    display: ${p => (p.$sheetOpen ? 'flex' : 'none')};
  }
`;

/** 카트 왼쪽 모서리의 폭 조절 손잡이. 좁은 화면(카트가 아래로 내려가는 배치)에서는 숨긴다. */
const CartResizer = styled.div`
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 7px;
  cursor: col-resize;
  z-index: 5;
  background: transparent;
  &:hover, &:active { background: #635BFF22; }

  @media (max-width: 1024px) {
    display: none;
  }
`;

const CartHeader = styled.div`
  /* 좁은 화면에서는 CartSheetBar 가 헤더 역할을 하므로 숨긴다. */
  @media (max-width: 1024px) {
    display: none;
  }
  height: 49px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  padding: 0 20px;
  border-bottom: 1px solid #C7CED6;
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
  flex-shrink: 0;
`;

const CartScroll = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
  @media (max-width: 768px) { padding: 8px 12px; }
`;

const CartLine = styled.div`
  border-bottom: 1px solid #F1F4F8;
  padding: 8px 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  &:last-child { border-bottom: none; }
`;

const CartLineHead = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(70px, auto) 70px 22px;
  align-items: start;
  gap: 6px;
  /* 폰: 이름·× 윗줄 / 수량·금액 아랫줄 */
  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr) auto 44px;
    & > :nth-child(1) { grid-column: 1 / 3; grid-row: 1; }
    & > :nth-child(2) { grid-column: 1; grid-row: 2; width: 140px; }
    & > :nth-child(3) { grid-column: 2 / 4; grid-row: 2; align-self: center; }
    & > :nth-child(4) { grid-column: 3; grid-row: 1; }
  }
`;

const QtyInput = styled.input`
  width: 100%;
  padding: 5px 6px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 12px;
  text-align: center;
  outline: none;
  &:focus { border-color: #635BFF; }
  @media (max-width: 768px) { height: 44px; font-size: 16px; box-sizing: border-box; }
`;

/*
 * 수량 입력 + 단위 접미. 무게·부피로 주문하는 품목에서 "지금 kg 를 넣고 있다"를
 * 입력칸 안에서 바로 알게 한다 — 뱃지나 안내 모달을 새로 만들지 않는다(2026-08-30 확정 UX).
 */
const QtyWrap = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  /* 단위 자리(--qty-unit)를 뺀 나머지에 숫자 6자리 + 칸 안 위아래 화살표(약 16px)가 들어가게 — 70px 고정이면 100 pack 이 «10» 으로 보인다 */
  width: calc(64px + var(--qty-unit, 6px));
  @media (max-width: 768px) { width: 100%; }
`;

const QtyUnit = styled.span`
  position: absolute;
  right: 7px;
  font-size: 10px;
  font-weight: 600;
  color: #6B7280;
  pointer-events: none;
  @media (max-width: 768px) { font-size: 12px; }
`;

const VendorMini = styled.select`
  width: 100%;
  padding: 6px 8px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 12px;
  background: white;
  outline: none;
  &:focus { border-color: #635BFF; }
  @media (max-width: 768px) { min-height: 44px; font-size: 16px; min-width: 0; }
`;

const RemoveX = styled.button`
  background: transparent;
  border: 1px solid transparent;
  color: #6B7280;
  font-size: 16px;
  cursor: pointer;
  border-radius: 4px;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  &:hover { background: #FEF2F2; color: #DC2626; }
  @media (max-width: 768px) { width: 44px; height: 44px; }
`;

const CartFooter = styled.div`
  border-top: 1px solid #C7CED6;
  padding: 16px 20px;
  background: #F9FAFB;
  flex-shrink: 0;
  @media (max-width: 768px) { padding: 10px 12px; }
`;

const FieldLabel = styled.label`
  font-size: 11px;
  color: #4B5563;
  font-weight: 600;
  display: block;
  margin-bottom: 4px;
  text-transform: uppercase;
  letter-spacing: 0.4px;
`;

const InputBase = styled.input`
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 13px;
  outline: none;
  &:focus { border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
`;

const TotalAmount = styled.div`
  font-size: 22px;
  font-weight: 700;
  color: #0A2540;
`;

const SubmitMeta = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 4px;
`;

const ErrorBox = styled.div`
  background: #FEF2F2;
  border: 1px solid #FCA5A5;
  color: #991B1B;
  font-size: 12px;
  padding: 8px 12px;
  border-radius: 6px;
  margin-bottom: 10px;
`;

const Toast = styled.div`
  position: fixed;
  top: 20px;
  left: 50%;
  transform: translateX(-50%);
  background: #111827;
  color: white;
  padding: 10px 18px;
  border-radius: 8px;
  font-size: 13px;
  z-index: 250;
  box-shadow: 0 8px 24px rgba(0,0,0,0.18);
  @media (max-width: 768px) { top: 88px; max-width: calc(100vw - 32px); box-sizing: border-box; }  /* 앱 머리줄(80px) 뒤에 가려지던 것 */
`;

const sellerKey = (s: { seller_type: string; seller_entity_id: number | null }) =>
  `${s.seller_type}:${s.seller_entity_id ?? 'null'}`;

const NewPurchaseOrderPage: React.FC = () => {
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  // 오너 = 소유 매장 하나를 골라 **그 매장 자격으로** 발주 (2026-10-04 Fable 판정 owner-po-on-behalf ①).
  //   매장 선택이 먼저 — 다매장은 하나 필수(«전체» 없음), 한 곳뿐이면 자동. 발주 주인은 그 매장(그 매장 이력).
  //   서버(middleware/buyerScope)가 매 요청 ownership 을 확인한다. 고른 매장은 목록·대기·상세와 같은 값(utils/ownerPoScope).
  //   오너는 매장이 이미 연결해 둔 재고 품목으로만 발주한다 — 재료 연결·카탈로그 등록은 매장 몫(카탈로그 탭·연결 버튼 숨김).
  const isOwner = isOwnerRole(user?.role);
  // 매니저 «보기만» 이면 false(목록만 봄) · 다른 역할은 늘 true. 서버 표와 같은 묶음(발주=operations|products · 재고 등록=products)
  const { canEdit, canEditAny } = useManagerAccess();
  const canOrder = canEditAny(['operations', 'products']);
  const canStock = canEdit('products');
  const [ownerRestaurants, setOwnerRestaurants] = useState<Array<{ id: number; name: string }>>([]);
  const [ownerRid, setOwnerRidState] = useState<number | null>(() => (isOwner ? getOwnerPoRestaurantId() : null));
  const setOwnerRid = useCallback((id: number | null) => {
    if (id) setOwnerPoRestaurantId(id);
    setOwnerRidState(id);
  }, []);
  useEffect(() => {
    if (!isOwner) return;
    let alive = true;
    fetch('/api/owner/restaurants', { headers: { Authorization: `Bearer ${getAuthToken()}` } })
      .then(r => r.json())
      .then(j => {
        if (!alive) return;
        const list: Array<{ id: number; name: string }> = (Array.isArray(j?.data) ? j.data : []).map((r: any) => ({ id: Number(r.id), name: r.name }));
        setOwnerRestaurants(list);
        const keep = getOwnerPoRestaurantId();
        if (list.length === 1) setOwnerRid(list[0].id);
        else if (!keep || !list.some(r => r.id === keep)) setOwnerRidState(null);
      })
      .catch(() => { if (alive) setOwnerRestaurants([]); });
    return () => { alive = false; };
  }, [isOwner, setOwnerRid]);

  // Buyer entity 결정 — Restaurant Admin / Brand General / Foodcourt General 모두 발주 가능
  const buyerEntity = useMemo(() => {
    const role = user?.role;
    if (!user) return null;
    if (role === 'Restaurant Owner') {
      return ownerRid ? { type: 'restaurants' as const, id: ownerRid } : null;
    }
    if (['Restaurant Admin', 'Staff'].includes(role || '') && user.restaurantId) {
      return { type: 'restaurants' as const, id: user.restaurantId };
    }
    // AuthContext user 객체는 brand_id / foodcourt_id (snake_case) 로 들고 있다(restaurantId 만 camelCase).
    // 예전엔 brandId/foodcourtId (camelCase) 를 읽어 항상 undefined → BG/FG buyerEntity=null →
    // fetchMine 조기 return → "No linked stock items"(stock item 은 owner 단위라 실제론 있는데 안 뜸).
    if (['Brand General', 'Brand Manager'].includes(role || '') && (user as any).brand_id) {
      return { type: 'brands' as const, id: (user as any).brand_id };
    }
    if (['Foodcourt General', 'Foodcourt Manager'].includes(role || '') && (user as any).foodcourt_id) {
      return { type: 'foodcourts' as const, id: (user as any).foodcourt_id };
    }
    return null;
  }, [user, ownerRid]);
  // 기존 코드 호환: restaurantId 변수 (string | number | null)
  const restaurantId = buyerEntity?.id;
  const buyerApiBase = buyerEntity ? `/api/${buyerEntity.type}/${buyerEntity.id}` : null;
  // 2026-06-22 (Irene): 발주 장바구니 영속화. 메모리뿐이라 페이지 이탈 시 담은 내역이 사라지던 문제.
  // buyer 별 localStorage 키에 저장 → 돌아와도 카트 유지. 제출 성공 시 클리어.
  const cartStorageKey = buyerEntity ? poCartStorageKey(buyerEntity.type, buyerEntity.id) : null;

  const [tab, setTab] = useTabParam<'mine' | 'catalog'>('mine');

  // 보기 전환(카드/리스트). 탭마다 따로 기억하고 localStorage 에 남겨, 다시 들어와도 마지막
  // 선택이 그대로 적용된다. 옛 캐시에 값이 없거나 깨져 있어도 'card' 로 안전하게 떨어진다.
  const VIEW_KEY = 'po_view_mode';
  const readViewModes = (): { mine: 'card' | 'list'; catalog: 'card' | 'list' } => {
    const fallback = { mine: 'card' as const, catalog: 'card' as const };
    try {
      const raw = localStorage.getItem(VIEW_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        mine: parsed?.mine === 'list' ? 'list' : 'card',
        catalog: parsed?.catalog === 'list' ? 'list' : 'card',
      };
    } catch {
      return fallback;
    }
  };
  const [viewModes, setViewModes] = useState<{ mine: 'card' | 'list'; catalog: 'card' | 'list' }>(readViewModes);
  const viewMode = viewModes[tab];
  // 폰(≤768)은 리스트 한 가지 — 카드가 1열이라 한 건이 104~147px 를 먹는다. 저장된 보기는 건드리지 않는다.
  const isPhone = useIsPhone();
  const effView = isPhone ? 'list' : viewMode;
  const small = isPhone ? 12 : 11;
  // 폰 «위쪽 접기» — 제목 줄·마감 줄을 숨긴다. 고른 값은 기억한다(기본 펼침).
  const [topFoldSaved, setTopFoldSaved] = useState<boolean>(() => {
    try { return localStorage.getItem(TOP_FOLD_KEY) === '1'; } catch { return false; }
  });
  // 매장을 아직 안 고른 오너는 검색 줄(펼치는 단추)이 없으므로 접지 않는다.
  const folded = isPhone && topFoldSaved && !(isOwner && !ownerRid);
  const setViewMode = (mode: 'card' | 'list') => {
    setViewModes(prev => {
      const next = { ...prev, [tab]: mode };
      try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* 저장 실패해도 화면은 동작 */ }
      return next;
    });
  };
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  // mine 탭 발주처(seller) 필터 — 'type:id' 형식 (예: 'supplier:14', 'brand:1', 'all')
  const [mineSellerFilter, setMineSellerFilter] = useState<string>('all');

  const [myList, setMyList] = useState<MyIngredientRow[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);

  const [catalogList, setCatalogList] = useState<CatalogRow[]>([]);
  const [catalogSuppliers, setCatalogSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [catalogCategories, setCatalogCategories] = useState<Array<{ id: number; name: string; emoji?: string | null }>>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  // 카트 영속화 (Irene): user(AuthContext) 가 첫 렌더에 늦게 오면 cartStorageKey 가 처음엔 null →
  // 그때 빈 카트로 저장돼 기존 카트가 날아가던 버그. 로드-가드 + skipSave 로 "덮어쓰기 wipe" 방지.
  const cartLoadedKeyRef = useRef<string | null>(null);
  const skipCartSaveRef = useRef(false);
  const [cart, setCart] = useState<CartRow[]>(() => {
    try {
      if (!cartStorageKey) return [];
      cartLoadedKeyRef.current = cartStorageKey; // 마운트 시 user 준비됐으면 즉시 로드
      const raw = localStorage.getItem(cartStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(dropMenuCartRow) : [];
    } catch { return []; }
  });
  // key 가 첫 렌더엔 없다가 (user 늦게 로딩) 나중에 생기면 그때 로드.
  useEffect(() => {
    if (!cartStorageKey || cartLoadedKeyRef.current === cartStorageKey) return;
    cartLoadedKeyRef.current = cartStorageKey;
    skipCartSaveRef.current = true; // 이 로드로 인한 setCart 가 빈값 저장을 유발하지 않도록
    try {
      const raw = localStorage.getItem(cartStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setCart(Array.isArray(parsed) ? parsed.filter(dropMenuCartRow) : []);
    } catch { /* keep current */ }
  }, [cartStorageKey]);
  // 저장: 로드 완료된 key 에 한해서만. 로드 직후 1회는 skip (wipe 방지).
  useEffect(() => {
    if (!cartStorageKey || cartLoadedKeyRef.current !== cartStorageKey) return;
    if (skipCartSaveRef.current) { skipCartSaveRef.current = false; return; }
    try { localStorage.setItem(cartStorageKey, JSON.stringify(cart)); } catch { /* quota/serialize 무시 */ }
  }, [cart, cartStorageKey]);
  // 대기중(draft) PO 수 — 헤더에서 staging(Pending POs) 으로 바로 가는 링크 + 카운트.
  const [pendingCount, setPendingCount] = useState(0);
  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    if (isOwner && !ownerRid) { setPendingCount(0); return; }
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(withOwnerPoScope('/api/purchase-orders?status=draft', user?.role), { headers: { Authorization: `Bearer ${token}` } });
        const j = await r.json().catch(() => null);
        if (!cancelled && r.ok && j?.success) setPendingCount(Array.isArray(j.data) ? j.data.length : 0);
      } catch { /* noop */ }
    })();
    return () => { cancelled = true; };
  }, [isOwner, ownerRid, user?.role]);
  const [currencyConfirm, setCurrencyConfirm] = useState<{ message: string; settingsUrl: string } | null>(null);
  // 발주를 보내려면 법인정보가 필요하다(무료 발주 등급). 서버가 **빠진 칸 목록**을 준다 —
  // 「저장 실패」로 끝내지 않고 무엇이 빠졌는지 그대로 보여 주고 그 화면으로 보낸다.
  const [profileIncomplete, setProfileIncomplete] = useState<{ message: string; missing: string[] } | null>(null);
  const [expectedDate, setExpectedDate] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // ── 카트 폭 (사람이 끌어서 정하고, 브라우저에 기억시킨다) ──────────────────────
  // localStorage 는 개인용 편의값이라 실패해도 화면이 정상 동작해야 한다 → 전부 try/catch.
  // 좁은 화면(≤1024px) 하단 카트 시트의 접힘/펼침. 기본 접힘 —
  // 담기 전 카트는 정보가 0이라 화면을 차지할 이유가 없다. 넓은 화면에서는 이 값이 무시된다.
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [cartWidth, setCartWidth] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(CART_WIDTH_KEY);
      const n = raw ? parseInt(raw, 10) : NaN;
      if (Number.isFinite(n)) return Math.min(CART_WIDTH_MAX, Math.max(CART_WIDTH_MIN, n));
    } catch { /* 저장소를 못 읽어도 기본값으로 뜬다 */ }
    return CART_WIDTH_DEFAULT;
  });
  const resizeRef = useRef<{ startX: number; startW: number } | null>(null);

  const onResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizeRef.current = { startX: e.clientX, startW: cartWidth };

    const onMove = (ev: MouseEvent) => {
      const st = resizeRef.current;
      if (!st) return;
      // 왼쪽으로 끌면 넓어진다(카트가 오른쪽에 있으므로 부호를 뒤집는다)
      const next = Math.min(CART_WIDTH_MAX, Math.max(CART_WIDTH_MIN, st.startW + (st.startX - ev.clientX)));
      setCartWidth(next);
    };
    const onUp = () => {
      const st = resizeRef.current;
      resizeRef.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
      if (st) {
        setCartWidth(w => {
          try { window.localStorage.setItem(CART_WIDTH_KEY, String(w)); } catch { /* 기억 못 해도 그만 */ }
          return w;
        });
      }
    };
    document.body.style.userSelect = 'none';   // 끄는 동안 글자가 선택되지 않게
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [cartWidth]);

  const [optionModal, setOptionModal] = useState<{ row: CatalogRow; product: any } | null>(null);
  // Connect mode — mine 탭의 unlinked ingredient 를 catalog 항목과 연결할 때 사용
  // 연결 대상 — 재료 / BG 재고아이템 / 레시피 없는 프로덕트(P3-②) 중 하나.
  // id 는 그 종류의 테이블 id 다(재료 id 가 아니다) — 보내는 키는 kind 로 정한다.
  const [connectTarget, setConnectTarget] = useState<{
    id: number; name: string; unit?: string;
    product_ingredient_id?: number;
    kind?: 'ingredient' | 'product_ingredient' | 'brand_product';   // 'product'(매장 메뉴)는 2026-12-15 닫음
  } | null>(null);
  // unit_conversion 입력 modal — connect 시 1 seller_unit = ? ingredient_unit
  const [conversionModal, setConversionModal] = useState<{
    row: CatalogRow;
    selectedOptions: SelectedOption[];
    adjustedUnitPrice: number;
    qty?: number;
    ingredientUnit: string;
    suggested: number;
    note?: string;
  } | null>(null);

  const buildCartKey = (ingredientId: number, optionIds: number[] = []) =>
    `ing-${ingredientId}` + (optionIds.length ? '-opt-' + [...optionIds].sort((a, b) => a - b).join('-') : '');

  // 한 목록에 재료 · BG 재고아이템 · 레시피 없는 프로덕트가 섞인다. 재료가 아닌 행은
  // 다른 테이블의 id 라 **종류별 네임스페이스 키**로만 구분된다(재료 3번과 프로덕트 3번이
  // 같은 카트 줄로 합쳐지면 엉뚱한 물건을 주문한다). 키를 만드는 곳은 여기 하나뿐이다.
  //   (재고 화면 «카트에 담기» 도 같은 함수 — utils/poCart, 2026-10-09 Fable C-1 #6)
  const namespacedKeyOf = (row: { product_id?: number; brand_product_id?: number; product_ingredient_id?: number }): string | null =>
    poCartNamespacedKey(row);

  useEffect(() => {
    if (!toast) return;
    const tm = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(tm);
  }, [toast]);

  const fetchMine = useCallback(async () => {
    if (!buyerApiBase) return;
    setLoadingMine(true);
    try {
      const token = getAuthToken();
      // BG 의 재고(Stock Items)는 owner_user_id 단위 ProductIngredient 가 단일 소스(브랜드 무관, owner 공유) —
      // 매장의 stock 관리 UI(ProductIngredientsTab)와 동일. 그래서 BG 는 brand Ingredient 목록을 부르지 않는다.
      // (예전엔 /api/brands/{id}/ingredients 를 같이 불러 타 매장 레스토랑 재료가 섞여 보이던 문제.)
      // Restaurant / Foodcourt 는 자기 ingredients 엔드포인트 유지.
      let ingredientRows: MyIngredientRow[] = [];
      if (buyerEntity?.type !== 'brands') {
        const res = await fetch(
          `${buyerApiBase}/ingredients?include=sellers`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const j = await res.json();
        ingredientRows = res.ok && j.success && Array.isArray(j.data) ? j.data : [];
        // 매장이 끈(비활성) 재고아이템은 발주 목록에서 뺀다 — 재고 목록(inventory-core)·브랜드 재료(brand-ingredients)와 같은 규칙
        //   (2026-12-20 Irene «레스토랑에서 재고아이템 비활성화 기능이 없어»). 다시 켜는 곳 = 재고아이템 화면.
        ingredientRows = (ingredientRows as any[]).filter(isStockActive);
      }

      // 매장은 부모 브랜드의 표준 재료도 발주한다 — 브랜드가 정의하고 공급처를 붙여둔 것을
      // 그대로 쓴다(읽기전용). 레시피 화면이 이미 쓰는 병합 패턴과 같은 엔드포인트.
      // docs/BRAND_STOCK_SHARING_DESIGN.md
      let brandSharedRows: MyIngredientRow[] = [];
      if (buyerEntity?.type === 'restaurants') {
        try {
          const bRes = await fetch(
            `/api/restaurants/${buyerEntity.id}/brand-ingredients?include=sellers`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const bJson = await bRes.json();
          const bData: any[] = bRes.ok && bJson.success && Array.isArray(bJson.data) ? bJson.data : [];
          brandSharedRows = bData.map((item): MyIngredientRow => ({
            id: item.id,
            name: item.name,
            unit: item.unit ?? null,
            ingredient_category_id: item.ingredient_category_id ?? null,
            ingredientCategory: item.ingredientCategory ?? null,
            current_stock: item.current_stock != null ? Number(item.current_stock) : null,
            created_at: item.created_at ?? null,
            is_brand_shared: true,
            sellers: (Array.isArray(item.sellerSources) ? item.sellerSources : []).map((s: any): SellerOpt => ({
              id: s.id,
              seller_product_id: s.seller_product_id,
              seller_type: s.seller_type,
              seller_entity_id: s.seller_entity_id ?? null,
              seller_name: s.seller_name,
              unit_price: Number(s.unit_price) || 0,
              unit_conversion: Number(s.unit_conversion) || 1,
              min_order_quantity: Number(s.min_order_quantity) || 1,
              lead_time_days: Number(s.lead_time_days) || 0,
              is_preferred: !!s.is_preferred,
              seller_product_name: s.seller_product_name ?? null,
              seller_product_sku: s.seller_product_sku ?? null,
              seller_product_order_url: s.seller_product_order_url ?? null,
              seller_product_active: s.seller_product_active !== false,
              // 규격 — 빠지면 «팩 값 /g» 처럼 재고 단위로 찍힌다(2026-12-26)
              seller_unit: s.seller_unit ?? null,
              base_quantity: s.base_quantity != null ? Number(s.base_quantity) : 1,
              seller_package_unit: s.seller_package_unit ?? null,
              order_mode: s.order_mode ?? 'pack',
              seller_stock: s.seller_stock ?? null,
              // 배송 조건 — 매장 재료 목록과 같은 칸(2026-11-20 · 빠져 있으면 장바구니가 «판매자 미설정» 으로 보였다)
              seller_min_order_amount: s.seller_min_order_amount ?? null,
              seller_delivery_fee: s.seller_delivery_fee ?? null,
              seller_delivery_policy: s.seller_delivery_policy ?? null,
              seller_delivery_zone: s.seller_delivery_zone ?? null,
              seller_delivery_zone_reason: s.seller_delivery_zone_reason ?? null,
              seller_order_windows: s.seller_order_windows ?? null,
              seller_currency: s.seller_currency ?? null,
            })),
          }));
        } catch { /* brand-shared fetch is additive; ignore failures */ }
      }

      // BG (brands) only — Stock Items = owner-scoped ProductIngredient with a seller-source mapping.
      let productIngredientRows: MyIngredientRow[] = [];
      if (buyerEntity?.type === 'brands') {
        try {
          const piRes = await fetch(
            '/api/product-ingredients?include=sellers',
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const piJson = await piRes.json();
          const piData: any[] = piRes.ok && piJson.success && Array.isArray(piJson.data) ? piJson.data : [];
          // Show ALL of the BG's stock items — linked or not. Unlinked items must appear
          // so the user can connect a supplier to them (the card renders a "Click to connect
          // supplier" prompt for sellers.length === 0). Previously this filtered to linked-only,
          // which hid every stock item until it already had a supplier — a chicken-and-egg that
          // made "My Items" look empty. (Irene 2026-07-05)
          // 꺼진(비활성) 재고아이템은 발주 목록·검색에서 뺀다 — 매장 쪽과 같은 규칙 (2026-12-30 Irene «검색에서는 비활성화된 것들 다 안나와야 해»)
          productIngredientRows = piData
            .filter(isStockActive)
            .map((item): MyIngredientRow => ({
              id: 0,
              name: item.name,
              unit: item.unit ?? null,
              product_ingredient_id: item.id,
              is_product_ingredient: true,
              // 카테고리도 API 가 보내주는 걸 그대로 받는다(product_ingredients 는 category_id/category,
              // ingredients 는 ingredient_category_id/ingredientCategory 로 키 이름만 다르다).
              // 안 받아가서 BG 재고아이템이 전부 "미분류"로 떨어졌고, 카테고리 필터에 미분류 하나만
              // 뜨거나 아예 고를 게 없었다(운영: 286개 전부 카테고리 있는데 0개 노출). Irene 2026-08-24
              ingredient_category_id: item.category_id ?? null,
              ingredientCategory: item.category
                ? { id: item.category.id, name: item.category.name, emoji: item.category.emoji ?? null }
                : null,
              current_stock: item.current_stock != null ? Number(item.current_stock) : null,
              created_at: item.created_at ?? null,
              sellers: (Array.isArray(item.sellers) ? item.sellers : []).map((s): SellerOpt => ({
                id: s.id,
                seller_product_id: s.seller_product_id,
                seller_type: s.seller_type,
                seller_entity_id: s.seller_entity_id ?? null,
                seller_name: s.seller_name,
                unit_price: Number(s.unit_price) || 0,
                unit_conversion: Number(s.unit_conversion) || 1,
                min_order_quantity: Number(s.min_order_quantity) || 1,
                lead_time_days: Number(s.lead_time_days) || 0,
                is_preferred: !!s.is_preferred,
                seller_product_name: s.seller_product_name ?? null,
                seller_product_sku: s.seller_product_sku ?? null,
                seller_product_order_url: s.seller_product_order_url ?? null,
                seller_product_active: s.seller_product_active !== false,
                // 규격 — 빠지면 «팩 값 /g» 처럼 재고 단위로 찍힌다(2026-12-26)
                seller_unit: s.seller_unit ?? null,
                base_quantity: s.base_quantity != null ? Number(s.base_quantity) : 1,
                seller_package_unit: s.seller_package_unit ?? null,
                order_mode: s.order_mode ?? 'pack',
              seller_stock: s.seller_stock ?? null,
              })),
            }));
        } catch { /* BG stock-item fetch is additive; ignore failures */ }
      }

      // 2026-09-02(P3-②) 레시피 없는 프로덕트 = 그 자체가 재고아이템.
      //   서버가 재료 목록과 **같은 모양**(+kind)으로 내려주므로 여기서 필드명을 바꾸지 않는다.
      //   푸드코트는 이 타깃이 없다(프로덕트 재고 개념이 매장·BG 에만 있다) → 부르지 않는다.
      let stockProductRows: MyIngredientRow[] = [];
      //   2026-12-15: 매장은 부르지 않는다 — 매장 메뉴는 발주·재고 대상이 아니다(Irene · .claude/fable-design-20261215-ra-menu-not-stock.md).
      const stockProductsUrl = buyerEntity?.type === 'brands' ? '/api/product-ingredients/stock-products' : null;
      if (stockProductsUrl) {
        try {
          const spRes = await fetch(stockProductsUrl, { headers: { Authorization: `Bearer ${token}` } });
          const spJson = await spRes.json();
          const spData: any[] = spRes.ok && spJson.success && Array.isArray(spJson.data) ? spJson.data : [];
          stockProductRows = spData.map((item): MyIngredientRow => ({
            // 재료 id 와 섞이지 않게 id 는 0 으로 두고 타깃 컬럼으로만 식별한다
            // (BG 재고아이템 행이 이미 쓰는 방식과 같다 — cart_key 가 진짜 식별자다).
            id: 0,
            name: item.name,
            unit: item.unit ?? null,
            ...(item.kind === 'brand_product'
              ? { brand_product_id: item.id }
              : { product_id: item.id }),
            ingredient_category_id: null,
            ingredientCategory: null,
            current_stock: item.current_stock != null ? Number(item.current_stock) : null,
            created_at: item.created_at ?? null,
            sellers: (Array.isArray(item.sellerSources) ? item.sellerSources : []).map((s: any): SellerOpt => ({
              id: s.id,
              seller_product_id: s.seller_product_id,
              seller_type: s.seller_type,
              seller_entity_id: s.seller_entity_id ?? null,
              seller_name: s.seller_name,
              unit_price: Number(s.unit_price) || 0,
              unit_conversion: Number(s.unit_conversion) || 1,
              min_order_quantity: Number(s.min_order_quantity) || 1,
              lead_time_days: Number(s.lead_time_days) || 0,
              is_preferred: !!s.is_preferred,
              seller_product_name: s.seller_product_name ?? null,
              seller_product_sku: s.seller_product_sku ?? null,
              seller_product_order_url: s.seller_product_order_url ?? null,
              seller_product_active: s.seller_product_active !== false,
              // 규격 — 빠지면 «팩 값 /g» 처럼 재고 단위로 찍힌다(2026-12-26)
              seller_unit: s.seller_unit ?? null,
              base_quantity: s.base_quantity != null ? Number(s.base_quantity) : 1,
              seller_package_unit: s.seller_package_unit ?? null,
              order_mode: s.order_mode ?? 'pack',
              seller_stock: s.seller_stock ?? null,
            })),
          }));
        } catch { /* additive — 실패해도 재료 목록은 그대로 준다 */ }
      }

      // 판매자가 끈 상품은 담을 수 없다(서버도 400) — 담기 후보에서 빼고 «판매 중지» 표시용으로만 남긴다.
      const splitDiscontinued = (r: MyIngredientRow): MyIngredientRow => {
        const all = Array.isArray(r.sellers) ? r.sellers : [];
        const off = all.filter(s => s.seller_product_active === false);
        return off.length ? { ...r, sellers: all.filter(s => s.seller_product_active !== false), discontinued_sellers: off } : r;
      };
      setMyList([...ingredientRows, ...brandSharedRows, ...productIngredientRows, ...stockProductRows].map(splitDiscontinued));
    } catch { setMyList([]); }
    finally { setLoadingMine(false); }
  }, [buyerApiBase, buyerEntity]);

  /**
   * «내 재고아이템엔 없지만 공급업체 상품엔 있다» (2026-09-15 Irene 「검색은 되고 … 리스트업 해주는거지」).
   *
   * 카탈로그 탭에 이미 그 목록이 있는데 **탭을 직접 바꿔야만** 보였다 — 내 목록에서 찾다 0건이면
   * 그냥 「없음」으로 끝나서, 살 수 있는 물건을 없는 것으로 알고 나갔다.
   * 여기서 같은 검색어로 카탈로그 건수만 세어 그 자리에 알려 준다(목록은 카탈로그 탭이 그대로 그린다).
   */
  const [catalogPeek, setCatalogPeek] = useState<{ term: string; count: number | null }>({ term: '', count: null });

  const fetchCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const token = getAuthToken();
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (categoryFilter !== 'all') params.set('category_id', categoryFilter);
      if (supplierFilter !== 'all') params.set('supplier_id', supplierFilter);
      const res = await fetch(`/api/supplier-catalog?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const j = await res.json();
      if (res.ok && j.success) {
        setCatalogList(Array.isArray(j.data) ? j.data : []);
        setCatalogSuppliers(j.filters?.suppliers || []);
        setCatalogCategories(j.filters?.categories || []);
      } else {
        setCatalogList([]);
      }
    } catch { setCatalogList([]); }
    finally { setLoadingCatalog(false); }
  }, [search, categoryFilter, supplierFilter]);

  useEffect(() => {
    if (isOwner && tab !== 'mine') { setTab('mine'); return; } // 오너는 카탈로그 탭 없음(주소로 와도)
    if (tab === 'mine') fetchMine();
    else fetchCatalog();
  }, [tab, fetchMine, fetchCatalog, isOwner, setTab]);


  // 다른 화면이 담아 둔 줄(재고 화면 «카트에 담기» 등)은 판매처가 비어 있다 — 내 품목이 오면 채운다 (2026-10-09 Fable C-1 #6).
  //   못 채우면 그 줄은 아래 묶음 계산이 건너뛰어 «Cart (1)» 인데 보이지 않고 보내지지도 않았다.
  useEffect(() => {
    if (!myList.length) return;
    setCart(prev => hydratePoCart(prev, myList));
  }, [myList]);

  // 발주 내역 «추천» 의 «발주 만들기» 가 넘긴 품목·수량(?items=)을 카트에 담는다 (2026-10-09 Fable C-2 공통결함 ①).
  //   예전엔 링크만 넘기고 이 화면이 읽지 않아 제안 수량이 사라졌다. 화면 진입당 1회.
  //   같은 담기를 이 화면 PAR 추천 창(«발주에 담기»)도 쓴다 — addWantedToCart 하나 (2026-11-10 Irene «항목별로 선택해서 PO로»).
  const addWantedToCart = useCallback((wanted: Array<{ ingredient_id?: number; product_ingredient_id?: number; quantity?: number }>) => {
    setCart(prev => {
      let next = [...prev];
      for (const w of wanted) {
        const qty = Number(w.quantity) > 0 ? Number(w.quantity) : 1;
        const m = w.product_ingredient_id
          ? myList.find(r => r.product_ingredient_id === w.product_ingredient_id)
          : myList.find(r => !r.product_ingredient_id && !r.product_id && !r.brand_product_id && r.id === w.ingredient_id);
        if (!m || !m.sellers.length) continue;
        const key = namespacedKeyOf(m) || buildCartKey(m.id);
        if (next.some(r => r.cart_key === key)) {
          next = next.map(r => r.cart_key === key ? { ...r, quantity: Math.max(r.quantity, qty) } : r);
          continue;
        }
        const preferred = m.sellers.find(sl => sl.is_preferred) || m.sellers[0];
        next.push({
          cart_key: key,
          ingredient_id: m.id,
          ingredient_name: m.name,
          ingredient_unit: m.unit || '',
          current_stock: m.current_stock ?? null,
          selected_seller_id: preferred.id,
          quantity: qty,
          available_sellers: m.sellers,
          ...(m.product_ingredient_id ? { product_ingredient_id: m.product_ingredient_id } : {}),
        });
      }
      return next;
    });
  }, [myList]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestedItemsAppliedRef = useRef(false);
  useEffect(() => {
    if (suggestedItemsAppliedRef.current || !myList.length) return;
    const raw = searchParams.get('items');
    if (!raw) return;
    suggestedItemsAppliedRef.current = true;
    let wanted: Array<{ ingredient_id?: number; product_ingredient_id?: number; quantity?: number }> = [];
    try {
      const parsed = JSON.parse(raw.startsWith('%') ? decodeURIComponent(raw) : raw);
      if (Array.isArray(parsed)) wanted = parsed;
    } catch { return; }
    addWantedToCart(wanted);
  }, [myList, searchParams, addWantedToCart]);
  // PAR 추천 창 — 발주 이력·재고 화면과 같은 공용 창. 여기서는 고른 줄을 오른쪽 장바구니에 바로 담는다. 오너는 만들지 않는다.
  const par = useParSuggestions(!isOwner);
  const [parOpen, setParOpen] = useState(false);

  // Deep-link from /restaurant/:id/ingredients — auto-enter connect mode for a specific ingredient.
  useEffect(() => {
    const cid = parseInt(searchParams.get('connect_ingredient_id') || '', 10);
    if (isOwner || !Number.isFinite(cid) || connectTarget?.id === cid) return;
    // Deep-link 진입 — modal 자동 오픈 (catalog 탭 이동 / 자동 검색 prefill 없음)
    const row = myList.find(m => m.id === cid);
    setConnectTarget({ id: cid, name: row?.name || `#${cid}`, unit: row?.unit || '' });
  }, [searchParams, myList, connectTarget, isOwner]);

  const myCategories = useMemo(() => {
    const map = new Map<number, { id: number; name: string; emoji?: string | null }>();
    for (const r of myList) {
      if (r.ingredientCategory) map.set(r.ingredientCategory.id, r.ingredientCategory);
    }
    return Array.from(map.values());
  }, [myList]);

  // 미분류(카테고리 없는 스톡아이템)가 하나라도 있으면 카테고리 필터에 "미분류" 버킷 노출.
  // "Add to My Stock" 으로 카탈로그에서 바로 등록한 항목은 카테고리가 비어 여기 잡힌다.
  const UNCAT = '__uncat__';
  const hasUncategorizedMine = useMemo(
    () => myList.some(r => !r.ingredient_category_id),
    [myList]
  );

  const filteredMy = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ts = (r: MyIngredientRow) => (r.created_at ? new Date(r.created_at).getTime() : 0);
    return myList.filter(r => {
      if (categoryFilter !== 'all') {
        if (categoryFilter === UNCAT) {
          if (r.ingredient_category_id) return false;
        } else if (String(r.ingredient_category_id || '') !== categoryFilter) {
          return false;
        }
      }
      // 발주처 필터 — 해당 seller 매핑된 ingredient만
      if (mineSellerFilter !== 'all') {
        const [t, idStr] = mineSellerFilter.split(':');
        const sid = parseInt(idStr, 10);
        if (!(r.sellers || []).some(s => s.seller_type === t && s.seller_entity_id === sid)) return false;
      }
      if (!q) return true;
      const haystack: string[] = [
        r.name,
        r.unit || '',
        r.ingredientCategory?.name || '',
        ...(r.sellers || []).map(s => s.seller_name || '')
      ];
      return haystack.some(s => s.toLowerCase().includes(q));
    }).sort((a, b) => ts(b) - ts(a)); // 최신 등록 순 (newest first)
  }, [myList, search, categoryFilter, mineSellerFilter]);
  // 내 목록에서 0건일 때만 카탈로그 건수를 센다 — 평소엔 부르지 않는다(검색마다 두 번 부르지 않게).
  useEffect(() => {
    const term = search.trim();
    if (isOwner || tab !== 'mine' || !term || loadingMine || filteredMy.length > 0) {
      if (catalogPeek.count !== null) setCatalogPeek({ term: '', count: null });
      return;
    }
    if (catalogPeek.term === term && catalogPeek.count !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const token = getAuthToken();
        const res = await fetch(`/api/supplier-catalog?search=${encodeURIComponent(term)}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const j = await res.json();
        if (!cancelled) {
          setCatalogPeek({ term, count: res.ok && j.success && Array.isArray(j.data) ? j.data.length : 0 });
        }
      } catch {
        if (!cancelled) setCatalogPeek({ term, count: 0 });
      }
    })();
    return () => { cancelled = true; };
    // filteredMy 는 아래에서 정의되지만 렌더 시점엔 이미 값이 있다(같은 렌더 패스).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, search, loadingMine, filteredMy.length]);


  // mine 탭 발주처(seller) 목록 — myList의 모든 sellers union (중복 제거)
  const mineSellers = useMemo(() => {
    const seen = new Map<string, { key: string; type: string; id: number; name: string; count: number }>();
    for (const r of myList) {
      for (const s of (r.sellers || [])) {
        if (s.seller_entity_id == null) continue;
        const key = `${s.seller_type}:${s.seller_entity_id}`;
        const ex = seen.get(key);
        if (ex) ex.count++;
        else seen.set(key, { key, type: s.seller_type, id: s.seller_entity_id, name: s.seller_name || '—', count: 1 });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [myList]);

  // isInCart / cartQtyOf — 옵션 없는 row 만 빠른 lookup (옵션 있으면 항상 새 row)
  const isInCart = (ingredientId: number) =>
    cart.some(r => r.ingredient_id === ingredientId && (!r.selected_options || r.selected_options.length === 0));
  const cartQtyOf = (ingredientId: number) =>
    cart.filter(r => r.ingredient_id === ingredientId).reduce((s, r) => s + r.quantity, 0);

  // BG Stock Item rows share ingredient_id 0, so the helpers above can't tell them apart.
  // These match by cart_key (`pi-${product_ingredient_id}`) — used ONLY by the BG render path.
  const isInCartByKey = (key: string) => cart.some(r => r.cart_key === key);
  const cartQtyOfByKey = (key: string) =>
    cart.filter(r => r.cart_key === key).reduce((s, r) => s + r.quantity, 0);
  const incCartQtyByKey = (key: string, delta: number = 1) => {
    setCart(prev => prev.map(r => r.cart_key === key ? { ...r, quantity: Math.max(0, r.quantity + delta) } : r));
  };

  // 장바구니 줄의 온라인 주문 주소 — 장바구니는 브라우저에 저장돼 담을 때 값이 남는다. 내 품목 목록의 지금 값을 먼저 쓴다.
  const orderUrlByLink = useMemo(() => {
    const m = new Map<number, string | null>();
    for (const r of myList) for (const s of r.sellers) m.set(s.id, s.seller_product_order_url ?? null);
    return m;
  }, [myList]);

  const addMineToCart = (row: MyIngredientRow) => {
    // 발주처 필터가 활성화돼 있으면 그 seller로 발주. 아니면 preferred → 첫 항목.
    let preferred: SellerOpt | undefined;
    if (mineSellerFilter !== 'all') {
      const [t2, idStr] = mineSellerFilter.split(':');
      const sid = parseInt(idStr, 10);
      preferred = row.sellers.find(s => s.seller_type === t2 && s.seller_entity_id === sid);
    }
    if (!preferred) preferred = row.sellers.find(s => s.is_preferred) || row.sellers[0];
    if (!preferred) {
      setToast(t('newPo.toast.needLink', { name: row.name, defaultValue: '"{{name}}" needs to be linked to a supplier first' }) as string);
      return;
    }
    // BG Stock Item rows share ingredient id 0 — namespace their cart_key by
    // product_ingredient_id so distinct stock items don't collide into one cart row.
    // 레시피 없는 프로덕트(P3-②)도 같은 이유로 네임스페이스를 쓴다.
    const key = namespacedKeyOf(row) || buildCartKey(row.id);
    if (cart.some(r => r.cart_key === key)) {
      setCart(prev => prev.map(r => r.cart_key === key ? { ...r, quantity: r.quantity + 1 } : r));
      return;
    }
    setCart(prev => [...prev, {
      cart_key: key,
      ingredient_id: row.id,
      ingredient_name: row.name,
      ingredient_unit: row.unit || '',
      current_stock: row.current_stock ?? null,
      selected_seller_id: preferred.id,
      quantity: Math.max(1, preferred.min_order_quantity || 1),
      available_sellers: row.sellers,
      ...(row.product_ingredient_id ? { product_ingredient_id: row.product_ingredient_id } : {}),
      ...(row.product_id ? { product_id: row.product_id } : {}),
      ...(row.brand_product_id ? { brand_product_id: row.brand_product_id } : {})
    }]);
    setToast(t('newPo.toast.added', { name: row.name, defaultValue: '"{{name}}" added to cart' }) as string);
  };

  const incCartQty = (ingredientId: number, delta: number = 1) => {
    // 옵션 없는 row 우선
    setCart(prev => {
      const idx = prev.findIndex(r => r.ingredient_id === ingredientId && (!r.selected_options || r.selected_options.length === 0));
      if (idx < 0) return prev;
      return prev.map((r, i) => i === idx ? { ...r, quantity: Math.max(0, r.quantity + delta) } : r);
    });
  };

  // Catalog 카드 본체 클릭 — 옵션 있어도 즉시 cart 추가 (기본값). 옵션 모달은 별도 옵션 버튼.
  const addCatalogToCart = async (row: CatalogRow) => {
    if (!restaurantId) return;
    await ensureIngredientAndAddToCart(row, [], row.unit_price);
  };

  // 양방향 등록 — 카탈로그 상품을 "주문 없이" 내 스톡아이템으로 등록(공급업체 매핑 포함).
  // 등록 후 My Stock Items 탭에 바로 나타나고, 카탈로그 행은 "Linked" 로 전환된다.
  const registerCatalogToStock = async (row: CatalogRow) => {
    if (!buyerApiBase) return;
    await ensureIngredientAndAddToCart(row, [], row.unit_price, undefined, undefined, { stockOnly: true });
  };

  // 카탈로그 상품을 **재고아이템 + 그것을 그대로 파는 메뉴/프로덕트**로 등록(2026-10-15 Fable 설계 D1 — 전엔 P3-② 자체재고).
  // 사온 수량은 재고아이템에 들어오고, 1개 팔리면 재고아이템에서 1개 빠진다(§2-1 «메뉴 = 재고아이템 그대로»).
  // ⛔ 판매가는 사람이 넣는다 — 공급가를 판매가로 복사하지 않는다(마진 0 사고 재발 방지).
  const [newProductModal, setNewProductModal] = useState<{ row: CatalogRow } | null>(null);
  const [newProductForm, setNewProductForm] = useState<{ name: string; price: string; min_stock: string }>({ name: '', price: '', min_stock: '' });
  const [newProductError, setNewProductError] = useState<string | null>(null);
  const [newProductSaving, setNewProductSaving] = useState(false);

  const openNewProductModal = (row: CatalogRow) => {
    setNewProductForm({ name: row.name || '', price: '', min_stock: '' });
    setNewProductError(null);
    setNewProductModal({ row });
  };

  const submitNewProduct = async () => {
    if (!newProductModal || !buyerApiBase) return;
    const row = newProductModal.row;
    const price = parseFloat(newProductForm.price);
    if (!Number.isFinite(price) || price <= 0) {
      setNewProductError(t('newPo.newProduct.priceRequired', 'Enter a selling price greater than 0.') as string);
      return;
    }
    setNewProductSaving(true); setNewProductError(null);
    try {
      const token = getAuthToken();
      const isBG = buyerEntity?.type === 'brands';
      const sellerType = (row.supplier as any)?.seller_type || 'supplier';
      const body: any = sellerType === 'brand' ? { brand_product_id: row.id }
        : sellerType === 'foodcourt' ? { foodcourt_product_id: row.id }
        : { supplier_product_id: row.id };
      body.new_product = {
        name: newProductForm.name.trim() || row.name,
        price,
        unit: row.unit || undefined,
        min_stock: parseFloat(newProductForm.min_stock) || 0,
      };
      // 서버가 재고아이템(없으면 새로·있으면 그대로) + 그것을 그대로 파는 메뉴/프로덕트를 한 번에 만든다(2026-10-15 Fable 설계 D1).
      //   브랜드는 «어느 브랜드가 파는지» 를 밝혀야 매장 카탈로그에 보인다 — 발주 화면의 구매 브랜드.
      if (isBG && buyerEntity?.id) body.brand_id = buyerEntity.id;
      const url = isBG ? '/api/product-ingredients/from-catalog' : `${buyerApiBase}/ingredients/from-catalog`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        setNewProductError(j?.message || (t('newPo.error.registerProduct', 'Failed to register product') as string));
        setNewProductSaving(false);
        return;
      }
      setNewProductModal(null);
      setToast(t('newPo.toast.productRegistered', { name: body.new_product.name, defaultValue: '"{{name}}" registered as a product' }) as string);
      fetchMine();
      fetchCatalog();
      setTab('mine');
    } catch (e: any) {
      setNewProductError(e?.message || (t('common:error.network', 'Network error') as string));
    } finally {
      setNewProductSaving(false);
    }
  };

  const openCatalogOptionModal = (row: CatalogRow) => {
    if (row.option_groups && row.option_groups.length > 0) {
      setOptionModal({ row, product: row });
    }
  };

  const openMineOptionModal = (row: MyIngredientRow) => {
    const preferred = row.sellers.find(s => s.is_preferred) || row.sellers[0];
    if (!preferred?.option_groups || preferred.option_groups.length === 0) return;
    const catalogShape: CatalogRow = {
      id: preferred.seller_product_id,
      name: row.name,
      unit: row.unit,
      unit_price: preferred.unit_price,
      already_mapped: true,
      mapped_ingredient_id: row.id,
      option_groups: preferred.option_groups,
      has_options: true,
      supplier: { id: preferred.seller_entity_id || 0, name: preferred.seller_name }
    };
    setOptionModal({ row: catalogShape, product: catalogShape });
  };

  // 연결 환산 기본값 — «판매자 1 주문단위 = 내 재고 몇 단위» (2026-10-05 Fable 설계 §4-B).
  //   옛 detectConversion 은 기준양을 무시해 «45 g/pack» 을 g 재료에 1 로 연결했다(1팩 입고 = 재고 +1 g).
  //   규칙은 utils/unitConversion `defaultLinkConversion` 하나(서버 deriveLinkConversion 과 같은 답).
  //   무게로 주문(measure)은 기준양 1 — 단위비만 남는다. 변환할 수 없는 조합은 null → 사람이 적는다.
  const detectConversion = (ingredientUnit: string, row: CatalogRow): { auto: number | null; compatible: boolean; note?: string } => {
    const sellerUnit = row.unit || '';
    if (!ingredientUnit || !sellerUnit) return { auto: 1, compatible: true };
    const r = row;
    const base = r.order_mode === 'measure' ? 1 : (Number(r.base_quantity) > 0 ? Number(r.base_quantity) : 1);
    const auto = defaultLinkConversion(base, sellerUnit, ingredientUnit);
    const orderUnit = sellerOrderUnitOf({ seller_unit: sellerUnit, base_quantity: r.base_quantity ?? 1,
      seller_package_unit: r.package_unit, order_mode: r.order_mode }, sellerUnit) || sellerUnit;
    if (auto != null) {
      return { auto, compatible: true, note: auto !== 1 ? `1 ${orderUnit} = ${formatQuantity(auto)} ${ingredientUnit}` : undefined };
    }
    return { auto: null, compatible: false, note: t('unitCompat.diff', '{{a}} ↔ {{b}}: unit mismatch — manual entry required', { a: ingredientUnit, b: orderUnit }) as string };
  };

  // 담기·등록 실패 — 실패 상자는 장바구니 안에만 있어, 폰에서 장바구니가 접혀 있으면 눌러도 무반응처럼 보인다 → 토스트로도 알린다.
  const showAddError = (msg: string) => {
    setError(msg);
    if (isPhone && !cartSheetOpen) setToast(msg);
  };
  const ensureIngredientAndAddToCart = async (row: CatalogRow, selectedOptions: SelectedOption[], adjustedUnitPrice: number, qty?: number, overrideConversion?: number, opts: { stockOnly?: boolean } = {}) => {
    if (!buyerApiBase) return;
    try {
      const token = getAuthToken();
      // BG (brands) 는 ProductIngredient 패밀리 → 전용 endpoint. RA/FC 는 기존 경로 100% 유지.
      const isBG = buyerEntity?.type === 'brands';
      // Seller type 분기 — supplier / brand / foodcourt 모두 동일 endpoint, body 키만 다름
      const sellerType = (row.supplier as any)?.seller_type || 'supplier';
      const body: any =
        sellerType === 'brand' ? { brand_product_id: row.id }
        : sellerType === 'foodcourt' ? { foodcourt_product_id: row.id }
        : { supplier_product_id: row.id };
      // Connect mode — 기존 ingredient 에 매핑만 추가 + unit_conversion 결정
      let autoConvNote: string | null = null;
      if (connectTarget?.id) {
        // 레시피 없는 프로덕트가 대상이면 프로덕트 키로 보낸다(P3-②).
        //   재료 키로 보내면 엉뚱한 재료에 붙거나 새 재료가 생겨 같은 물건이 또 갈라진다.
        if (connectTarget.kind === 'brand_product') {
          body.existing_brand_product_id = connectTarget.id;
        } else if (isBG) {
          body.existing_product_ingredient_id = connectTarget.product_ingredient_id;
        } else {
          body.existing_ingredient_id = connectTarget.id;
        }
        const ingUnit = connectTarget.unit
          || (isBG
              ? myList.find(m => m.product_ingredient_id === connectTarget.product_ingredient_id)?.unit
              : myList.find(m => m.id === connectTarget.id)?.unit)
          || '';
        const sellerUnit = row.unit || '';
        if (overrideConversion != null) {
          body.unit_conversion = overrideConversion;
        } else {
          const conv = detectConversion(ingUnit, row);
          if (conv.auto != null && conv.compatible) {
            body.unit_conversion = conv.auto;
            if (conv.note) autoConvNote = conv.note; // 자동 변환 알림용
          } else {
            // 호환 안 됨 → modal 띄워 사용자 입력 받기
            setConversionModal({ row, selectedOptions, adjustedUnitPrice, qty, ingredientUnit: ingUnit, suggested: 1, note: conv.note });
            return; // 사용자 입력 대기
          }
        }
      }
      const isProductTarget = connectTarget?.kind === 'brand_product';
      const fromCatalogUrl = (isBG || connectTarget?.kind === 'brand_product')
        ? '/api/product-ingredients/from-catalog'
        : `${buyerApiBase}/ingredients/from-catalog`;
      const res = await fetch(fromCatalogUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      const j = await res.json();
      if (!res.ok || !j.success) {
        showAddError(j?.message || (t('newPo.error.addFailed', 'Failed to add') as string));
        return;
      }
      // 프로덕트 타깃이면 서버가 ingredient 대신 product 를 돌려준다(둘 다 id/name/unit 모양).
      const ing = j.data.ingredient || j.data.product;
      const map = j.data.mapping;
      if (!ing || !map) { showAddError(t('newPo.error.unexpected', 'Unexpected response from server') as string); return; }
      // 양방향 등록 — 카탈로그에서 "주문 없이 내 스톡으로만 등록". 카트 담기를 건너뛰고
      // 스톡 목록(mine)·카탈로그(already_mapped 갱신)만 새로고침한다.
      if (opts.stockOnly) {
        setToast(t('newPo.toast.stockRegistered', { name: ing.name, defaultValue: '"{{name}}" added to My Stock Items' }) as string);
        setConnectTarget(null);
        fetchMine();
        fetchCatalog();
        return;
      }
      const seller: SellerOpt = {
        id: map.id,
        seller_product_id: map.seller_product_id,
        seller_type: map.seller_type,
        seller_entity_id: map.seller_entity_id,
        seller_name: row.supplier?.name || 'Supplier',
        unit_price: parseFloat(map.unit_price) || 0,
        unit_conversion: parseFloat(map.unit_conversion) || 1,
        min_order_quantity: map.min_order_quantity || 1,
        lead_time_days: map.lead_time_days || 0,
        is_preferred: !!map.is_preferred,
        // CatalogRow 의 name/sku = 공급업체 판매품목명/SKU(공급업체 것). 카트 부라인 병기용.
        seller_product_name: row.name ?? null,
        seller_product_sku: row.sku ?? null,
        seller_product_order_url: row.order_url ?? null,
        // 규격·주문방식 — 내 품목 목록(서버 ?include=sellers)과 같은 칸. 빠지면 수량 옆 단위가
        //   재고 단위로 떨어져 «4 g · 40.00»(실제는 4 kg)으로 보였다 (2026-12-12 Irene 매장 29 대파).
        seller_unit: row.unit ?? null,
        base_quantity: row.base_quantity ?? 1,
        seller_package_unit: row.package_unit ?? null,
        order_mode: row.order_mode ?? 'pack'
      };
      const optionIds = selectedOptions.map(o => o.option_id);
      // BG: ProductIngredient 패밀리 → mine-tab 과 동일하게 cart_key 를 pi-{id} 로 namespace + row 에 product_ingredient_id 부착.
      // RA/FC: 기존 ingredient 기반 cart_key 유지 (변경 없음).
      const cart_key = (isProductTarget && optionIds.length === 0)
        ? `bprod-${ing.id}`
        : (isBG && optionIds.length === 0)
          ? `pi-${ing.id}`
          : buildCartKey(ing.id, optionIds);
      const baseQty = qty ?? Math.max(1, seller.min_order_quantity);

      const existing = cart.find(r => r.cart_key === cart_key);
      if (existing) {
        setCart(prev => prev.map(r => r.cart_key === cart_key ? { ...r, quantity: r.quantity + baseQty } : r));
      } else {
        setCart(prev => [...prev, {
          cart_key,
          ingredient_id: isBG ? 0 : ing.id,
          ingredient_name: ing.name,
          ingredient_unit: ing.unit || '',
          current_stock: (ing as any).current_stock ?? null,
          selected_seller_id: seller.id,
          quantity: baseQty,
          available_sellers: [seller],
          selected_options: selectedOptions.length ? selectedOptions : undefined,
          adjusted_unit_price: selectedOptions.length ? adjustedUnitPrice : undefined,
          ...(connectTarget?.kind === 'brand_product' ? { brand_product_id: ing.id }
             : isBG ? { product_ingredient_id: ing.id } : {})
        }]);
      }
      if (j.data.connected) {
        const baseMsg = t('newPo.toast.connected', { name: ing.name, defaultValue: '"{{name}}" connected to a supplier ✓' }) as string;
        setToast(autoConvNote ? `${baseMsg} — ${autoConvNote}` : baseMsg);
        setConnectTarget(null);
        fetchMine();
        // Switch back to mine tab so the user sees the now-linked ingredient ready to order
        setTab('mine');
      } else if (j.data.created) {
        setToast(t('newPo.toast.linked', { name: ing.name, defaultValue: '"{{name}}" added to your inventory' }) as string);
        if (tab === 'mine') fetchMine();
      } else {
        setToast(t('newPo.toast.added', { name: ing.name, defaultValue: '"{{name}}" added to cart' }) as string);
      }
    } catch (e: any) {
      showAddError(e?.message || (t('common:error.network', 'Network error') as string));
    }
  };

  const updateRow = (cartKey: string, patch: Partial<CartRow>) => {
    setCart(prev => prev.map(r => r.cart_key === cartKey ? { ...r, ...patch } : r));
  };
  const removeRow = (cartKey: string) => {
    setCart(prev => prev.filter(r => r.cart_key !== cartKey));
  };

  // 담긴 줄의 판매자 통화가 한 가지면 그것이 이 발주의 통화다(서버가 쓰는 값과 같은 기준).
  //   여러 가지면 통화 판정이 성립하지 않으므로 null — computeDeliveryFee 가 규칙을 적용하지 않는다.
  const cartCurrency = useMemo(() => {
    const set = new Set(
      cart.map(r => (r.sellers || []).find(x => x.seller_product_id === r.seller_product_id)?.seller_currency)
        .filter(Boolean) as string[]
    );
    return set.size === 1 ? [...set][0] : null;
  }, [cart]);

  // 셀프픽업 — 판매자 묶음마다 구매자가 고른다(2026-11-20 Fable 설계 §4-4). 체크하면 그 묶음 배송비 0.
  const [pickupBySeller, setPickupBySeller] = useState<Record<string, boolean>>({});

  const groups = useMemo(() => {
    const map = new Map<string, {
      key: string;
      seller_type: SellerType;
      seller_entity_id: number | null;
      seller_name: string;
      items: Array<{ row: CartRow; seller: SellerOpt }>;
      subtotal: number;
      terms: { min_order_amount: number | null; delivery_fee: number | null; currency: string | null };
      delivery_policy: string | null;
      zone_name: string | null;
      zone_reason: string | null;
      order_windows: OrderWindows | null;
    }>();
    for (const row of cart) {
      const seller = row.available_sellers.find(s => s.id === row.selected_seller_id);
      if (!seller) continue;
      const k = sellerKey(seller);
      const effectiveUnitPrice = row.adjusted_unit_price ?? seller.unit_price;
      const lineTotal = effectiveUnitPrice * row.quantity;
      const ex = map.get(k);
      if (ex) { ex.items.push({ row, seller }); ex.subtotal += lineTotal; }
      else map.set(k, {
        key: k, seller_type: seller.seller_type, seller_entity_id: seller.seller_entity_id,
        seller_name: seller.seller_name, items: [{ row, seller }], subtotal: lineTotal,
        // 배송 조건은 판매자 것이라 묶음 단위로 한 번만 들고 있으면 된다 (2026-09-17)
        terms: {
          min_order_amount: seller.seller_min_order_amount ?? null,
          // 배송 지역 (2026-10-07 Fable) — 지역이 골라졌으면 그 지역 배송비가 «유효 배송비». 계산식은 그대로.
          delivery_fee: seller.seller_delivery_zone && seller.seller_delivery_zone.fee != null
            ? seller.seller_delivery_zone.fee
            : (seller.seller_delivery_fee ?? null),
          currency: seller.seller_currency ?? null
        },
        // terms 밖에 둔다 — computeDeliveryFee 가 받는 값은 그대로(안내 글은 계산에 들어가지 않는다)
        delivery_policy: seller.seller_delivery_policy || null,
        zone_name: seller.seller_delivery_zone?.name || null,
        zone_reason: seller.seller_delivery_zone_reason || null,
        // 발주 마감 (2026-10-27) — terms 밖(계산식 무관). 안내 전용
        order_windows: seller.seller_order_windows ?? null
      });
    }
    // 배송비는 **품목 합계가 정해진 뒤** 얹는다(Irene 지정). 저장될 때 진실은 서버 계산값이다.
    return Array.from(map.values()).map(g => {
      // 통화가 다르면 서버가 배송비를 0 으로 저장한다 — 화면도 같은 분기를 태워 어긋나지 않게.
      //   구매자 통화는 이 화면에 없으므로, 담은 줄들이 알려 주는 판매자 통화를 기준으로 본다:
      //   한 발주 안에서 판매자 통화가 서로 다르면 서버가 규칙을 적용하지 않는다.
      const pickup = g.seller_type !== 'system_admin' && !!pickupBySeller[g.key];
      const { fee, rule } = effectiveDeliveryFee(g.subtotal, g.terms, { orderCurrency: cartCurrency, pickup });
      return { ...g, pickup, delivery_fee: fee, delivery_rule: rule,
        to_free: pickup ? null : amountToFreeDelivery(g.subtotal, g.terms), total: g.subtotal + fee };
    });
    // ⚠ cartCurrency 는 **위에서 선언**돼 있어야 한다. 아래에 두면 장바구니가 빈 동안은 멀쩡하다가
    //   («.map» 콜백이 아예 실행되지 않으므로) 첫 품목을 담는 순간 TDZ 로 화면 전체가 죽는다.
    //   2026-09-17 운영 사고: /pos/purchase-orders «Cannot access 'mn' before initialization».
  }, [cart, cartCurrency, pickupBySeller]);

  const grandTotal = useMemo(() => groups.reduce((s, g) => s + g.subtotal + (g.delivery_fee || 0), 0), [groups]);

  // 발주 마감 요약 (2026-10-27 Fable M-4 ①) — 불러온 재고 품목·장바구니의 판매자에서 판매자별 하나씩.
  //   시계는 페이지에 하나(1분) — 배지들은 nowMs 만 받는다. 표시는 매장 시간대.
  const nowMs = useMinuteNow();
  const { operationSettings } = useStore();
  const storeTimeZone = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';
  const cutoffSellers = useMemo(() => {
    const out: Array<{ key: string; name: string; windows: OrderWindows | null }> = [];
    const push = (s: SellerOpt) => { if (s.seller_order_windows) out.push({ key: sellerKey(s), name: s.seller_name, windows: s.seller_order_windows }); };
    for (const r of myList) for (const s of (r.sellers || [])) push(s);
    for (const r of cart) for (const s of (r.available_sellers || [])) push(s);
    return out;
  }, [myList, cart]);

  const submit = async () => {
    if (cart.length === 0) {
      setError(t('newPo.error.empty', 'Cart is empty.') as string);
      return;
    }
    // 최소주문 미달 줄 — 서버가 400 으로 막기 전에 화면에서 먼저 알린다(규칙은 같다 · utils/unitConversion minQtyOf)
    const below = groups.flatMap(g => g.items)
      .filter(({ row, seller }) => { const m = minQtyOf(seller); return m != null && row.quantity < m; })
      .map(({ row, seller }) => ({ description: row.ingredient_name, quantity: row.quantity,
        min: minQtyOf(seller) as number, unit: sellerOrderUnitOf(seller, row.ingredient_unit) }));
    if (below.length) {
      setError(minOrderViolationText(below, t));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const token = getAuthToken();
      // 고른 옵션은 줄마다 번호만 보낸다 — 단가·설명은 서버가 DB 값으로 낸다(2026-10-15 · utils/poLineOptions.js).
      const optionIdsOf = (row: CartRow) => (row.selected_options && row.selected_options.length > 0
        ? { option_ids: row.selected_options.map(o => o.option_id) } : {});
      const groupsBody = groups.map(g => {
        return {
          seller_type: g.seller_type,
          seller_entity_id: g.seller_entity_id,
          items: g.items.map(({ row, seller }) => (
            // 레시피 없는 프로덕트 라인 — 수량이 프로덕트 행에 들어간다(P1 이 연 입고 경로).
            row.product_id
              ? {
                  product_id: row.product_id,
                  ingredient_seller_product_id: seller.id,
                  quantity_ordered: row.quantity,
                  ...optionIdsOf(row)
                }
              : row.brand_product_id
              ? {
                  brand_product_id: row.brand_product_id,
                  ingredient_seller_product_id: seller.id,
                  quantity_ordered: row.quantity,
                  ...optionIdsOf(row)
                }
              : row.product_ingredient_id
              ? {
                  // BG Stock Item (ProductIngredient) — backend accepts product_ingredient_id.
                  product_ingredient_id: row.product_ingredient_id,
                  ingredient_seller_product_id: seller.id,
                  quantity_ordered: row.quantity,
                  ...optionIdsOf(row)
                }
              : {
                  ingredient_id: row.ingredient_id,
                  ingredient_seller_product_id: seller.id,
                  quantity_ordered: row.quantity,
                  ...optionIdsOf(row)
                }
          )),
          expected_delivery_date: expectedDate || null,
          delivery_address: deliveryAddress.trim() || null,
          // 항상 명시해 보낸다 — 같은 판매자 초안에 합쳐질 때 나중 선택이 이긴다(서버 createPurchaseOrderCore)
          ...(g.seller_type !== 'system_admin' ? { delivery_method: g.pickup ? 'pickup' : 'delivery' } : {}),
          notes: null
        };
      });
      // Cart submit (1차) → status='draft' staging. 사용자가 staging 페이지에서 외부 PO 처리 후 일괄 Submit
      const res = await fetch(withOwnerPoScope('/api/purchase-orders/bulk', user?.role), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ groups: groupsBody, auto_submit: false })
      });
      const j = await res.json();
      if (!res.ok || !j.success) {
        if (j?.code === 'BUYER_PROFILE_INCOMPLETE') {
          setProfileIncomplete({ message: j.message || '', missing: Array.isArray(j.missing) ? j.missing : [] });
          return;
        }
        if (j?.code === 'NO_BUYER_CURRENCY' || j?.code === 'CURRENCY_MISMATCH') {
          setCurrencyConfirm({ message: j.message, settingsUrl: j.settingsUrl || '/pos/settings' });
          return;
        }
        if (j?.code === 'BELOW_MIN_ORDER') {
          setError(minOrderViolationText(j?.data?.violations, t));
          return;
        }
        if (j?.code === 'SELLER_PRODUCT_INACTIVE') {
          setError(inactiveSellerProductText(j?.data?.lines, t));
          return;
        }
        setError(j?.message || t('newPo.error.failed', 'Failed to create POs') as string);
        return;
      }
      // 제출 성공 → 카트는 draft PO 로 옮겨졌으므로 비운다(메모리 + localStorage).
      try { if (cartStorageKey) localStorage.removeItem(cartStorageKey); } catch { /* noop */ }
      setCart([]);
      navigate('/pos/purchase-orders/staging');
    } catch (e: any) {
      setError(e?.message || (t('common:error.network', 'Network error') as string));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageWrap>
      {!folded && (
      <PoHeader data-testid="po-header">
        <PoTitle>{t('newPo.title', 'Purchase Order')}</PoTitle>
        <PoHeaderRight>
          <ParSuggestionsBadge count={par.count} onClick={() => setParOpen(o => !o)} compact={isPhone} />
          <ThemedButton variant="outline" onClick={() => navigate('/pos/purchase-orders/staging')} style={isPhone ? PHONE_HEAD_BTN : undefined}>
            {isPhone ? t('newPo.pendingLinkShort', 'Pending') : t('newPo.pendingLink', 'Pending POs')}{pendingCount > 0 ? ` (${pendingCount})` : ''} →
          </ThemedButton>
        </PoHeaderRight>
      </PoHeader>
      )}

      {isOwner && (
        <OwnerPickBar data-testid="po-owner-pick">
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--pos-text-muted, #4B5563)' }}>
            {t('newPo.ownerRestaurant', 'Order for')}
          </span>
          <div style={isPhone ? undefined : { width: 280, maxWidth: '100%' }}>
            <SearchableSelect
              options={ownerRestaurants.map(r => ({ value: r.id, label: r.name }))}
              value={ownerRid}
              onChange={(v) => { const n = Number(v); setOwnerRid(Number.isFinite(n) && n > 0 ? n : null); }}
              placeholder={t('newPo.ownerPickPlaceholder', 'Select a restaurant') as string}
              disabled={ownerRestaurants.length <= 1}
            />
          </div>
        </OwnerPickBar>
      )}
      {parOpen && (
        // 화면 높이가 고정이라(아래 장바구니 칸) 추천 창은 위쪽 절반까지만 차지하고 그 안에서 굴린다
        <div style={{ padding: isPhone ? '8px 12px 0' : '12px 32px 0', maxHeight: '45vh', overflowY: 'auto', flexShrink: 0 }}>
          <ParSuggestionsPanel groups={par.groups} onClose={() => setParOpen(false)} onAddToOrder={addWantedToCart} />
        </div>
      )}
      <OrderCutoffSummary sellers={cutoffSellers} nowMs={nowMs} storeTimeZone={storeTimeZone} compact={isPhone} urgentOnly={folded} />
      {isOwner && !ownerRid ? (
        <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--pos-text-muted, #6B7280)', fontSize: 14 }}>
          {t('newPo.ownerPickFirst', 'Choose which of your restaurants this order is for. It will appear in that restaurant\'s order history.')}
        </div>
      ) : (
      <Layout $cartWidth={canOrder ? cartWidth : 0}>
        <MainPane>
          {!(isPhone && isOwner) && (
          <TabBar>
            <TabBtn $active={tab === 'mine'} onClick={() => { setTab('mine'); setCategoryFilter('all'); setMineSellerFilter('all'); setSearch(''); }}>
              {t('newPo.tabMine', 'My Stock Items')}
            </TabBtn>
            {!isOwner && (
              <TabBtn $active={tab === 'catalog'} onClick={() => { setTab('catalog'); setCategoryFilter('all'); setSupplierFilter('all'); setSearch(''); }}>
                {t('newPo.tabCatalog', 'Supplier Catalog')}
              </TabBtn>
            )}
          </TabBar>
          )}

          {connectTarget && tab === 'catalog' && (
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              gap: 12, padding: '10px 14px', margin: '0 0 12px',
              background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 8,
              fontSize: 13, color: '#92400E'
            }}>
              <div>
                <strong>{t('newPo.connecting', 'Connecting')}:</strong> {connectTarget.name} —{' '}
                {t('newPo.connectHelp', 'click any catalog item below to link this ingredient to a supplier')}
              </div>
              <button
                type="button"
                onClick={() => { setConnectTarget(null); setSearch(''); }}
                style={{ background: 'transparent', border: '1px solid #92400E', color: '#92400E', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
              >
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          )}

          <FilterRow>
            <SearchBox
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('newPo.searchPlaceholder', 'Search products...') as string}
            />
            {isPhone && (tab === 'mine'
              ? (myCategories.length > 0 || hasUncategorizedMine || mineSellers.length > 0)
              : (catalogSuppliers.length > 0 || catalogCategories.length > 0)) && (
              <FilterSheetButton
                data-testid="po-filter-sheet"
                activeCount={(categoryFilter !== 'all' ? 1 : 0) + ((tab === 'mine' ? mineSellerFilter : supplierFilter) !== 'all' ? 1 : 0)}
                onClear={() => { setCategoryFilter('all'); if (tab === 'mine') setMineSellerFilter('all'); else setSupplierFilter('all'); }}
              >
                {tab === 'mine' ? (
                  <>
                    {(myCategories.length > 0 || hasUncategorizedMine) && (
                      <SheetField>
                        {t('newPo.phone.filterCategory', 'Category')}
                        <FilterSel value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                          <option value="all">{t('newPo.allCategoriesFilter', 'All categories')}</option>
                          {myCategories.map(c => <option key={c.id} value={String(c.id)}>{c.emoji ? `${c.emoji} ` : ''}{c.name}</option>)}
                          {hasUncategorizedMine && <option value={UNCAT}>{t('newPo.uncategorized', 'Uncategorized')}</option>}
                        </FilterSel>
                      </SheetField>
                    )}
                    {mineSellers.length > 0 && (
                      <SheetField>
                        {t('newPo.phone.filterSeller', 'Supplier')}
                        <FilterSel value={mineSellerFilter} onChange={(e) => setMineSellerFilter(e.target.value)}>
                          <option value="all">{t('newPo.allSellers', 'All sellers')}</option>
                          {mineSellers.map(s => <option key={s.key} value={s.key}>{`${s.name} (${s.count})`}</option>)}
                        </FilterSel>
                      </SheetField>
                    )}
                  </>
                ) : (
                  <>
                    {catalogSuppliers.length > 0 && (
                      <SheetField>
                        {t('newPo.phone.filterSeller', 'Supplier')}
                        <FilterSel value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)}>
                          <option value="all">{t('newPo.allSuppliers', 'All suppliers')}</option>
                          {catalogSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </FilterSel>
                      </SheetField>
                    )}
                    {catalogCategories.length > 0 && (
                      <SheetField>
                        {t('newPo.phone.filterCategory', 'Category')}
                        <FilterSel value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                          <option value="all">{t('newPo.allCategories', 'All')}</option>
                          {catalogCategories.map(c => <option key={c.id} value={String(c.id)}>{c.emoji ? `${c.emoji} ` : ''}{c.name}</option>)}
                        </FilterSel>
                      </SheetField>
                    )}
                  </>
                )}
              </FilterSheetButton>
            )}
            {isPhone && (
              <IconButton
                type="button"
                data-testid="po-top-fold"
                style={{ width: 44, height: 44, flexShrink: 0, fontSize: 16 }}
                aria-expanded={!folded}
                aria-label={(folded ? t('newPo.phone.showTop', 'Show top section') : t('newPo.phone.hideTop', 'Hide top section')) as string}
                title={(folded ? t('newPo.phone.showTop', 'Show top section') : t('newPo.phone.hideTop', 'Hide top section')) as string}
                onClick={() => {
                  const next = !topFoldSaved;
                  setTopFoldSaved(next);
                  if (next) setParOpen(false);   // 여는 단추가 제목 줄에 있어 같이 닫는다
                  try { localStorage.setItem(TOP_FOLD_KEY, next ? '1' : '0'); } catch { /* 저장 실패해도 접힘은 동작 */ }
                }}
              >
                {folded ? '▾' : '▴'}
              </IconButton>
            )}
            {!isPhone && tab === 'catalog' && catalogSuppliers.length > 0 && (
              <FilterSel value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)}>
                <option value="all">{t('newPo.allSuppliers', 'All suppliers')}</option>
                {catalogSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </FilterSel>
            )}
            {!isPhone && tab === 'mine' && (myCategories.length > 0 || hasUncategorizedMine) && (
              <FilterSelectBox>
                <SearchableSelect
                  options={[
                    ...myCategories.map(c => ({
                      value: String(c.id),
                      label: `${c.emoji ? c.emoji + ' ' : ''}${c.name}`,
                    })),
                    ...(hasUncategorizedMine ? [{ value: UNCAT, label: t('newPo.uncategorized', '미분류') as string }] : []),
                  ]}
                  value={categoryFilter === 'all' ? null : categoryFilter}
                  onChange={(val) => setCategoryFilter(val == null ? 'all' : String(val))}
                  placeholder={t('newPo.allCategoriesFilter', 'All categories') as string}
                  allowClear
                  noOptionsMessage={t('newPo.noCategories', 'No categories') as string}
                />
              </FilterSelectBox>
            )}
            {!isPhone && tab === 'mine' && mineSellers.length > 0 && (
              <FilterSelectBox>
                <SearchableSelect
                  options={mineSellers.map(s => ({
                    value: s.key,
                    label: `${s.name} (${s.count})`,
                    subLabel: s.type === 'brand' ? 'Brand' : s.type === 'foodcourt' ? 'Foodcourt' : 'Supplier',
                  }))}
                  value={mineSellerFilter === 'all' ? null : mineSellerFilter}
                  onChange={(val) => setMineSellerFilter(val == null ? 'all' : String(val))}
                  placeholder={t('newPo.allSellers', 'All sellers') as string}
                  allowClear
                  noOptionsMessage={t('newPo.noSellers', 'No sellers') as string}
                />
              </FilterSelectBox>
            )}
            {/* 보기 전환 — 카드 / 리스트. 탭별로 기억하고 localStorage 에 남아 재진입 시 유지된다. */}
            {!isPhone && (
            <ViewToggle role="group" aria-label={t('newPo.viewMode', 'View mode') as string}>
              <ViewBtn
                type="button"
                $active={viewMode === 'card'}
                aria-pressed={viewMode === 'card'}
                title={t('newPo.viewCard', 'Card view') as string}
                onClick={() => setViewMode('card')}
              >
                {t('newPo.viewCard', 'Card')}
              </ViewBtn>
              <ViewBtn
                type="button"
                $active={viewMode === 'list'}
                aria-pressed={viewMode === 'list'}
                title={t('newPo.viewList', 'List view') as string}
                onClick={() => setViewMode('list')}
              >
                {t('newPo.viewList', 'List')}
              </ViewBtn>
            </ViewToggle>
            )}
          </FilterRow>

          {!isPhone && tab === 'catalog' && (
            <CategoryRow>
              <CategoryChip $active={categoryFilter === 'all'} onClick={() => setCategoryFilter('all')}>
                {t('newPo.allCategories', 'All')}
              </CategoryChip>
              {catalogCategories.map(c => (
                <CategoryChip
                  key={c.id}
                  $active={categoryFilter === String(c.id)}
                  onClick={() => setCategoryFilter(String(c.id))}
                >
                  {c.emoji ? `${c.emoji} ` : ''}{c.name}
                </CategoryChip>
              ))}
            </CategoryRow>
          )}

          <ScrollArea data-testid="po-list-scroll">
            {tab === 'mine' ? (
              loadingMine ? (
                <Empty>{t('common:loading', 'Loading…')}</Empty>
              ) : filteredMy.length === 0 ? (
                <Empty>
                  <strong>{t('newPo.empty.mine.title', 'No linked stock items')}</strong>
                  <div style={{ marginTop: 8, fontSize: 12.5, color: '#4B5563', lineHeight: 1.6, maxWidth: 440 }}>
                    {t('newPo.empty.mine.desc', 'Open the Supplier Catalog tab and click a product to order it — it’s added to your inventory automatically. If that tab is empty too, connect a brand or supplier first (see the Supplier Catalog tab for how).')}
                  </div>
                  {/* 내 목록엔 없어도 **살 수 있는 물건**이면 여기서 알려 준다 — 탭을 바꿔야만 알 수 있던 것.
                      검색어는 그대로 들고 넘어간다(탭 버튼은 검색을 비우기 때문에 여기서 다시 넣는다). */}
                  {catalogPeek.count != null && catalogPeek.count > 0 && catalogPeek.term === search.trim() && (
                    <div style={{
                      marginTop: 14, padding: '12px 14px', background: '#F5F3FF',
                      border: '1px solid #635BFF', borderRadius: 8, maxWidth: 440,
                      fontSize: 13, color: '#0A2540', lineHeight: 1.6
                    }}>
                      {t('newPo.empty.mine.inCatalog', {
                        defaultValue: 'Not in your stock items — but {{count}} matching supplier product(s) exist.',
                        count: catalogPeek.count
                      })}
                      <div style={{ marginTop: 8 }}>
                        <ThemedButton
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            const term = catalogPeek.term;
                            setTab('catalog');
                            setCategoryFilter('all');
                            setSupplierFilter('all');
                            setSearch(term);
                          }}
                        >
                          {t('newPo.empty.mine.seeCatalog', { defaultValue: 'See them in the catalog' })}
                        </ThemedButton>
                      </div>
                    </div>
                  )}
                </Empty>
              ) : (
                <ItemContainer $list={effView === 'list'}>
                  {filteredMy.map(row => {
                    // BG Stock Item rows are identified by cart_key (`pi-${product_ingredient_id}`)
                    // since their ingredient_id is 0; normal rows keep the existing id-based lookup.
                    const piKey = namespacedKeyOf(row);
                    const reactKey = piKey || row.id;
                    const inCart = piKey ? isInCartByKey(piKey) : isInCart(row.id);
                    const qInCart = piKey ? cartQtyOfByKey(piKey) : cartQtyOf(row.id);
                    const hasSeller = row.sellers && row.sellers.length > 0;
                    const cat = row.ingredientCategory;
                    const isList = effView === 'list';
                    const ItemBox = isList ? ListRow : Card;

                    // 표시값은 한 번만 계산해 카드/리스트가 나눠 쓴다 (두 벌로 복제하면 곧 어긋난다)
                    const catText = cat
                      ? `${cat.emoji ? cat.emoji + ' ' : ''}${cat.name}`
                      : (t('newPo.uncategorized', 'Uncategorized') as string);
                    // 재고는 "모름(null)" 과 "0" 이 다르다 — 0 을 모름으로 뭉개면 발주 판단이 틀어진다.
                    // 수량 서식은 공용 formatQuantity 단일 소스를 쓴다(카트·staging·상세·인쇄 동일 표기).
                    //   로컬 포매터를 두었더니 같은 수가 카트는 1.5, 상세는 1.50 으로 갈렸다 — 2026-08-30 통일.
                    //   toLocaleString 은 쓰지 않는다: 타임존 가드가 잡고, 로케일 구분자보다 소수점 정리가 중요하다.
                    const stockText = row.current_stock != null
                      ? `${t('newPo.inStock', 'In stock')} ${formatQuantity(Number(row.current_stock))}${row.unit ? ` ${row.unit}` : ''}${(() => { const b = buyBasisStockText(row.current_stock, buyBasisOf(row, row.sellers)); return b ? ` (${b})` : ''; })()}`
                      : '';
                    // 대표 공급처(선호 → 첫 번째)의 규격 — "몇 kg 들이 한 포대인지".
                    // 판매자가 등록한 규격 필드를 먼저 쓰고, 없으면 상품 이름에 박힌 표기로 떨어진다.
                    const leadSeller = row.sellers.find(s => s.is_preferred) || row.sellers[0];
                    const packSpec = specTextOf(leadSeller);
                    // 누르면 담길 판매처(addMineToCart 와 같은 순서: 발주처 필터 → 선호 → 첫 번째)의 온라인 주문 링크
                    const pickSeller = (mineSellerFilter !== 'all'
                      && row.sellers.find(s => `${s.seller_type}:${s.seller_entity_id}` === mineSellerFilter)) || leadSeller;
                    const onlineLink = <OrderOnlineLink url={pickSeller?.seller_product_order_url} row={isPhone ? 'touch' : 'line'} />;
                    // 단위 칩은 **주문 단위**다(재고 수량은 stockText 가 취급단위로 따로 보여준다).
                    // 직원식(비용) 분류 재료면 맨 앞에 표시 — 재료 분류 파생(2026-10-07 Fable 판정 ⑪)
                    const staffText = cat?.is_staff_meal ? (t('newPo.staffMeal', 'Staff meal') as string) : '';
                    const metaText = [staffText, catText, orderUnitOf(row.sellers, row.unit), stockText, packSpec].filter(Boolean).join(' · ');

                    let priceText = '';
                    let vendorText = '';
                    if (hasSeller) {
                      let pricedSellers = row.sellers;
                      if (mineSellerFilter !== 'all') {
                        const [tt, idStr] = mineSellerFilter.split(':');
                        const sid = parseInt(idStr, 10);
                        pricedSellers = row.sellers.filter(s => s.seller_type === tt && s.seller_entity_id === sid);
                      }
                      // 업체 비교는 **단위당 가격**으로만 공정하다 — 5kg 포대와 1kg 봉지는
                      // 표시가격끼리 비교가 안 된다. 규격(base_quantity)과 재고환산(unit_conversion)을
                      // 둘 다 걷어낸 값으로 비교한다.
                      // 2026-09-07: **주문 단위당** 가격으로 보여준다(= 실제로 내는 값).
                      //   perUnitPriceOf 가 이미 규격(base_quantity)을 걷어내 판매 단위 1개당이라
                      //   업체 비교는 그대로 공정하다. 예전엔 여기서 unit_conversion 까지 나눠
                      //   재고 단위(g)당 값을 냈는데, 발주 화면에 kg 라벨을 붙이면 1000배 거짓말이 된다.
                      // 2026-09-21: 고르기는 단위당(perUnitPriceOf)으로 공정하게, **보여주는 값은 그 판매자의 주문 단위 가격**.
                      //   perUnitPriceOf 는 규격(base_quantity)으로 나눈 값이라 «10 kg/pack · 43.00» 이 «4.30 /pack» 으로
                      //   찍혔다(Irene: 장바구니는 43.00). 옆 라벨이 주문 단위(/pack)이므로 값도 주문 단위당이어야 한다.
                      const cheapest = pricedSellers.reduce<SellerOpt | null>(
                        (best, s) => (!best || perUnitPriceOf(s) < perUnitPriceOf(best) ? s : best), null);
                      const minPer = cheapest ? (parseFloat(String(cheapest.unit_price)) || 0) : 0;
                      // 가격 0 은 "0원에 판다"가 아니라 **아직 안 넣은 것**이다. 숫자 0.00 으로 보이면
                      // 구분이 안 돼 그대로 발주하게 된다 — Irene 2026-08-28:
                      // "원가 0이고 판매가 0이면 알게 해줄 수 없어? 알기 쉽게 ui에서"
                      priceText = minPer > 0
                        ? ((pricedSellers.length === 1 || mineSellerFilter !== 'all')
                            ? minPer.toFixed(2)
                            : `from ${minPer.toFixed(2)}`)
                        : t('newPo.priceNotSet', '가격 미설정');
                      // 최소주문은 **주문할 판매자의 것**이다.
                      //   그전까지 `Math.max(1, ...전체 판매자)` 라 5곳 중 한 곳이 100 이면
                      //   1개만 파는 곳에서 사도 "Min 100" 이 떴다 — 살 수 있는 물건을 못 사게 막던 표시다.
                      //   판매자 필터가 걸려 있으면 그 판매자만(pricedSellers), 아니면 대표 공급처 기준.
                      const minOrderSellers = pricedSellers.length ? pricedSellers : row.sellers;
                      const minOrderBasis = mineSellerFilter !== 'all'
                        ? minOrderSellers
                        : [minOrderSellers.find(sv => sv.is_preferred) || minOrderSellers[0]].filter(Boolean);
                      const minOrder = minOrderBasis.length
                        ? Math.min(...minOrderBasis.map(sv => parseMinOrderQty(sv!.min_order_quantity)))
                        : 1;
                      // 이름이 비어도 «undefined» 를 찍지 않는다 — 2026-09-15 운영에서 «/piece · undefined» 로
                      // 나갔다(그 목록 경로만 seller_name 을 안 내려주던 것이 원인). 서버는 고쳤고,
                      // 여기서도 한 번 더 막는다 — 화면이 자료 부족으로 깨지면 안 된다.
                      // 판매자 수는 연결 수가 아니라 판매자 수 — 한 판매자의 규격별 상품 둘(1 kg / 10 kg)은 판매자 하나다(2026-10-15).
                      const vendorCount = new Set(row.sellers.map(sv => sellerIdentityKey(sv))).size;
                      const vendorName = vendorCount === 1
                        ? (row.sellers[0].seller_name
                            || row.sellers[0].seller_product_name
                            || t('newPo.unknownSeller', 'Supplier'))
                        : `${vendorCount} ${t('newPo.vendors', 'vendors')}`;
                      // 최소주문 표시도 소수 대응 — measure 의 "최소 0.5kg" 이 "1" 로 보이면 거짓말이다.
                      const minOrderText = minOrder > 1 ? ` · ${t('newPo.minOrder', 'Min')} ${formatQuantity(minOrder)}` : '';
                      // 가격 옆 단위는 **어느 뷰에서든 항상** 붙는다.
                      //   목록 뷰만 단위를 떨어뜨려 "3.30" 이 무엇 기준인지 알 수 없었다(2026-08-30 Irene 지적).
                      //   minPer 는 **주문 단위당** 가격이므로 단위도 주문 단위여야 한다.
                      vendorText = `/${orderUnitOf(row.sellers, row.unit) || 'unit'} · ${vendorName}${minOrderText}`;
                    }
                    // 연결은 있는데 판매자가 전부 판매를 중지한 품목 — «공급처 연결» 이 아니라 «판매 중지» 로 보인다
                    const discontinued = !hasSeller && (row.discontinued_sellers?.length ?? 0) > 0;
                    const noSellerText = discontinued
                      ? (t('newPo.discontinuedText', { defaultValue: '{{seller}} no longer sells this item', seller: row.discontinued_sellers![0].seller_name || row.discontinued_sellers![0].seller_product_name || '' }) as string)
                      : row.is_brand_shared
                      ? (t('newPo.brandNeedsLink', 'Your brand has not linked a supplier to this item yet') as string)
                      : (t('newPo.needLink', 'Link a supplier to order') as string);
                    const hasOptions = !!(row.sellers.find(s => s.is_preferred) || row.sellers[0])?.has_options;

                    const badges = (
                      <>
                        {inCart && <Badge $variant="cart">×{qInCart}</Badge>}
                        {/* 재료와 한 목록에 섞이므로 "이건 파는 물건 자체"라는 표시가 필요하다(P3-②) */}
                        {(row.product_id || row.brand_product_id) && <Badge $variant="shared">{t('newPo.productItem', 'Product')}</Badge>}
                        {row.is_brand_shared && <Badge $variant="shared">{t('newPo.brandStockBadge', 'Brand stock')}</Badge>}
                        {discontinued && <Badge $variant="warning">{t('newPo.discontinued', 'Discontinued')}</Badge>}
                        {!inCart && !hasSeller && !discontinued && !row.is_brand_shared && !isList && canStock && <Badge $variant="warning">{t('newPo.connectCta', 'Click to connect supplier →')}</Badge>}
                        {!inCart && hasSeller && !isList && <Badge $variant="success">{t('newPo.linked', 'Linked')}</Badge>}
                        {hasSeller && needsUnitSetup(leadSeller, row.unit) && (
                          <Badge $variant="warning">{t('newPo.needsUnitSetup', 'Check unit')}</Badge>
                        )}
                        {hasSeller && row.sellers.some(s => s.seller_type === 'brand') && <Badge $variant="brand">{t('newPo.brandBadge', 'BRAND')}</Badge>}
                        {hasSeller && row.sellers.some(s => s.seller_type === 'foodcourt') && <Badge $variant="foodcourt">{t('newPo.foodcourtBadge', 'FOODCOURT')}</Badge>}
                      </>
                    );

                    const optionsBtn = canOrder && hasSeller && hasOptions ? (
                      <OptionsButton
                        type="button"
                        onClick={(e) => { e.stopPropagation(); openMineOptionModal(row); }}
                      >
                        {t('newPo.optionsButton', 'Options')}
                      </OptionsButton>
                    ) : null;

                    const onPick = () => {
                      if (!canOrder) return;
                      if (!hasSeller) {
                        // 브랜드 표준 재료는 공급처를 브랜드가 붙인다 — 매장은 연결할 수 없다(읽기전용)
                        if (row.is_brand_shared) return;
                        // 오너는 공급처 연결을 하지 않는다 — 매장이 연결해 둔 품목만 발주
                        if (isOwner || !canStock) return;
                        // 발주처 미연결 — inline modal 띄움 (페이지 이동 X, catalog 탭 자동 검색 X)
                        setConnectTarget(
                          row.brand_product_id
                              ? { id: row.brand_product_id, name: row.name, unit: row.unit || '', kind: 'brand_product' }
                              : { id: row.id, name: row.name, unit: row.unit || '', product_ingredient_id: row.product_ingredient_id }
                        );
                        return;
                      }
                      addMineToCart(row);
                    };

                    return (
                      <ItemBox
                        key={reactKey}
                        type="button"
                        {...(isList ? { $actionsWidth: 96, $phone: isPhone } : {})}
                        data-po-row=""
                        onClick={onPick}
                        onDoubleClick={() => canOrder && hasSeller && (piKey ? incCartQtyByKey(piKey, 1) : incCartQty(row.id, 1))}
                      >
                        {isList && isPhone ? (
                          <>
                            <ListName>
                              <ListNameTop>
                                <ListNameText title={row.name}>{row.name}</ListNameText>
                                {badges}
                              </ListNameTop>
                              <ListMeta title={metaText}>{metaText}</ListMeta>
                              {hasSeller
                                ? <ListMeta title={vendorText}>{vendorText}</ListMeta>
                                : <PhoneNoSeller>{noSellerText}</PhoneNoSeller>}
                              {leadSeller?.seller_type === 'brand' && <BrandStockNote ss={leadSeller.seller_stock} t={t} />}
                              {onlineLink}
                            </ListName>
                            <PhoneRowSide>
                              {hasSeller && <PhonePrice>{priceText}</PhonePrice>}
                              {optionsBtn}
                            </PhoneRowSide>
                          </>
                        ) : isList ? (
                          <>
                            <ListName>
                              <ListNameTop>
                                <ListNameText title={row.name}>{row.name}</ListNameText>
                                {badges}
                              </ListNameTop>
                              <ListMeta title={metaText}>{metaText}</ListMeta>
                              {leadSeller?.seller_type === 'brand' && <BrandStockNote ss={leadSeller.seller_stock} t={t} />}
                              {onlineLink}
                            </ListName>
                            <ListVendor title={vendorText}>{hasSeller ? vendorText : ''}</ListVendor>
                            {hasSeller
                              ? <ListPrice>{priceText}</ListPrice>
                              : <ListNoSeller title={noSellerText}>{noSellerText}</ListNoSeller>}
                            <ListActions>{optionsBtn}</ListActions>
                          </>
                        ) : (
                          <>
                            <BadgeRow>{badges}</BadgeRow>
                            <CardName>{row.name}</CardName>
                            <CardMeta>{metaText}</CardMeta>
                            {leadSeller?.seller_type === 'brand' && <BrandStockNote ss={leadSeller.seller_stock} t={t} />}
                            {hasSeller ? (
                              <>
                                <CardPrice>{priceText}</CardPrice>
                                <CardMeta>{vendorText}</CardMeta>
                                {onlineLink}
                                {optionsBtn}
                              </>
                            ) : (
                              <CardMeta style={{ color: '#92400E' }}>{noSellerText}</CardMeta>
                            )}
                          </>
                        )}
                      </ItemBox>
                    );
                  })}
                </ItemContainer>
              )
            ) : (
              loadingCatalog ? (
                <Empty>{t('common:loading', 'Loading…')}</Empty>
              ) : catalogList.length === 0 ? (
                <Empty>
                  <strong>{t('newPo.empty.catalog.title', 'No products to order yet')}</strong>
                  <div style={{ marginTop: 8, fontSize: 13, color: '#4B5563', lineHeight: 1.7, maxWidth: 480 }}>
                    {t('newPo.empty.catalog.desc', 'Products you can order come from your brand or from suppliers you connect. Set up at least one source below to start ordering.')}
                  </div>
                  <div style={{ marginTop: 14, padding: '12px 14px', background: 'white', border: '1px solid #C7CED6', borderRadius: 8, fontSize: 12.5, color: '#374151', textAlign: 'left', maxWidth: 480, lineHeight: 1.6 }}>
                    <div style={{ marginBottom: 8 }}><strong style={{ color: '#635BFF' }}>A.</strong> <strong>{t('newPo.empty.catalog.srcBrandLabel', 'From your brand')}</strong> — {t('newPo.empty.catalog.srcBrand', 'products your brand shares appear here automatically (if your store is linked to a brand). No action needed.')}</div>
                    <div style={{ marginBottom: 8 }}><strong style={{ color: '#635BFF' }}>B.</strong> <strong>{t('newPo.empty.catalog.srcSupplierLabel', 'From a registered supplier')}</strong> — {t('newPo.empty.catalog.srcSupplier', 'find one in the Suppliers directory and request a contract; their catalog appears here once they accept.')}</div>
                    <div><strong style={{ color: '#635BFF' }}>C.</strong> <strong>{t('newPo.empty.catalog.srcExternalLabel', 'Your own supplier')}</strong> — {t('newPo.empty.catalog.srcExternal', 'not in the directory? Add it directly from the Suppliers page (orders are sent by PDF / WhatsApp).')}</div>
                  </div>
                  <div style={{ marginTop: 10, fontSize: 12, color: '#6B7280', maxWidth: 480 }}>
                    {t('newPo.empty.catalog.tip', 'Tip: each product links to your inventory automatically when you order it — you don’t need to create ingredients first.')}
                  </div>
                  <button
                    type="button"
                    onClick={() => window.location.href = '/pos/supplier-directory'}
                    style={{ marginTop: 14, background: '#635BFF', color: 'white', border: 'none', borderRadius: 8, padding: '9px 18px', minHeight: isPhone ? 44 : undefined, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                  >
                    {t('newPo.empty.catalog.cta', 'Browse & add suppliers')}
                  </button>
                </Empty>
              ) : (
                <ItemContainer $list={effView === 'list'}>
                  {catalogList.map(p => {
                    const inCart = p.mapped_ingredient_id != null && cart.some(r => r.ingredient_id === p.mapped_ingredient_id);
                    const qInCart = p.mapped_ingredient_id ? cartQtyOf(p.mapped_ingredient_id) : 0;
                    const isList = effView === 'list';
                    const ItemBox = isList ? ListRow : Card;

                    const metaText = `${p.category_name ? `${p.category_name} · ` : ''}${p.unit || ''}${
                      (p.min_order_quantity || 1) > 1 ? ` · ${t('newPo.minOrder', 'Min')} ${p.min_order_quantity}` : ''
                    }`;
                    const sellerText = `${p.supplier?.name || ''}${p.sku ? ` · ${p.sku}` : ''}`;
                    const onlineLink = <OrderOnlineLink url={p.order_url} row={isPhone ? 'touch' : 'line'} />;

                    const badges = (
                      <>
                        {p.supplier?.seller_type === 'brand' && <Badge $variant="brand">{t('newPo.brandBadge', 'BRAND')}</Badge>}
                        {p.supplier?.seller_type === 'foodcourt' && <Badge $variant="foodcourt">{t('newPo.foodcourtBadge', 'FOODCOURT')}</Badge>}
                        {p.is_exclusive && <Badge $variant="warning">{t('newPo.exclusiveBadge', 'FOR YOU')}</Badge>}
                        {inCart && <Badge $variant="cart">×{qInCart}</Badge>}
                        {!inCart && p.already_mapped && <Badge $variant="success">{t('newPo.linked', 'Linked')}</Badge>}
                      </>
                    );

                    const actions = (
                      <>
                        {canOrder && p.has_options && (
                          <OptionsButton
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openCatalogOptionModal(p); }}
                          >
                            {t('newPo.optionsButton', 'Options')}
                          </OptionsButton>
                        )}
                        {canStock && !p.already_mapped && (
                          <AddToStockButton
                            type="button"
                            onClick={(e) => { e.stopPropagation(); registerCatalogToStock(p); }}
                            title={t('newPo.addToStockHint', 'Add to My Stock Items without ordering') as string}
                          >
                            {t('newPo.addToStock', 'Add to My Stock')}
                          </AddToStockButton>
                        )}
                        {/* 판매하는 물건(캔음료·포장재처럼 그대로 파는 것)은 재료가 아니라 프로덕트로 등록한다.
                            푸드코트는 프로덕트 재고 타깃이 없어 이 버튼을 띄우지 않는다. */}
                        {canStock && !p.already_mapped && buyerEntity?.type !== 'foodcourts' && (
                          <AddToStockButton
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openNewProductModal(p); }}
                            title={(buyerEntity?.type === 'brands'
                              ? t('newPo.addAsProductHint', 'Add to My Stock and sell it as a product (selling price required)')
                              : t('newPo.addAsMenuHint', 'Add to My Stock and sell it as a menu item (selling price required)')) as string}
                          >
                            {/* 파는 것을 부르는 말이 역할마다 다르다 — 매장은 «메뉴», 브랜드는 «프로덕트».
                                한 말로 통일하면 한쪽 화면에서 남의 말이 된다(2026-09-15 Irene 「Add as menu지」). */}
                            {buyerEntity?.type === 'brands'
                              ? t('newPo.addAsProduct', 'Add as product')
                              : t('newPo.addAsMenu', 'Add as menu')}
                          </AddToStockButton>
                        )}
                      </>
                    );

                    // 폰은 위 단추들을 ⋯ 하나로 — 조건·동작은 위와 같다
                    const phoneMenu: OverflowMenuItem[] = [];
                    if (isPhone) {
                      if (canOrder && p.has_options) phoneMenu.push({ id: 'options', label: t('newPo.optionsButton', 'Options') as string, onClick: () => openCatalogOptionModal(p) });
                      if (canStock && !p.already_mapped) phoneMenu.push({
                        id: 'stock', label: t('newPo.addToStock', 'Add to My Stock') as string,
                        description: t('newPo.addToStockHint', 'Add to My Stock Items without ordering') as string,
                        onClick: () => registerCatalogToStock(p),
                      });
                      if (canStock && !p.already_mapped && buyerEntity?.type !== 'foodcourts') phoneMenu.push({
                        id: 'product',
                        label: (buyerEntity?.type === 'brands' ? t('newPo.addAsProduct', 'Add as product') : t('newPo.addAsMenu', 'Add as menu')) as string,
                        description: (buyerEntity?.type === 'brands'
                          ? t('newPo.addAsProductHint', 'Add to My Stock and sell it as a product (selling price required)')
                          : t('newPo.addAsMenuHint', 'Add to My Stock and sell it as a menu item (selling price required)')) as string,
                        onClick: () => openNewProductModal(p),
                      });
                    }

                    return (
                      <ItemBox
                        key={p.id}
                        type="button"
                        {...(isList ? { $actionsWidth: 206, $phone: isPhone } : {})}
                        data-po-row=""
                        onClick={() => { if (canOrder) addCatalogToCart(p); }}
                        onDoubleClick={() => canOrder && !p.has_options && p.mapped_ingredient_id && incCartQty(p.mapped_ingredient_id, 1)}
                      >
                        {isList && isPhone ? (
                          <>
                            <ListName>
                              <ListNameTop style={p.image_url ? { flexWrap: 'nowrap' } : undefined}>
                                {p.image_url && <ListThumb src={p.image_url} alt="" loading="lazy" />}
                                <span style={{ minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                                  <ListNameText title={p.name}>{p.name}</ListNameText>
                                  {badges}
                                </span>
                              </ListNameTop>
                              {/* 이 탭의 정보줄은 «kg» 하나뿐일 때가 많아 판매자와 한 줄로 */}
                              <ListMeta>{[metaText, sellerText].filter(Boolean).join(' · ')}</ListMeta>
                              <BrandStockNote ss={p.seller_stock} t={t} />
                              {onlineLink}
                            </ListName>
                            <PhoneRowSide>
                              <PhonePrice>{p.unit_price.toFixed(2)}</PhonePrice>
                              {phoneMenu.length > 0 && (
                                // 줄 전체가 «담기» 라 ⋯ 누름(아래 창 포함)이 올라가면 담겨 버린다 — 여기서 끊는다
                                <span onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                                  <OverflowMenu
                                    presentation="sheet"
                                    triggerSize={44}
                                    items={phoneMenu}
                                    sheetTitle={p.name}
                                    ariaLabel={t('newPo.phone.moreActions', 'More actions') as string}
                                    triggerTitle={t('newPo.phone.moreActions', 'More actions') as string}
                                    closeLabel={t('common:close', 'Close') as string}
                                  />
                                </span>
                              )}
                            </PhoneRowSide>
                          </>
                        ) : isList ? (
                          <>
                            <ListName>
                              {p.image_url && <ListThumb src={p.image_url} alt="" loading="lazy" />}
                              <ListNameText title={p.name}>{p.name}</ListNameText>
                              {badges}
                              {onlineLink}
                            </ListName>
                            <ListMeta title={metaText}>{metaText}{p.seller_stock && <BrandStockNote ss={p.seller_stock} t={t} />}</ListMeta>
                            <ListVendor title={sellerText}>{sellerText}</ListVendor>
                            <ListPrice>{p.unit_price.toFixed(2)}</ListPrice>
                            <ListActions>{actions}</ListActions>
                          </>
                        ) : (
                          <>
                            <BadgeRow>{badges}</BadgeRow>
                            {p.image_url && (
                              <ProductImage>
                                <img src={p.image_url} alt={p.name} loading="lazy" />
                              </ProductImage>
                            )}
                            <CardName>{p.name}</CardName>
                            <CardMeta>{metaText}</CardMeta>
                            <BrandStockNote ss={p.seller_stock} t={t} />
                            <CardPrice>{p.unit_price.toFixed(2)}</CardPrice>
                            <CardMeta>{sellerText}</CardMeta>
                            {onlineLink}
                            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>{actions}</div>
                          </>
                        )}
                      </ItemBox>
                    );
                  })}
                </ItemContainer>
              )
            )}
          </ScrollArea>
        </MainPane>

        {canOrder && (<CartPane $sheetOpen={cartSheetOpen} data-hide-notice-card={cartSheetOpen || undefined}>
          <CartResizer onMouseDown={onResizeStart} title={t('newPo.cart.resize', 'Drag to resize') as string} />
          {/* 좁은 화면 전용 하단 바 — 담긴 수·합계가 여기서 갱신되는 것이 "담겼다"의 피드백이다 */}
          <CartSheetBar
            type="button"
            data-testid="po-cart-bar"
            data-bottom-bar
            onClick={() => setCartSheetOpen(v => !v)}
            aria-expanded={cartSheetOpen}
          >
            <CartSheetCount>
              {t('newPo.cart.title', 'Planned Order')}
              {cart.length > 0 && <CartSheetBadge>{cart.length}</CartSheetBadge>}
            </CartSheetCount>
            <CartSheetTotal>
              {cart.length > 0 && <span>{grandTotal.toFixed(2)}</span>}
              <span aria-hidden="true">{cartSheetOpen ? '▾' : '▴'}</span>
            </CartSheetTotal>
          </CartSheetBar>
          <CartHeader>
            {t('newPo.cart.title', 'Planned Order')} {cart.length > 0 && `(${cart.length})`}
          </CartHeader>
          <CartBody $sheetOpen={cartSheetOpen}>
          <CartScroll>
            {cart.length === 0 ? (
              <Empty>
                {t('newPo.cartEmpty', 'Click a card to add to cart.')}
              </Empty>
            ) : (
              // Supplier 별 group 으로 cart 표시
              groups.map(g => (
                <div key={g.key} style={{ marginBottom: 14 }}>
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '6px 8px', background: '#F1F4F8', borderRadius: 6,
                    marginBottom: 6, fontSize: small, fontWeight: 700, color: '#475569',
                    textTransform: 'uppercase', letterSpacing: 0.4
                  }}>
                    <span>{g.seller_name}</span>
                    <span style={{ color: '#635BFF' }}>{g.total.toFixed(2)}</span>
                  </div>
                  {g.order_windows && (
                    <div style={{ padding: '0 8px 6px' }}>
                      <OrderCutoffBadge windows={g.order_windows} nowMs={nowMs} storeTimeZone={storeTimeZone} />
                    </div>
                  )}
                  {/* 품목 합계 / 배송비 / 총액 — 한 줄만 보여 주면 «왜 이 금액인가» 를 알 수 없다.
                      배송비가 없거나 미설정이어도 줄을 지우지 않는다(빈 줄이 «무료»로 읽히면 안 된다). */}
                  <div style={{ display: 'grid', gap: 2, padding: '0 8px 6px', fontSize: small, color: '#475569' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{t('newPo.itemsSubtotal', '품목 합계')}</span>
                      <span>{g.subtotal.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>
                        {t('newPo.deliveryFee', '배송비')}
                        <span style={{ color: '#6B7280', marginLeft: 6 }}>
                          {g.delivery_rule === 'pickup'
                            ? <span>{t('newPo.deliveryPickup', 'Self-pickup')}</span>
                            : g.delivery_rule === 'unset'
                            ? <span title={t('newPo.deliveryUnsetHint', '이 판매자가 배송 조건을 아직 적지 않았습니다. 무료라는 뜻이 아니라, 실제 배송비는 청구서에서 확인됩니다') as string}>
                                {t('newPo.deliveryUnset', '판매자 미설정')}
                              </span>
                            : <DeliveryTermsText terms={g.terms} zoneName={g.zone_name} />}
                        </span>
                      </span>
                      <span>{g.delivery_fee.toFixed(2)}</span>
                    </div>
                    {g.seller_type !== 'system_admin' && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#0A2540', cursor: 'pointer', fontSize: 12, padding: '2px 0', minHeight: isPhone ? 44 : undefined }}>
                        <input
                          type="checkbox"
                          checked={!!g.pickup}
                          onChange={(e) => setPickupBySeller(prev => ({ ...prev, [g.key]: e.target.checked }))}
                          style={{ width: 16, height: 16, accentColor: '#635BFF' }}
                        />
                        {t('newPo.selfPickup', 'Self-pickup (no delivery fee)')}
                      </label>
                    )}
                    {!g.pickup && g.zone_reason === 'buyer_location_unknown' && (
                      <div style={{ color: '#6B7280' }}>
                        {t('newPo.deliveryZoneUnknown', 'Your store address has no state, so the default delivery fee applies.')}{' '}
                        <a href="/pos/settings" style={{ color: '#635BFF' }}>{t('newPo.deliveryZoneFix', 'Add state')}</a>
                      </div>
                    )}
                    {g.delivery_policy && (
                      <div style={{ color: '#6B7280', overflowWrap: 'anywhere' }}>
                        {t('newPo.deliveryAreas', 'Delivery note')}: {g.delivery_policy}
                      </div>
                    )}
                    {g.to_free != null && (
                      <div style={{ color: '#B45309' }}>
                        {t('newPo.deliveryToFree', '{{amount}} 더 담으면 배송비 무료', { amount: g.to_free.toFixed(2) })}
                      </div>
                    )}
                  </div>
                  {g.items.map(({ row, seller }) => {
                    const effectivePrice = row.adjusted_unit_price ?? seller.unit_price;
                    return (
                  <CartLine key={row.cart_key}>
                    <CartLineHead>
                      <div style={{ minWidth: 0 }}>
                        {/* 이름을 자르면 무엇을 담았는지 알 수 없다 — 접어서 전부 보여준다.
                            남은 재고를 같이 띄워, 카트를 벗어나지 않고 수량을 정할 수 있게 한다.
                            (2026-08-25 Irene 보고) */}
                        <div style={{
                          fontSize: 13, fontWeight: 600, color: '#0A2540',
                          overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.35
                        }}>{row.ingredient_name}</div>
                        {(row.current_stock != null || packSpecOf(seller.seller_product_name)) && (
                          <div style={{ fontSize: small, color: '#6B7280', marginTop: 2 }}>
                            {row.current_stock != null && (
                              <>{t('newPo.cart.inStock', 'In stock')}: {row.current_stock} {row.ingredient_unit || ''}{(() => { const b = buyBasisStockText(row.current_stock, buyBasisOf({ unit: row.ingredient_unit }, row.available_sellers)); return b ? ` (${b})` : ''; })()}</>
                            )}
                            {/* 포장 표기 — 발주는 팩으로 넣는데 매입은 박스로 오는 일이 많다 */}
                            {packSpecOf(seller.seller_product_name) && (
                              <span style={{ marginLeft: row.current_stock != null ? 6 : 0, color: '#0A2540', fontWeight: 600 }}>
                                {packSpecOf(seller.seller_product_name)}
                              </span>
                            )}
                          </div>
                        )}
                        {seller.seller_type === 'brand' && <BrandStockNote ss={seller.seller_stock} qty={row.quantity} t={t} />}
                      </div>
                      {(() => {
                        // 수량 접미 = **판매 단위, 항상**. 무엇을 몇 개/몇 kg 담고 있는지 숫자 옆에서 바로 읽혀야 한다.
                        //   그전엔 measure 에만 붙여서 팩 상품은 수량 옆이 비어 있었다(2026-08-30 Irene 지적).
                        //   모드가 가르는 것은 **소수 허용 여부**뿐이다: measure=0.01 스텝, pack=1 스텝.
                        const isMeasure = seller?.order_mode === 'measure';
                        const qtyUnit = seller?.seller_unit || row.ingredient_unit || '';
                        // 표기 규약 (2026-09-11 갱신) — 수량 옆에는 **수량에 붙는 단위(포장단위)** 가 온다.
                        //   Irene: «발주할 때 기본용량 포장단위가 있고 거기에 수량이 올라가는 거잖아. 수량에 포장단위가 붙는거고.»
                        //   판매 상품에 포장단위 칸(package_unit)이 생겨 `3 BOX` 로 읽힌다. 용량(10 kg/BOX)은 아래 판매자 부라인.
                        //     measure → `1.5 kg` (무게 자체가 주문 단위)
                        //   규칙 단일 소스 = utils/unitConversion sellerOrderUnitOf (서버 utils/poLineSpec.js 와 같다)
                        const suffix = sellerOrderUnitOf(seller, row.ingredient_unit);
                        const unitRoom = Math.min(64, 12 + (suffix || '').length * 6); // 숫자 오른쪽에 비워 둘 단위 자리
                        // 최소주문 하한 — 판매자가 정한 값 아래로는 담을 수 없다(서버도 같은 규칙으로 막는다 · Fable 설계 §4-A).
                        //   타이핑 중(22 를 치려고 2 를 친 순간)에는 두고, 칸을 벗어날 때 하한으로 되돌린다. 줄을 없애는 길은 × 하나.
                        const minQ = minQtyOf(seller);
                        return (
                          <QtyWrap style={suffix ? { '--qty-unit': `${unitRoom}px` } as React.CSSProperties : undefined} title={minQ != null ? (t('newPo.cart.minHint', { defaultValue: 'Minimum {{min}} {{unit}}', min: formatQuantity(minQ), unit: suffix }) as string) : undefined}>
                            <QtyInput
                              type="number"
                              min={minQ ?? 0}
                              step={isMeasure ? qtyStepForUnit(qtyUnit) : 1}
                              value={row.quantity}
                              onChange={(e) => updateRow(row.cart_key, {
                                quantity: Math.max(0, parseFloat(e.target.value) || 0)
                              })}
                              onBlur={() => { if (minQ != null && row.quantity < minQ) updateRow(row.cart_key, { quantity: minQ }); }}
                              style={suffix ? { paddingRight: unitRoom, textAlign: 'left' } : undefined}
                            />
                            {suffix && <QtyUnit title={suffix}>{suffix}</QtyUnit>}
                          </QtyWrap>
                        );
                      })()}
                      <div style={{ fontSize: isPhone ? 14 : 13, fontWeight: 600, color: '#635BFF', textAlign: 'right' }}>
                        {(effectivePrice * row.quantity).toFixed(2)}
                      </div>
                      <RemoveX type="button" onClick={() => removeRow(row.cart_key)} aria-label={t('newPo.cart.remove', 'Remove') as string}>×</RemoveX>
                    </CartLineHead>
                    {(() => {
                      // 공급업체 판매품목명 + SKU 를 작은 회색 부라인으로 병기(공급업체 것).
                      // 내부명(주)과 판매품목명이 같으면 이름은 생략하고 SKU만. 값 없으면 조각 생략.
                      const pieces: string[] = [];
                      if (seller.seller_product_name && seller.seller_product_name !== row.ingredient_name) {
                        pieces.push(seller.seller_product_name);
                      }
                      if (seller.seller_product_sku) pieces.push(seller.seller_product_sku);
                      // 용량 «10 kg/BOX» — 수량 옆 포장단위와 짝 (2026-09-11)
                      const spec = sellerSpecText(seller, row.ingredient_unit);
                      if (spec) pieces.push(spec);
                      if (pieces.length === 0) return null;
                      return (
                        <div style={{
                          fontSize: small, color: '#9CA3AF',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                        }}>
                          {pieces.join(' · ')}
                        </div>
                      );
                    })()}
                    <OrderOnlineLink url={orderUrlByLink.has(seller.id) ? orderUrlByLink.get(seller.id) : seller.seller_product_order_url} row={isPhone ? 'touch' : 'line'} />
                    {minQtyOf(seller) != null && (
                      <div style={{ fontSize: small, color: row.quantity < (minQtyOf(seller) as number) ? '#B91C1C' : '#6B7280' }}>
                        {t('newPo.cart.minHint', { defaultValue: 'Minimum {{min}} {{unit}}', min: formatQuantity(minQtyOf(seller) as number), unit: sellerOrderUnitOf(seller, row.ingredient_unit) })}
                      </div>
                    )}
                    {row.selected_options && row.selected_options.length > 0 && (
                      <div style={{ fontSize: small, color: '#635BFF', display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {row.selected_options.map(o => (
                          <span key={o.option_id} style={{ background: '#EEF2FF', padding: '1px 6px', borderRadius: 999 }}>
                            {o.option_name}
                          </span>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: small, color: '#6B7280' }}>
                      {orderUnitOf(row.available_sellers, row.ingredient_unit) && <span>{orderUnitOf(row.available_sellers, row.ingredient_unit)}</span>}
                      {row.available_sellers.length > 1 ? (
                        <VendorMini
                          style={isPhone ? { flex: 1 } : { flex: 1, fontSize: 11, padding: '3px 6px' }}
                          value={row.selected_seller_id}
                          onChange={(e) => {
                            // 판매자를 바꾸면 하한도 그 판매자 것으로 (최소주문 — Fable 설계 §4-A)
                            const sid = parseInt(e.target.value, 10);
                            const nextMin = minQtyOf(row.available_sellers.find(s => s.id === sid));
                            updateRow(row.cart_key, {
                              selected_seller_id: sid,
                              ...(nextMin != null && row.quantity < nextMin ? { quantity: nextMin } : {})
                            });
                          }}
                        >
                          {row.available_sellers
                            .slice()
                            .sort((a, b) => a.unit_price - b.unit_price)
                            .map(s => (
                              <option key={s.id} value={s.id}>
                                {sellerChoiceLabel(s, row.available_sellers)}
                              </option>
                            ))}
                        </VendorMini>
                      ) : (
                        <span style={{ flex: 1 }}>{seller.seller_name}</span>
                      )}
                    </div>
                  </CartLine>
                    );
                  })}
                </div>
              ))
            )}
          </CartScroll>
          {/* 아래 안내(«프린터 미지정» 등)가 담은 줄·수량 칸 위에 뜨지 않게 그 높이만큼 비운다 */}
          <BottomNoticeSpacer aboveBar />
          <CartFooter data-bottom-bar>
            {error && <ErrorBox>{error}</ErrorBox>}
            {cart.length > 0 && (
              <>
                <SubmitMeta>
                  {t('newPo.submit.poCount', { count: groups.length, defaultValue: '{{count}} POs' })}
                  {' · '}
                  {t('newPo.submit.itemCount', { count: cart.length, defaultValue: '{{count}} items' })}
                </SubmitMeta>
                <TotalAmount>{grandTotal.toFixed(2)}</TotalAmount>
                <div style={{ marginTop: 12 }}>
                  <ThemedButton
                    variant="primary"
                    onClick={submit}
                    disabled={submitting || cart.length === 0}
                    style={{ width: '100%', minHeight: isPhone ? 48 : undefined }}
                  >
                    {submitting
                      ? t('newPo.submit.submitting', 'Creating...')
                      : t('newPo.submit.button', 'Create POs')}
                  </ThemedButton>
                </div>
              </>
            )}
          </CartFooter>
          </CartBody>
        </CartPane>)}
      </Layout>
      )}

      {toast && <Toast>{toast}</Toast>}

      {optionModal && optionModal.row.option_groups && (
        <SupplierOptionModal
          open={true}
          onClose={() => setOptionModal(null)}
          productName={optionModal.row.name}
          basePrice={optionModal.row.unit_price}
          unit={optionModal.row.unit}
          orderMode={optionModal.row.order_mode}
          optionGroups={optionModal.row.option_groups}
          onConfirm={async (selectedOptions, adjustedUnitPrice, qty) => {
            const row = optionModal.row;
            setOptionModal(null);
            await ensureIngredientAndAddToCart(row, selectedOptions, adjustedUnitPrice, qty);
          }}
        />
      )}
      {/* Mine 탭에서 미연결 ingredient 클릭 시 inline 매핑 modal */}
      <ConnectSellerModal
        open={!!connectTarget}
        ingredient={connectTarget ? { id: connectTarget.id, name: connectTarget.name, unit: connectTarget.unit } : null}
        targetKind={connectTarget?.kind || 'ingredient'}
        buyerApiBase={buyerApiBase || ''}
        onClose={() => setConnectTarget(null)}
        onConnected={() => { fetchMine(); }}
      />

      {/* 카탈로그 상품 → 내가 파는 프로덕트로 등록 (P3-②).
          판매가는 필수 입력 — 공급가를 그대로 판매가로 넣으면 마진 0 이 된다. */}
      <UIModal
        isOpen={!!newProductModal}
        onClose={() => setNewProductModal(null)}
        title={(buyerEntity?.type === 'brands'
          ? t('newPo.newProduct.title', 'Register as a product')
          : t('newPo.newMenu.title', 'Register as a menu item')) as string}
        maxWidth="480px"
        footer={newProductModal ? (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setNewProductModal(null)}
              style={{ padding: '8px 16px', background: '#F1F5F9', border: '1px solid #E2E8F0', color: '#475569', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={submitNewProduct}
              disabled={newProductSaving}
              style={{
                padding: '8px 16px', background: newProductSaving ? '#64748B' : '#635BFF',
                border: 'none', color: 'white', borderRadius: 6, fontWeight: 600,
                cursor: newProductSaving ? 'not-allowed' : 'pointer'
              }}
            >
              {t('newPo.newProduct.save', 'Register')}
            </button>
          </div>
        ) : null}
      >
        {newProductModal && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, color: '#475569', fontSize: 13, lineHeight: 1.5 }}>
              {buyerEntity?.type === 'brands'
                ? t('newPo.newProduct.desc', 'A stock item is created (or reused) and this product sells it as-is — purchases add to the stock item, and one sale takes 1 unit from it.')
                : t('newPo.newMenu.desc', 'A stock item is created (or reused) and this menu item sells it as-is — purchases add to the stock item, and one sale takes 1 unit from it.')}
            </p>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>
              {buyerEntity?.type === 'brands'
                ? t('newPo.newProduct.name', 'Product name')
                : t('newPo.newMenu.name', 'Menu name')}
              <input
                type="text"
                value={newProductForm.name}
                onChange={(e) => setNewProductForm(f => ({ ...f, name: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, background: 'white' }}
              />
            </label>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>
              {t('newPo.newProduct.price', 'Selling price')} <span style={{ color: '#EF4444' }}>*</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={newProductForm.price}
                onChange={(e) => setNewProductForm(f => ({ ...f, price: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, background: 'white' }}
              />
              <span style={{ display: 'block', marginTop: 4, fontWeight: 400, color: '#6B7280' }}>
                {t('newPo.newProduct.priceHelp', { cost: (newProductModal.row.unit_price || 0).toFixed(2), defaultValue: 'Supplier cost is {{cost}} — enter what you sell it for (it is never copied from the cost).' })}
              </span>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>
              {t('newPo.newProduct.minStock', 'Low-stock alert at')}
              <input
                type="number"
                step="0.01"
                min="0"
                value={newProductForm.min_stock}
                onChange={(e) => setNewProductForm(f => ({ ...f, min_stock: e.target.value }))}
                placeholder="0"
                style={{ width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, background: 'white' }}
              />
            </label>
            {newProductError && (
              <div style={{ padding: '8px 10px', background: '#FEE2E2', border: '1px solid #FECACA', color: '#B91C1C', borderRadius: 6, fontSize: 12 }}>
                {newProductError}
              </div>
            )}
          </div>
        )}
      </UIModal>

      <UIModal
        isOpen={!!conversionModal}
        onClose={() => setConversionModal(null)}
        title={t('newPo.conversion.title', 'Unit conversion')}
        maxWidth="480px"
        footer={conversionModal ? (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setConversionModal(null)}
              style={{ padding: '8px 16px', background: '#F1F5F9', border: '1px solid #E2E8F0', color: '#475569', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={async () => {
                const { row, selectedOptions, adjustedUnitPrice, qty } = conversionModal;
                setConversionModal(null);
                setConnectTarget(null);
                await ensureIngredientAndAddToCart(row, selectedOptions, adjustedUnitPrice, qty);
                setToast(t('newPo.toast.addedAsSeparate', { defaultValue: 'Added as a separate ingredient (different unit/spec).' }) as string);
              }}
              style={{ padding: '8px 16px', background: '#FEF3C7', border: '1px solid #FDE68A', color: '#92400E', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}
            >
              {t('newPo.conversion.asSeparate', '+ Add as separate ingredient')}
            </button>
            <button
              type="button"
              onClick={async () => {
                const { row, selectedOptions, adjustedUnitPrice, qty, suggested } = conversionModal;
                if (!suggested || suggested <= 0) return;
                setConversionModal(null);
                await ensureIngredientAndAddToCart(row, selectedOptions, adjustedUnitPrice, qty, suggested);
              }}
              disabled={!conversionModal.suggested || conversionModal.suggested <= 0}
              style={{
                padding: '8px 16px',
                background: conversionModal.suggested > 0 ? '#635BFF' : '#64748B',
                border: 'none', color: 'white', borderRadius: 6, fontWeight: 600,
                cursor: conversionModal.suggested > 0 ? 'pointer' : 'not-allowed'
              }}
            >
              {t('newPo.conversion.connect', 'Connect')}
            </button>
          </div>
        ) : null}
      >
        {conversionModal && (
          <>
            <p style={{ margin: '0 0 16px', color: '#475569', fontSize: 13, lineHeight: 1.5 }}>
              <strong>{conversionModal.row.name}</strong> (1 {conversionModal.row.unit || '?'}) =
              {' '}<input
                type="number"
                step="0.001"
                min="0.001"
                value={conversionModal.suggested}
                onChange={(e) => setConversionModal(prev => prev ? { ...prev, suggested: parseFloat(e.target.value) || 0 } : prev)}
                style={{ width: 100, padding: '4px 8px', border: '1px solid #C7D2FE', borderRadius: 6, fontSize: 14, fontWeight: 600 }}
              />
              {' '}<strong>{conversionModal.ingredientUnit || '?'}</strong>
            </p>
            {conversionModal.note && (
              <div style={{ padding: 10, background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 6, color: '#92400E', fontSize: 12, marginBottom: 16, lineHeight: 1.5 }}>
                {conversionModal.note}
              </div>
            )}
            <p style={{ margin: 0, fontSize: 12, color: '#475569', lineHeight: 1.5 }}>
              {t('newPo.conversion.help', 'Example — a 10kg box of an ingredient measured in kg: enter 10. A 30-piece tray measured in piece: enter 30.')}
            </p>
          </>
        )}
      </UIModal>

      <ConfirmDialog
        isOpen={!!profileIncomplete}
        onClose={() => setProfileIncomplete(null)}
        onConfirm={() => {
          setProfileIncomplete(null);
          navigate(`/restaurant/${restaurantId}/company-information`);
        }}
        title={t('newPo.error.profileTitle', 'Business details needed') as string}
        message={[
          profileIncomplete?.message || '',
          (profileIncomplete?.missing || [])
            .map(k => '· ' + (t(`newPo.profileField.${k}`, k) as string))
            .join('\n'),
          t('newPo.error.goToCompanyInfo', 'Open company information?') as string
        ].filter(Boolean).join('\n\n')}
        confirmText={t('newPo.error.openCompanyInfo', 'Open Company Info') as string}
        cancelText={t('common:cancel', 'Cancel') as string}
        variant="warning"
      />

      <ConfirmDialog
        isOpen={!!currencyConfirm}
        onClose={() => setCurrencyConfirm(null)}
        onConfirm={() => {
          const url = currencyConfirm?.settingsUrl;
          setCurrencyConfirm(null);
          if (url) navigate(url);
        }}
        title={t('newPo.error.currencyTitle', 'Currency Setup Required') as string}
        message={`${currencyConfirm?.message || ''}\n\n${t('newPo.error.goToSettings', 'Open payment settings?')}`}
        confirmText={t('newPo.error.openSettings', 'Open Settings') as string}
        cancelText={t('common:cancel', 'Cancel') as string}
        variant="warning"
      />
    </PageWrap>
  );
};

export default NewPurchaseOrderPage;
