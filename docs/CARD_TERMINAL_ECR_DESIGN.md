# 카드단말기 ECR 자동연동 (GHL / NTT DATA Payment Services)

> 판정: `.claude/fable-design-20261001-ghl-ecr.md` (Fable 2026-10-01 설계 1회차). 이 문서는 구현된 구조의 단일 기준이다.
> ⚠ GHL 규격서(«POS/ECR Extended Device Interface v2.9.26», 기밀)는 저장소에 두지 않는다. 아래는 구현에 필요한 사실만이다.

## 1. 한 줄 구조

**계산대 앱 브릿지 `window.__NATIVE_ECR` 는 바이트 운반만, 프레임 생성·해석·판정·기록은 서버 한 곳.**
승인(Status 00)이 아니면 카드 결제를 자동 기록하지 않는다. 응답을 못 받으면 Reprint(E6)로 되찾고,
그래도 모르면 캐셔가 단말기 영수증을 보고 «수동 기록»(사유 필수·감사기록)으로만 닫는다.

```
결제 창(PaymentModal) ─POST /api/terminal/transactions─▶ 서버: 행 생성 + 요청 hex
        │ 브릿지 exchange(host:port, hex)                         ▲
        ▼                                                         │ POST /:id/response {response_hex|error}
  GHL 단말기 (매장 LAN, 예: 192.168.2.99:33898) ── 응답 hex ──────┘  서버: CRC·명령·금액·ECR송장 대조 → 상태
```

브라우저(HTTPS)는 매장 LAN 의 단말기(HTTP)에 직접 닿을 수 없다(혼합 콘텐츠 차단). 그래서 **단말기 연동 매장은 계산대에 Purple POS 앱**(Windows 데스크탑 / 안드로이드)이 있어야 한다. 앱이 아니면 결제 창은 오늘과 똑같이 «카드 기록만» 한다.

### 1-1. 결제 수단 — 카드와 손님 QR 은 한 버튼 (Fable 추가 판정 2026-10-01)
- 단말기 연동 매장(앱 + 온라인)에서는 Card 버튼이 **«Card / QR (Terminal)»** 하나가 되고 카드종류를 묻지 않는다.
- 규격상 카드 판매와 손님이 보여 주는 지갑 QR 판매(seamless)는 **요청이 같다**(금액만). 단말기 응답으로 서버가 분류한다 —
  `utils/ghlEcr.tenderFromResult`: D018 문자열 → D002 코드(11 TnG · 19 eWallet) → 입력방식 Scan.
  결과 `tender_method`(card|ewallet) · `ewallet_type`(tng|grabpay|boost|shopeepay|duitnow|other) 로 주문·원장에 기록 → 몰 보고·마감이 단말기 사실과 일치.
- **단말기 화면에 DuitNow QR 을 띄우는 방식(Async, Product ID C01A)** — 2026-10-07 구현(개발서버), §4-2.
- E-Wallet 버튼은 남는다(단말기를 안 거치는 매장 자체 QR 스탠디 수기 기록용). 단말기로만 받는 매장은 설정에서 E-Wallet 을 끈다.
- 수동 기록(결과 미확인)은 캐셔가 영수증을 보고 카드/이월렛 + 종류를 고른다(서버 400 강제).
- 실측 분기: 금액만 보낸 Sale 로 단말기가 QR 을 안 받으면 «QR (단말기)» 버튼 + D003=CD(코덱 인자 준비됨).

## 2. 파일

| 층 | 파일 | 역할 |
|---|---|---|
| 코덱 | `dev-backend/utils/ghlEcr.js` | 프레임(STX·Seq·Src·Dst·Cmd·Status/ACK·Len·TLV·CRC-16/ARC·ETX), 금액 BCD, 결과 해석, 상태 분류 |
| 상태기계 | `dev-backend/services/terminalPayments.js` | 생성·응답 반영·Reprint 복구·Check Status·주문 연결·수동 기록 — `terminal_transactions.status` 는 여기서만 바뀐다 |
| API | `dev-backend/routes/terminal-payments.js` (`/api/terminal`) | 로그인 + 결제권한 + 매장 접근(`userCanAccessRestaurant`) |
| 표 | `terminal_transactions` (`models/TerminalTransaction.js`, `scripts/migrate-create-terminal-transactions.js`, 레지스트리 deploy) | 시도 1건 = 1행. 기존 표 변경 0 — `orders.transaction_id`·`order_payments.transaction_id` 는 색인 복사 |
| 목 단말기 | `dev-backend/scripts/mock-ghl-terminal.js` | 실단말기 없이 개발·검증. `node scripts/mock-ghl-terminal.js --scenario approve` |
| 결제 창 | `dev-frontend/src/components/POSTerminal/PaymentModal.tsx` + `TerminalPanel.tsx` | 카드 + 설정 켜짐 + 브릿지 + 온라인이면 단말기 경유 |
| 흐름 | `dev-frontend/src/utils/terminalSale.ts` · `nativeEcr.ts` · `terminalPaymentLink.ts` | 프로토콜을 모른다(hex 운반만) |
| POS 신규 주문 연결 | `dev-frontend/src/contexts/OrderContext.tsx` addOrder | 승인 순간엔 주문이 없다 → 주문 생성 직후 `/link` (🔒 POSTerminalPage 무접촉) |
| 설정 | `dev-frontend/src/pages/Settings/CardTerminalSettings.tsx` | `payment_settings.card.terminal = {enabled, host, port, transport}` + 연결 테스트(Echo) |
| 데스크탑 브릿지 | `desktop-pos/src/ecr/exchange.js` · `ecr/index.js` · `preload.js` | Node 내장 http/net 만, **사설망 주소만 허용** |

## 3. 상태기계

> 2026-10-04 갱신 — Void(A2) · PayHere Direct 실패 분류(B0·CA·HTTP 거절). 판정: `.claude/fable-design-20261004-terminal-void-direct.md`.

```
created ─send─▶ sent ─00─▶ approved ─link─▶ order … ─(주문 취소 흐름 / 이중승인 버튼) A2─▶ voided
                 │─01~99/C0/C1/C4/C7…─▶ declined|cancelled        ▲ 00 또는 C5(이미 취소)
                 │─B0/CA(단말기가 답함)─▶ declined                  │
                 │─HTTP 4xx 거절(처리 전)─▶ declined «terminalBusy» │
                 │─EA─▶ pending ─E3 반복─▶ approved | declined       │
                 │─응답 없음/깨짐/HTTP 5xx─▶ timeout|comm_error ─E6(4xx 거절이면 3초 뒤 1회 더)─▶ approved(복구) | not_found
                                             │                    └─A2 «안전 취소»─▶ voided(00/C5) | declined(C3 = 기록 없음)
                                             └─캐셔 사유·수단 입력─▶ manual ─(취소 흐름) A2─▶ voided
void 자식: sent ─00─▶ approved(부모 voided) · C5 → declined(부모 voided) · C3 → not_found · 그 외 declined · 무응답 → timeout(부모 불변, 재시도=Void 다시)
```
- **comm_error = 우리가 단말기 답을 못 받은 경우만**(TIMEOUT·BAD_RESPONSE·연결 끊김). B0(은행 무응답)·CA(호스트 통신 실패)는 단말기가 답한 최종 결과라 declined — Reprint 를 쏘지 않는다(운영 tx29→tx30 «HTTP 400 BUSY» 사고).
- 앱 0.3.4+ 는 읽지 못한 응답 원본을 `raw_hex` 로 올린다. 서버 `utils/ghlEcr.parseHttpRaw` 가 상태줄·본문을 뽑아 `status_code 'H400'` · `status_message 'HTTP 400 BUSY'` 로 남긴다. 4xx+프레임 없는 본문 = 처리 전 거절 → 판매 행 declined. **운영 첫 실측에서 반증할 것**(단말기 메뉴 열어 둔 채 Sale → 단말기 배치에 거래 0). 거래가 있으면 이 규칙을 comm_error 로 되돌린다.
- **Void(A2)** `POST /api/terminal/transactions/:id/void {void_pin?}` — C013 ECR 송장. 매출에 잡힌 결제(원장 행/주문 참조 = counted)는 주문 취소와 같은 게이트(access_void + 매장 PIN 설정, `utils/voidPinGuard`). 고아 승인·미확인 시도는 결제 권한만(손님 보호). 감사 `terminal_void`.
- 주 진입점 = **주문 취소**(LiveOrders `confirmCancelOrder` · 테이블 `performCancelOrder`, `utils/terminalVoid.voidTerminalForOrder`) — PATCH 앞에서 Void. 실패·무응답이면 주문을 취소하지 않는다. 브릿지 없음/오프라인이면 취소는 진행하고 «단말기에서 Void» 안내. 🔒 `orders-crud.js` 무접촉이라 서버는 «Void 안 된 승인이 있는 주문 취소» 를 아직 막지 않는다(알려진 틈 — 다음 orders-crud 정식 변경 때 409 TERMINAL_VOID_REQUIRED).
- 보조: 결제 창 이중 승인 «이 결제를 단말기에서 취소» · 결과 미확인 «이 시도를 단말기에서 취소(안전)»(규격 3.2.2 Direct 호환 복구). 취소 뒤 Confirm 잠김.
- 결제 대기 중 POS 취소(C1 Cancellation)는 **없음** — 규격에 명령 ID 만 있고 요청/응답 정의가 없다(GHL 질문). 취소는 단말기 Cancel 키.
- 같은 행에 응답이 두 번 오면 첫 결과 고정(멱등).
- 같은 주문에 승인 합계가 주문 금액을 넘으면 연결 거부 `DOUBLE_APPROVAL`(캐셔가 단말기에서 하나를 Void). 승인 자체는 저장된 채 남는다.
- 금액이 요청과 1센트라도 다르거나 ECR 송장이 다르면 `422` 로 거부, 상태 불변.
- (2026-10-02 R2) 주문이 있는 판매 생성 시 «그 주문의 승인 합 + 이번 금액 > 주문 금액» 이면 단말기에 보내기 전에 `409 ALREADY_APPROVED`. 같은 금액 승인이 있으면 그 행을 `data.txn` 으로 돌려주고 화면은 **새로 긁지 않고 그 승인으로 기록**한다(승인 뒤 결제 기록만 실패한 재시도). 분할 몫(합 ≤ 주문 금액)은 막지 않는다. 승인 뒤 link 가 `DOUBLE_APPROVAL` 이면 화면이 기록하지 않고 «단말기에서 하나 Void» 경고.
- (R1) 분할 결제도 전액과 같은 규칙 — 거절·미확인 뒤 하단 Confirm 잠김, 패널 «다시 시도»(단말기 재전송) 또는 «수동 기록»(감사기록 뒤에만 수단 실음)으로만 진행.
- (R3·R4) POS 신규 주문 대기 연결은 금액이 같은 주문에만 · 주문 있는 경로의 수동 기록은 `/manual` 에서 바로 link(주문 참조 채움).

## 4. 검증 (2026-10-01 dev)

- `npx jest tests/ghl-ecr.test.js` 23/23 — 규격 샘플 Echo·ACK·Sale 응답 CRC 바이트 일치, 금액 BCD 왕복, 카드종류 두 프로파일.
- `health-check --category=terminal` 3건 — 승인·카드종류·주문 연결·멱등·401/403·이중 승인 / CRC·금액·송장 위변조 422 상태 불변 / timeout→Reprint 복구·C3 not_found·EA→Check Status·수동 사유 필수.
- 고장주입: CRC 검사 제거 · 금액 대조 제거 · 멱등 두 겹 제거 → 각각 해당 계약 실패 확인 후 원복.
- `desktop-pos/test/ecr-units.js` 9/9 — http-hex 왕복, tcp ACK 건너뛰기, 타임아웃, 연결 거부, 공인 IP·도메인 차단.
- e2e `dev-frontend/e2e/card-terminal.spec.js` — 목 브릿지로 승인·거절·무응답 복구·브릿지 없음.

## 4-1. 운영 실측·변경 (2026-10-05, SW 5.84~5.85)
- UAT 단말기는 **근무시간에만** 은행 테스트 서버에 연결된다(GHL). 10-04(일) B0 Bank timed out 은 이 때문으로 추정. 10-05 월 근무시간: VISA 승인 2건 · GrabPay QR 1건(→ 이월렛 grabpay 기록).
- 승인 직후 다음 판매는 단말기가 영수증 화면(**DONE**)에 머무는 동안 HTTP 400 «BUSY»(프레임 없음 = 처리 전 거절)로 답한다. 취소(C7) 뒤엔 바로 받는다.
- `utils/terminalSale.ts runTerminalSale`: 첫 판매가 declined + H4xx 면 단계 `terminalBusy` → 3초 간격으로 **새 판매 행**을 만들어 다시 보냄(최대 60초, «Stop waiting»). 화면 «단말기에서 DONE 을 눌러 대기 화면으로 — 그러면 자동 시작». 카드 거절(51 등)은 재시도 안 함. 재시도마다 declined H400 행이 남는다(결제 아님).
- 결제창(단건·분할 공통): 단말기 거절·미확인·취소 뒤 Confirm Payment 잠김 — 패널의 Try again / 수동 기록으로만 진행.
- 증명: `src/utils/terminalSale.busy.test.ts` 3건 · e2e `card-terminal` B2(운영 #33 BUSY 원본을 앱과 같은 형식으로 2번 → 자동 승인).

## 4-2. 단말기 화면 DuitNow QR · 직불 D007 (2026-10-07, 개발서버)
- **근거**: GHL(NTT DATA) 2026-09-28 메일 — «Duitnow QR Product ID is DUITNOW QR» + PayHere Direct 용 샘플(카드 판매·DuitNow 판매·Query Status E3·Void·Reprint·Settlement). 우리 빌더가 샘플 5개(판매·DuitNow 판매·조회·취소·정산)를 **바이트까지 똑같이** 만든다(`tests/ghl-ecr.test.js`). C01A 값은 규격 표의 B4 가 아니라 **ASCII 10바이트 `DUITNOW QR`** — GHL 샘플을 따른다. 규격은 C01A·E3 를 «Payhere ECR 전용» 이라 하지만 GHL 이 Direct 용으로 준 샘플에 둘 다 있다 → 실단말기 1회로 닫는다.
- **흐름**: 결제창(카드 선택, 단말기 연동) 대기 화면에 «카드 · 손님 QR / 단말기 화면 DuitNow QR» 선택 → DuitNow 면 `POST /api/terminal/transactions {product:'duitnow'}` → 서버가 C01A 를 실은 판매 → 단말기 EA(보류) → 기존 Check Status(E3) 3초 간격 최대 90초 → 승인.
- **돈 규칙**: 이 판매의 승인은 응답에 브랜드(D018)가 없어도 **ewallet/duitnow** 로 기록한다 — 서버가 요청 원본(`request_hex`)의 Product ID 로 판정(`ghlEcr.requestProduct`). 응답 문자열만 보면 E3 응답에 D018 이 빠질 때 «카드» 로 잘못 기록된다(고장주입으로 확인).
- **설정**: `payment_settings.card.terminal.duitnow`(기본 꺼짐) — 설정 › 결제 › 카드 단말기 «단말기 화면 DuitNow QR». 꺼진 매장은 결제창 변화 0, 서버도 `409 PRODUCT_DISABLED`(단말기에 보내기 전, 행 0). 모르는 상품 `400 BAD_PRODUCT`. 키오스크는 이번에 넣지 않았다(손님 화면 = 카드·손님 QR 그대로).
- **증명**: jest 41/41 · health-check terminal 12/12(신규 «DuitNow C01A» 1건) · 고장주입 2건(수단 판정 제거 → «approved/card» 로 실패 · 설정 검사 제거 → 실패) · 화면 단위 `utils/terminalSale.duitnow.test.ts` 2건.
- **직불 D007(Account Type)**: 규격 §5.3 «Mandatory for Debit transaction if use Payhere Direct» (값 Saving 0x10 / Current 0x20). 계산대는 카드를 대기 **전에** 직불인지 알 수 없다 → 구현 보류. 2026-10-05 VISA 승인 2건은 D007 없이 났다. MyDebit 카드 1건 실측(근무시간) 또는 GHL 답(«D007 없이 MyDebit 을 대면 단말기가 계좌 종류를 묻는가/거절하는가») 뒤에 정한다.
- **UAT 근무시간**: UAT 단말기는 근무시간(평일)에만 은행 테스트 서버에 연결된다 — 실측은 평일 낮에.

## 4-3. 가입 안내·문의 유도 (2026-11-09, 개발서버 · 커밋 883971140)
- GHL 가입은 **PurpleHere 문의로만** 받는다(기종마다 설정이 달라 변수 많음) — 문의 종류 `card_terminal`(expandEnum 마이그) · `/contact?type=card_terminal` 미리 채움.
- 노출: 설정 › 결제 › 카드 꺼짐 안내 + 신청 버튼 · 홈/기능/다운로드 «태블릿 + 프린터 + 카드단말기면 끝» · FAQ 2문항×4언어(마이그) · 관리자 문의 목록 배지.
- 설계·판정: `.claude/fable-design-20261109-ghl-terminal-promo.md` · `.claude/fable-verdict-20261109-ghl-terminal-promo-gate.md`(PASS). 단말기 통신(ECR) 코드는 무접촉.

## 4-4. GHL 인증 시험(UAT) 도구 (2026-12-27, 개발서버)
- 설계: `.claude/fable-design-20261227-ghl-uat.md`. GHL 시험표 22케이스를 케이스 번호와 함께 남기고, 받은 양식(엑셀)을 자동으로 채운다. **계산대 결제 화면은 그대로다.**
- **문**: `/api/terminal/uat/*`(`routes/terminal-uat.js` · `services/terminalUat.js`) = 로그인 + 결제 권한 + 매장 접근 + System Admin/Restaurant Admin + **`is_demo` 매장** + 단말기 켜짐. 실매장은 언제나 403, 키오스크 403. 화면 `/restaurant/:id/terminal-uat`, 진입은 설정 › 결제 › 카드 단말기 «고급»(`config.uat` 일 때만). 한 번에 RM10 이하.
- **새 명령**: 선승인 E4(C001+C013) · 매입 E5(C001+**D017** 만 · 예비 `by:'approval_code'`) · 정산 A3(태그 없음 = GHL 샘플 바이트) · 수동 조회 A5(예비). `command` ENUM 에 `preauth`·`completion`·`inquiry`(`migrate-terminal-command-uat.js`).
- **부모 상태 규칙**(`applyResponse`): 조회(E3) 결과는 부모가 `pending` 일 때만 올라간다 · A5·매입 결과는 자식에만 · 이미 `voided` 인 것을 또 취소하면 부모 그대로(8.3). 두 번째 매입은 409 `ALREADY_COMPLETED`, 주문에 붙은 결제는 409 `HAS_ORDER`.
- **D007**: 시험 판매(`/uat/sale`)만 싣는다. 3.1 을 먼저 없이 해 보고 거절되면 Saving/Current. 제품 판매는 이 결과를 보고 정한다.
- **케이스 번호** = `device_label` 머리 `uat#<번호> `. 같은 케이스를 다시 하면 마지막 것이 결과(BUSY H4xx 제외) — 화면·엑셀 같은 규칙.
- **엑셀**: `node scripts/ghl-uat-export.js --template <양식.xlsx> [--restaurant 13] [--from YYYY-MM-DD]` → `*_filled.xlsx`(운영은 `prod-query.js` 로 읽기만). 결과 칸은 실제 상태코드, 안 한 케이스는 빈 칸, 서명란 무접촉.
- **검사**: `node scripts/check-terminal-uat.js`(목 단말기 · 데모 38) · `tests/ghl-ecr-uat.test.js` · `src/utils/terminalSale.uat.test.ts` · `e2e/terminal-uat.spec.js`. **실단말기가 E4·E5·A3·A5·승인된 거래 조회에 어떻게 답하는지는 매장 시험 전엔 모른다.**

## 4-5. 안내·신청 화면 `/card-terminal` (2026-12-27, 개발서버)
- 설계: `.claude/fable-design-20261227-ghl-apply-route.md`. §4-3 의 «일반 문의 폼» 도착지를 **전용 화면(안내 + 신청 폼)** 으로 바꿨다. 옛 주소 `/contact?type=card_terminal` 은 이 화면으로 넘긴다.
- **폼은 부품 하나** `components/Common/CardTerminalRequestForm.tsx` — 공개 화면과 매장 설정(결제 › 카드) 창이 같이 쓴다. 매장 창은 매장 이름·지역을 묻지 않고 서버가 채운다.
- **서버** `services/cardTerminalRequest.js` · `routes/card-terminal-requests.js`: 공개 `POST /api/public/card-terminal-request`(IP 당 1시간 5건 · 안 보이는 칸) / 매장 `GET·POST /api/restaurants/:id/card-terminal-request`(**Restaurant Admin·System Admin 만** + 매장 접근). 매장당 열린 신청 1건(409 `ALREADY_REQUESTED`), 문의함에서 resolved·closed 로 바꾸면 다시 신청 가능.
- **저장** = `contact_inquiries`(종류 `card_terminal`) + 새 칸 `restaurant_id`·`details`(`migrate-contact-inquiry-terminal-fields.js`). 새 표 없음. 메일 = 신청자 접수 확인 + 운영자 알림(4언어 `cardTerminalRequest.*`).
- **쓰지 않는 말**: 인증 완료·공식 파트너·수수료 숫자·기간·무료 단말기·DuitNow·MyDebit·선승인. GHL 인증 시험을 통과하기 전에는 근거가 없다 — `check-seo-pipeline.js` 가 4언어 화면·폼·메일에서 0건인지 본다.
- **검사**: `scripts/hc-card-terminal-request.js`(health-check 4건) · `e2e/card-terminal-request.spec.js`.

## 5. 남은 것

- **2026-10-07 키오스크 단말기 결제(운영 SW 5.89)**: 등록된 키오스크 태블릿(기기 토큰)이 같은 `/api/terminal` 을 5개 호출(설정·판매·응답·복구·상태조회)만 쓴다 — 수동 기록·Void·찾기는 403, 자기 기기 거래만(`device_label` 머리 `kiosk#<id> `), 판매는 키오스크 주문만, 기기별 단말기 주소 override. 결제 기록은 `POST /orders/:id/payments {terminal_transaction_id}` 가 승인 거래에서 금액·수단을 읽는다. 상세 `docs/KIOSK_MODE.md` §5. **실기(앱 기기 + 실단말기)는 GHL 파일럿 날.**

- **2026-10-02 Fable 판정(Irene 「모든 테스트는 실 운영에서」 수용)**: 개발용 앱(.dev) 경로는 접는다. 안드로이드 **정식 앱 0.3.0**(운영 URL·브릿지·같은 서명키=덮어 설치)을 `/desktop/PurplePOS.apk` 로 배포 → **운영 데모 매장 1곳만** 단말기 켜고 실측(RM 1.00 카드 + TnG QR, 단말기에서 Void). 설정 안 켠 매장은 결제 창·서버 모두 변화 0.

- **GHL 회신 대기**(Irene 발송): 실단말기 전송 형식(HTTP hex 확정 여부·응답 형식), 프로파일(Payhere ECR/Direct), 샌드박스 TID/MID·테스트 단말기, 인증 필수 시나리오, DuitNow QR 처리, Tap-to-Phone 옵션.
- 실단말기 Echo 1회로 `transport` 기본값 확정 → 데스크탑앱 버전 올려 설치본 배포 → 파일럿 매장 1곳 설치.
- 2단계: Settlement(A3)·마감 카드금액 자동입력·D007 Account Type(직불, §4-2 실측 뒤)·Refund(B1, 정산 뒤)·분할 결제 1건 단위 Void(원장 모델 = 별도 설계). Void(A2)는 2026-10-04 완료(§3).
- 2026-10-04 운영 실측(매장 13, PayHere Direct): Echo 정상 · tx28 C7 · tx29 B0 «Bank timed out»(카드 VISA Wave 읽음, 승인번호 없음 = 단말기↔은행 문제) · tx30 E6 → HTTP 400 BUSY. GHL 질문 6개 = 판정문 §8.
