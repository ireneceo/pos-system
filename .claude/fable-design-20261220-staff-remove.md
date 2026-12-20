# 설계 — 직원 «Remove» = 퇴사 처리(계정 행은 남김) · 2026-12-20 · [Claude Code · Fable]

사실 자료: `.claude/fable-facts-20261220-staff-remove.md` · 작업방 bb658816
추가 실측(이 설계에서 운영 읽기·코드 확인):
- 운영 `activity_logs.user_id` NOT NULL · `comment_reads.user_id` NOT NULL(+FK·UNIQUE) · `import_history.user_id`·`inventory_transactions.created_by`·`stock_takes.created_by` 는 NULL 허용. `activity_logs` 에는 `username`·`full_name` 이 줄마다 박혀 있음.
- 운영 `users.username` varchar(50) UNIQUE · `email` UNIQUE(NULL 허용). 운영 Staff 24명 중 이메일 있는 사람 6명(Sam 포함).
- 운영에는 급여 설정(`staff_pay_settings`)·급여 달(`payroll_months`)이 아직 0건 — 급여 쪽 변경은 운영 기존 숫자에 영향 없음.
- `middleware/auth.js authenticateToken` 은 `is_active` 를 보지 않음 → 비활성으로 바꿔도 **이미 받은 토큰은 계속 통함**(로그인·PIN·모자 전환만 막힘).
- `DELETE /api/users/:id` 를 부르는 화면은 2곳뿐: `Staff/StaffPage.tsx`(RA) · `Admin/StaffManagementPage.tsx`(SA). health-check·jest 는 이 API 를 안 쓰고 SQL 로 직접 지움.
- 직원 수 한도(`users.js` 약 563~576줄 `staff_limit`)·`subscriptions.js:117` 은 `users` 행 수를 셈 → 행을 남기면 세는 곳에서 빼 줘야 함.
- 급여 금액 계산(`payrollCalc.js`)은 결근 수를 쓰지 않음(결근은 표시용).
- 관리자 출퇴근 기록 고치기(`attendance.js POST /records` 등)는 `findStoreStaff` 로 찾고 활성 여부를 안 봄 → 퇴사 뒤에도 지난 기록 고치기 가능.

---

## 1. 판정

**하드 삭제를 고치지 않는다. Staff 의 «Remove» 는 퇴사 처리(행을 남기고 닫음)로 바꾼다.**

이유
1. 출퇴근·급여·근무 표는 `user_id` 로만 사람을 가리키고 이름을 따로 안 박는다. 행을 지우면 Sam 의 12월 3일 근무·급여 줄이 «이름 없는 줄» 이 된다. Irene 원문 «기존 데이터 보존이 우선» 과 정면으로 어긋난다.
2. 하드 삭제를 운영에서 통하게 하려면 운영 칸을 NULL 허용으로 풀어 감사 기록의 사람 번호를 지워야 하고, 그 뒤에도 `order_actions` 등 FK 에 다시 막힌다. 고쳐도 끝이 없다.
3. 비활성 체계(`is_active`)가 이미 로그인·PIN·근무표·출퇴근 목록을 막는다. 여기에 «퇴사» 표식 하나만 더하면 된다.

**«퇴사» 와 «잠시 비활성» 은 구분한다** — 새 칸 `users.removed_at`(DATETIME NULL). 퇴사 = `is_active=false` + `removed_at=지금`. 비활성 토글(기존)은 `removed_at` 을 건드리지 않는다. 구분이 필요한 이유: 퇴사자는 직원 목록에서 빠지고 Login ID·PIN·직원 수 자리를 내놓지만, 잠시 비활성은 목록에 남고 자리도 그대로다.

Fable 을 쓴 종류: `design`. 구현 뒤 `gate` 1회 필요(로그인 관문 + 운영 DB 칸 추가).

---

## 2. 동작 규칙

### 2-1. `DELETE /api/users/:id` — 대상 역할로 갈라짐

권한 검사(SA 누구나 · RA 는 자기 매장 Staff 만 · 자기 자신 금지 · 추천 잔액 409)는 지금 그대로 먼저 돈다.

**A. 대상이 `role='Staff'` (부른 사람이 RA 든 SA 든) → 퇴사 처리.** 트랜잭션 하나, 사용자 행 잠금:

막는 경우(아무것도 안 바꿈 · 409):
| 조건 | code | 영어 문구(서버 `message`) |
|---|---|---|
| 퇴근 안 찍은 출퇴근 기록이 있음(`attendance_records.clock_out_at IS NULL`) | `STAFF_CLOCKED_IN` | This staff member is still clocked in. Clock them out first, then remove. |
| 다른 곳 연결(모자)이 남아 있음(`user_contexts.user_id` 행 존재) | `STAFF_LINKED_ELSEWHERE` | This account is also linked to another store. Remove that link first. |
| 이미 퇴사 처리됨(`removed_at` 있음) | 404 `NOT_FOUND` | Staff not found |

통과하면 `users` 행 하나만 고친다:
- `is_active = false`, `removed_at = NOW()`
- `username` → `<원래값>~x<id>` (50자 넘으면 원래값 쪽을 잘라 맞춤). 예 `r29:Sam` → `r29:Sam~x80`. **Login ID 를 내놓기 위한 것.**
- `email = NULL` (이메일 UNIQUE 자리 반납 + 같은 사람 재입사·연결 초대가 닫힌 계정에 걸리지 않게)
- `pin_code = NULL` (PIN 자리 반납 — `isPinTaken` 이 닫힌 계정을 «쓰는 중» 으로 보지 않게)
- `reset_token`·`reset_token_expires = NULL`
- `full_name`·비밀번호 해시·그 밖의 칸은 그대로.

같이 지우는 것은 **기기 알림 구독(`push_subscriptions`) 줄뿐**(기록이 아니라 기기 연결). 그 밖의 표는 **한 줄도 UPDATE·DELETE 하지 않는다** — `orders.cashier_id` 도 NULL 로 바꾸지 않는다(지금 하던 것 중단. 번호를 남겨야 누가 받았는지 추적된다).

커밋 뒤 `logActivity`: `action_type:'delete'`, `entity_type:'staff'`, `description: Removed Staff "<이름>"`, `changes: { username: <원래 username>, email: <원래 email> }` — 비운 값의 유일한 보관처.

응답 `{ success:true, message:'Staff removed' }`.

**B. 대상이 Staff 가 아님(SA 전용 · 지금의 하드 삭제 길)** — 동작 범위는 건드리지 않되 «개발에선 되고 운영에선 500» 을 없앤다:
- 맨 앞에 검사: 그 사용자의 `activity_logs` 줄이 1건이라도 있으면 409 `USER_HAS_HISTORY` — «This account has activity history and cannot be deleted. Deactivate it instead.»
- `ActivityLog.update({user_id:null})` 줄 삭제(위 검사로 대상이 0건이라 필요 없음).
- `CommentRead.update({user_id:null})` → `CommentRead.destroy({ where:{ user_id } })` («읽음 표시» 는 사람이 없으면 뜻이 없음. NULL 로 바꾸면 운영에서 NOT NULL·UNIQUE 에 걸림).
- 그래도 DB 제약(FK·NOT NULL)에 걸려 실패하면 409 `USER_HAS_RECORDS` — «This account is referenced by existing records and cannot be deleted. Deactivate it instead.» (Sequelize `ForeignKeyConstraintError` 또는 원본 오류 코드 `ER_BAD_NULL_ERROR`·`ER_ROW_IS_REFERENCED_2`).

**공통 — 오류 문구:** catch 는 DB 원문을 화면에 보내지 않는다. `console.error` 로 원문을 남기고 500 `{ success:false, message:'Could not remove this account. Please try again.', code:'REMOVE_FAILED' }`. 이 핸들러의 실패 응답은 전부 표준 모양(`success:false` + 글자 `message` + `code`)으로.

### 2-2. 로그인·PIN·이미 받은 토큰

- 로그인(`authService.login`)·PIN(`findStorePinHolder`)·모자 전환(`auth.js:764`)은 `is_active=false` 로 이미 막힘 — 손대지 않음.
- **추가:** `middleware/auth.js authenticateToken` 에서 사용자 조회 직후 `user.is_active === false`(또는 0) 이면 401 `{ success:false, error:{ message:'Account is deactivated', code:'ACCOUNT_DEACTIVATED' } }` (기존 401 과 같은 모양 — 화면의 401 처리로 로그아웃). `null/undefined` 는 활성으로 취급(알림 서비스와 같은 기준).
  - 영향: 퇴사자뿐 아니라 «잠시 비활성» 계정의 살아 있는 세션도 끊긴다. 의도한 것(비활성 = 못 씀). 운영 비활성 계정은 2건(RA 1·Owner 1).
  - 같은 파일의 `optionalAuth` 계열(386줄 근처)은 손대지 않는다.

### 2-3. 목록·숫자에서 빠지는 범위

| 곳 | 처리 |
|---|---|
| 직원 목록 `GET /api/users` (RA·BG·FG·SA 전부) | `u.removed_at IS NULL` 조건을 기본 WHERE 에 추가. 퇴사자는 어느 역할 목록에도 안 나옴(되살리기 화면 없음). |
| 근무표·Today·출퇴근 태블릿·휴가 등록 | `isActiveUser` 필터로 이미 빠짐 — 변경 없음. Sam 의 «Set hours» 줄도 여기서 사라짐. |
| 직원 수 한도(`users.js` staff_limit 세기) · `subscriptions.js:117` | 세는 WHERE 에 `removed_at: null` 추가(퇴사자가 자리를 차지하지 않게). |
| 알림·메일 | `notificationService` 가 `is_active` 로 이미 거름 — 변경 없음. |
| 지난 주문·결제·주문 행동·시재·출퇴근·급여 줄 | **안 건드림.** 이름은 `users.full_name` 이 남아 있어 그대로 보임. |
| 매니저 매출(`manager-sales.js`) 등 지난 기록 집계 | 변경 없음(퇴사자 지난 실적은 남아야 함). |

근무표 원본(`staff_work_profiles`·`staff_shift_overrides`)·급여 설정(`staff_pay_settings`)·휴가 줄은 지우지 않는다.

### 2-4. 급여 화면

지금 `payrollFacts.buildMonth` 는 열린 달 사람 목록을 활성 직원으로만 만든다 → 달 중간에 그만둔 사람의 그 달 근무가 사라진다(비활성 토글에도 원래 있던 구멍). 규칙을 하나로 고친다:

- **열린 달에 나오는 사람 = 급여 설정이 켜진 이 매장 직원 중 (활성) 또는 (비활성이지만 그 달에 «흔적» 이 있음).**
  - 흔적 = 그 달 날짜 범위의 `attendance_records` 가 1건 이상 **또는** 그 달 급여 줄에 취소 안 된 `payroll_items` 가 1건 이상 **또는** 그 달로 넘어온 잔액이 0 이 아님(기존 `balanceFlow`/`balanceBefore` 값).
  - 판정 기준은 `removed_at` 이 아니라 `is_active` — 퇴사·잠시 비활성 둘 다 같은 규칙.
- `not_on_payroll`(«급여 설정 안 된 사람» 노란 알림)은 **활성 직원만**.
- 마감한 달은 지금 그대로(저장된 줄 기준 — 퇴사자도 이름과 함께 나옴).
- 결근 표시: `removed_at` 이 있으면 그 날짜(매장 시간대)부터는 결근으로 세지 않는다(`loadFacts` 의 `absentFrom` 과 같은 자리에 끝 경계 하나). 금액 계산에는 영향 없음(결근은 표시용).
- 급여 설정 목록 `GET /payroll/staff`: `isActiveUser(u) || m.has(u.id)` → 퇴사자(`removed_at` 있음)는 뺀다. 잠시 비활성 + 설정 있는 사람은 지금처럼 보임.
- **금액 공식은 바꾸지 않는다.** 월급제 직원이 달 중간에 그만둔 경우의 일할 계산은 이번 범위가 아니다(지금도 없음 · 관리자가 조정 항목으로 넣음).

### 2-5. Login ID 재사용

퇴사 처리가 `username` 을 `~x<id>` 붙인 이름으로 바꾸므로 같은 매장에서 같은 Login ID·같은 PIN 으로 새 직원을 만들 수 있다. 새 직원은 새 번호의 다른 사람 — 옛 기록은 옛 번호(이름 그대로)에 남는다. 되살리기(재입사 시 옛 계정 복구)는 만들지 않는다.

### 2-6. 운영 스키마 갈라짐

- **운영 칸을 NULL 허용으로 풀지 않는다.** 운영의 NOT NULL 은 감사 기록의 사람 번호를 지키는 쪽이다. 2-1 의 A·B 로 코드가 이 두 칸에 NULL 을 쓰는 일이 없어지므로 갈라짐은 무해해진다.
- 개발 DB·모델(`allowNull:true`)은 이번에 손대지 않는다(이미 NULL 줄이 있을 수 있어 조이는 건 별개 작업).
- 운영에 더하는 것은 `users.removed_at` 칸 하나(더하기만 · NULL 허용 · 기존 줄 영향 없음).

---

## 3. 바꿀 파일

백엔드
1. `dev-backend/models/User.js` — `removed_at: { type: DATE, allowNull: true }` (설명 주석: 퇴사 처리 시각 · `is_active=false` 와 함께만 찍힘).
2. `dev-backend/scripts/migrate-user-removed-at.js` (새 파일 · `migrate-user-is-active.js` 본보기 · 칸이 있으면 skip · `--dry-run` · 끝나면 `process.exit`) + `scripts/migrations.registry.json` 에 `deploy` 로 등록.
3. `dev-backend/routes/users.js`
   - `deleteUserHandler`: 2-1 A/B 갈래, 오류 응답 정리. 퇴사 처리는 이 파일 안 함수 하나(`removeStaffAccount(user, t)`)로 — 두 번째 길을 만들지 않는다.
   - `GET /` 목록 WHERE 에 `u.removed_at IS NULL`(연결 계정 붙이는 181줄 근처 쿼리·246줄 `baseWhere` 도 같은 조건).
   - `staff_limit` 세는 곳에 `removed_at: null`.
4. `dev-backend/routes/subscriptions.js:117` — `removed_at: null`.
5. `dev-backend/middleware/auth.js` — `authenticateToken` 비활성 401 (2-2). 이 파일은 지금 커밋 안 된 다른 변경이 있다 — 덮어쓰지 말고 그 위에 한 군데만 더한다.
6. `dev-backend/utils/payrollFacts.js` — `buildMonth` 사람 목록 규칙·`not_on_payroll`·`loadFacts` 결근 끝 경계 (2-4). 조회 attributes 에 `removed_at` 추가.
7. `dev-backend/routes/payroll.js` — `GET /staff` 목록 조건·`USER_ATTRS` 에 `removed_at`.
8. `dev-backend/scripts/health-check.js` — 아래 4절 검사 추가(데모 매장 38 · 시험 계정은 `r38:chk-rm-*` · 만든 줄은 SQL 로 정리).

프론트
9. `dev-frontend/src/pages/Staff/StaffPage.tsx` `executeRemove` — 서버 `code` 로 번역 문구를 고른다: `STAFF_CLOCKED_IN` → `staffPage.removeBlockedClockedIn`, `STAFF_LINKED_ELSEWHERE` → `staffPage.removeBlockedLinked`, 그 밖 → `staffPage.removeFailed`. 서버 원문을 그대로 띄우지 않는다.
10. `dev-frontend/src/pages/Admin/StaffManagementPage.tsx` 삭제 실패 처리 — 같은 방식(`USER_HAS_HISTORY`·`USER_HAS_RECORDS` → «지울 수 없음 · 비활성으로» 문구, 그 밖 → 일반 실패 문구). 그 화면이 쓰는 번역 파일에 키 추가.
11. `dev-frontend/public/locales/{en,ko,zh,ms}/staff.json`
    - `staffPage.removeConfirm` (en) «will be removed from the staff list and schedule and can no longer sign in or use a PIN. Attendance, payroll and past order records are kept. The Login ID can be used again for a new staff member. This cannot be undone.»
      (ko) «직원 목록과 근무표에서 빠지고 더 이상 로그인·PIN 을 쓸 수 없습니다. 출퇴근·급여·지난 주문 기록은 그대로 남습니다. 같은 Login ID 는 새 직원에게 다시 쓸 수 있습니다. 되돌릴 수 없습니다.»
    - `staffPage.removeFailed` (en) «Could not remove this staff member. Please try again.» / (ko) «직원을 빼지 못했습니다. 다시 시도해 주세요.»
    - 새 키 `staffPage.removeBlockedClockedIn` (en) «This staff member is still clocked in. Clock them out first, then remove.» / (ko) «아직 퇴근을 찍지 않은 직원입니다. 먼저 퇴근 처리한 뒤 빼 주세요.»
    - 새 키 `staffPage.removeBlockedLinked` (en) «This account is also linked to another store. Remove that link first.» / (ko) «다른 매장에도 연결된 계정입니다. 그 연결을 먼저 떼 주세요.»
    - zh·ms 도 같은 뜻으로 4언어 모두.

문서
12. `docs/STAFF_ATTENDANCE_DESIGN.md` 에 «퇴사 처리» 절(이 문서 2절 요지) · `docs/DECISIONS.md` 에 한 줄(«직원 Remove = 퇴사 처리, 행을 지우지 않는다 · 2026-12-20 Fable»).

손대지 않는 것: 🔒 인쇄·KDS 보호 파일 · `storePin.js` · `attendance*.js` · `payrollCalc.js` · 비활성 토글(PUT `is_active`) · StaffPage 의 상태 배지(항상 active 로 보이는 것은 이번 범위 아님).

설계와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 다시 묻는다.

---

## 4. 검증 — 무엇을 증명할지

모두 개발서버 데모 매장 38 · 시험 직원(`r38:chk-rm-a` 등 · PIN·이메일 `@example.com` 포함)으로. 시험 직원에게 미리 넣어 둘 것: activity_logs 줄 · 주문(cashier_id) · 출퇴근 기록(이번 달, 퇴근까지 찍힌 것) · 근무표 줄 · 급여 설정.

| # | 증명할 것 | 방법 |
|---|---|---|
| 1 | 기록이 한 줄도 안 바뀜 | Remove 앞뒤로 `activity_logs`·`orders.cashier_id`·`order_payments`·`order_actions`·`cashier_shifts`·`attendance_records`·`staff_work_profiles`·`staff_shift_overrides`·`staff_pay_settings`·`payroll_lines` 의 그 사용자 줄 수가 같고 `user_id` 가 여전히 그 번호 |
| 2 | 운영 모양에서도 통함 | 퇴사 처리 길이 `activity_logs`·`comment_reads` 에 UPDATE 를 내지 않음(SQL 기록 또는 코드 대조). 가능하면 개발 DB 임시 복사 표가 아니라 **이 요청 하나 동안의 SQL 로그** 로 확인 |
| 3 | 로그인·PIN·살아 있는 토큰 막힘 | Remove 전에 받은 토큰으로 API → 401 `ACCOUNT_DEACTIVATED` · 비밀번호 로그인 403 · `/staff/verify-pin` 실패 |
| 4 | 목록·근무표에서 빠짐 | `GET /api/users`(RA·SA)에 없음 · 근무표·Today·태블릿 직원 목록에 없음 · 실브라우저로 `/restaurant/38/staff` 와 근무표 화면에서 줄이 사라짐 |
| 5 | 급여 | 이번 달 급여 화면에 그 사람이 근무 시간과 함께 **남음** · 다음 달(흔적 없음)에는 없음 · `not_on_payroll` 에 안 나옴 · 급여 설정 목록에서 빠짐 · 퇴사일 뒤 날짜가 결근으로 안 잡힘 · 마감한 달은 이름 그대로 |
| 6 | Login ID·PIN 재사용 | 같은 Login ID·같은 PIN 으로 새 직원 생성 201 · 옛 주문·출퇴근은 옛 번호·옛 이름 |
| 7 | 직원 수 한도 | 한도가 찬 매장에서 Remove 뒤 새 직원 생성 가능 |
| 8 | 막는 경우 | 퇴근 안 찍은 직원 → 409 `STAFF_CLOCKED_IN`, 아무 칸도 안 바뀜 · 모자 있는 계정 → 409 · 두 번째 Remove → 404 |
| 9 | 비-Staff 길이 개발·운영 같은 답 | activity_logs 있는 임시 RA 를 SA 로 삭제 → 409 `USER_HAS_HISTORY` · 기록 없는 임시 계정은 지금처럼 삭제됨 |
| 10 | 오류 문구 | 화면에 DB 원문(«Column … cannot be null» 류)이 어떤 경우에도 안 뜸 · 4언어 키 존재(`npm run i18n:verify`) |
| 11 | 마이그 | `migrate-user-removed-at.js` 두 번 돌려 두 번째 skip · registry 검사 통과 · 운영 `--dry-run` 은 배포 때 |
| 12 | 권한 그대로 | RA 가 다른 매장 직원·자기 매장 RA 를 Remove → 403 (지금과 같음) |

고장주입(각 1회, 검사가 실제로 실패하는지):
- 퇴사 처리에서 `is_active=false` 를 빼면 #3 이 실패하는가
- `authenticateToken` 검사를 빼면 #3 의 «살아 있는 토큰» 이 실패하는가
- `buildMonth` 흔적 규칙을 빼면 #5 «이번 달에 남음» 이 실패하는가
- 목록 `removed_at IS NULL` 을 빼면 #4 가 실패하는가

기계 게이트: `check-print-guard`(변경 0) · `health-check` 전체 · 프론트 확정 뒤 `build:dev` 1회 → `verify-all --full` 1회 · `check-sensitive-diff`.
이 변경은 **gate 대상**(로그인 관문 `authenticateToken` + 운영 DB 칸 추가)이다 — 위 결과를 가지고 Fable 검증 1회를 받은 뒤에만 완료.

운영 반영 뒤(배포는 상황판):
1. 운영 `users.removed_at` 칸 존재 확인(읽기).
2. `purplehere.com/restaurant/29/staff` 에서 Sam Remove.
3. 읽기 확인: `users` id 80 → `is_active=0`·`removed_at` 있음·`username='r29:Sam~x80'`·`email`/`pin_code` NULL · activity_logs 155 · orders.cashier_id 66 · order_payments 67 · order_actions 79 · cashier_shifts 1 · attendance_records 3 이 **그대로** · 근무표에서 «Set hours» 줄 사라짐 · 직원 목록 4명.
   - Sam 은 막는 조건에 걸리지 않는다(2026-12-20 운영 읽기: 출퇴근 3건 모두 퇴근 찍힘 · `user_contexts` 0건).

---

## 5. Irene 에게 물을 것

**없음.** 되돌리기 어려운 갈림은 전부 «기록 보존» 쪽으로 정했다.

보고에 한 줄씩 알릴 것(질문 아님):
- Remove 는 이제 계정을 지우지 않고 닫는다 — 기록은 남고, Login ID·PIN·직원 수 자리는 반납된다. 화면에서 되살리기는 없다.
- 비활성 계정은 이미 로그인해 있던 화면도 끊긴다(운영 비활성 2건 해당).
- 월급제 직원이 달 중간에 그만둘 때의 일할 계산은 이번에 넣지 않았다(지금도 없음).
- 시스템 관리자의 다른 역할 계정 삭제는 «활동 기록이 있으면 지울 수 없음 → 비활성으로» 로 답한다(운영에서는 원래도 지워지지 않던 것).
