const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const Notice = require('../models/Notice');
const NoticeRecipient = require('../models/NoticeRecipient');
const User = require('../models/User');
const Restaurant = require('../models/Restaurant');
const Brand = require('../models/Brand');
const Foodcourt = require('../models/Foodcourt');
const RestaurantManager = require('../models/RestaurantManager');
const Comment = require('../models/Comment');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { sendNotification, sendNotificationBatch } = require('../utils/notificationService');
const { noticeReceivedEmail } = require('../utils/notificationTemplates');
const { getSiteTimezone } = require('../utils/dateTimeHelper');

// Helper: Get restaurants linked to a Brand General or Foodcourt General
async function getLinkedRestaurants(user) {
  if (user.role === 'Brand General') {
    const brands = await Brand.findAll({ where: { owner_id: user.id }, attributes: ['id'] });
    if (brands.length === 0) return [];
    const brandIds = brands.map(b => b.id);
    return Restaurant.findAll({ where: { brand_id: brandIds }, attributes: ['id', 'name'], order: [['name', 'ASC']] });
  }
  if (user.role === 'Foodcourt General') {
    const foodcourt = await Foodcourt.findOne({ where: { owner_id: user.id } });
    if (!foodcourt) return [];
    return Restaurant.findAll({ where: { foodcourt_id: foodcourt.id }, attributes: ['id', 'name'] });
  }
  if (user.role === 'Restaurant Owner') {
    const links = await RestaurantManager.findAll({
      where: { manager_id: user.id, relationship_type: 'ownership' },
      attributes: ['restaurant_id']
    });
    const ids = links.map(l => l.restaurant_id);
    if (ids.length === 0) return [];
    return Restaurant.findAll({ where: { id: ids }, attributes: ['id', 'name'] });
  }
  return [];
}

// Helper: Get brands for Brand General
async function getBrandsForUser(user) {
  if (user.role === 'Brand General') {
    return Brand.findAll({ where: { owner_id: user.id }, attributes: ['id', 'name'] });
  }
  return [];
}

// Helper: Get foodcourts for Foodcourt General
async function getFoodcourtsForUser(user) {
  if (user.role === 'Foodcourt General') {
    return Foodcourt.findAll({ where: { owner_id: user.id }, attributes: ['id', 'name'] });
  }
  return [];
}

// GET /api/notices/metadata - Get sending options (restaurants, brands, foodcourts) for the current user
router.get('/metadata', authenticateToken, async (req, res) => {
  try {
    const user = req.user;
    let restaurants;
    if (user.role === 'System Admin') {
      restaurants = await Restaurant.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']] });
    } else {
      restaurants = await getLinkedRestaurants(user);
    }
    const brands = await getBrandsForUser(user);
    const foodcourts = await getFoodcourtsForUser(user);

    const canSend = ['System Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner'].includes(user.role);

    const targetOptions = [];
    if (user.role === 'System Admin') {
      targetOptions.push({ value: 'all', label: 'All Users' });
      targetOptions.push({ value: 'role', label: 'By Role' });
    }
    if (brands.length > 0) {
      targetOptions.push({ value: 'brand', label: 'By Brand' });
    }
    if (foodcourts.length > 0) {
      targetOptions.push({ value: 'foodcourt', label: 'By Foodcourt' });
    }
    if (restaurants.length > 0) {
      targetOptions.push({ value: 'select_restaurants', label: 'Select Restaurants' });
    }

    res.json({
      success: true,
      data: {
        canSend,
        targetOptions,
        restaurants,
        brands,
        foodcourts
      }
    });
  } catch (error) {
    console.error('Error fetching notice metadata:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch metadata' });
  }
});

// GET /api/notices/sent - Get notices sent by the current user
router.get('/sent', authenticateToken, async (req, res) => {
  try {
    // System Admin users share one "sent" inbox — any System Admin should see
    // every notice authored by any other System Admin (including release posts
    // created by automated scripts). Other roles only see their own.
    let authorCondition;
    if (req.user.role === 'System Admin') {
      const adminIds = (await User.findAll({
        where: { role: 'System Admin' },
        attributes: ['id']
      })).map(u => u.id);
      authorCondition = { author_id: { [Op.in]: adminIds } };
    } else {
      authorCondition = { author_id: req.user.id };
    }

    const notices = await Notice.findAll({
      where: authorCondition,
      include: [
        { model: User, as: 'author', attributes: ['id', 'full_name', 'role'] },
        { model: Brand, as: 'brand', attributes: ['id', 'name'] },
        { model: Foodcourt, as: 'foodcourt', attributes: ['id', 'name'] },
        {
          model: NoticeRecipient,
          as: 'recipients',
          include: [
            { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] },
            { model: User, as: 'user', attributes: ['id', 'full_name', 'role'] }
          ]
        }
      ],
      order: [['createdAt', 'DESC']]
    });

    // Attach comment count
    const noticeIds = notices.map(n => n.id);
    let commentCounts = {};
    if (noticeIds.length > 0) {
      const counts = await Comment.findAll({
        where: { entity_type: 'notice', entity_id: noticeIds.map(String) },
        attributes: ['entity_id', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['entity_id']
      });
      counts.forEach(c => { commentCounts[c.entity_id] = parseInt(c.getDataValue('count')); });
    }

    const result = notices.map(n => ({
      ...n.toJSON(),
      commentCount: commentCounts[String(n.id)] || 0
    }));

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching sent notices:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch sent notices' });
  }
});

// GET /api/notices/received - Get notices received by the current user
// 받은 공지의 수신 조건 — 단일 소스는 utils/noticeRecipientScope.js (목록 · 모두 읽음 · 알림함이 같은 범위를 쓴다).
const { receivedRecipientConditions, visibleNoticeIds } = require('../utils/noticeRecipientScope');
const { visibleComments } = require('../utils/commentVisibility');

router.get('/received', authenticateToken, async (req, res) => {
  try {
    const user = req.user;
    const recipientConditions = await receivedRecipientConditions(user);

    // Find all notice IDs where user is a recipient
    const recipientRows = await NoticeRecipient.findAll({
      where: { [Op.or]: recipientConditions },
      attributes: ['notice_id', 'read_at'],
      group: ['notice_id', 'read_at']
    });

    const noticeIds = [...new Set(recipientRows.map(r => r.notice_id))];
    if (noticeIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    // Build read status map (notice_id → read_at)
    // If any recipient row for a notice has read_at, consider it read
    const readMap = {};
    recipientRows.forEach(r => {
      if (!readMap[r.notice_id] && r.read_at) {
        readMap[r.notice_id] = r.read_at;
      }
    });

    const notices = await Notice.findAll({
      where: { id: { [Op.in]: noticeIds }, status: 'published' },
      include: [
        { model: User, as: 'author', attributes: ['id', 'full_name', 'role'] },
        { model: Brand, as: 'brand', attributes: ['id', 'name'] },
        { model: Foodcourt, as: 'foodcourt', attributes: ['id', 'name'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    // Attach comment count
    let commentCounts = {};
    if (noticeIds.length > 0) {
      const counts = await Comment.findAll({
        where: { entity_type: 'notice', entity_id: noticeIds.map(String) },
        attributes: ['entity_id', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['entity_id']
      });
      counts.forEach(c => { commentCounts[c.entity_id] = parseInt(c.getDataValue('count')); });
    }

    const result = notices.map(n => ({
      ...n.toJSON(),
      read_at: readMap[n.id] || null,
      commentCount: commentCounts[String(n.id)] || 0
    }));

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching received notices:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch received notices' });
  }
});

// POST /api/notices/mark-all-read — 받은 공지 모두 읽음 (2026-09-11 Irene 「모든 공지사항 페이지들 모든 역할에서 모두 읽음 표시 기능」)
//   범위 = `/received` 와 **같은 수신 조건**(receivedRecipientConditions) + 게시된 공지만 — 목록에 보이는 것만 읽음 처리한다.
//   화면이 id 를 모아 보내지 않는다(남의 공지 id 를 섞어 보내는 길 자체가 없다).
router.post('/mark-all-read', authenticateToken, async (req, res) => {
  try {
    const conditions = await receivedRecipientConditions(req.user);
    const unread = await NoticeRecipient.findAll({
      where: { read_at: null, [Op.or]: conditions },
      attributes: ['notice_id'],
      include: [{ model: Notice, as: 'notice', attributes: [], where: { status: 'published' }, required: true }],
      raw: true
    });
    const noticeIds = [...new Set(unread.map((r) => r.notice_id))];
    if (noticeIds.length === 0) {
      return res.json({ success: true, data: { marked: 0 } });
    }
    const [marked] = await NoticeRecipient.update(
      { read_at: new Date(), read_by: req.user.id },
      { where: { notice_id: { [Op.in]: noticeIds }, read_at: null, [Op.or]: conditions } }
    );
    res.json({ success: true, data: { marked } });
  } catch (error) {
    console.error('Error marking all notices as read:', error);
    res.status(500).json({ success: false, message: 'Failed to mark notices as read' });
  }
});

// GET /api/notices/:id - Get a single notice with details
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const notice = await Notice.findByPk(req.params.id, {
      include: [
        { model: User, as: 'author', attributes: ['id', 'full_name', 'role'] },
        { model: Brand, as: 'brand', attributes: ['id', 'name'] },
        { model: Foodcourt, as: 'foodcourt', attributes: ['id', 'name'] },
        {
          model: NoticeRecipient,
          as: 'recipients',
          include: [
            { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] },
            { model: User, as: 'user', attributes: ['id', 'full_name', 'role'] }
          ]
        }
      ]
    });

    if (!notice || !(await visibleNoticeIds(req.user, [notice.id])).length) {
      return res.status(404).json({ success: false, message: 'Notice not found' });
    }

    // Mark as read for current user
    const user = req.user;
    const updateConditions = [];
    if (user.restaurant_id) {
      updateConditions.push({ notice_id: notice.id, restaurant_id: user.restaurant_id, read_at: null });
    }
    updateConditions.push({ notice_id: notice.id, user_id: user.id, read_at: null });

    if (user.role === 'Restaurant Owner') {
      const ownedLinks = await RestaurantManager.findAll({
        where: { manager_id: user.id, relationship_type: 'ownership' },
        attributes: ['restaurant_id']
      });
      ownedLinks.forEach(l => {
        updateConditions.push({ notice_id: notice.id, restaurant_id: l.restaurant_id, read_at: null });
      });
    }

    // Brand General: mark as read for ALL brand restaurant recipients
    if (user.role === 'Brand General') {
      const brands = await Brand.findAll({ where: { owner_id: user.id } });
      for (const brand of brands) {
        const brandRestaurants = await Restaurant.findAll({ where: { brand_id: brand.id }, attributes: ['id'] });
        brandRestaurants.forEach(r => {
          updateConditions.push({ notice_id: notice.id, restaurant_id: r.id, read_at: null });
        });
      }
    }

    // Foodcourt General: mark as read for ALL foodcourt restaurant recipients
    if (user.role === 'Foodcourt General') {
      const foodcourts = await Foodcourt.findAll({ where: { owner_id: user.id } });
      for (const foodcourt of foodcourts) {
        const fcRestaurants = await Restaurant.findAll({ where: { foodcourt_id: foodcourt.id }, attributes: ['id'] });
        fcRestaurants.forEach(r => {
          updateConditions.push({ notice_id: notice.id, restaurant_id: r.id, read_at: null });
        });
      }
    }

    if (updateConditions.length > 0) {
      await NoticeRecipient.update(
        { read_at: new Date(), read_by: user.id },
        { where: { [Op.or]: updateConditions } }
      );
    }

    // Get comments
    const comments = await Comment.findAll({
      where: { entity_type: 'notice', entity_id: String(notice.id) },
      include: [{ model: User, as: 'author', attributes: ['id', 'full_name', 'role'] }],
      order: [['createdAt', 'ASC']]
    });

    res.json({ success: true, data: { ...notice.toJSON(), comments: visibleComments(user, comments) } });
  } catch (error) {
    console.error('Error fetching notice:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch notice' });
  }
});

// POST /api/notices - Create a new notice
router.post('/', authenticateToken, async (req, res) => {
  try {
    const user = req.user;
    const allowedRoles = ['System Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner'];
    if (!allowedRoles.includes(user.role)) {
      return res.status(403).json({ success: false, message: 'Not authorized to create notices' });
    }

    const { title, content, target_type, target_roles, brand_id, foodcourt_id, restaurant_ids, priority, attachments, category } = req.body;

    if (!title || !content || !target_type) {
      return res.status(400).json({ success: false, message: 'title, content, and target_type are required' });
    }

    const notice = await Notice.create({
      title,
      content,
      author_id: user.id,
      // author_name 은 NOT NULL — full_name 이 비어있는 계정(데모 owner 등)도 안전하게.
      // 2026-06-16: owner 데모 공지 생성이 'author_name cannot be null' 로 500 나던 것 수정.
      author_name: user.full_name || user.email || user.role || 'User',
      author_role: user.role,
      target_type,
      target_roles: target_type === 'role' ? target_roles : null,
      brand_id: target_type === 'brand' ? brand_id : null,
      foodcourt_id: target_type === 'foodcourt' ? foodcourt_id : null,
      category: category || 'general',
      priority: priority || 'normal',
      status: 'published',
      attachments: attachments || null
    });

    // Create recipients based on target_type
    const recipients = [];

    // Exclude demo/test accounts from broadcast targets (explicit select_restaurants bypasses this)
    const excludeDemoTest = { is_demo: false, is_test: false };

    if (target_type === 'all' && user.role === 'System Admin') {
      // All restaurants (excluding demo/test)
      const allRestaurants = await Restaurant.findAll({ where: excludeDemoTest, attributes: ['id'] });
      allRestaurants.forEach(r => {
        recipients.push({ notice_id: notice.id, restaurant_id: r.id });
      });
      // All System Admins (so they can track read status)
      const systemAdmins = await User.findAll({ where: { role: 'System Admin', ...excludeDemoTest }, attributes: ['id'] });
      systemAdmins.forEach(u => {
        recipients.push({ notice_id: notice.id, user_id: u.id });
      });
      // All Brand Generals
      const brandGenerals = await User.findAll({ where: { role: 'Brand General', ...excludeDemoTest }, attributes: ['id'] });
      brandGenerals.forEach(u => {
        recipients.push({ notice_id: notice.id, user_id: u.id });
      });
      // All Foodcourt Generals
      const fcGenerals = await User.findAll({ where: { role: 'Foodcourt General', ...excludeDemoTest }, attributes: ['id'] });
      fcGenerals.forEach(u => {
        recipients.push({ notice_id: notice.id, user_id: u.id });
      });
      // All Restaurant Owners
      const owners = await User.findAll({ where: { role: 'Restaurant Owner', ...excludeDemoTest }, attributes: ['id'] });
      owners.forEach(u => {
        recipients.push({ notice_id: notice.id, user_id: u.id });
      });
    } else if (target_type === 'role' && user.role === 'System Admin') {
      // By role selection
      if (target_roles && Array.isArray(target_roles)) {
        for (const role of target_roles) {
          if (['Brand General', 'Foodcourt General', 'Restaurant Owner'].includes(role)) {
            const users = await User.findAll({ where: { role, ...excludeDemoTest }, attributes: ['id'] });
            users.forEach(u => {
              recipients.push({ notice_id: notice.id, user_id: u.id });
            });
          }
          if (['Restaurant Admin', 'Staff'].includes(role)) {
            const allowedRestaurants = await Restaurant.findAll({ where: excludeDemoTest, attributes: ['id'] });
            const allowedRestIds = allowedRestaurants.map(r => r.id);
            const users = await User.findAll({
              where: { role, restaurant_id: { [Op.in]: allowedRestIds }, ...excludeDemoTest },
              attributes: ['id', 'restaurant_id']
            });
            users.forEach(u => {
              recipients.push({ notice_id: notice.id, restaurant_id: u.restaurant_id });
            });
          }
        }
      }
    } else if (target_type === 'brand') {
      // All restaurants in a brand (excluding demo/test)
      const brandRestaurants = await Restaurant.findAll({ where: { brand_id, ...excludeDemoTest }, attributes: ['id'] });
      brandRestaurants.forEach(r => {
        recipients.push({ notice_id: notice.id, restaurant_id: r.id });
      });
    } else if (target_type === 'foodcourt') {
      // All restaurants in a foodcourt (excluding demo/test)
      const fcRestaurants = await Restaurant.findAll({ where: { foodcourt_id, ...excludeDemoTest }, attributes: ['id'] });
      fcRestaurants.forEach(r => {
        recipients.push({ notice_id: notice.id, restaurant_id: r.id });
      });
    } else if (target_type === 'restaurant' || target_type === 'select_restaurants' || target_type === 'individual') {
      // Individual restaurant selection
      if (restaurant_ids && Array.isArray(restaurant_ids)) {
        restaurant_ids.forEach(rId => {
          recipients.push({ notice_id: notice.id, restaurant_id: rId });
        });
      }
    }

    // Bulk create recipients (deduplicate)
    const uniqueRecipients = [];
    const seen = new Set();
    for (const r of recipients) {
      const key = `${r.restaurant_id || ''}-${r.user_id || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueRecipients.push(r);
      }
    }

    if (uniqueRecipients.length > 0) {
      await NoticeRecipient.bulkCreate(uniqueRecipients);
    }

    // Return full notice
    const fullNotice = await Notice.findByPk(notice.id, {
      include: [
        { model: User, as: 'author', attributes: ['id', 'full_name', 'role'] },
        {
          model: NoticeRecipient,
          as: 'recipients',
          include: [
            { model: Restaurant, as: 'restaurant', attributes: ['id', 'name'] },
            { model: User, as: 'user', attributes: ['id', 'full_name', 'role'] }
          ]
        }
      ]
    });

    // Email notification to recipients (non-blocking)
    (async () => {
      try {
        const siteTz = await getSiteTimezone();
        const recipientUserIds = new Set();
        // 2026-10-22 notification-addressee: 매장으로 받은 사람은 그 매장 자격, 개인으로 받은 사람은 본래 자리 자격
        const viaRestaurant = new Map();

        for (const r of (fullNotice.recipients || [])) {
          if (r.user_id && r.user_id !== user.id) {
            recipientUserIds.add(r.user_id);
          }
          if (r.restaurant_id && r.restaurant?.id) {
            // Notify restaurant admin (skip demo/test restaurants)
            const rest = await Restaurant.findByPk(r.restaurant_id, { attributes: ['admin_id', 'is_demo', 'is_test'] });
            if (rest?.admin_id && rest.admin_id !== user.id && !rest.is_demo && !rest.is_test) {
              recipientUserIds.add(rest.admin_id);
              viaRestaurant.set(Number(rest.admin_id), r.restaurant_id);
            }
          }
        }

        // Final safety filter: exclude demo/test users from email
        if (recipientUserIds.size > 0) {
          const safeUsers = await User.findAll({
            where: { id: { [Op.in]: [...recipientUserIds] }, is_demo: false, is_test: false },
            attributes: ['id']
          });
          const safeIds = safeUsers.map(u => u.id);
          if (safeIds.length > 0) {
            const { getNativeAddressee, getUserAddressee } = require('../utils/notificationService');
            const { mailFor } = require('../utils/notificationAddressee');
            const { goLink } = require('../utils/notificationLinks');
            const addressees = await Promise.all(safeIds.map(async (id) => ({
              id,
              addressee: viaRestaurant.has(Number(id))
                ? await getUserAddressee(id, 'restaurant', viaRestaurant.get(Number(id)))
                : await getNativeAddressee(id)
            })));
            const mail = mailFor(addressees, (a) =>
              noticeReceivedEmail(fullNotice, fullNotice.author?.full_name || user.full_name, 'en', siteTz, a ? goLink(a, 'notices') : null));
            await sendNotificationBatch(safeIds, 'notice_received', mail);
          }
        }
      } catch (e) {
        console.error('[Notice notification error]', e.message);
      }
    })();

    res.status(201).json({ success: true, data: fullNotice });
  } catch (error) {
    console.error('Error creating notice:', error);
    res.status(500).json({ success: false, message: 'Failed to create notice' });
  }
});

// DELETE /api/notices/:id - Delete a notice (author only)
// Update notice (author only)
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const notice = await Notice.findByPk(req.params.id);
    if (!notice) {
      return res.status(404).json({ success: false, message: 'Notice not found' });
    }

    if (notice.author_id !== req.user.id && req.user.role !== 'System Admin') {
      return res.status(403).json({ success: false, message: 'Not authorized to edit this notice' });
    }

    const { title, content, priority } = req.body;
    if (title !== undefined) notice.title = title;
    if (content !== undefined) notice.content = content;
    if (priority !== undefined) notice.priority = priority;
    await notice.save();

    res.json({ success: true, data: notice });
  } catch (error) {
    console.error('Error updating notice:', error);
    res.status(500).json({ success: false, message: 'Failed to update notice' });
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const notice = await Notice.findByPk(req.params.id);
    if (!notice) {
      return res.status(404).json({ success: false, message: 'Notice not found' });
    }

    if (notice.author_id !== req.user.id && req.user.role !== 'System Admin') {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this notice' });
    }

    // Delete recipients, comments, then notice
    await NoticeRecipient.destroy({ where: { notice_id: notice.id } });
    await Comment.destroy({ where: { entity_type: 'notice', entity_id: String(notice.id) } });
    await notice.destroy();

    res.json({ success: true, message: 'Notice deleted' });
  } catch (error) {
    console.error('Error deleting notice:', error);
    res.status(500).json({ success: false, message: 'Failed to delete notice' });
  }
});

module.exports = router;
