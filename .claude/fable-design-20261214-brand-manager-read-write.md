# 브랜드 매니저 메뉴 권한 — «보기만 / 수정까지» 나누기 (Fable 설계 · 2026-12-14)

> Irene 원문: «브랜드제너럴에서 매니저를 추가하면 이런 기능이 있는데. 읽기만하거나 수정까지 하거나 하는 권한이 나눠져야 할 것 같은데.»
> 작업방 cbb2a649 · 코드 수정 없음(설계만) · 종류 = design (끝난 뒤 gate 1회 필요 — 보안 경계)

## 0. 실측한 현재 상태

- 메뉴 키 7개는 **사이드바 표시 전용**. 서버에서 이 키를 보는 곳은 `services/todos/kinds.js` mgrPerm 뿐 → 키를 꺼도 API 를 직접 부르면 쓰기가 된다(문서 §3 «서버 강제 2단계 미착수» 그대로).
- 그래서 «보기만» 을 화면에서만 만들면 가짜다. **이번 일의 본체는 «쓰기를 서버가 막는 것»** 이다.
- 저장 형태: 일반 매니저 `users.permissions`(JSON 배열) · 연결 매니저 `user_contexts.permissions`. 둘 다 `req.user.permissions` 로 실린다(`middleware/auth.js` · 모자는 `hatPermissions`).
- 일반 매니저 저장 경로 2곳(`brands-core.js` `POST /:id/staff` · `PUT /:id/staff/:userId/permissions`)은 **키 검사 없이 아무 배열이나 저장**한다. 연결 매니저 쪽만 `normalizeBrandManagerPermissions` 를 거친다.
- 개발 DB 값: 일반 BM 6명(7키 전부 3 · 5키 1 · 2키 1 · 빈 배열 1) · 연결 BM 1행(7키) — 모두 7키 안의 값. 운영 값은 확인 못 함(구현 전에 읽기 전용으로 1회 실측할 것 — §6-0).
- `authenticateToken` 안에 이미 «Brand Manager 일 때만» 도는 구간이 있다(managed_brand_ids 계산) — 한 곳에서 거를 자리.

## 1. 결정 요약

| 항목 | 결정 |
|---|---|
| 단계 | 메뉴 묶음마다 **끔 / 보기만 / 수정까지** 3단계. Dashboard 는 항상 켬(단계 없음 — 쓰는 기능이 없다) |
| 저장 형태 | 같은 배열에 **`'products'` = 수정까지(지금 뜻 그대로) · `'products:view'` = 보기만**. 새 칸·새 테이블·마이그 없음 |
| 옛 데이터 | 손대지 않는다. 옛 키는 그대로 «수정까지» → **배포 뒤 켜져 있던 메뉴의 권한이 줄지도 늘지도 않는다**. 백필 없음 |
| 서버 강제 | **쓰기(GET·HEAD·OPTIONS 아닌 요청)만** 이번에 강제. «보기만» 이거나 «끔» 인 묶음의 쓰기는 403 |
| 꺼진 메뉴의 읽기(GET) | 이번엔 안 막는다(종전처럼 표시 전용 · 문서에 «읽기 강제 = 3단계» 로 남김). 이유: 화면끼리 읽기를 나눠 쓰는 곳이 많아(대시보드·할 일·배지) 한 번에 막으면 멀쩡한 화면이 깨진다 |
| 푸드코트 매니저 | **이번 범위 밖.** 판정 함수·서버 표는 역할별 표를 받게 만들어 두고(브랜드 표만 채움), 푸드코트는 다음 건으로 |
| 돈 경계 | 그대로. 결제 설정·은행·브랜드 수정/삭제·매니저 관리·구독은 «수정까지» 여도 소유자만(기존 라우트 판정이 계속 막는다 — 이번 표가 넓히지 않는다) |

**옛 매니저에게 생기는 유일한 변화:** «꺼 둔 메뉴» 의 쓰기를 주소로 직접 부르던 길이 닫힌다. 화면에 없던 길이고 소유자가 끈 뜻과 같으므로 의도한 변화다.

## 2. 저장·판정 (한 곳)

### 2-1. 키 규칙
- 허용 값: `dashboard` + 나머지 6키 각각 `k` 또는 `k:view`. `dashboard:view` 없음.
- 같은 묶음에 `k` 와 `k:view` 가 같이 오면 **400**(조용히 고르지 않는다).
- `normalizeBrandManagerPermissions`(services/userContexts.js)를 넓혀 **일반 매니저 저장 2곳도 같은 함수**를 거치게 한다(지금은 무검사). 옛 행에 7키 밖 값이 있어도 읽기는 그냥 무시 — 저장할 때만 400.

### 2-2. 판정 함수 — 서버 1 · 화면 1 (대조 테스트)
- 서버 `utils/managerAccess.js`: `levelFor(permissions, key) → 'edit' | 'view' | 'none'` (`dashboard` 는 있으면 'view').
- 화면 `utils/brandManagerPermissions.ts` 에 같은 `managerLevel()` + 표에 `levels: true/false`(dashboard 만 false).
- 기존 `tests/brand-manager-hat-permissions.test.js` 를 넓혀 두 쪽 키·`:view` 규칙을 대조.
- **`includes(key)` 로 직접 보는 곳을 전부 이 함수로**: `MainLayout.hasManagerPermission`(= level !== 'none') · `kinds.js mgrPerm` · 매니저 목록의 권한 태그 표시. 구현 전 `permissions.includes`/`permissions?.includes` 를 grep 해 BM 이 닿는 곳을 모두 바꾼다(빠지면 «보기만» 메뉴가 사라져 보인다 — 닫히는 방향이지만 버그).
- 옛 번들(서비스워커 갱신 전)은 `k:view` 를 모르니 그 메뉴를 숨긴다 → 닫히는 방향이라 안전.

## 3. 서버 강제 — `authenticateToken` 한 곳 + 경로 표

### 3-1. 자리
`middleware/auth.js` `authenticateToken` 의 «Brand Manager 일 때» 구간 끝에서 `managerWriteGate(req)` 를 부른다(새 파일 `middleware/managerWriteGate.js`). 라우트 파일을 하나씩 고치지 않는다 → **🔒 인쇄 보호파일 8개 무접촉**(orders-crud 도 안 연다).
- 대상: `req.user.role === 'Brand Manager'`(일반·연결 모두 같은 투영이라 한 길) **그리고** 쓰기 메서드.
- 그 밖(다른 역할·GET)은 한 줄도 안 탄다 = 기존 경로 무변경.

### 3-2. 경로 표 `utils/managerRouteMap.js`
`req.originalUrl`(쿼리 뗀 것) + 메서드를 **가장 긴 앞머리 일치**로 아래 중 하나에 분류:

| 분류 | 뜻 | 게이트 동작 |
|---|---|---|
| 묶음 키(여럿 가능) | 그 묶음의 쓰기 | 적힌 묶음 중 하나라도 'edit' 이면 통과, 아니면 403 |
| `self` | 본인 일(로그인·모자 전환·내 프로필/비밀번호·알림 읽음·푸시 등록·할 일·초대 수락/거절·오류 신고) | 통과 |
| `read` | POST 지만 읽기(검색·미리보기·내보내기·계산) | 통과 |
| `pass` | 매니저 일이 아닌 라우트(매장 POS·공급업체·시스템 관리 등) / 소유자 전용 | 통과 — **기존 역할 판정이 그대로 막는다**(이 표는 넓히지도 좁히지도 않음) |
| 표에 없음 | — | **403**(닫힘) + 서버 로그 1줄 |

- 묶음 배정은 **사이드바 표(`MainLayout` brandCategories)가 기준**: 그 메뉴 화면이 부르는 쓰기 API → 그 메뉴의 키. 한 화면이 다른 묶음의 쓰기를 쓰면(예: 발주 화면에서 공급업체 빠른 추가) 그 경로에 **두 묶음을 다 적는다**.
- ⚠ 구현 중 확인할 불일치: 사이드바 라벨은 Purchase Order 를 `operations` 에 두는데 `kinds.js` 의 발주 할 일은 `products` 를 본다. **사이드바가 정답** — kinds.js 를 사이드바에 맞춘다(같이 고침).
- `/api/orders`·`/api/restaurants` 처럼 BM 판정이 섞인 라우터는 실제 BM 분기를 읽고 묶음(`management`/`operations`)이나 `pass` 로 정한다. 추측으로 `pass` 금지.
- 403 본문: `{ success:false, code:'MANAGER_VIEW_ONLY', message:'You have view-only access to this menu. Ask the brand owner for edit access.' }` (꺼진 묶음도 같은 코드).

### 3-3. 표가 낡지 않게 — 전수 검사(기계)
`tests/manager-route-map.test.js`: 서버에 등록된 **쓰기 라우트 전부**를 훑어(express 라우터 스택) 하나라도 분류가 없으면 실패. 새 라우트를 만들면 분류해야 배포가 된다(verify-all 에 연결). 이게 없으면 «표에 없음 = 403» 이 어느 날 매니저의 멀쩡한 저장을 막는다.

## 4. 화면

### 4-1. 권한 고르는 칸 — 공용 부품 하나
`components/Brand/ManagerPermissionPicker.tsx` 를 만들어 **세 곳이 같이 쓴다**: `BrandStaffPage`(새 매니저·수정 2곳) · `InviteExistingManagerModal` · SA `UserContextsSection`(브랜드 매니저 모자). 지금은 곳마다 체크칸 반복문이 따로 있다.
- 줄마다: 체크칸(켬/끔) + 켰을 때만 오른쪽에 **2칸 고르기 «View only | Can edit»**. Dashboard 는 체크만(고정).
- 새로 체크하면 기본 **View only**(적게 주는 쪽). 이미 켜져 있던 옛 값은 실제 상태대로 **Can edit** 로 보인다.
- 묶음 제목 «Menu Access» 아래 한 줄 설명: «View only: can open and read. Can edit: can also add, change and delete.»
- 매니저 목록의 권한 태그: 보기만이면 태그 뒤에 «· View»(색은 기존 태그 그대로, 장식 이모지 없음).
- 번역 4언어(en→ko→zh→ms) · 기존 `common:brandStaffPage.*` 네임스페이스에 추가.

### 4-2. 매니저 쪽 화면 — 1차(이번 게이트 범위)
- `MainLayout` brandCategories 각 항목에 묶음 키를 실어 **주소 → 묶음** 을 한 표에서 얻는다(따로 표 만들지 않음).
- 지금 화면이 «보기만» 묶음이면 본문 맨 위에 얇은 안내 줄: «View only — you can't make changes in this menu.»
- `useManagerAccess()` 훅: `canEdit(key)`(BG·SA 는 항상 true).
- 쓰기가 403 `MANAGER_VIEW_ONLY` 로 돌아오면 공용 http 층(`httpClient`)에서 표준 안내 1회. 맨 `fetch` 를 쓰는 화면은 서버 문구가 그대로 보인다(영어 — 2차에서 버튼을 숨기면 닿지 않는 길).

### 4-3. 2차(같은 일의 뒷단계 · 게이트 뒤 · 따로 보고)
«보기만» 일 때 화면의 쓰기 버튼(추가·수정·삭제·저장·가져오기·행 액션)을 숨긴다 — `canEdit` 로. 순서: products → operations → management → communication → plans_payments (reports 는 쓰기가 거의 없음). RA 와 같이 쓰는 화면(발주·재고)은 **BM 일 때만** 갈리게 — RA·Staff 동작 무변경. 서버가 이미 막고 있으므로 2차는 «친절» 이지 «보안» 이 아니다.

## 5. 검사 방법

1. 단위: 판정 함수·정규화(둘 다 오면 400 · 모르는 키 400 · `dashboard:view` 400) · 서버↔화면 대조.
2. 전수: §3-3 경로 표 검사(분류 없는 쓰기 라우트 0).
3. 실호출(health-check `security` 에 상시 추가 · 데모 브랜드 10 · 시험 계정 `@example.com`):
   - 보기만 매니저: 그 묶음 GET 200 / 쓰기 403 `MANAGER_VIEW_ONLY`
   - 수정까지 매니저: 같은 쓰기가 게이트에 안 걸림(기존 응답 그대로)
   - **옛 모양 행(평범한 키)**: 켜진 묶음 쓰기 통과 · 꺼진 묶음 쓰기 403
   - 연결 매니저(모자)도 같은 3건 · BG·RA·Staff 는 게이트 무접촉(쓰기 1건씩 종전 응답)
   - `self` 길(프로필 저장·알림 읽음·모자 전환)이 보기만 매니저에게도 됨
   - 저장 왕복: `products:view` 저장 → 다시 읽어 같은 값 → 원복
4. 고장주입(의무): ① 게이트 호출 줄을 빼면 3번이 실패하는지 ② 표에서 한 경로를 지우면 2번이 실패하는지 — 각 1회 확인 뒤 원복.
5. 화면: build 1회 → `verify-all --full` 1회. `brand_manager` 시험 역할로 사이드바(보기만 메뉴가 **보이는지**)·안내 줄·권한 칸 3곳 실브라우저 확인.
6. `check-print-guard`(변경 0이어야 함) · `check-sensitive-diff`(대상으로 뜨는 게 정상).

## 6. 구현 순서

0. **운영 읽기 전용 실측 1회**: BM `users.permissions`·`user_contexts.permissions` 값 분포와 7키 밖 값 유무. 7키 밖 값이 있으면 멈추고 Fable 에 사실 전달(설계 가정이 깨짐).
1. 서버 판정 함수 + 정규화 넓히기 + 일반 매니저 저장 2곳 연결 + 단위 테스트.
2. 경로 표 + 전수 검사(먼저 검사를 만들고 빨갛게 → 분류를 채워 초록).
3. 게이트를 `authenticateToken` 에 연결 + health-check 사례 + 고장주입.
4. 화면: 판정 함수·공용 고르기 부품 3곳·사이드바/kinds.js 전환·안내 줄·훅·번역 → 프론트 고장주입까지 몰아서 → 빌드 1회 → `verify-all --full` 1회 → SW 버전은 맨 끝.
5. `docs/ROLES_AND_PERMISSIONS.md` §3 갱신(«표시 전용» 줄을 «쓰기는 서버 강제 · 읽기 강제는 3단계» 로) · 작업기록.
6. **Fable 게이트 1회**(아래) → 통과 뒤 2차(§4-3) 진행·따로 보고.

설계와 다른 판단이 필요해지면(분류가 애매한 라우터 · 옛 값 예외 · 보호파일을 열어야만 하는 경우) 즉시 멈추고 Fable 에 사실을 넘긴다.

## 7. Fable 게이트 — 필요

보안 경계(`authenticateToken`) 변경이라 완료 검증 1회 필수. 넘길 것: diff 범위 · §5 의 숫자(전수 검사 라우트 수·분류별 수 · health-check 결과 · 고장주입 2건 결과) · print-guard 결과 · 운영 실측 값.

## 8. Irene 질문

**Irene 질문 없음.** 새 DB 구조·옛 권한 변경·되돌리기 어려운 선택이 없다(값은 배열 안 글자라 언제든 되돌림). 푸드코트 매니저 확대와 «꺼진 메뉴 읽기까지 막기» 는 이번 범위 밖으로 두고 보고에 «다음 할 일» 로만 적는다.
