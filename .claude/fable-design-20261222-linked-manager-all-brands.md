# 연결(기존 아이디) 매니저에게도 «회사 브랜드 전체(나중 브랜드 포함)» — 설계 (Fable · 2026-12-22)

[Claude Code · Fable 설계] · 작업방 8c0b80b1 · 코드·DB 수정 없음(설계만) · 구현은 팀원(Opus) · 끝난 뒤 **Fable 게이트 1회 필수**(로그인 범위 = 보안 경계 + 운영 DB 칸 추가)
앞 설계: `fable-design-20261214-linked-manager-company-scope.md`(C1~C9) · 정찰: `plans/qmxy945yv.md`

## 0. Irene 원문 (2026-12-22 · 운영 /pos/brand/manager)

«여기에서 with MIN Cafe 아이디가 이 내용이 안나와. 다 관리해야 하는데.
Brand Access * … All company brands (including brands added later) / Selected brands only
Aidan Min은 나오는데.»

## 1. 원인 — 둘이 겹쳤다

1. **운영이 한 판 뒤다.** 운영 6.38 의 연결 계정 수정 창에는 메뉴 권한만 있다. 브랜드 체크칸은 개발 6.39(12-14 커밋 23079f30b, 미배포)에 있다.
2. **개발 6.39 에도 «All company brands (including brands added later)» 는 연결 계정에 없다.** 12-14 설계 C3·§10② 가 «나중 브랜드 자동 포함 없음» 으로 정했기 때문이다. Aidan Min(자체 계정)은 `users.brand_scope_all` 로 이 선택이 있다.

운영 실측: with MIN Cafe = users#22(본래 Restaurant Admin) · 모자 행 1개(브랜드 1 with MIN) · 주인 user 23 의 브랜드 1·2·13 · 브랜드 2·13 초대는 rejected.

## 2. 결정

- **A1 연결 매니저 수정 창에 자체 계정과 같은 «Brand Access» 칸을 쓴다.** 전체(나중 브랜드 포함) / 고른 브랜드. 같은 부품(`renderBrandAccess`)·같은 글자.
- **A2 12-14 C3 을 «주인이 전체를 고른 경우» 에 한해 바꾼다.** 주인이 «전체» 를 고르지 않은 연결 매니저는 종전 그대로(나중 브랜드 자동 포함 없음). 자동으로 넓어지는 것은 **주인이 그 사람에게 명시적으로 «전체» 를 저장했을 때만**이다. 본인 수락은 C7 그대로(이미 그 회사 매니저인 사람은 다시 수락 없음 · 처음 붙일 때만 수락).
- **A3 범위의 진실은 여전히 «실제로 가진 모자 행» 이다(C2·C3 앞 문장 유지).** «전체» 는 범위 계산을 바꾸지 않고 **행을 채우는 지시**다: 저장할 때 주인의 브랜드 전부에 행을 만들고, 주인이 브랜드를 새로 만들 때 그 행을 자동으로 더한다.
  - 까닭: 모자 행을 읽는 곳이 여럿이다(선택 화면 카드 `listContexts` · 전환 검증 · 브랜드별 매니저 목록 · 알림 받는 사람 · 인스펙션). 범위만 넓히고 행이 없으면 새 브랜드에서 «들어가지는데 목록·알림에는 없는 사람» 이 된다.
  - 그래서 **`utils/managerBrandScope.js` · `middleware/auth.js` · `projectContext` · 전환 토큰은 한 글자도 고치지 않는다.**
- **A4 «전체» 표시는 모자 행의 새 칸 `user_contexts.company_all_owner_id`(INT NULL)** — 값 = 그 지시를 내린 주인의 user id. 사람×회사 값이라 묶음의 모든 행에 같은 값(메뉴 권한과 같은 방식). **유효 조건 = `uc.company_all_owner_id = brands.owner_id`**(행의 브랜드 주인이 지금도 그 주인일 때만). 브랜드 주인이 바뀌거나 비면 표시는 저절로 무효 — 다른 회사의 «전체» 로 번지지 않는다.
  - ⛔ `users.brand_scope_all` 은 쓰지 않는다(그 사람 본 계정 칸 · 다른 회사 자격과 섞임). 새 테이블도 만들지 않는다(행이 지워지면 표시도 같이 사라져 찌꺼기가 없다).
- **A5 «전체» 묶음에서 행 하나를 떼면 «전체» 가 꺼진다**(남은 행 = 고른 브랜드). 떼어 낸 것을 다음 브랜드 생성 때 조용히 되살리지 않기 위해서다.
- **A6 초대 창은 그대로**(브랜드를 골라 초대 → 본인 수락). «전체» 는 수락 뒤 수정 창에서 켠다. 안내 글만 고친다(§4.3). 처음 붙는 사람이 «앞으로 생길 브랜드 전부» 를 한 번에 수락하는 길은 이번에 만들지 않는다.
- **A7 같이 고치는 결함:** 연결 가지 저장 순서(§4.2) — 브랜드를 모두 바꾸면 메뉴 권한이 저장되지 않던 것.
- 🔒 인쇄·KDS 보호 파일 8개 무접촉. 돈 경계(주인 전용 항목) 그대로.

## 3. 서버

### 3.1 DB — 칸 하나
- `scripts/migrate-add-user-context-company-all.js` — `migrate-add-user-context-pin.js` 와 같은 틀(SHOW COLUMNS 로 있으면 skip · `ALTER TABLE user_contexts ADD COLUMN company_all_owner_id INT NULL AFTER pin_code` · 멱등 · `process.exit` 필수 · sync --alter 안 씀). FK·인덱스 없음. 백필 없음(전부 NULL = 종전 동작).
- `scripts/migrations.registry.json` 의 `deploy` 목록에 등록(pin 마이그 옆).
- `models/UserContext.js` 에 `company_all_owner_id: { type: DataTypes.INTEGER, allowNull: true }` + 주석(뜻·유효 조건·이 문서 경로).

### 3.2 `services/userContexts.js` — 함수 3개(export) + `grantContext` 한 군데

표시를 읽고 쓰는 곳은 이 파일뿐이다. 모든 읽기는 유효 조건(행의 브랜드 `owner_id` = 칸 값)을 건다.

1. `isCompanyAll(userId, ownerId)` → boolean
   ```sql
   SELECT 1 FROM user_contexts uc JOIN brands b ON b.id = uc.entity_id
    WHERE uc.user_id = :u AND uc.entity_type = 'brand' AND uc.role = 'Brand Manager'
      AND b.owner_id = :o AND uc.company_all_owner_id = :o LIMIT 1
   ```
2. `setCompanyAll({ userId, ownerId, on, transaction })`
   - on: `UPDATE user_contexts uc JOIN brands b ON b.id = uc.entity_id SET uc.company_all_owner_id = :o WHERE uc.user_id = :u AND uc.entity_type='brand' AND uc.role='Brand Manager' AND b.owner_id = :o`
   - off: `UPDATE user_contexts SET company_all_owner_id = NULL WHERE user_id = :u AND company_all_owner_id = :o`
   - 행을 만들지는 않는다(만들기는 호출자가 `grantContext` 로).
3. `extendCompanyAllToBrand(brandId)` — 새 브랜드에 «전체» 매니저의 행을 더한다. 돌려주는 값 = 더한 user id 배열.
   - 브랜드의 `owner_id` 를 읽는다. NULL 이면 `[]`.
   - 대상: `SELECT uc.user_id, MIN(uc.id) AS home_ctx FROM user_contexts uc JOIN brands b ON b.id = uc.entity_id WHERE uc.entity_type='brand' AND uc.role='Brand Manager' AND b.owner_id = :o AND uc.company_all_owner_id = :o GROUP BY uc.user_id`
   - 사람마다: `User.findByPk` → 홈 행(`home_ctx`)의 `permissions` 를 `parsePermissions` 로 읽어 `grantContext({ target, entity_type:'brand', entity_id: brandId, role:'Brand Manager', permissions: 그 값(NULL 이면 안 넘김), grantedBy: owner_id })`. 꺼진 계정이어도 더한다(로그인은 어차피 막혀 있고, 묶음이 반쪽이 되지 않게). 실패(`ok:false`·예외)는 `console.error` 로 남기고 다음 사람으로 — 던지지 않는다.
   - 더한 사람마다 `emitContextChanged({ kind:'updated', userId, entityType:'brand', entityId: brandId, role:'Brand Manager' })`.
4. `grantContext` 브랜드 매니저 가지 — INSERT 바로 뒤에 **«전체» 이어받기** 한 군데:
   `brand.owner_id != null && await isCompanyAll(target.id, brand.owner_id)` 이면 방금 행에 `UPDATE user_contexts SET company_all_owner_id = :o WHERE user_id = :u AND entity_type='brand' AND entity_id = :e AND role='Brand Manager'`.
   → 수락·SA 바로 부여·주인의 브랜드 추가·3번 어느 길로 행이 생겨도 묶음의 표시가 한 값이 된다. 그 밖 `grantContext` 동작·메시지·돌려주는 모양은 그대로.

### 3.3 `routes/brands-core.js`

**(a) `PUT /linked-managers/:userId/brands`** — 본문에 `brand_scope_all`(boolean) 을 받는다.
- `all = (req.body.brand_scope_all === true)`.
- `all` 이면: `brand_ids` 를 보지 않는다(배열 검사·«Pick at least one» 건너뜀). `owned` = `Brand.findAll({ where: { owner_id: ownerId } })` 전부, `wanted` = 그 id 들. 0개면 404 «Brand not found».
- `all` 이 아니면: 종전 검사 그대로.
- «대상이 이 주인 브랜드에 모자 1개 이상»(404) · 꺼진 계정 400 · 데모 403 · 더하기/빼기/대기 초대 닫기 — **종전 그대로.**
- 바꾸기 전에 `wasAll = await userContexts.isCompanyAll(uid, ownerId)` 를 읽어 둔다.
- 더하기·빼기가 끝난 뒤 `await userContexts.setCompanyAll({ userId: uid, ownerId, on: all })`. (`brand_scope_all` 없이 `brand_ids` 만 온 옛 요청 = 고른 브랜드 → 표시 꺼짐. 맞는 동작이다.)
- 기록·신호 조건: `toAdd.length || toRemove.length || wasAll !== all`. 기록 글 끝에 `· all company brands: on|off`(바뀐 때만).
- 응답 `data` 에 `brand_scope_all: all` 추가. 나머지 그대로.

**(b) `GET /:id/staff` 연결 행** — `brand_scope_all: false` 고정을 실제 값으로.
- `sibRows` SQL 에 `uc.company_all_owner_id` 를 더 읽고, 사람별로 «그 값이 `brand.owner_id` 와 같은 행이 하나라도 있으면 true».
- `brand.owner_id` 가 NULL 이면 false. `managed_brand_ids`·`context_ids` 는 그대로(«전체» 면 행이 다 있으므로 저절로 전부).

**(c) `POST /`(브랜드 만들기)** — `copyAccountFieldsFromSibling` 다음 줄에
`try { await userContexts.extendCompanyAllToBrand(brand.id); } catch (e) { console.error('[brands] extendCompanyAllToBrand', e.message); }`
브랜드 만들기 자체는 이것 때문에 실패하지 않는다. SA 가 `owner_id` 를 넣어 만드는 경우도 같은 길이라 같이 덮인다.

`services/authService.js` 360(가입)은 **고치지 않는다** — 새 주인이라 «전체» 매니저가 있을 수 없다. 브랜드 주인을 바꾸는 라우트는 없다(`PUT /:id` 는 `owner_id` 를 받지 않음 · 계정 삭제는 NULL 로). 주인이 바뀌거나 비면 A4 유효 조건으로 표시가 무효가 될 뿐이다.

### 3.4 `routes/users.js` `DELETE /:id/contexts/:contextId`
- 맨 앞 SELECT 에 `company_all_owner_id` 를 더 읽는다.
- 삭제 뒤, 브랜드 매니저 모자였고 그 값이 NULL 이 아니면 `await userContexts.setCompanyAll({ userId: uid, ownerId: 그 값, on: false })`(A5).
- 판정·응답·기록 그대로. `PUT /:id/contexts/:contextId`(권한)는 무접촉.

### 3.5 인스펙션 `scripts/inspection/suites/user-contexts.js` — UC-012 (칸 없으면 UC-011 처럼 스킵)
- **UC-012a «전체 표시 매니저는 그 주인의 브랜드 전부에 표시된 모자 행을 가진다» = 0건**
  ```sql
  SELECT COUNT(*) AS c
    FROM (SELECT DISTINCT uc.user_id, b.owner_id
            FROM user_contexts uc JOIN brands b ON b.id = uc.entity_id
           WHERE uc.entity_type='brand' AND uc.role='Brand Manager' AND uc.company_all_owner_id = b.owner_id) f
    JOIN brands ob ON ob.owner_id = f.owner_id
    LEFT JOIN user_contexts h ON h.user_id = f.user_id AND h.entity_type='brand' AND h.role='Brand Manager' AND h.entity_id = ob.id
   WHERE h.id IS NULL OR h.company_all_owner_id IS NULL OR h.company_all_owner_id <> f.owner_id
  ```
  (빠진 브랜드 · 묶음 안 표시가 섞인 것 둘 다 잡는다 — 만들기 길을 놓쳤거나 누가 DB 를 손으로 고친 경우.)
- **UC-012b «표시는 브랜드 매니저 모자 행에만» = 0건**: `company_all_owner_id IS NOT NULL AND NOT (entity_type='brand' AND role='Brand Manager')`.

### 3.6 건드리지 않는 것
`utils/managerBrandScope.js` · `middleware/auth.js` · `projectContext`·전환 토큰·`listContexts`/`groupBrandHatRows` · `syncCompanyHatPermissions` · `routes/context-requests.js`(초대·수락 — 이어받기는 `grantContext` 가 한다) · `utils/demoReachableRestaurants.js` · 자체 계정 매니저 길(`saveManagerBrandScope` 등) · 🔒 보호 파일 8개.

## 4. 화면

### 4.1 `pages/Brand/BrandStaffPage.tsx` 수정 창 — 연결 가지(1092~)
- 체크칸 묶음(`isGeneral && ownedBrands.length > 1 && (<div …linkedBrands…>)`)을 지우고 그 자리에
  `{isGeneral && renderBrandAccess(editForm.brand_scope_all, editForm.brand_ids, null, (next) => setEditForm(prev => ({ ...prev, ...next })))}`
  (홈 잠금 없음 = `homeId` null · 브랜드 1개 주인이면 부품이 스스로 안 그린다). 순서: 안내 글 → Brand Access → 메뉴 권한 — 자체 계정 창과 같은 모양.
- `handleOpenEditModal` 은 이미 `brand_scope_all: !!manager.brand_scope_all` 을 채운다 — 서버가 실제 값을 주면 그대로 맞는다. 목록 «Brands» 칸도 `brandScopeLabel` 이 이미 «All brands» 로 그린다.
- 목록 합치기(320~330): 같은 사람 행을 합칠 때 `prev.brand_scope_all = prev.brand_scope_all || m.brand_scope_all` 한 줄.
- `renderBrandAccess` 본체·자체 계정 가지는 무접촉.

### 4.2 `handleUpdateManager` 연결 가지 — 순서를 바꾼다(A7)
1. 검사: `!editForm.brand_scope_all && editForm.brand_ids.length === 0` → `linkedBrandsMin` 오류.
2. **메뉴 권한 먼저**: `PUT /api/users/:id/contexts/${editingManager.context_id}`(바꾸기 전이라 이 행은 항상 있다 · 서버가 묶음 전부를 맞춘다). 실패면 오류 표시 후 끝.
3. 그다음 브랜드: `isOwnerGeneral` 이고 (`!!editingManager.brand_scope_all !== editForm.brand_scope_all` 이거나, 전체가 아닌데 고른 목록이 달라졌으면) `PUT /api/brands/linked-managers/:id/brands` 본문 `{ brand_scope_all: editForm.brand_scope_all, brand_ids: editForm.brand_scope_all ? [] : editForm.brand_ids }`. 새 행은 서버가 방금 맞춘 권한 값을 그대로 받는다. 실패면 오류를 띄우고 `fetchManagers()` 만 다시(창은 열어 둠).
4. `fetchManagers()` → 창 닫기.
`keepCtx`/`ctxForPerm`/«남은 브랜드가 모두 새로 더한 것» 가지는 지운다.

### 4.3 글자 (4언어 · `common.json`)
- 다시 쓰는 키(새 키 없음): `brandAccess` · `brandAccessHint` · `allCompanyBrands` · `selectedBrandsOnly` · `linkedBrandsMin` · `allBrands`. `linkedBrands` 키는 안 쓰게 되지만 지우지 않는다.
- 고침 `brandStaffPage.invitePerBrandHint`(초대 창 `InviteExistingManagerModal.tsx:152` 의 기본 글도 같이):
  - en «Pick the brands to start with. After they accept, you can switch them to all company brands (including brands added later) from Edit.»
  - ko «먼저 맡길 브랜드를 고르세요. 수락한 뒤 수정에서 회사 브랜드 전체(나중에 추가하는 브랜드 포함)로 바꿀 수 있습니다.»
  - zh «请先选择要负责的品牌。对方接受后，可在编辑中改为公司全部品牌（包括之后新增的品牌）。»
  - ms «Pilih jenama untuk bermula. Selepas mereka terima, anda boleh tukar kepada semua jenama syarikat (termasuk jenama yang ditambah kemudian) melalui Edit.»
- `npm run i18n:verify`.

### 4.4 SW 버전 — 프론트 변경이 다 끝난 뒤 마지막 1회. 빌드 1회.

## 5. 검증 기준 (게이트에서 볼 것)

시험 데이터: `tests/linked-manager-company.test.js` 의 임시 BG 2명·임시 브랜드·임시 대상(@example.com)을 그대로 넓힌다 — 끝에 지움. 데모·실브랜드 무접촉.

실호출(jest — 같은 파일에 이어서):
12. A 가 대상(A1·A2 모자)에게 `{ brand_scope_all: true }` → 다시 수락 없이 A3 행 생김 · 세 행 모두 `company_all_owner_id` = A · `GET /:id/staff` 연결 줄 `brand_scope_all: true`·`managed_brand_ids` 3개 · 대상 토큰 범위 3개.
13. A 가 `POST /api/brands` 로 A4 를 만든다 → 대상에게 A4 행(권한 = 묶음 값 · 표시됨) · 다음 요청부터 범위 4개. **«고른 브랜드» 인 A 의 다른 연결 매니저에게는 A4 행 0 · B 의 브랜드는 대상 범위에 0.**
14. `{ brand_scope_all: false, brand_ids: [A1] }` → 행 A1 하나 · 표시 NULL · A 가 A5 를 만들어도 행 0. `brand_scope_all` 없이 `brand_ids` 만 보내도 같은 결과(표시 꺼짐).
15. 다시 «전체» → 행 하나를 `DELETE /api/users/:id/contexts/:ctx` → 남은 행 표시 전부 NULL · 새 브랜드 만들어도 행 0.
16. «전체» 인 대상의 A2 를 임시로 B 주인으로 바꾼다(DB) → `GET B의 /:id/staff` 에서 `brand_scope_all: false` · B 가 새 브랜드를 만들어도 대상에게 행 0(다른 회사로 번지지 않음) · A 쪽 범위에서는 A2 만 빠짐.
17. B 가 A 의 매니저(B 모자 없음)에게 `{ brand_scope_all: true }` → 404 · 행 0 · 모자 0개 계정에도 404. SA 는 `owner_id` 를 넣어야 하고 없으면 400.
18. 권한: 대상 권한을 고친 뒤 «전체» 로 바꾸면 새 행도 같은 권한 · 어느 브랜드로 전환해도 `permissions` 동일.
19. «전체» 인 사람에게 SA 가 같은 주인 브랜드 모자를 `POST /users/:id/contexts` 로 바로 줘도 새 행에 표시가 붙는다(이어받기).
20. 무회귀: 같은 파일 1~11 · `brand-manager-invite` · `context-invites` · `context-requests` · `brand-manager-hat-permissions` · `user-contexts-switch` · 자체 계정 매니저 전체/부분 배정.

고장주입(방어를 빼면 실패해야 한다 · 전부 서버 — 빌드 필요 없음):
- ⓐ `extendCompanyAllToBrand` 대상 SQL 의 `uc.company_all_owner_id = :o`·`b.owner_id = :o` 를 `IS NOT NULL` 로 → 16 실패
- ⓑ `POST /` 의 `extendCompanyAllToBrand` 호출 제거 → 13 실패
- ⓒ `DELETE` 의 표시 끄기 제거 → 15 실패
- ⓓ `PUT` 의 «모자 1개 이상» 검사 제거 → 17 실패
- ⓔ 인스펙션: 임시로 «표시된 행 1개 + 같은 주인 브랜드 1개에 행 없음» 을 만들면 UC-012a 가 실패(확인 뒤 지움)

실브라우저(빌드 1회 뒤 · 임시 계정 · 개발서버):
① 연결 매니저 Edit → Aidan Min 창과 같은 «Brand Access» 칸(전체 / 고른 브랜드)이 보인다
② 전체 → Update → 목록 «All brands» · 다시 열면 전체가 골라져 있음
③ 고른 브랜드로 바꾸고 **기존 브랜드를 모두 빼고 다른 브랜드만** 고르며 메뉴 권한도 같이 바꿈 → 둘 다 저장됨(A7)
④ 대상 계정 화면: 회사 카드 브랜드 줄·범위가 바로 바뀜 · 콘솔 오류 0.

기계: 마이그 2회 실행(두 번째 skip) · `check-migration-registry` · `check-sensitive-diff`(대상으로 뜨는 게 정상) · `check-print-guard` 변경 0 · `check-design-guard` · `i18n:verify` · 인스펙션 · 빌드 1회 → `verify-all --full` 1회.

## 6. 구현 순서

0. 시작 전 `git status` — `brands-core.js`·`userContexts.js`·`BrandStaffPage.tsx`·`InviteExistingManagerModal.tsx`·`common.json` 4개에 다른 방(cbb2a649 등)의 미커밋 변경이 있다. 그 위에 덧붙이고 되돌리지 않는다. 그 방이 지금 같은 파일을 고치는 중이면 기다린다.
1. §3.1 마이그·모델·레지스트리(개발 DB 에 실행).
2. §3.2 → §3.3 → §3.4 → §3.5 + 테스트 12~20 + 고장주입 ⓐ~ⓔ.
3. §4 화면·글자 → 빌드 1회 → `verify-all --full` 1회 → 실브라우저 ①~④ → SW 버전.
4. 문서: 12-14 설계 §2 C3·§10② 에 «12-22 바뀜 → fable-design-20261222-linked-manager-all-brands.md A2» 꼬리표 · `docs/ROLES_AND_PERMISSIONS.md` §3 · `docs/DECISIONS.md` 새 줄(«연결 매니저도 주인이 고르면 회사 브랜드 전체(나중 브랜드 포함) — 행을 채우는 방식», D44 는 살아 있음 그대로) · 메모리 [[reference_brand_manager_scope_company]] · 작업기록.
5. **Fable 게이트 1회** — 넘길 것: diff 범위 · §5 숫자 · 고장주입 5건 결과 · 실브라우저 ①~④ · print-guard 결과.

## 7. 운영(with MIN Cafe)

- **운영 DB 에 손으로 쓸 것 없음.** 배포가 칸 하나를 더한다(전부 NULL = 지금과 같은 동작).
- 배포 뒤 Irene 가 할 일: 매니저 화면 → with MIN Cafe → Edit → «All company brands (including brands added later)» → Update. 그 순간 K-DINE with MIN(2)·K-DINE Noodles(13) 행이 생기고(거절된 초대와 무관 — 주인이 바로 더하는 길), 앞으로 만드는 브랜드도 자동으로 붙는다.
- 운영 반영: 다음 배포 때(6.39 의 12-14 변경과 같이 나간다).

## 8. 설계와 다른 판단이 필요해지면

즉시 멈추고 Fable 에 사실을 넘긴다 — 특히: `managerBrandScope.js`·`middleware/auth.js`·전환 토큰을 고쳐야 할 것 같을 때 · 브랜드가 만들어지거나 주인이 바뀌는 길이 §3.3(c) 밖에서 더 나올 때(그 목록을 그대로 전달) · `grantContext` 이어받기가 기존 테스트를 깨뜨릴 때 · 🔒 보호 파일을 열어야 할 때 · 새 테이블이 필요해 보일 때.

## 9. Irene 질문

**없음.** 원문이 방향을 정했다(«다 관리해야 하는데» · Aidan Min 과 같은 칸). 주인이 직접 고를 때만 켜지고, 끄면 종전 그대로라 되돌릴 수 있다.
Irene 에게 알릴 것 2가지(질문 아님): ① «전체» 를 켠 연결 매니저는 새 브랜드가 생길 때 다시 수락 없이 자동으로 맡게 된다 ② 새로 초대할 때는 여전히 브랜드를 골라 보내고, 수락 뒤 수정에서 «전체» 로 바꾼다.
