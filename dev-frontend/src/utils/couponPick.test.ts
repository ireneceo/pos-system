import { pickCoupon, couponErrorText } from './couponPick';

const list = [
  { code: 'FOODMERCHANT', name: 'Food Merchant Staff' },
  { code: 'SAVE1', name: 'Small' },
  { code: 'SAVE10', name: 'Big' },
  { code: 'DUPA', name: 'Same Name' },
  { code: 'DUPB', name: 'Same Name' },
];

describe('pickCoupon', () => {
  it('빈 글자·구분자만이면 empty', () => {
    expect(pickCoupon('', list)).toEqual({ kind: 'empty' });
    expect(pickCoupon(' - _ ', list)).toEqual({ kind: 'empty' });
  });
  it('코드 정확 일치 — 대소문자·띄어쓰기 무시', () => {
    expect(pickCoupon('food merchant', list)).toEqual({ kind: 'one', code: 'FOODMERCHANT' });
    expect(pickCoupon('save1', list)).toEqual({ kind: 'one', code: 'SAVE1' }); // SAVE10 이 있어도 SAVE1
  });
  it('이름 정확 일치', () => {
    expect(pickCoupon('food merchant staff', list)).toEqual({ kind: 'one', code: 'FOODMERCHANT' });
  });
  it('일부 일치가 하나면 그 쿠폰', () => {
    expect(pickCoupon('FOOD', list)).toEqual({ kind: 'one', code: 'FOODMERCHANT' });
  });
  it('둘 이상 걸리면 many', () => {
    expect(pickCoupon('same name', list)).toEqual({ kind: 'many', count: 2 });
    expect(pickCoupon('SAVE', list)).toEqual({ kind: 'many', count: 2 });
    expect(pickCoupon('DUP', list)).toEqual({ kind: 'many', count: 2 });
  });
  it('한 글자는 일부 일치 안 함 · 없는 글자는 none', () => {
    expect(pickCoupon('S', list)).toEqual({ kind: 'none' });
    expect(pickCoupon('ZZZ', list)).toEqual({ kind: 'none' });
    expect(pickCoupon('FOOD', [])).toEqual({ kind: 'none' });
  });
});

describe('couponErrorText', () => {
  it('서버 사유별 문구', () => {
    expect(couponErrorText(404, { error: 'Invalid coupon code' }).key).toBe('pos:couponError.notFound');
    expect(couponErrorText(400, { error: 'This coupon is no longer active' }).key).toBe('pos:couponError.inactive');
    expect(couponErrorText(400, { error: 'This coupon is not yet valid' }).key).toBe('pos:couponError.notYetValid');
    expect(couponErrorText(400, { error: 'This coupon has expired' }).key).toBe('pos:couponError.expired');
    expect(couponErrorText(400, { error: 'This coupon has reached its usage limit' }).key).toBe('pos:couponError.usageLimit');
    expect(couponErrorText(400, { error: 'You have already used this coupon 1 time(s). Limit: 1' }).key).toBe('pos:couponError.perUserLimit');
    expect(couponErrorText(400, { error: 'This coupon is not applicable for takeaway orders' }).key).toBe('pos:couponError.orderType');
    expect(couponErrorText(400, { error: 'This coupon is for specific customers only' }).key).toBe('pos:couponError.customerOnly');
    expect(couponErrorText(400, { error: 'This coupon is for specific membership tiers only' }).key).toBe('pos:couponError.tierOnly');
    expect(couponErrorText(500, { error: 'boom' }).key).toBe('pos:couponError.generic');
  });
  it('최소 주문 금액은 숫자를 넣는다', () => {
    expect(couponErrorText(400, { error: 'Minimum order amount is 30.00', minOrder: 30 })).toMatchObject({ key: 'pos:couponError.minOrder', values: { amount: '30.00' } });
    expect(couponErrorText(400, { error: 'Minimum order amount is 12.5' }).values).toEqual({ amount: '12.50' });
  });
});
