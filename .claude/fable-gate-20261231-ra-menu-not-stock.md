# Fable 게이트 판정 — 매장 메뉴 발주·재고 빼기 마무리 + 커밋본 MainLayout 안내 줄 자리 (2026-12-31)

> Irene 원문: «레스토랑관리자는 프로덕트(메뉴)가 발주대상이 될 수 없고 재고대상이 될 수 없는데 여기 왜 나오는 거야? … fable이 정확히 검토해» → «권고대로 진행»
> 사실 묶음 `.claude/fable-facts-20261231-ra-menu-not-stock.md` · 설계 `.claude/fable-design-20261215-ra-menu-not-stock.md` · 앞 판정 `.claude/fable-gate-20261231-manager-view-edit-2.md` «남은 일 1» · 작업방 4066f4a2
> 종류 = gate(발주 생성 문 · 운영 데이터 끄기 마이그 · 인쇄 보호 파일 커밋) · 코드 수정 없음(판정문만)

## 판정: **PASS** (마커 찍음)

막는 것은 없다. 아래 «남은 일 1» 은 설계 §5 목록에 없던 옆문 하나이고 지금은 닿을 수 없지만, **번호를 붙여 넘겨야** 한다.

## 직접 확인한 것 (숫자)

### 서버 — 문이 닫혔나 (개발서버 실호출 · 데모 매장 38 · 만든 데이터 0)
- 메뉴 줄 발주 `POST /purchase-orders` `product_id`: 판매자 system_admin·supplier 둘 다 **400 `MENU_NOT_STOCK_ITEM`** · 글자 id + `brand_product_id:0` 변형도 400 · 한꺼번에 보내기 `/purchase-orders/bulk`(groups) **400**(group_index 0).
- 메뉴에 공급처 붙이기 `from-catalog` + `existing_product_id` **400** 같은 코드.
- `GET /restaurants/38/stock-products` **404** · 재료 목록 200(50줄, 메뉴 줄 0).
- 오너 승인 예외 후보 `scope=product` → 빈 목록.
- 꺼진 메뉴 연결 다시 켜기 `PUT /ingredient-seller-products/:id {is_active:true}` 3건(#84126~84128) **모두 404** — 켜는 문 없음.
- 브랜드 `GET /product-ingredients/stock-products` **200 · 22줄**(그대로).
- 전후 대조: 발주 375→375 · 메뉴 발주 줄 10→10 · 메뉴 연결 4→4(켜진 것 0→0) · 연결 전체 118→118.
- 발주 줄을 만드는 다른 문 전수 읽음: `PUT /purchase-orders/:id`(재료만) · 정기 발주·판매자 «주문 추가»(둘 다 같은 `createPurchaseOrderCore` → 400) · 구매자/판매자 수정(amend) → **남은 일 1**.
- 연결을 만드는 문 8곳 전수 읽음 — `product_id` 로 만드는 곳은 닫은 `existing_product_id` 가지 하나뿐이었다.

### 기계
- `health-check --category=inventory` **195/195**(직접 실행 · 새 계약 «매장 메뉴는 발주·공급처 연결·재고 목록 대상이 아니다» ✓ — ①~④).
- `health-check.js` 를 HEAD 와 «자리 옮김 무시» 로 대조: 사라진 줄은 옛 계약 하나(«발주 수령이 레시피 없는 프로덕트 재고를 올린다»)와 메뉴 규칙 2줄뿐 — 모두 새 계약으로 대체. 다른 방 시험이 빠진 것 0. 건너뜀이 `return true` 에서 `return false` 로 바뀜(헛통과 방지 — 좋다).
- 브라우저 시험 `ra-menu-not-stock` 직접 1회 **4/4**(17초 · 매장 발주 화면·메뉴 폼·오너 승인 예외·브랜드 발주 화면).
- `check-print-guard` **8/8 변경 없음** · 작업 폴더 `MainLayout.tsx` 지문 = `d3af73a5…` = manifest 줄. MainLayout diff = 3곳 7줄(섹션 이름 2 · 안내 줄 자리 1) — `_printPollFn` 무접촉.
- `check-migration-registry` ✓(미분류 0) · `check-sensitive-diff` = 게이트 대상(이 판정).
- verify-all 4개(팀원이 돌린 결과 파일 읽음): 번들 신선도 ✓ · 타입 기준선 ✓ · **mount sweep ✓(875초)** · 배포 준비 ✗ 1건(배포 기록의 화면 버전 6.57 ≠ 실제 6.59 — 배포 준비 때 맞출 것, 이 일의 결함 아님).

### 운영 읽기 (2026-12-31 · 읽기 전용)
- 켜진 메뉴 연결 **3건**(#2077 메뉴 217 Hotteok · #2078 메뉴 220 Yakgwa — 매장 10 / #1418 메뉴 889 ADD Slice CHEESE — 매장 8) — 마이그 조건(`product_id IS NOT NULL AND is_active=1`)이 잡는 것은 이 3줄이 전부.
- 메뉴 발주 줄 2건 — 둘 다 취소 · 받은 양 0. 메뉴 자체 수량·최소재고 ≠0 **0건**. 정기 발주 틀 **0건**. 승인 예외 규칙 = seller 4건뿐(product 0).
- 마이그가 쓰는 칸 3개(`product_id`·`is_active`·`updated_at`) 운영에 있음.

### 범위 대조 (설계 §5)
- ①~⑨ 모두 있음(PURCHASE_ORDER_SYSTEM §5 Q1 한 줄은 이미 커밋본에 있음). 판매 차감·수령/반품·브랜드 길·DB 구조·매장 8 메뉴 표 **무접촉**.
- 화면에 `kind==='product'`·`existing_product_id`·`prod-` 장바구니 키 남은 곳 0. 번역 4언어: 더한 키 `nav.section.menu` 1 · 뺀 키 `approvalRules.subProduct` 1 · 값 바뀐 것 0.
- 설계 밖으로 같이 실리는 «자리 바로잡기»(사실 묶음 «발견»): 받아들인다.
  - `NewPurchaseOrderPage.tsx` — **커밋본은 `useManagerAccess()`·`canOrder`·`canStock` 선언이 `setOwnerRid` 콜백 안에 들어가 있다**(diff 로 직접 확인). 커밋본이 그대로 운영에 나가면 새 발주 화면이 깨진다. 이 커밋이 그것을 바로잡는다.
  - `server.js` owner-tasks 마운트 순서 — `routes/owner.js` 는 `router.use(authenticateToken)` 뿐이고 owner-tasks 도 라우트마다 로그인을 요구하므로 앞뒤 어느 쪽이든 동작 같음. `models/index.js` export 순서·번역 키 순서·문서 제목 자리 — 동작 무관.

## 남은 일 (번호 붙여 넘길 것)

1. **수정(amend) 옆문 — `utils/poAmend.js` `mappingUsableBy` 70~76줄이 매장 구매자의 메뉴 연결을 아직 받아 준다.**
   - 실측(함수 직접 · DB 쓰기 없음): 꺼진 연결 #84126 → `PRODUCT_INACTIVE` 거절. 같은 연결을 메모리에서만 켠 것으로 넣으면 `ok:true · target product`. 즉 **켜진 메뉴 연결이 있으면** 구매자 수정·판매자 수정·판매자 «주문 추가» 로 메뉴 줄이 발주에 들어갈 수 있다.
   - 지금 닿을 수 있나: 없다. 켜진 메뉴 연결이 개발 0건, 운영 3건은 같은 배포의 마이그가 끄고, 새로 만드는 문(400)·다시 켜는 문(404)이 없다. 그래서 막지 않는다.
   - 그대로 두면: 누가 DB 에서 직접 켜지 않는 한 일어나지 않는다. 다만 설계 D1 «메뉴는 발주 줄이 될 수 없다» 가 이 한 곳에서는 데이터 상태에 기대고 있다.
   - 고치는 길: 그 가지를 `MENU_NOT_STOCK_ITEM` 거절로 바꾸고 health-check 계약에 ⑤(켜진 메뉴 연결로 amend → 400)를 더한다. 발주 수정 문이라 별도 작은 일로 — **이 커밋에 싣지 말고 대기열에 넣어 번호를 보고에 적는다.**
2. 배포 준비 때: 배포 기록의 화면 버전을 6.59 로 맞춘다(verify-all 배포 준비 1건).
3. 배포 뒤 운영 읽기 확인(설계 §6 마지막 줄): 켜진 메뉴 연결 0건 · 새 `product_id` 발주 줄 0건 · 메뉴 수량 ≠0 0건.
4. **배포 순서 주의**: 커밋본(HEAD bf6367815)의 새 발주 화면은 깨진 상태다. 이 커밋보다 먼저 배포가 나가면 안 된다 — 커밋을 먼저 한다.

## 받아들인 것 · 한계 (막지 않음)

- 마이그는 `deploy`(매 배포 재실행) 분류 · UPDATE 하나 · 두 번째부터 0건. 끄기만 하므로 되돌릴 수 있다(#2077·#2078·#1418 `is_active=1`).
- 매장 8(#1418)을 끄는 것은 공급처 연결 표의 줄이고 메뉴 표 무접촉 — Irene «권고대로 진행»(12-15)은 사실 묶음 기록을 받음(대화 원문은 직접 못 봄).
- 메뉴 폼 «Stock for this item» 은 지우지 않고 스위치(`SHOW_MENU_SELF_STOCK=false`)로 숨김 — 번역 키가 남는 까닭. 괜찮다.
- 옛 메뉴 줄이 든 발주는 승인 예외가 될 수 없어 승인 대상으로 남는다(닫힌 쪽).

## 확인 못 한 것

- 운영 화면의 실제 동작(접속 금지) · 운영에서 마이그 실제 실행(배포 때).
- 고장주입 2건(① 서버 400 제거 · ④ 거르기 제거)은 다시 하지 않았다 — 팀원 기록을 받음. 위 실호출·함수 직접 확인이 독립 증거다.
- health-check 전체 · e2e 3회 연속 · `brand-manager-view-only` 4/4 · 정적 19개는 팀원 숫자(직접 재현은 inventory 195 · e2e 1회 4/4 · print-guard · 레지스트리).
- mount sweep 은 결과 줄(✓ 875초)만 읽었다 — 화면별 내역은 보지 않음.
- 커밋본 새 발주 화면을 실제 브라우저로 열어 깨지는지는 보지 않았다(diff 로 선언 자리만 확인).

## 커밋·마커

- 마커는 **지금 작업 폴더 지문**에 찍었다. 지문에 다른 방 미커밋(.claude/hooks · settings.json · .gitignore · mobile-app · llms·sitemap)이 섞여 있다 — **이 PASS 는 사실 묶음 «커밋할 파일» 에만 미친다.**
- 커밋은 그 목록만 · 파일 통째로(줄 고르기 금지 — 어긋남이 거기서 생겼다). 커밋 뒤 `git show HEAD:…/MainLayout.tsx | sha256sum` = `d3af73a5…` 와 `check-print-guard` 8/8 을 한 번 더 본다.
- 커밋으로 지문이 바뀌면 정지 훅이 한 번 막는 것은 정상 — 판정 기록은 이 문서다. 팀원이 마커를 다시 찍지 않는다. 코드가 한 줄이라도 더 바뀌면 그 줄은 이 PASS 밖이다.
- 배포: 마이그 1개(끄기 · 되돌릴 수 있음) · DB 구조 변경 없음 · 화면 버전 6.59 그대로 · 운영 배포는 이 방이 하지 않는다.

## 시험 뒷정리

- 만든 데이터 0(실호출은 전부 거절·읽기 · 전후 건수 같음). health-check·브라우저 시험의 임시 행은 시험이 지움. 임시 스크립트 `/tmp/fg3` 삭제.
