// 주문 결제 (Stripe/PayPal)
// 마운트: /api/orders

const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const Restaurant = require('../models/Restaurant');
const Reservation = require('../models/Reservation');
const RestaurantCustomer = require('../models/RestaurantCustomer');
const Coupon = require('../models/Coupon');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { stripStaffNs } = require('../utils/staffName');
const { alreadyProcessed, recordProcessed } = require('../utils/opIdGuard');
const { recordOrderPayment } = require('../utils/orderPaymentLedger');
const { executeQuery, executeTransaction } = require('../utils/queryWrapper');
const { deductInventoryForOrder } = require('../services/inventoryDeductionService');
const { earnPointsForOrder, refundPointsForOrder, usePointsForOrder } = require('../services/pointService');
const { authenticateToken, optionalAuthenticateToken, requirePaymentAccess, userCanAccessRestaurant } = require('../middleware/auth');
const ActivityLog = require('../models/ActivityLog');
const { logActivity } = require('../utils/activityLogger');
const { getTodayBounds, getOrderDatePrefix, getRestaurantTimezone } = require('../utils/dateTimeHelper');
const { logOrderActionSafe } = require('../services/orderAuditLog');

// 보안 정책: 모바일 게스트 고객도 결제하므로 authenticateToken 강제 불가
// 대신 다음 제약으로 위변조 방어:
// 1. 주문 생성 후 30분 이내에만 결제 시도 가능 (시간 윈도우 제한)
// 2. 이미 payment_status='completed' 면 거부
// 3. 이미 payment_intent_id가 있으면 신규 생성 대신 기존 intent 반환 (중복 결제 방어)

const PAYMENT_WINDOW_MS = 30 * 60 * 1000; // 30분

function isPaymentAllowed(order) {
  if (!order) return { ok: false, status: 404, message: 'Order not found' };
  if (order.payment_status === 'completed') {
    return { ok: false, status: 400, message: 'Order is already paid' };
  }
  const age = Date.now() - new Date(order.createdAt).getTime();
  if (age > PAYMENT_WINDOW_MS) {
    return { ok: false, status: 403, message: 'Payment window expired for this order' };
  }
  return { ok: true };
}

router.post('/:id/create-payment-intent', async (req, res) => {
  try {
    const { id } = req.params;
    const { getStripeForIssuer, getPublishableKeyForIssuer } = require('../utils/stripeService');

    const order = await Order.findByPk(id, {
      include: [{ model: Restaurant, as: 'restaurant' }]
    });

    const check = isPaymentAllowed(order);
    if (!check.ok) {
      return res.status(check.status).json({ success: false, message: check.message });
    }

    // Use restaurant-level Stripe keys
    const restaurantId = order.restaurant_id;
    const stripe = await getStripeForIssuer('restaurant', restaurantId);

    // Convert amount to smallest currency unit
    const currency = order.restaurant?.currency || 'MYR';
    const ZERO_DECIMAL = ['JPY', 'KRW', 'VND'];
    const multiplier = ZERO_DECIMAL.includes(currency.toUpperCase()) ? 1 : 100;
    const amountInSmallestUnit = Math.round(parseFloat(order.total_amount) * multiplier);

    // Create PaymentIntent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInSmallestUnit,
      currency: currency.toLowerCase(),
      metadata: {
        order_id: String(order.id),
        order_number: order.order_number || '',
        restaurant_id: String(restaurantId)
      },
      description: `Order ${order.order_number || order.id} - ${order.restaurant?.name || 'N/A'}`
    });

    // Store payment_intent_id on order
    await order.update({
      payment_intent_id: paymentIntent.id,
      payment_provider: 'stripe',
      payment_method: 'online'
    });

    const publishableKey = await getPublishableKeyForIssuer('restaurant', restaurantId);

    res.json({
      success: true,
      clientSecret: paymentIntent.client_secret,
      publishableKey,
      paymentIntentId: paymentIntent.id
    });
  } catch (error) {
    console.error('Error creating PaymentIntent for order:', error);
    res.status(500).json({ success: false, error: 'Failed to create payment intent', details: error.message });
  }
});

// Create PayPal order for a mobile order
router.post('/:id/create-paypal-order', async (req, res) => {
  try {
    const { id } = req.params;
    const { createPayPalClient, getClientIdForIssuer } = require('../utils/paypalService');
    const paypal = require('@paypal/checkout-server-sdk');

    const order = await Order.findByPk(id, {
      include: [{ model: Restaurant, as: 'restaurant' }]
    });

    const check = isPaymentAllowed(order);
    if (!check.ok) {
      return res.status(check.status).json({ success: false, message: check.message });
    }

    const restaurantId = order.restaurant_id;
    const { client } = await createPayPalClient('restaurant', restaurantId);
    const currency = order.restaurant?.currency || 'MYR';

    const request = new paypal.orders.OrdersCreateRequest();
    request.prefer('return=representation');
    request.requestBody({
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: String(order.id),
        description: `Order ${order.order_number || order.id} - ${order.restaurant?.name || 'N/A'}`,
        custom_id: String(order.id),
        amount: {
          currency_code: currency.toUpperCase(),
          value: parseFloat(order.total_amount).toFixed(2)
        }
      }]
    });

    const paypalOrder = await client.execute(request);

    await order.update({
      payment_intent_id: paypalOrder.result.id,
      payment_provider: 'paypal',
      payment_method: 'online'
    });

    const clientId = await getClientIdForIssuer('restaurant', restaurantId);

    res.json({
      success: true,
      orderId: paypalOrder.result.id,
      clientId,
      status: paypalOrder.result.status
    });
  } catch (error) {
    console.error('Error creating PayPal order:', error);
    res.status(500).json({ success: false, error: 'Failed to create PayPal order', details: error.message });
  }
});

// Capture PayPal order after user approval
router.post('/:id/capture-paypal-order', async (req, res) => {
  try {
    const { id } = req.params;
    const { orderId } = req.body;
    const { createPayPalClient } = require('../utils/paypalService');
    const paypal = require('@paypal/checkout-server-sdk');

    const order = await Order.findByPk(id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.payment_status === 'completed') {
      return res.status(400).json({ success: false, message: 'Order is already paid' });
    }

    // 보안: 클라이언트가 보낸 orderId가 DB의 payment_intent_id와 일치해야 함
    // (임의 PayPal orderId로 capture 시도 차단)
    if (order.payment_intent_id !== orderId) {
      return res.status(400).json({ success: false, message: 'Order ID mismatch' });
    }

    const { client } = await createPayPalClient('restaurant', order.restaurant_id);

    const request = new paypal.orders.OrdersCaptureRequest(orderId);
    request.requestBody({});
    const capture = await client.execute(request);

    if (capture.result.status === 'COMPLETED') {
      const captureId = capture.result.purchase_units?.[0]?.payments?.captures?.[0]?.id;
      const updatePayload = {
        payment_status: 'completed',
        payment_method: 'online',
        payment_provider: 'paypal',
        transaction_id: captureId || orderId
      };
      // 결제 완료 → "Require payment before kitchen" 토글로 awaiting_payment 였던 주문을 키친 진입(pending)으로 전환.
      const _prevStatusPP = order.status;
      if (order.status === 'awaiting_payment') updatePayload.status = 'pending';

      // 🔒 원자적 claim (2026-07-31, Fable P1) — 진입부 가드는 두 요청이 **동시에** 통과할 수 있다.
      //   게이트웨이 API 왕복(수백 ms)이 가드~기록 사이에 있어 창이 넓고, 그 사이 둘 다 prev='pending' 을
      //   읽으면 **원장 2행(전액 ×2)** 이 생긴다(Fable 이 10/10 재현). DB 조건부 UPDATE 로 승자를 1명만 만든다.
      //   receipt_number 에 유니크 제약이 없어 DB 가 대신 막아주지 못한다.
      const [_claimedPP] = await Order.update(updatePayload, {
        where: { id: order.id, payment_status: { [Op.ne]: 'completed' } }
      });
      const _wonPP = _claimedPP === 1;
      if (_wonPP) await order.reload();

      // 결제 원장(2026-07-31) — 온라인 결제도 결제 시각을 남긴다. claim 승자만 기록 → 동시 요청에도 1행.
      if (_wonPP) {
        await recordOrderPayment(order, {
          prevPaymentStatus: 'pending',
          cashierName: 'Customer',
          transactionId: captureId || orderId
        });
      }

      // ── Audit log — payment_received (+ status_change if awaiting_payment → pending) ────────────────
      // claim 패자는 감사로그도 남기지 않는다(같은 결제가 2번 기록되는 것 방지). 응답은 그대로 성공.
      if (_wonPP) logOrderActionSafe({
        orderId: order.id, restaurantId: order.restaurant_id,
        actionType: 'payment_received',
        performedByUserId: null,
        performedByName: 'Customer',
        performedByRole: 'customer',
        source: 'mobile',
        metadata: { provider: 'paypal', transaction_id: captureId || orderId, amount: order.total_amount }
      });
      if (_wonPP && _prevStatusPP === 'awaiting_payment' && updatePayload.status === 'pending') {
        logOrderActionSafe({
          orderId: order.id, restaurantId: order.restaurant_id,
          actionType: 'status_change',
          fromStatus: 'awaiting_payment', toStatus: 'pending',
          performedByName: 'Payment Webhook',
          performedByRole: 'system',
          source: 'auto',
          metadata: { trigger: 'payment_completed', provider: 'paypal' }
        });
      }

      res.json({ success: true, status: 'COMPLETED', captureId });
    } else {
      res.json({ success: true, status: capture.result.status });
    }
  } catch (error) {
    console.error('Error capturing PayPal order:', error);
    res.status(500).json({ success: false, error: 'Failed to capture PayPal payment', details: error.message });
  }
});

// Confirm Stripe payment for an order (called after Stripe Elements completes)
router.post('/:id/confirm-stripe-payment', async (req, res) => {
  try {
    const { id } = req.params;
    const { getStripeForIssuer } = require('../utils/stripeService');

    const order = await Order.findByPk(id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.payment_status === 'completed') {
      return res.status(400).json({ success: false, message: 'Order is already paid' });
    }

    if (!order.payment_intent_id) {
      return res.status(400).json({ success: false, message: 'No payment intent found for this order' });
    }

    const stripe = await getStripeForIssuer('restaurant', order.restaurant_id);
    const paymentIntent = await stripe.paymentIntents.retrieve(order.payment_intent_id);

    if (paymentIntent.status === 'succeeded') {
      const updatePayload = {
        payment_status: 'completed',
        payment_method: 'online',
        payment_provider: 'stripe',
        transaction_id: paymentIntent.id
      };
      // 결제 완료 → awaiting_payment 주문을 키친 진입(pending) 으로 전환.
      const _prevStatusSt = order.status;
      if (order.status === 'awaiting_payment') updatePayload.status = 'pending';

      // 🔒 원자적 claim — PayPal 경로와 동일 이유(2026-07-31, Fable P1). 상세 주석은 capture 핸들러 참조.
      const [_claimedSt] = await Order.update(updatePayload, {
        where: { id: order.id, payment_status: { [Op.ne]: 'completed' } }
      });
      const _wonSt = _claimedSt === 1;
      if (_wonSt) await order.reload();

      // 결제 원장(2026-07-31) — claim 승자만 기록 → 동시 요청에도 1행.
      if (_wonSt) {
        await recordOrderPayment(order, {
          prevPaymentStatus: 'pending',
          cashierName: 'Customer',
          transactionId: paymentIntent.id
        });
      }

      // ── Audit log — payment_received (+ status_change if awaiting_payment → pending) ────────────────
      // claim 패자는 감사로그도 남기지 않는다(같은 결제 2회 기록 방지). 응답은 그대로 성공.
      if (_wonSt) logOrderActionSafe({
        orderId: order.id, restaurantId: order.restaurant_id,
        actionType: 'payment_received',
        performedByUserId: null,
        performedByName: 'Customer',
        performedByRole: 'customer',
        source: 'mobile',
        metadata: { provider: 'stripe', transaction_id: paymentIntent.id, amount: order.total_amount }
      });
      if (_wonSt && _prevStatusSt === 'awaiting_payment' && updatePayload.status === 'pending') {
        logOrderActionSafe({
          orderId: order.id, restaurantId: order.restaurant_id,
          actionType: 'status_change',
          fromStatus: 'awaiting_payment', toStatus: 'pending',
          performedByName: 'Payment Webhook',
          performedByRole: 'system',
          source: 'auto',
          metadata: { trigger: 'payment_completed', provider: 'stripe' }
        });
      }

      res.json({ success: true, status: 'succeeded' });
    } else {
      res.json({ success: true, status: paymentIntent.status });
    }
  } catch (error) {
    console.error('Error confirming Stripe payment:', error);
    res.status(500).json({ success: false, error: 'Failed to confirm payment', details: error.message });
  }
});


// ─────────────────────────────────────────────────────────
// Split bill — partial payment endpoints (POS only)
// 1 order → N OrderPayment rows. order.amount_paid 누적.
// amount_paid >= total_amount 이면 payment_status='completed', 아니면 'partial'.
// ─────────────────────────────────────────────────────────
const OrderPayment = require('../models/OrderPayment');

// GET /api/orders/:id/payments — payment history for receipts / audit
router.get('/:id/payments', authenticateToken, async (req, res) => {
  try {
    const order = await Order.findByPk(req.params.id, { attributes: ['id', 'restaurant_id'] });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (req.user && !(await userCanAccessRestaurant(req.user, order.restaurant_id))) { // 2026-10-09 S4: 관할 매장만(매장 없는 계정 통과 구멍)
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const payments = await OrderPayment.findAll({
      where: { order_id: order.id },
      order: [['paid_at', 'ASC']]
    });
    res.json({ success: true, data: payments });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// POST /api/orders/:id/payments — record a (possibly partial) payment
// 2026-06-28 (Irene): Staff Meal 결제 시 품목별 '직원 이름' 저장 — 영수증/스탭밀 정산서에
// 누가 먹었는지 품목마다 표기(샘플 영수증의 "zafry*" 자리). 이미 존재하는 주문(FloorPlan/분할)에
// 결제 직전 PaymentModal 이 호출. POS 신규주문은 생성 items 에 staff_name 을 직접 실음(별도 경로).
// order_items 의 데이터 필드만 추가 — 인쇄 dispatch 무관.
router.post('/:id/staff-meal-names', authenticateToken, requirePaymentAccess, async (req, res) => {
  try {
    const order = await Order.findByPk(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (req.user && !(await userCanAccessRestaurant(req.user, order.restaurant_id))) { // 2026-10-09 S4: 관할 매장만(매장 없는 계정 통과 구멍)
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const { staff_names } = req.body || {};
    if (!Array.isArray(staff_names)) {
      return res.status(400).json({ success: false, message: 'staff_names array required' });
    }
    let items = order.order_items;
    if (typeof items === 'string') { try { items = JSON.parse(items); } catch { items = []; } }
    if (!Array.isArray(items) || items.length === 0) {
      return res.json({ success: true, data: { updated: 0 } });
    }
    let updated = 0;
    // staff_names[idx] = 그 품목의 수량만큼 이름 배열(같은 메뉴 2개=2명). 빈칸은 제거하지 않고 위치 보존.
    const merged = items.map((it, idx) => {
      const arr = staff_names[idx];
      if (Array.isArray(arr) && arr.some(n => (n || '').toString().trim())) {
        updated++;
        return { ...it, staff_names: arr.map(n => (n || '').toString().trim()) };
      }
      return it;
    });
    await order.update({ order_items: merged });
    res.json({ success: true, data: { updated } });
  } catch (error) {
    console.error('staff-meal-names save error:', error);
    res.status(500).json({ success: false, message: 'Failed to save staff meal names' });
  }
});

// ── 스탭밀 한도 (2026-12-11 · docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §4-3) ──
// 직원 고르기 목록 — 활성 직원·관리자만, 같은 이름은 아이디를 붙여 구분. (GET /api/staff 는 PIN 까지 내보내서 쓰지 않는다)
router.get('/staff-meal/staff', authenticateToken, requirePaymentAccess, async (req, res) => {
  try {
    const rid = parseInt(req.query.restaurant_id, 10);
    if (!rid) return res.status(400).json({ success: false, message: 'restaurant_id required' });
    if (!(await userCanAccessRestaurant(req.user, rid))) return res.status(403).json({ success: false, message: 'Forbidden' });
    const SMA = require('../utils/staffMealAllowance');
    const [{ limit }, staff] = await Promise.all([SMA.getStoreLimit(rid), SMA.listStaffLabels(rid)]);
    res.json({ success: true, data: { limit, staff } });
  } catch (error) {
    console.error('staff-meal staff list error:', error);
    res.status(500).json({ success: false, message: 'Failed to load staff list' });
  }
});

// 미리보기 — 읽기만. 화면 표시용이고, 장부 금액은 결제 완료 순간 서버가 다시 계산한다(utils/orderPaymentLedger).
// Body: { restaurant_id, order_id?, total, items:[{ price, quantity, staff_names:[] }] }
router.post('/staff-meal/quote', authenticateToken, requirePaymentAccess, async (req, res) => {
  try {
    const { restaurant_id, order_id, total, items } = req.body || {};
    const rid = parseInt(restaurant_id, 10);
    if (!rid) return res.status(400).json({ success: false, message: 'restaurant_id required' });
    if (!(await userCanAccessRestaurant(req.user, rid))) return res.status(403).json({ success: false, message: 'Forbidden' });
    if (!Array.isArray(items)) return res.status(400).json({ success: false, message: 'items array required' });
    const T = parseFloat(total);
    if (!(T >= 0)) return res.status(400).json({ success: false, message: 'total required' });
    let excludeOrderId = null;
    if (order_id) {
      const o = await Order.findByPk(order_id, { attributes: ['id', 'restaurant_id'] });
      if (!o || Number(o.restaurant_id) !== rid) return res.status(404).json({ success: false, message: 'Order not found' });
      excludeOrderId = o.id;
    }
    const SMA = require('../utils/staffMealAllowance');
    const { limit, tz } = await SMA.getStoreLimit(rid);
    const used = limit.mode === 'per_day' ? await SMA.usedTodayByKey(rid, tz, { excludeOrderId }) : {};
    const alloc = SMA.computeAllocation({ total: T, items, limit, usedByKey: used });
    res.json({ success: true, data: alloc });
  } catch (error) {
    console.error('staff-meal quote error:', error);
    res.status(500).json({ success: false, message: 'Failed to compute staff meal quote' });
  }
});

// Body: { amount, payment_method, items_paid?, amount_received?, change_amount?, card_type?, transaction_id?, cashier_name? }
// 카운터 결제 기록(현금/카드 수납) — 결제권한(access_payment) 직원만. 서버(홀)·서빙 전용
// 직원은 차단(2026-06-24 access_payment 분리). 모바일 게스트는 이 경로가 아닌
// create-payment-intent/capture(공개) 사용이므로 영향 없음. docs/SERVING_VIEW_DESIGN.md §7.
//
// 키오스크(등록된 매장 태블릿, req.kioskDevice — server.js 가 X-Kiosk-Token 으로 싣는다 · Fable 판정 2026-10-07 D5):
//   직원 없이 손님이 단말기로 낸 카드 결제를 기록한다. 화면이 보낸 금액·수단은 믿지 않는다 — 서버가 확인한
//   **그 기기의 승인된 단말기 거래**(terminal_transaction_id)에서 금액·수단·참조를 가져온다. 조건 4개:
//   ① 기기 매장 = 주문 매장 ② 주문 출처 kiosk ③ 거래가 이 주문에 연결된 승인(approved) 판매 ④ 이 기기가 만든 거래.
//   완납되면 키오스크 주문만 outstanding → pending(주방 진입)으로 서버가 올린다(직원 화면이 없으니).
const staffOrKioskPayment = (req, res, next) => {
  if (req.kioskDevice) return next();
  return authenticateToken(req, res, () => requirePaymentAccess(req, res, next));
};

router.post('/:id/payments', staffOrKioskPayment, async (req, res) => {
  try {
    const order = await Order.findByPk(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    const kiosk = req.kioskDevice || null;
    if (kiosk) {
      if (Number(order.restaurant_id) !== Number(kiosk.restaurant_id) || order.source !== 'kiosk') {
        return res.status(404).json({ success: false, message: 'Order not found' });
      }
      const { TerminalTransaction } = require('../models');
      const termSvc = require('../services/terminalPayments');
      const tid = parseInt(req.body?.terminal_transaction_id, 10);
      const txn = Number.isFinite(tid) ? await TerminalTransaction.findByPk(tid) : null;
      if (!txn || txn.command !== 'sale' || txn.status !== 'approved' || Number(txn.order_id) !== Number(order.id)
          || Number(txn.restaurant_id) !== Number(order.restaurant_id) || !termSvc.isKioskTxnOf(txn, kiosk)) {
        return res.status(400).json({ success: false, code: 'TERMINAL_TXN_INVALID', message: 'No approved card payment for this order' });
      }
      const ref = termSvc.transactionRef(txn);
      // 같은 승인으로 두 번 기록하지 않는다(재시도·새로고침) — 이미 원장에 있으면 그대로 성공
      if (txn.order_payment_id || await OrderPayment.findOne({ where: { order_id: order.id, transaction_id: ref } })) {
        return res.json({ success: true, deduped: true, data: { order: { id: order.id, payment_status: order.payment_status } } });
      }
      req.body = {
        amount: txn.amount, payment_method: txn.tender_method || 'card',
        card_type: txn.tender_method === 'ewallet' ? null : (txn.card_type || null),
        ewallet_type: txn.tender_method === 'ewallet' ? (txn.ewallet_type || null) : null,
        transaction_id: ref, cashier_name: `Kiosk ${kiosk.name}`.slice(0, 100), _kioskTxnId: txn.id,
      };
    } else if (req.user && !(await userCanAccessRestaurant(req.user, order.restaurant_id))) { // 2026-10-09 S4: 관할 매장만(매장 없는 계정 통과 구멍)
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    // 오프라인 5단계(§8) opId 멱등 — SyncEngine 재생 시 응답유실 재전송으로 결제가 중복 기록되는 것 방지.
    // 완납체크보다 먼저(부분결제 재생도 정확히 no-op). op_id 는 재생 요청만 보냄 → 온라인 결제엔 없어 통과.
    if (req.body.op_id && await alreadyProcessed(req.body.op_id)) {
      return res.json({ success: true, deduped: true });
    }

    if (order.payment_status === 'completed') {
      return res.status(400).json({ success: false, message: 'Order is already fully paid' });
    }

    const { amount, payment_method, items_paid, amount_received, change_amount, card_type, ewallet_type, transaction_id, cashier_name } = req.body || {};
    const parsedAmount = parseFloat(amount);
    if (!parsedAmount || parsedAmount <= 0) {
      return res.status(400).json({ success: false, message: 'amount must be > 0' });
    }
    if (!payment_method) {
      return res.status(400).json({ success: false, message: 'payment_method required' });
    }
    // 스탭밀 한도 켠 매장 — 나눠 내기 중 일부만 스탭밀은 받지 않는다(설계 §1-4). 한도 끈 매장은 지금과 같다.
    const _isSmPart = String(payment_method).toLowerCase() === 'staffmeal';
    if (_isSmPart) {
      const { limit: _smLimit } = await require('../utils/staffMealAllowance').getStoreLimit(order.restaurant_id);
      if (_smLimit.mode !== 'none') {
        return res.status(400).json({ success: false, code: 'STAFF_MEAL_LIMIT_NO_SPLIT', message: 'Staff meal with a limit cannot be used in split payment' });
      }
    }

    const total = parseFloat(order.total_amount || 0);
    const prevPaid = parseFloat(order.amount_paid || 0);
    const rawNewPaid = prevPaid + parsedAmount;
    // amount_paid 는 order.total 로 cap (overpaid 시 시스템 정합성 보호).
    // 단 order_payments 의 amount 는 실제 받은 값 그대로 (통계/회계 정확).
    const newPaid = Math.min(rawNewPaid, total);

    // 영수증 번호: ORDxx-Px (1st partial, 2nd, ...)
    const existingPayments = await OrderPayment.count({ where: { order_id: order.id } });
    const receiptNumber = `${order.order_number || `ORD${order.id}`}-P${existingPayments + 1}`;

    const payment = await OrderPayment.create({
      order_id: order.id,
      restaurant_id: order.restaurant_id,
      amount: parsedAmount,
      payment_method,
      card_type: card_type || null,
      ewallet_type: ewallet_type || null,
      transaction_id: transaction_id || null,
      items_paid: items_paid || null,
      amount_received: amount_received != null ? parseFloat(amount_received) : null,
      change_amount: change_amount != null ? parseFloat(change_amount) : null,
      receipt_number: receiptNumber,
      cashier_id: req.user?.id || null,
      cashier_name: stripStaffNs(cashier_name || req.user?.full_name || req.user?.username) || null,
      paid_at: new Date()
    });

    // Update order amount_paid + payment_status
    // newPaid 가 total 에 cap 되었으므로 (overpaid 도 total) — fullyPaid 판단 정확.
    // §15-3-G: 오프라인 라운드 추가+완납 후 재생 시, 클라 근사총액과 서버 재계산총액이 수 센트
    // 어긋나면 주문이 partial 로 붙박이가 된다. 받은 금액(amount)은 실수령 그대로 기록(회계 정확),
    // 완납 마감만 명시 settle_full 로 보정 — 오프라인 "전액 결제" 버튼일 때만 op 에 실린다(op_id 스코프, 온라인 무접촉).
    const fullyPaid = Math.abs(newPaid - total) < 0.01 || rawNewPaid >= total || (req.body.op_id && req.body.settle_full === true);
    const updateData = {
      amount_paid: newPaid,
      payment_status: fullyPaid ? 'completed' : 'partial'
    };
    // First payment defines headline payment_method for backward compat queries (POS report 등)
    if (existingPayments === 0) {
      updateData.payment_method = payment_method;
    }
    // 스탭밀 몫은 주문 칸에도 적는다 — 섞인 주문(일부 스탭밀)이 새 주문부터 바르게 집계되게(설계 §4-3).
    if (_isSmPart) {
      updateData.staff_meal_amount = Math.round(((parseFloat(order.staff_meal_amount) || 0) + parsedAmount) * 100) / 100;
    }
    // awaiting_payment → pending (kitchen 진입) — fully paid 일 때만
    if (fullyPaid && order.status === 'awaiting_payment') {
      updateData.status = 'pending';
    }
    // 키오스크 카드 주문(승인 전 outstanding) → 완납이면 주방으로. 직원 결제 흐름은 오늘처럼 화면이 올린다(무변경).
    if (fullyPaid && kiosk && order.status === 'outstanding') {
      updateData.status = 'pending';
    }
    await order.update(updateData);
    if (kiosk && req.body._kioskTxnId) {
      const { TerminalTransaction } = require('../models');
      await TerminalTransaction.update({ order_payment_id: payment.id }, { where: { id: req.body._kioskTxnId, order_payment_id: null } });
    }

    // 예약-주문 루프 닫기 (P2-6) — 연결된 예약이 있고 완납되면 예약 completed (결제완료 시 자동완료).
    // 백스톱: orders-crud completed 전이 + reservationScheduler.autoCompleteStale. 실패 비치명.
    if (fullyPaid && order.reservation_id) {
      try {
        const resv = await Reservation.findByPk(order.reservation_id);
        if (resv && ['arrived', 'seated'].includes(resv.status)) {
          await resv.update({ status: 'completed', completed_at: new Date() });
          if (resv.customer_id) {
            const c = await RestaurantCustomer.findByPk(resv.customer_id);
            if (c) await c.update({ last_reservation_at: new Date() });
          }
        }
      } catch (e) { /* non-fatal */ }
    }

    // Audit log
    logOrderActionSafe({
      orderId: order.id, restaurantId: order.restaurant_id,
      actionType: 'payment_received',
      performedByUserId: req.user?.id || null,
      performedByName: cashier_name || req.user?.full_name || req.user?.username || 'Cashier',
      performedByRole: kiosk ? 'customer' : (['System Admin', 'Restaurant Admin'].includes(req.user?.role) ? 'admin' : 'staff'),
      source: kiosk ? 'mobile' : 'pos',
      metadata: {
        amount: parsedAmount,
        method: payment_method,
        partial: !fullyPaid,
        ...(req.body.op_id && req.body.settle_full === true ? { settle_full: true } : {}), // §15-3-G 오프라인 완납 마감 흔적
        receipt_number: receiptNumber,
        items_paid: items_paid ? items_paid.length || 0 : 0,
        new_total_paid: newPaid,
        order_total: total
      }
    });

    // Real-time emit
    const io = req.app.get('io');
    if (io && order.restaurant_id) {
      const plain = (await order.reload()).get({ plain: true });
      if (typeof plain.order_items === 'string') {
        try { plain.order_items = JSON.parse(plain.order_items); } catch { plain.order_items = []; }
      }
      io.of('/orders').to(`restaurant_${order.restaurant_id}`).emit('order-updated', plain);
    }

    // opId 멱등 기록(성공 시에만) — 재생 재전송 시 위 alreadyProcessed 가 no-op.
    if (req.body.op_id) await recordProcessed(req.body.op_id, { order_id: order.id, type: 'pay', restaurant_id: order.restaurant_id });

    res.status(201).json({
      success: true,
      data: {
        payment,
        order: {
          id: order.id,
          payment_status: updateData.payment_status,
          amount_paid: newPaid,
          remaining: Math.max(0, total - newPaid)
        }
      }
    });
  } catch (e) {
    console.error('✗ POST /:id/payments:', e);
    res.status(500).json({ success: false, message: e.message });
  }
});

module.exports = router;
