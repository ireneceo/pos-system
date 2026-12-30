'use strict';

/**
 * Menu discount / event price — the ONE place that decides "what does this menu
 * item cost right now". 2026-12-15 Fable design
 * (.claude/fable-design-20261215-menu-discount.md §4).
 *
 * Frontend twin: dev-frontend/src/utils/menuPricing.ts — both run the same case
 * table tests/fixtures/menu-pricing-cases.json so they cannot drift.
 *
 * Rule shape (products.price_rule, mobile_settings.category_price_rules[]):
 *   { mode: 'percent' | 'fixed',   // percent = discount %, fixed = set price
 *     value: number,               // percent: 0 < v ≤ 100 · fixed: v ≥ 0
 *     when: null | { start_time, end_time, days, start_date, end_date },  // null = always
 *     apply_to: 'mobile' | 'pos' | 'both' }   // absent/unknown = 'both'
 *
 * Only the base price is changed — option/set add-ons and takeaway charge are not.
 * The first rule that is ON NOW wins (item → category → parent category); rules never stack.
 * A malformed rule counts as "no rule" (never turns a price into 0 by accident).
 */

const { isWithinSchedule } = require('./availabilitySchedule');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function parseRule(rule) {
  if (rule == null || rule === '') return null;
  if (typeof rule === 'string') {
    try { return JSON.parse(rule); } catch { return null; }
  }
  return typeof rule === 'object' ? rule : null;
}

/** Validation message (English) for a rule, or null when the rule is acceptable. null rule = OK (no discount). */
function priceRuleError(rawRule) {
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
    if (w.days != null && (!Array.isArray(w.days) || w.days.some(d => !Number.isInteger(d) || d < 0 || d > 6))) return 'Invalid days';
    // R1 (Fable §13): a half time window or an empty «Scheduled» would silently act as «always». SCHEDULE_HALF_TIME
    const has = (k) => w[k] != null && w[k] !== '';
    if (has('start_time') !== has('end_time')) return 'Set both a start and an end time';
    const hasDays = Array.isArray(w.days) && w.days.length > 0;
    if (!has('start_time') && !hasDays && !has('start_date') && !has('end_date')) return 'Pick a time, day or date for the schedule';
  }
  return null;
}

/** Normalised copy of an acceptable rule (value as number, apply_to defaulted), else null. */
function normalizeRule(rawRule) {
  if (rawRule == null || priceRuleError(rawRule)) return null;
  const r = parseRule(rawRule);
  const applyTo = (r.apply_to === 'mobile' || r.apply_to === 'pos') ? r.apply_to : 'both';
  return { mode: r.mode, value: Number(r.value), when: r.when || null, apply_to: applyTo };
}

function isRuleOnNow(rule, channel, now, tz) {
  if (!rule) return false;
  if (rule.apply_to !== 'both' && rule.apply_to !== channel) return false;
  return !rule.when || isWithinSchedule(rule.when, now, tz);
}

/** The rule (normalised) in force now for this channel, with its source, or null. */
function activeRule({ itemRule, categoryRule, parentCategoryRule }, channel, now, tz) {
  const candidates = [
    [itemRule, 'item'], [categoryRule, 'category'], [parentCategoryRule, 'category'],
  ];
  for (const [raw, source] of candidates) {
    const r = normalizeRule(raw);
    // category rules are percent-only (Fable §3-2) — a fixed one there is ignored
    if (r && source === 'category' && r.mode !== 'percent') continue;
    if (isRuleOnNow(r, channel, now, tz)) return { rule: r, source };
  }
  return null;
}

/**
 * Effective base price now.
 * @returns {{price:number, original_price?:number, discounted?:boolean, percent_off?:number, source?:'item'|'category', rule?:object}}
 *   Without original_price = no rule applied.
 */
function effectivePrice({ price, itemRule, categoryRule, parentCategoryRule }, channel, now = new Date(), tz) {
  const base = Number(price);
  if (!Number.isFinite(base) || base <= 0) return { price: Number.isFinite(base) ? base : 0 };
  const hit = activeRule({ itemRule, categoryRule, parentCategoryRule }, channel, now, tz);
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

/**
 * Category rule lookup for a restaurant — key = product.category value (category id OR name).
 * @param mobileSettings restaurant.mobile_settings (category_price_rules[])
 * @param categories [{id, name, parent_id}]
 * @returns (productCategory) => { categoryRule, parentCategoryRule }
 */
function categoryRuleLookup(mobileSettings, categories) {
  const ms = typeof mobileSettings === 'string' ? (() => { try { return JSON.parse(mobileSettings); } catch { return {}; } })() : (mobileSettings || {});
  const list = Array.isArray(ms.category_price_rules) ? ms.category_price_rules : [];
  const ruleById = {};
  for (const r of list) if (r && r.category_id != null) ruleById[String(r.category_id)] = r;
  const byKey = {};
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

/**
 * Response fields for a priced menu item (mobile/kiosk API).
 * price = what the customer pays now · original_price + discount only when a rule applies.
 */
function priceFields(product, lookup, channel, now, tz) {
  const cat = lookup ? lookup(product.category) : {};
  const r = effectivePrice({ price: product.price, itemRule: product.price_rule, ...cat }, channel, now, tz);
  if (r.original_price === undefined) return { price: r.price };
  return {
    price: r.price,
    original_price: r.original_price,
    discount: { percent_off: r.percent_off, discounted: r.discounted, ...r.rule },
  };
}

/**
 * Brand price lock — a menu whose price the brand locked (brand_menu_locks_snapshot.price)
 * cannot have its discount changed by the store. @returns true when the change must be refused.
 * nextRule must already be normalised (normalizeRule) or null.
 */
function priceRuleLockedByBrand(existingProduct, nextRule) {
  if (!existingProduct || !existingProduct.brand_menu_id || !existingProduct.brand_menu_locks_snapshot) return false;
  let locks = existingProduct.brand_menu_locks_snapshot;
  if (typeof locks === 'string') { try { locks = JSON.parse(locks); } catch { locks = {}; } }
  if (!locks || locks.price !== true) return false;
  const cur = normalizeRule(existingProduct.price_rule == null ? null : parseRule(existingProduct.price_rule));
  return JSON.stringify(cur) !== JSON.stringify(nextRule == null ? null : nextRule);
}

/**
 * Restaurant → { lookup, tz, now } — the ONE way the mobile menu API and the guest-order
 * repricing build their pricing inputs, so "price shown" = "price charged" by construction.
 * @param restaurant Restaurant row/obj with id (mobile_settings / operation_settings loaded if absent)
 */
async function loadPricingContext(restaurant, now = new Date()) {
  const { Restaurant, Category } = require('../models');
  let r = restaurant;
  if (!r || r.mobile_settings === undefined || r.operation_settings === undefined) {
    const id = r && typeof r === 'object' ? r.id : r;
    r = await Restaurant.findByPk(id, { attributes: ['id', 'mobile_settings', 'operation_settings'] });
  }
  if (!r) return { lookup: () => ({ categoryRule: null, parentCategoryRule: null }), tz: 'Asia/Kuala_Lumpur', now };
  let ops = r.operation_settings || {};
  if (typeof ops === 'string') { try { ops = JSON.parse(ops); } catch { ops = {}; } }
  const cats = await Category.findAll({ where: { restaurant_id: r.id }, attributes: ['id', 'name', 'parent_id'] });
  return { lookup: categoryRuleLookup(r.mobile_settings, cats), tz: ops.timeZone || 'Asia/Kuala_Lumpur', now };
}

module.exports = { effectivePrice, priceRuleError, normalizeRule, activeRule, categoryRuleLookup, priceFields, loadPricingContext, priceRuleLockedByBrand };
