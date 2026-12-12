import { hydratePoCart } from './poCart';

// 2026-12-12 매장 29 대파 — 카탈로그에서 담은 줄은 판매처에 규격·주문방식이 없어 «4 g» 로 보였다.
describe('hydratePoCart — 규격 빠진 판매처 바꿔 끼우기', () => {
  const mineSeller = { id: 2122, is_preferred: true, order_mode: 'measure', seller_unit: 'kg' };
  const mine = [{ id: 1736, sellers: [mineSeller] }];

  it('같은 판매처인데 order_mode 가 없으면 내 품목 판매처로 바꾼다', () => {
    const cart = [{ cart_key: 'ing-1736', ingredient_id: 1736, selected_seller_id: 2122, quantity: 4,
      available_sellers: [{ id: 2122, is_preferred: true }] }];
    const out = hydratePoCart(cart, mine);
    expect(out).not.toBe(cart);
    expect((out[0].available_sellers[0] as any).seller_unit).toBe('kg');
    expect(out[0].quantity).toBe(4);
  });

  it('규격이 이미 있으면 그대로(같은 배열)', () => {
    const cart = [{ cart_key: 'ing-1736', ingredient_id: 1736, selected_seller_id: 2122, quantity: 4,
      available_sellers: [{ id: 2122, is_preferred: true, order_mode: 'measure' }] }];
    expect(hydratePoCart(cart, mine)).toBe(cart);
  });
});
