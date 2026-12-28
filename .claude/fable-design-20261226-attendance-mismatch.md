# 설계 — 근무표와 실제 근무가 다를 때 (Fable · 2026-12-26 · 작업방 3670d6ec)

> 사실 자료 `.claude/fable-facts-20261226-attendance-mismatch.md` · 앞선 설계 `docs/STAFF_ATTENDANCE_DESIGN.md` §12~19 · D45 · D46.
> 이 문서만 보고 만든다. 여기 없는 것은 만들지 않는다. 설계와 다른 판단이 필요해지면 멈추고 Fable 에 묻는다.

## Irene 원문
- «fable 검토하고 다 적합하게 진행해» · «완벽히 관리 안 되고 유연하게 움직이는 경우가 있다»
- 유키 건: «개발 이상 없으면 뭘 바꾸지 마» · 12-23 «스케줄하고 다르게 유키가 늦었다고 표시나와»

## 0. 결론 — 상황판 권고안을 이렇게 고쳤다

**근무표 = 계획, 출퇴근 기록 = 실제. 둘이 다르면 근무표를 고쳐 쓰지 않고 «기록» 에 «근무표와 다름» 꼬리표를 붙인다. 크게 다른 출근은 처음부터 지각으로 세지 않는다. 승인 대기 줄은 만들지 않는다.**

| 상황판 권고안 | 판정 | 이유 |
|---|---|---|
| 1) «근무 변경?» → 관리자가 승인 → 그날 근무표가 실제대로 바뀜 | **바꿈** — 승인 없이 자동으로 «근무표와 다름»(지각 아님). 근무표는 안 고침. 관리자는 틀렸을 때만 한 번 눌러 «지각으로» 되돌림 | ① 근무표를 실제대로 고치면 급여의 연장 제안이 사라진다(계획 = 실제) ② 마감한 달이면 «마감 뒤 바뀜» 이 무더기로 뜬다 ③ 30분 미만 근무는 근무표에 못 넣는다 ④ 승인 줄은 매일 쌓인다(유키만 주 4건) — 돈에 닿지 않는 일에 관리자 손이 든다 ⑤ 운영 지각 6건이 7·9·18분과 238·282·343분으로 딱 갈린다 — 4시간 «지각» 은 지각이 아니라 다른 근무다 |
| 2) 직원별 «유연 근무» | **채택** — 지각 판정만 끈다. 급여 계산은 그대로 | Irene 말 그대로. 한 칸으로 끝남 |
| 3) 직원 앱 «오늘 근무 바꿈» | **줄임** — 새 화면 없이 지각 사유에 «근무가 바뀌었어요» 한 개 추가 | 운영 출퇴근 32건 전부 태블릿(자기 폰 0) · 태블릿은 키보드 없음. 시간을 고치고 싶으면 이미 있는 «기록 고치기 요청» |
| (추가) 대타·매장 이동 | **추가** — 같은 브랜드·오너 매장 태블릿에서 배정 없이도 PIN 이 통한다 | 지금은 관리자가 먼저 근무표에 넣어야만 찍힌다 = «완벽히 관리» 를 전제한 구조 |
| (추가) Today 빨간 줄 | **고침** — 오늘 다른 매장 근무로 잡힌 사람·유연 근무자는 «늦음» 줄에서 뺀다 | 12-23 Irene 가 본 화면이 이것 |

**Irene 이 정해야 하는 것: 없음.** (전부 되돌릴 수 있는 선택이라 Fable 이 정했다 — §9)
**끝난 뒤 되돌리기 어려운 변경 검증(gate): 필요 — 1회.** (§10)

## 1. 판정 규칙 — 출근을 찍는 순간 한 번 (D45 그대로)

### 1-1. 순수 함수 `W.clockVerdict` (`utils/workSchedule.js` · DB 접근 없음 · jest)
```
clockVerdict({ at, instants, matchedStarts, graceMin, diffMin, flex, today, dayKind, halfLeave, dayPlace, actualPlace })
→ { segment, scheduled_start_at, scheduled_end_at, late_minutes, plan_diff, planned_place }
```
- `actualPlace` = 실제 찍힌 근무지(집 매장 = null). **`undefined` = «근무지가 근무표를 따라감»(자기 폰)** → 근무지 비교 안 함.
- `dayKind`·`dayPlace`·`halfLeave` = 오늘(`today`)의 `resolveDay` 결과(`kind`·`place`·`leave.half_day`).

순서(위에서부터, 먼저 맞는 것):
1. `m = matchSegment(...)` (기존 규칙 그대로 — 끝 안 지남 · 안 붙은 첫 구간 · 시작 180분 전부터).
2. `m` 없음:
   - 오늘 구간 중 아직 안 붙은 것 `U`(`date === today`)가 있으면 → 시작 시각이 `at` 과 가장 가까운 구간을 «억지로 붙인 구간»(forced)으로 3번에 넘김.
   - 없고 `dayKind` 가 `rest`·`holiday`, 또는 `leave` 이고 반차가 아님 → `plan_diff = dayKind`, 나머지 전부 null. **끝.**
   - 없고 오늘이 근무 날인데 구간이 하나도 없음(시간 미정)이고 `actualPlace !== undefined` 이며 `(actualPlace||null) !== (dayPlace||null)` → `plan_diff='place'`, `planned_place = dayPlace||null`, 나머지 null. **끝.**
   - 그 밖(오늘 구간이 전부 이미 붙음 = 같은 날 두 번째 출근 등) → 전부 null. **끝.**
3. 구간이 있음(`m` 또는 forced) · `plannedPlace = 구간.place_id || null`:
   - a. `actualPlace !== undefined` 이고 `(actualPlace||null) !== plannedPlace` → **`plan_diff='place'`**, `planned_place = plannedPlace`, 예정 시각 **안 박음**(null), `late_minutes=null`.
   - b. `flex` → `plan_diff='flex'`, 예정 시각 박음, `late_minutes=null`.
   - c. forced 이거나 `m.lateMinutes >= diffMin` → **`plan_diff='time'`**, 예정 시각 박음, `late_minutes=null`.
   - d. 그 밖 → `plan_diff=null`, 예정 시각 박음, `late_minutes = m.lateMinutes` (지금과 같음).

왜 a 에서 예정 시각을 안 박나: 박으면 «원래 가기로 한 매장» 의 Today 가 그 사람을 «Done» 으로 본다(안 왔는데). 안 박으면 그 매장은 «Did not clock in» — 사실 그대로.

### 1-2. 값
- `diffMin` = 매장 설정 `roster_diff_minutes`(기본 **120** · 30–600 정수). `late_grace_minutes` 와 같은 자리.
- `flex` = `staff_work_profiles.flex_hours`.
- `plan_diff` 값: `place` · `time` · `rest` · `holiday` · `leave` · `flex` · NULL. 화면에서 «근무표와 다름» 으로 보이는 것은 앞의 5개(`flex` 는 꼬리표 없음 — 지각 안 셈 표시일 뿐).

### 1-3. 기록 고치기와 다시 판정 — `W.reverdict` (순수 · `applyCorrection` 에서만 부름)
출근 시각이 바뀌었고 `scheduled_start_at` 이 있을 때:
- `late_decided='not_late'` → `late_minutes` null 그대로.
- `late_decided='late'` → `late_minutes = lateFrom(inAt, start, grace)`.
- `plan_diff` 가 `place`·`flex`·`rest`·`holiday`·`leave` → 손대지 않음.
- `plan_diff` 가 `time` 또는 null → `inAt < start−180분` 또는 `inAt >= scheduled_end_at` 또는 `lateFrom >= diffMin` 이면 `plan_diff='time'`·`late_minutes=null`, 아니면 `plan_diff=null`·`late_minutes=lateFrom`.
  (예: 4시간 뒤에 찍힌 기록을 «출근 10:10» 으로 고치면 «다름» 이 사라지고 지각 10분.)
- 근무표를 다시 읽지 않는다(D45 그대로). `scheduled_start_at` 이 없으면 아무것도 안 함.

### 1-4. 관리자 판정 — `applyLateDecision` (`utils/attendanceCorrection.js` — «고치기 한 곳» 유지)
- `not_late`: `late_minutes=NULL` · `late_decided='not_late'`. 예정 시각 없으면 409 `NOT_JUDGED`.
- `late`: `late_minutes = lateFrom(clock_in, scheduled_start, grace)` · `late_decided='late'`. 예정 시각 없으면 409 `NOT_JUDGED` · 결과가 0 이면 409 `ON_TIME`(아무것도 안 바꿈).
- `auto`(되돌리기): `late_decided`·`_by`·`_at` 을 비우고 `reverdict` 로 다시(출근 시각이 안 바뀌어도 강제로).
- 원래 지각 분은 따로 저장하지 않는다 — `scheduled_start_at` 이 남아 있어 언제든 다시 셀 수 있다. 그래서 **«지각인가» 의 답은 지금처럼 `late_minutes > 0` 하나**이고, 그것을 읽는 곳(Records 거르기·월 요약·급여 사실·My Attendance)은 한 줄도 안 바뀐다.

## 2. 데이터 (추가만 · ENUM 없음)
마이그 `scripts/migrate-attendance-plan-diff.js` (멱등 · `migrations.registry.json` `deploy` · 칸이 있으면 건너뜀 · 끝나면 exit). 백필 없음 — **옛 기록은 건드리지 않는다.**

| 표 | 칸 | 뜻 |
|---|---|---|
| `attendance_records` | `plan_diff` VARCHAR(20) NULL | §1-2 |
| | `planned_restaurant_id` INT NULL | `plan_diff='place'` 일 때 근무표의 근무지(NULL = 집 매장) |
| | `late_decided` VARCHAR(10) NULL | `not_late`·`late` · NULL = 자동 판정 그대로 |
| | `late_decided_by` INT NULL · `late_decided_at` DATETIME NULL | 누가·언제 |
| `staff_work_profiles` | `flex_hours` TINYINT(1) NOT NULL DEFAULT 0 | 유연 근무(지각 판정 끔) |

설정(`operation_settings.attendance` · `DEFAULT_SETTINGS`·`PUT /settings` 검사에 추가):
- `roster_diff_minutes: 120` (30–600 정수 아니면 400)
- `allow_linked_store_clock: true` (불린 · `SETTING_BOOLS` 에 추가) — **이 매장 태블릿**이 연결 매장 직원 PIN 을 받는가

모델 2곳(`AttendanceRecord`·`StaffWorkProfile`) 칸 추가. `models/index.js` 연관 변경 없음.

## 3. 백엔드 — 손댈 곳 전부

### 3-1. `utils/workSchedule.js`
- `clockVerdict` · `reverdict` 추가 + export. `LATE_REASONS` 에 `'schedule_change'` 추가(맨 끝 `other` 앞).
- `matchSegment`·`liveState`·`resolveDay`·`plannedMinutes` **무변경**.

### 3-2. `routes/attendance-shared.js`
- `loadDayContext`: `byUser` 값에 `flex: !!p?.flex_hours`.
- `loadTodayShifts`: 결과에 `flex`, `day_kind`(= 오늘 day.kind), `half_leave`(= `!!day.leave?.half_day`) 추가.
- `saveWeekly`: 인자 `flex_hours`(undefined 면 기존 값 유지) — 쓰기는 여기 한 곳.
- `shiftFor(restaurantId, userId, store, opts = {})`: `shiftView` 뒤에, 열린 기록이 없으면 `clockVerdict` 를 불러(`actualPlace = opts.actualPlace` — 없으면 undefined)
  `shift.late_now_minutes = verdict.late_minutes ?? null` 로 덮고 `shift.diff_now = verdict.plan_diff` 를 붙인다. → 늦은 정도가 크거나 근무지가 다르면 화면이 지각 사유를 묻지 않는다.
- `findClockTarget(tabletStoreId, pin, today, yesterday, transaction, opts = {})`: `opts.linked === true` 이면 ④ 추가 —
  `listSupportStores(tid)` 의 매장 id 들에 소속된 `STAFF_ROLES`·같은 PIN·활성 직원. 순서 = 이 매장 소속 → 배정된 지원 → 열린 기록 → ④. id 중복 제거·2명 이상이면 기존 `PIN_AMBIGUOUS`(이름 고르기) 그대로.

### 3-3. `utils/attendanceCorrection.js`
- `judgeClockIn(restaurantId, userId, store, at, excludeRecordId, opts = {})`: `matchSegment` 대신 `clockVerdict`(설정 `roster_diff_minutes`·`u.flex`·`opts.actualPlace`). 반환에 `plan_diff`·`planned_restaurant_id` 추가. 근무표 없음이면 지금처럼 전부 null.
- `createManualRecord`: `judgeClockIn(..., { actualPlace: placeId || null })` · 만든 줄에 `plan_diff`·`planned_restaurant_id`.
- `applyCorrection`: 지각 다시 세는 3줄을 `reverdict` 호출로 바꿈(§1-3).
- `applyLateDecision(rec, { decision, byUserId, store, transaction })` 추가(§1-4).

### 3-4. `routes/attendance.js`
- `pickPinTarget`: `findClockTarget(..., undefined, { linked: store.settings.allow_linked_store_clock !== false })`.
- `POST /clock`: `judgeClockIn(homeId, target.id, homeStore, now, null, { actualPlace: method === 'pos_pin' ? placeId : undefined })` · 만드는 줄에 두 칸 · 응답에 `diff: plan_diff ∈ 5개 ? { kind, planned_place: {id,name}|null } : null`. 판정 오류가 나도 출근은 막지 않는다(지금과 같음).
- `POST /pin-lookup`: `shiftFor(homeId, target.id, homeStore, { actualPlace: homeId === restaurantId ? null : restaurantId })`.
- `GET /me/status`: `shiftFor` 그대로(opts 없음 = 근무지 비교 안 함).
- `recordView`: `plan_diff` · `planned_restaurant_id` · `planned_restaurant_name` · `late_decided` · `late_decided_at` ·
  `left_early_minutes`(닫힌 기록 · 예정 끝 − 퇴근 · grace 이하면 0 · 예정 끝 없으면 null — `/live.finished` 의 식을 여기로 옮기고 `/live` 는 이 값을 씀) ·
  `stayed_late_minutes`(퇴근 − 예정 끝 · 30분 미만이면 0 · 없으면 null). 둘 다 저장하지 않는다. `recordViews` 의 이름 조회에 `planned_restaurant_id` 포함.
- `GET /live`: `expected[]` 항목에 `flex`(불린) · `has_place_diff`(오늘 그 사람 기록 중 `plan_diff='place'` 가 있음) 추가. 상태 계산(`liveState`) 무변경.
- `GET /records`: `diff=1` → `plan_diff IN ('place','time','rest','holiday','leave')`.
- `GET /summary`: 사람마다 `diff_count`(같은 5개).

### 3-5. `routes/attendance-corrections.js`
- `POST /records/:id/late-decision` (`...admin`) body `{ decision: 'not_late'|'late'|'auto' }` — 집 매장 기록만(`restaurant_id = rid` 아니면 404 · 지원 받은 매장은 못 누름) · 트랜잭션 + 행 잠금 · 응답 `{ record, payroll_finalized }`(`payrollFinalizedFor` 그대로). 그 밖 값 400.

### 3-6. `routes/attendance-schedule.js`
- `PUT /schedule/weekly/:userId`: body 선택 칸 `flex_hours`(불린 아니면 400) → `saveWeekly`. 응답·`GET /schedule` 의 `staff[]` 에 `flex_hours`.
- `POST /late-notices`: 코드 변경 없음(`LATE_REASONS` 를 읽으므로 새 사유가 자동 통과).

### 3-7. 글
- 지각 알림 메일·푸시의 사유 글(`dev-backend/locales/{en,ko,zh,ms}/email.json` 의 `traffic` 옆 · `latePushText`)에 `schedule_change` 4언어.

### 3-8. 건드리지 않는 것
`utils/payrollFacts.js` · `utils/payrollCalc.js` · `utils/supportStores.js` · `services/todos/kinds.js` · `services/storeTasks/*` · 알림 카테고리 · 🔒 인쇄/KDS 보호 파일(`MainLayout.tsx` 포함) · 매장 접근 판정 4곳.

## 4. 화면 (공용 부품 · 4언어 · 새 styled 버튼/표 없음 · 장식 이모지 없음)

공용 배지 한 개 `DiffBadge`(`LateReasonPicker.tsx` 의 `LateBadge` 옆): `plan_diff` 가 5개 중 하나면 회색/파랑 배지 **«Differs from roster»**, title 에 풀이 —
- place: «Roster: {{planned}} · worked at {{actual}}»(집 매장이면 매장 이름 대신 «home store»)
- time: «Roster {{start}}–{{end}} · clocked in {{time}}»
- rest «Worked on a day off» · holiday «Worked on a store holiday» · leave «Worked on an approved leave day»
- `late_decided='not_late'` 이면 회색 배지 «Marked not late» · `'late'` 는 기존 지각 배지 그대로.

| 화면 | 바뀌는 것 |
|---|---|
| **Today** (`TodayTab.tsx`) | ① «Late or not in yet» 에서 뺌: `e.place` 있음(오늘 다른 매장 근무) · `e.flex` · `e.has_place_diff`. ② 뺀 사람 중 아직 안 찍었고 `has_place_diff` 도 아닌 사람은 새 중립 카드 **«Not counted as late»** 에 — 줄: «At {{store}} · Shift …» 또는 «Flexible hours · Shift …». 빨강·주황 없음. ③ Working / Clocked out 사람 카드에 `DiffBadge` · 지각 배지가 있는 카드에 작은 단추 **«Not late»**. ④ Clocked out 카드에 «Stayed {{time}} past roster end»(회색). |
| **Records** (`RecordsTab.tsx`) | 날짜 칸에 `DiffBadge` · 거르기 체크 **«Differs from roster»**(`diff=1` · «Late only» 옆) · 줄 단추(기존 줄 단추 자리, 한 개만 보임): 지각 > 0 → «Not late» / `plan_diff='time'` 이고 판정 전 → «Count as late» / `late_decided` 있음 → «Undo». 누르면 바로 반영(확인 창 없음 · 되돌릴 수 있으므로). 응답 `payroll_finalized` 면 고치기 창과 같은 안내 문구. 월 요약 Late 칸 둘째 줄에 «Differs {{count}}×»(0 이면 없음). 회색 꼬리표 «Left early»·«Stayed late». CSV 에 `Roster difference`·`Late decision` 두 칸. «Support received»(다른 매장 기록) 줄에는 단추 없음. |
| **Schedule › 주간 시간 창** (`WeeklyHoursModal.tsx`) | 맨 아래 체크 한 줄 **«Flexible hours — don't mark this person late»** + 도움말 한 줄 «Clock-in times are still recorded. Pay is unchanged.» |
| **Settings › Lateness** (`SettingsTab.tsx`) | grace 아래 한 줄 «Not late, just different: clocked in {{N}} minutes or more after the roster start»(숫자 칸 · 30–600). «Time clock» 설정 자리에 토글 **«Staff from linked stores can clock in on this tablet»**(연결 매장이 0 이면 숨김 — `GET /support/stores` 빈 배열). |
| **Time Clock** (`TimeClockPage.tsx` · 키보드 없음) | `shift.diff_now` 가 5개 중 하나면 지각 사유 고르기 대신 중립 한 줄 «Different from today's roster — your manager will see this.» · 출근 단추는 바로 눌림. 사유 단추에 «My shift changed» 한 개 늘어남. 돈·시급 글 없음(D46). |
| **My Attendance** (`MyAttendancePage.tsx`) | 같은 `diff_now` 한 줄 · 내 기록에 `DiffBadge`. 새 단추·새 신청 없음. |
| `attendanceApi.ts` | 타입(`plan_diff` 등) · `LATE_REASONS` 에 `schedule_change`. `lateNowMinutes`·`clockInBlockedByReason` 무변경(서버가 `late_now_minutes` 를 null 로 줌). |
| `AttendanceGuide.tsx` | 한 문단: 근무표와 크게 다르면 지각으로 세지 않고 표시만 한다 · 유연 근무. |

번역: `public/locales/{en,ko,zh,ms}/attendance.json` — 새 키 전부 4언어(`npm run i18n:verify`). 화면에 보이는 시험 이름은 영어.
알림: **새 메일·푸시·To-Do 종류 없음.** 직원이 미리 «I'll be late» 에서 «My shift changed» 를 고르면 기존 `staff_late` 알림이 그 사유로 나간다(이미 있는 길).

## 5. 급여 영향 (코드 변경 0 — 값이 어떻게 달라지는지만)
- 시급제 = 실제 분 × 시급 · 월급제 = 근무 분과 무관 — **그대로.** 근무표를 고쳐 쓰지 않으므로 결근 제안·연장 제안·쉬는 날 근무 표시도 그대로(대타로 쉬는 날에 나온 사람은 지금처럼 «rest_day_work», 안 나온 사람은 지금처럼 결근 **제안** — 관리자가 눌러야 돈에 들어감).
- 지각 횟수(`late_count`)는 `late_minutes > 0` 을 세므로, 새로 찍히는 «다름»·유연 근무 기록은 저절로 안 세진다. 지각은 돈에 닿지 않는다.
- 마감한 달의 기록에 «Not late»/«Count as late» 를 누르면 지각 횟수가 달라져 «마감 뒤 바뀜» 이 뜬다 — 기록 고치기와 같은 동작이고 금액은 안 변한다. 화면이 같은 안내를 띄운다.
- 매장 간 이동 인건비: **지금 결정 그대로**(§13) — 급여는 집 매장이 전부 주고, 다른 매장에서 일한 분은 `support_minutes` 로 보여 준다. 배정 없이 다른 매장 태블릿에서 찍어도 `work_restaurant_id` 가 박히므로 그 숫자가 더 정확해진다. 매장별 배분 화면은 만들지 않는다.
- 유연 근무는 지각 판정만 끈다. 결근·연장 **제안** 은 근무표가 있으면 그대로 나온다(누르지 않으면 돈에 안 들어감).

## 6. Fable 이 꼭 보라고 한 것 — 답
| 질문 | 답 |
|---|---|
| 급여와 충돌 | §5 — 급여 파일 무변경, 근무표 안 고침 |
| 매장 이동 인건비 | 집 매장(기존 결정) · 일한 매장은 기록에 박힘 |
| 승인 안 한 것이 쌓임 | 승인 줄이 없다 — 쌓일 것이 없음. 꼬리표는 기록에 남고 월 요약에 횟수로 보임 |
| 남용 | 크게 늦으면 «숨겨지는» 게 아니라 Today·Records·월 요약에 따로 드러남 · 태블릿이 직원에게 «관리자가 봅니다» 를 보여 줌 · 관리자가 한 번 눌러 지각으로 · «근무가 바뀌었어요» 사유는 지각을 지우지 않음(120분 안이면 지각 그대로, 관리자가 «Not late» 눌러야 빠짐) · 다른 매장 PIN 은 같은 브랜드·오너 매장만, 매장이 끌 수 있음 |
| 관리자 손 최소 | 기본 = 아무것도 안 해도 됨. 누르는 건 예외일 때 한 번 |
| 휴가·다른 근태와 일관성 | 직원이 «바꿔 달라» 는 것(휴가·시각 고치기)은 지금처럼 신청→승인. «다름» 은 신청이 아니라 자동 표시라 승인이 없다. 승인 휴가 날 출근은 표시만 — 휴가 취소는 기존 휴가 화면에서 |

## 7. 유키·87번에 실제로 일어나는 일
- 유키 화~금(근무표 = MIN Cafe 11:00–21:30 · 실제 = 29 태블릿 15시쯤): 배포 뒤부터 **지각 0 · «Differs from roster»(Roster: MIN Cafe · worked at home store)** · 사유를 고르라는 화면이 안 뜸 · Today 에서 11시~출근 전에는 빨간 줄 대신 «Not counted as late · At MIN Cafe». 근무표·운영 데이터는 안 바꾼다(«뭘 바꾸지 마»).
- 이미 찍힌 238·282·343분 3건은 그대로 둔다. 관리자가 원하면 Records 에서 «Not late» 를 누르면 된다(관리자 일 · D48).
- 낮에 카페에서 일한 시간은 카페에서 찍지 않는 한 알 수 없다 — 이 설계가 만들어 내지 않는다. 배포 뒤에는 유키가 카페 태블릿에서 29 PIN 으로 찍을 수 있다(카페에 따로 있는 유키 계정과 PIN 이 같으면 이름 고르기에 집 매장 이름이 같이 보임).
- 87번 12-23(09:31→10:10): 지각 0 그대로 · Records 에 «Left early» 회색 꼬리표. 12-20(쉬는 날 출근)과 같은 경우는 앞으로 «Worked on a day off».

## 8. 시험 사례 (구현 담당이 실제로 돌려 숫자로 · 판정은 Fable)

### 8-1. jest `tests/work-schedule.test.js` 에 추가 — 검산표 (grace 5 · diffMin 120 · 근무표 10:00–18:00 집 매장)
| # | 상황 | late_minutes | plan_diff | 예정 시각 |
|---|---|---|---|---|
| 1 | 집 태블릿 10:04 | 0 | null | 박음 |
| 2 | 10:18 | 18 | null | 박음 |
| 3 | 11:59 | 119 | null | 박음 |
| 4 | 12:00 | null | time | 박음 |
| 5 | 07:00(180분 전) | 0 | null | 박음 |
| 6 | 06:59 | null | time | 박음(forced) |
| 7 | 18:00(끝 시각) | null | time | 박음(forced) |
| 8 | 연결 매장 B 태블릿 10:02 | null | place · planned null | 안 박음 |
| 9 | 근무표 = B 11:00–21:30 · 집 태블릿 15:00 | null | place · planned B | 안 박음 |
| 10 | 9번을 자기 폰(actualPlace undefined) 15:00 | null | time | 박음 |
| 11 | 쉬는 날 / 매장 휴일 / 종일 휴가 | null | rest / holiday / leave | 없음 |
| 12 | 반차 날 | null | null | 없음 |
| 13 | 유연 근무 10:40 | null | flex | 박음 |
| 14 | 유연 근무 · B 태블릿 | null | place | 안 박음 |
| 15 | 구간 10–14(이미 붙음)·17–21 · 14:30 | 0 | null | 17:00 박음 |
| 16 | 구간 전부 붙은 뒤 또 출근 | null | null | 없음 |
| 17 | 시간 미정 근무 날 · 집 태블릿 / B 태블릿 | null | null / place | 없음 |
| 18 | 근무표 없는 매장(프로필 없음) | null | null | 없음 |
reverdict: 4번 기록을 10:10 으로 → 10 · null / 2번을 13:00 으로 → null · time / `not_late` 뒤 시각 고침 → null 유지 / `auto` → 다시 셈.

### 8-2. health-check (데모 38·39 · 이름 붙은 새 시험 직원 — `chk-att-a/b` 재사용 금지 · 끝에 기록 정리 · 설정은 원본 먼저 저장 후 복원)
1. 39 직원이 38 태블릿에서 배정 없이 출근 → 201 · 기록 주인 39 · `work_restaurant_id=38` · `plan_diff='place'` · `late_minutes` null. 38 `/live.support_in` 에 보임.
2. 38 설정 `allow_linked_store_clock=false` → 같은 PIN 400 `INVALID_PIN`.
3. 연결 안 된 매장(브랜드·오너 다름) 직원 PIN → 400.
4. 근무표 시작 +130분 출근 → `time` · 지각 null · `/records?late=1` 에 없음 · `?diff=1` 에 있음 · `/summary.diff_count` 1.
5. +20분 출근(지각 20) → `late-decision not_late` → null · `auto` → 20 · `late` 를 4번 기록에 → 130.
6. `late-decision`: 익명 401 · 직원 403 · 다른 매장 관리자 404 · 지원 받은 매장 관리자 404 · 예정 시각 없는 기록 409 `NOT_JUDGED`.
7. 유연 근무 직원 +40분 → 지각 null · `/live.expected` 그 사람 `flex=true`.
8. 급여 불변: 같은 달 `buildMonth` 를 이 작업 전·후 같은 데이터로 돌려 금액 칸 일치(지각 횟수만 다를 수 있음을 따로 적음).
**고장주입(각 1회 · 실패하는지 확인 후 원복):** ⓐ `clockVerdict` 의 `>= diffMin` 을 지움 → 4 실패 ⓑ ④의 `listSupportStores` 거르기를 «모든 매장» 으로 → 3 실패 ⓒ `allow_linked_store_clock` 검사 제거 → 2 실패 ⓓ `late-decision` 의 `restaurant_id` 조건 제거 → 6 실패 ⓔ 프론트: Today `lateList` 거르기 제거 → e2e 실패(빌드 몰아서 1회).

### 8-3. e2e `e2e/attendance-plan-diff.spec.js` (3폭 · 데모만)
Today: 다른 매장 근무자·유연 근무자가 «Late or not in yet» 에 없음 + «Not counted as late» 에 있음 · Records: 배지·거르기·«Not late»→«Undo» · Time Clock: 큰 차이일 때 사유 고르기 없이 출근 단추 눌림 + 안내 한 줄 · 돈 글자 0 · 주간 시간 창 유연 근무 체크 저장 후 다시 열어 유지.
기존 `attendance-roster`·`attendance-support`·`attendance-weekly-place`·`attendance-fix-request`·`payroll` spec 전부 통과(회귀).

### 8-4. 확인용 데이터 `scripts/seed-attendance-plan-diff-demo.js` (개발만·멱등 · 데모 38·39)
영어 이름 시험 직원 3명: 오늘 근무지 39 로 잡히고 38 에서 출근한 사람 · 유연 근무자 · +130분 출근자. 보고 «확인할 곳» 에 Today·Records 주소 `[as=restaurant store=38]`.

### 8-5. 순서
백엔드(마이그 → 순수 함수+jest → 라우트 → health-check·고장주입 ⓐ~ⓓ) → 프론트 전부 확정(고장주입 ⓔ 포함) → `build:dev` 1회 → `verify-all --full` 1회 → `check-sensitive-diff` → Fable gate.

## 9. Fable 이 정한 기본값 (되돌릴 수 있음 — Irene 질문 아님)
- 승인 줄 없음 · 근무표 고쳐 쓰기 없음(§0).
- «다름» 기준 120분(매장이 바꿈).
- 연결 매장 PIN 받기 = 켜짐(매장이 끔). 같은 PIN 이 둘이면 기존 이름 고르기.
- 근무지가 다르면 시간과 상관없이 지각 아님.
- 급여 «확인할 것» 에 새 항목 안 넣음(운영 급여 설정 0줄 · 돈 파일 무접촉이 더 값짐).

## 10. gate 판단
**필요 — 구현 끝난 뒤 Fable 검증 1회.** 이유: ① 운영 DB 칸 추가가 배포에 실림(공용 기준 «운영 DB 구조») ② 태블릿 PIN 이 통하는 사람 범위가 넓어짐(로그인은 아니지만 «누가 어느 매장에서 기록을 만들 수 있나» 의 경계) ③ 급여가 읽는 기록의 판정이 바뀜(금액 불변을 숫자로 증명해야 함).
gate 가 볼 것: diff 가 §3·§4 범위 안(특히 `payrollFacts`·`payrollCalc`·`supportStores`·보호 파일 무변경) · §8 숫자 · 고장주입 5건 · 마이그 멱등 2회 실행 · 옛 기록(새 칸 전부 NULL)에서 화면·API 가 예전과 같은 값.
게이트 통과 전에는 `fable-gate pass` 를 찍지 않는다.

## 11. 만들지 않을 것
- 승인/반려 대기 줄 · 하루 한 번 모아 보내는 메일·푸시 · To-Do 종류 · 여러 건 한 번에 승인 단추.
- 근무표를 실제대로 자동/한 번에 고쳐 쓰기(«이 날만» 줄 자동 생성 포함).
- 직원 «오늘 근무 바꿈» 신청 화면 · 교대 맞바꾸기 · 대타 요청.
- 하루를 두 매장으로 쪼개기 · 매장별 인건비 배분·정산 화면 · 받는 매장의 승인.
- 자기 폰으로 배정 없는 다른 매장에서 찍기(지금처럼 근무표의 근무지를 따름).
- 옛 기록 백필 · 운영 데이터 수정 · 유키 근무표 변경.
- 급여 계산·지문·«확인할 것» 변경 · 유연 근무자의 결근/연장 제안 끄기.
- 사유 글 입력 칸(태블릿 키보드 없음) · 판정 메모 칸.

## 12. 문서·기록 (구현과 같은 커밋)
- `docs/STAFF_ATTENDANCE_DESIGN.md` §20 요약(이 문서 가리킴) · §13 «지각은 집 매장 근무표» 줄과 §19 «고치지 않음» 줄에 «§20 으로 바뀜» 표시.
- `docs/DECISIONS.md` **D66**: «근무표 = 계획 · 기록 = 실제 — 다르면 기록에 꼬리표, 근무표를 고쳐 쓰지 않는다 · 크게 다르거나 근무지가 다르면 지각 아님 · 승인 줄 없음(관리자는 예외만 한 번) · 지각의 답은 `late_minutes > 0` 하나». D45 는 살아 있음(찍는 순간 박음은 그대로, «관리자 판정» 이 더해짐).
- 메모리 `reference_work_schedule_single_source` 에 한 줄.
