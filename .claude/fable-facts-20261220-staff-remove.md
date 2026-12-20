# 사실 — 직원 삭제(DELETE /api/users/:id) 500 «Column 'user_id' cannot be null» (작업방 bb658816 · 2026-12-20) [Claude Code]

## Irene 원문 (그대로)
> 운영 PurpleHere 직원 삭제가 안 됩니다 — 고쳐 주세요.
> 재현(운영, 12-20 18:5x Claude 가 Irene 지시로 시도): purplehere.com/restaurant/29/staff (K-DINE Noodles with MIN · IOI mall, Restaurant Admin 역할) → 직원 «Sam»(Login ID r29:Sam) [Remove] → 확인 창 [Remove] → «Notice: Column 'user_id' cannot be null». 네트워크: DELETE /api/users/80 → 500.
> 추정: 사용자 삭제 때 연결된 표(근무표·출퇴근·주문 등) 의 user_id 를 NULL 로 바꾸려는데 그 칸이 NOT NULL. 확인 창 문구는 «지난 주문은 이름을 유지» 라고 약속함.
> 할 일: (1) 개발서버에서 같은 상황(근무표·출퇴근 기록이 있는 직원) 재현 (2) 원인 표 찾기 (3) 퇴사 직원은 기록(출퇴근·급여·주문 이름)을 남기고 계정만 지우거나 비활성(로그인·PIN 막힘, 근무표·목록에서 빠짐)으로 — 기존 데이터 보존이 우선. 어느 방식이 맞는지 설계 판단은 Fable 확인 (4) 에러 문구도 사람이 알아듣게.
> 운영 반영 뒤 Irene 대신 Claude 가 Sam 을 다시 지움 — 확인할 곳: https://purplehere.com/restaurant/29/staff · 개발: https://dev.purplehere.com/restaurant/2/staff
> Sam 은 퇴사자. 근무표에 «Set hours» 줄로 남아 있는 것도 지워진 뒤 사라지는지 확인.

## 원인 (실측)
- 삭제 코드 `dev-backend/routes/users.js` deleteUserHandler(1122~1250줄): 트랜잭션 안에서 여러 표의 사용자 칸을 NULL 로 바꾼 뒤 `user.destroy()`.
  그중 `ActivityLog.update({user_id:null})`, `CommentRead.update({user_id:null})`.
- **운영 DB**: `activity_logs.user_id` NOT NULL, `comment_reads.user_id` NOT NULL. **개발 DB**: 둘 다 NULL 허용(모델도 allowNull:true) → 스키마 갈라짐. 그래서 운영에서만 500.
- Sam(운영 id 80 · Staff · 매장 29 · is_active=1)의 연결 기록 수(운영 읽기): activity_logs 155 · orders.cashier_id 66 · order_payments.cashier_id 67 · order_actions.performed_by_id 79 · cashier_shifts 1 · attendance_records 3 (2026-12-11·12·14) · staff_work_profiles 0 · staff_shift_overrides 0 · payroll_lines/items 0 · staff_pay_settings 0 · leave 0 · user_contexts 0 · push_subscriptions 0 · comment_reads 0.

## 지금 삭제가 하는 일 / 안 하는 일
- 삭제 핸들러는 orders.cashier_id 를 NULL 로 바꿈(orders 에 cashier_name 칸 있음 — 이름은 남음). order_payments.cashier_id · order_actions.performed_by_id · cashier_shifts.cashier_id 는 안 건드림(FK: order_actions 는 NO ACTION FK 있음 → 기록 있으면 삭제 자체가 FK 로도 막힐 수 있음).
- 출퇴근·급여·근무 표들(attendance_records, staff_work_profiles, staff_shift_overrides, payroll_lines/items, staff_pay_settings, leave_*) 은 user_id NOT NULL · FK 없음(운영 기준) → 하드 삭제하면 고아 줄로 남음(이름 사라짐).
- 운영 users 를 가리키는 NOT NULL·NO ACTION FK 가 있는 표: purchase_orders.created_by_user_id, push_subscriptions, restaurant_managers, supplier_contracts.requested_by_user_id, supplier_invitations.invited_by, user_context_requests, user_contexts(user_id·granted_by), work_manuals.author_id (개발 DB 기준 목록 · 운영도 비슷할 것으로 추정 — 미확인).

## 이미 있는 «비활성» 체계
- `users.is_active` (NOT NULL default true). 비활성이면: 로그인 차단(authService.login · routes/auth.js:764) · PIN 차단(utils/storePin.js findStorePinHolder 40·55줄) · 출퇴근/근무표 직원 목록에서 빠짐(routes/attendance.js 420·461 `isActiveUser`) · **급여 계산 직원 목록에서도 빠짐**(utils/payrollFacts.js:251 `.filter(isActiveUser)`) → 지금 비활성으로 바꾸면 Sam 의 12월 근무 3일이 12월 급여 화면에서 사라짐.
- Staff 화면(`dev-frontend/src/pages/Staff/StaffPage.tsx`)은 `/api/users` 결과를 매장으로 걸러 전부 보여 주고 status 를 항상 'active' 로 둠 — 비활성 직원도 목록에 그대로 보임. Remove 단추 → DELETE /api/users/:id. 확인 문구(staff.json staffPage.removeConfirm): «this staff account will be deleted and can no longer sign in or use a PIN. Past orders keep their name. This cannot be undone.»
- 다른 화면(Admin/StaffManagementPage.tsx)에는 Activate/Deactivate 토글이 이미 있음(PUT /api/users/:id {is_active}).
- username 은 UNIQUE(예 r29:Sam) — 계정을 남기면 같은 Login ID 로 새 직원을 만들 수 없음.
- 삭제 권한: System Admin(누구나) · Restaurant Admin(자기 매장 role=Staff 만). 자기 자신 삭제 막힘. 추천인 잔액 있으면 409.

## 기계 제약
- 운영 DB 쓰기·운영 배포는 이 방에서 안 함(배포는 상황판). 운영 스키마 바꾸는 마이그는 registry 에 등록해야 배포 때 돎.
- 🔒 인쇄·KDS 보호 파일 무접촉.
