/**
 * 발주서 공유(WhatsApp / Email) 메시지 빌더 — 단일 소스.
 *
 * 외부공급업체(솔루션 미가입)는 시스템이 자동 발송하지 않으므로 사람이 WhatsApp/이메일로 보낸다.
 * 이 빌더를 화면마다 복사하면 곧 문구가 갈라진다 → 발주 확정(Staging)과 발주 상세가 같은 함수를 쓴다.
 *
 * ⚠ 오너 승인이 필요한 매장에서는 **승인 전에 보내면 안 된다**(docs/PURCHASE_ORDER_SYSTEM.md §G-5).
 *   Staging 은 승인 필요 시 발송 버튼을 잠그고, 승인 후 상세 페이지에서 발송한다.
 */
import { lineBaseText } from './unitConversion';
import { getCurrencySymbol } from './currency';

interface SharePOItem {
  /** 판매자 자기 상품 카테고리 — 판매자 주문 상세에서만 온다(백엔드 attachSellerProductCategory). */
  seller_product_category?: { id: number; name: string; sort_order?: number } | null;
  product_name?: string | null;
  ingredient_name?: string | null;
  ingredient_id?: number;
  quantity_ordered: number | string;
  /** 수량을 따라다니는 단위(kg/g/pkt/ctn…). 발주 라인에 저장돼 있다 — 메시지에도 실린다. */
  unit?: string | null;
  /** 주문 시점 용량 스냅샷 «10 kg/BOX» 의 10 kg — 받는 쪽이 몇 kg 들이 몇 박스인지 알게 */
  base_quantity?: number | string | null;
  base_unit?: string | null;
  unit_price: number | string;
  /**
   * 공급업체 자기 판매품목 정체성(백엔드 utils/sellerProductIdentity).
   * 매핑 없는 라인·브랜드/푸드코트 판매자는 null → 내부명 폴백.
   */
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
}

export interface SharePO {
  id: number;
  po_number?: string | null;
  currency?: string | null;
  total_amount?: number | string | null;
  expected_delivery_date?: string | null;
  delivery_address?: string | null;
  items?: SharePOItem[];
  seller?: { name?: string | null; phone?: string | null; email?: string | null } | null;
  /** 주문한 쪽(매장·브랜드·푸드코트) 이름 — 서버 utils/poBuyerName 단일 소스(발주 목록·상세가 내려줌) */
  buyer_name?: string | null;
  /** 받은 주문(판매자 쪽) 응답의 구매자 — seller-orders resolveBuyerInfo */
  buyer?: { name?: string | null } | null;
}

const SHAREABLE_PO_STATUSES = ['submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received', 'received'];

/**
 * 구매자 쪽에서 이 발주를 공급업체에 공유(왓츠앱·카톡·메일)할 수 있나 — 발주 목록·상세가 같이 쓰는 한 조건.
 *
 * Irene 2026-12-26 «승인완료한 것에도 나와야 하는데 승인했을 때 한번만 되고 나머지는 안나와»
 *   → 보낸 뒤(= 승인 뒤)면 가입·외부 업체 가리지 않고, 다 받은 뒤에도 언제든 다시 보낼 수 있다.
 * 초안·승인 대기·취소는 안 된다(승인 전 발송 금지 — PURCHASE_ORDER_SYSTEM.md §G-5).
 * direct_claim_method 가 남은 발주 = 이미 사 온 물건 신고라 보낼 주문이 아니다(선금 신고는 승인 때 서버가 비운다).
 */
export function canSharePo(po: { status?: string | null; direct_claim_method?: string | null }): boolean {
  return SHAREABLE_PO_STATUSES.includes(String(po.status || '')) && !po.direct_claim_method;
}

/** 공급업체에 나가는 글의 날짜 기준 시간대 — 시장 = 말레이시아(백엔드 PDF 도 같은 값). */
export const SUPPLIER_DATE_TZ = 'Asia/Kuala_Lumpur';

/**
 * 공급업체가 읽는 날짜 «3 Nov 2026 (Tue)» — 왓츠앱·카톡·메일·배송 준비·인쇄(PDF) 공용.
 *
 * Irene 2026-12-05 «Expected delivery: 2026-11-03T00:00:00.000Z 처럼 기계 원문이 그대로 나감 → 읽는 형식, 말레이시아 기준».
 * expected_delivery_date 는 DB 에서 날짜만(DATE)인데, 어떤 응답은 그걸 «그날 0시 UTC» 로 실어 보낸다.
 * → «YYYY-MM-DD» 또는 «YYYY-MM-DDT00:00:00(.000)Z» 는 그 달력 날짜 그대로(시간대 계산으로 하루 밀리지 않게),
 *   그 밖의 시각은 말레이시아 시간으로 바꿔 날짜를 읽는다. 못 읽는 값은 원래 글자 그대로.
 * 달 이름은 en-US 짧은 이름을 쓴다(en-GB 는 9월을 «Sept» 로 써서 글자 수가 들쭉날쭉).
 */
export function supplierDateText(value: string | Date | null | undefined, timeZone: string = SUPPLIER_DATE_TZ): string {
  if (value == null || value === '') return '';
  let d: Date;
  let tz = timeZone;
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(value.trim()) : null;
  if (m) {
    d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    tz = 'UTC';
  } else {
    d = value instanceof Date ? value : new Date(String(value));
  }
  if (Number.isNaN(d.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' }).formatToParts(d);
  const get = (k: string) => parts.find((p) => p.type === k)?.value || '';
  return `${get('day')} ${get('month')} ${get('year')} (${get('weekday')})`;
}

/**
 * 메시지 **맨 첫 줄 = 주문한 매장 이름** (굵게).
 *
 * Irene 2026-12-03 «발주하면 붙는 왓츠앱 메시지들 모두 가격 있는 거 없는 거 모든 역할에 다.
 *   상단에 레스토랑 이름 붙일 수 없어? 위치가 달라서 공급업체가 바로 바로 알아야 해.»
 * 왓츠앱 대화 목록 미리보기는 첫 줄만 보인다 → 이름이 맨 위에 있어야 열기 전에도 어느 지점인지 안다.
 * 발주(구매자가 보냄)·반품·받은 주문 공유·배송 준비(가격 없음) 전부 이 한 줄을 쓴다. 이름이 없으면 줄을 만들지 않는다.
 */
export function buyerHeadLine(name: string | null | undefined, b: (s: string) => string = (s) => s): string {
  const n = String(name || '').trim();
  return n ? `${b(n)}\n` : '';
}

const buyerNameOf = (po: SharePO): string | null => po.buyer_name || po.buyer?.name || null;

/**
 * 품목 줄목록 (공급업체 상품명 [SKU] × 수량 단위 @ 단가). 이름 없으면 #id.
 *
 * 이 메시지는 **공급업체에게 나간다** → 공급업체 판매품목명 + SKU 만 쓴다.
 *
 * 🔴 2026-08-31 Irene: *"왓츠앱이 공급업체에게 보내는 건데 우리 이름 저장한 것까지 보낼 필요 있어?"*
 *   그전에는 이름이 다르면 `(ref: 우리내부명)` 을 뒤에 붙였다. 받는 쪽에는 쓸모없는 정보고
 *   (자기 창고엔 그 이름이 없다) 우리 내부 재고 명명 규칙만 노출된다 → **제거**.
 *   같은 원칙을 거래 인보이스·발주 메일에도 적용했다(services/purchaseOrderService · utils/poEmailItems).
 *   매핑이 없는 라인(외부 판매자·옛 발주)만 내부명으로 폴백한다 — 빈칸이 되면 뭘 주문했는지도 안 보인다.
 *
 * 단위도 함께 싣는다 — Irene: *"인보이스랑 모든 곳에 다 단위 따라다녀야"*.
 * 수량만 있고 단위가 없으면 받는 쪽이 5개인지 5kg인지 알 수 없다.
 *
 * 🔴 2026-08-31 Irene(2차): *"왓츠앱으로 주는 형태가 보기가 너무 어려운데. 공급업체가 체크하고
 *   주문 내역대로 정리하기 어려울 것 같아. 몇개인지도 모르겠고 … 이름 옆에도 내용이 따라 붙어서
 *   이름이 잘 안보이는데 이름만 굵게하는 건 어때?"*
 *   그전엔 한 줄에 이름·SKU·수량·단가를 다 붙여 이름이 묻혔고, 품목이 몇 개인지도 셀 수 없었다.
 *   (매장은 이 화면 대신 **캡처를 보내는 게 더 낫다**고 느끼고 있었다 — 그게 실패 신호였다.)
 *   → ①품목명 **굵게**(WhatsApp `*bold*`) ②이름과 수량을 **줄 분리** ③**번호 매김**(받는 쪽이
 *     하나씩 체크하며 담을 수 있게) ④줄마다 **소계** ⑤머리말에 **품목 수** 명시.
 *   `bold()` 는 채널별로 다르다 — 왓츠앱은 `*..*`, 메일(mailto 평문)은 굵게가 없어 그대로 둔다.
 * (설계: docs/PURCHASE_ORDER_SYSTEM.md 발주 알림 메일 품목표 절)
 */
/**
 * 공급업체가 **실제로 쓰는 품목코드**인지 판정 — 단일 소스(화면·왓츠앱·메일이 같은 규칙).
 *
 * 🔴 2026-08-31 Irene: "여기에 나오는 리스트는 코드들 왜 없앴어?"
 *   화면에서 뺀 적은 없었다(원래 없었다). 문제는 반대로 **왓츠앱에 쓸모없는 코드를 넣은 것**이었다.
 *   실측: `SP-10-0011` 류는 **우리 시스템 자동 채번**이라 공급업체는 모르는 번호다.
 *   진짜 공급업체 코드를 가진 곳은 LSH 뿐(61개 중 57개 · 예 `1100-013`, `2017-013`);
 *   TaiYangFresh 36 / AIM 11 / Guan Kee 10 / Hokkaido 1 은 **실제코드 0개**.
 *   → `SP-<숫자>-<숫자>` 패턴은 감춘다. 받는 쪽이 모르는 번호는 소음일 뿐이다.
 */
export function isRealSupplierSku(sku?: string | null): boolean {
  if (!sku) return false;
  return !/^SP-\d+-\d+$/i.test(sku.trim());
}

/**
 * 공급업체에게 나가는 문서에 **우리 재고 이름**이 대신 나갈 때(판매 상품 연결이 없는 줄) 끝의 한글 괄호를 뗀다.
 * 판매 상품 이름(seller_product_name)은 **그대로** 쓴다 — Irene 2026-09-11 「원래 공급업체 아이템 이름이랑 우리 재고아이템 이름 달라」
 * 「New Seoul Mart 만 영어(한글) 그대로」: 공급업체 상품 이름은 저장된 모양이 곧 공급업체에게 보일 모양이다.
 * 우리 재고 이름은 «English (한글)» 이라, 연결 없는 줄에서만 한글을 뗀다.
 * 끝에 붙은 **한 덩어리 괄호**에 한글이 있을 때만 뗀다 — «Green Chilli Padi(Cili Api Hijau) (청양고추(칠리파디))» 처럼
 * 괄호 안에 괄호가 있어도 균형을 맞춰 찾는다. 가운데 박힌 한글·한글뿐인 이름은 그대로 둔다(빈칸 방지).
 * ⛔ 서버 dev-backend/utils/sellerProductIdentity.js `supplierFacingName` 과 같은 규칙.
 */
export function supplierFacingName(name?: string | null): string {
  const s = String(name || '').trim();
  if (!s || !/[가-힣]/.test(s) || !/[)）]$/.test(s)) return s;
  let depth = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === ')' || ch === '）') depth++;
    else if (ch === '(' || ch === '（') {
      depth--;
      if (depth === 0) {
        const head = s.slice(0, i).trim();
        return /[가-힣]/.test(s.slice(i)) && head ? head : s;
      }
    }
  }
  return s;
}

/**
 * 발주 내용(POs)에 찍히는 줄 이름 — **판매자(공급업체) 상품 이름이 앞**, 우리 재고 이름은 뒤.
 *
 * Irene 2026-09-11 「POs에서부터 발주내용이니까 공급업체 이름으로야」 ·
 *                  「발주관리에 나오는 우리 재고 리스트는 우리 이름 한글까지 나오는 거고」
 *   → 발주 품목·입고 줄·반품 줄은 이 함수를, **재고 목록·발주 제안**은 우리 이름을 그대로 쓴다(이 함수 아님).
 *
 * 규칙: main = 판매 상품 이름, 없으면 우리 이름(옛 발주·브랜드 판매자는 판매 상품 이름이 없다).
 *       sub  = main 과 다를 때의 우리 이름(«영문(한글)» — 주방이 알아보는 이름이라 지우지 않는다). 같으면 빈 문자열.
 * ⛔ 이름 규칙을 화면마다 복사하지 말 것 — 서버 단일 소스는 utils/sellerProductIdentity.js 다.
 */
export function poItemName(item?: {
  seller_product_name?: string | null;
  ingredient_name?: string | null;
  description?: string | null;
} | null): { main: string; sub: string } {
  const seller = (item?.seller_product_name || '').trim();
  const ours = (item?.ingredient_name || item?.description || '').trim();
  if (!seller) return { main: ours, sub: '' };
  return { main: seller, sub: seller === ours ? '' : ours };
}

/** 줄 수량 표기 «10 kg × 3 BOX» — 발주 공유·배송 준비 목록이 같은 규칙을 쓴다(unitConversion lineQtyText 와 같음). */
export function poItemQtyText(it: SharePOItem, formatQuantity: (q: any) => string): string {
  const base = lineBaseText(it);
  return `${base ? base + ' × ' : ''}${formatQuantity(it.quantity_ordered)}${it.unit ? ' ' + it.unit : ''}`;
}

export function poItemLines(
  po: SharePO,
  formatQuantity: (q: any) => string,
  bold: (s: string) => string = (s) => s,
): string {
  return (po.items || []).map((it) => {
    const internalName = it.product_name || it.ingredient_name || ('Item #' + it.ingredient_id);
    const mainName = it.seller_product_name || supplierFacingName(internalName);
    // 2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게」 — «10 kg × 3 BOX» (규칙 = unitConversion lineQtyText 와 같음)
    const qty = poItemQtyText(it, formatQuantity);
    const price = parseFloat(String(it.unit_price)).toFixed(2);
    const lineTotal = (Number(it.quantity_ordered) * Number(it.unit_price)).toFixed(2);
    const sku = isRealSupplierSku(it.seller_product_sku) ? `  [${it.seller_product_sku}]` : '';
    // 🔴 2026-08-31 Irene(3차): "단위랑 단가를 2줄로 내렸어? 번호를 붙인거랑 줄이 이상하게
    //   나열되서 보기 어렵잖아. 이럴거면 그냥 한줄이 낫겠어" → 번호·줄바꿈 철회, **한 줄**로 환원.
    //   남기는 개선은 ①이름 굵게(원래 Irene 제안) ②단위 ③줄별 소계 ④머리말 품목 수.
    //   교훈: 정보를 더 넣는 것보다 **한 줄에서 이름이 먼저 읽히는 것**이 중요했다.
    //   한 줄: `- *Kimchi*  10 kg × 3 BOX @ 48.00 = 144.00` — 수량 표기에 «×» 가 들어가 가격 앞은 «@»(Staging 과 같음)
    return `- ${bold(mainName)}${sku}  ${qty} @ ${price} = ${lineTotal}`;
  }).join('\n');
}

/**
 * WhatsApp 발송 — 판매자 번호가 있으면 그 번호로, 없으면 연락처 선택 화면으로.
 * WhatsApp 은 `*텍스트*` 를 굵게 렌더한다 → 품목명·합계를 굵게 해 스캔이 쉽게.
 */
export function sharePoViaWhatsApp(po: SharePO, formatQuantity: (q: any) => string): void {
  const text = encodeURIComponent(poShareText(po, formatQuantity, (s) => `*${s}*`));
  const phone = po.seller?.phone ? po.seller.phone.replace(/\D/g, '') : '';
  window.open(`https://wa.me/${phone}?text=${text}`, '_blank');
}

/** 발주 공유 글 — 왓츠앱(굵게 `*`)·카톡·다른 앱(굵게 없음)이 같은 글을 쓴다. */
export function poShareText(po: SharePO, formatQuantity: (q: any) => string, b: (s: string) => string = (s) => s): string {
  const cur = getCurrencySymbol(po.currency || 'MYR');
  const count = (po.items || []).length;
  return (
    buyerHeadLine(buyerNameOf(po), b) +
    `${b('PURCHASE ORDER')}\n` +
    `${po.po_number || '#' + po.id}\n` +
    `${po.seller?.name ? po.seller.name + '\n' : ''}` +
    `\n${b(`Items (${count})`)}\n` +
    `${poItemLines(po, formatQuantity, b) || '(none)'}\n\n` +
    `${b(`TOTAL: ${cur} ${parseFloat(String(po.total_amount || '0')).toFixed(2)}`)}\n` +
    `${po.expected_delivery_date ? '\nExpected delivery: ' + supplierDateText(po.expected_delivery_date) : ''}` +
    `${po.delivery_address ? '\nDeliver to: ' + po.delivery_address : ''}` +
    `\n\nPlease confirm this order.`
  );
}

/** Email 발송 — 판매자 이메일이 없으면 false 반환(호출부가 안내). */
export function sharePoViaEmail(po: SharePO, formatQuantity: (q: any) => string): boolean {
  if (!po.seller?.email) return false;
  // 메일도 매장 이름이 먼저 보이게 — 제목 끝 + 본문 첫 줄 (Irene 2026-12-03 «권고대로» · Fable 권고 2)
  const buyer = String(buyerNameOf(po) || '').trim();
  const subject = encodeURIComponent(`Purchase Order ${po.po_number || '#' + po.id}${buyer ? ' — ' + buyer : ''}`);
  const body = encodeURIComponent(
    `${buyer ? 'From: ' + buyer + '\n\n' : ''}` +
    `Dear ${po.seller.name},\n\nWe would like to place a purchase order:\n\n` +
    `PO #: ${po.po_number || po.id}\n\n` +
    `Items (${(po.items || []).length}):\n${poItemLines(po, formatQuantity) || '(none)'}\n\n` +
    `Total: ${getCurrencySymbol(po.currency || 'MYR')} ${parseFloat(String(po.total_amount || '0')).toFixed(2)}\n` +
    `${po.expected_delivery_date ? 'Expected: ' + supplierDateText(po.expected_delivery_date) + '\n' : ''}` +
    `${po.delivery_address ? 'Deliver to: ' + po.delivery_address + '\n' : ''}` +
    `\nPlease confirm receipt of this order.\n\nThank you.`
  );
  window.location.href = `mailto:${po.seller.email}?subject=${subject}&body=${body}`;
  return true;
}

/**
 * 판매자 주문 품목을 **판매자 카테고리별로** 묶는다 — 상세 팝업과 WhatsApp 공유가 같은 함수를 쓴다.
 *
 * Irene 2026-09-29 「주문순서대로 안들어오고 카테고리별로 묶어서 주문관리하게」.
 * 순서: 카테고리 sort_order → 이름. 카테고리 없는 줄(판매 상품 연결 없음)은 맨 뒤 한 묶음(name = null).
 * 묶음 안의 줄은 원래 주문 순서를 유지한다(같은 카테고리 안에서 다시 섞지 않는다).
 */
export function groupItemsBySellerCategory<T extends { seller_product_category?: { id: number; name: string; sort_order?: number } | null }>(
  items: T[] | null | undefined,
): { key: string; name: string | null; items: T[] }[] {
  const groups = new Map<string, { key: string; name: string | null; sort: number; items: T[] }>();
  for (const it of items || []) {
    const c = it.seller_product_category;
    const key = c ? `c${c.id}` : 'none';
    if (!groups.has(key)) groups.set(key, { key, name: c ? c.name : null, sort: c ? Number(c.sort_order) || 0 : 0, items: [] });
    groups.get(key)!.items.push(it);
  }
  return Array.from(groups.values())
    .sort((a, b) => {
      if (a.name === null) return 1;
      if (b.name === null) return -1;
      return a.sort - b.sort || a.name.localeCompare(b.name);
    })
    .map(({ key, name, items: rows }) => ({ key, name, items: rows }));
}

/**
 * 받은 주문(판매자 쪽)을 WhatsApp 으로 넘긴다 — **판매자 자기 팀 그룹챗**용.
 *
 * Irene 2026-09-29 「그룹챗에 항상 넘기는데 주문이 많으면 캡쳐가 안돼」.
 * 받는 사람은 판매자 내부 팀이라 번호를 정하지 않는다 → WhatsApp 이 대화(그룹) 선택 화면을 연다.
 * 줄 모양은 발주 공유(poItemLines)와 같다 — 이름 굵게, 한 줄(2026-08-31 Irene 「그냥 한줄이 낫겠어」).
 * 품목은 판매자 카테고리별로 묶는다(groupItemsBySellerCategory). 카테고리 없는 줄 제목은 호출부가 번역해 넘긴다.
 */
export function shareSellerOrderViaWhatsApp(
  po: SharePO & { buyer?: { name?: string | null } | null; notes?: string | null },
  formatQuantity: (q: any) => string,
  otherLabel: string,
): void {
  window.open(`https://wa.me/?text=${encodeURIComponent(sellerOrderShareText(po, formatQuantity, otherLabel, (s) => `*${s}*`))}`, '_blank');
}

/** 받은 주문 공유 글 — 왓츠앱·카톡·다른 앱 공용. */
export function sellerOrderShareText(
  po: SharePO & { buyer?: { name?: string | null } | null; notes?: string | null },
  formatQuantity: (q: any) => string,
  otherLabel: string,
  b: (s: string) => string = (s) => s,
): string {
  const cur = getCurrencySymbol(po.currency || 'MYR');
  const groups = groupItemsBySellerCategory(po.items || []);
  const body = groups.map(g => {
    const title = b(`${g.name || otherLabel} (${g.items.length})`);
    return `${title}\n${poItemLines({ ...po, items: g.items }, formatQuantity, b)}`;
  }).join('\n\n');
  return (
    buyerHeadLine(buyerNameOf(po), b) +
    `${b('ORDER')} ${po.po_number || '#' + po.id}\n` +
    `${po.expected_delivery_date ? 'Delivery: ' + supplierDateText(po.expected_delivery_date) + '\n' : ''}` +
    `${po.delivery_address ? 'Deliver to: ' + po.delivery_address + '\n' : ''}` +
    `${po.notes ? 'Note: ' + po.notes + '\n' : ''}` +
    `\n${body || '(none)'}\n\n` +
    `${b(`Items: ${(po.items || []).length} · TOTAL: ${cur} ${parseFloat(String(po.total_amount || '0')).toFixed(2)}`)}`
  );
}

/**
 * 받은 주문을 **배송 준비용**으로 넘긴다 — 가격·SKU 없이 «무엇을 몇 개» 만 (판매자 자기 직원용).
 *
 * Irene 2026-10-05 「가격말고 딱 일하게 배송준비해야하는 정보만 보내는 버튼도 추가해주면 안돼?」 · 「지금 보기가 너무 정신없어. 스탭에게는」.
 * 굵게는 머리글·카테고리 제목만(품목 줄마다 `*` 가 붙으면 정신없다). 카테고리 묶음·수량 표기는 주문 공유와 같은 규칙.
 */
export function shareSellerPackingListViaWhatsApp(
  po: SharePO & { buyer?: { name?: string | null } | null; notes?: string | null },
  formatQuantity: (q: any) => string,
  otherLabel: string,
): void {
  window.open(`https://wa.me/?text=${encodeURIComponent(sellerPackingListText(po, formatQuantity, otherLabel, (s) => `*${s}*`))}`, '_blank');
}

/** 배송 준비 글 — 왓츠앱·카톡·다른 앱 공용. */
export function sellerPackingListText(
  po: SharePO & { buyer?: { name?: string | null } | null; notes?: string | null },
  formatQuantity: (q: any) => string,
  otherLabel: string,
  b: (s: string) => string = (s) => s,
): string {
  const groups = groupItemsBySellerCategory(po.items || []);
  const body = groups.map(g => {
    const lines = g.items.map((it: SharePOItem) => {
      const internalName = it.product_name || it.ingredient_name || ('Item #' + it.ingredient_id);
      const name = it.seller_product_name || supplierFacingName(internalName);
      return `- ${name} — ${poItemQtyText(it, formatQuantity)}`;
    }).join('\n');
    return `${b(g.name || otherLabel)}\n${lines}`;
  }).join('\n\n');
  return (
    buyerHeadLine(buyerNameOf(po), b) +
    `${b('PACKING')} ${po.po_number || '#' + po.id}\n` +
    `${po.expected_delivery_date ? 'Delivery: ' + supplierDateText(po.expected_delivery_date) + '\n' : ''}` +
    `${po.delivery_address ? 'Deliver to: ' + po.delivery_address + '\n' : ''}` +
    `${po.notes ? 'Note: ' + po.notes + '\n' : ''}` +
    `\n${body || '(none)'}\n\n` +
    `Items: ${(po.items || []).length}`
  );
}
