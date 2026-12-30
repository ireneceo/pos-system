/**
 * Support Ticket (System Inquiry) 라우터
 * - 시스템 문의 CRUD 및 상태 관리
 * - System Admin: 모든 티켓 조회/관리
 * - 기타 역할: 자기 티켓만 조회
 */

const express = require('express');
const router = express.Router();
const SupportTicket = require('../models/SupportTicket');
const User = require('../models/User');
const { Op } = require('sequelize');
const { authenticateToken } = require('../middleware/auth');
const { sendNotification, sendNotificationBatch, getSystemAdminIds } = require('../utils/notificationService');
const { inquiryReceivedEmail, ticketStatusChangedEmail, inquiryAcknowledgedEmail } = require('../utils/notificationTemplates');
const { shouldAcknowledgeTicket, isAutoReport } = require('../utils/inquiryAck');

// 이 시스템 문의를 볼 수 있는 사람 — 시스템 관리자 또는 올린 본인. 단건 조회·수정·삭제와 문의 댓글이 같이 쓴다.
const canAccessSupportTicket = (user, ticket) => user.role === 'System Admin' || ticket.customerId === String(user.id);

// Get all support tickets (filtered by role)
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { status, priority, category, search, customerId } = req.query;
    const user = req.user;

    const where = {};

    // System Admin sees all tickets; others see only their own
    if (user.role === 'System Admin') {
      if (customerId) where.customerId = customerId;
    } else {
      where.customerId = String(user.id);
    }

    if (status) where.status = status;
    if (priority) where.priority = priority;
    if (category) where.category = category;
    // Merchants never see QZ diagnostic tickets (admin-only channel). Admin sees all.
    if (user.role !== 'System Admin' && !category) where.category = { [Op.ne]: 'diagnostic' };

    if (search) {
      where[Op.or] = [
        { subject: { [Op.like]: `%${search}%` } },
        { customerName: { [Op.like]: `%${search}%` } },
        { ticketNumber: { [Op.like]: `%${search}%` } }
      ];
    }

    const tickets = await SupportTicket.findAll({
      where,
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: tickets });
  } catch (error) {
    res.status(500).json({ success: false, error: { message: 'Failed to fetch support tickets', code: 'INTERNAL_ERROR' } });
  }
});

// Get ticket by ID
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByPk(req.params.id);

    if (!ticket) {
      return res.status(404).json({ success: false, error: { message: 'Ticket not found', code: 'NOT_FOUND' } });
    }

    // Non-admin can only view their own tickets
    if (!canAccessSupportTicket(req.user, ticket)) {
      return res.status(403).json({ success: false, error: { message: 'Access denied', code: 'FORBIDDEN' } });
    }

    res.json({ success: true, data: ticket });
  } catch (error) {
    res.status(500).json({ success: false, error: { message: 'Failed to fetch ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Create new support ticket
router.post('/', authenticateToken, async (req, res) => {
  try {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 1000);
    const ticketNumber = `SUPP-${new Date().getFullYear()}-${String(timestamp % 10000)}-${String(random).padStart(3, '0')}`;

    // Determine the ticket creator: System Admin can create on behalf of another user
    let customerId = String(req.user.id);
    let customerName = req.user.full_name || req.user.email;
    let customerEmail = req.user.email;
    let customerRole = req.user.role;

    if (req.user.role === 'System Admin' && req.body.customerId && req.body.customerId !== String(req.user.id)) {
      const targetUser = await User.findByPk(req.body.customerId);
      if (targetUser) {
        customerId = String(targetUser.id);
        customerName = targetUser.full_name || targetUser.username || targetUser.email;
        customerEmail = targetUser.email;
        customerRole = targetUser.role;
      }
    }

    const ticket = await SupportTicket.create({
      ...req.body,
      customerId,
      customerName,
      customerEmail,
      customerRole,
      ticketNumber,
      id: `ticket-${timestamp}-${random}`
    });

    // Email notification to System Admins (non-blocking)
    (async () => {
      try {
        const adminIds = await getSystemAdminIds();
        const filteredIds = adminIds.filter(id => id !== req.user.id);
        if (filteredIds.length > 0) {
          // 2026-10-22 notification-addressee: 받는 사람 본래 자리 자격 + 그 자격 대시보드 버튼
          await Promise.allSettled(filteredIds.map(id => require('../utils/notificationService').sendWithNativeAddressee(id, 'inquiry_received', (link) => inquiryReceivedEmail(
            { title: ticket.subject, subject: ticket.subject, category: ticket.category, priority: ticket.priority, description: ticket.description },
            customerName, link
          ))));
        }
      } catch (e) {
        console.error('[SupportTicket notification error]', e.message);
      }
    })();

    // 문의한 사람에게 고정 문구 접수 확인(«접수했습니다 · 1~2 영업일 안에 답변») — 실패해도 접수는 성공 (2026-11-15 · Fable 설계 §2-3)
    //   System Admin 이 고객 대신 만든 문의는 주인이 고객이어도 보내지 않는다 — 고객이 쓴 글이 아니라 «보내 주신 내용» 이 틀린 말이 된다(Fable 검증 2026-11-15)
    if (req.user.role !== 'System Admin' && shouldAcknowledgeTicket(ticket)) {
      (async () => {
        try {
          const ownerId = parseInt(ticket.customerId, 10);
          if (!ownerId) return;
          console.log(`[SupportTicket ack] ${ticket.ticketNumber} → user ${ownerId}`);
          const owner = await User.findByPk(ownerId, { attributes: ['id', 'preferred_language'] });
          const lang = (owner && owner.preferred_language) || 'en';
          await require('../utils/notificationService').sendWithNativeAddressee(ownerId, 'inquiry_acknowledged', (link) =>
            inquiryAcknowledgedEmail(ticket, lang, link));
        } catch (e) {
          console.error('[SupportTicket ack error]', e.message);
        }
      })();
    }

    res.status(201).json({ success: true, data: ticket });
  } catch (error) {
    res.status(500).json({ success: false, error: { message: 'Failed to create support ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Update support ticket status
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByPk(req.params.id);

    if (!ticket) {
      return res.status(404).json({ success: false, error: { message: 'Ticket not found', code: 'NOT_FOUND' } });
    }

    // 2026-11-15: 예전엔 로그인만 하면 아무 문의나 상태를 바꿀 수 있었다(+ 문의 주인에게 메일).
    // 삭제와 같은 기준 — System Admin 또는 문의를 올린 본인만.
    if (!canAccessSupportTicket(req.user, ticket)) {
      return res.status(403).json({ success: false, error: { message: 'Access denied', code: 'FORBIDDEN' } });
    }
    const ALLOWED_STATUS = ['open', 'in-progress', 'resolved', 'closed'];
    if (req.body.status && !ALLOWED_STATUS.includes(req.body.status)) {
      return res.status(400).json({ success: false, error: { message: 'Invalid status', code: 'VALIDATION_ERROR' } });
    }

    const updateData = {};
    if (req.body.status) {
      updateData.status = req.body.status;
    }

    await ticket.update(updateData);

    // Email notification on status change (non-blocking)
    // 자동 오류 신고는 메일 안 보냄 — 신고 계정은 글을 쓴 적이 없다(2026-11-15 Irene «권고대로» · Fable 권고 ①)
    if (req.body.status && ticket.customerId && !isAutoReport(ticket)) {
      (async () => {
        try {
          await require('../utils/notificationService').sendWithNativeAddressee(parseInt(ticket.customerId), 'ticket_status_changed', (link) => ticketStatusChangedEmail(
            { title: ticket.subject, subject: ticket.subject },
            req.body.status, link
          ));
        } catch (e) {
          console.error('[SupportTicket status notification error]', e.message);
        }
      })();
    }

    res.json({ success: true, data: ticket });
  } catch (error) {
    res.status(500).json({ success: false, error: { message: 'Failed to update support ticket', code: 'INTERNAL_ERROR' } });
  }
});

// Delete support ticket
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByPk(req.params.id);

    if (!ticket) {
      return res.status(404).json({ success: false, error: { message: 'Ticket not found', code: 'NOT_FOUND' } });
    }

    // Only System Admin or ticket creator can delete
    if (!canAccessSupportTicket(req.user, ticket)) {
      return res.status(403).json({ success: false, error: { message: 'Access denied', code: 'FORBIDDEN' } });
    }

    await ticket.destroy();

    res.json({ success: true, message: 'Ticket deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: { message: 'Failed to delete support ticket', code: 'INTERNAL_ERROR' } });
  }
});

module.exports = router;
module.exports.canAccessSupportTicket = canAccessSupportTicket;
