# Fable 설계 — IOI몰(운영 매장 29) 근무표 입력 + 안 맞는 곳 수정 (2026-12-19)

사실 파일: `.claude/fable-facts-20261219-ioi-roster-load.md` · 읽은 코드: `utils/workSchedule.js` · `utils/rosterRules.js` · `routes/attendance-schedule.js` · `routes/attendance-shared.js` · `routes/attendance.js`(settings·liveSupportIn) · `utils/payrollFacts.js` · `utils/supportStores.js` · `docs/STAFF_ATTENDANCE_DESIGN.md` §12–§15.
Irene 에게 물을 것: **0건**.

## 0. 결정 요약

1. **주간 기본 = 1월부터의 정규 근무표.** 12월은 «이 날만»(staff_shift_overrides) 줄로 **12-01 ~ 12-31 전부** 덮는다. 1월 1일부터는 덮는 줄이 없어 저절로 정규로 넘어간다. 지금 운영 코드가 그대로 읽는 모양이고 코드 배포를 기다리지 않는다.
2. **지난 12월 날짜도 넣는다(12-01부터).** 이유: 주간 기본에는 시작일이 없어, 넣는 순간 지난 날짜에도 적용된다. 지난 날을 비워 두면 그 날들이 «정규»(10시간 계획)로 읽혀 Shakil 의 실제 근무(약 09:30–21:50)가 날마다 초과근무 80분으로 잘못 잡힌다. 12월 계획(11시간)을 넣으면 초과 20분(<30분)이라 안 잡힌다. (분 수는 사실 파일의 «대략 09:30–21:50» 으로 계산한 값 — 기록별 실측 아님) 12월 판은 원본 «December 2026» 그대로라 지어낸 값도 아니다.
   - 남는 부작용: 기록 없는 지난 계획일이 급여 화면에 «결근»(노랑 · 제안만)으로 보인다 — Nayem 12-01~12-18 월~토 16일, Shakil 12-01~12-10 9일, Yuki 는 기록이 있는 12-13~12-18 을 뺀 지난 근무일. 매장 29 는 급여 미설정이라 금액 제안은 0. **수정 A** 가 배포되면 사라진다(§3).
3. **Yuki 화~금(with MIN Cafe)** = «이 날만» 줄에 근무지 매장 10 · 11:00–21:30, **2026-12-01 ~ 2027-12-17**(화~금만). 주간 기본 화~금에도 같은 시간(11:00–21:30 · 근무 이름 없음)을 둔다. 주간 기본에 근무지 칸이 없는 것이 «안 맞는 곳» → **수정 B**.
4. **Aiden** = 매장 29 직원 계정을 만들지 않는다(로그인·PIN 을 우리가 지어내는 일). 12월 Cover 는 매장 메모 한 줄. users 65(Brand Manager)는 건드리지 않는다.
5. **Sam(80) · 공용 kdine(83)** = 건드리지 않는다. 근무표에 «시간 미정» 줄로 남고 인쇄에서는 한 줄로 모인다.
6. **Shakill / Shakil** = 계정(81 «Shakil»)을 그대로 쓰고 메모에도 화면과 같은 «Shakil». 이름·아이디는 바꾸지 않는다(아이디는 로그인 값).
7. **코드 수정 2건**(개발서버 · 다음 배포 때 운영): A 결근 세는 시작 경계 · B 주간 기본 근무지. 끝난 뒤 Fable 게이트 1회(둘을 묶어서).

## 1. 운영 매장 29 에 쓸 값

### 1-1. 매장 규칙 (`restaurants.operation_settings.attendance` 의 세 키만)
```json
"shift_presets": [
  {"id":"open",   "label":"Open",     "start":"09:30","end":"20:30","duty":"1st clean + tidy ingredients"},
  {"id":"close",  "label":"Close",    "start":"10:30","end":"21:30","duty":"20-min meal may be taken later, after 20:30"},
  {"id":"fullday","label":"Full day", "start":"09:30","end":"21:30","duty":""}
],
"meal_breaks": [
  {"from":"14:00","to":"17:00","minutes":40},
  {"from":"20:00","to":"22:00","minutes":20}
]
```
`roster_notes` (그대로 · 줄바꿈 `\n`):
```
DECEMBER 2026 (until 31 Dec) - store hours 09:30-21:30
- Nayem: Mon-Sat 09:30-21:30 (Sun off)
- Shakil: Tue-Sun 09:30-21:30 (Mon off)
- Yuki: Sun & Mon 09:30-20:30 - before leaving: 1st clean + tidy ingredients
- Aiden: Sun & Mon 20:30-21:30 cover (no meal break)

FROM 1 JANUARY 2027
- Open 09:30-20:30 - before leaving: 1st clean + tidy ingredients
- Close 10:30-21:30 - the 20-min meal may be taken later, after 20:30
- Mon: Yuki Open, Nayem Close
- Tue-Thu: Shakil Open, Nayem Close
- Fri-Sat: Nayem Open, Shakil Close
- Sun: Yuki Open, Shakil Close
- Yuki: Tue-Fri at with MIN Cafe 11:00-21:30 (Sat off)
```
- Cover 근무 이름은 만들지 않는다(쓸 사람 줄이 없다).
- 쓰는 법은 `PUT /settings` 와 같게: 행 잠금으로 원문 읽기 → `os.attendance = { ...readSettings(os), shift_presets, meal_breaks, roster_notes }` → 통째 저장. 값은 운영 코드의 `RR.cleanPresets/cleanBreaks/cleanNotes` 를 통과한 결과를 쓴다(통과 못 하면 중단).

### 1-2. 주간 기본 (`staff_work_profiles` 새 줄 3개 · joined_at NULL)
구간: Open=`{"start":"09:30","end":"20:30","shift":"open"}` · Close=`{"start":"10:30","end":"21:30","shift":"close"}` · Cafe=`{"start":"11:00","end":"21:30"}`

| 사람 (user id) | rest_days | 일(0) | 월(1) | 화(2) | 수(3) | 목(4) | 금(5) | 토(6) |
|---|---|---|---|---|---|---|---|---|
| Nayem (87) | [0] | 쉼 | Close | Close | Close | Close | Open | Open |
| Shakil (81) | [1] | Close | 쉼 | Open | Open | Open | Close | Close |
| Yuki (82) | [6] | Open | Open | Cafe | Cafe | Cafe | Cafe | 쉼 |

`W.buildWeekly(days)` 결과(rest_days · shift_times)를 모델 `StaffWorkProfile.create` 로 쓴다.

### 1-3. «이 날만» 줄 (`staff_shift_overrides` · restaurant_id=29 · is_off=0 · created_by NULL)
| 사람 | 날짜 | segments | work_restaurant_id | note | 줄 수 |
|---|---|---|---|---|---|
| Nayem 87 | 2026-12-01~12-31 의 월~토 | `[{"start":"09:30","end":"21:30","shift":"fullday"}]` | NULL | `December 2026 roster` | 27 |
| Shakil 81 | 2026-12-01~12-31 의 화~일 | 같음 | NULL | `December 2026 roster` | 27 |
| Yuki 82 | 2026-12-01~12-31 의 화~금 | `[{"start":"11:00","end":"21:30"}]` | 10 | `with MIN Cafe` | 19 |
| Yuki 82 | 2027-01-01~2027-12-17 의 화~금 | 같음 | 10 | `with MIN Cafe` | 201 |
합 **274줄**. Yuki 12월 일·월은 주간 기본(Open 09:30–20:30)과 같아 줄을 만들지 않는다. Nayem 일요일 · Shakil 월요일 · Yuki 토요일은 주간 쉬는 요일이 답한다.

### 1-4. 건드리지 않는 것
users(이름·아이디·PIN·활성) · attendance_records · 매장 10 설정 · users 65/80/83 · 급여 표 · 매장 29 의 다른 설정 키.

## 2. 스크립트 (`dev-backend/scripts/oneoff-ioi-roster-load.js` · 일회성 · 레지스트리 등록 대상 아님)
- 인자: `--store --cafe --nayem --shakil --yuki`(id) · 기본은 시험 실행(트랜잭션 끝에서 ROLLBACK) · `--apply` 일 때만 COMMIT.
- 운영 코드의 `utils/rosterRules` · `utils/workSchedule` · `utils/attendanceNetwork.readSettings` · `utils/supportStores.isSupportStore` · 모델을 불러 쓴다. **`routes/*` 는 require 하지 않는다.**
- 쓰기 전 검사 — 하나라도 어긋나면 아무것도 쓰지 않고 끝 코드 2:
  1. 세 사람: 존재 · restaurant_id=매장 · role Staff · 활성 · full_name 이 각각 Nayem/Shakil/Yuki 로 시작(대소문자 무시)
  2. 세 사람의 staff_work_profiles 0줄 · 대상 날짜 범위의 overrides 0줄
  3. 매장 attendance 의 shift_presets·meal_breaks 비어 있음 · roster_notes 빈 글
  4. store_holidays(매장) 2026-12-01~2027-12-17 = 0건(있으면 그 날 처리 판단이 필요 → 중단하고 Fable 에 날짜를 넘긴다)
  5. `isSupportStore(매장, 카페)` = true · 매장 시간대 Asia/Kuala_Lumpur
  6. 모든 구간이 `W.normalizeSegments` 통과
- 한 트랜잭션: 설정 1줄 → 프로필 3줄 → overrides 274줄. 영향 행 수가 1/3/274 가 아니면 ROLLBACK.
- 트랜잭션 안에서 다시 읽어 §4 표를 출력(`W.baseDay` + `W.weekTotals` · 식사 = 방금 넣은 meal_breaks).

## 3. 안 맞는 개발된 곳 — 코드 수정

### 수정 A — 근무표를 넣기 전 날짜를 결근으로 세지 않는다 (`utils/payrollFacts.js` `loadFacts` 한 곳)
- 문제: 주간 기본을 처음 넣으면 그 전 날짜 전부가 «계획 있음 · 기록 없음 = 결근» 이 된다(새로 시작하는 매장마다 생김).
- 규칙: 결근은 `date >= absentFrom` 일 때만. `absentFrom = max(그 사람 staff_work_profiles.created_at 의 매장 시간대 날짜, joined_at)` · 프로필이 없으면 경계 없음(지금과 같음).
- 구현: `loadFacts` 에서 `StaffWorkProfile.findAll({ where:{ user_id: ids }, attributes:['user_id','created_at','joined_at'] })` 한 번 → 결근 조건에 `&& date >= absentFrom` 만 더한다. 초과근무·쉬는날 근무·지문 구조·`payrollCalc` 는 건드리지 않는다.
- 검사: health-check 급여 묶음에 1건(프로필을 오늘 만든 시험 직원 + 주간 시간 → 이번 달 지난 날 결근 0 / created_at 을 지난달로 돌리면 결근 > 0). 고장주입 1회(조건을 빼면 실패). 기존 급여 검사·시드가 «오늘 만든 프로필 + 지난 결근» 에 기대고 있으면 **검사 쪽 created_at 을 과거로** 맞춘다(규칙을 굽히지 않는다).
- 마감한 달 영향: 개발·운영에서 마감(finalized)한 달의 snapshot `absent_dates` 중 경계보다 이른 날짜가 있는 줄 수를 읽기로 세어 게이트에 넘긴다(있으면 «마감 뒤 바뀜» 안내가 뜰 수 있음).

### 수정 B — 주간 기본에 근무지 (`docs/STAFF_ATTENDANCE_DESIGN.md` §14 «2단계» 의 `shift_places`)
- 문제: «매주 화~금은 다른 매장» 을 주간 기본에 못 넣어 «이 날만» 줄을 31일씩 반복해야 한다.
- 저장: `staff_work_profiles.shift_places` TEXT NULL — `{"2":10,"3":10}`(요일 → 매장 id). 모델 get/set 은 shift_times 와 같은 모양. 마이그 `scripts/migrate-attendance-weekly-place.js`(칸 없을 때만 추가 · 멱등 · registry `deploy`).
- 하루의 답: `W.baseDay` 주간 근무 날의 `place = Number(shiftPlaces[요일]) || null`. 우선순위 그대로(«이 날만» 줄이 있으면 그 줄의 근무지 — 근무지 없는 줄이면 집 매장). `loadDayContext` 가 `shiftPlaces` 를 넘기고 `byUser` 에 `shift_places` 를 싣는다. 출근 근무지·네트워크 검사·지각 알림·내 일정은 `day.place` 를 읽으므로 그대로 따라온다.
- 쓰기: `W.buildWeekly` 가 날 값의 선택 칸 `place` 를 받는다(쉬는 날이면 버림 · 시간 없이 근무지만도 됨) → `{rest_days, shift_times, shift_places}`. `saveWeekly` 가 `shift_places` 를 받고 쉬는 요일의 근무지를 지운다(쉬는 요일만 저장하는 `PUT /profiles` 길도 같은 정리). `PUT /schedule/weekly/:userId`: 근무지마다 `isSupportStore(집 매장, id)` 아니면 400 `NOT_SUPPORT_STORE` · 자기 매장 id 는 없음으로.
- 받는 매장(B) 읽기 3곳은 지금 «이 날만» 줄만 본다 → `attendance-shared` 에 `weeklyGuests(storeB, from, to)` 하나: `shift_places` 가 NULL 아닌 다른 매장 프로필 중 B 가 든 것 → 집 매장별 `loadDayContext` → `kind==='work' && source==='weekly' && place===B` 인 (user_id, 집 매장, date, segments). 이것을 ① `GET /schedule` 의 `support_in` ② `findClockTarget`(어제·오늘) ③ `liveSupportIn`(어제·오늘) 에 **더하기만** 한다. 사용자 확인(활성 · 지금 소속 = 그 집 매장)은 기존 줄과 같은 조건.
- 화면: `WeeklyHoursModal` 요일마다 «Work location» 선택(지원 매장이 1개 이상이거나 이미 값이 있을 때만 보임 · `DayShiftModal` 의 칸·번역 키 재사용 · 새 번역 키가 필요하면 4언어). `GET /schedule` 직원 줄에 `shift_places`. 보드·인쇄·내 일정의 근무지 표시는 날짜별 `place` 라 그대로.
- 범위 밖: 하루를 두 매장으로 쪼개기 · B 매장이 고치기 · 오너·브랜드 보드.
- 검사: jest `work-schedule`(주간 근무지 · «이 날만» 이 이김 · 쉬는 날 근무지 없음) · health-check(주간 근무지 요일에 B 태블릿 PIN 통함 / 다른 요일 INVALID_PIN / 연결 안 된 매장 400 / B `support_in`·Today 에 보임) · 고장주입 1회(`weeklyGuests` 를 비우면 PIN 검사 실패).
- 인쇄·KDS 보호파일 · `MainLayout` 무접촉.

### 고치지 않는 것 (판단)
- **주간 기본의 «언제부터»**: 12월은 «이 날만» 줄로 풀렸다. 칸을 새로 만들지 않는다.
- **1시간 Cover 근무에서 식사 20분이 빠지는 계산**: 지금 쓰는 줄이 없다. 식사 규칙을 근무 이름별로 가르는 일이라 이번 범위가 아니다.
- **공용 계정·Sam 이 근무표 줄로 보임**: 인쇄는 이미 한 줄로 모은다. «근무표에서 숨기기» 는 새 기능 — 넣지 않는다.

### 순서
① 스크립트 → 개발 시험 실행 → 운영 시험 실행 → 운영 적용 → 확인(코드 수정을 기다리지 않는다) ② 수정 A·B 를 모두 끝낸 뒤 빌드 1회 · `verify-all --full` 1회 · `check-sensitive-diff` → Fable 게이트 1회 ③ 작업기록 «다음 할 일»: 수정 B 가 운영에 올라간 뒤 Yuki 화~금을 주간 근무지(`{"2":10,"3":10,"4":10,"5":10}`)로 옮기고 그 날 이후의 `with MIN Cafe` 줄을 지운다(운영 쓰기라 그때 Irene 지시로 · 안 해도 2027-12-17 까지는 맞다).

## 4. 검증 — Opus 가 돌릴 것

**전(운영 읽기)**: 세 사람 프로필 0 · 매장 29 overrides 0 · attendance NULL · store_holidays 0 · `restaurants` 10·29 의 status/brand/ownership(지원 매장 성립) · 운영에 `utils/rosterRules.js`·`utils/supportStores.js` 가 있음 · payroll_months 매장 29 = 0줄.

**개발 예행**: 같은 스크립트를 데모 매장 38(카페 자리 = 39 · 활성 Staff 3명을 인자로 · 이름 검사만 `--skip-name-check`)에 시험 실행(ROLLBACK) → 아래 숫자와 같음 → 실행 뒤 데모 38 의 설정·프로필·overrides 가 바이트 그대로인지 전후 비교. 38 에 이미 근무 규칙·프로필이 있어 검사 2·3 에 걸리면 그 검사만 끄는 `--rehearsal` 로 돌리고(끝은 반드시 ROLLBACK), 걸린 사실을 보고한다.

**운영 시험 실행 → 적용 뒤 기대값** (주 = 월요일 시작 · 시간 = 식사 뺀 것 / 식사 포함):

| 주 | Nayem | Shakil | Yuki |
|---|---|---|---|
| 2026-12-14 | 66 h / 72 h · 6일 | 66 / 72 · 6일 | 58 / 64 · 6일 |
| 2026-12-21 | 66 / 72 | 66 / 72 | 58 / 64 |
| 2026-12-28 (걸친 주) | 64 / 70 | 63 / 69 | 58 / 64 |
| 2027-01-04 | 60 / 66 | 60 / 66 | 58 / 64 |

하루 계획: Open 10 h · Close 10 h · Full day 11 h · Cafe 9.5 h.
- 줄 수: 설정 1 · 프로필 3 · overrides 274(27 / 27 / 220) · Yuki 줄의 work_restaurant_id 전부 10 · 마지막 날짜 2027-12-17.
- 날짜 표본: 12-20(일) Shakil Full day · Yuki Open · Nayem 쉼 / 12-21(월) Nayem Full day · Yuki Open · Shakil 쉼 / 12-22(화) Nayem·Shakil Full day · Yuki 카페 / 2027-01-01(금) Nayem Open · Shakil Close · Yuki 카페 / 01-03(일) Yuki Open · Shakil Close / 01-04(월) Yuki Open · Nayem Close / 01-05(화) Shakil Open · Nayem Close.
- 2027-01-04 주: 매장 29 에 날마다 Open 1명 · Close 1명.
- 다른 설정 무손상: 적용 전후 `operation_settings` 에서 attendance 를 뺀 나머지의 sha256 같음.
- 매장 29 의 attendance_records 17건 그대로(수·updated_at).
- 운영 API 가 받는 모양인지: 저장된 preset·meal·notes 를 다시 `RR.clean*` 에 넣어 같은 값이 나오는지 · 세 프로필의 shift_times 를 `W.buildWeekly` 로 다시 만들어 같은지.

**확인 못 하는 것(보고에 그대로)**: 운영 화면 눈 확인(운영 로그인 없음) · 12월 Yuki 화~금 실제 근무지(기록은 12-15~18 저녁에 매장 29 로 찍혀 있음 — 원본대로 카페로 넣음).

## 5. Irene 보고에 실을 «알아 둘 것» (질문 아님)
- Aiden 은 매장 29 직원 계정이 없어 근무표 줄이 아니라 매장 메모로 들어갔다. 줄로 보이고 출퇴근도 찍게 하려면 매장 29 에 직원 계정을 만들면 된다.
- Sam · 공용 계정(K-DINE IOI Staff)은 «시간 미정» 줄로 남는다.
- 이름은 계정대로 «Shakil».
- 넣은 날 하루는, 이미 출근해 있던 사람이 Today 화면에 «늦음/안 옴» 처럼 보일 수 있다(그 출근은 근무표가 없을 때 찍혀 구간에 안 붙음 · 기록·급여 영향 없음 · 다음 출근부터 정상).
- 수정 A 가 운영에 올라가기 전까지 급여 화면 12월(과 그 전 달)에 기록 없는 지난 근무일이 «결근» 노랑으로 보인다(제안만 · 급여 미설정이라 금액 없음).
- 지각 판정은 다음 출근부터 근무표 기준(여유 5분).
- 운영 확인할 곳: https://purplehere.com/restaurant/29/attendance?tab=schedule — 12-21 주(12월 판) · 2027-01-04 주(정규) · Yuki 화~금 칸의 with MIN Cafe.
