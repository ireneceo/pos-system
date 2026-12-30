/**
 * order-notification-staff-meal.test.js — 새 주문 푸시: 스탭밀이면 보내지 않는다 (2026-12-26)
 * Irene «스탭밀은 알림 보내지마» (12-16 «제목만 Staff meal» 을 바꿈)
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

test('스탭밀(payment_method staffMeal) → 보내지 않음', async () => {
  await fireNewOrderNotification({ ...base, payment_method: 'staffMeal', payment_status: 'completed' });
  expect(pushService.sendPushToRestaurant).not.toHaveBeenCalled();
});

test('한도 넘은 금액을 현금으로 받은 스탭밀(staff_meal_amount > 0) → 보내지 않음', async () => {
  await fireNewOrderNotification({ ...base, payment_method: 'cash', staff_meal_amount: 15 });
  expect(pushService.sendPushToRestaurant).not.toHaveBeenCalled();
});

test('현금 주문 → New order 그대로', async () => {
  const p = await sent({ ...base, payment_method: 'cash' });
  expect(p.title).toBe('New order · Demo Store');
  expect(p.body).toBe('#A12 · Table 5 · 22.00');
  expect(p.category).toBe('order_new');
  expect(p.data.url).toBe('/restaurant/38/live-orders');
});

test('결제 전(payment_method 없음) → New order', async () => {
  const p = await sent({ ...base, payment_method: null });
  expect(p.title).toBe('New order · Demo Store');
});
