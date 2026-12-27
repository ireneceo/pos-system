# [Fable 설계] GHL UAT 테스트 스크립트 — 케이스 표 · 안 되는 것 설계 · 순서표 · 엑셀 채우기 (2026-12-27)

- 작성: Fable(리더) · 구현: Opus(작업방 22e8d9b3) · 1회차 = 설계. 끝난 뒤 Fable 검증(gate) 1회 필요(돈·새 라우트·운영 DB ENUM).
- 입력: `/home/irene/.claude/jobs/22e8d9b3/tmp/fable-input.md` + 코드 실측(`utils/ghlEcr.js` · `services/terminalPayments.js` · `routes/terminal-payments.js` · `terminalSale.ts` · `CardTerminalSettings.tsx` · 양식 xlsx 두 시트).
- 규격서 원문은 기밀 — 이 문서·저장소에 옮기지 않는다(태그 번호·한 줄 프레임만).
- 앞선 결정과의 관계: 2026-10-07 판정 «D007 은 실측 뒤 정한다» · 설계 문서 «Settlement 는 2단계» 와 **반대가 아니다**. 이번에는 계산대 제품 기능이 아니라 «인증 시험 도구» 로만 만든다(아래 §2).

---

## 1. 케이스마다 «지금 되는가»

| 번호 | 내용 | 지금 | 이유 / 이번에 할 것 |
|---|---|---|---|
| POS Timeout 120초 | | **됨** | `TIMEOUT_MS=120000`, 앱이 그대로 씀. 변경 없음 |
| 1.1 Visa 판매 | 00 | **됨**(실단말기 6건) | 케이스 번호만 남기면 됨 |
| 1.2 Void(ECR 송장) | 00 | 코드 됨 · **실단말기 0건** | 주문 없는 판매를 화면에서 Void 할 길이 불편 → 시험 도구 |
| 2.1·2.2 Mastercard | 00 | 코드 됨 · 실단말기 0건 | 같음 |
| 3.1·3.2 MyDebit | 00 | **모름** | D007 없이 보냄. 승인될지 실측 0건 → §3-4 |
| 4.1·4.2 eWallet(손님 QR) | 00 | 판매 됨(GrabPay 1건) · Void 0건 | 같음 |
| 5.1 DuitNow 판매 | 00 | 코드 됨 · 실단말기 0건 · 매장 13 꺼짐 | Irene 이 설정에서 켬(순서표) |
| 5.2 5.1 조회 | 00 | **안 됨** | 승인된 거래 조회는 서버가 409 → §3-2 |
| 5.3 판매(시간 넘김) | 00 | **안 됨** | 화면이 자동 조회를 해 버려 «안 조회하고 두기» 를 못 함 → §3-2 |
| 5.4 5.3 조회 | 00 | **안 됨** | 다시 조회하는 단추 없음 → §3-2 |
| 5.5 5.1·5.3 Void | 00 | 5.4 가 되면 됨 | |
| 6.1 단말기 Cancel | 기대 C1 | 동작 됨 · **코드는 C7 이 옴**(운영 4건) | 단말기가 주는 값이라 우리가 못 바꿈. 실제 값 그대로 적고 GHL 에 물음(§6) |
| 7.1 Auth / 7.2 Completion (필수) | 00 | **안 됨**(코드 0) | §3-3 |
| 8.1 카드 급히 뗌 | 기대 C1 | 동작 됨 · 운영 실측 C7 | 6.1 과 같음 |
| 8.2 단말기 60초 시간초과 | 기대 C7 | 동작 됨 · 규격은 C0 | 실제 값 그대로 |
| 8.3 이미 Void 한 것 다시 Void | (빈 칸) | **안 됨** | 서버가 단말기에 안 보내고 409 → §3-2 |
| 8.4 DuitNow 뒤 60초 조회 | (빈 칸) | **됨** | 3초 간격 최대 90초(60초를 포함). 제품 값은 바꾸지 않는다 — 60으로 줄이면 «결과 미확인» 만 늘어난다 |
| 8.5 Reprint (선택) | E6 | 자동 복구는 됨 · 일부러 만들 길 없음 | §3-5 |
| 9.1 Settlement (선택) | | **안 됨**(코드 0) | §3-6 |
| 케이스 번호 기록 | | **안 됨** | §3-1 |
| 엑셀 두 시트 채우기 | | 없음 | §5 |

---

## 2. 큰 결정 — «인증 시험 화면» 하나, 데모 매장에서만

**계산대 결제 화면(제품)은 건드리지 않는다.** 5.2·5.3·8.3·7·9 는 캐셔가 평소 쓸 기능이 아니라 인증 절차다. 결제창에 «승인된 것 다시 조회»·«취소된 것 또 취소»·«선승인» 단추를 넣으면 매장에 쓸 일 없는 위험한 단추가 생긴다. 그래서:

- 새 화면 1개 **Card terminal certification test**(주소 `/restaurant/:id/terminal-uat` — 실제 라우트 꼴은 기존 매장 설정 라우트 관례를 따른다). 스크립트 순서대로 줄이 있고 줄마다 단추 1~2개 + 결과.
- 새 API 는 전부 `/api/terminal/uat/*` 아래. **문 = 로그인 + 결제 권한(기존 라우터) + 매장 접근 + 역할(System Admin · Restaurant Admin) + 그 매장이 `is_demo` + 단말기 켜짐.** 실매장에서는 403 이고 화면 링크도 안 보인다. 키오스크 토큰은 기존 허용 목록에 없어 자동 403.
- 일반 판매(1~4·6·8.1·8.2·5.1·8.4)는 **제품과 같은 `runTerminalSale`** 을 그대로 탄다 — 인증받는 것이 실제 결제 길이어야 한다. 시험 전용 동작(조회·재Void·선승인·정산·응답 끊기)만 새 길.
- 새 명령 행은 주문에 붙지 않는다(매출 무관). `link()` 는 지금도 `sale` 만 받는다 — 그대로.
- 🔒 보호파일 무접촉. `SettingsPage.tsx` · `MainLayout.tsx` · `LiveOrdersPage.tsx` · `settings.json`(4언어) · `server.js` 도 건드리지 않는다(다른 방 미커밋). 문구는 **새 네임스페이스 `terminalUat`**(4언어 새 파일)로.
- 앱 새 버전 불필요(hex 운반만) — 웹 배포 + ENUM 마이그레이션 1개.

---

## 3. 설계

### 3-1. 케이스 번호 기록 — `device_label` 머리 `uat#<번호> `
- 표 칸 추가 없음(키오스크 `kiosk#<id> ` 전례와 같은 방식, 머리가 달라 `isKioskTxnOf` 와 안 겹침).
- 번호는 서버 허용 목록만: `1.1 1.2 2.1 2.2 3.1 3.2 4.1 4.2 5.1 5.2 5.3 5.4 5.5 6.1 7.1 7.2 8.1 8.2 8.3 8.4 8.5 9.1`.
- `createChild` 에 `label` 선택 인자 — 주면 자식 행에 그 번호, 안 주면 지금처럼 부모 것(기존 동작 불변). 예: 1.1 판매의 Void 자식은 `uat#1.2 `. 자동 조회·자동 복구 자식은 부모 번호를 물려받는다(5.1 의 E3 들 = 5.1, 8.4 의 E3 들 = 8.4).
- `/uat/transactions/:id/*` 는 **머리가 `uat#` 인 행(또는 그 자식)만** 다룬다. `order_id` 가 있는 행은 409 — 시험 도구가 실제 주문 결제를 건드릴 길을 막는다.
- 시험 금액 상한: `/uat` 로 만드는 판매·선승인은 **RM 10.00 이하**(기본 1.00).

### 3-2. 조회·재Void (5.2 · 5.3 · 5.4 · 8.3)
- **조회 = E3(Check Status)**, 요청은 지금과 같은 C001+C013. (GHL 이 Direct 용 샘플로 준 것. 규격의 «Manual Inquiry A5 — Direct 전용» 이 따로 있어 진짜 답은 GHL 만 안다 → §6 질문. **예비로 A5 빌더·동작도 넣는다** — 요청 C001+C013(+부모에 D017 있으면 D017), 결과는 **자식 행에만 기록, 부모 불변**.)
- `POST /uat/transactions/:id/query {case, kind:'check_status'|'inquiry'}` — 부모가 `sale` 이면 상태 무관하게 자식 생성.
- **`applyResponse` 규칙 추가(제품에도 더 안전해지는 방향):** `check_status` 자식 결과는 **부모가 `pending` 일 때만** 부모로 올린다. 부모가 이미 끝난 상태(approved·voided 등)면 자식에만 기록. (지금은 pending 만 조회할 수 있어 결과 같음 — 승인된 부모의 칸이 조회 응답의 빈 칸으로 지워지는 일을 막는다.)
- **5.3 «시간 넘김»**: 시험 화면이 DuitNow 판매를 보내고 EA(보류)를 받은 뒤 **자동 조회를 하지 않고 멈춘다**(행은 `pending`). 손님이 QR 로 결제 → 5.4 «조회» 단추 → E3 → 부모가 pending 이므로 승인으로 올라감 → 5.5 Void 가능. 구현: 시험 화면이 `runTerminalSale` 대신 «판매 만들기 + 왕복 1회» 만 한다(`roundTrip` 은 이미 export, `api` 는 export 추가).
- **8.3 재Void**: `POST /uat/transactions/:id/void {case}` — 부모가 `voided` 여도 단말기에 보낸다. `applyResponse`: 부모가 이미 `voided` 면 부모를 다시 쓰지 않는다(자식에 C5 등 실제 값만 남음). 제품의 `createVoid`(409 ALREADY_VOIDED · PIN 게이트)는 **그대로**.
- 5.5·1.2 등 일반 Void 도 같은 `/uat/.../void` 로(주문 없는 행이라 PIN 대상 아님 — 기존 규칙과 같음). `VOIDABLE` 은 바꾸지 않는다.

### 3-3. Auth & Completion (7.1 · 7.2 — 필수)
- 코덱: `CMD.preauth=0xE4` · `CMD.completion=0xE5`.
  - `preauthRequest({amount, ecrInvoiceNo})` = **C001 + C013** (규격 샘플 요청 꼴. C013 이 있어야 응답 송장 대조가 된다).
  - `completionRequest({amount, txnRef})` = **C001 + D017 뿐** — 스크립트 «Compulsory to send only TAG D017». C00A·C013 을 싣지 않는다. 예비: `by:'approval_code'` 면 C001 + C00A(규격 샘플 꼴 — 카드를 다시 대는 길). 기본은 D017.
- 표: `command` ENUM 에 `preauth` · `completion` · `inquiry` 추가 — **`scripts/lib/enumExpand` 로 세 값만**(새 `scripts/migrate-terminal-command-uat.js` 멱등 · `migrations.registry.json` 에 `deploy`). 모델 ENUM 도 같이.
- 서비스:
  - `createPreauth` — 최상위 행(`command:'preauth'`, 송장 `PH<rid>A<id>` 같은 규칙), 주문 없음.
  - `createCompletion(parent)` — 부모가 `preauth` + `approved` 여야 함. 부모 `txn_ref` 없으면 409 `NO_TXN_REF`(화면이 «승인번호로» 예비 안내). **이미 승인된 completion 자식이 있으면 409 `ALREADY_COMPLETED`**(두 번 매입 방지). 자식 행 금액 = 부모 금액.
  - 응답: 둘 다 판매와 같은 꼴 → `readResult` 그대로. 금액 대조·«승인인데 금액 없음 거부» 그대로 적용. **부모(preauth) 행은 completion 결과로 바꾸지 않는다.**
- 제품 화면에는 내놓지 않는다(식당 계산대에 선승인 쓸 일이 없다).

### 3-4. MyDebit D007 (3.1) — 이번 시험이 곧 실측
- 제품은 그대로 D007 없이 보낸다(10-07 판정 유지: 카드를 대기 전엔 직불인지 모른다).
- 시험 화면 3.1: **먼저 D007 없이**. 승인되면 끝 — «D007 없이 됨» 이 답이고 제품 변경 0.
- 거절되면(D5 Missing tag 등) 같은 줄의 «Saving 으로 다시»·«Current 로 다시» 단추 → `POST /uat/sale {…, account_type:'saving'|'current'}` → `saleRequest` 가 D007 1바이트(0x10 / 0x20)를 싣는다. `account_type` 은 `/uat/sale` 에서만 받는다(일반 `/transactions` 는 무시).
- 이 길로만 승인되면 → 제품에 «직불» 단추가 필요하다는 뜻. **그건 이번 범위 밖 — 결과를 Fable 에 올려 2회차에서 정한다**([남은 일]).

### 3-5. Reprint (8.5, 선택)
- 시험 화면: «판매 보내고 8초 뒤 끊기» — 판매 왕복의 `timeoutMs` 만 8000 으로(화면 쪽 값, 서버 변경 없음) → 행 `timeout`. 자동 복구는 돌리지 않는다. 사람이 단말기에 카드를 대 승인을 끝낸 뒤 «Reprint» 단추 → `POST /uat/transactions/:id/reprint {case:'8.5'}`(기존 `recover` + label) → E6 → 부모 승인으로 복구. BUSY(H4xx)면 화면이 «단말기 끝난 뒤 다시» 를 보여 준다.
- 보고에는 «통신 끊김은 계산대가 8초 뒤 연결을 닫아 만들었다» 고 사실대로 쓴다.
- 끝나면 그 판매도 Void(줄에 Void 단추).

### 3-6. Settlement (9.1, 선택)
- `settlementRequest()` = 태그 0개(= GHL 샘플 `02000C010B01A30000006A0E03` 과 글자까지 같아야 한다 — 검사에 넣는다).
- 최상위 행 `command:'settlement'`, 금액 없음. `applyResponse`: echo 처럼 **00 → approved, 그 외 → declined**, 금액 대조·금액 필수 면제. 원본 hex 는 그대로 저장.
- 호스트별 반복 태그 해석은 **하지 않는다**(`parseFrame` 불변). 엑셀은 원본 hex 와 상태코드만 필요하다. 마감 화면 연동은 여전히 2단계.
- **반드시 맨 마지막**(정산하면 앞 거래 Void 불가).

### 3-7. API 요약 (`routes/terminal-payments.js` 안에서 `router.use('/uat', require('./terminal-uat'))` — 인증 미들웨어 뒤. `server.js` 무접촉)
| 길 | 하는 일 |
|---|---|
| `GET /config` | 응답에 `uat: boolean`(위 문 조건을 서버가 계산) 추가 |
| `POST /uat/sale` | `{restaurant_id, case, amount, product?, account_type?}` → `createSale`(label·accountType) |
| `POST /uat/transactions/:id/query` | E3 또는 A5 자식 |
| `POST /uat/transactions/:id/void` | 재Void 포함 |
| `POST /uat/transactions/:id/reprint` | E6 자식 |
| `POST /uat/preauth` · `POST /uat/transactions/:id/completion` | E4 · E5 |
| `POST /uat/settlement` | A3 |
| `GET /uat/transactions?restaurant_id=` | `uat#` 행과 자식(최근 7일), hex 제외 |
응답 올리기는 기존 `POST /transactions/:id/response` 그대로(`CMD_OF` 에 새 명령 4개 추가). 응답 형식은 표준 `{success, data}`.
`runTerminalSale` 에 선택 인자 `uat?: {case, accountType?}` — 있으면 판매 생성만 `/uat/sale` 로 보낸다. 없으면 한 글자도 달라지지 않는다.

### 3-8. 화면
- `pages/Settings/TerminalUatPage.tsx`(새 파일) + `App.tsx` lazy 라우트(매장 설정과 같은 가드). 진입 링크는 `CardTerminalSettings.tsx` «고급» 안, `config.uat` 일 때만.
- 공용 부품만(PageComponents 헤더 · DataTable · Button). 줄 = 번호 · 할 일 한 줄 · 단추 · 결과(상태코드+뜻 · 상품 · 단말기 송장 · ECR 송장 · Txn Ref). 계산대 앱이 아니면 «계산대 앱에서 여세요» 만.
- 다시 하면 새 행이 생기고 **마지막 것이 그 케이스의 결과**(화면도 엑셀도 같은 규칙).
- 시각 표시는 `formatDateTime`(매장 타임존). 문구 4언어.

---

## 4. 매장 순서표(한 장) — Opus 가 이 순서로 쓴다
준비: 평일 근무시간 · 계산대 앱과 단말기 같은 와이파이 · 카드 3장(Visa·Mastercard·MyDebit) · 손님 QR 지갑 앱 · DuitNow 되는 은행 앱 · 설정 › 결제 › 카드 단말기에서 **DuitNow 켜기** · 시험 화면 열고 연결 확인.

순서(Void 는 정산 전, 정산은 맨 끝):
`1.1 → 1.2 → 8.3(바로 다시 Void) → 2.1 → 2.2 → 3.1 → 3.2 → 4.1 → 4.2 → 5.1 → 5.2 → 5.3(QR 뜨면 결제, 조회 안 함) → 5.4 → 5.5(두 건) → 6.1 → 7.1 → 7.2 → 8.1 → 8.2(60초 그냥 둠) → 8.4(QR 뜨면 결제 안 하고 둠) → 8.5(선택) → 9.1(선택, 맨 끝)`

줄마다 «누를 단추 · 단말기에서 할 일 · 나와야 할 것» 세 칸. 기대와 다른 코드가 나와도 **멈추지 않고 계속**(6.1·8.1·8.2 는 다를 가능성이 높다 — 실제 값 그대로 적는 것이 맞다). 3.1 이 거절되면 그 줄의 Saving/Current 단추. 승인 직후 다음 것이 «단말기 사용 중» 이면 자동으로 기다린다.
끝난 뒤: DuitNow 다시 끄기(원래 꺼져 있었음). 단말기 회수는 GHL sign-off 뒤.

---

## 5. 엑셀 자동 채우기
- 두 조각: ① `scripts/ghl-uat-export.js` — `terminal_transactions` 에서 `restaurant_id=? AND device_label LIKE 'uat#%'`(+날짜)와 그 자식을 읽어 JSON(운영은 `scripts/prod-query.js` 읽기 전용 · `--dev` 면 개발 DB). ② `scripts/ghl-uat-fill.py` — 파이썬 표준 `zipfile` 로 **원본 양식을 복사해 칸만 채움**(서식 `s` 유지, 값은 inlineStr). 원본·결과물·규격서는 저장소 밖(작업방 tmp)에 둔다.
- 시트1: 케이스 행(18~47, 양식의 A열 번호로 찾는다 — 행 번호 하드코딩 금지, `1.1000000000000001` 같은 값은 소수 1자리로 반올림해 대조) F=Result(실제 상태코드) · G=Product(카드 브랜드 / 지갑 이름 / 실패는 `-`) · H=단말기 송장 · I=ECR 송장 · J=Txn Ref. 머리: Vendor · Test Date(시험 행의 매장 날짜) · TID/MID Terminal(응답 값). **TID/MID Sandbox 는 값을 모른다 → `--tid-sandbox/--mid-sandbox` 를 줄 때만 채움**(추측 금지). Vendor 는 `--vendor`(기본 `PurpleHere`). **서명란(50행 아래) 무접촉.**
- 시트2: 케이스별 C=Request · D=Response 원본 hex. 한 케이스에 프레임이 여럿이면(5.1 = 판매+조회들, 5.5 = Void 2건, 8.4 = 조회 반복) 줄바꿈으로 차례대로, 앞에 `Sale:` `Check Status 3:` 같은 머리.
- 케이스 → 대표 행: 그 번호의 **주 명령** 마지막 행(1.1 sale · 1.2 void · 5.2/5.4 check_status(또는 inquiry) · 7.1 preauth · 7.2 completion · 8.3 void · 8.5 reprint · 9.1 settlement). 판매 케이스의 Result 는 부모 최종 상태코드. BUSY(H4xx) 재시도 행은 건너뜀.
- **없는 것은 빈 칸으로 두고** 끝에 «안 한 케이스 · 기대와 다른 케이스 · 다시 한 케이스» 목록을 출력한다. Result 에 Pass/Fail 을 지어 쓰지 않는다.

---

## 6. GHL 에 보낼 글
- **(권고) 시험 전에 짧은 질문 1통** — 단말기는 평일에만 되고 회수 예정이라 두 번 가지 않게. 초안에 넣을 것: ① Direct 의 5.2/5.4/8.4 «query» 는 E3 가 맞는가(A5 아닌가) ② 5.3 «wait until timeout» 은 무엇의 시간초과이고 결제는 언제 하는가 ③ 6.1·8.1 기대 C1 인데 우리 실측은 C7, 8.2 기대 C7 인데 규격은 C0 — 실제 값으로 적어도 되는가 ④ 7.2 는 C001 + D017 만 보내면 되는가 ⑤ MyDebit 은 D007 없이 되는가 ⑥ «TID/MID Sandbox» 칸에 무엇을 적는가. 답이 안 와도 개발·시험은 막지 않는다(도구에 예비 길이 있다).
- **시험 뒤 회신 초안** — 채운 엑셀 첨부 + 케이스별 한 줄(기대/실제) + 다른 것의 설명 + «8.5 는 계산대가 연결을 닫아 재현» + sign-off 요청 + 단말기 회수 일정 문의. **보내는 것은 Irene.**

---

## 7. 검증 계획 (구현 뒤 Opus 실행 → Fable 2회차 판정)
1. **목 단말기 확장**(`mock-ghl-terminal.js`): E4(D017 실어 승인) · E5(D017 이 승인된 선승인 것이 아니면 C3) · A3(D000 + 호스트 묶음 2개 반복 / 시나리오 `settle-empty` = CB) · 승인된 것 E3 = 00/00 · A5 · 시나리오 `debit-needs-account`(D007 없으면 D5, 있으면 MyDebit 승인).
2. **프레임 글자 대조**: 정산 = GHL 샘플과 동일 · E4 는 규격 §9.11 샘플(ACK 표시 0x10 으로 `buildFrame` 직접)과 CRC 까지 동일 · E5(C00A 꼴)는 §9.12 샘플과 동일 · D017 꼴은 태그 2개뿐인지.
3. **실호출**(개발 데모 매장 38 + 목): 22케이스를 순서표대로 API 로 돌려 → export → fill → 엑셀 두 시트를 다시 읽어 칸 대조. 끝나면 38 의 설정·행 원복(`hc-residue` 가 새 명령 행도 치우는지 확인).
4. **고장주입(각 1회, 빼면 실패해야 함)**: 데모 매장 문 제거 → 실매장 403 검사 실패 · «부모 pending 일 때만 올림» 제거 → 승인 부모 칸 보존 검사 실패 · `ALREADY_COMPLETED` 제거 → 이중 매입 검사 실패 · `order_id` 있는 행 거부 제거 → 실패.
5. **안 바뀐 것 증명**: 기존 단말기 검사(health-check 결제·단말기 항목, `terminalSale.*.test.ts`) 전부 통과 · 제품 Void 409 `ALREADY_VOIDED` 그대로 · 일반 `/transactions` 가 `account_type` 을 무시 · 키오스크 토큰 `/uat/*` 403 · 익명 401.
6. `check-print-guard` 변경 0 · `check-sensitive-diff` · 빌드 1회 뒤 `verify-all --full` 1회 · 새 화면 실브라우저 mount(브릿지 없음 안내까지).
7. `health-check.js` 는 다른 방 미커밋이 섞여 있다 — 풀릴 때까지 새 검사는 **새 파일**(`scripts/check-terminal-uat.js` + jest)에 두고, 편입은 [남은 일] 로 적는다.
8. 확인 불가로 남는 것(정직하게): 실단말기에서 E4/E5/A3/E3/A5 가 실제로 어떤 값을 주는지 · MyDebit · UAT 승인이 실제 청구인지. 이건 매장 시험이 답한다.

배포: ENUM 마이그레이션 포함 → Fable 통과 뒤 다음 배포 때. 방은 배포를 묻지 않는다.

## 8. 범위 밖 · 남는 것
- 제품 틈(기록만): DuitNow 가 90초 뒤 «결과 미확인» 이면 계산대에서 다시 조회·Void 할 길이 없다(행이 pending 으로 남음). 지금 DuitNow 를 켠 실매장 0 — UAT 결과(조회가 E3 인지)를 본 뒤 따로 설계.
- 직불 단추(§3-4 결과에 따라) · 정산 마감 연동 · Refund — 2단계 그대로.
- 설계와 다른 판단이 필요해지면 즉시 멈추고 Fable 에 올린다.
