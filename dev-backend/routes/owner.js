const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const { authenticateToken, requireRole } = require('../middleware/auth');
const Restaurant = require('../models/Restaurant');
const RestaurantManager = require('../models/RestaurantManager');
const User = require('../models/User');
const Order = require('../models/Order');
const Invoice = require('../models/Invoice');
const InvoiceItem = require('../models/InvoiceItem');
const { getIssuerCompanyInfo, getPayerCompanyInfo } = require('./invoices');
const { newRestaurantPaymentSettings } = require('../utils/newRestaurantPaymentSettings');
const { getTodayBounds, getStartOfMonth, getEndOfMonth, getSiteTimezone } = require('../utils/dateTimeHelper');
const { revenueOrderWhere } = require('../utils/revenueOrders');
const { revenuePart } = require('../utils/staffMealAllowance'); // 매출에서 스탭밀 몫 빼기 — 한 곳 (2026-12-15)

// All routes require authentication
router.use(authenticateToken);

// ============================================
// Owner: 소유 레스토랑 목록
// ============================================
router.get('/restaurants', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    // restaurant_managers에서 ownership 관계인 레스토랑 조회
    const ownerships = await RestaurantManager.findAll({
      where: {
        manager_id: req.user.id,
        relationship_type: 'ownership'
      },
      attributes: ['restaurant_id']
    });

    const restaurantIds = ownerships.map(o => o.restaurant_id);

    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const restaurants = await Restaurant.findAll({
      where: { id: { [Op.in]: restaurantIds } },
      include: [
        {
          model: User,
          as: 'admin',
          attributes: ['id', 'full_name', 'username', 'email', 'phone', 'role']
        }
      ],
      order: [['name', 'ASC']]
    });

    res.json({ success: true, data: restaurants });
  } catch (error) {
    console.error('[OWNER] Get restaurants error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get restaurants' });
  }
});

// ============================================
// Owner: 통합 대시보드 (모든 소유 레스토랑 요약)
// ============================================
router.get('/dashboard', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const ownerships = await RestaurantManager.findAll({
      where: {
        manager_id: req.user.id,
        relationship_type: 'ownership'
      },
      attributes: ['restaurant_id']
    });

    const restaurantIds = ownerships.map(o => o.restaurant_id);

    if (restaurantIds.length === 0) {
      return res.json({
        success: true,
        data: {
          totalRestaurants: 0,
          todayRevenue: 0,
          monthRevenue: 0,
          totalOrders: 0,
          pendingInvoices: 0,
          restaurants: []
        }
      });
    }

    // 오늘 날짜 범위 (사이트 타임존 기준)
    const tz = await getSiteTimezone();
    const { startOfDay: today, endOfDay: todayEnd } = getTodayBounds(tz);
    const tomorrow = todayEnd; // used as upper bound

    // 이번 달 범위
    const monthStart = getStartOfMonth(tz);
    const monthEnd = getEndOfMonth(tz);

    // 레스토랑 기본 정보
    const restaurants = await Restaurant.findAll({
      where: { id: { [Op.in]: restaurantIds } },
      include: [{
        model: User,
        as: 'admin',
        attributes: ['id', 'full_name', 'email']
      }],
      attributes: ['id', 'name', 'status', 'plan_type', 'currency', 'admin_name']
    });

    // 오늘 매출 (레스토랑별)
    const todayOrders = await Order.findAll({
      where: {
        restaurant_id: { [Op.in]: restaurantIds },
        createdAt: { [Op.gte]: today, [Op.lte]: tomorrow },
        ...revenueOrderWhere() // 매출 = 완료·서빙 주문 (2026-12-30 — 전엔 진행 중·삭제 주문도 셌다)
      },
      attributes: ['restaurant_id', 'total_amount', 'staff_meal_amount', 'payment_method']
    });

    // 이번 달 매출 (레스토랑별)
    const monthOrders = await Order.findAll({
      where: {
        restaurant_id: { [Op.in]: restaurantIds },
        createdAt: { [Op.gte]: monthStart, [Op.lte]: monthEnd },
        ...revenueOrderWhere() // 매출 = 완료·서빙 주문 (2026-12-30 — 전엔 진행 중·삭제 주문도 셌다)
      },
      attributes: ['restaurant_id', 'total_amount', 'staff_meal_amount', 'payment_method']
    });

    // 미결제 인보이스 수
    const pendingInvoices = await Invoice.count({
      where: {
        restaurant_id: { [Op.in]: restaurantIds },
        status: { [Op.in]: ['pending_payment', 'overdue'] }
      }
    });

    // 레스토랑별 매출 집계
    const todayByRestaurant = {};
    const monthByRestaurant = {};
    let totalTodayRevenue = 0;
    let totalMonthRevenue = 0;

    todayOrders.forEach(order => {
      const amount = revenuePart(order).amount; // 스탭밀 몫 뺌
      todayByRestaurant[order.restaurant_id] = (todayByRestaurant[order.restaurant_id] || 0) + amount;
      totalTodayRevenue += amount;
    });

    monthOrders.forEach(order => {
      const amount = revenuePart(order).amount; // 스탭밀 몫 뺌
      monthByRestaurant[order.restaurant_id] = (monthByRestaurant[order.restaurant_id] || 0) + amount;
      totalMonthRevenue += amount;
    });

    // 레스토랑 데이터에 매출 추가
    const restaurantData = restaurants.map(r => ({
      id: r.id,
      name: r.name,
      status: r.status,
      plan_type: r.plan_type,
      currency: r.currency,
      admin_name: r.admin_name || (r.admin ? r.admin.full_name : null),
      todayRevenue: todayByRestaurant[r.id] || 0,
      monthRevenue: monthByRestaurant[r.id] || 0
    }));

    res.json({
      success: true,
      data: {
        totalRestaurants: restaurantIds.length,
        todayRevenue: totalTodayRevenue,
        monthRevenue: totalMonthRevenue,
        totalOrders: monthOrders.filter(o => revenuePart(o).counts).length,
        pendingInvoices,
        restaurants: restaurantData
      }
    });
  } catch (error) {
    console.error('[OWNER] Dashboard error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load dashboard' });
  }
});

// ============================================
// Owner: 레스토랑별 상세 통계
// ============================================
router.get('/restaurants/:restaurantId/stats', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const { period = 'month' } = req.query; // day, week, month, year

    // 소유 확인
    const ownership = await RestaurantManager.findOne({
      where: {
        restaurant_id: restaurantId,
        manager_id: req.user.id,
        relationship_type: 'ownership'
      }
    });

    if (!ownership) {
      return res.status(403).json({ success: false, message: 'Access denied to this restaurant' });
    }

    // 기간 계산
    const now = new Date();
    let startDate;
    switch (period) {
      case 'day':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week':
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        break;
      case 'month':
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
    }

    const orders = await Order.findAll({
      where: {
        restaurant_id: restaurantId,
        createdAt: { [Op.gte]: startDate },
        ...revenueOrderWhere() // 매출 = 완료·서빙 주문 (2026-12-30 — 전엔 진행 중·삭제 주문도 셌다)
      },
      attributes: ['id', 'total_amount', 'staff_meal_amount', 'order_type', 'payment_method', 'createdAt', 'status']
    });

    // 매출·건수·평균 = 스탭밀 몫 뺀 금액 · 전부 스탭밀 주문은 건수에서도 빠짐 (2026-12-15)
    const totalRevenue = orders.reduce((sum, o) => sum + revenuePart(o).amount, 0);
    const totalOrders = orders.filter(o => revenuePart(o).counts).length;
    const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

    // 주문 유형별 집계
    const orderByType = {};
    const orderByPayment = {};
    orders.forEach(order => {
      const type = order.order_type || 'unknown';
      orderByType[type] = (orderByType[type] || 0) + 1;

      const payment = order.payment_method || 'unknown';
      orderByPayment[payment] = (orderByPayment[payment] || 0) + 1;
    });

    res.json({
      success: true,
      data: {
        period,
        totalRevenue,
        totalOrders,
        averageOrderValue: parseFloat(averageOrderValue.toFixed(2)),
        orderByType,
        orderByPayment
      }
    });
  } catch (error) {
    console.error('[OWNER] Restaurant stats error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get restaurant stats' });
  }
});

// ============================================
// Owner: 레스토랑 간 비교 통계
// ============================================
router.get('/statistics/compare', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { period = 'month' } = req.query;

    const ownerships = await RestaurantManager.findAll({
      where: {
        manager_id: req.user.id,
        relationship_type: 'ownership'
      },
      attributes: ['restaurant_id']
    });

    const restaurantIds = ownerships.map(o => o.restaurant_id);

    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    // 기간 계산
    const now = new Date();
    let startDate;
    switch (period) {
      case 'day':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week':
        startDate = new Date(now);
        startDate.setDate(startDate.getDate() - 7);
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        break;
      case 'month':
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
    }

    const restaurants = await Restaurant.findAll({
      where: { id: { [Op.in]: restaurantIds } },
      attributes: ['id', 'name', 'currency']
    });

    const orders = await Order.findAll({
      where: {
        restaurant_id: { [Op.in]: restaurantIds },
        createdAt: { [Op.gte]: startDate },
        ...revenueOrderWhere() // 매출 = 완료·서빙 주문 (2026-12-30 — 전엔 진행 중·삭제 주문도 셌다)
      },
      attributes: ['restaurant_id', 'total_amount', 'staff_meal_amount', 'payment_method', 'createdAt']
    });

    // 레스토랑별 집계
    const statsByRestaurant = {};
    restaurantIds.forEach(id => {
      statsByRestaurant[id] = { revenue: 0, orderCount: 0 };
    });

    orders.forEach(order => {
      const rid = order.restaurant_id;
      if (statsByRestaurant[rid]) {
        const part = revenuePart(order); // 스탭밀 몫 뺌 · 전부 스탭밀이면 건수에서도 빠짐 (2026-12-15)
        statsByRestaurant[rid].revenue += part.amount;
        if (part.counts) statsByRestaurant[rid].orderCount += 1;
      }
    });

    const comparison = restaurants.map(r => ({
      restaurantId: r.id,
      restaurantName: r.name,
      currency: r.currency,
      revenue: parseFloat(statsByRestaurant[r.id].revenue.toFixed(2)),
      orderCount: statsByRestaurant[r.id].orderCount,
      averageOrderValue: statsByRestaurant[r.id].orderCount > 0
        ? parseFloat((statsByRestaurant[r.id].revenue / statsByRestaurant[r.id].orderCount).toFixed(2))
        : 0
    }));

    res.json({ success: true, data: comparison });
  } catch (error) {
    console.error('[OWNER] Statistics compare error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get comparison statistics' });
  }
});

// ============================================
// Owner: 레스토랑별 주문 내역 (읽기 전용)
// ============================================
router.get('/restaurants/:restaurantId/orders', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const { page = 1, limit = 20, status, startDate, endDate } = req.query;

    // 소유 확인
    const ownership = await RestaurantManager.findOne({
      where: {
        restaurant_id: restaurantId,
        manager_id: req.user.id,
        relationship_type: 'ownership'
      }
    });

    if (!ownership) {
      return res.status(403).json({ success: false, message: 'Access denied to this restaurant' });
    }

    const where = { restaurant_id: restaurantId };
    if (status) {
      where.status = status;
    }
    if (startDate) {
      where.createdAt = { ...(where.createdAt || {}), [Op.gte]: new Date(startDate) };
    }
    if (endDate) {
      where.createdAt = { ...(where.createdAt || {}), [Op.lte]: new Date(endDate) };
    }

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const { count, rows } = await Order.findAndCountAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit),
      offset
    });

    res.json({
      success: true,
      data: rows,
      pagination: {
        total: count,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(count / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('[OWNER] Orders error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get orders' });
  }
});

// ============================================
// Owner: 새 레스토랑 등록 (직접 생성)
// ============================================
router.post('/restaurants', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { name, branch_name, address, phone, email, cuisine_type, description } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, message: 'Restaurant name is required' });
    }

    // 레스토랑 생성
    const restaurant = await Restaurant.create({
      name,
      branch_name: branch_name || null,
      address: address || null,
      phone: phone || null,
      email: email || null,
      cuisine_type: cuisine_type || null,
      description: description || null,
      status: 'inactive', // Owner가 생성 시 inactive (Admin 배정 전)
      currency: 'MYR',
      payment_settings: newRestaurantPaymentSettings()
    });

    // Owner와 ownership 연결
    await RestaurantManager.create({
      restaurant_id: restaurant.id,
      manager_id: req.user.id,
      relationship_type: 'ownership',
      is_primary: false
    });

    console.log(`[OWNER] Restaurant created: ${restaurant.id} "${name}" by owner ${req.user.id}`);

    res.status(201).json({
      success: true,
      message: 'Restaurant created and linked successfully',
      data: restaurant
    });
  } catch (error) {
    console.error('[OWNER] Create restaurant error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to create restaurant' });
  }
});

// ============================================
// Owner: 기존 레스토랑 연결 (직접)
// ============================================
router.post('/restaurants/:restaurantId/claim', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { restaurantId } = req.params;

    // 레스토랑 존재 확인
    const restaurant = await Restaurant.findByPk(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    // 이미 다른 Owner가 소유 중인지 확인
    const existingOwnership = await RestaurantManager.findOne({
      where: {
        restaurant_id: restaurantId,
        relationship_type: 'ownership'
      }
    });

    if (existingOwnership) {
      if (existingOwnership.manager_id === req.user.id) {
        return res.status(409).json({ success: false, message: 'You already own this restaurant' });
      }
      return res.status(409).json({ success: false, message: 'This restaurant is already linked to another owner' });
    }

    // 매장 생성(POST /api/restaurants)이 managerIds 로 같은 (restaurant, owner) 에 'oversight' 행을 먼저
    // 만들어 둔다. UNIQUE(restaurant_id, manager_id) 때문에 ownership 행을 새로 만들면 위반 → 생성한 매장이
    // ownership 행을 못 얻어 Owner 목록(ownership 필터)에서 빠지던 근본원인. 기존 행이 있으면 ownership 으로 승격.
    // ⛔ 2026-09-24 보안: 이 오너와 **이미 연결된** 매장만 소유로 승격한다(자기가 만든 매장 = 생성 때 연결행이 생김).
    //   예전엔 연결행이 없으면 새로 만들어 줘서, 누구나 /signup 으로 오너 가입 → 소유자 없는 남의 매장(운영 실매장 8곳,
    //   영업 중 매장 포함)을 승인 없이 가져갈 수 있었다(개발 재현 200). 남의 매장 연결은 SA 의 /link 로만.
    const existingLink = await RestaurantManager.findOne({
      where: { restaurant_id: restaurantId, manager_id: req.user.id }
    });
    if (!existingLink) {
      return res.status(403).json({ success: false, message: 'You can only claim a restaurant you created or are linked to. Ask the System Admin to link other restaurants.' });
    }
    await existingLink.update({ relationship_type: 'ownership' });

    console.log(`[OWNER] Restaurant claimed: ${restaurantId} "${restaurant.name}" by owner ${req.user.id}`);

    res.json({
      success: true,
      message: 'Restaurant linked successfully',
      data: { id: restaurant.id, name: restaurant.name }
    });
  } catch (error) {
    console.error('[OWNER] Claim restaurant error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to link restaurant' });
  }
});

// ============================================
// Owner: 소유 레스토랑 연결 해제
// ============================================
router.delete('/restaurants/:restaurantId/unclaim', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { restaurantId } = req.params;

    const deleted = await RestaurantManager.destroy({
      where: {
        restaurant_id: restaurantId,
        manager_id: req.user.id,
        relationship_type: 'ownership'
      }
    });

    if (deleted === 0) {
      return res.status(404).json({ success: false, message: 'Ownership link not found' });
    }

    console.log(`[OWNER] Restaurant unclaimed: ${restaurantId} by owner ${req.user.id}`);

    res.json({ success: true, message: 'Restaurant unlinked successfully' });
  } catch (error) {
    console.error('[OWNER] Unclaim restaurant error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to unlink restaurant' });
  }
});

// ============================================
// Owner: 연결 가능한 레스토랑 검색 (아직 Owner가 없는 레스토랑)
// ============================================
router.get('/available-restaurants', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { search = '' } = req.query;

    // 이미 Owner가 있는 레스토랑 ID 목록
    const ownedRestaurants = await RestaurantManager.findAll({
      where: { relationship_type: 'ownership' },
      attributes: ['restaurant_id']
    });
    const ownedIds = ownedRestaurants.map(o => o.restaurant_id);

    // 2026-09-24 보안: claim 과 같은 조건 — 내가 이미 연결된 매장 중 소유자 없는 것만 보여준다
    //   (예전엔 소유자 없는 전 매장을 이름으로 검색해 줘서 가로챌 대상을 찾는 창구가 됐다).
    const myLinks = await RestaurantManager.findAll({
      where: { manager_id: req.user.id },
      attributes: ['restaurant_id']
    });
    const myIds = myLinks.map(l => l.restaurant_id).filter(id => !ownedIds.includes(id));
    if (myIds.length === 0) {
      return res.json({ success: true, data: [] });
    }
    const where = { id: { [Op.in]: myIds } };
    if (search) {
      where.name = { [Op.like]: `%${search}%` };
    }

    const restaurants = await Restaurant.findAll({
      where,
      attributes: ['id', 'name', 'address', 'status', 'admin_name'],
      include: [{
        model: User,
        as: 'admin',
        attributes: ['id', 'full_name', 'email'],
        required: false
      }],
      order: [['name', 'ASC']],
      limit: 20
    });

    res.json({ success: true, data: restaurants });
  } catch (error) {
    console.error('[OWNER] Available restaurants error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to search restaurants' });
  }
});

// ============================================
// System Admin: Owner에 레스토랑 연결
// ============================================
router.post('/restaurants/:restaurantId/link', requireRole('System Admin'), async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const { owner_id } = req.body;

    if (!owner_id) {
      return res.status(400).json({ success: false, message: 'owner_id is required' });
    }

    // Owner 유저 확인
    const owner = await User.findByPk(owner_id);
    if (!owner || owner.role !== 'Restaurant Owner') {
      return res.status(400).json({ success: false, message: 'Invalid Restaurant Owner user' });
    }

    // 레스토랑 존재 확인
    const restaurant = await Restaurant.findByPk(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    // 이미 연결된 ownership 확인
    const existing = await RestaurantManager.findOne({
      where: {
        restaurant_id: restaurantId,
        manager_id: owner_id,
        relationship_type: 'ownership'
      }
    });

    if (existing) {
      return res.status(409).json({ success: false, message: 'This restaurant is already linked to this owner' });
    }

    await RestaurantManager.create({
      restaurant_id: restaurantId,
      manager_id: owner_id,
      relationship_type: 'ownership',
      is_primary: false
    });

    res.json({ success: true, message: 'Restaurant linked to owner successfully' });
  } catch (error) {
    console.error('[OWNER] Link restaurant error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to link restaurant' });
  }
});

// ============================================
// System Admin: Owner에서 레스토랑 연결 해제
// ============================================
router.delete('/restaurants/:restaurantId/unlink', requireRole('System Admin'), async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const { owner_id } = req.body;

    if (!owner_id) {
      return res.status(400).json({ success: false, message: 'owner_id is required' });
    }

    const deleted = await RestaurantManager.destroy({
      where: {
        restaurant_id: restaurantId,
        manager_id: owner_id,
        relationship_type: 'ownership'
      }
    });

    if (deleted === 0) {
      return res.status(404).json({ success: false, message: 'Ownership link not found' });
    }

    res.json({ success: true, message: 'Restaurant unlinked from owner successfully' });
  } catch (error) {
    console.error('[OWNER] Unlink restaurant error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to unlink restaurant' });
  }
});

// ============================================
// Owner/Admin: Owner 목록 조회 (레스토랑에 연결 가능한 Owner 리스트)
// ============================================
router.get('/available', requireRole('System Admin'), async (req, res) => {
  try {
    const owners = await User.findAll({
      where: { role: 'Restaurant Owner' },
      attributes: ['id', 'full_name', 'username', 'email', 'phone']
    });

    res.json({ success: true, data: owners });
  } catch (error) {
    console.error('[OWNER] Available owners error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get available owners' });
  }
});

// ============================================
// Owner: 소유 레스토랑의 인보이스 목록 (Restaurant Admin과 동일 수준)
// ============================================
/**
 * 연결 발주·외부 발행자 붙이기 (2026-09-11 §8-5 E-1) — 매장 목록·/invoices/to-pay 와 **같은 함수**(attachPurchaseOrders).
 * 오너 화면 두 탭(All Invoices · Invoices to Pay)이 둘 다 결제 칸을 그리므로 두 목록 모두 이걸 거친다 —
 * 한쪽만 붙이면 그 탭에서는 외부 공급업체 청구서가 다시 게이트웨이 «Pay» 로 간다(실브라우저 확인).
 * @param {Array} invoices   Invoice 모델 행
 * @param {Array} transformed 응답 객체(snake_case) — 제자리에서 필드를 더한다
 */
async function attachOwnerInvoicePurchaseOrders(invoices, transformed) {
  const { attachPurchaseOrders } = require('../services/invoicePurchaseOrderAttach');
  const { isExternalIssuer } = require('../utils/externalIssuer');
  const poMap = await attachPurchaseOrders(invoices.map((i) => i.id));
  const byId = new Map(invoices.map((i) => [String(i.id), i]));
  // 월결제(정산서로만 내는) 청구서 — 매장 목록과 같은 판정(utils/payViaSoa). 외부 공급업체 월별도 포함(2026-10-07 ⑩)
  const { payViaSoa, soaBundleKind } = require('../utils/payViaSoa');
  const pvMemo = new Map();
  const payViaSoaOf = async (inv) => {
    if (!inv) return false;
    if (inv.parent_soa_invoice_id) return true;
    // 0원·type 은 행마다 다르다 — 키에 묶음 종류를 넣어 답이 번지지 않게 (2026-11-29 Fable 설계 §3-③)
    const key = `${soaBundleKind(inv)}:${inv.invoice_category}:${inv.issuer_type}:${inv.issuer_id}:${inv.payer_type}:${inv.payer_id}`;
    if (!pvMemo.has(key)) pvMemo.set(key, await payViaSoa(inv));
    return pvMemo.get(key);
  };
  for (const o of transformed) {
    const inv = byId.get(String(o.id));
    const po = poMap.get(Number(o.id));
    Object.assign(o, {
      invoice_category: inv ? inv.invoice_category : null,
      parent_soa_invoice_id: (inv && inv.parent_soa_invoice_id) || null,
      pay_via_soa: await payViaSoaOf(inv),
      // 외부 공급업체 정산서에 붙인 «공급업체가 보낸 SOA» (2026-10-07 ⑩)
      external_document: inv ? (inv.external_document || null) : null,
      issuer_is_external: inv ? await isExternalIssuer(inv.issuer_type, inv.issuer_id) : false,
      purchase_order_id: po ? po.id : null,
      purchase_order_number: po ? po.po_number : null,
      purchase_order_total: po ? po.total_amount : null,
      purchase_order_is_external: po ? !!po.is_external : false,
      purchase_order_entity_type: po ? po.entity_type : null,
      // 발주 주인 id — 청구서 창의 올리기·대조 스코프 (2026-10-09 Fable 판정 A-4)
      purchase_order_entity_id: po ? po.entity_id : null,
      purchase_order_status: po ? po.status : null,
      payable_amount: po ? po.payable_amount : null,
      payable_basis: po ? po.payable_basis : null,
      po_ordered_at: po ? po.ordered_at : null,
      po_received_at: po ? po.received_at : null,
      supplier_invoice_number: po ? po.invoice_number : null,
      supplier_invoice_date: po ? po.invoice_date : null,
      supplier_invoice_total: po ? po.invoice_total : null,
      invoice_reconciled_at: po ? po.invoice_reconciled_at : null,
      uploaded_invoice_url: po ? po.external_invoice_url : null,
      uploaded_invoice_filename: po ? po.external_invoice_filename : null,
      // 총액 수정 창·수정 이력 (2026-10-07 Fable 판정 D5·D6) — 매장 목록과 같은 칸
      reconcile_invoiced_lines: po ? Number(po.reconcile_invoiced_lines) || 0 : 0,
      is_modified: inv ? !!inv.is_modified : false,
      modification_history: inv ? (inv.modification_history || []) : [],
    });
  }
}

/**
 * 오너 청구서 범위 — 매장 목록과 같은 규칙: restaurant_id 가 내 매장이거나, 받는 쪽이 내 매장(payer_type='restaurant').
 * (invoices-helpers checkPaymentPermission 의 오너 칸도 같은 규칙)
 */
function ownerInvoiceScope(ids) {
  return {
    [Op.or]: [
      { restaurant_id: { [Op.in]: ids } },
      { payer_type: 'restaurant', payer_id: { [Op.in]: ids } }
    ]
  };
}
/** 응답의 매장 id — restaurant_id 가 빈 정산서는 받는 매장(payer) */
function ownerInvoiceRestaurantId(invoice) {
  if (invoice.restaurant_id) return invoice.restaurant_id;
  return invoice.payer_type === 'restaurant' ? invoice.payer_id : null;
}

router.get('/invoices', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const { status: invoiceStatus, restaurant_id, start_date, end_date, page = 1, limit = 50 } = req.query;

    const ownerships = await RestaurantManager.findAll({
      where: {
        manager_id: req.user.id,
        relationship_type: 'ownership'
      },
      attributes: ['restaurant_id']
    });

    const restaurantIds = ownerships.map(o => o.restaurant_id);

    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: [], restaurants: [], pagination: { total: 0, page: 1, limit: 50, totalPages: 0 } });
    }

    // Filter by specific restaurant
    let scopeIds = restaurantIds;
    if (restaurant_id) {
      const rid = parseInt(restaurant_id);
      if (restaurantIds.includes(rid)) {
        scopeIds = [rid];
      }
    }
    // 매장 목록(GET /invoices/restaurant/:id)과 같은 범위 — restaurant_id 가 맞거나 그 매장이 받는 쪽(payer)인 청구서.
    // 외부 공급업체 정산서(SOA)는 restaurant_id 가 비고 payer 로만 매장을 가리킨다 (2026-11-10 오너 대조·총액 수정)
    const where = { [Op.and]: [ownerInvoiceScope(scopeIds)] };

    // Filter by status
    if (invoiceStatus && invoiceStatus !== 'all') {
      if (invoiceStatus === 'pending') {
        where.status = { [Op.in]: ['pending_payment', 'overdue'] };
      } else {
        where.status = invoiceStatus;
      }
    }

    // Filter by date range
    if (start_date) {
      where.issue_date = { ...(where.issue_date || {}), [Op.gte]: start_date };
    }
    if (end_date) {
      where.issue_date = { ...(where.issue_date || {}), [Op.lte]: end_date };
    }

    const pageSize = Math.min(Math.max(parseInt(limit) || 50, 1), 1000);   // 오너 화면은 쪽 넘김 없이 넉넉히 받는다 — 위쪽 1000
    const offset = (Math.max(parseInt(page) || 1, 1) - 1) * pageSize;
    const { count, rows } = await Invoice.findAndCountAll({
      where,
      include: [
        {
          model: Restaurant,
          as: 'restaurant',
          attributes: ['id', 'name', 'currency', 'address', 'city', 'state', 'postal_code', 'country', 'phone', 'email', 'admin_name']
        },
        {
          model: InvoiceItem,
          as: 'items'
        }
      ],
      order: [['createdAt', 'DESC']],
      limit: pageSize,
      offset
    });

    // Transform invoices with issuer/payer info (same as Restaurant Admin)
    const transformedData = await Promise.all(rows.map(async (invoice) => {
      const issuerInfo = await getIssuerCompanyInfo(invoice.issuer_type, invoice.issuer_id, invoice.currency || 'MYR');
      const payerInfo = await getPayerCompanyInfo(invoice.payer_type, invoice.payer_id, invoice.restaurant, invoice);

      const itemsTotal = invoice.items?.reduce((sum, item) => sum + parseFloat(item.calculated_amount || item.fixed_amount || 0), 0) || 0;
      const taxTotal = invoice.items?.reduce((sum, item) => sum + parseFloat(item.tax_amount || 0), 0) || 0;

      const transformedItems = (invoice.items || []).map(item => ({
        id: item.id?.toString(),
        description: item.description || item.item_name || 'Service',
        quantity: item.quantity || 1,
        unitPrice: parseFloat(item.unit_price || item.calculated_amount || item.fixed_amount || 0),
        taxRate: parseFloat(item.tax_rate || 0),
        taxAmount: parseFloat(item.tax_amount || 0),
        total: parseFloat(item.calculated_amount || item.fixed_amount || 0) + parseFloat(item.tax_amount || 0)
      }));

      return {
        id: invoice.id?.toString(),
        invoice_number: invoice.invoice_number,
        status: invoice.status,
        currency: invoice.currency || 'MYR',
        subtotal: itemsTotal || parseFloat(invoice.total_amount) - taxTotal,
        tax_amount: taxTotal || 0,
        total_amount: parseFloat(invoice.total_amount),
        issued_at: invoice.issued_at,
        due_date: invoice.due_date,
        paid_at: invoice.paid_at,
        billing_period_start: invoice.billing_period_start,
        billing_period_end: invoice.billing_period_end,
        issuer_type: invoice.issuer_type,
        issuer_id: invoice.issuer_id,
        issuer_name: issuerInfo?.name || 'Issuer',
        payer_type: invoice.payer_type,
        payer_id: invoice.payer_id,
        restaurant_id: ownerInvoiceRestaurantId(invoice),
        restaurant_name: invoice.restaurant?.name || payerInfo?.name || '',
        category_display_name: invoice.category_display_name || invoice.invoice_category || 'Service',
        payment_method: invoice.payment_method,
        transaction_id: invoice.transaction_id,
        receipt_url: invoice.receipt_url,
        payment_notes: invoice.payment_notes,
        payment_submitted_at: invoice.payment_submitted_at,
        type: invoice.type,
        items: transformedItems,
        issuerInfo: issuerInfo,
        payerInfo: payerInfo,
        additional_charges: invoice.additional_charges || [],
        discount_type: invoice.discount_type || 'none',
        discount_value: parseFloat(invoice.discount_value) || 0,
        discount_amount: parseFloat(invoice.discount_amount) || 0,
        discount_reason: invoice.discount_reason || null,
        subtotal: parseFloat(invoice.subtotal) || 0
      };
    }));

    // 연결 발주·외부 발행자 (§8-5 E-1) — 이 탭도 결제 칸을 그린다. Invoices to Pay 와 같은 함수
    await attachOwnerInvoicePurchaseOrders(rows, transformedData);

    // Get restaurant list for filter dropdown
    const restaurants = await Restaurant.findAll({
      where: { id: { [Op.in]: restaurantIds } },
      attributes: ['id', 'name'],
      order: [['name', 'ASC']]
    });

    res.json({
      success: true,
      data: transformedData,
      restaurants,
      pagination: {
        total: count,
        page: parseInt(page),
        limit: pageSize,
        totalPages: Math.ceil(count / pageSize)
      }
    });
  } catch (error) {
    console.error('[OWNER] Invoices error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get invoices' });
  }
});

// ============================================
// Owner: 결제 대기 인보이스 (to-pay)
// ============================================
router.get('/invoices/to-pay', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const ownerships = await RestaurantManager.findAll({
      where: {
        manager_id: req.user.id,
        relationship_type: 'ownership'
      },
      attributes: ['restaurant_id']
    });

    let restaurantIds = ownerships.map(o => o.restaurant_id);

    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    // 매장 선택 필터 — GET /invoices 와 같은 규칙: 내 소유 매장일 때만 좁힌다 (2026-10-07, 이전엔 무시되어 To Pay 탭만 안 걸러짐)
    if (req.query.restaurant_id) {
      const rid = parseInt(req.query.restaurant_id, 10);
      if (restaurantIds.includes(rid)) restaurantIds = [rid];
    }

    const invoices = await Invoice.findAll({
      where: {
        [Op.and]: [ownerInvoiceScope(restaurantIds)],
        status: { [Op.in]: ['pending_payment', 'overdue', 'payment_submitted'] }
      },
      include: [
        {
          model: Restaurant,
          as: 'restaurant',
          attributes: ['id', 'name', 'currency', 'address', 'city', 'state', 'postal_code', 'country', 'phone', 'email', 'admin_name']
        },
        {
          model: InvoiceItem,
          as: 'items'
        }
      ],
      order: [['due_date', 'ASC']]
    });

    // Transform with issuer/payer info
    const transformedData = await Promise.all(invoices.map(async (invoice) => {
      const issuerInfo = await getIssuerCompanyInfo(invoice.issuer_type, invoice.issuer_id, invoice.currency || 'MYR');
      const payerInfo = await getPayerCompanyInfo(invoice.payer_type, invoice.payer_id, invoice.restaurant, invoice);

      const itemsTotal = invoice.items?.reduce((sum, item) => sum + parseFloat(item.calculated_amount || item.fixed_amount || 0), 0) || 0;
      const taxTotal = invoice.items?.reduce((sum, item) => sum + parseFloat(item.tax_amount || 0), 0) || 0;

      const transformedItems = (invoice.items || []).map(item => ({
        id: item.id?.toString(),
        description: item.description || item.item_name || 'Service',
        quantity: item.quantity || 1,
        unitPrice: parseFloat(item.unit_price || item.calculated_amount || item.fixed_amount || 0),
        taxRate: parseFloat(item.tax_rate || 0),
        taxAmount: parseFloat(item.tax_amount || 0),
        total: parseFloat(item.calculated_amount || item.fixed_amount || 0) + parseFloat(item.tax_amount || 0)
      }));

      return {
        id: invoice.id?.toString(),
        invoice_number: invoice.invoice_number,
        status: invoice.status,
        currency: invoice.currency || 'MYR',
        subtotal: itemsTotal || parseFloat(invoice.total_amount) - taxTotal,
        tax_amount: taxTotal || 0,
        total_amount: parseFloat(invoice.total_amount),
        issued_at: invoice.issued_at,
        due_date: invoice.due_date,
        paid_at: invoice.paid_at,
        billing_period_start: invoice.billing_period_start,
        billing_period_end: invoice.billing_period_end,
        issuer_type: invoice.issuer_type,
        issuer_id: invoice.issuer_id,
        issuer_name: issuerInfo?.name || 'Issuer',
        payer_type: invoice.payer_type,
        payer_id: invoice.payer_id,
        restaurant_id: ownerInvoiceRestaurantId(invoice),
        restaurant_name: invoice.restaurant?.name || payerInfo?.name || '',
        category_display_name: invoice.category_display_name || invoice.invoice_category || 'Service',
        payment_method: invoice.payment_method,
        transaction_id: invoice.transaction_id,
        receipt_url: invoice.receipt_url,
        payment_notes: invoice.payment_notes,
        payment_submitted_at: invoice.payment_submitted_at,
        type: invoice.type,
        items: transformedItems,
        issuerInfo: issuerInfo,
        payerInfo: payerInfo,
        additional_charges: invoice.additional_charges || [],
        discount_type: invoice.discount_type || 'none',
        discount_value: parseFloat(invoice.discount_value) || 0,
        discount_amount: parseFloat(invoice.discount_amount) || 0,
        discount_reason: invoice.discount_reason || null,
        subtotal: parseFloat(invoice.subtotal) || 0
      };
    }));

    // 연결 발주·외부 발행자 (§8-5 E-1) — All Invoices 목록과 같은 함수
    await attachOwnerInvoicePurchaseOrders(invoices, transformedData);
    res.json({ success: true, data: transformedData });
  } catch (error) {
    console.error('[OWNER] Invoices to-pay error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to get invoices to pay' });
  }
});

// ============================================
// Owner Allowed Routes (module-based sidebar filtering)
// ============================================
router.get('/allowed-routes', requireRole('Restaurant Owner'), async (req, res) => {
  try {
    const PlanTemplate = require('../models/PlanTemplate');
    const AddonModule = require('../models/AddonModule');

    const owner = await User.findByPk(req.user.id);
    // Demo/test owners: highest plan (enterprise) for full module access.
    // Must mirror loginAsDemo's demo detection (is_demo OR is_test) — the prod demo
    // owner account is is_test=1/is_demo=0, so an is_demo-only check left it with
    // plan_type=null → "No Active Subscription" login block. (2026-07-05)
    const isDemo = owner?.is_demo || owner?.is_test;
    // 오너 모자(멀티 로그인) — 사람의 plan_type 은 브랜드/푸드코트 플랜이라 오너 어휘로 찾다 실패해
    //   «요금제 있음 + 메뉴 0» 이 되던 틈(2026-10-04 Irene «오너 좌측 메뉴가 하나도 안 나와», Fable 판정 owner-hat-sidebar).
    //   모자는 SA 만 주고 오너 API 는 요금제가 아니라 소유행으로 판정한다 → 표시만 Owner Enterprise 로. 네이티브 오너는 그대로.
    const isOwnerHat = req.contextProjected === true && req.user.role === 'Restaurant Owner';
    const effectivePlanType = (isDemo || isOwnerHat) ? 'Owner Enterprise' : owner?.plan_type;
    const effectiveSubStatus = (isDemo || isOwnerHat) ? 'active' : owner?.subscription_status;
    if (!owner || !effectivePlanType) {
      return res.json({
        entity_id: req.user.id,
        entity_type: 'owner',
        plan_type: effectivePlanType || null,
        subscription_status: effectiveSubStatus || null,
        included_modules: [],
        allowed_routes: [],
        modules: []
      });
    }

    const plan = await PlanTemplate.findOne({
      where: {
        [Op.or]: [
          { display_name: effectivePlanType },
          { name: effectivePlanType }
        ],
        plan_target: 'owner'
      }
    });

    if (!plan) {
      return res.json({
        entity_id: owner.id,
        entity_type: 'owner',
        plan_type: effectivePlanType,
        subscription_status: effectiveSubStatus,
        included_modules: [],
        allowed_routes: [],
        modules: []
      });
    }

    const includedModuleCodes = plan.included_modules || [];
    if (includedModuleCodes.length === 0) {
      return res.json({
        entity_id: owner.id,
        entity_type: 'owner',
        plan_type: effectivePlanType,
        subscription_status: effectiveSubStatus,
        included_modules: [],
        allowed_routes: [],
        modules: []
      });
    }

    const modules = await AddonModule.findAll({
      where: { module_code: includedModuleCodes, is_active: true }
    });

    const allowedRoutes = [...new Set(
      modules.reduce((routes, m) => [...routes, ...(m.ui_routes || [])], [])
    )];

    res.json({
      entity_id: owner.id,
      entity_type: 'owner',
      plan_type: effectivePlanType,
      subscription_status: effectiveSubStatus,
      included_modules: includedModuleCodes,
      allowed_routes: allowedRoutes,
      modules: modules.map(m => ({ code: m.module_code, name: m.name, category: m.category }))
    });
  } catch (error) {
    console.error('Error fetching owner allowed routes:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch allowed routes', code: 'INTERNAL_ERROR' } });
  }
});

module.exports = router;
