# 안드로이드 앱 알림(FCM) 설계 — 2026-12-11 · Fable

> Irene 원문: «핸드폰에서 앱알림 잘 받게 플랜큐처럼 제대로 세팅하고 싶어. 아이폰에서는 pwa로 해야 하는 상황이지? 지금은? 안드로이드는 앱 제대로 네이티브앱 사용 가능하고?» → 선택지 A 에 «권고대로 진행해 줘.»
> 범위: **안드로이드 앱(Purple POS, Capacitor 8)에 앱 알림을 붙인다.** 아이폰은 지금처럼 홈 화면 앱(PWA) 웹 알림 — 이 설계 밖(안내 문구는 팀원이 오늘 고침).
> 이 문서가 구현의 단일 기준이다. **여기와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 다시 묻는다.**
> 구현이 끝나면 Fable 검증 1회(`gate` — 외부 발송 + 운영 DB 구조 변경 + 인쇄 앱에 새 부품 추가).

---

## 0. 한 줄 요약

기존 웹 알림 장치(`pushService` · `push_subscriptions` · `push_logs` · 카테고리 · 조용한 시간 · 매장별 끄기 · «기기 알림 = 지금 로그인 계정»)를 **그대로 쓰고, 보내는 길 하나(FCM)와 기기 종류 칸 하나(`transport`)만 더한다.** 새 표·새 목록·새 설정 화면을 만들지 않는다.

```
알림 발생 → pushService.sendPushToUser (판정은 지금 그대로: 마스터·카테고리·매장별·조용한 시간)
              └─ 그 사람의 기기 줄마다
                   transport = webpush → web-push (지금 그대로)
                   transport = fcm     → fcmSender (새로 · Google FCM HTTP v1)
```

## 1. 실측으로 확인한 것 (설계 근거)

| 사실 | 근거 |
|---|---|
| 기기 줄은 `endpoint` 고유(앞 255자) · `p256dh`/`auth` NOT NULL · 지운 줄 포함 고유 | `dev-backend/models/PushSubscription.js` |
| 등록은 «같은 줄을 지금 계정으로 옮김» | `routes/push.js` POST /subscribe (2026-11-14) |
| 화면은 로그인·세션 복원 때 붙이고 로그아웃 때 뗀다 · PIN 세션 제외 | `services/push.ts` · `AuthContext.tsx:592,687,845` |
| 알림 주소는 `/restaurant/38/…` 같은 같은 사이트 안 경로 | `orderNotificationService` 등 |
| 앱은 브릿지를 «페이지 다 열린 뒤» 끼움 · 인쇄 브릿지 파일은 빌드 때 APK 와 대조 | `MainActivity.java` · `build-release.sh` |
| 디버그 앱은 패키지 `…mobile.dev` (개발서버) · 정식 앱은 `…mobile` (운영) | `android/app/build.gradle` |
| `google-auth-library ^10.9.1` 이 이미 백엔드 직접 의존성 | `dev-backend/package.json:31` |
| `@capacitor/push-notifications` 최신은 9.0.2 (Capacitor 9 용) — 앱은 Capacitor 8.5.3 | `npm view` · `mobile-app/package.json` |
| Google 서비스가 든 에뮬레이터 그림이 이미 있음 | `/opt/android-sdk/system-images/android-34/google_apis` |
| `/opt/secrets` 는 irene 소유 700 — 작업방이 읽고 쓸 수 있음 | `ls -ld` |
| 새 칸은 `sync-database` 기본 모드로 안 생김 → 마이그 스크립트 필요 (선례 `migrate-push-store-off.js`) | `sync-database.js` · 레지스트리 |

## 2. 구조 결정

### D1. 토큰 저장 — 같은 표, 칸 하나 추가
- `push_subscriptions.transport VARCHAR(16) NOT NULL DEFAULT 'webpush'` (값: `webpush` · `fcm`). ENUM 아님(늘어날 수 있음 · ENUM 사고 회피).
- FCM 줄: `endpoint` = FCM 토큰 원문 · `p256dh` = `''` · `auth` = `''` · `user_agent` = 앱이 준 기기 표시(예: `PurplePOS-Android/0.5.0 (11; SM-A546; Android 14)`).
- `p256dh`/`auth` 의 NOT NULL 은 **건드리지 않는다**(칸 속성 변경 없음 = 운영 변경은 ADD COLUMN 1개뿐).
- 새 표를 만들지 않는 이유: «기기 1개 = 줄 1개 · 지금 계정으로 옮김 · 만료 표시 · 로그의 subscription_id · 관리자 통계» 가 전부 이 표에 걸려 있다. 표를 나누면 같은 규칙을 두 벌 관리하게 된다.
- 마이그: `scripts/migrate-push-subscription-transport.js` (멱등 — 칸이 있으면 건너뜀) + `migrations.registry.json` 에 `deploy` 분류. 모델에 칸 추가.
- ⚠ 순서: 모델에 칸이 생기면 조회가 그 칸을 읽는다 → **마이그가 코드보다 먼저** 운영에 적용돼야 웹 알림이 안 죽는다(배포 스크립트의 마이그 순서 게이트가 본다 — 검증 때 확인 항목).

### D2. 서버가 보내는 길 — FCM HTTP v1 을 직접 호출 (firebase-admin 안 씀)
- 새 파일 `dev-backend/services/fcmSender.js`. 인증은 이미 있는 `google-auth-library`(서비스 계정 JWT · scope `https://www.googleapis.com/auth/firebase.messaging`), 호출은 `POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send`.
- firebase-admin 을 안 쓰는 이유: 하는 일이 «토큰 하나에 메시지 하나» 뿐인데 의존성 묶음이 크다(운영 서버 메모리 여유 적음 · `npm audit` 면적). 새 의존성 0.
- 공개 함수 3개만:
  - `isConfigured()` — 설정이 있고 열쇠 파일이 읽히는가
  - `buildMessage(token, payload)` — 순수 함수(단위 시험 대상)
  - `send(token, payload)` → `{ ok:true }` | `{ ok:false, code, message, expired }` — **던지지 않는다**
- 환경 변수(개발·운영 각자):
  ```
  FCM_SERVICE_ACCOUNT_FILE=/opt/secrets/purplehere-fcm-service-account.json
  FCM_ANDROID_PACKAGE=com.purplehere.pos.mobile.dev     # 개발
  FCM_ANDROID_PACKAGE=com.purplehere.pos.mobile         # 운영
  ```
  `project_id` 는 열쇠 파일 안 값을 쓴다(따로 적지 않음).
- **설정이 없으면**: FCM 줄은 로그 `failed` / `error_code='fcm_not_configured'` 로 남기고 넘어간다. 웹 알림 줄은 영향 0. 서버가 뜨는 것도 막지 않는다.
- 메시지 모양:
  ```json
  { "message": {
      "token": "<토큰>",
      "notification": { "title": "...", "body": "..." },
      "data": { "url": "/restaurant/38/...", "category": "order_new" },
      "android": {
        "priority": "HIGH",
        "ttl": "600s",
        "restricted_package_name": "<FCM_ANDROID_PACKAGE>",
        "notification": { "channel_id": "ph_urgent", "tag": "<payload.tag || category>" }
      } } }
  ```
  - `notification` + `data` 를 같이 보낸다 — 앱이 꺼져 있어도 안드로이드가 직접 띄운다(데이터만 보내면 절전 때 늦거나 빠진다).
  - `data` 값은 전부 문자열(FCM 규칙). `payload.data` 는 싣지 않는다(지금 화면이 쓰는 것은 url·category 뿐 — 필요해지면 그때).
  - `tag` 는 웹과 같은 규칙(`payload.tag || category`) — 같은 종류 알림이 쌓이지 않고 갈린다(웹과 같은 동작).
  - **카테고리 → 채널·유효시간 표는 서버 한 곳**(`fcmSender.js`) — 앱을 다시 내지 않고 바꿀 수 있다.

    | 카테고리 | 채널 | 유효시간 |
    |---|---|---|
    | `order_new` · `staff_call` · `kitchen_alert` · `order_status` | `ph_urgent` | 600초 (늦게 온 «새 주문» 은 소음) |
    | 그 밖 전부 | `ph_general` | 86400초 |
- 오류 처리:

  | FCM 답 | 처리 |
  |---|---|
  | 200 | `sent` |
  | 404 `UNREGISTERED` | 줄 `expired_at` + 로그 `expired_endpoint` |
  | 400 `INVALID_ARGUMENT` | 로그 `failed` 만 — **만료시키지 않는다**(우리 메시지 모양 실수일 때 전 기기가 한꺼번에 죽는 것을 막음) |
  | 403 · 429 · 5xx · 시간 초과(10초) | 로그 `failed` · 재시도 없음(v1) |
- `push_logs.status` ENUM 은 **안 바꾼다**(있는 값으로 충분).
- **개발서버가 운영 기기에 쏘는 사고 막기**: `restricted_package_name`. 개발 DB 에 운영 복사본이 들어와 운영 토큰이 있어도, 개발서버는 `.dev` 패키지로 제한해 보내므로 정식 앱에는 전달되지 않는다. (웹 알림은 VAPID 열쇠가 달라 같은 보호가 이미 있다.) health-check 에 «개발 환경의 `FCM_ANDROID_PACKAGE` 는 `.dev` 로 끝난다» 1건.

### D3. `pushService.sendPushToUser` 변경 — 기기 줄 반복 안의 갈래 하나
- 판정 순서(마스터 → 카테고리 → 화면 카드 → 매장별 → 조용한 시간 → 줄 조회)는 **한 줄도 안 바꾼다.**
- 줄 반복에서 `sub.transport === 'fcm'` 이면 `fcmSender.send`, 아니면 지금 코드. 결과 기록(sent / failed / expired_endpoint)은 같은 `logPush`.
- 맨 위 `ensureInit()`(VAPID 없으면 던짐)은 그대로 둔다.

### D4. 등록·해제 라우트 — 같은 주소, 본문으로 가른다
- `POST /api/push/subscribe`
  - 지금: `{ endpoint, keys, user_agent }` → 그대로.
  - 추가: `{ transport:'fcm', token, user_agent, replaces? }`
    - `token`: 문자열 · 20~4096자 · `^[A-Za-z0-9_:\-]+$` 아니면 400.
    - 같은 `endpoint`(=토큰) 줄이 있으면 **지금 계정으로 옮김**(지운 줄이면 되살림) — 웹과 같은 코드 길. 없으면 새 줄(`transport:'fcm'`, `p256dh:''`, `auth:''`).
    - `replaces`(앱이 갖고 있던 옛 토큰)가 오고 그 줄이 **지금 계정 것**이면 `deleted_at` 표시. 남의 줄이면 무시.
- `DELETE /api/push/subscribe` — 변경 없음(`{ endpoint }` 에 토큰을 넣어 보낸다 · 내 줄만 지움).
- 권한: 지금처럼 `authenticateToken` 만. 공개 라우트 추가 없음 · 미들웨어 변경 없음.
- `/api/push/test` 문구에서 «web push» 를 빼고 중립 문구로. 관리자 통계 `by_browser` 에 `transport='fcm'` → `Android app` 한 갈래.

### D5. 앱 — 공식 플러그인 + 얇은 브릿지 파일 하나
- 의존성: **`@capacitor/push-notifications@^8`** (8.x 고정). ⛔ 이 일에서 Capacitor 를 9 로 올리지 않는다 — `npm install` 이 9.x 를 끌어오면 멈춘다.
- 직접 FirebaseMessagingService 를 짜지 않는다(토큰·권한·눌렀을 때 전달을 플러그인이 한다 — 밑바닥 구현 금지 원칙 그대로).
- `android/app/google-services.json` — Firebase 가 준 파일. **정식(`…mobile`)과 개발용(`…mobile.dev`) 두 패키지가 모두 들어 있어야 한다**(없으면 디버그 빌드가 «No matching client found» 로 실패). 이 파일은 APK 안에 그대로 실리는 값이라 저장소에 커밋한다. (서비스 계정 열쇠는 절대 커밋 금지 — §D2.)
- `AndroidManifest.xml` 에 추가(플러그인이 `POST_NOTIFICATIONS` 권한은 스스로 넣는다):
  - `com.google.firebase.messaging.default_notification_channel_id` = `ph_general`
  - `com.google.firebase.messaging.default_notification_icon` = `@drawable/ic_stat_notify` (흰색 단색 벡터 — 없으면 일부 기기에서 흰 네모로 보인다)
  - `com.google.firebase.messaging.default_notification_color` = `#635BFF`
- `capacitor.config.ts`: `plugins.PushNotifications.presentationOptions: []` — **앱이 화면에 떠 있을 때는 OS 알림을 띄우지 않는다.** 그때는 이미 화면 안 카드+소리(`NotificationToaster`)가 뜬다(두 번 울림 방지). 플러그인 기본값은 실측으로 확인한다(§6 V-5).
- 분석(Analytics) 부품은 넣지 않는다 — 데이터 신고 범위를 «기기 식별값» 하나로 묶는다.
- **새 파일 `mobile-app/src/nativePushBridge.js`** — `MainActivity` 가 인쇄 브릿지 다음에 같은 방식으로 끼운다.
  - ⛔ `nativePrintBridge.js` · `NativePrintPlugin.kt` · `OffscreenHtmlRenderer.kt` · `PrinterRegistry.kt` · `NativeEcrPlugin.kt` 는 **0줄 변경**(검증 때 diff 로 증명).
  - `MainActivity.java` 변경은 «두 번째 파일도 끼우기» 뿐. 채널 만들기도 브릿지에서 한다(앱을 한 번은 열어야 토큰이 생기므로 충분).
  - 계약(화면이 읽는 유일한 면 — 얇게 유지해 앞으로는 웹 배포만으로 고친다):
    ```
    window.__NATIVE_PUSH = {
      available: true,
      contract: 1,
      checkPermission():   Promise<'granted'|'denied'|'prompt'>,
      requestPermission(): Promise<'granted'|'denied'|'prompt'>,
      getToken():          Promise<{ ok:true, token } | { ok:false, error }>,   // register() → 'registration' 기다림 · 15초 시간 초과
      onToken(cb),          // 토큰이 바뀌면
      takePendingOpen():   { url, category } | null,                            // 알림을 눌러 앱이 열렸을 때 1회
      onOpen(cb),
      deviceLabel:         string                                               // user_agent 로 보낼 기기 표시
    }
    ```
  - 플러그인이 없으면(`Cap.Plugins.PushNotifications` 없음) 조용히 끝 — `__NATIVE_PUSH` 가 안 생긴다 = 화면은 «이 앱 버전은 아직 알림 없음» 을 보인다.
  - Google 서비스가 없는 기기(일부 POS 단말)는 `getToken()` 이 `{ ok:false, error:'…' }` — 앱이 죽지 않아야 한다(§6 V-6).
  - 끼울 때 채널 2개 만들기(멱등): `ph_urgent` «Orders & calls»(중요도 높음) · `ph_general` «General»(보통). **채널 ID 는 한 번 나가면 못 바꾼다** — 이 두 이름으로 고정.

### D6. 화면(웹) — `services/push.ts` 안에 앱 갈래
- 판정: `window.Capacitor?.isNativePlatform?.()` 가 참이면 «앱 안»(이 값은 페이지 시작 때 이미 있다). 그때 `__NATIVE_PUSH` 를 최대 10초(0.5초 간격) 기다린다 — 브릿지가 늦게 끼워지기 때문. 끝까지 없으면 «옛 앱» = 아무것도 안 함.
- 같은 함수 이름을 유지하고 안에서 가른다(부르는 곳 `AuthContext`·`PushPreferencesCard`·`NotificationToaster` 는 그대로):

  | 함수 | 앱 갈래에서 하는 일 |
  |---|---|
  | `subscribeToPush()` (설정에서 «켜기») | `requestPermission()` → granted 아니면 `denied` · `getToken()` → `POST {transport:'fcm', token, user_agent:deviceLabel}` |
  | `attachPushToCurrentUser()` (로그인·세션 복원) | PIN 세션이면 끝 · `checkPermission()==='granted'` 일 때만(새로 묻지 않음) `getToken()` → POST |
  | `detachPushOnLogout()` | 마지막으로 등록한 토큰(localStorage `ph_native_push_token`)으로 DELETE |
  | `unsubscribeFromPush()` («끄기») | 같은 DELETE (FCM 토큰 자체는 지우지 않는다) |
  | `reconcilePermissionState()` | 권한이 denied 로 바뀌었고 등록한 토큰이 있으면 DELETE |
  | (새) 토큰 바뀜 | `onToken` → 로그인 중·PIN 아님이면 `POST {…, replaces: 옛 토큰}` |
- **«기기 알림 = 지금 로그인한 계정» 규칙은 웹과 글자 그대로 같다**(`docs/PWA_PUSH_NOTIFICATIONS.md` §9): 비밀번호 로그인·세션 복원 때 옮기고, 로그아웃 때 떼고, **직원 PIN 전환으로는 주인이 안 바뀐다.**
- `PushPreferencesCard`:
  - 지금은 `isPushSupported()` 가 거짓이면 바로 «지원 안 함» 상자다 → 앱 안이고 `__NATIVE_PUSH.available` 이면 **보통 카드(켜기·조용한 시간·매장별·시험 발송)** 를 보인다. 권한 상태는 `checkPermission()` 으로.
  - 새 문구(4언어): Google 서비스 없는 기기 «이 기기는 Google 서비스가 없어 앱 알림을 받을 수 없습니다» · 권한 거부 «안드로이드 설정 > 앱 > Purple POS > 알림에서 허용».
  - 🔧 **오늘 고친 문구의 구멍 하나**: «이 앱 버전은 아직 알림 없음 · 앱 업데이트로» 는 `useIsNativeShell()`(종류 안 가림)에 걸려 있어 **윈도우 앱에서도** 뜬다. 윈도우 앱에는 올 업데이트가 없다 → `useIsNativeShell('android')` 로 좁히고, 윈도우 앱은 일반 «지원 안 함» 문구로.
- **알림을 눌렀을 때** — 새 작은 부품 하나(`components/Common/NativePushOpenHandler.tsx`, `App.tsx` 의 `NotificationToaster` 옆 · Router 안):
  - `takePendingOpen()` + `onOpen` 으로 받은 `url` 이 **같은 사이트 경로**(`/` 로 시작 · `//` 아님)일 때만 **화면 안 이동**(`navigate(url)`). 그 밖은 앱만 앞으로.
  - ⛔ 전체 새로고침(`location.href =`) 금지 — 계산대 태블릿에서 인쇄 폴러가 도는 화면을 다시 띄우게 된다.
  - ⛔ `MainLayout.tsx`(🔒)에 넣지 않는다.
- 주문 알림음 등 화면 안 소리는 지금 그대로(이 설계는 OS 알림만 더한다).

### D7. 앱 버전·업데이트 경로
- 네이티브가 바뀌므로 **0.5.0 / versionCode 11**.
- 0.4.2(code 10)는 «실기기 종이 확인 대기» 상태다. 0.5.0 을 내부 테스트에 올리면 테스터는 0.5.0 을 받는다 → **종이 확인은 0.5.0 으로 한다.** 조건: 인쇄 파일 0줄 변경(§D5) + 인쇄 검증 묶음(V3·V4)을 0.5.0 빌드로 다시 통과(§6 V-7). 이 조건이 깨지면 0.5.0 을 올리지 않는다.
- 피드(`desktop/android-latest.json`)·`--min-code` 규칙은 그대로: Play 프로덕션 게시 + 종이 확인 뒤에만 `--publish-feed`. **알림 때문에 «꼭 업데이트» 를 올리지 않는다**(`--min-code 10` 유지).
- `build-release.sh` 사전검사에 추가(fail-closed — «알림 없는 앱이 조용히 나가는» 것을 막는다):
  - `android/app/google-services.json` 이 있고 `com.purplehere.pos.mobile` client 가 들어 있다
  - APK 권한에 `android.permission.POST_NOTIFICATIONS` 가 있다
  - APK 안 `assets/public/nativePushBridge.js` 가 `src/nativePushBridge.js` 와 같다(인쇄 브릿지 대조와 같은 줄)
  - APK 에 분석 부품이 없다(`com.google.android.gms.measurement` 서비스 없음)

### D8. 하지 않는 것 (범위 밖 — 임의로 넣지 않는다)
- 아이폰 네이티브 앱 · 윈도우 앱 알림 · 알림 소리 고르기 · 카테고리별 채널 세분 · 알림에 그림·버튼 · 직원 PIN 별 알림 · 주제(topic) 구독 · 실패 재시도 큐.
- 같은 폰에 «크롬 웹 알림» 과 «앱 알림» 을 둘 다 켠 사람은 두 번 받는다 — v1 은 막지 않는다(기기마다 끌 수 있음). 실제 불편이 보고되면 그때 판단.

## 3. 바뀌는 파일 (이 목록 밖 변경 = 반려)

| 영역 | 파일 | 내용 |
|---|---|---|
| 서버 | `models/PushSubscription.js` | `transport` 칸 |
| | `scripts/migrate-push-subscription-transport.js` (새) · `scripts/migrations.registry.json` | 칸 추가(멱등) · `deploy` |
| | `services/fcmSender.js` (새) | D2 |
| | `services/pushService.js` | 줄 반복 안 갈래(D3) |
| | `routes/push.js` | subscribe 본문 갈래 · test 문구 · 통계 갈래(D4) |
| | `scripts/health-check.js` · `tests/fcm-sender.test.js` (새) | §6 |
| | `.env`(개발) | 변수 2개 — 열쇠가 온 뒤 |
| 화면 | `src/services/push.ts` | 앱 갈래(D6) |
| | `src/components/Settings/PushPreferencesCard.tsx` | 앱 안 보통 카드 · 문구 구멍 |
| | `src/components/Common/NativePushOpenHandler.tsx` (새) · `src/App.tsx` (한 줄) | 눌렀을 때 이동 |
| | `public/locales/{en,ko,zh,ms}/notifications.json` | 새 문구 |
| 앱 | `mobile-app/package.json` · lock | 플러그인 8.x |
| | `mobile-app/capacitor.config.ts` | `PushNotifications.presentationOptions` |
| | `mobile-app/src/nativePushBridge.js` (새) | D5 계약 |
| | `android/app/src/main/java/…/MainActivity.java` | 두 번째 브릿지 끼우기 |
| | `android/app/src/main/AndroidManifest.xml` · `res/drawable/ic_stat_notify.xml` (새) | 기본 채널·아이콘·색 |
| | `android/app/build.gradle` | 버전 0.5.0 / 11 (그 밖 변경 없음 — google-services 적용 코드는 이미 있음) |
| | `android/app/google-services.json` (새 · Irene 이 준 파일) | |
| | `mobile-app/scripts/build-release.sh` | 사전검사(D7) |
| 문서 | `docs/PWA_PUSH_NOTIFICATIONS.md` §10(새 절) · `mobile-app/docs/ANDROID_APP_DESIGN.md` §11(새 절)·§10 릴리즈 줄 | |

🔒 무접촉: 인쇄 보호 파일 8개 전부 · 앱의 인쇄/ECR 파일(§D5) · `middleware/auth.js` · `sw.js`.

## 4. 순서

**1단계 — Firebase 없이 지금 할 수 있는 것 (Irene 일에 막히지 않음)**
1. 서버: 마이그 + 모델 + `fcmSender`(설정 없으면 `fcm_not_configured`) + `pushService` 갈래 + 라우트 + jest + health-check.
2. 화면: `push.ts` 앱 갈래 · 카드 · 눌렀을 때 부품 · 문구 4언어. (오늘 한 문구 수정과 한 번에 빌드 — 빌드 1회.)
3. 앱 코드: 플러그인 추가 · 브릿지 파일 · MainActivity · manifest · 아이콘 · build-release 검사. (`google-services.json` 이 없어 아직 빌드는 못 한다.)

**2단계 — Irene: Firebase 프로젝트 (외부 화면 · 따로 카드) → 파일 2개가 서버에 옴**

**3단계 — 파일이 온 뒤**
4. 개발 `.env` 변수 2개 · `pm2 restart dev-backend`.
5. 디버그 앱(.dev) 빌드 → Google 서비스 든 에뮬레이터에서 끝에서 끝까지(§6 V-4~V-6).
6. 0.5.0 릴리즈 빌드(AAB) → 인쇄 검증 묶음 재통과(V-7) → Fable 검증(gate).

**4단계 — Irene: Play Console 에 0.5.0 올리기 + 데이터 안전 항목 고치기 (외부 화면 · 따로 카드)**

**5단계 — 운영** (이 방은 배포하지 않는다): 운영 서버에 열쇠 파일 + `.env` 2줄 → 다음 배포(마이그 포함) → Play 에서 받은 0.5.0 으로 폰에서 확인. 운영에 열쇠가 없으면 앱이 토큰을 등록해도 `fcm_not_configured` 로만 남는다(웹 알림은 정상).

## 5. Irene 가 직접 해야 하는 일

### 외부 화면 (따로 카드)
**카드 ① Firebase 프로젝트 만들기** — 지금 바로 가능. 1단계와 나란히.
1. https://console.firebase.google.com → 프로젝트 추가 → 이름 `PurpleHere POS` → Google 애널리틱스 **끔**. (Play 개발자 계정 WOR-PRO Lab 과 같은 Google 계정 권장. PlanQ 프로젝트에 얹지 않는다 — 솔루션끼리 안 섞음.)
2. 안드로이드 앱 추가 2번: 패키지 `com.purplehere.pos.mobile` , 그리고 `com.purplehere.pos.mobile.dev` (둘 다 — 하나만 넣으면 개발용 앱 빌드가 실패). 서명 지문 칸은 비워 둔다.
3. 두 번째 앱까지 넣은 뒤 `google-services.json` 내려받기(두 패키지가 한 파일에 들어 있다).
4. 프로젝트 설정 → 서비스 계정 → «새 비공개 키 생성» → JSON 내려받기. 그리고 두 파일을 서버 `/opt/secrets/` 에 올리기(예: `scp`). **열쇠 파일은 채팅·상황판에 붙여 넣지 않는다.**
- then(다 했어요 뒤): 열쇠를 `/opt/secrets/purplehere-fcm-service-account.json`(600)로, `google-services.json` 을 `mobile-app/android/app/` 로 옮기고 두 패키지가 들어 있는지 읽어 확인 → 3단계.
- 막힐 수 있는 곳: 회사(Workspace) 계정이면 «서비스 계정 키 만들기» 가 조직 정책으로 막혀 있을 수 있다 → 그 화면 오류 문구를 그대로 알려 주면 된다.

**카드 ② Play Console — 0.5.0 올리기 + 데이터 안전** — 3단계가 끝난 뒤(`waitFor` 카드 ①이 아니라 «0.5.0 AAB 준비됨» 이 조건).
1. 내부 테스트 트랙에 `PurplePOS-0.5.0.aab` 올리기.
2. 앱 콘텐츠 → 데이터 보안: «기기 또는 기타 ID» 수집 = 예 · 공유 = 아니요 · 목적 = 앱 기능 · 전송 중 암호화 = 예. (FCM 이 기기 설치 ID 를 쓴다.)

### 우리 서버 안 (배포 때 · 따로 카드 아님)
- 운영 서버에 열쇠 파일 두기 + 운영 `.env` 에 `FCM_SERVICE_ACCOUNT_FILE` · `FCM_ANDROID_PACKAGE=com.purplehere.pos.mobile` — 운영 쓰기라 배포 방/Irene 터미널 몫. 작업기록 «다음 배포 때 필요한 준비» 에 적어 둔다.

### 확인(할 일로 올리지 않음 — 보고 «확인할 곳» 한 줄)
- 폰에서: 개발용 앱(.dev)으로 로그인 → 알림 설정 → 켜기 → 시험 발송 → 앱을 내려 둔 채 알림이 오는지 · 눌러서 그 화면이 열리는지.

## 6. 검증 (무엇으로 증명하는가)

기계 게이트(verify-all · health-check · check-print-guard · build · `--full` mount)는 평소대로. 이 일 고유의 증명:

| # | 증명할 것 | 방법 | 반증(고장주입) |
|---|---|---|---|
| V-1 | 메시지 모양·채널·유효시간·패키지 제한 | jest `fcm-sender.test.js` — `buildMessage` 값 대조 | 표의 한 줄을 바꾸면 실패 |
| V-2 | 갈래와 오류 처리 | jest — `fcmSender.send` 를 가짜로: 200→sent · UNREGISTERED→`expired_at` · 400→만료 안 됨 · 미설정→`fcm_not_configured` 이고 **같은 사람의 웹 줄은 그대로 발송** | `pushService` 갈래를 빼면 실패 |
| V-3 | 등록·옮기기·해제 | health-check(실호출): fcm 등록 → 줄 `transport='fcm'` · 다른 계정으로 같은 토큰 → 같은 줄이 옮겨짐(줄 수 1) · `replaces` 가 내 옛 줄만 지움 · 이상한 토큰 400 · 익명 401 · 기존 웹 등록 본문 그대로 통과. **health-check 는 Google 로 실제 발송하지 않는다.** | — |
| V-4 | 끝에서 끝까지(진짜 FCM) | `android-34/google_apis` 에뮬레이터 + 디버그 앱(.dev) + 개발서버: 로그인 → 켜기(권한 허용) → DB 에 줄 → 앱을 뒤로 → `/api/push/test` → `adb shell dumpsys notification` 에 그 알림(채널 `ph_general`) · `push_logs` `sent` | 개발 `.env` 패키지를 정식 값으로 바꾸면 전달 안 됨(= 패키지 제한이 실제로 막는다는 증명) → 원복 |
| V-5 | 화면에 떠 있을 때 두 번 안 울림 | 같은 에뮬: 앱을 앞에 둔 채 시험 발송 → OS 알림 0 · 화면 안 카드 1 | `presentationOptions` 에 alert 를 넣으면 OS 알림이 생김 |
| V-6 | 계정 따라가기(웹 §9 와 같은 7단계) | A 로그인 → 줄 주인 A · 새로고침 줄 1개 · 로그아웃 0 · B 로그인 B · 로그아웃 없이 A 로그인 A · PIN 세션에서 그대로 · 화면 오류 0 | — |
| V-6b | Google 서비스 없는 기기 | 기존 AOSP 에뮬(`purplepos-ci-36`): 앱이 뜨고 · 카드가 «Google 서비스 없음» 문구 · 화면 오류 0 | — |
| V-7 | 인쇄 무손상 | 인쇄·ECR 파일 `git diff` 0줄 + 인쇄 검증 묶음 V3·V4 를 0.5.0 빌드로 재통과 + `check-print-guard` | — |
| V-8 | 눌렀을 때 | 에뮬에서 알림 누름 → 앱이 그 경로를 **새로고침 없이** 연다(페이지 로드 이벤트 0) · 바깥 주소(`https://…`·`//…`)는 이동 안 함 | — |
| V-9 | 옛 앱·브라우저 무영향 | 0.4.2(브릿지 없음) → «앱 업데이트» 문구 · 크롬 웹 알림 등록·발송 지금 그대로 · 윈도우 앱은 일반 문구 | — |

- 에뮬레이터·빌드는 메모리 자리표(`mem-slot`)를 거친다. 막히면 기다린다.
- **확인 불가로 남는 것(정직하게 적는다)**: 실제 폰 제조사별 절전(삼성·샤오미 등)에서 늦게 오는지 · Play 에서 받은 정식 앱 + 운영 서버 조합(운영 배포 뒤에만 가능).

## 7. 위험과 대응

| 위험 | 대응 |
|---|---|
| 인쇄 앱에 새 부품이 들어가 인쇄가 흔들림 | 인쇄 파일 0줄 · V-7 재통과 · 종이 확인 전 피드 게시 금지(기존 규칙) |
| 코드가 마이그보다 먼저 운영에 감 → 웹 알림까지 죽음 | 레지스트리 `deploy` 등록 + 배포 순서 게이트 확인(gate 항목) |
| 개발서버가 운영 기기에 알림 | `restricted_package_name` + V-4 반증 |
| 우리 메시지 실수로 전 기기 만료 | 400 은 만료 처리 안 함(D2) |
| 열쇠 유출 | `/opt/secrets` 600 · 저장소·채팅·상황판 금지 · `.env` 에는 경로만 |
| Capacitor 9 로 딸려 올라감 | 플러그인 8.x 고정 · lock 파일 diff 에서 `@capacitor/core` 버전 그대로인지 확인 |
| 채널 이름을 나중에 바꾸고 싶어짐 | ID 는 못 바꾼다 — `ph_urgent`·`ph_general` 로 확정. 세분은 새 ID 추가로만 |
| Google 서비스 없는 POS 단말 | 앱은 그대로 동작(알림만 없음) · 문구로 안내(V-6b) |
