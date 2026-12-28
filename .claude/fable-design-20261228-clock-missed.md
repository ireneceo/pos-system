# Fable 설계 — 안 찍은 출퇴근: 관리자 «출근만 추가» + Time Clock 에서 직원이 직접 요청 (2026-12-28)

## Irene 원문 (그대로)
> Add a record × Clock-out time is required for a manual record. / Staff Yuki / Clock in 28/12/2026, 09:40 AM / Clock out dd/mm/yyyy, --:-- -- / Reason miss / Times are in the store time zone (Asia/Kuala_Lumpur). https://purplehere.com/restaurant/29/attendance?tab=records
> 스탭이 모르고 안눌렀을 때 출근만 넣게 해야 하는데 안돼. 그리고 클락타임 기능에서 하게 해줘야지. 시간수정+이유 승인요청 넣게 해서 스스로 추가하게 해야지. 이걸 관리자에게 자꾸 채팅으로 말하잖아. fable 검토!

## 0. 판단 요지

### 왜 지금 안 되는가 (Fable 이 직접 확인한 것)
- 운영 매장 29 직원 4명은 전부 이메일 없음 · 출퇴근 34건 전부 `pos_pin`(공용 태블릿). 운영 `attendance_correction_requests` **0건**. → 12-14 에 만든 «고치기 요청» 은 로그인한 본인 화면(My Attendance)에만 있어서 **이 매장 직원은 닿을 길이 없다.** 그래서 채팅으로 말한다.
- 관리자 «Add record» 는 `createManualRecord` 가 퇴근 없으면 400, 화면도 같은 검사. 오늘처럼 «출근을 안 찍고 일하는 중» 인 직원은 넣을 수 없다(퇴근 시각이 아직 없으니까).

### 결론 4줄
| # | 무엇 | 결론 |
|---|---|---|
| A | 관리자 «출근만 추가» | `createManualRecord` 가 퇴근 없이도 **열린 기록**(자리 잡음)으로 만든다 — 관리자 길에서만. 직원은 저녁에 태블릿으로 평소처럼 퇴근을 찍는다. |
| B | Time Clock 에서 직원이 직접 | PIN 확인 화면에 **«Forgot to clock?»** 하나. 시각(터치) + 사유(터치 단추) → 관리자 승인 요청. 12-14 의 요청 표·승인 함수·검토 창을 **그대로** 쓴다(새 흐름·새 표 없음). |
| C | 지금 일하는 중인데 출근을 안 찍음 | **지금 시각으로 출근을 찍고**(실제 누른 시각 = 사실) + 그 기록의 출근 시각을 고쳐 달라는 대기 요청을 같이 만든다. 12-14 에 이미 있는 «출근 시각만 고침» 요청과 같은 모양. 승인 전에는 누른 시각이 기록이다. |
| D | 원칙(바뀌지 않음) | 직원이 말한 시각은 **승인 뒤에만** 기록이 된다. 자동 승인 없음. 고치는 함수는 `applyCorrection` / `createManualRecord` 둘뿐. 급여 계산(`payrollFacts`) 무변경. |

Irene 에게 물을 것: **없음**(§8).

### 범위 밖 (하지 않는다)
- 🔒 인쇄·KDS 보호 파일 무접촉. `payrollFacts` 계산·지문·마감 무변경. 근무표(`workSchedule`) 무변경.
- My Attendance(자기 폰) 화면은 그대로 — 거기는 «출근 찍기 → 그 줄 Request a fix» 가 이미 같은 일을 한다. «빠진 날» 요청의 퇴근 필수 규칙도 그대로.
- 태블릿에서 요청 철회 · 자유 글 사유 · 자동 승인 · 새 매장 설정 스위치 — 만들지 않는다.

---

## 1. DB — 멱등 마이그 1개

`dev-backend/scripts/migrate-attendance-correction-source.js` (틀 = `migrate-attendance-plan-diff.js` 그대로: information_schema 로 칸 유무 확인 · 없을 때만 ADD · `process.exit` 필수) · `scripts/migrations.registry.json` 의 `deploy` 목록 `migrate-attendance-plan-diff.js` 다음 줄에 등록.

`attendance_correction_requests` 에 칸 3개(전부 NULL · 백필 없음):

| 칸 | 타입 | 뜻 |
|---|---|---|
| `reason_code` | VARCHAR(20) NULL | 태블릿 사유 단추 값(`forgot`·`device`·`away`·`other`). NULL = 직접 쓴 글(자기 폰) |
| `source` | VARCHAR(10) NULL | `tablet` = Time Clock PIN 으로 보냄. NULL = 본인 로그인 |
| `work_restaurant_id` | INT NULL | 태블릿 매장이 집 매장과 다를 때(지원 근무) 그 매장. «빠진 근무» 승인 때 근무지로 쓴다 |

모델 `models/AttendanceCorrectionRequest.js` 에 같은 3칸. ENUM 변경 없음. `attendance_records` 변경 없음.

---

## 2. 서버

### 2-1. `utils/attendanceCorrection.js` (고치는 한 곳 — 여기에만 규칙을 둔다)

**(a) `findOverlap(userId, inAt, endAt, transaction)`** — 새 함수. 지금 `attendance-corrections.js` 119–126행의 겹침 쿼리를 그대로 옮긴다(조건 글자 그대로: `clock_in_at < endAt` 이고 `clock_out_at > inAt` 또는 (`clock_out_at IS NULL` 이고 `clock_in_at >= inAt`)). 쓰는 곳 3: 빠진 근무 요청 · `createManualRecord` · /clock 의 출근 시각 요청.

**(b) `createManualRecord`** — 인자 `allowOpen = false` 추가.
- 겹침 검사 추가(닫힌 기록·열린 기록 공통): `findOverlap(target.id, inAt, outAt || now)` 가 있으면 `400 OVERLAP` `'This staff member already has a record at that time — correct that record instead'`.
  (지금 관리자 추가엔 겹침 검사가 없다 — 같은 시간 두 줄이면 급여가 두 번 센다. 승인 길도 같은 함수라 같이 막힌다.)
- `outAt` 없음:
  - `allowOpen` 아님 → 지금과 같은 400(`'Clock-out time is required for a manual record'`). **요청 승인 길은 allowOpen 을 주지 않는다.**
  - `allowOpen` 이면: `inAt` 미래 금지(now+60초 넘으면 `400 VALIDATION_ERROR` `'Clock-in cannot be in the future'`) · `now − inAt > flagHoursOf(store)` 시간이면 `400 OPEN_TOO_OLD` `'That clock-in is too long ago to leave open — enter the clock-out time too'` · 그 직원의 열린 기록(`open_user_id = target.id`)이 이미 있으면 `409 ALREADY_CLOCKED_IN` `'This staff member is already clocked in'`.
  - 만드는 값: `open_user_id = target.id` · `clock_out_at = null` · `clock_out_method = null` · `clock_in_method = 'admin'` · `status = 'corrected'`(관리자가 넣은 줄 표시 — `/clock` 퇴근이 `corrected` 를 지키는 코드가 이미 있다 317행) · 나머지는 지금과 같음(판정 `judgeClockIn` · 사유 · `corrected_by`).
  - `SequelizeUniqueConstraintError` → `409 ALREADY_CLOCKED_IN`(동시에 태블릿으로 찍은 경우).
- `outAt` 있음: 지금과 같음(+ 위 겹침 검사).

**(c) `FIX_REASONS`** — `{ forgot: 'Forgot to clock', device: 'Tablet or network problem', away: 'Was working away from the tablet', other: 'Other' }`. 요청의 `reason`(NOT NULL) 에는 이 영어 글을 넣고 `reason_code` 에 코드를 넣는다(메일·`correction_reason` 은 지금 코드 그대로 `reason` 을 씀).

**(d) `createRequestTx(transaction, { homeId, user, store, recordId, inAt, outAt, reason, reasonCode = null, source = null, workPlaceId = null })`** — 지금 `POST /correction-requests` 의 트랜잭션 안쪽(105–137행)을 **그대로** 옮긴 함수. 규칙은 하나도 바꾸지 않고 아래만 더한다.
- 맨 앞: `checkTimes(inAt, outAt)` · 24시간 상한 · `inAt` 미래 금지(now+60초 · `400 VALIDATION_ERROR` `'Clock-in cannot be in the future'`).
- `restaurant_id = homeId`(기록 조회도 `restaurant_id: homeId, user_id: user.id`) — 태블릿 길에서 집 매장이 태블릿 매장과 다를 수 있다.
- 겹침은 `findOverlap` 으로.
- 생성 칸에 `reason_code`·`source`·`work_restaurant_id` 추가.
- 직원 행 `FOR UPDATE` · 대기 1개 검사 · 60일 한도 · 오류 코드는 지금 그대로.

### 2-2. `routes/attendance-shared.js`
- `pickPinTarget` 과 `pinLimiter` 를 `attendance.js` 에서 **글자 그대로 옮겨** export(동작 무변경 · 같은 리미터 인스턴스를 두 라우트 파일이 같이 써서 1분 20회 한도가 합쳐진다). `attendance.js` 는 여기서 가져다 쓴다. `store-tasks.js` 의 자기 리미터는 건드리지 않는다.

### 2-3. `routes/attendance.js`

**(a) `POST /records`(관리자 추가)** — `createManualRecord` 에 `allowOpen: true` 를 준다. 그 밖 무변경. 응답 모양 무변경(`is_open: true` 로 나감).

**(b) `POST /clock` — body 에 `claim: { at, reason_code }` (선택)**
- `method === 'pos_pin'` 일 때만 받는다. `self` 에 오면 `400 VALIDATION_ERROR`.
- **쓰기 전에** 검사(대상 직원·집 매장을 정한 직후, 네트워크 검사 앞). 틀리면 아무것도 안 찍고 400:
  - `reason_code` 가 `FIX_REASONS` 키가 아니면 `400 CLAIM_INVALID`.
  - `at` 파싱 실패 · `at >= now` → `400 CLAIM_INVALID` `'That time must be earlier than now'`.
  - `action='in'`: `now − at > flagHoursOf(homeStore)` 시간 → `400 CLAIM_TOO_OLD` `'Too long ago — use «I missed a whole shift» or talk to your manager'` · `findOverlap(target.id, at, now)` 있음 → `400 OVERLAP` `'You already have a record at that time'`.
  - `action='out'`: 열린 기록이 있고 `at <= open.clock_in_at` → `400 CLAIM_INVALID` `'That time must be after your clock-in'` (열린 기록 없음은 지금처럼 404 `NO_OPEN_SESSION`).
- `action='in'`: 기록을 만드는 **같은 트랜잭션 안**에서, 만든 직후 `createRequestTx`(`recordId = 새 기록` · `inAt = claim.at` · `outAt = null` · `reason = FIX_REASONS[code]` · `reasonCode` · `source='tablet'` · `workPlaceId = placeId`). 요청이 실패하면 출근도 같이 되돌아간다(둘 다 되거나 둘 다 안 됨).
  - 60초 안 다시 누름(`repeated`)이면 claim 은 버린다(지금 응답 그대로).
  - 오래 열린 기록을 놓아 주는 지금 동작(271행)은 그대로 — claim 과 무관.
- `action='out'`: 퇴근을 찍는 같은 트랜잭션 안에서 `open.update` 직후 `createRequestTx`(`recordId = open.id` · `inAt = open.clock_in_at` · `outAt = claim.at` · 나머지 같음). 스냅샷 `record_clock_out_at` 에는 방금 찍힌 now 가 들어간다(`createRequestTx` 가 기록을 다시 읽으므로 자연히 그렇게 됨).
  - `stale` 로 409 `STALE_OPEN` 이 나가는 길·`confirm_long` 길은 지금 그대로(그 화면엔 claim 단추를 안 둔다).
  - 그 기록에 이미 대기 요청이 있으면 `409 ALREADY_REQUESTED` 로 퇴근도 안 찍힌다 — 화면이 그 경우 단추를 숨긴다(§3-2).
- 성공 응답에 `claim: { request_id, requested_at }` 추가. 요청 알림은 응답 뒤 `notifyRequested`(§2-4 에서 export)로 — 실패해도 성공.
- 판정: 출근은 now 로 판정되어 박힌다(지금 코드 그대로). 승인 때 `applyCorrection` → `W.reverdict` 가 고친 시각으로 다시 판정한다(이미 있는 동작 — 예: 15:55 에 찍어 `plan_diff='time'` → 09:40 으로 승인되면 제시간).

**(c) `POST /pin-lookup` — 응답에 칸 2개 추가**(기존 칸 무변경 · 실패해도 본 응답은 나간다 = try/catch)
- `open` 에 `pending_request`(`AC.attachPendingRequests` 를 그 한 줄에).
- `fix`: 
  - `unclosed`: 그 직원의 `clock_out_at IS NULL` 기록 중 «지금 정상으로 일하는 중인 열린 기록» 을 뺀 것(= 오래 열린 기록 + 놓아 준 기록) 가운데 **대기 요청이 없는 것**, 최신 3개 — `[{ id, work_date, clock_in_at, scheduled_end_at }]`.
  - `pending`: 그 직원의 대기 요청 수.
  - `rejected`: 최근 3일 안에 반려된 가장 최근 요청 1개 `{ work_date, note }` 또는 null.

### 2-4. `routes/attendance-corrections.js`

**(a) `POST /correction-requests`(본인 로그인)** — 안쪽을 `AC.createRequestTx` 호출로 바꾼다(동작 같음 + §2-1 d 의 «출근 미래 금지» 만 더해짐).

**(b) 새 길 `POST /correction-requests/pin`** — Time Clock 에서 찍지 않고 요청만 보냄.
- 가드: `...common, pinLimiter` → `isClockSession(req.user, rid)` 아니면 403 · `store.settings.allow_pos_pin_clock` 꺼짐이면 403 `METHOD_DISABLED` · `pin_code` 4자리 아니면 **400** `INVALID_PIN`(401 금지 — 태블릿 로그아웃 사고) · `pickPinTarget(res, rid, store, pin, body.user_id)` · 비활성 403.
- body `{ pin_code, user_id, record_id?, clock_in_at?, clock_out_at?, reason_code }`.
  - `reason_code` 필수(`FIX_REASONS` 키).
  - `homeId = target.restaurant_id` · `homeStore`(다르면 `loadStore`) · `workPlaceId = homeId === rid ? null : rid`.
  - `record_id` 있음: `clock_in_at` 이 없으면 그 기록의 출근 시각을 쓴다(«퇴근 시각만 보냄»). `clock_out_at` 이 없으면 «출근 시각만 고침»(지금 규칙대로 그 기록이 자리 잡고 있을 때만).
  - `record_id` 없음(빠진 근무): 둘 다 필수(지금 규칙).
  - `createRequestTx(..., { homeId, user: target, store: homeStore, source: 'tablet', reasonCode, reason: FIX_REASONS[code], workPlaceId })`.
- 응답 201 `view`. 알림 `notifyRequested(homeId, …)`.
- 남의 기록 번호를 넣으면 `createRequestTx` 가 `user_id = target.id` 로 찾으므로 404.

**(c) 승인** — `record_id` 없는 요청: `createManualRecord` 에 `placeId = q.work_restaurant_id` 를 넘긴다. 단 `isSupportStore(restaurantId, q.work_restaurant_id)` 가 아니면 null(경고 로그 · /clock 과 같은 처리). `allowOpen` 은 주지 않는다.

**(d) `view()`** 에 `reason_code` · `source` · `work_restaurant_id` · `work_restaurant_name`(목록에서 `placeNames` 한 번) 추가. `notifyRequested` export.

### 2-5. 손대지 않는 것
`applyCorrection` · `applyLateDecision` · 승인/반려/철회 규칙 · `PATCH /records/:id` · `/live` · 급여 «확인할 것»(대기 요청 = 빨강이 이미 있어 태블릿 요청도 같이 걸린다).

---

## 3. 화면 (문구 en 기준 · `public/locales/{en,ko,zh,ms}/attendance.json` 4언어 모두 · 시각은 전부 매장 타임존)

### 3-1. 관리자 `CorrectRecordModal.tsx` — «Add a record»
- 추가 모드에서 `correct.outRequired` 검사를 뺀다(퇴근 빈 칸 허용).
- Clock out 칸 아래 한 줄(추가 모드만): `correct.outOptionalHint` = «Still working? Leave clock-out empty — they clock out on the Time Clock as usual.»
- 서버 코드 → 문구: `OPEN_TOO_OLD` «That clock-in is too long ago to leave open. Enter the clock-out time too.» · `ALREADY_CLOCKED_IN` «{{name}} is already clocked in.» · `OVERLAP` «There is already a record at that time. Correct that record instead.» (그 밖은 지금처럼 `r.message`).
- 저장 중 두 번 눌림 방지(`busy`)를 `save` 에도 건다(지금 approve/reject 에만 있음).

### 3-2. Time Clock — «Forgot to clock?»
새 파일 2개(로컬 `styled.button` 금지 — 공용 `Button` 에 크기만 style · 터치 56px 이상 · **키보드·네이티브 time 입력 없음**):
- `TouchTimePicker.tsx` — 큰 시각 표시(매장 화면과 같은 12시간 표기 «9:40 AM») + 시 `−`/`+` · 분 `−`/`+`(5분 단위 · 돌아감). 값은 `'HH:MM'`.
- `ClockFixPanel.tsx` — 아래 단계들. `TimeClockPage` 는 `step === 'fix'` 일 때 이것만 그린다(기존 PIN·confirm·done 코드는 최소로만 닿는다).

**들어가는 곳**: confirm 단계의 큰 단추 아래, «Not me» 위에 `Button variant="secondary" fullWidth` «Forgot to clock?»(`clockFix.open` · `data-testid="clock-fix-open"`). 오래 열린 기록 화면(stale)에도 같은 자리에.

**confirm 단계에 붙는 줄**(`pin-lookup.fix` 로)
- `fix.pending > 0`: «{{count}} fix request(s) waiting for your manager»(`clockFix.pendingLine`).
- `fix.rejected`: «Your fix for {{date}} was not approved: {{note}}»(`clockFix.rejectedLine` · 주황).

**1단계 — 무엇을(큰 단추 목록)** `clockFix.title` «What happened?» — 상태에 맞는 것만 보인다.

| 단추 | 보이는 때 | 하는 일 |
|---|---|---|
| «I started earlier today»(`optIn`) | 출근 안 한 상태(오래 열린 기록 포함) | 지금 출근 + 출근 시각 요청 → `/clock` in + claim |
| «I left earlier and forgot to clock out»(`optOut`) | 정상으로 일하는 중 · 그 기록에 대기 요청 없음 | 지금 퇴근 + 퇴근 시각 요청 → `/clock` out + claim |
| «My clock-in time is wrong»(`optInTime`) | 정상으로 일하는 중 · 대기 요청 없음 | 요청만 → `/correction-requests/pin`(record_id = 열린 기록 · 출근만) |
| «No clock-out on {{date}} — I left at…»(`optPrevOut`) | `fix.unclosed` 한 줄마다 | 요청만 → `/correction-requests/pin`(record_id · 퇴근만) |
| «I missed a whole shift»(`optMissed`) | 언제나 | 요청만 → `/correction-requests/pin`(record 없음 · 출근+퇴근) |

**2단계 — 시각** (`TouchTimePicker`) + 그 아래 풀어 쓴 날짜 한 줄(`clockFix.resolved` «Yesterday, 27 Dec · 9:30 PM» — 직원이 날짜를 헷갈리지 않게)
- `optIn`: «What time did you start?» 기본값 = 오늘 근무 시작(`shift` 의 다음/첫 구간 시작이 지금보다 앞이면) 아니면 지금을 5분 단위로 내림. 날짜 = **지금보다 앞인 가장 가까운 그 시각**(오늘 그 시각이 미래면 어제).
- `optInTime`: 같은 질문 · 같은 날짜 규칙 · 기본값 = 그 기록의 예정 시작(있으면) 아니면 기록의 출근 시각.
- `optOut` · `optPrevOut`: «What time did you leave?» 기본값 = 그 기록의 예정 끝(있고 지금보다 앞이면) 아니면 지금 내림. 날짜 = **그 기록 출근 뒤 처음 오는 그 시각**. 지금보다 뒤면 보내기 단추를 끄고 «That time has not come yet.»
- `optMissed`: «Which day?» 날짜 단추 7개(오늘·어제·그 앞 5일 · 매장 날짜) → «Start» · «End» 두 시각(기본 09:00 / 18:00 — 오늘 근무 구간이 있으면 그 시각). 끝 = 시작 뒤 처음 오는 그 시각(자정 넘김 허용). 지금보다 뒤면 끔.
- 날짜·시각 → ISO 는 기존 `fromLocalInput('YYYY-MM-DDTHH:MM', tz)`. 날짜 계산 순수 함수 2개(`timeBefore(now, hhmm, tz)` · `timeAfter(baseIso, hhmm, tz)`)는 `attendanceApi.ts` 에 — 브라우저 시계의 시간대를 쓰지 않는다. 서버가 다시 검사한다.

**3단계 — 사유**(`LateReasonPicker` 와 같은 모양의 단추 4개 · 하나 필수) «Why?»
`clockFix.reasons.forgot` «Forgot to clock» · `.device` «Tablet or network problem» · `.away` «Was working away from the tablet» · `.other` «Other»

**보내기 단추**(2·3단계는 한 화면에 세로로 — 화면 전환 최소)
- `optIn` «Clock in & send to manager» · `optOut` «Clock out & send to manager» · 그 밖 «Send to manager». 아래 «Back».
- 안내 한 줄: «Your manager approves it before the record changes.»(`clockFix.reviewNote`)

**끝난 뒤**
- `optIn`: done 단계. «{{name}} clocked in at {{now}}. Asked your manager to change the start to {{time}}.» → 이어서 지금처럼 «오늘 할 일» 을 읽는다(출근이므로).
- `optOut`: done. «{{name}} clocked out at {{now}}. Asked your manager to change it to {{time}}.» 그 기록의 `work_date` 가 오늘보다 앞이면 뒤에 « Enter your PIN again to clock in for today.»
- `optInTime` · `optMissed`: done. «Sent to your manager. Your record changes after they approve.»
- `optPrevOut`: **confirm 으로 돌아간다**(오늘 출근을 이어서 찍게). 초록 글 «Sent to your manager.» · 그 줄은 목록에서 빠짐. 오래 열린 기록 화면이었다면 기존 «Clock in for today» 단추가 그대로 있다.

**세부 규칙**
- `optIn` 을 고르면 지각 사유를 묻지 않고(`clockInBlockedByReason` 로 막지 않음) `late_reason_code` 도 보내지 않는다 — 실제 시작 시각이 승인되면 다시 판정되기 때문.
- 오래 열린 기록 화면에서 `optIn` = 지금의 `force 'in'` 길 + claim.
- `NETWORK_MISMATCH` 로 관리자 PIN 단계에 가면 claim 을 `forceRef` 처럼 ref 에 들고 있다가 다시 보낸다. 요청만 보내는 길(`/correction-requests/pin`)은 네트워크 검사가 없다(찍는 것이 아니라 승인 요청).
- 자동 처음으로: fix 단계는 **60초**(지금 confirm 20초) · 단추를 누를 때마다 다시 센다(의존 목록에 fix 상태). 오류는 fix 화면에 남아 다시 고를 수 있게.
- 서버 코드 → 문구: `CLAIM_INVALID`·`VALIDATION_ERROR` «Check the time and try again.» · `CLAIM_TOO_OLD`·`TOO_OLD` «Too long ago — talk to your manager.» · `OVERLAP` «You already have a record at that time.» · `ALREADY_REQUESTED` «You already sent a request for this — your manager will review it.» · `TOO_MANY_PIN_ATTEMPTS` 기존 문구.
- 기존 문구 2개만 고친다(4언어): `clock.openIssue` «no clock-out on {{date}} — tap “Forgot to clock?” next time to send the time» · `clock.staleHelp` «Tap “Forgot to clock?” to send your leaving time, or clock in for today now.»

### 3-3. 관리자 검토(`RecordsTab` 대기 카드 · `CorrectRecordModal` 검토 상자)
- 사유: `reason_code` 가 있으면 `t('clockFix.reasons.<code>')`, 없으면 `reason` 그대로.
- `source === 'tablet'` 이면 작은 글 «Sent from the Time Clock»(`fix.fromClock`). `work_restaurant_name` 이 있으면 «Worked at {{name}}»(`fix.workedAt`).
- 그 밖 무변경(Approve & save / Reject · 시각 바꿔 넣기 · 급여 마감 안내).

### 3-4. 도움말·문서
- `AttendanceGuide.tsx` 에 두 줄: (직원) Time Clock «Forgot to clock?» · (관리자) Add record 에서 퇴근을 비우면 «일하는 중» 으로 들어간다.
- `docs/STAFF_ATTENDANCE_DESIGN.md` 에 이 설계 절 추가 · `docs/DECISIONS.md` «매니저 · 직원» 절에 새 번호 한 줄: «안 찍은 출퇴근은 직원이 Time Clock 에서 시각+사유로 요청 → 관리자 승인 뒤에만 기록이 바뀐다 · 실제 누른 시각은 그대로 남는다 · 관리자는 퇴근 없이 출근만 추가할 수 있다(일하는 중)» (2026-12-28 · Fable 설계 · Irene 원문).
- 메모리 `reference_attendance_fix_single_place.md` 에 한 줄 보탬(구현자).

---

## 4. 오늘 사례로 대조
| 일 | 지금 | 이 설계 뒤 |
|---|---|---|
| Yuki 12-28 출근 안 찍고 일하는 중(15:55) | 관리자 추가 = «Clock-out time is required» | ① 관리자: Add record · 09:40 · 퇴근 비움 → 저장 → 저녁에 Yuki 가 태블릿 퇴근. ② 또는 Yuki 가 태블릿: PIN → Forgot to clock? → I started earlier today → 9:40 AM → Forgot → 지금 출근 + 요청 → 관리자 Approve 한 번 |
| Yuki 12-27 퇴근 안 찍음(다음 날 아침 24시간 지남) | 관리자가 채팅 듣고 퇴근 시각 넣음 | 아침 PIN → «No clock-out on 27 Dec» → Forgot to clock? → I left at… 9:30 PM → 보냄 → 이어서 Clock in for today → 관리자 Approve |
| 저녁 근무(19:00 출근) 뒤 퇴근 안 찍고 다음 날 09:40(16시간 안) | «Working since…» → Clock out 누르면 14시간 기록 | I left earlier… → 9:30 PM → 지금 퇴근 + 요청 → PIN 다시 → 출근 |

---

## 5. 구현 순서 (빌드 1회)
1. 마이그 + 레지스트리 + 모델 → dev 에 실행.
2. `attendanceCorrection.js`(findOverlap · createManualRecord · FIX_REASONS · createRequestTx) → `attendance-shared.js`(옮기기) → `attendance.js`(/records · /clock claim · /pin-lookup) → `attendance-corrections.js`.
3. `pm2 restart dev-backend` → §6 서버 항목을 실호출로(빌드 없이).
4. 프론트: `TouchTimePicker` · `ClockFixPanel` · `TimeClockPage` · `CorrectRecordModal` · `RecordsTab` · `attendanceApi.ts` · 4언어 · 도움말.
5. e2e 추가(§6) → **빌드 1회** → `verify-all --full` 1회.
6. 문서·DECISIONS·작업기록.

**설계와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 묻는다**(특히 /clock 트랜잭션 구조 · `createRequestTx` 규칙을 바꿔야 할 때).

---

## 6. 검증 (데모 매장 38 · 지원 근무는 2↔3 또는 38↔39 · 시험 직원만 · 끝나면 지움 · 운영 쓰기 없음)

**health-check 에 추가**(기존 출퇴근 묶음 옆 · 실호출 → DB 대조)
1. 관리자 출근만 추가: 201 · `open_user_id = 직원` · `clock_out_at NULL` · `status corrected` → 태블릿 PIN 퇴근 200 → `status` 여전히 `corrected` · `clock_out_method pos_pin`.
2. 출근만 추가 거부: 17시간 전 = 400 `OPEN_TOO_OLD` · 이미 출근 중 = 409 · 미래 = 400.
3. 관리자 추가 겹침 = 400 `OVERLAP`(닫힌 기록과 · 열린 기록과). 안 겹치는 추가는 201(지금 동작 유지).
4. 요청 승인 길은 퇴근 없는 «빠진 근무» 를 여전히 거부(400).
5. `/clock` in + claim: 기록 1줄(출근 = now) + 대기 요청 1줄(`record_id` = 그 기록 · `requested_clock_in_at` = claim · `source tablet` · `reason_code`). 승인 → 출근 시각 = claim · `original_clock_in_at` = 누른 시각 · 지각 다시 판정(근무표 10:00 · 15:00 에 찍음 → `plan_diff time` → 09:55 승인 → `late_minutes 0` · `plan_diff NULL`).
6. claim 검사 실패(미래 · 17시간 전 · 겹침 · 모르는 사유)는 **기록 0줄 · 요청 0줄**.
7. `/clock` out + claim: 퇴근 = now · 요청 out = claim → 승인 → 퇴근 = claim. 그 기록에 대기 요청이 이미 있으면 409 이고 **퇴근도 안 찍힘**(열린 채).
8. `/correction-requests/pin`: 퇴근만(놓아 준 기록) 201 → 승인 → 닫힘 · 빠진 근무 201 → 승인 → 새 기록 · 남의 `record_id` 404 · 틀린 PIN **400**(401 아님) · POS 권한 없는 로그인 403 · 태블릿 출퇴근 꺼진 매장 403 · 다른 매장 토큰 403(checkRestaurantAccess).
9. 지원 직원: 다른 매장 태블릿에서 빠진 근무 요청 → `restaurant_id` = 집 매장 · `work_restaurant_id` = 태블릿 매장 → 집 매장 관리자 승인 → 기록 `work_restaurant_id` = 그 매장. 태블릿 매장 관리자는 그 요청을 못 봄(목록·승인 404).
10. `/pin-lookup` 의 `fix.unclosed` · `pending` · `rejected` 값이 DB 와 같다. 기존 칸은 그대로.
11. 본인 로그인 `POST /correction-requests` 기존 사례 전부 그대로 통과(12-14 묶음).
12. 급여 «확인할 것» 에 태블릿 요청이 `PENDING_CORRECTIONS` 로 뜬다(계산 무변경 — 지문 같음).

**고장 주입(각 1회 — 넣으면 그 검사가 실제로 실패하는지)**
- `createManualRecord` 의 `allowOpen` 조건을 지워 승인 길에서도 열린 기록이 생기게 → 4번 실패.
- `/clock` 의 claim 요청 생성을 트랜잭션 밖으로 빼고 실패시키기 → 6·7번(둘 다 되거나 둘 다 안 됨) 실패.
- `/correction-requests/pin` 에서 `user_id = target.id` 조건 제거 → 8번(남의 기록 404) 실패.
- 프론트 주입은 빌드 전에 몰아서 1번만: `optIn` 에서 claim 을 안 보내게 → e2e 실패.

**e2e**(`e2e/attendance-fix-request.spec.js` 에 추가 · 3회 연속 통과 · 태블릿 폭 1024 와 폰 폭 둘 다 화면이 넘치지 않는지)
- 태블릿: PIN → Forgot to clock? → I started earlier today → 시각 − 누르기 → 사유 → 보내기 → done 문구 → 관리자 Records «Fix requests (1)» → Review → Approve → 줄의 출근 시각이 바뀜.
- 오래 열린 기록: I left at… → 보냄 → Clock in for today.
- 관리자: Add record · 퇴근 비움 → 저장 → 줄이 «Working» · 오류 없음.
- 키보드 입력 없이 끝까지 간다(네이티브 time 입력 0개).

**기계 게이트**: `check-print-guard`(변경 0) · `check-migration-registry` · `check-schema-coverage` · `i18n:verify` · `check-design-guard` · `health-check` 전체 · `verify-all --full`.

**Fable 완료 검증 = 필요**(공용 기준 gate): PIN 으로 여는 새 쓰기 길(권한 경계) + 급여에 닿는 기록 생성 규칙 변경. 구현 뒤 사실(바뀐 파일 · 위 숫자 · 고장 주입 결과)만 넘긴다.

---

## 7. 알아 둘 것 (막지 않음)
- 승인 전에는 «누른 시각» 이 급여에 쓰인다. 대기 요청이 있는 달은 급여 마감이 빨강으로 막힌다(이미 있는 규칙) — 관리자가 승인/반려를 미루지 못한다.
- 태블릿 사유는 영어 글로 저장되고 화면은 코드로 4언어 표시. 관리자 알림 메일의 사유 줄은 영어로 나간다(메일 문구 추가 없음).
- 4자리 PIN 을 아는 사람이 남 이름으로 요청을 보낼 수 있다 — 지금도 남 이름으로 출퇴근을 찍을 수 있는 것과 같은 수준이고, 요청은 관리자 승인 없이는 아무것도 못 바꾼다.
- 관리자 추가에 겹침 검사가 새로 생긴다 — 같은 시간에 두 줄을 일부러 넣던 매장이 있으면 막힌다(운영 34건 중 겹치는 줄 없음).
- 태블릿에서 보낸 요청은 태블릿에서 철회할 수 없다(관리자가 반려). 반려 메모는 3일간 PIN 확인 화면에 보인다.

## 8. Irene 에게 물을 것 — 없음
- 승인 방식은 Irene 원문(«승인요청»)대로. 되돌리기 어려운 선택 없음(칸 3개 추가 · 코드만 되돌리면 원상).
- 운영 반영: 다음 배포 때(마이그 1개 포함 — 칸 추가만).
