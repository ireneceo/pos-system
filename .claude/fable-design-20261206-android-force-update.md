# 안드로이드 계산대 앱 — 낮은 버전이 남지 않게 하기 (Fable 설계 · 2026-12-06)

Irene 원문: «안드로이드앱 자동업데이트 되게 해줘. 낮은 버전을 고객이 그대로 스잖아 방법 없어?»

앞선 설계: `.claude/fable-design-20261004-android-update.md`(업데이트 카드) · `.claude/fable-design-20261012-play-store.md`(Play 등록, D3 = 자가 업데이트 삭제) · `mobile-app/docs/ANDROID_APP_DESIGN.md` §8-7·§10.

---

## 1. Irene 질문에 대한 답

**방법은 있다. 다만 «아무도 안 눌러도 저절로» 는 Google Play 로 설치한 기기만 가능하고, 지금 매장이 낮은 버전에 머무는 이유는 업데이트 장치가 없어서가 아니라 «새 버전을 아직 알리지 않아서» 다.**

1. **지금 0.3.4 매장(28 · 29)에 카드가 안 뜨는 원인은 한 가지** — 업데이트 안내가 읽는 목록(피드)이 0.3.4 에 멈춰 있다. 0.4.2 는 11-08 에 만들어졌지만 «실프린터 종이 확인 뒤에만 알린다»(🔒 인쇄 규칙 + 11-02 Irene «권고대로») 에 걸려 한 달째 대기 중이다. 종이 확인이 끝나면 피드를 올리고, 다음 배포 뒤 0.3.4 매장은 카드에서 «업데이트» 한 번 + 안드로이드 설치 창 «설치» 한 번으로 0.4.2 가 된다(0.3.4 에는 앱 안 설치 기능이 들어 있음 · 같은 서명이라 덮어 설치).
2. **완전 무음 자동 설치는 안드로이드가 막는다.** 직접 받은(사이드로드) 앱은 기기 관리 프로그램(MDM)으로 묶인 기기가 아니면 설치 창을 사람이 한 번 눌러야 한다. 우리가 코드로 넘을 수 없는 선이다.
3. **진짜 «자동» 은 Play 설치본** — Play 가 알아서 올린다. 그러려면 Play 정식 공개(프로덕션)가 필요하다. 지금은 내부 테스트뿐이라 매장 기기는 Play 로 받을 수조차 없다.
   - 정직한 한계: Play 자동 업데이트는 «충전 중 · 와이파이 · 앱을 쓰고 있지 않을 때» 돈다. 계산대 태블릿은 앱이 종일 화면에 떠 있어 Play 도 며칠씩 늦을 수 있다(실기기 확인 못 함). 그래서 Play 설치본에도 아래 «꼭 업데이트» 카드가 뒷받침으로 필요하다.
4. **지금 장치의 빈틈** — 카드의 «나중에» 가 24시간씩 무한히 미뤄진다. 직원이 계속 미루면 낮은 버전이 그대로 남는다. 이걸 막는 «최소 버전» 개념이 없다. → 이 방에서 만든다(§3).

## 2. 결정

| # | 결정 | 이유 |
|---|---|---|
| D1 | **피드에 «최소 버전»(`minVersionCode`)을 둔다. 그보다 낮은 앱은 «꼭 업데이트» 카드** — 일반 카드와 같은 자리, 제목·문구가 다르고 «나중에» 는 2시간만 + 앱을 다시 켜면 다시 뜬다. | 무한 미루기를 끊는다. 웹 쪽 변경이라 **이미 깔린 모든 버전(0.3.4 포함)에 배포 즉시 적용**되고 새 앱을 만들 필요가 없다. |
| D2 | **계산대를 막는 전체 화면 강제는 만들지 않는다.** 주문·결제·인쇄는 낮은 버전에서도 계속 된다. | 설치가 실패하는 기기(Play 없는 POS 단말 · 설치 권한 꺼짐 · 네트워크)에서 강제 화면은 곧 영업 중단이다. 인쇄 문제로 올리려는 업데이트가 매장을 세우면 본말전도. 되돌리기도 어렵다(피드가 운영에 나간 뒤에는 배포로만 풀림). |
| D3 | **최소 버전의 출처는 피드 하나**(`android-latest.json`, `build-release.sh` 만 생성). 웹 소스에 버전 숫자를 적지 않는다. | 기존 원칙(«프론트 APK 버전 리터럴 금지» · `check-desktop-feed`) 그대로. 백엔드 `printWatch.MIN_APP_VERSION` 은 감시 기준이라 별개로 두고 **이번에 건드리지 않는다**(그 파일은 다른 작업의 미커밋 변경이 있음). |
| D4 | **0.4.2 를 알리는 순서는 그대로: 종이 확인 → `--publish-feed` → 다음 배포.** 이번 장치가 생겼다고 종이 확인을 건너뛰지 않는다. 그때 최소 버전 = 10(0.4.2). | 0.4.2 는 인쇄 그리기 방식이 바뀐 판이다(🔒 규칙 3 · §10 «실기기 종이 확인 전 피드 게시 금지»). 0.3.4·0.4.0 은 그림 티켓 백지 결함판이라 «꼭» 대상이 맞다. |
| D5 | **Play In-App Updates(앱이 직접 띄우는 강제 업데이트 화면)는 지금 안 만든다.** | 네이티브 변경 = 새 버전(0.4.3) + 게이트 + 종이 확인 한 번 더 + Play 설치본에만 효과(현재 0대). D1 카드가 Play 설치본도 덮는다(버튼 = Play 열기). 다시 볼 조건: D4 배포 2주 뒤에도 인쇄 지킴이 `old_app` 경고가 남고 그 기기가 Play 설치본일 때. |
| D6 | **자가 업데이트 플러그인(0.3.x 방식) 되살리기 · play/sideload 두 벌 빌드는 하지 않는다.** | Play 정책 위반 · 10-12 설계 D3 에서 이미 기각(산출물·검증 2배). |
| D7 | 사이드로드 매장을 Play 로 옮기는 안내(«Play 에서 받기» 우선)는 **Play 정식 공개 뒤 다음 버전 때** 설계한다. 지금은 만들지 않는다. | Play 에 공개본이 없으면 검증할 수 없다. 같은 서명이라 Play 가 더 높은 버전을 «업데이트» 로 보여 주는 것은 10-12 D1 의 전제이나, 첫 전환 때 확인 창이 뜨는지는 **실기기 확인 못 함**. |

## 3. 이 방에서 지금 만들 것 (개발서버 · 운영 쓰기 0 · 🔒 인쇄 보호 파일 무접촉)

### 3-1. 피드 규격 — `minVersionCode` (선택 칸)
- `android-latest.json` 에 정수 `minVersionCode`. **없으면 지금과 똑같이 동작**(현재 0.3.4 피드는 그대로 유효).
- `mobile-app/scripts/build-release.sh --publish-feed [--min-code N]`
  - `--min-code` 를 주면 그 값, 안 주면 **직전 피드의 값을 이어받는다**(없었으면 칸 없음).
  - 거부: N 이 정수가 아님 · N > 이번 versionCode · N < 직전 피드의 minVersionCode(내려가기 금지).
- `dev-backend/scripts/check-desktop-feed.js` `checkAndroidApk()`: 칸이 있으면 `1 ≤ minVersionCode ≤ versionCode` 인 정수가 아닐 때 실패.
- ⛔ **이 방에서 `dev-frontend-build/desktop/` 의 피드·APK 를 바꾸지 않는다** — 그 폴더는 /배포 7a 가 그대로 운영에 복사한다. 스크립트 검증은 임시 폴더 사본으로(작업 전후 `desktop/android-latest.json` · `PurplePOS.apk` sha256 동일함을 숫자로 남긴다).

### 3-2. 웹 — 판정 (`dev-frontend/src/utils/nativeAppUpdate.ts`)
- `AndroidFeed` 에 `minVersionCode: number | null`. `parseFeed`: 칸이 없거나 모양이 틀리면 `null`(피드 전체를 버리지 않는다 — 일반 카드는 살아야 함).
- `isRequired(feed, current)` = `isNewer(feed, current)` 이고 `feed.minVersionCode != null` 이고 `current.versionCode != null` 이고 `current.versionCode < feed.minVersionCode`.
  - 현재 versionCode 를 못 읽으면 «꼭» 이 아니라 **일반 카드**(지금 동작 유지).
  - **구현 전 실측 1건(의무):** 0.3.4 앱이 `__NATIVE_PRINT.versionCode` 를 실제로 채우는지(에뮬레이터 + `desktop/PurplePOS-0.3.4.apk`, 또는 0.3.4 태그의 브릿지 소스). 안 채우면 여기서 멈추고 Fable 에 다시 — 피드에 `minVersionName` 을 같이 싣는 쪽으로 바꿔야 한다(0.3.4 가 핵심 대상이라 이게 틀리면 전체가 무의미).
- 미루기: «꼭» 일 때는 `localStorage` 24시간이 아니라 **`sessionStorage` 에 2시간**(키 분리 `pos.native-update.snoozed`). 앱을 껐다 켜면 다시 뜬다. 일반 카드의 24시간 규칙은 그대로.

### 3-3. 웹 — 훅·카드
- `hooks/useNativeAppUpdate.ts`: `required: boolean` 반환 추가, `dismiss` 가 `required` 에 따라 위 두 저장 중 하나를 쓴다. 설치 경로 3갈래(Play / 앱 안 설치 / 브라우저 넘김)는 **한 줄도 바꾸지 않는다**.
- `components/Common/NativeAppUpdateBanner.tsx` (`required` 일 때만 달라짐):
  - 제목 «Update required — Purple POS {{version}}» · 본문 «This version is no longer supported and may print incorrectly. Update now — your login and settings stay as they are. ({{current}} → {{version}})»
  - 버튼 «Update»(주) · «Later» → «Remind me in 2 hours». 오른쪽 위 × 는 숨긴다(같은 동작 단추가 둘일 필요 없음).
  - 테두리 `#F59E0B` 1줄로 일반 카드와 구분. 장식 이모지·새 styled 버튼 금지(공용 `Button` 그대로). 자리·크기·z-index 는 그대로 — POS 화면 배치를 건드리지 않는다.
  - 뜨는 조건(앱 안 + 로그인 + 손님 화면 아님)은 그대로.
- `pages/Settings/AndroidPrinterSetup.tsx` 의 업데이트 줄: `required` 면 같은 문구 «Update required» 로(색은 그 화면이 이미 쓰는 경고색을 grep 으로 확인해 맞춘다).
- i18n: `common` 네임스페이스 `nativeUpdate.requiredTitle` · `requiredBody` · `remindLater` — en·ko·zh·ms 4개 모두. `npm run i18n:verify`.

### 3-4. 문서
- `mobile-app/docs/ANDROID_APP_DESIGN.md` §8-7 에 «최소 버전» 한 단락 + §10 표 아래 «0.4.2 피드 게시 명령 = `--publish-feed --min-code 10`».
- `.claude/session-state.md` «다음 할 일 — 0.4.2 사이드로드 피드» 항목의 명령을 위와 같이 고친다.

### 3-5. 검증 (팀원 실행 → 결과 숫자를 Fable 판정에)
1. jest(순수 함수): `parseFeed` 칸 없음/정상/틀린 모양 · `isRequired` 경계(code = min-1 / = min / 못 읽음 / 피드가 새것 아님) · 미루기 2시간·세션 한정. **고장주입:** `<` 비교를 지우면 실패하는지 1회.
2. 실브라우저(Playwright, 기존 «앱 흉내» 방식 — `__PURPLE_DESKTOP`·`__NATIVE_PRINT` 주입 + 피드 응답 가로채기. 실제 피드 파일은 안 바꿈):
   - code 7 + 피드 {code 10, min 10} → «꼭» 카드 · × 없음 · «2시간 뒤» 누르면 사라짐 → 새 세션에서 다시 뜸
   - code 10 + 같은 피드 → 카드 없음
   - code 9 + 피드 {code 10, min 8} → 일반 카드(24시간 «나중에» 그대로)
   - 피드에 min 없음 → 지금과 동일(회귀)
   - 손님 화면·비로그인 → 안 뜸 · console.error 0
3. 스크립트·게이트: 임시 폴더에서 `--min-code` 정상/초과/내려가기 3경우 · `check-desktop-feed` 가 `min > versionCode` 피드를 실패시키는지(고장주입) · 실제 `desktop/` sha256 전후 동일.
4. `check-print-guard`(변경 0) · `check-design-guard` · `check-sensitive-diff`(대상으로 뜨면 Fable 게이트 1회, 아니면 «Fable 미검증(자체 검증)» 숫자로) · 프론트 변경 확정 뒤 빌드 1회 → `verify-all --full` 1회 → SW 버전은 맨 끝.
5. 확인 못 하는 것(그대로 적는다): 실기기 0.3.4 태블릿에서의 카드 → 설치 창 흐름 · Play 설치본의 자동 업데이트 시점.

### 3-6. 범위 밖 (이 방에서 하지 않는다)
- 피드를 0.4.2 로 올리기(`--publish-feed`) — 종이 확인 뒤 기존 «다음 할 일».
- 네이티브(`mobile-app/android/`) 변경 · 새 APK/AAB.
- `services/printWatch.js` · 인쇄 보호 파일 8개.
- 매장 28 의 PRINTER_NOT_FOUND 원인 — 별건. **0.4.2 가 그걸 고친다는 근거는 없다**(0.4.x 수정은 그림 티켓 백지·속도). 보고에 «업데이트하면 28 인쇄 실패가 풀린다» 고 쓰지 않는다.

## 4. 그 뒤 순서 (이 방 밖)

| 순서 | 무엇 | 누가 | 막는 것 |
|---|---|---|---|
| ① | 태블릿에 0.4.2 설치 + 와이파이 프린터 종이 한 장(한글·로고 티켓) | Irene | — (11-08 부터 대기. **전체의 유일한 병목**) |
| ② | `build-release.sh --publish-feed --min-code 10` → 다음 배포 때 운영 | 방 → 정기 배포 | ① |
| ③ | 배포 뒤 측정: 인쇄 지킴이 `old_app` 경고가 28·29 에서 사라지는지(날짜별) | 방 | ② |
| ④ | Play 정식 공개 심사 요청(공개 직전 결제 정책 원문 재대조 포함) | Irene(Play 콘솔 = 외부 화면 → 따로 카드) | ① (요금제 숨김은 이미 운영에 나감) |
| ⑤ | D5(Play 강제 화면)·D7(사이드로드 → Play 옮기기) 다시 판단 | Fable | ③ 2주 결과 · ④ 공개 |

## 5. Irene 에게

**새로 정할 것은 없다**(강제 수준 = D2 로 Fable 이 정함 · 0.4.2 를 Play 보다 먼저 피드에 올리는 것은 11-02 에 이미 «권고대로»).

필요한 것은 **이미 열려 있는 확인 하나** — 0.4.2 종이 확인. 공용 규칙상 확인은 할 일 카드가 아니라 보고 «확인할 곳» 한 줄이다:
- `https://dev.purplehere.com/dev-apps/PurplePOS-0.4.2.apk` — 폰/태블릿에서 설치 → 한글·로고 티켓 한 장이 백지 없이 나오는지(이 «확인 완료» 가 나면 0.3.4 매장에 «꼭 업데이트» 카드가 다음 배포부터 뜬다)

**Fable 권고:** 종이 확인을 먼저. 확인 없이 0.3.4 매장(실고객 29 포함)에 인쇄 방식이 바뀐 판을 «꼭 업데이트» 로 미는 것은 권고하지 않는다 — 백지 티켓이 한 번이라도 나오면 그 매장은 되돌릴 길이 없다(낮은 버전 재설치는 앱 삭제 필요).

Play 정식 공개 심사 요청은 ① 뒤에 «Irene 할 일»(외부 화면 · `apart`: Play 콘솔 작업, `then`: 공개 확인 뒤 D7 설계)로 올린다 — 이미 같은 카드가 있으면 새로 만들지 않는다.
