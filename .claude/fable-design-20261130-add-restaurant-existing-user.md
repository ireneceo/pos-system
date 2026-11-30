# Fable 설계 판정 — 새 매장 추가 «Existing User» 로 기존 계정 연결 (2026-11-30)

[Claude Code · Fable] 코드 읽기만 함(변경 0). 실호출·실브라우저 확인은 하지 않았다 — 아래 «검증» 이 그 몫이다.

## 1. 왜 안 나왔나 (원인 확정)

| 겉모습 | 원인 | 근거 |
|---|---|---|
| «minky» 를 쳐도 0건 | BG/FG/오너는 «정확한 이메일 1건» 만 찾는다(2026-10-29 판정) | `routes/users.js` available-admins — 이메일 꼴이 아니면 바로 `[]` |
| 전체 이메일을 쳐도 0건 | 찾는 역할이 `Restaurant Admin`·`Staff` 뿐인데 이 계정은 **Brand Manager** | 같은 곳 `baseWhere` · 운영 users.id 65 |
| 안내가 틀림 | «No Restaurant Admin or Staff account with this email» — 계정은 있는데 «없다» 로 읽힘 | `emailOnlyEmpty` |
| 세로 빈칸 | 툴바용 `flex: 0 0 180px` 이 세로 칸에서 높이 180px 로 먹힘 | `Manager/RestaurantsPage.tsx` L443 (팀원이 이미 처리 중) |

즉 10월 판정은 «매장 계정(RA·Staff)» 만 다뤘고, **브랜드 쪽 사람을 매장 관리자로 붙이는 경우가 빠져 있었다.** 같은 신고가 되풀이된 이유다.

## 2. 판정

### 2-1. 연결을 허용한다 — 길은 «매장 관리자 모자 초대 → 본인 수락» 하나

- RA·Staff 가 아닌 계정은 **절대 assign 하지 않는다.** assign 은 `users.role = 'Restaurant Admin'`, `restaurant_id = 새 매장` 으로 계정 자체를 덮어쓴다(`restaurants-crud.js` L1302). Brand Manager 에게 하면 브랜드 관리자 자격이 사라진다.
- 대신 지금 있는 초대 길을 그대로 쓴다: `adminAction='invite'` → commit 뒤 `attachRestaurantAdmin` → BG/FG/오너 = 초대(본인이 수락해야 붙음) · System Admin = 바로 부여. 계정의 역할·소속은 그대로이고 매장 관리자 모자만 한 장 더 생긴다.
- 새 테이블·새 쓰기 경로 없음. 쓰기는 지금처럼 `userContexts.grantContext` 한 곳.
- 이 사람(id 65)이 이미 Brand Manager 인 채로 매장 10 의 Staff 모자를 쓰고 있으므로, «다른 역할 계정 + 매장 모자» 는 운영에서 이미 도는 조합이다.

### 2-2. 어느 역할까지

- **연결 가능:** Restaurant Admin · Staff(지금과 같음) + **Brand Manager · Brand General · Foodcourt General · Foodcourt Manager · Restaurant Owner** (모두 초대 길).
- **제외:** System Admin(직원 초대 `/invite` 와 같은 원칙) · Supplier Admin/Staff · Referral Partner(다른 업종 계정 — 요청이 오면 그때 연다) · 데모 · 비활성 · 본인.
- 길 고르는 규칙은 서버 한 곳에서: `RA·Staff 이고 restaurant_id 없음 → assign`, **그 외 전부 → invite**. 응답에 `link: 'assign' | 'invite'` 를 싣고, 화면 세 곳이 이미 읽는 `assigned` 는 `link === 'invite'` 와 같은 값으로 같이 준다(화면 분기 코드 무변경).

### 2-3. 검색 정책

- **남의 계정: 정확한 이메일 유지.** 부분 검색을 열면 BG 가 플랫폼 전체 계정을 훑을 수 있다. 10월 판정 그대로.
- **내 브랜드 사람: 부분 검색 허용 (BG 만).** «내 브랜드의 Brand Manager»(본래 소속 `users.brand_id` + 브랜드 매니저 모자 보유자)는 이미 BG 가 직원 화면에서 보는 사람이라 이름·이메일·아이디 부분 검색을 열어도 새로 새는 것이 없다. Irene 이 «minky» 만 치고 결과를 기대한 것이 이 경우다.
  - «내 브랜드» 는 `utils/managerBrandScope.js` `brandIdsForUser` 로만 잡는다(소유 ∪ 배정 · 형제 브랜드 금지). 새 범위 SQL 을 쓰지 않는다.
  - 2글자 이상, 최대 10건. 이메일 꼴이 완성되면 종전의 «정확한 이메일 1건» 결과와 합쳐 중복 제거.
- FG·오너는 이번엔 정확한 이메일만(역할 확대는 똑같이 적용). 부분 검색은 요청이 오면 같은 방식으로.
- System Admin: 부분 검색 그대로 + 역할 확대 적용.

### 2-4. 화면 안내 (영어 기준 · 4언어 모두)

- 칸 아래 고정 도움말: «Type a name to find your brand managers, or the full email address of any other account.» (FG·오너 화면은 «Type the full email address.» 유지)
- 0건: «No account found. Check the full email address — or choose "Create new" to make a new admin.»
- 초대 길 계정을 골랐을 때(지금 `inviteNote` 자리): «This person keeps their current role. They will get an invitation and become this restaurant's admin once they accept.»
- 저장 뒤: 응답 `adminInvite.status` 가 `invited` 면 «Invitation sent to {email}», `failed` 면 매장은 만들어졌고 초대만 실패했다는 것과 사유를 그대로 보여 준다(조용히 넘기지 않는다).
- 결과 줄의 역할 표기(`email • role`)는 유지.

### 2-5. 어느 화면

- 서버 한 곳(available-admins + POST /restaurants)을 고치므로 **Manager · Admin · Owner 세 화면 모두** 역할 확대가 적용된다.
- 문구 교체는 세 화면 공통. 부분 검색 도움말은 Manager(BG) 화면만.
- 세로 빈칸은 같은 `DropdownContainer` 를 모달에서 쓰는 곳이 Admin·Owner 에도 있는지 실브라우저로 재 보고 있으면 같이 고친다.

## 3. 🔴 같이 막아야 할 것 (코드 읽기에서 발견 — 실호출 미확인)

`POST /restaurants` 의 `adminAction='assign'` 에는 **역할·데모·비활성·본인 검사가 없다** (`restaurants-crud.js` L1155-1171: 계정 존재와 `restaurant_id` 없음만 본다). 그리고 L1302 가 그 계정을 `Restaurant Admin` 으로 덮어쓴다.
→ 매장을 만들 수 있는 계정이 `adminUserId` 에 번호만 넣으면, 매장이 없는 **어떤 계정이든**(Brand Manager · 다른 Brand General · System Admin 포함) 동의 없이 자기 새 매장의 Restaurant Admin 으로 바꿀 수 있어 보인다. 화면은 이 길을 안 보내지만 서버는 받는다.

막는 방법(이번 작업에 포함): assign 은 `role ∈ {Restaurant Admin, Staff}` · 활성 · 데모 아님 · 본인 아님일 때만. 그 외는 400 «Use an invitation for this account». invite 쪽은 «RA·Staff 만» · «restaurant_id 있어야 함» 두 조건을 2-2 규칙으로 바꾸되, **미배정 RA·Staff 는 invite 가 아니라 assign** 이라는 구분은 남긴다.

개발서버에서 먼저 실호출로 재현(데모 BG → 시험 계정 번호로 assign)해 사실인지 확인하고, 사실이면 운영에 같은 구멍이 열려 있다는 뜻이므로 보고에 따로 한 줄 올린다.

## 4. 구현 범위 (설계 외 추가 금지)

1. `routes/users.js` available-admins — 역할 확대, `link` 필드, BG 내 브랜드 사람 부분 검색.
2. `routes/restaurants-crud.js` — assign 가드, invite 조건 변경. `attachRestaurantAdmin`·`userContexts`·수락 라우트는 **무변경**(이미 역할을 가리지 않는다).
3. 세 화면 — 문구, 저장 뒤 초대 결과 표시, 빈칸. 4언어 번역 키.
4. `scripts/health-check.js` — 아래 검증 항목을 기존 available-admins·invite 묶음(L2600~)에 추가.
- 🔒 인쇄·KDS 보호 파일 무접촉. DB 구조 변경 없음. 마이그 없음.

## 5. 검증 (보안 경계 변경 = gate 대상 · 끝난 뒤 Fable 검증 1회)

실호출(개발서버 · 데모/시험 계정만):
1. BG 가 자기 브랜드 Brand Manager 를 이름 일부로 검색 → 나옴 · `link='invite'`.
2. BG 가 **남의 브랜드** Brand Manager 를 이름 일부로 검색 → 0건. 정확한 이메일 → 1건(`invite`).
3. System Admin·데모·비활성·Supplier 계정의 정확한 이메일 → 0건.
4. BG 가 Brand Manager 를 골라 매장 생성 → 매장 생김 · `adminInvite.status='invited'` · 대상의 `role`·`brand_id`·`restaurant_id` **그대로** · 모자 행은 아직 없음.
5. 대상이 수락 → 매장 × Restaurant Admin 모자 1행 · 그 모자로 전환해 새 매장 관리 화면이 열림 · 원래 Brand Manager 화면으로 되돌아가도 정상.
6. 거절 → 모자 없음 · 매장은 관리자 없이 남음(화면에 그렇게 보이는지).
7. assign 에 Brand Manager·System Admin 번호 직접 넣기 → 400 · 대상 계정 무변경. 미배정 RA 는 종전대로 assign 성공.
8. FG·오너 화면에서 같은 흐름 1회씩.

고장주입(반증): ① assign 역할 가드를 빼면 7번이 실패하는지 ② 내 브랜드 범위 조건을 빼면 2번이 실패하는지.
실브라우저: 세 화면 모달에서 검색 칸 빈칸 없음(높이 측정) · 0건/선택/저장 뒤 문구 · 폰 폭.
기계 게이트: 프론트 변경을 다 끝낸 뒤 build 1회 → `verify-all --full` 1회 · `check-sensitive-diff.js`.

## 6. 운영의 이 건(minky3018@gmail.com)

배포 전에는 화면으로 연결할 길이 없다. 배포 뒤 BG(help@gitconsulting.group)가 매장을 만들며 «minky» 로 찾아 고르면 초대가 가고, 본인이 수락하면 붙는다. 운영 데이터를 손으로 고치지 않는다.
