# Play Console › App content (앱 콘텐츠) — 신고 10개 답안

> 2026-12-13 · 앱 0.5.0(versionCode 11, 알림 들어간 판) 기준. 앱은 원격 웹(https://purplehere.com/pos)을 띄우는 껍데기라, 웹앱이 모으는 것이 곧 앱이 모으는 것이다.
> 근거가 붙은 사실은 `data-safety.md`(수집 항목 표)와 `app-access.md`(심사자 안내)에 있다. 이 파일은 화면에 넣을 **답** 만 순서대로 모은다.
> 설계: `/var/www/.claude/fable-design-20261012-play-store.md` §7·I6 · 알림: `/var/www/.claude/fable-design-20261211-android-fcm-push.md`.
> ⚠ 개인정보처리방침보다 넓게 선언하면 거부된다. 알림 토큰 문장은 2026-12-13 방침에 넣었다(4언어) → **운영 purplehere.com/privacy 에 실린 뒤(다음 배포) Data safety 를 제출**한다.

| # | 항목 (Play 화면 이름) | 답 |
|---|---|---|
| 1 | Privacy policy | `https://purplehere.com/privacy` |
| 2 | App access | **All or some functionality is restricted** → 안내 1건 추가 — 내용은 아래 §2 (= `app-access.md`) |
| 3 | Ads | **No, my app does not contain ads** |
| 4 | Content rating | 설문 — 아래 §4 |
| 5 | Target audience and content | 대상 연령 **18 and over** 만 · 어린이에게 호소하는 앱 아님 |
| 6 | News apps | **No** |
| 7 | Data safety | 아래 §7 |
| 8 | Government apps | **No** |
| 9 | Financial features | 아래 §9 |
| 10 | Health apps | **No** (건강 기능 없음 — 목록에서 아무것도 고르지 않음) |
| + | Advertising ID (목록에 보이면) | **No** — 광고 ID 를 쓰지 않음 (출시 APK 권한에 `AD_ID` 없음 · 광고·분석 SDK 없음, 2026-12-13 확인) |

## §2 App access — 심사자 안내 (`app-access.md` 그대로)
- Name: `Demo restaurant (no password)` · Username/Password: 비움
- Any other information:
  > The app opens on the PurpleHere sign-in screen. Below the sign-in form there are "Demo account" cards.
  > Tap the "Restaurant" demo card to enter a demo restaurant without a password — no real customers or payments.
  > From there: POS (take an order), Floor plan, Live orders, Kitchen display and Settings › Printers.
  > Demo data is reset every night (GMT+8).
  > Printing needs a physical Bluetooth or network thermal printer; without one, print buttons show "no printer configured".
  > Notifications: open "Notifications" in the menu, turn on "Enable push notifications on this device", then tap "Send test push".

## §4 Content rating (설문)
- Email: 회사 지원 메일(개인정보처리방침 연락처와 같은 주소)
- Category: **All Other App Types** (업무용 도구 · 게임 아님 · 소셜/커뮤니케이션 앱 아님)
- 폭력·성·욕설·마약·도박·공포 문항: 전부 **No**
- Does the app allow users to interact or exchange content? → **No** — 앱 안 메시지는 매장·본사·공급업체 업무 문의뿐이고, 모르는 사람끼리 사귀거나 공개 글을 올리는 기능이 없다. (심사 화면이 «업무 메시지도 포함» 이라고 묻는 문구면 **Yes** 로 하고 «moderation: account-based, business users only» — 문구를 보고 최종)
- Shares user location? → **No** (위치 권한 없음)
- Allows digital purchases? → **No** (앱 안에서 요금제 결제 숨김 — Play 결제 정책 · 매장이 손님에게 받는 결제는 «앱 안 디지털 구매» 가 아님)
- 예상 결과: Everyone / PEGI 3 수준

## §5 Target audience
- 연령: **18 and over** 하나만 체크 (매장 직원·관리자용 업무 앱, 계정은 웹에서 매장이 만들어 줌)
- «Could the app unintentionally appeal to children?» → **No**

## §7 Data safety
첫 질문
- Does your app collect or share any of the required user data types? → **Yes**
- Is all of the user data collected by your app encrypted in transit? → **Yes**
- Which of the following methods of account creation does your app support? → 앱 안에서 가입 없음 — **My app does not allow users to create an account** 가 있으면 그것, 없으면 «Username and password» (로그인만)
- Do you provide a way for users to request that their data is deleted? → **Yes** · Delete account URL `https://purplehere.com/account-deletion`

수집 항목 — 모두 **Collected: Yes · Shared: No · Processed ephemerally: No**
| 종류 | 필수/선택 | 목적 |
|---|---|---|
| Personal info › Name | Required | App functionality, Account management |
| Personal info › Email address | Required | Account management |
| Personal info › Phone number | Optional | App functionality |
| Personal info › Address | Optional | App functionality |
| Financial info › Purchase history | Required | App functionality |
| Photos and videos › Photos | Optional | App functionality |
| Messages › Other in-app messages | Optional | App functionality |
| App activity › App interactions | Optional | Analytics |
| Device or other IDs | Required | App functionality |

선언하지 않음: Location · Contacts · Health · Files and docs · Calendar · Audio · Web browsing · App info and performance(크래시 SDK 없음).
«Shared: No» 근거 — 처리 위탁(서버 호스팅·메일 발송·Google 알림 전달 FCM·분석)은 Play 정의상 «공유» 가 아니다.

## §9 Financial features
- 앱 자체는 대출·지갑·송금·투자·암호화폐가 아니다. 매장이 손님 결제를 받는 POS(카드 단말기 연결)다.
- 목록에 «결제 처리 / Payment processing / point-of-sale» 류 항목이 있으면 그것 하나, 없으면 **My app doesn't provide any financial features**.
- 권고(설계 2026-10-12): «제공 안 함» — 화면 목록 문구를 보고 최종.

## 제출 순서
1. 1·2·3·4·5·6·8·9·10·광고 ID 는 지금 넣어도 된다(방침과 무관).
2. **7 Data safety 는 운영 개인정보처리방침에 알림 토큰 문장이 실린 뒤**(다음 배포) 제출한다 — 확인: `https://purplehere.com/privacy` 에 «Firebase Cloud Messaging» 문구.
3. 내부 테스트에는 위 10개가 없어도 된다. 프로덕션 트랙 출시 전에만 필요.
