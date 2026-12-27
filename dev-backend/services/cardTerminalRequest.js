/**
 * GHL 카드단말기 신청 — 공개 화면(/card-terminal)과 매장 설정(결제 › 카드)이 같이 쓰는 한 곳.
 * 설계: .claude/fable-design-20261227-ghl-apply-route.md §5
 *
 * 저장은 contact_inquiries 하나(inquiry_type=card_terminal) — 새 표·새 관리자 화면을 만들지 않는다.
 * 문구 규칙: 확인 안 된 것(인증·제휴·수수료·기간)은 메일에도 쓰지 않는다.
 */
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const ContactInquiry = require('../models/ContactInquiry');
const Restaurant = require('../models/Restaurant');
const { sanitizeString } = require('../middleware/validation');
const { sendPlatformEmail } = require('../utils/emailService');
const { sendNotificationBatch, getSystemAdminIds } = require('../utils/notificationService');
const { emailLayout, getLogoAttachment } = require('../utils/emailTemplates');
const { getEmailText } = require('../utils/i18n');
const { escapeHtml, escapeHtmlMultiline } = require('../utils/htmlEscape');

const CHOICES = {
  counters: ['1', '2', '3', '4+'],
  device: ['android', 'windows', 'not_yet'],
  current_terminal: ['none', 'ghl', 'other'],
  uses_purplehere: ['yes', 'trial', 'no'],
};
const LANGS = ['en', 'ko', 'zh', 'ms'];
const OPEN_STATUSES = ['new', 'in_progress'];

class RequestError extends Error {
  constructor(status, code, message, data) { super(message); this.status = status; this.code = code; this.data = data; }
}
const bad = (field, message) => new RequestError(400, 'VALIDATION_ERROR', message, { field });

/** 한 줄 글자 칸 — 글자가 아니거나 너무 길면 400. 줄바꿈은 칸 하나로(메일 제목·표가 깨지지 않게). */
function text(body, field, max, required) {
  const raw = body[field];
  if (raw != null && typeof raw !== 'string') throw bad(field, `${field} must be text`);
  const v = sanitizeString((raw || '').replace(/[\r\n\t]+/g, ' '));
  if (required && !v) throw bad(field, `${field} is required`);
  if (v.length > max) throw bad(field, `${field} must be ${max} characters or less`);
  return v || null;
}
function choice(body, field, required) {
  const v = body[field];
  if (v == null || v === '') { if (required) throw bad(field, `${field} is required`); return null; }
  if (typeof v !== 'string' || !CHOICES[field].includes(v)) throw bad(field, `${field} is not a valid choice`);
  return v;
}

/** 입력 검사. mode='store' 면 매장 이름·지역·사용 여부는 받지 않는다(서버가 채움). */
function parse(body, mode) {
  const b = body && typeof body === 'object' ? body : {};
  const isPublic = mode === 'public';
  const email = text(b, 'email', 255, true);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('email', 'Invalid email format');
  const phone = text(b, 'phone', 50, true);
  if (phone.replace(/\D/g, '').length < 7) throw bad('phone', 'Invalid phone number');
  if (b.note != null && typeof b.note !== 'string') throw bad('note', 'note must be text');
  const note = sanitizeString(b.note || '');
  if (note.length > 1000) throw bad('note', 'note must be 1000 characters or less');
  const current = choice(b, 'current_terminal', false);
  return {
    name: text(b, 'name', 100, true),
    email,
    phone,
    outlet_name: isPublic ? text(b, 'outlet_name', 255, true) : null,
    city: isPublic ? text(b, 'city', 120, true) : null,
    counters: choice(b, 'counters', true),
    device: choice(b, 'device', false),
    current_terminal: current,
    current_terminal_model: current && current !== 'none' ? text(b, 'current_terminal_model', 120, false) : null,
    uses_purplehere: isPublic ? choice(b, 'uses_purplehere', true) : 'yes',
    note: note || null,
    lang: LANGS.includes(b.lang) ? b.lang : 'en',
  };
}

const VALUE_EN = {
  device: { android: 'Android tablet', windows: 'Windows PC', not_yet: 'No device yet' },
  current_terminal: { none: 'None', ghl: 'GHL', other: 'Other provider' },
  uses_purplehere: { yes: 'Yes', trial: 'On trial', no: 'Not yet' },
};

/** 관리자가 보는 영어 줄 — 문의함 본문·관리자 메일이 같은 줄을 쓴다. */
function summaryRows(r, restaurantId) {
  const terminal = r.current_terminal
    ? VALUE_EN.current_terminal[r.current_terminal] + (r.current_terminal_model ? ` — ${r.current_terminal_model}` : '') : null;
  return [
    ['Outlet', restaurantId ? `${r.outlet_name} (#${restaurantId})` : r.outlet_name],
    ['City / area', r.city],
    ['Counters', r.counters],
    ['Counter device', r.device && VALUE_EN.device[r.device]],
    ['Current card terminal', terminal],
    ['Using PurpleHere', VALUE_EN.uses_purplehere[r.uses_purplehere]],
    ['Note', r.note],
  ].filter(([, v]) => v);
}

const TD = 'padding:10px 16px;font-size:14px;border-bottom:1px solid #E5E7EB;';
const table = (rows) => `<table style="width:100%;border-collapse:collapse;margin:16px 0;">${rows.map(([k, v]) =>
  `<tr><td style="${TD}color:#6B7280;width:35%;">${escapeHtml(k)}</td><td style="${TD}color:#111827;">${escapeHtmlMultiline(v)}</td></tr>`).join('')}</table>`;
const P = 'color:#374151;font-size:14px;line-height:1.6;';
const H = 'color:#0A2540;font-size:20px;font-weight:600;margin:0 0 16px;';

/** 메일 두 통의 제목·본문. 사람이 넣은 값은 모두 이스케이프한다. */
function buildEmails(r, { restaurantId = null } = {}) {
  const t = (k, p) => getEmailText(r.lang, `cardTerminalRequest.${k}`, p);
  const rows = [
    [t('outlet'), r.outlet_name],
    [t('city'), r.city],
    [t('counters'), r.counters],
    [t('device'), r.device && t(`deviceValue.${r.device}`)],
    [t('currentTerminal'), r.current_terminal && t(`terminalValue.${r.current_terminal}`) + (r.current_terminal_model ? ` — ${r.current_terminal_model}` : '')],
    [t('note'), r.note],
  ].filter(([, v]) => v);
  const applicant = {
    subject: t('subject'),
    body: `<h2 style="${H}">${t('heading')}</h2>
      <p style="${P}">${t('greeting', { name: escapeHtml(r.name) })}</p>
      <p style="${P}">${t('intro')}</p>
      <p style="${P}margin-bottom:4px;"><strong>${t('nextTitle')}</strong></p>
      <ol style="${P}margin-top:0;padding-left:20px;"><li>${t('next1')}</li><li>${t('next2')}</li></ol>
      <p style="${P}margin-bottom:0;"><strong>${t('summaryTitle')}</strong></p>${table(rows)}`,
  };
  const base = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');
  const admin = {
    subject: `[Card terminal] New request from ${r.outlet_name || r.name}`,
    body: `<h2 style="${H}">New card terminal request</h2>
      ${table([['Name', r.name], ['Email', r.email], ['Phone', r.phone], ...summaryRows(r, restaurantId), ['From', restaurantId ? 'Store settings' : 'Public page'], ['Language', r.lang]])}
      <p style="${P}">Reply with the GHL application steps and confirm the terminal model before it ships.</p>
      <div style="text-align:center;margin:24px 0 8px;"><a href="${base}/pos/admin/contact-inquiries" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View in Dashboard</a></div>`,
  };
  return { applicant, admin };
}

/** 메일 실패는 신청 실패가 아니다 — 기록만. */
async function notify(r, restaurantId) {
  const m = buildEmails(r, { restaurantId });
  try {
    await sendPlatformEmail({ to: r.email, subject: m.applicant.subject, html: emailLayout(m.applicant.body, null, r.lang), attachments: getLogoAttachment() });
  } catch (e) { console.error('[card-terminal-request] applicant email failed:', e.message); }
  try {
    const ids = await getSystemAdminIds();
    if (ids.length) await sendNotificationBatch(ids, 'inquiry_received', { subject: m.admin.subject, html: emailLayout(m.admin.body), attachments: getLogoAttachment() });
  } catch (e) { console.error('[card-terminal-request] admin email failed:', e.message); }
}

const store = (r, source, restaurantId, transaction) => ContactInquiry.create({
  name: r.name,
  email: r.email,
  phone: r.phone,
  company_name: r.outlet_name,
  inquiry_type: 'card_terminal',
  message: summaryRows(r, restaurantId).map(([k, v]) => `${k}: ${v}`).join('\n'),
  status: 'new',
  restaurant_id: restaurantId,
  details: {
    source, outlet_name: r.outlet_name, city: r.city, counters: r.counters, device: r.device,
    current_terminal: r.current_terminal, current_terminal_model: r.current_terminal_model,
    uses_purplehere: r.uses_purplehere, lang: r.lang,
  },
}, { transaction });

const view = (row) => (row ? { id: row.id, status: row.status, open: OPEN_STATUSES.includes(row.status), createdAt: row.createdAt, email: row.email } : null);

async function createPublic(body) {
  const r = parse(body, 'public');
  const row = await store(r, 'public_page', null);
  notify(r, null);
  return view(row);
}

async function createForStore(restaurantId, body) {
  const r = parse(body, 'store');
  const row = await sequelize.transaction(async (transaction) => {
    // 매장 줄을 잠가 같은 매장에서 두 번 눌러도 신청은 하나
    const rest = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'name', 'city', 'state'], transaction, lock: transaction.LOCK.UPDATE });
    if (!rest) throw new RequestError(404, 'NOT_FOUND', 'Restaurant not found');
    const open = await ContactInquiry.findOne({
      where: { restaurant_id: restaurantId, inquiry_type: 'card_terminal', status: { [Op.in]: OPEN_STATUSES } }, order: [['id', 'DESC']], transaction,
    });
    if (open) throw new RequestError(409, 'ALREADY_REQUESTED', 'This outlet already has an open card terminal request', view(open));
    r.outlet_name = rest.name;
    r.city = [rest.city, rest.state].filter(Boolean).join(', ') || null;
    return store(r, 'store_settings', restaurantId, transaction);
  });
  notify(r, restaurantId);
  return view(row);
}

async function latestForStore(restaurantId) {
  return view(await ContactInquiry.findOne({ where: { restaurant_id: restaurantId, inquiry_type: 'card_terminal' }, order: [['id', 'DESC']] }));
}

module.exports = { RequestError, CHOICES, parse, summaryRows, buildEmails, createPublic, createForStore, latestForStore };
