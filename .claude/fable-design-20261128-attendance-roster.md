# 근무표 ↔ 출퇴근·지각 알림·휴가 연동 — Fable 설계 (2026-11-28)

> 작성: Fable(리더) · 요청: Irene 2026-11-28 · 구현: Opus(작업방 e49ebe5c) · 상태: **설계 완료 — Irene 질문 0건, 권고 기본값으로 바로 구현 가능**
> 앞 설계: `docs/STAFF_ATTENDANCE_DESIGN.md`(10-16, 근무표·지각 판정은 비범위였음) — 이 문서가 그 비범위를 채운다. 구현 뒤 그 문서 §12 로 요지를 옮긴다(새 docs 파일 만들지 않음).
> 규모: 새 표 2개 + 기존 표 칸 4개 + API 8개 + 새 탭 1개·모달 3개 = **대**. 운영 DB 마이그 + 새 메일 카테고리(외부 발송) → 끝난 뒤 **Fable gate 검증 1회**(이 설계 1 + 검증 1 = 2회로 끝).

## Irene 원문 (그대로)
«Attendance 레스토랑 기능에 우리가 근무테이블 만든 게 관리하는 거랑 같이 연결되게 할 수 있어? 우리 근무테이블 관리자가 설정하고 그에 맞게 스탭들 출퇴근관리하는 거, 그리고 늦으면 늦는다고 알리고 이유 넣고, 휴가 신청하고. 그런거. 같이 제대로 동기화되고 알기 쉽게 ui/ux 되었는지 fable 검증/설계/개발보완»

---

## 0. 검증 결과 (지금 상태) 와 판단

| 본 것 | 사실 | 판단 |
|---|---|---|
| 프로필 «Work Schedule» 탭 | 로그인 때 프론트가 만든 고정값(매일 09:00–18:00). 서버 저장 0. 수정 버튼은 없는 역할 문자열에만 보임. 모든 역할(브랜드·공급업체 포함)에게 보임 | **가짜 표시 = 결함.** 직원이 «내 근무시간» 으로 믿는다. 진짜 값으로 바꾸고, 매장 직원이 아니면 탭을 숨긴다 |
| 출퇴근 | 찍기·고치기·네트워크 검사는 완성. 그러나 «몇 시에 나와야 하는지» 가 DB 에 없어 지각·안 나옴을 알 수 없다 | 근무 시간을 저장할 자리를 만든다 |
| 쉬는 요일 | `staff_work_profiles.rest_days` — 휴가 일수 계산·달력이 이미 이것을 쓴다 | **이것을 그대로 «쉬는 날» 의 유일한 원본으로 둔다.** 근무표를 따로 만들어 쉬는 날을 두 군데 적지 않는다(같은 개념 두 목록 금지) |
| 지각 알림·사유 | 없음 | 새로 만든다(§1-3) |
| 휴가 | 신청·승인·잔여·메일 완성 | 근무표에 승인 휴가가 보이게 하고, 휴가 날은 지각 판정에서 뺀다 |

**구조 결정(한 줄):** 근무표 = «주간 기본(요일별 시간)» + «이 날만 바꾸기(날짜 예외)» 두 겹. 하루의 답은 **함수 하나**(`utils/workSchedule.js`)가 정한다 — 순서: **승인 휴가 > 이 날만 바꾸기 > 매장 휴일 > 주간 기본**. 근무표·오늘 현황·지각 판정·휴가 일수·내 일정이 전부 이 함수를 쓴다(«제대로 동기화» 의 뜻).

### Irene 가 정할 것 — **없음(막는 질문 0)**
전부 되돌릴 수 있는 선택이라 Fable 권고 기본값으로 진행한다. 보고 때 아래 표를 «이렇게 정했습니다, 바꾸려면 말씀» 으로만 붙인다.

| # | 기본값(Fable 권고) | 다르게 하면 |
|---|---|---|
| D1 | 지각 봐주는 시간 **5분**(설정에서 0–60분) | 0 = 1분만 늦어도 지각 |
| D2 | 지각 분은 **근무 시작 시각부터** 센다(5분 넘겨 10:12 에 오면 «12분») | — |
| D3 | 늦게 찍을 때 **사유 고르기는 화면에서 필수(한 번 탭)**, 서버는 사유 없어도 출근을 막지 않는다 | 서버가 막으면 기록 자체가 안 남아 더 나쁘다 |
| D4 | «늦어요» 미리 알림 → 매장 관리자에게 **푸시 + 메일**(알림 설정 `staff_late` 로 끌 수 있음). 미리 안 알리고 늦게 찍은 것은 알림 없이 Today 탭·기록에만 | 메일을 빼려면 카테고리 기본만 바꾸면 됨 |
| D5 | 직원은 **자기 일정만** 본다(동료 일정 안 보임 — 지금 달력 규칙과 같음) | 팀 전체 보기는 다음 |
| D6 | 매장 휴일(공휴일 포함)은 **기본 «안 나오는 날»**. 공휴일에 영업하면 그 날만 «이 날만 바꾸기» 로 근무를 넣는다 | 휴가 일수 계산의 지금 규칙(휴일 제외)과 같게 맞춘 것 |
| D7 | 하루 근무는 **최대 2구간**(점심·저녁 나눠 일하기), 자정 넘김(18:00–02:00) 허용 | — |
| D8 | 수정 권한 = Restaurant Admin(+System Admin) — 출퇴근 관리와 같은 범위 | — |

### 비범위(다음)
지난 달 «결근 며칠» 집계(근무표 변경 이력이 있어야 정확 — 지금은 **오늘** 안 나온 사람만) · 안 나온 사람 자동 알림(정기 작업 필요) · 조퇴/초과근무 표시(자료는 이번에 남김: `scheduled_end_at`) · 지각 «인정/불인정» 처리 · 동료 일정 보기 · 교대 맞바꾸기 신청 · 급여.

---

## 1. 기능 정의

### 1-1. 근무표 (관리자가 정한다)
- **주간 기본**: 직원마다 요일별 «쉬는 날 / 근무(시작–끝, 최대 2구간) / 근무인데 시간 미정». 시간 미정인 날은 지각을 판정하지 않는다(지금 쓰는 매장이 근무표를 안 넣어도 아무것도 안 바뀜 = 안전한 기본).
- **이 날만 바꾸기**: 특정 날짜 하루만 다른 시간·쉬는 날·근무로. 메모 한 줄. 지우면 주간 기본으로 돌아감.
- 근무표를 나중에 바꿔도 **지난 출근 기록의 지각 판정은 안 바뀐다** — 출근 찍는 순간의 «그날 시작·끝 시각» 과 «지각 분» 을 기록에 박아 둔다(§2-1).

### 1-2. 출근할 때 일어나는 일
1. 서버가 그 직원의 오늘 근무 구간을 구한다(§3-1 함수).
2. 구간 고르기: 끝 시각이 아직 안 지났고 · 아직 아무 기록도 안 붙은 첫 구간. 단 시작 **3시간보다 더 일찍**이면 붙이지 않는다(쉬는 시간에 잠깐 나갔다 들어온 것을 다음 구간 출근으로 잘못 붙이지 않게).
3. 붙었으면 기록에 `scheduled_start_at`·`scheduled_end_at`·`late_minutes` 저장. `late_minutes` = 시작+봐주는 시간 안이면 0, 넘으면 `floor((찍은 시각 − 시작)/1분)`.
4. 안 붙었거나(근무표 없음·쉬는 날·휴일·승인 휴가(반차 포함)) → 셋 다 NULL = «판정 안 함».
5. 출근은 어떤 경우에도 근무표 때문에 막지 않는다. 근무표·사유 처리에서 오류가 나도 출근 기록은 남는다(try/catch 로 분리, 로그).

### 1-3. «늦어요» (직원)
- **미리 알리기**: My Attendance 의 «I'll be late» → 도착 예정 시각 + 사유(고르기 + 선택 글). 오늘 아직 안 찍은 구간이 있을 때만(시작 2시간 전 ~ 구간 끝). 관리자에게 알림(D4). 다시 보내면 같은 줄을 고친다(구간당 1줄).
- **찍을 때 사유**: 찍는 순간 이미 늦었으면 화면이 사유를 묻는다(공용 태블릿은 큰 버튼 고르기만 — 키보드 없음). 미리 알렸으면 그 사유가 미리 골라져 있다.
- 사유 종류(문자열, ENUM 아님): `traffic` · `transport` · `health` · `family` · `other`.
- «오늘 못 나가요» 는 지각 알림이 아니라 **휴가 신청**(Emergency/Sick)으로 안내한다(모달 아래 링크). 같은 일을 두 경로로 만들지 않는다.

### 1-4. 관리자가 보는 것
- Today: «아직 안 옴/지각 중»(늦는다고 알린 사람은 예정 시각·사유와 함께) · 근무 중(지각 배지) · 오늘 나올 사람 · 휴가.
- Schedule(새 탭): 주 단위 표 한 장 — 직원 × 요일, 칸에 시간/쉬는 날/휴가/휴일.
- Records: 지각 배지·사유, «Late only» 거르기, 월 합계에 지각 횟수·분.

### 1-5. 휴가와 맞물림
- 승인 휴가 날은 근무표 칸이 «Leave · 종류» 로 보이고, 오늘 현황 «안 옴» 에서 빠지고, 그날 출근해도 지각 판정 안 함.
- 휴가 일수 계산에 «이 날만 바꾸기» 반영: 그 날만 쉬는 날 → 일수에서 빠짐 / 휴일·쉬는 요일인데 그 날만 근무 → 일수에 들어감.
- 이미 낸 신청의 `days` 는 근무표를 바꿔도 다시 계산하지 않는다(신청 때 값 그대로 — 승인된 잔여가 뒤에서 움직이면 안 됨).

---

## 2. 데이터 구조

마이그 **`scripts/migrate-attendance-roster.js` 1개**(멱등: 표는 CREATE IF NOT EXISTS, 칸은 information_schema 로 있는지 보고 ADD) · `migrations.registry.json` `deploy` 에 등록. 기존 표 ENUM 변경 0(새 표의 ENUM 만).

### 2-1. `attendance_records` 칸 3개 추가 (전부 NULL 허용, 기본 NULL)
`scheduled_start_at DATETIME` · `scheduled_end_at DATETIME` · `late_minutes INT` (NULL=판정 안 함, 0=제시간, >0=지각 분)

### 2-2. `staff_work_profiles` 칸 1개 추가
`shift_times TEXT NULL` — JSON `{"1":[{"start":"10:00","end":"18:00"}], "2":[{"start":"10:00","end":"15:00"},{"start":"17:00","end":"22:00"}]}` (키 = 요일 0=일…6=토, `rest_days` 와 같은 번호).
- **쉬는 날은 `rest_days` 에만, 시간은 `shift_times` 에만** 적는다. `rest_days` 에 든 요일의 `shift_times` 키는 저장 때 지운다. 둘 다 없는 요일 = «근무, 시간 미정».
- 모델 getter/setter 는 `rest_days` 와 같은 방식(깨진 JSON → `{}`).
- 쓰는 곳은 **헬퍼 하나**(`saveWeekly`) — 기존 `PUT /profiles/:userId`(rest_days) 도 이 헬퍼를 거쳐, 쉬는 날로 바뀐 요일의 시간이 같이 지워지게.

### 2-3. 새 표 `staff_shift_overrides` — 이 날만 바꾸기
id · restaurant_id · user_id · date DATE · is_off TINYINT(1) · segments TEXT NULL(JSON 배열, is_off=0 일 때 필수 1–2구간) · note VARCHAR(200) NULL · created_by · created_at/updated_at. **UNIQUE(user_id, date)** · INDEX(restaurant_id, date).

### 2-4. 새 표 `attendance_late_notices` — 지각 알림·사유
id · restaurant_id · user_id · work_date DATE · shift_start CHAR(5)(그 구간 시작 'HH:MM') · expected_at DATETIME NULL(도착 예정, UTC) · reason_code VARCHAR(20) NULL · reason_text VARCHAR(300) NULL · source ENUM('advance','clock_in','admin') · record_id INT NULL(찍은 기록) · created_by · notified_at DATETIME NULL · created_at/updated_at. **UNIQUE(user_id, work_date, shift_start)** · INDEX(restaurant_id, work_date) · INDEX(record_id).

### 2-5. 설정 — `operation_settings.attendance` 에 키 1개
`late_grace_minutes: 5`(정수 0–60). `utils/attendanceNetwork.js` `DEFAULT_SETTINGS` 에 추가, `PUT /settings` 에 검증 추가(저장 방식은 지금 그대로 — 행 잠금·그 칸만). `settingsGuard` 변경 없음(attendance 키 이미 허용).

### 2-6. 모델
`models/StaffShiftOverride.js` · `models/AttendanceLateNotice.js` 새로, `AttendanceRecord`·`StaffWorkProfile` 칸 추가, `models/index.js` export + association(둘 다 `belongsTo User as 'user'`, LateNotice `belongsTo AttendanceRecord as 'record'`). DATE 칸은 지금처럼 get 으로 'YYYY-MM-DD'.

---

## 3. 백엔드

### 3-1. `utils/workSchedule.js` (새 파일 · 순수 함수 · DB 접근 없음 · jest 대상)
```
normalizeSegments(input) → { segments } | { error }
   'HH:MM' 형식 · 1–2구간 · 끝<=시작이면 다음 날로 봄 · 구간 30분–16시간 · 2구간이면 둘째 시작 >= 첫째 끝, 자정 넘김은 마지막 구간만 · 합 20시간 이하
baseDay({ date, restDays, shiftTimes, override, isHoliday }) → { kind:'work'|'rest'|'holiday', segments:[], source:'override'|'holiday'|'weekly' }
   override 있으면: is_off → rest / 아니면 work(segments)  →  없고 휴일이면 holiday  →  없으면 주간(rest_days 면 rest, 아니면 work + shiftTimes[요일] 또는 [])
resolveDay({ ...baseDay 입력, leave }) → 승인 휴가 있으면 { kind:'leave', leave, base } 아니면 baseDay
segmentInstants(date, seg, tz) → { start_at, end_at }   // utils/dateTimeHelper.localClockToUTC 사용, 끝<=시작이면 date+1
matchSegment({ at, instants:[...], matchedStarts:Set<ms>, graceMin }) → { start_at, end_at, lateMinutes } | null
   후보 = at < end_at 이고 matchedStarts 에 없는 첫 구간 · at < start_at − 180분이면 null
   lateMinutes = at <= start_at + grace ? 0 : floor((at − start_at)/60000)
weekStart(date) → 그 주 월요일 'YYYY-MM-DD'
EARLY_MATCH_MIN = 180
```
`utils/leaveDays.computeLeaveDays` 에 선택 인자 `dayOverrides: { [date]: 'work'|'off' }` 추가 — 'work' 면 휴일·쉬는 요일이어도 셈, 'off' 면 뺌, 없으면 지금 규칙 그대로(인자 안 주면 결과 바이트 동일).

### 3-2. `routes/attendance.js` — 라우트 안 공용 로더 하나
`loadDayContext(restaurantId, userIds, from, to, tz)` → 직원별·날짜별 `resolveDay` 결과(프로필 · overrides · 휴일 · 승인 휴가를 **기간당 쿼리 4번**으로 읽어 메모리에서 조합 — 직원 수만큼 쿼리 돌리지 않는다). 아래 모든 라우트가 이것만 쓴다.
파일이 968줄 → 이번에 넘친다. **근무표·지각 라우트는 `routes/attendance-schedule.js` 로 분리**해 같은 mount 경로에 `router.use` 로 붙인다(가드 배열 `common`/`admin`·헬퍼는 `routes/attendance-shared.js` 로 빼서 둘이 같이 씀 — 가드 사본을 만들지 않는다). 기존 라우트 동작·순서 변화 0.

### 3-3. API (전부 `/api/restaurants/:restaurantId/attendance` 아래, 가드는 기존 `common`/`admin`)

| 메서드·경로 | 가드 | 내용 |
|---|---|---|
| `GET /schedule?week=YYYY-MM-DD` | admin | 그 주(월~일). `{ week_start, dates[7], today, grace, holidays[{date,name,kind}], staff[{ user_id, name, role, rest_days, shift_times, days[7]{ date, kind, source, segments, leave?{type,color,half_day}, override?{id,note} } }] }` 활성 직원만, 이름순 |
| `PUT /schedule/weekly/:userId` | admin | body `{ days: { "0".."6": {off:true} \| {segments:[…]} \| null } }`(7개 전부 보냄, null=근무·시간 미정). `saveWeekly` 로 rest_days+shift_times 한 번에. 쉬는 날 7개는 400(기존 규칙 «최대 6») |
| `PUT /schedule/overrides` | admin | body `{ user_id, date, is_off, segments?, note? }` upsert(UNIQUE). 날짜는 오늘−31일 ~ 오늘+366일 |
| `DELETE /schedule/overrides/:id` | admin | 그 매장 것만(restaurant_id 조건) |
| `GET /me/schedule?from&to` | common+requireOwnStaff | 기본 오늘~+13일, 최대 62일. `{ rest_days, shift_times, days[…] }`(자기 것만) |
| `POST /late-notices` | common+requireOwnStaff | body `{ expected_time:'HH:MM'?, reason_code, reason_text? }`. 오늘 «아직 안 붙은 구간» 중 첫 구간에 upsert(source 'advance'). 없으면 409 `NO_SHIFT`, 이미 그 구간 출근했으면 409 `ALREADY_CLOCKED_IN`. expected_time 은 구간 시작 이후~끝 이전만. 한도: 직원당 시간당 10회 |
| `GET /late-notices?from&to&user_id` | admin | 목록(기록 화면 보조·CSV) |
| `POST /clock` (기존) | — | body 에 `late_reason_code`·`late_reason_text` 받음. 응답 `data.late = { minutes, scheduled_start_at, reason_code } \| null` 추가. §1-2 대로 |
| `POST /pin-lookup` (기존) | — | 응답에 `shift` 추가(아래 모양) |
| `GET /me/status` (기존) | — | 응답에 `shift` · `late_notice` 추가 |
| `GET /live` (기존) | — | 응답에 `expected` 추가, `working[]` 항목에 지각 칸 |
| `GET /records` `/me` `/summary` (기존) | — | recordView 에 `scheduled_start_at · scheduled_end_at · late_minutes · late_reason_code · late_reason_text`(notice 를 record_id IN 한 번으로 붙임). `/records?late=1` 거르기. summary 직원별 `late_count · late_minutes` |
| `PATCH /records/:id` `POST /records` (기존) | — | 출근 시각을 고치면 `scheduled_start_at` 이 있는 기록은 `late_minutes` 다시 계산(박아 둔 시작 시각 기준). 수동 추가는 그 날짜 근무표로 §1-2 판정 |
| `PUT /settings` (기존) | — | `late_grace_minutes` |

`shift` 모양(직원 한 명·오늘): `{ date, kind, segments:[{start,end,start_at,end_at,matched:boolean}], next:{start_at,end_at}|null, late_now_minutes:number|null, can_notify_late:boolean, grace }` — `late_now_minutes` 는 «지금 찍으면» 의 값(matchSegment 와 같은 함수로 계산, 화면이 따로 계산하지 않는다).

`/live.expected`: `[{ user_id, name, segments, state:'upcoming'|'due'|'not_in'|'missed'|'working'|'done', late_by:number|null, notice:{expected_at,reason_code,reason_text}|null }]` — 오늘 `kind='work'` 이고 구간이 있는 직원만. state: 그 구간에 붙은 기록 있음→working/done · 열린 기록 있음→working · 지금<시작→upcoming · 시작~시작+grace→due · 그 뒤 끝 전→not_in · 끝 지남→missed.

### 3-4. 출근 처리 순서(`POST /clock` in)
대상 확인·네트워크 검사(기존 그대로) → `loadDayContext`(오늘 하루·그 직원) + 오늘 그 직원 기록의 `scheduled_start_at` 집합 → `matchSegment` → `AttendanceRecord.create`(칸 3개 포함) → **try { 지각 알림 줄 처리 } catch { 로그만 }**:
- 그 구간의 notice 가 있으면 `record_id` 연결(사유가 body 로 오면 덮어씀).
- 없고 `late_minutes > 0` 이면 새 줄(source 'clock_in', 사유는 body 값 또는 NULL).
- 1분 안 중복 탭(`repeated`)은 지금처럼 그대로 돌려줌(다시 판정 안 함).

### 3-5. 알림
- `routes/notification-settings.js` `NOTIFICATION_CATEGORIES` 에 `{ key:'staff_late', label:'Staff Late Notices', description:'When staff tell you they will be late', section:'Staff', roles:['Restaurant Admin'] }`.
- `POST /late-notices` 새로 만들 때, 또는 도착 예정이 10분 이상 바뀔 때만: `getRestaurantAdminIds`(본인 제외) → ① `pushService.sendPushToUser(id, { category:'staff_late', title, body, url }, { storeScope })` ② `sendNotificationBatch(ids,'staff_late', …)` — `utils/attendanceEmail.js` 에 `lateNoticeEmail`(기존 두 함수와 같은 틀·4언어·`emailLayout`·`goLink`). `utils/notificationLinks.js` 에 `attendance_today: { store: '/restaurant/:rid/attendance?tab=today' }`. 보낸 뒤 `notified_at`.
- 알림 실패는 응답을 막지 않는다(기존 `notifyLeaveRequested` 와 같은 try/catch).
- 데모·시험 매장 메일 막기는 기존 발송 관문이 한다(새 장치 없음).

---

## 4. 화면 (디자인 기준 RA · 공용 DataTable/Button/IconButton/Modal · 장식 이모지 금지 · i18n `attendance.json` 4언어)

### 4-1. RA «Attendance» — 탭 순서: Today · **Schedule** · Records · Leave · Calendar · Settings
**Schedule 탭 (`tabs/ScheduleTab.tsx` 새 파일)**
- 위 줄: `‹` 주 이동 `›` · «24 – 30 Nov 2026» · «This week» 버튼. 그 아래 한 줄 도움말: «Set each person's usual hours once. Click a day to change just that day.»
- 표(DataTable, 넓은 화면): 첫 칸 직원 이름 + 행 액션 IconButton(연필, title «Weekly hours»), 이어서 월~일 7칸(머리글 «Mon 24»; 오늘 칸 보라 테두리 #635BFF; 휴일 칸 머리글 아래 휴일 이름).
  - 칸 내용: `10:00–18:00`(2구간이면 두 줄) / `Rest`(회색) / `Leave · Annual`(휴가 색 점) / `Holiday`(연한 빨강 바탕, 기존 달력과 같은 #FEF2F2) / `Set hours`(근무인데 시간 미정 — 호박색 점선 테두리, 누르면 주간 모달).
  - «이 날만 바꾼» 칸은 왼쪽 위 작은 `●` + title 에 메모.
- 폰(<768px): 표 대신 직원 카드 — 이름 줄 + 요일 7줄(왼쪽 «Mon 24», 오른쪽 내용). 가로 스크롤 만들지 않는다.
- 직원 0명: 기존 `DataTableEmpty` + «Add staff». 아무도 시간이 없으면 표 위 InfoBox «No work hours set yet — lateness is not tracked until you set them.»
- **WeeklyHoursModal**(연필): 제목 «{name} · Weekly hours». 요일 7줄: [Work/Rest 전환] [시작][끝] «+ Split shift»(둘째 구간 줄, ✕로 제거). 맨 위 «Copy Monday to all working days» 버튼. 아래 Muted: «Rest days are not counted as leave.» Save → `PUT /schedule/weekly/:userId`.
- **DayShiftModal**(칸 클릭): 제목 «{name} · Tue 2 Dec». ○ Working [시작][끝](+Split) ○ Rest day · Note 한 줄 · Save → `PUT /schedule/overrides`. 이미 바꾼 날이면 «Back to weekly hours»(secondary) → DELETE. 맨 아래 링크 «Change every Tuesday instead» → WeeklyHoursModal. 승인 휴가 칸이면 위에 InfoBox «On approved leave this day — the leave is shown first.»
- 시간 입력은 `<input type="time">`(attendanceStyles `TextInput`), 5분 단위.

**Today 탭** — 위에서부터: (기존) 휴가 대기 배너 → **«Late or not in yet»**(state not_in·missed; 카드에 «Shift 10:00 · 25 min late», 알림 있으면 «Arriving ~10:30 · Traffic», missed 는 «Did not clock in»; 0명이면 카드 자체를 안 그림) → (기존) Not clocked out → (기존) Working now — 카드에 근무 시간 `10:00–18:00` 과 지각이면 `Badge tone="amber"` «Late 12 min · Traffic» → **«Coming later today»**(upcoming·due; 알림 있으면 같이) → (기존) On leave today. 근무표가 하나도 없으면 «Late or not in yet» 자리에 한 줄 + «Set work schedule» 버튼(Schedule 탭으로).

**Records 탭** — 날짜 옆 «Late 12m» 배지(title=사유), 필터에 «Late only» 체크, 월 합계 줄에 «Late {{count}} · {{minutes}}», CSV 에 scheduled_start·late_minutes·reason 열.

**Settings 탭** — «Lateness» 카드 1개(봐주는 분 숫자 칸 + 설명 한 줄). `StaffWorkSection` 의 쉬는 요일 체크박스는 **읽기 표시(«Mon, Tue») + «Edit in Schedule» 링크**로 바꾼다 — 같은 것을 두 화면에서 고치지 않게. 휴가 일수 칸은 그대로.

**AttendanceGuide** — «근무표 넣기» 단계 1개 추가(지금 단계들과 같은 틀, 버튼은 Schedule 탭 열기).

### 4-2. 직원 «My Attendance»
- 시계 카드, 날짜 아래 한 줄: «Today's shift 10:00 – 18:00» / «Rest day» / «On leave (Annual)» / «Store holiday» / (근무표 없으면 줄 없음).
- 출근 전 + `shift.can_notify_late`: 출근 버튼 아래 secondary 버튼 **«I'll be late»** → **LateNoticeModal**: 도착 예정(시간 칸, 기본 = 시작+15분, 빠른 고르기 +10 / +15 / +30 / +60 min) · 사유 고르기 5개(버튼 묶음) · 글 칸(선택) · Send. 아래 링크 «Can't come in today? Request leave» → 휴가 신청 모달. 보낸 뒤 InfoBox «Late notice sent · arriving ~10:30 · Traffic» + «Edit».
- 출근 전 + `shift.late_now_minutes > 0`: 출근 버튼 위에 «You are {{minutes}} min late — choose a reason» + 사유 5개. 하나 고르기 전에는 출근 버튼 비활성(알림을 이미 보냈으면 그 사유가 골라진 채 활성).
- 새 카드 **«My schedule»**(휴가 카드 위): 오늘부터 14일 목록 — «Mon 30 Nov · 10:00–18:00» / Rest / Leave / Holiday, 오늘 줄 강조.
- «This month» 표에 Late 배지.

### 4-3. Time Clock (공용 태블릿 · 키보드 없음)
PIN 확인 화면에 «Shift 10:00–18:00». 지각이면 «12 min late» + 사유 5개 큰 터치 버튼(높이 56px 이상) — 고르면 «Clock in» 활성. 알림이 있으면 미리 골라짐. 글 입력 없음.

### 4-4. 프로필 «Work Schedule» 탭 (`pages/Profile/ProfilePage.tsx`)
- 탭은 **role 이 Staff 또는 Restaurant Admin 이고 restaurant_id 가 있을 때만** 보인다(다른 역할에겐 숨김, 주소에 `?tab=schedule` 로 와도 profile 탭으로).
- 내용: `GET /me/schedule` 의 주간 기본을 읽기 전용 7칸으로(`pages/Attendance/WeeklyPatternView.tsx` 새 작은 컴포넌트 — My Attendance 에서도 재사용 가능) + «Managed by your store manager.» + 버튼 «Open My Attendance». 불러오기 실패(모듈 꺼짐 등) = Muted «Work schedule is not set up for this store.»
- 지울 것: «Edit Schedule» 버튼 · 수정 모달 · `ℹ️` 안내 상자 · `handleEditSchedule/handleSaveSchedule/handleScheduleChange`·관련 state. `StaffContext` 의 가짜 `schedule` 값·타입과 안 쓰는 `components/Staff/StaffProfileModal.tsx`(가져다 쓰는 곳 0)는 **건드리지 않는다**(화면에 안 나오면 끝 — 범위 최소).

### 4-5. 사이드바
**변경 없음.** 새 화면은 전부 기존 메뉴 안의 탭·카드다 → 🔒 `MainLayout.tsx` 무접촉.

---

## 5. 손댈 파일 (이 밖은 손대지 않는다 — 🔒 인쇄 보호 8개·KDS 무접촉)

**백엔드 새 파일** `utils/workSchedule.js` · `routes/attendance-schedule.js` · `routes/attendance-shared.js` · `models/StaffShiftOverride.js` · `models/AttendanceLateNotice.js` · `scripts/migrate-attendance-roster.js` · `tests/work-schedule.test.js` · `scripts/seed-attendance-roster-demo.js`(개발만·멱등, §7)
**백엔드 수정** `routes/attendance.js`(clock·pin-lookup·me/status·live·records·summary·PATCH/POST records·settings·profiles PUT·leave 신청의 dayOverrides) · `models/AttendanceRecord.js` · `models/StaffWorkProfile.js` · `models/index.js` · `utils/leaveDays.js` · `utils/attendanceNetwork.js`(DEFAULT_SETTINGS) · `utils/attendanceEmail.js` · `utils/notificationLinks.js` · `routes/notification-settings.js` · `scripts/migrations.registry.json` · `scripts/health-check.js`(attendance 묶음) · 메일 문구 locales 4언어(기존 attendanceEmail 이 쓰는 방식 그대로)
**프론트 새 파일** `pages/Attendance/tabs/ScheduleTab.tsx` · `WeeklyHoursModal.tsx` · `DayShiftModal.tsx` · `LateNoticeModal.tsx` · `LateReasonPicker.tsx`(My Attendance·Time Clock·모달 공용) · `WeeklyPatternView.tsx`
**프론트 수정** `AttendancePage.tsx` · `AttendanceGuide.tsx` · `attendanceApi.ts`(타입·`formatSegments`) · `tabs/TodayTab.tsx` · `tabs/RecordsTab.tsx` · `tabs/SettingsTab.tsx` · `tabs/StaffWorkSection.tsx` · `MyAttendancePage.tsx` · `TimeClockPage.tsx` · `pages/Profile/ProfilePage.tsx` · `public/locales/{en,ko,zh,ms}/attendance.json` · SW 버전(맨 마지막)
**문서** `docs/STAFF_ATTENDANCE_DESIGN.md` §12 추가 · `.claude/session-state.md` · `DEVELOPMENT_PLAN.md`

구현 순서: ①마이그·모델 ②`workSchedule.js`+jest ③라우트 분리(동작 변화 0 확인: health-check attendance 묶음 그대로 통과) ④새 API·기존 응답 확장 ⑤health-check 추가·고장주입(백엔드) ⑥프론트 전부 ⑦빌드 1회 → `verify-all --full` 1회 ⑧시험 데이터 ⑨Fable gate.
**설계와 다른 판단이 필요해지면 그 자리에서 멈추고 Fable 에게 묻는다.**

---

## 6. 검증 시나리오 (Opus 실행 → 숫자를 Fable gate 에 넘김)

**jest `tests/work-schedule.test.js`** (시각을 인자로 넣어 결정적으로)
1. normalizeSegments: 정상 1·2구간 / 형식 오류 / 겹침 / 16시간 초과 / 자정 넘김(18:00–02:00 통과, 첫 구간이 자정 넘김 + 둘째 구간 = 오류)
2. baseDay 우선순위 4가지(override work 가 휴일을 이김 · override off 가 주간 근무를 이김 · 휴일이 주간을 이김 · rest_days) + resolveDay 휴가 우선
3. matchSegment: 제시간(시작 전·grace 안=0) · grace+1분=지각 분은 시작부터 · 시작 181분 전=null · 구간 끝 뒤=null · 이미 붙은 구간 건너뜀(쉬는 시간 재출근이 저녁 구간에 안 붙음) · 2구간 둘째 지각 · 자정 넘김 구간 01:00 출근
4. computeLeaveDays: dayOverrides 없으면 기존 결과와 같음 · 'off' 빠짐 · 휴일+'work' 들어감
5. segmentInstants: Asia/Kuala_Lumpur 10:00 → 02:00Z, 자정 넘김 끝 = 다음 날

**health-check `attendance` 묶음 추가** (데모 매장 38 시험 직원만 · 시작 전에 그 직원의 rest_days·shift_times·설정 원본을 떠 두고 끝에 되돌림 · 만든 override/notice/record 삭제)
6. `PUT /schedule/weekly` → `GET /schedule` 에 그대로 / rest 로 바꾼 요일의 shift_times 키가 사라짐 / 기존 `PUT /profiles`(rest_days) 로 바꿔도 같은 결과
7. 권한: Staff 토큰으로 `GET /schedule`·`PUT /schedule/weekly`·`PUT /schedule/overrides` = 403 / 다른 매장 id = 403 / 익명 401 / 다른 매장 직원 user_id 로 override = 404
8. override upsert 두 번 = 1줄 · DELETE 뒤 칸이 weekly 로 돌아옴 · 다른 매장 override id DELETE = 404
9. 지각 실호출: 오늘 근무를 «지금−30분 시작»(자정 직후면 00:00 시작, 기대값 = `diff > grace ? diff : 0` 로 계산)으로 넣고 출근 → `late_minutes` 기대값 ±1, `scheduled_start_at` 일치 / 사유 보내면 notice 1줄·record_id 연결
10. 제시간: «지금+60분 시작» → 0 · 근무표 없는 직원 → NULL · 승인 휴가 날 → NULL
11. 근무표를 출근 뒤에 바꿔도 그 기록의 `late_minutes`·`scheduled_start_at` 불변
12. `POST /late-notices`: 정상 201 → `/live.expected` 그 직원 notice 보임 · 같은 구간 다시 = 1줄(upsert) · 근무 없는 날 409 NO_SHIFT · 남의 것 못 만듦(본인 토큰만)
13. `/live.expected` state: not_in(시작 지남·미출근) → 출근 뒤 working
14. 휴가 신청: 기간 안에 override off 1일 → days 1 줄어듦
15. `PATCH /records/:id` 로 출근 시각을 시작 이전으로 고침 → `late_minutes` 0
16. 기존 attendance 검사 전부 그대로 통과(라우트 분리 회귀 0)

**고장주입(각 1회, 실패하는 것 확인 뒤 원복 — 백엔드라 빌드 불필요)**
- F1 `matchSegment` 의 grace 비교를 항상 0 반환으로 → 9번 실패해야
- F2 `PUT /schedule/weekly` 에서 admin 가드 제거 → 7번 실패해야
- F3 `saveWeekly` 가 rest 요일 시간 지우기를 안 함 → 6번 실패해야
- (프론트 1건, 빌드 전에 몰아서) 지각인데 사유 안 골라도 버튼 활성 → 아래 화면 검사 19번이 잡는지

**실브라우저(Playwright, 빌드 뒤 1회)** — 데모 38
17. RA(Mei): Schedule 탭 열림·콘솔 오류 0 → Aina 주간 시간 저장 → 칸 표시 → 한 칸 «이 날만» 저장 → `●` 표시 → 되돌리기
18. Staff(Aina): My Attendance 에 오늘 근무·My schedule 14줄 → «I'll be late» 보내기 → RA Today 탭 «Late or not in yet»/«Coming later» 에 사유 보임
19. Staff: 지각 상태에서 사유 고르기 전 출근 버튼 비활성 → 고르면 활성 → 출근 → RA Working now 에 «Late» 배지
20. Time Clock: PIN 7101 → 근무 시간·지각 사유 버튼 → 출근
21. 프로필 탭: Staff = 진짜 주간 표·수정 버튼 없음 / `demo-brand` 계정 = Work Schedule 탭 없음
22. 폰 폭(390px) Schedule 탭: 가로 넘침 0(카드 보기)
23. 4언어 키 누락 0(`npm run i18n:verify`) · `check-design-guard` · `check-print-guard`(변경 0) · `check-sensitive-diff`

**요구 대조(보고에 ✅/❌)**: 관리자가 근무표 설정 / 근무표에 맞춘 출퇴근(지각·안 옴) / 늦는다고 알리기 / 사유 넣기 / 휴가 신청과 맞물림 / 가짜 근무표 제거 / 한 함수로 동기화 / 알기 쉬운 화면(폰·태블릿 포함).

---

## 7. 시험 데이터 (데모 매장 38 · 지우지 않음 · 화면에 보이는 글은 영어)
`scripts/seed-attendance-roster-demo.js`: Aina 월~토 10:00–18:00·일 Rest / Bala 화~일 10:00–15:00 + 17:00–22:00·월 Rest / Mei 시간 미정 · 이번 주 Aina 하루 «이 날만» 12:00–20:00(note «Test: late shift swap») · 오늘 Aina 지각 알림 1건(traffic).
보고 «확인할 곳»:
- `https://dev.purplehere.com/restaurant/38/attendance?tab=schedule` — 주간 근무표·칸 눌러 바꾸기 `[as=restaurant store=38]`
- `https://dev.purplehere.com/restaurant/38/attendance?tab=today` — 지각/안 온 사람·알린 사유 `[as=restaurant store=38]`
- `https://dev.purplehere.com/restaurant/38/my-attendance` — 직원 화면(시험 직원 Aina 로 로그인: 시험 역할 표에 Staff 키가 없어 꼬리표 없이 링크만, 로그인 방법 한 줄)
- `https://dev.purplehere.com/restaurant/38/time-clock` — PIN 7101 `[as=restaurant store=38]`

## 8. 배포 안전성
- 마이그는 칸·표 **추가만**(기존 값 변경 0, NULL 기본) → 옛 코드와 같이 있어도 안전, 되돌릴 때 코드만 되돌리면 됨(칸은 남겨도 무해).
- 근무표를 안 넣은 매장은 판정 NULL·새 카드 숨김 → 지금과 같은 화면(운영 매장 영향 0 이 기본).
- 새 메일 카테고리는 직원이 «늦어요» 를 직접 누를 때만 발송.
- 운영 반영: 다음 배포 때(이 방은 배포를 묻지 않는다). gate 대상: 운영 DB 마이그 + 새 메일 → Fable 검증 통과 전 fable-gate 마커 찍지 않음.
