# 역할 및 권한 정의

> **2026-04-13 업데이트** — Brand General 스코프 모델 변경:
> 한 BG가 여러 brand를 소유 (`brands.owner_id`). 재료/공급업체/BG 프로덕트는 BG 소유자 단위로 공유 (`owner_user_id` 컬럼), 레시피는 브랜드별 사용 (`brand_id` 컬럼). 새 미들웨어 `middleware/brandScope.js`가 RBAC + 데이터 스코프 처리. 자세한 구현은 `dev-backend/middleware/brandScope.js` 참조.
>
> 🔴 **2026-09-08 정정 — `user.brand_id` 는 deprecated 가 아니다.**
> 위 문단은 한동안 "`user.brand_id` 기반 단일 브랜드 가정은 deprecated" 라고 적혀 있었는데, 운영 실측이 그것을 뒤집었다.
> **브랜드 사람은 두 갈래다**: ①브랜드를 **소유**한 사람(`brands.owner_id`) ②브랜드에 **배정**된 사람(`users.brand_id`).
> 소유만 보면 배정된 BG 가 자기 브랜드 화면에서 막힌다 —
> 실측: 같은 브랜드 1 의 BG 두 명 중 소유자(`help@gitconsulting.group`)는 주문 25건, 배정자(`irene@gitconsulting.group`)는 **0건**,
> 브랜드 매출 리포트는 **403**. Brand Manager 만 2026-09-06 에 «소속»으로 인정했고 BG 는 빠져 있었다.
> → 판정 단일 소스 **`utils/managerBrandScope.js` (소유 ∪ 배정)**. `middleware/brandScope.js` ·
> `routes/orders-crud.js` · `routes/manager-sales.js` 셋이 같은 답을 써야 한다.
> ⛔ 형제 브랜드(같은 소유자의 다른 브랜드)는 넣지 않는다 — 남의 브랜드 접근은 계속 404 여야 한다(반증 완료).

## 역할 계층 구조

```
System Admin (최고 관리자)
├── Brand General (브랜드 총괄)
│   └── Brand Manager (브랜드 매니저)
├── Foodcourt General (푸드코트 총괄)
│   └── Foodcourt Manager (푸드코트 매니저)
├── Restaurant Owner (레스토랑 소유자) ← NEW (재무/통계, N개 레스토랑)
└── Restaurant Admin (레스토랑 관리자)
    └── Restaurant Staff (직원)
```

---

## 1. System Admin (시스템 관리자)

### 권한
- ✅ **전체 시스템 관리**: 모든 데이터 조회/수정/삭제
- ✅ **사용자 관리**: 모든 역할의 사용자 생성/수정/삭제
- ✅ **역할 부여**: Brand General, Foodcourt General 역할 부여
- ✅ **레스토랑 관리**: 모든 레스토랑 생성/수정/삭제
- ❌ **브랜드 생성**: Brand General이 직접 생성
- ❌ **푸드코트 생성**: Foodcourt General이 직접 생성

### 주요 기능
- 사용자에게 "Brand General" 또는 "Foodcourt General" 역할 부여
- 레스토랑 생성 시 기존 브랜드/푸드코트 선택 (이미 생성된 것만)
- 전체 매출/통계 조회
- 플랜 및 구독 관리
- 시스템 프로덕트 관리 (하드웨어 상품/패키지/카테고리)
- 하드웨어 견적 관리 (견적→인보이스 발행)
- 모든 데이터 조회/수정 권한
- **7-Day Free Trial 부여** (System Admin만 가능)

### 접근 가능 페이지
- `/admin/*` (모든 관리자 페이지)
- `/restaurants/*` (모든 레스토랑)
- `/brands/*` (모든 브랜드)
- `/foodcourts/*` (모든 푸드코트)

---

## 2. Brand General (브랜드 총괄)

### 권한
- ✅ **브랜드 생성**: 자기가 직접 브랜드 생성 (시스템 관리자가 역할 부여 후)
- ✅ **자기 브랜드 관리**: 브랜드 정보(이름, 로고 등) 수정
- ✅ **매니저 초대**: Brand Manager 초대 및 관리
- ✅ **가맹점 관리**: 브랜드 소속 레스토랑 추가/관리
- ✅ **메뉴 관리**: 브랜드 표준 메뉴 설정 및 동기화
- ✅ **통합 리포트**: 전체 가맹점 통합 매출/통계
- ❌ **다른 브랜드**: 조회/수정 불가

### 주요 기능
- **브랜드 생성**: 로그인 후 처음으로 브랜드 정보 입력 (이름, 로고, 설명)
- 가맹점(레스토랑) **신규 생성** → 자동으로 자기 브랜드에 연결 (`brand_id` 자동 설정)
- Brand Manager 초대 및 관리 (Brand Manager는 Brand General과 동일 화면, 권한 분리 예정)
- 브랜드 표준 메뉴 관리
- 전체 가맹점 메뉴 동기화
- 브랜드별 통합 매출 조회
- 구독 플랜 생성 및 소속 레스토랑에 인보이스 발행

### 접근 가능 페이지
- `/pos/brand/general/dashboard`
- `/pos/manager/restaurants` (자기 브랜드 가맹점만)
- `/pos/brand/general/management` (브랜드 정보 관리)
- 공유 매니저 라우트 (`/pos/manager/*`)

### 제한 사항
- 다른 브랜드 데이터 접근 불가
- 푸드코트 기능 접근 불가
- 시스템 설정 변경 불가
- **기존 레스토랑을 자기 브랜드로 연결 불가** (System Admin만 가능)
- **Oversight Manager 배정 불가** (System Admin만 가능)
- **7-Day Trial 부여 불가** (System Admin만 가능)

---

## 3. Brand Manager (브랜드 매니저)

> **2026-10-11 (Fable 판정 `backups/fable-pending/fable-verdict-20261011-brand-manager-scope.md` · Irene «권고대로 진행해 줘»): 매니저 = 회사 직원, 브랜드는 필터.**
> - 범위: `users.brand_id` = 홈 브랜드(그대로) + `users.brand_scope_all`(1 = 홈 브랜드 소유자의 브랜드 전부) + 부분 배정 `brand_manager_brands`. 판정은 `utils/managerBrandScope.brandIdsForUser` 하나(BM 은 `managerBrandIds`) — `authenticateToken` 이 `req.user.managed_brand_ids` 로 채운다. 새 매니저 기본 = 회사 전체.
> - 회사 공용 자료(브랜드 상품·상품 레시피·재고 아이템·실사·공급업체 — `owner_user_id`)는 매니저에게 **회사(홈 브랜드 소유자) 것**으로: `requireBGScope` · `ingredients.js` 브랜드 재료 · `suppliers.js` 브랜드 목록/수정 · `requireBrandUserModule`(요금제는 소유자 것). 공급업체 **삭제**는 소유자만(종전 그대로).
> - 판매 주문은 맡은 브랜드 합쳐 보기(`sellerScope` BM 분기 · 배지 같은 범위). 발주(구매)는 다른 맡은 브랜드는 **보기만**(`buyerScope`), 쓰기는 홈 브랜드 명의.
> - 모자(`user_contexts` brand×Brand Manager)는 `brand_scope_fixed` — 범위는 회사 «전체» 칸·연결표가 아니라 **같은 주인의 내 모자 행 묶음**. **2026-12-14 (Fable 설계 `.claude/fable-design-20261214-linked-manager-company-scope.md`): 연결(기존 아이디) 매니저 = «회사 매니저» 한 장** — 같은 주인(`brands.owner_id`) 브랜드의 모자 행들 = 선택 화면 카드 1장(제목 = 회사 이름) · 들어가면 그 브랜드들을 같이(`managerBrandIds` 한 곳) · 초대도 보낸 사람×회사 묶음 1장·수락 한 번(`POST /api/context-requests/accept-group`·`decline-group`) · 메뉴 권한은 사람×회사에 하나(`syncCompanyHatPermissions`) · 이미 회사 매니저인 사람의 브랜드 추가·빼기는 주인이 바로(`PUT /api/brands/linked-managers/:userId/brands` — 대상이 주인 브랜드에 모자 1개 이상일 때만, 아니면 404) · 처음 붙일 때만 본인 수락 · 주인의 새 브랜드는 자동으로 붙지 않음 · SA 관리 화면 목록은 행 단위 그대로. 12-12 E7 «브랜드 하나 고정» 대체.
> - **2026-10-26 (Fable 설계·게이트 PASS · Irene «권고대로»): 모자(멀티아이디) 매니저의 메뉴 권한 = 그 모자 행 `user_contexts.permissions`.** 같은 7키(dashboard 항상) · NULL = 기본 `dashboard·products`(예전 행). 투영·전환 응답 모두 `services/userContexts.hatPermissions` 하나. 고치는 곳: SA 매니저/직원 상세 «매장·브랜드 접근 권한» 체크칸 · **그 브랜드 소유자(BG)** «매니저» 화면(연결 계정 행 — 권한만, 비밀번호·삭제 없음) → `PUT /api/users/:id/contexts/:contextId`(`canManageContextRowOrOwnBrandHat`). 계정(users.permissions) 값은 모자에 쓰이지 않는다.
> - **2026-11-24 (Fable 설계·게이트 PASS): 브랜드 소유자(BG)가 기존 계정을 «연결 매니저»로 초대.** 매니저 화면 «Invite existing account» → `POST /api/context-requests/invite/brand-manager`(이메일·내 브랜드 여러 개·메뉴 권한 · 브랜드마다 초대 한 장 · 남의 브랜드가 섞이면 전체 404) → 본인이 `/pos/select-context` 에서 브랜드마다 **수락**해야 모자가 생긴다(수락 때 초대한 사람이 아직 그 브랜드 소유자/SA 인지 재확인 · 아니면 409). 소유자는 자기 브랜드의 연결 매니저를 **떼기**(`DELETE /api/users/:id/contexts/:contextId`)·초대 취소도 한다. 바로 부여(초대 없이)는 여전히 SA 만 · «Request a role» 브랜드 매니저 요청 승인도 SA 만. 상세 `.claude/fable-design-20261124-brand-manager-invite.md`.
> - **2026-12-12 (Fable 설계): 아이디 또는 이메일로 초대.** 매니저 화면 단추 «기존 아이디 추가» · 초대 본문 `identifier`(옛 `email` 도 통함) · 없는 계정은 아이디·이메일 같은 문구 404 · 응답·기록에 상대 이메일 없음 · BG 의 `GET /sent` 는 수락 전 이메일을 가림(`wi•••@g•••.com`)·아이디 안 실음 · 수락·거절 알림도 이름(없으면 가린 이메일)만(`utils/inviteDisplay`). «Add New Manager» 에서 아이디만 겹치면 400 `USERNAME_IN_USE`, 서로 다른 두 계정이면 `IN_USE_CONFLICT` — 화면이 EMAIL/USERNAME 겹침을 «이 아이디를 매니저로 추가하기» 로 잇는다(친 값·브랜드·권한 그대로). 연결 매니저엔 «나중 브랜드 포함» 이 없다(지금 브랜드 전부 체크). 상세 `.claude/fable-design-20261212-existing-id-manager.md`.
> - **2026-12-22 (Fable 설계 `.claude/fable-design-20261222-linked-manager-all-brands.md`): 연결 매니저도 «회사 브랜드 전체(나중 브랜드 포함)» 를 고를 수 있다.** 매니저 화면 수정 창의 «Brand Access» 가 자체 계정과 같은 칸 · 저장 `PUT /api/brands/linked-managers/:userId/brands` 의 `brand_scope_all`. 범위의 진실은 그대로 모자 행이고, 표시(`user_contexts.company_all_owner_id` = 그 주인 id)가 있으면 주인이 새 브랜드를 만들 때 행이 자동으로 생긴다. 하나를 떼면 전체가 꺼진다. 초대는 종전대로 브랜드를 골라 보내고 본인이 수락.
> - 돈 경계 그대로: 결제 설정·은행 · 브랜드 수정/삭제 · 매니저 추가/수정 · 구독은 소유자만.
> - 메뉴 접근 키 7개(dashboard/management/products/operations/reports/communication/plans_payments) = **끔 / 보기만 / 수정까지** (2026-12-30 · Fable 설계 `.claude/fable-design-20261214-brand-manager-read-write.md`). 저장은 같은 배열 안 글자: `'products'` = 수정까지(옛 값 뜻 그대로) · `'products:view'` = 보기만 · 없음 = 끔. dashboard 는 단계 없음. 판정 = 서버 `utils/managerAccess.levelFor` · 화면 `utils/brandManagerPermissions.managerLevel`(테스트가 대조).
>   - **쓰기는 서버 강제**: `authenticateToken` → `middleware/managerWriteGate`(Brand Manager 의 쓰기 메서드만) → 경로 표 `utils/managerRouteMap`. 보기만·끔·표에 없는 주소 = 403 `MANAGER_VIEW_ONLY`. **새 쓰기 라우트를 만들면 표에 분류해야** `tests/manager-route-map.test.js`(verify-all) 가 통과한다.
>   - **매장 쪽 저장(매장 설정·예약·멤버십·고객·가져오기·현금·AI 서빙) = management 묶음** (2026-12-31). 인쇄 길(`/api/print-events`·`consolidated-print`·`print-diagnostics`·`qz-tray`·`diagnostic`·`/api/store/printer-*`)은 이 표가 막지 않는다 — 기존 역할 판정만.
>   - **보기만 메뉴의 추가·수정·삭제·저장 단추는 화면에서 숨긴다** (2026-12-31) — `hooks/useManagerAccess` 의 `canEdit(묶음)`/`canEditAny([묶음])`. 매니저가 아니면 늘 true 라 같이 쓰는 매장·총괄 화면은 그대로. 새 저장 단추는 서버 표와 **같은 묶음**으로 감싼다.
>   - 꺼진 메뉴의 **읽기(GET)는 아직 표시 전용**(3단계·미착수). 푸드코트 매니저도 표시 전용 그대로.
>   - 고르는 칸 = 공용 `components/Brand/ManagerPermissionPicker` 하나(매니저 추가·수정 · 기존 계정 초대 · SA). «보기만» 화면 안내 줄·저장 거절 안내 = `ManagerViewOnlyNotice`(MainLayout).
> - 아래 «권한/접근 가능 페이지» 목록은 옛 기록이다 — 위 규칙이 이긴다.

> **2026-10-04:** 브랜드 메뉴·카테고리·옵션 화면은 **소유자 ∪ Brand Manager**(네이티브 `users.brand_id` · 모자 `user_contexts brand×Brand Manager`)가 편집한다 — 판정 `brandScope.userCanManageBrand`.
> 결제 설정·은행 · 브랜드 수정/삭제 · 스태프 관리는 **소유자만**(BM 불가). 아래 «메뉴/가격 수정 불가» 는 이 날짜부터 브랜드 메뉴 화면에 한해 해제. 상세 `docs/MULTI_CONTEXT_LOGIN_DESIGN.md` §5.5.

### 권한
- ✅ **배정된 가맹점 관리**: Brand General이 배정한 레스토랑만 관리
- ✅ **운영 설정**: 영업시간, 프로모션 등 운영 관련 설정만
- ❌ **메뉴/가격**: 브랜드 본사에서 관리 (수정 불가)
- ❌ **가맹점 추가**: Brand General만 가능

### 주요 기능
- 배정된 가맹점 주문 관리
- 운영 설정 (영업시간, 휴무일 등)
- 재고 관리
- 가맹점별 매출 리포트

### 접근 가능 페이지
- `/brand/dashboard`
- `/brand/assigned-restaurants` (배정된 가맹점만)
- `/brand/orders`
- `/brand/reports`

### 제한 사항
- 메뉴/가격 수정 불가 (본사 통제)
- 배정되지 않은 가맹점 접근 불가
- 다른 Brand Manager 관리 불가
- **결제 설정 접근 불가 (돈 경계)** — 아래 참조

### 🔒 소유 판정과 돈 경계 (2026-09-06 확정)

**BM 은 브랜드의 "소유자"가 아니라 "소속"이다.** 소유 판정은 `users.brand_id` 로 한다
(`Number(user.brand_id) === Number(brandId)`). `brands.owner_id` 로 찾으면 BM 은 **항상 0건/403** 이다 —
2026-09-06 이전이 그 상태였고, 브랜드 메뉴 설정 탭이 통째로 빈 화면이었다.
같은 판정식을 쓰는 곳: `brands-core.js` `GET /` `GET /:id` `GET /:id/restaurants` `/franchise-map`
`GET /:id/staff` `/franchise-dashboard` · `middleware/brandScope.js` · `auth.js getManagerScope`.

⛔ **`GET /api/brands` 는 Brand 행을 통째로 돌려준다** — `payment_settings`(Stripe/PayPal)·
`bank_name/bank_account/bank_account_name`·`plan_amount/subscription_*`·`invoice_settings` 포함.
그래서 BM 에게는 **allowlist 투영**만 준다(`BM_BRAND_FIELDS`: id·name·code·description·logo_url·
owner_id·status·currency·supported_currencies·created_at·updated_at + owner(id,full_name,email) +
restaurants(id,name,status)). **exclude 목록이 아니라 allowlist** 인 이유: 나중에 Brand 에 컬럼이 늘어도
자동으로 새지 않는다(fail-closed).

**결제 설정(`/brands/:id/payment-settings` GET/PUT)은 BM 에게 403 을 유지한다 — 의도다.**
서버를 넓히는 것이 아니라 **화면을 서버에 맞춘다**: `/pos/brand/payment-settings` 는 BM 에게
라우트·사이드바 양쪽에서 막는다.

⚠ **프론트 라우트 가드는 세 겹이고 서로 다른 목록을 본다:**
1. `requiredRole` — `App.tsx` 의 `<ProtectedRoute>` 인자
2. `canAccessRoute`(`AuthContext` + `ROLE_ROUTES`) — **`ProtectedRoute` 만** 사용. 진입 차단
3. `isRouteAllowed`(`hooks/useAllowedRoutes`) — 플랜 기반 서버 목록. **사이드바 표시를 정한다**

②만 고치면 **진입은 막히는데 메뉴는 그대로 보인다**(누르면 대시보드로 튕김 — 2026-09-06 실제 사고).
거부 목록은 `dev-frontend/src/utils/roleRouteDeny.ts` **한 파일**에만 두고 ②③이 같이 읽는다.
③에서는 `skipFiltering` **앞**에 둔다. health-check 회귀
"프론트 라우트 거부목록이 진입·사이드바 두 겹에 모두 적용된다" 가 이 계약을 강제한다.

⚠ **운영 실측(2026-09-06)**: 활성 Brand Manager 4명 전원 `is_test=1`, 그중 3명은 `brand_id` 가 NULL 이라
소속을 지정하기 전에는 화면이 채워지지 않는다.

---

## 4. Foodcourt General (푸드코트 총괄)

### 권한
- ✅ **푸드코트 생성**: 자기가 직접 푸드코트 생성 (시스템 관리자가 역할 부여 후)
- ✅ **자기 푸드코트 관리**: 푸드코트 정보(이름, 위치 등) 수정
- ✅ **매니저 초대**: Foodcourt Manager 초대 및 관리
- ✅ **입점 관리**: 입점 신청 승인/거부
- ✅ **공지사항**: 입점 업체에게 공지 발송
- ✅ **인보이스 발행**: 임대료/관리비 청구
- ✅ **계약 관리**: 임대 계약 관리
- ✅ **매출 조회**: 입점 업체 매출 통계 (읽기 전용)
- ❌ **레스토랑 운영**: 메뉴/가격/주문 관리 불가

### 주요 기능
- **푸드코트 생성**: 로그인 후 처음으로 푸드코트 정보 입력 (이름, 위치, 주소)
- 입점 레스토랑 **신규 생성** → 자동으로 자기 푸드코트에 연결 (`foodcourt_id` 자동 설정)
- Foodcourt Manager 초대 및 관리 (Foodcourt Manager는 동일 화면, 권한 분리 예정)
- 공지사항 작성 및 발송
- 임대료 인보이스 자동 발행
- 문의 티켓 관리
- 입점 업체 매출 통계 조회
- 구독 플랜 생성 및 입점 레스토랑에 인보이스 발행

### 접근 가능 페이지
- `/pos/foodcourt/general/dashboard`
- `/pos/manager/restaurants` (자기 푸드코트 입점 레스토랑만)
- `/pos/foodcourt/general/management` (푸드코트 정보 관리)
- 공유 매니저 라우트 (`/pos/manager/*`)

### 제한 사항
- 입점 업체 메뉴/가격 수정 불가
- 입점 업체 주문 관리 불가
- 다른 푸드코트 데이터 접근 불가
- **기존 레스토랑을 자기 푸드코트로 연결 불가** (System Admin만 가능)
- **Oversight Manager 배정 불가** (System Admin만 가능)
- **7-Day Trial 부여 불가** (System Admin만 가능)

---

## 5. Foodcourt Manager (푸드코트 매니저)

### 권한
- ✅ **공지사항**: 공지 작성 및 발송
- ✅ **티켓 관리**: 입점 업체 문의 답변
- ✅ **입점 현황 조회**: 입점 업체 목록 및 현황
- ❌ **인보이스 발행**: Foodcourt General만 가능
- ❌ **계약 관리**: Foodcourt General만 가능

### 주요 기능
- 공지사항 작성
- 입점 업체 문의 답변
- 시설 관리 지원
- 입점 현황 조회

### 접근 가능 페이지
- `/foodcourt/dashboard`
- `/foodcourt/tenants` (조회만)
- `/foodcourt/announcements`
- `/foodcourt/tickets`

### 제한 사항
- 인보이스 발행 불가
- 계약 관리 불가
- 매출 통계 조회 제한적

---

## 6. Restaurant Owner (레스토랑 소유자) - NEW

### 권한
- ✅ **소유 레스토랑 통합 대시보드**: 여러 레스토랑의 매출/주문 통합 조회
- ✅ **레스토랑별 상세 통계**: 일/주/월/년 매출, 주문유형별, 결제수단별 분석
- ✅ **레스토랑 간 비교 통계**: 매출/주문수/평균 주문가 비교
- ✅ **주문 내역 조회**: 읽기 전용 (처리 불가)
- ✅ **인보이스 조회**: 모든 issuer의 인보이스 확인
- ✅ **인보이스 결제**: payment_model='restaurant_owner'일 때 결제 제출
- ✅ **발주 승인** (2026-06-21): 소유 레스토랑 발주를 공급처 전송 전 승인/반려 (`requirePoOwnerApproval` ON 시). 상세 `docs/PURCHASE_ORDER_SYSTEM.md §G`
- ✅ **발주 승인 예외·스위치** (2026-11-01): 승인 예외 규칙(공급업체·카테고리·품목) 쓰기와 `requirePoOwnerApproval` 스위치 변경은 **그 매장 ownership 오너·System Admin 만** — 매장 관리자는 읽기만(설정 저장 두 길에서 서버가 값 유지). 상세 `docs/PURCHASE_ORDER_SYSTEM.md §G-7`
- ❌ **메뉴 관리**: Restaurant Admin 영역
- ❌ **주문 처리**: Restaurant Admin/Staff 영역
- ❌ **직원 관리**: Restaurant Admin 영역
- ❌ **POS 터미널**: Restaurant Admin/Staff 영역
- ❌ **레스토랑 설정 변경**: Restaurant Admin 영역

### 주요 기능
- Owner는 여러 레스토랑을 소유 (N:M via restaurant_managers.relationship_type='ownership')
- Brand/Foodcourt 소속 여부와 독립적 (동시 존재 가능)
- System Admin만 Owner 계정 생성 및 레스토랑 연결 가능
- 재무/통계 전문 역할 (현장 운영은 Restaurant Admin 담당)

### 접근 가능 페이지
- `/pos/owner/dashboard` (통합 대시보드)
- `/pos/owner/restaurants` (소유 레스토랑 목록)
- `/pos/owner/po-approvals` (발주 승인 큐 - 2026-06-21)
- `/pos/owner/statistics` (비교 통계)
- `/pos/owner/orders` (주문 내역 - 읽기 전용)
- `/pos/owner/reports` (리포트)
- `/pos/owner/invoices` (인보이스)
- `/pos/profile` (프로필)

### 제한 사항
- 레스토랑 현장 운영 기능 전무 (메뉴, 주문처리, POS, 직원관리 없음)
- System Admin만 Owner에 레스토랑 연결/해제 가능
- Owner가 있다고 Brand/Foodcourt General의 감독 권한이 변하지 않음

---


**공급업체·발주 (2026-09-24, `SUPPLIER_CONTRACT_SYSTEM.md` §H-3):** 다매장 오너는 자기 이름(`owner`)으로 외부 공급업체를 등록·수정·상품 관리 → 소유 매장들이 같이 씀(매장은 보기·발주·끄기만). 발주는 소유 매장 전체 보기 + 승인/반려만, 작성·수령·재료 연결·계약 라우트는 403.

## 7. Restaurant Admin (레스토랑 관리자)

### 권한
- ✅ **자기 레스토랑 완전 관리**: 모든 설정 및 데이터
- ✅ **메뉴 관리**: 메뉴/가격 설정 (브랜드 소속 제외)
- ✅ **주문 관리**: 모든 주문 처리
- ✅ **직원 관리**: Staff 생성/수정/삭제, PIN 설정, 메뉴 권한(permissions) 설정, Staff 승격
- ✅ **연결 계정(2026-10-16)**: 이미 다른 역할로 가입한 계정을 자기 매장 직원으로 **초대**(본인 수락해야 Staff 모자) · 연결 계정의 **권한 수정·연결 해제**(자기 매장 Staff 모자만 — 이름·이메일·비밀번호는 못 고침) · 자기가 보낸 초대를 «승인» 하는 것은 불가. 상세 `docs/MULTI_CONTEXT_LOGIN_DESIGN.md §6.4.2`
- ✅ **새 매장 관리자로 기존 계정 붙이기(2026-10-29 · Fable 설계+게이트)**: 매장 추가 창 «Select existing user» — 검색 `GET /api/users/available-admins` 는 SA·BG·FG·오너만(그 외 403) · SA 는 이름·이메일 검색, 나머지는 **정확한 이메일 1건**(Restaurant Admin·Staff · 활성 · 데모 제외 · `assigned` 표시). 매장 없는 계정 = 소속 배정(종전) · **이미 다른 매장이 있는 계정 = 소속 그대로 매장 관리자 모자**(`POST /api/restaurants` `adminAction:'invite'` → `context-requests.attachRestaurantAdmin` — SA 즉시 `grantContext` · 그 외 초대 → 본인 수락, 직원 한도 검사). **구독 할인(`discount_*`)은 SA 만 저장**(매장 POST·PUT, 사용자 POST — 다른 역할 값은 무시).
  - **2026-11-30 확대(Fable 설계+게이트):** 연결 가능 역할 = RA·Staff + Brand Manager·Brand General·Foodcourt General·Foodcourt Manager·Restaurant Owner(제외: SA·Supplier·Referral Partner·데모·비활성·본인). 길은 `utils/restaurantAdminLink.linkFor` 한 곳 — 매장 없는 RA·Staff = `assign`, 그 외 = `invite`(모자 초대 · 계정 역할 그대로). 응답에 `link` 추가(`assigned` = `link==='invite'`). **BG 만** 내 브랜드(`brandIdsForUser`) Brand Manager 를 이름·이메일·아이디 일부(2글자↑ 10건)로 검색. **assign(POST)·change(PUT) 는 RA·Staff·활성·데모 아님·본인 아님만** — 그 외 400 «Use an invitation for this account»(전엔 번호만 넣으면 아무 계정이 RA 로 바뀜).
- ✅ **리포트**: 자기 레스토랑 매출/통계
- ✅ **코스트 오버라이드**: Brand 재료에 대한 My Cost 설정/수정/삭제 (원본 Brand Cost는 변경 불가)

### 소유권에 따른 차이
#### A. 독립 레스토랑 (ownership_type: 'independent')
- ✅ 메뉴/가격 완전 자유
- ✅ 모든 설정 자유

#### B. 브랜드 가맹점 (ownership_type: 'franchise')
- ❌ 메뉴/가격: 브랜드 본사에서 관리
- ✅ 운영 설정: 영업시간 등만 가능
- ✅ 주문 관리: 가능
- ✅ **코스트 오버라이드**: Brand 재료에 My Cost 설정 가능 (레시피/제품 원가에 자동 반영)

#### C. 푸드코트 입점 (ownership_type: 'foodcourt')
- ✅ 메뉴/가격: 자유
- ✅ 모든 설정: 자유
- 📬 추가 기능: 푸드코트 공지/인보이스/티켓

#### D. 브랜드 + 푸드코트 (ownership_type: 'both')
- ❌ 메뉴/가격: 브랜드 본사에서 관리
- ✅ 운영 설정만 가능
- 📬 추가 기능: 푸드코트 공지/인보이스/티켓

### 접근 가능 페이지
- `/restaurant/:id/dashboard`
- `/restaurant/:id/menu` (독립 레스토랑만 수정 가능)
- `/restaurant/:id/orders`
- `/restaurant/:id/settings`
- `/restaurant/:id/reports`
- `/restaurant/:id/announcements` (푸드코트 입점 시)
- `/restaurant/:id/invoices` (푸드코트 입점 시)
- `/restaurant/:id/tickets` (푸드코트 입점 시)

---

## 8. Restaurant Staff (직원)

### 생성 및 관리
- **생성 가능한 역할**: Restaurant Admin, System Admin
- **생성 위치**: Restaurant Admin → `/pos/staff`, System Admin → `/admin/staff`
- **필수 필드**: Username(Staff ID), Full Name, Email, PIN Code(4자리)
- **선택 필드**: Phone, Department, Company Name
- **비밀번호**: 자동 생성 (12자 강력 비밀번호), 생성 시 한 번만 표시
- **PIN 코드**: 4자리 숫자, 레스토랑 내 유니크 (POS 캐셔 전환용)

### 권한 체계 (Menu Visibility 방식)

Staff의 권한은 **메뉴 보이기/숨기기**로 제어됨. Restaurant Admin이 Staff 생성/수정 시 토글로 설정.

**항상 접근 가능 (Core Menus):**
- Dashboard
- POS Terminal
- Live Orders
- Kitchen Display
- Customer Display
- Mobile Order
- Profile

**선택적 접근 (7개 메뉴 그룹, 토글 방식):**

| 그룹 키 | 표시명 | 포함 메뉴 |
|---------|--------|----------|
| `menu_management` | Products | Menu / Categories / Options / Recipe |
| `inventory` | Stock Management | Stock Items / Inventory / Suppliers — 서버: 공급업체 쓰기(등록·수정·가격·계약)도 이 키 |
| `purchasing` | Purchase Orders | Purchase Order / Order History (수령·결제 포함) — 2026-10-22 inventory 에서 나눔, 서버 `/api/purchase-orders*` 가 이 키 · 공급업체·카탈로그 **보기**는 inventory 또는 purchasing (`docs/SUPPLIER_CONTRACT_SYSTEM.md` §H-4) |
| `marketing` | Marketing | Customers / Coupons |
| `reports` | Analytics | Reports / Activity History |
| `support` | Support | Invoices / Inquiries |
| `settings` | Settings | Store / Company / Notifications |
| `task_manage` | Tasks & Schedule | 할 일 화면의 하루 일정표 고치기 · 할 일에 보일 것 설정 · 현황(Board) 보기 · 학습 미션 만들기/닫기·누가 안 읽었나 (2026-12-22 · 현황·미션 12-23). 업무 보기·쓰기·끝내기는 이 키 없이 매장 사람 모두. 서버 `services/storeTasks/access.js` · `docs/STORE_TASKS_DESIGN.md` §5-3 |

**저장 방식**: `User.permissions` 필드에 JSON 배열 (`["menu_management", "reports"]`)

### 액션 권한 (Menu Visibility 와 별개) — `pos_counter` (2026-06-03)

메뉴 보이기와 별개로, **카운터 전용 액션 권한** `pos_counter` 가 같은 `permissions` 배열에 저장된다.

- **있음** → 결제 / 주문 취소 / 아이템 void / 현금박스 / 고객 디스플레이 / 정산 가능 (카운터/캐셔 직원).
- **없음** → **서빙 전용** 직원. Floor Plan 에서 위 카운터 액션 UI 미표시 + 백엔드 403. 주문 넣기·단계 이동·주방 프린트·품목 서빙 토글은 가능.
- **헬퍼**: 프론트 `canOperatePOS = role ∈ {System/Restaurant Admin} || permissions.includes('pos_counter')`. 백엔드 `requirePosCounter` 미들웨어(같은 식).
- **백워드 호환**: 기존 Staff 중 `process_payment`/`use_pos` 보유자는 `pos_counter` 자동 백필(현 동작 유지). 신규 Staff 기본 포함. 서빙 전용은 명시적으로 끈다.
- **서빙 뷰**: Floor Plan 3번째 탭 `Items`(아이템별 Expo 리스트). 설계 단일진실 = `docs/SERVING_VIEW_DESIGN.md`.

### 인보이스 결제 — Staff 불가 (2026-09-11)
- 서버 `routes/invoices-helpers.js checkPaymentPermission` 은 System Admin · Restaurant Admin · Restaurant Owner · Brand General/Manager · Foodcourt General/Manager 만 허용한다. **Staff 는 `pos_counter` 가 있어도 청구서 결제 불가**(결제 경로 5개 403).
- 매장 인보이스 화면(`/restaurant/:id/invoices`, Staff 도 열 수 있음)은 같은 기준으로 Staff 에게 결제 칸을 그리지 않는다(`canPayInvoices`). 조회·View 는 가능.

### 공급업체 켜기/끄기 — 구매자 권한 (2026-09-11 · `docs/SUPPLIER_CONTRACT_SYSTEM.md` §G)
- `PUT /api/external-suppliers/:id/active` — 그 외부 공급업체를 **볼 수 있는 구매자**(자기 등록 ∪ 부모 브랜드 등록)가 자기 `supplier_contracts` 행으로 끄고 켠다. 매장이 끄면 그 매장만, 브랜드가 끄면 전 매장 상속이 끊긴다.

### PIN 기반 POS 캐셔 전환
- POS 터미널 상단 "Cashier: [이름] ▼" 클릭 → PIN 입력 모달
- 4자리 PIN 입력 시 자동 인증 (`POST /api/staff/verify-pin`)
- **전체 로그인 컨텍스트 전환**: 새 JWT 토큰 발급, AuthContext 유저 교체
- 페이지 리로드 없이 즉시 전환
- 전환 후 새 유저의 메뉴 권한이 즉시 적용됨
- Restaurant Admin도 PIN이 있으면 동일하게 전환 가능

### 주요 기능
- 주문 접수 및 처리 (POS Terminal)
- POS 결제
- 라이브 주문 모니터링
- 권한에 따라 추가 메뉴 접근 (재고, 리포트 등)

### 접근 가능 페이지
- `/pos/terminal` (POS Terminal)
- `/pos/live-orders` (Live Orders)
- `/pos/kitchen-display` (Kitchen Display)
- `/pos/customer-display` (Customer Display)
- `/pos/mobile` (Mobile Order)
- `/pos/dashboard` (Dashboard)
- `/pos/profile` (Profile)
- + 권한 설정에 따른 추가 메뉴들

### Staff 승격 (Promote)
- Restaurant Admin이 Staff를 Restaurant Admin으로 승격 가능
- 승격 시 permissions 필드 초기화 (Restaurant Admin은 모든 메뉴 접근)
- 승격된 유저의 역강은 불가 (Restaurant Admin → Staff 불가)

---

## 9. Supplier Admin (공급업체 관리자) — Sprint 1 추가 (2026-04-26)

> **Supply Chain System** 도입으로 신설된 9번째 역할. SupplierCompany 사업체의 owner. Brand/Foodcourt 와 동급.

### 가입 진입점 (둘 다 지원)
- **A: System Admin Invitation** — SA가 `/pos/admin/supplier-invitations` 에서 토큰 발송 → 7일 유효 → 수신자 가입 (BG/FC 패턴 미러)
- **B: Open Signup** — Landing `/signup` 에서 "Supplier" 역할 옵션 선택 → 일반 가입

### 권한
- 자기 SupplierCompany 정보/설정/구독 조회·편집 (기본 자격)
- 자기 상품 카탈로그 CRUD (`supplier_products` 모듈)
- 자기 재고 관리 (`supplier_inventory`)
- 자기 앞으로 들어온 PO 처리 (Sprint 4: confirm/ship/reject)
- 발행한 trade invoice 조회 (Sprint 4)
- Monthly SOA 조회 (Sprint 4)
- 계약 신청 받고 승인/거절 (Sprint 2)
- 고객별 결제조건 설정 (Sprint 2: Immediate / Monthly SOA + payment_due_day)

### 접근 가능 페이지
- `/pos/supplier/dashboard`
- `/pos/supplier/products` (Sprint 1, 모듈 게이팅)
- `/pos/supplier/inventory` (Sprint 1)
- `/pos/supplier/customers` (Sprint 2)
- `/pos/supplier/contracts` (Sprint 2)
- `/pos/supplier/orders` (Sprint 4 활성)
- `/pos/supplier/trade-invoices` (Sprint 4)
- `/pos/supplier/soa` (Sprint 4)
- `/pos/supplier/company-info` / `payment-settings` / `invoice-settings` / `invoices` / `notices` / `system-inquiry`

### Plan 2-Tier
- `supplier_basic` ($149 참고) — 기본 자격 + Basic 9 모듈 (products/inventory/directory/contracts/customers/orders/shipping/trade_invoices/soa). 한도: product 100, customer 50, order 1000/mo, staff 1.
- `supplier_advanced` ($299 참고) — Basic + Advanced 4 모듈 (admin_staff/performance/activity_logs/multi_warehouse). 한도: 무제한 + staff 10.

### 제한 사항
- Restaurant POS 기능 사용 불가
- 다른 SupplierCompany 데이터 접근 불가 (IDOR 방어)
- Buyer 라우트 (/pos/suppliers/directory, /pos/purchase-orders 등) 접근 불가 (cross-role 차단)
- 활성 SupplierContract 없으면 buyer 측 발주 화면에 노출되지 않음

**상세 설계**: `docs/SUPPLY_CHAIN_SYSTEM_OVERVIEW.md` + `SELLER_PRODUCT_INVENTORY_SYSTEM.md` + `SUPPLIER_CONTRACT_SYSTEM.md` + `PURCHASE_ORDER_SYSTEM.md` + `SELLER_ORDER_MANAGEMENT_SYSTEM.md`

---

## 권한 매트릭스

| 기능 | System Admin | Brand General | Brand Manager | Foodcourt General | Foodcourt Manager | Restaurant Admin | Staff |
|------|--------------|---------------|---------------|-------------------|-------------------|------------------|-------|
| **브랜드 생성** | ❌ | ✅ (자기것) | ❌ | ❌ | ❌ | ❌ | ❌ |
| **브랜드 수정** | ✅ (모든것) | ✅ (자기것만) | ❌ | ❌ | ❌ | ❌ | ❌ |
| **가맹점 추가** | ✅ | ✅ (자기것만) | ❌ | ❌ | ❌ | ❌ | ❌ |
| **메뉴 동기화** | ✅ | ✅ (자기것만) | ❌ | ❌ | ❌ | ❌ | ❌ |
| **푸드코트 생성** | ❌ | ❌ | ❌ | ✅ (자기것) | ❌ | ❌ | ❌ |
| **입점 승인** | ✅ | ❌ | ❌ | ✅ (자기것만) | ❌ | ❌ | ❌ |
| **공지 발송** | ✅ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ |
| **인보이스 발행** | ✅ | ✅ (소속 Restaurant) | ❌ | ✅ | ❌ | ❌ | ❌ |
| **인보이스 결제** | ❌ | ✅ (SA→Brand) | ✅ (SA→Brand) | ✅ (SA→FC) | ✅ (SA→FC) | ✅ (상위→Rest) | ❌ |
| **결제 확인/거절** | ✅ (전체) | ✅ (자기 발행) | ❌ | ✅ (자기 발행) | ❌ | ❌ | ❌ |
| **티켓 답변** | ✅ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ |
| **레스토랑 메뉴 수정** | ✅ | ✅ (가맹점) | ❌ | ❌ | ❌ | ✅ (독립만) | ❌ |
| **주문 관리** | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ | ✅ |
| **매출 조회** | ✅ (전체) | ✅ (브랜드) | ✅ (배정) | ✅ (입점) | 제한적 | ✅ (자기) | 권한 필요 |
| **7-Day Trial 부여** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Staff 생성** | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **PIN 캐셔 전환** | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| **Staff 권한 설정** | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |

---

## API 권한 체크 예시

```javascript
// 미들웨어: 브랜드 관리자 권한
function canManageBrand(req, res, next) {
  const { brand_id } = req.params;
  const user = req.user;

  // System Admin은 모든 브랜드
  if (user.role === 'System Admin') return next();

  // Brand General은 자기 브랜드만
  if (user.role === 'Brand General' && user.brand_id === parseInt(brand_id)) {
    return next();
  }

  return res.status(403).json({ error: '권한 없음' });
}

// 미들웨어: 레스토랑 메뉴 수정 권한
function canEditMenu(req, res, next) {
  const { restaurant_id } = req.params;
  const user = req.user;

  // System Admin은 모든 레스토랑
  if (user.role === 'System Admin') return next();

  const restaurant = await Restaurant.findByPk(restaurant_id);

  // 브랜드 가맹점은 메뉴 수정 불가
  if (restaurant.brand_id) {
    // Brand General만 수정 가능
    if (user.role === 'Brand General' && user.brand_id === restaurant.brand_id) {
      return next();
    }
    return res.status(403).json({ error: '가맹점 메뉴는 브랜드 본사에서 관리합니다' });
  }

  // 독립 레스토랑은 Restaurant Admin만
  if (user.role === 'Restaurant Admin' && user.restaurant_id === restaurant_id) {
    return next();
  }

  return res.status(403).json({ error: '권한 없음' });
}
```

---

## 데이터 접근 제어

### 브랜드 데이터
```javascript
// Brand General: 자기 브랜드만
WHERE brand_id = user.brand_id

// Brand Manager: 배정된 레스토랑만
WHERE restaurant_id IN (assigned_restaurant_ids)
```

### 푸드코트 데이터
```javascript
// Foodcourt General/Manager: 자기 푸드코트만
WHERE foodcourt_id = user.foodcourt_id
```

### 레스토랑 데이터
```javascript
// Restaurant Admin: 자기 레스토랑만
WHERE restaurant_id = user.restaurant_id

// Brand General: 브랜드 소속 레스토랑만
WHERE brand_id = user.brand_id

// Foodcourt General: 입점 레스토랑만 (조회만)
WHERE foodcourt_id = user.foodcourt_id
```

---

## 재고 관리 (Inventory) 역할별 구조

### Brand General (브랜드 총괄) - 재고 관리

**범위:** 회사(브랜드제너럴) 단위 전체 재고 관리

| 기능 | 데이터 범위 | 설명 |
|------|------------|------|
| **Ingredients (재료)** | Product Recipe의 재료 | 브랜드와 상관없이 회사 전체 Product Recipe에 등록된 재료 |
| **General Stock (일반재고)** | 회사 전체 일반재고 | 포장재, 소모품 등 회사 전체에서 관리하는 재고 |
| **Categories (카테고리)** | 회사 전체 카테고리 | 일반재고 카테고리 (회사 단위) |
| **Suppliers (공급업체)** | 회사 전체 공급업체 | `/api/suppliers` 사용 (회사 단위) |

**주요 특징:**
- 브랜드(개별 브랜드)와 상관없이 **브랜드제너럴 회사** 단위로 재고 관리
- Product Recipe 재료 = 모든 브랜드의 제품 레시피에 사용되는 재료
- 레시피(Recipes)는 브랜드별로 관리하지만, **재고 관리는 회사 단위**

### Restaurant Admin (레스토랑 관리자) - 재고 관리

**범위:** 해당 레스토랑 단위 재고 관리

| 기능 | 데이터 범위 | 설명 |
|------|------------|------|
| **Ingredients (재료)** | 해당 레스토랑 재료 | 레스토랑에 등록된 재료 (연결된 브랜드 레시피 기반) |
| **General Stock (일반재고)** | 해당 레스토랑 일반재고 | 레스토랑 자체 일반재고 |
| **Categories (카테고리)** | 레스토랑 + 브랜드 카테고리 | 브랜드 공통 카테고리 + 레스토랑 자체 카테고리 |
| **Suppliers (공급업체)** | 해당 레스토랑 공급업체 | `/api/restaurants/:id/suppliers` 사용 |

**주요 특징:**
- **해당 레스토랑에 연결된 브랜드**의 재료/재고만 접근
- 브랜드 소속 레스토랑: 브랜드 레시피 기반 재료 사용
- 독립 레스토랑: 자체 재료/재고 관리

### API 엔드포인트 비교

| 역할 | Ingredients API | General Stock API | Categories API | Suppliers API |
|------|----------------|-------------------|----------------|---------------|
| **Brand General** | `/api/product-ingredients` | `/api/general-stock` (회사 단위) | `/api/general-stock-categories` (회사 단위) | `/api/suppliers` |
| **Restaurant Admin** | `/api/restaurants/:id/inventory` | `/api/restaurants/:id/inventory/general-stock` | `/api/restaurants/:id/general-stock-categories` | `/api/restaurants/:id/suppliers` |

### 중요: Brand vs Brand General 구분

| 용어 | 의미 | 예시 |
|------|------|------|
| **Brand General (브랜드제너럴)** | 여러 브랜드를 소유한 **회사** | "ABC 외식 그룹" |
| **Brand (브랜드)** | Brand General이 소유한 **개별 브랜드** | "스타벅스", "투썸플레이스" |

- **레시피 (Recipes):** 브랜드별로 관리 (각 브랜드마다 다른 레시피)
- **재고 관리 (Inventory):** 회사(Brand General) 단위로 통합 관리
- **공급업체 (Suppliers):** 회사(Brand General) 단위로 관리

---

## 레스토랑 관리 역할별 차이

### 페이지 구조
| 역할 | 페이지 | 비고 |
|------|--------|------|
| System Admin | `Admin/RestaurantsPage.tsx` | 기준 페이지 (모든 기능) |
| Brand General, Brand Manager, Foodcourt General, Foodcourt Manager | `Manager/RestaurantsPage.tsx` | 공유 페이지 (현재 권한 동일, 분리 예정) |

### 레스토랑 등록 시 역할별 차이

| 항목 | System Admin | Brand General, Foodcourt General (+ Manager) |
|------|:---:|:---:|
| 레스토랑 신규 생성 | ✅ | ✅ |
| Brand/Foodcourt 선택 | ✅ (드롭다운) | ❌ (자동 연결) |
| 기존 레스토랑 검색/연결 | ✅ | ❌ |
| Restaurant Admin 생성/배정 | ✅ | ✅ |
| Oversight Manager 배정 | ✅ | ❌ (자동: 자기 자신만) |
| 7-Day Free Trial | ✅ | ❌ |
| Status 직접 선택 | ❌ (Trial 체크박스) | ❌ |
| Business Registration / Tax ID | ✅ | ✅ |

### Brand/Foodcourt General 자동 연결 규칙
- Brand General이 레스토랑 생성 → `brand_id = 자기 브랜드 ID` 자동 설정
- Foodcourt General이 레스토랑 생성 → `foodcourt_id = 자기 푸드코트 ID` 자동 설정
- Brand/Foodcourt Manager도 동일 (General과 같은 화면, 권한 분리는 추후)

### Brand Manager / Foodcourt Manager 현재 상태 (2026-02-11)
- General과 **동일한 화면/권한** (사이드바, 라우트 모두 공유)
- 고객에게는 General 아이디만 제공 (Manager 아이디는 미제공)
- 권한 분리는 추후 개발 예정

### Manager 지점/브랜드 할당 (2026-04-19 v3.15)
- **Foodcourt Manager**: `users.branch_id` 컬럼으로 특정 지점 담당 저장 가능. FoodcourtStaffPage Add/Edit 모달에서 "Branch Assignment" Select (All branches / 특정 branch). JWT payload 에 branch_id 포함
- **Brand Manager**: 여러 Brand 를 소유한 Brand General 이 Manager 추가 시 "어느 Brand 에 소속시킬지" Select 필수. Manager 목록은 소유한 모든 Brand 에서 통합 조회
- **Restaurant ↔ Branch**: `restaurants.branch_id` 컬럼. Foodcourt General 이 레스토랑 생성/편집 시 Branch Select 로 지점 연결 가능

### Manager 실제 접근 enforcement (2026-04-20)
Phase A/B 의 저장만 되어있던 `branch_id`/`brand_id` 를 실제 필터로 적용. `middleware/auth.js` 에 `getManagerScope(user)` 헬퍼 추가 (scoped Manager 에만 true 반환).

**Foodcourt Manager (branch_id 지정 시)**:
- `GET /api/contracts` — unit.branch_id 매칭 계약만
- `GET /api/contracts/:id` / `PUT /api/contracts/:id` — scope 밖 403, cross-branch unit 이동 차단
- `GET /api/foodcourts/:id/units` — 본인 branch 유닛만 / POST/PUT/DELETE 도 branch 매칭 강제
- `GET /api/foodcourts/:id/branches` — 본인 branch 만
- `GET /api/invoices` + 상세/편집/삭제 — restaurant.branch_id 또는 contract.unit.branch_id 매칭만
- `GET /api/restaurants` + 상세/편집 — restaurants.branch_id 매칭 + cross-branch 이동 차단

**Brand Manager (brand_id 지정 시)**: 기존 entity_type/entity_id 필터가 이미 스코프로 동작. 별도 추가 불필요.

**정책**: `branch_id=NULL`인 Manager 는 하위호환으로 **full scope** (기존 운영 유지). NULL=all.

**검증**: 통합 테스트 8/8 pass (cross-branch 403, own 200, General regression 정상).

### Brand 권한 로직 (2026-04-19 v3.15 보안 수정)
- 기존: `req.user.brand_id === parseInt(brandId)` 단일 비교
- 변경: `brand.owner_id === req.user.id` 기반
- **이유**: Brand General 이 여러 Brand 를 소유할 수 있음. 단일 비교 시 primary 외 Brand 에 Manager 생성/수정/삭제 불가 + 타 Brand 편집 권한 우회 가능성 동시 해소
- 6개 라우트 적용 (GET/POST/PUT/DELETE staff, PUT permissions, PUT reset-password)

### Invoice 편집 권한 (2026-04-19 v3.15 보안 수정)
- PUT `/api/invoices/:id` 는 **issuer entity** (brand/foodcourt) 또는 **수신 restaurant** 소속 유저, 또는 **System Admin** 만 편집 가능
- 기존 버그: null-safe 비교 누락 (`Number(null)===Number(null)` true) 로 인해 타 엔티티가 cross-edit 가능했음 → 수정

### IDOR 일괄 수정 (2026-04-28 v3.19 미배포)

3개 도메인의 IDOR 보안 취약점 차단:

**menu.js** — 8 endpoint에 `checkRestaurantAccess` 적용. `/product/:id` 라우트는 `:id`가 product id이므로 `checkProductTenant` 별도 미들웨어 사용 (req.params.id를 restaurant id로 오인하지 않게). middleware/auth.js의 `checkRestaurantAccess` 도 query/body restaurantId까지 해결하도록 확장 — 이전엔 params 외 경로로 들어오는 IDOR 차단 못 했음.

**brand-inventory.js** — 4개 `:brandId` endpoint에 `requireBrandScope()` 적용. 인증된 누구나 임의 brand의 재고를 조회하던 IDOR 차단. SA는 god 패스, BG는 owner_id 검증.

**inventory-routes.js** — line 25에 이미 `router.use('/:restaurantId', checkRestaurantAccess)` 적용 중 (false-positive 검증 완료).

검증: RA@R5 → restaurantId=99 시도 시 403 (menu/inventory) 또는 404 (cross-brand IDOR). E2E 9/9 PASS.

### 🔐 매장 접근판정 — 어떤 게이트를 쓸 것인가 (2026-07-25 확정)

**"이 유저가 매장 X 에 접근 가능한가" 에 답하는 곳이 현재 4곳이고 규칙이 서로 다르다.** 새 라우트를 만들 때 아무거나 고르면 안 된다.

| 판정처 | 사용처 | 빠진 것 |
|---|---|---|
| `checkRestaurantAccess` | 라우트 **103개** | BG-owns-brand / FG-owns-foodcourt 폴백 **없음** |
| `userCanAccessRestaurant` | 11개 파일 (**소켓 room 인증 포함**) | Manager 역할(FM/BM) 감독 스코프 **없음** |
| 목록 인라인 WHERE (`restaurants-crud.js` GET /) | 목록 | 위 둘과 또 다른 기준 |
| `requireRestaurantScope` (2026-07-25 신설) | `/api/restaurants/:id` 계열 6곳 | 목록 규칙을 손으로 맞춘 폴백 |

**규칙**
1. `/api/restaurants/:id` 처럼 **`:id` 가 매장 id** 인 라우트 → `requireRestaurantScope('id')`. `checkRestaurantAccess` 를 쓰면 **BG/FG 정상 사용자가 403** 난다(자기 브랜드·푸드코트 매장인데도).
2. `:id` 가 **리소스 id** 인 라우트 → `checkRestaurantAccess` 를 체이닝하지 말 것(그 id 를 매장 id 로 오인). 핸들러 안에서 `userCanAccessRestaurant(req.user, 조회한행.restaurant_id)`.
3. **불변식 `list ⊆ detail`** — 목록이 보여준 매장은 상세도 열려야 한다. 깨지면 "목록엔 보이는데 클릭하면 403" 으로 매니저 콘솔이 죽는다. health-check security 에 영구 케이스 있음.
4. ⛔ **`userCanAccessRestaurant` 를 직접 느슨하게 만들지 말 것** — 소켓 room 인증이 딸려 온다.
5. 🔴 **권한판정에 `isNaN(parseInt(x))` 금지.** `parseInt('1.16e2')===1` 인데 MySQL 은 `'1.16e2'`→**116** 이라 게이트가 검사한 매장과 핸들러가 조회한 매장이 달라진다(2026-07-25 실증, 앱 전역이 뚫려 있었음). 반드시 `/^\d+$/` + 판정값으로 param 고정.

**2026-11-01 갱신 (Fable 설계+게이트 PASS 2e4b62582ef7 · `.claude/fable-design-20261101-brand-performance.md`)** — 브랜드 사람(BG·BM)에 한해 목록·게이트 두 개를 한 규칙으로 맞췄다:
- 목록(`restaurants-crud.js` GET / · GET /manager/:id) = `utils/managerBrandScope.restaurantIdsForBrandUser` = 브랜드 매장(소유 ∪ 배정 · BM 은 회사/고른 브랜드) ∪ `restaurant_managers` 행 — 🔒 `orders-crud.js` GET / 의 주문 범위와 같은 답.
- `checkRestaurantAccess` · `userCanAccessRestaurant` 둘 다 같은 브랜드 폴백(`auth.js brandScopeIncludes`)을 갖는다 → 위 표의 «BG-owns-brand 폴백 없음»·«BM 감독 스코프 없음» 은 **브랜드 쪽만 해소**(푸드코트 폴백은 그대로). 소켓 room 인증도 같이 넓어진 것은 Fable 판정에서 수용(매니저 = 회사 직원, 2026-10-11).
- 돈 경계(결제설정·은행·구독·브랜드 수정·매니저 관리)는 이 두 게이트를 쓰지 않아 그대로. health-check security «브랜드 매장 범위» 가 목록 2경로 = 브랜드 매장 · 목록 ⊆ 상세 · 남의 브랜드 403 을 상시 검사.

통합(resolver 1개 + 투영 2개)이 정석이나 **순서 엄수**: shadow 1주 → 목록+게이트 → `userCanAccessRestaurant` 도메인별(소켓 최후) → `checkRestaurantAccess` 103라우트 최후. 5번을 먼저 하면 앱 전역 권한 확대.

### 크로스테넌트 과다노출 일괄 차단 (2026-07-25, dev 미배포)

`/api/restaurants` 계열 결함 9개 차단 — 상세(88컬럼·게이트웨이 비밀키)·**익명 slug**(80컬럼)·`PATCH /:id/status`(임의 테넌트 영업정지)·`PUT /store/settings`(쓰기 비대칭)·`manager/:managerId` ×2·`table-status`(타 매장 손님 이름·전화·주문·`payment_proof`)·`categories`·`allowed-routes`·**목록 스코핑**(Supplier·Staff·RA·Owner·스코프 미배정 FG/FM 이 전 매장 수신).
목록 실측: Supplier 33→0 · RA 33→1 · Owner 33→3 · 미배정 FM 33→0 · SA/FG/BG 불변. 상세 = `DEVELOPMENT_PLAN.md` 2026-07-25 섹션.

### 로열티(멤버십)·소켓 크로스테넌트 차단 (2026-07-26, dev 미배포)

**① 멤버십 — "로그인만 확인"하던 미들웨어.** `customerSelfOrAdmin` 은 customer 토큰은 본인 검사를 하는데,
**admin 경로는 `authenticateToken` 만** 통과시켰다 → 아무 매장 직원 계정이나 `/membership/customer/:rid/:cid` ·
`/points/history/…` · `/tier/info/…` 로 **타 매장 손님의 이름·전화·이메일·포인트 이력**을 읽을 수 있었다(200 실증).
포인트 쓰기 5개(`earn/use/refund/adjust/welcome`)는 `restaurant_id` 를 **body 로 받고 소유권 검사가 없어**
타 매장 손님 포인트를 조작할 수 있었다(호출부 0건인 죽은 라우트 — 실제 적립은 `services/pointService.js` 내부 경유).
→ 읽기는 `ensureAdminRestaurantScope`(= `userCanAccessRestaurant`), 쓰기는 `requireBodyRestaurantScope`.
공개인 `GET /settings/:rid` 는 정책상 유지하되 **익명이 임의 매장에 설정 행을 만들던 것**(무인증 쓰기)을 차단.

**규칙 6 추가**: `body.restaurant_id` 를 쓰는 라우트도 게이트 대상이다. "역할만 맞으면 통과"는 스코프가 아니다.

**② 소켓 emit** — join 검증만으로는 부족(`socket.to()` 는 가입 무관하게 아무 룸에나 쏜다).
`canEmitToRestaurant` 로 emit 도 같은 기준 검증. 상세 = `docs/SOCKET_AUTH_HARDENING.md` Phase B-2.

**③ 프리픽스 마운트 표면 실측** — `check-route-guard.js` 를 그 표면까지 확장(패스 B)해 50건을 드러낸 뒤
무관한 RA·BG·FG 3신원으로 전수 라이브 호출: **무관한 신원에는 전부 401/403(실제 유출 0)**, 200 은 전부 정당한 권한
(BG=브랜드 소유주 / FG=oversight 배정)이었다. 단 그 보호의 실체가 **inventory-core 배럴 가드 + 마운트 순서**이므로,
`server.js` 라우터 마운트 순서 변경은 **보안 변경**으로 취급한다.

---

## 업데이트 이력
- 2025-11-14: 초기 문서 작성
- 2026-01-28: 재고 관리(Inventory) 역할별 구조 추가
- 2026-02-11: 7-Day Trial 권한 명시, 레스토랑 관리 역할별 차이 추가, Brand/Foodcourt General 제한사항 보강
- 2026-02-23: Staff 섹션 대폭 보강 (PIN 캐셔 전환, Menu Visibility 권한 체계, 생성/관리/승격), 권한 매트릭스 Staff 항목 추가
- 2026-03-06: 권한 매트릭스에 인보이스 결제/결제확인 행 추가, Brand General 인보이스 발행 권한 ✅로 수정
- 2026-04-19 (v3.15): Manager 지점/브랜드 할당 저장 레이어, Brand 권한 owner_id 기반으로 개편, Invoice IDOR null-safe 수정
- 2026-04-28 (v3.19 미배포): menu/brand-inventory IDOR 일괄 차단, checkRestaurantAccess 다중 소스 해결 (params/query/body)
- 2026-07-25 (dev 미배포): 매장 접근판정 게이트 선택 규칙 신설(4중화 현황 + `requireRestaurantScope`), id 정규화 우회 차단 규칙, `/api/restaurants` 계열 크로스테넌트 결함 9개 일괄 차단
- 2026-07-26 (dev 미배포): 멤버십(로열티) 손님 PII 3경로 + 포인트 쓰기 5경로 크로스테넌트 차단, 소켓 emit 방향 봉인, 프리픽스 마운트 표면 전수 라이브 실측(유출 0 확인 + 마운트 순서 의존성 명시)
