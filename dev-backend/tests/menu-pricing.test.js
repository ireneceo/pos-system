'use strict';
// Menu discount / event price — shared case table with frontend src/utils/menuPricing.test.ts. 2026-12-15.
const { effectivePrice, priceRuleError } = require('../utils/menuPricing');
const table = require('./fixtures/menu-pricing-cases.json');

const pick = (r) => {
  const out = { price: r.price };
  if (r.original_price !== undefined) {
    out.original_price = r.original_price;
    out.discounted = r.discounted;
    out.percent_off = r.percent_off;
    out.source = r.source;
  }
  return out;
};

describe('effectivePrice (shared table)', () => {
  test.each(table.cases.map(c => [c.name, c]))('%s', (_n, c) => {
    expect(pick(effectivePrice(c.input, c.channel, new Date(c.now), c.tz))).toEqual(c.expect);
  });
});

describe('priceRuleLockedByBrand', () => {
  const { priceRuleLockedByBrand, normalizeRule } = require('../utils/menuPricing');
  const r10 = normalizeRule({ mode: 'percent', value: 10 });
  test('own menu (no brand link) → never locked', () => {
    expect(priceRuleLockedByBrand({ brand_menu_id: null, price_rule: null }, r10)).toBe(false);
  });
  test('brand menu, price not locked → allowed', () => {
    expect(priceRuleLockedByBrand({ brand_menu_id: 5, brand_menu_locks_snapshot: { name: true }, price_rule: null }, r10)).toBe(false);
  });
  test('brand price locked + change → refused (string snapshot too)', () => {
    expect(priceRuleLockedByBrand({ brand_menu_id: 5, brand_menu_locks_snapshot: '{"price":true}', price_rule: null }, r10)).toBe(true);
    expect(priceRuleLockedByBrand({ brand_menu_id: 5, brand_menu_locks_snapshot: { price: true }, price_rule: { mode: 'percent', value: 10 } }, null)).toBe(true);
  });
  test('brand price locked + same rule re-sent (full form save) → allowed', () => {
    expect(priceRuleLockedByBrand({ brand_menu_id: 5, brand_menu_locks_snapshot: { price: true }, price_rule: { mode: 'percent', value: 10, apply_to: 'both', when: null } }, r10)).toBe(false);
    expect(priceRuleLockedByBrand({ brand_menu_id: 5, brand_menu_locks_snapshot: { price: true }, price_rule: null }, null)).toBe(false);
  });
});

describe('priceRuleError (shared table)', () => {
  test.each(table.validate.map(c => [JSON.stringify(c.rule), c]))('%s', (_n, c) => {
    expect(priceRuleError(c.rule) === null).toBe(c.ok);
  });
});
