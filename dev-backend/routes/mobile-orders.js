// 모바일 주문/결제 라우트
// 마운트: /api/mobile

const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Order = require('../models/Order');
const Restaurant = require('../models/Restaurant');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { getTodayBounds, getOrderDatePrefix, getRestaurantTimezone } = require('../utils/dateTimeHelper');
const { generateOrderNumber } = require('./mobile-helpers');
const { checkPaymentMethodAllowed, checkOrderTypeEnabled } = require('../utils/paymentMethodGuard');
const { getOrderingState, isValidPickupTime } = require('../utils/businessHours');
const { logOrderActionSafe } = require('../services/orderAuditLog');
const { enrichItemsWithStation } = require('../utils/stationEnrichment');
const { round2, computeOrderTotals, mixedDineInSubtotal } = require('../utils/orderTotals');
const Coupon = require('../models/Coupon');
const Customer = require('../models/Customer');
const { authenticateCustomer, requireMemberCustomer } = require('../middleware/customerAuth');
const { priceGuestOrder } = require('../utils/guestOrderPricing');
const { isValidViewKey, viewKeyFor, normalizeOrderId } = require('../utils/orderViewKey');
const { verifyCustomerToken } = require('../utils/customerJwt');

// 점검 amxwpssvd69-11: 손님 주문은 «주문 열쇠»(만들 때 받은 view_key) 또는 그 주문의 회원 토큰으로만 연다.
//   번호만으로는 못 연다 — 없거나 틀리면 «없는 주문» 과 똑같이 404.
function orderViewKeyFrom(req) {
  const k = req.get('x-order-view-key') || req.query.k;
  return typeof k === 'string' ? k : '';
}
function customerIdFromBearer(req) {
  const h = req.headers['authorization'];
  const token = h && h.split(' ')[1];
  if (!token) return null;
  try { return verifyCustomerToken(token).customerId || null; } catch { return null; }
}
async function findOrderForGuest(req, rawId) {
  const id = normalizeOrderId(rawId);
  if (!id) return null;
  if (isValidViewKey(id, orderViewKeyFrom(req))) return Order.findByPk(id);
  const customerId = customerIdFromBearer(req);
  if (!customerId) return null;
  // 점검 amxwpssvd69-13: 토큰 길은 회원만 — 비회원 토큰은 전화번호만으로 받으므로 주문을 열지 못한다(주문 열쇠 길은 그대로)
  const who = await Customer.findByPk(customerId, { attributes: ['id', 'type'] });
  if (!who || who.type !== 'member') return null;
  const order = await Order.findByPk(id);
  return order && order.customer_id && Number(order.customer_id) === Number(customerId) ? order : null;
}

// coupon_code → 쿠폰 메타 (머지 시 % 쿠폰 정확 재계산)
async function resolveCouponMeta(restaurantId, couponCode) {
  if (!couponCode) return null;
  try {
    const c = await Coupon.findOne({ where: { restaurant_id: restaurantId, code: String(couponCode).toUpperCase() } });
    if (!c) return null;
    return { type: c.type, value: parseFloat(c.value), maxDiscount: c.max_discount != null ? parseFloat(c.max_discount) : null };
  } catch (e) { return null; }
}

router.post('/cart/validate', async (req, res) => {
  try {
    const { items } = req.body;
    
    const validation = {
      isValid: true,
      items: items.map(item => ({
        ...item,
        isAvailable: true,
        currentPrice: item.price,
        priceChanged: false
      })),
      total: items.reduce((sum, item) => sum + (item.price * item.quantity), 0)
    };
    
    res.json({ success: true, data: validation });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Helper: Find mergeable order for auto-merge (mobile)
// Only merges orders from the same day (based on createdAt) with payment_status = 'pending'.
//
// 2026-05-28: order_type intentionally NOT filtered here. If a guest is sitting
// at table T20 and orders again via mobile — whether they pick "dine-in" or
// "takeaway" on the picker — staff still expect the new items to land on the
// SAME open bill for that table. Splitting takeaway-with-table into its own
// order makes the shop print two unrelated tickets and bill twice, which is
// exactly what the user reported. Same-table + payment pending = same bill.
async function findMergeableOrderMobile(restaurantId, tableNumber, orderType, transaction = null, timezone = 'Asia/Kuala_Lumpur') {
  if (!restaurantId || !tableNumber) return null;

  // Get today's date range in restaurant's timezone
  const { startOfDay: todayStart, endOfDay: todayEnd } = getTodayBounds(timezone);

  const queryOptions = {
    where: {
      restaurant_id: restaurantId,
      table_number: tableNumber,
      // order_type filter removed — see note above. POS auto-merge in
      // orders-crud.js applies the same rule (table + pending = one bill).
      // 2026-06-26 (item 4): 'served' removed from the exclusion so a guest who
      // finished eating (served) but has not paid still merges a new mobile round
      // into the same bill; table_cleared guard keeps freed tables out. Kept in
      // sync with orders-crud.js findMergeableOrder.
      payment_status: 'pending',
      status: {
        [Op.notIn]: ['completed', 'cancelled']
      },
      table_cleared: { [Op.not]: true },
      // Only merge orders from today (same date condition)
      createdAt: {
        [Op.between]: [todayStart, todayEnd]
      },
      [Op.or]: [
        { is_deleted: false },
        { is_deleted: null }
      ]
    },
    order: [['createdAt', 'DESC']],
    limit: 1
  };

  if (transaction) {
    queryOptions.lock = transaction.LOCK.UPDATE;
    queryOptions.transaction = transaction;
  }

  const existingOrders = await Order.findAll(queryOptions);
  if (existingOrders.length > 0) return existingOrders[0];

  // 2026-06-01: exact table_number found nothing — retry with normalized label
  // ("1"↔"T001"↔"Table 1") so a label-format mismatch doesn't split one table
  // into two bills. Mirrors orders-crud.js findMergeableOrder fallback.
  // SAFETY: merge only when EXACTLY ONE candidate normalizes to the same label;
  // ambiguous (multi-zone collision) → no merge (combining two tables is worse).
  const fbOptions = { ...queryOptions, where: { ...queryOptions.where }, limit: 10 };
  delete fbOptions.where.table_number;
  const candidates = await Order.findAll(fbOptions);
  const target = normalizeTableLabelMobile(tableNumber);
  if (target === '') return null;
  const matches = candidates.filter(o => normalizeTableLabelMobile(o.table_number) === target);
  return matches.length === 1 ? matches[0] : null;
}

// Keep in sync with orders-crud.js normalizeTableLabel.
function normalizeTableLabelMobile(s) {
  if (s == null) return '';
  return String(s).trim().toLowerCase()
    .replace(/^table\s*/, '')
    .replace(/^t(?=\d)/, '')
    .replace(/[\s\-_]/g, '')
    .replace(/^0+(?=\d)/, '');
}

router.post('/order', async (req, res) => {
  try {
    let { items } = req.body;
    const { paymentMethod, customerInfo, orderType, tableNumber, floorPlanTableId, storeId, scheduledPickupTime, skipAutoMerge, notes } = req.body;
    // 2026-06-26 (#11 리마크): 주문 전체 메모. 모든 주문유형(dine-in/takeaway/pickup/delivery) 허용.
    const orderNotes = (notes != null && String(notes).trim()) ? String(notes).trim().slice(0, 500) : null;

    // Debug logging
    console.log('📝 Mobile order received:');
    console.log('  - storeId (raw):', storeId, typeof storeId);
    console.log('  - items:', items);
    console.log('  - orderType:', orderType);
    console.log('  - paymentMethod:', paymentMethod);
    console.log('  - customerInfo:', customerInfo);
    console.log('  - tableNumber:', tableNumber);

    // 합계는 아래에서 서버가 메뉴 가격으로 다시 계산한다(2026-10-09 S1·S7 — 화면 가격 합산 금지).
    let total = 0;

    // storeId must be explicit and valid — no silent fallback to id=1 (anonymous endpoint defence).
    if (!storeId) {
      return res.status(400).json({ success: false, error: { message: 'storeId is required', code: 'VALIDATION_ERROR' } });
    }
    const restaurantId = parseInt(storeId, 10);
    if (!Number.isFinite(restaurantId) || restaurantId <= 0) {
      return res.status(400).json({ success: false, error: { message: 'storeId must be a positive integer', code: 'VALIDATION_ERROR' } });
    }
    console.log('  - restaurantId (parsed):', restaurantId);

    // Keep tableNumber regardless of orderType — takeaway with a tableNumber
    // is intentionally treated as "an extra order on that table" by the shop
    // (Floor Plan / LiveOrders show it as an additional tab on the same table).
    const actualTableNumber = tableNumber || customerInfo?.tableNumber || null;
    // Frontend uses dash form ('dine-in'); DB ENUM uses underscore ('dine_in'). Normalize at the API boundary.
    const rawOrderType = orderType || 'dine_in';
    const actualOrderType = rawOrderType === 'dine-in' ? 'dine_in' : rawOrderType;

    // Get restaurant timezone + payment settings for date calculations & validation
    // 2026-05-28 hotfix: `is_active` 컬럼이 restaurants 테이블에 없는데 attributes
    // 에 포함시켜 SELECT 시도 → SQL error → 모든 모바일 주문 500 fail (매장에
    // 주문 도착도 / 자동 인쇄도 안 됨). 컬럼 제거. 매장 차단은 다른 layer
    // (subscription suspended 등) 에서 이미 처리.
    const restaurant = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'operation_settings', 'payment_settings', 'floor_plan', 'table_settings', 'cash_rounding', 'rounding_apply_to'] });
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // 2026-10-09 사전점검 S1·S7: 단가·합계는 서버가 메뉴에서 다시 찾는다(utils/guestOrderPricing — orders-crud 손님 주문과 같은 해석기).
    //   이 길은 쿠폰·포인트·배달구역 칸이 없다 → 소계·포장비·세금·서비스차지·반올림만. 못 찾으면 400.
    {
      const priced = await priceGuestOrder({ restaurant, body: { order_items: items, order_type: rawOrderType } });
      if (!priced.ok) {
        return res.status(400).json({ success: false, code: priced.code, message: priced.message });
      }
      items = priced.fields.order_items;
      total = priced.fields.total_amount;
    }
    const tz = getRestaurantTimezone(restaurant);

    // Defence A: order_type must be enabled on restaurant's operation_settings.
    // Catches stale-QR-on-phone scenario where operator disabled an order type after the customer saved the QR.
    const otGuard = checkOrderTypeEnabled({
      operationSettings: restaurant?.operation_settings,
      orderType: actualOrderType
    });
    if (!otGuard.ok) {
      return res.status(400).json({ success: false, error: { message: otGuard.message, code: otGuard.code } });
    }

    // Defence D: business-hours + last-order gate (utils/businessHours, single source).
    // Immediate orders (dine-in / takeaway / ASAP-pickup with no scheduled time) are blocked
    // after last order or outside opening hours. Pickup/delivery PRE-orders that carry a
    // scheduled time are NOT blocked by "now" — instead the scheduled instant must fall inside
    // a valid open..lastOrder window. POS/internal paths (orders-crud) stay untouched: staff
    // can always order. enabled:false / absent → no gate (full backward compat).
    {
      const nowGate = new Date();
      const state = getOrderingState(restaurant.operation_settings, nowGate);
      if (state.enabled) {
        const isScheduledType = (actualOrderType === 'pickup' || actualOrderType === 'delivery');
        const scheduledAt = scheduledPickupTime ? new Date(scheduledPickupTime) : null;
        if (isScheduledType && scheduledAt) {
          if (!isValidPickupTime(restaurant.operation_settings, nowGate, scheduledAt)) {
            return res.status(400).json({ success: false, error: { message: 'The selected pickup time is outside operating hours. Please choose another time.', code: 'INVALID_PICKUP_TIME' } });
          }
        } else if (!state.canOrder) {
          return res.status(400).json({ success: false, error: { message: 'Mobile ordering is currently closed. Please order at the counter or check back later.', code: 'ORDERING_CLOSED', status: state.status } });
        }
      }
    }

    // Defence C: dine-in table requirement (table_settings.tableNumberRequired).
    // Mobile dine-in must carry a table number; takeaway/pickup/delivery exempt.
    // Catches the generic/representative-QR path where no ?table= was scanned.
    {
      const ts = restaurant.table_settings || {};
      const requireTable = ts.enableTableNumbers !== false && !!ts.tableNumberRequired;
      if (requireTable && actualOrderType === 'dine_in' && !actualTableNumber) {
        return res.status(400).json({ success: false, error: { message: 'Table number is required for dine-in orders', code: 'TABLE_REQUIRED' } });
      }
    }

    // Defence B: payment_method must match the method's allowed_order_types for the chosen order_type.
    // The mobile frontend already filters disallowed methods, but a crafted request must not bypass.
    const guard = checkPaymentMethodAllowed({
      paymentSettings: restaurant?.payment_settings,
      paymentMethod,
      orderType: actualOrderType
    });
    if (!guard.ok) {
      return res.status(400).json({ success: false, error: { message: guard.message, code: guard.code } });
    }

    // Auto-merge: Check if there's an existing order to merge into
    if (!skipAutoMerge && actualTableNumber) {
      const mergeableOrder = await findMergeableOrderMobile(restaurantId, actualTableNumber, actualOrderType, null, tz);

      if (mergeableOrder) {
        console.log(`🔀 [MOBILE AUTO-MERGE] Found mergeable order ${mergeableOrder.id} for table ${actualTableNumber}`);

        const now = new Date().toISOString();

        // Get current items
        let currentItems = mergeableOrder.order_items || [];
        if (typeof currentItems === 'string') {
          currentItems = JSON.parse(currentItems);
        }

        // Ensure existing items have order_group preserved
        currentItems = currentItems.map(item => ({
          ...item,
          order_group: item.order_group !== undefined ? item.order_group : 0
        }));

        // Calculate next order_group number
        const existingGroups = currentItems.map(item => item.order_group || 0);
        const maxGroup = existingGroups.length > 0 ? Math.max(...existingGroups) : 0;
        const nextGroup = maxGroup + 1;

        // 2026-05-28: Enrich new items with kitchen_station_id through the
        // shared helper so mobile additional orders route to the correct
        // station printer (Croffle→BARPR / Korean Chicken→KQ2 etc.). Before
        // this, mobile auto-merge new items had no station tag and the
        // frontend bucketed them as "unmapped" → all piled on the first
        // station. The Fire 매장 1일차 영업 critical 보고.
        const baseNewItems = items.map(item => ({
          name: item.name,
          menu_item_id: item.menu_item_id || item.id || null,
          quantity: item.quantity,
          price: item.price,
          options: item.options || [],
          // 세트 v2 — 자동머지 경로도 구성품 보존 (신규 경로와 동일)
          ...(item.is_set || item.is_set_menu ? { is_set: true } : {}),
          ...(Array.isArray(item.set_components) && item.set_components.length ? { set_components: item.set_components } : {})
        }));
        const enrichedNewItems = await enrichItemsWithStation(restaurantId, baseNewItems);

        // Add new items with added_at timestamp and order_group
        // #3 합본 빌: 모바일 takeaway+테이블이 dine-in 에 머지될 때도 품목을 incoming 타입으로 태깅
        // → 서비스차지가 dine-in 품목에만(혼합차지). (orders-crud auto-merge 와 동일 처리)
        const newItemsWithTimestamp = enrichedNewItems.map(item => ({
          ...item,
          status: 'pending',
          added_at: now,
          order_group: nextGroup,
          ...(actualOrderType ? { item_order_type: item.item_order_type || actualOrderType } : {})
        }));

        const mergedItems = [...currentItems, ...newItemsWithTimestamp];

        // 2026-05-29: 정식 공식(computeOrderTotals)으로 전체 재계산. 이전에는
        // total_amount 를 단순 아이템 합계로 덮어써서 세금·서비스차지·할인이
        // 모두 사라졌다 (매장 보고: 머지 후 "텍스가 계산 안 되고 추가가 안 됨").
        // 세금·서비스차지는 할인후금액 기준, % 할인정책·쿠폰은 새 소계 재계산.
        const oldSubtotal = currentItems.reduce((sum, item) => {
          const itemPrice = parseFloat(item.price) || 0;
          const itemQty = parseInt(item.quantity) || 1;
          return sum + (itemPrice * itemQty);
        }, 0);
        const itemsSubtotal = mergedItems.reduce((sum, item) => {
          const itemPrice = parseFloat(item.price) || 0;
          const itemQty = parseInt(item.quantity) || 1;
          return sum + (itemPrice * itemQty);
        }, 0);

        const couponMeta = await resolveCouponMeta(restaurantId, mergeableOrder.coupon_code);
        const totals = computeOrderTotals({
          newSubtotal: itemsSubtotal,
          oldSubtotal,
          takeawayCharge: mergeableOrder.takeaway_charge,
          deliveryFee: mergeableOrder.delivery_fee,
          discount: mergeableOrder.discount,
          oldDiscountPolicyAmount: mergeableOrder.discount_policy_amount,
          oldCouponDiscount: mergeableOrder.coupon_discount,
          coupon: couponMeta,
          pointDiscount: mergeableOrder.point_discount,
          oldTax: mergeableOrder.tax,
          taxRate: mergeableOrder.tax_rate,
          oldServiceCharge: mergeableOrder.service_charge,
          serviceChargeRate: mergeableOrder.service_charge_rate,
          // #3 혼합차지: 혼합(테이크웨이+다인인)이면 서비스차지를 dine-in 품목에만(순수면 null=기존)
          dineInSubtotal: mixedDineInSubtotal(mergedItems, mergeableOrder.order_type)
        });
        const newTotal = totals.total;

        // Update order — preserve 'outstanding' so a shop with
        // requirePaymentBeforeKitchen=true doesn't auto-send to the kitchen
        // when the customer adds more items but hasn't paid yet.
        const preserveOutstanding = mergeableOrder.status === 'outstanding';
        // #11 리마크: 새 라운드에 메모가 있으면 기존 메모에 덧붙임(덮어쓰지 않음).
        const mergedNotes = orderNotes
          ? (mergeableOrder.notes ? `${mergeableOrder.notes}\n${orderNotes}` : orderNotes).slice(0, 500)
          : mergeableOrder.notes;
        await mergeableOrder.update({
          order_items: mergedItems,
          subtotal: itemsSubtotal,
          tax: totals.tax,
          service_charge: totals.serviceCharge,
          discount_policy_amount: totals.discountPolicyAmount,
          coupon_discount: totals.couponDiscount,
          total_amount: newTotal,
          notes: mergedNotes,
          status: preserveOutstanding ? 'outstanding' : 'pending',
          // 2026-05-28: 같은 테이블 모바일 추가 = kitchen ticket 만 (주방 추가
          // 주문 받아야 함). bill 은 절대 안 나옴 — 결제 버튼 시점에만.
          needs_print: true,
          // 2026-07-24 신선도 스탬프: 모바일 자동머지 라운드 = 인쇄 필요가 "지금" 발생.
          // 없으면 24h 넘게 열린 테이블의 모바일 추가주문 티켓이 창에서 무음 탈락한다.
          print_needed_at: new Date()
        });
        await mergeableOrder.reload();

        console.log(`✓ [MOBILE AUTO-MERGE] Merged ${newItemsWithTimestamp.length} items into order ${mergeableOrder.id} (group: ${nextGroup})`);

        // Emit socket events for real-time update
        const io = req.app.get('io');
        if (io) {
          const room = `restaurant_${restaurantId}`;
          // Regular order update
          io.of('/orders').to(room).emit('order-updated', mergeableOrder);
          // Special event for new items added (for notification sound)
          io.of('/orders').to(room).emit('order-items-added', {
            orderId: mergeableOrder.id,
            orderNumber: mergeableOrder.order_number,
            tableNumber: mergeableOrder.table_number,
            orderGroup: nextGroup,
            addedItems: newItemsWithTimestamp,
            itemCount: newItemsWithTimestamp.length
          });
        }

        const orderResponse = {
          id: mergeableOrder.id,
          orderNumber: mergeableOrder.order_number,
          pickupNumber: mergeableOrder.order_number ? mergeableOrder.order_number.split('-')[1] : '000',
          items: mergedItems,
          total: newTotal,
          status: mergeableOrder.status,
          createdAt: mergeableOrder.createdAt,
          estimatedPickupTime: new Date(Date.now() + 20 * 60000),
          scheduledPickupTime: mergeableOrder.scheduled_pickup_time || null,
          paymentStatus: mergeableOrder.payment_status,
          orderType: mergeableOrder.order_type,
          orderSource: 'mobile',
          tableNumber: actualTableNumber,
          merged: true,
          addedItems: newItemsWithTimestamp
        };

        return res.json({ success: true, data: { ...orderResponse, view_key: viewKeyFor(orderResponse.id) } });
      }
    }

    // Create order with transaction and retry logic
    let order;
    let orderNumber;
    let pickupNumber;
    const maxRetries = 5;
    let retryCount = 0;

    while (retryCount < maxRetries) {
      try {
        order = await sequelize.transaction(async (t) => {
          // Generate order number within transaction (with row lock)
          const generated = await generateOrderNumber(restaurantId, t, tz);
          orderNumber = generated.orderNumber;
          pickupNumber = generated.pickupNumber;

          console.log('  - Generated orderNumber:', orderNumber);
          console.log('  - Generated pickupNumber:', pickupNumber);

          // Decide order status based on restaurant's "Require payment before kitchen" setting.
          // - OFF (default): payment-pending orders go straight to kitchen ('pending') — current behavior preserved.
          // - ON: payment-pending orders hold at 'awaiting_payment' — staff confirms before KDS sees it.
          // 결제 즉시 완료(prepaid) 흐름은 토글 무관 'pending' (키친 진입). undefined setting → false (현재 동작 유지).
          const reqPayBeforeKitchen = !!(restaurant.operation_settings &&
            restaurant.operation_settings.mobileOrderProcessing &&
            restaurant.operation_settings.mobileOrderProcessing.requirePaymentBeforeKitchen);
          // POST /order 진입 시점은 결제 전 — payment_status 항상 pending. 결제 완료 시 별도 라우트가 status 'pending' 로 update.
          // 'outstanding' = LiveOrders / Floor Plan 공통 상태 (Proceed Without
          // Payment 버튼 활성). 이전엔 'awaiting_payment' 였는데 두 UI 가
          // outstanding 만 처리해서 모바일 주문이 *버튼 없이 표시*되거나 아예
          // 안 보였음 (라벨만 매핑돼 있었음). pending 분기는 그대로 유지.
          const initialStatus = reqPayBeforeKitchen ? 'outstanding' : 'pending';

          // Create order in database
          console.log('  - Creating order with data: status=' + initialStatus + ' (reqPay=' + reqPayBeforeKitchen + ')');
          // Resolve floor_plan_table_id from the table label so dine-in mobile
          // orders show up on the Floor Plan canvas. Mobile frontend doesn't
          // know the canvas ID — match by label (preferred) or tableNumber.
          let resolvedFloorPlanTableId = floorPlanTableId || null;
          if (!resolvedFloorPlanTableId && actualTableNumber && actualOrderType === 'dine_in') {
            const fp = restaurant.floor_plan || {};
            const fpTables = Array.isArray(fp.tables) ? fp.tables : [];
            // 시설물(주방·카운터·입구)은 주문 자리가 아니므로 매칭에서 뺀다
            const matched = fpTables.filter(t => t && (!t.tableType || t.tableType === 'table')).find(t =>
              (t && t.label != null && String(t.label) === String(actualTableNumber)) ||
              (t && t.tableNumber != null && String(t.tableNumber) === String(actualTableNumber))
            );
            if (matched && matched.id) resolvedFloorPlanTableId = String(matched.id);
          }

          // Enrich each item with kitchen_station_id via the central helper
          // (utils/stationEnrichment.js) so every order-write path resolves
          // station the same way. Without this, KDS station-routing falls back
          // to "unmapped" → all items pile onto the first station's printer.
          const enrichedItems = await enrichItemsWithStation(restaurantId, items.map(item => ({
            name: item.name,
            menu_item_id: item.menu_item_id || item.id || null,
            quantity: item.quantity,
            price: item.price,
            options: item.options || [],
            // 세트 v2 — 구성품 분해 보존 (빌/주문상세/리포트 표시·집계용). 미설정이면 미포함.
            ...(item.is_set || item.is_set_menu ? { is_set: true } : {}),
            ...(Array.isArray(item.set_components) && item.set_components.length ? { set_components: item.set_components } : {})
          })));

          const orderData = {
            restaurant_id: restaurantId,
            table_number: actualTableNumber,
            floor_plan_table_id: resolvedFloorPlanTableId,
            customer_name: customerInfo?.name || 'Mobile Guest',
            customer_phone: customerInfo?.phone || null,
            total_amount: total,
            status: initialStatus,
            needs_print: true,  // 2026-05-28: backend trigger for auto-print polling
            print_needed_at: new Date(),  // 2026-07-24: 신선도 스탬프(모바일 주문 생성 = 인쇄 필요 발생)
            order_type: actualOrderType,
            payment_method: paymentMethod || 'counter',
            payment_status: 'pending',
            order_number: orderNumber,
            scheduled_pickup_time: scheduledPickupTime ? new Date(scheduledPickupTime) : null,
            notes: orderNotes,
            order_items: enrichedItems
          };
          console.log('    restaurant_id:', orderData.restaurant_id);
          console.log('    order_number:', orderData.order_number);
          console.log('    customer_name:', orderData.customer_name);
          console.log('    total_amount:', orderData.total_amount);
          console.log('    order_items:', JSON.stringify(orderData.order_items, null, 2));

          return await Order.create(orderData, { transaction: t });
        });

        console.log('✓ Order created successfully:', order.id);
        break; // Success - exit retry loop

      } catch (error) {
        // Check if it's a duplicate key error
        if (error.name === 'SequelizeUniqueConstraintError' ||
            (error.parent && error.parent.code === 'ER_DUP_ENTRY')) {
          retryCount++;
          if (retryCount >= maxRetries) {
            throw new Error(`Failed to generate unique order number after ${maxRetries} attempts`);
          }
          console.log(`⚠️ Duplicate order number detected, retrying (${retryCount}/${maxRetries})...`);
          // Wait a bit before retrying (exponential backoff)
          await new Promise(resolve => setTimeout(resolve, 50 * retryCount));
          continue;
        }
        // Other errors - rethrow immediately
        throw error;
      }
    }

    const orderResponse = {
      id: order.id,
      orderNumber: orderNumber,
      pickupNumber: pickupNumber,
      items: items,
      total: total,
      status: 'pending',
      createdAt: order.createdAt,
      estimatedPickupTime: new Date(Date.now() + 20 * 60000),
      scheduledPickupTime: scheduledPickupTime || null,
      paymentStatus: 'pending',
      orderType: actualOrderType,
      orderSource: 'mobile',
      tableNumber: actualTableNumber || undefined
    };

    // Emit Socket.IO event for live orders
    // 2026-05-28 매장 critical: payload 에 print 에 필요한 모든 데이터 포함.
    // frontend MainLayout 이 추가 fetch 없이 즉시 인쇄 가능 (fetch race/실패
    // 위험 제거). order.toJSON() 의 핵심 필드 + enriched order_items
    // (kitchen_station_id 채워진) 동시 전달.
    const io = req.app.get('io');
    if (io) {
      const orderPlain = (typeof order.toJSON === 'function') ? order.toJSON() : order;
      const enrichedItems = Array.isArray(orderPlain.order_items)
        ? orderPlain.order_items
        : (typeof orderPlain.order_items === 'string'
            ? (() => { try { return JSON.parse(orderPlain.order_items); } catch { return []; } })()
            : []);
      io.of('/orders').to(`restaurant_${restaurantId}`).emit('order-created', {
        id: order.id,
        restaurant_id: restaurantId,
        order_number: orderNumber,
        customer_name: customerInfo?.name || 'Mobile Guest',
        customer_phone: customerInfo?.phone || null,
        table_number: actualTableNumber,
        total_amount: total,
        subtotal: orderPlain.subtotal || 0,
        tax: orderPlain.tax || 0,
        service_charge: orderPlain.service_charge || 0,
        service_charge_rate: orderPlain.service_charge_rate || 0,
        takeaway_charge: orderPlain.takeaway_charge || 0,
        discount: orderPlain.discount || 0,
        status: 'pending',
        order_type: actualOrderType,
        payment_method: paymentMethod || 'counter',
        payment_status: 'pending',
        order_date: new Date().toISOString(),
        scheduled_pickup_time: scheduledPickupTime || null,
        source: 'mobile',
        notes: orderPlain.notes || null,
        order_items: enrichedItems,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt
      });
    }

    // ── Audit log — order created via mobile ────────────────
    logOrderActionSafe({
      orderId: order.id, restaurantId: order.restaurant_id,
      actionType: 'created',
      toStatus: order.status,
      performedByUserId: null,
      performedByName: customerInfo?.name || 'Mobile Customer',
      performedByRole: 'customer',
      source: 'mobile',
      metadata: {
        order_number: orderNumber,
        total_amount: total,
        item_count: Array.isArray(items) ? items.length : 0,
        order_type: actualOrderType,
        payment_method: paymentMethod || 'counter',
        table_number: actualTableNumber || null
      }
    });

    res.json({ success: true, data: { ...orderResponse, view_key: viewKeyFor(orderResponse.id) } });
    console.log('📤 Order response sent to client');
  } catch (error) {
    console.error('✗ Order creation error:', error);
    console.error('   Error stack:', error.stack);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get all orders (for live order display)

// 2026-10-09 사전점검 S6: 로그인 없이 아무 매장 주문 전체(품목·금액·테이블)를 limit 상한 없이 내주던 길.
//   화면에서 쓰는 곳 0 — 손님 토큰이 있을 때 그 손님 자기 주문만, 최대 100건.
router.get('/orders', authenticateCustomer, requireMemberCustomer, async (req, res) => {
  try {
    const { status, restaurant_id, restaurantId } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const targetRestaurantId = restaurant_id || restaurantId;

    if (!targetRestaurantId) {
      return res.status(400).json({
        success: false,
        message: 'restaurant_id query parameter is required'
      });
    }

    let whereCondition = { restaurant_id: parseInt(targetRestaurantId), customer_id: req.customer.id };
    if (status) {
      if (status.includes(',')) {
        whereCondition.status = { [Op.in]: status.split(',') };
      } else {
        whereCondition.status = status;
      }
    }

    const orders = await Order.findAll({
      where: whereCondition,
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit)
    });
    
    const formattedOrders = orders.map(order => {
      // Parse order_items - it's stored as an array of items
      let items = [];
      if (order.order_items) {
        items = typeof order.order_items === 'string' ?
          JSON.parse(order.order_items) : order.order_items;

        // If it's not an array, try to extract items property
        if (!Array.isArray(items)) {
          items = items.items || [];
        }
      }

      return {
        id: 'ORD' + order.id,
        orderNumber: order.order_number || 'ORD' + order.id,
        pickupNumber: order.order_number ? order.order_number.split('-')[1] : '000',
        status: order.status,
        items: items,
        total: parseFloat(order.total_amount),
        createdAt: order.createdAt,
        estimatedPickupTime: new Date(order.createdAt.getTime() + 20 * 60000),
        paymentStatus: order.payment_status || 'pending',
        orderType: order.order_type || 'dine-in',
        orderSource: 'mobile',
        tableNumber: order.table_number > 0 ? `T${String(order.table_number).padStart(3, '0')}` : undefined
      };
    });
    
    res.json({ success: true, data: formattedOrders });
  } catch (error) {
    console.error('Orders fetch error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/order/:orderId', async (req, res) => {
  try {
    const order = await findOrderForGuest(req, req.params.orderId);

    if (!order) {
      return res.status(404).json({ success: false, error: { message: 'Order not found', code: 'NOT_FOUND' } });
    }

    // Parse order_items - it's stored as an array of items
    let items = [];
    if (order.order_items) {
      items = typeof order.order_items === 'string' ?
        JSON.parse(order.order_items) : order.order_items;

      // If it's not an array, try to extract items property
      if (!Array.isArray(items)) {
        items = items.items || [];
      }
    }

    // Fetch restaurant info for receipt
    const restaurant = await Restaurant.findByPk(order.restaurant_id, {
      attributes: ['id', 'name', 'branch_name', 'address', 'city', 'state', 'postal_code', 'phone', 'business_registration', 'tax_id', 'logo_url', 'printer_settings']
    });

    const receiptSettings = restaurant?.printer_settings?.receiptSettings || {};

    const orderData = {
      id: 'ORD' + order.id,
      orderNumber: order.order_number || 'ORD' + order.id,
      pickupNumber: order.order_number ? order.order_number.split('-')[1] : '000',
      status: order.status,
      items: items,
      total: parseFloat(order.total_amount),
      total_amount: parseFloat(order.total_amount),
      subtotal: parseFloat(order.subtotal || 0),
      tax: parseFloat(order.tax || 0),
      taxRate: parseFloat(order.tax_rate || 0),
      discount: parseFloat(order.discount || 0),
      couponCode: order.coupon_code || null,
      couponDiscount: parseFloat(order.coupon_discount || 0),
      serviceCharge: parseFloat(order.service_charge || 0),
      serviceChargeRate: parseFloat(order.service_charge_rate || 0),
      takeawayCharge: parseFloat(order.takeaway_charge || 0),
      roundingAdjustment: parseFloat(order.rounding_adjustment || 0),
      pointsUsed: order.points_used || null,
      pointDiscount: parseFloat(order.point_discount || 0),
      createdAt: order.createdAt,
      estimatedPickupTime: new Date(order.createdAt.getTime() + 20 * 60000),
      paymentStatus: order.payment_status || 'pending',
      payment_status: order.payment_status || 'pending',
      paymentMethod: order.payment_method || 'counter',
      payment_method: order.payment_method || 'counter',
      currency: order.currency || 'MYR',
      orderType: order.order_type || 'dine-in',
      orderSource: 'mobile',
      table_number: order.table_number || null,
      tableNumber: order.table_number ? order.table_number : null,
      // 2026-10-09 사전점검 S6: 주문 번호만 알면 누구나 여는 영수증이라 이체 증빙 사진은 빼고
      //   추적 화면이 쓰는 참조번호·파일 이름만 준다(OrderTrackingPage).
      payment_proof: (() => {
        let pp = order.payment_proof;
        if (typeof pp === 'string') { try { pp = JSON.parse(pp); } catch { pp = null; } }
        if (pp && Object.prototype.hasOwnProperty.call(pp, 'current')) pp = pp.current;
        if (!pp || typeof pp !== 'object') return null;
        return { reference: pp.reference || null, file_name: pp.file_name || pp.fileName || null };
      })(),
      restaurant: restaurant ? {
        name: restaurant.name,
        branchName: restaurant.branch_name || null,
        address: restaurant.address || null,
        city: restaurant.city || null,
        state: restaurant.state || null,
        postalCode: restaurant.postal_code || null,
        phone: restaurant.phone || null,
        businessRegistration: restaurant.business_registration || null,
        taxId: restaurant.tax_id || null,
        logoUrl: restaurant.logo_url || null,
        receiptLogo: receiptSettings.receiptLogo || null,
        footerMessage: receiptSettings.footerMessage || null
      } : null
    };

    res.json({ success: true, data: orderData });
  } catch (error) {
    console.error('Order fetch error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Retry payment proof (모바일 전용 - 인증 불필요)

router.patch('/order/:orderId/retry-payment', async (req, res) => {
  try {
    const { payment_proof } = req.body;

    if (!payment_proof) {
      return res.status(400).json({ success: false, error: { message: 'Payment proof is required', code: 'VALIDATION_ERROR' } });
    }

    const order = await findOrderForGuest(req, req.params.orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: { message: 'Order not found', code: 'NOT_FOUND' } });
    }

    // rejected 상태에서만 retry 허용
    if (order.payment_status !== 'rejected') {
      return res.status(400).json({ success: false, error: { message: 'Order is not in rejected state', code: 'VALIDATION_ERROR' } });
    }

    // 기존 proof history 보존 + 새 proof를 current에 저장
    let existingProof = order.payment_proof
      ? (typeof order.payment_proof === 'string' ? JSON.parse(order.payment_proof) : order.payment_proof)
      : null;

    if (existingProof && !existingProof.hasOwnProperty('current')) {
      existingProof = { current: existingProof, history: [] };
    }

    const newProof = {
      current: payment_proof,
      history: existingProof ? (existingProof.history || []) : []
    };

    await order.update({
      payment_status: 'payment_verification_pending',
      payment_proof: newProof
    });

    // Socket event for real-time update
    const io = req.app.get('io');
    if (io && order.restaurant_id) {
      const plainOrder = order.get({ plain: true });
      if (typeof plainOrder.order_items === 'string') {
        try { plainOrder.order_items = JSON.parse(plainOrder.order_items); } catch(e) {}
      }
      io.of('/orders').to(`restaurant_${order.restaurant_id}`).emit('order-updated', plainOrder);
    }

    res.json({ success: true, data: { id: order.id, payment_status: 'payment_verification_pending' } });
  } catch (error) {
    console.error('Retry payment error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2026-10-09 사전점검 S5: 주인 확인 없이 주문 번호만으로 대기 주문을 취소하던 길(번호는 순번).
//   화면에서 쓰는 곳 0 — 손님 토큰이 있고 그 손님 주문일 때만.
router.post('/order/:orderId/cancel', authenticateCustomer, requireMemberCustomer, async (req, res) => {
  try {
    const { orderId } = req.params;
    
    const numericId = orderId.startsWith('ORD') ? orderId.substring(3) : orderId;
    
    const order = await Order.findByPk(numericId);
    
    if (!order || Number(order.customer_id) !== Number(req.customer.id)) {
      return res.status(404).json({ success: false, error: { message: 'Order not found', code: 'NOT_FOUND' } });
    }
    
    if (order.status !== 'pending') {
      return res.status(400).json({ 
        success: false, 
        error: 'Order cannot be cancelled',
        message: `Order is already ${order.status}`
      });
    }
    
    const _prevStatusMC = order.status;
    await order.update({ status: 'cancelled' });

    // ── Audit log — cancelled by customer (mobile) ────────────────
    logOrderActionSafe({
      orderId: order.id, restaurantId: order.restaurant_id,
      actionType: 'cancelled',
      fromStatus: _prevStatusMC, toStatus: 'cancelled',
      performedByUserId: null,
      performedByName: order.customer_name || 'Mobile Customer',
      performedByRole: 'customer',
      source: 'mobile',
      reason: (req.body && req.body.reason && String(req.body.reason).trim()) || 'Cancelled by customer (mobile)',
      metadata: { order_number: order.order_number, previous_status: _prevStatusMC }
    });

    const orderItems = typeof order.order_items === 'string' ?
      JSON.parse(order.order_items) : order.order_items || {};
    const refundStatus = orderItems.paymentStatus === 'completed' ? 'processing' : 'not_required';
    
    res.json({ 
      success: true, 
      message: 'Order cancelled successfully',
      refundStatus: refundStatus
    });
  } catch (error) {
    console.error('Order cancellation error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});


router.post('/payment/intent', async (req, res) => {
  try {
    const { amount, currency = 'MYR' } = req.body;
    
    const paymentIntent = {
      id: 'pi_' + Date.now(),
      clientSecret: 'pi_secret_' + Date.now(),
      amount: amount,
      currency: currency,
      status: 'requires_payment_method'
    };
    
    res.json({ success: true, data: paymentIntent });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/payment/confirm', async (req, res) => {
  try {
    const { orderId } = req.body;
    
    res.json({ 
      success: true, 
      message: 'Payment confirmed',
      orderId: orderId
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
