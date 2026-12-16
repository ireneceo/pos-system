/**
 * order-notification-staff-meal.test.js — 새 주문 푸시: 스탭밀이면 제목이 «Staff meal» (2026-12-16)
 * Irene «스탭밀은 주문알림 안오게 하던가 스탭밀이라고 표시해줘야지. 주문온걸로 알잖아.»
 * DB 안 씀 — pushService·Restaurant 를 가짜로.
 */
jest.mock('../services/pushService', () => ({ sendPushToRestaurant: jest.fn().mockResolvedValue({}) }));
jest.mock('../models/Restaurant', () => ({ findByPk: jest.fn().mockResolvedValue({ id: 38, name: 'Demo Store' }) }));

const pushService = require('../services/pushService');
const { fireNewOrderNotification } = require('../services/orderNotificationService');

const base = { id: 1, restaurant_id: 38, order_number: 'A12', table_number: '5', total_amount: 22, status: 'pending' };

beforeEach(() => pushService.sendPushToRestaurant.mockClear());

async function sent(order) {
  await fireNewOrderNotification(order);
  expect(pushService.sendPushToRestaurant).toHaveBeenCalledTimes(1);
  return pushService.sendPushToRestaurant.mock.calls[0][1];
}

test('스탭밀 결제(payment_method staffMeal) → 제목 Staff meal · 본문·링크는 그대로', async () => {
  const p = await sent({ ...base, payment_method: 'staffMeal', payment_status: 'completed' });
  expect(p.title).toBe('Staff meal · Demo Store');
  expect(p.body).toBe('#A12 · Table 5 · 22.00');
  expect(p.category).toBe('order_new');
  expect(p.data.url).toBe('/restaurant/38/live-orders');
});

test('현금 주문 → New order 그대로', async () => {
  const p = await sent({ ...base, payment_method: 'cash' });
  expect(p.title).toBe('New order · Demo Store');
});

test('결제 전(payment_method 없음) → New order', async () => {
  const p = await sent({ ...base, payment_method: null });
  expect(p.title).toBe('New order · Demo Store');
});
