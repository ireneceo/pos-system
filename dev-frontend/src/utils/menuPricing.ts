/**
 * Menu discount / event price — browser copy of dev-backend/utils/menuPricing.js.
 * SAME logic (both run the shared case table dev-backend/tests/fixtures/menu-pricing-cases.json).
 * Used by the menu editor preview, menu list badge and (after approval) the POS.
 * The mobile/kiosk menu is priced on the server. 2026-12-15 Fable design
 * .claude/fable-design-20261215-menu-discount.md §4.
 */
import { isWithinSchedule, ScheduleEntry, ScheduleChannel } from './availabilitySchedule';

export type PriceRuleMode = 'percent' | 'fixed';
export type PriceRuleApplyTo = 'mobile' | 'pos' | 'both';

export interface PriceRuleWhen {
  start_time?: string;
  end_time?: string;
  days?: number[];
  start_date?: string | null;
  end_date?: string | null;
}

export interface PriceRule {
  mode: PriceRuleMode;
  value: number;
  when?: PriceRuleWhen | null;    // null = always
  apply_to?: PriceRuleApplyTo;    // absent = both
}

export interface CategoryPriceRule extends PriceRule {
  category_id: number | string;
}

export interface EffectivePrice {
  price: number;
  original_price?: number;        // absent = no rule applied
  discounted?: boolean;
  percent_off?: number;
  source?: 'item' | 'category';
  rule?: { mode: PriceRuleMode; value: number; source: 'item' | 'category' };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function parseRule(rule: unknown): any {
  if (rule == null || rule === '') return null;
  if (typeof rule === 'string') {
    try { return JSON.parse(rule); } catch { return null; }
  }
  return typeof rule === 'object' ? rule : null;
}

/** English validation message, or null when acceptable. null rule = OK. */
export function priceRuleError(rawRule: unknown): string | null {
  if (rawRule == null) return null;
  const rule = parseRule(rawRule);
  if (!rule || Array.isArray(rule)) return 'Discount rule must be an object';
  if (rule.mode !== 'percent' && rule.mode !== 'fixed') return 'Discount type must be percent or fixed';
  const v = typeof rule.value === 'string' && rule.value.trim() !== '' ? Number(rule.value) : rule.value;
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'Discount value must be a number';
  if (rule.mode === 'percent' && (v <= 0 || v > 100)) return 'Discount % must be more than 0 and at most 100';
  if (rule.mode === 'fixed' && v < 0) return 'Price cannot be negative';
  if (rule.apply_to != null && !['mobile', 'pos', 'both'].includes(rule.apply_to)) return 'Apply to must be mobile, pos or both';
  const w = rule.when;
  if (w != null) {
    if (typeof w !== 'object' || Array.isArray(w)) return 'Schedule must be an object';
    for (const k of ['start_time', 'end_time']) {
      if (w[k] != null && w[k] !== '' && !TIME_RE.test(String(w[k]))) return `Invalid ${k}`;
    }
    for (const k of ['start_date', 'end_date']) {
      if (w[k] != null && w[k] !== '' && !DATE_RE.test(String(w[k]))) return `Invalid ${k}`;
    }
    if (w.days != null && (!Array.isArray(w.days) || w.days.some((d: any) => !Number.isInteger(d) || d < 0 || d > 6))) return 'Invalid days';
    // R1 (Fable §13): a half time window or an empty «Scheduled» would silently act as «always». SCHEDULE_HALF_TIME
    const has = (k: string) => w[k] != null && w[k] !== '';
    if (has('start_time') !== has('end_time')) return 'Set both a start and an end time';
    const hasDays = Array.isArray(w.days) && w.days.length > 0;
    if (!has('start_time') && !hasDays && !has('start_date') && !has('end_date')) return 'Pick a time, day or date for the schedule';
  }
  return null;
}

export function normalizeRule(rawRule: unknown): (PriceRule & { apply_to: PriceRuleApplyTo; when: PriceRuleWhen | null }) | null {
  if (rawRule == null || priceRuleError(rawRule)) return null;
  const r = parseRule(rawRule);
  const applyTo: PriceRuleApplyTo = (r.apply_to === 'mobile' || r.apply_to === 'pos') ? r.apply_to : 'both';
  return { mode: r.mode, value: Number(r.value), when: r.when || null, apply_to: applyTo };
}

function isRuleOnNow(rule: ReturnType<typeof normalizeRule>, channel: ScheduleChannel, now: Date, tz?: string): boolean {
  if (!rule) return false;
  if (rule.apply_to !== 'both' && rule.apply_to !== channel) return false;
  return !rule.when || isWithinSchedule(rule.when as ScheduleEntry, now, tz);
}

export interface PricingInput {
  price: number | string;
  itemRule?: unknown;
  categoryRule?: unknown;
  parentCategoryRule?: unknown;
}

export function activeRule(input: Omit<PricingInput, 'price'>, channel: ScheduleChannel, now: Date, tz?: string) {
  const candidates: Array<[unknown, 'item' | 'category']> = [
    [input.itemRule, 'item'], [input.categoryRule, 'category'], [input.parentCategoryRule, 'category'],
  ];
  for (const [raw, source] of candidates) {
    const r = normalizeRule(raw);
    if (r && source === 'category' && r.mode !== 'percent') continue;
    if (isRuleOnNow(r, channel, now, tz)) return { rule: r!, source };
  }
  return null;
}

/** Effective base price now (options / set add-ons / takeaway charge are NOT discounted). */
export function effectivePrice(input: PricingInput, channel: ScheduleChannel, now: Date = new Date(), tz?: string): EffectivePrice {
  const base = Number(input.price);
  if (!Number.isFinite(base) || base <= 0) return { price: Number.isFinite(base) ? base : 0 };
  const hit = activeRule(input, channel, now, tz);
  if (!hit) return { price: base };
  const { rule, source } = hit;
  const baseCents = Math.round(base * 100);
  let cents = rule.mode === 'percent'
    ? Math.round(baseCents * (100 - rule.value) / 100)
    : Math.round(rule.value * 100);
  if (cents < 0) cents = 0;
  if (cents === baseCents) return { price: base };
  const discounted = cents < baseCents;
  const percentOff = !discounted ? 0
    : rule.mode === 'percent' ? rule.value
      : Math.round((1 - cents / baseCents) * 100);
  return {
    price: cents / 100,
    original_price: baseCents / 100,
    discounted,
    percent_off: percentOff >= 1 ? percentOff : 0,
    source,
    rule: { mode: rule.mode, value: rule.value, source },
  };
}

// ── POS / staff screens (Fable §13 (a)) ────────────────────────────────────────
// Categories as /api/menu returns them: each carries its own price_rule (from mobile_settings.category_price_rules).
export interface PricingCategory { id: number | string; name?: string | null; parent_id?: number | string | null; price_rule?: CategoryPriceRule | null }
export type CategoryRuleLookup = (productCategory: unknown) => { categoryRule: CategoryPriceRule | null; parentCategoryRule: CategoryPriceRule | null };

/** Same keys as the backend categoryRuleLookup: category id first, then name (menu rows may hold either). */
export function buildCategoryRuleLookup(categories: PricingCategory[] | null | undefined): CategoryRuleLookup {
  const ruleById: Record<string, CategoryPriceRule | null> = {};
  for (const c of categories || []) ruleById[String(c.id)] = c.price_rule || null;
  const byKey: Record<string, { categoryRule: CategoryPriceRule | null; parentCategoryRule: CategoryPriceRule | null }> = {};
  for (const c of categories || []) {
    const entry = {
      categoryRule: ruleById[String(c.id)] || null,
      parentCategoryRule: c.parent_id != null ? (ruleById[String(c.parent_id)] || null) : null,
    };
    byKey[String(c.id)] = entry;
    if (c.name != null && !(String(c.name) in byKey)) byKey[String(c.name)] = entry;
  }
  return (productCategory) => byKey[String(productCategory)] || { categoryRule: null, parentCategoryRule: null };
}

export interface PosPricedFields {
  price: number;
  original_price: number;
  price_rule_applied: { mode: PriceRuleMode; value: number; source: 'item' | 'category' };
  discount: { percent_off: number; discounted: boolean };
}

/**
 * The menu item as staff should add it right now (channel 'pos').
 * No rule in force → the SAME object back (callers and memo stay untouched).
 * Rule in force → copy with price = discounted base, original_price, price_rule_applied, discount.
 */
export function pricedForPos<T extends { price?: unknown; price_rule?: unknown; category?: unknown }>(
  item: T, lookup: CategoryRuleLookup | null | undefined, now: Date = new Date(), tz?: string,
): T | (T & PosPricedFields) {
  if (!item) return item;
  // Already priced (e.g. handed to an option window, then added) → never discount twice.
  if ((item as any).original_price !== undefined && (item as any).price_rule_applied) return item;
  const cat = lookup ? lookup(item.category) : { categoryRule: null, parentCategoryRule: null };
  if (!item.price_rule && !cat.categoryRule && !cat.parentCategoryRule) return item;
  const r = effectivePrice({ price: item.price as any, itemRule: item.price_rule as any, ...cat }, 'pos', now, tz);
  if (r.original_price === undefined || !r.rule) return item;
  return {
    ...item,
    price: r.price,
    original_price: r.original_price,
    price_rule_applied: { mode: r.rule.mode, value: r.rule.value, source: r.rule.source },
    discount: { percent_off: r.percent_off || 0, discounted: !!r.discounted },
  };
}
