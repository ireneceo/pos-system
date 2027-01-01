# [Fable 설계] 재고 부족분 기록 · 첫 달 «실제 사용» · 다시 완료 때 추가 품목 (2027-01-01 · 작업방 9c9506b6)

사실: `.claude/fable-facts-20270101-stock-shortfall-first-month.md` · 앞 판정 `.claude/fable-verdict-20261229-paid-launch-stock-recipe-po.md` §3-1·3, 검증 §4-1·3·4
호출 종류: `design` + `calc` (1회차 = 이 문서). 구현 뒤 `gate` 검증 1회(새 표 + 차감·원가식 변경)로 끝.
Fable 직접 확인: `services/inventoryDeductionService.js` 전체 · `services/stockLedger.js` · `services/foodCostReport.js` · `utils/foodCostMath.js` · `utils/reorderMath.js ledgerUsage` · `inventoryValuation.restaurantReadiness` · 호출부 `orders-crud.js:1847`(읽기만) · DECISIONS D73·D74.

## 0. 정한 것 (한눈에)

| # | 결정 | 새 결정 번호 |
|---|---|---|
| 1 | 못 뺀 몫은 **장부가 아니라 새 표 `stock_shortfalls`** 에 적는다. 음수 재고는 계속 금지. 장부(`inventory_transactions`)는 «재고가 실제로 움직인 줄» 만 — 읽는 곳 9군데 무접촉 | D81 |
| 2 | 주문 차감은 **«이 주문이 요구하는 양 − 이미 처리한 양(뺀 것 + 부족분으로 적은 것)» 만** 처리한다. 같은 몫은 한 번만(D74 유지) · 다시 완료 때 추가·증량분은 빠진다 · 줄이거나 뺀 품목은 되돌리지 않는다(D74 뒷절 그대로) | D81 (D74 를 «바뀜→D81» 로) |
| 3 | 식재료비: **이론 사용 = 뺀 것 + 부족분**(레시피대로의 전체). 부족분은 따로 보이고 «설명 안 됨» 에는 넣지 않는다 | D82 |
| 4 | 식재료비: **초기 재고 등록은 «기초 재고에 더하는 것»** 이지 «설명되는 사용(−)» 이 아니다. 재료의 **장부 첫 줄**이 양수 조정·양수 실사여도 같은 취급. 그래도 합계 실제 사용이 음수면 % 를 숨기고 까닭을 적는다 | D82 |
| 5 | 발주점 하루 사용량에 부족분을 더한다 — **장부 줄이 한 번이라도 있는 재료만**(재고 관리 안 하는 재료에 발주 제안이 쏟아지지 않게) | D81 |

지난 데이터는 고치지 않는다(새 표는 빈 채 시작 · 옛 주문 부족분 소급 없음). 4번은 저장값이 아니라 **보고서 계산**이라 지난 기간도 새 식으로 보인다(초기 재고 줄이 있는 곳 = 운영에선 브랜드 1번 본사 창고 21줄뿐 — 실제 사용·설명됨이 같은 금액만큼 같이 움직이고 «설명 안 됨» 은 그대로).

🔒 `routes/orders-crud.js` 와 보호 파일 8개 무접촉. 반환 모양(`success`·`deductions[]`·`warnings[]`)은 유지.

## 1. 왜 이렇게 (버린 안)

- **음수 재고 허용** — 재고 화면·실사·발주점·장부 합=현재고가 전부 «0 이상» 을 전제. 버림.
- **장부에 0 줄(keepZero)·새 유형** — 재고 이력이 0 줄로 덮이고, 발주점의 «기록 있는 날 수» 가 늘어 하루 사용량이 거꾸로 줄며, 금액 칸이 변화량으로 계산돼 0 이 된다. 읽는 곳 9군데를 전부 다시 봐야 한다. 버림.
- **D74 그대로(추가 품목 안 빠짐을 한계로 둠)** — 부족분을 적기 시작하면 어차피 «이 주문에서 이미 처리한 양» 을 알아야 한다(안 그러면 재고 0 주문을 다시 완료할 때 부족분이 두 번 적힘). 그 셈을 하면 추가분 처리는 덤으로 풀린다.
- **상품 자체 재고 0 인 판매까지 전부 기록** — 운영 10·28·29번은 메뉴 전부가 이 갈래·재고 0(재고 관리 안 함). 팔린 줄마다 기록이 생기고 읽는 보고서도 없다. 버림(§2-4).

`docs/TRADE_STRUCTURE.md` 대조: 새 표는 재료·상품·가격의 **새 목록이 아니라 새 사실(못 뺀 판매)** 이다. 재료 줄을 복제하지 않고 기존 재료/상품 id 를 가리키기만 한다. 구조 문서에 절을 먼저 더한다(§7).

## 2. 판매 차감 — `services/inventoryDeductionService.js` `deductOnce` 다시 짜기

### 2-1. 새 표 `stock_shortfalls` (DB FK 없음 · ENUM 없음)
| 칸 | 형 | 뜻 |
|---|---|---|
| id | BIGINT PK AI | |
| restaurant_id | INT NOT NULL | |
| order_id | INT NULL | 주문 행 id(못 찾으면 NULL) |
| ingredient_id | INT NULL | 재료 갈래(레시피·직결·옵션) |
| product_id | INT NULL | 상품 자체 재고 갈래 — 둘 중 하나만 |
| quantity | DECIMAL(12,4) NOT NULL | 못 뺀 양(> 0 · 재고 단위) |
| unit | VARCHAR(20) | |
| unit_cost | DECIMAL(12,4) NULL · base_quantity DECIMAL(12,4) NULL | 그 순간 원가 근거(`stockLedger.costBasisOf` 그대로) |
| cost_value | DECIMAL(12,2) NULL | **양수** = quantity ÷ base_quantity × unit_cost · 원가 모르면 NULL |
| notes | VARCHAR(255) NULL | 장부 메모와 같은 글 |
| created_at | DATETIME NOT NULL | 적은 때(장부와 같은 눈금) |
색인: `(restaurant_id, created_at)` · `(order_id)` · `(ingredient_id, created_at)` · `(product_id)`.
- 모델 `models/StockShortfall.js`(updatedAt 없음) + `models/index.js` export. association 은 만들지 않는다(읽기는 raw SQL).
- 마이그 `scripts/migrate-stock-shortfalls.js` — `CREATE TABLE IF NOT EXISTS stock_shortfalls`(표 이름 글자 그대로) · 멱등 · 끝나면 exit · `migrations.registry.json` 에 `deploy`. `check-schema-coverage.js`·`check-migration-registry.js` 통과.
- 따라 지우는 곳: `routes/restaurants-crud.js:2291` 옆(restaurant_id) · `scripts/lib/hc-residue.js` 의 orders(order_id)·products(product_id)·ingredients(ingredient_id) deps 와 매장 묶음 · 그 밖에 **장부 줄을 order_id·ingredient_id·product_id 로 지우는 곳을 grep 으로 전수 나열해 같은 자리에** 붙인다(데모 자정 초기화 포함). 그 자리가 🔒 파일 안이면 붙이지 않고 보고에 적는다.

### 2-2. 흐름 (한 트랜잭션 · 순서 고정)
1. **첫 문장** = 주문 행 잠금(지금 그대로, `orderRef.id` 있을 때).
2. **이미 처리한 양** 읽기(잠금 없는 일반 읽기 — 장부·새 표 어느 쪽도 FOR UPDATE 금지, 갭 잠금 교착):
   - 장부: `order_id = 이 주문 AND transaction_type='order_deduct'` → 대상별(`ingredient_id` / `product_id`) `SUM(-quantity_change)`
   - 새 표: `order_id = 이 주문` → 대상별 `SUM(quantity)`
   - `handled[key] = 둘의 합`. key = `ing:<id>` / `prod:<id>`. `orderRef.id` 없으면 빈 Map(지금처럼 매번 처리).
3. **요구량 모으기**(쓰기 없음): 주문 줄을 지금과 **똑같은 규칙**으로 돈다 — 세트 구성품 풀기 · `resolveProductId` · 우선순위 레시피 > 직결(1:1) > 상품 자체 재고 · 옵션 재료(`selectedOptions`, 수량 = `oi.quantity × 주문 수량`, 환산 없음) · 단위 환산 불가 줄은 warnings 만(요구량에 안 넣음) · 미식별 줄·레시피 없음 세기(`unresolved_line`·`skipped_no_recipe`) 그대로.
   - `need[key] = { kind, row, qty(줄마다 round4 해서 더하고 합도 round4), unit, labels[], source }` — 같은 재료가 여러 줄·옵션에 나오면 **한 key 로 합친다**. `labels` = `"<이름> x<수량>"`, 옵션은 `Option "<이름>" x<수량>`. `source` = 처음 만난 갈래(`recipe`·`direct`·`product_stock`·`option: 이름`).
4. **처리**: key 를 `kind, id` 오름차순으로 정렬해 돈다(잠금 순서가 고정돼 교착도 준다).
   - `todo = round4(need.qty − (handled[key] || 0))`. `todo <= 0` 이면 건너뜀.
   - 재고 잠금 읽기: 재료 = `stockLedger.lockAndReadStock` · 상품 = `Product.findByPk(lock UPDATE)` 의 `current_stock`(지금 그대로).
   - `take = min(todo, 재고)` · `short = round4(todo − take)`.
   - `take > 0`: 재료면 FIFO(`deductStockFIFO`) → `stockLedger.record(order_deduct, delta −take, refs.order_id)` → 저재고 알림(지금 그대로). 상품이면 `stockLedger.record` 만. 메모 = `Order #<번호> - <labels 를 ", " 로 이음>`(240자 넘으면 자르고 `…`) + 다시 완료로 더 뺀 줄이면 ` [added]` + 기존 꼬리표 `[batch_shortfall n]`(재료) / `[stock_shortfall n]`(상품) 그대로.
   - `short > 0` 이고 **적는 조건**(§2-4)이면 `StockShortfall.create`(같은 트랜잭션 · 원가 = `stockLedger.costBasisOf(target, restaurantId, transaction)` · 메모 같은 글). 재료 갈래는 warnings 에 지금 문구(`Insufficient stock - partial deduction` + required/available) — **옵션 갈래도 이제 같이** 남긴다. 상품 갈래 warnings 는 지금 문구 그대로.
   - `results.deductions` 는 지금 규칙 그대로: 재료는 `take > 0` 일 때만, 상품은 `todo > 0` 이면 항상(0 이어도). 새 필드 `results.shortfalls = [{ ingredient_id|product_id, quantity, unit }]`.
5. 반환: 지금 모양 + `shortfalls`. `already_deducted = (handled 가 비어 있지 않음) && (이번에 todo > 0 인 key 가 0개)`.
6. 데드락 재시도·오류 처리·`orderRef` 해석은 무접촉. `calculateRequiredIngredients`·`deductStockFIFO` 무접촉.

### 2-3. 동작이 바뀌는 곳 (전부 의도)
| 경우 | 전 | 후 |
|---|---|---|
| 같은 재료가 두 줄에 | 장부 2줄 | 장부 1줄(합) |
| 재고 0·일부 부족(재료) | 기록 없음 | 부족분 1줄 |
| 완료→되돌림→다시 완료 | 안 뺌 | 안 뺌(같음) |
| …→품목 추가·수량 늘림→다시 완료 | 안 뺌 | **늘어난 만큼만** 뺌 |
| …→품목 빼기·수량 줄임→다시 완료 | 안 뺌 | 안 뺌 · 되돌리지 않음 |
| 첫 완료 때 재료가 전부 0 → 재고 넣고 다시 완료 | 그때 뺌 | **안 뺌**(부족분으로 이미 적음 — 음식은 그때 나갔다) |
| 상품 자체 재고 0 → 재고 넣고 다시 완료 | 그때 뺌 | 그때 뺌(같음 — §2-4 로 적지 않으므로) |

알려진 한계(받아들임 · 운영에 완료→되돌림은 전 기간 21건): ① 두 완료 사이에 레시피를 고치면 그 차이만큼 더 빠지거나 안 빠진다 ② 품목을 빼고 같은 재료를 쓰는 다른 품목을 넣으면 그 재료는 덜 빠질 수 있다 → 실사로 맞춘다. 줄 고유 번호가 없어 줄 단위 대조는 하지 않는다.

### 2-4. 부족분을 적는 조건
- **재료 갈래(레시피·직결·옵션)**: 항상 적는다. 레시피를 건 것이 «이 재료를 센다» 는 뜻이고, 이론 사용이 완전해지려면 필요하다.
- **상품 자체 재고 갈래**: `take > 0`(재고가 있었는데 모자람)일 때만 적는다. 재고 0 인 채 팔린 것은 적지 않는다 — 재고 관리 안 하는 메뉴와 가를 근거가 없고 읽는 보고서도 없다. (이 갈래 부족분은 이번에 화면 어디에도 보이지 않는다 — 다시 완료 셈에만 쓰인다.)

## 3. 식재료비 보고서 — `utils/foodCostMath.js` + `services/foodCostReport.js` (`calc`)

### 3-1. 식 (재료 한 줄 · 합계 같음)
```
재고 등록(setup)  = initial 장부 금액(부호 그대로) + «장부 첫 줄» 이 양수 adjustment/stock_take 인 경우 그 줄 금액
실제 사용         = 기초 + 재고 등록 + 매입 − 기말
뺀 것(deducted)   = −order_deduct 장부 금액
부족분(shortfall) = stock_shortfalls 금액(기간 안 · 재료 갈래)
이론 사용         = 뺀 것 + 부족분
설명되는 사용     = −(waste + adjustment′ + production)      ※ initial 빠짐 · adjustment′ = 첫 줄 등록분을 뺀 나머지
설명 안 됨        = 실제 − 뺀 것 − 설명되는 사용             ※ 부족분은 넣지 않는다
실사 차이         = −stock_take′                              ※ 첫 줄 등록분을 뺀 나머지
원가 변동분       = 설명 안 됨 − 실사 차이
실제 %            = 매출 > 0 이고 실제 ≥ 0 일 때만, 아니면 null  ·  이론 % = 이론 사용 ÷ 매출
```
읽는 법(화면 안내문의 근거): `실제 = (이론 − 부족분) + 설명되는 사용 + 설명 안 됨`. 부족분은 «장부에 재고가 없어서 못 뺀 몫» 이라 실제(장부 기준)에는 없다 — 받은 물건을 재고에 안 넣었다는 신호.

### 3-2. 구현
- `ingredientPeriod(x)`: 입력에 `first_row_setup`(기본 0)·`shortfall_value`(기본 0) 추가. `EXPLAINED_TYPES` 에서 `initial` 제거. 출력에 `stock_setup_value`·`deducted_usage`·`shortfall_value` 추가, `theoretical_usage` = 뺀 것 + 부족분. 머리말 주석을 위 식으로 고친다.
- `totals`: 합 키에 위 3개 추가 · `actual_cost_pct` 는 `rev > 0 && actual_usage >= 0` 일 때만 · `actual_negative: actual_usage < 0` 추가.
- `periodLines`:
  - **첫 줄 등록분** 질의 1개 추가 — 대상별 `MIN(id)` 줄이 기간 안이고 `transaction_type IN ('adjustment','stock_take') AND quantity_change > 0` 이면, 그 줄 금액(`cost_value`, NULL 이면 수량 × 지금 원가 — 기존 추정 규칙)을 `byType[그 유형]` 에서 빼고 `first_row_setup` 에 더한다. 같은 `entityWhere`·`keyCol` 범위.
  - **부족분** 질의(매장 보고서만 — 인자로 `shortfallRid` 를 받을 때): `stock_shortfalls WHERE restaurant_id AND ingredient_id IN (:ids) AND created_at BETWEEN` → 대상별 수량 합·금액 합·금액 NULL 줄 수·NULL 줄 수량. NULL 은 지금 원가로 추정하고 `unknown_rows` 에 센다(장부 줄과 같은 규칙). 줄에 `shortfall_qty` 도 싣는다.
  - «아무 일도 없는 재료는 표에서 뺀다» 조건에 부족분 유무를 더한다(부족분만 있는 재료도 줄이 나온다).
- `stockItemCost`(본사 창고)는 부족분 없음(인자 안 줌) · 재고 등록 식은 같이 적용.
- 응답 필드를 읽는 다른 곳(`explained_usage`·`actual_usage`·`theoretical_usage`·`actual_cost_pct`)을 화면·서버 grep 으로 전수 나열해 보고(있으면 같은 뜻으로 맞춤).

### 3-3. 화면 `FoodCostTab.tsx` (기존 화면 손질 · 새 부품 없음 · 공용 StatCard/DataTable 그대로)
- 표: «기초» 칸 = `opening_value + stock_setup_value`. «이론» 오른쪽에 새 칸 **«Sold without stock»** = `shortfall_value`(0 이면 `—`, 0 보다 크면 금액 아래 작은 회색 글로 `shortfall_qty 단위`). 1360px 에서 잘리지 않는지 확인(잘리면 DataTable 표준 방식으로).
- 카드: «이론» 카드 보조 줄에 부족분 > 0 일 때 `Incl. RM x sold without stock`. «실제» 카드는 `actual_negative` 면 % 자리에 `—`.
- 위 안내문(기존 안내문과 같은 자리·같은 모양, 해당할 때만):
  - 부족분 > 0: en «RM {{v}} of theoretical usage was sold while stock showed zero. It is not in actual usage — add received goods to stock to close the gap.» / ko «이론 사용 중 RM {{v}} 는 재고가 0 으로 적힌 채 팔린 몫입니다. 실제 사용에는 없습니다 — 받은 물건을 재고에 넣으면 맞아집니다.»
  - 재고 등록 ≠ 0: en «Opening stock includes RM {{v}} registered during this period.» / ko «이 기간에 등록한 재고 RM {{v}} 를 기초 재고에 더했습니다.»
  - `actual_negative`: en «Actual usage is below zero: stock that was not in the books was added by a count or adjustment in this period. The next period will be accurate.» / ko «실제 사용이 0보다 작습니다. 장부에 없던 재고가 이 기간에 실사·조정으로 더해졌기 때문입니다. 다음 기간부터 맞습니다.»
- 번역 `inventory.json costReport.*` 4언어(zh·ms 는 같은 뜻으로). 통화 표시는 화면의 기존 금액 함수로(글자 «RM» 하드코딩 금지). 장식 이모지 금지.

## 4. 발주점 — `utils/reorderMath.js ledgerUsage` (`calc`)
- 재료별 `used += 28일 부족분 수량 합`, `days_with_data = 장부 날짜와 부족분 날짜의 합집합 수`(한 질의의 UNION 또는 날짜 목록 두 개를 합쳐 셈).
- **단, 그 재료에 이 매장 장부 줄(유형 무관)이 하나라도 있을 때만.** 없으면 부족분을 무시(지금과 같은 결과).
- `ledgerUsageBrand`·`pickDailyUsage`·`classify` 무접촉. 부르는 곳 5군데는 그대로(결과만 달라짐).

## 5. 건드리지 않는 것
🔒 보호 파일 8개 · KDS · `stockLedger.record` · 장부 표 구조·ENUM · 장부 읽는 곳(재고 이력·실사 보정·`ledgerDrift`·준비도·발주 되돌림) · 수익성 화면(`productCost`) · 수율(D73) · 완료 뒤 취소 무복구(D74 뒷절) · 운영 데이터. 설계에 없는 판단이 필요해지면 멈추고 사실만 남긴다.

## 6. 증명 (팀원이 돌리고 숫자를 남긴다 · 임시 매장/데모만 · 끝나면 지움)

재료 X: 단위 g · 원가 1.00 / 기준양 100 g. 메뉴 M: 레시피 X 100 g(수율 1).
| # | 하는 일 | 기대 |
|---|---|---|
| A | 재고 150 · M 2개 주문 완료 | 장부 1줄 −150(금액 −1.50) · 부족분 1줄 50(금액 0.50) · 재고 0 · 장부 합 = 현재고 |
| B | 재고 0 · M 1개 주문 완료 → 되돌림 → 다시 완료 | 장부 0줄 · 부족분 1줄 100(다시 완료해도 1줄) · `already_deducted` true |
| B2 | B 뒤 재고 500 넣고 되돌림 → 다시 완료 | 재고 500 그대로 |
| C | 재고 500 · M 1개 완료(→400) · 되돌림 · M 수량 2 로(또는 X 를 쓰는 다른 메뉴 추가) · 완료 | 400→300 · 이 주문 장부 합 −200 · 둘째 줄 메모에 `[added]` |
| C2 | C 뒤 한 번 더 되돌림→완료 / 수량 1 로 줄이고 완료 | 둘 다 300 그대로 |
| D | 같은 주문 완료 3개 동시 | 1회분만(기존 단정 그대로 통과) |
| E | 한 주문에 M 1개 + X 를 쓰는 옵션(30 g) 1개 · 재고 500 | 장부 1줄 −130 |
| F | 상품 자체 재고 메뉴 · 재고 0 판매 / 재고 1 인데 3개 판매 | 앞: 부족분 0줄 · 뒤: 장부 −1 + 부족분 2(`product_id`) |
| G | 보고서 — A 의 기간 | 뺀 것 1.50 · 부족분 0.50 · 이론 2.00 · 실제 1.50 · 설명 안 됨 0 |
| H | 보고서 — 시험 여정(기초 0·매입 100·기말 154.90·초기 재고 79·판매 22.10·실사 2·매출 150) | 재고 등록 79 · 실제 **24.10(16.07%)** · 이론 22.10(14.73%) · 설명되는 사용 0 · 설명 안 됨 2.00 |
| I | 장부가 없는 재료를 실사로 10(원가 1/1) 등록한 기간 | 재고 등록 10 · 실제 0 · 실사 차이 0 · 설명 안 됨 0 |
| J | 매입 5 가 첫 줄, 그 뒤 실사로 +3 인 기간(판매 없음) | 등록 0 · 실제 −3 · 설명 안 됨 −3 · 합계가 이것뿐이면 `actual_negative` true·실제 % null |
| K | 발주점 — 장부 있는 재료: 7일에 걸쳐 700 차감 + 다른 2일에 부족분 300 | used 1000 · days 9 |
| K2 | 발주점 — 장부가 한 줄도 없는 재료에 부족분만 | 결과에 없음(지금과 같음) |

- jest: `tests/food-cost-math.test.js` 에 G·H·I·J 의 식 부분 추가. 기존 «만들기·조정·초기재고는 설명되는 사용»(initial 2 → 실제 −1)은 **이 설계로 계약이 바뀐다** → 기대값을 실제 1 · 설명 1 · 설명 안 됨 0 으로 고치고 이름도 맞춘다(보고에 적는다).
- health-check: A·B·B2·C·F·K 를 `inventory`(또는 기존 «유료 점검 ①» 옆)에 단정으로. 기존 단정 중 «재고 0 주문은 다시 완료 때 뺀다»·«같은 재료 두 줄 = 장부 2줄» 을 전제한 것이 있으면 이 설계 숫자로 고치고 **고친 단정 목록을 보고**한다. «원가 ①»(0.55)은 그대로 통과해야 한다.
- 고장주입 3개(각 1회 · 넣고 → 실패 확인 → 원복): ① `handled` 에서 부족분을 빼면 B 가 실패 ② 실제 사용에서 재고 등록을 빼면 H 가 실패 ③ 발주점의 «장부 있는 재료만» 조건을 빼면 K2 가 실패.
- 마이그 두 번(둘째는 변경 0) · 매장 삭제·`hc-residue` 뒤 새 표 잔재 0 · `check-print-guard.js` 0건 · `check-sensitive-diff.js`.
- 화면: 식재료비 탭 실브라우저(PC 1360·폰) — 부족분 있는 기간·초기 재고 넣은 기간·빈 기간. 4언어 키 누락 0(`i18n:verify`).
- 순서(빌드 1회): 문서(§7) → 마이그·모델 → 차감 → 보고서 식 → 발주점 → 서버 증명·고장주입(빌드 불필요) → 화면·번역 → `build:dev` 1회 → `verify-all --full` 1회 → Fable 검증.

## 7. 문서
- `docs/TRADE_STRUCTURE.md`: «재고 부족 기록(stock_shortfalls)» 절 — 무엇(못 뺀 판매분) · 장부와의 경계(장부 = 움직인 재고, 이 표 = 못 움직인 몫, 재고 수량에 영향 없음) · 읽는 곳 3개(다시 완료 셈·식재료비 이론·발주점). **코드보다 먼저** 쓴다.
- `docs/DECISIONS.md`: D81(위 0-1·2·5, 지키는 곳 = 차감 서비스 + health 단정, D74 상태를 «바뀜→D81» — 취소 무복구는 D81 에 옮겨 적음) · D82(위 0-3·4, 지키는 곳 = `utils/foodCostMath.js` + jest). 번호가 이미 쓰였으면 다음 빈 번호.
- `utils/foodCostMath.js`·차감 서비스 머리말 주석.

## 8. 배포 때 적을 것
새 표 1개(빈 채 시작 · 되돌릴 때는 표를 그냥 둬도 무해) · 바뀌는 동작 §2-3 표 · 식재료비 숫자 정의 §3-1(지난 기간도 새 식으로 보임 — 초기 재고 줄이 있는 곳만) · 발주 제안이 «재고 0 인데 계속 팔리는 재료» 에 새로 뜰 수 있음.

## 9. Irene 에게 묻는 것
없음. (D74 앞절을 «같은 몫은 한 번만» 으로 다듬은 것은 맡긴 글 3번이 정하라고 한 범위다 — 보고에 적는다.)
