/**
 * 청구서 줄 표시 규칙 — 화면·인쇄(PDF) 공용 (2026-11-28 · Fable 설계 .claude/fable-design-20261128-invoice-detail-lines.md §3-1)
 *
 * 세부 줄(내용만 · item_type 'line_detail'): 바로 위 금액 줄 밑에 «- 내용», 단가·금액 칸은 빈칸,
 *   수량은 1 이 아닐 때만. 판별은 표식 하나뿐 — 금액 0·단가 없음으로 가르지 않는다(0원 구독 줄은 «RM 0.00» 그대로).
 * 금액 줄은 지금 출력과 글자 하나도 달라지지 않는다.
 */
export const DETAIL_ITEM_TYPE = 'line_detail';

export const isDetailLine = (item: any): boolean =>
  !!item && (item.isDetail === true || item.itemType === DETAIL_ITEM_TYPE || item.item_type === DETAIL_ITEM_TYPE);

export interface InvoiceLineCells {
  detail: boolean;
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
}

export function invoiceLineCells(
  item: any,
  money: (n: number) => string,
  qtyText?: (item: any) => string,
): InvoiceLineCells {
  const detail = isDetailLine(item);
  const qty = qtyText ? qtyText(item) : String(item?.quantity ?? '');
  if (!detail) {
    return {
      detail,
      description: item.description,
      qty,
      unitPrice: money(item.unitPrice ?? item.unit_price ?? 0),
      amount: money(item.total ?? item.total_amount ?? 0),
    };
  }
  return {
    detail,
    description: `- ${item.rawDescription ?? item.description ?? ''}`,
    qty: Number(item.quantity ?? 1) === 1 ? '' : qty,
    unitPrice: '',
    amount: '',
  };
}

/** 세부 줄 칸 모양 — 화면(React style) */
export const DETAIL_CELL_STYLE = { paddingLeft: 28, color: '#6B7280', fontSize: 13 } as const;
/** 세부 줄 칸 모양 — 인쇄 HTML(style 속성) */
export const DETAIL_CELL_CSS = 'padding-left:28px;color:#6B7280;font-size:13px;';
/** 세부 줄 행 위아래 여백(화면) */
export const DETAIL_ROW_PADDING = '4px 8px';

/** 입력칸 글 → 세부 줄 설명 목록 (줄마다 trim · 빈 줄 제거 · 맨 앞 하이픈 제거) */
export const DETAIL_MAX_LINES = 30;
export const DETAIL_MAX_LEN = 255;
export function parseDetailLines(text: string): { lines: string[]; error: 'too_long' | 'too_many' | null } {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim().replace(/^[-–•]\s*/, '').trim())
    .filter(Boolean);
  if (lines.some(l => l.length > DETAIL_MAX_LEN)) return { lines, error: 'too_long' };
  if (lines.length > DETAIL_MAX_LINES) return { lines, error: 'too_many' };
  return { lines, error: null };
}

/** 세부 줄 → 새 청구서 items 에 붙일 행 */
export const detailItemRow = (description: string) => ({
  item_type: DETAIL_ITEM_TYPE,
  description,
  quantity: 1,
  calculation_method: 'fixed',
  calculated_amount: 0,
  tax_rate: 0,
  tax_amount: 0,
  total_amount: 0,
});

/** 세부 줄이 아닌(금액) 줄 수 */
export const countAmountLines = (items: any[] | undefined | null): number =>
  (items || []).filter(it => !isDetailLine(it)).length;

/* ───────── 항목 편집기 규칙 (2026-11-28 Fable 설계 §7-2) ─────────
 * 항목(group) = 금액 줄 1개 + 그 밑 세부 줄들. 청구서 = 항목 1개 이상의 순서 있는 목록.
 * 프로그램은 적은 글을 나누거나 바꾸지 않는다 — 항목·세부는 사람이 칸마다 넣는다.
 */
export interface InvoiceGroup {
  description: string;
  amount: string;
  details: string;
}
export const MAX_GROUPS = 20;
export const DESC_MAX_LEN = 255;
export const emptyGroup = (): InvoiceGroup => ({ description: '', amount: '', details: '' });

/** 금액 줄 설명 칸 — 줄바꿈 그대로 (§7-3 ⑤) */
export const DESC_CELL_STYLE = { whiteSpace: 'pre-line' } as const;
export const DESC_CELL_CSS = 'white-space:pre-line;';

const toCents = (v: string | number): number => Math.round((parseFloat(String(v)) || 0) * 100);

/** Σ 금액 — 센트로 더해 2자리 (부동소수 오차 금지) */
export const sumGroups = (groups: InvoiceGroup[]): number =>
  (groups || []).reduce((s, g) => s + toCents(g.amount), 0) / 100;

/** 항목 → 새 청구서(POST) items. 금액 줄은 지금과 같은 키 · 같은 순서 */
export function itemsFromGroups(groups: InvoiceGroup[], category: string): any[] {
  const out: any[] = [];
  for (const g of groups || []) {
    const amount = toCents(g.amount) / 100;
    out.push({ item_type: category, description: g.description, calculation_method: 'fixed', fixed_amount: amount, calculated_amount: amount, tax_rate: 0, tax_amount: 0, total_amount: amount });
    for (const d of parseDetailLines(g.details).lines) out.push(detailItemRow(d));
  }
  return out;
}

/** 줄 → 항목. 맨 앞이 세부 줄이면 null(편집기 못 씀) */
export function groupsFromItems(items: any[] | undefined | null): InvoiceGroup[] | null {
  const list = items || [];
  if (list.length === 0) return null;
  if (isDetailLine(list[0])) return null;
  const groups: (InvoiceGroup & { _details: string[] })[] = [];
  for (const it of list) {
    if (isDetailLine(it)) {
      groups[groups.length - 1]._details.push(it.rawDescription ?? it.description ?? '');
    } else {
      const amt = Number(it.total ?? it.total_amount ?? 0);
      groups.push({ description: it.rawDescription ?? it.description ?? '', amount: String(Number.isFinite(amt) ? amt : 0), details: '', _details: [] });
    }
  }
  return groups.map(({ _details, ...g }) => ({ ...g, details: _details.join('\n') }));
}

export type GroupError = 'amount_invalid' | 'description_required' | 'description_too_long' | 'details_too_long' | 'details_too_many' | 'too_many_groups';
/** 항목마다 첫 오류 하나(없으면 null) + 전체 오류 */
export function validateGroups(groups: InvoiceGroup[]): { perGroup: (GroupError | null)[]; error: GroupError | null } {
  const list = groups || [];
  const many = list.length >= 2;
  const perGroup = list.map((g): GroupError | null => {
    const a = String(g.amount ?? '').trim();
    if (a === '' || !Number.isFinite(Number(a)) || Number(a) < 0) return 'amount_invalid';
    if (many && !String(g.description || '').trim()) return 'description_required';
    if (String(g.description || '').length > DESC_MAX_LEN) return 'description_too_long';
    const d = parseDetailLines(g.details).error;
    if (d === 'too_long') return 'details_too_long';
    if (d === 'too_many') return 'details_too_many';
    return null;
  });
  const error: GroupError | null = list.length > MAX_GROUPS ? 'too_many_groups' : (perGroup.find(Boolean) || null);
  return { perGroup, error };
}
