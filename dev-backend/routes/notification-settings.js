const express = require('express');
const router = express.Router();
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');
const { authenticateToken, userCanAccessEntity } = require('../middleware/auth');
const { encrypt, decrypt } = require('../utils/encryption');
const User = require('../models/User');

// Notification categories with role-based visibility
const NOTIFICATION_CATEGORIES = [
  { key: 'invoice_created', label: 'New Invoice Issued', description: 'When a new invoice is issued to your restaurant', section: 'Invoices', roles: ['Restaurant Admin', 'Restaurant Owner'] },
  { key: 'invoice_overdue', label: 'Invoice Overdue Reminder', description: 'Reminders for overdue invoice payments', section: 'Invoices', roles: ['Restaurant Admin', 'Restaurant Owner'] },
  { key: 'invoice_paid', label: 'Invoice Payment Confirmed', description: 'When an invoice payment is confirmed', section: 'Invoices', roles: ['Brand General', 'Foodcourt General', 'System Admin'] },
  { key: 'notice_received', label: 'New Notice Received', description: 'When a new notice or announcement is posted', section: 'Communication', roles: ['all'] },
  { key: 'comment_received', label: 'New Comment', description: 'When someone comments on your notice or ticket', section: 'Communication', roles: ['all'] },
  { key: 'inquiry_received', label: 'New Inquiry Received', description: 'When a new support inquiry is submitted', section: 'Inquiries & Tickets', roles: ['Brand General', 'Foodcourt General', 'System Admin'] },
  { key: 'inquiry_acknowledged', label: 'Inquiry Received (Confirmation)', description: 'Confirmation to you when your support inquiry is received', section: 'Inquiries & Tickets', roles: ['all'] },
  { key: 'inquiry_replied', label: 'Inquiry Reply', description: 'When your inquiry receives a reply', section: 'Inquiries & Tickets', roles: ['Restaurant Admin', 'Restaurant Owner'] },
  { key: 'ticket_status_changed', label: 'Ticket Status Changed', description: 'When a ticket status is updated', section: 'Inquiries & Tickets', roles: ['all'] },
  { key: 'context_request_received', label: 'Role Request Received', description: 'When someone requests a role at your store (staff) or on the platform', section: 'Inquiries & Tickets', roles: ['System Admin', 'Restaurant Admin'] },
  { key: 'context_request_result', label: 'Role Request Result', description: 'When your role request is approved or declined', section: 'Inquiries & Tickets', roles: ['all'] },
  { key: 'context_invite_received', label: 'Staff Invitation Received', description: 'When a store admin invites your account to join their store as staff', section: 'Inquiries & Tickets', roles: ['all'] },
  { key: 'context_invite_result', label: 'Staff Invitation Result', description: 'When an account you invited accepts or declines', section: 'Inquiries & Tickets', roles: ['Restaurant Admin', 'System Admin'] },
  { key: 'hardware_quote', label: 'Hardware Quote Request', description: 'When a new hardware package quote is submitted', section: 'Inquiries & Tickets', roles: ['System Admin'] },
  { key: 'trial_expiry_reminder', label: 'Trial Expiry Reminder', description: 'Reminders before and after your trial period ends', section: 'Subscription', roles: ['Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Foodcourt General'] },
  { key: 'trial_onboarding', label: 'Getting Started Tips', description: 'A few short emails during your free trial to help you take your first order', section: 'Subscription', roles: ['Restaurant Admin'] },
  { key: 'supplier_contract', label: 'Supplier Contract Updates', description: 'Contract requests, approvals, rejections, and terminations between buyers and suppliers', section: 'Supply Chain', roles: ['Supplier Admin', 'Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  // Sprint 4 — Supply Chain Order Lifecycle
  { key: 'seller_order_received', label: 'New Purchase Order Received', description: 'When a buyer submits a purchase order to your company', section: 'Supply Chain', roles: ['Supplier Admin', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  // 2026-09-01(Q6): 구매자가 먼저 수령하면 판매자 출고가 영영 안 일어나 재고가 안 빠졌다.
  { key: 'buyer_received', label: 'Buyer Confirmed Receipt', description: 'When a buyer confirms they received your shipment (you may still need to record dispatch)', section: 'Supply Chain', roles: ['Supplier Admin', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  { key: 'trade_invoice_created', label: 'Trade Invoice Issued', description: 'When a supplier issues a trade invoice for your purchase order', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  { key: 'trade_invoice_paid', label: 'Trade Invoice Paid', description: 'When a buyer pays a trade invoice you issued', section: 'Supply Chain', roles: ['Supplier Admin', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  { key: 'monthly_soa', label: 'Monthly Statement of Account', description: 'Monthly summary of trade invoices for monthly_soa contracts', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  // 발주 오너 승인 워크플로우 (2026-06-21)
  { key: 'po_approval_pending', label: 'Purchase Order Awaiting Approval', description: 'When a purchase order needs your approval as the approver (Owner / Brand General)', section: 'Supply Chain', roles: ['Restaurant Owner', 'Brand General'] },
  { key: 'shared_price_changed', label: 'Shared Supplier Price Changed', description: 'When a restaurant changes a price of a supplier shared by your restaurants and other restaurants use that product', section: 'Supply Chain', roles: ['Restaurant Owner'] },
  { key: 'po_approval_result', label: 'Purchase Order Approval Result', description: 'When the approver (Owner / Brand General) approves or rejects your purchase order', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Staff', 'Brand General', 'Brand Manager'] },
  { key: 'po_buyer_confirm', label: 'Purchase Order Placed (Confirmation)', description: 'Confirmation to you when your purchase order is sent to the seller', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Staff', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  // 정기 발주 (2026-10-22 Fable 설계 recurring-po §7) — 틀 승인 요청·결과는 po_approval_pending/result 를 같이 쓴다
  { key: 'po_schedule_placed', label: 'Standing Order Placed', description: 'When a standing order places this period\'s purchase order (sent, recorded for a subscription supplier, or awaiting approval)', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Staff', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  { key: 'po_schedule_failed', label: 'Standing Order Failed', description: 'When a standing order could not place its order, or was paused', section: 'Supply Chain', roles: ['Restaurant Admin', 'Restaurant Owner', 'Staff', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'] },
  // Phase 3 — Referral Program
  { key: 'referral_commission', label: 'Referral Commission', description: 'When a commission is credited to your wallet (referrer) or a referral signs up', section: 'Referrals', roles: ['all'] },
  { key: 'referral_payout', label: 'Referral Payout Updates', description: 'Payout request status updates (approved / paid / rejected)', section: 'Referrals', roles: ['all'] },

  // 직원 휴가 신청·결과 (2026-10-16 · 출퇴근 설계 §4-4)
  { key: 'staff_leave', label: 'Staff Leave Requests', description: 'When staff request leave (managers) or when your leave request is approved or rejected', section: 'Staff', roles: ['Restaurant Admin', 'Staff'] },
  { key: 'staff_correction', label: 'Attendance Fix Requests', description: 'When staff ask to fix a clock-in/out record (managers) or when your request is approved or rejected', section: 'Staff', roles: ['Restaurant Admin', 'Staff'] },
  { key: 'staff_late', label: 'Staff Late Notices', description: 'When staff tell you they will be late for their shift', section: 'Staff', roles: ['Restaurant Admin'] },

  // POS operations push categories (v3.28+) — push/in-app only, no email
  { key: 'order_new', label: 'New Order', description: 'When a new order is placed at your restaurant', section: 'POS Operations', roles: ['Restaurant Admin', 'Staff'], push_only: true },
  { key: 'order_status', label: 'Order Status Changes', description: 'When an order is paid, cancelled, or refunded', section: 'POS Operations', roles: ['Restaurant Admin', 'Staff'], push_only: true },
  { key: 'kitchen_alert', label: 'Kitchen Time Alert', description: 'When an order exceeds the kitchen station prep time', section: 'POS Operations', roles: ['Restaurant Admin', 'Staff'], push_only: true },
  { key: 'inventory_low', label: 'Low Stock Alert', description: 'When inventory drops below the configured threshold — or, for brands, each morning when items are out or at their reorder point', section: 'POS Operations', roles: ['Restaurant Admin', 'Brand General', 'Brand Manager', 'Foodcourt General'], push_only: true },
  { key: 'staff_call', label: 'Staff Call from Customer', description: 'When a customer presses the call-staff button at the table', section: 'POS Operations', roles: ['Restaurant Admin', 'Staff'], push_only: true },

  // Reservation system (v3.29+)
  { key: 'reservation_new', label: 'New Reservation Request', description: 'When a customer submits a new reservation', section: 'Reservations', roles: ['Restaurant Admin', 'Staff'], push_only: true },
  { key: 'reservation_status_changed', label: 'Reservation Status Changed', description: 'Confirmation, cancellation, or no-show updates on your reservation', section: 'Reservations', roles: ['Restaurant Admin', 'Staff'] },
  { key: 'reservation_reminder', label: 'Reservation Reminder (24h/2h)', description: 'Reminders sent to customers before their reservation', section: 'Reservations', roles: ['Restaurant Admin'] },
  { key: 'reservation_no_show', label: 'Reservation No-Show', description: 'When a reservation is auto-marked as no-show', section: 'Reservations', roles: ['Restaurant Admin', 'Staff'], push_only: true },

  // System health alerts (v3.31+) — admin-only, fires on automated checks
  { key: 'system_health', label: 'System Health Alerts', description: 'Automated alerts from scheduled health checks (base64 image sweep, etc.)', section: 'System', roles: ['System Admin'] }
];

// GET - User notification preferences
router.get('/preferences', authenticateToken, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, {
      attributes: ['id', 'role', 'notification_preferences']
    });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Filter categories by user role
    // 원래 역할 + 이 사람이 가진 모자(연결 권한) 역할 — 모자로 매장 알림을 받게 됐으면 끌 항목도 보여야 한다.
    // 설계 .claude/fable-design-20261113-notification-store-scope.md (N6)
    const myRoles = new Set([user.role]);
    try {
      const [hatRows] = await sequelize.query(
        'SELECT DISTINCT role FROM user_contexts WHERE user_id = :uid',
        { replacements: { uid: user.id } }
      );
      hatRows.forEach(r => r.role && myRoles.add(r.role));
    } catch (_) { /* 모자 표가 없으면 원래 역할만 */ }
    const categories = NOTIFICATION_CATEGORIES.filter(c =>
      c.roles.includes('all') || c.roles.some(r => myRoles.has(r))
    );

    // Build preferences with defaults (null = all enabled)
    const saved = user.notification_preferences || {};
    const preferences = {};
    categories.forEach(c => {
      preferences[c.key] = saved[c.key] !== undefined ? saved[c.key] : true;
    });

    res.json({
      success: true,
      data: {
        preferences,
        categories: categories.map(c => ({
          key: c.key,
          label: c.label,
          description: c.description,
          section: c.section
        }))
      }
    });
  } catch (error) {
    console.error('Notification preferences fetch error:', error);
    res.status(500).json({ success: false, message: 'Failed to load notification preferences' });
  }
});

// PUT - Update user notification preferences
router.put('/preferences', authenticateToken, async (req, res) => {
  try {
    const { preferences } = req.body;
    if (!preferences || typeof preferences !== 'object') {
      return res.status(400).json({ success: false, message: 'Invalid preferences format' });
    }

    const user = await User.findByPk(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Validate keys - only allow known category keys
    const validKeys = NOTIFICATION_CATEGORIES.map(c => c.key);
    const filtered = {};
    for (const [key, value] of Object.entries(preferences)) {
      if (validKeys.includes(key) && typeof value === 'boolean') {
        filtered[key] = value;
      }
    }

    // If all values are true, store null (default = all enabled)
    const allEnabled = Object.values(filtered).every(v => v === true);
    user.notification_preferences = allEnabled ? null : filtered;
    await user.save();

    res.json({ success: true, message: 'Notification preferences saved' });
  } catch (error) {
    console.error('Notification preferences save error:', error);
    res.status(500).json({ success: false, message: 'Failed to save notification preferences' });
  }
});

// GET - 알림 설정 조회 (SMTP)
router.get('/:entityType/:entityId', authenticateToken, async (req, res) => {
  try {
    const { entityType, entityId } = req.params;

    // Ownership: SMTP credentials are sensitive — only the entity's owner (or System
    // Admin) may read them. Without this any logged-in user could read any entity's mail config.
    if (!(await userCanAccessEntity(req.user, entityType, entityId))) {
      return res.status(403).json({ success: false, error: { message: 'Not authorized for these notification settings', code: 'FORBIDDEN' } });
    }

    const settings = await sequelize.query(
      `SELECT * FROM notification_settings
       WHERE entity_type = :entityType AND entity_id = :entityId`,
      {
        replacements: { entityType, entityId },
        type: QueryTypes.SELECT
      }
    );

    if (settings.length === 0) {
      // 설정이 없으면 기본값 반환
      return res.json({
        entity_type: entityType,
        entity_id: parseInt(entityId),
        email_enabled: false,
        smtp_host: '',
        smtp_port: 587,
        smtp_secure: false,
        smtp_user: '',
        smtp_password: '',
        from_email: '',
        from_name: '',
        reply_to_email: '',
        sms_enabled: false,
        whatsapp_enabled: false
      });
    }

    // 비밀번호는 마스킹해서 반환
    const result = settings[0];
    if (result.smtp_password) {
      result.smtp_password = '********';
    }

    res.json(result);
  } catch (error) {
    console.error('알림 설정 조회 에러:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to load notification settings', code: 'INTERNAL_ERROR' } });
  }
});

// POST/PUT - 알림 설정 저장
router.post('/:entityType/:entityId', authenticateToken, async (req, res) => {
  try {
    const { entityType, entityId } = req.params;

    // Ownership: only the entity's owner (or System Admin) may overwrite mail config.
    if (!(await userCanAccessEntity(req.user, entityType, entityId))) {
      return res.status(403).json({ success: false, error: { message: 'Not authorized for these notification settings', code: 'FORBIDDEN' } });
    }

    const {
      email_enabled,
      smtp_host,
      smtp_port,
      smtp_secure,
      smtp_user,
      smtp_password,
      from_email,
      from_name,
      reply_to_email,
      sms_enabled,
      whatsapp_enabled
    } = req.body;

    // 기존 설정 확인
    const existing = await sequelize.query(
      `SELECT id FROM notification_settings
       WHERE entity_type = :entityType AND entity_id = :entityId`,
      {
        replacements: { entityType, entityId },
        type: QueryTypes.SELECT
      }
    );

    let query, replacements;

    if (existing.length > 0) {
      // 업데이트
      query = `
        UPDATE notification_settings SET
          email_enabled = :email_enabled,
          smtp_host = :smtp_host,
          smtp_port = :smtp_port,
          smtp_secure = :smtp_secure,
          smtp_user = :smtp_user,
          ${smtp_password && smtp_password !== '********' ? 'smtp_password = :smtp_password,' : ''}
          from_email = :from_email,
          from_name = :from_name,
          reply_to_email = :reply_to_email,
          sms_enabled = :sms_enabled,
          whatsapp_enabled = :whatsapp_enabled,
          updated_at = NOW()
        WHERE entity_type = :entityType AND entity_id = :entityId
      `;

      replacements = {
        entityType,
        entityId,
        email_enabled: email_enabled || false,
        smtp_host: smtp_host || '',
        smtp_port: smtp_port || 587,
        smtp_secure: smtp_secure || false,
        smtp_user: smtp_user || '',
        from_email: from_email || '',
        from_name: from_name || '',
        reply_to_email: reply_to_email || '',
        sms_enabled: sms_enabled || false,
        whatsapp_enabled: whatsapp_enabled || false
      };

      // 비밀번호가 마스킹되지 않았으면 암호화해서 업데이트
      if (smtp_password && smtp_password !== '********') {
        replacements.smtp_password = encrypt(smtp_password);
      }
    } else {
      // 새로 생성
      query = `
        INSERT INTO notification_settings (
          entity_type, entity_id,
          email_enabled, smtp_host, smtp_port, smtp_secure,
          smtp_user, smtp_password, from_email, from_name, reply_to_email,
          sms_enabled, whatsapp_enabled
        ) VALUES (
          :entityType, :entityId,
          :email_enabled, :smtp_host, :smtp_port, :smtp_secure,
          :smtp_user, :smtp_password, :from_email, :from_name, :reply_to_email,
          :sms_enabled, :whatsapp_enabled
        )
      `;

      replacements = {
        entityType,
        entityId,
        email_enabled: email_enabled || false,
        smtp_host: smtp_host || '',
        smtp_port: smtp_port || 587,
        smtp_secure: smtp_secure || false,
        smtp_user: smtp_user || '',
        smtp_password: smtp_password ? encrypt(smtp_password) : '',
        from_email: from_email || '',
        from_name: from_name || '',
        reply_to_email: reply_to_email || '',
        sms_enabled: sms_enabled || false,
        whatsapp_enabled: whatsapp_enabled || false
      };
    }

    if (existing.length > 0) {
      await sequelize.query(query, {
        replacements,
        type: QueryTypes.UPDATE
      });
    } else {
      await sequelize.query(query, {
        replacements,
        type: QueryTypes.INSERT
      });
    }

    res.json({ success: true, message: 'Notification settings saved' });
  } catch (error) {
    console.error('알림 설정 저장 에러:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to save notification settings', code: 'INTERNAL_ERROR' } });
  }
});

// POST - 테스트 이메일 발송
router.post('/:entityType/:entityId/test-email', authenticateToken, async (req, res) => {
  try {
    const { entityType, entityId } = req.params;
    const { testEmail } = req.body;

    // Ownership: sending test email uses the entity's stored SMTP credentials.
    if (!(await userCanAccessEntity(req.user, entityType, entityId))) {
      return res.status(403).json({ success: false, error: { message: 'Not authorized for these notification settings', code: 'FORBIDDEN' } });
    }

    if (!testEmail) {
      return res.status(400).json({ success: false, error: { message: 'Test email address is required', code: 'VALIDATION_ERROR' } });
    }

    // Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(testEmail)) {
      return res.status(400).json({ success: false, error: { message: 'Invalid email address', code: 'VALIDATION_ERROR' } });
    }

    // Import email service
    const emailService = require('../utils/emailService');

    // Send test email
    const result = await emailService.sendTestEmail(entityType, entityId, testEmail);

    res.json({
      success: true,
      message: `Test email sent successfully to ${testEmail}`,
      messageId: result.messageId
    });
  } catch (error) {
    console.error('Test email sending error:', error);

    // Provide user-friendly error messages
    let errorMessage = 'Failed to send test email';
    if (error.message.includes('not enabled')) {
      errorMessage = 'Email notifications are not enabled. Please enable them first.';
    } else if (error.message.includes('incomplete')) {
      errorMessage = 'SMTP settings are incomplete. Please fill in all required fields.';
    } else if (error.code === 'EAUTH') {
      errorMessage = 'SMTP authentication failed. Please check your username and password.';
    } else if (error.code === 'ECONNECTION') {
      errorMessage = 'Cannot connect to SMTP server. Please check your server and port settings.';
    }

    res.status(500).json({
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;
