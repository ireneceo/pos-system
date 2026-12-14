# 매니저 화면에서 «이미 있는 아이디» 를 바로 붙이기 — 설계 (Fable · 2026-12-12)

[Claude Code · Fable 설계] · 개발서버 전용 · 구현은 팀원(Opus) · 끝난 뒤 Fable 게이트 1회(계정 찾기 = 보안 경계)
앞 설계: `.claude/fable-design-20261124-brand-manager-invite.md` (이 문서는 그 위에 얹는다 — 거기 D1~D6 은 그대로)

## 0. Irene 원문

> (11-24) «여기에서 기존 아이디를 추가할 수 없어? 우리 withmin1 아이디를 멀티로 GIT consulting 매니저로 연결하고 싶은데»
> (12-12) «with MIN 카페 레토랑 관리자 아이디인 withmin1을 GIT Consulting 운영매니저로 추가하려는데 왜 기존 아이디 추가 있던 거 어디갔어? 어떻게 추가를 해? 신청을 먼저 받아?»
> (12-12) «이거 너무 오랜 기간 힘들어. fable이 정확히 확인하고 바로 하게 해»

## 1. 왜 힘들었나 (코드로 확인한 것)

기능은 있다(운영 sw 6.36). 막힌 곳은 세 군데다.

1. **문이 둘인데 Irene 는 «Add Manager» 로 들어간다.** 기존 계정 붙이기는 그 옆 «Invite existing account» 단추에만 있다(`BrandStaffPage.tsx:694`). «Add New Manager» 창 안에는 그 길을 알려 주는 글이 없다.
2. **Irene 는 «아이디» 로 찾는데 기능은 «이메일» 로만 찾는다.** 초대 창은 이메일 칸뿐(`InviteExistingManagerModal.tsx`), 서버도 이메일로만 찾는다(`context-requests.js:423`).
3. **아이디가 겹치면 막다른 길.** «Add New Manager» 에서 아이디만 겹치면 «Username already in use» 로 끝난다. 초대로 잇는 단추는 이메일이 겹칠 때만 뜬다(`brands-core.js:975-988` · `BrandStaffPage.tsx:987`).

## 2. 결정

- **E1 아이디로도 초대한다.** 초대 칸 = «아이디 또는 이메일». 서버가 둘 다로 찾는다.
- **E2 «Add New Manager» 가 이미 있는 아이디·이메일을 만나면 그 자리에서 초대로 잇는다.** 친 아이디(또는 이메일)·고른 브랜드·고른 메뉴 권한을 그대로 들고 초대 창이 열린다. Irene 가 다시 칠 것 없음.
- **E3 «Add New Manager» 창 맨 위에 한 줄 길 안내** — «이미 아이디가 있는 사람이면 새로 만들지 말고 → 기존 아이디 추가».
- **E4 단추 이름을 Irene 말로.** «Invite existing account / 기존 계정 초대» → **«Add existing account / 기존 아이디 추가»**. 창 설명에 «신청을 먼저 받을 필요 없음 · 보내면 상대가 로그인해서 수락» 을 적는다.
- **E5 본인 수락은 그대로(11-24 D1).** 아이디만 알면 남의 계정에 자격을 바로 꽂는 길은 열지 않는다. 바로 부여는 시스템 관리자만.
- **E6 아이디로 초대했을 때 상대의 이메일을 알려 주지 않는다.** 수락 전까지 주인 화면에는 **이름 + 가린 이메일**(`wi•••@g•••.com`)만. 응답에도 상대 이메일·번호·역할·소속을 싣지 않는다. 수락한 뒤 «연결된 매니저» 줄에 이메일이 보이는 것은 종전 그대로(본인이 수락한 것).
  - 계정이 있는지 없는지는 지금도 «Add New Manager» 가 알려 준다(«Username already in use»). 그래서 아이디 찾기를 열어도 새로 새는 것은 없다 — 새로 막아야 하는 것은 **아이디 → 이메일** 이고 E6 이 그것이다.
  - 오타로 엉뚱한 계정을 초대하는 사고는 «대기 중» 줄의 이름을 보고 취소로 막는다(그래서 이름은 보여 준다 — 11-24 게이트가 이미 통과시킨 범위).
- **E7 «회사 브랜드 전체(나중에 추가된 브랜드 포함)» 는 연결 매니저에 만들지 않는다.** ⚠ **2026-12-14 대체** — «브랜드 하나 고정» 부분은 `fable-design-20261214-linked-manager-company-scope.md`(같은 주인 모자 묶음 = 회사 매니저 한 장)로 바뀜. «나중 브랜드 자동 포함 없음» 은 유지. 연결 자격은 브랜드 하나에 고정(`middleware/auth.js:56 brand_scope_fixed` · `managerBrandIds`)이고, 이걸 바꾸면 로그인 투영 구조를 고치는 일이다. Irene 11-29 결정도 «with MIN 하나만» 이었다. «Add New Manager» 에서 «All company brands» 를 고른 채 넘어오면 **지금 있는 브랜드 전부에 체크**만 해 준다(안내 한 줄은 종전 `invitePerBrandHint` 그대로).
- **E8 다른 회사·남의 브랜드 경계는 손대지 않는다.** 주인 판정(`brands.owner_id`)·남의 브랜드 섞이면 전체 404·데모 금지·자기 자신/SA/꺼진 계정 금지 전부 종전 코드 그대로 지난다.
- DB 구조·마이그 0 · 🔒 보호 파일 0.

## 3. 서버

### 3.1 `routes/context-requests.js` — `POST /invite/brand-manager` (대상 찾기 부분만)

지금(약 419~428줄): `email` 정규식 검사 → `User.findOne({ where: { email } })` → 없으면 404 «No account with this email».

바꿈:
- 입력: `body.identifier`(새 화면) 또는 `body.email`(옛 화면·옛 캐시 — 그대로 통함). `const raw = String(body.identifier ?? body.email ?? '').trim().slice(0, 255)`. 비었거나 3자 미만이면 400 `A username or email is required`.
- 찾기(작은 함수 `findInviteTarget(raw)` 로 이 파일 안에 둔다):
  1. 이메일 꼴(`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`)이면 `email = raw.toLowerCase()` 로 찾는다.
  2. 못 찾았거나 이메일 꼴이 아니면 `username = raw`(대소문자 변환 없음 — DB 정렬 규칙에 맡김)로 정확히 일치하는 1건.
  3. 없으면 404 **`No account with this username or email`** — 이메일·아이디 어느 쪽이든 같은 문구.
- 그 뒤 판정(자기 자신 · System Admin · 데모 · 꺼진 계정 · 브랜드별 건너뛰기 · 상한 · 트랜잭션)은 **한 줄도 고치지 않는다.**
- 기록(`logActivity`) 문구의 `${email}` → 친 글자(`raw`). 상대 이메일을 기록 문구에 새로 싣지 않는다.
- 응답: `data: { identifier: raw, results }` + **이메일 꼴로 쳤을 때만** `email: raw`(옛 화면 호환). 찾은 계정의 이메일·id·역할은 어디에도 없음.
- 매장 직원 초대 `POST /invite`(이메일 전용)는 **무접촉**.

### 3.2 `routes/context-requests.js` — `GET /sent` 의 Brand General 가지만

- BG 가 받는 행의 `email` 을 가린 값으로: 새 작은 함수 `maskEmail(e)` — 앞 2글자 + `•••` + `@` + 도메인 첫 글자 + `•••` + 마지막 `.xxx`. 이메일이 없으면 `null`.
- `full_name` 은 그대로. `username` 은 싣지 않는다(이메일로 초대한 사람에게 아이디를 알려 주지 않기 위해).
- RA 가지·SA 가지 출력은 바이트 그대로(가리지 않음 — RA 매장 직원 초대는 이메일로만 보내므로 자기가 친 값).

### 3.3 `routes/brands-core.js` — `POST /:id/staff` 겹침 검사(약 968~988줄)

`findOne({ [Op.or]: [{email},{username}] })` 한 번 → **두 번 따로**: `byEmail`, `byUsername`.

| 경우 | 상태·문구 | code |
|---|---|---|
| 이메일만 겹침, 또는 둘 다 같은 계정 | 400 · 종전 문구 | `EMAIL_IN_USE` (종전) |
| 아이디만 겹침 | 400 · `Username "x" is already in use` (종전 문구) | **`USERNAME_IN_USE`** (새) |
| 아이디는 A 계정, 이메일은 B 계정 | 400 · `Username "x" and email "y" belong to two different accounts` | `IN_USE_CONFLICT` (새 · 화면은 단추 안 띄움) |

기존 계정의 역할·소속·번호는 문구에 싣지 않는다(종전 규칙). 다른 줄 무접촉. `PUT /:id/staff/:userId` 무접촉.

### 3.4 건드리지 않는 것

`grantContext` · `alreadyHoldsContext` · `visibleRequestScope` · 수락/거절/취소 라우트 · `POST /invite`(매장) · `attachRestaurantAdmin` · `middleware/auth.js` · `utils/managerBrandScope.js` · `routes/users.js` · 메일 문구 · DB · 🔒 인쇄/KDS 보호 파일 8개(특히 `MainLayout.tsx`).

## 4. 화면

### 4.1 `components/Brand/InviteExistingManagerModal.tsx`

- 칸: `type="text"` · 라벨 `inviteIdentifier` · placeholder `withmin1 / name@example.com` 같은 실계정 말고 **`username or name@example.com`**.
- `canSend`: 이메일 정규식 → **빈칸 아님 + 3자 이상**.
- 보내는 본문: `{ identifier, brand_ids, permissions, message }`.
- props: `presetEmail` → **`presetIdentifier`** 로 이름 바꿈(잠금 동작 그대로) + **`presetBrandIds?: number[]`**(있으면 그 브랜드만 체크, 없으면 종전처럼 전부).
- 설명 글 `inviteHint` 문구 교체(아래 5절).

### 4.2 `pages/Brand/BrandStaffPage.tsx`

- 머리줄 단추 글자: `inviteExisting` 문구만 바뀜(코드 변경 없음 — 번역 파일).
- `invitePreset` 형: `{ identifier?: string; permissions?: string[]; brandIds?: number[] }`.
- `handleSubmitManager` 실패 가지: `addEmailInUse`(boolean) → **`addInUse: '' | 'email' | 'username'`**. `EMAIL_IN_USE` → 'email' · `USERNAME_IN_USE` → 'username' · 그 밖 → ''.
- «Add New Manager» 창 아래 단추(약 987줄):
  - 'email' → 종전 글(`inviteInstead`) · preset.identifier = 친 이메일
  - 'username' → 새 글(`inviteInsteadUsername`, `{{username}}`) · preset.identifier = 친 아이디
  - 둘 다 preset.permissions = 고른 권한 · preset.brandIds = `brand_scope_all ? ownedBrands 전부 : 고른 brand_ids`
- «Add New Manager» 창 **맨 위**(아이디 칸 위)에 한 줄: `addExistingHint` 글 + 글자 단추 `addExistingLink` → 창 닫고 `openInvite({ identifier: 친 아이디(있으면), permissions, brandIds })`. 공용 `Button`(variant secondary, 작은 크기) — 로컬 styled 새로 만들지 않음. 주인(isGeneral)에게만.
- 대기 초대 줄: 서버가 준 가린 이메일을 그대로 표시(코드 변경 없음). 취소 확인 글의 `{{email}}` → `inv.full_name || inv.email`.
- 그 밖(목록·수정·떼기·통계 카드) 무접촉. «Add New Manager» 창의 기존 영어 고정 글자는 이번에 손대지 않는다(지목된 것만).

### 4.3 SW 버전 — 프론트 변경이 다 끝난 뒤 마지막에 1회.

## 5. 글자 (프론트 `public/locales/{en,ko,zh,ms}/common.json`)

| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `brandStaffPage.inviteExisting` (고침) | Add existing account | 기존 아이디 추가 | 添加已有账户 | Tambah akaun sedia ada |
| `brandStaffPage.inviteTitle` (고침) | Add an existing account as a manager | 기존 아이디를 매니저로 추가 | 将已有账户添加为管理员 | Tambah akaun sedia ada sebagai pengurus |
| `brandStaffPage.inviteHint` (고침) | No request is needed first. The person keeps their own username and password. After you send this, they sign in, see the invitation and accept it for each brand. | 먼저 신청을 받을 필요 없습니다. 상대는 자기 아이디·비밀번호를 그대로 씁니다. 보내면 상대가 로그인해서 초대를 보고 브랜드마다 수락하면 매니저가 됩니다. | 无需对方先申请。对方继续使用自己的用户名和密码。发送后，对方登录即可看到邀请，并逐个品牌接受。 | Tiada permohonan diperlukan dahulu. Orang itu kekal menggunakan nama pengguna dan kata laluan sendiri. Selepas dihantar, mereka log masuk, melihat jemputan dan menerimanya bagi setiap jenama. |
| `brandStaffPage.inviteIdentifier` (새) | Username or email of the existing account | 기존 계정의 아이디 또는 이메일 | 已有账户的用户名或邮箱 | Nama pengguna atau e-mel akaun sedia ada |
| `brandStaffPage.inviteInsteadUsername` (새) | "{{username}}" already has an account — add that account as a manager | «{{username}}» 은 이미 있는 아이디입니다 — 이 아이디를 매니저로 추가하기 | “{{username}}”已有账户——将该账户添加为管理员 | "{{username}}" sudah mempunyai akaun — tambah akaun itu sebagai pengurus |
| `brandStaffPage.addExistingHint` (새) | Does this person already have a PurpleHere username (for example a restaurant admin)? Don't create a new one. | 이미 PurpleHere 아이디가 있는 사람(예: 매장 관리자)인가요? 새로 만들지 마세요. | 此人已有 PurpleHere 用户名（例如餐厅管理员）？无需新建。 | Orang ini sudah ada nama pengguna PurpleHere (contohnya pentadbir restoran)? Jangan cipta yang baharu. |
| `brandStaffPage.addExistingLink` (새) | Add the existing account | 기존 아이디 추가 | 添加已有账户 | Tambah akaun sedia ada |

`brandStaffPage.inviteEmail` 키는 남겨 둔다(안 쓰게 되지만 지우지 않음 — 옛 번들). `npm run i18n:verify` 통과.
서버 문구(영어 그대로 화면에 뜸 · 종전 방식): `No account with this username or email` · `A username or email is required` · 3.3 표.

## 6. 파일별 변경 목록

| 파일 | 변경 |
|---|---|
| `dev-backend/routes/context-requests.js` | `/invite/brand-manager` 대상 찾기(아이디·이메일) · 응답·기록 문구 · `/sent` BG 가지 이메일 가림 |
| `dev-backend/routes/brands-core.js` | `POST /:id/staff` 겹침 검사 2회 조회 + `USERNAME_IN_USE` · `IN_USE_CONFLICT` |
| `dev-backend/tests/brand-manager-invite.test.js` | 7절 사례 |
| `dev-backend/scripts/health-check.js` | security 2건 추가(7절) |
| `dev-frontend/src/components/Brand/InviteExistingManagerModal.tsx` | 아이디·이메일 칸 · presetIdentifier · presetBrandIds |
| `dev-frontend/src/pages/Brand/BrandStaffPage.tsx` | 겹침 단추 2종 · 맨 위 길 안내 · preset 전달 · 취소 확인 글 |
| `dev-frontend/public/locales/{en,ko,zh,ms}/common.json` | 5절 |
| `docs/ROLES_AND_PERMISSIONS.md` (103줄 근처) | «아이디 또는 이메일로 초대 · 수락 전 이메일 가림» 한 줄 |
| SW 버전 | 마지막에 1회 |

## 7. 검증 기준 (게이트에서 볼 것)

시험 데이터: 11-24 와 같이 **임시 BG 2명(@example.com) + 임시 브랜드 + 임시 대상 계정** — 끝에 지움. 데모·실브랜드 무접촉.

실호출(jest `brand-manager-invite.test.js`):
1. 주인이 **아이디**로 초대 → 201 · 행 생성 · 응답 본문 전체 문자열에 대상의 이메일·id 없음.
2. 그 뒤 주인의 `GET /sent` → 그 행의 `email` 이 가려져 있음(대상 이메일과 다르고 `@` 앞부분 전체를 담지 않음) · `username` 칸 없음 · `full_name` 있음.
3. 옛 본문 `{ email }` 로 초대 → 종전처럼 201 · 응답 `email` = 친 값.
4. 없는 아이디 · 없는 이메일 → 둘 다 404 · 같은 문구.
5. 아이디가 이메일 꼴인 계정을 그 아이디로 → 찾음.
6. 아이디로 초대 → 대상이 수락 → 모자 생성 · 권한 = 고른 값 · 주인 목록에 linked 줄.
7. 다른 BG 가 남의 브랜드에 아이디로 초대 → 404 «Brand not found» · 행 0.
8. 아이디로 자기 자신 · System Admin · 꺼진 계정 → 400(종전 문구).
9. 새 매니저 만들기: 아이디만 겹침 → 400 `USERNAME_IN_USE` · 이메일만 겹침 → `EMAIL_IN_USE` · 서로 다른 두 계정 → `IN_USE_CONFLICT` · 세 경우 모두 문구에 역할·브랜드·번호 없음 · 계정 생성 0.
10. 무회귀: 이 파일의 종전 사례 + `context-invites.test.js` + `context-requests.test.js` 전부 통과.

health-check `security` 추가: ⓐ 아이디만 겹침 400 + `USERNAME_IN_USE` + 역할 문구 없음 ⓑ 없는 아이디 초대 404(데모 BG 는 403 이 먼저이므로 «403 또는 404, 200/201 아님» 으로).

고장주입(방어를 빼면 테스트가 실패해야 한다 · 전부 서버 — 프론트 빌드 필요 없음):
- ⓐ `/sent` 가림 제거 → 사례 2 실패
- ⓑ 응답에 `email: target.email` 넣기 → 사례 1 실패
- ⓒ `USERNAME_IN_USE` 코드 제거 → 사례 9 실패
- ⓓ 아이디 찾기에서 주인 판정 앞뒤 순서를 바꿔 브랜드 검사 전에 404/400 이 나가게 → 사례 7 이 «Brand not found» 가 아니게 됨(순서 고정 확인)

실브라우저(빌드 1회 뒤 · 임시 BG 로): ① «Add Manager» 창 맨 위 길 안내 보임 → 누르면 초대 창 ② «Add New Manager» 에 이미 있는 아이디 + 새 이메일 → 경고 + «이 아이디를 매니저로 추가하기» → 초대 창에 아이디·브랜드·권한이 채워져 있음 → 보내기 → «대기 중» 줄에 이름 + 가린 이메일 ③ 대상 계정으로 로그인 → `/pos/select-context` 에서 수락 → 주인 목록에 «Linked account». 콘솔 오류 0.

기계: `check-sensitive-diff` · `check-print-guard` 변경 0 · `check-design-guard` · `i18n:verify` · `verify-all --full`(빌드 1회 뒤 1회).

## 8. withmin1 (운영)

- **지금 운영에 쓸 것 없음.** withmin1(22)은 11-29 부터 GIT Consulting 의 «with MIN»(브랜드 1) 매니저다 — Irene 11-29 «with MIN 하나만 · 나머지 2개 안 붙임» 그대로다. withmin1 로 로그인 → 오른쪽 위 역할 바꾸기(`/pos/select-context`)에서 with MIN 브랜드 매니저로 들어가면 된다. gitconsulting 매니저 화면 목록에도 «Linked account» 줄로 보인다.
- K-DINE with MIN(2) · K-DINE Noodles(13)까지 붙이고 싶어지면 **Irene 가 화면에서 직접**(우리가 운영 DB 에 쓰지 않는다): 오늘도 됨 — gitconsulting 로그인 → 매니저 화면 맨 위 «Invite existing account» → withmin1 의 **이메일** → 브랜드 체크 → 보내기 → withmin1 로 로그인해 브랜드마다 수락. 이번 변경이 배포되면 이메일 대신 **아이디 withmin1** 만 쳐도 되고, «Add Manager» 창에서 쳐도 그 길로 이어진다.
- 운영 반영: 다음 배포 때.

## 9. 설계와 다른 판단이 필요해지면

즉시 멈추고 Fable 에 되묻는다 — 특히: 가린 이메일로는 부족해 DB 칸(친 글자 저장)이 필요해 보일 때 · `grantContext`·수락 라우트·`middleware/auth.js`·`MainLayout.tsx` 를 고쳐야 할 것 같을 때 · «회사 브랜드 전체» 를 연결 매니저에 넣어야 할 것 같을 때 · 매장 직원 초대(`POST /invite`)까지 아이디로 열어야 할 것 같을 때.

## 10. 게이트에서 보탠 것 (Fable · 2026-12-12)

- **E6 보강 — 거절 알림.** 초대받은 사람이 거절(또는 수락)하면 주인에게 가는 알림의 «누가» 칸이 `이름 || 이메일` 이었다. 이름이 빈 계정(개발 DB 97 중 7)이 아이디 초대를 거절하면 이메일 전체가 주인에게 갔다. → `utils/inviteDisplay.js`(`maskEmail` · `inviteeNameForInviter`) 한 곳으로 옮기고, 브랜드 초대는 이름이 없으면 가린 이메일. 매장 직원 초대는 종전 그대로(주인이 이메일을 직접 친 것). 가림은 @ 앞부분 전체를 싣지 않게(2글자 이하 주소) 조임.
- **presetLocked** (구현자 추가) — 겹침에서 넘어오면 칸 잠금, 맨 위 길 안내로 오면 고칠 수 있음. 맞는 판단이라 받아들인다.
- 판정문: `.claude/fable-gate-20261212-existing-id-manager.md`
