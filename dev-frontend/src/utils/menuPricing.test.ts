// Same case table as dev-backend/tests/menu-pricing.test.js — the two
// implementations must give the same answers. 2026-12-15.
import * as fs from 'fs';
import * as path from 'path';
import { effectivePrice, priceRuleError } from './menuPricing';

const table = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../../../dev-backend/tests/fixtures/menu-pricing-cases.json'), 'utf8'));

const pick = (r: any) => {
  const out: any = { price: r.price };
  if (r.original_price !== undefined) {
    out.original_price = r.original_price;
    out.discounted = r.discounted;
    out.percent_off = r.percent_off;
    out.source = r.source;
  }
  return out;
};

describe('effectivePrice (shared table)', () => {
  test.each(table.cases.map((c: any) => [c.name, c]))('%s', (_n: any, c: any) => {
    expect(pick(effectivePrice(c.input, c.channel, new Date(c.now), c.tz))).toEqual(c.expect);
  });
});

describe('priceRuleError (shared table)', () => {
  test.each(table.validate.map((c: any) => [JSON.stringify(c.rule), c]))('%s', (_n: any, c: any) => {
    expect(priceRuleError(c.rule) === null).toBe(c.ok);
  });
});

describe('pricedForPos / buildCategoryRuleLookup (Fable §13 a)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { pricedForPos, buildCategoryRuleLookup } = require('./menuPricing');
  const NOW = new Date('2026-12-15T04:00:00Z');
  const TZ = 'Asia/Kuala_Lumpur';
  const cats = [
    { id: 1, name: 'Mains', parent_id: null, price_rule: { mode: 'percent', value: 10, apply_to: 'both' } },
    { id: 2, name: 'Noodles', parent_id: 1, price_rule: null },
    { id: 3, name: 'Drinks', parent_id: null, price_rule: { mode: 'percent', value: 50, apply_to: 'mobile' } },
  ];
  const lookup = buildCategoryRuleLookup(cats);
  test('no rule → same object', () => {
    const item = { id: 9, price: 12, category: 99 };
    expect(pricedForPos(item, lookup, NOW, TZ)).toBe(item);
  });
  test('item 20% → 9.60 with original + applied', () => {
    const r = pricedForPos({ id: 9, price: '12.00', category: 99, price_rule: { mode: 'percent', value: 20 } }, lookup, NOW, TZ);
    expect(r.price).toBe(9.6);
    expect(r.original_price).toBe(12);
    expect(r.price_rule_applied).toEqual({ mode: 'percent', value: 20, source: 'item' });
    expect(r.discount).toEqual({ percent_off: 20, discounted: true });
  });
  test('category by id and by name, parent rule reaches child', () => {
    expect(pricedForPos({ price: 10, category: 1 }, lookup, NOW, TZ).price).toBe(9);
    expect(pricedForPos({ price: 10, category: 'Mains' }, lookup, NOW, TZ).price).toBe(9);
    expect(pricedForPos({ price: 10, category: 2 }, lookup, NOW, TZ).price).toBe(9);
  });
  test('mobile-only rule → POS keeps full price (same object)', () => {
    const item = { price: 10, category: 3 };
    expect(pricedForPos(item, lookup, NOW, TZ)).toBe(item);
    const own = { price: 10, category: 99, price_rule: { mode: 'percent', value: 30, apply_to: 'mobile' } };
    expect(pricedForPos(own, lookup, NOW, TZ)).toBe(own);
  });
  test('fixed above price → that price, not «discounted»', () => {
    const r = pricedForPos({ price: 12, category: 99, price_rule: { mode: 'fixed', value: 15 } }, lookup, NOW, TZ);
    expect(r.price).toBe(15);
    expect(r.discount.discounted).toBe(false);
  });
});

describe('pricedForPos is idempotent', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { pricedForPos } = require('./menuPricing');
  test('pricing an already priced item does not discount twice', () => {
    const NOW = new Date('2026-12-15T04:00:00Z');
    const once = pricedForPos({ price: 10, category: 9, price_rule: { mode: 'percent', value: 20 } }, null, NOW, 'Asia/Kuala_Lumpur');
    const twice = pricedForPos(once, null, NOW, 'Asia/Kuala_Lumpur');
    expect(once.price).toBe(8);
    expect(twice).toBe(once);
  });
});
