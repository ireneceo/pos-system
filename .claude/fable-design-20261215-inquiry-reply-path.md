# 사람 문의 답글·진행 중 옮기기·완료 처리 길 — Fable 설계 (2026-12-15)

> Irene 원문(12-15): «문의가 들어오면 일단 고객에게 답변, 안내로 끝나면 안내, 아니면 해결한다고 답변. 그 다음 진행. 예민한 이슈는 진행하면서 답변요청을 하는 거야. 그리고 완료하면 고객에게 답변. 완료처리. 솔루션마다 다르더라도 클로드가 충분히 알아서 판단해서 대응 가능하잖아?» · «내가 검토하기에서 승인한 것만 진행하라고 했나봐. 그러지 말고 알아서 승인하고 위 요청대로 해줘.»
> 상황판 쪽 설계: `~/dev-server/INQUIRY_AUTO_FLOW.md` (이 문서는 그 «솔루션 쪽 — PurpleHere» 한 줄을 푼 것)
> 종류: 설계(`design`) — 새 외부 발송 통로 + 새 공개 주소(보안 경계). 끝난 뒤 Fable 완료 검증 1회(`gate`). 코드는 고치지 않았다.

**판정: DESIGN-READY** — 막는 것 없음. Irene 에게 물을 것 없음(되돌리기 어려운 선택은 이미 12-15 지시로 정해졌고, 나머지는 아래에서 정했다).

---

## 0. 한눈에

- 작업방이 운영 서버에 **ssh 없이** 문의 답글을 달 수 있게, 운영 백엔드에 **전용 열쇠로만 열리는 주소 하나**를 만든다. 방은 `node scripts/inquiry-act.js <파일>` 한 가지 명령만 쓴다(시험 실행이 기본 · `--apply` 를 붙여야 실제 적용).
- 답글·상태 변경은 **관리자 화면이 쓰는 것과 같은 함수**를 탄다. 그래서 고객이 받는 메일·화면 표시가 관리자가 직접 답했을 때와 같다.
- 열쇠가 운영에 없으면 그 주소는 **아예 없다**(404). 그 동안 방은 지금처럼 초안만 남기고 `no-path`.
- 기계가 막는 것: 같은 답 두 번 보내기 · 고객이 그 사이 새 글을 썼는데 옛 판단으로 답하기 · 자동 오류 신고에 답하기 · 환불·보상 낱말이 든 답을 Irene 답 없이 보내기 · 하루 상한 넘기기 · «closed» 로 닫기.
- 이번에 같이 고치는 기존 결함 1건: **관리자가 «내부 메모» 로 쓴 글이 고객에게 메일로 나간다**(§6).

## 1. 내가 직접 읽어 확인한 사실

| 항목 | 확인 내용 | 근거 |
|---|---|---|
| 시스템 문의 답글 | `POST /api/comments` — 글 저장 뒤 System Admin 이면 문의 주인에게 `inquiry_replied` 메일 | `routes/comments.js` 152~245행 |
| **내부 메모도 메일이 나감** | 위 메일 보내는 자리에 `is_internal` 검사가 없다. 관리자 화면엔 «내부» 체크가 실제로 있다 | `routes/comments.js` 213~223행 · `CommentSection.tsx` 415행 |
| 문의 상태 변경 | `PUT /api/support-tickets/:id` — 상태 4가지 · 바뀌면 `ticket_status_changed` 메일([auto] 제외) | `routes/support-tickets.js` 153~197행 |
| 랜딩 문의 답변 | 답변 칸 하나(덮어씀) · 답하면 무조건 `resolved` · 고객 메일로 답변 발송 | `routes/public.js` 309~383행 |
| 랜딩 문의 상태 | `PATCH …/inquiries/:id` — 메일 없음 | `routes/public.js` 275~300행 |
| 본문 검사 미들웨어 | 주소 뒤 값(query)만 본다(본문 해석보다 먼저 걸려 있음). 따옴표·`#` 가 query 에 있으면 400 | `server.js` 186·252행 · `middleware/security.js` 177~220행 |
| 메일 함수 결과 | `sendNotification` 은 보냈는지·건너뛰었는지 **돌려주지 않는다**(전부 빈 return) | `utils/notificationService.js` 193~363행 |
| 개발서버 메일 | 개발서버에서는 실제로 안 나간다(로그만) | 같은 파일 349행 |
| 열쇠 비교 본보기 | `crypto.timingSafeEqual` | `utils/devLoginVerify.js` |
| `.env` | git 에 안 올라가고 배포가 건너뛴다 | `dev-backend/.gitignore` · `deploy-to-production.sh` 745행 |

**확인 못 함(운영에 나간 뒤 첫 시험 실행으로만 알 수 있음):**
- 백그라운드 방의 허락 창이 «운영 주소로 보내는 https 요청» 을 통과시키는지. ssh 는 막혔던 기록이 있고, https 는 재 본 적이 없다.
- Cloudflare 가 서버에서 보낸 요청을 봇으로 막지 않는지.
→ 둘 다 §8 «운영에 나간 뒤» 에서 시험 실행 한 번으로 확인한다. 막히면 우회하지 않고 그 방에서 Irene 에게 `act` 질문.

## 2. 길 고르기

| 길 | 판단 |
|---|---|
| A. 운영 서버에서 스크립트 실행(ssh) — PlanQ 방식 | **안 함.** 백그라운드 방이 허락 창에서 멈춘다. 상황판 요구 «ssh 없이» 와 어긋남 |
| B. 운영 DB 쓰기 계정 | **안 함.** 메일·알림 함수를 못 타고, 쓰기 범위를 못 좁힌다 |
| C. 관리자 계정으로 로그인해 기존 관리자 API 호출 | **안 함.** 관리자 비밀번호·토큰이 작업방에 놓이면 문의 말고 전부(매장·결제·사용자)가 열린다 |
| **D. 전용 열쇠 + 문의 전용 주소** | **채택.** 열쇠가 새도 할 수 있는 일이 «문의 답글·상태» 뿐이고, 그것도 상한·중복 방지 안에서만 |

## 3. 만드는 것

### 3-1. 한 곳으로 모으는 함수 — `dev-backend/services/inquiryReply.js` (새 파일)

지금 라우트 안에 들어 있는 동작을 **그대로 꺼내** 함수로 만든다. 관리자 라우트와 새 주소가 같은 함수를 부른다.

| 함수 | 하는 일 | 지금 있던 곳 |
|---|---|---|
| `replyToSupportTicket(ticket, actor, {content, isInternal, attachments, awaitNotify})` | 글 저장 → (내부 메모가 아니면) 문의 주인에게 `inquiry_replied` | `comments.js` 의 `support_ticket` 갈래 |
| `setSupportTicketStatus(ticket, status, {notify})` | 상태 저장 → `ticket_status_changed`([auto] 제외) | `support-tickets.js` PUT |
| `replyToLandingInquiry(inquiry, actor, {message, sendEmail, statusTo})` | 답변 저장 → 메일 | `public.js` reply |
| `setLandingInquiryStatus(inquiry, {status, notes})` | 상태·메모 저장(`resolved_at` 규칙 포함) | `public.js` PATCH |

- 관리자 라우트는 응답 모양·권한 검사·동작이 **지금과 같아야 한다**. 달라지는 것은 딱 두 가지: ① 내부 메모는 고객에게 메일을 안 보냄(§6) ② `replyToLandingInquiry` 의 `statusTo` — 관리자 라우트는 지금처럼 `'resolved'` 를 넘긴다.
- `actor` = `{id, name, role}`. 관리자 라우트는 `req.user`, 새 주소는 `{id:null, name:'PurpleHere Support', role:'System Admin'}`.
  - 역할을 `System Admin` 으로 두는 까닭: 읽기 스크립트(`inquiry-probe.js`)와 0-B 조회가 «System Admin 글 = 우리 답» 으로 가른다. 다른 이름을 쓰면 우리 답을 고객 글로 읽어 일이 끝없이 다시 들어온다.
  - `id` 가 없으면 «내가 읽음» 표시(`CommentRead`)는 건너뛴다.
- `comments.js` 의 다른 종류(notice·operation_ticket·hardware_quote 등)는 **손대지 않는다**.
- `utils/notificationService.sendNotification` 이 결과를 돌려주게 한다 — 빈 `return` 을 `return {sent:false, reason:'…'}` 로, 끝을 `return {sent:true}` 로. **조건·순서·보내는 내용은 한 글자도 안 바꾼다**(부르는 쪽 21곳은 돌려준 값을 안 쓴다). `sendWithNativeAddressee` 는 이미 그 값을 그대로 넘긴다. 이게 있어야 방이 «고객에게 메일이 실제로 갔는지» 를 추측이 아니라 사실로 보고한다.

### 3-2. 기록 표 — `inquiry_automation_actions` (새 모델 `InquiryAutomationAction`)

중복 방지 · 누가 무엇을 왜 했는지 · 랜딩 문의 답변 이력(답변 칸이 하나라 덮어쓰이므로)을 한 표가 맡는다.

| 칸 | 내용 |
|---|---|
| `id` | 번호 |
| `idem_key` | 문자열(120) · **유일** — 같은 동작 두 번 방지 |
| `ref` | `SUPP-…` 또는 `landing#<번호>` |
| `kind` | `support` · `landing` (문자열 — ENUM 쓰지 않음) |
| `action` | `reply` · `status` · `note` (문자열) |
| `status_from` · `status_to` | 문자열 · 없으면 NULL |
| `body_hash` | 본문 sha256 |
| `body` | 보낸 답글 원문(TEXT) — 랜딩 이력용. 시스템 문의도 같이 적는다 |
| `memo` | AI 판단 메모(TEXT) |
| `owner_answer` | Irene 답 근거(문자열 500) · 없으면 NULL |
| `comment_id` | 만들어진 글 번호(시스템 문의) |
| `notify_result` | `sent` · `skipped:<이유>` · `failed` · `none` |
| `room` | 방 번호(문자열 60) |
| `client_ip` | 요청 주소 |
| `createdAt` | 시각 |

- 새 표 하나뿐이다. 기존 표의 칸·ENUM 은 **건드리지 않는다**. `models/index.js` 등록 · `sync-database.js` 로 생김(개발).

### 3-3. 새 주소 — `dev-backend/routes/inquiry-automation.js`

- 붙이는 자리: `server.js` 의 `/api/public` 바로 아래(다른 라우터의 로그인 검사가 새지 않는 앞쪽). **`INQUIRY_AUTOMATION_KEY` 가 40자 이상일 때만 붙인다** — 없으면 주소 자체가 없다.
- 열쇠 검사 미들웨어(이 라우터 전체):
  - 머리글 `X-Inquiry-Key`. 양쪽을 sha256 한 뒤 `timingSafeEqual`. 틀리면 401(이유 안 알려 줌).
  - **로그인 토큰은 보지 않는다** — 관리자 토큰이 있어도 열쇠가 없으면 401.
  - `INQUIRY_AUTOMATION_ALLOW_IPS`(쉼표 목록)가 있으면 `utils/clientIp.clientIp(req)` 가 그 안에 있을 때만 통과, 아니면 403. 비어 있으면 열쇠만 본다.
  - 전용 횟수 제한: 주소당 15분 60번. 열쇠 틀림은 15분 10번에서 잠금.
  - 열쇠 값은 어디에도 로그로 남기지 않는다.
- 주소 두 개:
  - `GET /api/inquiry-automation/ping` → `{success:true, data:{ip:<서버가 본 주소>, time}}` — 연결·열쇠·허용 주소 확인용. 쓰기 없음.
  - `POST /api/inquiry-automation/act` — 동작 하나.

**요청 본문**(자유 글은 전부 본문에 — 주소 뒤 값에 넣지 않는다):

```
{ "ref": "SUPP-…" | "landing#12",
  "action": "reply" | "status" | "note",
  "body": "고객에게 보일 답글"            (reply 일 때 필수),
  "statusTo": "in-progress" | "resolved"  (시스템 문의) / "in_progress" | "resolved" (랜딩),
  "memo": "AI 판단 — 근거"                (적용 때 필수 · 10자 이상),
  "expectLast": "<방이 읽은 마지막 글 시각 ISO>"   (필수),
  "ownerAnswer": "Irene 답 근거"           (아래 «Irene 답이 있어야» 일 때만),
  "idemKey": "…", "room": "<방 번호>", "apply": false }
```

**동작 뜻**

| 동작 | 시스템 문의(`SUPP-…`) | 랜딩 문의(`landing#…`) |
|---|---|---|
| `reply` | 공개 답글 1개 + (있으면) 상태 변경 + 내부 메모 1개. 고객 메일은 **답글 메일 한 통만**(상태 메일은 같이 안 보냄 — 두 통 연달아 가지 않게) | 답변 저장 + 고객 메일. `statusTo` 필수(고치는 중이면 `in_progress`, 끝이면 `resolved`) · 판단 메모는 `notes` 끝에 날짜 줄로 덧붙임 |
| `status` | 상태만 변경 + 내부 메모. 관리자가 바꿀 때와 같이 상태 메일 한 통 | 상태만 · 메일 없음(지금 관리자 동작과 같음) |
| `note` | 내부 메모만 · 고객에게 아무것도 안 감 | `notes` 끝에 덧붙임 |

- 내부 메모 글은 `is_internal=true` · 작성자 이름 `PurpleHere Support — AI 판단` · 내용 `AI 판단 — <memo>`(상황판 계약의 «AI 승인 — 근거» 메모가 이것). System Admin 만 본다(기존 `canSeeInternal` 그대로).
- Irene 이 흐름에서 말한 세 장면이 이렇게 된다:
  - 안내로 끝남 → `reply` + `statusTo: resolved`
  - 고친다고 답함 → `reply` + `statusTo: in-progress`(= «진행 중으로 옮기기 + AI 판단 메모»)
  - 예민한 건 → `reply`(중립 문구) + `statusTo: in-progress`, 그리고 방이 `/api/asks` 로 묻는다
  - 운영에 나간 뒤 → `reply`(완료 안내) + `statusTo: resolved`

**서버가 막는 것**(시험 실행과 적용이 **같은 검사**를 탄다 — 시험 실행은 저장·발송만 안 함)

| 검사 | 걸리면 |
|---|---|
| 문의를 못 찾음 | 404 |
| 제목이 `[auto]` · 종류 `diagnostic` · 문의 주인이 System Admin | 422 `not_human_inquiry`(자동 신고는 따로 있는 닫기 길로) |
| `statusTo` 가 `closed`·`open`·`new` | 400 — 자동은 «closed» 로 닫지 않는다(«closed» = 사람이 닫음. 자동 신고 닫기 규칙과 같은 구분) |
| 이미 `closed` 인 문의의 상태를 바꾸려 함 | 409 — 답글만 가능 |
| `expectLast` 가 실제 마지막 글 시각과 다름(시스템 문의 = 내부 메모를 뺀 마지막 글, 없으면 접수 시각 · 랜딩 = `replied_at` 없으면 접수 시각) | 409 `stale` — 고객이 그 사이 글을 썼거나 누가 먼저 답함. 방은 다시 읽고 판단 |
| 본문에 `<` `>` · 4,000자 넘음 · 빈 글 | 400 |
| 본문에 환불·보상 낱말(`환불|refund|보상|배상|compensat|무상|free of charge|할인|discount|credit`)이나 금액 표기(`RM 12`·`$12`·`₩`·`12원`)가 있는데 `ownerAnswer` 없음 | 422 `needs_owner` |
| 랜딩 문의 종류가 `pricing`·`demo`·`partnership`·`free_trial`·`card_terminal`(영업)인데 `ownerAnswer` 없음 | 422 `needs_owner` |
| 같은 `idemKey` + 같은 본문 | 200 `replayed:true` — **다시 보내지 않고** 지난 결과를 돌려줌 |
| 같은 `idemKey` + 다른 본문 | 409 `idem_conflict` |
| 다른 `idemKey` 인데 같은 문의에 같은 본문(24시간 안) | 409 `duplicate_content` |
| 상한: 한 문의 공개 답글 하루 3번 · 한 고객 하루 5번 · 전체 하루 20번(적용만 셈) | 429 |

- `ownerAnswer` 는 방이 스스로 적는 값이라 «진짜 Irene 이 답했는지» 를 서버가 증명하지는 못한다. 실수로 돈 얘기가 나가는 것을 멈추고 기록에 남기는 장치다(정직한 한계). 날짜 약속(«내일까지»)은 낱말로 못 가른다 — 방 규칙(§7)이 막는다.

**적용 순서**(멱등의 핵심)
1. 검사 전부 통과.
2. **한 거래 안에서**: 기록 표에 줄 넣기(`idem_key` 유일 — 동시에 두 번 오면 하나만 성공) → 답글 저장 → 상태 저장 → 내부 메모 저장. 하나라도 실패하면 전부 되돌림.
3. 거래가 끝난 **뒤** 메일(메일을 기다려서 결과를 받는다) → `notify_result` 기록.
4. 응답: `{success:true, data:{applied, replayed, ref, statusFrom, statusTo, commentId, notify}}`. **고객 이름·메일·글은 응답에 싣지 않는다.**
- 메일이 실패해도 답글은 화면에 남아 있다. 같은 열쇠로 다시 불러도 메일을 다시 쏘지 않는다(`notify:'failed'` 를 그대로 돌려줌) — 방은 그 사실을 보고에 쓴다.

### 3-4. 방이 쓰는 명령 — `dev-backend/scripts/inquiry-act.js`

```
cd /var/www/dev-backend
node scripts/inquiry-act.js <동작.json>            # 시험 실행(기본) — 운영에 아무것도 안 씀
node scripts/inquiry-act.js <동작.json> --apply    # 적용
node scripts/inquiry-act.js --ping                  # 연결·열쇠 확인
  --target=dev   # 개발 백엔드로(시험용) · 기본은 운영 https://purplehere.com
```

- 동작 파일 = 위 요청 본문에서 `idemKey`·`apply`·`room` 을 뺀 것. 파일은 방이 직접 쓴다(작업 폴더 `.claude/tmp/` 등 — git 에 올리지 않음).
- `idemKey` 는 스크립트가 만든다: `<ref>|<action>|<statusTo>|<본문 sha256 앞 16자>` — 같은 파일을 두 번 돌려도 한 번만 나간다.
- 열쇠는 개발 `.env` 에서 읽는다: 운영용 `INQUIRY_AUTOMATION_PROD_KEY`, 개발용 `INQUIRY_AUTOMATION_KEY`(서로 다른 값). 화면에 찍지 않는다.
- ssh 를 쓰지 않는다. `https` 요청 하나 · 20초 제한.
- 마지막 줄은 JSON 한 줄. 끝 코드: `0` 됨 · `3` **길 없음**(열쇠가 `.env` 에 없음 / 운영이 404 = 아직 안 나갔거나 열쇠 미설정) · `4` 서버가 거절(stale·needs_owner·중복·상한 — 이유 포함) · `1` 그 밖.
- 끝 코드 3 이면 방은 보내지 않고 상황판에 `no-path`.

### 3-5. 열쇠 놓기 — `dev-backend/scripts/inquiry-key-install.sh`

- 이번 구현에서 하는 것(개발서버만): 개발 `.env` 에 `INQUIRY_AUTOMATION_KEY`(개발용 무작위 64자) 추가 → 개발 주소가 켜져 시험 가능.
- 운영 열쇠는 **운영에 코드가 나간 뒤** 놓는다(§8). 스크립트가 하는 일: 무작위 64자를 만들어 개발 `.env` 의 `INQUIRY_AUTOMATION_PROD_KEY` 에 적고, 같은 값을 운영 `.env` 의 `INQUIRY_AUTOMATION_KEY` 로 넣고(이미 있으면 안 바꿈 · 값은 표준입력으로 넘겨 명령 글자에 안 보이게), `INQUIRY_AUTOMATION_ALLOW_IPS=87.106.11.184` 를 넣고, 운영 백엔드를 `--update-env` 로 다시 띄운다. 운영 쓰기라 Irene 이 방 입력칸에 `!` 로 실행한다.
- 열쇠를 지우면(운영 `.env` 에서 그 줄 삭제 + 재시작) 통로가 닫힌다 — 이것이 비상 차단기다.

## 4. 왜 안전한가 (열쇠가 샜을 때)

- 할 수 있는 일: 사람 문의에 답글 달기·`in-progress`/`resolved` 로 옮기기뿐. 삭제·닫기(closed)·다른 데이터·로그인 없음.
- 받는 사람은 **그 문의를 올린 고객 본인뿐**(주소를 요청이 정하지 못한다).
- 하루 20번·고객당 5번에서 멈춘다. 전부 기록 표에 남는다.
- 허용 주소를 켜면 개발 서버에서 온 요청만 통과.
- 열쇠는 개발 서버 `.env` 한 곳 — 같은 서버의 다른 솔루션 방도 읽을 수는 있다(같은 계정). 받아들이는 위험으로 적어 둔다.

## 5. 손대지 않는 것

- 🔒 인쇄·KDS 보호 파일 — 무접촉.
- 화면(프론트) — 없음. 빌드 없음 · SW 버전 그대로.
- 자동 오류 신고 닫기 길(`close-auto-reports.js`) — 그대로.
- 접수 확인 자동 메일(`inquiryAck`) — 그대로.
- `ticketStatusChangedEmail` 의 색 표가 `in_progress` 로 적혀 `in-progress` 색이 기본색으로 나오는 것 — 보기만의 문제. 이번 범위 밖.
- 매장↔브랜드 운영 문의(`operation_tickets`) — 개발 업무가 아니라 대상 아님.

## 6. 같이 고치는 기존 결함 — 내부 메모가 고객에게 메일로 나감

- 지금: 관리자가 시스템 문의에 «내부» 로 체크하고 쓴 글도 고객에게 «New reply» 메일(내용 앞 500자 포함)로 나간다.
- 이번 길은 문의마다 내부 메모(AI 판단)를 쓰므로, 이걸 안 막으면 우리 판단 메모가 그대로 고객에게 간다. 그래서 꺼내는 함수에서 «내부 메모면 고객 알림 없음» 으로 고친다. 관리자 화면에서 쓰는 내부 메모도 같이 고쳐진다(보내는 메일이 줄어드는 방향 — 잘못 나가던 것).
- 읽기 스크립트 `inquiry-probe.js` 와 0-B 의 댓글 조회도 «마지막 글» 을 볼 때 내부 메모(`is_internal=1`)를 뺀다 — 서버의 `expectLast` 검사와 같은 기준이어야 한다.

## 7. 방 규칙 고치기 — `/var/www/.claude/commands/개발시작.md` 0-B

`⛔ 고객에게 답장·문의 상태 변경·운영 데이터 수정은 Irene 지시가 있을 때만 …` 줄을 아래로 바꾼다(운영 데이터 수정 금지는 그대로 남는다):

> **고객 답장·문의 상태 변경 (2026-12-15 Irene «문의가 들어오면 일단 고객에게 답변 … 알아서 승인하고 위 요청대로 해줘» · 설계 `.claude/fable-design-20261215-inquiry-reply-path.md`)**
> - 사람 문의는 방이 답한다 — **정해진 길 하나로만**: `node scripts/inquiry-act.js <동작.json>`(시험 실행) → 결과 확인 → `--apply`. 다른 방법(ssh·운영 DB·관리자 로그인)으로 답하지 않는다.
> - 순서: 원문 읽기(`prod-query.js`) → 가르기 → **고치기 전 첫 답**(안내로 끝나면 `resolved`, 고칠 것이면 «확인해 고치겠다» + `in-progress`) → 진행 → 고친 것이 **운영에 나간 것을 읽어 확인한 뒤** 완료 답 + `resolved`.
> - 답글에 쓰는 사실(«고쳤습니다»·«이 버튼에 있습니다»)은 실측한 것만. **금액·날짜·보상 약속을 쓰지 않는다.**
> - 예민한 건(상황판 설계의 목록 — 돈·약관·개인정보·삭제·권한·운영 데이터·유실·보안·강한 항의·정책·거절·영업·🔒 인쇄/결제·확신 없음)은 **중립 첫 답만** 보내고 `/api/asks` 로 Fable 권고를 붙여 묻는다. Irene 답을 받은 뒤 보내는 답에는 `ownerAnswer` 에 그 답을 적는다.
> - 랜딩 문의 중 영업 종류(요금·데모·제휴·무료 체험·카드 단말)는 Irene 답 없이는 보내지 않는다(서버도 막음).
> - 끝 코드 3(길 없음)·`stale`·`needs_owner` 가 나오면 **보내지 않고** 그대로 보고·단계 올림(`no-path` / 다시 읽기 / `waiting-owner`).
> - 운영 데이터 수정·운영 배포·계정/권한 변경·삭제는 지금처럼 Irene 지시 때만.

그리고 `/var/www/CLAUDE.md` «개발 명령 설정» 자리에 상황판 계약의 두 줄을 채운다(자리가 없으면 «🧪 시험 역할» 절 앞에 짧은 절로):
```
- 운영 문의 읽기(읽기 전용): cd /var/www/dev-backend && node scripts/prod-query.js "<SELECT …>"
- 답글 길: cd /var/www/dev-backend && node scripts/inquiry-act.js <동작.json>   (시험 실행 · 적용은 --apply · 끝 코드 3 = 길 없음)
```

## 8. 구현 순서와 «운영에 나간 뒤»

**지금(개발서버만 · 운영 쓰기·발송 0)**
1. `services/inquiryReply.js` 로 꺼내기 + 관리자 라우트 3곳이 그것을 부르게(동작 같음 · §6 만 다름).
2. `sendNotification` 결과 돌려주기(조건 무변경).
3. 모델·표 · 라우트 · `server.js` 붙이기(열쇠 있을 때만).
4. `inquiry-act.js` · `inquiry-key-install.sh` · 개발 `.env` 개발용 열쇠.
5. `inquiry-probe.js`·0-B 조회에 내부 메모 빼기 · 0-B 문구 · CLAUDE.md 두 줄.
6. 검사 추가(§9) → `verify-all` → Fable 완료 검증 1회.
- **설계와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 묻는다.**

**운영에 나간 뒤(다음 배포가 지나면 — 이 방이 배포를 묻지 않는다. 보고에 «운영 반영: 다음 배포 때» 한 줄)**
1. 방이 `act` 질문으로 Irene 에게: `! bash dev-backend/scripts/inquiry-key-install.sh` 붙여 넣기(운영 `.env` 쓰기 + 재시작이라 Irene 만).
2. 방이 `node scripts/inquiry-act.js --ping` → 200 과 서버가 본 주소 확인(허용 주소와 다르면 그 값으로 맞춤 — 다시 Irene 행동).
3. 운영에 열린 사람 문의가 생기면 첫 건은 시험 실행 결과를 보고에 그대로 붙인 뒤 적용.
- 2번이 허락 창·Cloudflare 에서 막히면: 우회하지 않고 사실을 그대로 `act` 질문으로. 그때까지 처리 방은 `no-path`.
- 작업기록에 «### 나중에 — 답글 길 열쇠 놓기: 운영에 나가면 · 위 1~2» 로 적는다.

## 9. 완료 검증 때 내가 볼 증거 (구현하면서 준비)

숫자·출력으로. 코드 설명만으로는 통과가 아니다.

1. **범위** — 바뀐 파일 목록이 §3·§6·§7 밖으로 안 나감 · `check-print-guard` 변경 0.
2. **기존 동작 그대로**(개발서버 실호출): 관리자 토큰으로 ① 시스템 문의 공개 답글 → 글 1개 + 알림 시도 1번 ② 내부 메모 → 글 1개 + **알림 0번** ③ 상태 변경 → 상태 메일 시도 1번 ④ 랜딩 답변 → `resolved` + 답변 칸 저장. 응답 모양이 전과 같음.
3. **새 주소**(개발 주소 · 데모/시험 고객 문의로): 열쇠 없음 401 · 틀린 열쇠 401 · 관리자 토큰만 401 · 허용 주소 밖 403 · 열쇠 변수 없이 띄우면 404.
4. **시험 실행은 아무것도 안 씀** — 전후 `comments`·`support_tickets.status`·기록 표 줄 수 같음.
5. **적용** — 공개 글 1 + 내부 메모 1 + 상태 1 + 기록 1줄. 고객 토큰으로 글 목록을 읽으면 공개 글만 보임.
6. **멱등** — 같은 파일 두 번 `--apply`: 두 번째 `replayed:true`, 줄 수 변화 0, 알림 시도 0. 동시에 5번 쏴도 글 1개.
7. **거절 전부**: stale 409 · `[auto]` 422 · `closed` 400 · `<` 400 · 환불 낱말 422 → `ownerAnswer` 넣으면 통과 · 랜딩 영업 종류 422 · 상한 429 · 열쇠 다르고 본문 같음 409.
8. **랜딩** — `in_progress` 로 첫 답 → 상태가 `resolved` 로 안 감 · 완료 답 → `resolved` · 기록 표에 두 답 모두 남음.
9. **고장 주입(각 1회 — 방어를 빼면 검사가 실제로 실패하는지)**: 열쇠 검사 빼기 · 멱등 줄 빼기 · stale 검사 빼기 · 내부 메모 알림 차단 빼기. 넷 다 해당 검사가 빨갛게 되는 출력.
10. `health-check` 전체 통과(새 `security` 건 포함 — 정확한 수는 출력으로) · `verify-all` 통과 · `check-sensitive-diff` 결과(공개 주소 추가 = 게이트 대상으로 잡히는지).
11. 개발서버에서 메일이 실제로 안 나갔다는 로그(`[dev-email-blocked]`) · 운영 접속·쓰기 0.
12. `health-check` 에 넣는 검사는 `@example.com` 시험 계정·데모 매장만 쓰고 끝나면 지운다.

**확인 불가로 남는 것(미리 적어 둠):** 운영에서의 실제 메일 도착 · 허락 창/Cloudflare 통과 — 운영에 나간 뒤 §8 에서.

## 10. Fable 사용

- 이 문서 = 설계 1회. 구현 뒤 완료 검증 1회(`gate` — 외부 발송 통로 · 공개 주소 · 운영 표 추가). 그 밖엔 부르지 않는다.
