const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const Comment = require('../models/Comment');
const CommentRead = require('../models/CommentRead');
const User = require('../models/User');
const Notice = require('../models/Notice');
const { OperationTicket, SupportTicket } = require('../models');
const { sendNotification } = require('../utils/notificationService');
const { commentReceivedEmail, inquiryRepliedEmail } = require('../utils/notificationTemplates');
const inquiryReply = require('../services/inquiryReply');
const { ENTITY_TYPES, visibleEntityIds, visibleEntityId } = require('../services/commentAccess');
const { visibleComments } = require('../utils/commentVisibility');

// 글이 없거나 볼 수 없는 사람 — 둘을 구별해 주지 않는다
const notFound = (res) => res.status(404).json({ success: false, message: 'Not found' });

// POST /api/comments/mark-read - Mark comments as read for an entity
// MUST be before /:entityType/:entityId to avoid route collision
router.post('/mark-read', authenticateToken, async (req, res) => {
  try {
    const { entity_type } = req.body;
    if (!entity_type || !req.body.entity_id) {
      return res.status(400).json({ success: false, message: 'entity_type and entity_id are required' });
    }

    if (!ENTITY_TYPES.includes(entity_type)) {
      return res.status(400).json({ success: false, message: 'Invalid entity type' });
    }

    const entity_id = await visibleEntityId(req.user, entity_type, req.body.entity_id);
    if (!entity_id) return notFound(res);

    await CommentRead.upsert({
      user_id: req.user.id,
      entity_type,
      entity_id,
      last_read_at: new Date()
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error marking comments as read:', error);
    res.status(500).json({ success: false, message: 'Failed to mark as read' });
  }
});

// GET /api/comments/unread-counts - Get unread comment counts for multiple entities
// MUST be before /:entityType/:entityId to avoid route collision
router.get('/unread-counts', authenticateToken, async (req, res) => {
  try {
    const { entity_type, entity_ids } = req.query;
    if (!entity_type || !entity_ids) {
      return res.json({ success: true, data: [] });
    }

    if (!ENTITY_TYPES.includes(entity_type)) {
      return res.status(400).json({ success: false, message: 'Invalid entity type' });
    }

    const ids = await visibleEntityIds(req.user, entity_type, String(entity_ids).split(','));
    if (ids.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const userId = req.user.id;
    const viewerRole = req.user.role;

    // Get total comment counts and unread counts per entity
    // Exclude internal comments that the viewer cannot see
    const [results] = await sequelize.query(`
      SELECT
        c.entity_id,
        COUNT(*) as total_comments,
        SUM(CASE
          WHEN (c.author_id != :userId
                -- 문의 자동 처리 답글은 작성자 번호가 없다(2026-12-15) — 공개 글이면 안 읽은 글로 센다
                OR (c.author_id IS NULL AND (c.is_internal = 0 OR c.is_internal IS NULL)))
            AND c.createdAt > COALESCE(cr.last_read_at, '1970-01-01')
          THEN 1 ELSE 0
        END) as unread_count
      FROM comments c
      LEFT JOIN comment_reads cr
        ON cr.user_id = :userId
        AND cr.entity_type = c.entity_type
        AND cr.entity_id = c.entity_id
      WHERE c.entity_type = :entityType
        AND c.entity_id IN (:entityIds)
        AND (c.is_internal = 0 OR c.is_internal IS NULL OR c.author_id = :userId)
      GROUP BY c.entity_id
    `, {
      replacements: { userId, entityType: entity_type, entityIds: ids }
    });

    // Note: The SQL filter above is a basic pass - it shows internal comments
    // from the author themselves. Full role-group filtering happens at the
    // GET endpoint level. For counts, this approximation is acceptable.

    res.json({ success: true, data: results });
  } catch (error) {
    console.error('Error fetching unread counts:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch unread counts' });
  }
});

// GET /api/comments/:entityType/:entityId - Get comments for an entity
router.get('/:entityType/:entityId', authenticateToken, async (req, res) => {
  try {
    const { entityType } = req.params;
    if (!ENTITY_TYPES.includes(entityType)) {
      return res.status(400).json({ success: false, message: 'Invalid entity type' });
    }

    const entityId = await visibleEntityId(req.user, entityType, req.params.entityId);
    if (!entityId) return notFound(res);

    const comments = await Comment.findAll({
      where: { entity_type: entityType, entity_id: entityId },
      include: [{ model: User, as: 'author', attributes: ['id', 'full_name', 'role'] }],
      order: [['createdAt', 'ASC']]
    });

    // Filter internal comments based on viewer's role
    res.json({ success: true, data: visibleComments(req.user, comments) });
  } catch (error) {
    console.error('Error fetching comments:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch comments' });
  }
});

// POST /api/comments - Create a new comment
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { entity_type, content, attachments, is_internal } = req.body;

    if (!entity_type || !req.body.entity_id || (!content && (!attachments || attachments.length === 0))) {
      return res.status(400).json({ success: false, message: 'entity_type, entity_id, and content (or attachments) are required' });
    }

    if (!ENTITY_TYPES.includes(entity_type)) {
      return res.status(400).json({ success: false, message: 'Invalid entity type' });
    }

    const entity_id = await visibleEntityId(req.user, entity_type, req.body.entity_id);
    if (!entity_id) return notFound(res);

    // 시스템 문의 글은 문의 자동 처리와 같은 함수로(2026-12-15 · services/inquiryReply.js)
    const actor = { id: req.user.id, name: req.user.full_name || req.user.email || 'User', role: req.user.role };
    let comment;
    if (entity_type === 'support_ticket') {
      comment = await inquiryReply.replyToSupportTicket({ id: entity_id }, actor, { content, isInternal: is_internal, attachments });
    } else {
      comment = await Comment.create({
        entity_type,
        entity_id,
        author_id: req.user.id,
        author_name: actor.name,
        author_role: req.user.role,
        content: content || '',
        attachments: attachments || null,
        is_internal: is_internal || false
      });

      // Auto mark-read for the comment author (so your own comment doesn't show as unread)
      await CommentRead.upsert({
        user_id: req.user.id,
        entity_type,
        entity_id,
        last_read_at: new Date()
      });
    }

    const commentWithAuthor = await Comment.findByPk(comment.id, {
      include: [{ model: User, as: 'author', attributes: ['id', 'full_name', 'role'] }]
    });

    // Email notification (non-blocking)
    (async () => {
      try {
        let entityOwnerId = null;
        let entityTitle = '';

        if (entity_type === 'notice') {
          const notice = await Notice.findByPk(entity_id, { attributes: ['id', 'title', 'author_id'] });
          if (notice) { entityOwnerId = notice.author_id; entityTitle = notice.title; }
        } else if (entity_type === 'operation_ticket') {
          const ticket = await OperationTicket.findByPk(entity_id);
          if (ticket) {
            entityTitle = ticket.title || ticket.subject || `Ticket ${ticket.ticketNumber}`;
            // Notify the other party: if commenter is requester → notify manager, vice versa
            entityOwnerId = String(ticket.requesterId) === String(req.user.id) ? ticket.managerId : ticket.requesterId;
            // For ticket comments, use inquiry_replied category
            if (entityOwnerId && entityOwnerId !== req.user.id) {
              await require('../utils/notificationService').sendWithNativeAddressee(entityOwnerId, 'inquiry_replied', (link) => inquiryRepliedEmail({ title: entityTitle, subject: entityTitle }, comment, req.user.full_name, link));
            }
            return;
          }
        } else if (entity_type === 'support_ticket') {
          const ticket = await SupportTicket.findByPk(entity_id);
          if (ticket) {
            // 내부 메모는 고객에게 안 감(2026-12-15 — 예전엔 내부 메모도 메일로 나갔다)
            await inquiryReply.notifySupportTicketReply(ticket, comment, { id: req.user.id, name: req.user.full_name, role: req.user.role });
            return;
          }
        }

        if (entity_type === 'hardware_quote') {
          const { HardwareQuote } = require('../models');
          const quote = await HardwareQuote.findByPk(entity_id);
          if (quote) {
            entityTitle = `Hardware Quote ${quote.quote_number}`;
            // Notify assigned admin if different from commenter
            if (quote.assigned_to && quote.assigned_to !== req.user.id) {
              entityOwnerId = quote.assigned_to;
            }
          }
        }

        // For notices: notify entity owner if commenter is different
        if (entityOwnerId && entityOwnerId !== req.user.id) {
          await require('../utils/notificationService').sendWithNativeAddressee(entityOwnerId, 'comment_received', (link) => commentReceivedEmail(comment, entityTitle, req.user.full_name, 'en', link));
        }
      } catch (e) {
        console.error('[Comment notification error]', e.message);
      }
    })();

    res.status(201).json({ success: true, data: commentWithAuthor });
  } catch (error) {
    console.error('Error creating comment:', error);
    res.status(500).json({ success: false, message: 'Failed to create comment' });
  }
});

// DELETE /api/comments/:id - Delete a comment (author, entity owner, or System Admin)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const comment = await Comment.findByPk(req.params.id);
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found' });
    }

    // Deletable by: the comment's author, a System Admin, or the owner of the parent
    // entity (moderation). For notices the owner is the notice author — a notice owner
    // may remove any comment on their own notice. (Irene 2026-07-05: 공지 주인이 남의 댓글도 삭제)
    let canModerate = false;
    if (comment.entity_type === 'notice') {
      const notice = await Notice.findByPk(comment.entity_id, { attributes: ['id', 'author_id'] });
      if (notice && notice.author_id === req.user.id) canModerate = true;
    }

    if (comment.author_id !== req.user.id && req.user.role !== 'System Admin' && !canModerate) {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this comment' });
    }

    await comment.destroy();
    res.json({ success: true, message: 'Comment deleted' });
  } catch (error) {
    console.error('Error deleting comment:', error);
    res.status(500).json({ success: false, message: 'Failed to delete comment' });
  }
});

module.exports = router;
