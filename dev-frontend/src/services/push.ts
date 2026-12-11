/**
 * Web Push subscription helper (v3.28+)
 *
 * Responsibilities:
 *  - Register the service worker.
 *  - Fetch VAPID public key from backend.
 *  - Subscribe via PushManager and POST the subscription to /api/push/subscribe.
 *  - Unsubscribe (DELETE /api/push/subscribe).
 *  - Detect permission revocation on focus and silently unsubscribe — improvement
 *    over PlanQ which leaves zombie endpoints when the user toggles permission off
 *    in browser settings.
 */
import { getAuthToken } from '../utils/auth';

const SW_PATH = '/sw.js';

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.register(SW_PATH, { scope: '/' });
    await navigator.serviceWorker.ready;
    return reg;
  } catch (err) {
    console.warn('[Push] SW register failed', err);
    return null;
  }
}

async function getVapidPublicKey(): Promise<string | null> {
  try {
    const r = await fetch('/api/push/vapid-public-key');
    const j = await r.json();
    return j?.data?.publicKey ?? null;
  } catch {
    return null;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

function authHeaders(): HeadersInit {
  const token = getAuthToken();
  return token ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } : { 'Content-Type': 'application/json' };
}

// ── 안드로이드 앱 알림(FCM) 갈래 — .claude/fable-design-20261211-android-fcm-push.md D6 ─────────────────────
// 앱(Capacitor) 안에서는 WebView 에 웹 알림이 없다. 앱이 끼워 넣는 window.__NATIVE_PUSH(mobile-app/src/nativePushBridge.js)
// 로 FCM 토큰을 받아 같은 POST /api/push/subscribe 에 { transport:'fcm', token } 로 등록한다.
// 규칙은 웹과 글자 그대로 같다: 비밀번호 로그인·세션 복원 때 옮기고, 로그아웃 때 떼고, 직원 PIN 전환으로는 주인이 안 바뀐다.
export type NativePushPermission = 'granted' | 'denied' | 'prompt';
export interface NativePush {
  available: true;
  contract: number;
  checkPermission(): Promise<NativePushPermission>;
  requestPermission(): Promise<NativePushPermission>;
  getToken(): Promise<{ ok: true; token: string } | { ok: false; error: string }>;
  onToken(cb: (token: string) => void): void;
  takePendingOpen(): { url: string; category?: string } | null;
  onOpen(cb: (open: { url: string; category?: string }) => void): void;
  deviceLabel: string;
}

const NATIVE_TOKEN_KEY = 'ph_native_push_token';

/** 안드로이드 앱(Capacitor) 안인가 — 이 값은 페이지 시작 때 이미 있다(브릿지는 늦게 끼워짐). */
export function isInNativeApp(): boolean {
  const cap = (window as any).Capacitor;
  return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

export function getNativePushNow(): NativePush | null {
  const n = (window as any).__NATIVE_PUSH;
  return n && n.available ? (n as NativePush) : null;
}

/** 앱 안이면 브릿지를 최대 10초(0.5초 간격) 기다린다. 앱 밖이거나 끝까지 없으면(옛 앱) null. */
export async function waitNativePush(maxMs = 10000): Promise<NativePush | null> {
  if (!isInNativeApp()) return null;
  const start = Date.now();
  for (;;) {
    const n = getNativePushNow();
    if (n) return n;
    if (Date.now() - start >= maxMs) return null;
    await new Promise(r => setTimeout(r, 500));
  }
}

function readNativeToken(): string | null {
  try { return localStorage.getItem(NATIVE_TOKEN_KEY); } catch { return null; }
}
function writeNativeToken(tok: string | null) {
  try {
    if (tok) localStorage.setItem(NATIVE_TOKEN_KEY, tok);
    else localStorage.removeItem(NATIVE_TOKEN_KEY);
  } catch { /* 저장 못 해도 다음 로그인 때 다시 등록된다 */ }
}

async function postNativeToken(n: NativePush, token: string, replaces?: string | null): Promise<boolean> {
  const r = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ transport: 'fcm', token, user_agent: n.deviceLabel, ...(replaces && replaces !== token ? { replaces } : {}) })
  });
  if (r.ok) writeNativeToken(token);
  return r.ok;
}

async function deleteNativeToken(): Promise<void> {
  const tok = readNativeToken();
  if (!tok || !getAuthToken()) return;
  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: authHeaders(),
    body: JSON.stringify({ endpoint: tok })
  }).catch(() => {});
}

async function subscribeNative(): Promise<{ ok: boolean; reason?: string }> {
  const n = await waitNativePush();
  if (!n) return { ok: false, reason: 'unsupported' };
  let perm = await n.checkPermission();
  if (perm !== 'granted') perm = await n.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: 'denied' };
  const t = await n.getToken();
  if (!t.ok) return { ok: false, reason: 'token_failed' };
  const ok = await postNativeToken(n, t.token, readNativeToken());
  return ok ? { ok: true } : { ok: false, reason: 'server_reject' };
}

let nativeTokenWatchOn = false;
/** 토큰이 바뀌면(앱 재설치·FCM 갱신) 로그인 중·PIN 아님·허락 있음일 때 새 토큰으로 옮긴다 — 한 번만 건다. */
export function watchNativeTokenChanges(n: NativePush): void {
  if (nativeTokenWatchOn) return;
  nativeTokenWatchOn = true;
  n.onToken(async (token) => {
    try {
      const old = readNativeToken();
      if (!token || token === old) return;
      const auth = getAuthToken();
      if (!auth || isPinSessionToken(auth)) return;
      if ((await n.checkPermission()) !== 'granted') return;
      await postNativeToken(n, token, old);
    } catch { /* 조용히 */ }
  });
}

export async function subscribeToPush(): Promise<{ ok: boolean; reason?: string }> {
  if (isInNativeApp()) return subscribeNative();
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };

  const reg = await registerServiceWorker();
  if (!reg) return { ok: false, reason: 'sw_failed' };

  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  if (Notification.permission === 'default') {
    const result = await Notification.requestPermission();
    if (result !== 'granted') return { ok: false, reason: 'denied' };
  }

  const publicKey = await getVapidPublicKey();
  if (!publicKey) return { ok: false, reason: 'vapid_unavailable' };

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    } catch (err) {
      console.warn('[Push] subscribe failed', err);
      return { ok: false, reason: 'subscribe_error' };
    }
  }

  const json = sub.toJSON();
  const r = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: json.keys,
      user_agent: navigator.userAgent
    })
  });
  if (!r.ok) return { ok: false, reason: 'server_reject' };
  return { ok: true };
}

export async function unsubscribeFromPush(): Promise<void> {
  // 앱: 서버 줄만 뗀다(FCM 토큰 자체는 지우지 않음 — 다시 켜면 같은 토큰으로 되살린다).
  if (isInNativeApp()) { await deleteNativeToken(); return; }
  if (!isPushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const json = sub.toJSON();
  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: authHeaders(),
    body: JSON.stringify({ endpoint: json.endpoint })
  }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

/** 지금 토큰이 직원 PIN 으로 들어온 세션인가 (토큰 amr='pin' — routes/staff.js). 해석 실패면 false. */
function isPinSessionToken(token: string | null): boolean {
  if (!token) return false;
  try {
    const part = token.split('.')[1];
    if (!part) return false;
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return json?.amr === 'pin';
  } catch {
    return false;
  }
}

/**
 * 이 기기 알림을 «지금 로그인한 계정» 으로 옮긴다 (2026-11-14 Irene «권고대로» — 기기 알림 계정 따라가기 A안).
 * 기기 구독은 처음 켠 계정에 묶여 다른 계정으로 들어가도 그 계정 알림(예: «New order · K-DINE IPC»)이 계속 왔다.
 * - 브라우저 허락이 있고 이 기기에 구독이 이미 있을 때만 — 새로 허락을 묻거나 새 구독을 만들지 않는다.
 * - 직원 PIN 세션은 옮기지 않는다 — 매장 공용 기기가 직원 PIN 전환마다 알림 주인이 바뀌지 않게.
 * - 서버 POST /api/push/subscribe 가 다른 계정이 갖고 있던 같은 기기 행을 지우고 지금 계정으로 묶는다.
 * 실패해도 던지지 않는다(로그인 흐름을 막지 않음).
 */
export async function attachPushToCurrentUser(): Promise<void> {
  try {
    if (isInNativeApp()) {
      // 앱: 허락이 이미 있을 때만(새로 묻지 않음) · PIN 세션 제외 — 웹과 같은 규칙.
      const tok = getAuthToken();
      if (!tok || isPinSessionToken(tok)) return;
      const n = await waitNativePush();
      if (!n || (await n.checkPermission()) !== 'granted') return;
      const t = await n.getToken();
      if (!t.ok) return;
      await postNativeToken(n, t.token, readNativeToken());
      return;
    }
    if (!isPushSupported()) return;
    if (Notification.permission !== 'granted') return;
    const token = getAuthToken();
    if (!token || isPinSessionToken(token)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const json = sub.toJSON();
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys, user_agent: navigator.userAgent })
    });
  } catch {
    /* 조용히 넘어간다 */
  }
}

/**
 * 로그아웃 때 이 기기를 지금 계정 알림에서 뗀다 — 로그아웃한 기기에 그 계정 알림이 계속 오지 않게.
 * 브라우저 구독 자체는 남긴다 → 다음 로그인 때 attachPushToCurrentUser 가 새 계정으로 다시 묶는다.
 * 토큰을 지우기 **전에** 불러야 한다.
 */
export async function detachPushOnLogout(): Promise<void> {
  try {
    if (isInNativeApp()) { await deleteNativeToken(); return; }
    if (!isPushSupported()) return;
    if (!getAuthToken()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await fetch('/api/push/subscribe', {
      method: 'DELETE',
      headers: authHeaders(),
      body: JSON.stringify({ endpoint: sub.toJSON().endpoint })
    });
  } catch {
    /* 조용히 넘어간다 */
  }
}

/**
 * Reconcile state: if the browser permission is revoked, drop server-side subscription.
 * Call from a focus listener so we catch revocations made in browser settings.
 */
export async function reconcilePermissionState(): Promise<void> {
  if (isInNativeApp()) {
    // 안드로이드 설정에서 알림을 끄면 서버 줄도 뗀다(등록한 토큰이 있을 때만).
    const n = getNativePushNow();
    if (n && readNativeToken() && (await n.checkPermission().catch(() => 'granted')) === 'denied') await deleteNativeToken();
    return;
  }
  if (!isPushSupported()) return;
  if (Notification.permission === 'denied') {
    await unsubscribeFromPush();
  }
}

export async function getPreferences() {
  const r = await fetch('/api/push/preferences', { headers: authHeaders() });
  if (!r.ok) throw new Error('Failed to fetch preferences');
  const j = await r.json();
  return j.data;
}

export async function updatePreferences(patch: { push_enabled?: boolean; muted_hours?: { enabled: boolean; start: number; end: number; timezone?: string }; store_off?: number[] }) {
  const r = await fetch('/api/push/preferences', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(patch)
  });
  if (!r.ok) throw new Error('Failed to update preferences');
  return (await r.json()).data;
}

export async function sendTestPush(): Promise<{ ok: boolean; result?: any; reason?: string }> {
  const r = await fetch('/api/push/test', { method: 'POST', headers: authHeaders(), body: JSON.stringify({}) });
  if (r.status === 429) return { ok: false, reason: 'rate_limited' };
  if (!r.ok) return { ok: false, reason: 'server_error' };
  return { ok: true, result: (await r.json()).data };
}
