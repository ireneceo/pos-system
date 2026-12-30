/**
 * 문의 답글·상태 — 한 곳 (2026-12-15 · Fable 설계 .claude/fable-design-20261215-inquiry-reply-path.md §3-1)
 *
 * 관리자 화면 라우트(comments.js support_ticket 갈래 · support-tickets.js PUT · public.js reply/PATCH)와
 * 문의 자동 처리 주소(routes/inquiry-automation.js)가 같은 함수를 부른다 — 고객이 받는 메일·화면이 같게.
 *
 * 저장과 알림을 나눈다: 저장 함수는 transaction 을 받을 수 있고, 알림 함수는 거래가 끝난 뒤 부른다.
 * 알림 함수는 결과를 돌려준다: { sent:true } | { sent:false, reason }.
 *
 * 관리자 라우트와 달라진 것(설계 §6): 내부 메모(is_internal)는 고객에게 알림을 보내지 않는다.
 */
const Comment = require('../models/Comment');
const CommentRead = require('../models/CommentRead');
const { isAutoReport } = require('../utils/inquiryAck');

// ── 시스템 문의(support_tickets) ─────────────────────────────

/** 글 저장. actor = { id|null, name, role }. id 가 없으면 «내가 읽음» 표시는 건너뜀. */
async function replyToSupportTicket(ticket, actor, { content, isInternal = false, attachments = null, transaction } = {}) {
  const comment = await Comment.create({
    entity_type: 'support_ticket',
    entity_id: ticket.id,
    author_id: actor.id || null,
    author_name: actor.name || 'User',
    author_role: actor.role,
    content: content || '',
    attachments: attachments || null,
    is_internal: !!isInternal,
  }, { transaction });
  if (actor.id) {
    await CommentRead.upsert({
      user_id: actor.id,
      entity_type: 'support_ticket',
      entity_id: String(ticket.id),
      last_read_at: new Date(),
    }, { transaction });
  }
  return comment;
}

/** 답글 알림 — 문의 주인에게 inquiry_replied. 받는 사람은 문의 주인뿐(요청이 정하지 못함). */
async function notifySupportTicketReply(ticket, comment, actor) {
  if (comment.is_internal) return { sent: false, reason: 'internal' };
  let ownerId = String(ticket.customerId) === String(actor.id) ? null : parseInt(ticket.customerId);
  if (!ownerId && actor.role === 'System Admin') ownerId = parseInt(ticket.customerId);
  if (!ownerId || ownerId === actor.id) return { sent: false, reason: 'self' };
  const { inquiryRepliedEmail } = require('../utils/notificationTemplates');
  const title = ticket.subject || `Ticket ${ticket.ticketNumber}`;
  const r = await require('../utils/notificationService').sendWithNativeAddressee(
    ownerId, 'inquiry_replied',
    (link) => inquiryRepliedEmail({ title, subject: title }, comment, actor.name, link)
  );
  return r || { sent: false, reason: 'unknown' };
}

const SUPPORT_STATUSES = ['open', 'in-progress', 'resolved', 'closed'];

/** 상태 저장. */
async function setSupportTicketStatus(ticket, status, { transaction } = {}) {
  if (!SUPPORT_STATUSES.includes(status)) throw Object.assign(new Error('Invalid status'), { code: 'VALIDATION_ERROR' });
  await ticket.update({ status }, { transaction });
  return ticket;
}

/** 상태 알림 — ticket_status_changed ([auto] 는 안 보냄). */
async function notifySupportTicketStatus(ticket, status) {
  if (!ticket.customerId) return { sent: false, reason: 'no_customer' };
  if (isAutoReport(ticket)) return { sent: false, reason: 'auto_report' };
  const { ticketStatusChangedEmail } = require('../utils/notificationTemplates');
  const r = await require('../utils/notificationService').sendWithNativeAddressee(
    parseInt(ticket.customerId), 'ticket_status_changed',
    (link) => ticketStatusChangedEmail({ title: ticket.subject, subject: ticket.subject }, status, link)
  );
  return r || { sent: false, reason: 'unknown' };
}

// ── 랜딩 문의(contact_inquiries) ─────────────────────────────

const LANDING_STATUSES = ['new', 'in_progress', 'resolved', 'closed'];

/** 답변 저장. 관리자 라우트는 statusTo='resolved'(예전 그대로). */
async function replyToLandingInquiry(inquiry, actor, { message, statusTo = 'resolved', transaction } = {}) {
  if (!LANDING_STATUSES.includes(statusTo)) throw Object.assign(new Error('Invalid status'), { code: 'VALIDATION_ERROR' });
  const data = {
    reply_message: message,
    replied_by: actor.id || null,
    replied_by_name: actor.name,
    replied_at: new Date(),
    status: statusTo,
  };
  await inquiry.update(data, { transaction });
  return inquiry;
}

/** 답변 메일 — 문의한 메일 주소로. 성공하면 email_sent 기록. */
async function sendLandingReplyEmail(inquiry, message) {
  try {
    const { sendPlatformEmail } = require('../utils/emailService');
    const { emailLayout } = require('../utils/emailTemplates');
    const CompanySettings = require('../models/CompanySettings');
    const company = await CompanySettings.findOne({ where: { id: 1 } });
    const companyName = company?.company_name || 'PurpleHere';

    const bodyContent = `
    <h2 style="color:#0A2540;font-size:20px;font-weight:600;margin:0 0 16px;">Response to Your Inquiry</h2>
    <p style="color:#374151;font-size:14px;line-height:1.6;margin:0 0 12px;">Dear ${inquiry.name},</p>
    <p style="color:#374151;font-size:14px;line-height:1.6;margin:0 0 16px;">Thank you for your inquiry. Here is our response:</p>
    <div style="background:#F8FAFC;padding:16px 20px;border-left:4px solid #635BFF;border-radius:0 8px 8px 0;margin:20px 0;">
      <p style="color:#374151;font-size:14px;margin:0;line-height:1.6;">${message.replace(/\n/g, '<br>')}</p>
    </div>
    <div style="margin:20px 0;padding-top:16px;border-top:1px solid #E6EBF1;">
      <p style="color:#6B7280;font-size:13px;margin:0 0 8px;"><strong>Your original message:</strong></p>
      <p style="color:#9CA3AF;font-size:13px;margin:0;line-height:1.5;">${inquiry.message.replace(/\n/g, '<br>')}</p>
    </div>`;

    const r = await sendPlatformEmail({
      to: inquiry.email,
      subject: `Re: Your inquiry to ${companyName}`,
      html: emailLayout(bodyContent),
    });
    // email_sent 기록은 예전 관리자 라우트 그대로(던지지 않으면 기록). 결과는 sendPlatformEmail 값으로 가른다
    // — 개발서버·차단 주소면 보내지 않고 값을 돌려준다(던지지 않음).
    await inquiry.update({ email_sent: true, email_sent_at: new Date() });
    if (r && (r.skipped || r.blocked || r.success === false)) {
      return { sent: false, reason: r.reason || (r.skipped ? 'skipped' : 'blocked') };
    }
    console.log(`📧 Reply email sent for inquiry ${inquiry.id}`);
    return { sent: true };
  } catch (emailError) {
    console.error('Failed to send reply email:', emailError.message);
    return { sent: false, reason: 'error' };
  }
}

/** 상태·메모·담당 저장(메일 없음). resolved/closed 면 resolved_at. */
async function setLandingInquiryStatus(inquiry, { status, notes, assigned_to } = {}, { transaction } = {}) {
  const updateData = {};
  if (status) updateData.status = status;
  if (notes !== undefined) updateData.notes = notes;
  if (assigned_to !== undefined) updateData.assigned_to = assigned_to;
  if (status === 'resolved' || status === 'closed') updateData.resolved_at = new Date();
  await inquiry.update(updateData, { transaction });
  return inquiry;
}

module.exports = {
  replyToSupportTicket,
  notifySupportTicketReply,
  setSupportTicketStatus,
  notifySupportTicketStatus,
  replyToLandingInquiry,
  sendLandingReplyEmail,
  setLandingInquiryStatus,
  SUPPORT_STATUSES,
  LANDING_STATUSES,
};
