# Fable 설계 — 신규고객 유입 보기 (방문·가입 출처·사용 통계) 1단계

- 종류: design + calc · 2026-12-28 · 조사 때 HEAD 827ff5d11
- 범위: 정찰 계획 `/var/www/.claude/plans/qmy5ki26u.md` 의 **1단계**(세기 + 화면). 2·3단계는 §11 에 권고만.
- 코드 변경 없음(이 문서만). 운영은 읽기 조회 4건만 했다(아래 §1 근거).
- 끝난 뒤 **Fable 검증(gate) 대상**: 가입 라우트 접촉 · 공개 주소 추가 · 운영 DB 표 추가.

## 0. 요지

1. 표 3개를 새로 만든다 — `landing_visits`(숫자) · `landing_visitors`(하루 단위 해시) · `acquisition_sources`(가입·문의가 어디서 왔는지 한 줄씩). users·문의 표에는 칸을 더하지 않는다.
2. 유입 판정은 `services/trafficSource.js` **한 곳**. 방문과 가입·문의가 같은 함수를 쓴다.
3. 화면은 새 메뉴가 아니라 **기존 System Admin «Report» 화면의 다섯째 탭 «Growth»**(`/pos/admin/report?tab=growth`). `MainLayout.tsx`(인쇄 보호파일 · 다른 방 미커밋 변경 있음)는 **건드리지 않는다.**
4. 통계 정의에서 그대로 쓰면 틀리는 곳이 두 군데 있다(§1). 이 둘이 이 설계의 핵심이다.

## 1. 먼저 알아야 할 사실 두 가지 (운영 읽기로 확인)

### 1-1. «유료» 를 `status='paid'` 로 세면 47, 실제 돈 낸 청구서는 3
운영 플랫폼 청구서(issuer_type='system_admin') 중 paid:

| invoice_category | payer_type | 건수 | 금액 > 0 |
|---|---|---|---|
| subscription | restaurant | 25 | 0 |
| subscription | brand_manager | 19 | 0 |
| pos_subscription | restaurant | 3 | 3 |
| consulting | brand_manager | 1 | 1 |
| service | restaurant | 1 | 0 |

`subscription` 44건은 전부 0원이다(무료 요금제 청구서가 paid 로 닫힘). `subscription_id` 는 전부 NULL 이라 쓸 수 없다.
→ **유료 정의는 «금액 > 0» 을 반드시 포함한다**(§6 P1).

### 1-2. 스스로 가입한 새 고객은 다음 배포 때 «시험 계정» 으로 바뀐다
`scripts/mark-demo-accounts.js` 는 매 배포마다 «실고객 명단(is_real_customer)에 없으면 전부 is_test=1» 로 찍는다. 스스로 가입한 계정·매장은 명단에 없으므로 다음 배포에서 is_test=1 이 된다.
운영 2026-06 이후 업체 관리자 계정: is_test=0 은 2개뿐이고, **시험용 메일이 아닌데 is_test=1 인 계정이 4개**(매장 관리자 2026-06 2개 · 2026-07 1개 · 오너 2026-09 1개, 오너는 이메일 확인까지 마침). 진짜 가입인지 시험인지는 이 조회로 가릴 수 없다 — **확인 못 함**.

이 설계에 주는 영향: **신규 가입 수를 `is_test=0` 으로 세면 안 된다.** 배포할 때마다 가입 수가 0 으로 돌아간다. → 가입은 `acquisition_sources` 줄(가입 순간에 한 번 쓰고 배포가 건드리지 않는 자리)로 센다(§6 S1).

이 설계 밖의 문제(고치지 않음 · 따로 알림): is_test=1 이 되면 그 계정은 알림 관문에서도 빠진다. 즉 새 고객이 가입해도 다음 배포 뒤 알림을 못 받을 수 있다. Growth 화면의 «최근 가입» 표에 «실고객 표시» 칸을 두어 Irene 가 볼 수 있게만 한다(§8-4). 고치는 일은 별도 설계가 필요하다(deny-by-default 를 뒤집으면 시험 계정에 실메일이 나가는 반대 사고).

## 2. 구조 결정

| 정한 것 | 결정 | 까닭 |
|---|---|---|
| 출처 저장 자리 | 새 표 `acquisition_sources` 하나 | 가입·문의·견적이 같은 모양 · User 모델 무접촉 · «이 줄이 있다 = 공개 가입 길로 들어옴» 이 되어 직접 가입과 관리자 생성이 앞으로 갈린다 · 배포 마킹이 안 건드림 |
| 출처를 받는 문 | 가입 요청 본문에 같이 실음(`src`) | 업체 가입에 구글·애플 가입이 없어 PlanQ 식 «로그인 뒤 한 문» 이 필요 없다. 요청 하나로 끝나고 가짜 값을 남의 계정에 붙일 길이 없다 |
| authService | **고치지 않는다** | 역할 5갈래 트랜잭션 안에 넣지 않는다. commit 뒤 라우트에서 이메일로 계정을 찾아 한 줄 쓴다 |
| 나라 판정 | `maxmind` + `@ip-location-db/dbip-country-mmdb` (PlanQ 와 같은 것) | 운영이 Cloudflare 뒤가 아니라 CF 나라 헤더가 없다. 로드 실패는 전부 'ZZ', 절대 throw 안 함. 화면에 «IP Geolocation by DB-IP» 표기 |
| 화면 자리 | Report 화면 탭 | MainLayout 무접촉 → print-guard 지문 변화 0 |
| 순방문자 표에 더할 칸 | source · lang · device · saw_signup | 유입별·언어별 «사람 기준» 분모와 «가입 화면을 본 사람» 을 얻으려면 필요. PlanQ 는 나라만 있다 |
| 광고 관리 | 안 만든다 | 유입 이름에 `paid:<source>` 만 구분해 둔다(광고를 시작해도 자연 유입에 안 섞이게) |
| 블로그 `view_count` | 그대로 둔다 | 새 집계가 `/blog/<slug>` 방문을 따로 센다. 옛 숫자는 새로고침·봇을 세므로 Growth 화면에 쓰지 않는다 |

## 3. 표 (마이그 = `scripts/migrate-landing-visits-20261228.js` 하나 · 멱등 `CREATE TABLE IF NOT EXISTS` · registry `deploy`)

마이그 파일 안에 표 이름 세 개를 글자로 적는다(배포 표 대조). ENUM 을 쓰지 않는다(전부 VARCHAR — 값이 늘어도 마이그 불필요).

**landing_visits** — 날짜×페이지×유입×기기×나라×언어 숫자
- `visit_date` DATE · `path` VARCHAR(200) · `source` VARCHAR(80) · `device` VARCHAR(10)(mobile/desktop) · `country` CHAR(2) 기본 'ZZ' · `lang` CHAR(2) 기본 'en' · `views` INT · created_at/updated_at
- UNIQUE(visit_date, path, source, device, country, lang) · INDEX(visit_date)

**landing_visitors** — 하루 단위 되돌릴 수 없는 해시
- `visit_date` DATE · `visitor_hash` CHAR(32) · `country` CHAR(2) · `source` VARCHAR(80) · `lang` CHAR(2) · `device` VARCHAR(10) · `saw_signup` TINYINT 기본 0 · created_at/updated_at
- UNIQUE(visit_date, visitor_hash). 그날 첫 방문의 값이 남는다(INSERT IGNORE). `source` 가 internal 이면 'direct' 로 적는다.

**acquisition_sources** — 가입·문의 한 건에 한 줄
- `subject_type` VARCHAR(30): `user` · `referral_partner` · `contact_inquiry` · `hardware_quote`
- `subject_id` INT · `role` VARCHAR(40) NULL(가입 때 역할 그대로)
- `channel` VARCHAR(80)(브라우저가 아무것도 안 보냈으면 'unknown') · `referrer_host` VARCHAR(120) NULL
- `utm_source/medium/campaign/content/term` VARCHAR(60) NULL · `click_kind` VARCHAR(10) NULL(종류만, 값은 받지 않음)
- `landing_path` VARCHAR(200) NULL(처음 연 페이지 — §4-2 허용 주소 검사를 통과한 것만) · `first_touch_at` DATETIME NULL(미래·90일보다 옛 값은 NULL)
- `lang` CHAR(2) NULL · `country` CHAR(2) 기본 'ZZ' · `device` VARCHAR(10) NULL · created_at
- UNIQUE(subject_type, subject_id) — 한 번만 쓴다(INSERT IGNORE)
- IP·브라우저 문자열·이메일은 저장하지 않는다.

카드단말기 공개 신청은 `contact_inquiries`(inquiry_type='card_terminal')에 들어가므로 `contact_inquiry` 로 적는다. 매장 설정 안에서 낸 신청(로그인 상태)은 적지 않는다.

모델 파일 3개 + `models/index.js` 등록(새 DB 에서 sync 가 표를 알게). `models/index.js` 는 다른 방 미커밋 변경이 있으니 자기 줄만 골라 커밋.

## 4. 수집

### 4-1. 브라우저 (`utils/firstTouch.ts` 새로 · `PageViewTracker.tsx` 고침)
- `PageViewTracker` 의 page_view 를 보내는 그 자리(150ms 뒤)에서 우리 서버로도 한 번 보낸다. `navigator.sendBeacon`(안 되면 `fetch keepalive`). 실패는 삼킨다.
- 보내지 않는 경우: `/shop/` 으로 시작하는 주소 · **로그인된 브라우저**(기존 고객·직원 — 신규고객 집계가 아님).
- 보내는 것 `{ p, r, u, c, l }`
  - `p` 경로 · `l` 화면 언어 2글자
  - `r`: 이 페이지 로드의 첫 전송이면 `document.referrer` 를 `protocol + '//' + host` 로 자른 것(경로·쿼리 버림). 같은 호스트면 `'internal'`. 그 뒤 SPA 이동은 전부 `'internal'`.
    ⚠ `new URL(ref).origin` 을 쓰지 말 것 — `android-app://…` 은 origin 이 `'null'` 이 되어 구글 앱·페이스북 앱 유입이 전부 사라진다.
  - `u` utm 다섯 칸(소문자·60자) · `c` 클릭 id 종류(gclid/gbraid/wbraid/fbclid 중 있는 것의 이름) — 첫 전송에만.
- 첫 접점 저장: localStorage `ph:first-touch` `{r,u,c,p,at}` 30일. 없을 때만 쓴다. `touchPayload()` 가 가입·문의 요청에 실을 `{ first, l }` 을 준다. 가입 성공 뒤 지운다.
- 쿠키를 쓰지 않으므로 쿠키 배너 동의와 무관하게 보낸다(개인 식별 값 없음). `PrivacyPolicyPage` 4언어에 «쿠키 없는 방문 집계 · 가입 때 처음 들어온 곳 기록 · IP 는 나라 판정과 하루짜리 해시에만 쓰고 저장하지 않음» 한 단락.

### 4-2. 서버 `POST /api/landing-visits` (공개 · 항상 204)
순서: ① 분당 60회/IP(`express-rate-limit`, `keyGenerator: ipKeyGenerator(clientIp(req))`) ② UA 없음·봇이면 끝 ③ 허용 주소 아니면 끝 ④ 판정·저장.
- 봇: `/bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|headless|lighthouse|pagespeed|curl|wget|python|axios|node-fetch|go-http|java\/|puppeteer|playwright|phantom/i`. 헤드리스 크롬이 걸리므로 개발 mount sweep 은 저절로 안 세진다 — **검사 스크립트는 일반 브라우저 UA 를 넣어야** 한다(안 넣으면 «0건 통과» 로 보인다).
- 허용 주소(새 목록 없음): `config/seoPages.js` `STATIC_PAGES[].loc` + `/blog/<slug>` · `/news/<slug>`. slug 는 **발행된 글 slug 집합(10분 캐시)에 있을 때만** — 아무 slug 나 받으면 줄 수가 한없이 늘어난다. 정규화: 쿼리·해시 버림 · 끝 `/` 제거 · 소문자.
- 날짜: `getSiteTimezone()`(10분 캐시) 기준 `YYYY-MM-DD`. 서버 시계(UTC) 날짜를 쓰지 않는다.
- IP: `clientIp(req)` 만. `req.ip` 금지.
- 기기: UA 에 `mobi|android|iphone|ipad|ipod` 면 mobile.
- 언어: en/ms/zh/ko 가 아니면 'en'.
- 저장: `landing_visits` 는 `INSERT … ON DUPLICATE KEY UPDATE views = views + 1`. `landing_visitors` 는 `INSERT IGNORE`. 경로가 `/signup` 이면 그 해시 줄에 `saw_signup = 1`.
- 해시: `sha256(JWT_SECRET + ':lv:' + 날짜 + ':' + ip + ':' + ua)` 앞 32자. 날짜가 들어가 다음 날이면 다른 값이 된다.
- 어떤 오류도 204. 로그는 `console.warn` 한 줄.
- 마운트: `server.js` 에서 **로그인 가드가 걸린 `/api` 묶음보다 앞**(메모 «공개 라우트 가드 아래» · «router 가드 샘»). 가드는 `router.use` 가 아니라 라우트마다.

### 4-3. 유입 판정 `services/trafficSource.js` — `channelOf({ utm, referrer, clickKind })`
위에서부터 먼저 맞는 것:
1. referrer 가 `'internal'` 또는 호스트가 `purplehere.com`·`*.purplehere.com` → `internal`
2. utm_medium 이 `cpc|ppc|paid|ads|display` 또는 `paid_` 로 시작 + utm_source 있음 → `paid:<source>` / 클릭 종류 gclid·gbraid·wbraid → `paid:google`
3. AI(utm_source 또는 호스트): `chatgpt.com`·`chat.openai.com` → `chatgpt` · `perplexity.ai` → `perplexity` · `gemini.google.com`·`bard.google.com` → `gemini` · `copilot.microsoft.com` → `copilot` · `claude.ai` → `claude`. **구글 판정보다 앞**(gemini.google.com 이 google 로 빠지지 않게).
4. utm_source 가 모양에 맞음(`^[a-z0-9._-]{1,60}$`) → 별칭표로 이름 통일(fb·facebook → `facebook` / ig → `instagram` / wa → `whatsapp` / xhs → `xiaohongshu` / gbp·google → `google` …), 표에 없으면 `utm:<source>`
5. 호스트: `google.<나라>` → `google` · `bing.com` → `bing` · `baidu.com` · `yahoo.*` · `duckduckgo.com` · `facebook.com`·`fb.com` → `facebook` · `instagram.com` · `tiktok.com` · `wa.me`·`whatsapp.com` → `whatsapp` · `xiaohongshu.com`·`xhslink.com` → `xiaohongshu` · `t.co`·`x.com`·`twitter.com` → `x` · `youtube.com` · `linkedin.com`. `android-app://` 은 패키지 이름으로(com.google.* → google · com.facebook.* → facebook · com.instagram.* → instagram · com.whatsapp → whatsapp · 그 밖 `app`).
6. 그 밖의 호스트 → 호스트 그대로(80자) · 못 읽으면 `other` · referrer 없음 → `direct`

- 호스트 비교는 **같거나 `.도메인` 으로 끝날 때만**. PlanQ 의 `host.includes('google')` 는 옮기지 않는다(`notgoogle.example` 이 google 이 된다).
- 모양이 안 맞는 utm 칸은 그 칸만 `(invalid)`, 접점은 버리지 않는다.
- 묶음 `groupOf(channel)`: search(google·bing·baidu·yahoo·duckduckgo) / social / ai / paid / campaign(`utm:*`) / direct / referral(그 밖 호스트). 화면이 이 함수 결과로 묶는다. naver·daum 은 따로 이름 붙이지 않는다(호스트로 보인다).

## 5. 가입·문의 출처 쓰기 — `services/acquisition.js` `record(subjectType, subjectId, { src, req, role })`

- 절대 throw 하지 않는다(안에서 전부 잡음). 받은 `src` 가 객체가 아니거나 크면(직렬화 2KB 초과) channel='unknown' 으로 한 줄만 쓴다 — **줄이 있다는 것 자체가 «공개 길로 들어옴» 표식**이므로 출처를 몰라도 쓴다.
- country = `countryOf(clientIp(req))` · device = UA · lang = `src.l`.
- 부르는 곳(각각 성공 응답 직전 · `try/catch` 로 한 번 더 감쌈):

| 길 | 파일 | subject |
|---|---|---|
| 업체 가입 `/api/auth/signup` | `routes/auth.js` — `authService.signup` 이 돌아온 뒤 이메일로 계정 조회(id·role) | `user` |
| 추천인 가입 `/referral-signup` | `routes/auth.js` | `referral_partner` (신규고객 수에 안 들어감) |
| 문의 `/api/public/contact` | `routes/public.js` — `ContactInquiry.create` 뒤 | `contact_inquiry` |
| 견적 `/api/public/hardware-quotes` | `routes/public.js` | `hardware_quote` |
| 카드단말기 공개 신청 | `routes/card-terminal-requests.js` publicRouter — `createPublic` 이 준 id | `contact_inquiry` |

- 화면 쪽: `SignupPage` · `ContactPage` · `PackagesPage` · `CardTerminalPage` · 추천인 가입 화면이 요청 본문에 `src: touchPayload()` 를 더한다. 서버 검증 규칙이 모르는 칸을 막는지 구현 방이 확인(막으면 그 길의 허용 칸에 `src` 추가).
- `routes/public.js` 는 다른 방 미커밋 변경이 있다 — 자기 줄만 골라 커밋.

## 6. 통계 정의 (calc) — `services/growthStats.js` 머리말에 그대로 옮겨 적는다

기간 = 사이트 시간대 날짜 `from`~`to`(둘 다 포함 · 최대 400일 · 기본 최근 30일). 가입·문의 시각은 UTC 로 저장되므로 **기간 경계는 사이트 시간대 하루의 시작·끝을 UTC 로 바꿔** 자른다(`dateTimeHelper.getDateBounds` 계열 — 브라우저·서버 시계 금지).

방문
- **V1 페이지 조회** = `SUM(views)` 전부
- **V2 들어온 방문** = `SUM(views) WHERE source <> 'internal'`
- **V3 순방문자(하루 단위 합)** = `landing_visitors` 줄 수. 같은 사람이 3일 오면 3. 화면 이름과 도움말에 «하루 단위 합 — 사람 수가 아님» 을 적는다. «총 방문자 n명» 이라고 쓰지 않는다.
- **V4 가입 화면을 본 방문자** = `landing_visitors WHERE saw_signup = 1` 줄 수
- 유입별·언어별·나라별·기기별: 조회는 `landing_visits`, 방문자는 `landing_visitors` 의 그 칸으로. 유입별 표는 internal 제외.
- 페이지별: internal 포함(어느 페이지가 읽히는지). 블로그 글의 **글 언어**는 slug 로 `contents.language` 를 읽어 붙인다(화면 언어와 다른 값).

가입
- **S1 신규 가입(업체)** = `acquisition_sources` 중 `subject_type='user'` · created_at 이 기간 안 · 역할이 가입 허용 5개 · **시험 메일 아님** · 계정 `is_demo=0`.
  - `is_test` 로 거르지 않는다(§1-2).
  - 시험 메일 판정 = `authService.isAutomatedTestSignup` 의 메일 규칙(`@test.local` · `<글자>-<숫자10자리 이상>@purplehere.com` · `test-|verify-|flow-|final-|dup_|smoke-|qa-`) + `@example.com`. **규칙을 복제하지 않는다** — 그 함수를 내보내 `{ email }` 만 넘겨 쓴다(export 한 줄).
  - 계정이 지워져 조인이 안 되면 S1 에는 세고 뒤 단계에서는 뺀다.
- **S0 기록 전·경로 모름 계정** = 역할 5개 · 기간 안 생성 · `acquisition_sources` 줄 없음 · is_demo=0 · 시험 메일 아님. 직접 가입인지 관리자가 만든 것인지 **알 수 없다** — S1 에 더하지 않고 «최근 가입» 표에 «경로 모름» 으로만 보인다.
- **S2 이메일 확인** = S1 중 지금 `email_verified=1`
- **S3 첫 메뉴 · S4 첫 주문 · S5 최근 7일 주문** — 매장 가입(Restaurant Admin)만. 매장 = `users.restaurant_id`. 첫 메뉴 = 그 매장 메뉴 품목 1개 이상(샘플 포함 — 매장 설정 진행 화면 `useSetupStatus` 와 같은 답). 첫 주문 = 주문 1건 이상. 최근 7일 = 지금부터 7×24시간 안 주문 1건 이상.
- **P1 유료** = 그 가입자를 payer 로 하는 플랫폼 청구서가 **지금** 1건 이상:
  `issuer_type='system_admin' AND status='paid' AND total_amount > 0 AND invoice_category IN ('subscription','pos_subscription')`
  - payer 연결: payer_type='restaurant' 은 그 매장, 관리자 종류(brand_manager·foodcourt_manager·restaurant_owner)는 `payer_id = 계정 id`. 매장 청구서가 어느 칸으로 매장을 가리키는지(`restaurant_id` 인지 `payer_id` 인지)는 **구현 방이 개발 DB 실제 줄로 확인하고 머리말에 적는다** — 확인 못 함.
  - 결제 시점은 기간으로 자르지 않는다(가입 묶음 기준). consulting·service·장비는 유료 전환이 아니다.
- **L1 문의** = `contact_inquiries` 기간 안(카드단말기 포함, 종류별로 나눠 보임) · **L2 견적** = `hardware_quotes` 기간 안. 출처는 `acquisition_sources` 조인, 줄이 없으면 «기록 전».

비율
- 가입률 = S1 ÷ V3 · 가입 화면 도달률 = V4 ÷ V3 · 가입 화면 → 가입 = S1 ÷ V4 · 유료 전환율 = P1 ÷ S1
- **분모가 10 미만이면 null**(화면 «—»). 'ZZ' 나라·'unknown' 유입 줄은 비율 null.
- 기간에 집계 시작일(`MIN(visit_date)`) 이전 날이 들어 있으면 방문이 분모인 비율은 전부 null + «방문 집계 시작: YYYY-MM-DD» 표시.
- 유입별 가입률은 **참고값**이라고 적는다 — 방문은 «그날 들어온 곳», 가입은 «30일 안 처음 들어온 곳» 이라 기준이 다르다.

검산 사례(jest·health-check 로 고정)
| # | 넣는 것 | 나와야 하는 것 |
|---|---|---|
| C1 | 같은 IP·UA 로 같은 날 `/` 두 번 | V1 2 · V3 1 |
| C2 | 첫 전송 referrer google + SPA 이동 2번 | V1 3 · V2 1 · 유입별 합 = V2 |
| C3 | 나라별·언어별·기기별 방문자 합 | 각각 = V3 |
| C4 | paid 인 0원 subscription 청구서만 있는 가입자 | P1 0 (운영 대조: paid 47 · 유료 3) |
| C5 | 출처 줄이 있고 is_test=1 인 계정 | S1 에 포함 |
| C6 | 방문자 9 · 가입 1 | 가입률 null |
| C7 | 사이트 시간대 23:59 와 00:01 방문 | 서로 다른 날짜(UTC 날짜가 아님) |
| C8 | `gemini.google.com` / `notgoogle.example` / `android-app://com.google.android.googlequicksearchbox` | gemini / notgoogle.example / google |
| C9 | utm_source=facebook + referrer google | facebook |
| C10 | `src` 가 문자열·배열·10KB·없음 | 가입 201 · 줄은 channel 'unknown' |
| C11 | `/signup` 을 본 뒤 가입 | V4 1 · S1 1 |
| C12 | 발행 안 된 slug `/blog/zzz` · `/pos/terminal` | 저장 0 · 응답 204 |

## 7. API

- `POST /api/landing-visits` 공개 — §4-2
- `GET /api/landing-visits/admin/summary?from=&to=&role=` — `authenticateToken` + `requireRole('System Admin')` 를 그 라우트에. 응답 `{ success, data: { from, to, tracking_since, totals{views,entries,visitor_days,signup_viewers,signups,inquiries,quotes,paid}, funnel[], daily[], channels[], languages[], countries{rows,other,unknown}, pages[], devices[], recent_signups[], untracked_accounts[] } }`
- `recent_signups` 한 줄: 가입일 · 역할 · 업체 이름 · 유입 · 처음 연 페이지 · 언어 · 나라 · 이메일 확인 · 첫 메뉴 · 첫 주문 · 최근 7일 주문 수 · 체험 남은 날 · 유료 · 실고객 표시(매장 `is_real_customer` — 브랜드는 브랜드의 값). 최대 100줄. 이메일 주소는 내려보내지 않는다(이름·역할로 충분, 상세는 기존 관리 화면).
- 보관: `services/dailyStatsScheduler.js` `runDailyAggregation` 끝에 `pruneLandingVisits()` 한 줄(자체 try/catch · 실패해도 통계 집계 결과는 success). 400일 지난 `landing_visits`·`landing_visitors` 삭제. `acquisition_sources` 는 지우지 않는다. 새 스케줄러 없음.

## 8. 화면 — `pages/Admin/reports/GrowthTab.tsx` (ReportsPage 가 860줄이라 탭 본문은 새 파일)

`ReportsPage.tsx` 는 TabType 에 `'growth'` 추가 · 탭 한 개 · 본문 분기 한 줄만. 부품은 RA 표준(`StatCard` · `DataTable`·`DataTableEmpty` · `DatePeriodFilter` · recharts · `Tabs`). 로컬 styled 버튼·표·장식 이모지 금지. 날짜는 사이트 시간대.

1. **위 숫자 4개**: 순방문자(하루 단위 합) · 신규 가입 · 문의·견적 · 유료 전환. 각 카드 아래 작은 글로 페이지 조회·들어온 방문.
2. **단계**(역할 고르기: 전체/매장/브랜드/푸드코트/오너/공급업체): 순방문자 → 가입 화면 봄 → 가입 → 이메일 확인 → (매장만: 첫 메뉴 → 첫 주문) → 유료. 단계 사이 비율은 분모 10 미만이면 «—».
3. **날짜별 추이**: 순방문자·들어온 방문 선, 가입은 막대.
4. **표 4개**(탭이 아니라 위아래로): 유입별(묶음 → 펼치면 이름별: 방문자·가입·문의·가입률) · 언어별 · 나라별(상위 30 + 가입 있는 나라, «그 밖 n개국», «모름» 은 맨 아래) · 페이지별(조회 · 블로그는 글 언어 표시).
5. **최근 가입**: §7 `recent_signups` + 그 아래 «경로 모름 계정»(S0).
6. 맨 아래 한 줄: «방문 집계 시작 YYYY-MM-DD · 쿠키 없이 숫자만 · IP Geolocation by DB-IP».
- 빈 상태: 방문이 0 이면 `DataTableEmpty` 글만(«아직 집계된 방문이 없습니다. 배포한 날부터 쌓입니다»).
- 번역: `locales/{en,ko,zh,ms}/admin.json` `reportsPage.growth.*` 네 언어 모두. 유입 이름(google·facebook…)은 고유명이라 번역하지 않고, 묶음 이름·direct·unknown 만 번역.
- 이 탭은 화면 흐름이 새로 생기는 곳이 아니라 관리자 보고 탭이므로 ux 점검은 따로 부르지 않는다.

## 9. 고칠 파일

| 파일 | 일 | 주의 |
|---|---|---|
| 새 `dev-backend/models/LandingVisit.js` · `LandingVisitor.js` · `AcquisitionSource.js` | 표 3개 | |
| `models/index.js` | 등록 3줄 | 다른 방 미커밋 — 자기 줄만 |
| 새 `scripts/migrate-landing-visits-20261228.js` · `migrations.registry.json` deploy 1줄 | 표 만들기 | registry 도 자기 줄만 |
| 새 `services/trafficSource.js` · `geoCountry.js` · `acquisition.js` · `growthStats.js` | 판정·나라·출처 쓰기·통계 | |
| 새 `routes/landing-visits.js` · `server.js` 마운트 1줄 | 공개 POST · 관리자 GET | 가드 걸린 `/api` 묶음보다 앞 |
| `routes/auth.js` | 가입 2곳에서 `acquisition.record` | authService 본문 무접촉 |
| `services/authService.js` | `isAutomatedTestSignup` 내보내기 한 줄 | 그 밖 변경 0 |
| `routes/public.js` · `routes/card-terminal-requests.js` | 문의·견적·단말기 신청 뒤 `record` | public.js 자기 줄만 |
| `services/dailyStatsScheduler.js` | 보관 정리 한 줄 | |
| `package.json` | `maxmind` · `@ip-location-db/dbip-country-mmdb` | `npm audit` · 개발 백엔드 메모리(512M 상한) 재시작 뒤 실측 |
| 새 `dev-frontend/src/utils/firstTouch.ts` · `components/Common/PageViewTracker.tsx` | 전송·첫 접점 | |
| `pages/Landing/{SignupPage,ContactPage,PackagesPage,CardTerminalPage}.tsx` · 추천인 가입 화면 | `src` 싣기 | |
| `pages/Admin/ReportsPage.tsx` · 새 `pages/Admin/reports/GrowthTab.tsx` | 탭 | |
| `locales/*/admin.json` · `PrivacyPolicyPage` 문구 4언어 | 번역 | |
| `scripts/health-check.js` | 검사 추가 | 자기 줄만 |
| `docs/MARKETING_TRACKING.md` | «서버 집계» 절 추가 | 새 문서 만들지 않음 |
| **건드리지 않는 것** | `MainLayout.tsx` · 인쇄·KDS 보호파일 · `middleware/auth.js` · `contents.js` view_count · 개발 사이트 noindex | |

## 10. 검증 계획 (구현 방이 돌리고 Fable gate 가 판정)

- jest: `trafficSource`(C8·C9 + 별칭·paid·invalid) · `growthStats` 비율(C6)
- health-check 새 항목(데모 범위 · **일반 브라우저 UA 로**): 익명 GET summary 401 · 매장 관리자 GET 403 · C1 · C2 · C7 · C12 · 봇 UA 저장 0 · C10 · C11 · C4 · C5. 끝에 자기가 만든 줄 정리(방문 줄은 검사용 경로·날짜로 식별해 삭제).
- **고장주입(각 1회, 검사가 실제로 빨개지는지)**: ① `acquisition.record` 가 throw → 가입은 여전히 201 이어야 하고, 라우트의 try/catch 를 빼면 검사가 실패해야 한다 ② 유료 술어에서 `total_amount > 0` 제거 → C4 실패 ③ 허용 주소 검사 제거 → C12 실패 ④ AI 판정을 구글 뒤로 → C8 실패. 프론트 고장주입은 없다(빌드 추가 없음).
- 합계 대조: 화면 숫자 = DB 직접 합계(V1·V2·V3 · 유입별 합 = V2 · 나라별 합 = V3).
- 실브라우저: `https://dev.purplehere.com/?utm_source=facebook` → 페이지 이동 → 가입 → Report › Growth 에서 방문 1·가입 1·유입 facebook. 개발은 Cloudflare 뒤라 나라가 `clientIp` 로 제대로 잡히는지 여기서 확인.
- 게이트: `check-print-guard`(변경 0 이어야 함) · `check-schema-coverage` · `check-migration-registry` · `check-design-guard` · `npm run i18n:verify` · `check-sensitive-diff` → 빌드 1회 → `verify-all --full` 1회.
- 배포 안전: 마이그는 표 만들기뿐(되돌릴 때 표를 남겨도 무해) · 옛 번들(`src` 안 보냄)과 새 서버 조합 = channel 'unknown' 으로 정상 · 새 번들과 옛 서버 조합 = 비콘 404 를 브라우저가 삼킴, `src` 칸은 무시됨(구현 방이 검증 규칙으로 확인).
- 확인할 수 없는 것: 운영에서 나라 판정 정확도 · 운영 봇 비율 — 배포 뒤 1주 숫자로만 알 수 있다.

## 11. 2·3단계에 대한 Fable 권고 (이번 구현 범위 아님)

- **언어별 주소(`/ms/` 등)를 지금 만들지 않는다.** `docs/SEO_OPERATIONS.md` §5-3(2026-12-23) 결정과 반대이고 되돌리기 어렵다. 1단계의 언어별·나라별 방문과 말레이어·중국어 블로그 글의 방문을 4~6주 본 뒤 다시 판정한다. 판정 기준을 미리 정해 둔다: 말레이어 또는 중국어 화면 방문자가 전체의 20% 를 넘거나, 그 언어 블로그 글이 영어 글보다 글당 방문이 많으면 그 언어 주소를 검토한다.
- **유입 늘리기 순서**(정찰 계획 2단계 표에 동의, 순서만 정함): ① e-Invoice 글 묶음의 RM1M → RM3M 사실 고치기(틀린 사실이 검색에 걸려 있는 것이 먼저) ② 비교 글 15편 운영 발행 여부 확인·sitemap 재생성 ③ 좁은 주제(푸드코트 입점 매장 정산 → 프랜차이즈 본사 → 공급업체 발주)를 영·말·중 묶음으로 ④ 밖에서 들어오는 길(Google 비즈니스 프로필 · 소프트웨어 목록 · WhatsApp · 小红书)은 링크마다 `utm_source` 를 붙여 §4-3 별칭표 이름과 맞춘다(gbp · softwaresuggest · whatsapp · xhs).
- 글 안의 가입 버튼에는 utm 을 붙이지 않는다(처음 들어온 곳을 덮는다).
- **검색어 자체는 우리 집계로 알 수 없다**(구글이 넘기지 않음). 키워드 후보의 검색량은 확인 못 함 — 서치콘솔 연결이 있어야 «어떤 말로 들어오는지» 에 답할 수 있다. 1단계를 막지 않는다.

## 12. 정찰 계획의 열린 질문에 대한 답

| 질문 | 답 |
|---|---|
| users 칸 vs 출처 표 | 출처 표 하나(§2·§3) |
| 순방문자 뜻 | 하루 단위 합, 화면에 그렇게 표기(§6 V3) |
| 유료 판정 | 플랫폼 청구서 paid + **금액 > 0** + 구독 종류(§6 P1) |
| 데모·시험 제외 | 가입은 출처 줄 + 시험 메일 규칙 + is_demo. **is_test 는 쓰지 않음**(§1-2) |
| 분모 작을 때 | 10 미만 null(§6) |
| 관리자 화면 주소 | `/pos/admin/report?tab=growth`(새 메뉴·MainLayout 변경 없음) |
| 추천인 가입 | `referral_partner` 로 적고 신규고객 수에서 뺌 |
| 과거 방문 | 세지 않음(Irene 답). 가입·문의·청구서는 과거 것도 보이되 출처는 «기록 전» |

## 13. Irene 에게 전할 것 (질문 아님 · 알림)

- 스스로 가입한 새 고객이 다음 배포에서 «시험 계정» 으로 바뀌는 구조(§1-2)는 이번 일로 고치지 않는다. Growth 화면에서 보이게만 한다. 2026-06 이후 그런 계정이 운영에 4개 있는데 진짜 가입인지는 확인 못 했다.
- «돈 낸 고객» 은 운영 기준 청구서 3건(pos_subscription)뿐이고 나머지 paid 44건은 0원이다.
