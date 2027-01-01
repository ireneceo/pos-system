/**
 * Notification Email Templates
 * Uses shared emailLayout from emailTemplates.js for consistent branding.
 */

const { emailLayout } = require('./emailTemplates');
const { currencySymbol } = require('./currency');

const BRAND_COLOR = '#635BFF';
const BASE_URL = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');
const DEFAULT_TZ = 'Asia/Kuala_Lumpur';

function ctaButton(label, url) {
  if (!url) return '';
  return `<div style="text-align:center;margin:24px 0 8px;">
      <a href="${url}" style="display:inline-block;background:${BRAND_COLOR};color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">${label}</a>
    </div>`;
}

function wrapTemplate(title, bodyContent, lang, branding, meta) {
  // meta(2026-10-22 «받는 자격» 설계) = { addressee, action, preheader, recipientName }.
  //   없으면 예전과 바이트 동일. 있으면 ②받는 분 띠 → ③제목 → ④할 일 블록 → 본문 순서 + 미리보기 줄 + 바닥글 한 줄.
  if (!meta) {
    const content = `
    <h2 style="color:#1A1A2E;font-size:20px;font-weight:600;margin:0 0 8px;">${title}</h2>
    ${bodyContent}`;
    return emailLayout(content, branding, lang);
  }
  const A = require('./notificationAddressee');
  const content = `
    ${A.addresseeBandHtml(meta.addressee, meta.recipientName, lang)}
    <h2 style="color:#1A1A2E;font-size:20px;font-weight:600;margin:0 0 12px;">${title}</h2>
    ${A.actionBlockHtml(meta.action, lang)}
    ${bodyContent}`;
  return emailLayout(content, branding, lang, {
    preheader: A.preheaderText(meta, lang),
    footerLine: A.footerLineHtml(meta.addressee, lang)
  });
}

/**
 * 템플릿 결과에 재렌더 메타데이터(_title/_body/_lang)를 포함.
 * notificationService 가 수신자별 branding 으로 재렌더할 수 있도록.
 *
 * non-enumerable 로 저장 → spread({...mail}) / JSON.stringify / nodemailer 직렬화에 노출되지 않음.
 * 직접 접근(mail._title)은 가능.
 * ⚠ spread 하면 사라진다 — 메타를 더할 땐 Object.assign(mail, {...}) 로(원본 유지).
 *
 * extra(2026-10-22) = { action, preheader } — 할 일 블록·미리보기 줄. 자격(_addressee)은 수신자마다
 * 다를 수 있어 호출부가 mailOptions 에 직접 싣는다(_brandingEntity 와 같은 자리).
 */
function withRenderMeta(result, title, body, lang, extra) {
  Object.defineProperty(result, '_title', { value: title, enumerable: false, writable: false, configurable: false });
  Object.defineProperty(result, '_body', { value: body, enumerable: false, writable: false, configurable: false });
  Object.defineProperty(result, '_lang', { value: lang, enumerable: false, writable: false, configurable: false });
  if (extra && extra.action) Object.defineProperty(result, '_action', { value: extra.action, enumerable: false, writable: false, configurable: false });
  if (extra && extra.preheader) Object.defineProperty(result, '_preheader', { value: extra.preheader, enumerable: false, writable: false, configurable: false });
  return result;
}

function infoRow(label, value) {
  return `
    <tr>
      <td style="padding: 10px 16px; font-size: 14px; color: #6B7280; border-bottom: 1px solid #E5E7EB; width: 35%;">${label}</td>
      <td style="padding: 10px 16px; font-size: 14px; color: #111827; border-bottom: 1px solid #E5E7EB;">${value}</td>
    </tr>`;
}

function infoTable(rows) {
  return `<table style="width: 100%; border-collapse: collapse; margin: 0 0 24px; border: 1px solid #E5E7EB; border-radius: 8px;">${rows}</table>`;
}

/**
 * New notice received
 */
function noticeReceivedEmail(notice, authorName, lang = 'en', timezone = DEFAULT_TZ, link = null) {
  const { getEmailText } = require('./i18n');
  const t = (key, params) => getEmailText(lang, key, params);

  const title = t('notice.heading');
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      ${t('notice.body')}
    </p>
    ${infoTable(
      infoRow(t('notice.postedBy'), authorName || 'Unknown') +
      infoRow(t('notice.priority'), notice.priority || 'Normal') +
      infoRow(t('notice.date'), new Date(notice.created_at || notice.createdAt).toLocaleDateString(lang === 'ko' ? 'ko-KR' : lang === 'zh' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: timezone }))
    )}
    <div style="color: #6B7280; font-size: 14px; margin: 0 0 24px; line-height: 1.6;">
      ${(notice.content || '').replace(/<[^>]*>/g, '').replace(/\n/g, '<br>').slice(0, 500)}${(notice.content || '').length > 500 ? '...' : ''}
    </div>
    ${ctaButton(t('notice.viewButton'), link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: t('notice.subject', { title: (notice.title || 'Untitled').slice(0, 60) }),
    html: wrapTemplate(title, body, lang),
    text: `${title}: ${notice.title}\n${t('notice.postedBy')}: ${authorName}\n\n${(notice.content || '').replace(/<[^>]*>/g, '').slice(0, 500)}`
  }, title, body, lang, { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * New comment on a notice or ticket
 */
function commentReceivedEmail(comment, entityTitle, commenterName, lang = 'en', link = null) {
  const { getEmailText } = require('./i18n');
  const t = (key, params) => getEmailText(lang, key, params);

  const title = t('comment.heading');
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      ${t('comment.commentedOn', { name: `<strong>${commenterName || 'Someone'}</strong>`, title: `<strong>${entityTitle || 'an item'}</strong>` })}
    </p>
    <div style="background: #F9FAFB; border-left: 4px solid #635BFF; padding: 16px; margin: 0 0 24px; border-radius: 0 8px 8px 0;">
      <p style="color: #374151; font-size: 14px; margin: 0;">
        ${(comment.content || '').replace(/<[^>]*>/g, '').replace(/\n/g, '<br>').slice(0, 500)}
      </p>
    </div>
    ${ctaButton(t('comment.viewButton'), link || `${BASE_URL}/pos/dashboard`)}`;

  return withRenderMeta({
    subject: t('comment.subject', { title: (entityTitle || 'item').slice(0, 50) }),
    html: wrapTemplate(title, body, lang),
    text: `${commenterName} → "${entityTitle}":\n\n${(comment.content || '').replace(/<[^>]*>/g, '').slice(0, 500)}`
  }, title, body, lang, { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * New inquiry/ticket received (for managers)
 */
function inquiryReceivedEmail(ticket, requesterName, link = null) {
  const title = 'New Inquiry';
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      A new inquiry has been submitted.
    </p>
    ${infoTable(
      infoRow('Subject', ticket.title || ticket.subject || 'No subject') +
      infoRow('From', requesterName || 'Unknown') +
      infoRow('Category', ticket.category || 'General') +
      infoRow('Priority', ticket.priority || 'Normal')
    )}
    <div style="color: #6B7280; font-size: 14px; margin: 0 0 24px; line-height: 1.6;">
      ${(ticket.description || ticket.content || '').replace(/<[^>]*>/g, '').replace(/\n/g, '<br>').slice(0, 500)}
    </div>
    ${ctaButton('Review Inquiry', link || `${BASE_URL}/pos/dashboard`)}`;

  return withRenderMeta({
    subject: `Reply to inquiry: ${(ticket.title || ticket.subject || 'No subject').slice(0, 50)}`,
    html: wrapTemplate(title, body),
    text: `New Inquiry from ${requesterName}\nSubject: ${ticket.title || ticket.subject}\nCategory: ${ticket.category}\n\n${(ticket.description || ticket.content || '').replace(/<[^>]*>/g, '').slice(0, 500)}`
  }, title, body, 'en', { action: { state: 'action', key: 'reply_inquiry' } });
}

/**
 * Inquiry reply received (for the requester)
 */
function inquiryRepliedEmail(ticket, reply, replierName, link = null) {
  const title = 'Inquiry Reply';
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      Your inquiry has received a reply.
    </p>
    ${infoTable(
      infoRow('Subject', ticket.title || ticket.subject || 'No subject') +
      infoRow('Replied by', replierName || 'Support')
    )}
    <div style="background: #F9FAFB; border-left: 4px solid #635BFF; padding: 16px; margin: 0 0 24px; border-radius: 0 8px 8px 0;">
      <p style="color: #374151; font-size: 14px; margin: 0;">
        ${(reply.content || '').replace(/<[^>]*>/g, '').replace(/\n/g, '<br>').slice(0, 500)}
      </p>
    </div>
    ${ctaButton('View Conversation', link || `${BASE_URL}/pos/dashboard`)}`;

  return withRenderMeta({
    subject: `New reply: ${(ticket.title || ticket.subject || 'Your inquiry').slice(0, 50)}`,
    html: wrapTemplate(title, body),
    text: `Reply to "${ticket.title || ticket.subject}" from ${replierName}:\n\n${(reply.content || '').replace(/<[^>]*>/g, '').slice(0, 500)}`
  }, title, body, 'en', { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * Inquiry received — fixed acknowledgement to the person who submitted a system inquiry
 * (2026-11-15 Irene «권고대로» · Fable 설계 .claude/fable-design-20261115-inquiry-autoreply-board.md §2-3).
 * 고정 문구만 — AI 가 쓴 답이 아니다. 고객이 쓴 제목·본문은 이스케이프해 인용한다.
 */
function inquiryAcknowledgedEmail(ticket, lang = 'en', link = null) {
  const { getEmailText } = require('./i18n');
  const t = (key, params) => getEmailText(lang, key, params);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = (v) => String(v || '').replace(/<[^>]*>/g, '');
  const subjectText = plain(ticket.subject || ticket.title).slice(0, 120);
  const message = plain(ticket.description).slice(0, 500);
  const number = ticket.ticketNumber || '';

  const title = t('inquiryAck.heading');
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 12px;">${esc(t('inquiryAck.intro'))}</p>
    <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 16px;">${esc(t('inquiryAck.promise'))}</p>
    ${infoTable(
      infoRow(esc(t('inquiryAck.number')), esc(number)) +
      infoRow(esc(t('inquiryAck.subjectLabel')), esc(subjectText))
    )}
    <div style="background: #F9FAFB; border-left: 4px solid #635BFF; padding: 16px; margin: 0 0 16px; border-radius: 0 8px 8px 0;">
      <p style="color: #6B7280; font-size: 13px; margin: 0 0 8px;"><strong>${esc(t('inquiryAck.yourMessage'))}</strong></p>
      <p style="color: #374151; font-size: 14px; margin: 0;">${esc(message).replace(/\n/g, '<br>')}</p>
    </div>
    <p style="color: #6B7280; font-size: 14px; margin: 0 0 24px;">${esc(t('inquiryAck.follow'))}</p>
    ${ctaButton(t('inquiryAck.viewButton'), link || `${BASE_URL}/pos/dashboard`)}`;

  return withRenderMeta({
    subject: t('inquiryAck.subject', { number }),
    html: wrapTemplate(title, body, lang),
    text: `${t('inquiryAck.intro')} ${t('inquiryAck.promise')}\n${t('inquiryAck.number')}: ${number}\n${t('inquiryAck.subjectLabel')}: ${subjectText}\n\n${message}\n\n${t('inquiryAck.follow')}`
  }, title, body, lang, { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * Ticket status changed
 */
function ticketStatusChangedEmail(ticket, newStatus, link = null) {
  const statusColors = {
    'open': '#3B82F6',
    'in_progress': '#F59E0B',
    'resolved': '#10B981',
    'closed': '#6B7280',
    'pending': '#F59E0B'
  };
  const color = statusColors[newStatus] || '#635BFF';
  const title = 'Ticket Status Update';

  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      A ticket status has been updated.
    </p>
    ${infoTable(
      infoRow('Subject', ticket.title || ticket.subject || 'No subject') +
      infoRow('New Status', `<span style="display: inline-block; padding: 4px 12px; background: ${color}20; color: ${color}; border-radius: 12px; font-weight: 600; font-size: 13px;">${newStatus}</span>`)
    )}
    ${ctaButton('View Ticket', link || `${BASE_URL}/pos/dashboard`)}`;

  return withRenderMeta({
    subject: `Ticket Update: ${(ticket.title || ticket.subject || 'Ticket').slice(0, 40)} - ${newStatus}`,
    html: wrapTemplate(title, body),
    text: `Ticket "${ticket.title || ticket.subject}" status changed to: ${newStatus}`
  }, title, body, 'en', { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * Invoice created notification (for restaurant admin/owner)
 */
function invoiceCreatedEmail(invoice, restaurantName, options = {}) {
  const tz = options.timezone || DEFAULT_TZ;
  const amount = `${currencySymbol(invoice.currency)} ${parseFloat(invoice.total_amount).toFixed(2)}`;
  // 마감일은 NULL 일 수 있다(외부 공급업체 — `models/Invoice.js` due_date 주석).
  // `new Date(null)` 은 1970 이라 가드 없이는 메일에 «Due Jan 1, 1970» 이 찍힌다. fmtDate 가 널이면 '—'.
  const dueDate = fmtDate(invoice.due_date, 'en', tz);
  const trialNotice = options.isTrial ? `
    <div style="background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 8px; padding: 16px; margin: 0 0 20px;">
      <p style="color: #065F46; font-size: 14px; font-weight: 600; margin: 0 0 6px;">
        You're currently on a free trial
      </p>
      <p style="color: #047857; font-size: 13px; margin: 0; line-height: 1.6;">
        No payment is required during your trial period. This invoice will become active after your trial ends.
      </p>
    </div>` : '';

  const title = 'New Invoice';
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      A new invoice has been issued for <strong>${restaurantName}</strong>.
    </p>
    ${trialNotice}
    ${infoTable(
      infoRow('Invoice No.', invoice.invoice_number) +
      infoRow('Amount', `<span style="color: #635BFF; font-weight: 700; font-size: 16px;">${amount}</span>`) +
      infoRow('Due Date', dueDate) +
      infoRow('Status', options.isTrial ? '<span style="color: #059669;">Trial Period</span>' : 'Pending')
    )}
    ${ctaButton(options.isTrial ? 'View Invoice' : 'View & Pay Invoice', options.link || `${BASE_URL}/login`)}`;

  // 2026-10-22 notification-addressee: 제목 = 할 일 동사 먼저 · 버튼 = 받는 자격 화면(호출부 options.link)
  return withRenderMeta({
    subject: options.isTrial
      ? `Invoice issued (free trial): ${invoice.invoice_number} · ${amount}`
      : `Pay invoice: ${invoice.invoice_number} · ${amount} · due ${dueDate}`,
    html: wrapTemplate(title, body),
    text: `New Invoice ${invoice.invoice_number}\nAmount: ${amount}\nDue: ${dueDate}\nRestaurant: ${restaurantName}`
  }, title, body, 'en', {
    action: options.isTrial ? { state: 'fyi', key: 'trial_no_payment' } : { state: 'action', key: 'pay_by_due', due: dueDate }
  });
}

/**
 * Invoice overdue reminder
 */
function invoiceOverdueEmail(invoice, restaurantName, options = {}) {
  const tz = options.timezone || DEFAULT_TZ;
  const amount = `${currencySymbol(invoice.currency)} ${parseFloat(invoice.total_amount).toFixed(2)}`;
  // 마감일은 NULL 일 수 있다(외부 공급업체 — `models/Invoice.js` due_date 주석).
  // `new Date(null)` 은 1970 이라 가드 없이는 메일에 «Due Jan 1, 1970» 이 찍힌다. fmtDate 가 널이면 '—'.
  const dueDate = fmtDate(invoice.due_date, 'en', tz);
  const title = 'Invoice Overdue';

  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      This is a reminder that the following invoice for <strong>${restaurantName}</strong> is overdue.
    </p>
    ${infoTable(
      infoRow('Invoice No.', invoice.invoice_number) +
      infoRow('Amount', `<span style="color: #EF4444; font-weight: 700; font-size: 16px;">${amount}</span>`) +
      infoRow('Due Date', `<span style="color: #EF4444;">${dueDate}</span>`) +
      infoRow('Status', '<span style="color: #EF4444; font-weight: 600;">Overdue</span>')
    )}
    ${ctaButton('Pay Now', options.link || `${BASE_URL}/login`)}`;

  return withRenderMeta({
    subject: `Pay now — overdue: ${invoice.invoice_number} · ${amount}`,
    html: wrapTemplate(title, body),
    text: `OVERDUE Invoice ${invoice.invoice_number}\nAmount: ${amount}\nDue: ${dueDate}\nRestaurant: ${restaurantName}`
  }, title, body, 'en', { action: { state: 'action', tone: 'urgent', key: 'pay_now_overdue' } });
}

/**
 * Invoice payment confirmed (for the issuer)
 */
function invoicePaidEmail(invoice, restaurantName, options = {}) {
  const amount = `${currencySymbol(invoice.currency)} ${parseFloat(invoice.total_amount).toFixed(2)}`;
  const title = 'Payment Confirmed';

  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      Payment has been confirmed for an invoice from <strong>${restaurantName}</strong>.
    </p>
    ${infoTable(
      infoRow('Invoice No.', invoice.invoice_number) +
      infoRow('Amount', `<span style="color: #10B981; font-weight: 700; font-size: 16px;">${amount}</span>`) +
      infoRow('Status', '<span style="color: #10B981; font-weight: 600;">Paid</span>')
    )}
    ${ctaButton('View Details', options.link || `${BASE_URL}/login`)}`;

  return withRenderMeta({
    subject: `Payment received: ${invoice.invoice_number} · ${amount} · ${restaurantName}`,
    html: wrapTemplate(title, body),
    text: `Payment Confirmed for Invoice ${invoice.invoice_number}\nAmount: ${amount}\nRestaurant: ${restaurantName}`
  }, title, body, 'en', { action: { state: 'fyi', key: 'no_action' } });
}

/**
 * Email Verification Email
 */
function emailVerificationEmail(fullName, verificationUrl) {
  const title = 'Email Verification';
  const body = `
    <p style="color: #374151; font-size: 16px; margin: 0 0 16px;">
      Hi ${fullName || 'there'},
    </p>
    <p style="color: #6B7280; font-size: 14px; margin: 0 0 24px; line-height: 1.6;">
      Please verify your email address to activate your account. Click the button below to complete verification.
    </p>
    ${ctaButton('Verify Email', verificationUrl)}
    <p style="color: #9CA3AF; font-size: 12px; margin: 24px 0 0; line-height: 1.6;">
      This link expires in 24 hours. If you didn't create an account, you can safely ignore this email.
    </p>`;

  return withRenderMeta({
    subject: 'Verify your email - PurpleHere',
    html: wrapTemplate(title, body),
    text: `Hi ${fullName},\n\nPlease verify your email: ${verificationUrl}\n\nThis link expires in 24 hours.`
  }, title, body, 'en');
}

/**
 * Contract expiry reminder — 발행자(internal team) 대상
 */
function contractExpiryIssuerEmail(contract, daysRemaining, lang = 'en', timezone = DEFAULT_TZ) {
  const { getEmailText } = require('./i18n');
  const t = (key, params) => getEmailText(lang, key, params);

  const isUrgent = daysRemaining <= 7;
  const endDate = new Date(contract.end_date).toLocaleDateString(lang === 'ko' ? 'ko-KR' : lang === 'zh' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: timezone });
  const contractUrl = `${BASE_URL}/pos/${contract.entity_type === 'brand' ? 'brand/franchise' : 'foodcourt/tenancy'}?id=${contract.id}`;
  const renewUrl = `${contractUrl}&action=renew`;

  const renewalLabel = contract.renewal_type === 'auto'
    ? t('contractExpiry.renewalAuto')
    : contract.renewal_type === 'none'
      ? t('contractExpiry.renewalNone')
      : t('contractExpiry.renewalManual');

  const banner = isUrgent
    ? `<div style="background:#FEE2E2;border-left:4px solid #DC2626;padding:14px 16px;border-radius:6px;margin:16px 0;">
         <div style="color:#991B1B;font-weight:600;font-size:15px;">⚠ ${daysRemaining} ${t('contractExpiry.daysRemaining')}</div>
       </div>`
    : `<div style="background:#FEF3C7;border-left:4px solid #F59E0B;padding:14px 16px;border-radius:6px;margin:16px 0;">
         <div style="color:#92400E;font-weight:600;font-size:15px;">${daysRemaining} ${t('contractExpiry.daysRemaining')}</div>
       </div>`;

  const title = t('contractExpiry.issuerHeading');
  const body = `
    <p style="color:#374151;font-size:15px;margin:0 0 16px;line-height:1.6;">${t('contractExpiry.issuerIntro')}</p>
    ${banner}
    ${infoTable(
      infoRow(t('contractExpiry.contractNumber'), contract.contract_number || '—') +
      infoRow(t('contractExpiry.applicantCompany'), contract.applicant_company_name || contract.applicant_contact_person || '—') +
      infoRow(t('contractExpiry.endDate'), endDate) +
      infoRow(t('contractExpiry.daysRemaining'), daysRemaining) +
      infoRow(t('contractExpiry.renewalPolicy'), renewalLabel)
    )}
    <div style="text-align:center;margin:24px 0;">
      <a href="${renewUrl}" style="display:inline-block;background:${BRAND_COLOR};color:#ffffff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:600;font-size:14px;margin:0 4px;">${t('contractExpiry.renewButton')}</a>
      <a href="${contractUrl}" style="display:inline-block;background:transparent;color:${BRAND_COLOR};padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:600;font-size:14px;border:1px solid ${BRAND_COLOR};margin:0 4px;">${t('contractExpiry.viewButton')}</a>
    </div>`;

  const subjectKey = isUrgent ? 'contractExpiry.issuerSubjectUrgent' : 'contractExpiry.issuerSubject';
  return withRenderMeta({
    subject: t(subjectKey, { number: contract.contract_number || contract.id, days: daysRemaining }),
    html: wrapTemplate(title, body, lang),
    text: `${title}\nContract ${contract.contract_number} expires on ${endDate} (${daysRemaining} days). ${contractUrl}`
  }, title, body, lang);
}

/**
 * Contract expiry reminder — 신청자(applicant) 대상
 */
function contractExpiryApplicantEmail(contract, daysRemaining, issuerName, lang = 'en', timezone = DEFAULT_TZ) {
  const { getEmailText } = require('./i18n');
  const t = (key, params) => getEmailText(lang, key, params);

  const endDate = new Date(contract.end_date).toLocaleDateString(lang === 'ko' ? 'ko-KR' : lang === 'zh' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: timezone });

  const title = t('contractExpiry.applicantHeading');
  const body = `
    <p style="color:#374151;font-size:15px;margin:0 0 16px;line-height:1.6;">${t('contractExpiry.applicantIntro', { issuer: issuerName || '—', date: endDate })}</p>
    ${infoTable(
      infoRow(t('contractExpiry.contractNumber'), contract.contract_number || '—') +
      infoRow(t('contractExpiry.endDate'), endDate) +
      infoRow(t('contractExpiry.daysRemaining'), daysRemaining)
    )}
    <p style="color:#6B7280;font-size:14px;margin:16px 0 0;line-height:1.6;">${t('contractExpiry.contactBody')}</p>`;

  return withRenderMeta({
    subject: t('contractExpiry.applicantSubject', { issuer: issuerName || '—', date: endDate }),
    html: wrapTemplate(title, body, lang),
    text: `${title}\nContract ${contract.contract_number} with ${issuerName} expires on ${endDate} (${daysRemaining} days).`
  }, title, body, lang);
}

/**
 * Supplier Contract Requested — sent to Supplier Admin
 */
function supplierContractRequestedEmail({ buyerName, buyerType, message, link }) {
  const title = 'New Contract Request';
  const safeMessage = (message || '').replace(/<[^>]*>/g, '').slice(0, 600);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      <strong>${buyerName || 'A buyer'}</strong> (${buyerType || 'buyer'}) has requested a supply contract with your company.
    </p>
    ${safeMessage ? `<div style="background:#F9FAFB;border-left:4px solid ${BRAND_COLOR};padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
      <p style="color:#374151;font-size:14px;margin:0;">${safeMessage}</p>
    </div>` : ''}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      Review the request and approve or reject it. On approval, please define payment terms (terms, invoice cycle, credit limit, currency).
    </p>
    ${ctaButton('Review Request', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Review contract request: ${buyerName || 'a buyer'}`,
    html: wrapTemplate(title, body, 'en'),
    text: `New contract request from ${buyerName || 'a buyer'} (${buyerType}). ${safeMessage ? '\n\n' + safeMessage : ''}`
  }, title, body, 'en', { action: { state: 'action', key: 'approve_or_reject_contract' } });
}

/**
 * Supplier Contract Approved — sent to Buyer
 */
function supplierContractApprovedEmail({ supplierName, paymentTerms, link }) {
  const title = 'Contract Approved';
  const pt = paymentTerms || {};
  const ptRows =
    infoRow('Payment Terms', pt.terms || '—') +
    infoRow('Invoice Cycle', pt.invoice_cycle || '—') +
    (pt.payment_due_day !== undefined && pt.payment_due_day !== null
      ? infoRow('Payment Due Day', String(pt.payment_due_day))
      : '') +
    (pt.credit_limit !== undefined && pt.credit_limit !== null
      ? infoRow('Credit Limit', `${pt.currency ? currencySymbol(pt.currency) : ''} ${pt.credit_limit}`.trim())
      : '') +
    (pt.currency ? infoRow('Currency', pt.currency) : '');

  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      Your contract request with <strong>${supplierName || 'the supplier'}</strong> has been approved.
    </p>
    ${infoTable(ptRows)}
    ${pt.notes ? `<div style="background:#F9FAFB;border-left:4px solid ${BRAND_COLOR};padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
      <p style="color:#374151;font-size:14px;margin:0;">${(pt.notes || '').replace(/<[^>]*>/g, '').slice(0, 500)}</p>
    </div>` : ''}
    ${ctaButton('View Contract', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Contract approved: ${supplierName || 'Supplier'}`,
    html: wrapTemplate(title, body, 'en'),
    text: `Contract approved by ${supplierName || 'supplier'}. Terms: ${pt.terms || ''} / ${pt.invoice_cycle || ''}.`
  }, title, body, 'en', { action: { state: 'result', tone: 'good', key: 'can_order_now' } });
}

/**
 * Supplier Contract Rejected — sent to Buyer
 */
function supplierContractRejectedEmail({ supplierName, reason, link }) {
  const title = 'Contract Request Rejected';
  const safeReason = (reason || '').replace(/<[^>]*>/g, '').slice(0, 600);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      Your contract request with <strong>${supplierName || 'the supplier'}</strong> has been rejected.
    </p>
    ${safeReason ? `<div style="background:#FEF2F2;border-left:4px solid #DC2626;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
      <p style="color:#991B1B;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
      <p style="color:#374151;font-size:14px;margin:0;">${safeReason}</p>
    </div>` : ''}
    ${ctaButton('View Details', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Contract request rejected: ${supplierName || 'Supplier'}`,
    html: wrapTemplate(title, body, 'en'),
    text: `Your contract request with ${supplierName || 'supplier'} was rejected.${safeReason ? '\nReason: ' + safeReason : ''}`
  }, title, body, 'en', { action: { state: 'result', tone: 'bad', key: 'no_action' } });
}

/**
 * Supplier Contract Terminated — sent to opposite party
 */
function supplierContractTerminatedEmail({ otherPartyName, terminatedBy, reason, link }) {
  const title = 'Contract Terminated';
  const safeReason = (reason || '').replace(/<[^>]*>/g, '').slice(0, 600);
  const actor = terminatedBy === 'buyer' ? 'The buyer'
    : terminatedBy === 'supplier' ? 'The supplier'
    : 'The system';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${actor} has terminated the supply contract with <strong>${otherPartyName || 'the other party'}</strong>.
    </p>
    ${safeReason ? `<div style="background:#FEF3C7;border-left:4px solid #F59E0B;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
      <p style="color:#92400E;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
      <p style="color:#374151;font-size:14px;margin:0;">${safeReason}</p>
    </div>` : ''}
    ${ctaButton('View Contract', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Contract terminated: ${otherPartyName || 'Supply Contract'}`,
    html: wrapTemplate(title, body, 'en'),
    text: `${actor} terminated the supply contract with ${otherPartyName || 'the other party'}.${safeReason ? '\nReason: ' + safeReason : ''}`
  }, title, body, 'en', { action: { state: 'result', tone: 'bad', key: 'no_action' } });
}

/**
 * Sprint 4 — Supply Chain Order Lifecycle templates
 */

function fmtMoney(amount, currency) {
  // 사람이 읽는 메일·문서다 — 코드(MYR)가 아니라 기호(RM). 저장·비교는 여전히 코드.
  const cur = currencySymbol(currency || 'MYR');
  const n = Number(amount || 0);
  return `${cur} ${n.toFixed(2)}`;
}

function fmtDate(date, lang = 'en', timezone = DEFAULT_TZ) {
  if (!date) return '—';
  try {
    const locale = lang === 'ko' ? 'ko-KR' : lang === 'zh' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-US';
    return new Date(date).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: timezone });
  } catch {
    return String(date);
  }
}


/**
 * 발주 품목 표 — 메일 본문에 내역을 싣는다.
 * 2026-08-28 Irene: "이메일에 내역이 다 나와야지. 굳이 들어가야만 보이면 불편하지."
 *   기존 발주 메일은 PO번호·구매자·총액·상태만 보내서, 받는 쪽이 화면에 들어가야 뭘 주문했는지 알 수 있었다.
 * ⚠ items 를 안 넘기면 **빈 문자열**을 반환한다 — 기존 호출부 계약 불변(안 넘기면 현행과 동일 출력).
 */
const PO_ITEMS_MAX = 20;
function poItemsTable(items, currency, poTotal, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const ti = (k) => getEmailText(lang, 'po.items.' + k);
  if (!Array.isArray(items) || items.length === 0) return '';
  const esc = (v) => String(v == null ? '' : v).replace(/[<>&"]/g, ch => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]
  )).slice(0, 160);
  const shown = items.slice(0, PO_ITEMS_MAX);
  const rest = items.length - shown.length;
  const rows = shown.map(it => {
    const qty = Number(it.quantity_ordered ?? it.quantity ?? 0);
    const unit = Number(it.unit_price ?? 0);
    const line = it.line_total != null ? Number(it.line_total) : qty * unit;
    return `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;color:#374151;font-size:13px;">${esc(it.name)}${it.spec && !it.qty_text ? `<div style="color:#6B7280;font-size:12px;">${esc(it.spec)}</div>` : ''}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;color:#374151;font-size:13px;text-align:right;white-space:nowrap;">${it.qty_text ? esc(it.qty_text) : `${qty}${it.unit ? ' ' + esc(it.unit) : ''}`}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;color:#374151;font-size:13px;text-align:right;white-space:nowrap;">${fmtMoney(unit, currency)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;color:#111827;font-size:13px;text-align:right;white-space:nowrap;font-weight:600;">${fmtMoney(line, currency)}</td>
      </tr>`;
  }).join('');
  const more = rest > 0
    ? `<tr><td colspan="4" style="padding:8px 10px;color:#6B7280;font-size:12px;">+ ${rest} more item(s) — see the full list in the order screen</td></tr>`
    : '';
  // 합계는 **발주서 총액(poTotal)** 을 우선한다 — 위 infoRow('Total') 과 어긋나면 받는 쪽이 혼란스럽다.
  // 상한(20줄)을 넘겨 일부만 보여줄 때도 합계는 전체 기준이어야 하므로 라인 합산은 폴백으로만 쓴다.
  const grand = (poTotal != null && !Number.isNaN(Number(poTotal)))
    ? Number(poTotal)
    : items.reduce((sum, it) => {
      const qty = Number(it.quantity_ordered ?? it.quantity ?? 0);
      const unit = Number(it.unit_price ?? 0);
      return sum + (it.line_total != null ? Number(it.line_total) : qty * unit);
    }, 0);
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;border:1px solid #E5E7EB;border-radius:6px;">
      <thead>
        <tr style="background:#F9FAFB;">
          <th align="left"  style="padding:8px 10px;color:#6B7280;font-size:12px;font-weight:600;">Item</th>
          <th align="right" style="padding:8px 10px;color:#6B7280;font-size:12px;font-weight:600;">Qty</th>
          <th align="right" style="padding:8px 10px;color:#6B7280;font-size:12px;font-weight:600;">Unit</th>
          <th align="right" style="padding:8px 10px;color:#6B7280;font-size:12px;font-weight:600;">Amount</th>
        </tr>
      </thead>
      <tbody>${rows}${more}</tbody>
      <tfoot>
        <tr style="background:#F9FAFB;">
          <td colspan="3" align="right" style="padding:10px;color:#374151;font-size:13px;font-weight:600;">Total</td>
          <td align="right" style="padding:10px;color:${BRAND_COLOR};font-size:14px;font-weight:700;white-space:nowrap;">${fmtMoney(grand, currency)}</td>
        </tr>
      </tfoot>
    </table>`;
}

/**
 * Seller Order Received — sent to Seller (Supplier/Brand/Foodcourt) when buyer submits PO.
 */
/**
 * 구매자가 수령을 확인했을 때 **판매자**에게 (2026-09-01 · Q6).
 *
 * 왜 필요한가: 판매자 재고는 "출고" 버튼에서만 빠진다. 그런데 운영 실측상 수령된 발주가
 * 전부 출고를 거치지 않고 구매자 쪽에서 먼저 수령 처리됐다 — 그래서 판매자 재고가
 * 한 번도 안 빠졌다. 구매자가 받았다는 사실을 판매자에게 알리고 출고 기록을 요청한다.
 * 이미 출고된 발주면 요청 없이 사실만 알린다.
 */
function buyerReceivedEmail({ buyerName, poNumber, total, currency, link, items, alreadyShipped, auto = false }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.buyerReceived.' + k, p);
  const safeBuyer = (buyerName || 'A buyer').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  // auto = 구매자가 3일 안에 안 눌러 서버가 완료(2026-10-30 po-auto-complete §2-4) — 배송 완료 뒤라 늘 «이미 배송됨»
  const statusText = auto ? t('autoCompleted') : alreadyShipped ? t('alreadyShipped') : t('needsShip');
  const statusColor = (auto || alreadyShipped) ? '#10B981' : '#F59E0B';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${auto ? t('bodyAuto', { buyer: safeBuyer, poNumber: safePo }) : t('body', { buyer: safeBuyer, poNumber: safePo })}
    </p>
    ${infoTable(
      infoRow(t('poNumber'), safePo) +
      infoRow(t('buyer'), safeBuyer) +
      infoRow(t('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      infoRow(t('status'), `<span style="color:${statusColor};font-weight:600;">${statusText}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${alreadyShipped ? t('hintShipped') : t('hintNeedsShip')}
    </p>
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos`)}`;

  // 2026-10-22: 재렌더 메타가 빠져 있었다(title·body 없이 불러 머리글 브랜딩·자격 띠가 안 붙었다).
  const title = auto ? t('headingAuto') : t('heading');
  return withRenderMeta({
    subject: t(auto ? 'subjectAuto' : alreadyShipped ? 'subjectShipped' : 'subject', { poNumber: safePo, buyer: safeBuyer }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, buyer: safeBuyer, total: money })
  }, title, body, lang, {
    action: (auto || alreadyShipped) ? { state: 'fyi', key: 'no_action' } : { state: 'action', key: 'record_dispatch' }
  });
}

/** 구매자가 주문보다 덜 받았다고 알림 — 판매자가 금액을 확인해야 한다 (2026-12-25 D63). lines = poShortClaim.shortLinesOf */
function shortClaimEmail({ buyerName, poNumber, lines, currency, link }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.shortClaim.' + k, p);
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // 본문은 이스케이프, 제목·글자판은 이름 그대로
  const buyerText = (buyerName || 'A buyer').toString().slice(0, 120);
  const poText = (poNumber || '—').toString().slice(0, 80);
  const buyer = esc(buyerText);
  const safePo = esc(poText);
  const qty = (n) => String(Math.round(Number(n) * 1000) / 1000);
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const th = (x, right) => `<th style="text-align:${right ? 'right' : 'left'};padding:8px;border-bottom:1px solid #E5E7EB;color:#6B7280;font-size:12px;">${x}</th>`;
  const td = (x, right) => `<td style="text-align:${right ? 'right' : 'left'};padding:8px;border-bottom:1px solid #F3F4F6;color:#374151;font-size:14px;">${x}</td>`;
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${t('body', { buyer, poNumber: safePo, count: lines.length })}</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 16px;">
      <tr>${th(t('item'))}${th(t('ordered'), true)}${th(t('received'), true)}${th(t('short'), true)}${th(t('reason'))}</tr>
      ${lines.map(l => `<tr>${td(esc(l.name || '—'))}${td(`${qty(l.ordered)} ${esc(l.unit || '')}`, true)}${td(qty(l.received), true)}${td(`<strong>${qty(l.short)}</strong>`, true)}${td(t(`reasons.${l.reason}`) + (l.note ? ` — ${esc(l.note)}` : ''))}</tr>`).join('')}
    </table>
    <p style="color:#374151;font-size:14px;margin:0 0 16px;">${t('amount', { amount: fmtMoney(total, currency) })}</p>
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">${t('hint')}</p>
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos`)}`;
  const title = t('heading');
  return withRenderMeta({
    subject: t('subject', { poNumber: poText, buyer: buyerText }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: poText, buyer: buyerText, count: lines.length })
  }, title, body, lang, { action: { state: 'action', key: 'review_changes' } });
}

/**
 * 배송 완료 뒤 3일 안에 «받았어요» 가 없어 서버가 완료했다 — **구매자**에게 (2026-10-30 po-auto-complete §2-4).
 * 재고는 이미 들어갔고, 빠지거나 상한 게 있으면 그 발주에서 반품을 요청하면 된다.
 */
function poAutoCompletedEmail({ sellerName, poNumber, total, currency, link, items, completedAt }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.autoCompleted.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading');
  const safeSeller = (sellerName || '—').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const safeAt = (completedAt || '').toString().slice(0, 60);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body', { poNumber: safePo, date: safeAt })}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(t('seller'), safeSeller) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      infoRow(ts('status'), `<span style="color:#10B981;font-weight:600;">${t('status')}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${t('hint')}
    </p>
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos/purchase-orders/history`)}`;

  return withRenderMeta({
    subject: t('subject', { poNumber: safePo }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, date: safeAt })
  }, title, body, lang, { action: { state: 'fyi', key: 'no_action' } });
}

function sellerOrderReceivedEmail({ buyerName, poNumber, total, currency, link, items, pickup = false }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading');
  const safeBuyer = (buyerName || 'A buyer').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body', { buyer: safeBuyer })}
    </p>
    ${infoTable(
      infoRow(t('poNumber'), safePo) +
      infoRow(t('buyer'), safeBuyer) +
      infoRow(t('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      (pickup ? infoRow(t('pickupLabel'), `<strong>${t('pickup')}</strong>`) : '') +
      infoRow(t('status'), `<span style="color:#F59E0B;font-weight:600;">${t('awaitingConfirmation')}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${t('hint')}
    </p>
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: t('subject', { poNumber: safePo, buyer: safeBuyer, total: money }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, buyer: safeBuyer, total: money })
  }, title, body, lang, { action: { state: 'action', key: 'confirm_or_reject_order' } });
}

/**
 * PO Approval Pending — sent to connected Owner when a restaurant PO awaits approval (2026-06-21).
 */
function poApprovalPendingEmail({ buyerName, poNumber, total, currency, link, items, directClaim }, lang = 'en') {
  const escClaim = (v) => String(v == null ? '' : v).slice(0, 300).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.approvalPending.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading');
  const safeBuyer = (buyerName || 'Your restaurant').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body', { buyer: safeBuyer })}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(ts('buyer'), safeBuyer) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      infoRow(ts('status'), `<span style="color:#F59E0B;font-weight:600;">${ts('awaitingConfirmation')}</span>`) +
      // 직원이 «이미 사 왔고 결제함» 으로 신고한 발주 (2026-11-30 po-approval-paid-flag §2-1 ④)
      (directClaim && directClaim.method
        ? infoRow(t('alreadyPaid'), escClaim(t(directClaim.kind === 'prepaid' ? 'alreadyPaidValuePrepaid' : 'alreadyPaidValue', {
          method: t('method_' + directClaim.method) || directClaim.method,
          name: directClaim.name || '—'
        })))
        : '')
    )}
    ${poItemsTable(items, currency, total, lang)}
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos/owner/po-approvals`)}`;

  return withRenderMeta({
    subject: t('subject', { poNumber: safePo, buyer: safeBuyer, total: money }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, total: money })
  }, title, body, lang, { action: { state: 'action', key: 'approve_or_reject_purchase' } });
}

/** 오너 승인 결과 → 작성자 «할 일» 블록 (2026-10-22 notification-addressee §5-1). */
function approvalResultAction({ approved, revoked, isExternal, discarded }, lang) {
  const { getEmailText } = require('./i18n');
  const r = (k) => getEmailText(lang, 'result.' + k);
  const a = (k) => getEmailText(lang, 'action.' + k);
  if (revoked) return { state: 'result', tone: 'bad', text: `${r('withdrawn')}. ${a('no_action')}` };
  if (!approved && discarded) return { state: 'result', tone: 'bad', text: `${r('rejected')}. ${a('no_action')}` };
  if (!approved) return { state: 'result', tone: 'bad', text: `${r('rejected')}. ${a('edit_and_resubmit')}` };
  if (isExternal) return { state: 'action', key: 'send_po_to_supplier' };
  return { state: 'result', tone: 'good', text: `${r('approved')}. ${a('dispatch_update_follows')}` };
}

/**
 * PO Approval Result — sent to the PO creator when the Owner approves or rejects (2026-06-21).
 */
/** 매장이 오너 공통 업체의 가격을 바꿔 다른 매장의 다음 발주 가격이 달라짐 → 오너에게 (2026-12-26) */
function sharedPriceChangedEmail({ supplierId, supplierName, productName, from, to, currency, changedBy, storeName, otherStores }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const { esc } = require('./notificationAddressee');
  const t = (k, p) => getEmailText(lang, 'po.sharedPriceChanged.' + k, p);
  const safe = (v) => esc(String(v == null ? '' : v).slice(0, 300));
  const change = `${fmtMoney(from, currency)} → ${fmtMoney(to, currency)}`;
  const title = t('heading');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${t('body')}</p>
    ${infoTable(
      infoRow(t('supplier'), safe(supplierName)) + infoRow(t('product'), safe(productName)) +
      infoRow(t('price'), `<strong>${change}</strong>`) + infoRow(t('changedBy'), `${safe(changedBy)} · ${safe(storeName)}`) +
      infoRow(t('otherStores'), safe((otherStores || []).join(', ')))
    )}
    ${ctaButton(t('cta'), `${BASE_URL}/pos/suppliers/directory/${Number(supplierId)}`)}`;
  return withRenderMeta({
    subject: t('subject', { product: String(productName || '').slice(0, 120), change }),
    html: wrapTemplate(title, body, lang),
    text: `${t('body')} ${supplierName} / ${productName}: ${change} (${changedBy}, ${storeName})`
  }, title, body, lang, { action: { state: 'fyi', text: t('action') } });
}

function poApprovalResultEmail({ poNumber, approved, revoked, reason, total, currency, link, items, isExternal, approverKind, discarded }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.approvalResult.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  // revoked = 오너가 승인을 되돌림(→ 다시 승인 대기, 2026-10-22 Fable 설계 owner-po-approval-revoke)
  const title = revoked ? t('headingRevoked') : approved ? t('headingApproved') : t('headingRejected');
  const money = fmtMoney(total, currency);
  const statusHtml = revoked
    ? `<span style="color:#F59E0B;font-weight:600;">${t('headingRevoked')}</span>`
    : approved
    ? `<span style="color:#10B981;font-weight:600;">${t('headingApproved')}</span>`
    : `<span style="color:#FF6B6B;font-weight:600;">${t('headingRejected')}</span>`;
  const reasonRow = (!approved && reason)
    ? infoRow(t('reason'), (reason || '').toString().slice(0, 300))
    : '';
  // 승인자가 브랜드 제너럴이면 «오너» 대신 그 이름을 쓰는 짝 문장(…Brand · 2026-12-30)
  const bodyKey = revoked ? (isExternal ? 'bodyRevokedExternal' : 'bodyRevoked') + (approverKind === 'brand' ? 'Brand' : '')
    : approved ? (isExternal ? 'bodyApprovedExternal' : 'bodyApproved') : discarded ? 'bodyRejectedRemoved' : 'bodyRejected';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t(bodyKey)}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      infoRow(ts('status'), statusHtml) +
      reasonRow
    )}
    ${poItemsTable(items, currency, total, lang)}
    ${ctaButton(t(discarded ? 'ctaStaging' : 'cta'), link || `${BASE_URL}/pos/purchase-orders/history`)}`;

  return withRenderMeta({
    subject: revoked ? t('subjectRevoked', { poNumber: safePo })
      : approved ? t('subjectApproved', { poNumber: safePo }) : t('subjectRejected', { poNumber: safePo }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, result: title })
  }, title, body, lang, { action: approvalResultAction({ approved, revoked, isExternal, discarded }, lang) });
}

/** 오너가 승인 대기 발주를 하나로 합침 → 번호가 사라진 발주의 작성자에게 (2027-01-01) */
function poMergedEmail({ fromNumbers, poNumber, total, currency, link, items }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.merged.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const params = { from: String(fromNumbers || '—').slice(0, 300), poNumber: String(poNumber || '—').slice(0, 80) };
  const title = t('heading');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${t('body', params)}</p>
    ${infoTable(
      infoRow(ts('poNumber'), params.poNumber) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${fmtMoney(total, currency)}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    ${ctaButton(getEmailText(lang, 'po.approvalResult.cta'), link || `${BASE_URL}/pos/purchase-orders/history`)}`;
  return withRenderMeta({
    subject: t('subject', params),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', params)
  }, title, body, lang, { action: { state: 'result', tone: 'good', text: getEmailText(lang, 'action.no_action') } });
}

/** 정기 발주 주기 글자 — «매주 월요일» 등 (메일·화면 같은 뜻). */
function poScheduleCadenceText({ frequency, weekday, day_of_month }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.schedule.' + k, p);
  if (frequency === 'monthly') return t('monthly', { day: day_of_month });
  const day = t('days.' + Number(weekday));
  return t(frequency === 'biweekly' ? 'biweekly' : 'weekly', { day });
}

/**
 * 정기 발주(Standing order) 메일 — 한 틀, kind 로 갈린다 (2026-10-22 Fable 설계 recurring-po §7).
 * kind: sent(가입 업체로 나감) · recorded(외부 구독 업체 — 기록만, 업체엔 안 보냄) · pending(오너 승인 대기) · failed · paused
 *       · approval(오너에게 틀 승인 요청) · approved · rejected
 */
function poScheduleEmail(kind, {
  scheduleName, sellerName, buyerName, poNumber, total, currency, items, reason, cadence, tolerance, link, approverKind
} = {}, lang = 'en') {
  const { getEmailText } = require('./i18n');
  // 승인자를 부르는 문장 5개만 브랜드 짝(…Brand)이 있다 (2026-12-30)
  const OWNER_KEYS = ['pendingSubject', 'pendingHeading', 'pendingBody', 'approvedBody', 'rejectedBody'];
  const t = (k, p) => getEmailText(lang, 'po.schedule.' + k + (approverKind === 'brand' && OWNER_KEYS.includes(k) ? 'Brand' : ''), p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const esc = (v, n) => String(v == null ? '' : v).slice(0, n).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const p = {
    schedule: esc(scheduleName || '—', 100), seller: esc(sellerName || '—', 120), buyer: esc(buyerName || '—', 120),
    poNumber: esc(poNumber || '—', 80), reason: esc(reason || '', 300),
    cadence: esc(cadence || '', 80), tolerance: tolerance == null ? 10 : Number(tolerance)
  };
  const title = t(kind + 'Heading');
  const hasPo = ['sent', 'recorded', 'pending'].includes(kind);
  const money = total != null ? fmtMoney(total, currency) : null;
  let rows = infoRow(t('schedule'), p.schedule) + infoRow(t('seller'), p.seller);
  if (cadence) rows += infoRow(t('cadence'), p.cadence);
  if (hasPo) rows += infoRow(ts('poNumber'), p.poNumber);
  if (money) rows += infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`);
  if (reason && ['failed', 'paused', 'rejected'].includes(kind)) rows += infoRow(t('reason'), p.reason);
  const ctaKey = kind === 'approval' ? 'ctaApprove' : hasPo ? 'ctaOrder' : 'ctaSchedules';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t(kind + 'Body', p)}
    </p>
    ${infoTable(rows)}
    ${Array.isArray(items) && items.length ? poItemsTable(items, currency, total, lang) : ''}
    ${link ? ctaButton(t(ctaKey), link) : ''}`;
  const action = kind === 'approval' ? { state: 'action', key: 'approve_or_reject_standing_order' }
    : kind === 'recorded' ? { state: 'action', key: 'confirm_receipt' }
    : (kind === 'failed' || kind === 'paused') ? { state: 'action', key: 'fix_and_resume_standing_order' }
    : { state: 'fyi', key: 'no_action' };
  return withRenderMeta({
    subject: t(kind + 'Subject', p),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { ...p, heading: title })
  }, title, body, lang, { action });
}

/**
 * 계정 없는 외부 공급업체에게 보내는 발주서 메일 (2026-08-30 신설).
 * 수신자 계정이 없어 언어 축이 없다 → 호출부가 'en' 을 넘긴다.
 */
function poExternalSendEmail({ buyerName, poNumber, total, currency, items }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.externalSend.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading');
  const safeBuyer = (buyerName || 'A buyer').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body', { buyer: safeBuyer })}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(ts('buyer'), safeBuyer) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${t('hint')}
    </p>`;

  return withRenderMeta({
    subject: t('subject', { poNumber: safePo, buyer: safeBuyer }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, buyer: safeBuyer, total: money })
  }, title, body, lang);
}

/**
 * 외부(솔루션 미가입) 공급업체에 보내는 **반품서** 메일 (2026-09-08).
 *
 * Irene: "외부공급업체는 발주처럼 왓츠앱 메일, pdf 로 보내게 해줘야지."
 *   외부 업체는 로그인이 없어 시스템에서 반품을 승인할 수 없다. 발주와 같은 모양으로
 *   **밖으로 보내고**, 시스템 기록은 구매자가 닫는다.
 * 품목표는 발주 메일과 같은 `poItemsTable` 을 쓴다 — 받는 쪽이 같은 서식을 본다.
 */
function returnExternalSendEmail({ buyerName, poNumber, total, currency, items }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'po.returnExternalSend.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading');
  const safeBuyer = (buyerName || 'A buyer').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body', { buyer: safeBuyer, poNumber: safePo })}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(ts('buyer'), safeBuyer) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${t('hint')}
    </p>`;

  return withRenderMeta({
    subject: t('subject', { poNumber: safePo, buyer: safeBuyer }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { poNumber: safePo, buyer: safeBuyer, total: money })
  }, title, body, lang);
}

/**
 * 구매자 발주 접수 확인메일 (2026-08-30 신설).
 * 그전까지 구매자에게는 아무 메일도 가지 않았다 — 판매자·오너만 받았다.
 * 처음부터 4언어 + 품목표 포함.
 */
function poBuyerConfirmEmail({ sellerName, poNumber, total, currency, link, items, isExternal }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  // 외부(앱 안 쓰는) 공급업체는 시스템이 발주를 보내지 않는다 — «보냈습니다» 대신 «보내 주세요» (2026-10-07)
  const x = isExternal ? 'External' : '';
  const t = (k, p) => getEmailText(lang, 'po.buyerConfirm.' + k, p);
  const ts = (k, p) => getEmailText(lang, 'po.sellerReceived.' + k, p);
  const title = t('heading' + x);
  const safeSeller = (sellerName || '—').toString().slice(0, 120);
  const safePo = (poNumber || '—').toString().slice(0, 80);
  const money = fmtMoney(total, currency);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      ${t('body' + x, { seller: safeSeller })}
    </p>
    ${infoTable(
      infoRow(ts('poNumber'), safePo) +
      infoRow(t('seller'), safeSeller) +
      infoRow(ts('total'), `<span style="color:${BRAND_COLOR};font-weight:700;">${money}</span>`) +
      infoRow(ts('status'), `<span style="color:#F59E0B;font-weight:600;">${isExternal ? t('statusExternal') : ts('awaitingConfirmation')}</span>`)
    )}
    ${poItemsTable(items, currency, total, lang)}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      ${t('hint' + x)}
    </p>
    ${ctaButton(t('cta'), link || `${BASE_URL}/pos/purchase-orders/history`)}`;

  return withRenderMeta({
    subject: t('subject' + x, { poNumber: safePo, seller: safeSeller }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback' + x, { poNumber: safePo, seller: safeSeller, total: money })
  }, title, body, lang, {
    action: isExternal ? { state: 'action', key: 'send_po_to_supplier' } : { state: 'fyi', key: 'dispatch_update_follows' }
  });
}

/**
 * Trade Invoice Created — sent to Buyer (Restaurant/Brand/Foodcourt) when supplier issues a trade invoice.
 */
function tradeInvoiceCreatedEmail({ sellerName, invoiceNumber, total, currency, dueDate, link, timezone }) {
  const tz = timezone || DEFAULT_TZ;
  const title = 'New Trade Invoice';
  const safeSeller = (sellerName || 'Your supplier').toString().slice(0, 120);
  const safeInv = (invoiceNumber || '—').toString().slice(0, 80);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      <strong>${safeSeller}</strong> has issued a new trade invoice for your purchase.
    </p>
    ${infoTable(
      infoRow('Invoice No.', safeInv) +
      infoRow('Supplier', safeSeller) +
      infoRow('Amount', `<span style="color:${BRAND_COLOR};font-weight:700;">${fmtMoney(total, currency)}</span>`) +
      infoRow('Due Date', fmtDate(dueDate, 'en', tz)) +
      infoRow('Status', '<span style="color:#F59E0B;font-weight:600;">Pending</span>')
    )}
    ${ctaButton('View Invoice', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Trade Invoice ${safeInv} - ${fmtMoney(total, currency)}`,
    html: wrapTemplate(title, body, 'en'),
    text: `Trade invoice ${safeInv} from ${safeSeller}. Amount: ${fmtMoney(total, currency)}. Due: ${fmtDate(dueDate, 'en', tz)}.`
  }, title, body, 'en');
}

/**
 * Trade Invoice Paid — sent to Seller when buyer settles a trade invoice.
 */
function tradeInvoicePaidEmail({ buyerName, invoiceNumber, total, currency, link }) {
  const title = 'Trade Invoice Paid';
  const safeBuyer = (buyerName || 'A buyer').toString().slice(0, 120);
  const safeInv = (invoiceNumber || '—').toString().slice(0, 80);
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      <strong>${safeBuyer}</strong> has paid trade invoice <strong>${safeInv}</strong>.
    </p>
    ${infoTable(
      infoRow('Invoice No.', safeInv) +
      infoRow('Buyer', safeBuyer) +
      infoRow('Amount', `<span style="color:#10B981;font-weight:700;">${fmtMoney(total, currency)}</span>`) +
      infoRow('Status', '<span style="color:#10B981;font-weight:600;">Paid</span>')
    )}
    ${ctaButton('View Details', link || `${BASE_URL}/pos`)}`;

  return withRenderMeta({
    subject: `Payment Received: ${safeInv} - ${fmtMoney(total, currency)}`,
    html: wrapTemplate(title, body, 'en'),
    text: `${safeBuyer} paid trade invoice ${safeInv}. Amount: ${fmtMoney(total, currency)}.`
  }, title, body, 'en');
}

/**
 * Monthly SOA — sent to Buyer for monthly_soa contracts. Aggregates last month's invoices.
 */
function monthlySoaEmail({ sellerName, month, dueInDays, invoices = [], totalDue, currency, dueDate, link, timezone, isExternal = false }) {
  const tz = timezone || DEFAULT_TZ;
  const title = 'Monthly Statement of Account';
  const safeSeller = (sellerName || 'Your supplier').toString().slice(0, 120);
  const safeMonth = (month || '—').toString().slice(0, 40);
  // 「며칠 안에」 — 발행일과 마감일의 차를 호출부가 계산해 넘긴다(새 설정 칸을 만들지 않는다).
  const days = Number.isFinite(Number(dueInDays)) ? Math.max(0, Math.round(Number(dueInDays))) : null;
  const dueLine = days === null
    ? fmtDate(dueDate, 'en', tz)
    : `${fmtDate(dueDate, 'en', tz)} <span style="color:#6B7280;">(within ${days} day${days === 1 ? '' : 's'})</span>`;

  const rowsHtml = (invoices || []).slice(0, 50).map(inv => `
    <tr>
      <td style="padding:8px 12px;font-size:13px;color:#111827;border-bottom:1px solid #E5E7EB;">${(inv.invoice_number || '—').toString().slice(0, 60)}</td>
      <td style="padding:8px 12px;font-size:13px;color:#6B7280;border-bottom:1px solid #E5E7EB;">${fmtDate(inv.created_at || inv.createdAt, 'en', tz)}</td>
      <td style="padding:8px 12px;font-size:13px;color:#111827;border-bottom:1px solid #E5E7EB;text-align:right;">${fmtMoney(inv.total_amount, inv.currency || currency)}</td>
    </tr>`).join('');

  const invoicesTable = `
    <table style="width:100%;border-collapse:collapse;margin:0 0 24px;border:1px solid #E5E7EB;border-radius:8px;">
      <thead>
        <tr style="background:#F9FAFB;">
          <th style="padding:10px 12px;font-size:12px;color:#374151;text-align:left;border-bottom:1px solid #E5E7EB;">Invoice</th>
          <th style="padding:10px 12px;font-size:12px;color:#374151;text-align:left;border-bottom:1px solid #E5E7EB;">Date</th>
          <th style="padding:10px 12px;font-size:12px;color:#374151;text-align:right;border-bottom:1px solid #E5E7EB;">Amount</th>
        </tr>
      </thead>
      <tbody>${rowsHtml || `<tr><td colspan="3" style="padding:14px;color:#6B7280;text-align:center;font-size:13px;">No invoices in this period.</td></tr>`}</tbody>
    </table>`;

  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      Your monthly statement of account from <strong>${safeSeller}</strong> for <strong>${safeMonth}</strong> is ready.
    </p>
    ${isExternal ? `<p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">
      This statement was prepared automatically from your order records. Compare it with the SOA the supplier sent you.
    </p>` : ''}
    ${infoTable(
      infoRow('Supplier', safeSeller) +
      infoRow('Period', safeMonth) +
      infoRow('Invoices', String((invoices || []).length)) +
      infoRow('Total Due', `<span style="color:${BRAND_COLOR};font-weight:700;font-size:16px;">${fmtMoney(totalDue, currency)}</span>`) +
      infoRow('Due Date', dueLine)
    )}
    ${invoicesTable}
    ${ctaButton('View SOA & Pay', link || `${BASE_URL}/login`)}`;

  return withRenderMeta({
    subject: isExternal
      ? `Compare statement: ${safeSeller} · ${safeMonth} · ${fmtMoney(totalDue, currency)}`
      : `Pay statement: ${safeSeller} · ${safeMonth} · ${fmtMoney(totalDue, currency)}`,
    html: wrapTemplate(title, body, 'en'),
    text: `Monthly statement from ${safeSeller} for ${safeMonth}. Invoices: ${(invoices || []).length}. Total due: ${fmtMoney(totalDue, currency)}. Please pay by ${fmtDate(dueDate, 'en', tz)}${days === null ? '' : ` (within ${days} day${days === 1 ? '' : 's'})`}.`
  }, title, body, 'en', {
    action: isExternal ? { state: 'action', key: 'compare_statement' } : { state: 'action', key: 'pay_statement', due: fmtDate(dueDate, 'en', tz) }
  });
}

/**
 * 미결제 청구서 독촉 — 판매자(브랜드·푸드코트·공급업체)가 구매자에게 (2026-10-22 notification-addressee §5-3).
 * 예전엔 세 라우트가 같은 맨 <p> 3줄을 각자 만들었다(틀·할 일 칸 없음). 문구는 그대로 옮겼다.
 */
function unpaidReminderEmail({ sellerName, count, totalDue, currency, link }) {
  const safeSeller = (sellerName || 'Your supplier').toString().slice(0, 120);
  const n = Number(count) || 0;
  const money = fmtMoney(totalDue, currency);
  const title = 'Payment Reminder';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">
      This is a friendly reminder that you have <strong>${n} unpaid invoice${n === 1 ? '' : 's'}</strong> from <strong>${safeSeller}</strong>.
    </p>
    ${infoTable(
      infoRow('From', safeSeller) +
      infoRow('Unpaid invoices', String(n)) +
      infoRow('Total due', `<span style="color:${BRAND_COLOR};font-weight:700;font-size:16px;">${money}</span>`)
    )}
    ${ctaButton('View & Pay Invoices', link || `${BASE_URL}/login`)}`;
  return withRenderMeta({
    subject: `Reminder — pay ${n} invoice${n === 1 ? '' : 's'}: ${safeSeller} · ${money}`,
    html: wrapTemplate(title, body, 'en'),
    text: `You have ${n} unpaid invoice${n === 1 ? '' : 's'} from ${safeSeller}. Total due: ${money}.`
  }, title, body, 'en', { action: { state: 'action', key: 'settle_unpaid' } });
}

// ═══════════════════════════════════════════════════════════════
// Phase 3 — Referral Program emails (7 events)
// ═══════════════════════════════════════════════════════════════

function fmtRefMoney(amount, currency) {
  const a = parseFloat(amount) || 0;
  if (currency === 'KRW' || currency === 'JPY' || currency === 'VND') {
    return `${currencySymbol(currency)} ${Math.round(a).toLocaleString()}`;
  }
  return `${currencySymbol(currency)} ${a.toFixed(2)}`;
}

// 1. RP welcome — sent on referral-signup
function referralPartnerWelcomeEmail({ fullName, referralCode }) {
  const dashboardUrl = `${BASE_URL}/referral/dashboard`;
  const shareUrl = `${BASE_URL}/signup?ref=${referralCode}`;
  const title = 'Welcome to the Purple Referral Program';
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${fullName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">You're now a Purple Referral Partner. Earn <strong>15% recurring commission</strong> on every PurpleHere subscription you bring in — and your referral gets <strong>20% off their first month</strong>.</p>
    <div style="background:#F1F0FF;border-radius:8px;padding:18px;margin:0 0 20px;">
      <div style="font-size:11px;font-weight:600;color:#6B7C93;letter-spacing:0.4px;text-transform:uppercase;">Your code</div>
      <div style="font-family:'SFMono-Regular',Menlo,monospace;font-size:22px;font-weight:700;color:${BRAND_COLOR};margin:6px 0;">${referralCode}</div>
      <div style="font-size:13px;color:#0A2540;word-break:break-all;">${shareUrl}</div>
    </div>
    ${ctaButton('Open dashboard', dashboardUrl)}`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 2. Referrer notified that someone signed up using their code
function referredSignupEmail({ referrerName, referredBusiness, referredRole }) {
  const dashboardUrl = `${BASE_URL}/referral/dashboard`;
  const title = `New referral: ${referredBusiness}`;
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${referrerName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">Good news — <strong>${referredBusiness}</strong> just signed up using your referral code as a ${referredRole || 'PurpleHere user'}.</p>
    <p style="margin:0 0 16px;color:#6B7C93;font-size:14px;">You'll start earning a 15% commission as soon as their first paid invoice clears.</p>
    ${ctaButton('See your referrals', dashboardUrl)}`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 3. Commission credited — sent when referrer's wallet receives credit
function commissionCreditedEmail({ referrerName, referredBusiness, amount, currency, invoiceNumber }) {
  const walletUrl = `${BASE_URL}/referral/wallet`;
  const title = `+ ${fmtRefMoney(amount, currency)} commission credited`;
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${referrerName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">${referredBusiness || 'Your referral'} paid an invoice — your commission has been credited.</p>
    ${infoTable(
      infoRow('Amount', `<span style="color:#10B981;font-weight:700;">+ ${fmtRefMoney(amount, currency)}</span>`) +
      (invoiceNumber ? infoRow('Invoice', invoiceNumber) : '') +
      (referredBusiness ? infoRow('From', referredBusiness) : '')
    )}
    <p style="margin:18px 0 0;color:#6B7C93;font-size:13px;">Apply your balance at checkout when paying any PurpleHere invoice, or request a payout once you reach the minimum.</p>
    <div style="margin-top:16px;">${ctaButton('Open wallet', walletUrl)}</div>`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 4. Admin notified — partner submitted a payout request
function payoutRequestedAdminEmail({ partnerName, amount, currency, bank }) {
  const adminUrl = `${BASE_URL}/pos/admin/referrals?tab=payouts`;
  const title = `Payout request: ${partnerName} — ${fmtRefMoney(amount, currency)}`;
  const body = `
    <p style="margin:0 0 16px;"><strong>${partnerName}</strong> has requested a payout.</p>
    ${infoTable(
      infoRow('Amount', `<strong>${fmtRefMoney(amount, currency)}</strong>`) +
      (bank?.bank_name ? infoRow('Bank', bank.bank_name) : '') +
      (bank?.bank_account_number ? infoRow('Account #', bank.bank_account_number) : '') +
      (bank?.bank_account_holder ? infoRow('Holder', bank.bank_account_holder) : '')
    )}
    <div style="margin-top:18px;">${ctaButton('Review in admin', adminUrl)}</div>`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 5. Partner notified — payout approved
function payoutApprovedEmail({ partnerName, amount, currency }) {
  const url = `${BASE_URL}/referral/wallet`;
  const title = `Payout approved: ${fmtRefMoney(amount, currency)}`;
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${partnerName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">Your payout request of <strong>${fmtRefMoney(amount, currency)}</strong> has been approved. Funds will be transferred to your bank account shortly.</p>
    ${ctaButton('Track in wallet', url)}`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 6. Partner notified — payout marked paid
function payoutPaidEmail({ partnerName, amount, currency, transactionReference }) {
  const url = `${BASE_URL}/referral/wallet`;
  const title = `Payout sent: ${fmtRefMoney(amount, currency)}`;
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${partnerName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">Your payout of <strong>${fmtRefMoney(amount, currency)}</strong> has been transferred. It should appear in your account within 1–3 business days.</p>
    ${transactionReference ? infoTable(infoRow('Transaction reference', transactionReference)) : ''}
    <div style="margin-top:18px;">${ctaButton('See payout history', url)}</div>`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// 7. Partner notified — payout rejected (wallet refunded)
function payoutRejectedEmail({ partnerName, amount, currency, reason }) {
  const url = `${BASE_URL}/referral/wallet`;
  const title = `Payout request not approved`;
  const body = `
    <p style="margin:0 0 12px;">Hi <strong>${partnerName || 'there'}</strong>,</p>
    <p style="margin:0 0 16px;">Your payout request of <strong>${fmtRefMoney(amount, currency)}</strong> was not approved. The amount has been returned to your wallet — you can request again with corrected details.</p>
    ${reason ? `<div style="background:#FEF2F2;border-left:4px solid #DC2626;padding:14px 16px;border-radius:0 8px 8px 0;margin:16px 0;font-size:14px;color:#0A2540;"><strong>Reason</strong><br>${reason}</div>` : ''}
    ${ctaButton('Open wallet', url)}`;
  return withRenderMeta(
    { subject: title, html: wrapTemplate(title, body) },
    title, body, 'en'
  );
}

// ────────────────────────────────────────────────────────────────────────────
// 역할 추가 요청 (멀티 로그인 v1.3, 2026-10-05) — 수신자 preferred_language 팩토리로 부른다.
// 사람이 입력한 값(이름·메시지·사유)은 전부 escape 한다.
// ────────────────────────────────────────────────────────────────────────────
function escHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const CONTEXT_ROLE_KEY = {
  'Staff': 'staff', 'Restaurant Admin': 'storeAdmin', 'Restaurant Owner': 'storeOwner', 'Brand Manager': 'brandManager'
};
function contextRoleLabel(role, lang) {
  const { getEmailText } = require('./i18n');
  const k = CONTEXT_ROLE_KEY[role];
  return k ? getEmailText(lang, 'contextRequest.roles.' + k) : String(role || '');
}

function contextRequestReceivedEmail({ requesterName, requesterEmail, role, targetName, message, link }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'contextRequest.received.' + k, p);
  const who = escHtml((requesterName || requesterEmail || '—').toString().slice(0, 120));
  const target = escHtml((targetName || '—').toString().slice(0, 160));
  const roleLabel = escHtml(contextRoleLabel(role, lang));
  const title = t('heading');
  const msgRow = message ? infoRow(t('message'), escHtml(String(message).slice(0, 500))) : '';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${t('body', { requester: `<strong>${who}</strong>` })}</p>
    ${infoTable(
      infoRow(t('requester'), `${who}${requesterEmail ? ` (${escHtml(requesterEmail)})` : ''}`) +
      infoRow(t('role'), roleLabel) +
      infoRow(t('target'), target) +
      msgRow
    )}
    ${ctaButton(t('cta'), link)}`;
  return withRenderMeta({
    subject: t('subject', { role: contextRoleLabel(role, lang), target: (targetName || '—').toString().slice(0, 160) }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { requester: requesterName || requesterEmail || '—', role: contextRoleLabel(role, lang), target: targetName || '—' })
  }, title, body, lang);
}

function contextRequestResultEmail({ approved, role, targetName, note, link }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'contextRequest.result.' + k, p);
  const target = escHtml((targetName || '—').toString().slice(0, 160));
  const roleLabel = escHtml(contextRoleLabel(role, lang));
  const title = approved ? t('headingApproved') : t('headingRejected');
  const statusHtml = approved
    ? `<span style="color:#10B981;font-weight:600;">${t('headingApproved')}</span>`
    : `<span style="color:#EF4444;font-weight:600;">${t('headingRejected')}</span>`;
  const noteRow = (!approved && note) ? infoRow(t('reason'), escHtml(String(note).slice(0, 300))) : '';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${approved ? t('bodyApproved') : t('bodyRejected')}</p>
    ${infoTable(
      infoRow(t('role'), roleLabel) +
      infoRow(t('target'), target) +
      infoRow(t('status'), statusHtml) +
      noteRow
    )}
    ${ctaButton(t('cta'), link)}`;
  const subjParams = { role: contextRoleLabel(role, lang), target: (targetName || '—').toString().slice(0, 160) };
  return withRenderMeta({
    subject: approved ? t('subjectApproved', subjParams) : t('subjectRejected', subjParams),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { ...subjParams, result: title })
  }, title, body, lang);
}

// v1.4 초대(.claude/fable-design-20261016-link-existing-account-staff.md §5.6) — 매장 관리자 → 기존 계정.
function contextInviteReceivedEmail({ inviterName, targetName, permissionCount, message, link, role = 'Staff' }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'contextInvite.received.' + k, p);
  const who = escHtml((inviterName || '—').toString().slice(0, 120));
  const target = escHtml((targetName || '—').toString().slice(0, 160));
  // 문구 묶음: Staff / 브랜드 매니저(2026-11-24 — 여러 브랜드면 targetName 이 이름 나열) / 그 밖(매장 관리자)
  const isBM = role === 'Brand Manager';
  const sfx = role === 'Staff' ? '' : (isBM ? 'BrandManager' : 'Admin');
  const title = isBM ? t('headingBrandManager') : t('heading');
  const msgRow = message ? infoRow(t('message'), escHtml(String(message).slice(0, 300))) : '';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${t('body' + sfx, { inviter: `<strong>${who}</strong>`, target: `<strong>${target}</strong>` })}</p>
    ${infoTable(
      infoRow(isBM ? t('targetBrand') : t('target'), target) +
      infoRow(t('role'), escHtml(contextRoleLabel(role, lang))) +
      ((role === 'Staff' || isBM) ? infoRow(t('permissions'), escHtml(String(Number(permissionCount) || 0))) : '') +
      msgRow
    )}
    <p style="color:#6B7280;font-size:14px;margin:0 0 16px;">${isBM ? t('hintBrandManager') : t('hint')}</p>
    ${ctaButton(t('cta'), link)}`;
  return withRenderMeta({
    subject: t('subject' + sfx, { target: (targetName || '—').toString().slice(0, 160) }),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback' + sfx, { inviter: inviterName || '—', target: targetName || '—' })
  }, title, body, lang);
}

function contextInviteResultEmail({ accepted, inviteeName, targetName, note, link }, lang = 'en') {
  const { getEmailText } = require('./i18n');
  const t = (k, p) => getEmailText(lang, 'contextInvite.result.' + k, p);
  const who = escHtml((inviteeName || '—').toString().slice(0, 160));
  const target = escHtml((targetName || '—').toString().slice(0, 160));
  const title = accepted ? t('headingAccepted') : t('headingDeclined');
  const statusHtml = accepted
    ? `<span style="color:#10B981;font-weight:600;">${t('headingAccepted')}</span>`
    : `<span style="color:#EF4444;font-weight:600;">${t('headingDeclined')}</span>`;
  const noteRow = (!accepted && note) ? infoRow(t('reason'), escHtml(String(note).slice(0, 300))) : '';
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${accepted ? t('bodyAccepted', { who: `<strong>${who}</strong>` }) : t('bodyDeclined', { who: `<strong>${who}</strong>` })}</p>
    ${infoTable(
      infoRow(t('invitee'), who) +
      infoRow(t('target'), target) +
      infoRow(t('status'), statusHtml) +
      noteRow
    )}
    ${ctaButton(t('cta'), link)}`;
  const subjParams = { who: (inviteeName || '—').toString().slice(0, 160), target: (targetName || '—').toString().slice(0, 160) };
  return withRenderMeta({
    subject: accepted ? t('subjectAccepted', subjParams) : t('subjectDeclined', subjParams),
    html: wrapTemplate(title, body, lang),
    text: t('textFallback', { ...subjParams, result: title })
  }, title, body, lang);
}

module.exports = {
  wrapTemplate,
  withRenderMeta,
  ctaButton,
  noticeReceivedEmail,
  commentReceivedEmail,
  inquiryReceivedEmail,
  inquiryRepliedEmail,
  inquiryAcknowledgedEmail,
  ticketStatusChangedEmail,
  invoiceCreatedEmail,
  invoiceOverdueEmail,
  invoicePaidEmail,
  emailVerificationEmail,
  contractExpiryIssuerEmail,
  contractExpiryApplicantEmail,
  supplierContractRequestedEmail,
  supplierContractApprovedEmail,
  supplierContractRejectedEmail,
  supplierContractTerminatedEmail,
  // Sprint 4 — Supply Chain Order Lifecycle
  sellerOrderReceivedEmail,
  buyerReceivedEmail,
  shortClaimEmail,
  poAutoCompletedEmail,
  poApprovalPendingEmail,
  poApprovalResultEmail,
  poMergedEmail,
  sharedPriceChangedEmail,
  poBuyerConfirmEmail,
  poScheduleEmail,
  poScheduleCadenceText,
  poExternalSendEmail,
  returnExternalSendEmail,
  tradeInvoiceCreatedEmail,
  tradeInvoicePaidEmail,
  monthlySoaEmail,
  unpaidReminderEmail,
  // Phase 3 — Referral Program
  referralPartnerWelcomeEmail,
  referredSignupEmail,
  commissionCreditedEmail,
  payoutRequestedAdminEmail,
  payoutApprovedEmail,
  payoutPaidEmail,
  payoutRejectedEmail,
  // 역할 추가 요청 (v1.3)
  contextRequestReceivedEmail,
  contextRequestResultEmail,
  contextInviteReceivedEmail,
  contextInviteResultEmail
};
