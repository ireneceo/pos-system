const express = require('express');
const router = express.Router();
const { OperationTicket, User, Restaurant, RestaurantManager } = require('../models');
const { Op } = require('sequelize');
const sequelize = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const { sendNotification } = require('../utils/notificationService');
const { getInboxRestaurantIds } = require('../utils/inquiryTargets');
const { inquiryReceivedEmail, ticketStatusChangedEmail } = require('../utils/notificationTemplates');

// All routes require authentication
router.use(authenticateToken);

// 이 사람이 볼 수 있는 운영 문의의 조건 — 목록·통계·단건이 모두 이 하나를 쓴다 (점검 amxwpssvd69-7).
//   판정 재료는 로그인한 사람(req.user)뿐이다. 주소의 userId·userRole 은 읽지 않는다.
//   시스템 관리자 = 전체({}) · 그 밖 = 내가 보낸 것·받은 것 + 역할이 닿는 매장의 것.
async function ticketScopeWhere(user) {
  if (user.role === 'System Admin') return {};
  const uid = Number(user.id);
  const reach = [{ requesterId: uid }, { managerId: uid }];
  if (user.role === 'Restaurant Owner') {
    const owned = await RestaurantManager.findAll({ where: { manager_id: uid, relationship_type: 'ownership' }, attributes: ['restaurant_id'] });
    reach.push({ restaurantId: { [Op.in]: owned.map(r => Number(r.restaurant_id)) } });
  }
  const kind = (user.role === 'Brand General' || user.role === 'Brand Manager') ? 'brand'
    : (user.role === 'Foodcourt General' || user.role === 'Foodcourt Manager') ? 'foodcourt' : null;
  if (kind) reach.push({ inquiryType: kind, restaurantId: { [Op.in]: await getInboxRestaurantIds(uid, kind) } });
  return { [Op.or]: reach };
}

async function canAccessTicket(user, ticket) {
  if (!user || !ticket) return false;
  return (await OperationTicket.count({ where: { [Op.and]: [{ id: ticket.id }, await ticketScopeWhere(user)] } })) > 0;
}

// 목록·통계의 좁히기 값(restaurantId·managerId) — 범위에 AND 로만 붙으므로 남의 번호를 넣어도 0건. 숫자가 아니면 null.
const FILTER_KEYS = ['restaurantId', 'managerId'];
function readFilters(query) {
  const out = {};
  for (const key of FILTER_KEYS) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return null;
    out[key] = Number(raw);
  }
  return out;
}
const badFilter = (res) => res.status(400).json({ success: false, error: { message: 'Invalid filter', code: 'VALIDATION_ERROR' } });
const notFound = (res) => res.status(404).json({ success: false, error: { message: 'Ticket not found', code: 'NOT_FOUND' } });

// Get operation tickets — 로그인한 사람이 볼 수 있는 것만
router.get('/', async (req, res) => {
  try {
    const filters = readFilters(req.query);
    if (!filters) return badFilter(res);
    const whereClause = { [Op.and]: [filters, await ticketScopeWhere(req.user)] };

    const tickets = await OperationTicket.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'manager', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'requester', attributes: ['id', 'full_name', 'email', 'role'] },
        { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    res.json(tickets);
  } catch (error) {
    console.error('Error fetching operation tickets:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch operation tickets', code: 'INTERNAL_ERROR' } });
  }
});

// Get single operation ticket
router.get('/:id', async (req, res) => {
  try {
    const ticket = await OperationTicket.findByPk(req.params.id, {
      include: [
        { model: User, as: 'manager', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'requester', attributes: ['id', 'full_name', 'email', 'role'] },
        { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] }
      ]
    });

    if (!ticket || !(await canAccessTicket(req.user, ticket))) return notFound(res);

    res.json(ticket);
  } catch (error) {
    console.error('Error fetching operation ticket:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch operation ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Create new operation ticket
router.post('/', authenticateToken, async (req, res) => {
  try {
    const ticketNumber = `OPT-${Date.now()}`;

    // Get user information from JWT token
    const user = req.user;
    const { managerId, managerName, restaurantId, restaurantName, inquiryType } = req.body;

    // If frontend provides managerId/restaurantId, use them directly
    // Otherwise fallback to user's restaurant_id
    let finalRestaurantId = restaurantId || user.restaurant_id;
    let finalRestaurantName = restaurantName;
    let finalManagerId = managerId;
    let finalManagerName = managerName;

    if (!finalRestaurantId) {
      return res.status(400).json({ success: false, error: { message: 'Restaurant ID is required', code: 'VALIDATION_ERROR' } });
    }

    // If managerId not provided from frontend, look up from restaurant
    if (!finalManagerId) {
      const restaurant = await Restaurant.findByPk(finalRestaurantId, {
        include: [{ model: User, as: 'admin', attributes: ['id', 'full_name'] }]
      });

      if (!restaurant) {
        return res.status(400).json({ success: false, error: { message: 'Restaurant not found', code: 'VALIDATION_ERROR' } });
      }

      finalRestaurantName = finalRestaurantName || restaurant.name;

      if (restaurant.admin) {
        finalManagerId = restaurant.admin.id;
        finalManagerName = restaurant.admin.full_name;
      } else {
        return res.status(400).json({ success: false, error: { message: 'No admin assigned to this restaurant', code: 'VALIDATION_ERROR' } });
      }
    }

    const ticketData = {
      ...req.body,
      ticketNumber,
      managerId: finalManagerId,
      managerName: finalManagerName,
      requesterId: user.id,
      requesterName: user.full_name || user.email,
      requesterEmail: user.email,
      requesterRole: user.role,
      restaurantId: finalRestaurantId,
      restaurantName: finalRestaurantName
    };

    const ticket = await OperationTicket.create(ticketData);

    const createdTicket = await OperationTicket.findByPk(ticket.id, {
      include: [
        { model: User, as: 'manager', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'requester', attributes: ['id', 'full_name', 'email', 'role'] },
        { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] }
      ]
    });

    // Email notification to manager (non-blocking)
    (async () => {
      try {
        if (createdTicket.managerId && createdTicket.managerId !== user.id) {
          await require('../utils/notificationService').sendWithNativeAddressee(createdTicket.managerId, 'inquiry_received', (link) => inquiryReceivedEmail(
            { title: createdTicket.title || createdTicket.subject, subject: createdTicket.subject, category: createdTicket.inquiryType || createdTicket.category, priority: createdTicket.priority, description: createdTicket.description },
            createdTicket.requesterName || user.full_name, link
          ));
        }
      } catch (e) {
        console.error('[OpTicket notification error]', e.message);
      }
    })();

    res.status(201).json(createdTicket);
  } catch (error) {
    console.error('Error creating operation ticket:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to create operation ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Update operation ticket status
router.put('/:id', async (req, res) => {
  try {
    const ticket = await OperationTicket.findByPk(req.params.id);

    if (!ticket || !(await canAccessTicket(req.user, ticket))) return notFound(res);

    const updateData = {};
    if (req.body.status) {
      updateData.status = req.body.status;
    }

    await ticket.update(updateData);

    const updatedTicket = await OperationTicket.findByPk(ticket.id, {
      include: [
        { model: User, as: 'manager', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'requester', attributes: ['id', 'full_name', 'email', 'role'] },
        { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] }
      ]
    });

    // Email notification on status change (non-blocking)
    if (req.body.status) {
      (async () => {
        try {
          if (updatedTicket.requesterId) {
            await require('../utils/notificationService').sendWithNativeAddressee(updatedTicket.requesterId, 'ticket_status_changed', (link) => ticketStatusChangedEmail(
              { title: updatedTicket.title || updatedTicket.subject, subject: updatedTicket.subject },
              req.body.status, link
            ));
          }
        } catch (e) {
          console.error('[OpTicket status notification error]', e.message);
        }
      })();
    }

    res.json(updatedTicket);
  } catch (error) {
    console.error('Error updating operation ticket:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update operation ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Delete operation ticket
router.delete('/:id', async (req, res) => {
  try {
    const ticket = await OperationTicket.findByPk(req.params.id);

    if (!ticket || !(await canAccessTicket(req.user, ticket))) return notFound(res);
    // 삭제는 요청자 본인 또는 시스템 관리자만
    if (req.user.role !== 'System Admin' && Number(ticket.requesterId) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, error: { message: 'Only the requester can delete this ticket', code: 'FORBIDDEN' } });
    }

    await ticket.destroy();
    res.json({ message: 'Ticket deleted successfully' });
  } catch (error) {
    console.error('Error deleting operation ticket:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete operation ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Get statistics for operation tickets — 목록과 같은 범위
router.get('/stats/summary', async (req, res) => {
  try {
    const filters = readFilters(req.query);
    if (!filters) return badFilter(res);
    const scope = { [Op.and]: [filters, await ticketScopeWhere(req.user)] };
    const countBy = (status) => OperationTicket.count({ where: status ? { [Op.and]: [scope, { status }] } : scope });

    const totalTickets = await countBy();
    const openTickets = await countBy('open');
    const inProgressTickets = await countBy('in-progress');
    const resolvedTickets = await countBy('resolved');

    res.json({
      totalTickets,
      openTickets,
      inProgressTickets,
      resolvedTickets
    });
  } catch (error) {
    console.error('Error fetching operation ticket stats:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch statistics', code: 'INTERNAL_ERROR' } });
  }
});

module.exports = router;
module.exports.ticketScopeWhere = ticketScopeWhere; // 문의 댓글(services/commentAccess.js)이 같은 판정을 쓴다
