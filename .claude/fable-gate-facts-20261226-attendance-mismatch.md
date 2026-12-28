# Fable gate 사실 자료 — 근무표와 다름 (작업방 3670d6ec · 2026-12-26)

Irene 원문: «fable 검토하고 다 적합하게 진행해»
설계: `.claude/fable-design-20261226-attendance-mismatch.md` · 앞선 사실: `.claude/fable-facts-20261226-attendance-mismatch.md`

## 바뀐 파일 (이 방 것 전부 — 작업 폴더에 다른 방 미커밋 약 150개가 섞여 있음)
- 백엔드: utils/workSchedule.js · utils/attendanceCorrection.js · utils/attendanceNetwork.js · routes/attendance.js · attendance-shared.js · attendance-schedule.js · attendance-corrections.js · models/AttendanceRecord.js · StaffWorkProfile.js · locales/*/email.json(사유 한 줄씩) · scripts/migrate-attendance-plan-diff.js · migrations.registry.json(한 줄) · scripts/health-check.js(새 시험 3건 + 옛 시험 2건 조정) · tests/work-schedule.test.js · scripts/seed-attendance-plan-diff-demo.js
- 화면: src/pages/Attendance/ 아래 AttendanceGuide·LateReasonPicker·MyAttendancePage·TimeClockPage·WeeklyHoursModal·attendanceApi·tabs/{Today,Records,Settings}Tab · locales/*/attendance.json · e2e/attendance-plan-diff.spec.js
- 문서: STAFF_ATTENDANCE_DESIGN.md §13·§19 표시, §20 · DECISIONS.md D66
- `utils/payrollFacts.js`·`services/invoiceScheduler.js` 의 미커밋 변경은 다른 방 것(이 방은 안 건드림)

## 설계와 다르거나 설계에 없던 것
1. `has_roster`(attendance-shared `loadTodayShifts`): 주간 기본도 «이 날만» 줄도 없는 사람은 판정하지 않음(전부 null). 설계 §3-3 «근무표 없음이면 전부 null» 을 구현한 방식. 근무표 없는 사람이 매장 휴일에 찍어도 holiday 꼬리표가 안 붙음.
2. 연결 매장 시험은 데모 38·39 가 아니라 2↔3 — 38·39 는 브랜드·오너가 달라 `listSupportStores` 결과가 빈 목록.
3. 확인용 데이터는 38(근무지 39)에 직접 넣음 — 화면으로는 38 에서 39 를 근무지로 고를 수 없음.
4. 옛 health-check 2건(근무지원·주간 근무지의 «배정 없으면 INVALID_PIN»)은 새 기본값에서 성립하지 않아, 매장 3 의 `allow_linked_store_clock` 을 끈 상태로 보게 바꿈.
5. 매장 업무(store-tasks)도 `findClockTarget` 을 쓰지만 `linked` 를 켜지 않아 예전 범위 그대로.
6. Today 의 «Not late» 는 그 단추만 보이고 되돌리기는 Records 에서.
7. 고장주입 ⓔ 는 다시 빌드하지 않고, 브라우저가 받는 묶음 파일의 거르기 식을 바꿔 돌림(식이 바뀐 것 확인됨: INJECTED true).
8. 작업 중 화면 버전을 6.41 로 올렸다가, 다음 배포용 6.40 이 이미 준비돼 있어(운영 6.38) 원래대로 되돌림.

## 실행 결과
- jest work-schedule 69/69 (검산표 18줄 + reverdict)
- health-check 667/667 (첫 실행) · verify-all --full 안의 전체 실행도 통과. 새 3건 포함
- 고장주입: ⓐ time 시험 실패 ⓑ 연결 매장 시험 실패 ⓒ 연결 매장 시험 실패(+옛 2건) ⓓ 판정 단추 시험 실패 ⓔ Today e2e 실패 → 전부 원복(cmp 동일)
  - 그 실행들에서 «할 일 — 데모 역할 8개» 도 실패했으나 두 묶음을 동시에 돌린 탓으로 봄: 따로 돌리면 통과, 전체 실행에서도 통과
- 마이그 2회 실행: 1회째 6칸 추가 · 2회째 전부 exists
- 급여(매장 2·3·38·39 · 2026-10~12) 작업 전후: 금액 칸 전부 같음. 다른 값은 «급여 설정 안 됨» 인원 수(새 시험 직원 2·4명)뿐
- 타입 신규 0 · i18n 오류 0 · design-guard 신규 0 · print-guard 8/8 · mount sweep 통과
- verify-all --full: 26개 중 2개 실패 — deploy-ready(위 8번, 되돌린 뒤 다시 확인) · inspection R-SC-011(시험 상품 재고추적 꺼진 행 31건, 12-25 작업방 4cdb8121 부터 기록된 것 · 이 방 변경은 상품을 안 건드림)
- 새 e2e 3회 연속 통과(3폭) · 캡처 `/home/irene/.claude/jobs/3670d6ec/tmp/shots/`
- 회귀 e2e: attendance-* 6개 통과 · payroll 통과 · roster-board 실패(기대 «60 h work», 실제 «50 h work · 5 days») — 매장 38 에 12-25 Christmas Day 휴일(10-16 등록)이 이번 주에 있음. 기대 숫자만 50/55/5일로 바꾼 임시 사본의 결과는 아래 줄
- deploy-ready: 화면 버전 6.40 으로 되돌린 뒤 단독 재실행 통과. 개발서버 sw.js 도 6.40 으로 맞춤(번들은 같은 빌드)
- roster-board 이어서: ① 이번 주 휴일로 60→50h ② 시험이 «오늘 = 일요일» 이라고 못박음(Sara 는 일요일만 Close, 오늘은 토요일 → Open) ③ 이 방 시드 직원 3명(Dana·Felix·Tara) 때문에 매장 38 인쇄 표가 길어져 «Store notes» 가 1쪽에서 밀림. ①②를 오늘 값으로 바꾼 사본 + ③ 3명을 잠시 끈 상태에서 통과(그 뒤 3명 다시 켬). 원본 spec 은 안 고침
  - ③ 은 직원이 3명 늘면 인쇄 규칙이 2쪽으로 넘어간다는 뜻이기도 함(인쇄 화면 코드는 이 방이 안 건드림)
- 고장주입 ⓔ 실행 때 서비스워커를 막은 사본 spec 사용, 끝난 뒤 삭제
