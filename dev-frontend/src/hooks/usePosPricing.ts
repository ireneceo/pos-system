import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMenu } from '../contexts/MenuContext';
import { useStore } from '../contexts/StoreContext';
import { buildCategoryRuleLookup, pricedForPos, effectivePrice } from '../utils/menuPricing';

/**
 * POS side of menu discounts / event prices (2026-12-15 · .claude/fable-design-20261215-menu-discount.md §13 (b)).
 * Same shape as usePosSchedule: store timezone, 30s tick, state changes only when shown prices change.
 *
 * priced(item)    — call at the moment an item is added: the item as it should go in the cart now
 *                   (same object when no POS rule is on → stores without discounts are untouched).
 * shownPrice(item) — for tiles: { price, original_price?, percent_off, discounted } following the 30s tick.
 * The rule's «apply to» decides: mobile-only rules never touch the POS.
 */
const TICK_MS = 30000;

export interface PosShownPrice { price: number; original_price?: number; percent_off: number; discounted: boolean }

export function usePosPricing() {
  const { allCategories, menuItems } = useMenu();
  const { operationSettings } = useStore();
  const tz = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';

  const lookup = useMemo(() => buildCategoryRuleLookup(allCategories as any), [allCategories]);

  // Any rule at all that could reach the POS? (most stores: none → hook is a no-op)
  const hasPosRules = useMemo(() => {
    const reaches = (r: any) => !!r && (r.apply_to == null || r.apply_to === 'pos' || r.apply_to === 'both');
    if ((allCategories || []).some((c: any) => reaches(c.price_rule))) return true;
    return (menuItems || []).some((i: any) => reaches(i.price_rule));
  }, [allCategories, menuItems]);

  const priceNow = useCallback((item: any, now: Date) => {
    const cat = lookup(item?.category);
    return effectivePrice({ price: item?.price, itemRule: item?.price_rule, ...cat }, 'pos', now, tz);
  }, [lookup, tz]);

  // "id:cents" for every item whose POS price differs from its menu price → re-render only when that changes.
  const computeKey = useCallback((): string => {
    if (!hasPosRules) return '';
    const now = new Date();
    const parts: string[] = [];
    for (const it of menuItems || []) {
      const r = priceNow(it, now);
      if (r.original_price !== undefined) parts.push(`${it.id}:${Math.round(r.price * 100)}`);
    }
    return parts.join(',');
  }, [hasPosRules, menuItems, priceNow]);

  const [key, setKey] = useState<string>(() => computeKey());
  useEffect(() => {
    setKey(computeKey());
    if (!hasPosRules) return undefined;
    const h = window.setInterval(() => setKey(computeKey()), TICK_MS);
    return () => window.clearInterval(h);
  }, [computeKey, hasPosRules]);
  const onIds = useMemo(() => new Set(key ? key.split(',').map(p => p.split(':')[0]) : []), [key]);

  /** Item as it should be added right now (judged at call time). */
  const priced = useCallback(<T,>(item: T): T => {
    if (!hasPosRules || !item) return item;
    return pricedForPos(item as any, lookup, new Date(), tz) as T;
  }, [hasPosRules, lookup, tz]);

  /** Tile display — null when no rule is on for this item (show the plain price as before). */
  const shownPrice = useCallback((item: any): PosShownPrice | null => {
    if (!item || !onIds.has(String(item.id))) return null;
    const r = priceNow(item, new Date());
    if (r.original_price === undefined) return null;
    return { price: r.price, original_price: r.original_price, percent_off: r.percent_off || 0, discounted: !!r.discounted };
  }, [onIds, priceNow]);

  return { priced, shownPrice, hasPosRules };
}
