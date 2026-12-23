/**
 * 체험 중 안내 메일 — 시점 판정과 본문 (2026-12-23 · D59 · 설계 .claude/fable-design-20261223-signup-trial-seo.md §3 F)
 * 보내는 곳은 services/subscriptionScheduler.processTrialReminders 하나(새 발송기 없음).
 * 문구 = locales/<언어>/email.json trialOnboarding.*
 */
const { wrapTemplate, withRenderMeta } = require('./notificationTemplates');
const { getEmailText } = require('./i18n');

// last_trial_reminder_day 에 적는 표식 — 만료 알림(3·0·-1)과 겹치지 않는 수
const STAGE_MARK = { first_steps: 101, help: 103, midway: 107 };

// 매장 시간대의 달력 날짜로 센다(서버 시계 아님)
const dayDiff = (a, b, timeZone) => {
  const key = (d) => Date.parse(new Date(d).toLocaleDateString('en-CA', { timeZone }));
  return Math.round((key(a) - key(b)) / 86400000);
};

/**
 * 오늘 보낼 안내. 없으면 null.
 *  1~2일째 = 첫 주문 전이면 «3단계» · 3~6일째 = 메뉴 0 또는 주문 0 일 때만 «도와드릴까요» · 7일째부터 = «중간 점검»
 *  «정확히 그날» 이 아니라 구간이다 — 그날 메일 미인증이거나 발송이 실패해도 다음 날 다시 본다. 이미 보낸 단계(lastMark)는 다시 안 보낸다.
 */
function onboardingStage({ start, end, menuCount, orderCount, lastMark = null, timeZone = 'Asia/Kuala_Lumpur', today = new Date() }) {
  if (!start || !end) return null;
  const day = dayDiff(today, start, timeZone);
  const left = dayDiff(end, today, timeZone);
  if (left <= 3) return null; // 만료 알림 자리
  let stage = null;
  if (day > 14) return null; // 체험이 길게 연장된 옛 매장에 뒤늦게 보내지 않는다
  if (day >= 7) stage = 'midway';
  else if (day >= 3) stage = menuCount === 0 || orderCount === 0 ? 'help' : null;
  else if (day >= 1) stage = orderCount > 0 ? null : 'first_steps';
  return stage && !(lastMark >= STAGE_MARK[stage]) ? stage : null;
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function onboardingEmail(stage, { storeName, dashboardUrl, demoUrl, contactUrl, trialEnd, menuCount, orderCount }, lang = 'en') {
  const t = (k, p) => getEmailText(lang, `trialOnboarding.${stage}.${k}`, p);
  const params = { store: storeName, date: trialEnd, menus: menuCount, orders: orderCount };
  const safe = { ...params, store: esc(storeName) };
  const list = stage === 'help' ? '' : `<ol style="color:#374151;font-size:15px;line-height:1.8;padding-left:20px;margin:0 0 20px;">${['step1', 'step2', 'step3'].map((k) => `<li>${t(k, safe)}</li>`).join('')}</ol>`;
  const link = (label, url) => `<a href="${esc(url)}" style="color:#635BFF;font-weight:600;text-decoration:none;">${label}</a>`;
  const body = `
    <p style="color:#374151;font-size:16px;line-height:1.6;margin:0 0 16px;">${t('body', safe)}</p>
    ${list}
    <p style="margin:24px 0;"><a href="${esc(dashboardUrl)}" style="display:inline-block;background:#635BFF;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">${t('cta')}</a></p>
    <p style="color:#6B7280;font-size:14px;line-height:1.6;margin:0;">${link(getEmailText(lang, 'trialOnboarding.demo'), demoUrl)} · ${link(getEmailText(lang, 'trialOnboarding.contact'), contactUrl)}</p>`;
  const title = t('heading', safe);
  const text = [t('body', params), ...(stage === 'help' ? [] : ['step1', 'step2', 'step3'].map((k, i) => `${i + 1}. ${t(k, params)}`)), dashboardUrl, contactUrl].join('\n');
  return withRenderMeta({ subject: t('subject', params), html: wrapTemplate(title, body, lang), text }, title, body, lang, { action: { state: 'result', tone: 'good', key: 'no_action' } });
}

module.exports = { onboardingStage, onboardingEmail, STAGE_MARK };
