# Fable 설계 — GHL 카드단말기 «안내 → 신청» 길 하나로 다시 짜기

- 날짜 2026-12-27 · 종류 `design`(공개 화면·신청 흐름 구조) · 이 사안 Fable 1회차(설계). 끝난 뒤 검증 1회(gate+완성 화면 점검을 한 번에 묶음)
- Irene 원문: «우리 결제가 GHL을 연결해서 제대로 바로 사용 가능하다는 걸 안내하고 신청하게 하는 루트를 제대로 구성하자.»
- 앞선 설계: `.claude/fable-design-20261109-ghl-terminal-promo.md`(문구를 7곳에 심고 `/contact?type=card_terminal` 로 모음 — 구현 883971140, 운영 반영됨)
- 구현은 팀원. 문구는 **영어가 기준**, ko 는 아래 값, zh·ms 는 팀원이 영어 기준 번역(GHL · PayHere Direct · PurpleHere 는 그대로).

---

## 0. 결론

**지금 길은 «알리는 글» 은 7곳에 있는데 «신청하는 곳» 이 없다 — 누르면 일반 문의 폼이 나온다.** 그래서 세 가지를 바꾼다.

1. **공개 화면 `/card-terminal` 하나를 새로 만든다** — 무엇이 자동인지 · 필요한 것 · 신청 뒤 순서 · 신청 폼이 한 화면에. 모든 «Request a card terminal» 단추가 여기로 온다. 옛 주소 `/contact?type=card_terminal` 은 여기로 넘긴다.
2. **이미 쓰는 매장은 설정 › 결제 › 카드 안에서 바로 신청한다** — 새 탭·다시 적기 없음. 매장 번호가 같이 저장되고, 신청 뒤에는 그 자리에 «신청됨 · 날짜» 가 보인다.
3. **저장·받는 곳은 지금 그대로 한 곳**(`contact_inquiries` · 관리자 문의함) — 새 표·새 관리자 화면을 만들지 않는다. 칸 2개(`restaurant_id`, `details`)만 더한다.

신청 폼은 **부품 하나**(`CardTerminalRequestForm`)를 공개 화면과 설정 창이 같이 쓴다.

### 0-1. 앞선 설계와 다른 점 (알고 바꾸는 것)
앞선 설계 §0-1-5 는 «새 랜딩 페이지·새 폼 만들지 않음» 이었다. 이번 Irene 지시가 «신청하게 하는 루트를 제대로» 이고, 실측이 그 길의 한계를 보여 준다(운영 7주 · 신청 0건 · 도착 화면이 «Get in Touch / Send us a message» · 로그인한 매장도 이름·이메일·매장을 다시 적음 · 매장 번호 없음 · 성공 문구가 일반 문의와 같음). 그 조항만 바꾸고 나머지(메시지 원칙 1~4 · 약속하지 않는 것)는 **그대로 따른다**. `docs/DECISIONS.md` 에 이 주제의 살아 있는 항목은 없다 — §7 에서 새 항목으로 적는다.

### 0-2. «바로 사용 가능» 을 어디까지 말하나 (이 설계의 가장 중요한 선)
확인된 것만 말한다. 근거는 2026-10-05 운영 데모 매장 UAT 단말기 실측(VISA 승인 2건 · GrabPay QR 1건)과 코드다.

| 말해도 되는 것 | 근거 |
|---|---|
| 결제 금액이 POS 에서 단말기로 저절로 넘어간다 · 승인될 때만 기록된다 | 실측 3건 |
| 카드 · 단말기 이월렛 QR | 실측(VISA · GrabPay) |
| 계산대 앱이 같은 와이파이에서 단말기를 저절로 찾는다 — 주소 입력 없음 | 코드 · D21 |
| 단말기가 매장에 오면 «스위치 하나 켜면 끝» | 설정 화면 동작 |
| 안드로이드 태블릿·Windows PC 의 계산대 앱에서 동작(브라우저만으로는 안 됨) | 코드 |

| 말하지 않는 것 (새 화면·메일·폼 어디에도) | 이유 |
|---|---|
| «인증 완료» · «GHL 공식 파트너» · «GHL 승인» | UAT 22케이스 아직 안 함 · 제휴 형태 근거 없음 |
| 수수료 · 계약 조건 · 승인/배송 기간 · «며칠 안에 사용» · «무료 단말기» | 저장소에 근거 없음 |
| MyDebit · DuitNow QR · 선승인 · 정산을 **새 화면에서 따로 이름 붙여 약속** | 실단말기 동작 확인 못 함 |
| «신청 즉시 사용» | «바로» 는 **단말기가 온 뒤 연결이 바로** 라는 뜻으로만 쓴다 |

- 새 화면의 결제 종류 표기는 **«card and e-wallet QR»** 까지만. (이미 운영에 나간 7곳의 «DuitNow QR» 글자는 이번에 손대지 않는다 — §8 «UAT 뒤 할 일» 에 묶음.)
- 수수료·기간을 묻는 질문에는 FAQ 한 문항으로 정직하게: «단말기와 카드 수수료 조건은 GHL 이 정합니다. 신청하시면 매장에 맞는 내용을 안내해 드립니다.»
- UAT 통과·GHL 회신이 오면 넣을 **«확인 문장» 자리 하나**(`cardTerminalPage.proof`)를 화면 구조에 남겨 두되, 지금은 키도 글도 넣지 않는다(빈 키 금지 — 자리는 코드 주석으로만).

---

## 1. 흐름 (두 갈래 · 도착은 한 곳)

```
[아직 안 쓰는 사람]  기능·다운로드 띠 / 패키지 / 요금 / 푸터 / FAQ·llms 옛 주소
        └→ /card-terminal  (안내 + 폼)  ──POST /api/public/card-terminal-request──┐
[쓰는 매장 관리자]   설정 › 결제 › 카드 (꺼져 있을 때)                              ├→ contact_inquiries (inquiry_type=card_terminal)
        └→ 그 자리 창(폼, 미리 채움) ──POST /api/restaurants/:id/card-terminal-request─┘      → 신청자 확인 메일 + 관리자 알림 메일
                                                                                               → 관리자 문의함(지금 화면)
        신청 뒤: 그 자리에 «신청됨 · 날짜 · 연락받을 이메일»
```

- 매장 대시보드 할 일 목록(`SetupGuide`/`useSetupStatus`)에는 **넣지 않는다** — 전부 끝나야 사라지는 구조라, 단말기를 안 쓸 매장의 목록이 영영 안 사라진다. 대시보드 배너도 안 만든다.
- 결제 중 화면(PaymentModal)·POS·🔒 인쇄 파일·KDS·orders-crud **무접촉**.
- 안드로이드 Play 앱(D43): 단말기 신청은 구독 결제가 아니므로 설정 안 신청은 **Play 앱에서도 보인다**. 폼·성공 화면에 요금제·결제로 이끄는 글·링크를 넣지 않는다(공개 화면 성공 뒤의 «무료 체험» 단추는 공개 화면에만 있고 설정 창에는 없다).

---

## 2. 공개 화면 `/card-terminal`

파일 `dev-frontend/src/pages/Landing/CardTerminalPage.tsx`(신규). 틀·간격·제목 크기는 **`/security` 화면(ffbc967d7)을 그대로 본뜬다** — `LandingLayout` · `SEOHead` · 공용 `Button`. 로컬 `styled.button`·장식 이모지 금지, 글리프는 CounterSetupStrip 과 같은 것(`▭ ≡ ▦`)만. 문구 키는 `landing.json` 의 `cardTerminalPage.*`.

### 2-1. 구성 (위→아래, 6토막)

**① 머리**
- H1: `Connect a GHL card terminal to your POS` / «GHL 카드단말기를 POS 에 연결하세요»
- 부제: `The amount goes from the POS to the terminal by itself, and the sale is recorded only when the terminal approves. Nobody retypes anything.` / «결제 금액이 POS 에서 단말기로 저절로 넘어가고, 단말기가 승인할 때만 매출로 기록됩니다. 직원이 다시 치는 것이 없습니다.»
- 단추(primary): `Request a card terminal` / «카드단말기 신청» → 같은 화면 `#request` 로 스크롤. 보조 글 링크: `Download the POS app →` (`/download`)

**② 무엇이 자동인가 (3칸)**
| 제목 | 설명 |
|---|---|
| `No retyping` / «다시 입력 없음» | `Press Pay on the POS — the terminal shows the same amount.` / «POS 에서 결제를 누르면 단말기에 같은 금액이 뜹니다.» |
| `Recorded only when approved` / «승인될 때만 기록» | `Card and e-wallet QR payments on the terminal are saved to the order automatically. Declined or cancelled payments are not recorded.` / «단말기의 카드·이월렛 QR 결제가 주문에 저절로 저장됩니다. 거절·취소된 결제는 기록되지 않습니다.» |
| `Nothing to set up by hand` / «손으로 맞출 것 없음» | `The POS app finds the terminal on your Wi-Fi. You turn on one switch.` / «계산대 앱이 와이파이에서 단말기를 찾습니다. 스위치 하나만 켭니다.» |

**③ 시작하는 순서 (번호 3줄)**
1. `Send the request below.` / «아래에서 신청합니다.»
2. `We contact you and confirm a GHL terminal model that connects to PurpleHere. Models and software differ, so please arrange the terminal through us.` / «저희가 연락드려 PurpleHere 에 연결되는 GHL 단말기 기종을 확인합니다. 기종과 소프트웨어가 서로 달라, 단말기는 꼭 저희를 통해 준비해 주세요.»
3. `When the terminal is in your outlet, put it on the same Wi-Fi as the counter and turn on Settings › Payment › Card.` / «단말기가 매장에 오면 계산대와 같은 와이파이에 두고 설정 › 결제 › 카드를 켭니다.»

**④ 필요한 것 (짧은 목록 3줄 — CounterSetupStrip 을 여기 끼우지 않는다. 단추가 겹친다)**
- `An Android tablet or Windows PC running the PurpleHere POS app (a browser alone cannot reach the terminal)`
- `A GHL card terminal with PayHere Direct, arranged through PurpleHere`
- `Counter and terminal on the same Wi-Fi`

**⑤ 자주 묻는 것 (4문항, 접지 않고 펼쳐 둠 — 짧다)**
| Q | A |
|---|---|
| `I already have a GHL terminal. Can I use it?` | `Maybe. Tell us the model in the request and we will check whether it can connect. We cannot promise a terminal that was not arranged through us.` |
| `How much does the terminal cost, and what are the card fees?` | `The terminal and card fee terms are set by GHL. When you apply, we walk you through what applies to your outlet.` |
| `Does it work in a web browser?` | `No. The terminal is reached from the PurpleHere POS app on an Android tablet or Windows PC.` |
| `I am not a PurpleHere user yet.` | `You can apply now and start your free trial at the same time — the terminal is connected once your outlet is set up.` |

ko 는 같은 뜻으로(«기종을 알려 주시면 연결되는지 확인해 드립니다. 저희를 통해 준비하지 않은 단말기는 연결을 약속드리지 못합니다.» / «단말기와 카드 수수료 조건은 GHL 이 정합니다. 신청하시면 매장에 맞는 내용을 안내해 드립니다.» …).

**⑥ 신청 폼 `#request`** — §3 부품. 제목 `Request a card terminal`, 한 줄 안내 `We reply within one business day.`(지금 문의 화면이 이미 하는 약속 «24 hours on business days» 와 같은 수준 — 더 세게 쓰지 않는다).

### 2-2. 신청 뒤 화면 (폼 자리를 바꿔 끼움 — 다른 화면으로 안 보냄)
- 제목: `Request received` / «신청이 접수되었습니다»
- 본문: `We sent a copy to {{email}}. What happens next:` + ③의 2·3번 두 줄
- 단추: «PurpleHere 를 아직 안 쓴다» 고 답한 사람에게만 `Start free trial`(→ `/signup`). 쓰는 사람에게는 단추 없음.

### 2-3. 이 화면으로 오는 곳 (주소만 바꿈 — 글은 그대로)
| 곳 | 지금 | 바꿈 |
|---|---|---|
| `CounterSetupStrip.tsx` 단추 | `/contact?type=card_terminal` | `/card-terminal` |
| `PackagesPage.tsx:1407` · `PricingPage.tsx:901` 링크 | 같음 | `/card-terminal` |
| 푸터 | 없음 | 제품 칸에 `Card terminal` 한 줄 추가. **헤더 GNB 에는 넣지 않는다** |
| `ContactPage.tsx` | `?type=card_terminal` 이면 폼 미리 채움 | 주소·state 로 `card_terminal` 이 오면 **`/card-terminal` 로 넘김**(`<Navigate replace>`). 미리 채움 글(`cardTerminalPrefill`) 쓰는 코드는 뺀다. 고르기 칸의 «Card terminal (GHL) request» 를 사람이 직접 고르면 그 아래 안내 줄을 `→ /card-terminal` 링크 한 줄로(폼 두 벌 금지). «관심 요금제» 칸은 이 종류일 때 숨김 |
| FAQ 2문항 본문 · 옛 메일에 박힌 주소 | `purplehere.com/contact?type=card_terminal` | **고치지 않는다** — 위 넘김으로 살아 있다 |
| `llms.txt` · `llms-full.txt` | 옛 주소 | 생성 스크립트 원본에서 `/card-terminal` 로 |

### 2-4. 새 공개 주소에 따라오는 곳 (`/security` 때와 같은 목록 — 하나라도 빠지면 `check-seo-pipeline.js` 가 잡아야 함)
`App.tsx` 라우트(공개 · static import) · `config/seoPages.js` · `utils/seoLandingBody.js` · `routes/seo-html.js` PAGE_TYPES · `scripts/check-seo-pipeline.js` · `sitemap.xml` · `generate-llms-txt.js` · `tracking.ts` 허용 주소(+ 신청 완료 이벤트 1개 — 문의 제출 이벤트와 같은 틀) · 푸터 · `landing.json` 4언어.
- SEO 글: title `GHL Card Terminal Integration for Restaurant POS | PurpleHere` · description 은 ①부제 두 문장. 구조화 데이터는 `/security` 와 같은 종류(WebPage) + FAQ 4문항. **수수료·인증·파트너 낱말 금지**(§0-2).
- 운영 nginx 크롤러용 정규식: Irene 열린 할 일 카드 `todomxzyjcf6`(signup|security 넣기)를 **같은 tid 로 다시 올려** `signup|security|card-terminal` 로 고친다 — 새 카드를 만들지 않는다. 안 넣어도 사람이 보는 화면은 열린다(막는 조건 아님).

---

## 3. 신청 폼 부품 — `components/Common/CardTerminalRequestForm.tsx`

한 부품, 두 모드(`mode: 'public' | 'store'`). 입력은 공용 부품만(`Button` · `SelectComponents` · `PhoneInput` · 폼 규칙은 문의 화면과 같은 라벨 위·칸 아래). 문구 키는 `common.json` 의 `cardTerminalRequest.*`(두 화면이 같이 쓰므로 landing·settings 어느 쪽에도 두지 않는다 — 다른 방이 고치는 중인 `settings.json` 4개도 건드리지 않게 된다).

| 칸 | public | store(설정 안) | 값 |
|---|---|---|---|
| Name * | 입력 | 로그인 계정 이름으로 미리 채움(고칠 수 있음) | |
| Email * | 입력 | 계정 이메일 미리 채움 | |
| Phone * | 입력(`PhoneInput`) | 계정/매장 전화 미리 채움 | 연락이 전화·WhatsApp 으로 가므로 필수 |
| Outlet name * | 입력 | **칸 없음** — 매장 이름을 글로만 보여 줌(서버가 매장 번호로 채움) | |
| City / area * | 입력 | 칸 없음(서버가 매장 주소에서) | |
| Number of counters * | 고르기 | 고르기 | `1` `2` `3` `4+` |
| Counter device | 고르기 | 고르기 | `android` `windows` `not_yet` |
| Current card terminal | 고르기 + (other/ghl 이면) 기종 한 줄 | 같음 | `none` `ghl` `other` |
| Already using PurpleHere? * | 고르기 | 칸 없음(`yes` 고정) | `yes` `trial` `no` |
| Note | 여러 줄(선택) | 같음 | 1000자 |
| (사람 눈에 안 보이는 칸 `website`) | 있음 | 없음 | 채워져 오면 서버가 조용히 버림 |

- «관심 요금제» 칸 없음. 자유 글 틀 없음.
- 보내는 중 단추 잠금(중복 제출 가드 — 공용 `Button` 의 async 가드 사용). 실패 안내는 폼 **맨 위**.
- 화면 언어(`lang`)를 같이 보낸다 → 확인 메일 언어.

---

## 4. 설정 › 결제 › 카드 (`CardTerminalSettings.tsx` — 이 파일만. `SettingsPage.tsx` 는 다른 방이 고치는 중이라 열지 않는다)

꺼져 있을 때(`!v.enabled`) 보이는 «시작하기» 토막에서 **단추 동작만** 바꾼다. 3줄 안내 글은 그대로.

| 상태 | 보이는 것 |
|---|---|
| 신청한 적 없음(또는 지난 신청이 닫힘) | 단추 `Request a card terminal`(secondary) → 공용 `Modal` 안에 §3 폼(store 모드). `window.open` 은 없앤다 |
| 열린 신청 있음(문의 상태 `new`·`in_progress`) | 단추 대신 한 줄: `Requested on {{date}} — we will contact you at {{email}}.` / «{{date}} 신청됨 — {{email}} 로 연락드립니다.» 날짜는 **매장 시간대**(`formatDate`) |
| 켜져 있음 | 지금 그대로(이 토막 자체가 안 보임) |

- 창 제목 `Request a card terminal`, 폼 위 한 줄 `For {{outlet}}`. 보낸 뒤 창 안에서 «신청이 접수되었습니다 · {{email}} 로 사본을 보냈습니다» → 닫으면 위 «신청됨» 줄로 바뀜.
- 창은 공용 `Modal`(portal 층 규칙 그대로). 자동 저장 중인 설정 값과 무관하게 열고 닫힌다 — 신청은 설정 저장을 건드리지 않는다.

---

## 5. 서버

### 5-1. 저장 — `contact_inquiries` 에 칸 2개
| 칸 | 형 | 뜻 |
|---|---|---|
| `restaurant_id` | INT NULL · 인덱스 | 설정 안에서 신청한 매장. 공개 신청은 NULL |
| `details` | JSON NULL | `{ source: 'public_page'|'store_settings', outlet_name, city, counters, device, current_terminal, current_terminal_model, uses_purplehere, lang }` |

- `message`(NOT NULL)는 **서버가** 위 값을 영어 줄글로 만들어 넣는다(`Outlet: … / Counters: … / Note: …`) — 관리자 문의함·답글 자동화(`inquiry-automation.js` SALES_TYPES 에 이미 `card_terminal`)가 지금 그대로 읽는다.
- 마이그: `scripts/migrate-contact-inquiry-terminal-fields.js` — 멱등(칸·인덱스 있으면 건너뜀) · 끝나면 exit · 표 이름 `contact_inquiries` 를 글자로 · `migrations.registry.json` 에 `deploy`. 모델 `ContactInquiry.js` 에 두 칸. ENUM 은 안 건드린다(`card_terminal` 이미 있음). `sync --alter` 쓰지 않는다. `check-schema-coverage.js` 로 미리 확인.

### 5-2. 길 — 새 파일 `routes/card-terminal-requests.js` + `services/cardTerminalRequest.js`
`routes/public.js` 는 다른 방의 미커밋 변경(답글 함수 분리)이 있어 **새 길을 거기에 넣지 않는다**.

| 길 | 가드 | 동작 |
|---|---|---|
| `POST /api/public/card-terminal-request` | 없음(공개) + **전용 횟수 제한**(IP 당 1시간 5회 — `mobileOrderLimiter` 와 같은 IP 읽기 방식, `req.ip` 는 Cloudflare 주소라 그대로 쓰지 않는다) + 안 보이는 칸 | 검증 → 저장(`restaurant_id` NULL) → 메일 2통 → 201 |
| `POST /api/restaurants/:restaurantId/card-terminal-request` | `authenticateToken` + `checkRestaurantAccess` + `requireRole('Restaurant Admin', 'System Admin')` (2026-12-27 판정 — 아래 «역할 판정») | 그 매장에 열린 신청 있으면 409(있는 신청 돌려줌) → 없으면 매장 이름·주소를 **서버가 DB 에서** 채워 저장 → 메일 2통 → 201 |
| `GET /api/restaurants/:restaurantId/card-terminal-request` | 위와 같음 | 그 매장의 가장 최근 `card_terminal` 신청 `{ id, status, createdAt, email }` 또는 `null` |

- **역할 판정(2026-12-27 · 팀원 실측 뒤 Fable):** 결제 설정 저장 길(`store.js PUT /settings`)은 역할 제한이 없다(매장에 닿는 Staff 포함) — **그 길에 맞추지 않는다.** 신청은 설정 값 저장이 아니라 매장 이름으로 밖에 내는 요청(단말기·가맹 준비로 이어지고 메일이 나감)이라 매장 책임자만 한다. 카드단말기 시험 길(`/api/terminal/uat`)·프린터 설정과 같은 묶음 = **Restaurant Admin · System Admin**. POST·GET 둘 다 같다(GET 은 신청자 이메일을 돌려주므로). 화면: 그 밖의 역할(Staff · Brand/Foodcourt General·Manager)은 3줄 안내는 그대로 보고, 단추 자리에 글 한 줄 `Ask your restaurant admin to send the request.` / «매장 관리자에게 신청을 요청하세요.» — GET 도 부르지 않는다(«신청됨» 줄 없음). 기존 `PUT /settings` 의 역할 범위는 **이번에 손대지 않는다**(지목된 것 아님). health-check 에 «Staff 토큰 → POST·GET 403» 1건 추가, 깨뜨려 확인에 `requireRole` 제거 1건 추가.
- 마운트: 공개 길은 **router 수준 인증 가드 아래에 놓이지 않게**(메모리: 공개 라우트 가드 아래 · router.use 샘) — `server.js` 에서 `/api/public` 묶음 바로 옆에 따로 건다. 매장 길은 `:restaurantId` 를 신뢰하지 않고 `checkRestaurantAccess` 로만.
- 검증(서비스 한 곳 · 두 길 공용): 필수 칸 · 이메일 형식 · 고르기 값은 허용 목록(아니면 400 — 500 금지) · 길이 상한 · `sanitizeString`. 응답은 표준 `{ success, data | message }`.
- 메일(서비스 한 곳):
  - **신청자 확인** — 4언어(`locales/*/email.json` 에 `cardTerminalRequest.*` 키를 **맨 끝에 더하기만** — 이 4개 파일도 다른 방 미커밋 변경이 있다. 기존 줄 재정렬·서식 변경 금지, 끝난 뒤 `git diff` 에 내 키 줄만 늘었는지 확인). 내용: 접수됨 · 다음 순서 2줄(§2-1 ③의 2·3) · 보낸 내용 요약. 기간·수수료 글자 없음. `emailLayout` + 로고 첨부.
  - **관리자 알림** — 영어. 표로 전 칸 + 매장 번호·이름(있으면) + 문의함 링크(`FRONTEND_URL` 규칙). `sendNotificationBatch(adminIds, 'inquiry_received', …)` 그대로 — 새 알림 종류 안 만든다.
  - 메일에 들어가는 **모든 사용자 값은 HTML escape**(지금 `/contact` 메일은 안 하고 있다 — 새 길에서 반복하지 않는다). 메일 실패는 신청 실패가 아니다(로그만 · 201 유지).
- 옛 길 `POST /api/public/contact` 는 그대로 둔다(옛 번들·다른 종류 문의가 쓴다). **이번에 `public.js` 는 고치지 않는다** — 그 길의 «잘못된 종류 500»·«메일 escape 없음» 은 §8 남은 일로 적어, 답글 함수 분리 방이 커밋한 뒤 따로 고친다.

### 5-3. 관리자 문의함 (`Admin/ContactInquiriesPage.tsx`)
- 상세 창: `details` 가 있으면 «Message» 위에 표(매장 · 지역 · 계산대 수 · 기기 · 지금 단말기 · 사용 여부 · 들어온 곳). `restaurant_id` 가 있으면 `Outlet #id · 이름`.
- 목록·필터·상태·답글은 **그대로**. 새 상태값·새 화면 없음. (신청이 «준비됨» 인지는 문의 상태 `resolved` 로 충분 — 매장 화면의 «신청됨» 줄도 이 상태로 사라진다.)

---

## 6. 검증 (팀원 실행 → Fable 판정 1회)

이 일은 gate 대상이다 — **공개 주소 추가 · 권한 길 추가 · 운영 DB 칸 추가 · 외부 발송(메일)**. «검증은 묶어서 따로» 예외 해당 없음.

1. 기계: 빌드 1회 → `verify-all --full` 1회(프론트 변경을 전부 끝낸 뒤) · `check-sensitive-diff` · `check-print-guard` 변경 0 · `check-seo-pipeline` · `check-migration-registry` · `check-schema-coverage` · i18n verify.
2. `health-check` 에 추가(영구): 매장 길 익명 401 · 다른 매장 토큰 403 · 공개 길 잘못된 고르기 값 400 · 필수 칸 빠짐 400 · 안 보이는 칸 채움 → 저장 0건 · 같은 매장 두 번째 신청 409.
3. **깨뜨려서 확인**(각 1회): `checkRestaurantAccess` 를 뺐을 때 403 검사가 실제로 떨어지는지 · 횟수 제한을 뺐을 때 6번째 요청 검사가 떨어지는지 · escape 를 뺐을 때 `<b>` 넣은 이름이 메일 HTML 에 날것으로 나오는 검사가 떨어지는지. 프론트 고장주입은 빌드 전에 몰아서.
4. 실호출: 데모 매장 38(`[as=restaurant store=38]`)에서 신청 → DB 행(`restaurant_id=38`, `details`) → GET 이 그 행 → 설정 화면 «신청됨» → 관리자 문의함 상세 표 → 상태 `resolved` 로 바꾸면 단추 다시 보임. 공개 화면에서 신청 → 행(`restaurant_id` NULL) → 확인 메일 4언어 각 1통(받는 주소는 `@example.com` · 메일 가드 로그로 확인).
5. 실브라우저: `/card-terminal` 폰(≤768)·태블릿·데스크톱 · `/contact?type=card_terminal` 이 넘어오는지 · 설정 창이 계산대 앱 폭에서 잘리지 않는지 · 콘솔 오류 0. 크롤러용 HTML(`seo-html`)에 본문·FAQ 가 실리는지.
6. 문구 대조: §0-2 «말하지 않는 것» 낱말(certified · official partner · fee 숫자 · days · free terminal · MyDebit · DuitNow · pre-auth · settlement)이 새 화면·폼·메일·SEO 글 4언어에 **0건** — grep 숫자로 보고(JSX 안 글자까지).
7. 시험 데이터: 신청자 이름은 영어 `[check] …`, 끝나면 38 에 열린 신청을 남기지 않는다(Irene 가 «확인할 곳» 에서 단추를 직접 눌러 볼 수 있게).

배포 안전성: 마이그는 칸 더하기뿐(되돌리기 = 칸 무시) · 옛 번들은 옛 길로 계속 동작 · SW 버전은 프론트 변경이 다 끝난 뒤 마지막에.

---

## 7. 기록
- `docs/DECISIONS.md` 새 항목: «카드단말기 신청 = 공개는 `/card-terminal` 한 곳, 쓰는 매장은 설정 › 결제 › 카드 안 — 저장은 `contact_inquiries` 하나(새 표·새 관리자 화면 금지) · 확인 안 된 것(인증·제휴·수수료·기간·DuitNow/MyDebit)은 쓰지 않는다» (2026-12-27 · Irene 지시 + Fable 설계).
- `docs/CARD_TERMINAL_ECR_DESIGN.md` 에 «신청 길» 절 한 토막(이 문서 경로). 새 docs 파일 만들지 않는다.
- 메모리 `reference_card_terminal_ghl_ecr` 에 한 줄(신청 길 위치).
- FAQ 페이지에 새 문항은 넣지 않는다(이미 2문항 · 새 화면에 FAQ 4문항이 있음).

## 8. 이번에 하지 않는 것 / 남은 일
- **UAT 뒤 할 일(한 묶음)** — 22케이스 결과·GHL 회신이 오면: ① `/card-terminal` «확인 문장» 자리 채우기 ② 이미 나간 7곳의 «DuitNow QR» 글자가 실측과 맞는지 대조(안 맞으면 7곳 같이 고침) ③ 수수료·기간·제휴 형태가 문서로 확인되면 FAQ 2번 답 보강. 작업기록 «다음 할 일» 에 적는다(Irene 할 일 카드 아님).
- `POST /api/public/contact` 의 «잘못된 종류 500»·«메일 escape 없음» — `public.js` 미커밋 변경이 커밋된 뒤 별도 작은 수정.
- 관리자용 «신청 진행 단계»(GHL 접수 → 발송 → 설치) 관리 화면 — 신청이 실제로 쌓이기 전에는 만들지 않는다(지금 0건).
- 대시보드 배너·할 일 목록 항목·결제창 안내 — 안 만든다(§1).

## 9. 설계와 다른 판단이 필요해지면
즉시 멈추고 Fable 에 사실만 가져온다. 특히: 결제 설정 저장 길의 역할 묶음이 예상(RA·System Admin)과 다를 때 · `email.json`/`common.json` 에 다른 방 변경이 같은 자리에 걸릴 때 · 공개 길을 `/api/public` 옆에 걸 수 없는 마운트 구조일 때 · 문구에 §0-2 밖의 사실을 넣어야 말이 될 것 같을 때.
