/**
 * 직원 휴가 알림 메일 — 신청(→ 매장 관리자) · 결과(→ 신청 직원). 카테고리 'staff_leave'.
 * 설계 .claude/fable-design-20261016-staff-attendance.md §4-4. 문구는 locales/<lang>/email.json 의 attendance.*.
 */
const { wrapTemplate, withRenderMeta } = require('./notificationTemplates');
const { getEmailText } = require('./i18n');

const BASE_URL = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function rows(pairs) {
  return `<table style="width:100%;border-collapse:collapse;margin:0 0 20px;">${pairs.map(([k, v]) => `
    <tr><td style="padding:8px 0;color:#6B7280;font-size:14px;width:40%;">${esc(k)}</td>
        <td style="padding:8px 0;color:#111827;font-size:14px;font-weight:600;">${esc(v)}</td></tr>`).join('')}</table>`;
}

function button(label, url) {
  return `<p style="margin:24px 0 0;"><a href="${esc(url)}" style="display:inline-block;background:#635BFF;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">${esc(label)}</a></p>`;
}

function period(r) {
  const base = r.start_date === r.end_date ? r.start_date : `${r.start_date} – ${r.end_date}`;
  return r.half_day ? `${base} (${r.half_day.toUpperCase()})` : base;
}

/** 휴가 신청 → 관리자 */
function leaveRequestedEmail({ staffName, typeName, request, restaurantId, link }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.leaveRequested.' + k, p);
  const title = t('heading');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${esc(t('body', { name: staffName }))}</p>
    ${rows([[t('type'), typeName], [t('period'), period(request)], [t('days'), String(Number(request.days))], [t('reason'), request.reason || '—']])}
    ${button(t('cta'), link || `${BASE_URL}/restaurant/${restaurantId}/attendance?tab=leave`)}`;
  // 2026-10-22 notification-addressee: 재렌더 메타(자격 띠·할 일 칸) — 버튼은 호출부가 자격 화면으로
  return withRenderMeta({
    subject: t('subject', { name: staffName }),
    html: wrapTemplate(title, body, lang),
    text: t('body', { name: staffName }),
  }, title, body, lang, { action: { state: 'action', key: 'approve_or_reject_request' } });
}

/** 승인/반려 → 신청 직원 */
function leaveDecidedEmail({ typeName, request, restaurantId, link }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.leaveDecided.' + k, p);
  const approved = request.status === 'approved';
  const title = approved ? t('headingApproved') : t('headingRejected');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${esc(approved ? t('bodyApproved') : t('bodyRejected'))}</p>
    ${rows([[t('type'), typeName], [t('period'), period(request)], [t('days'), String(Number(request.days))], [t('note'), request.decision_note || '—']])}
    ${button(t('cta'), link || `${BASE_URL}/restaurant/${restaurantId}/my-attendance`)}`;
  return withRenderMeta({
    subject: approved ? t('subjectApproved') : t('subjectRejected'),
    html: wrapTemplate(title, body, lang),
    text: approved ? t('bodyApproved') : t('bodyRejected'),
  }, title, body, lang, { action: { state: 'result', tone: approved ? 'good' : 'bad', key: 'no_action' } });
}

/** 지각 미리 알림 → 매장 관리자 (카테고리 'staff_late' · 근무표 설계 .claude/fable-design-20261128-attendance-roster.md §3-5) */
function reasonLabel(code, lang) {
  return code ? getEmailText(lang, 'attendance.lateNotice.reasons.' + code) : '—';
}

function lateNoticeEmail({ staffName, notice, expected, restaurantId, link, placeName = null }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.lateNotice.' + k, p);
  const title = t('heading');
  const reason = reasonLabel(notice.reason_code, lang) + (notice.reason_text ? ` — ${notice.reason_text}` : '');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${esc(t('body', { name: staffName }))}</p>
    ${rows([[t('shift'), `${notice.work_date} ${notice.shift_start}`], ...(placeName ? [[t('workAt'), placeName]] : []), [t('expected'), expected || '—'], [t('reason'), reason]])}
    ${button(t('cta'), link || `${BASE_URL}/restaurant/${restaurantId}/attendance?tab=today`)}`;
  return withRenderMeta({
    subject: t('subject', { name: staffName }),
    html: wrapTemplate(title, body, lang),
    text: t('body', { name: staffName }),
  }, title, body, lang, { action: { state: 'fyi', key: 'no_action' } });
}

/** 같은 알림의 푸시 한 줄 */
function latePushText({ staffName, shiftStart, expected, reasonCode, placeName = null }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.lateNotice.' + k, p);
  return {
    title: t('pushTitle', { name: staffName }),
    body: t('pushBody', { shift: shiftStart, expected: expected || '—', reason: reasonLabel(reasonCode, lang) }) + (placeName ? ` · @ ${placeName}` : ''),
  };
}

/**
 * 출퇴근 «고치기 요청» → 매장 관리자 · 결과 → 요청 직원 (카테고리 'staff_correction'
 * · .claude/fable-design-20261214-attendance-correction-request.md §2-3). 시각 글자는 호출부가 매장 시간대로 만들어 넘긴다.
 */
function correctionRequestedEmail({ staffName, date, nowText, requestedText, reason, restaurantId, link }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.correctionRequested.' + k, p);
  const title = t('heading');
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${esc(t('body', { name: staffName }))}</p>
    ${rows([[t('date'), date], [t('now'), nowText], [t('requested'), requestedText], [t('reason'), reason || '—']])}
    ${button(t('cta'), link || `${BASE_URL}/restaurant/${restaurantId}/attendance?tab=records`)}`;
  return withRenderMeta({
    subject: t('subject', { name: staffName }),
    html: wrapTemplate(title, body, lang),
    text: t('body', { name: staffName }),
  }, title, body, lang, { action: { state: 'action', key: 'approve_or_reject_request' } });
}

function correctionDecidedEmail({ approved, date, recordedText, note, restaurantId, link }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, 'attendance.correctionDecided.' + k, p);
  const title = approved ? t('headingApproved') : t('headingRejected');
  const text = approved ? t('bodyApproved', { date }) : t('bodyRejected', { date });
  const body = `
    <p style="color:#374151;font-size:16px;margin:0 0 16px;">${esc(text)}</p>
    ${rows([[t('date'), date], [t('recorded'), recordedText], [t('note'), note || '—']])}
    ${button(t('cta'), link || `${BASE_URL}/restaurant/${restaurantId}/my-attendance`)}`;
  return withRenderMeta({
    subject: title,
    html: wrapTemplate(title, body, lang),
    text,
  }, title, body, lang, { action: { state: 'result', tone: approved ? 'good' : 'bad', key: 'no_action' } });
}

module.exports = { leaveRequestedEmail, leaveDecidedEmail, lateNoticeEmail, latePushText, correctionRequestedEmail, correctionDecidedEmail };
