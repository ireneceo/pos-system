import React from 'react';
import { formatCurrency } from '../../../utils/currency';

/**
 * Price with menu discount shown — original price crossed out, the price the customer pays,
 * and a «−20%» tag. The server already priced the item (utils/menuPricing): `price` is what
 * the customer pays, `original_price` + `discount` come only when a rule applies.
 * When the event price is HIGHER than normal (fixed price up) nothing extra is shown.
 * 2026-12-15 Fable design §7-3.
 */
export interface DiscountFields {
  original_price?: number;
  discount?: { percent_off?: number; discounted?: boolean; mode?: 'percent' | 'fixed'; value?: number; source?: 'item' | 'category' };
}

/** Copy the discount fields from an API menu item (for the item mappers). */
export function pickDiscount(item: any): DiscountFields {
  if (!item || item.original_price == null) return {};
  return { original_price: Number(item.original_price), discount: item.discount || undefined };
}

/** What a cart line carries so the order records why the price was lower (order_items JSON). */
export function discountLineFields(item: DiscountFields | null | undefined): { original_price?: number; price_rule_applied?: { mode?: string; value?: number; source?: string } } {
  if (!item || item.original_price == null || !item.discount) return {};
  const { mode, value, source } = item.discount;
  return { original_price: item.original_price, price_rule_applied: { mode, value, source } };
}

/** Cart line total before the menu discount (struck through next to the line total), or null. */
export function cartLineOriginal(cartItem: any): number | null {
  const mi = cartItem && cartItem.menuItem;
  if (!mi || mi.original_price == null || !mi.discount || !mi.discount.discounted) return null;
  const perUnitOff = Number(mi.original_price) - Number(mi.price);
  if (!(perUnitOff > 0)) return null;
  return Math.round((Number(cartItem.totalPrice) + perUnitOff * Number(cartItem.quantity)) * 100) / 100;
}

/** An amount never splits between the currency and the number — lines break only between amounts. */
export const AMOUNT_NOWRAP: React.CSSProperties = { display: 'inline-block', whiteSpace: 'nowrap' };

interface Props extends DiscountFields {
  price: number;
  currency?: string;
  /** Show the «−20%» tag (default true). */
  showTag?: boolean;
}

const DiscountPrice: React.FC<Props> = ({ price, original_price, discount, currency, showTag = true }) => {
  const discounted = !!discount?.discounted && original_price != null && original_price > price;
  const pct = discount?.percent_off || 0;
  return (
    <>
      {discounted && (
        <s style={{ color: '#6B7280', fontWeight: 400, fontSize: '0.85em', marginRight: '6px', ...AMOUNT_NOWRAP }}>
          {formatCurrency(original_price as number, currency)}
        </s>
      )}
      <span style={AMOUNT_NOWRAP}>{formatCurrency(price, currency)}</span>
      {discounted && showTag && pct >= 1 && (
        <span style={{ marginLeft: '6px', fontSize: '0.75em', fontWeight: 700, color: '#EF4444', ...AMOUNT_NOWRAP }}>−{pct}%</span>
      )}
    </>
  );
};

export default DiscountPrice;
