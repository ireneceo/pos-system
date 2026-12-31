# 스탭밀 한도(1인 1끼 / 1인 1일) + 초과분 결제 — Fable 설계 (2026-12-11)

> 작성: Fable(리더) · 요청: Irene 2026-12-11 · 상태: **설계 — Irene 확인 대기 · 구현 전**
> 규모: **대** (돈·매출 집계 공식 변경 + 주문 표 칸 2개 + POS 결제 창 + 설정 + 보고 화면). 구현 뒤 Fable `gate` 검증 1회.
> 관련 문서: 결제 원장 `docs/CASH_MANAGEMENT_SHIFT_CLOSE.md` §7 · 인쇄 규칙 `docs/PRINT_RULES_MATRIX.md` · 통계 `docs/STATISTICS_GUIDE.md`

## Irene 원문 (그대로)
- «스탭밀 가격 기준 만들고 그 금액 이상은 결제시키는 거 가능해? 이거에 대해 어떻게 생각해?»
- «1인 1끼 또는 1인 1일 둘다 한도 선택 가능해야 해.»

---

## 0. 정한 것 요약

| # | 항목 | 결정 | 근거 |
|---|---|---|---|
| D1 | 한도 방식 | 매장이 **끔 / 1인 1끼 / 1인 1일** 중 하나를 고르고 금액 1개를 넣는다 | Irene 원문 |
| D2 | 초과분 | **차액만** 현금·카드·이월렛으로 받고 일반 매출로 잡는다 | 1차 권고(이의 없음) |
| D3 | 비교 금액 | 세금·봉사료·할인까지 반영한 **최종 금액** 기준 | 1차 권고(이의 없음) |
| D4 | 매니저 예외 승인 | 1차에 **없음** | 1차 권고(이의 없음) |
| D5 | 직원 식별 | 한도를 켠 매장은 이름을 **직원 목록에서 고른다**(자유 입력 불가) | 오타 하나로 한도를 피할 수 있으면 한도가 아니다 |
| D6 | «1끼» 의 뜻 | 결제 1번(주문 1건) = 1끼 | 지금 스탭밀이 주문 단위 |
| D7 | «1일» 의 뜻 | 매장 시간대 달력 하루. 취소·삭제된 주문은 사용액에서 빠진다 | 스탭밀 정산서와 같은 하루 |
| D8 | 영수증 | 1차는 **무변경**(🔒 인쇄 보호 파일 무접촉). 구분 표시는 스탭밀 정산서에만 | §7 |
| D9 | 오프라인 | 한도 켠 매장은 오프라인일 때 스탭밀 결제 불가(안내 문구) | 1일 사용액은 서버만 안다 |
| D10 | 한도 끈 매장 | 화면·동작 **지금과 동일** | 기본값 = 끔 |

---

## 1. 기능 정의

### 1-1. 설정 (매장 관리자)
- 위치: Settings → Payment → Staff Meal 칸(지금 안내 문구만 있는 자리, `SettingsPage.tsx` 약 3088행).
- 칸 2개: **Limit type** (`No limit` / `Per person per meal` / `Per person per day`) · **Limit amount**(매장 통화, 0 초과).
- 저장: `payment_settings.staffMeal.limit = { mode: 'none'|'per_meal'|'per_day', amount: number }`. 없으면 `none`.
- 바꿔도 **지난 주문은 안 바뀐다** — 주문마다 그때의 규칙을 같이 적어 둔다(§3 `staff_meal_detail`).

### 1-2. 계산 규칙 (단일 소스 = 새 `utils/staffMealAllowance.js`)
1. **사람별 몫(share)** = 주문 최종 금액 × (그 사람 품목 금액 합 ÷ 전체 품목 금액 합). 분할 결제(`PaymentModal` splitTotal)와 같은 비례식. 사람별로 소수 2자리 반올림, 마지막 사람이 나머지를 받아 합 = 최종 금액.
2. **1인 1끼**: 회사 부담 = min(몫, 한도).
3. **1인 1일**: 남은 한도 = 한도 − 오늘 그 사람의 회사 부담 합(다른 주문들). 회사 부담 = min(몫, max(0, 남은 한도)).
4. **주문 회사 부담(covered)** = 사람별 회사 부담 합. **직원 부담(excess)** = 최종 금액 − covered.
5. 이름이 없는 품목은 회사 부담 0(전부 직원 부담).
6. 사람 식별 키 = 직원 계정 번호. 목록에서 못 찾은 이름은 `name:<소문자·공백 정리>` 로(옛 화면·예외 대비 — 계산이 멈추지 않게).

**검산 사례 (한도 RM 15)**
| 사례 | 방식 | 상황 | 회사 부담 | 직원 부담 |
|---|---|---|---|---|
| A | 1끼 | Ali 혼자 최종 RM 22 | 15.00 | 7.00 |
| B | 1끼 | Ali 몫 RM 12 | 12.00 | 0.00 |
| C | 1끼 | 한 주문에 Ali 몫 22 + Siti 몫 10 (최종 32) | 15 + 10 = 25.00 | 7.00 |
| D | 1일 | Ali 점심 12 → 저녁 12 | 점심 12.00 · 저녁 3.00 | 저녁 9.00 |
| E | 1일 | Ali 오늘 이미 15 사용 → 새 주문 8 | 0.00 | 8.00 (전액 일반 매출) |
| F | 1일 | D 의 점심 주문이 취소됨 → 저녁 12 다시 계산 | 12.00 | 0.00 |
| G | 1끼 | 품목 10 + 10, 봉사료·세금 포함 최종 23.20, Ali·Siti 각 1개 | 11.60 + 11.60 = 23.20 | 0.00 |

### 1-3. POS 결제 흐름
1. 캐셔가 Staff Meal 을 고른다 → 품목 1인분마다 **직원을 목록에서 고른다**(전부 골라야 진행).
2. 화면이 서버에 미리보기를 묻는다 → 사람별 «몫 · 오늘 쓴 금액 · 회사 부담 · 직원 부담» 과 합계 **Company covers RM X · Staff pays RM Y** 표시.
3. Y = 0 → 지금처럼 Staff Meal 로 끝.
4. Y > 0 → 같은 창에서 Y 를 받을 수단(현금·카드·이월렛)을 고르고 Y 만 받는다. 카드 단말기에는 Y 가 올라간다.
5. 서버는 화면이 보낸 금액을 믿지 않고 **결제 완료 순간 다시 계산**해 장부에 적는다.

### 1-4. 안 하는 것 (1차 범위 밖)
- 매니저 PIN 예외 · 월 한도 · 직원별 다른 한도 · 영수증에 구분 줄 인쇄 · 오프라인 한도 계산.
- 한도 켠 매장에서 **분할 결제 중 일부만 스탭밀**(Split 모드에서 Staff Meal)과 **이미 일부 결제된 주문의 스탭밀** → 막는다(안내 문구).

---

## 2. 왜 집계를 먼저 고쳐야 하나 (실측)
- 스탭밀 제외가 **주문 단위**다: 대시보드 `routes/dashboard.js` ~868행, 스탭밀 정산 ~624행, 수익성 `utils/profitabilityMath.js:183`. 전부 `order.payment_method === 'staffMeal'`.
- 주문의 대표 결제수단은 **첫 결제 하나**로 정해진다(`routes/orders-payment.js` ~496행). 섞인 주문은 통째로 스탭밀이거나 통째로 매출이 된다.
- 이 문제는 **지금도 있다**: 한도 없이도 Split 모드에서 일부 품목만 Staff Meal 로 결제하면 같은 오집계가 난다. 이 설계가 같이 고친다(새 주문부터).
- 마감(Cash-up `routes/cash-management.js`)은 이미 결제 줄 단위 + 스탭밀 줄 제외라 구조는 맞다.

---

## 3. DB

`orders` 표에 칸 2개 추가 (새 표 없음 · ENUM 없음).

| 칸 | 형식 | 뜻 |
|---|---|---|
| `staff_meal_amount` | DECIMAL(10,2) NULL | 이 주문에서 **회사가 부담한 금액**. NULL = 옛 주문(옛 규칙: 대표 결제수단이 staffMeal 이면 전액) |
| `staff_meal_detail` | JSON NULL | 그때의 규칙과 사람별 내역(아래) |

```json
{ "mode": "per_day", "limit": 15, "covered": 15, "excess": 7, "over_limit": 0,
  "people": [ { "key": "u:123", "staff_id": 123, "name": "Ali", "share": 22, "used_before": 0, "covered": 15 } ],
  "computed_at": "2026-12-11T05:00:00Z" }
```

- 마이그레이션: `scripts/migrate-staff-meal-allowance.js` — 칸이 없을 때만 추가(멱등) · 끝나면 종료 · `migrations.registry.json` 의 `deploy` 에 등록. 모델 `models/Order.js` 에 같은 칸.
- **백필 안 함** — 옛 주문은 NULL 로 두고 옛 규칙으로 읽는다(결제 원장 일원화 때와 같은 원칙).
- 진실의 순서: 돈의 수단별 내역 = `order_payments` 줄. `staff_meal_amount` = 그 주문의 staffMeal 줄 합과 **항상 같아야 하는 사본**(목록·집계가 조인 없이 읽으려고 둔다). 같은 함수가 같은 트랜잭션에서 둘 다 쓴다. 어긋남은 인스펙션이 잡는다(§8).

---

## 4. 서버

### 4-1. 새 파일 `utils/staffMealAllowance.js` (계산 단일 소스)
- `getLimit(restaurant)` → `{mode, amount}` · `computeAllocation({ total, items, limit, usedByKey })` (순수 함수 — §1-2) · `usedTodayByKey(restaurantId, tz, excludeOrderId)` (오늘 결제 완료·미취소·미삭제 주문의 `staff_meal_detail.people` 합) · `staffMealValue(order)` (읽기 규칙: `staff_meal_amount` 가 NULL 이 아니면 그 값, NULL 이면 대표 결제수단이 staffMeal 일 때 전액, 아니면 0).
- 하루 경계는 기존 매장 시간대 경계 함수를 쓴다(새 날짜 계산식을 만들지 않는다).
- 품목 금액은 기존 줄 금액 함수를 가져다 쓴다(`utils/orderTotals.js` 는 🔒 — **읽어 쓰기만, 수정 금지**).

### 4-2. 결제 원장 `utils/orderPaymentLedger.js` `recordOrderPayment` 확장 (핵심)
결제 완료로 넘어가는 모든 길(주문 생성 즉시 결제 · PATCH 결제 완료)이 이미 이 함수를 부른다 — **🔒 `orders-crud.js` 는 고치지 않는다.**

완료 전이 때, 원장 줄이 아직 없는 주문에 대해:
| 조건 | 장부 줄 | `staff_meal_amount` |
|---|---|---|
| 대표 수단 = staffMeal · 한도 끔 | staffMeal 줄 = 전액 (지금과 같음) | 전액 |
| 대표 수단 = staffMeal · 한도 켬 | staffMeal 줄 = 전액. 서버 계산상 초과가 있으면 `detail.over_limit` 에 적는다(막지 않고 **기록** — 옛 화면·우회 흔적) | 전액 |
| 대표 수단 ≠ staffMeal · 한도 켬 · 품목에 `staff_names` 있음 | staffMeal 줄 = covered + 받은 수단 줄 = 전액 − covered (covered 0 이면 받은 수단 줄만) | covered |
| 그 밖 | 지금과 같음 | 안 건드림 |

- 같은 트랜잭션에서 줄·칸을 함께 쓴다. 실패는 지금처럼 결제를 막지 않되 로그를 크게 남긴다(§8 인스펙션이 누락을 잡는다).
- 손님(비로그인) 주문이 `staff_names` 를 실어 보내지 못하게 `utils/guestOrderPricing` 에서 버려지는지 실측하고, 아니면 거기서 버린다.

### 4-3. `routes/orders-payment.js`
- 새 `POST /api/orders/staff-meal-quote` (`authenticateToken` + `requirePaymentAccess` + 매장 접근 검사): 입력 = 매장·주문 번호(있으면)·최종 금액·품목별 금액·사람. 출력 = 사람별 내역 + covered + excess. 읽기만 한다.
- `POST /:id/payments`(분할): 수단이 staffMeal 이면 `staff_meal_amount` 에 더한다(한도 끈 매장의 섞인 주문이 새 주문부터 바르게 집계). **한도 켠 매장은 400**(§1-4).
- `POST /:id/staff-meal-names`: 그대로(이름 저장).

### 4-4. 집계 — 읽는 곳을 `staffMealValue(order)` 로 통일
섞인 주문의 정의: **f = (전액 − 회사 부담) ÷ 전액**. 그 주문의 금액 항목(매출·할인·세금·봉사료·메뉴/분류 매출)은 f 만큼만 매출 쪽에 들어가고, 회사 부담은 스탭밀 쪽에 들어간다. 주문 수는 매출 1건 + 스탭밀 1건, 품목 수량은 그대로.

| 곳 | 바꿀 것 |
|---|---|
| `routes/dashboard.js` 보고 집계(~851–873) | `isStaffMeal` 분기를 `staffMealValue` + f 로. 결제수단별 표는 이미 원장 줄 기준 → staffMeal 줄은 기존처럼 화면에서 빠짐 |
| `routes/dashboard.js` 스탭밀 정산(~610–668)·이름 자동완성(~584) | 조건을 «대표 수단 staffMeal **또는** `staff_meal_amount > 0`» 로. 응답에 주문별 covered·excess·사람별 내역, 합계에 회사 부담 합·직원 부담 합·한도 초과 기록 합 추가 |
| `utils/profitabilityMath.js` + `services/profitability.js:313` | 순매출 × f, 원가는 매출 쪽 × f · 스탭밀 쪽 × (1 − f) |
| `routes/cash-management.js` | 줄 기준이라 무변경 예상 — 검산만(차액 현금만 기대 금액에 들어가는지) |
| `services/mallSalesService.js`(몰 매출 보고) | 무변경 — 검산만(수단 합 = 순매출 유지) |
| 화면: `ReportsPage` · `DailySettlementPrint` · `FinalReconcilePanel` · `StaffMealSettlementPrint` · `LiveOrdersPage` 배지 | 새 숫자 표시. 배지는 `staff_meal_amount > 0` 도 |

**같은 규칙을 쓰는 집계 목록 (2026-12-12 추가 · Irene «스탭밀은 라이브오더랑 리포트통계에 계산안되는 거 맞지??» → «권고대로 진행해 줘» · Fable 설계 판정 calc):**
매출 = `total_amount × f`(`revenuePart(order)` · SQL 은 `REVENUE_SQL`/`FULL_STAFF_MEAL_SQL` — jest `tests/staff-meal-revenue-sql.test.js` 가 둘을 대조). 전부 스탭밀 주문은 매출 0 이고 건수·평균·최대·품목에서도 빠짐. 섞인 주문은 건수 1·매출 f 몫. 칸(`staff_meal_amount`·`payment_method`)을 안 읽은 주문을 넘기면 `revenuePart` 가 던진다(조용히 전액으로 새는 것 방지).

| 곳 | 규칙 |
|---|---|
| `routes/orders-views.js` counts — 라이브오더 숫자줄 Total/Avg/Max | `rev_sales`·`rev_count`·`rev_max` SQL 칸. 탭 배지 `counts.*` 는 그대로(스탭밀 주문도 처리할 주문) |
| `routes/dashboard.js` `/stats` — 매장 대시보드 오늘·이달·올해·전체 매출 | `revenuePart(o).amount` 합. 건수 칸은 그대로 |
| `/sales-chart`·`/daily-stats` 오늘분 · `services/dailyStatsScheduler.js`(저장 일별 통계) · `scripts/backfill-daily-stats.js` | `summarizeRevenue` 한 곳(백필은 스케줄러 함수를 부름) |
| `routes/manager-sales.js` `/sales-summary`·`/reports-summary` | 전부 스탭밀 주문은 통째로 건너뜀 · 품목 매출 × f · 품목 수량 그대로 |
| 화면 `pages/FloorPlan/FloorPlanStatsBar.tsx` — 플로어플랜 숫자줄 Sales/Avg/Max | 라이브오더와 같은 서버 값(counts `data.data.statistics`)을 그대로 씀. 건수·«≥RM n %»·서빙 시간은 주문 목록 그대로 |
| 화면 `utils/brandPerformanceMath.ts` — 브랜드·오너 Performance «Total Sales»(옛 Order Value) | `orderRevenueAmount` · 전부 스탭밀 주문은 건수(`orderValueCount`)에서도 빠짐 (2026-12-30) |
| `routes/brands-core.js` `/franchise-map` · `routes/foodcourts-core.js` `/tenancy-map` — 지도 «Sales (30d)»·색 세기 (2026-12-15 추가 · 12-12 목록에서 빠졌던 곳) | `REVENUE_SQL` 합 · 건수는 `FULL_STAFF_MEAL_SQL` 빼고 |
| 저장된 일별 통계 과거분 | `scripts/migrate-daily-stats-exclude-staff-meal.js`(registry deploy · 스탭밀 있던 날의 **이미 있는 행만**, 값이 다를 때만 고침 · 멱등) |
| **화면 공용 `utils/orderRevenue.ts`** (2026-12-15 Irene «모든 역할 모든 통계 체크») | `orderRevenueShare`·`orderRevenueAmount`(서버 `revenuePart` 와 같은 식 — jest `utils/__tests__/orderRevenue.test.ts` 가 서버 함수와 대조) · `isSalesOrder` = `isRevenueOrder` + 전부 스탭밀 아님. 돈 세는 화면은 이것만 쓴다 |
| 브랜드 Performance Revenue·Avg·Max·Growth·Orders·Customers·Fulfillment (`brandPerformanceMath.ts`) | 매출 주문 = `isSalesOrder` · 금액 = `orderRevenueAmount` |
| `BrandReportsPage`·`FoodcourtReportsPage`·`OwnerReportsPage` | `revenueOrders` = `isSalesOrder` · 총매출/평균 = `orderRevenueAmount` 정확한 합 ÷ 매출 주문 수(푸드코트·오너는 예전에 차트 반올림 합 ÷ 전체 주문 수였음) · 품목·분류 매출 × f · 품목 수량 그대로 · 시간대표 매출 칸도 매출 주문만. 총 주문 수·완료율·시간대 건수 = `isReceivedOrder`(진행 중 포함 · 취소·삭제·전부 스탭밀 제외 — 실적 화면과 같은 기준, 2026-12-31 Irene «고쳐» · 그전엔 취소·스탭밀까지 셈) · 완료 수 = 매출 주문 수(완료+서빙) |
| `OwnerPerformance.tsx` | 같은 정의(예전 `completed` 만 → 완료+서빙) · 주문을 이전 기간부터·전부(`limit=0`) 받음 — 예전엔 기본 50건만 받고 이전 기간을 안 받아 Growth 가 늘 0 기준 |
| `BrandManagerDashboard`·`FoodcourtManagerDashboard` 오늘·이달 매출 | `isSalesOrder ? orderRevenueAmount : 0` · 주문을 이달 범위로 전부 받음(예전 기본 50건 · 취소 포함 합) |
| `routes/restaurants-crud.js` GET `/`·`/manager/:id` «오늘 매출» · `routes/owner.js` `/dashboard`·`/statistics/compare`·`/restaurants/:id/stats` · `brands-plans.js`/`foodcourts-plans.js` `/sales-trend` | SQL 은 `REVENUE_SQL` 합 · 건수 `CASE WHEN FULL_STAFF_MEAL_SQL THEN 0 ELSE 1` · JS 는 `revenuePart`(두 칸 attributes 에 넣음). owner·sales-trend 의 상태 기준은 2026-12-30 부터 `revenueOrderWhere()`(완료+서빙 · 삭제 제외) |

**화면에서 안 쓰는 곳(안 고침 · 2026-12-15 확인):** `routes/admin-analytics.js`(프론트 호출 없음) · `routes/orders-views.js` `/analytics/sales`(호출 없음) · `pages/Dashboard/DashboardContent.tsx`(어디서도 안 불림). 쓰게 되면 같은 함수로.

이번에 일부러 안 바꾼 것(사실만): 대시보드·일별 통계는 `completed` 만 세고 Reports·매니저는 `completed+served` — 상태 기준 차이는 그대로. 스케줄러·`/sales-chart` 는 삭제 주문(`is_deleted`)을 안 거름 — 그대로. 라이브오더 «≥RM n %» 칸(화면 계산)은 주문 금액 그대로.

**돈 계산 기준 (2026-12-15 Irene «권고대로 진행해 줘» · Fable 권고 A·B 바꿈 · C·D 그대로):**
- A **바꿈** — 비율(%) 요금 매출 기준: `brands-plans.js`·`foodcourts-plans.js` `/revenue`·`invoice-preview`·`generate-invoices`·`/subscriptions` · `services/invoiceScheduler.js` · `contracts.js` billing-preview `revenue30d` → `REVENUE_SQL` 합(건수는 `FULL_STAFF_MEAL_SQL` 빼고). 상태·기간 조건은 그대로. 이미 발행된 청구서는 다시 계산하지 않는다.
- B **바꿈** — 급여 Shop Sales `utils/payrollFacts.js` `shopSalesCents` → `REVENUE_SQL` 합. 마감된 달은 snapshot(`frozen`) 그대로 · 손 덮어쓰기 그대로.
- C **그대로** — 식재료비 % 분모(`services/foodCostReport.js`): 스탭밀 재료 원가가 원가 쪽에 들어 있어 분모만 빼면 % 가 부풀음. 바꾸려면 스탭밀 원가 분리 설계와 같이.
- D **그대로** — IOI 몰 매출 보고(`services/mallSalesService.js`): 임대 계약의 매출 정의를 따른다. 계약서에 «직원 식사 제외» 가 확인되면 그때.

---

## 5. 화면

### 5-1. POS 결제 창 `components/POSTerminal/PaymentModal.tsx` (🔒 아님)
- 한도 끔: 지금 화면 그대로.
- 한도 켬: 이름 칸을 직원 고르기(`GET /api/staff` — 이름 같은 사람은 아이디를 붙여 구분)로 바꾸고, 미리보기 표 + «Company covers / Staff pays» + (Y > 0 이면) 받을 수단 고르기.
- 새 주문(주문 번호 아직 없음): `onConfirmPayment(받은 수단, …, staffNames)` 로 넘긴다 — 이 함수는 이미 수단과 상관없이 이름을 품목에 싣는다(`POSTerminalPage.tsx` 2825행, **무수정**). Y = 0 이면 지금처럼 `'staffMeal'`.
- 이미 있는 주문(Floor Plan·Live Orders): 지금처럼 이름을 먼저 저장하고 `onConfirmPayment(받은 수단, …)`.
- 현금: 창에서는 Y 기준으로 받은 돈·거스름을 보여 주되, 영수증이 «총액 22 / 받은 돈 10» 처럼 찍히지 않게 받은 돈·거스름은 넘기지 않는다(영수증엔 총액·수단만).
- 카드 단말기: 승인 금액 = Y. 승인↔주문 연결은 주문 총액으로 맞춰 보므로(`OrderContext` 대기 연결) 맞춤 금액 처리를 실측해 맞춘다.
- 오프라인·분할 모드·일부 결제된 주문: Staff Meal 비활성 + 이유 문구.
- 공용 부품(Button·Select·Modal) 사용, 문구는 4개 언어.

### 5-2. 설정 `pages/Settings/SettingsPage.tsx`
- §1-1 칸 2개. `utils/settingsGuard.js` 가 `limit` 을 보존·검증하는지 실측(방식 3개 중 하나·금액 > 0, 아니면 `none`).
- (구현 2026-12-12 · Fable gate 수용) 저장 정리(`sanitizeLimit`, store.js·restaurants-crud.js 두 저장 길)는 **방식은 남기고 금액이 0 이하·빈 칸이면 0** 으로 둔다 — 방식만 고른 상태에서 금액 칸이 사라지지 않게. 읽기(`parseLimit`)는 **금액 0 = 한도 끔**(테스트 고정). 이상한 방식은 `none`.

### 5-3. 스탭밀 정산서 `pages/Reports/StaffMealSettlementPrint.tsx`
- 주문별 «Company / Staff paid», 사람별 하루 합계(직원 · 먹은 금액 · 회사 부담 · 직원 부담), 한도 초과 기록.
- 이 화면 자체 표만 고친다. `billPrint.js` 를 고쳐야 하면 **멈추고** 인쇄 변경 승인을 받는다.

---

## 6. 보안
- 새 미리보기 라우트 = 로그인 + 결제 권한 + 매장 접근 검사. 공개 라우트 없음.
- 금액은 서버가 다시 계산(화면 값 불신). 손님 주문의 `staff_names` 는 버린다.
- 한도 설정은 매장 관리자만(지금 결제 설정과 같은 권한).

## 7. 🔒 보호 영역
- 인쇄 보호 파일 8개 · KDS 단계 로직 **무접촉**. `check-print-guard.js` 변경 0건이어야 한다.
- 영수증에 «회사 부담 −15 / 직원 부담 7» 줄을 넣는 것은 `billPrint.js` 변경 = Irene 명시 승인 + 실프린터 확인이 필요한 별도 건.
- 확인 불가(구현 때 실측): 섞인 주문의 영수증·빌이 실제로 어떻게 찍히는지. 어색하면 보고하고 멈춘다.

## 8. 검증 (구현 뒤)
1. **단위 테스트** `tests/staff-meal-allowance.test.js` — §1-2 사례 A~G + 반올림 합 = 최종 금액 + 한도 0/미설정.
2. **원장 테스트**(`tests/order-payment-ledger.test.js` 확장) — §4-2 표 4줄, 재호출 멱등(줄 안 늘어남), 줄 합 = 전액, `staff_meal_amount` = staffMeal 줄 합.
3. **실호출**(데모 매장 38, 끝나면 설정 원복): 한도 켬 → 새 주문 A·C·D·E → 대시보드 매출·스탭밀 값·결제수단 표·마감 기대 현금·수익성·스탭밀 정산이 사례 숫자와 일치. 한도 끔 → 지금과 같은 결과.
4. **고장 주입**(각 1회, 테스트가 실제로 깨지는지): ① 집계가 옛 `payment_method` 분기로 돌아가면 ② 원장이 covered 를 안 쪼개면 ③ 1일 사용액 합산이 취소 주문을 포함하면 ④ 손님 주문 `staff_names` 가 안 버려지면.
5. **인스펙션 추가**: `staff_meal_amount` NULL 아님 → staffMeal 줄 합과 같음 · 한도 켠 매장의 결제 완료 주문에 `staff_names` 가 있는데 `staff_meal_detail` 이 없는 것 0건.
6. `verify-all --full`(빌드 1회 뒤) · `check-print-guard` 0건 · `check-sensitive-diff` → Fable gate.

## 9. 구현 순서
1. DB 칸 + 모델 + `staffMealAllowance.js` + 단위 테스트
2. 원장 확장 + 분할 라우트 + 미리보기 라우트 + 원장 테스트
3. 집계 4곳 + 테스트·고장 주입
4. 설정 화면 → 결제 창 → 정산서·보고 화면 (프론트는 몰아서, 빌드 1회)
5. 전체 검증 → Fable gate

설계와 다른 판단이 필요해지면(특히 🔒 파일을 고쳐야 할 것 같을 때) **즉시 멈추고 Fable 에게 묻는다.**

## 10. 알려진 한계
- 두 POS 가 같은 직원을 같은 순간 결제하면 1일 한도를 조금 넘길 수 있다(잠금 없음). 정산서 사람별 합계에 드러난다.
- 미리보기와 완료 사이에 사용액이 바뀌면 서버 재계산 값이 장부에 남는다(받은 돈과 다르면 마감 차이로 보인다).
- 이름만 같고 계정이 없는 사람은 한도 켠 매장에서 스탭밀을 못 쓴다 → 직원 등록이 먼저다.

### 10-추가 (구현 · Fable gate 2026-12-12)
- 생성 본문 차단: `staff_meal_amount`·`staff_meal_detail` 은 결제 원장·분할 라우트 update 로만 쓴다. `models/Order.js` beforeCreate 훅이 생성 때 두 칸을 항상 비우고(손님·POS·오프라인 재생), 손님 재계산(`guestOrderPricing`)도 비운다. health-check security «스탭밀 한도 칸 — 익명·POS 주문 생성 본문…» 이 상시 지킴(훅 제거 고장 주입으로 실패 확인).
- 결제 창은 «한도 켬» 을 매장 결제 설정(`paymentMethods.staffMeal.limit`)으로도 판단한다 — 직원 목록을 못 읽으면 옛 자유 입력 화면으로 떨어지지 않고 막는 문구 + 다시 시도.
- 있는 주문에서 이름을 먼저 저장한 뒤 결제가 실패(단말기 거절 등)하고, 캐셔가 Staff Meal 을 떠나 일반 수단으로 전액 받으면: 서버는 남은 이름을 보고 회사 부담을 쪼갬 → 매출이 회사 부담만큼 적게 잡히고 현금이면 마감 때 초과로 보임(§4-2 조건 그대로의 귀결).
- 결제 설정 저장은 `staffMeal` 객체를 통째로 바꾼다(guard 는 수단 단위 보존) — 옛 번들 화면이 `limit` 없이 저장하면 한도가 꺼질 수 있음(실측 안 함).


---

## 9. 이름 필수 + 주문 화면 이름 표시 (2026-12-19 · 작업방 51de33de · Fable gate 조건부 PASS)
- Irene «스탭밀 누구건지 이름 안나와 … 필수로 해. 스탭 이름 등록된 거 선택하게 해줘. 그리고 다른 사람이면 other 선택해서 입력하게 해주고. 그리고 무조건 이름 나오게 해. 주문에도» · «여기 저기 주문관련에 스탭밀 옆에 이름 다 붙여»
- **한도 끈 매장**도 1인분마다 이름 필수: `StaffMealNamePicker` — 등록 직원(`GET /api/orders/staff-meal/staff`, 한도 켠 매장과 같은 목록) + «Other» 직접 쓰기. 목록을 못 읽으면 이름 칸만. 빈 칸이 있으면 Confirm 잠김(`staffMealNamesComplete`). 이미 있는 주문은 이름 저장 실패 = 결제 안 함. 분할 결제로 스탭밀을 낼 때는 체크한 품목 이름을 먼저 저장.
- **한도 켠 매장**은 그대로(D5 — 목록에서만, Other 없음).
- 이름 읽기 단일 소스: 화면 `utils/staffMealNames.ts`(`staffMealNames`·`withStaffMealNames` — 스탭밀 주문일 때만 · 품목 `staff_names`, 옛 `staff_name`).
- 서버는 이름을 강제하지 않는다(화면만 막음) — 서버 강제는 결제 길 변경이라 따로.
- 영수증·빌·주방 티켓 인쇄 무변경(🔒).
