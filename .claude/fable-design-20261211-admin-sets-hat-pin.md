# [Claude Code · Fable 설계] 매장 관리자·시스템 관리자가 연결(모자) 관리자의 매장 PIN 을 «새로 정하기»

- 날짜: 2026-12-11 · 작성: Fable(리더) · 구현: Opus(팀원) · 코드 미수정(설계만)
- 발단(Irene 원문): «왜 aiden 이 누들 ioi 몰에 추가 관리자로 들어갔는데 핀번호 세팅이 안되지?» · «나도 관리자니까 나도 세팅 가능하잖아? 개발은 했고, 이제 버튼 나온다는 거지?» · (선택지 ② + 조건 «PIN 값은 보이지 않게 «새로 정하기»만, 누가 바꿨는지 기록») «권고대로 진행해 줘.»
- 이 문서는 `.claude/fable-design-20261113-hat-admin-pin.md` §2.4-2(«모자 PIN 은 본인만 + System Admin»)·§2.7(«연결 관리자 행은 본인 줄만 Set PIN») 을 **바꾼다**. 그 밖(§2.2 조회 한 곳 · §2.3 토큰 · §2.4-1 PIN 세션은 다른 자격으로 못 넘어감 · §2.4-3 겹침 금지)은 그대로다.

---

## 0. Irene 두 번째 질문에 대한 답 (그대로 전달)

**«개발은 했고, 이제 버튼 나온다는 거지?» — 아직 아닙니다.** 지금 있는 단추는 «연결 관리자 본인이 자기 PIN 을 정하는 것»(Set my PIN) 하나뿐이고, 다른 관리자가 정해 주는 단추는 이 설계로 새로 만듭니다. 개발서버에서 만들고 검증한 뒤 다음 배포 때 운영에 나옵니다.
그 전에 Aidan 이 직접 하는 길은 지금도 열려 있습니다: 이메일·아이디로 로그인 → 매장 고르기에서 K-DINE Noodles → Staff 화면 자기 줄 «Set my PIN».

---

## 1. 누가 누구의 PIN 을 정할 수 있나

| | 내용 |
|---|---|
| 정하는 사람 A | **그 매장의 Restaurant Admin** — 본래 관리자든 연결(모자) 관리자든 같다. 판정은 `req.user.role === 'Restaurant Admin'` 이고 `req.user.restaurant_id` 가 대상 행의 매장과 같음(모자를 쓴 세션은 투영으로 이 두 값이 그 매장 것이 된다) |
| 정하는 사람 B | **System Admin** — 어느 매장이든 |
| 세션 조건 | **비밀번호(이메일·아이디)로 들어온 세션만.** PIN 으로 들어온 세션(`req.authMethod === 'pin'`)은 403 |
| 대상 | `user_contexts` 에서 `entity_type='restaurant'` · `role='Restaurant Admin'` 인 행 하나(= 그 매장의 연결 관리자) |
| 할 수 있는 것 | **새 PIN 으로 바꾸기(4자리 숫자)만.** 지금 PIN 을 보는 길은 없다(서버가 값을 내려보내지 않는 것 그대로). 지우기(null)는 본인 경로에만 남긴다 |

**안 되는 사람(전부 404 — 행이 있는지도 알려 주지 않음):** Staff(직원 관리 권한이 있어도) · 다른 매장 관리자 · Brand General/Manager · Foodcourt General/Manager · Restaurant Owner · Supplier.
- Staff 를 막는 이유: 관리자 PIN 을 정할 수 있으면 그 PIN 으로 관리자로 들어올 수 있다 = 스스로 권한을 올리는 길.
- 브랜드·푸드코트·오너를 넣지 않는 이유: Irene 이 고른 범위가 «매장 관리자·시스템 관리자». 브랜드 주인은 그 매장 관리자 모자로 바꿔 들어가면 A 로서 할 수 있다(지금 운영 29 의 gitconsulting 이 그 경우).

**이번 범위 밖:** 연결 «직원»(Staff 모자)의 PIN · 본래 계정 PIN(기존 직원 수정 화면 그대로) · 브랜드/오너 모자(PIN 자체가 없음).

**이 변경으로 생기는 일(Fable 판단):** 같은 매장 관리자끼리는 서로의 PIN 을 새로 정할 수 있게 된다. 권한은 늘지 않는다(둘 다 이미 그 매장 전체 권한 · PIN 세션은 매장 바꾸기·본래 계정으로 못 넘어감 — 11-13 설계 §2.4-1). 남는 위험은 «남의 이름으로 들어가 한 일이 그 사람 이름으로 찍힌다» 하나이고, 그래서 **누가 누구 PIN 을 언제 바꿨는지 기록**이 조건이다(§4). 당사자는 언제든 자기 PIN 을 다시 정할 수 있다.

---

## 2. 서버

### 2.1 새 경로 1개
`PUT /api/users/:id/contexts/:contextId/pin` 본문 `{ pin_code: "1234" }` — `routes/users.js`, 기존 `PUT/DELETE /:id/contexts/:contextId` 바로 옆(같은 주소 규칙 · 같은 404 규칙). `demoProtection` 은 붙이지 않는다(옆 두 경로와 같음).

### 2.2 검사 순서 (이 순서 그대로)
1. `authenticateToken`
2. `req.authMethod === 'pin'` → **403 `PIN_SESSION`** (본문·행을 읽기 전에)
3. `:id`·`:contextId` 정규화(`userContexts.normalizeEntityId`) 실패 → 400 `Invalid id`
4. 행 읽기: `SELECT id, user_id, entity_type, entity_id, role FROM user_contexts WHERE id = :c AND user_id = :u`
5. 행이 없거나 `canSetContextPin(req.user, row)` 가 거짓 → **404 `Context not found`**
6. `pin_code` 가 `/^\d{4}$/` 아님(null·빈 값 포함) → 400 `VALIDATION_ERROR`
7. 대상 사람(`users.id = :u`)이 없거나 `is_active === false` → 400 `TARGET_INACTIVE`
8. 쓰기 = `storePin.setHatPin(...)`(§2.4) — 겹치면 **400 `PIN_IN_USE`**(누구 것인지 말하지 않음)
9. 200 `{ success: true, data: { has_pin: true }, message: 'PIN saved' }` — 응답에 PIN 값 없음

### 2.3 판정 함수 — 새로 하나, 기존 것은 넓히지 않는다
```js
// 연결 관리자 PIN 을 «새로 정할» 수 있나 — 이 경로만 쓴다.
function canSetContextPin(reqUser, row) {
  if (!reqUser || !row) return false;
  if (row.entity_type !== 'restaurant' || row.role !== 'Restaurant Admin') return false;
  if (reqUser.role === 'System Admin') return true;
  if (reqUser.role !== 'Restaurant Admin') return false;
  const rid = userContexts.normalizeEntityId(reqUser.restaurant_id);
  return !!rid && Number(row.entity_id) === rid;
}
```
⛔ `canManageContextRow`·`canManageContextRowOrOwnBrandHat` 는 **한 글자도 고치지 않는다.** 거기에 관리자 모자를 넣으면 매장 관리자가 다른 관리자의 모자를 떼거나 권한을 고칠 수 있게 된다(그건 여전히 System Admin 만).

### 2.4 쓰기 한 곳 — `utils/storePin.js` 에 `setHatPin` 추가
`setHatPin({ contextRow, pin, actor: { id, username, full_name, role }, by: 'self'|'admin', req })`
- 한 트랜잭션 안에서: `isPinTaken(매장, pin, { exceptContextId: row.id, transaction })` → 겹치면 `{ ok:false, code:'PIN_IN_USE' }` → `user_contexts.pin_code` 갱신 → **기록 행 쓰기(§4)**. 기록 쓰기가 실패하면 **PIN 도 되돌린다**(기록이 조건이므로 `logActivity`/`createLog` 의 «실패해도 조용히 넘어감» 을 쓰지 않고 `ActivityLog.create(..., { transaction })` 를 직접).
- `pin === null`(지우기)도 이 함수가 처리한다 — 본인 경로만 null 을 넘긴다.
- **본인 경로(`PUT /api/auth/context-pin`)도 쓰기 부분을 이 함수로 바꾼다.** 검사(모자 상태 · PIN 세션 403 · 역할 · 4자리/null)·응답은 지금과 바이트 동일, 달라지는 것은 «기록이 남는다» 하나. 이유: 관리자가 바꾼 뒤 본인이 다시 바꾼 것이 기록에 없으면 «마지막으로 누가 바꿨나» 를 알 수 없다.
- `isPinTaken`·`findStorePinHolder` 는 고치지 않는다.

### 2.5 건드리지 않는 것
`GET /api/users?include_contexts=1` 응답(이미 `linked_admin`·`has_pin`·`is_self`·`context_id` 가 있고 PIN 값은 null) · `services/userContexts.listContexts`(매장 고르기와 같이 쓰는 모양 — `has_pin` 을 더하지 않는다) · `routes/staff.js` verify-pin · `middleware/auth.js`.

---

## 3. 화면

### 3.1 매장 관리자 — `StaffPage.tsx` 연결 관리자 줄
- 조건 `staff.linkedAdmin && !staff.isSelf && staff.contextId != null && user?.role === 'Restaurant Admin'` 이면 줄 끝에 `IconButton` «Set new PIN»(PIN 이 있든 없든 같은 글자 · `data-testid="staff-set-linked-admin-pin"`).
- 본인 줄은 지금 그대로 «Set my PIN / Change my PIN» → `/api/auth/context-pin`.
- 창은 **지금 있는 «My PIN» 모달을 그대로 쓴다**(새 모달 금지). 상태에 «누구 것인가»(null = 내 것, 아니면 그 줄) 하나만 더해 제목·설명·보낼 주소를 가른다.
  - 제목: «Set new PIN for {{name}}»
  - 설명: «Enter a new 4-digit PIN for this admin at this store. Their current PIN stops working. This change is recorded with your name.»
  - 입력 칸·저장 단추·오류 자리 = 지금 것(`type="password"` · 숫자 4자리).
  - 오류: `PIN_IN_USE` → 지금 문구 재사용 · `PIN_SESSION` → 새 문구 «You signed in with a PIN. Sign in with your email or username to set a PIN.» · 그 밖 → 지금 «Could not save the PIN».
  - 성공 → 창 닫고 `fetchStaff()`(PIN 칸이 `****` 로).
- PIN 칸은 지금처럼 `****` / `—` 만.
- 연결 꼬리표 설명 `staffPage.linkedAdminHint` 의 «Only they can set their own PIN here.» 는 이제 틀린 말 → «Restaurant admin linked from another store.» 로 고친다(4개 언어).

### 3.2 시스템 관리자 — `components/Admin/UserContextsSection.tsx`
- System Admin 은 매장 Staff 화면에서 연결 줄을 받지 않는다(서버가 Restaurant Admin 에게만 준다). 그 구조는 바꾸지 않는다.
- 시스템 관리자의 사용자 관리 창 안 «연결 매장» 목록에서, **매장 × Restaurant Admin** 줄에만 «Set new PIN» 단추(떼기 단추 옆 · 공용 Button/IconButton). 누르면 공용 `Modal` 로 위와 같은 입력 1칸 → 같은 경로.
- PIN 있음/없음 표시는 넣지 않는다(목록 모양을 안 바꾸기 위해).

### 3.3 문구
새 키는 `staff.json`(매장 화면)과 UserContextsSection 이 쓰는 이름공간에 4개 언어(en/ko/zh/ms). `staff.json`·`StaffPage.tsx` 에는 다른 일의 미커밋 변경이 있으니 **해당 키·해당 줄만** 더하고 고친다. 장식 이모지 금지 · RA 표준 부품만.

---

## 4. 기록

`activity_logs` 1행(관리자 경로·본인 경로 공통, `setHatPin` 안에서):

| 칸 | 값 |
|---|---|
| `restaurant_id` | 그 매장 |
| `user_id` · `username` · `full_name` | **바꾼 사람** |
| `action_type` | `update` |
| `entity_type` | `user_context` |
| `entity_id` | 대상 사람 users.id |
| `entity_name` | 대상 사람 이름(없으면 아이디·이메일) |
| `description` | `Store PIN set for Restaurant Admin context of restaurant #R, user #U (by admin)` / `(by self)` / 지우기는 `Store PIN removed … (by self)` |
| `changes` | `{ field:'pin_code', context_id, target_user_id, by:'admin'|'self', actor_role, had_pin_before:true|false, has_pin_after:true|false }` |
| `ip_address` · `user_agent` | 요청 것 |

⛔ **PIN 값은 어디에도 적지 않는다** — 새 값·옛 값 모두, description·changes·서버 콘솔 출력 전부.
당사자에게 알림(메일·푸시)은 보내지 않는다 — 새 발송 경로를 만들지 않는다.

---

## 5. 구현 범위 (이 밖은 손대지 않는다)

백엔드: `utils/storePin.js`(`setHatPin`) · `routes/users.js`(`canSetContextPin` + 새 경로) · `routes/auth.js`(본인 경로의 쓰기 부분만 `setHatPin` 으로 · 주석 «본인만» 갱신) · `scripts/health-check.js`(새 시험 함수 하나 — 기존 시험·다른 일의 미커밋 줄은 건드리지 않음)
프론트: `StaffPage.tsx` · `components/Admin/UserContextsSection.tsx` · locales 4개 언어
문서: `docs/MULTI_CONTEXT_LOGIN_DESIGN.md` 에 «연결 관리자 PIN 을 정하는 사람» 한 단락(이 문서 가리킴)
DB 구조 변경 없음 · 마이그레이션 없음.

---

## 6. 검증 (공용 기준 `gate` — 권한 경계 변경. 끝난 뒤 Fable 검증 1회)

### 6.1 실호출 (데모 매장만 · 시험 계정은 `@example.com` · 끝나면 지움) — health-check `security` 에 상시 시험으로
1. 매장 A 본래 관리자(비밀번호 토큰) → A 의 연결 관리자 X 행 PIN 정하기 200 → `verify-pin`(A, 그 PIN) 이 X · Restaurant Admin · 매장 A 로 들어옴
2. 매장 A **연결** 관리자(모자로 전환한 토큰)가 다른 연결 관리자 행 → 200
3. System Admin → 200
4. PIN 으로 들어온 관리자 토큰 → 403 `PIN_SESSION`, PIN 그대로
5. 매장 B 관리자 → 404 · 매장 A Staff(직원 관리 권한 있음) → 404 · 그 브랜드 Brand General · Restaurant Owner → 404
6. 대상이 Staff 모자 행 → 404 · 브랜드 매니저 모자 행 → 404 · `:id` 와 `:contextId` 주인이 다름 → 404
7. 겹침: 같은 매장 본래 계정 PIN → 400 `PIN_IN_USE` · 다른 모자 PIN → 400 · 그 행의 지금 PIN 과 같은 값 → 200
8. 3자리·글자·null·빈 값 → 400, PIN 그대로
9. 비활성 대상 → 400
10. 기록: 1·2·3 뒤 `activity_logs` 에 바꾼 사람·대상·매장이 맞는 행이 생김 · **그 행과 응답 어디에도 PIN 숫자가 없음** · 본인 경로로 바꿔도 `by self` 행이 생김
11. **무회귀:** 본인 경로(기존 «연결 관리자 PIN» 시험) 그대로 통과 · 매장 관리자가 관리자 모자 행에 `PUT /:id/contexts/:contextId`(권한 수정)·`DELETE`(떼기) → 여전히 404 · 직원 목록의 연결 줄 `pin_code` 는 null

### 6.2 고장주입 (백엔드만 · pm2 restart 뒤 HTTP 로 · 각각 넣고 → 해당 시험이 실제로 실패하는지 보고 → 되돌림)
- PIN 세션 검사 제거 → 4 실패
- `canSetContextPin` 의 매장 일치 조건 제거 → 5(매장 B) 실패
- 요청자 역할 조건 제거 → 5(Staff) 실패
- 대상 역할 조건 제거 → 6 실패
- 겹침 검사 제거 → 7 실패
- 기록 쓰기 제거 → 10 실패 · 기록 쓰기를 일부러 던지게 하면 PIN 이 안 바뀌는지(되돌림) 1회
프론트 고장주입은 하지 않는다(빌드 2번이 든다 — 서버가 경계다).

### 6.3 화면 (코드 확정 → 빌드 1회 → `verify-all --full` 1회)
- 데모 매장 관리자로 Staff 화면: 남의 연결 관리자 줄에 «Set new PIN», 자기 줄에는 «Set my PIN», 연결 직원 줄에는 없음 · 저장 뒤 PIN 칸 `****` · 겹치는 번호 → 안내 문구
- Staff 로그인(직원 관리 권한) → 단추 없음
- 시스템 관리자 사용자 창 → 매장 관리자 모자 줄에만 단추
- 4개 언어 키 누락 0(`npm run i18n:verify`) · `check-print-guard` 변경 0 · `check-design-guard` · `check-sensitive-diff` → Fable 검증
- 확인할 곳용 데이터: 데모 매장 38 에 연결 관리자 한 줄을 남겨 둔다(화면에 보이는 이름은 영어).

---

## 7. 하지 말 것

- 지금 PIN 을 보여 주거나 내려보내기(값·일부·길이) · PIN 을 기록·콘솔에 남기기
- `canManageContextRow` 넓히기 · 매장 관리자에게 관리자 모자 만들기/떼기/권한 수정 열기
- PIN 세션에 이 경로 열기 · Staff·브랜드·푸드코트·오너에게 열기
- 연결 직원(Staff 모자) PIN 을 같이 만들기 · 본래 계정 PIN 경로 손대기
- 본인 경로를 없애거나 검사·응답을 바꾸기(쓰기 부분만 공용 함수로)
- `listContexts`·`GET /api/users` 응답 모양 바꾸기 · System Admin 에게 매장 Staff 화면 연결 줄 열기
- 새 표·새 칸·새 모달 부품·새 알림 발송
- 인쇄 보호 파일 8개·KDS · 운영 DB 쓰기·배포(운영 29 의 Aidan PIN 은 배포 뒤 Irene 또는 그 매장 관리자가 화면에서 정한다 — 방이 대신 넣지 않는다)
- 설계와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 묻는다.

---

## 8. Irene 에게 물을 것 · 확인 못 한 것

- 질문 없음(범위·조건은 Irene 이 이미 «권고대로»).
- 알림 1건: 본인이 자기 PIN 을 바꾼 것도 이제 기록에 남는다.
- 확인 못 함: Irene 이 운영에서 쓰는 계정이 시스템 관리자인지 gitconsulting(매장 29 연결 관리자)인지 — 어느 쪽이든 이 설계로 단추가 나온다(앞은 사용자 관리 창, 뒤는 매장 29 Staff 화면).
- 확인 못 함: 매장 화면에 `activity_logs` 를 보여 주는 곳이 이 `user_context` 기록을 어떻게 표시하는지 — 구현 때 한 번 열어 보고, PIN 숫자가 안 보이는 것만 확인한다(표시 다듬기는 범위 밖).
