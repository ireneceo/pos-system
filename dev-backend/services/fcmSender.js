/**
 * 안드로이드 앱 알림 — Google FCM HTTP v1 직접 호출 (firebase-admin 안 씀 · 새 의존성 0)
 * 설계 .claude/fable-design-20261211-android-fcm-push.md (D2)
 *
 * 공개 함수:
 *   isConfigured()            — 설정이 있고 열쇠 파일이 읽히는가
 *   buildMessage(token, p)    — 순수 함수(단위 시험 대상)
 *   send(token, p)            — { ok:true } | { ok:false, code, message, expired } · 던지지 않는다
 *
 * 환경 변수:
 *   FCM_SERVICE_ACCOUNT_FILE  — 서비스 계정 열쇠 JSON 경로(/opt/secrets/…, 600). project_id 는 이 파일 안 값.
 *   FCM_ANDROID_PACKAGE       — 개발 = com.purplehere.pos.mobile.dev · 운영 = com.purplehere.pos.mobile
 *     restricted_package_name 으로 보낸다 → 개발 DB 에 운영 토큰이 들어와도 개발서버는 정식 앱에 못 보낸다.
 *
 * 카테고리 → 채널·유효시간 표는 여기 한 곳(앱을 다시 내지 않고 바꿀 수 있다).
 * 채널 ID(ph_urgent · ph_general)는 앱 브릿지(mobile-app/src/nativePushBridge.js)가 만든다 — 한 번 나가면 못 바꾼다.
 */
const fs = require('fs');

const URGENT_CATEGORIES = new Set(['order_new', 'staff_call', 'kitchen_alert', 'order_status']);
const URGENT = { channel: 'ph_urgent', ttl: '600s' };
const GENERAL = { channel: 'ph_general', ttl: '86400s' };
const SEND_TIMEOUT_MS = 10000;
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

function channelFor(category) {
  return URGENT_CATEGORIES.has(category) ? URGENT : GENERAL;
}

let cached = null; // { file, projectId, auth }
function loadConfig() {
  const file = process.env.FCM_SERVICE_ACCOUNT_FILE;
  const pkg = process.env.FCM_ANDROID_PACKAGE;
  if (!file || !pkg) return null;
  if (cached && cached.file === file) return { ...cached, pkg };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw.project_id || !raw.client_email || !raw.private_key) return null;
    const { GoogleAuth } = require('google-auth-library');
    const auth = new GoogleAuth({ keyFile: file, scopes: [SCOPE] });
    cached = { file, projectId: raw.project_id, auth };
    return { ...cached, pkg };
  } catch {
    return null;
  }
}

function isConfigured() {
  return !!loadConfig();
}

function str(v) {
  return v === undefined || v === null ? '' : String(v);
}

/** FCM v1 메시지. notification + data 둘 다 — 앱이 꺼져 있어도 안드로이드가 직접 띄운다. */
function buildMessage(token, payload, pkg = process.env.FCM_ANDROID_PACKAGE) {
  const p = payload || {};
  const ch = channelFor(p.category);
  return {
    message: {
      token,
      notification: { title: str(p.title), body: str(p.body) },
      data: { url: str(p.url || '/'), category: str(p.category) },
      android: {
        priority: 'HIGH',
        ttl: ch.ttl,
        restricted_package_name: str(pkg),
        notification: { channel_id: ch.channel, tag: str(p.tag || p.category) }
      }
    }
  };
}

function fcmErrorCode(body) {
  const details = body && body.error && Array.isArray(body.error.details) ? body.error.details : [];
  const d = details.find(x => x && x.errorCode);
  return (d && d.errorCode) || (body && body.error && body.error.status) || null;
}

/**
 * 오류 처리(D2): 404 UNREGISTERED → expired:true · 400 INVALID_ARGUMENT → 만료 안 함(우리 메시지 실수로 전 기기가
 * 죽는 것을 막음) · 403/429/5xx/시간 초과 → failed · 재시도 없음.
 */
async function send(token, payload) {
  const cfg = loadConfig();
  if (!cfg) return { ok: false, code: 'fcm_not_configured', message: 'FCM env/key missing', expired: false };
  let res;
  try {
    const client = await cfg.auth.getClient();
    const { token: accessToken } = await client.getAccessToken();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
    try {
      res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildMessage(token, payload, cfg.pkg)),
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return { ok: false, code: e && e.name === 'AbortError' ? 'timeout' : 'fcm_request_error', message: e && e.message, expired: false };
  }
  if (res.ok) return { ok: true };
  let body = null;
  try { body = await res.json(); } catch { /* 본문 없음 */ }
  const errCode = fcmErrorCode(body);
  const message = (body && body.error && body.error.message) || `HTTP ${res.status}`;
  // UNREGISTERED 만 만료 — 그냥 404(예: 프로젝트 번호 틀림)로 전 기기를 죽이지 않는다.
  const expired = errCode === 'UNREGISTERED';
  return { ok: false, code: String(res.status) + (errCode ? `:${errCode}` : ''), message, expired };
}

module.exports = { isConfigured, buildMessage, send, channelFor, URGENT_CATEGORIES, _fcmErrorCode: fcmErrorCode };
