# 연결(기존 아이디) 매니저 = «회사 매니저» 한 장 — 설계 (Fable · 2026-12-14)

[Claude Code · Fable 설계] · 작업방 cdc3d1e5 · 코드 수정 없음(설계만) · 구현은 팀원(Opus) · 끝난 뒤 **Fable 게이트 1회 필수**(로그인 투영·범위 = 보안 경계)
앞 설계: `fable-design-20261124-brand-manager-invite.md`(D1~D6) · `fable-design-20261212-existing-id-manager.md`(E1~E8) · 범위 판정 `backups/fable-pending/fable-verdict-20261011-brand-manager-scope.md`

## 0. Irene 원문 (2026-12-14)

1. «매니저를 추가했는데 왜 다른 레스토랑 관리자까지 등록돼? 브랜드제너럴이 매니저로 추가하면 그냥 브랜드매니저만 추가되는 거야.» (초대 카드가 K-DINE with MIN · K-DINE Noodles 한 장씩)
2. «브랜드매니저가 왜 레스토랑으로 들어가? 브랜드제너럴 관리페이지에 들어와야지. … Brand Manager 누르면 각 레스토랑이 아니라 그 브랜드제너럴에서 권한만큼, 브랜드 레스토랑에 맞게 열어줘야지.»
3. «브랜드제너럴인데 브랜드 선택한게 다같이 보여야 하는데 주문이 위드민만보이고 그러네. 브랜드매니저들이 어떻게 각각 다른 로그인으로 관리페이지를 나눠?? 판매한 상품을 같이 운영하고 일해야 하는데...»

## 1. 원인 — 세 말은 한 가지다

연결 매니저 자격이 **브랜드마다 따로 한 장**으로 설계돼 있다(12-12 E7 «연결 자격은 브랜드 하나 고정»).

| Irene 가 본 것 | 코드의 실제 |
|---|---|
| ① 초대가 브랜드 이름(K-DINE with MIN · K-DINE Noodles)으로 한 장씩 → «다른 레스토랑 관리자로 등록» 으로 읽힘 | `POST /invite/brand-manager` 가 브랜드마다 초대 행 1개 · 선택 화면이 행마다 카드 1개. 매장 관리자 자격은 만들어지지 않는다(코드에 그런 길 없음). «with MIN Cafe — Restaurant Admin» 은 withmin1 의 **본래 계정** 카드다 |
| ② 카드 제목이 «with MIN»(브랜드 이름) — 매장처럼 보이고, 수락하면 브랜드 수만큼 카드가 생김 | `listContexts` 가 모자 행마다 카드 · 제목 = `brands.name` |
| ③ 들어가면 주문이 with MIN 것만 | `projectContext` 가 `brand_scope_fixed` 를 붙이고 `managerBrandIds` 가 그 브랜드 하나만 돌려줌 |

12-12 E7 은 11-29 «with MIN 하나만» 을 «연결 매니저는 구조상 브랜드 하나» 로 굳혔다. 오늘 원문 3번이 그 전제를 뒤집는다 — **E7 의 «브랜드 하나 고정» 을 이 문서가 대체한다.** (10-11 판정 «매니저 = 회사 직원, 브랜드는 필터» 를 연결 매니저에도 적용하는 것이다. 그때는 모자가 «시스템 관리자만 주는 다른 회사 사람 자격» 이었고 0행이었다. 11-24 부터 브랜드 주인이 직접 붙이게 되면서 모자가 «우리 회사 매니저를 붙이는 길» 이 됐다.)

확인 못 한 것: Irene 가 «레스토랑으로 들어간다» 고 본 정확한 화면(운영 실브라우저 미측정). 코드상 브랜드 매니저 모자의 착지는 `/pos/brand/dashboard`(브랜드 관리 화면)다. → §6 실브라우저 항목 ①에서 개발서버로 착지 주소를 실측한다. 브랜드 관리 화면이 아니면 **멈추고 Fable 에 사실 전달**(이 설계의 가정이 깨짐).

## 2. 결정

- **C1 연결 매니저 = 회사 매니저 한 사람.** 한 사람이 **같은 주인(brands.owner_id)** 의 브랜드에 가진 브랜드 매니저 모자 행들은 **자격 하나**(회사 매니저)다. 선택 화면 카드 1장 · 들어가면 그 브랜드들이 **다 같이** 보인다(자체 계정 매니저와 같은 화면·같은 합쳐 보기).
- **C2 저장 구조는 그대로.** `user_contexts` 브랜드×Brand Manager 행(브랜드마다 1행)을 그대로 쓴다 — 그 행들이 «맡은 브랜드 목록» 이다. **새 테이블·새 칸·마이그·백필 0.** 뜻만 바뀐다: 행 하나 = 자격 하나 → 같은 주인의 행 묶음 = 자격 하나.
- **C3 범위 = 실제로 가진 행만.** _(2026-12-22 바뀜: 주인이 «회사 브랜드 전체» 를 고른 사람은 나중 브랜드 행이 자동으로 생긴다 → fable-design-20261222-linked-manager-all-brands.md A2)_ 들어갔을 때 보이는 브랜드 = 그 사람이 가진 모자 행 중 **지금 주인이 같은 것**. 주인의 다른 브랜드(행 없는 것)·나중에 생긴 브랜드는 **자동으로 붙지 않는다**(E7 의 «나중 브랜드 자동 포함 없음» 은 유지). 각 행은 이미 하나하나 주인이 주고 본인이 수락한 것이라 **새로 생기는 권한은 없다** — 바뀌는 것은 «한 번에 하나» → «같이» 뿐.
- **C4 다른 회사는 여전히 따로.** 주인이 다른 브랜드의 모자는 다른 카드(전환). 주인이 비어 있는 브랜드는 그 브랜드 혼자 카드 1장.
- **C5 메뉴 권한은 사람×회사에 하나.** 묶음의 모든 행이 같은 값을 갖게 쓴다(§3.4). 읽는 쪽(`projectContext`·전환 응답)은 지금처럼 들어온 행의 값 — 고치지 않는다.
- **C6 초대는 한 장, 수락도 한 번.** 초대 행은 그대로 브랜드마다 1개지만(저장 무변경) 받는 사람에게는 **보낸 사람×회사로 묶은 카드 1장**(브랜드 이름 나열) · Accept/Decline 한 번. 주인에게 가는 알림도 1건.
- **C7 이미 우리 회사 매니저인 사람의 브랜드 추가·빼기는 주인이 바로 한다(다시 수락 없음).** 본인 수락(D1·E5)은 «남의 계정에 자격을 처음 꽂을 때» 의 보호다. 이미 이 회사 매니저를 수락한 사람에게 같은 회사 브랜드를 더하는 것은 자체 계정 매니저의 «맡은 브랜드 고치기» 와 같은 일이다. 조건: 대상이 **요청한 주인의 브랜드에 모자를 1개 이상 이미 가진 사람**일 때만(아니면 404). 처음 붙이는 것은 여전히 초대 → 본인 수락.
- **C8 카드 제목 = 회사 이름.** 주인 본인의 기본 카드와 같은 규칙(`resolveDefaultLabel` 브랜드 가지: `company_name` → 없으면 브랜드 이름). 예: «◐ GIT Consulting — Brand Manager · 3 brands».
- **C9 본래 계정 카드는 그대로.** «with MIN Cafe — Restaurant Admin» 은 withmin1 계정 자체라 없애지 않는다(매장 일은 그 카드, 회사 일은 회사 카드).
- 🔒 인쇄·KDS 보호 파일 8개 **무접촉**(`MainLayout.tsx` 안 연다 — 브랜드 매니저 사이드바는 이미 브랜드 화면 묶음). 돈 경계(결제 설정·은행·브랜드 수정/삭제·매니저 관리·구독 = 주인만) 그대로.

## 3. 서버

### 3.1 범위 — `utils/managerBrandScope.js` `managerBrandIds` (한 곳)

`brand_scope_fixed` 가지를 바꾼다. 지금: `[homeRow.id]`. 바꿈:
- 주인이 비어 있으면 `[homeRow.id]`(종전).
- 아니면 `user_contexts`(user_id = user.id · entity_type='brand' · role='Brand Manager') ⋈ `brands`(owner_id = homeRow.owner_id) 의 브랜드 id 들. **매 요청 DB 에서 읽는다**(행을 떼면 다음 요청부터 빠진다).
- 결과에 home 이 없으면(있을 수 없지만 방어) `[homeRow.id]`.
- `brand_scope_all`·`brand_manager_brands` 는 여전히 읽지 않는다(그건 자체 계정 매니저 것).

파일 머리 주석의 «모자 = 그 브랜드 하나» 를 «모자 묶음 = 같은 주인의 내 모자 행 전부» 로 고친다. `middleware/auth.js` 는 **주석 한 줄만**(56줄 근처 «그 브랜드 하나» → «같은 주인의 모자 묶음 — managerBrandIds») — 투영 값·필드는 바이트 그대로. `companyOwnerIdFor`·`sellerScope`·`buyerScope`·`getManagerScope` 는 `managed_brand_ids`/홈을 읽으므로 무접촉(자체 계정 매니저와 같은 길로 들어간다).

홈 브랜드(= 토큰 ctx 의 브랜드 · `req.user.brand_id`): 발주 쓰기 명의 등 «홈» 을 쓰는 곳은 자체 계정 매니저와 같은 규칙으로 이 값을 쓴다. 회사 카드의 홈은 §3.2 에서 하나로 정한다.

### 3.2 선택 화면 목록 — `services/userContexts.js` `listContexts`

- 인자 추가 `listContexts(user, { groupBrandHats })`. **묶음은 본인 선택 화면 3곳만 켠다**(`routes/auth.js:699` · `services/authService.js:166, 957`). SA 관리 화면(`routes/users.js:1427`)은 끈 채 — 행마다 그대로(고치고 떼는 단위가 행이라).
- 켰을 때 브랜드 모자 SQL 에 `b.owner_id` · 회사 이름(`COALESCE(NULLIF(TRIM(b.company_name),''), b.name)`)을 같이 읽고 **owner_id 로 묶는다**(owner_id NULL 은 행마다 따로):
  - `entity_type:'brand'` · `role:'Brand Manager'` · **`entity_id` = 묶음에서 `uc.id` 가 가장 작은 행의 브랜드(= 홈, 항상 같은 답)** · `id` = 그 행 id
  - `label` = 홈 브랜드의 회사 이름 · `brand_ids: number[]` · `brand_names: string[]`(이름순) · `brand_count`
  - `permissions` = 홈 행 값(`hatPermissions`) · `last_used_at` = 묶음 중 가장 최근
- 전환 API(`POST /auth/switch-context`)·토큰 모양(`ctx:{t:'brand', id, r}`)·`resolveGrantedContext`·`getGrantedContextForSwitch` **무변경**. 옛 화면(캐시)이 묶음 안의 다른 브랜드 id 로 전환해도 유효하고 범위는 같다(홈만 다름).
- 전환 응답의 `context.label` 이 브랜드 이름으로 나가는 곳(`routes/auth.js` switch-context 브랜드 가지)은 회사 이름으로 맞춘다 — 같은 작은 함수(`brandCompanyLabel(brandId)`)를 `listContexts` 와 같이 쓴다.

### 3.3 초대 묶음 — `routes/context-requests.js`

- `GET /mine` `meta.invitations`: 브랜드 매니저 초대 행에 **`group`**(`bm:<created_by>:<owner_id>`) · **`company_label`**(위와 같은 회사 이름 규칙)을 더 싣는다. 행은 종전 그대로 다 내려간다(옛 화면 호환).
- 새 라우트 2개(내 초대만 · `findMyInvite` 와 같은 소유 판정):
  - `POST /context-requests/accept-group` `{ ids:number[] }` — ids 전부 **내 것 · pending · 브랜드 매니저 초대 · 같은 group** 이어야(하나라도 아니면 400, 아무것도 안 함). 행마다 **지금 `/:id/accept` 가 하는 판정·부여를 그대로**(같은 내부 함수로 뽑아 둘이 같이 쓴다 — `brandInviterStillValid` · `grantContext` · 상태 UPDATE). 행별 결과 `{id, status:'approved'|'failed', reason}` 를 돌려준다(걸린 행은 pending 으로 남아 카드에 남는다). 성공이 1개 이상이면 §3.4 권한 맞추기 1회 + **주인 알림 1건**(브랜드 이름 나열) + `emitContextChanged` 1회.
  - `POST /context-requests/decline-group` `{ ids }` — 같은 검사 · 종전 decline 을 행마다 · 주인 알림 1건.
- `/:id/accept`·`/:id/decline` 은 남긴다(옛 화면 · 매장 초대). 뽑아낸 함수 말고는 동작 무변경.
- `POST /invite/brand-manager`: 저장 무변경. 응답·기록 무변경. (메일은 이미 한 통.)
- `GET /sent`(BG 가지): 행에 `user_key`(대상별로 같은 불투명 값 — 초대 행 id 중 최소값이면 충분, **대상 user id·아이디는 싣지 않는다** — 12-12 E6 유지)를 더해 화면이 사람당 한 줄로 묶게.

### 3.4 권한은 사람×회사 하나 — 쓰는 곳 3군데를 한 함수로

`services/userContexts.js` 에 `syncCompanyHatPermissions({ userId, ownerId, permissions, transaction })` — 그 사람의 그 주인 브랜드 모자 행 전부의 `permissions` 를 같은 값으로. 부르는 곳:
1. `PUT /api/users/:id/contexts/:contextId`(브랜드 매니저 모자일 때만 · 판정 `canManageContextRowOrOwnBrandHat` 그대로) — 그 행을 고친 뒤 같은 주인의 형제 행에도. SA 화면에서 고쳐도 같다.
2. `accept-group` — 이번에 수락한 초대의 권한 값을 묶음 전체에(**주인이 마지막에 정한 값이 이긴다**. 초대 값은 주인이 보낼 때 정규화된 값이고, 수락 순간 주인 자격을 다시 본다).
3. §3.5 브랜드 추가 — 새 행은 묶음의 지금 값을 그대로 받는다.

주인이 NULL 인 브랜드는 맞출 형제가 없다(그 행만).

### 3.5 맡은 브랜드 고치기(주인이 바로) — 새 라우트 1개

`PUT /api/brands/linked-managers/:userId/brands` `{ brand_ids:number[] }` · `authenticateToken` + Brand General(또는 SA 는 `owner_id` 를 본문으로) · 데모 계정 403.
- `brand_ids` 는 전부 **요청자 소유**(하나라도 아니면 전체 404 «Brand not found» — 초대와 같은 규칙) · 1개 이상(0개 = 떼기는 종전 «떼기» 로).
- 대상이 요청자 소유 브랜드에 모자를 **지금 1개 이상** 가져야 한다. 아니면 **404 «Manager not found»**(존재 여부 안 흘림). 꺼진 계정 400.
- 더할 것: `grantContext`(쓰기 봉인 그대로 · permissions = 묶음의 지금 값 · grantedBy = 요청자) · 뺄 것: 지금 `DELETE /api/users/:id/contexts/:contextId` 가 쓰는 삭제 함수 그대로. 한 트랜잭션.
- 그 브랜드에 걸려 있던 이 사람의 pending 초대는 `cancelled` 로 닫는다(이중 방지).
- `logActivity` 1건(더한/뺀 브랜드 이름) · `emitContextChanged`(대상 화면이 카드·범위를 다시 읽게).
- 응답에 대상 이메일·id 밖 정보 추가 없음(이미 연결된 사람이라 이름·이메일은 종전 목록에 보인다).

### 3.6 주인의 매니저 목록 — `routes/brands-core.js` `GET /:id/staff`

연결 행(linked=true)에 **`managed_brand_ids` = 그 사람이 이 주인 브랜드에 가진 모자 전부**(지금은 `[이 브랜드]` 고정) · `context_ids`(브랜드→행 id) 를 싣는다. 그 밖 무접촉.

### 3.7 건드리지 않는 것

`projectContext` 의 값 · 전환 토큰 · `grantContext` 내부 · `alreadyHoldsContext` · 매장 초대(`POST /invite`·`attachRestaurantAdmin`) · `sellerScope`/`buyerScope` · 자체 계정 매니저 경로(`saveManagerBrandScope` 등) · DB · 🔒 보호 파일 8개.

## 4. 화면

### 4.1 선택 화면 `pages/ContextSelect/ContextSelectPage.tsx`
- 회사 카드: 제목 = `label`(회사 이름) — 역할 «Brand Manager» · 아래 작은 글 = 브랜드 이름 나열(3개 넘으면 «첫 2개 +N»). 누르면 종전 전환 그대로(entity_id = 홈) → `/pos/brand/dashboard`.
- 초대: `group` 이 같은 행을 **카드 1장**으로. 제목 = `company_label` · «Brand manager · invited by … · Brands: K-DINE with MIN, K-DINE Noodles · 5 menu(s)» · Accept/Decline 한 번(→ accept-group / decline-group). 이미 그 회사 카드가 있으면 설명 한 줄 «Adds these brands to your {{company}} manager access.» · `group` 없는 초대(매장)는 종전 그대로.
- View(초대 상세)도 묶음 기준(브랜드 목록 + 메뉴 권한).

### 4.2 머리줄 전환기·알림 진입
- `HeaderContextSwitcher.tsx:186` — 지금 카드 찾기를 `entity_id === user.brand_id` → **`brand_ids` 에 `user.brand_id` 가 있으면**(없으면 종전 비교).
- `NotificationEntryPage.tsx`·`ContextFollowGate.tsx` 의 브랜드 카드 찾기도 같은 식(`brand_ids` 포함).
- `NotificationToaster` «초대받음» 은 묶음이라도 1번만(서버가 emit 1회).

### 4.3 주인 매니저 화면 `pages/Brand/BrandStaffPage.tsx`
- 연결 매니저는 **사람당 한 줄**(지금은 브랜드마다 한 줄) · 브랜드 칩 나열 · «Linked account» 꼬리표 그대로.
- 수정 창(연결 계정): 메뉴 권한(종전) + **맡은 브랜드 체크칸**(내 브랜드 목록 · 1개 이상) → 저장 = 권한 `PUT contexts/:contextId`(홈 행 하나로 보내면 서버가 맞춘다) + 브랜드 `PUT linked-managers/:userId/brands`. 안내 글 `linkedHint` 의 «for this brand» → «for your brands».
- 떼기: 사람 단위(그 사람의 내 브랜드 모자 전부 — 종전 DELETE 를 행마다. 확인 창에 브랜드 이름 나열).
- 대기 초대: `user_key` 로 사람당 한 줄 · 취소도 그 사람 것 한 번에(종전 DELETE 를 행마다).
- `InviteExistingManagerModal`: 설명 글의 «accept it for each brand» → «accept once». 이미 연결된 사람을 다시 초대하려 하면 서버가 브랜드마다 «이미 가짐»/새 초대를 가르는 종전 동작 그대로(수락은 한 번).
- 공용 부품만(DataTable·Button·Modal) · 로컬 styled 새로 만들지 않음.

### 4.4 글자 (4언어 en→ko→zh→ms · `auth.json` context.* · `common.json` brandStaffPage.*)
새 키: 카드 브랜드 줄(`context.card.brands` «{{names}}» / `context.card.brandsMore` «{{names}} +{{count}}»), 초대 묶음 줄(`context.invite.brandsLine` «Brands: {{names}}»), 추가 안내(`context.invite.addsToCompany`), 매니저 화면(`brandStaffPage.linkedBrands` «Brands this manager works on», `brandStaffPage.linkedBrandsMin` «Pick at least one brand»). 고침: `inviteHint`(한 번 수락), `linkedHint`. `npm run i18n:verify`.

### 4.5 SW 버전 — 프론트 변경이 다 끝난 뒤 마지막 1회.

## 5. 같은 날 다른 설계와의 관계 — `fable-design-20261214-brand-manager-read-write.md`(작업방 cbb2a649, 멈춤)

- **순서: 이 설계(범위·묶음) 먼저 → 그 다음 «보기만/수정까지».** 둘 다 `BrandStaffPage`·`InviteExistingManagerModal`·`services/userContexts.js`·`middleware/auth.js` BM 구간을 만진다 — 동시에 하지 않는다(한 솔루션 한 방).
- 충돌 없음: 그 설계의 쓰기 게이트는 `req.user.permissions`(= 들어온 모자 행 값)를 읽는다 — 이 설계가 묶음의 값을 하나로 맞추므로 어느 브랜드로 들어와도 같은 판정이 된다.
- 그 설계가 이어받을 것 3가지(그 문서 구현 때 반영): ① 연결 매니저 권한 저장은 **행 하나가 아니라 회사 묶음**(§3.4 함수 경유) ② 새 쓰기 라우트 3개(`accept-group`·`decline-group` = `self` · `PUT /brands/linked-managers/:userId/brands` = `pass`(주인 전용))를 경로 표에 분류 ③ 공용 권한 고르기 부품이 들어갈 자리에 «맡은 브랜드» 체크칸이 같은 수정 창에 있다.

## 6. 검증 기준 (게이트에서 볼 것)

시험 데이터: 임시 BG 2명(@example.com) + 임시 브랜드(A 주인 3개 · B 주인 1개) + 임시 대상 계정(본래 역할 Restaurant Admin) — 끝에 지움. 데모·실브랜드 무접촉.

실호출(jest — `tests/brand-manager-invite.test.js` 를 넓히거나 `tests/linked-manager-company.test.js`):
1. A 가 대상을 브랜드 2개로 초대 → 대상 `GET /mine` 초대 2행이 **같은 group** · `company_label` 있음.
2. `accept-group` → 모자 2행 · 대상의 선택 목록(묶음 켬)에 **회사 카드 1장**(`brand_ids` 2개 · label = 회사 이름) · A 에게 간 알림 **1건**.
3. 그 카드로 전환한 토큰: `managed_brand_ids` = 2개 · 판매 주문 목록이 두 브랜드 것을 같이 · **A 의 세 번째 브랜드(모자 없음) 것은 0건 · B 브랜드 것 0건.**
4. B 도 대상을 자기 브랜드로 초대·수락 → 카드 **2장**(A 회사 · B 회사) · A 카드로 들어가면 B 브랜드 안 보임(반대도).
5. A 가 `PUT linked-managers/:id/brands` 로 세 번째 브랜드 추가 → 다시 수락 없이 다음 요청부터 3개 · 하나 빼면 2개 · 0개는 400.
6. A 가 **모자가 하나도 없는 계정**에 5번을 부르면 404 · 모자 0 · **B 가 A 의 매니저에게** 부르면 404 · A 가 B 브랜드 id 를 섞으면 전체 404.
7. 권한: A 가 한 행의 권한을 고치면 형제 행도 같은 값 · 어느 브랜드 id 로 전환해도 `permissions` 동일.
8. 묶음 안 한 행을 떼면 그 브랜드만 빠지고 세션은 산다(홈 행을 떼면 `X-Context-Fallback` — 종전 동작 · 다시 고르면 남은 브랜드로).
9. 브랜드 주인이 바뀐 행(임시로 owner_id 변경): 옛 회사 카드에서 빠지고 그 브랜드는 새 주인 쪽 카드로(새 주인에 다른 모자가 없으면 혼자 1장).
10. `accept-group` 에 남의 초대 id·매장 초대 id·다른 group id 를 섞으면 400 · 부여 0.
11. 무회귀: SA 화면 목록(`GET /users/:id/contexts`)은 **행마다 그대로** · `/:id/accept` 단건 · 매장 초대 · 자체 계정 매니저(전체/부분 배정) 범위 · `context-invites`·`context-requests`·`brand-manager-hat-permissions` 기존 테스트 전부.

health-check `security` 상시 추가: ⓐ 연결 매니저 토큰이 모자 없는 같은 주인 브랜드의 자료를 못 봄 ⓑ 6번의 404 2건.

고장주입(방어를 빼면 실패해야 한다 · 전부 서버 — 빌드 필요 없음):
- ⓐ `managerBrandIds` 묶음 SQL 에서 `owner_id` 조건 제거 → 4번 실패(B 브랜드가 섞임)
- ⓑ 같은 SQL 에서 `user_contexts` 조인을 «주인의 브랜드 전부» 로 바꿈 → 3번 실패(세 번째 브랜드가 보임)
- ⓒ 3.5 의 «모자 1개 이상» 검사 제거 → 6번 실패
- ⓓ `accept-group` 의 group 일치 검사 제거 → 10번 실패

실브라우저(빌드 1회 뒤 · 임시 계정으로):
① **착지 실측** — 대상(본래 Restaurant Admin)으로 로그인 → 회사 카드 누름 → 주소가 `/pos/brand/dashboard` 이고 사이드바가 브랜드 화면 묶음(매장 화면 아님) · 판매 주문에 두 브랜드가 같이. **다르면 멈추고 Fable 에 화면·주소를 그대로 전달.**
② 초대 2개가 카드 1장 · Accept 한 번 · 회사 카드 1장 생김
③ 주인 매니저 화면: 사람당 한 줄 · 브랜드 체크 바꿔 저장 → 대상 화면에 바로 반영
④ 머리줄 전환기에 지금 카드가 회사 이름으로 표시. 콘솔 오류 0.

기계: `check-sensitive-diff`(대상으로 뜨는 게 정상) · `check-print-guard` 변경 0 · `check-design-guard` · `i18n:verify` · 빌드 1회 → `verify-all --full` 1회.

## 7. 구현 순서

1. 서버 §3.1(범위) + 테스트 3·4·9 + 고장주입 ⓐⓑ.
2. §3.2 목록 묶음 · §3.4 권한 맞추기 · §3.3 초대 묶음 · §3.5 브랜드 고치기 · §3.6 목록 + 나머지 테스트·고장주입 ⓒⓓ + health-check.
3. 화면 §4 전부 → 빌드 1회 → `verify-all --full` 1회 → 실브라우저 ①~④ → SW 버전 마지막.
4. `docs/ROLES_AND_PERMISSIONS.md` §3 갱신(«모자 = 그 브랜드 하나 고정» 줄 → «같은 주인의 모자 묶음 = 회사 매니저 한 장 · 브랜드 추가·빼기는 주인이 바로 · 처음 붙일 때만 본인 수락») · `docs/MULTI_CONTEXT_LOGIN_DESIGN.md` §5.4/§5.5 한 줄 · 12-12 문서 E7 에 «12-14 대체» 꼬리표 · 메모리 [[reference_brand_manager_scope_company]] · 작업기록.
5. **Fable 게이트 1회** — 넘길 것: diff 범위 · §6 숫자 · 고장주입 4건 결과 · 실브라우저 ① 착지 주소 · print-guard 결과.

## 8. 운영(withmin1)

- **운영 DB 에 쓸 것 없음.** withmin1 의 모자(with MIN)와 대기 초대 2장(K-DINE with MIN · K-DINE Noodles)은 그대로 둔다. 배포 뒤: withmin1 로그인 → 초대가 «GIT Consulting» 카드 **1장** → Accept 한 번 → «GIT Consulting — Brand Manager» 카드 1장으로 세 브랜드를 같이 본다. 권한은 오늘 초대에 고른 값(5개 메뉴)으로 세 브랜드가 맞춰진다.
- 배포 전에 지금 화면에서 두 장을 따로 수락해 둬도 된다 — 배포 뒤 자동으로 카드 1장·같이 보기가 된다(행은 같은 것).
- 운영 반영: 다음 배포 때. 운영 값(브랜드 1·2·13 의 주인이 같은지 · withmin1 모자 권한 값)은 이번에 **확인 못 함** — 배포 전 점검 때 읽기 전용으로 1회 본다(주인이 다르면 카드가 갈린다).

## 9. 설계와 다른 판단이 필요해지면

즉시 멈추고 Fable 에 사실을 넘긴다 — 특히: `projectContext`/전환 토큰 모양을 고쳐야 할 것 같을 때 · `MainLayout.tsx` 등 🔒 보호 파일을 열어야 할 때 · `managed_brand_ids` 가 아니라 `brand_id === x` 로 직접 비교하는 판정처가 새로 나와 연결 매니저만 한 브랜드로 남을 때(그 목록을 그대로 전달) · 묶음의 «홈» 이 달라져 발주 명의가 문제될 때 · 실브라우저 ①의 착지가 브랜드 관리 화면이 아닐 때 · DB 칸이 필요해 보일 때.

## 10. Irene 질문

**없음.** 방향은 오늘 원문 세 줄이 이미 정했다(브랜드 매니저만 · 브랜드 관리 화면 · 고른 브랜드를 같이). 새 DB 구조·옛 자격 삭제·되돌리기 어려운 선택이 없다(행은 그대로, 읽는 법만 바뀜 — 되돌리면 종전 그대로).
Irene 에게 알릴 것 2가지(질문 아님): ① 이미 회사 매니저인 사람에게 브랜드를 더할 때는 다시 수락을 받지 않는다(C7 — 처음 붙일 때만 수락) ② _(2026-12-22 바뀜 → fable-design-20261222-linked-manager-all-brands.md A2)_ 주인의 브랜드가 나중에 새로 생겨도 연결 매니저에게 자동으로 붙지 않는다(주인이 매니저 화면에서 체크).
