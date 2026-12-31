# 매장 발주 화면에 메뉴가 재고아이템으로 나오는 문제 — 원인 판정 · 설계 (2026-12-15 · Fable)

> Irene 원문: «레스토랑관리자는 프로덕트(메뉴)가 발주대상이 될 수 없고 재고대상이 될 수 없는데 여기 왜 나오는 거야? 이거 브랜드제너럴은 프로덕트가 재고이기도 해서 이러는 거야? 그래도 말이 안되는데. 왜 내 프로덕트가 재고아이템으로 나와? … fable이 정확히 검토해»
> (좌측 메뉴 이름 «Products → Menu» 는 팀원이 따로 처리 — 이 문서 범위 밖.)

## 1. 판정 한 줄

**Irene 말이 맞다. 매장에서는 메뉴를 발주·재고 대상에서 뺀다.** 지금 나오는 것은 버그가 아니라 2026-09-01 에 일부러 지은 옛 길이 안 닫히고 남은 것이고, 그 길은 사흘 뒤(09-04) Irene 이 확정한 규칙 «메뉴 = 재고아이템 그대로, 또는 메뉴 = 레시피 = 재고아이템» 에 이미 자리를 내줬다. 운영에서 이 길로 실제 들어온 재고는 0 이다.

## 2. 왜 이렇게 나오나 (원인)

1. **2026-09-01 결정(PURCHASE_ORDER_SYSTEM §5 Q1).** 브랜드(GIT)가 포장재를 사서 그대로 파는데 재고가 안 빠지던 문제를 풀면서 «레시피 없는 프로덕트는 자기 자신이 재고아이템» 이라고 정했고, **브랜드와 매장을 대칭으로** 같이 열었다. 즉 Irene 짐작대로 출발은 브랜드 사정이다.
2. **목록에 올리는 조건이 «매장이 고른 것» 이 아니라 «아무것도 안 걸린 메뉴 전부» 다.** `stockProductWhere` = 활성 · 세트 아님 · 레시피 없음 · 재고아이템 연결 없음. 그런데 운영 매장은 메뉴에 레시피를 거의 안 걸어 쓴다(실측: 매장 10·16·24·25·29·28·13 은 레시피 걸린 메뉴 0개, 재고아이템 직접 연결도 전 매장 0개). 그래서 **메뉴판 거의 전체(710개)** 가 «Product · In stock 0 piece · Link a supplier to order» 로 발주 화면에 뜬다. Chicken Noodles 같은 조리 메뉴가 재고아이템처럼 보이는 이유다.
3. **09-04 Irene 확정(TRADE_STRUCTURE §2-1)** 뒤로 «그대로 파는 물건» 의 정석은 *재고아이템을 만들고 메뉴가 그것을 가리키는 것* 이 됐다. 10-15 설계(D1)에서 자체재고 메뉴를 **새로 만드는 문** 은 닫았지만, **이미 있는 메뉴를 목록에 올리고 공급처를 붙이는 문** 은 «운영에 쓰는 곳이 있을지 몰라 운영 건수를 센 뒤 지운다(D5)» 로 미뤄 둔 채였다. 오늘 그 건수를 셌다.

## 3. 운영 실측 — 이 길을 실제로 쓴 곳이 있나 (읽기 전용 · 2026-12-15)

| 항목 | 결과 |
|---|---|
| 메뉴 자체 수량(`products.current_stock`)이 0 이 아닌 것 | **0건** (최소재고 넣은 것도 0건) |
| 메뉴로 들어온 재고 장부 줄 | **0건** |
| 메뉴를 가리키는 발주 줄 | 2건 — 둘 다 매장 10 Hotteok, **둘 다 취소**, 수령 0 |
| 메뉴에 붙은 공급처 연결 | 3건 (아래) |

3건 모두 **같은 물건이 이미 재고아이템으로 따로 있다** — «같은 물건 두 줄» 사고의 흔적이다.

| 연결 | 매장 | 메뉴 | 같은 물건의 재고아이템 |
|---|---|---|---|
| #2078 | 10 | Yakgwa | 재고아이템 «Yakgwa (궁중약과)» 가 **같은 공급업체 상품(#726)** 에 이미 연결(#1037) · 재고 40 |
| #1418 | 8 (K-DINE IPC) | ADD Slice CHEESE | 재고아이템 «Sliced Cheese _ Emborg sandwich» 가 **같은 공급업체 상품(#798)** 에 이미 연결(#1416) |
| #2077 | 10 | Hotteok | 재고아이템 «Hotteok (삼립호떡 HOIHOI)» 재고 14 · «Hotteok Mini size» 가 따로 있음. 다만 이 공급업체 상품(#722)은 메뉴에만 붙어 있음 |

⇒ **빼도 잃는 재고·진행 중 발주가 없다.** 그대로 파는 물건(호떡·약과)은 이미 재고아이템으로 사고 있다.

## 4. 결정

**D1. 매장(RA)에서 «메뉴 자체가 재고» 길을 닫는다.** 매장 메뉴는 발주 목록에 안 나오고, 공급처를 못 붙이고, 발주 줄이 될 수 없다. 그대로 파는 물건은 지금 있는 정석 한 길 — 재고아이템 + 메뉴 폼의 «Stock Item (direct)» (또는 카탈로그 «Add as menu», 재료 화면 «그대로 팔기») — 만 쓴다. 새 목록·새 경로·DB 변경 없음. 지우기만 한다.

**D2. 브랜드(BG)는 이번에 안 바꾼다.** 브랜드 프로덕트는 실제로 «파는 재고 상품» 이고(`product_kind='stock'`), 출고 차감·가용량 계산이 그 자체 재고를 읽는다. 운영에 수량이 있는 행도 있다(#185·#186 각 18 pack). 브랜드 발주 목록은 이미 «재고아이템에 연결된 프로덕트» 를 빼고 있다. 브랜드 쪽 자체 재고 정리는 TRADE_STRUCTURE §5-7 의 별건으로 남긴다.

**D3. 지난 기록은 그대로 둔다.** 취소된 발주 줄 2건은 기록이라 손대지 않는다. DB 칸(`purchase_order_items.product_id` · `ingredient_seller_products.product_id` · `products.current_stock`)도 안 지운다 — 브랜드 쪽과 같은 코드가 쓰고, 지난 줄을 읽어야 한다.

**D4. 메뉴에 붙은 공급처 연결 3건은 «끔»(is_active=0)으로 정리한다 — 운영 쓰기라 Irene 승인 뒤.** 안 끄면 화면에서 안 보이는 유령 연결이 남고, 특히 호떡(#722)은 카탈로그에서 «이미 연결됨» 으로 보이는데 정작 살 줄이 없는 상태가 된다. 끄면 카탈로그에서 다시 «내 재고에 담기» 가 되어 매장이 재고아이템에 붙일 수 있다. 지우지 않고 끄기만 하므로 되돌릴 수 있다. 매장 8 건(#1418)은 메뉴 표가 아니라 공급처 연결 표의 줄이라 «IPC 메뉴 무접촉» 규칙이 적은 범위(메뉴·옵션 표) 밖이지만, 매장 8 이라 Irene 에게 같이 확인한다(§7).
- 승인 전에도 화면이 유령 연결에 속지 않게, 코드에서 매장 구매자의 «이미 연결됨» 판정은 메뉴 연결을 안 읽는다(아래 ⑤). 그래서 D4 가 늦어져도 매장이 막히지 않는다.

**D5. 판매 때 메뉴 자체 수량을 깎는 코드(`inventoryDeductionService` 자체재고 분기)는 무접촉.** 운영 수량이 전부 0 이라 «0 에서 0» 으로 아무 줄도 안 남긴다. 주문·재고 무결성 코드라 이번 범위에 넣지 않는다. 수령·반품·되돌리기의 프로덕트 분기도 브랜드와 한 몸이라 무접촉.

## 5. 구현 범위 (팀원)

서버
1. `dev-backend/routes/purchase-orders-crud.js` 발주 줄 검사(약 1045~) — **매장 쪽 `product_id` 줄은 400** `code: 'MENU_NOT_STOCK_ITEM'`(«Menu items can't be ordered — order the stock item instead»). `brand_product_id` 분기는 그대로. (화면만 숨기면 열린 탭·저장된 장바구니로 들어온다 — 문은 서버에서 닫는다.)
2. `dev-backend/services/restaurantCatalogLink.js` `existing_product_id` 가지(약 104~124) — 같은 코드로 400. 새 연결이 더 생기지 않게.
3. `dev-backend/routes/restaurants-ingredients.js` `GET /:restaurantId/stock-products` 라우트 삭제. `utils/restaurantStockScopes.js stockProductWhere` 삭제.
4. `dev-backend/utils/poApprovalExemptions.js` — `scope === 'product'` 후보 찾기·확인 두 곳 제거(운영 규칙은 `seller` 범위 4건뿐, `product` 0건). 화면 `components/PurchaseOrders/OwnerApprovalRulesPanel.tsx` 의 `get('product', …)` 호출과 «(product)» 꼬리표도 같이 뺀다. ENUM 값은 건드리지 않는다.
5. `dev-backend/utils/catalogLink.js` «이미 연결됨» 조회(약 332) — 매장 구매자일 때 `product_id` 조건을 뺀다(브랜드 `brand_product_id` 는 그대로).

화면
6. `dev-frontend/src/pages/PurchaseOrders/NewPurchaseOrderPage.tsx`
   - `fetchMine` 의 `stockProductsUrl` 을 브랜드일 때만(매장 가지 삭제).
   - 저장된 장바구니(localStorage) 복원 때 매장 구매자의 `product_id` 줄은 버린다.
   - `connectTarget.kind === 'product'` 가지들(1864·1945·1966·2108·2518 부근)은 매장 줄이 더는 안 생기므로 정리. `brand_product` 가지는 그대로.
7. `dev-frontend/src/components/Common/ConnectSellerModal.tsx` · `RegisterExternalSupplierModal.tsx` — `targetKind === 'product'` 가지 제거.
8. `dev-frontend/src/pages/MenuManagement/MenuManagementPage.tsx` — 매장 메뉴 폼의 «Stock for this item»(수량·단위·최소재고) 세 칸을 **숨긴다**(두 곳, 약 2001~ · 2390~). 저장은 불러온 값을 그대로 보내므로 데이터는 안 바뀐다. «Stock Item (direct)» 칸은 그대로 — 그게 정석 길이다. 번역 키 `trackStock`·`trackStockHelp` 는 안 쓰이면 4개 언어에서 같이 뺀다.

문서
9. `docs/PURCHASE_ORDER_SYSTEM.md §5 Q1` 과 §5-2 에 «매장 쪽은 2026-12-15 닫음(이 문서)» 한 줄 · `docs/TRADE_STRUCTURE.md §5-7` 에 운영 실측(매장 0 · 연결 3 · 발주 줄 2 취소)과 «매장은 닫힘, 브랜드만 남음» 을 적는다. `scripts/report-self-stock-product-links.js` 머리말도 맞춘다.

건드리지 않는 것: 🔒 인쇄·KDS 보호파일 · `inventoryDeductionService` · 수령/반품/되돌리기 프로덕트 분기 · 브랜드 `stock-products` · DB 구조 · 매장 8 메뉴 표.

## 6. 검증

- **계약(health-check `inventory`)**: ① 데모 매장 38 에서 레시피 없는 메뉴를 `product_id` 로 발주 → 400 `MENU_NOT_STOCK_ITEM` · 발주 0건 생성 ② `from-catalog` 에 `existing_product_id` → 400 · 연결 0건 ③ `GET /restaurants/38/stock-products` → 404 ④ 브랜드 `brand_product_id` 발주·수령과 `GET /product-ingredients/stock-products` 는 전과 같음(회귀) ⑤ 재고아이템 + «Stock Item (direct)» 메뉴: 재고아이템으로 발주·수령 → 재고 오름 → 그 메뉴 판매 → 재고아이템에서 1 빠짐(정석 길이 살아 있음).
  - 지금 health-check 에 매장 메뉴를 `product_id` 로 사고 수령하는 옛 계약(6689 줄 부근)이 있다 → 위 ①로 바꾼다(지우기만 하지 말 것).
- **고장주입**: ①의 서버 차단을 빼면 ①이 실패해야 한다 · ⑤의 «이미 연결됨» 에서 매장 `product_id` 를 되살리면 «메뉴에만 붙은 공급업체 상품이 카탈로그에서 미연결로 보인다» 검사가 실패해야 한다.
- **실브라우저(매장 관리자·데모 38)**: 발주 화면 My Stock Items 에서 «Product» 꼬리표 줄 0개 · 메뉴 이름으로 검색해도 재료만 나옴 · 장바구니에 옛 메뉴 줄을 넣어 둔 채 열어도 깨지지 않고 그 줄만 빠짐 · 메뉴 폼에 «Stock for this item» 없음·«Stock Item (direct)» 있음 · 오너 승인 예외 패널 검색에 메뉴가 안 나옴. 브랜드 계정 발주 화면은 전과 같음.
- **기계 게이트**: 빌드 1회 뒤 `verify-all --full` 1회 · `check-print-guard` 변경 0 · `check-sensitive-diff`. 발주 생성 문을 바꾸므로 끝난 뒤 Fable 검증 1회 대상이다.
- **배포 뒤 운영 읽기 확인**: 메뉴 수량 ≠0 여전히 0건 · 새 `product_id` 발주 줄·연결 0건.

## 7. Irene 에게 물을 것

코드 변경(D1·D2·D3·D5)은 Irene 원문 그대로라 묻지 않고 진행한다. 남는 것은 운영 데이터 3줄(D4)뿐이다.

**Fable 권고:** 끈다. 세 건 모두 같은 물건이 재고아이템으로 따로 있고(약과·치즈는 같은 공급업체 상품에 이미 연결), 메뉴 쪽 연결로 들어온 재고는 0 이며, 지우지 않고 끄는 것이라 되돌릴 수 있다. 매장 8 건은 메뉴 표가 아닌 공급처 연결 표의 줄이라 «IPC 메뉴 무접촉» 범위 밖으로 본다 — 그래도 매장 8 이라 빼 달라고 하시면 그 한 줄만 남겨도 화면 동작에는 지장이 없다(코드가 더는 안 읽는다).

**운영에서 메뉴에 붙어 있는 공급처 연결 3건(매장 10 Hotteok·Yakgwa, 매장 8 ADD Slice CHEESE)을 다음 배포 때 «끔» 으로 정리할까요?**
