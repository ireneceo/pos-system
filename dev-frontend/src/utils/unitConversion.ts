/**
 * Unit Conversion Utility
 *
 * 재료 단위 변환 및 비용 계산을 위한 유틸리티
 */

// Standard units list
export const STANDARD_UNITS = [
  // Weight
  { value: 'kg', label: 'kg (kilogram)', category: 'weight', baseUnit: 'g', multiplier: 1000 },
  { value: 'g', label: 'g (gram)', category: 'weight', baseUnit: 'g', multiplier: 1 },
  { value: 'mg', label: 'mg (milligram)', category: 'weight', baseUnit: 'g', multiplier: 0.001 },
  // Volume
  { value: 'L', label: 'L (liter)', category: 'volume', baseUnit: 'ml', multiplier: 1000 },
  { value: 'ml', label: 'ml (milliliter)', category: 'volume', baseUnit: 'ml', multiplier: 1 },
  // Count
  { value: 'piece', label: 'piece', category: 'count', baseUnit: 'piece', multiplier: 1 },
  { value: 'pack', label: 'pack', category: 'count', baseUnit: 'pack', multiplier: 1 },
  { value: 'box', label: 'box', category: 'count', baseUnit: 'box', multiplier: 1 },
  { value: 'can', label: 'can', category: 'count', baseUnit: 'can', multiplier: 1 },
  { value: 'bottle', label: 'bottle', category: 'count', baseUnit: 'bottle', multiplier: 1 },
  { value: 'bag', label: 'bag', category: 'count', baseUnit: 'bag', multiplier: 1 },
  // Serving
  { value: 'portion', label: 'portion', category: 'serving', baseUnit: 'portion', multiplier: 1 },
  { value: 'serving', label: 'serving', category: 'serving', baseUnit: 'serving', multiplier: 1 },
  // Cooking
  { value: 'tbsp', label: 'tbsp (tablespoon)', category: 'cooking', baseUnit: 'ml', multiplier: 15 },
  { value: 'tsp', label: 'tsp (teaspoon)', category: 'cooking', baseUnit: 'ml', multiplier: 5 },
  { value: 'cup', label: 'cup', category: 'cooking', baseUnit: 'ml', multiplier: 240 },
];

// 단위 값만 추출한 배열
export const UNIT_VALUES = STANDARD_UNITS.map(u => u.value);

// 카테고리별 단위 그룹
export const UNIT_GROUPS = {
  weight: STANDARD_UNITS.filter(u => u.category === 'weight'),
  volume: STANDARD_UNITS.filter(u => u.category === 'volume'),
  count: STANDARD_UNITS.filter(u => u.category === 'count'),
  serving: STANDARD_UNITS.filter(u => u.category === 'serving'),
  cooking: STANDARD_UNITS.filter(u => u.category === 'cooking'),
};

/**
 * 단위 정보 가져오기
 */
export const getUnitInfo = (unit: string) => {
  return STANDARD_UNITS.find(u => u.value === unit);
};

/**
 * 수량 입력의 증감 단위(step) — **단위가 정한다.** (2026-08-25)
 *
 * 팩·개·박스처럼 쪼갤 수 없는 단위는 1씩, 무게·부피는 소수(0.01) 입력이 의미가 있다.
 * 발주 카트·수령·반품 수량이 전부 `step="0.01"` 로 고정돼 있어 팩 상품에서 화살표를
 * 한 번 누르면 0.01 씩 오르던 것을 이 함수 하나로 통일한다.
 * 모르는 단위는 **세는 것으로 본다**(1) — 발주 수량의 대부분이 팩·개다.
 * ⚠️ 단가·단위환산 비율 입력에는 쓰지 말 것. 그건 원래 소수가 맞다.
 */
const DISCRETE_UNIT_CATEGORIES = ['count', 'serving'];

export const qtyStepForUnit = (unit?: string | null): number => {
  const key = (unit || '').trim().toLowerCase();
  if (!key) return 1;
  // getUnitInfo 는 대소문자 정확일치라 'L' / 'KG' 같은 표기를 놓친다. 여기서만 느슨하게 본다.
  const info = STANDARD_UNITS.find(u => u.value.toLowerCase() === key);
  if (!info) return 1;
  return DISCRETE_UNIT_CATEGORIES.includes(info.category) ? 1 : 0.01;
};

/**
 * 두 단위가 변환 가능한지 확인
 */
export const canConvert = (fromUnit: string, toUnit: string): boolean => {
  const fromInfo = getUnitInfo(fromUnit);
  const toInfo = getUnitInfo(toUnit);

  if (!fromInfo || !toInfo) return false;

  // 같은 baseUnit이면 변환 가능
  return fromInfo.baseUnit === toInfo.baseUnit;
};

/**
 * 단위 변환
 * @param value 변환할 값
 * @param fromUnit 원래 단위
 * @param toUnit 목표 단위
 * @returns 변환된 값 또는 null (변환 불가)
 */
export const convertUnit = (value: number, fromUnit: string, toUnit: string): number | null => {
  if (fromUnit === toUnit) return value;

  const fromInfo = getUnitInfo(fromUnit);
  const toInfo = getUnitInfo(toUnit);

  if (!fromInfo || !toInfo) return null;
  if (fromInfo.baseUnit !== toInfo.baseUnit) return null;

  // 기본 단위로 변환 후 목표 단위로 변환
  const baseValue = value * fromInfo.multiplier;
  return baseValue / toInfo.multiplier;
};

/**
 * 재료 비용 계산 (단위 변환 포함)
 * @param ingredientUnitCost 재료의 단위당 비용 (예: 10 RM/kg)
 * @param ingredientUnit 재료 등록 단위 (예: kg)
 * @param recipeQuantity 레시피에서 사용하는 양 (예: 300)
 * @param recipeUnit 레시피 단위 (예: g)
 * @returns 계산된 비용 또는 null
 */
export const calculateIngredientCost = (
  ingredientUnitCost: number,
  ingredientUnit: string,
  recipeQuantity: number,
  recipeUnit: string
): number | null => {
  // 같은 단위면 바로 계산
  if (ingredientUnit === recipeUnit) {
    return ingredientUnitCost * recipeQuantity;
  }

  // 레시피 수량을 재료 단위로 변환
  const convertedQuantity = convertUnit(recipeQuantity, recipeUnit, ingredientUnit);

  if (convertedQuantity === null) {
    // 변환 불가 - 단위가 다른 카테고리
    console.warn(`Cannot convert ${recipeUnit} to ${ingredientUnit}`);
    return null;
  }

  return ingredientUnitCost * convertedQuantity;
};

/**
 * 수량 표시 포맷 — 정수는 소수점 없이(1), 소수는 2자리(1.50).
 * 금액과 달리 수량은 "1.00" 이 오히려 혼란스럽다(2026-07-12 Irene).
 */
export const formatQuantity = (quantity: number | string): string => {
  const n = typeof quantity === 'number' ? quantity : parseFloat(quantity);
  if (!Number.isFinite(n)) return '0';
  // 정수는 소수점 없이, 소수는 **잔여 0 을 떼고** 보여준다 — `1.50 kg` 이 아니라 `1.5 kg`.
  //   무게·부피 발주(measure)가 생기면서 같은 수가 화면마다 `1.5` / `1.50` 로 갈렸다.
  //   ⛔ 여기서 반올림하지 말 것 — 1.5 를 2 로 만들면 입고·청구가 틀려 보인다.
  //   이 함수가 수량 표시의 **단일 소스**다(카트·staging·상세·인쇄). 로컬 포매터를 새로 만들지 말 것.
  return n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
};

/**
 * 단위별 표시 포맷
 */
export const formatQuantityWithUnit = (quantity: number, unit: string): string => {
  return `${formatQuantity(quantity)} ${unit}`;
};

/**
 * 레시피 단위당 비용 계산
 * @param totalCost 총 재료비
 * @param yieldAmount 생산량
 * @param yieldUnit 생산 단위
 */
export const calculateCostPerUnit = (
  totalCost: number,
  yieldAmount: number,
  yieldUnit: string
): { cost: number; unit: string } => {
  if (yieldAmount <= 0) {
    return { cost: totalCost, unit: yieldUnit };
  }
  return {
    cost: totalCost / yieldAmount,
    unit: yieldUnit
  };
};

/**
 * 최소 주문 수량 파싱 — **소수를 보존한다.**
 *
 * 왜 (2026-08-30): `min_order_quantity` 를 INT → DECIMAL(10,2) 로 넓혔는데
 * 폼 5곳이 전부 `parseInt` 로 잘라 보내고 있었다. 판매자가 "최소 0.5kg" 을 입력해도
 * 서버에 1 이 도착했다. 백엔드도 같은 이유로 `utils/quantity.js` 의
 * `parseMinOrderQty` 로 일원화했다(전수 목록 = docs/PURCHASE_ORDER_SYSTEM.md §2-⑥-a).
 *
 * ⛔ 새 폼에서 `parseInt(min_order_quantity)` 를 쓰지 말 것.
 *
 * 경계: '0.5'→0.5 · '0.01'→0.01 · '0'→fallback · 음수/NaN/''/null→fallback
 */
export const parseMinOrderQty = (v: unknown, fallback = 1): number => {
  const n = parseFloat(String(v));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * 최소주문 **하한** (2026-10-05 Fable 설계 §4-A) — 서버 dev-backend/utils/poMinOrder.js `effectiveMinOrder` 와 같은 규칙.
 * 값 1(칸 기본값)은 «정하지 않음» 이라 하한이 없다(null) — 무게 주문 0.5 kg 같은 소수 주문이 막히지 않게.
 * 1 이 아닌 값(22 · 5 · 0.5)이면 그 값이 하한이다. 그 위로는 자유(배수 아님).
 */
export const minQtyOf = (seller?: { min_order_quantity?: unknown } | null): number | null => {
  const n = parseMinOrderQty(seller?.min_order_quantity, NaN);
  return Number.isFinite(n) && n !== 1 ? n : null;
};

/**
 * 서버 400 BELOW_MIN_ORDER 의 `data.violations` → 사람이 읽는 한 줄들 (2026-10-05).
 * 예: «K-Yukgaejang Beef 45g — 최소 22 pack (지금 5)». t 는 purchaseOrders 네임스페이스 번역 함수.
 */
export const minOrderViolationText = (
  violations: Array<{ description?: string | null; quantity?: number | string; min?: number | string; unit?: string | null }> | null | undefined,
  t: (key: string, opts?: any) => any,
): string => (violations || []).map(v => t('minOrder.violation', {
  defaultValue: '{{name}} — minimum {{min}} {{unit}} (now {{qty}})',
  name: v.description || '', min: formatQuantity(Number(v.min) || 0), unit: v.unit || '', qty: formatQuantity(Number(v.quantity) || 0),
}) as string).join(' / ');

/**
 * 서버 400 SELLER_PRODUCT_INACTIVE 의 `data.lines` → 한 줄 (2026-10-09).
 * 판매자가 끈 상품이 담긴 줄 — 서버 utils/poSellerProductActive.js. t 는 purchaseOrders 네임스페이스.
 */
export const inactiveSellerProductText = (
  lines: Array<{ description?: string | null; seller_product_name?: string | null }> | null | undefined,
  t: (key: string, opts?: any) => any,
): string => t('sellerInactive.error', {
  defaultValue: 'No longer sold by the seller: {{names}}. Remove these items to continue.',
  names: (lines || []).map(l => l.description || l.seller_product_name || '').filter(Boolean).join(', '),
}) as string;

/**
 * 서버 400 BRAND_STOCK_SHORT 의 `data.lines` → 한 줄 (2026-11-03 phase2 §4-3).
 * 브랜드가 «보내기 막기» 를 켜 두었고, 이 주문이 브랜드의 남은 재고보다 많을 때 — 서버 utils/sellerStockPool.js.
 * t 는 purchaseOrders 네임스페이스.
 */
export const brandStockShortText = (
  lines: Array<{ description?: string | null; requested?: number | string; available_units?: number | string | null; order_unit?: string | null }> | null | undefined,
  t: (key: string, opts?: any) => any,
): string => t('brandStockShort.error', {
  defaultValue: 'The brand can\'t accept more than its stock right now: {{items}}. Reduce the quantity to continue.',
  items: (lines || []).map(l => t('brandStockShort.line', {
    defaultValue: '{{name}} — up to {{max}} {{unit}} (ordered {{qty}})',
    name: l.description || '', max: formatQuantity(Number(l.available_units) || 0), unit: l.order_unit || '', qty: formatQuantity(Number(l.requested) || 0),
  }) as string).join(' / '),
}) as string;

/**
 * 판매상품 주문 방식 — 백엔드 ENUM 과 같은 목록(models/SupplierProduct.js).
 * 'pack'    = 개수로 주문 (팩/박스/포대) — 기본이자 기존 동작
 * 'measure' = 무게·부피로 주문 (kg·g·L·ml, 소수)
 */
export type OrderMode = 'pack' | 'measure';
export const ORDER_MODES: OrderMode[] = ['pack', 'measure'];

/**
 * 발주 «용량 · 포장단위 × 수량» — 화면 단일 소스 (2026-09-11)
 *
 * Irene: 「발주할 때 기본용량 포장단위가 있고 거기에 수량이 올라가는 거잖아. 수량에 포장단위가 붙는거고.」
 * 표시: `Kimchi · 10 kg/BOX · × 3 BOX @ 48.00`
 * ⛔ 서버 dev-backend/utils/poLineSpec.js 와 **같은 규칙**이다. 한쪽만 바꾸지 말 것.
 * ⚠ 라벨이다 — 재고 환산은 unit_conversion, 금액은 quantity × unit_price.
 */

/**
 * 포장단위 입력 제안(자유 입력은 계속 허용).
 * 2026-09-11 Irene 「포장단위 중 없는 거 있으면 추가해주고」 · Fable «풀네임 통일» — pkt→pack · btl→bottle · ea→piece · ctn→carton · 매→sheet.
 * 2026-09-13 Irene 「ea 도 추가해줄래?」 → `ea` 를 제안 목록에 되살렸다(매장에서 실제로 쓰는 말). 서버는 포장단위를 자유 문자열로 저장하므로(`utils/poLineSpec.normalizePackageUnit`) 고쳐 쓰지 않는다.
 * 어휘 단일 기준: docs/TRADE_STRUCTURE.md §2-2 «판매 상품 규격 표기·어휘».
 */
export const PACKAGE_UNIT_SUGGESTIONS = ['pack', 'box', 'bag', 'bottle', 'can', 'tin', 'tub', 'drum', 'tray', 'carton', 'roll', 'bundle', 'sheet', 'sack', 'jar', 'piece', 'ea'];

/**
 * 취급단위(내용물) 선택지 — 포장단위(pack·bottle·box…)는 여기 없다(같은 칸에 섞이면 «1 pack/pack» 같은 규격이 생긴다).
 * 이미 포장 이름이 저장된 옛 상품은 `withCurrentUnit` 으로 그 값을 선택지에 남겨, 편집만 해도 몰래 바뀌지 않게 한다.
 */
export const CONTENT_UNIT_OPTIONS = ['kg', 'g', 'L', 'ml', 'piece'];
export const withCurrentUnit = (options: string[], current?: string | null): string[] =>
  current && !options.includes(current) ? [...options, current] : options;

export interface SellerUnitFields {
  seller_unit?: string | null;          // 판매 상품 취급단위(내용물, kg)
  base_quantity?: number | string | null; // 취급 기준숫자(10)
  seller_package_unit?: string | null;  // 기준단위(포장, BOX)
  order_mode?: string | null;
}

/**
 * 판매자에게서 살 때 **수량에 붙는 단위**.
 * 포장단위 → (용량이 1 이 아니면) pack → 내용물 단위 → 우리 재고 단위.
 * 무게로 주문(measure)은 kg 자체가 주문 단위다.
 */
export const sellerOrderUnitOf = (seller?: SellerUnitFields | null, fallbackUnit?: string | null): string => {
  if (!seller) return fallbackUnit || '';
  if (seller.order_mode === 'measure') return seller.seller_unit || fallbackUnit || '';
  const bq = Number(seller.base_quantity);
  const pkg = String(seller.seller_package_unit || '').trim();
  return pkg
    || (seller.seller_unit && Number.isFinite(bq) && bq > 0 && bq !== 1 ? 'pack' : '')
    || seller.seller_unit || fallbackUnit || '';
};

/** 판매자 상품의 용량 문구 «10 kg/BOX». «1 kg/kg» 처럼 같은 말 반복이면 빈 문자열. */
export const sellerSpecText = (seller?: SellerUnitFields | null, fallbackUnit?: string | null): string => {
  if (!seller || seller.order_mode === 'measure' || !seller.seller_unit) return '';
  const bq = Number(seller.base_quantity);
  if (!Number.isFinite(bq) || bq <= 0) return '';
  const unit = sellerOrderUnitOf(seller, fallbackUnit);
  // 용량 1 이면서 «1 kg/kg» 같은 말 반복이거나 «1 piece/bottle»(용량 미상 · 개수 상품)이면 문구 없이 «1 bottle» 로 접는다
  //   (2026-09-11 Fable — 취급단위 칸에 포장 이름을 넣지 않고 piece 로 두기 때문에 생기는 모양. 서버 poLineSpec.js 와 같은 규칙)
  const su = seller.seller_unit.toLowerCase();
  if (bq === 1 && (su === unit.toLowerCase() || su === 'piece')) return '';
  return `${formatQuantity(bq)} ${seller.seller_unit}${unit ? '/' + unit : ''}`;
};

/**
 * 상품 카드·발주처 칩의 규격 한 줄 (2026-09-11 Irene 「붙여두고 알기 쉽게 … 1kg/pack 이런식으로」).
 * 용량 문구가 있으면 «10 kg/BOX», 없으면 수량에 붙는 단위 하나(«pack» · 무게 주문은 «kg»). 칸을 따로 늘어놓지 않는다.
 */
export const sellerSpecLabel = (seller?: SellerUnitFields | null, fallbackUnit?: string | null): string => {
  const spec = sellerSpecText(seller, fallbackUnit);
  if (spec) return spec;
  const unit = sellerOrderUnitOf(seller, fallbackUnit);
  if (!unit) return '';
  return seller?.order_mode === 'measure' ? unit : `1 ${unit}`;
};

/**
 * 재료·브랜드 재고아이템 **자기 규격** 한 줄 — 판매 상품과 같은 모양(2026-09-11 Irene 「모든 아이템 정보에 다 똑같이」).
 * 다섯 칸(§2-2): unit(취급단위) · base_quantity · package_unit(기준단위, 비면 unit) · package_quantity(보통 1).
 * 기준양이 1 이 아니면 «1980 ml/6 bottle». 옛 데이터(pack/pack/1 · pack/null)는 «1 pack» 으로 깨지지 않게.
 */
export const stockSpecLabel = (item?: {
  unit?: string | null; base_quantity?: number | string | null;
  package_unit?: string | null; package_quantity?: number | string | null;
} | null): string => {
  if (!item || !item.unit) return '';
  const pq = Number(item.package_quantity);
  const pkg = String(item.package_unit || '').trim() || item.unit;
  // 기준단위 = 취급단위면 접는다 — 9/5 임시값(g·1000·g·1000)이 «1000 g/1000 g» 로 찍혔다
  //   (2026-12-12 Fable 설계 .claude/fable-design-20261212-supplier-basis-stock.md).
  if (pkg.toLowerCase() === String(item.unit).toLowerCase()) {
    const bq = Number(item.base_quantity);
    // 기준숫자 1 이면 «1 pack» — 기존 계약(packSpec.test) 그대로
    return `${formatQuantity(Number.isFinite(bq) && bq > 0 ? bq : 1)} ${item.unit}`;
  }
  if (Number.isFinite(pq) && pq > 0 && pq !== 1) {
    const bq = Number(item.base_quantity);
    return `${formatQuantity(Number.isFinite(bq) && bq > 0 ? bq : 1)} ${item.unit}/${formatQuantity(pq)} ${pkg}`;
  }
  return sellerSpecLabel({ seller_unit: item.unit, base_quantity: item.base_quantity ?? 1, seller_package_unit: pkg, order_mode: 'pack' });
};

/**
 * 외부 공급업체 연결의 **재고 환산 기본값** (2026-09-11 Fable 판정) — «발주 줄 단위 1개 = ? 우리 재고 단위».
 * 서버 입고 = 수량 × unit_conversion, 원가 = 단가 ÷ unit_conversion.
 * 발주 단위 1개에는 내용물 base_quantity 가 든다(포장단위든 pack 이든 · 용량 1 이면 내용물 단위 자체).
 * 변환할 수 없는 조합(bottle → ml, tray → kg)은 null — 사람이 반드시 적는다.
 * ⛔ 기계가 추측하지 않는다(PURCHASE_ORDER_SYSTEM.md §2-⑤). 기존 연결에 소급하지 않는다.
 */
export const defaultLinkConversion = (
  baseQuantity: number | string | null | undefined,
  contentUnit?: string | null,
  targetUnit?: string | null,
): number | null => {
  const bq = Number(baseQuantity);
  if (!Number.isFinite(bq) || bq <= 0 || !contentUnit || !targetUnit) return null;
  if (contentUnit === targetUnit) return bq;
  const v = convertUnit(bq, contentUnit, targetUnit);
  return v === null ? null : Math.round(v * 10000) / 10000;
};

/** 확정된 발주 줄의 용량 문구 — 줄에 저장된 스냅샷만 쓴다(판매자 현재값을 읽지 않는다). 옛 줄은 빈 문자열. */
export const lineSpecText = (line?: { base_quantity?: number | string | null; base_unit?: string | null; unit?: string | null } | null): string => {
  if (!line || !line.base_unit) return '';
  const bq = Number(line.base_quantity);
  if (line.base_quantity == null || !Number.isFinite(bq) || bq <= 0) return '';
  if (bq === 1 && String(line.base_unit).toLowerCase() === 'piece') return ''; // «1 piece/bottle» 는 접는다(sellerSpecText 와 같음)
  return `${formatQuantity(bq)} ${line.base_unit}${line.unit ? '/' + line.unit : ''}`;
};

type LineSpec = { base_quantity?: number | string | null; base_unit?: string | null; unit?: string | null };

/** 발주 줄의 기본포장용량 «10 kg» — 스냅샷 없음·«1 piece» 는 빈 문자열(lineSpecText 와 같은 접기) */
export const lineBaseText = (line?: LineSpec | null): string => {
  if (!line || !line.base_unit) return '';
  const bq = Number(line.base_quantity);
  if (line.base_quantity == null || !Number.isFinite(bq) || bq <= 0) return '';
  if (bq === 1 && String(line.base_unit).toLowerCase() === 'piece') return '';
  return `${formatQuantity(bq)} ${line.base_unit}`;
};

/**
 * 발주 **내역**의 수량 표기 «10 kg × 2 carton» (2026-09-11 Irene 「1 kg X 2pack 발주할 때 내역은 이렇게 나오면 되지. 1kg/pack 이 표기는 아이템/상품 정보에 나오게 하는거고」).
 * 기본포장용량 × 수량 포장단위. 용량 스냅샷이 없는 줄(옛 줄·무게 주문·용량 미상)은 «2 carton» 만.
 * 규격 «1 kg/pack»(lineSpecText·sellerSpecLabel)은 상품·아이템 정보 자리에서만 쓴다.
 * ⛔ 서버 dev-backend/utils/poLineSpec.js lineQtyText 와 같은 규칙.
 */
export const lineQtyText = (line: LineSpec | null | undefined, quantity: number | string | null | undefined, fallbackUnit?: string | null): string => {
  const unit = (line && line.unit) || fallbackUnit || '';
  const q = `${formatQuantity(Number(quantity) || 0)}${unit ? ' ' + unit : ''}`;
  const base = lineBaseText(line);
  return base ? `${base} × ${q}` : q;
};

/**
 * 구매 기준 표시 (2026-12-12 Fable 설계 — Irene «공급업체 하나만 연결되어 있으면 공급업체 기준으로 해줄래?»).
 * **저장값은 안 바꾼다.** 공급업체가 정확히 1곳일 때만 화면이 그 업체 주문 단위로 읽어 준다.
 *   대파: 취급 g · 연결 kg(무게 주문) · 환산 1000 → { unit:'kg', contains:1000, usageUnit:'g' }
 * 같은 단위·환산 1 이면 따로 보여 줄 게 없으니 null. 환산이 0·빈 값이면 null(나눗셈 없음).
 */
export interface BuyBasis { unit: string; contains: number; usageUnit: string; needsConfirm: boolean }
export const buyBasisOf = (
  item?: { unit?: string | null } | null,
  sellers?: Array<SellerUnitFields & { unit_conversion?: number | string | null; conversion_status?: string | null }> | null,
): BuyBasis | null => {
  if (!item || !item.unit || !sellers || sellers.length !== 1) return null;
  const s = sellers[0];
  const conv = Number(s.unit_conversion);
  if (!Number.isFinite(conv) || conv <= 0) return null;
  const unit = sellerOrderUnitOf(s, item.unit);
  if (!unit) return null;
  if (unit.toLowerCase() === String(item.unit).toLowerCase() && conv === 1) return null;
  return { unit, contains: conv, usageUnit: item.unit, needsConfirm: s.conversion_status === 'needs_confirm' };
};

/**
 * 목록 카드의 «확인 필요» 한 줄 «1 box → 1 kg» (2026-12-30 Irene «재료 화면에 «확인 필요» 로 띄워 줘»).
 * 적어 둔 규격과 지금 값이 어긋난 연결만(서버가 맞는 값을 계산해 준 것) — 몇 대 몇인지 데이터로 모르는
 * 연결(can ↔ piece 등)은 수정 창에서만 알린다. 해당 없으면 빈 문자열.
 */
export const linkSizeCheckText = (
  s: SellerUnitFields & { unit_conversion?: number | string | null; conversion_status?: string | null; conversion_suggested?: number | null },
  stockUnit?: string | null,
): string => (s.conversion_status === 'needs_confirm' && s.conversion_suggested != null && stockUnit
  ? `1 ${sellerOrderUnitOf(s, stockUnit)} → ${formatQuantity(Number(s.unit_conversion ?? 1))} ${stockUnit}`
  : '');

/** «1 kg = 1,000 g» — 구매 기준 규격 한 줄 */
export const buyBasisSpecText = (b?: BuyBasis | null): string =>
  b ? `1 ${b.unit} = ${groupThousands(b.contains)} ${b.usageUnit}` : '';

/** 수량 천 단위 쉼표(«10,000») — 소수 4자리까지 · 끝 0 버림. 금액·날짜용 아님 */
export const groupThousands = (n: number): string => {
  const [i, d] = String(Math.round(n * 10000) / 10000).split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? `.${d}` : '');
};

/** 재고 괄호 «4,000 g (4 kg)» 의 괄호 안 — 재고 > 0 일 때만 */
export const buyBasisStockText = (stock: number | string | null | undefined, b?: BuyBasis | null): string => {
  const n = Number(stock);
  if (!b || !Number.isFinite(n) || n <= 0) return '';
  return `${formatQuantity(Math.round((n / b.contains) * 100) / 100)} ${b.unit}`;
};
