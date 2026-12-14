# Fable 설계 의뢰 — 출퇴근 기록 «고치기 요청» · 퇴근 안 찍은 기록 · «No check» 표시 (2026-12-14 · 작업방 5d0a836c)

## Irene 원문 (그대로)
> 리코드된거 수정은 어떻게 해? 직원이 요청도 하고 관리자도 수정할 수도 있어야 하는데.
> (Records 탭 화면 붙여 넣음 — 생략)
> 내가 Close 하는 곳은 찾았어. 보완할 기능은 없는지 확인해주고.
> 그리고 no check 는 뭐야? 테블릿핀으로 했으면 그렇다고 색상있던지 왜 회색이야? 뭘 안한 것 같아.
> Working now (2) Sam … No check · Tablet PIN / Yuki … No check · Tablet PIN

Irene 가 붙인 화면(운영 매장, 12월): Yuki 12-13 09:33 am → 09:33 am **24h 00m** · Shakil 12-13 09:23 «Working»(오늘 안 찍음) · Sam·Yuki 12-14 Working. 월 요약 «Not clocked out» 각 1.

## 실측 (코드)
- 관리자 고치기 = 있음: Records 탭 «Correct» → `CorrectRecordModal.tsx` → `PATCH /attendance/records/:id`(admin 만 · 사유 필수 · original_clock_in/out 보존 · status corrected · 지각 분 다시 셈 · 급여 마감 달이면 «급여는 그대로» 안내). «Add record» = `POST /records`(수동 추가).
- **직원 요청 = 없음.** 직원 화면 `MyAttendancePage.tsx` 에는 자기 기록 표(«Corrected» 배지)만. 퇴근 때 `open_issue_date` 가 있으면 «no clock-out on {date} — tell your manager» 글만 뜸.
- 비슷한 흐름 이미 있음: 휴가 신청 `LeaveRequest`(pending→approve/reject/cancel · `notifyLeaveRequested` 알림 · 탭 이름에 «Leave (n)») · 지각 알림 `AttendanceLateNotice`.
- **퇴근 안 찍은 기록**: 태블릿 PIN 은 «열린 기록 있으면 out, 없으면 in» 토글(`TimeClockPage.tsx:191`). 어제 퇴근 안 찍은 직원이 오늘 아침 PIN → **어제 기록을 지금 시각으로 닫음(24h)** → 다시 PIN 해야 출근. Yuki 24h 00m 이 그 모양. 자기 폰도 같음(`MyAttendancePage.tsx:108`). 닫힌 24h 기록은 급여 경고(`payrollFacts` OPEN_RECORDS red)에 안 걸림 — 열린 기록만 red.
- 서버 `/clock` out 에는 긴 근무 상한·경고 없음(`routes/attendance.js` 183~306).
- **«No check»** = 매장 설정 «Only allow clocking on the store network» 가 꺼져 있어 와이파이 검사를 안 했다는 값(`clock_in_network='off'`, `checkNetwork` 139행). 화면 `networkTone`: ok 초록 · override 주황 · off 회색. 방법 배지(Tablet PIN/Own phone/Manager)는 tone 없음(회색). Records·Today 두 곳.

## 제약
- 운영 쓰기 금지 · 🔒 인쇄/KDS 무접촉 · 급여 계산 한 곳(`payrollFacts`) 무변경 원칙 · 근무표 하루 답 한 곳.
- 이 방에서 설계대로 구현까지 함(Irene 질문은 Irene 만 정할 것만).

---

## Fable 설계 (2026-12-14)

### 0. 판단 요지
Irene 질문 셋은 뿌리가 다른 세 가지다. 한 번에 고치되 섞지 않는다.

| # | 무엇 | 결론 |
|---|---|---|
| A | 직원이 고쳐 달라고 요청 | **새 표 1개 + 휴가 신청과 같은 모양의 흐름**(pending → approve/reject/cancel). 승인 = 기존 «Correct» 와 **같은 함수**로 기록을 고친다(고치는 길 하나). |
| B | 퇴근 안 찍은 기록이 다음 날 24h 로 닫힘 | **오래된 열린 기록은 «지금» 으로 닫지 않는다.** 다음 출근 때 그 기록을 «퇴근 시각 없음» 으로 놓아 주고(칸 1개) 오늘 출근을 바로 찍는다. 퇴근 시각은 관리자(또는 직원 요청 → 승인)만 넣는다. «시스템이 시각을 지어내지 않는다» 원칙 그대로. |
| C | «No check» 회색 | 검사를 꺼 둔 매장에선 **네트워크 배지를 아예 안 그린다**(직원이 뭘 안 한 게 아니라 매장 설정). 찍은 방법 배지에 색을 준다. |

덧붙이는 보완(Irene «보완할 기능»): 이미 닫힌 긴 기록 표시(«Check hours») · 탭/오늘 화면에 대기 건수 · 급여 «확인할 것» 에 두 줄 · 직원 화면에 고친 내역 보이기 · «Close» 창에 근무표 끝 시각 미리 채움.
**하지 않는 것**: 자동 퇴근(시각 지어내기) · 기록 삭제 · 퇴근 잊음 푸시 알림(정기 작업·발송이 새로 생김 — 이번 범위 밖, 필요하면 따로).

**Irene 에게 물을 것: 없음.** 기준 시간은 이미 있는 매장 설정 `open_session_flag_hours`(기본 16시간 · Today «Not clocked out» 과 같은 값)를 그대로 쓴다. 보고에 한 줄만: «Yuki 12-13 의 24h 기록은 이미 닫힌 실매장 기록이라 우리가 고치지 않음 — 배포 뒤 Records 에 «Check hours» 로 표시되고 매장 관리자가 Correct 로 고침».

### 1. DB (멱등 마이그 1개 · `scripts/migrate-attendance-correction-requests.js` · 레지스트리 `deploy`)

**1-1. 새 표 `attendance_correction_requests`** (모델 `AttendanceCorrectionRequest` · index.js 에 User(as user)·AttendanceRecord(as record) belongsTo, constraints:false)

| 칸 | 타입 | 뜻 |
|---|---|---|
| id | INT PK AI | |
| restaurant_id | INT NOT NULL | 직원의 집 매장(= 기록의 restaurant_id) |
| user_id | INT NOT NULL | 요청한 직원 |
| record_id | INT NULL | 고칠 기록. NULL = «아예 안 찍은 날» 추가 요청 |
| work_date | DATE NOT NULL | 기록의 work_date(추가 요청이면 요청 출근 시각의 매장 날짜). 모델 get() 은 다른 DATEONLY 와 같은 문자열 패턴 |
| record_clock_in_at / record_clock_out_at | DATETIME NULL | 요청 당시 기록 값(화면 «지금 → 요청» 표시용 스냅샷) |
| requested_clock_in_at | DATETIME NOT NULL | |
| requested_clock_out_at | DATETIME NULL | NULL 은 «지금 일하는 중인 기록의 출근 시각만 고침» 일 때만 |
| reason | VARCHAR(500) NOT NULL | 직원 사유 |
| status | ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending' | |
| decided_by / decided_at / decision_note(500) | | 관리자 결정 |
| applied_clock_in_at / applied_clock_out_at | DATETIME NULL | 승인 때 실제 넣은 값(관리자가 바꿔 넣을 수 있음) |
| cancelled_at | DATETIME NULL | |
| created_at / updated_at | | |

인덱스: `(restaurant_id, status)`, `(user_id, work_date)`, `(record_id)`.
«한 기록에 대기 요청 1개 · 추가 요청은 직원·날짜당 대기 1개» 는 휴가와 같은 방식(직원 행 `SELECT … FOR UPDATE` 뒤 검사)으로 지킨다 — 새 UNIQUE 칸 없음.

**1-2. `attendance_records` 에 칸 1개**: `left_open_at DATETIME NULL` — 값이 있으면 «퇴근을 안 찍은 채 다음 출근 때 놓아 준 기록». ENUM(status) 은 건드리지 않는다(값 추가 없음).
- 상태 읽는 법(한 곳 `recordView`): `needs_clock_out = !!left_open_at && !clock_out_at`.
- 놓아 준 기록은 `open_user_id = NULL`(자리 비움) + `clock_out_at = NULL`(시각 없음) + `status='open'` 그대로. → 급여 `OPEN_RECORDS` 빨강·Today «Not clocked out»·월 요약 «Not clocked out» 에 **지금 코드 그대로** 계속 걸린다(전부 `clock_out_at IS NULL` 기준). 급여 계산 무변경.
- 백필 없음. 지금 열려 있는 오래된 기록(예: Shakil 12-13)은 그 직원이 다음에 찍을 때 새 규칙으로 놓인다.

### 2. 서버

**2-0. 공용 함수로 빼기(동작 같음 · `routes/attendance.js` 안, 길어지면 `utils/attendanceCorrection.js`)**
- `applyCorrection(rec, { inAt, outAt, reason, byUserId, store, transaction })` ← 지금 `PATCH /records/:id` 의 검증·patch 조립·update 전부. PATCH 와 승인이 **둘 다 이것만** 부른다.
- `createManualRecord({ restaurantId, target, inAt, outAt, placeId, reason, byUserId, store, ip, transaction })` ← 지금 `POST /records` 의 생성부. 추가 요청 승인이 같이 쓴다.
- `isStaleOpen(rec, store, now)` = `now − clock_in_at > open_session_flag_hours(기본 16)시간`. `/live` 의 overdue 판정도 이 함수로 바꿔 한 곳.
- `applyCorrection` 안 바뀌는 점 하나: `outAt` 이 없을 때 `rec.left_open_at` 이 있으면 `open_user_id` 를 다시 잡지 않는다(NULL 유지 — 놓아 준 기록의 출근 시각만 고쳐도 오늘 출근 자리와 안 부딪힘).

**2-1. `/clock` 바꿈(오래된 열린 기록)**
- `action:'in'` 인데 열린 기록이 있고 `isStaleOpen` → 한 트랜잭션에서 ① 그 기록 `left_open_at = now, open_user_id = NULL` ② 오늘 출근 새 줄 생성(지금 in 로직 그대로 · 지각 판정 포함). 응답 `data.left_open = { record_id, work_date, clock_in_at }`. 오래되지 않았으면 지금처럼 409 `ALREADY_CLOCKED_IN`.
- `action:'out'` 인데 열린 기록이 `isStaleOpen` 이고 `req.body.confirm_long !== true` → **닫지 않고** 409 `STALE_OPEN` (`message: 'This shift was never clocked out'`, `data: { work_date, clock_in_at }`). `confirm_long: true` 면 지금처럼 닫는다(정말 17시간 일한 드문 경우 — 화면의 작은 두 번째 버튼만 이걸 보냄).
- `recordView` 에 칸 추가: `needs_clock_out`, `stale`(열려 있고 `isStaleOpen`; tz 넘기는 자리에 store 설정 시간도 넘김), `long`(닫혔고 `minutes > flag 시간×60` 이고 `status !== 'corrected'`), `left_open_at`.
- `/pin-lookup`·`/me/status` 의 `open` 은 recordView 라 `stale` 이 같이 나간다(화면이 버튼을 미리 고름).
- `liveSupportIn` 의 `opens` 조건을 `clock_out_at: null` → `open_user_id: { [Op.ne]: null }` 로(놓아 준 지원 기록이 B 매장에 «Working» 으로 남지 않게). `/live` 본문은 그대로(놓아 준 기록은 16h 넘었으니 overdue 칸에 남는다 — 의도).
- `payrollFacts.clockSummary` 의 `open_issue_date` 는 지금 조건(`clock_out_at NULL & work_date < today`) 그대로 맞는다. 무변경.

**2-2. 요청 API** (`/api/restaurants/:restaurantId/attendance/…` · 같은 파일 가드 · 500줄 기준 넘으니 새 파일 `routes/attendance-corrections.js` 로 두고 attendance.js 끝에서 `router.use` — attendance-schedule.js 와 같은 방식)

| 메서드·경로 | 가드 | 동작 |
|---|---|---|
| `POST /correction-requests` | common + requireOwnStaff | body `{ record_id? , clock_in_at, clock_out_at?, reason }`. 본인 것만(`req.user.id`). 아래 검증 뒤 pending 생성 → 관리자 알림 |
| `GET /correction-requests` | common | 직원 = 자기 것만(다른 user_id 요청 403) · 관리자 = 매장 전체. `?status=` `?user_id=`. 최신순 200 |
| `POST /correction-requests/:id/approve` | admin | body `{ clock_in_at?, clock_out_at?, note? }`(없으면 요청 값). 트랜잭션: 요청 행 잠금 → pending 아니면 409 `NOT_PENDING` → record 있으면 `applyCorrection`, 없으면 `createManualRecord` → 요청 `approved` + applied_* · decided_* → 직원 알림. 응답에 `payroll_finalized`(기존 칸) |
| `POST /correction-requests/:id/reject` | admin | body `{ note }` **필수**(직원이 이유를 알아야 함 · 없으면 400 `NOTE_REQUIRED`) → `rejected` → 직원 알림 |
| `POST /correction-requests/:id/cancel` | common | 본인의 pending 만 → `cancelled` |

생성 검증(400 `VALIDATION_ERROR` 외 코드 표기):
- reason 비면 `REASON_REQUIRED`. 시각 형식·`out > in`·미래 금지 = PATCH 와 같은 규칙(같은 검증 함수 사용).
- `out − in` 이 24시간 초과면 거부(`'A single record cannot be longer than 24 hours'`).
- record_id 있음: 그 기록이 `restaurant_id = rid` 이고 `user_id = 본인` 이어야(아니면 404). 기록이 지금 열려 있고(자리 잡고 있음) `clock_out_at` 요청이 없으면 «출근 시각만 고침» 허용, 그 외에는 `clock_out_at` 필수.
- record_id 없음(추가): in·out 둘 다 필수. 그 시간대가 본인의 다른 기록과 겹치면 400 `OVERLAP` (`'You already have a record at that time — ask to correct that record instead'`).
- 날짜 범위: `work_date` 가 매장 오늘 기준 60일 안(넘으면 400 `TOO_OLD`, `'Too long ago — talk to your manager'`).
- 같은 기록에 pending 이 이미 있으면 409 `ALREADY_REQUESTED`. 추가 요청은 직원·work_date 당 pending 1개.
- 급여 마감 달이어도 요청·승인은 막지 않는다(기존 Correct 와 같음 — 승인 창이 «급여는 그대로» 안내).
- 승인 사유 기록: 기록의 `correction_reason` = `Staff request: <직원 사유>` + (note 있으면 ` — <note>`) 500자 자름. `corrected_by` = 승인한 관리자.

**직접 Correct 와의 충돌 한 줄**: `PATCH /records/:id` 는 그 기록에 pending 요청이 있으면 409 `PENDING_REQUEST` (`'This record has a fix request waiting — approve or reject it first'`). 화면은 그 경우 창을 «요청 검토» 모드로 열기 때문에 정상 흐름에선 안 뜬다(길 하나).

`/live` 응답에 `pending_corrections`(이 매장 pending 수) 추가. `/records`·`/me` 의 각 줄에 `pending_request: { id, requested_clock_in_at, requested_clock_out_at, reason, created_at } | null` 붙임(`attachLateNotices` 옆에 `attachPendingRequests` — record_id IN 한 번).

**2-3. 알림** — 새 카테고리 `staff_correction`(`notification-settings.js` · label `Attendance Fix Requests` · description `When staff ask to fix a clock-in/out record (managers) or when your request is approved or rejected` · section Staff · roles `['Restaurant Admin','Staff']`).
- `utils/attendanceEmail.js` 에 `correctionRequestedEmail`(→ `getRestaurantAdminIds`, 본인 제외) · `correctionDecidedEmail`(→ 요청 직원). 휴가 두 함수와 같은 틀(`getUserAddressee` · `goLink`). 백엔드 locales 4언어 `attendance.correctionRequested.*` / `attendance.correctionDecided.*`.
- `notificationLinks.js` 에 `correction_requests: { store: '/restaurant/:rid/attendance?tab=records' }`. 직원 쪽은 기존 `my_attendance`.
- en 문구: 요청 subject `{{name}} asked to fix a clock record` · heading `Clock record fix request` · body `{{name}} asked you to fix a clock-in/out record.` · 줄 `Date` / `Now` / `Requested` / `Reason` · cta `Review request`. 결정 heading `Your fix request was approved` / `Your fix request was not approved` · body `Your record for {{date}} was updated.` / `Your record for {{date}} was not changed.` · 줄 `Recorded` / `Manager note`.
- 알림 실패는 요청·승인 성공을 막지 않는다(휴가와 같음).

**2-4. 급여 «확인할 것» 에 두 줄만 더함**(`payrollFacts` 의 issues 조립부 · **계산·지문·마감 로직 무변경**)
- `PENDING_CORRECTIONS` **red** — 그 달 work_date 의 pending 요청이 있는 직원: `{ user_id, name, count }`. (대기 휴가가 red 인 것과 같은 이유 — 결정 안 난 채 마감하면 돈이 틀림.)
- `LONG_RECORDS` **yellow** — 그 달에 `long` 인 닫힌 기록이 있는 직원: `{ user_id, name, count, dates }`. 막지는 않는다(진짜 긴 근무일 수 있음).

### 3. 화면 (문구 en 기준 · 4언어 키 모두 추가 · 타임존은 전부 매장 tz)

**3-1. 공용 «How» 배지 한 곳** — `attendanceStyles` 옆 새 부품 `HowBadges`(TodayTab·RecordsTab 이 같이 씀, `networkTone` 직접 쓰는 두 곳 대체)
- 방법 배지: `pos_pin` «Tablet PIN» **blue** · `self` «Own phone» **blue** · `admin` «Manager» gray.
- 네트워크 배지: `ok` → green «Store Wi-Fi»(문구 `network.ok` 를 `Store Wi-Fi` 로) · `override` → amber «Manager PIN» · **`off`/null → 그리지 않음**.
- `Corrected` purple 은 그대로. CSV 의 Network 칸 값은 그대로(`off`).

**3-2. 태블릿 `TimeClockPage`** (confirm 단계, `person.open?.stale` 일 때만 달라짐 · 키보드 입력 없음)
- 상태 줄: `No clock-out on {{date}} (in at {{time}})` (amber).
- 도움말: `Your manager will set that clock-out time. You can clock in for today now.`
- 큰 버튼(primary) `Clock in for today` → `action:'in'`.
- 작은 버튼(secondary, 큰 버튼 아래) `Still on that shift — clock out now` → `action:'out', confirm_long:true`.
- 지각 사유 고르기: stale 이면 «안 찍은 상태» 로 보고 `lateNowMinutes`/`clockInBlockedByReason` 에 `hasOpen=false` 를 넘긴다(오늘 출근이 늦었으면 사유를 받는다).
- 완료 문구 뒤 `left_open` 이 있으면 `· no clock-out on {{date}} — tell your manager`(기존 `clock.openIssue` 키 재사용).
- 서버가 409 `STALE_OPEN` 을 주면(옛 화면·경합) 같은 두 버튼 상태로 전환.

**3-3. 직원 `MyAttendancePage`**
- 시계 카드: `open.stale` 이면 «Working since …» 대신 위 태블릿과 같은 줄·두 버튼(`my.` 키로). 맨 아래 `my.longOpen` 안내는 이 경우 숨김(중복).
- 출근 성공 뒤 `left_open` 이 있으면 안내 상자: `No clock-out on {{date}}. Send a fix request below or tell your manager.`
- «This month» 표: 칸 하나 추가(오른쪽) — 줄마다 버튼 `Request a fix`(small · secondary). 대기 요청이 있는 줄은 버튼 대신 배지 amber `Fix requested` + `Withdraw`(danger-outline small).
  - `needs_clock_out` 줄: Clock out 칸에 red 배지 `No clock-out`, Hours `—`.
  - `Corrected` 줄: 배지 아래 작은 글 `Was {{in}} – {{out}} · {{reason}}`(폰에서 title 이 안 보이는 문제 해소).
  - 표 위 오른쪽 버튼 `Missing a day?`(secondary small) → 추가 요청 창.
  - ≤768 에서는 기존 폰 규칙대로(표가 넘치면 가로 스크롤 띠 — 새 칸은 버튼 1개라 폭 96px 이내).
- 새 창 `CorrectionRequestModal`(공용 `Modal` small · 휴가 신청 창과 같은 틀)
  - 제목 `Ask to fix this record` / 추가일 때 `Ask to add a missing day`.
  - 윗줄(고치기): `{{date}} · recorded {{in}} – {{out}}`(없으면 `no clock-out`).
  - 칸: `Clock in` · `Clock out`(`datetime-local`, 지금 값으로 미리 채움 · 퇴근 없음이면 근무표 끝 `scheduled_end_at` 있으면 그 값, 없으면 빈 칸) · `Reason`(필수, placeholder `e.g. forgot to clock out, left at 6 pm`).
  - 아래 글 `Your manager will review this. Your record changes only after they approve.` · `Times are in the store time zone ({{tz}}).`
  - 버튼 `Cancel` / `Send request`. 성공 알림 `Fix request sent to your manager.`
  - 오류 문구: 서버 message 그대로(위 2-2).
- 새 카드 «My fix requests»(휴가 카드 아래, 요청이 1건이라도 있을 때만): 줄 = `{{date}} · {{in}} – {{out}}` + 상태 배지(`statusTone` 재사용: Waiting / Approved / Not approved / Withdrawn) + 결정 note.

**3-4. 관리자**
- `AttendancePage` 탭: `Records (n)`(n = `pending_corrections`, 휴가 탭과 같은 표기). `loadMeta` 가 `/live` 에서 같이 읽음. RecordsTab 에 `onChanged={loadMeta}`.
- `TodayTab` 위 띠(대기 휴가 띠와 같은 모양): `{{count}} clock fix request(s) waiting` + `Review` → Records 탭.
- `TodayTab` «Not clocked out» 카드: 놓아 준 기록은 사람 카드에 red 배지 `No clock-out` 추가. 도움말 문구는 그대로.
- `RecordsTab`
  - 맨 위(월 요약 카드 위) 대기 카드 `Fix requests ({{n}})` — pending 있을 때만. 줄: 직원 · 날짜 · `{{now}} → {{requested}}` · 사유 · 버튼 `Review`(primary small). 추가 요청은 `New record: {{in}} – {{out}}`.
  - 표: pending 있는 줄에 amber 배지 `Fix requested`, 그 줄의 `Correct` 버튼은 `Review` 로 바뀜. `needs_clock_out` 줄은 Clock out 칸 red `No clock-out`(«Working» 파랑 대신). `long` 줄은 Hours 옆 amber `Check hours`(title `Longer than {{h}} h — check the clock-out time`).
  - 상태 필터 Select 추가 없음(범위 최소) — 대신 «Late only» 옆 토글 `Needs attention`(= needs_clock_out · long · pending 만, 화면에서 거름).
- `CorrectRecordModal` — 모드 하나 추가(`request` prop)
  - 제목 `Review fix request`. 위에 상자: `{{name}} asked: {{in}} – {{out}}` / `“{{reason}}”` / `Recorded now: {{in}} – {{out}}`.
  - 시각 칸은 **요청 값으로 미리 채움**(관리자가 바꿀 수 있음). Reason 칸 → `Note to staff (optional)`.
  - 버튼: `Cancel` · `Reject`(danger-outline — 누르면 note 필수 검사 `Write a short note so they know why.`) · `Approve & save`(primary).
  - 추가 요청(record 없음)도 같은 창(직원 고정, 시각 둘).
  - 급여 마감 달 안내 상자는 기존 그대로.
  - 일반 모드 보완 1건: 퇴근 없는 기록을 열면 Clock out 칸을 `scheduled_end_at`(있을 때)으로 미리 채우고 칸 아래 `Filled with the scheduled end — change it if they left at a different time.`
- `PayrollTab` 문구 두 줄: `{{name}}: {{count}} clock fix request(s) waiting for a decision`(버튼 `Open Records` → records 탭) · `{{name}}: unusually long record on {{dates}} — check the clock-out`(버튼 기존 `Open`, focus days). `red.some(...)` 1단계 판정에 `PENDING_CORRECTIONS` 포함.
- `AttendanceGuide`(사용 순서 안내)에 한 줄: `Staff can ask to fix a record from My Attendance — you approve it in Records.`

### 4. 구현 순서(빌드 1회)
1. 마이그 + 모델 + 레지스트리 → dev `node scripts/migrate-…js` · pm2 restart.
2. 서버: 공용 함수 빼기(동작 같음 — 기존 health-check 출퇴근 묶음이 그대로 통과해야 함) → `/clock` stale → 요청 라우트 → 알림 → payroll issues 두 줄.
3. health-check 케이스 추가(아래 5) — 빌드 없이 여기까지 검증.
4. 화면 전부(3-1 ~ 3-4) + i18n 4언어 → build:dev 1회 → `verify-all --full`.
🔒 인쇄·KDS 보호 파일 무접촉(해당 없음 — print-guard 0 확인만).

### 5. 검증 항목(구현자가 실제 호출로 · 데모 매장 38 · 시험 직원만 · 끝나면 지움)
서버(health-check `attendance` 묶음에 추가):
1. 직원 A 가 자기 닫힌 기록에 요청 → 201 pending · `/me` 그 줄에 `pending_request`. 같은 기록 재요청 409 `ALREADY_REQUESTED`.
2. 직원 B 가 A 의 record_id 로 요청 → 404. 직원이 approve/reject 호출 → 403. 다른 매장 관리자가 이 요청 approve → 403/404(IDOR). 익명 401.
3. 관리자 approve(시각 안 바꿈) → 기록 `clock_in/out` = 요청 값 · `status=corrected` · `original_*` = 요청 전 값 · `corrected_by` = 관리자 · 요청 `approved`+applied_*. 두 번째 approve 409 `NOT_PENDING`.
4. approve 때 관리자가 다른 시각을 넣음 → 기록 = 관리자 값, 요청 `requested_*` 는 그대로·`applied_*` = 관리자 값.
5. reject note 없이 400 · note 있으면 `rejected`, 기록 무변경. 직원 cancel(pending) OK · 결정된 것 cancel 409.
6. pending 있는 기록에 `PATCH /records/:id` → 409 `PENDING_REQUEST`.
7. 추가 요청(record 없음) approve → 새 기록 1줄(`clock_in_method=admin`, corrected) · 기존 기록과 겹치는 요청은 400 `OVERLAP` · 60일 넘으면 `TOO_OLD` · 24h 초과 거부 · 미래 거부.
8. **stale**: A 의 열린 기록 `clock_in_at` 을 17시간 전으로 밀고 → `action:'out'` → 409 `STALE_OPEN` 이고 기록 여전히 `clock_out_at NULL`. `action:'in'` → 201, 옛 기록 `left_open_at` 채워짐·`open_user_id NULL`·`clock_out_at NULL`, 새 기록 1개 열림(직원당 `open_user_id` 1개). `/live.overdue` 에 옛 기록 남음. `/summary` open 1. payroll 그 달 `OPEN_RECORDS` red 에 그 날짜.
9. `confirm_long:true` out → 닫힘, recordView `long:true`, payroll `LONG_RECORDS` yellow. 그 기록을 Correct 하면 `long:false`.
10. 놓아 준 기록을 관리자 PATCH(퇴근 시각 넣음) → 닫힘·오늘 열린 기록 그대로(409 없음). 퇴근 없이 출근 시각만 PATCH → `open_user_id` 여전히 NULL.
11. 15시간 된 열린 기록 out → 지금처럼 닫힘(회귀). 60초 안 반복 in → `repeated`(회귀).
12. pending 요청 있는 달 payroll issues 에 `PENDING_CORRECTIONS` red · 승인 뒤 사라짐. 마감된 달 기록 승인 → 응답 `payroll_finalized:true`, 급여 지문 «changed» 표시는 기존대로.
13. 알림: 요청 때 관리자(본인 제외)에게, 결정 때 직원에게 `staff_correction` 1건씩(메일 가드 — 시험 계정 @example.com).
**고장주입(의무 · 서버라 빌드 없음)**: ① 요청 생성의 `user_id = 본인` 조건을 빼면 2번이 실패하는지 ② `/clock` 의 stale 분기를 빼면 8번이 실패(기록이 지금 시각으로 닫힘)하는지 ③ approve 의 admin 가드를 빼면 2번이 실패하는지 — 셋 다 실패 확인 뒤 원복.

화면(build:dev 뒤 실브라우저 · 폰 390 폭 + 태블릿 + 데스크톱):
14. 직원: «Request a fix» → 창 → 보냄 → 줄에 `Fix requested`·`Withdraw` · «My fix requests» 카드. 관리자: 탭 `Records (1)` · Today 띠 · 대기 카드 `Review` → Approve → 직원 화면 줄 `Corrected` + `Was …`.
15. 태블릿: stale 직원 PIN → 두 버튼 · `Clock in for today` → 완료 문구에 no clock-out 날짜 · 다시 PIN → «Working since 오늘» + `Clock out`.
16. 검사 꺼진 매장: Today·Records 에 «No check» 없음, `Tablet PIN` 파랑. 검사 켠 매장: `Store Wi-Fi` 초록 / `Manager PIN` 주황.
17. mount sweep 에 console.error 0 · i18n:verify · design-guard(새 로컬 styled.button/table 0).

### 6. 완료 판정 메모
새 라우트의 권한 경계(직원 본인/관리자/다른 매장) · 외부 발송(메일) · 급여 «확인할 것» 접촉이 있어 공용 기준 `gate` 대상이다 — 구현·자체 검증(위 1–17 숫자)이 끝나면 Fable 검증 1회로 넘긴다.

---

## 구현 결과 (팀원 · 2026-12-14) — Fable 완료 검증용 사실

바뀐 파일(서버): models/AttendanceCorrectionRequest.js(새) · models/AttendanceRecord.js(left_open_at) · models/index.js · scripts/migrate-attendance-correction-requests.js(새 · 레지스트리 deploy) · utils/attendanceCorrection.js(새 — applyCorrection·createManualRecord·isStaleOpen·judgeClockIn 이전·attachPendingRequests) · routes/attendance.js(/clock stale · recordView 칸 · PATCH/POST 공용 함수 · /live pending_corrections · liveSupportIn open_user_id) · routes/attendance-corrections.js(새) · utils/attendanceEmail.js · routes/notification-settings.js(staff_correction) · utils/notificationLinks.js · utils/payrollFacts.js(issues 두 줄만) · locales/*/email.json · scripts/health-check.js(4건)
바뀐 파일(화면): Attendance/HowBadges.tsx(새) · CorrectionRequestModal.tsx(새) · CorrectRecordModal.tsx(검토 모드·근무표 끝 미리 채움) · MyAttendancePage.tsx · TimeClockPage.tsx · AttendancePage.tsx · tabs/TodayTab.tsx · tabs/RecordsTab.tsx · tabs/PayrollTab.tsx · payroll/payrollApi.ts · AttendanceGuide.tsx · attendanceApi.ts · locales 4언어(attendance·payroll · network.ok → «Store Wi-Fi») · e2e/attendance-fix-request.spec.js(새)

설계와 다르게 한 것:
- `liveSupportIn` 외 `/summary` overdue 는 그대로(설계 범위 밖).
- 승인 시 요청 행 `record_id` 를 만들어진 기록 id 로 채움(빠진 날 승인 → 어떤 기록이 생겼는지 추적).
- 빠진 날 겹침 검사: 퇴근 없는 기록(일하는 중·놓아 준 것)은 «출근 시각이 요청 구간 안» 일 때만 겹침(그렇지 않으면 놓아 준 기록 뒤 모든 요청이 막힘).
- 직원 화면 «left_open» 안내는 별도 상자 대신 완료 안내 줄 뒤에 붙임.
- «Check hours» 툴팁은 시간 숫자 없이(«Unusually long — check the clock-out time») — 기록 목록 응답에 매장 기준 시간이 없음.

자체 검증(숫자):
- 마이그 2회 실행 멱등(+칸 · +표 → 두 번째 = exists) · 레지스트리 검사 통과
- health-check 전체 568/568 · 새 4건(security 1 · pos 3) 통과 — 설계 §5 1–12 를 담음(13 알림은 시험 계정 @example.com 가드로 발송 Skip 확인만)
- 고장주입 3/3: ① 요청 생성 user_id 조건 제거 → security 실패 ② /clock stale 분기 제거 → 퇴근 안 찍은 기록 시험 실패 ③ approve admin 가드 → common → security 실패 · 셋 다 원복(cmp 일치)
- typecheck 신규 0 · design-guard 신규 0 · print-guard 8/8 변경 없음 · i18n 4언어 통과
- build:dev 1회(경고 = 다른 파일 기존 것) · verify-all --full 24/25(✗ 1 = 배포 준비 «배포 기록 파일·SW 버전» — 배포 준비 방 몫) · mount sweep 크래시 0
- e2e attendance-fix-request: 직원 폰 390 요청 → 관리자 Records(n)·검토·승인 → 직원 Corrected+Was · 태블릿 17h 기록 → «No clock-out on» · Clock in for today → left_open 1줄 · 검사 꺼진 매장 «No check» 0 · Tablet PIN 보임 — 3회 연속 통과(그 전 1회 실패 = 시험이 PIN 을 사람보다 빠르게 눌러 숫자 놓침, 숫자 사이 200ms 로 고침)
- 확인용 데이터: 데모 38 Han Lua(#428) — 12-12 기록에 대기 요청 #48 · 12-13 놓아 준 기록(퇴근 없음)
- 기록만(이 일 범위 밖): 태블릿 PIN 패드가 아주 빠른 연타에서 숫자를 놓칠 수 있음(press 가 그려지기 전 pin 값 사용 — 기존 동작)

---

## Fable gate 판정 (2026-12-14) — **보류(1건 고친 뒤 다시)** · 마커 안 찍음

### 판정
설계 범위·권한 경계·급여 접촉·마이그는 통과. **승인 경로에 기록을 망가뜨리는 결함 1건**이 있어 통과시키지 않는다(돈에 닿는 기록 — 급여 시간의 원천).

### 막는 결함 — «출근 시각만 고침» 요청을 승인하면 이미 찍힌 퇴근이 지워지고 기록이 다시 열린다
- 흐름(평범한 하루): 직원이 일하는 중에 «출근 시각만» 고쳐 달라고 요청(퇴근 칸 빈 값) → 그날 정상 퇴근 → 관리자가 다음 날 승인.
- Fable 직접 재현(데모 38 · 시험 직원 chk-att-a · 끝나고 지움 · 남은 행 0): 승인 뒤 기록 `clock_out_at = null` · `open_user_id = 직원` · status corrected. 화면이 보내는 본문(`clock_out_at: null`)과 빈 본문(`{}`) **둘 다** 같은 결과(200).
- 결과: 그 직원이 «어제부터 일하는 중» 이 되고, 16시간 뒤엔 «No clock-out» 으로 바뀌며 급여 «확인할 것» 빨강. 실제 퇴근 시각은 `original_clock_out_at` 에만 남는다(첫 고침일 때만).
- 원인: `routes/attendance-corrections.js` approve 가 `outAt = null` 을 «다시 열기» 로 `applyCorrection` 에 그대로 넘김. 요청 당시엔 열려 있던 기록이 승인 때는 닫혀 있을 수 있다는 것을 안 봄. 검토 창도 요청 당시 스냅샷(`record_clock_out_at`)을 «Recorded now» 로 보여 줘 관리자가 알 수 없다. 이 틈은 설계 §2-2 에 적지 않은 것 — 설계 쪽 빈칸이기도 하다.

### 고칠 것 (이것만)
1. **서버 approve**(`attendance-corrections.js`, record 있는 요청): 정해진 `outAt` 이 없고 잠근 기록에 `clock_out_at` 이 있으면 `outAt = rec.clock_out_at`(그 뒤 기존 검증 그대로 — 출근 ≥ 퇴근이면 400). **요청 승인은 닫힌 기록을 다시 열지 않는다** — 다시 여는 것은 관리자 직접 «Correct» 뿐. `applyCorrection` 은 건드리지 않는다(PATCH 동작 무변경).
2. **요청 목록 응답**(`view`): pending 이고 record_id 가 있으면 그 기록의 지금 값 `current_clock_in_at` / `current_clock_out_at` 을 붙인다(record 연결 include).
3. **검토 창**(`CorrectRecordModal` 요청 모드): «Recorded now» 는 스냅샷이 아니라 `current_*`(없으면 스냅샷)로. 요청에 퇴근이 없고 `current_clock_out_at` 이 있으면 Clock out 칸을 그 값으로 미리 채움. Records 대기 카드의 `지금 → 요청` 줄도 `current_*`.
4. **health-check 1건 추가**: 출근 → 출근 시각만 요청 → 퇴근 → 승인(본문 `clock_out_at:null` · 빈 본문 둘 다) → `clock_out_at` 이 퇴근 값 그대로 · `open_user_id NULL` · `clock_in_at` = 요청 값. **고장주입**: 1번 한 줄을 빼면 이 시험이 실패하는지 확인 뒤 원복.
5. 화면이 바뀌므로 build:dev 1회 → e2e attendance-fix-request 3회 · `verify-all --full`.
고친 뒤 다시 gate — 범위는 위 diff 만 본다.

### Fable 이 직접 확인한 것 (통과 부분)
- diff 범위: 설계 파일 목록과 일치 · 🔒 print-guard 8/8 변경 없음(직접 실행) · 인쇄·KDS 파일 무접촉.
- health-check 전체 **568/568**(직접 실행) · 마이그 레지스트리 분류 통과 · check-sensitive-diff = ③ DB 스키마(추가만: 칸 1 · 표 1 · ENUM 변경 0 · 백필 0 · 롤백 = 코드만).
- 권한(코드 대조): 요청 생성 = common + requireOwnStaff + `user_id = 본인` 기록만 · 목록 = 직원은 자기 것만 · approve/reject = admin 배열 + `restaurant_id` 스코프 · cancel = 본인 pending 만 · 승인/철회 겹침 = 행 잠금 + 조건부 갱신. 팀원 고장주입 3/3 은 재실행하지 않음(팀원 숫자).
- 공용 함수 이전: `applyCorrection` / `createManualRecord` 는 옛 PATCH·POST 본문과 줄 단위로 같음 + `left_open_at` 분기 1줄. `/clock` 오래 열린 기록 분기 · `liveSupportIn` 조건 설계대로.
- 급여: `payrollFacts` 는 issues 두 줄만(계산·지문·마감 무변경) · 빨강은 기존 마감 차단 규칙에 그대로 걸림(의도).
- 알림: 카테고리 등록 위치가 `staff_leave` 와 같음 · 메일 본문 값은 `esc` 거침 · 백엔드 4언어 8키씩.
- 화면 문구 키 46개 + 급여 3개 4언어 모두 있음 · 빌드 산출물이 소스보다 새것.
- 설계와 다르게 한 5건(구현 결과 절): 모두 수용.

### 확인 못 함
- 화면 실브라우저(직원 폰·태블릿·관리자)는 Fable 이 직접 열지 않음 — 팀원 e2e 3회·mount sweep 숫자에 기댐.
- 메일 실제 발송(시험 계정 가드로 Skip) · 실기기.

### 기록만(막지 않음)
- «출근 시각만» 요청은 미래 시각도 받는다(PATCH 와 같은 기존 규칙 — 관리자가 승인 때 봄).
- PATCH 의 대기 요청 검사는 잠금 밖(아주 좁은 겹침 — 길 하나 원칙의 화면 보조라 수용).

## 게이트 지적 고침 (팀원 · 2026-12-14) — 다시 볼 diff
1. `routes/attendance-corrections.js` approve: 잠근 기록 뒤 `if (!outAt && rec.clock_out_at) outAt = rec.clock_out_at;` (applyCorrection 무변경)
2. 같은 파일 GET 목록: pending + record_id 줄에 `current_clock_in_at` / `current_clock_out_at`
3. 화면: `CorrectRecordModal` 요청 모드 «Recorded now» = current_*(없으면 요청 당시) · Clock out 칸 = 요청 퇴근 || current 퇴근 · `RecordsTab` 대기 카드 «지금 → 요청» = current_* · `attendanceApi.ts` 타입 2칸
4. health-check 새 1건(pos): 출근 → 출근 시각만 요청 → 퇴근 → 승인(`{clock_out_at:null}` · `{}` 둘 다) → 퇴근 그대로 · open_user_id NULL · 출근 = 요청 값 · 목록 current_clock_out_at = 퇴근 — pos 84/84
   - 고장주입: 1번 줄 빼면 이 건 ✗ → 원복(cmp 일치)
5. typecheck 신규 0 · build:dev 1회(96초) · e2e attendance-fix-request 3회 연속 통과(e2e 가 «카드 통째 0개» 대신 «이 시험 요청 문구 0개» 를 보게 고침 — 데모 38 에 확인용 대기 요청 #48 이 남아 있어서) · verify-all --full 결과는 아래 줄에
- verify-all --full (2차): 24/25 · health-check 전체 통과 · mount sweep 크래시 0 · ✗ 1 = 배포 준비(배포 기록 파일·SW 버전 — 배포 준비 방 몫, 1차와 같음)

## Fable gate 재판정 (2026-12-14) — **통과** · 마커 찍음

### 판정
보류했던 1건(«출근 시각만» 요청 승인이 찍힌 퇴근을 지우고 기록을 다시 엶)이 지적한 범위대로 고쳐졌다. 1차 판정의 통과 부분과 합쳐 통과.

### Fable 이 직접 확인한 것
- 서버 approve: 잠근 기록 뒤 `if (!outAt && rec.clock_out_at) outAt = rec.clock_out_at;` 한 줄 · `applyCorrection` 무변경(관리자 PATCH 동작 그대로) · 그 뒤 기존 검증(요청 출근 ≥ 실제 퇴근이면 400, 트랜잭션 되돌림) 그대로.
- 목록 응답: pending + record_id 줄에만 `current_clock_in_at/out_at` · 기록 조회에 `restaurant_id` 조건 있음(다른 매장 기록 값 안 샘) · 직원 목록 스코프(자기 것만) 무변경.
- 화면(코드 대조): 검토 창 «Recorded now» = current_*(없으면 요청 당시 값) · Clock out 칸 = 요청 퇴근 || 지금 퇴근 · Records 대기 카드 줄 = current_* · 두 «Review» 버튼 모두 같은 pending 목록 줄을 넘김 · 빌드 산출물이 소스보다 새것이고 번들에 `current_clock_out_at` 있음.
- health-check 전체 **569/569**(직접 실행) · pos 84/84.
- **고장주입(직접)**: 위 한 줄을 빼고 백엔드 재시작 → 새 시험 ✗(`out=null open=<직원>` — 1차에 재현한 증상 그대로) · pos 83/84 → 원복(cmp 일치) · 재시작 → pos 84/84.
- print-guard 8/8 변경 없음(직접 실행).

### 확인 못 함 (팀원 숫자에 기댐)
- e2e attendance-fix-request 3회 · verify-all --full 24/25(✗ 1 = 배포 준비 몫) · mount sweep — 재실행하지 않음.
- 화면 실브라우저를 Fable 이 직접 열지 않음 · 메일 실제 발송 · 실기기.

### 기록만(막지 않음)
- approve 본문의 `clock_out_at` 이 날짜로 읽히지 않는 값이고 기록에 퇴근이 있으면, 400 대신 찍힌 퇴근이 그대로 쓰인다(기록은 안 망가짐 — 화면은 이런 값을 보내지 않음).
- 1차 «기록만» 2건(출근 시각만 요청의 미래 시각 · PATCH 대기 요청 검사 잠금 밖) 그대로.
- 운영 반영: 다음 배포 때(마이그 = 칸 1 · 표 1 추가만, 레지스트리 deploy).
