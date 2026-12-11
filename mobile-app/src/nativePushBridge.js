'use strict';
// 안드로이드 앱 알림(FCM) 브릿지 — 모든 페이지 로드마다 MainActivity 가 인쇄 브릿지 다음에 끼운다.
// 설계 /var/www/.claude/fable-design-20261211-android-fcm-push.md (D5).
// 공식 플러그인 @capacitor/push-notifications(8.x)를 window.__NATIVE_PUSH 계약(contract 1)으로 비춘다.
// 화면(dev-frontend/src/services/push.ts · NativePushOpenHandler.tsx)이 읽는 유일한 면 — 얇게 유지해 앞으로는 웹 배포만으로 고친다.
// 인쇄 브릿지(nativePrintBridge.js)·인쇄/ECR 플러그인과는 아무것도 나누지 않는다.
//
// 플러그인이 없으면(옛 앱·플러그인 빠진 빌드) 조용히 끝 → __NATIVE_PUSH 가 안 생긴다 = 화면은 «앱 업데이트로» 문구.
// 채널 ID(ph_urgent · ph_general)는 한 번 나가면 못 바꾼다 — 서버 services/fcmSender.js 표와 같은 이름.

(function () {
  if (typeof window === 'undefined') return;
  if (window.__NATIVE_PUSH) return; // 같은 페이지에 두 번 끼워져도 한 번만
  const Cap = window.Capacitor;
  if (!Cap || !Cap.Plugins || !Cap.Plugins.PushNotifications) return;
  const P = Cap.Plugins.PushNotifications;

  const tokenCbs = [];
  const openCbs = [];
  let lastToken = null;
  let pendingOpen = null;
  let waiters = []; // getToken() 이 register() 결과를 기다리는 동안

  const norm = (r) => {
    const v = r && r.receive;
    if (v === 'granted' || v === 'denied') return v;
    return 'prompt'; // 'prompt' · 'prompt-with-rationale'
  };

  const openFrom = (action) => {
    const n = action && action.notification;
    const d = (n && n.data) || {};
    const url = typeof d.url === 'string' ? d.url : '/';
    return { url, category: typeof d.category === 'string' ? d.category : undefined };
  };

  P.addListener('registration', (t) => {
    const tok = t && t.value;
    if (!tok) return;
    const changed = lastToken !== null && lastToken !== tok;
    lastToken = tok;
    const w = waiters; waiters = [];
    w.forEach((fn) => fn({ ok: true, token: tok }));
    if (changed) tokenCbs.forEach((cb) => { try { cb(tok); } catch (e) { /* 화면 쪽 오류는 무시 */ } });
  });
  P.addListener('registrationError', (e) => {
    const w = waiters; waiters = [];
    const msg = (e && (e.error || e.message)) || 'REGISTRATION_ERROR';
    w.forEach((fn) => fn({ ok: false, error: String(msg) }));
  });
  // 알림을 눌러 앱이 열림 — 플러그인이 «소비될 때까지» 붙잡아 두므로 앱이 꺼져 있다 열린 경우도 여기로 온다.
  P.addListener('pushNotificationActionPerformed', (action) => {
    const open = openFrom(action);
    if (openCbs.length) openCbs.forEach((cb) => { try { cb(open); } catch (e) { /* 무시 */ } });
    else pendingOpen = open;
  });

  // 채널 2개(멱등) — 같은 ID 로 다시 만들면 안드로이드가 이름만 갱신한다.
  try {
    P.createChannel({ id: 'ph_urgent', name: 'Orders & calls', description: 'New orders, staff calls, kitchen alerts', importance: 4, visibility: 1, vibration: true }).catch(() => {});
    P.createChannel({ id: 'ph_general', name: 'General', description: 'Other PurpleHere notifications', importance: 3, visibility: 1 }).catch(() => {});
  } catch (e) { /* 채널 못 만들어도 기본 채널로 온다 */ }

  window.__NATIVE_PUSH = {
    available: true,
    contract: 1,
    checkPermission: () => P.checkPermissions().then(norm).catch(() => 'prompt'),
    requestPermission: () => P.requestPermissions().then(norm).catch(() => 'denied'),
    // register() → 'registration' 기다림 · 15초 시간 초과. Google 서비스 없는 기기는 registrationError → { ok:false }.
    getToken: () => new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      waiters.push(finish);
      setTimeout(() => finish({ ok: false, error: 'TIMEOUT' }), 15000);
      Promise.resolve().then(() => P.register()).catch((e) => finish({ ok: false, error: String((e && e.message) || 'REGISTER_FAILED') }));
    }),
    onToken: (cb) => { if (typeof cb === 'function') tokenCbs.push(cb); },
    takePendingOpen: () => { const o = pendingOpen; pendingOpen = null; return o; },
    onOpen: (cb) => { if (typeof cb === 'function') openCbs.push(cb); },
    // 서버 push_subscriptions.user_agent 로 보내는 기기 표시 — 앱 버전은 인쇄 브릿지가 늦게 채우므로 읽을 때 계산한다.
    get deviceLabel() {
      const np = window.__NATIVE_PRINT;
      const ver = (np && np.version) || 'unknown';
      return ('PurplePOS-Android/' + ver + ' ' + (navigator.userAgent || '')).slice(0, 500);
    }
  };
})();
