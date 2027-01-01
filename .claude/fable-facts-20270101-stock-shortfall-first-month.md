# 사실 묶음 — 재고 0 부족분 · 첫 달 실제 사용 음수 · 다시 완료 때 추가 품목 (2027-01-01 · 작업방 9c9506b6 · 조사 = Opus)

## Irene 이 맡긴 글 (원문)
[고치기 · 재고/원가 숫자] 유료 고객 첫 달에 보이는 숫자 2가지를 설계 1건으로 (Fable design/calc 대상 — 설계 통과 전 구현 시작 안 함)
1. 재고가 0 인 재료는 팔아도 아무 기록이 안 남는다 → 사장님은 «얼마나 모자랐는지» 를 볼 수 없고 이론 사용량도 비어 보인다.
2. 식재료비 보고서에서 초기 재고를 넣은 첫 달은 «실제 사용» 이 음수로 나온다(시험 여정: 실제 −36.6% · 이론 14.73%). 계산 앞뒤는 맞지만 첫 유료 고객이 첫 달에 보는 숫자다.
3. 같은 설계에서 같이 정할 것: 완료 → 되돌림 → 품목 추가 → 다시 완료하면 추가한 품목은 재고에서 안 빠진다(주문당 차감 1번 규칙 D74 와 맞물림).
지킬 것: 주문 1건 차감 1번(D74)·수율 나누기(D73) 그대로 · 🔒 routes/orders-crud.js 와 인쇄 보호 파일 무접촉 · 지난 운영 데이터 소급 수정 안 함 · 시작할 때 이미 누가 고쳤는지 먼저 확인.

앞 판정: `.claude/fable-verdict-20261229-paid-launch-stock-recipe-po.md` · `.claude/fable-gate-20261229-paid-launch-stock-recipe-po.md` §4 · `docs/DECISIONS.md` D73·D74. 이미 고친 흔적 없음(git log·코드 확인).

## A. 판매 차감 — `dev-backend/services/inventoryDeductionService.js` (보호 파일 아님)
- 부르는 곳은 🔒 `routes/orders-crud.js:1847~1854` 하나(완료로 바뀌는 순간, 주문 줄 전체를 넘김, 결과의 `deductions.length`·`warnings` 만 서버 로그로). 반환 모양을 바꾸면 거기가 깨질 수 있음.
- 갈래 4개: 레시피 재료 · 재료 직결(1:1) · 상품 자체 재고 · 옵션 재료. 넷 다 `min(필요량, 재고)` 만 빼고, 0 이면 장부 줄 없음. 일부만 모자라면 레시피·옵션 갈래는 모자란 몫을 어디에도 안 남김(로그 warnings 만; 옵션은 그것도 없음). 상품 갈래만 메모에 `[stock_shortfall n]`.
- `[batch_shortfall n]` 메모는 다른 뜻(재고는 뺐는데 입고 묶음으로 못 덮은 몫).
- D74 판정: 주문 행 FOR UPDATE → 이 주문의 `order_deduct` 장부 줄이 하나라도 있으면 통째로 건너뜀. 그래서 ① 추가 품목이 안 빠짐 ② **첫 완료 때 모든 재료가 0 이라 줄이 안 남은 주문은, 재고를 넣고 다시 완료하면 그때 빠짐**(지금 동작).
- 장부 쓰기는 `services/stockLedger.js record()` 한 곳. 변화 0 이면 줄을 안 남김(`keepZero` 를 주면 남김; 그때 cost_value 는 change 로 계산하므로 0).
- 주문 줄에는 믿을 고유 번호가 없음: 줄 id 는 카트 임시 번호·상품 번호가 섞이고 없는 줄도 있음. 수량만 늘리는 수정·줄 취소·수량 줄이기도 가능.
- 음수 재고 금지는 지금 규칙(재고 화면·발주점·실사가 전제).

## B. 장부 표 `inventory_transactions`
- 칸: entity_type/entity_id/restaurant_id · ingredient_id|product_ingredient_id|product_id|brand_product_id · transaction_type ENUM(initial purchase order_deduct stock_take waste adjustment return_in return_out production) · quantity_change(12,4) · unit · stock_after · order_id · unit_cost · cost_value · base_quantity · reason_code · notes · created_at(주문 날짜가 아니라 차감한 때).
- 읽는 곳(전부): 식재료비 `services/foodCostReport.js` · 발주점 `utils/reorderMath.js:59`(최근 28일 order_deduct+waste 의 −quantity_change 합 ÷ 기록 있는 날 수 → 하루 사용량. 재고 0 이던 날 팔린 양은 안 들어감) · 준비도 `inventoryValuation.js:102`(order_deduct 줄 수) · 재고 이력 화면(`inventory-core.js:683`, 브랜드 `brand-inventory.js:373`·`product-ingredients.js:244`) · 실사 중 움직임 보정 `inventory-core.js:1051`(quantity_change 합) · 장부 합=현재고 대조 `utils/ledgerDrift.js`(quantity_change 합·stock_after 사슬) · 발주 되돌림 `poStockReversal.js:192`(브랜드 판매) · 검사 suite `stock-ledger.js:43`(원가 있는데 cost_value 빈 줄).
- 브랜드·푸드코트 판매 출고(`seller-orders.js`)도 같은 유형 `order_deduct` 를 쓰지만 purchase_order_id 쪽이고 order_id 는 비어 있음.
- 표·칸 추가는 `scripts/migrate-*.js`(멱등)+`migrations.registry.json` deploy 등록. ENUM 은 expandEnum 만. 매장 삭제(`restaurants-crud.js:2291`)·공용 정리 도구(`hc-residue.js`)·주문 영구 삭제가 이 표를 따라다님 — 새 표를 만들면 그 자리들도.

## C. 식재료비 보고서 `services/foodCostReport.js` + `utils/foodCostMath.js`
- 실제 = 기초 + 매입(purchase+return_in+return_out) − 기말. 이론 = −order_deduct 금액. 설명됨 = −(waste+adjustment+production+initial). 설명 안 됨 = 실제 − 이론 − 설명됨 = 실사 차이 + 원가 변동분.
- 기초·기말 금액은 «지금 원가», 장부 금액은 «그때 원가».
- 시험 여정 숫자(개발): 기초 0 · 매입 100 · 기말 154.90 · initial 로 넣은 재고 79 · 실제 −54.90 · 이론 22.10 · 설명됨 −79 · 실사 차이 2 · 설명 안 됨 2 · 매출 150 → 실제 −36.6% · 이론 14.73%. (실제 54.90 에 79 를 더하면 24.10 = 이론 22.10 + 실사 2.00.)
- 같은 음수가 나는 다른 길: 처음 재고를 «초기 재고» 가 아니라 «조정(adjustment +)» 이나 첫 실사(stock_take +)로 넣은 경우 · production(원재료 −, 준비 재료 +).
- «초기 재고» API(`inventory-core.js:383`)는 이미 재고가 있는 재료에도 쓸 수 있음(setTo, 차이만 장부에). 즉 첫 달이 아니어도 initial 줄이 생길 수 있음.
- 본사 창고 보고서(`stockItemCost`, 브랜드)도 같은 식(`ingredientPeriod`)을 씀.
- 기간은 사용자가 고름(하루도 가능). 기존 계약 시험: `tests/food-cost-math.test.js`(그중 «만들기·조정·초기재고는 설명되는 사용» 이 initial 2 → 실제 −1 을 기대) · health-check «원가 ①»(매입1.00/판매0.40/폐기0.10/실사0.05 → 실제 0.55).
- 화면 `dev-frontend/src/pages/Reports/FoodCostTab.tsx`: 카드 5개(매출·실제·이론·폐기·설명 안 됨) + 재료별 표(기초·매입·기말·실제·이론·폐기·설명 안 됨) + 위쪽 안내문(실사 없음·금액 모르는 줄 수). 번역 `inventory.json costReport.*` 4언어.
- 재고 없는 재료를 팔면: 이론이 실제 팔린 레시피보다 작게 나옴. 반대로 실제 사용도 장부 기반이라 그 몫이 비어 있음.
- 수익성 화면은 이 보고서가 아니라 `utils/productCost`(지금 레시피 × 팔린 수) 를 쓰므로 영향 없음.

## D. 운영 실측 (읽기 전용 · 2027-01-01)
- 매장 장부: 8번 order_deduct 3003줄/주문 1266건(09-13~), purchase 645 · adjustment 7. 10번 purchase 782 · stock_take 19 · adjustment 28 · 판매 차감 0. 28번 purchase 88. 29번 purchase 111·adjustment 2. **매장의 initial 줄은 전 운영 0건**(브랜드 1번만 21건).
- 켜진 재료 중 재고 0: 8번 24/139 · 10번 208/406 · 28번 91/91 · 29번 13/33.
- 메뉴에 레시피가 걸린 수: 8번 77/112, 10·28·29 는 0(직결도 0). 10·28·29 는 메뉴가 «상품 자체 재고» 갈래로 떨어지고 그 재고는 0.  10번만 메뉴 226개 — 지금 부족분을 «상품 자체 재고» 갈래까지 적으면 팔린 줄마다 기록이 생김.
- 12-29 사실 묶음: 최근 21일 완료 주문 중 장부 줄이 생긴 것 8번 155/1177 · 나머지 0. 8번 레시피 재료 줄 483 중 472 가 재고 0(당시).
- 완료→되돌림 기록: 8번 4 · 10번 6 · 16번 10 · 29번 1.

## E. 제약
- 운영 배포·운영 DB 쓰기 없음. 🔒 보호 파일 8개 무접촉(orders-crud.js·POSTerminalPage·MainLayout 등). KDS 단계 로직 무접촉.
- 음식 나간 뒤의 차감 실패는 주문 완료를 막지 않음(지금 그대로).
- `docs/TRADE_STRUCTURE.md`: 재료·상품·가격 개념에 새 목록·새 표를 더하려면 구조 문서 먼저.

---
# 2회차 검증용 사실 (팀원 기록 · 2027-01-01)

## 정정 — 1회차 사실이 틀렸던 곳
- §C «initial 로 넣은 재고 79» 는 틀림. 여정 장부를 줄 단위로 보니 **initial 140(40+100) 과 손 조정 −61(−6100 g «Manual adjustment»)** 이고 합이 79. 그래서 새 식으로 여정을 실제로 돌리면 설계 §6 H 의 24.10(16.07%) 이 아니라 **등록 140 · 실제 85.10(56.73%) · 설명되는 사용 61 · 설명 안 됨 2.00 · 이론 22.10(14.73%)**. 85.10 = 22.10 + 61 + 2. 설계 식 그대로의 결과이고, H 숫자(초기 79·조정 0)는 jest 에 식 사례로 들어가 통과.

## 구현
- 새 파일: models/StockShortfall.js · scripts/migrate-stock-shortfalls.js · dev-frontend/e2e/food-cost-shortfall.spec.js
- 바뀐 파일: services/inventoryDeductionService.js · services/foodCostReport.js · utils/foodCostMath.js · utils/reorderMath.js(ledgerUsage) · models/index.js · routes/restaurants-crud.js(매장 삭제) · scripts/lib/hc-residue.js · scripts/health-check.js · scripts/migrations.registry.json · tests/food-cost-math.test.js · FoodCostTab.tsx · locales 4개 inventory.json · sw.js(6.63) · docs/TRADE_STRUCTURE.md §5-13 · docs/DECISIONS.md D74·D81·D82
- 장부 줄을 따라 지우는 서비스 코드는 restaurants-crud.js 한 곳뿐(grep 전수). 데모 자정 초기화는 장부 줄을 안 지움 → 안 붙임. 일회성 manual 마이그 migrate-dedupe-2026-09.js(재료 병합)는 안 고침.
- 응답 필드를 읽는 다른 곳 없음(FoodCostTab 하나).
- 고친 기존 단정: jest «만들기·조정·초기재고…» 1건(실제 1·설명 1·설명 안 됨 0). health-check 기존 단정은 기대값 고친 것 0(부족분 정리 줄만 추가).
- 알아둘 점: 배포 전에 완료된 옛 주문을 배포 뒤 되돌렸다 다시 완료하면, 옛 완료 때 0 이라 안 적힌 재료는 «처리한 양 0» 이라 그때 빠지거나 부족분으로 적힌다(옛 규칙은 장부 줄이 하나라도 있으면 통째로 건너뜀).

## 숫자
- health «재고 부족 ①»(A·B·B2·C·C2·E·F) «②»(G·I·K·K2) 통과 · inventory 전체 200/200 · «유료 점검» 4/4(동시 완료 3개 포함) · jest 12/12
- 고장주입 3/3 잡힘: ① B «100,100»·B2 «400» ② K2 true ③ jest 3건 실패 + G·I 실패 → 원복 뒤 통과
- 마이그 2회: «표 만듦» → «이미 있음 — 변경 0» · 레지스트리·스키마 대조 OK · print-guard 8/8 · 검사 뒤 새 표 잔재 0
- 새 매장 여정: OK 45 · BAD 1(PATCH /orders/:id 완료 — 🔒 기존에 알던 것) · 매장 삭제 뒤 잔재 0
- 화면: 새 시험 e2e/food-cost-shortfall.spec.js 10건 × 3회 연속 통과(4언어 1360 · en/ms 1280 · en/ms 390 · 음수 안내 · 안내 없음). 첫 실행에서 en/ms 1360 표가 30px 넘침 → 재료 표 숫자 머리글만 두 줄로 접히게(WRAP_HEAD) 고침. 빌드는 그래서 2회. 화면 버전 6.63.
- verify-all --full: 25/26(health 전체·인스펙션·인쇄 라우트·타입·i18n·실브라우저 전 역할 포함). 남은 1 = 배포 기록 파일(배포 준비 때 만듦).
- 데모 38 에 확인용 데이터 1벌 남김(재료 132623 «Check chicken (stock ran out)» · 주문 83371 · 부족분 500 g RM10): 그날 보고서 등록 30 · 실제 30(30%) · 이론 40(40%) · 부족분 10.
- 다른 방의 미커밋 변경(.claude/hooks·settings·llms·sitemap·mobile-app·.gitignore)은 이 일이 아님.
