const express = require('express');
const router = express.Router();
const C = require('../services/todos/conditions');
const { authenticateToken } = require('../middleware/auth');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const {
  SupportTicket,
  OperationTicket,
  NoticeRecipient,
  Notice,
  Invoice,
  Order,
  Restaurant,
  RestaurantManager,
  Brand,
  Foodcourt,
  PurchaseOrder
} = require('../models');

// Helper: count unread comments on entities authored by this user
async function countUnreadComments(userId, entityType, entityIds) {
  if (!entityIds || entityIds.length === 0) return 0;

  const [results] = await sequelize.query(`
    SELECT COUNT(*) as cnt FROM comments c
    LEFT JOIN comment_reads cr
      ON cr.user_id = :userId
      AND cr.entity_type = c.entity_type
      AND cr.entity_id = c.entity_id
    WHERE c.entity_type = :entityType
      AND c.entity_id IN (:entityIds)
      AND (c.author_id != :userId
           -- 문의 자동 처리 답글은 작성자 번호가 없다(2026-12-15) — 공개 글일 때만 센다(«AI 판단» 내부 메모 제외)
           OR (c.author_id IS NULL AND (c.is_internal = 0 OR c.is_internal IS NULL)))
      AND c.createdAt > COALESCE(cr.last_read_at, '1970-01-01')
  `, {
    replacements: { userId, entityType, entityIds: entityIds.map(String) }
  });

  return results[0]?.cnt || 0;
}

/**
 * 역할별 빨간 점 숫자 계산 — 사이드바(GET /api/badge-counts)와 «할 일» 의 소식 종류(services/todos)가 같이 부른다.
 * (2026-12-09 라우트 안에서 함수로 뺐다. 계산은 그대로.)
 */
async function computeBadgeCounts(user) {
  const userId = user.id;
  const role = user.role;
  const restaurantId = user.restaurant_id;

  const counts = {
    systemInquiry: 0,
    operationInquiry: 0,
    notices: 0,
    invoices: 0,
    pendingOrders: 0,
    livePoCount: 0,  // Sprint 6: Live Orders (incoming PO submissions)
    brandMenuPending: 0,  // v3.32: Brand Menu sync updates awaiting restaurant action
    unreadComments: {
      notices: 0,
      systemInquiry: 0,
      operationInquiry: 0
    }
  };

  // --- Brand Menu pending updates ---
  // Restaurant-side count of Products with link_status='pending_update', plus
  // brand menus that have no local product yet (first-time push).
  if (restaurantId && (role === 'Restaurant Admin' || role === 'Staff' || role === 'Restaurant Owner')) {
    try {
      // 조건 = services/todos/conditions.brandMenuPending (할 일 화면과 같은 함수)
      counts.brandMenuPending = (await C.brandMenuPending(restaurantId)).count;
    } catch (e) { /* silent — non-critical */ }
  }

  // --- System Inquiry ---
  // 배지: open 상태 티켓만 카운트 (in-progress는 이미 처리 중이므로 제외)
  if (role === 'System Admin') {
    counts.systemInquiry = await SupportTicket.count({
      where: { status: 'open' }
    });
  }
  // Restaurant Admin/Staff: badge only for unread replies (calculated below in unreadComments)

  // --- Operation Inquiry ---
  if (role === 'Restaurant Admin' || role === 'Staff') {
    // Restaurant users: badge only for unread replies (calculated below in unreadComments)
  } else if (role === 'Foodcourt General' || role === 'Foodcourt Manager') {
    const restaurants = await Restaurant.findAll({
      include: [{ model: require('../models/User'), as: 'managers', where: { id: userId }, attributes: [] }],
      attributes: ['id']
    });
    const rIds = restaurants.map(r => r.id);
    counts.operationInquiry = await OperationTicket.count({
      where: {
        restaurantId: { [Op.in]: rIds },
        inquiryType: 'foodcourt',
        status: { [Op.in]: ['open', 'in-progress'] }
      }
    });
  } else if (role === 'Brand General' || role === 'Brand Manager') {
    const restaurants = await Restaurant.findAll({
      include: [{ model: require('../models/User'), as: 'managers', where: { id: userId }, attributes: [] }],
      attributes: ['id']
    });
    const rIds = restaurants.map(r => r.id);
    counts.operationInquiry = await OperationTicket.count({
      where: {
        restaurantId: { [Op.in]: rIds },
        inquiryType: 'brand',
        status: { [Op.in]: ['open', 'in-progress'] }
      }
    });
    if (role === 'Brand General') {
      // 매니저가 보낸 브랜드 발주 승인 대기 (2026-12-30) — 발주 화면 위 탭 띠가 읽는다. 승인 화면·할 일과 같은 범위
      const appr = await require('../utils/poOwnerApproval').resolveApproverScope(user);
      counts.poApprovals = appr.brandIds.length || appr.restaurantIds.length
        ? await PurchaseOrder.count({ where: C.poApprovalWhere(appr.restaurantIds, appr.brandIds) }) : 0;
    }
  } else if (role === 'Restaurant Owner') {
    const owned = await RestaurantManager.findAll({
      where: { manager_id: userId, relationship_type: 'ownership' },
      attributes: ['restaurant_id']
    });
    const rIds = owned.map(r => r.restaurant_id);
    counts.operationInquiry = await OperationTicket.count({
      where: {
        restaurantId: { [Op.in]: rIds },
        inquiryType: 'owner',
        status: { [Op.in]: ['open', 'in-progress'] }
      }
    });
    // 발주 오너 승인 대기 (2026-06-21)
    // 범위 = 승인 화면(GET /purchase-orders/pending-approval · requireOwnerScope)과 같은 resolveOwnerRestaurantIds
    //   (ownership + 레거시 단일 할당). 2026-12-09 할 일 메뉴 — 빨간 점·할 일·승인 화면이 같은 매장 집합을 센다.
    const apprIds = await require('../utils/poOwnerApproval').resolveOwnerRestaurantIds(user);
    counts.poApprovals = apprIds.length ? await PurchaseOrder.count({ where: C.poApprovalWhere(apprIds) }) : 0;
  }

  // --- Notices (exclude self-authored notices from badge count) ---
  const countUnreadNotices = async (recipientConditions) => {
    // Get candidate notice_ids from unread recipients
    const unreadRows = await NoticeRecipient.findAll({
      where: { [Op.or]: recipientConditions },
      attributes: ['notice_id'],
      group: ['notice_id'],
      raw: true
    });
    if (unreadRows.length === 0) return 0;
    const noticeIds = unreadRows.map(r => r.notice_id);
    // Exclude self-authored
    const validNotices = await Notice.count({
      where: { id: { [Op.in]: noticeIds }, author_id: { [Op.ne]: userId }, status: 'published' }
    });
    return validNotices;
  };

  if (role === 'System Admin') {
    counts.notices = await countUnreadNotices([{ user_id: userId, read_at: null }]);
  } else if (role === 'Restaurant Admin' || role === 'Staff') {
    if (restaurantId) {
      counts.notices = await countUnreadNotices([{ restaurant_id: restaurantId, read_at: null }]);
    }
  } else if (role === 'Brand General' || role === 'Brand Manager') {
    const noticeConditions = [{ user_id: userId, read_at: null }];
    const brands = await Brand.findAll({ where: { owner_id: userId } });
    for (const brand of brands) {
      const brandRestaurants = await Restaurant.findAll({ where: { brand_id: brand.id }, attributes: ['id'] });
      const brIds = brandRestaurants.map(r => r.id);
      if (brIds.length > 0) {
        noticeConditions.push({ restaurant_id: { [Op.in]: brIds }, read_at: null });
      }
    }
    counts.notices = await countUnreadNotices(noticeConditions);
  } else if (role === 'Foodcourt General' || role === 'Foodcourt Manager') {
    const noticeConditions = [{ user_id: userId, read_at: null }];
    const foodcourts = await Foodcourt.findAll({ where: { owner_id: userId } });
    for (const foodcourt of foodcourts) {
      const fcRestaurants = await Restaurant.findAll({ where: { foodcourt_id: foodcourt.id }, attributes: ['id'] });
      const fcIds = fcRestaurants.map(r => r.id);
      if (fcIds.length > 0) {
        noticeConditions.push({ restaurant_id: { [Op.in]: fcIds }, read_at: null });
      }
    }
    counts.notices = await countUnreadNotices(noticeConditions);
  } else if (role === 'Restaurant Owner') {
    const noticeConditions = [{ user_id: userId, read_at: null }];
    const owned = await RestaurantManager.findAll({
      where: { manager_id: userId, relationship_type: 'ownership' },
      attributes: ['restaurant_id']
    });
    const ownedIds = owned.map(r => r.restaurant_id);
    if (ownedIds.length > 0) {
      noticeConditions.push({ restaurant_id: { [Op.in]: ownedIds }, read_at: null });
    }
    counts.notices = await countUnreadNotices(noticeConditions);
  }

  // --- Invoices ---
  // 조건 = services/todos/conditions.payableInvoicesWhere (할 일 «낼 청구서» 와 같은 함수 · 역할별 규칙은 그 파일 주석)
  {
    const invWhere = await C.payableInvoicesWhere(user);
    if (invWhere) counts.invoices = await Invoice.count({ where: invWhere });
  }

  // --- Pending Orders (Restaurant Admin / Staff only) ---
  if ((role === 'Restaurant Admin' || role === 'Staff') && restaurantId) {
    counts.pendingOrders = await Order.count({ where: C.pendingOrdersWhere(restaurantId) });
  }

  // --- Unread Comments on MY posts ---
  // Notices: authored by me
  const myNotices = await Notice.findAll({
    where: { author_id: userId },
    attributes: ['id']
  });
  if (myNotices.length > 0) {
    counts.unreadComments.notices = await countUnreadComments(
      userId, 'notice', myNotices.map(n => n.id)
    );
  }

  // System Inquiry (SupportTicket): unread comments on my tickets
  const myTickets = await SupportTicket.findAll({
    where: { customerId: userId.toString() },
    attributes: ['id']
  });
  if (myTickets.length > 0) {
    counts.unreadComments.systemInquiry = await countUnreadComments(
      userId, 'support_ticket', myTickets.map(t => t.id)
    );
  }

  // Operation Inquiry (OperationTicket): requesterId is integer
  const myOpTickets = await OperationTicket.findAll({
    where: { requesterId: userId },
    attributes: ['id']
  });
  if (myOpTickets.length > 0) {
    counts.unreadComments.operationInquiry = await countUnreadComments(
      userId, 'operation_ticket', myOpTickets.map(t => t.id)
    );
  }

  // --- Live Orders (Sprint 6): incoming PO submissions for sellers ---
  try {
    // 범위 = services/todos/conditions.livePoSellerWhere (sellerScope 와 같은 규칙 · 할 일 «새로 들어온 발주» 와 같은 함수)
    const sellerWhere = await C.livePoSellerWhere(user);
    if (sellerWhere !== null) {
      counts.livePoCount = await PurchaseOrder.count({
        where: { ...sellerWhere, status: 'submitted' }
      });
    }
  } catch (e) {
    console.error('[badge-counts] livePoCount error:', e.message);
  }

  return counts;
}

router.get('/', authenticateToken, async (req, res) => {
  try {
    const counts = await computeBadgeCounts(req.user);
    res.json({ success: true, data: counts });
  } catch (error) {
    console.error('Error fetching badge counts:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch badge counts', code: 'INTERNAL_ERROR' } });
  }
});

module.exports = router;
module.exports.computeBadgeCounts = computeBadgeCounts;
