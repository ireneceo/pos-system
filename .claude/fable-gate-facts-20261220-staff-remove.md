# 게이트 사실 — 직원 «Remove» = 퇴사 처리 구현 (작업방 bb658816 · 2026-12-20) [Claude Code]

설계: `.claude/fable-design-20261220-staff-remove.md` · 사실: `.claude/fable-facts-20261220-staff-remove.md`

## 바꾼 파일 (이 방)
백엔드
- `dev-backend/models/User.js` — `removed_at` DATE NULL
- `dev-backend/scripts/migrate-user-removed-at.js`(새) + `scripts/migrations.registry.json` deploy 등록 — 개발 DB 적용 · 두 번째 실행 skip 확인 · registry 검사 통과
- `dev-backend/routes/users.js` — `removeStaffAccount`·`failRemove` 새 함수 · `deleteUserHandler` A/B 갈래 · GET `/` WHERE `u.removed_at IS NULL`(맨 처음 조건) · 연결 계정 쿼리에도 같은 조건
- `dev-backend/services/userContexts.js` — `RESTAURANT_NATIVE_PEOPLE_WHERE` 에 `AND removed_at IS NULL`(직원 수 자리 `countRestaurantSeats` · 알림 사람 `listRestaurantPeopleIds` 둘 다 이 상수를 씀 — 후자는 원래 is_active 로도 거름). 이 파일에는 다른 방의 미커밋 변경이 따로 있음(내 것은 이 한 줄).
- `dev-backend/routes/subscriptions.js:117` — `removed_at: null`
- `dev-backend/middleware/auth.js` — `authenticateToken` 사용자 조회 직후 비활성 401 `ACCOUNT_DEACTIVATED`(다른 방 미커밋 변경 위에 한 군데만 더함)
- `dev-backend/routes/auth.js` — **설계에 없던 것 1건**: `GET /auth/me` 도 자체 토큰 검사(authenticateToken 안 씀)라 같은 비활성 401 을 넣음(화면이 처음 여는 곳이 /auth/me — 빼면 살아 있는 세션이 그대로 열림)
- `dev-backend/utils/payrollFacts.js` — `loadFacts` 퇴사일(매장 날짜)부터 결근 안 셈(`absentUntil`) · `buildMonth` 열린 달 사람 = 활성 + (비활성 + 급여 설정 + 그 달 출퇴근 / 취소 안 된 그 달 급여 항목 / 넘어온 잔액≠0) · `not_on_payroll` 활성만(기존 staffUsers 그대로 활성)
- `dev-backend/routes/payroll.js` — USER_ATTRS `removed_at` · `GET /staff` 퇴사자 제외
- `dev-backend/scripts/health-check.js` — `defineStaffRemoveTests` 4건(security 3 · payment 1)
프론트
- `dev-frontend/src/pages/Staff/StaffPage.tsx` executeRemove — code 로 문구(STAFF_CLOCKED_IN/LINKED/그 밖 removeFailed) · catch 도 removeFailed(원문 안 띄움)
- `dev-frontend/src/pages/Admin/StaffManagementPage.tsx` 삭제 실패 — USER_HAS_HISTORY·USER_HAS_RECORDS → deleteBlockedHistory · STAFF_* → staff 문구 · 그 밖 deleteFailedGeneric · `useTranslation(['admin','staff'])`
- `public/locales/{en,ko,zh,ms}/staff.json` (removeConfirm·removeFailed 고침 · removeBlockedClockedIn·removeBlockedLinked 새) · `admin.json` (staffManagementPage.deleteFailedTitle·deleteBlockedHistory·deleteFailedGeneric 새)
- `dev-frontend/e2e/staff-remove.spec.js`(새)
문서: `docs/STAFF_ATTENDANCE_DESIGN.md` §18 · `docs/DECISIONS.md` D50

## 설계와 다른 판단 (보고)
1. 출근 중 판정 = `clock_out_at IS NULL AND left_open_at IS NULL` (설계: `clock_out_at IS NULL`). 까닭: `left_open_at` 있는 줄은 «퇴근 안 찍고 다음 출근이 자리를 비운» 지난 기록이라 지금 출근 중이 아님 — 그것까지 막으면 관리자가 지난 기록을 고치기 전에는 영영 못 뺌.
2. `/auth/me` 에도 비활성 401 (위).
3. 손대지 않음: SA 화면(StaffManagementPage) 삭제 확인 창 문구(하드코딩 영어 «This staff account will be permanently deleted») — 설계 3-10 은 실패 처리만 말함. Staff 대상이면 실제로는 퇴사 처리라 문구가 어긋남.
4. 비-직원 B 길: 원래 있던 `Order.update({cashier_id:null})` 등은 그대로 둠(«동작 범위 건드리지 않음»).

## 검증 (실측 숫자)
- health-check «직원 퇴사 ·» 4/4: ①Remove 200 · 행 is_active 0·removed_at·username `r38:chk-rm-a~x<id>`·email/pin NULL · activity_logs 1→1 · attendance 1→1 · 살아 있던 토큰 `/auth/me` 401 ACCOUNT_DEACTIVATED · authenticateToken 길(`/restaurants/38/payroll/me/payslips/2020-01`) 전 401 아님 → 뒤 401 ACCOUNT_DEACTIVATED · PIN 전 200 → 뒤 401 · 로그인 200 아님 · RA 목록에 없음 · 두 번째 DELETE 404 · 같은 Login ID·같은 PIN 새 직원 생성 성공(새 번호) · 직원 수 한도 = 지금 자리 수일 때 새 직원 403 → Remove 뒤 같은 한도로 생성 성공 ②출근 중 409 STAFF_CLOCKED_IN · 연결 409 STAFF_LINKED_ELSEWHERE · 두 행 그대로 · 응답에 DB 원문 없음 ③RA 가 RA 삭제 403 · SA 가 활동 기록 있는 RA 삭제 409 USER_HAS_HISTORY(행 남음) · 기록 없는 RA 삭제 200(행 없어짐) ④급여: 근무표 복사 + 2020-01-06 근무 + 퇴사일 2020-01-10 → 2020-01 표에 남음(worked>0) · 2020-02 표에 없음 · not_on_payroll 에 없음 · 퇴사일 뒤 결근 0 · 퇴사일 앞 결근 >0 · 급여 설정 목록에 없음
- 고장주입 6/6 (각각 검사 실패 확인 → 원복 뒤 4/4): is_active=false 뺌 · authenticateToken 검사 뺌 · 목록 removed_at 조건 뺌 · 급여 흔적 규칙 뺌 · 퇴사일 결근 경계 뺌 · 출근 중 막기 뺌
- health-check security 141/141 · payment 31/31 · auth 24/24
- print-guard 8/8 변경 없음 · design-guard 신규 0 · i18n:verify 오류 0 · typecheck 신규 0(이 두 파일 기존 오류 2건은 다른 줄)
- build:dev 성공(경고 3건 = 다른 파일 기존) · verify-all --full 26/26(mount sweep 크래시 0 · health-check 전체 포함)
- e2e staff-remove 3/3(매장 2 · PC 1440): 근무표에 시험 직원 보임 → Staff 화면 Remove → 확인 창 «Attendance, payroll and past order records are kept» → 줄 사라짐 · DB is_active 0·removed_at·username ~x · 출퇴근 1줄 그대로 · 근무표에서 사라짐 · 화면 오류 0. 화면 사진 `dev-frontend/test-results/staff-remove-confirm.png`

## 확인 못 함 (정직한 한계)
- «운영 모양(NOT NULL)에서 통함» 은 운영 DB 를 흉내 낸 DB 에서 돌리지 않음 — 코드 대조로만: Staff 길(A)은 users·push_subscriptions 외 어떤 표도 UPDATE 하지 않음 · B 길은 activity_logs 있으면 먼저 409, comment_reads 는 DELETE. 개발 DB 는 두 칸이 NULL 허용이라 옛 오류를 개발에서 재현하지 못했다(원인은 운영 information_schema 읽기로 확정).
- 비밀번호 로그인 막힘은 «200 아님» 만 확인(시험 직원이 미인증 이메일이라 퇴사 전에도 로그인 200 이 아님 — 이 부분 증명력 약함. 로그인 차단 코드는 기존 authService is_active 검사 그대로).
- 운영 화면 · 폰 크기 화면.
- 운영 비활성 계정 2건(RA 1·Owner 1)의 살아 있는 세션이 배포 뒤 끊김(설계 의도).
