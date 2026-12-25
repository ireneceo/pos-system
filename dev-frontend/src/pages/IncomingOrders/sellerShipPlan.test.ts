import { shipPlan, shipQtyOf, shipRequestExtra } from './sellerShipPlan';

const L = [{ id: 1, quantity_ordered: '40.00' }, { id: 2, quantity_ordered: 3 }];
const later = { remainder: 'later' as const, expectedDate: '2027-01-05', reason: '' };

describe('sellerShipPlan', () => {
  test('안 건드리면 전부 보냄 — split·item_ids 없음', () => expect(shipRequestExtra(L, {}, true, later)).toEqual({}));
  test('일부 수량 → 줄어든 줄만', () =>
    expect(shipRequestExtra(L, { 1: '30' }, true, later)).toEqual({ split: { lines: [{ item_id: 1, quantity: 30 }], remainder: 'later', expected_date: '2027-01-05' } }));
  test('못 보냄 → 이유', () =>
    expect(shipRequestExtra(L, { 2: '0' }, true, { remainder: 'drop', expectedDate: '2027-01-05', reason: ' out ' })).toEqual({ split: { lines: [{ item_id: 2, quantity: 0 }], remainder: 'drop', reason: 'out' } }));
  test('나눌 수 없는 주문(결제됨) → 옛 item_ids', () => expect(shipRequestExtra(L, { 2: '0' }, false, later)).toEqual({ item_ids: [1] }));
  test('0~주문량으로 자름 · 빈칸은 0', () => {
    expect(shipQtyOf(L[1], { 2: '9' })).toBe(3);
    expect(shipQtyOf(L[1], { 2: '-2' })).toBe(0);
    expect(shipQtyOf(L[1], { 2: '' })).toBe(0);
  });
  test('전부 0 → nothing', () => expect(shipPlan(L, { 1: '0', 2: '' }).nothing).toBe(true));
});
