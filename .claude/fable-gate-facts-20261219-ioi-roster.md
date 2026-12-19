# Fable 게이트 사실 — IOI몰 근무표 입력 + 수정 A·B (작업방 47011240 · 2026-12-19 · [Claude Code] Opus 실행)
설계: .claude/fable-design-20261219-ioi-roster-load.md

## 1. 운영 입력 (이미 적용함 — Irene 직접 지시)
- scripts/oneoff-ioi-roster-load.js · 개발 예행(데모 38 · 카페 자리 39 · --rehearsal --skip-name-check): 검사 2·3·4·5 걸림 알림(프로필 2 · 규칙 있음 · 휴일 1 · 39 지원 아님 — 38 에 지원 매장 0) · 기대 숫자 전부 일치 · 실행 전후 38 설정·프로필·overrides 지문 9621b116e1765c12 같음.
  - 설계에서 바꾼 점 1: --rehearsal 이 검사 4·5 도 알림으로만 바꿈(설계는 2·3). 이유: 개발 데모 38 은 지원 매장이 없고 휴일 1건 — 예행으로 쓰기 길을 돌리려면 필요. --apply 와 함께 못 씀(코드로 막음). 운영은 6검사 전부 통과.
- 운영 전 읽기: 프로필 0 · overrides 0 · 휴일 0 · payroll_months(29) 0 · 기록 17 · attendance NULL · 운영에 rosterRules/supportStores/workSchedule 있음.
- 운영 시험 실행 → --apply 출력: 6검사 통과 · 다른 설정 sha 0a1c55663a618799 전후 같음 · 규칙 다시 검사 같음 · 주간 3명 다시 만들기 같음 · overrides 274(yuki 220 · 근무지 전부 10 · 마지막 2027-12-17) · 주 표 12-14 66/72·66/72·58/64 · 12-21 같음 · 12-28 64/70·63/69·58/64 · 2027-01-04 60/66·60/66·58/64 · 날짜 표본 7개 설계와 같음 · 기록 17 그대로 · COMMIT.
- 적용 뒤 운영 읽기: 프로필 3(81 rest[1] · 82 rest[6] · 87 rest[0] · shift_times 설계 표와 같음) · overrides 81=27(12-01~12-31) · 87=27 · 82=220(2026-12-01~2027-12-17 · 전부 10) · presets 3 · breaks 2 · notes 608자.
- /tmp 스크립트 지움.

## 2. 수정 A (utils/payrollFacts.js loadFacts)
- StaffWorkProfile.findAll(user_id, created_at, joined_at) → absentFrom = max(localDate(created_at, tz), joined_at) · 결근 조건에 `!(absentFrom && date < absentFrom)` 만 더함. 그 파일의 shopSalesCents 미커밋 변경은 다른 방(스탭밀 매출 · 12-15) 것 — 손대지 않음.
- health-check payment «근무표 넣기 전 날짜 결근 0 · 넣은 뒤 날짜만 결근»: r38:chk-roster-s · 2020-01 · created_at 2020-01-16 → 14 · 2019-12-01 → 27 · 2020-02-01 → 0 · finally 원래 created_at 복원(확인 2026-11-29T11:34:47Z 그대로).
- 고장주입: 조건 삭제 → 그 1건 실패(29/30) → 원복 → 30/30.
- 마감 달 영향: 운영 finalized 0. 개발 1줄 — payroll_lines 21(데모 38 · 2026-11 · user 12217 Nora 시험 직원 · absent_dates ["2026-11-05"] · 프로필 created 2026-12-05). factsFingerprint 가 absent 를 포함하므로 이 개발 시험 달은 «마감 뒤 바뀜» 으로 보일 수 있음(snapshot 금액은 그대로).

## 3. 수정 B (주간 기본 근무지)
- 모델 StaffWorkProfile.shift_places(TEXT · get/set shift_times 와 같은 모양) · 마이그 migrate-attendance-weekly-place.js(칸 없을 때만 · 개발 2회 실행: + 후 = ) · registry deploy 등록(같은 파일의 다른 3줄은 다른 방 미커밋) · check-migration-registry 통과.
- W.baseDay: shiftPlaces 인자 · 주간 근무 날 place · buildWeekly: 날 값 place(정수>0 아니면 INVALID_PLACE · 쉬는 날 버림 · segments 없이 place 만 = 근무·시간 미정) → shift_places 반환 · cleanShiftPlaces 새 함수.
- attendance-shared: loadDayContext 가 shiftPlaces 넘김 · byUser.shift_places · saveWeekly 가 shift_places 받고 cleanShiftPlaces(PUT /profiles 길도 기존 값 정리) · weeklyGuests(storeB, from, to) 새 함수 · findClockTarget pairs 에 더함.
- attendance.js liveSupportIn byHome 에 weekly 더함 · attendance-schedule.js GET /schedule support_in 에 더함(같은 날 «이 날만» 줄이 있으면 그것 우선) · staff 줄 shift_places · PUT /schedule/weekly 근무지 isSupportStore 아니면 400 · 자기 매장 id 는 뺌 · SEG_ERRORS INVALID_PLACE.
- 화면: WeeklyHoursModal 요일마다 Work location select(지원 매장 있거나 저장값 있을 때 · 번역 키 support.workLocation/thisStore/errNotLinked 재사용 · 새 키 0) · ScheduleTab 이 supportStores 넘김 · attendanceApi ScheduleStaff.shift_places.
- jest work-schedule 47/47(새 5). health-check security «주간 근무지»: 데모 2↔3 · r2:chk-sup-c(PIN 7203) — 다른 요일 근무지 → 매장 3 PIN 400 INVALID_PIN · 38 → 400 NOT_SUPPORT_STORE · 오늘 요일 근무지 3 → 매장 3 schedule support_in·live support_in 에 보임 · 매장 2 schedule 에 shift_places·place{id:3} · 매장 3 PIN 출근 2xx · 기록 restaurant_id 2 · work_restaurant_id 3 · finally 기록·프로필 복원(확인: 프로필 0 · 기록 0).
- 고장주입: weeklyGuests 를 `return []` → 그 1건 실패(136/137) → 원복 → 137/137.
- 화면 창 동작은 눈으로 못 봄(확인 불가) — 타입 검사 신규 0 · mount sweep 크래시 0 뿐.

## 4. 게이트
- print-guard 8/8 · design-guard 신규 0 · i18n 오류 0 · typecheck 신규 0 · 빌드 1회(build:dev exit 0) · verify-all --full 26/26(health-check 전체 · mount sweep 913s 크래시 0).
- check-sensitive-diff: «FABLE 게이트 대상» — 작업 폴더에 다른 방 미커밋 변경 222건이 섞여 있음(이 방 변경은 위 파일들뿐).
- diff 범위(이 방): dev-backend/utils/payrollFacts.js(loadFacts 부분) · utils/workSchedule.js · routes/attendance-shared.js · routes/attendance-schedule.js · routes/attendance.js(7줄) · models/StaffWorkProfile.js · scripts/migrate-attendance-weekly-place.js(새) · scripts/migrations.registry.json(1줄) · scripts/oneoff-ioi-roster-load.js(새) · scripts/health-check.js(2건) · tests/work-schedule.test.js · dev-frontend/src/pages/Attendance/{WeeklyHoursModal.tsx, tabs/ScheduleTab.tsx, attendanceApi.ts} · docs/STAFF_ATTENDANCE_DESIGN.md §17.
- 배포 안전: 마이그 추가만(롤백 = 코드만 · NULL 칸 무해) · SW 버전 안 올림 · 운영 반영은 다음 배포 때(이 방은 배포 안 함).
