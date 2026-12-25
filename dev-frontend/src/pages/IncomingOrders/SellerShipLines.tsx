import React from 'react';
import styled from 'styled-components';
import { FormInput, FormLabel, IconButton } from '../../components/UI';
import DateField from '../../components/Common/DateField';
import { formatDate } from '../../utils/timezone';
import { Remainder, shipPlan, shipQtyOf } from './sellerShipPlan';

/**
 * «배송완료» 창의 품목 표 — 줄마다 «이번에 보낼 양» + 남은 것 처리 (2026-12-25 Fable 설계 partial-delivery-split §5).
 *   나눌 수 있는 주문(서버 can_split): 수량까지 고르고, 남으면 «나중에 보냄»(이어진 주문) / «못 보냄»(이유) 중 하나.
 *   나눌 수 없는 주문(결제됨 등): 체크만 — 남은 품목은 같은 주문에 남는다(옛 길 «나머지 배송완료»).
 */
type TNs = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;
export interface ShipItem { id: number; quantity_ordered: number | string; unit?: string | null; shipped_at?: string | null }
export interface ShipRest { remainder: Remainder; expectedDate: string; reason: string }

interface Props<T extends ShipItem> {
  tNs: TNs;
  /** 배송 대상 줄 전부(이미 보낸 줄 포함 · 서비스 줄 제외) */
  items: T[];
  itemName: (it: T) => string;
  qtyText: (it: T) => string;
  canSplit: boolean;
  /** 못 나누는 이유 코드(결제됨 등) */
  blockedCode?: string | null;
  nextNumber?: string | null;
  texts: Record<number, string>;
  onTexts: (next: Record<number, string>) => void;
  rest: ShipRest;
  onRest: (next: ShipRest) => void;
  disabled?: boolean;
}

const Box = styled.div`
  border: 1px solid #C7CED6;
  border-radius: 8px;
  overflow: hidden;
`;

const Row = styled.div<{ $short: boolean }>`
  display: flex;
  align-items: center;
  gap: 6px 12px;
  min-height: 48px;
  padding: 6px 12px;
  background: ${p => (p.$short ? '#FFF7ED' : 'transparent')};
  & + & { border-top: 1px solid #E5E7EB; }

  @media (max-width: 768px) { flex-wrap: wrap; justify-content: flex-end; }
`;

const Pick = styled.label<{ $done: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  font-size: 14px;
  color: ${p => (p.$done ? '#9CA3AF' : '#0A2540')};
  cursor: ${p => (p.$done ? 'default' : 'pointer')};

  input { width: 18px; height: 18px; flex-shrink: 0; accent-color: #635BFF; }
  .name { font-weight: 600; overflow-wrap: anywhere; }
  .qty { display: block; font-size: 13px; font-weight: 400; color: #4B5563; }

  @media (max-width: 768px) { flex-basis: 100%; }
`;

const Stepper = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;

  input {
    width: 72px;
    height: 44px;
    box-sizing: border-box;
    text-align: center;
    border: 1px solid #C7CED6;
    border-radius: 8px;
    font-size: 16px;
    font-weight: 600;
    color: #0A2540;
  }
  input:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1); }
`;

const Choice = styled.label<{ $on: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 8px 12px;
  margin-top: 8px;
  border: 1px solid ${p => (p.$on ? '#635BFF' : '#C7CED6')};
  background: ${p => (p.$on ? '#F0EFFF' : '#FFFFFF')};
  border-radius: 8px;
  font-size: 14px;
  color: #0A2540;
  cursor: pointer;

  input { width: 18px; height: 18px; flex-shrink: 0; accent-color: #635BFF; }
  small { display: block; font-size: 13px; color: #4B5563; margin-top: 2px; }
`;

const Hint = styled.div<{ $warn?: boolean }>`
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.5;
  color: ${p => (p.$warn ? '#92400E' : '#4B5563')};
`;

const stepBtn: React.CSSProperties = { width: 44, height: 44, background: '#FFFFFF', border: '1px solid #C7CED6', color: '#0A2540', fontSize: 18 };

function SellerShipLines<T extends ShipItem>({
  tNs, items, itemName, qtyText, canSplit, blockedCode, nextNumber, texts, onTexts, rest, onRest, disabled
}: Props<T>) {
  const open = items.filter(it => !it.shipped_at);
  const { left, nothing } = shipPlan(open, texts);
  const set = (id: number, text: string) => onTexts({ ...texts, [id]: text });

  return (
    <div data-testid="ship-lines" style={{ marginBottom: 16 }}>
      <FormLabel>{tNs('orders.ship.itemsLabel', 'Items delivered now')}</FormLabel>
      <Box>
        {items.map(it => {
          const done = !!it.shipped_at;
          const ordered = Number(it.quantity_ordered) || 0;
          const q = done ? ordered : shipQtyOf(it, texts);
          return (
            <Row key={it.id} $short={!done && q < ordered} data-testid="ship-line">
              <Pick $done={done}>
                <input type="checkbox" checked={done || q > 0} disabled={done || disabled}
                  onChange={(e) => set(it.id, e.target.checked ? String(ordered) : '0')} />
                <span style={{ minWidth: 0 }}>
                  <span className="name">{itemName(it)}</span>
                  <span className="qty">
                    {done ? `${tNs('orders.detail.shipped', 'Shipped')} ✓ ${formatDate(it.shipped_at as string)}` : qtyText(it)}
                  </span>
                </span>
              </Pick>
              {!done && canSplit && (
                <Stepper>
                  <IconButton type="button" style={{ ...stepBtn, opacity: q <= 0 ? 0.45 : 1 }} disabled={disabled || q <= 0}
                    aria-label={tNs('orders.ship.less', 'Less')} title={tNs('orders.ship.less', 'Less')}
                    onClick={() => set(it.id, String(Math.max(0, Math.round((q - 1) * 100) / 100)))}>−</IconButton>
                  <input type="number" inputMode="decimal" min={0} max={ordered} step="any" disabled={disabled}
                    value={texts[it.id] ?? String(ordered)}
                    aria-label={`${tNs('orders.ship.qtyNow', 'Quantity delivered now')} — ${itemName(it)}`}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => set(it.id, e.target.value)}
                    onBlur={() => set(it.id, String(q))} />
                  <IconButton type="button" style={{ ...stepBtn, opacity: q >= ordered ? 0.45 : 1 }} disabled={disabled || q >= ordered}
                    aria-label={tNs('orders.ship.more', 'More')} title={tNs('orders.ship.more', 'More')}
                    onClick={() => set(it.id, String(Math.min(ordered, Math.round((q + 1) * 100) / 100)))}>+</IconButton>
                </Stepper>
              )}
            </Row>
          );
        })}
      </Box>

      {nothing && (
        <Hint $warn role="status">{tNs('orders.ship.nothing', 'Nothing is being delivered. To send everything later, close this window — or cancel the order if you cannot supply it.')}</Hint>
      )}
      {!canSplit && left.length > 0 && !nothing && (
        <Hint $warn>
          {(blockedCode === 'ALREADY_PAID' || blockedCode === 'INVOICE_LOCKED' || blockedCode === 'SOA_LOCKED') && <>{tNs('orders.ship.paidStays', 'This order is already paid, so the remaining items stay on this order.')} </>}
          {tNs('orders.ship.leftForLater', 'Unchecked items stay as not yet delivered — finish them later with «Deliver remaining».')}
        </Hint>
      )}
      {canSplit && left.length > 0 && !nothing && (
        <div role="radiogroup" aria-label={tNs('orders.ship.restTitle', 'What about the rest?')} style={{ marginTop: 16 }} data-testid="ship-rest">
          <strong style={{ fontSize: 14, color: '#0A2540' }}>
            {tNs('orders.ship.restTitle', 'What about the rest?')} ({left.length})
          </strong>
          <Choice $on={rest.remainder === 'later'}>
            <input type="radio" name="ship-rest" checked={rest.remainder === 'later'} disabled={disabled}
              onChange={() => onRest({ ...rest, remainder: 'later' })} />
            <span>
              {tNs('orders.ship.later', 'Send later')}
              <small>{tNs('orders.ship.laterNote', 'Continues as a linked order {{number}}', { number: nextNumber || '' })}</small>
            </span>
          </Choice>
          {rest.remainder === 'later' && (
            <div style={{ margin: '8px 0 0 28px' }}>
              <FormLabel>{tNs('orders.ship.expectedDate', 'New delivery date (optional)')}</FormLabel>
              <DateField value={rest.expectedDate} onChange={(v) => onRest({ ...rest, expectedDate: v })} dropdownPortal />
            </div>
          )}
          <Choice $on={rest.remainder === 'drop'}>
            <input type="radio" name="ship-rest" checked={rest.remainder === 'drop'} disabled={disabled}
              onChange={() => onRest({ ...rest, remainder: 'drop' })} />
            <span>
              {tNs('orders.ship.drop', "Can't supply")}
              <small>{tNs('orders.ship.dropNote', 'Removed from this order and its amount')}</small>
            </span>
          </Choice>
          {rest.remainder === 'drop' && (
            <div style={{ margin: '8px 0 0 28px' }}>
              <FormLabel>{tNs('orders.ship.dropReason', 'Reason (the buyer will see this)')}</FormLabel>
              <FormInput type="text" maxLength={500} value={rest.reason} disabled={disabled} data-testid="ship-drop-reason"
                placeholder={tNs('orders.ship.dropReasonPlaceholder', 'e.g. Out of stock until next month')}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => onRest({ ...rest, reason: e.target.value })} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default SellerShipLines;
