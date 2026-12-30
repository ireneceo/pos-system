'use strict';
// 손님 주문 서버 재계산 × 메뉴 할인 (2026-12-15 Fable 설계 §12) — DB 없음.
// ⑩ «화면=청구»: 모바일 메뉴 API(priceFields)가 보여 주는 값과 재계산 기본가가 같아야 한다.
const { priceGuestLine } = require('../utils/guestOrderPricing');
const { priceFields, categoryRuleLookup } = require('../utils/menuPricing');

const NOW = new Date('2026-12-15T04:00:00Z'); // KL 12:00 Tue
const TZ = 'Asia/Kuala_Lumpur';
const cats = [{ id: 1, name: 'Mains', parent_id: null }, { id: 2, name: 'Drinks', parent_id: null }];
const ctxWith = (categoryRules = []) => ({ lookup: categoryRuleLookup({ category_price_rules: categoryRules }, cats), now: NOW, tz: TZ });
const prod = (over = {}) => ({ id: 10, name: 'Bulgogi', price: '12.00', category: 'Mains', price_rule: null, is_set_menu: false, ...over });
const opt = (price) => ({ name: `opt${price}`, price });

describe('priceGuestLine × menu discount', () => {
  test('① no rule → same as before, discount keys removed even if the client sent them', () => {
    const { out, unit } = priceGuestLine({ item: { name: 'Bulgogi', quantity: 1, price: 1, original_price: 99, price_rule_applied: { mode: 'percent' } }, product: prod(), ctx: ctxWith() });
    expect(unit).toBe(12);
    expect(out.price).toBe(12);
    expect(out.basePrice).toBe(12);
    expect(out.original_price).toBeUndefined();
    expect(out.price_rule_applied).toBeUndefined();
  });

  test('① without ctx (old callers) → full price', () => {
    const { unit } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'percent', value: 50 } }), ctx: null });
    expect(unit).toBe(12);
  });

  test('② item 20% + option 2.00 → base 9.60, unit 11.60, original 14.00', () => {
    const { out, unit } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'percent', value: 20 } }), ownOptions: [opt(2)], ctx: ctxWith() });
    expect(unit).toBe(11.6);
    expect(out.basePrice).toBe(9.6);
    expect(out.optionPrice).toBe(2);
    expect(out.original_price).toBe(14);
    expect(out.price_rule_applied).toEqual({ mode: 'percent', value: 20, source: 'item' });
  });

  test('③ category only 10% → 10.80', () => {
    const { out } = priceGuestLine({ item: { quantity: 1 }, product: prod(), ctx: ctxWith([{ category_id: 1, mode: 'percent', value: 10 }]) });
    expect(out.price).toBe(10.8);
    expect(out.price_rule_applied.source).toBe('category');
  });

  test('③ item and category both → item only', () => {
    const { out } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'fixed', value: 9 } }), ctx: ctxWith([{ category_id: 1, mode: 'percent', value: 10 }]) });
    expect(out.price).toBe(9);
    expect(out.price_rule_applied.source).toBe('item');
  });

  test('④ apply_to pos → not applied to a guest order', () => {
    const { out } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'percent', value: 20, apply_to: 'pos' } }), ctx: ctxWith() });
    expect(out.price).toBe(12);
    expect(out.original_price).toBeUndefined();
  });

  test('⑤ outside the window → full price and the client-sent keys are dropped', () => {
    const { out } = priceGuestLine({ item: { quantity: 1, original_price: 12, price_rule_applied: { mode: 'percent', value: 20 } },
      product: prod({ price_rule: { mode: 'percent', value: 20, when: { start_time: '18:00', end_time: '20:00' } } }), ctx: ctxWith() });
    expect(out.price).toBe(12);
    expect(out.original_price).toBeUndefined();
    expect(out.price_rule_applied).toBeUndefined();
  });

  test('⑥ set: only the set base is discounted, upcharge + component options at full price', () => {
    const set = prod({ id: 20, name: 'Set A', price: '20.00', is_set_menu: true, price_rule: { mode: 'percent', value: 10 },
      set_groups: [{ id: 'g1', label: 'Drink', type: 'choice', min: 1, max: 1, items: [{ product_id: 31, upcharge: 3 }] }] });
    const item = { quantity: 1, set_components: [{ group_id: 'g1', product_id: 31, name: 'Juice' }] };
    const { out, unit } = priceGuestLine({ item, product: set, compOptSum: 1, ctx: ctxWith() });
    expect(unit).toBe(22); // 18 + 3 + 1
    expect(out.basePrice).toBe(18);
    expect(out.original_price).toBe(24); // 20 + 3 + 1
    expect(out.set_components[0].upcharge).toBe(3);
  });

  test('⑦ 100% → 0 (options still charged)', () => {
    const { unit, out } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'percent', value: 100 } }), ownOptions: [opt(1.5)], ctx: ctxWith() });
    expect(unit).toBe(1.5);
    expect(out.basePrice).toBe(0);
    expect(out.original_price).toBe(13.5);
  });

  test('⑧ broken rule → full price', () => {
    const { out } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'percent', value: 0 } }), ctx: ctxWith() });
    expect(out.price).toBe(12);
    expect(out.original_price).toBeUndefined();
  });

  test('⑨ fixed above the normal price → that price, rule recorded', () => {
    const { out } = priceGuestLine({ item: { quantity: 1 }, product: prod({ price_rule: { mode: 'fixed', value: 15 } }), ctx: ctxWith() });
    expect(out.price).toBe(15);
    expect(out.original_price).toBe(12);
    expect(out.price_rule_applied).toEqual({ mode: 'fixed', value: 15, source: 'item' });
  });

  describe('⑩ shown on the mobile menu = charged', () => {
    const rules = [
      { mode: 'percent', value: 15 },
      { mode: 'fixed', value: 7.77 },
      { mode: 'percent', value: 33, apply_to: 'mobile' },
      { mode: 'percent', value: 33, apply_to: 'pos' },
      { mode: 'percent', value: 25, when: { start_time: '11:00', end_time: '13:00' } },
      null,
    ];
    test.each(rules.map(r => [JSON.stringify(r), r]))('rule %s', (_n, rule) => {
      const p = prod({ price: '9.99', price_rule: rule });
      const ctx = ctxWith([{ category_id: 1, mode: 'percent', value: 5 }]);
      const shown = priceFields(p, ctx.lookup, 'mobile', ctx.now, ctx.tz);
      const { out } = priceGuestLine({ item: { quantity: 1 }, product: p, ctx });
      expect(out.basePrice).toBe(shown.price);
      expect(out.original_price === undefined).toBe(shown.original_price === undefined);
    });
  });
});
