/**
 * «배송완료» 창 — 이번에 보낼 양에서 요청 본문을 만드는 순수 함수 (2026-12-25 일부 배송 나누기).
 * 전부 보내면 split·item_ids 둘 다 안 보낸다(= 옛 요청 그대로). jest `sellerShipPlan.test.ts`.
 */
export interface ShipLine { id: number; quantity_ordered: number | string }
export type Remainder = 'later' | 'drop';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** 친 글자 → 보낼 양(0~주문량). 안 건드린 줄은 전량 */
export function shipQtyOf(line: ShipLine, texts: Record<number, string>): number {
  const ordered = Number(line.quantity_ordered) || 0;
  const text = texts[line.id];
  if (text === undefined) return ordered;
  return Math.min(ordered, Math.max(0, r2(parseFloat(text) || 0)));
}

export function shipPlan(lines: ShipLine[], texts: Record<number, string>) {
  const rows = lines.map(l => ({ id: l.id, ordered: Number(l.quantity_ordered) || 0, qty: shipQtyOf(l, texts) }));
  const left = rows.filter(r => r.qty < r.ordered);
  return { rows, left, nothing: rows.length > 0 && rows.every(r => r.qty <= 0) };
}

export function shipRequestExtra(
  lines: ShipLine[], texts: Record<number, string>, canSplit: boolean,
  rest: { remainder: Remainder; expectedDate: string; reason: string }
): Record<string, unknown> {
  const { rows, left } = shipPlan(lines, texts);
  if (left.length === 0) return {};
  if (!canSplit) return { item_ids: rows.filter(r => r.qty > 0).map(r => r.id) };
  return {
    split: {
      lines: left.map(r => ({ item_id: r.id, quantity: r.qty })),
      remainder: rest.remainder,
      ...(rest.remainder === 'later' ? { expected_date: rest.expectedDate || null } : { reason: rest.reason.trim() }),
    },
  };
}
