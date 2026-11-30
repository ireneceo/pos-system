# Fable 검증(gate) 판정 — 새 매장 추가 «Existing User» 로 기존 계정 연결 (2026-11-30)

[Claude Code · Fable] 설계: `.claude/fable-design-20261130-add-restaurant-existing-user.md`

## 판정: **통과** (이 변경분) + 따로 막아야 할 구멍 1건(이 변경이 만든 것 아님 · 아래 3)

## 1. 설계 범위 대조 — 설계 밖 변경 0

`git diff HEAD` 로 직접 읽음. 바뀐 것은 설계 §4 의 네 묶음뿐이다.
- `utils/restaurantAdminLink.js`(새 파일) — 길 고르는 규칙 한 곳(`linkFor`). 검색과 저장이 같은 함수를 쓴다.
- `routes/users.js` available-admins — 역할 확대 · `link` · BG 내 브랜드 매니저 부분 검색(`brandIdsForUser` 만 사용, 새 범위 SQL 없음) · 응답에서 `restaurant_id` 뺌.
- `routes/restaurants-crud.js` POST — assign 가드 · invite 조건. `attachRestaurantAdmin`·`userContexts`·수락 라우트·PUT 무변경.
- 화면 2곳 + 번역 4언어 × 2파일(키 수 일치 확인) · health-check 테스트 3개 + 기존 1개 키 목록.
- 🔒 `check-print-guard` 8/8 변경 없음(내가 실행). DB 구조·마이그 없음.
- `assigned = (link === 'invite')` 덕에 System Admin «매장 수정» 창(`!u.assigned` 만 보여 줌 → PUT change)에는 새로 넓어진 역할이 나오지 않는다 — 코드로 확인. 역할 확대가 그 창으로 새지 않는다.

## 2. 내가 따로 돌린 실호출 (개발서버 · 일회성 스크립트 · 지움)

검색 (`GET /users/available-admins`)
| 호출 | 결과 |
|---|---|
| 데모 BG — System Admin / 데모 / 비활성 / Referral Partner / 본인 이메일 | 전부 0건 |
| 데모 BG — `%%` · `__`(와일드카드) · 1글자 | 0건 |
| 데모 BG — «.com» | 2건, 둘 다 Brand Manager·invite — id 2212(본래 소속 브랜드 10) · id 2002(브랜드 10 매니저 모자 보유). 둘 다 내 브랜드 범위 |
| 데모 BG — 남의 Brand General 이름 일부 / 정확한 이메일(대문자로) | 0건 / 1건 invite · 키 = assigned,email,full_name,id,link,role (`restaurant_id` 없음) |
| 데모 FG·오너 — 이름 일부 | 0건 (정확한 이메일은 1건 invite) |
| Restaurant Admin · Brand Manager 가 호출 | 403 |
| System Admin — 이름 일부 | Brand Manager 나옴 · invite · assigned=true |

저장 (`POST /restaurants`, 일회용 매장·임시 @example.com 계정)
| 호출 | 결과 |
|---|---|
| assign ← 비활성 RA / 데모 Staff / Brand Manager / 본인 / 남의 Brand General / System Admin | 전부 400 · 대상 계정 무변경 |
| assign ← 매장 없는 Restaurant Admin | 201 · 종전대로 그 매장 관리자가 됨 |
| invite ← System Admin / 데모 / 비활성 / 본인 / 없는 이메일 | 400 / 400 / 400 / 400 / 404 |
| invite ← Brand Manager, 호출자 데모 BG | 403 (데모는 초대 못 함 — 종전 규칙) |
| invite ← Brand Manager, 호출자 System Admin | 201 `granted` · 계정 역할·브랜드·소속 그대로 · 매장 관리자 모자 1행 |

- `health-check --category=security` 119/119 (내가 실행 — 새 테스트 3개 포함).
- 정리: 만든 매장 3개·임시 계정 4개·모자·초대 모두 지움 — 남은 것 0 확인. System Admin·데모 BG·남의 BG 계정 원래대로 확인.

팀원 보고를 그대로 받은 것(내가 다시 돌리지 않음): 빌드 1회 · `verify-all --full` 24/24 · 전체 health-check 534/534 · 실브라우저 높이·문구 · 고장주입 2/2 · 데모 아닌 BG/FG/오너의 초대→수락→전환→거절 흐름.

## 3. 🔴 따로 막아야 할 것 — `PUT /restaurants/:id` `adminAction='change'` (이 변경 범위 밖 · 원래 있던 구멍)

설계 §3 이 POST 에서 막은 것과 **같은 구멍이 매장 수정 길에 그대로 있다.** 실호출로 확인:
- 데모 BG 가 자기 일회용 매장에 `PUT {adminAction:'change', adminUserId:<임시 Brand Manager>}` → **200**, 그 계정이 `Brand Manager|소속 없음` → `Restaurant Admin|그 매장` 으로 바뀜(동의 없음). 역할·데모·비활성·본인 검사가 없다(`restaurants-crud.js` L1987~2003).
- 이 라우트는 `checkRestaurantAccess` 만 거치므로 그 매장에 닿는 계정이면 누구든 번호만 넣어 부를 수 있다. 화면은 이 길로 넓어진 역할을 보내지 않지만 서버는 받는다. 운영에도 같은 코드가 있다고 봐야 한다(운영 확인 안 함).
- 이번 변경이 만든 것도, 넓힌 것도 아니다(검색이 넓어져 남의 계정 번호를 이메일로 알아내기가 조금 쉬워진 정도 — 번호는 원래 순번이라 추측 가능).
- 막는 법: POST 와 같은 한 줄 규칙 — `linkFor(계정) === 'assign'`(또는 이미 이 매장 소속 RA) · 활성 · 데모 아님 · 본인 아님일 때만, 아니면 400. health-check 에 같은 꼴의 테스트 1개 + 고장주입 1회. 보안 경계 변경이라 끝나면 gate 1회.
- **권고: 별건으로 바로 이어서 처리해 같은 배포에 싣는다.** 이번 변경분의 배포를 이것 때문에 막지는 않는다(이번 변경은 구멍을 줄이는 쪽이다).

## 4. 막지 않는 메모 (고칠지는 팀원 판단 — 작은 것)

- POST 길의 «Brand Manager 초대» 는 상시 테스트가 `attachRestaurantAdmin` 을 직접 부른다. 라우트의 invite 조건(`linkFor`)을 옛 «RA·Staff 만» 으로 되돌려도 health-check 는 못 잡는다 — 3번 작업 때 라우트 경유 1건을 같이 넣으면 닫힌다.
- 데모·비활성인 «매장 없는 RA·Staff» 를 invite 로 보내면 400 문구가 «select it to assign directly» 로 나온다(assign 도 400 이라 막히긴 함 · 화면은 이 조합을 안 보냄).
- System Admin 화면의 0건 문구 `saSearchEmpty` 는 아직 «Restaurant Admin or Staff» 라고 말한다(이제 다른 역할도 나옴).
- BG 화면: 입력 칸 안 글과 칸 아래 도움말이 같은 문장이다.

## 5. 확인 못 함

- 실제 초대 알림·메일이 받는 사람에게 어떻게 보이는지.
- 운영 DB·운영 서버(읽기도 하지 않음). 3번 구멍의 운영 실재 여부는 코드가 같다는 추정.
- 실브라우저·빌드·mount sweep 은 팀원 보고 그대로(재실행 안 함).

## 6. 배포 안전성

마이그 없음 · DB 구조 무변경 · 응답에 칸 하나 추가(`link`)와 하나 제거(`restaurant_id` — 화면 세 곳 모두 안 읽음, `assigned` 만 읽음) · 되돌리기는 코드 되돌리기만으로 충분. 프론트가 바뀌었으니 SW 버전은 배포 절차대로.

---

# 별건 gate — `PUT /restaurants/:id` `adminAction='change'` 가드 (2026-11-30 · Fable)

## 판정: **PASS** (3번 구멍 닫힘 · 같은 배포에 실어도 됨)

## 1. 범위 대조
- 앞 통과(13:12) 뒤 바뀐 파일 = `routes/restaurants-crud.js`(13:14) · `scripts/health-check.js`(13:13) · `session-state.md` 셋뿐. 화면·번역·`users.js`·`restaurantAdminLink.js` 는 앞 통과 전 시각 그대로(파일 시각으로 확인).
- 라우트 변경은 change 가지 안 13줄 한 덩어리 — 기존 «다른 매장 소속» 검사 뒤, 계정 덮어쓰기 앞. 역할은 `ASSIGNABLE_ROLES`(한 곳) 사용. 응답은 표준 꼴(`success:false, message`).
- 🔒 `check-print-guard` 8/8 변경 없음(내가 실행). DB 구조·마이그 없음.

## 2. 내가 따로 돌린 실호출 (개발서버 · 데모 아닌 시험 BG · 일회용 매장 · 임시 @example.com 계정 · 스크립트 지움)
| `PUT {adminAction:'change', adminUserId}` 대상 | 결과 |
|---|---|
| Brand Manager / 비활성 RA / 데모 Staff / Restaurant Owner / System Admin / 본인(BG) | 전부 400 «Use an invitation for this account» · 계정 무변경 · 매장 admin_id 그대로 |
| 다른 매장(38) 소속 RA | 400 (종전 검사 그대로) |
| 없는 번호 | 404 |
| 매장 없는 활성 RA | 200 · 그 매장 관리자가 됨 (종전 동작 유지) |
| 같은 RA 다시(이미 이 매장) | 200 (종전 동작 유지) |
| 매장 없는 활성 Staff | 200 · RA 로 바뀌고 앞 관리자는 소속 풀림 (종전 동작 유지) |
| adminAction 없는 일반 수정 | 200 |
- 호출자 BG·System Admin 계정 앞뒤 같음. 정리 뒤 남은 매장 0 · 임시 계정 0 · 주인 없는 초대/모자 0 · 시험 매니저 id2212 `Brand Manager|10|소속 없음` 확인.
- `health-check --category=security` 120/120 (내가 실행 — 새 테스트 포함). 새 테스트는 라우트를 실제로 거친다(POST invite → PUT change) — 앞 판정 4절 첫 메모(라우트 경유 초대 테스트 없음)도 같이 닫혔다.

팀원 보고 그대로 받은 것(다시 안 돌림): 전체 health-check 535/535 · 고장주입 2/2(change 가드 끔 → 실패·원복 / invite 조건 되돌림 → 실패) · 잔재 0.

## 3. 막지 않는 메모
- 가드에 «본인 아님» 이 있어, 매장 관리자가 자기 번호를 change 로 다시 보내면 이제 400 이다(전엔 아무 일 없이 200). change 를 보내는 화면은 System Admin «매장 수정» 한 곳뿐이고 SA 는 대상이 될 수 없으니 화면 경로로는 생기지 않는다.
- System Admin 검색은 데모 계정을 걸러내지 않아, SA 가 «매장 없는 데모 RA·Staff» 를 골라 change 하면 400 이 난다(새 매장 assign 길과 같은 규칙). 드문 조합 — 검색에서 빼거나 그대로 두거나 팀원 판단.
- 앞 판정 4절의 나머지 메모 3개(문구)는 그대로 남아 있다 — 다음 프론트 빌드 때.
- 개발 DB 에 없는 매장(20·176)을 가리키는 옛 계정 2건(id 32·421) — 이번 작업과 무관한 예전 것.

## 4. 확인 못 함
- 운영 서버·운영 DB(읽기도 안 함). 실브라우저(프론트 무변경이라 재빌드·sweep 없음 — 앞 통과분 그대로).

## 5. 배포 안전성
마이그 없음 · 백엔드 한 가지만 추가(조건 불충족 400) · 되돌리기는 코드 되돌리기만. 프론트 무변경이라 이 별건만으로는 SW 버전 올릴 것 없음(앞 변경분 몫은 배포 절차대로).
