# Fable 게이트 판정 — 브랜드 매니저 메뉴 권한 «끔 / 보기만 / 수정까지» (2026-12-30)

> Irene 원문: «브랜드제너럴에서 매니저를 추가하면 이런 기능이 있는데. 읽기만하거나 수정까지 하거나 하는 권한이 나눠져야 할 것 같은데.»
> 설계 `.claude/fable-design-20261214-brand-manager-read-write.md` · 사실 묶음 `.claude/fable-facts-20261230-manager-view-edit.md` · 작업방 1d1bbd23
> 종류 = gate(보안 경계 — `authenticateToken`) · 코드 수정 없음(판정문만)

## 판정: **조건부 — 아직 PASS 아님. 마커 찍지 않음.**

막는 것은 하나다(조건 1 · 실호출로 확인한 우회). 그것만 고치면 나머지는 통과 수준이다.

## 조건 1 (필수 · 고친 뒤에야 PASS) — 주소 대소문자로 «보기만» 을 넘어간다

- **실측(임시 매니저 · 브랜드 10 · 권한 `management` 수정까지 + `plans_payments:view` + `products:view`)**
  - `POST /api/brands/10/plans` → 403 `MANAGER_VIEW_ONLY` (정상)
  - `POST /api/brands/10/PLANS` → **400 «Plan name is required»** = 게이트를 지나 처리기까지 닿음
  - `POST /api/brands/10/suppliers` → 403 / `POST /api/brands/10/Suppliers` → **400 «Supplier name required»**
- **원인**: express 는 주소 대소문자를 가리지 않는데(`case sensitive routing` 안 켬 — server.js 에 설정 없음), `utils/managerRouteMap.classify` 는 글자 그대로 비교한다. 긴 규칙(`/api/brands/:id/plans` = plans_payments)이 안 맞으면 짧은 규칙(`/api/brands` = management)으로 떨어진다.
- **닿는 범위**: 짧은 규칙의 묶음을 «수정까지» 로 가진 매니저가, 그 아래 **다른 묶음** 긴 규칙을 넘는다 — `/api/brands/:id/…` 아래 plans · suppliers · supplier-categories · catalog-link · stock-ledger · stock-settings(= management 수정 → plans_payments·products 쓰기). 맨 앞 칸을 바꾼 것(`/API/brand-products`)은 «표에 없음» 으로 403 이라 안전(실측).
- **고칠 것(최소)**: `classify` 가 비교 전에 주소를 소문자로(규칙 쪽도 같이). 한 곳.
- **다시 확인할 것(기계 · 숫자로)**
  1. `tests/manager-route-map.test.js` 에 대소문자 섞은 주소 사례 추가(위 두 주소 + `/api/brands/10/Stock-Settings`) → 소문자와 같은 분류.
  2. health-check `security` 에 실호출 1건: 보기만 매니저가 대문자 섞은 주소로 쓰기 → 403 `MANAGER_VIEW_ONLY`.
  3. 고장주입 1회: 소문자화를 빼면 1·2 가 실패하는지 → 되돌림.
  4. jest 2파일 · `health-check --category=security` 전부 통과. 프론트는 안 바뀌므로 빌드·sweep 다시 돌릴 필요 없음.
- 이 조건은 서버 2파일(표·시험) + health-check 만 건드린다. 위 4개 숫자를 붙여 **이 판정문 아래에 «조건 1 충족» 으로 적으면** Fable 재확인은 그 diff 한 장으로 끝난다(전체 재검증 아님).

## 조건 2 (필수 · 글만) — 문서에 «묶음 밖 매장 쓰기» 를 적는다

- **실측**: 전부 «보기만» 또는 전부 «끔» 인 매니저도 `POST /api/reservations/restaurant/39` 가 게이트·역할 판정을 지나 400(입력 부족)까지 간다. `PUT /api/store/settings` 는 `userCanAccessRestaurant` 만 보고(store.js 138~142), `/api/import/execute-*` · `/api/membership/settings/:id` · `/api/customers/:rid/:cid/points` 는 `checkRestaurantAccess` 만 본다 — 맡은 브랜드의 매장이면 매니저가 통과한다.
- 이것은 **이번 변경이 넓힌 것이 아니다**(전에도 됐다). 설계 §3-2 가 «매장 POS = pass» 로 둔 범위이고, 표의 `pass` 261개 중 역할 판정이 매니저를 막는 것 74 · 로그인 없이 쓰는 공개 길 68 · **로그인만 보는 것 119**(그중 매장 범위가 위 길들)이다.
- 다만 `docs/ROLES_AND_PERMISSIONS.md` §3 의 «쓰기는 서버 강제» 한 줄만 읽으면 다 막힌 것으로 읽힌다. **«매장 범위 쓰기(매장 설정·예약·멤버십·가져오기·현금)는 7묶음 밖 — 맡은 브랜드 매장이면 메뉴 권한과 무관하게 종전대로» 한 줄을 넣는다.** 설계의 «기존 역할 판정이 그대로 막는다» 는 이 길들에는 사실이 아니었다(설계 쪽 오기 — Fable 몫).
- **다음 할 일로 넘김(이번 게이트 밖)**: 이 매장 범위 쓰기를 묶음(권고 = `management`)에 넣기. 단 인쇄 길(`/api/print-events` · `/api/consolidated-print` · `/api/print-diagnostics` · `/api/qz-tray` · `/api/diagnostic`)은 pass 그대로. 먼저 운영 매니저 5명의 권한 분포(누가 management·operations 없이 쓰는지)를 읽기 전용으로 1회 본 뒤에.

## 통과로 본 것 (직접 확인)

1. **diff 범위**: 30파일 모두 설계 범위 안. 라우트 파일은 brands-core(저장 2곳 정규화)만 · 🔒 orders-crud 등 인쇄 보호파일은 MainLayout 1개만 접촉.
2. **게이트 자리**: `authenticateToken` 의 Brand Manager 구간 한 곳. 다른 역할·GET 은 안 탄다(코드 + 단위 시험). 게이트를 안 타는 인증 길 = `optionalAuthenticateToken` 쓰기 2개(`POST /api/coupons/validate` 읽기 · `POST /api/orders` 손님 주문 — 로그인 없이도 되는 길) → 새 구멍 아님.
3. **실호출(임시 매니저 · 끝나고 삭제)**: 보기만 묶음 쓰기 403 6건 · GET 200 · 본인 일(언어 저장) 200 · 소유자 전용(매니저 권한 바꾸기·매니저 초대)은 pass/self 뒤 라우트가 403 · 표에 없는 주소·겹슬래시·끝 슬래시 403 · 파일 올리기는 수정 권한 0이면 403.
4. **통과 분류 전수**: 쓰기 라우트 807개(사실 묶음 808 — 1 차이, 다른 방 변경으로 보임) = 묶음 498 · pass 261 · self 44 · read 4. «역할 목록에 Brand Manager 가 있는데 pass» 인 것 0. `POST /api/support-tickets` 아래 다른 POST 없음(self 가 답글까지 넓히지 않음).
5. **기계**: jest 40/40(2파일) · `health-check --category=security` 176/176(직접 실행) · `check-print-guard` MainLayout 1건(예상대로).
6. **화면**: `ManagerViewOnlyNotice` 는 Brand Manager 가 아니면 아무것도 안 그림 · httpClient 는 응답 복사본만 읽음(호출자 원본 무변경) · 판정 함수 서버↔화면 같은 규칙.
7. **설계와 다른 자리(주소 표를 따로 두고 시험으로 대조)**: 받아들임 — 보호파일 접촉을 줄이는 쪽이고 대조 시험이 있다.

## MainLayout 인쇄 보호 지문(bless)

- 커밋본 대비 변경 6곳: 26줄(import 2) · 1630(`hasManagerPermission` → `managerLevel`) · 1749(주석) · 4331(`<ManagerViewOnlyNotice />`) = 이 일 4곳, 2127·3806(메뉴 이름 «Menu») = 다른 방(8d9b6959) 2곳. `_printPollFn` 블록(1303~1552)과 소켓 인쇄 구간 무접촉 — **인쇄 동작 변경 없음 · 종이 확인 대상 아님**(선례 2026-12-14·12-17).
- **bless 해도 된다. 단 순서**: ① 조건 1·2 를 먼저 끝낸다 ② MainLayout 이 «커밋될 모양» 일 때 bless(지문은 파일 전체라, 다른 방 2줄을 빼고 커밋하면 지문이 다시 어긋난다 — 다른 방 2줄을 같이 커밋하든지 그 방이 먼저 커밋한 뒤에) ③ bless 가 manifest(게이트 지문에 들어감)를 바꾸므로 **bless → 그 다음에 마커**. bless-log 에 이 판정문 경로와 위 6곳을 적는다.

## 확인 못 한 것

- 운영 매니저 계정의 실제 동작 · 운영 권한 분포(접속 금지 — 사실 묶음의 «7키 밖 값 0» 만 받음).
- 브랜드 화면에서 매장 화면(설정·예약)으로 들어가는 단추가 있는지는 한정 검색으로 못 찾았다(주소를 직접 치면 열리는지는 안 봄).
- 프론트 빌드·verify-all --full·e2e 는 다시 돌리지 않았다(사실 묶음 숫자를 받음 · 22/26 의 실패 4건 사유는 이 일과 무관하다고 읽힘 — 직접 재현은 print-guard 1건만).
- 2차(보기만일 때 쓰기 단추 숨기기)는 범위 밖.

## 시험 뒷정리

- 임시 매니저 1명(`fable-gate-tmp-…@example.com` · id 34851) 만들고 삭제(남은 것 0). GET `/api/membership/settings/39` 가 기본값 행을 하나 만들어(그 라우트의 원래 동작) 그 행(id 13)도 삭제. 예약·문의 새 행 0. 임시 스크립트 폴더 삭제.

---
## 조건 1·2 처리 결과 (작업방 1d1bbd23 · 팀원 기록 — 판정 아님)
- 고친 것: `utils/managerRouteMap.js` `splitPath` 에서 소문자로(규칙·주소 둘 다 이 함수를 지남) — 한 곳.
- 시험 추가: jest 3건(`/PLANS`·`/Suppliers`·`/Stock-Settings`) · health-check security 실호출 2건(`/PLANS`·`/Suppliers` → 403 MANAGER_VIEW_ONLY).
- 고장주입(소문자화 뺌): jest 3 실패/40 통과 · security 175/176(대문자 PLANS 400 · Suppliers 400) → 되돌림(cmp 같음).
- 정상: jest 43/43 · security 176/176.
- 조건 2: `docs/ROLES_AND_PERMISSIONS.md` §3 에 매장 범위 쓰기 한 줄.
- 커밋될 MainLayout(다른 방 2줄 뺀 사본) 지문 8af125b9f0a63bb78f2a398559bb7dd800cccc3e7826ba9496ce1a29cf3ef6ea · 작업 폴더 지문은 다름.

---

## 최종 판정 (Fable 재확인 · 2026-12-30) — **PASS**

조건 1·2 가 충족됐다. 직접 다시 확인한 것:

- `utils/managerRouteMap.js` `splitPath` 가 소문자로 바꾼다(규칙·주소 둘 다 같은 함수) — 한 곳, 다른 변경 없음.
- jest 2파일 **43/43** · `health-check --category=security` **176/176**(직접 실행). 대소문자 사례 3건(jest) + 실호출 2건(health-check 1143~1146줄)이 들어가 있다. 고장주입 숫자(jest 3 실패 · security 175/176)는 팀원 기록을 받음.
- 문서 §3 에 «매장 범위 쓰기는 7묶음 밖 — 종전대로» 한 줄 있음.
- 남는 것(게이트 밖 · 다음 할 일): 매장 범위 쓰기를 묶음에 넣기(운영 권한 분포를 먼저 읽고) · 꺼진 메뉴 읽기 강제 · 2차 단추 숨기기 · 푸드코트 매니저.

### MainLayout 지문 — «커밋본 manifest 와 작업 폴더 manifest 에 각각 적기» : **해도 된다**

- 직접 계산: 커밋본 + 이 일의 4곳(바뀐 줄 5) = `8af125b9f0a63bb78f2a398559bb7dd800cccc3e7826ba9496ce1a29cf3ef6ea`(커밋본과의 차이가 이 일의 줄뿐임을 diff 로 확인) · 작업 폴더 = `d3af73a5…`. 커밋본 POSTerminalPage = `f88f89e1…` 로 커밋본 manifest 와 이미 맞는다.
- 이유: 배포는 커밋 사본을 검사하므로 커밋본 manifest 는 커밋본 파일과, 작업 폴더 manifest 는 작업 폴더 파일과 맞아야 한다. 두 manifest 는 이미 서로 다르다(다른 방 미커밋 지문) — 새 관행이 아니다.
- 지킬 것:
  1. 커밋본 manifest 는 **MainLayout 한 줄만** `f63bff30… → 8af125b9…`(+ `blessed_at`). POSTerminal 등 다른 줄은 커밋본 값 그대로(다른 방 지문을 같이 올리지 않는다).
  2. 커밋 뒤 확인: `git show HEAD:dev-frontend/src/components/Layout/MainLayout.tsx | sha256sum` = 커밋본 manifest 의 그 줄. 작업 폴더에서 `check-print-guard` = 8/8 변경 없음.
  3. bless-log 에 한 항목: 이 판정문 경로 · 이 일의 4곳 · 두 지문 · «8d9b6959 방이 메뉴 이름 2줄을 커밋할 때 커밋본 manifest 의 MainLayout 줄을 그 방이 다시 맞춘다». 커밋에는 이 항목 줄만 싣는다.
  4. 인쇄 동작 변경 없음 — 종이 확인 대상 아님(선례 2026-12-14 · 12-17).
- 이 일의 줄만 임시 색인으로 골라 커밋하는 방식: 받아들임. 커밋 사본이 스스로 서는지(새 파일 8개 포함 · 커밋본 MainLayout 이 import 하는 두 파일이 같은 커밋에 있는지)만 확인할 것.

### 마커

- 지금 지문에 PASS 마커를 찍었다. 게이트 지문은 작업 폴더 전체(`git diff HEAD` + 미추적)라 **bless·커밋을 하면 마커는 무효가 된다** — 그때 정지 훅이 한 번 막는 것은 정상이고, 판정 기록은 이 문서다. 팀원이 마커를 다시 찍지 않는다. bless·커밋 말고 **코드가 한 줄이라도 더 바뀌면 이 PASS 는 그 줄에 미치지 않는다.**
