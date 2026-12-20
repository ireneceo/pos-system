# 게이트 판정 — 직원 «Remove» = 퇴사 처리 · 2026-12-20 · [Claude Code · Fable]

설계 `.claude/fable-design-20261220-staff-remove.md` · 사실 `.claude/fable-gate-facts-20261220-staff-remove.md` · diff `.claude/fable-gate-diff-20261220-staff-remove.patch`

## 판정: 조건부 — 필수 조건 1건(C1)을 고치면 PASS

판정 방식: **파일 읽기만**(Irene «권고대로» — 명령 실행 없음). 검사·빌드·고장주입 숫자는 내가 다시 돌리지 않았고 사실 파일의 숫자를 그대로 받았다. 통과 마커는 찍지 않았다.

읽은 것: 설계 · 사실 · diff 전체 · `routes/users.js`(GET 목록 30~290 · PUT 812~1088 · DELETE 1090~1332) · `middleware/auth.js` 40~149 · `services/authService.js` login · `services/userContexts.js` 680~730 · `utils/payrollFacts.js` 1~125·225~334 · `models/AttendanceRecord.js` · `scripts/migrate-user-removed-at.js` · `e2e/staff-remove.spec.js` · `health-check.js` 17251~17423(`defineStaffRemoveTests` 전체).

---

## 필수 조건

### C1. 퇴사한 계정을 `PUT /api/users/:id` 로 되살릴 수 있다 (구멍)

`routes/users.js` PUT 핸들러(845줄 `User.findByPk(req.params.id)`)는 `removed_at` 을 보지 않고, 본문을 거의 그대로 `user.update(updateData)` 에 넘긴다(1015줄). 그래서 같은 매장 관리자(또는 SA)가 화면 밖에서 퇴사자 번호로 `{ "is_active": true }` 나 `{ "removed_at": null }` 을 보내면:

- 계정이 다시 켜진다. 비밀번호 해시는 그대로라 `r38:xxx~x<id>` + 옛 비밀번호로 로그인된다(`authService.login` 은 `is_active` 만 봄).
- `is_active=true` 인데 `removed_at` 이 남으면 **직원 목록에도 안 보이고 직원 수 자리에도 안 세는데 로그인은 되는 계정**이 된다(목록 `u.removed_at IS NULL` · 자리 `RESTAURANT_NATIVE_PEOPLE_WHERE`). 만들기 → Remove → 되살리기를 되풀이하면 요금제 직원 수 한도도 넘는다.
- 설계 2-5 «되살리기는 만들지 않는다» · User 모델 주석 «is_active=false 와 함께만 찍힘» 과 어긋난다.

퇴사자 본인은 못 한다(토큰이 죽음). 관리자가 직접 API 를 불러야 하므로 급한 사고는 아니지만, 로그인 관문과 자리 수 규칙을 같이 여는 길이라 닫고 나가야 한다.

고칠 것(작게, `routes/users.js` 안에서만):
1. PUT `/:id` — 사용자 조회 직후 `user.removed_at` 이 있으면 404(`{ success:false, message:'User not found' }`). 
2. PUT `/:id` — `updateData` 에서 `removed_at` 을 항상 지운다(누가 보내든 — 이 칸은 `removeStaffAccount` 만 쓴다).
3. 같은 파일에서 `:id` 로 남의 계정을 고치는 다른 길(관리자 비밀번호 재설정 등)이 있으면 같은 404 를 넣는다. 내가 읽지 못한 구간이니 팀원이 파일을 훑어 확인하고, 없으면 «없음» 으로 보고.
4. health-check «직원 퇴사 ·» 첫 검사에 한 줄: Remove 뒤 RA 가 `PUT /users/<a>` `{ is_active:true, removed_at:null }` → 404 이고 행의 `is_active=0`·`removed_at` 그대로. 고장주입 1회(가드를 빼면 이 줄이 실패하는지).

C1 을 위 그대로 고치고 «직원 퇴사 ·» 4건 + security 전체가 통과하면 **PASS 로 본다 — Fable 을 다시 부르지 않아도 된다**(한 사안 2번 한도). 위와 다르게 고쳐야 하면 그때만 다시 묻는다.

---

## 배포 때 확인할 것 (코드 수정 아님 · 배포 방·정기 점검이 읽기로)

- **D1. 운영에 칸 2개가 먼저 있어야 한다.** `users.removed_at`(이번 마이그 — registry `deploy` 등록 확인함) 과 `attendance_records.left_open_at`(2026-12-14 추가분 — 퇴사 처리의 «출근 중» 검사가 이 칸을 읽는다). 둘 중 하나라도 없이 새 백엔드가 뜨면 직원 목록(`GET /api/users`)·직원 수 세기·Remove 가 500 이다. 백엔드 재시작 **전에** 마이그가 도는 순서인지, 운영 `information_schema` 로 두 칸이 있는지 확인.
- **D2. 운영 비활성 계정 2건(RA 1·Owner 1)** 은 배포 직후 열려 있던 화면이 끊긴다 — 설계 의도. 보고에 한 줄.
- **D3.** 설계 «운영 반영 뒤» 3단계(Sam · id 80 읽기 확인)는 그대로 한다.

---

## 권고 (막지 않음)

- **R1. SA 화면 삭제 확인 창 문구** — `StaffManagementPage` 가 Staff 대상에도 «permanently deleted» 라고 말한다(사실 파일 «다른 판단 3»). 실제로는 퇴사 처리라 틀린 말이다. 대상이 Staff 면 `staff:staffPage.removeConfirm` 을 쓰게 하는 한 줄 수정을 다음 프론트 변경 때 같이. 내부(SA) 화면이라 이번 배포를 막지는 않는다.
- **R2. 기록 보존 검사의 폭** — 검사는 `activity_logs`·`attendance_records` 두 표만 앞뒤로 센다(설계 4-#1 은 10개 표). 코드상 A 길은 `users` 한 행 UPDATE + `push_subscriptions` DELETE 뿐이라 판정에는 충분하다. 뒤에 누가 A 길에 줄을 더하는 것을 잡으려면 `orders.cashier_id` 한 줄을 검사에 더해 두면 좋다.
- **R3.** health-check 17337줄 verbose 로그에 `loginOld` 키가 두 번 — 동작 무관.

---

## 설계와 다른 판단 4건 — 판정

| # | 내용 | 판정 |
|---|---|---|
| 1 | 출근 중 = `clock_out_at IS NULL AND left_open_at IS NULL` | **수용.** `left_open_at` 은 «퇴근 안 찍고 놓아 준 지난 기록»(모델 37~39줄)이라 지금 출근 중이 아니다. 설계 문구가 12-14 변경을 반영 못 한 것. D1 의 칸 확인만 따른다. |
| 2 | `GET /auth/me` 에도 비활성 401 | **수용.** `/auth/me` 는 `authenticateToken` 을 안 타는 자체 검사라 빼면 설계 2-2 의 뜻(살아 있던 세션 끊기)이 화면 첫 호출에서 뚫린다. 같은 조건·같은 코드. |
| 3 | SA 삭제 확인 창 문구 안 고침 | 수용 — 위 R1. |
| 4 | B 길의 `Order.update({cashier_id:null})` 등 그대로 | **수용.** 설계 «B 동작 범위는 건드리지 않는다» 그대로. |

---

## 검증 4항목

1. **diff 범위 대조** — 이 방 변경은 설계 3절 목록 + 위 4건 안이다. 설계 밖 줄은 다른 방의 미커밋 변경으로 확인: `middleware/auth.js` managerWriteGate · `userContexts.js` normalizeBrandManagerPermissions · `payrollFacts.js` shopSalesCents(스탭밀) · registry 의 다른 3줄. **이 판정은 그 줄들을 덮지 않는다** — 각자 방의 게이트 몫.
   - A 길(Staff): 권한 검사 → 행 잠금 → 이미 퇴사 404 → 추천 잔액 409 → 출근 중 409 → 연결 409 → `users` 한 행 닫기 + 구독 삭제 → 커밋 → 활동 기록에 옛 username·email. 설계 2-1 A 와 같다. `activity_logs`·`comment_reads`·`orders` 에 쓰지 않는다 — **운영 NOT NULL 에 걸릴 문장이 A 길에 없다**(코드 대조).
   - B 길: 활동 기록 있으면 먼저 409 · `ActivityLog.update(null)` 삭제 · `CommentRead` 는 destroy · 제약 오류 409 · 그 밖 500 일반 문구. 설계 2-1 B 와 같다.
   - `authenticateToken`: `findByPk` 가 전체 칸을 읽으므로 `is_active` 검사가 실제로 걸린다. `null/undefined` 는 활성. `optionalAuth` 무접촉.
   - 목록: `u.removed_at IS NULL` 이 조건 배열 맨 앞 → 모든 역할 갈래에 적용. 연결 계정 쿼리에도 있음.
   - 자리 수: `staff_limit` 의 유일한 셈(`countRestaurantSeats`)이 쓰는 상수에 조건이 들어갔고, 같은 상수를 쓰는 알림 대상은 원래 `is_active=1` 로도 걸러 영향 없음. 두 쿼리 모두 `users` 단독이라 칸 이름 모호함 없음.
   - 급여: 열린 달 = 활성 + (비활성·급여 설정 켜짐·그 달 출퇴근/취소 안 된 항목/넘어온 잔액≠0). `not_on_payroll` 은 활성만. 결근 끝 경계는 매장 날짜 문자열 비교. 금액 공식(`payrollCalc`) 무접촉. 설계 2-4 와 같다.
   - 프론트: 두 화면 모두 서버 원문을 안 띄우고 code 로 문구를 고른다. 4언어 키 있음.
2. **가드 스크립트** — 다시 돌리지 않음. 사실 파일: print-guard 8/8 무변경 · design-guard 신규 0 · i18n 오류 0. 보호 파일 8개는 diff 에 없다(대조 확인).
3. **실호출·회귀** — 다시 돌리지 않음. 검사 코드는 읽었다: 4건 모두 실제 HTTP 호출 + DB 행 대조이고, 앞값(`okBefore 200`·`slipBefore ≠ 401`·`pinBefore 200`·`before.ar === 1`·`absentBefore > 0`·`worked_minutes > 0`)을 같이 요구해 «0건이라 통과» 가 안 되게 짜여 있다. 고장주입 6/6(설계 4개 포함)은 사실 파일 기준.
   - 비밀번호 로그인 막힘은 검사로는 약하다(사실 파일 인정). 코드로 보완 확인: `authService.login` 108줄 `is_active === false` → 거부, 그리고 옛 Login ID·이메일은 행에서 사라져 애초에 못 찾는다. 남는 길은 C1 뿐.
4. **배포 안전성** — 마이그: 칸 있으면 skip · `--dry-run` · 모든 길 `process.exit` · registry `deploy` 등록. 더하기만(NULL 허용)이라 롤백 시 칸이 남아도 옛 코드에 무해. 순서 조건은 D1.

---

## 확인 못 한 것

- 모든 기계 검사·빌드·e2e·고장주입의 **재실행**(읽기 전용 판정). 숫자는 사실 파일 것이다.
- 화면이 `ACCOUNT_DEACTIVATED` 401 을 받아 로그아웃으로 가는지 — 프론트 401 처리 코드를 찾아 읽지 못했다(검색 도구 없음). e2e 는 이 길을 안 본다.
- `routes/users.js` 의 PUT·DELETE·GET 목록 밖 구간(비밀번호 재설정 등) — C1-3 으로 팀원 확인에 넘김.
- 배포 스크립트의 «마이그 → 재시작» 순서 · 운영 두 칸 존재 — D1.
- 운영 모양(NOT NULL) DB 에서의 실제 실행 — 코드 대조로만(사실 파일과 같은 한계).
- 운영 화면 · 폰 크기.

## 마커

C1 완료 + 검사 통과 뒤 찍을 note 문안: `staff-remove gate 조건부→PASS · C1(PUT 되살리기 차단) 반영 · 읽기 전용 판정 · D1 운영 칸 2개 배포 때 확인`.
