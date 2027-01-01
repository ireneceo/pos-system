> 구조는 `docs/TRADE_STRUCTURE.md` 가 단일 기준입니다. 재료·상품·가격 판단은 그 문서부터 읽으세요.

# Design 3: Purchase Order & Receiving

> **Created:** 2026-04-07
> **Status:** Design Confirmed (verified 2026-04-07)
> **Scale:** Large
> **Dependency:** Design 2 (Supplier Contract System)
> **Parent:** Supply Chain System (docs/SUPPLY_CHAIN_SYSTEM_OVERVIEW.md)
> **Absorbs:** PETTY_CASH_AND_PURCHASE_ORDER_SYSTEM.md (PO section)

---

## 1. Purpose

구매자(Restaurant, Brand General, Foodcourt General)가 계약된/연결된 판매자에게 발주하고, 수령하여 재고에 반영한다.

---

## 2. Current State

### 이미 존재하는 것 (활용)

| 항목 | 위치 | 활용 |
|------|------|------|
| InventoryBatch 모델 | models/InventoryBatch.js | 입고 시 배치 자동 생성 — **purchase_order_id FK 준비됨** |
| InventoryTransaction (type: 'purchase') | models/InventoryTransaction.js | 입고 트랜잭션 기록 |
| StockAlert (suggested_order_qty) | models/StockAlert.js | 발주 제안 수량 — **필드 존재, 로직 미구현** |
| PAR Level 필드 (lead_time_days 등) | Ingredient 모델 | 자동 발주 수량 계산 |
| Manual Receive 엔드포인트 | inventory-routes.js:266-356 | 패턴 참고 (Batch 생성 + Transaction + Alert 해제) |
| FIFO 차감 로직 | inventoryDeductionService.js:23-73 | 기존 그대로 유지 |
| Ingredient.supplier_id | Ingredient 모델 | 기본 공급업체 (1:1) |
| RestaurantIngredientCost | 모델 존재 | 레스토랑별 원가 오버라이드 |
| 기존 PO 스키마 설계 | PETTY_CASH doc:251-360 | PO/POItem 스키마 흡수 |

### 없는 것 (신규)

| 항목 | 설명 |
|------|------|
| PurchaseOrder 모델 | 발주서 |
| PurchaseOrderItem 모델 | 발주 항목 |
| IngredientSellerProduct 모델 | 재료 ↔ 판매자 상품 연결 (1:N) |
| 발주 생성/관리 UI | 구매자 페이지 |
| 자동 발주 제안 로직 | PAR Level 기반 |

---

## 3. Seller-Product → Ingredient 연결 구조

### 현재 (1:1 — 단순)
```
Ingredient.supplier_id → Supplier (연락처)
  = "이 재료의 기본 공급업체는 A"
  = 가격/최소주문 정보는 Ingredient에 직접 저장
```

### 변경 (1:N — 다중 공급업체)
```
Ingredient ←→ IngredientSellerProduct (N:M)
  = "이 재료를 공급하는 상품이 여러 개 있음"
  = 각 상품의 가격/단위/최소주문/리드타임은 판매자 상품에서 가져옴
  = is_preferred로 기본 발주 상품 지정
```

### IngredientSellerProduct 모델
```
id (PK)
ingredient_id (FK → ingredients.id)
seller_type (ENUM: 'system_admin' / 'brand' / 'foodcourt' / 'supplier')
seller_product_id (INTEGER — SystemProduct/BrandProduct/FoodcourtProduct/SupplierProduct의 id)
seller_entity_id (INTEGER — brand.id / foodcourt.id / supplier_company.id / null for SA)

unit_price (DECIMAL 10,2 — 이 상품의 현재 가격, 판매자 상품에서 초기값 가져오되 오버라이드 가능)
unit_conversion (DECIMAL 10,4, default 1 — 단위 변환 비율)
  예: 재료 단위 = kg, 상품 단위 = 25kg bag → conversion = 25
min_order_quantity (INTEGER — 이 상품의 최소 주문)
lead_time_days (INTEGER)
is_preferred (BOOLEAN, default false — 기본 발주 상품)
is_active (BOOLEAN, default true)
notes (STRING 255)
```

**기존 Ingredient.supplier_id**: 유지 (하위 호환). 새 연결은 IngredientSellerProduct로 관리. 기존 supplier_id는 레거시로 남겨두되, 발주 시에는 IngredientSellerProduct를 우선 참조.

---

## 4. Purchase Order 흐름

### 4-1. 발주 생성

```
구매자가 Purchase Orders 페이지에서 [+ New Order]
  │
  ├─ Step 1: 판매자 선택
  │   → 연결된 판매자 목록 표시 (SupplierContract active + SA/Brand/FC 자동)
  │   → 판매자 선택
  │
  ├─ Step 2: 상품 선택
  │   → 선택한 판매자의 상품 목록 (IngredientSellerProduct 기반)
  │   → 각 상품: 현재 재고, PAR Level, 추천 수량 표시
  │   → 수량 입력 (추천 수량 자동 입력, 수정 가능)
  │   → 단가 표시 (IngredientSellerProduct.unit_price)
  │
  ├─ Step 3: 확인
  │   → 항목 요약, 총 금액, 예상 배송일
  │   → [Save as Draft] 또는 [Submit Order]
  │
  └─ PurchaseOrder 생성
```

### 4-2. 자동 발주 제안 (PAR Level 기반)

```
재고 화면에서 [Auto Suggest Order]
  │
  ├─ 계산:
  │   daily_usage = avg_daily_usage || manual_daily_usage
  │   reorder_point = daily_usage × lead_time_days
  │   safety_stock = reorder_point × (safety_stock_percent / 100)
  │   par_level = reorder_point + safety_stock
  │   suggested_qty = par_level - current_stock (음수면 0)
  │
  ├─ PAR 이하인 재료 자동 선택
  │   → 각 재료의 preferred 상품으로 자동 구성
  │   → 판매자별로 PO 자동 분리
  │
  └─ Draft PO 생성 → 구매자가 검토 후 Submit
```

### 4-3. PO 라이프사이클

```
Draft → Submitted → Confirmed → Shipped → Received (또는 Partial Received)
                                          → Cancelled (어느 단계에서든)

Draft:     구매자가 작성 중 (수정/삭제 가능)
Submitted: 판매자에게 전송됨 (구매자 수정 불가)
Confirmed: 판매자가 확인 (출고 준비)
Shipped:   판매자가 출고/배송 시작
Partial:   일부 항목만 수령 (나머지 대기)
Received:  전체 수령 완료 → 재고 반영
Cancelled: 취소 (Draft/Submitted에서만 구매자 취소 가능, 이후는 양측 합의)
```

### 4-4. 수령 (Receiving)

```
PO status가 Shipped 또는 Confirmed일 때 [Receive] 가능
  │
  ├─ 항목별 수령 수량 입력
  │   → 주문 수량 vs 실수령 수량
  │   → 배치 정보: batch_number, expiry_date (선택)
  │   → 단가 확인 (PO 단가 기본, 변경 가능)
  │
  ├─ [Confirm Receive]
  │   → 각 항목에 대해:
  │     1. InventoryBatch 생성 (purchase_order_id 연결)
  │     2. Ingredient.current_stock += received_qty
  │     3. InventoryTransaction 생성 (type: 'purchase')
  │     4. StockAlert 해제 (기존 로직 재사용)
  │     5. PurchaseOrderItem.received_quantity 업데이트
  │
  ├─ 전체 수령 완료 → PO status: 'received'
  │   부분 수령 → PO status: 'partial_received'
  │
  └─ 기존 inventory-routes.js의 receive 로직을 서비스 함수로 추출하여 재사용
```

### 🔒 입고 가능 상태 = `RECEIVABLE_STATUSES` 단일 상수 (2026-08-30)

`routes/purchase-orders-workflow.js` 의 모듈 상수 하나를 **두 입고 라우트가 공유**한다:
`['submitted','confirmed','shipped','in_transit','delivered','partial_received']`
- `POST /purchase-orders/:id/mark-received` — 전량 정상 수령 lite

> 🔑 **수령 = 거래 청구서 발행** (2026-09-07). 수령으로 끝나는 길은 셋(`/receive` · `/mark-received` ·
> `/receive-and-pay`)이고 **셋 다** `issueTradeInvoiceAfterCommit(po)` 로 청구서를 낸다.
> 종전엔 `/receive` 하나만 발행했는데 매장이 실제로 쓰는 길은 나머지 둘이라,
> 운영에 **청구서 없는 수령 발주 14건(RM 4,020.57)** 이 쌓이고 SOA 는 묶을 자식이 없어 0장이었다.
> - **커밋 이후** 부른다 — `createTradeInvoice` 는 트랜잭션을 받지 않아 수령 트랜잭션 안에서 부르면
>   잠긴 PO 행을 두고 자기 자신과 락 대기에 걸린다. 멱등(`trade_invoice_id`), 비차단.
> - **원장 거울**: 발주에서 결제 → 청구서도 `paid` / 청구서·SOA 결제 → 발주 `payment_status='paid'`
>   / 결제 되돌리기 → 청구서 미수 복귀. `receive-and-pay` 는 청구서를 **처음부터 `paid`** 로 낸다
>   (미수로 내면 SOA 가 다음 달 또 청구한다 — `issueSoaForPair` 가 `status notIn ['paid','cancelled']`).
> - 청구 주기는 **마감일만** 정한다. 월간이든 즉시든 **수령마다 청구서 1장**이고, 월간은 SOA 가 묶어
>   결제를 한 번에 받는다.
- `POST /purchase-orders/:id/receive` — splits(정상/short/damaged/wrong_item/pending) 정식
- ⛔ `draft`·`pending_approval` 은 계속 막는다 — **오너 승인 우회 방지**(2026-07-13 판정, 번복 아님)

**왜 확대했나:** 예전엔 상세가 `shipped|delivered|partial_received` 에서만 입고 버튼을 띄웠는데,
**운영 발주 전건이 `submitted` 에 머물러 있었다**(판매자가 배송 상태를 눌러주지 않는다).
즉 운영에서 입고 기능이 한 번도 쓰인 적이 없었다. 목록은 이미 submitted 부터 버튼을 띄우고 있어
**리스트/상세 비대칭**이기도 했다. 한쪽만 넓히면 우회 경로가 생기므로 한 상수로 묶었다.

### 🔒 재고 화면 입고 ↔ 발주 수령 동기화 (이중 가산 방지, 2026-08-30)

**문제:** 재고 화면 입고와 발주 수령이 서로를 몰라, 같은 물건을 양쪽에서 처리하면 재고가 두 번 더해졌다
(고장주입 실증: 물건 6개 입고 → 재고 **+12**).

**설계:** 입고 창이 그 품목의 진행 중 발주를 **보여주고 사용자가 고른다.**
- 조회 전용 API — RA: `GET /restaurants/:id/inventory/open-po-lines?ingredient_id=N`
  / BG: `GET /product-ingredients/:id/open-po-lines` (대칭, `product_ingredient_id` 기준)
- "발주 입고로 처리" 선택 → **PO `/receive` 경로 호출.** 재고 가산 로직을 복제하지 않는다 —
  **입고의 단일 소스는 PO 수령 경로 하나다.**
- "일반 입고" → 기존 동작 그대로(발주와 무관한 입고는 실제로 존재하므로 막지 않는다)
- ⛔ **자동 매칭 금지** — 수량·품목 자동 추정은 오귀속 사고 경로다. 사람이 고른다.
- 이미 다 받은 라인은 목록에서 사라진다(재수령 이중가산 차단 지점).

**나머지 입고 경로는 실측으로 "적용 불가" 확정** — 억지로 만들면 헛코드에 가짜 안심이 얹힌다:
| 경로 | 이유 |
|---|---|
| `supplier-inventory/receive` | 공급업체는 **판매자** — 구매자 화이트리스트(`buyerScope.js`: restaurant/brand/foodcourt) 밖 |
| `general-stock/:id/receive` | `purchase_order_items` 에 general_stock 참조 컬럼이 **없다** |
| `foodcourts/:id/inventory/receive` | `FoodcourtProduct.current_stock` 을 올린다 — PO 라인(Ingredient/ProductIngredient)과 **다른 객체** |

---

## 5. 화면 설계

### 5-1. Purchase Orders 목록 (구매자)

```
┌──────────────────────────────────────────────────────────────┐
│  Purchase Orders                          [+ New Order]       │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  [All] [Draft] [Submitted] [Confirmed] [Shipped] [Received]  │
│                                                               │
│  Search: [________]  Supplier: [All ▾]  Period: [This Month] │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ PO Number    Supplier       Items  Amount   Status     │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ PO-260407001 ABC Supplies   5      RM 1,250 Submitted │   │
│  │ PO-260405002 Fresh Farm     3      RM 680   Received  │   │
│  │ PO-260404001 ABC Supplies   8      RM 2,100 Draft     │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  행 클릭 → PO 상세                                            │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 5-2. PO 생성 — Step 1: 판매자 선택

```
┌──────────────────────────────────────────────────────────────┐
│  New Purchase Order                                           │
│                                                               │
│  ── Step 1: Select Supplier ──                                │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ ○ ABC Supplies     Meat, Seafood    12 products        │   │
│  │ ○ Fresh Farm       Produce          18 products        │   │
│  │ ○ PackCo           Packaging         8 products        │   │
│  │ ── Auto-connected ──                                    │   │
│  │ ○ Seoul BBQ Brand  Brand Products   24 products        │   │
│  │ ○ Purple POS       System Products   6 products        │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  ※ Supplier = 계약 active인 공급업체                           │
│  ※ Brand = 자기 브랜드 (brand_id 매칭)                         │
│  ※ SA = 전체 자동                                             │
│  ※ FC = 자기 푸드코트 (foodcourt_id 매칭)                      │
│                                                               │
│                                        [Next →]              │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 5-3. PO 생성 — Step 2: 상품 선택 + 수량

```
┌──────────────────────────────────────────────────────────────┐
│  New Purchase Order — ABC Supplies                            │
│                                                               │
│  ── Step 2: Select Items ──                                   │
│                                                               │
│  [Auto Suggest]  ← PAR Level 기반 자동 제안                    │
│                                                               │
│  Search: [________]  Category: [All ▾]                        │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ □ Product        Unit    Price   Stock  PAR   Suggest  │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ ✓ Chicken Breast kg      12.50   15    50    35   [35]│   │
│  │ ✓ Salmon Fillet  kg      45.00    2    10     8   [ 8]│   │
│  │ □ Tiger Prawn    kg      38.00   20    15     -   [  ]│   │
│  │ ✓ Soy Sauce      bottle   8.90    3    12     9   [ 9]│   │
│  │ □ Cooking Oil    L       15.00   10    10     -   [  ]│   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  Stock: 현재 재고 │ PAR: PAR Level │ Suggest: 추천 수량        │
│  수량 칸 직접 수정 가능                                         │
│  PAR 이하 항목 하이라이트 (노랑 배경)                            │
│                                                               │
│  Selected: 3 items   Total: RM 1,048.60                      │
│                                                               │
│                     [← Back]  [Review Order →]                │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 5-4. PO 생성 — Step 3: 확인

```
┌──────────────────────────────────────────────────────────────┐
│  New Purchase Order — Review                                  │
│                                                               │
│  Supplier: ABC Supplies                                       │
│  Expected Delivery: 2026-04-09 (2 days lead time)            │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ Product          Qty    Unit   Price    Total          │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ Chicken Breast   35     kg     12.50    437.50        │   │
│  │ Salmon Fillet     8     kg     45.00    360.00        │   │
│  │ Soy Sauce         9     bottle  8.90     80.10        │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │                              Subtotal   877.60        │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  Notes: [________________________________]                    │
│                                                               │
│          [← Back]  [Save as Draft]  [Submit Order]           │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 5-5. PO 상세 (구매자)

```
┌──────────────────────────────────────────────────────────────┐
│  ← Back to Purchase Orders                                    │
│                                                               │
│  PO-260407001                              Status: Shipped   │
│  Supplier: ABC Supplies                                       │
│  Ordered: 2026-04-07   Expected: 2026-04-09                  │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ Product          Ordered  Received  Unit   Total       │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ Chicken Breast   35 kg    -         kg     437.50     │   │
│  │ Salmon Fillet     8 kg    -         kg     360.00     │   │
│  │ Soy Sauce         9 bot   -         bottle  80.10     │   │
│  │                                     Total   877.60     │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  Notes: Fresh delivery preferred                              │
│                                                               │
│  (Shipped 이상일 때)                                           │
│  [Receive Order]                                              │
│                                                               │
│  (Draft일 때)                                                 │
│  [Edit]  [Submit]  [Delete]                                   │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 5-6. Receive 모달

```
┌────────────── Receive Order ──────────────────────────────────┐
│                                                                │
│  PO-260407001 — ABC Supplies                                   │
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ Product          Ordered  Receive  Batch#   Expiry      │  │
│  │ ─────────────────────────────────────────────────────    │  │
│  │ Chicken Breast   35 kg    [35  ]   [BT001]  [2026-04-14]│  │
│  │ Salmon Fillet     8 kg    [ 8  ]   [BT002]  [2026-04-12]│  │
│  │ Soy Sauce         9 bot   [ 9  ]   [     ]  [         ]│  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  ※ Receive 수량은 주문 수량 이하                                │
│  ※ 부분 수령 가능 (나머지는 다음에)                              │
│  ※ Batch#, Expiry는 선택                                      │
│                                                                │
│                        [Cancel]    [Confirm Receive]           │
│                                                                │
└────────────────────────────────────────────────────────────────┘

Confirm 시:
  → InventoryBatch 생성 (purchase_order_id 연결)
  → Ingredient.current_stock 업데이트
  → InventoryTransaction (type: 'purchase')
  → StockAlert 해제
  → PO status 업데이트 (received / partial_received)
```

### 5-7. Ingredient ↔ Seller Product 연결 UI (재료 상세에서)

```
기존 Ingredient 상세 팝업에 "Linked Products" 섹션 추가:

┌──────────── Ingredient: Chicken Breast ───────────────────────┐
│                                                                │
│  (기존 재료 정보 — 이름, 단위, 재고 등)                          │
│                                                                │
│  Linked Products                          [+ Link Product]    │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ Product           Supplier      Price   MOQ   Preferred  │  │
│  │ ─────────────────────────────────────────────────────     │  │
│  │ Chicken Breast    ABC Supplies  12.50/kg  5kg  ★         │  │
│  │ Chicken (25kg)    Fresh Farm    11.80/kg  25kg            │  │
│  │ Boneless Chicken  MeatWorld     13.20/kg  3kg             │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  ★ = Preferred (기본 발주 시 이 상품으로)                        │
│  ※ [+ Link Product] → 연결된 판매자의 상품 검색 + 선택           │
│  ※ 가격/단위 변환 비율 설정 가능                                 │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

### 5-8. 사이드바 메뉴

```
[Restaurant Admin]
  ...
  ── Procurement ──
  My Suppliers                (설계 2)
  Supplier Directory          (설계 2)
  Purchase Orders             ← NEW
  ...

[Brand General]
  ...
  ── Procurement ──
  My Suppliers                (설계 2)
  Supplier Directory          (설계 2)
  Purchase Orders             ← NEW
  ...

[Foodcourt General]
  ...
  ── Procurement ──
  My Suppliers                (설계 2)
  Supplier Directory          (설계 2)
  Purchase Orders             ← NEW
  ...
```

---

## 6. Technical Design

### 6-1. New Models

**PurchaseOrder:**
```
id (PK)
order_number (STRING, unique — "PO-YYMMDDNNN")

-- 구매자 (polymorphic)
buyer_type (ENUM: 'restaurant' / 'brand' / 'foodcourt')
buyer_id (INTEGER)

-- 판매자 (polymorphic)
seller_type (ENUM: 'system_admin' / 'brand' / 'foodcourt' / 'supplier')
seller_entity_id (INTEGER — brand.id / foodcourt.id / supplier_company.id / null for SA)

-- 상태
status (ENUM: 'draft' / 'submitted' / 'confirmed' / 'shipped' / 'partial_received' / 'received' / 'cancelled')

-- 날짜
order_date (DATE)
expected_date (DATE — lead_time 기반 자동 계산)
received_date (DATE — 전체 수령 시)
cancelled_at (DATE)

-- 인보이스 연결 (설계 4에서 사용)
invoice_id (FK → invoices.id, nullable)

-- 금액  (2026-09-17 Fable 판정 ⑦ — 총액식 단일 소스는 `utils/purchaseOrderTotals.js`)
--   total_amount = subtotal + tax_amount + delivery_fee
subtotal (DECIMAL 10,2)
tax_amount (DECIMAL 10,2)
delivery_fee (DECIMAL 10,2, NOT NULL default 0)   -- 판매자 두 칸으로 자동 계산. 사람이 발주마다 적지 않는다
delivery_fee_basis (JSON, nullable)               -- {free_above, fee, subtotal_at_calc, seller_currency, rule, computed_at}
delivery_method (VARCHAR 16, NOT NULL default 'delivery')  -- 'delivery' | 'pickup' — 구매자 셀프픽업(초안 단계만) (2026-11-20)
delivery_fee_waived (BOOLEAN, NOT NULL default 0)          -- 판매자 «이 주문은 배송비 없이» (2026-11-20)
total_amount (DECIMAL 10,2)
currency (STRING 3, default 'MYR')

-- 기타
notes (TEXT)
created_by (FK → users.id)
```

> **배송비 규칙 (2026-09-17 Fable 판정 ⑦ · 단일 소스 `utils/purchaseOrderTotals.js`)**
> 판매자별 두 숫자만 쓴다 — `min_order_amount`(이 금액 **이상**이면 무료) · `delivery_fee`(그 미만일 때 고정액).
> `delivery_fee` 가 **null 이면 «미설정» = 규칙 미적용(0)** 이고 화면에도 «미설정»으로 쓴다 — «무료»가 아니다
> (운영 공급업체 42곳이 전부 비어 있어, 미설정을 부과로 두면 전원이 배송비를 물게 된다).
> 두 칸은 `SupplierCompany` · `Brand` · `Foodcourt` 에 **같은 이름**으로 있고, 해석은 `utils/sellerNames.js resolveSellers`
> 한 곳에서만 한다. 배송비는 **원가에 태우지 않는다**(세금·배송·할인은 품목 단가에 섞지 않는다는 기존 원칙).
> 판매자 **확인 전**(draft·submitted)에는 품목이 바뀌면 다시 계산하고 확인 뒤에는 동결하며, 소급 단가 반영(`retroApplyPrice`)은 배송비를 그대로 둔다.
> **배송 지역 (2026-10-07 Fable · Irene 확정):** 판매자(브랜드·푸드코트·가입 공급업체)가 `delivery_zones`(지역 이름·배송비·포함 주)를 적으면, 구매자 주소의 주(州)로 지역을 자동으로 골라 그 지역 배송비를 «유효 배송비»로 쓴다(`utils/deliveryZones.js` → `computeTotalsWithDelivery` 전처리, `computeDeliveryFee` 본문 그대로). 안 맞거나 주를 모르면 기본 `delivery_fee`. 무료 기준(`min_order_amount`)은 판매자당 하나. 외부 공급업체는 지역 없음. **제출(submit) 때 1회 다시 계산**한다(담은 뒤 주소·지역이 바뀐 경우). 근거는 `delivery_fee_basis.zone·zone_reason`.
> **발주 대기 «최소주문 미달» 표시·맞추기 (2026-12-20 · Irene «PO's 에서 미니멈오더 안 돼서 배송비 나가는 거 업체별로 표시 · 명확히 가능하면 맞추게 도와줘»):** 화면만 — 초안에 저장된 `delivery_fee_basis.rule = below_threshold` · `free_above` 를 읽어 카드마다 «품목 합계 / 기준 / 배송비 / 모자란 금액» 과 «이 줄 N개 더 → 무료»(정수 N · 더 드는 돈 적은 순 최대 3개 · 20개 넘으면 안 냄 · 옵션 줄·매장 메뉴 줄 제외)를 보여 준다(`dev-frontend/src/utils/deliveryTopUp.ts`). 맨 위 요약·합계 바 «배송비 포함»·Submit All 확인창에도 같은 목록. 담기는 새 경로 없이 `POST /purchase-orders/bulk`(같은 판매자 초안 · 같은 줄이면 수량 합침 · 줄 단가 그대로 보냄 · 서버가 배송비 다시 계산). 기준 이상이면 «Free delivery — minimum reached».
> **셀프픽업 · 판매자 면제 (2026-11-20 Fable 설계 · Irene «우리가 넣을 때는 배송비 없이 … 고객이 셀프픽업을 하면 배송비 없어야»):** 발주 행의 `delivery_method`('pickup') 또는 `delivery_fee_waived`(참)이면 배송비 0. **0 처리는 `computeTotalsWithDelivery` 한 곳**(재계산 10곳이 po 를 넘겨 자동으로 따라온다) · opts 가 po 값보다 우선 · 둘 다면 근거 `pickup`. 근거 `delivery_fee_basis.rule` = `pickup` / `waived_by_seller` 와 `rule_without_override`·`fee_without_override`(원래 얼마였나). **고르는 사람:** 픽업 = 구매자만, 장바구니(판매자 묶음 체크)·발주 대기(카드 체크 → `PUT {delivery_method}`), 제출 뒤 변경은 400 `DELIVERY_METHOD_LOCKED` · POS 카탈로그(system_admin) 제외. 면제 = 판매자만, 주문 추가(`waive_delivery_fee`) · 품목 수정(boolean 일 때만 바꿈 — 옛 번들은 현재 값 유지). 구매자 경로가 `delivery_fee_waived` 를 보내도 무시(`createPurchaseOrderCore` 의 별도 인자 `deliveryFeeWaived`). 면제는 이후 재계산(구매자 수정 등)에서도 유지되고, 판매자가 다시 켜면 총액 인상이라 기존 `confirm_increase`·오너 승인 게이트를 그대로 탄다. 판매자 수정 창은 «품목 합계 · 배송비 · 주문 총액» 3줄이고 인상 판정은 총액끼리(전에는 «원래 총액(배송비 포함) → 새 품목 합계» 를 비교해 배송비만큼 내려가 보였다). 범위 밖: 판매자별 «픽업 안 받음» 설정 · 정기 발주 픽업 · 재고 화면 BulkOrderModal 의 선택 칸 · 제출 뒤 방식 변경. 같은 날: 장바구니의 브랜드 공유 재료 목록(`GET /restaurants/:id/brand-ingredients?include=sellers`)에도 매장 재료 목록과 같은 판매자 배송 조건 칸(seller_delivery_fee·min_order_amount·zone·currency·order_windows·policy)을 싣는다 — 전엔 빠져 장바구니가 «판매자 미설정» 으로 보이는데 저장된 발주엔 배송비가 붙었다.

**PurchaseOrderItem:**
```
id (PK)
purchase_order_id (FK → purchase_orders.id)
ingredient_id (FK → ingredients.id)
seller_product_id (INTEGER — 판매자 상품 ID)
seller_product_type (STRING — 'SystemProduct' / 'BrandProduct' / 'FoodcourtProduct' / 'SupplierProduct')

quantity (DECIMAL 10,2 — 주문 수량)
unit (STRING 20)
unit_price (DECIMAL 10,2)
total_price (DECIMAL 10,2 — quantity × unit_price)
received_quantity (DECIMAL 10,2, default 0 — 수령 수량)

notes (STRING 255)
```

**IngredientSellerProduct (재료 ↔ 판매자 상품 연결):**
```
(섹션 3에서 정의한 모델 그대로)
```

### 6-2. PurchaseOrder 추가 필드 (denormalized)

```
seller_name (STRING 255) — 생성 시 판매자 이름 저장 (목록 조회 시 JOIN 불필요)
buyer_name (STRING 255) — 생성 시 구매자 이름 저장
```

### 6-3. IngredientSellerProduct 추가 필드

```
ingredient_type (ENUM: 'ingredient' / 'product_ingredient')
  → Restaurant/Foodcourt: 'ingredient' (Ingredient 모델)
  → Brand: 'product_ingredient' (ProductIngredient 모델)
ingredient_id (INTEGER — 해당 모델의 id)
```

### 6-4. Existing Model Changes

| Model | Change |
|-------|--------|
| **InventoryBatch** | 변경 없음 — purchase_order_id FK 이미 존재 |
| **InventoryTransaction** | 변경 없음 — type: 'purchase' 이미 존재 |
| **StockAlert** | 변경 없음 — suggested_order_qty 이미 존재 |
| **Ingredient** | 변경 없음 — supplier_id 유지 (레거시), 새 연결은 IngredientSellerProduct |

### 6-5. Existing Code Reuse

| 기존 코드 | 재사용 방법 |
|----------|-----------|
| inventory-routes.js receive 로직 (266-356) | **건드리지 않음**. PO receive는 purchaseOrderService.js에서 독립 구현 (같은 패턴 참고) |
| StockAlert 해제 로직 (333-342) | PO receive 서비스에서 같은 로직 독립 구현 |
| PAR Level 필드 (Ingredient 모델) | 자동 발주 제안에 활용 |
| RestaurantIngredientCost | 단가 조회에 활용 (기존 getRestaurantCostMap) |
| PO 넘버링 패턴 | HardwareQuote/Invoice 패턴 참고: "PO-YYMMDDNNN" |
| FilterComponents | PO 목록 필터 |
| DatePeriodFilter | PO 기간 필터 |

### 6-4. API Endpoints

**Purchase Orders (구매자):**
```
GET    /api/purchase-orders                    내 PO 목록 (buyer 기준)
GET    /api/purchase-orders/:id                PO 상세
POST   /api/purchase-orders                    PO 생성 (Draft)
PUT    /api/purchase-orders/:id                PO 수정 (Draft만)
PUT    /api/purchase-orders/:id/submit         Draft → Submitted
POST   /api/purchase-orders/:id/receive        수령 처리 (항목별 수량)
DELETE /api/purchase-orders/:id                PO 삭제 (Draft만)
PUT    /api/purchase-orders/:id/cancel         PO 취소

GET    /api/purchase-orders/suggest            PAR Level 기반 자동 제안
```

**Ingredient-Product 연결:**
```
GET    /api/ingredients/:id/seller-products         연결된 판매자 상품 목록
POST   /api/ingredients/:id/seller-products         상품 연결
PUT    /api/ingredients/:id/seller-products/:linkId  연결 수정 (가격, preferred 등)
DELETE /api/ingredients/:id/seller-products/:linkId  연결 해제
```

**Available Products (발주 시 상품 조회):**
```
GET    /api/purchase-orders/available-sellers        연결된 판매자 목록
GET    /api/purchase-orders/available-products/:sellerType/:sellerId
         → 해당 판매자의 상품 + 내 재료와의 연결 정보 + 현재 재고/PAR
```

### 6-5. Existing Code Changes

| File | Change | Risk |
|------|--------|:----:|
| **inventory-routes.js** | 변경 없음 — PO receive는 독립 구현 | None |
| **MainLayout.tsx** | Procurement 섹션에 "Purchase Orders" 추가 (RA/BG/FG) | Low |
| **AuthContext.tsx** | 구매자 3역할 ROLE_ROUTES에 purchase-orders 추가 | Low |
| **ProtectedRoute.tsx** | 라우트 추가 | Low |
| **App.tsx** | 라우트 추가 | Low |
| **server.js** | 라우트 등록 | Low |
| **models/index.js** | PO + IngredientSellerProduct associations | Low |
| **Ingredient 상세 UI** | "Linked Products" 섹션 추가 | Low |

### 6-6. New Files

```
Backend:
  models/PurchaseOrder.js
  models/PurchaseOrderItem.js
  models/IngredientSellerProduct.js
  routes/purchase-orders.js
  services/purchaseOrderService.js   (receive 로직, PAR 계산, PO 생성)

Frontend:
  pages/Procurement/PurchaseOrdersPage.tsx       (PO 목록)
  pages/Procurement/PurchaseOrderDetailPage.tsx   (PO 상세)
  pages/Procurement/NewPurchaseOrderPage.tsx      (PO 생성 3-step)
  components/Procurement/ReceiveModal.tsx         (수령 모달)
  components/Procurement/LinkedProductsSection.tsx (재료 상세 내 연결 상품)
```

---

## 7. Conflict Prevention

### Conflict 1: inventory-routes.js receive 로직
- **원래:** 서비스 함수로 추출 계획
- **수정:** 기존 코드 건드리지 않음. PO receive는 purchaseOrderService.js에서 독립 구현 (같은 4단계 로직 참고: stock update → batch create → transaction create → alert resolve)
- 의도적 중복 — 기존 안정성 보장. 향후 리팩토링 때 통합

### Conflict 2: InventoryBatch.purchase_order_id 활용
- **현재:** 필드 존재하지만 항상 null
- **변경:** PO 수령 시 값 설정
- **기존 코드 영향:** 없음 (기존 코드는 이 필드를 조회하지 않음)

### Conflict 3: buyer_type/seller_type polymorphic 참조
- 직접 FK가 아닌 type + id 조합 → JOIN 시 분기 필요
- **해결:** purchaseOrderService에서 type별 include/join 로직 처리. 프론트에서는 API 응답에 resolved된 seller 정보 포함.

---

## 8. Edge Cases

| Situation | Handling |
|-----------|---------|
| 받은 양이 주문보다 적음 | 수령 창(`ReceiveQuantitiesModal`)에서 받은 양만 고친다. «나중에 와요» = `partial_received` 로 열어 둠(금액 그대로). «더 안 와요» + 외부 공급업체 = 주문 수량·총액을 받은 양으로 낮추고 `received`(원래 양·이유는 이력 `closed_with_received`, `services/poReceiveClose.js`). 결제·대조·청구서가 이미 있으면 막음(`utils/poAmend.buyerCloseShortMode`) · D61 |
| 받은 양이 적음 + 계정 있는 판매자 (D63 · 2026-12-25) | «더 안 와요» = 재고만 받은 만큼 · `received` · `short_claim_state='open'`(금액·청구서 그대로) → 판매자에게 메일 1통 + 할 일 `short_claims`. 판매자 `POST /api/seller-orders/:id/short-claim` 반영: 결제 전 `rewrite`(`services/poCorrection.js` — 출고 뒤 정정과 같은 몸통) · 결제 후 `refund`(`poRefund.addShortClaimToPending`) · 직영 `internal`. 판정 `utils/poAmend.shortClaimSettlement`(= 반품 판정). 판매자 재고는 확인 창에서 고름(기본: 안 옴 = 되돌림, 파손·다른 물건 = 그대로) |
| 수령 수량 > 주문 수량 | 막음(400) — 더 받은 양은 재고 조정으로 넣는다 |
| 판매자 상품 가격 변경 | PO 생성 시점 가격 기록 (PurchaseOrderItem.unit_price). 이후 상품 가격 변경에 영향 없음 |
| PAR Level 미설정 재료 | 자동 제안에서 제외, 수동 발주만 가능 |
| Supplier 계약 terminated 후 미수령 PO | 기존 PO는 계속 처리 가능 (신규 PO만 차단) |
| 같은 판매자에 여러 PO | 허용 (각각 독립) |
| Brand가 구매자이면서 같은 상품을 레스토랑에 판매 | Brand의 Ingredient(구매용)과 BrandProduct(판매용)는 별개. 발주→입고→Brand 재고 반영→레스토랑에 재판매 시 별도 PO |

---

## 9. Implementation Plan

### Phase 1: Core PO
| # | Task |
|---|------|
| 1 | PurchaseOrder + PurchaseOrderItem + IngredientSellerProduct 모델 + sync |
| 2 | inventory-routes.js receive 로직 → purchaseOrderService.js 추출 |
| 3 | routes/purchase-orders.js (CRUD + submit + cancel) |
| 4 | PurchaseOrdersPage (목록 + 상태 탭) |
| 5 | NewPurchaseOrderPage (3-step 생성) |
| 6 | PurchaseOrderDetailPage |

### Phase 2: Receiving + Product Linking
| # | Task |
|---|------|
| 7 | ReceiveModal (수령 처리 → InventoryBatch + Transaction + Alert) |
| 8 | LinkedProductsSection (재료 상세에 추가) |
| 9 | Ingredient ↔ SellerProduct CRUD API |
| 10 | Available Sellers/Products API |

### Phase 3: Auto Suggest
| # | Task |
|---|------|
| 11 | PAR Level 계산 로직 구현 |
| 12 | Auto Suggest API + UI ([Auto Suggest] 버튼) |
| 13 | StockAlert.suggested_order_qty 자동 계산 |
| 14 | 사이드바 메뉴 + 라우트 등록 |

---

## 10. Verification Results (2026-04-07)

### 수정 반영

| # | 원래 설계 | 수정 |
|---|----------|------|
| 1 | inventory-routes.js receive 서비스 추출 | **추출 안 함**. PO receive 독립 구현 (기존 코드 안 건드림) |
| 2 | polymorphic JOIN으로 seller 이름 조회 | PO에 **seller_name, buyer_name denormalized 필드** 추가 |
| 3 | IngredientSellerProduct.ingredient_id만 | **ingredient_type 필드 추가** ('ingredient' / 'product_ingredient' — Brand의 ProductIngredient 지원) |
| 4 | 3-step 생성만 | **Quick Reorder 추가** (이전 PO 기반 재주문 — PO 상세에 [Reorder] 버튼) |
| 5 | Auto Suggest → 바로 분리 PO 생성 | 판매자별 그룹 한 화면 표시 + **[Create All POs] 일괄 생성** |
| 6 | 수령 시 단가 변경 가능 | **단가 변경 불가** (PO 기록 가격 고정) |

### 기존 코드 충돌 없음 확인
- inventory-routes.js: 건드리지 않음 (PO receive 독립 구현)
- InventoryBatch.purchase_order_id: 기존에 WHERE 조건으로 사용하는 코드 없음
- Ingredient 상세 UI: 아래에 섹션 추가만 (기존 변경 없음)
- Procurement 사이드바: 설계 2에서 만든 섹션에 메뉴 항목 추가만

### 중복 인지 (의도적)
- PO receive 로직 ≈ 기존 inventory receive 로직: 기존 안 건드리기 위한 의도적 중복
- PO 넘버링 ≈ Invoice/HardwareQuote 넘버링: 공통 유틸 아닌 개별 구현 유지

---

# 📌 Sprint 3 Implementation Spec (2026-04-26 — /기능설계)

> Sprint 1+2 완료 후 진입. Irene 자율 위임 (모든 결정 confirmed).

## A. 확정 결정사항

1. **PO Buyer/Seller 폴리모픽**: `entity_type` (buyer) + `seller_type`(seller) ENUM. Sprint 2 패턴 미러.
2. **PAR Level → `Ingredient.min_stock` 재사용** (par_level 컬럼 추가 없음). 추천 = `(min_stock × 1.5) - current_stock` when `current_stock < min_stock`.
3. **활성 SupplierContract 게이트** — supplier seller PO 생성 시 검증.
4. **재고 트랜잭션 + lock** — receive 시 `Ingredient.findByPk(id, { lock, transaction })` + Batch + Transaction + Update 모두 같은 transaction.
5. **PO 상태 머신 (Sprint 3)**: draft → submitted → confirmed → shipped → partial_received → received → closed. cancelled (draft 만). Sprint 3 임시: buyer 가 셀프로 confirmed/shipped 진행 (Sprint 4 에서 supplier 측 분리).
6. **IngredientSellerProduct 폴리모픽**: seller_type 4종 (system_admin/brand/foodcourt/supplier).

## B. DB 스키마 (Stage 3)

### B-1. 신규 테이블 3개

#### `ingredient_seller_products` (1 ingredient : N seller products N:M)
```sql
CREATE TABLE ingredient_seller_products (
  id INT PRIMARY KEY AUTO_INCREMENT,
  ingredient_id INT NOT NULL,
  seller_type ENUM('system_admin','brand','foodcourt','supplier') NOT NULL,
  seller_entity_id INT NULL COMMENT 'brand_id / foodcourt_id / supplier_company_id (system_admin=null)',
  seller_product_id INT NOT NULL COMMENT 'SystemProduct/BrandProduct/FoodcourtProduct/SupplierProduct id',

  unit_price DECIMAL(10,2) NOT NULL,
  unit_conversion DECIMAL(10,4) DEFAULT 1 COMMENT 'recipe unit -> seller product unit ratio',
  min_order_quantity INT DEFAULT 1,
  lead_time_days INT DEFAULT 0,
  is_preferred TINYINT(1) DEFAULT 0,
  is_active TINYINT(1) DEFAULT 1,
  notes VARCHAR(255),

  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE,
  INDEX idx_ingredient (ingredient_id),
  INDEX idx_seller (seller_type, seller_entity_id),
  INDEX idx_preferred (ingredient_id, is_preferred)
);
```

#### `purchase_orders`
```sql
CREATE TABLE purchase_orders (
  id INT PRIMARY KEY AUTO_INCREMENT,
  po_number VARCHAR(50) UNIQUE,

  -- Buyer (polymorphic, mirror Sprint 2 SupplierContract)
  entity_type ENUM('restaurant','brand','foodcourt') NOT NULL,
  entity_id INT NOT NULL,

  -- Seller (polymorphic)
  seller_type ENUM('system_admin','brand','foodcourt','supplier') NOT NULL,
  seller_entity_id INT NULL,

  contract_id INT NULL COMMENT 'SupplierContract FK when seller_type=supplier',

  status ENUM('draft','submitted','confirmed','shipped','partial_received','received','cancelled','closed')
    NOT NULL DEFAULT 'draft',

  subtotal DECIMAL(10,2) DEFAULT 0,
  tax_amount DECIMAL(10,2) DEFAULT 0,
  total_amount DECIMAL(10,2) DEFAULT 0,
  currency VARCHAR(10) DEFAULT 'MYR',

  expected_delivery_date DATE NULL,
  actual_delivery_date DATE NULL,
  delivery_address TEXT,
  notes TEXT,

  created_by_user_id INT NOT NULL,
  submitted_at DATETIME NULL,
  confirmed_at DATETIME NULL,
  shipped_at DATETIME NULL,
  received_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  cancelled_reason TEXT,

  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,

  FOREIGN KEY (contract_id) REFERENCES supplier_contracts(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id),
  INDEX idx_buyer (entity_type, entity_id),
  INDEX idx_seller (seller_type, seller_entity_id),
  INDEX idx_status (status),
  INDEX idx_buyer_status (entity_type, entity_id, status),
  INDEX idx_po_number (po_number)
);
```

#### `purchase_order_items`
```sql
CREATE TABLE purchase_order_items (
  id INT PRIMARY KEY AUTO_INCREMENT,
  purchase_order_id INT NOT NULL,
  ingredient_id INT NOT NULL,
  ingredient_seller_product_id INT NULL COMMENT 'snapshot of which seller product was used',

  description VARCHAR(255) COMMENT 'snapshot of seller product name',
  quantity_ordered DECIMAL(10,2) NOT NULL,
  quantity_received DECIMAL(10,2) DEFAULT 0,
  unit VARCHAR(50),
  unit_price DECIMAL(10,2) NOT NULL,
  line_total DECIMAL(10,2) NOT NULL,
  unit_conversion DECIMAL(10,4) DEFAULT 1,
  notes VARCHAR(255),

  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),
  FOREIGN KEY (ingredient_seller_product_id) REFERENCES ingredient_seller_products(id) ON DELETE SET NULL,
  INDEX idx_po (purchase_order_id),
  INDEX idx_ingredient (ingredient_id)
);
```

### B-2. Sequelize 모델 + Association

```javascript
// models/IngredientSellerProduct.js — 1 ingredient : N seller products
IngredientSellerProduct.belongsTo(Ingredient, { foreignKey: 'ingredient_id', as: 'ingredient' });
Ingredient.hasMany(IngredientSellerProduct, { foreignKey: 'ingredient_id', as: 'sellerSources' });

// models/PurchaseOrder.js
PurchaseOrder.hasMany(PurchaseOrderItem, { foreignKey: 'purchase_order_id', as: 'items' });
PurchaseOrder.belongsTo(SupplierContract, { foreignKey: 'contract_id', as: 'contract' });
PurchaseOrder.belongsTo(User, { foreignKey: 'created_by_user_id', as: 'createdBy' });

// models/PurchaseOrderItem.js
PurchaseOrderItem.belongsTo(PurchaseOrder, { foreignKey: 'purchase_order_id', as: 'order' });
PurchaseOrderItem.belongsTo(Ingredient, { foreignKey: 'ingredient_id', as: 'ingredient' });
PurchaseOrderItem.belongsTo(IngredientSellerProduct, { foreignKey: 'ingredient_seller_product_id', as: 'sellerSource' });
```

## C. API (Stage 2)

### C-1. Buyer Side (`routes/purchase-orders.js` 신규)

`authenticateToken + requireBuyerRole`. 모듈 게이트 `requireModule('buyer_purchase_orders')` (신규).

| # | METHOD 경로 | 설명 |
|---|------------|------|
| 1 | `GET /api/purchase-orders` | 자기 PO 목록 (paginated, filter status) |
| 2 | `GET /api/purchase-orders/:id` | PO 상세 + items |
| 3 | `POST /api/purchase-orders` | PO 생성 (draft) — body: `{ seller_type, seller_entity_id, items: [{ ingredient_id, ingredient_seller_product_id, quantity_ordered, unit_price?, notes? }], expected_delivery_date?, delivery_address?, notes? }` |
| 4 | `PUT /api/purchase-orders/:id` | draft 만 수정 가능 |
| 5 | `POST /api/purchase-orders/:id/submit` | draft → submitted (Sprint 3 임시: 자동 confirmed) |
| 6 | `POST /api/purchase-orders/:id/mark-shipped` | confirmed → shipped (Sprint 3 buyer self) |
| 7 | `POST /api/purchase-orders/:id/receive` | body: `{ items: [{ item_id, quantity_received, batch_no?, expiry_date?, unit_cost? }] }` → InventoryBatch + Transaction + Ingredient.current_stock += → status='partial_received' or 'received' |
| 8 | `POST /api/purchase-orders/:id/cancel` | draft 만 가능 |
| 9 | `GET /api/purchase-orders/suggestions` | PAR 기반 자동 추천 (Ingredient.current_stock < min_stock 인 항목 + 추천 수량) |

### C-2. Ingredient Seller Sources (`routes/ingredient-seller-products.js` 신규)

`authenticateToken + requireBuyerRole`.

| # | METHOD 경로 | 설명 |
|---|------------|------|
| 10 | `GET /api/ingredients/:ingredientId/seller-sources` | ingredient 의 모든 연결 (자기 ingredient 만) |
| 11 | `POST /api/ingredients/:ingredientId/seller-sources` | 연결 추가 |
| 12 | `PUT /api/ingredient-seller-products/:id` | 단가/preferred/active 수정 |
| 13 | `DELETE /api/ingredient-seller-products/:id` | 연결 제거 |
| 14 | `GET /api/seller-catalog?seller_type=&seller_entity_id=` | 연결 가능한 상품 검색 (active contract 필요) |

## D. UI (Stage 4)

### D-1. 페이지 4개 신규

| 경로 | 컴포넌트 | 기능 |
|------|----------|------|
| `/pos/purchase-orders` | `pages/PurchaseOrders/PurchaseOrdersPage.tsx` | PO 목록 + 필터 + Stat cards (Draft/Pending/Shipped/Received) |
| `/pos/purchase-orders/new` | `pages/PurchaseOrders/NewPurchaseOrderPage.tsx` | 3-step wizard (Seller → Items → Review) |
| `/pos/purchase-orders/:id` | `pages/PurchaseOrders/PurchaseOrderDetailPage.tsx` | 상세 + Status timeline + Receive 모달 + Cancel 모달 |
| (Ingredient 페이지 확장) | 기존 IngredientsPage 에 `[Add Supplier Source]` 모달 | IngredientSellerProduct CRUD |

### D-2. 사이드바 추가
- Restaurant Admin / Restaurant Owner / BG / FG 4 buyer 역할 모두 `/pos/purchase-orders` 추가 (Inventory 섹션 인근).

### D-3. i18n
신규 namespace: `purchaseOrders.json` (4 언어). 60+ 키.

### D-4. 모듈 시드 추가
- `buyer_purchase_orders` AddonModule (target='all', basic 카테고리). 모든 buyer 플랜에 자동 포함.

## E. 검증 (Stage 6)

### E-1. test-sprint3.js 시나리오 (목표 25+)
1. Setup: Supplier active contract + Ingredient 연결
2. POST seller-source → 201
3. GET ingredient seller-sources → 1건
4. POST purchase-order (draft) → 201, items 검증
5. PUT 수정 (draft) → 200
6. PUT (submitted) → 400 (state lock)
7. POST submit → submitted (Sprint 3 임시 confirmed)
8. POST mark-shipped → shipped
9. GET suggestions → low-stock ingredient 추천
10. POST receive (전량) → InventoryBatch 1 + Transaction 1 + Ingredient stock 정확
11. status=received 검증
12. POST receive (부분) → partial_received
13. Cancel (draft) → cancelled
14. Cancel (submitted) → 400
15. IDOR: 다른 buyer PO GET → 404
16. Active contract 없는 supplier PO → 400
17. Anon → 401
18. Cross-role → 403

---

# 📌 Phase 2 — Contract Gate + Cost Sync (2026-04-27)

## 배경
Sprint 1~4 완료 후 점검 결과, **Restaurant 가 buyer 일 때 BG/FG 발주에 대해 계약(소속) 검증이 누락** + **Receive 시 RestaurantIngredientCost 갱신 누락** + **Seller product↔Ingredient 매핑이 optional fallback** 인 갭 발견. 직전 Supplier 측 흐름은 이미 구현돼 있고, 본 Phase 는 buyer-side 검증 + cost 동기화만 보강.

## A. 확정 정책

### A-1. Seller 별 발주 가능 조건 (Irene 확정 2026-04-27)
| seller_type | Restaurant 발주 가능 조건 | 모델 참조 |
|---|---|---|
| `supplier` | `SupplierContract` status='active' 존재 | 기존 그대로 |
| `brand` (BG) | `Restaurant.brand_id === seller_entity_id` | **소속 자체가 계약** (Brand-Restaurant Contract 별도 관리되므로 PO 시점 검증 불필요) |
| `foodcourt` (FG) | `Restaurant.foodcourt_id === seller_entity_id` | 동일 (입점 자체가 계약) |
| `system_admin` (SA) | 항상 가능 | POS 자체 카탈로그 |

### A-2. Cost 모델
**가중평균** — Receive 시 `RestaurantIngredientCost` upsert:
```
new_cost = (old_stock × old_cost + incoming × incoming_cost_per_ingredient_unit) / new_stock
```
- `incoming_cost_per_ingredient_unit = item.unit_price / item.unit_conversion`
- InventoryBatch 별 `unit_cost` 는 그대로 유지 (FIFO 출고 시 사용)
- Restaurant 가 buyer 일 때만 적용 (Brand/Foodcourt buyer 는 Phase 3 범위)

### A-3. Seller Product 매핑 강제
- `seller_type ∈ {supplier, brand, foodcourt}` → `IngredientSellerProduct` (`is_active=true`) 매핑 필수. 없으면 400 거부
- `seller_type === 'system_admin'` → 매핑 없이 발주 허용 (SA 카탈로그)

## B. Backend 변경

### B-1. `routes/purchase-orders.js`
**`findActiveSupplierContract` → `verifySellerRelation(sellerType, sellerId, buyerEntity)` 통합 헬퍼:**
- `supplier` → SupplierContract status='active' 조회 → `{ allowed, contractId }`
- `brand` → Restaurant.brand_id === sellerId 검증 → `{ allowed, contractId: null }`
- `foodcourt` → Restaurant.foodcourt_id === sellerId 검증 → `{ allowed, contractId: null }`
- `system_admin` → `{ allowed: true, contractId: null }`
- buyer.type !== 'restaurant' 인데 brand/foodcourt seller 발주 시도 → 거부 (Restaurant buyer 만 BG/FG 발주 가능)

**POST `/purchase-orders` 변경:**
- 기존 `seller_type === 'supplier'` 분기 제거 → 모든 seller_type 에 대해 `verifySellerRelation` 호출
- Item 매핑 검증: seller≠system_admin 시 `IngredientSellerProduct` 활성 매핑 필수, 없으면 400 `MAPPING_REQUIRED`

**POST `/purchase-orders/:id/receive` 변경:**
- Receive 루프 안에 RestaurantIngredientCost upsert 추가 (Restaurant buyer 한정):
  ```js
  if (po.entity_type === 'restaurant') {
    const incomingCostPerIng = (item.unit_price || 0) / (item.unit_conversion || 1);
    const newAvg = oldStock > 0
      ? (oldStock * oldCost + stockDelta * incomingCostPerIng) / newStock
      : incomingCostPerIng;
    await RestaurantIngredientCost.upsert({
      restaurant_id: po.entity_id,
      ingredient_id: item.ingredient_id,
      unit_cost: round(newAvg, 4),
      notes: `PO ${po.po_number}`,
      updated_by: req.user.id
    }, { transaction: t });
  }
  ```
- Ingredient master 의 `unit_cost` 는 건드리지 않음 (brand-shared ingredient 는 brand cost 가 master, restaurant override 만 갱신)

### B-2. 신규 `routes/buyer-sellers.js`
`GET /api/buyer/sellers` — Restaurant buyer 한정 (BG/FG buyer 는 supplier 만):
- Supplier: SupplierContract status='active' 의 SupplierCompany 목록
- Brand: Restaurant.brand_id 의 Brand (있으면 1건)
- Foodcourt: Restaurant.foodcourt_id 의 Foodcourt (있으면 1건)
- System Admin: 항상 1건 (POS 카탈로그)

응답 형식:
```json
{ "success": true, "data": [
  { "seller_type": "supplier", "seller_id": 17, "name": "ABC Supplies", "logo_url": "..." },
  { "seller_type": "brand", "seller_id": 5, "name": "My Brand", "logo_url": "..." },
  { "seller_type": "foodcourt", "seller_id": 2, "name": "Mall Foodcourt", "logo_url": "..." },
  { "seller_type": "system_admin", "seller_id": null, "name": "POS Catalog" }
]}
```

`server.js` 에 `app.use('/api/buyer', authenticateToken, requireBuyerRole, buyerSellersRouter)` path-level mount.

## C. Frontend 변경

### C-1. `pages/PurchaseOrders/NewPurchaseOrderPage.tsx`
- 기존 supplier-directory fetch 를 `/api/buyer/sellers` 로 교체
- Seller picker 카드에 BG/FG 도 동일 UI 로 노출 (TypeBadge 4 variant)
- "발주 가능한 seller 가 0건" 빈 상태 처리 (계약된 supplier 없고 brand/foodcourt 미소속)

### C-2. i18n
`purchaseOrders.json` 4 언어 — 신규 키:
- `new.seller.type.system_admin`
- `new.seller.empty` ("발주 가능한 거래처가 없습니다. Supplier 와 계약하거나 Brand/Foodcourt 에 입점해 주세요.")

## D. 검증 (Phase 2)

### D-1. test-phase2-po-integration.js (신규)
1. Setup: Restaurant#R 이 brand#B 소속, foodcourt#F 입점, supplier#S 와 active contract
2. R → S 발주 (active contract) → 201
3. R → S 발주 (계약 종료된 supplier) → 400 NO_ACTIVE_CONTRACT
4. R → B (Restaurant.brand_id 일치) 발주 → 201
5. R → 다른 brand B' 발주 → 400 NO_ACTIVE_CONTRACT
6. R → F (Restaurant.foodcourt_id 일치) 발주 → 201
7. R → 다른 foodcourt F' 발주 → 400 NO_ACTIVE_CONTRACT
8. R → SA 발주 → 201 (항상 허용)
9. Mapping 없는 ingredient × supplier 발주 → 400 MAPPING_REQUIRED
10. SA 발주는 매핑 없어도 → 201
11. Receive 시 RestaurantIngredientCost upsert 가중평균 검증:
    - 첫 PO: stock=0 → cost = incomingCost
    - 두 번째 PO 다른 단가: cost = 가중평균 (수동 계산값과 일치)
12. GET /api/buyer/sellers (Restaurant) → supplier(active 만) + brand(있으면) + foodcourt(있으면) + system_admin
13. Health-check 회귀 통과

### D-2. 회귀 (기존 흐름 깨지지 않음)
- 기존 supplier PO → 정상 (active contract 검증 동일)
- BG/FG seller-side incoming-orders → 정상 (변경 없음)
- Trade Invoice 자동 발행 → 정상 (서비스 로직 변경 없음)

## E. 배포 마이그레이션
없음 (DB 스키마 변경 없음, 시드 변경 없음). 코드 변경만으로 적용.

---

## F. 비-Restaurant Buyer Audit Trail (2026-04-28 추가)

### F-1. 문제
PO `/receive` 흐름에서 `InventoryTransaction` 모델이 `restaurant_id` NOT NULL이라, **Brand/Foodcourt buyer의 PO 수령은 audit row가 생성되지 않음** — 재고 stock_qty는 갱신되지만 거래 내역 추적 불가.

### F-2. 해결
`routes/purchase-orders.js` receive loop에서 `entity_type !== 'restaurant'` 분기에 `ActivityLog.create({ entity_type: 'po_receipt', ... })` 추가. ActivityLog는 `restaurant_id` nullable이라 cross-entity audit에 적합. changes JSON에 buyer_entity_type/buyer_entity_id/ingredient_id/quantity_change/unit/stock_after/unit_cost 모두 기록.

### F-3. 향후 (스키마 마이그레이션 후)
`InventoryTransaction` 에 `entity_type` / `entity_id` 컬럼 추가 + `restaurant_id` nullable 변경 시 ActivityLog fallback 제거하고 모델 통합. 현재는 마이그레이션 비용 회피하고 ActivityLog로 audit trail 회복.

### F-4. ✅ Sprint 7 정식 해결 (2026-04-28)

F-3에서 예고한 마이그레이션이 Sprint 7에서 완료됨:
- `inventory_transactions` / `inventory_batches` 모두 `entity_type` / `entity_id` 컬럼 추가, `restaurant_id` nullable
- Sequelize `beforeCreate` hook으로 legacy/신규 코드 양방향 backward-compat
- `transaction_type` ENUM 확장: `return_in`, `return_out`
- `purchase_order_id` FK 추가
- 백필 script (`scripts/sprint7-migration.js`): inventory_transactions 61 + batches 25
- ActivityLog fallback 제거 → receive 흐름 통합

**Sprint 7 추가 작업**:
- Receive splits: `items[].splits[]` (정상/damaged/wrong_item/short/pending) + auto-returns
- Returns 양방향 환원: brand/foodcourt seller도 stock 환원 + Currency invariant 검증
- PO.status ENUM 확장: `in_transit`, `delivery_failed`
- 사후 discrepancy PUT endpoint
- Carrier webhook 인프라 (HMAC + 2단계 처리 + idempotency)

**상세 설계**: `docs/SUPPLY_CHAIN_SPRINT_7.md`


---

## G. 오너 승인 워크플로우 (2026-06-21, with MIN Cafe 발주관리 추가요청 #2)

> 운영 피드백(IOI Mall Food Court, ticket 6/21 05:32): "레스토랑 발주를 오너가 확인·승인하고 발주완료 처리하는 과정. 오너 연결 시 기본 ON, 설정으로 on/off." 🔒 인쇄·결제 코드 무접촉.

### G-1. 단일소스 감사 (요청 #1 결과)
레스토랑·BG·FG 발주는 **이미 단일 컴포넌트/단일 백엔드**다 — "작은 거 하나 고치면 같이 수정"은 구조적으로 보장됨:
- 프론트: `pages/PurchaseOrders/{NewPurchaseOrderPage,PurchaseOrdersPage,PurchaseOrderDetailPage}.tsx` 한 세트. 역할 분기는 *구매자 엔티티 resolve*(`NewPurchaseOrderPage:506~516`)와 *인보이스 리다이렉트*(`DetailPage:432~435`)뿐, 발주 기능 자체엔 분기 없음.
- 백엔드: `purchase-orders-crud.js`/`-workflow.js` 전부 `req.buyerEntity`(역할→entity_type 단일 resolve, `buyerScope` 미들웨어) 기반. PO 모델 `entity_type`(restaurant/brand/foodcourt)로 통합. BG 전용 생성·제출 분기 없음(감사 완료).
- 차이는 BG가 브랜드제품을 발주처로 갖는 것뿐(데이터), 코드 아님.

### G-2. 승인 흐름
```
draft ──submit──▶ (오너승인 ON & 오너연결) pending_approval ──오너 승인──▶ submitted(→판매자)
                                              └──오너 반려──▶ draft (rejected_reason)
        (OFF 또는 오너 미연결) ───────────────────────────────▶ submitted (기존 동작)
```

- **판매자가 총액을 올리는 수정(amend + `confirm_increase`)도 같은 게이트** — 오너 승인 매장이면 `pending_approval` 로 되돌아가 판매자 목록에서 빠지고, 승인되면 `submitted` 로 돌아와 판매자가 다시 확인한다(`poOwnerApproval.applyAmendRaiseGate`, 2026-10-15). 상세 `docs/SELLER_ORDER_MANAGEMENT_SYSTEM.md` «총액 인상».

- 오너 연결 = `restaurant_managers.relationship_type='ownership'` 행 존재. 승인 주체 = 그 `manager_id`(Restaurant Owner). 다수 오너면 누구나 승인 가능.
- BG/FG 발주(brand/foodcourt buyer)는 오너 개념 없음 → 항상 기존 즉시 submit.

### G-3. 설정
- `operation_settings.requirePoOwnerApproval ∈ true|false`. **오너 연결 시 기본 ON**(키 미설정이면 오너 연결 여부로 effective 결정), 미연결이면 무효.
- `utils/settingsGuard.js` `OPERATION_SETTINGS_ALLOWED_KEYS` 에 `requirePoOwnerApproval` 추가(anti-wipe 필수).
- 위치: SettingsPage 발주/운영 섹션 토글(세그먼트, 표준 컴포넌트).

### G-4. 모델 변경 (멱등 마이그 + deploy 9a-2 등록)
- `purchase_orders.status` ENUM 에 `pending_approval` 추가(draft 다음 논리 위치).
- 신규 컬럼: `approval_required`(BOOLEAN, 제출 시점 스냅샷), `approved_by_user_id`(INT null), `approved_at`(DATE null), `rejected_reason`(TEXT null), `rejected_by_user_id`(INT null), `rejected_at`(DATE null).

### G-5. API
- `POST /purchase-orders/:id/submit` — 레스토랑 buyer + 오너연결 + 설정 ON 이면 `pending_approval`(판매자 통지 보류, 오너 통지). 그 외 기존대로 `submitted`.
- `POST /purchase-orders/:id/approve` — 오너 전용(ownership 검증). pending_approval→submitted + 판매자 통지(기존 fireSellerSubmittedNotification 재사용). approved_by/at 기록.
- `POST /purchase-orders/:id/reject` — 오너 전용. pending_approval→draft + rejected_reason + 레스토랑 통지.
- 알림 카테고리 추가: `po_approval_pending`(→오너), `po_approval_result`(→레스토랑 작성자).

### G-6. 프론트
- 레스토랑: 발주 리스트/상세에 `pending_approval` 상태 배지("오너 승인 대기") + 작성자에게 반려 사유 표시.
- 오너: 발주 승인 큐(표준 DataTable) + 승인(ConfirmModal)/반려(사유 Modal). 사이드바 배지(badgeCounts) 선택.
- 통일 컴포넌트 전면 사용(Modal/ConfirmModal/FormGroup/DataTable/StatusBadge/ActionButton).

---

## H. 발주 카트·Staging 흐름 정리 (2026-06-22, Irene 연쇄 피드백)

### H-1. 개념 모델 (확정)
- **`/pos/purchase-orders` = "Planned Order"(담는 곳)**. 우측 패널은 담기용(이전 "Cart" → "Planned Order"로 개명). 카트는 **buyer 별 localStorage**(`po-cart:{type}:{id}`)로 영속화 — 제출 안 하고 이동해도 유지(로드-가드+skipSave 로 user 늦은 로딩 시 wipe 방지). **제출 시에만** 비워짐(중복 제출 방지).
- **`/pos/purchase-orders/staging` (Pending POs) = 실질 카트**. 제출하면 공급업체별 draft PO 로 쌓이고, 검토 후 **Submit All** 로 최종 발송.

**🔵 2026-09-18 (Irene 지시 · Fable 판정) — staging 은 «아직 안 보낸 것»만 다룬다**
- **「To receive」 블록 제거.** Irene 「이게 왜 여기 남아? … 마킹했거나 받고 결제했다고 하면 그냥 오더히스토리에 들어가면 되는 건데」.
  2026-09-02(P4-5)에 넣은 블록인데 2026-09-10(B1)에 **발주 이력 행에 같은 버튼을 전부 넣으면서 완전한 중복**이 됐다.
  보낸 뒤의 수령·결제·되돌리기는 `/pos/purchase-orders/history` 행과 발주 상세에 있다. 알림 성격의 대체 목록도 두지 않는다
  (같은 혼동을 자리만 옮기는 것이라 Fable 이 기각).
- **초안 행에 「Receive + pay」 추가 — 직접 사왔을 때.** `POST /api/purchase-orders/:id/direct-purchase`
  (`routes/purchase-orders-workflow.js`). 한 트랜잭션에서 `applySubmitGate` → `markAllReceived` → `recordPayment`.
  ⛔ **초안을 `RECEIVABLE_STATUSES` 에 넣는 방식은 금지** — 그러면 mark-received·/receive·receive-and-pay 세 길이
  전부 초안을 받게 되어 2026-07-13 에 닫은 **오너 승인 우회**가 다시 열리고, 판매자 포털에 없는 주문이 received 로 나온다.
  승인이 켜진 매장(오너 연결 시 기본 ON)은 **400 `APPROVAL_REQUIRED` 로 통째 롤백** — 직접 구매도 지출 통제를 우회하지 않는다.
  - **2026-11-30 «이미 결제함» 신고 (Irene «주문을 넣는 사람이 결제를 했다고 표시해서 넣으면 승인할 때 알아야 해» · Fable 설계
    `.claude/fable-design-20261130-po-approval-paid-flag.md`)**: 400 을 받은 화면이 확인 창을 띄우고, `send_for_approval:true` 로
    다시 보내면 `pending_approval` + 발주 행 `direct_claim_method/at/by_user_id/note`(ENUM 아님, PAYMENT_METHODS 검증)에 **신고만** 적는다
    (재고·금고·payment_status 무접촉). 플래그 없으면 예전과 같다(400).
    **돈·재고는 오너 승인 순간에** — approve 트랜잭션에서 `services/poDirectPurchase.completeDirectPurchase`(direct-purchase 와 같은 함수:
    markAllReceived → recordPayment, 신고자=paid_by · 신고 시각=paid_at). 실패하면 승인 전체 롤백·문구 그대로. 통지는 «받았다» 묶음만.
    반려하면 draft + 신고 칸 NULL. 오너 승인 화면 합계 칸 아래 «이미 결제함 · 수단» + 이름·시각, 승인 확인 창 문구, 승인 뒤 공유 단추 숨김,
    발주 상세 배너, 오너 메일 한 줄. 계약 health-check inventory C2~C7(고장주입 3건 반증). 마이그 `migrate-po-direct-claim.js`(deploy).
    한계: 현금으로 사 왔으면 승인 전까지 금고 실물이 장부보다 적다(전과 같음) · 출금 줄은 승인 시점 열린 시프트에 생긴다.
    (2026-12-01) 오너 승인 화면은 모든 발주에 결제·입고 칩 2개를 늘 보인다 — 신고 없는 발주 «Not paid»/«Paid · 수단» + «Not received»/«Received»(`received_at`),
    신고 발주 «Already paid · 수단» + «Goods in hand». 일반 Submit 으로 보낸 발주는 승인 뒤에 입고·결제가 적히므로 승인 때는 «Not paid · Not received» 가 정상.
  커밋 뒤 알림은 「받았다」(`fireBuyerReceivedNotification`)만 — 이미 받은 주문에 「확인해 주세요」는 보내지 않는다.
- 계약 고정: health-check `inventory` 3건(멱등 sweep · 정상 경로 상태·결제·재고 · 승인 매장 400 + 무변경). 고장주입 1회로 반증.
- 「Receive only」·「Record payment」는 **외상**(받고 나중 결제)·**선불**(먼저 결제) 용도이며 이력 행·상세에 그대로 있다.
- 카트 페이지 상단에 **"Pending POs (N) →"** 링크(staging 바로가기, draft 수 표시).

### H-1-b. «이미 결제함» — 물건도 받았음 / 아직 안 받음(선금) (2026-12-26 · D64)
Irene «직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.» 발주 대기 카드의 옛 «받고 결제»(Receive + pay) 단추 → **«이미 결제함»(Already paid)** 하나. 창(`ReceivePayModal` `direct_purchase`)에서 고른다. **2026-12-28 단추 이름·색**(Irene «Mark as Sent 랑 같은 기능 … 이름이 안헷갈리게»): 보내기 단추와 한 쌍 — «Mark as Sent» / «Mark as Sent + Paid» · «Submit» / «Submit + Paid» · 승인 필요 «Submit for approval» / «Submit for approval + Paid»(가입 업체도 같음). 결제 쪽은 녹색.
- **물건도 받았음(직접 사 옴)** = 예전 그대로 `/direct-purchase`(보냄+받음+결제 · 승인 매장이면 받음 신고).
- **아직 안 받음(선금)** = 평소 보내기 주소(`/submit` · 외부 업체 `/mark-sent-external`)에 `payment:{method, paid_at?, reason?}` 를 얹는다 → 한 트랜잭션에서 `submitted` + `paid`, 재고는 받을 때. 공용 손 `services/poPrepaid.js`(돈 규칙은 `recordPayment` 그대로). `payment` 가 없으면 예전과 같다.
- **승인 매장**: 돈을 적지 않고 선금 신고(`direct_claim_*` + `direct_claim_kind='prepaid'`)로 승인 대기 → 오너가 승인하면 결제만 기록(낸 사람=직원 · 낸 날=고른 날)되고 발주가 공급업체로 나간다. 그때 신고 칸은 비운다(남으면 결제를 되돌린 뒤 다시 승인할 때 또 결제가 적힌다). 반려도 5칸을 비운다. `kind` NULL = 받음 신고(예전 뜻).
- **오너**: 선금만(받음은 매장 몫). 승인을 건너뛰어 바로 결제 기록.
- 월결제·직영 거래는 400(`PAY_VIA_SOA` · `INTERNAL_SETTLEMENT`) · 선금은 **전액** 기준(일부 계약금 원장 없음) · 현금은 적는 순간(승인 매장은 승인 순간)의 열린 시프트에서 출금.
- 같이 고침: 창에서 고른 결제일이 `/pay`·`/receive-and-pay`·`/direct-purchase` 에 저장됨 · `/pay` 는 초안·승인 대기 발주면 400 `BAD_STATUS`.
- 계약: health-check A1~A18.

### H-2. 같은 공급업체 = 한 PO (합치기)
- **bulk 제출(mergeDraft)**: `createPurchaseOrderCore` 가 같은 `entity+seller_type+seller_entity_id` 의 draft 가 있으면 새로 안 만들고 거기에 품목 합치고 총액 누적(가장 오래된 draft 기준).
- **staging 자동 통합**: staging 진입(fetchDrafts)마다 `POST /api/purchase-orders/consolidate-drafts` 호출 — 같은 공급업체 draft 들을 oldest 로 합치고 나머지 soft-delete. 항상 공급업체당 1 PO 유지.
  - 지워지는 초안에는 `tracking_info.merged_into`(남은 발주 id)를 남긴다. 옛 번호로 `GET /purchase-orders/:id` 하면 **내 발주일 때만** 404 에 `code: PO_MERGED, merged_into` 를 실어 상세 화면이 남은 발주로 이동한다(2026-12-26).
- ⚠️ **PurchaseOrder 는 paranoid(soft-delete)** — destroy 는 deleted_at 세팅. raw SQL count 는 deleted_at 필터 안 하면 오해 유발(모델 쿼리로 확인).

### H-3. 삭제
- **PO 폐기**: `DELETE /api/purchase-orders/:id` — draft 전용·owner-scoped·라인아이템 함께 삭제. cancel(기록 남김)과 달리 완전 제거. staging 각 PO "Discard".
- **아이템별 삭제**: `DELETE /api/purchase-orders/:id/items/:itemId` — draft·owner·총액 재계산. 마지막 품목 삭제 시 PO 도 삭제. staging 각 품목 행 "×".
- **줄 수량 바꾸기** (2026-12-20 Irene «PO's에서 수량을 올리고 내릴 수도 … 발주금액 맞추려면»): `PATCH /api/purchase-orders/:id/items/:itemId` `{quantity_ordered}` — `routes/purchase-orders-amend.js`(결제 라우트가 든 workflow.js 밖) · draft·owner·행 잠금 · **단가는 저장된 줄 값 그대로**(옵션 포함) · 0 이하 400 `BAD_QUANTITY`(줄 빼기는 ×) · 최소 주문 수량 400 `BELOW_MIN_ORDER`(제출과 같은 `assertLinesMeetMinOrder`) · 제출 뒤 400 `BAD_STATUS`(제출 뒤 수정은 상세 «Edit items» = amend) · 배송비·총액 `computeTotalsWithDelivery` 로 다시 계산 · 이력·판매자 알림·오너 승인 게이트 없음(초안은 아직 아무에게도 안 감 — 제출 때 탄다). staging 각 품목 행 `− [수량] +`(한 번 = 1 · 숫자 칸 Enter/칸 벗어날 때 저장).

### H-4. 품목 이름 / 외부발송 내용
- draft 조회(`?status=draft`)가 품목에 `product_name`(description snapshot || ingredient.name) 동봉 — 이전 "Item #id" 대신 실제 이름.
- 외부공급업체 PO: **WhatsApp/Email 내용에 실제 품목 목록(이름×수량@단가)+총액**. WhatsApp 번호 미등록 시 `wa.me/?text=` (번호 생략)으로 열어 연락처 선택 발송.

### H-5. 수정 파일
- 백엔드: `routes/purchase-orders-crud.js`(bulk mergeDraft, draft 품목 product_name), `routes/purchase-orders-workflow.js`(DELETE PO / DELETE item / consolidate-drafts)
- 프론트: `pages/PurchaseOrders/NewPurchaseOrderPage.tsx`(카트 영속화·Planned Order 개명·Pending POs 링크), `PurchaseOrderStagingPage.tsx`(자동통합·Discard·아이템 × 삭제·품목명·WhatsApp/Email 내용·헤더 80px), `public/sw.js`(3.89)

---

## §G-5. 승인 게이트는 **발주가 나가는 3경로 전부**에 적용된다 (2026-07-13, Fable)

발주가 판매자에게 나가는 길은 하나가 아니다. **세 곳 전부**가 `utils/poOwnerApproval.applySubmitGate` 를 타야 한다:

| 경로 | 라우트 | 화면 |
|---|---|---|
| 일반 제출 | `POST /purchase-orders/:id/submit` | 발주 확정(Staging) Submit |
| **일괄발주** | `POST /purchase-orders/bulk` (`auto_submit:true`) | **재고관리 Bulk Order 체크박스** |
| **외부업체 수동전송** | `POST /purchase-orders/:id/mark-sent-external` | Staging 의 Mark as Sent |

⚠ **게이트를 라우트에 복붙하지 말 것.** 실제로 submit 에만 게이트가 있고 **bulk·외부전송 두 경로는 승인 없이 발주를 내보내고 있었다**(Fable 2026-07-13 적발). 새 발주 경로를 만들면 반드시 `applySubmitGate` 를 태운다.

승인 대기(`pending_approval`) 상태의 취급:
- **수령 불가** — `mark-received` 는 화이트리스트(`submitted`/`confirmed`/`shipped`/`in_transit`/`delivered`/`partial_received`)만 허용. 예전엔 `received`/`cancelled` 만 막아서 **승인 대기 발주를 입고로 끝낼 수** 있었다. 정식 `/receive` 는 원래부터 안전.
- **철회 가능** — 작성자가 `cancel` 할 수 있다(오너 반려를 기다리며 묶이지 않는다).
- **입고예정(on-order)에 포함** — `inventory-core.js` `ACTIVE_PO_STATUSES` 에 포함. 안 그러면 승인 대기 중인 수량을 못 보고 같은 재료를 또 발주하게 된다.
- 승인 대기 시 **판매자 통지·`seller-order-created` 이벤트를 내보내면 안 된다**(오너 승인 후에만).

브랜드 표준 재료로 만든 발주도 동일하게 게이트를 탄다 — 재고 오버레이 로직은 승인 상태와 무관(`docs/BRAND_STOCK_SHARING_DESIGN.md`).

### §G-6. 승인 전 발주는 **판매자에게 존재하지 않는다** (2026-07-13, Fable 적발)

`draft`(구매자 장바구니 — 아직 보내지도 않음)와 `pending_approval`(오너 승인 대기)은 **판매자 포털에 절대 노출되면 안 된다.** 실제로는 상태 필터가 아예 없어 **둘 다 그대로 보이고 있었다.**

봉인 지점 3곳:
1. `routes/seller-orders.js` — 목록: `SELLER_HIDDEN = ['draft','pending_approval']` 를 `Op.notIn` 으로 강제. **`?status=draft` 로 요청해도 뚫리지 않는다**(예전엔 쿼리가 필터를 덮어썼다).
2. 같은 파일 — 상세: 숨김 상태면 **404**(소유권 통과해도).
3. `services/poRealtimeService.js` `emitPoEvent` — 숨김 상태면 **seller 룸 emit 생략**(buyer 룸은 유지). 여기가 단일 지점이라 새 발주 경로가 생겨도 판매자 유출은 여기서 걸린다.

승인 후 발송(외부공급업체): 승인 필요 매장은 Staging 의 WhatsApp/Email 이 **잠기고**(승인 전 발송 유도 금지), 승인된 뒤 **발주 상세 페이지**에서 보낸다. 메시지 빌더는 `utils/poShare.ts` 단일 소스(두 화면 공유).

**2026-12-26 Irene «승인완료한 것에도 나와야 하는데 승인했을 때 한번만 되고 나머지는 안나와»** — 승인·발송 뒤에는 언제든 다시 공유한다. 발주내역 목록 줄의 «공유»(`components/PurchaseOrders/PoShareModal.tsx`)와 발주 상세가 같은 조건 `poShare.canSharePo` 를 쓴다: 가입·외부 업체 모두, 다 받은 뒤에도 보임 · 초안·승인 대기·취소·«이미 사 왔음» 신고 발주는 안 보임. 검사 `e2e/po-share-approved.spec.js`.

### 공유 메시지 형식 (2026-08-31 확정 · 운영 실사용 피드백)

Irene 이 실제로 발주를 보내며 세 번 고친 끝의 형태다. **한 줄 = 한 품목**:

```
*PURCHASE ORDER*
PO-R10-20260831-004
TaiYangFresh

*Items (22)*
- *Korean Leek*  5 kg × 10.00 = 50.00
- *F&N Club Soda Water (Can)*  [1080-046]  1 ctn × 33.50 = 33.50

*TOTAL: MYR 206.47*
```

규칙 4가지 — 각각 Irene 의 실제 지적에서 나왔다:
1. **공급업체 상품명만.** *"공급업체에게 보내는 건데 우리 이름 저장한 것까지 보낼 필요 있어?"*
   내부명 병기(`(ref: …)` / 인쇄본 `Buyer ref`)는 **제거**. 매핑 없는 라인만 내부명 폴백.
2. **품목명만 굵게, 한 줄 유지.** *"이름만 굵게하는 건 어때?"* → 번호·줄바꿈까지 얹었다가
   *"이럴거면 그냥 한줄이 낫겠어"* 로 철회. 📌 **요청한 것만 바꾼다** — 더 얹어 두 번 헛돌았다.
3. **SKU 는 실제 공급업체 코드만** — `utils/poShare.isRealSupplierSku()` 단일 소스.
   `SP-<n>-<n>` 은 우리 자동채번이라 받는 쪽이 모르는 번호다. 실측: LSH 61개 중 57개만 실제코드
   (`1080-046` 등), TaiYangFresh 36 / AIM 11 / Guan Kee 10 / Hokkaido 1 은 **실제코드 0개**.
   같은 규칙을 화면 5곳에 적용(왓츠앱·메일·staging 목록·인쇄본·발주 상세).
4. **단위와 줄별 소계를 싣는다.** 수량만 있으면 받는 쪽이 5개인지 5kg인지 모른다.

WhatsApp 은 `*텍스트*` 를 굵게 렌더한다. 메일(mailto 평문)은 굵게가 없어 `bold()` 를 항등함수로 넘긴다.

#### 카톡·다른 앱으로 보내기 (2026-10-30 Irene «권고대로»)
Irene: «발주할 때 여기 저기에 있는 왓츠앱으로 보내기처럼 카톡으로 보내기도 가능해?»
- 카톡에는 wa.me 같은 «번호 + 글 채운 대화 열기» 링크가 없다 → 받는 사람은 카톡 안에서 고른다.
- 버튼 «KakaoTalk / other apps»(한국어 «카톡·다른 앱»): 왓츠앱 버튼이 있는 7곳 전부 — 발주 확정(Staging) · 발주내역 목록 «공유»(2026-12-26) · 발주 상세 · 오너 승인 · 반품(«Request return» 창의 기존 반품) · 판매자 받은 주문 · 배송 준비 목록.
- 동작 `utils/appShare.ts shareTextViaApps`: **휴대폰·태블릿**(pointer: coarse) = 공유하기 창(navigator.share) · **PC** = 글 복사 + «복사했습니다 — 카톡에서 붙여 넣기» 안내 · 취소는 아무 일 없음.
- 글은 왓츠앱과 **같은 빌더**(`poShareText` · `sellerOrderShareText` · `sellerPackingListText` · `returnShareText`)에 굵게만 항등함수로 — 카톡은 `*` 를 굵게 바꾸지 않는다. 승인 전 잠금도 왓츠앱과 같다.
- 반품 «보냄» 기록 채널 = `share`(`po-returns.js mark-sent-external` 허용 목록). 공유하기 창에서 취소하면 기록 안 남김.
- 카카오 공식 «카카오톡 공유»(개발자 키)·알림톡 자동 발송은 쓰지 않는다(키 발급·한국 사업자 필요, 결과가 같거나 말레이시아 업체에 안 맞음).
- 검사: `utils/poShare.test.ts`(왓츠앱 글 = 카톡 글 + 굵게 · PC/휴대폰 분기) · `e2e/po-share-apps.spec.js`(PC 복사 · 휴대폰 공유하기 · 기록 `share`).

#### 글 맨 위에 주문한 매장 이름 (2026-12-03 · 운영 배포 SW 6.35)
Irene: «발주하면 붙는 왓츠앱 메시지들 모두 … 상단에 레스토랑 이름 붙일 수 없어? 위치가 달라서 공급업체가 바로 바로 알아야 해.»
- 이름 = **«매장명 (지점명)»** — 지점명이 비었거나 이미 이름에 있으면 매장명만. 단일 소스 `dev-backend/utils/poBuyerName.js`(`restaurantDisplayName`) — 보내는 쪽(발주 목록·상세 응답 `buyer_name`)과 받는 쪽(`seller-orders.js resolveBuyerInfo`)이 같이 씀. 브랜드·푸드코트 발주는 그 이름.
- 왓츠앱·카톡 글 4종(발주서 · 받은 주문 · 배송 준비 · 반품 요청) 첫 줄 = 굵은 매장 이름(`poShare.ts buyerHeadLine`). 이름이 없으면 줄을 만들지 않는다.
- 메일(메일 앱 열기): 제목 끝 «— 매장명» + 본문 첫 줄 «From: 매장명». PDF 는 원래 주문자 칸이 있어 안 바꿈.
- 검사: `utils/poShare.test.ts` 26건.

#### 공급업체 글의 날짜 = «3 Nov 2026 (Tue)» (2026-12-05 · 개발서버)
상황판 지시: «Expected delivery: 2026-11-03T00:00:00.000Z 처럼 기계 원문이 그대로 나감 → 공급업체가 읽는 형식, 말레이시아 기준».
- `expected_delivery_date` 는 DB 에서 날짜만(DATE)인데 일부 응답은 «그날 0시 UTC» 로 실려 온다.
- 단일 규칙: 화면 `poShare.ts supplierDateText` · 서버 `dev-backend/utils/supplierDate.js`(같은 글자). «YYYY-MM-DD» · «…T00:00:00.000Z» 는 그 달력 날짜 그대로(하루 밀림 없음), 그 밖의 시각은 `Asia/Kuala_Lumpur`. 못 읽는 값은 원래 글자.
- 쓰는 곳: 발주 글(왓츠앱·카톡·다른 앱) · 발주 메일 · 받은 주문 공유 · 배송 준비 · 발주 인쇄 화면(배송일·주문일) · 서버 발주 PDF. 반품 요청 글은 날짜 칸이 없다.
- 검사: `utils/poShare.test.ts` 36건(날짜 11).


---

## §G-7. 오너 승인 예외 — 공급업체·카테고리·품목 단위로 «승인 없이 보내기» (2026-11-01 · Fable 설계 · 구현 완료 · G-7-8 A안 적용)

> Irene 원문(2026-11-01): «레스토랑오너가 승인하는 거 레스토랑별로, 카테고리별로, 아이템별로, 공급업체별로 할지 말지 선택하게 해줄 수 있어? 예를 들면 패키지는 담당자가 따로인데 바로 바로 주문하면 갖다주면 되는데 내가 승인할 때까지 일이 멈추고 그래서.»
>
> 한 문장: **오너 승인(§G)은 그대로 두고, 오너가 «이건 나한테 묻지 말고 바로 보내» 라고 지정한 공급업체·재료 카테고리·품목을 예외로 뺀다.** 판정은 지금도 하나인 `utils/poOwnerApproval.js` 안에서만 바뀌고, 발주가 나가는 5경로(§G-5)·수정 게이트·정기 발주는 손대지 않고 그대로 혜택을 본다.

### G-7-1. 범위

| 단위 | 지금 | 이번 |
|---|---|---|
| 레스토랑별 | **이미 있음** — `operation_settings.requirePoOwnerApproval`(오너 연결 시 기본 ON) | 그대로(마스터). 아래 예외는 마스터가 ON 일 때만 뜻이 있다 |
| 공급업체별 | 없음 | **예외 규칙** `scope='seller'` — 발주 1건 = 판매자 1곳이므로 발주 통째로 예외 |
| 카테고리별 | 없음 | **예외 규칙** `scope='ingredient_category'` — 재료 카테고리(`ingredient_categories` id) 기준 |
| 품목별 | 없음 | **예외 규칙** `scope='ingredient'` · `scope='product'`(레시피 없는 재고 프로덕트) |

안 들어가는 것(의도적): BG·FG 발주(오너 개념 없음 — §G-2 그대로) · 금액 상한(«N 링깃 이하는 승인 생략») — Irene 가 말하지 않았고 정기 발주 허용폭(§4-2 recurring)과 겹치는 개념이라 별건 · 예외 규칙 추가 시 이미 `pending_approval` 인 발주의 자동 통과(소급 없음 — 오너가 큐에서 승인하면 된다) · 발주를 예외/비예외로 **자동 분할**하는 것(아래 G-7-3 ③ 기각 사유).

### G-7-2. 판정 규칙 (단일 소스 — `utils/poOwnerApproval.js`)

발주 1건에 대해 **승인 필요** ⇔ ① 구매자가 레스토랑 ∧ ② 오너 연결 ∧ ③ 마스터 `requirePoOwnerApproval !== false` ∧ ④ **예외에 해당하지 않음** ∧ ⑤ 제출자가 그 매장 오너가 아님(기존 예외, `applySubmitGate` 그대로).

④ 예외 판정 — 이 순서로, 하나라도 맞으면 예외:
1. **판매자 규칙** — 발주의 `(seller_type, seller_entity_id)` 가 규칙에 있으면 발주 전체 예외. (`system_admin` 은 `seller_entity_id` 가 NULL 이라 규칙에는 `0` 으로 저장.)
2. **줄 규칙** — 발주 **모든 줄**이 각각 «품목 규칙에 있음» 또는 «그 줄 재료의 `ingredient_category_id` 가 카테고리 규칙에 있음» 이면 예외. **한 줄이라도 아니면 발주 전체가 승인 대상**이고, 막은 줄 id 를 판정 결과에 담아 화면이 «이 품목 때문에 승인 필요» 를 보여 준다.
   - 줄 타깃은 `utils/stockTarget.resolveStockTarget`(넷 중 하나) 로 뽑는다. 레스토랑 발주에서 실제로 오는 것은 `ingredient_id`·`product_id` 둘. `product_ingredient_id`·`brand_product_id` 가 오면(올 수 없지만) **예외 아님**으로 본다(fail-closed).
   - `product_id` 줄의 «카테고리» 는 `Product.category`(메뉴 분류 문자열) 라 재료 카테고리와 다른 이름공간이다 → **카테고리 규칙은 재료 줄에만** 적용하고, 프로덕트 줄은 품목 규칙(`scope='product'`)으로만 뺀다. 죽은 축 `Ingredient.category` ENUM(운영 386건 전부 `other`) 은 쓰지 않는다.
   - 줄이 0개면 예외 아님(어차피 제출 불가).
3. 규칙이 하나도 없으면 지금과 100% 같다(회귀 0).

**왜 «모든 줄» 인가(③ 분할 기각):** 승인은 발주 상태(`pending_approval`)라 줄 단위로 쪼갤 수 없다. 섞인 발주를 예외분/승인분 두 발주로 자동 분할하면 발주 번호·배송비(`computeTotalsWithDelivery`)·최소주문·판매자 화면이 전부 두 번 생기고, 같은 판매자 초안은 `mergeDraft`·consolidate 가 다시 합친다 — 되돌리기 어려운 구조 변경이다. 「패키지 담당자가 바로 주문」은 보통 **다른 공급업체**이거나 **한 카테고리 발주**라 «모든 줄» 로 충분하고, 섞였을 때는 승인 쪽(보수적)으로 간다.

**시간 기준:** 예외는 **판정 시점**의 규칙·줄·재료 카테고리로 본다. 판매자 인상 수정(`applyAmendRaiseGate`)·구매자 보낸 뒤 수정(`applyBuyerAmendGate`)도 **수정된 줄**로 다시 판정한다 — 예외 발주에 예외 아닌 줄을 더하면 그때 승인 대기로 간다(기존 «수정도 승인하게» 와 같은 방향). 규칙을 지우면 다음 제출부터 승인 대상(소급 없음).

### G-7-3. 데이터 — 새 표 `po_approval_exemptions` (모델 `PoApprovalExemption`)

| 칸 | 타입 | 뜻 |
|---|---|---|
| id | INT PK | |
| restaurant_id | INT NOT NULL, index | 규칙은 **매장마다** 따로(오너가 여러 매장을 가져도 매장별로 다르게) |
| scope | ENUM('seller','ingredient_category','ingredient','product') NOT NULL | expand-only(`lib/enumExpand`) |
| seller_type | ENUM('none','system_admin','brand','foodcourt','supplier') NOT NULL DEFAULT 'none' | `scope='seller'` 일 때만 실제 값. NULL 대신 'none' 인 이유 = 아래 UNIQUE 가 NULL 을 못 거른다 |
| target_id | INT NOT NULL | seller → seller_entity_id(`system_admin` 은 0) · 그 외 → 카테고리/재료/프로덕트 id |
| note | VARCHAR(255) NULL | 오너 메모(«포장재 담당 Ali») |
| created_by_user_id | INT NOT NULL | 누가 뺐는지 — 승인 권한을 넘기는 기록이라 필수 |
| created_at / updated_at | | |

- **UNIQUE(restaurant_id, scope, seller_type, target_id)** — 같은 규칙 두 줄 금지(멱등 POST = 있으면 그 행 반환).
- 타깃 FK 없음(발주 표들과 같은 «느슨한 참조»). 재료·카테고리·공급업체가 지워지면 규칙은 화면에 «(deleted)» 로 보이고 판정에서는 자연히 안 맞는다(지워진 재료는 새 발주 줄에 올 수 없다). 오너가 지운다.
- 하드 삭제. 감사는 `utils/activityLogger.logActivity`(entity_type `po_approval_exemption`, action create/delete, restaurant_id 명시) 로 오너 «Change History» 에 남긴다.
- 마이그 `scripts/migrate-po-approval-exemptions.js`(CREATE TABLE IF NOT EXISTS · 멱등) + `migrations.registry.json` `deploy`. `models/index.js` 에 `Restaurant.hasMany(PoApprovalExemption)` + export.

**왜 `operation_settings` JSON 이 아니라 표인가:** ① 규칙은 다른 행(공급업체·카테고리·재료)을 가리키므로 이름 붙이기·죽은 참조 표시에 조인이 필요하다 ② 여러 매장 오너 화면이 `restaurant_id IN (...)` 한 번으로 본다(JSON 이면 매장마다 설정 전체를 읽는다) ③ 누가 언제 뺐는지가 행에 남는다 ④ `settingsGuard` 의 «빠진 키는 기존 보존» 깊은 병합은 **목록을 비우는 쓰기**와 상성이 나쁘다(5/31 패턴 방지 장치가 여기선 «지웠는데 살아남는» 함정이 된다). `docs/TRADE_STRUCTURE.md` 「기존 개념에 새 목록 금지」와의 관계: 이 표는 **승인 정책**이라는 새 개념이고 재료·상품·공급업체의 두 번째 목록이 아니다 — 후보 목록은 전부 기존 단일 소스에서 읽고(G-7-5), 이 표는 id 만 가리킨다.

### G-7-4. 서버

**① 판정 (`utils/poOwnerApproval.js`)** — 새 함수 하나, 기존 함수는 안쪽만 바뀐다:
```
evaluateApproval({ restaurant, seller_type, seller_entity_id, lines }, t)
  → { required:boolean, reason:'not_restaurant'|'no_owner'|'master_off'|'exempt_seller'|'exempt_lines'|'required',
      blocking_line_ids:number[] }        // required 일 때 예외에 안 걸린 줄
evaluatePoApproval(po, t)                 // 줄을 **직접** PurchaseOrderItem.findAll 로 읽는다 —
                                          // 5 호출부 중 3곳(mark-sent-external · bulk · seller 대리)은 po.items 를 안 싣는다(실측)
```
- `isApprovalRequiredForPo(po, t)` = `(await evaluatePoApproval(po, t)).required` — 그래서 `applyAmendRaiseGate`·`applyBuyerAmendGate`·`seller-orders.js:1382·1471`·`purchase-orders-amend.js:88` 은 **무접촉**으로 예외를 반영한다.
- `applySubmitGate` — `isApprovalRequiredForRestaurant` 자리에 `evaluatePoApproval`. 예외로 나갈 때 tracking 한 줄: `Submitted (Owner approval skipped — exempt supplier)` / `… — all items exempt`, 이벤트 extra `{ approval_exempt:'seller'|'lines' }`. `approval_required` 는 지금처럼 false. 오너 제출자 예외·`preApproved` 분기 순서는 그대로.
- `isApprovalRequiredForRestaurant` 는 남긴다(마스터 질문 — 설정 화면·정기 발주 틀 공통) — 단 정기 발주 틀 판정은 아래 ③.
- 줄 → 카테고리 해석: `ingredient_id` 들을 한 번에 `Ingredient.findAll(attributes:[id, ingredient_category_id])`. 줄에 타깃이 없고 `ingredient_seller_product_id` 만 있으면(정기 발주 raw 줄) `IngredientSellerProduct` 로 타깃을 푼다.

**② API — `routes/purchase-orders-approval.js`** (buyer 블랭킷 가드보다 앞에 마운트된 그 파일. 경로는 `/purchase-orders/approval-exemptions…` 로 두어 기존 `/purchase-orders/:id/...` 와 안 겹치게 — `:id` 라우트보다 **앞에** 선언):
| 메서드 | 경로 | 가드 | 뜻 |
|---|---|---|---|
| GET | `/purchase-orders/approval-exemptions?restaurant_id=N` | `authenticateToken` + `userCanAccessRestaurant`(RA·재고 직원·오너·SA 읽기) | 규칙 목록 + 표시 이름(`display_name`, 지워졌으면 `deleted:true`) |
| GET | `/purchase-orders/approval-exemptions/candidates?restaurant_id=N&scope=seller\|ingredient_category\|ingredient\|product&q=` | 같은 읽기 가드 | 고를 후보(G-7-5 출처). `ingredient`·`product` 는 `q` 2자 이상·최대 30건 |
| POST | `/purchase-orders/approval-exemptions` `{restaurant_id, scope, seller_type?, target_id, note?}` | `requireOwnerScope` + 그 매장 소유(`req.ownerRestaurantIds` 포함 또는 SA) | 멱등 생성 · 후보 출처에 있는 id 만 받는다(남의 매장 재료 id 400) · activity log |
| DELETE | `/purchase-orders/approval-exemptions/:id` | 같은 쓰기 가드 + 행의 restaurant_id 소유 | 삭제 · activity log |

쓰기 = **오너(ownership)·System Admin 만.** 매장 관리자는 읽기만 — 승인은 오너의 권한이고 예외는 그 권한을 넘기는 행위라 넘기는 사람이 정한다(매장 관리자가 스스로를 예외로 빼면 승인 자체가 무의미). `OWNER_ACTING_ROUTES` 에는 넣지 않는다(오너 자격으로 직접 부르는 라우트라 전환이 필요 없다).

**③ 정기 발주 틀 (`routes/purchase-orders-recurring.js` `approvalStateFor`)** — 매장만 보던 것을 **틀의 판매자+`line_items`** 로 `evaluateApproval` 에 넘긴다(호출 4곳 135·172·251·294 는 인자만 바뀜). 예외 틀은 오너 승인 없이 활성 → 스케줄러가 만든 발주도 `submitDraftInTx → applySubmitGate → evaluatePoApproval` 로 예외 통과. 나중에 규칙을 지우면 다음 회차부터 `pending_approval`(틀 `approved_at` 없음 → preApproved 불성립 — fail-closed, 손댈 것 없음).

**④ Staging 안내 — 서버가 발주마다 판정을 준다.** 지금 `PurchaseOrderStagingPage.tsx:289~305` 는 «오너 있음 ∧ 마스터 ON» 을 **화면이 추측**해 Send/WhatsApp/Email 을 통째로 잠근다 — 예외가 생기면 이 추측이 틀린다(예외 발주의 보내기 버튼이 잠긴다). 초안 목록(`GET /purchase-orders?status=draft` 가 쓰는 라우트)의 각 행에 `approval_preview: { required, reason, blocking_line_ids }` 를 **같은 `evaluatePoApproval`** 로 붙인다(초안 행에만 — 건수 적음). 화면은 이 값으로 발주별로 잠근다. 오너 제출자 예외는 `preview` 에도 반영(actor 넘김).

### G-7-5. 후보 목록의 출처 (새 목록 만들지 않는다 — 기존 라우트 본문을 함수로 빼서 둘이 같이 부른다)

| scope | 출처(단일 소스) | 할 일 |
|---|---|---|
| seller | `routes/buyer-sellers.js GET /buyer-sellers` 본문(계약 중 공급업체 + 내 브랜드/푸드코트 + POS 카탈로그) **+ 외부(미가입) 공급업체** — 외부 업체가 이 목록에 어떻게 섞여 있는지 구현자가 실측(`AllSuppliersView` 가 쓰는 라우트)해 **발주 작성 화면이 판매자로 고를 수 있는 집합과 같게** 맞춘다 | 본문을 `utils/buyerSellers.listBuyerSellers(buyer)` 로 추출, 라우트·후보 둘 다 호출 |
| ingredient_category | `routes/ingredient-categories.js:296 GET /restaurants/:id/ingredient-categories` 의 `own_categories + brand_categories`(두 벌 그대로 — 이름이 겹쳐도 **합치지 않고** «(brand)» 꼬리표로 구분, 매칭은 id) | 쿼리 부분 함수 추출 |
| ingredient | 그 매장 재료(`Ingredient.restaurant_id = rid`) + 매장이 보는 브랜드 재료(`routes/ingredients.js:608 brand-ingredients` 와 같은 범위) — 이름 `LIKE %q%` | 범위 함수 추출 또는 재사용 |
| product | 레시피 없는 재고 프로덕트(발주 줄 `product_id` 가 될 수 있는 것 = `createPurchaseOrderCore` 의 `product_id` 분기가 받는 조건과 같게) — 이름 `LIKE %q%` | 조건을 그 분기와 같은 함수로 |

⚠ 재료 카테고리 두 벌 문제(`docs/TRADE_STRUCTURE.md ⑧` · 메모리 reference_ingredient_category_two_sets): 뒷날 브랜드 벌을 매장 벌로 합치면 브랜드 카테고리 id 를 가리키던 규칙은 «(deleted)» 가 되어 **예외가 조용히 풀린다(=승인 대상으로 돌아간다 — fail-closed 방향)**. 그 합치기 작업의 체크리스트에 «`po_approval_exemptions.scope='ingredient_category'` 재매핑» 한 줄을 넣는다.

### G-7-6. 화면 (RA 디자인 기준 · 공용 컴포넌트 · `purchaseOrders` 네임스페이스 4언어 · glossary «Approval exemption / 승인 예외 / 审批豁免 / Pengecualian kelulusan»)

**① 오너 — `OwnerPoApprovalsPage` 에 탭 «Approval rules»(승인 규칙) 추가** (종류가 다르니 탭. 기존 승인 대기·승인 완료·정기 발주 탭 옆):
- 매장 고르기(소유 매장 1개면 숨김) → 위에 그 매장의 마스터 상태 한 줄(«Require my approval: On/Off» — 읽기 전용, 아래 G-7-8 질문 결과에 따라 토글) → 규칙 `DataTable`: Type(Supplier/Category/Item) · Name(지워졌으면 «(deleted)» 회색) · Note · Added(by·when, 매장 타임존) · 행 액션 `IconButton` 삭제(`ConfirmModal`).
- «Add rule» `Button` → 공용 `Modal`: 종류 세그먼트(Supplier / Category / Item) → `SelectComponents` 의 Select(공급업체·카테고리는 전체 목록, 품목은 검색 입력 → 후보) → Note → 저장. 빈 상태 = `DataTableEmpty` 텍스트 «No exemptions — every purchase order of this restaurant needs your approval.»
- **승인 대기 행의 승인 모달(`approveTarget` ConfirmModal)에 체크 1개**: «Don't ask again for purchase orders to *<seller_name>*» — 켜고 승인하면 `POST approval-exemptions(scope=seller)` 뒤 `approve`. 포장재 공급업체 같은 가장 흔한 경우를 큐 안에서 한 번에 끝내기 위함. (카테고리·품목은 탭에서 — v1 범위 제한.)

**② 매장 관리자 — `SettingsPage` 운영 탭, 기존 «Require Owner approval» 토글 바로 아래** 읽기 전용 목록: «Exempt from Owner approval (set by the Owner): Supplier A · Category Packaging · Item Cup lid 12oz». 비어 있으면 한 줄 «No exemptions». 편집 버튼 없음 + 설명 «Managed by the Owner in PO Approvals → Approval rules».

**③ Staging(`PurchaseOrderStagingPage`)** — 발주 카드마다 `approval_preview` 로: 예외면 «Owner approval not required (exempt supplier / all items exempt)» 회색 배지 + 보내기 버튼 열림, 승인 대상이면 지금 배지 + 막은 줄 이름을 «Needs approval because of: 갈색 천끈, …» 로. 전역 추측(`needsOwnerApproval` state·`/api/restaurants/:rid` 호출) 삭제.

**④ 발주 상세(`PurchaseOrderDetailPage`)** — tracking 이벤트 문구가 이미 보이므로 추가 없음.

### G-7-7. 검증 (구현자가 돌리고 숫자로 · 고장주입 의무 · Fable 게이트 대상 — 돈·주문 무결성 + 권한 경계)

health-check `pos`(또는 기존 오너 승인 계약이 있는 카테고리) 에 계약 1건(여러 단계)·fixture 는 기존 `dpCtx(true)`(데모 매장 38 + 임시 오너) 재사용, 표지 `ZZ-HC-POX-`, 시작·끝 정리 멱등:
1. 규칙 0개 → 기존과 동일(RA 제출 `pending_approval`).
2. **판매자 규칙**: 외부 공급업체 X 규칙 → X 발주 RA 제출 = `submitted` · `approval_required=false` · tracking `approval_exempt='seller'` · 판매자 통지 경로 진입(기존 비승인 경로와 같은 분기) / 같은 매장 다른 공급업체 Y = `pending_approval`.
3. **카테고리 규칙**: 줄 전부 그 카테고리 재료 → `submitted` / 한 줄만 다른 카테고리 → `pending_approval` + `approval_preview.blocking_line_ids` 가 그 줄 하나.
4. **품목 규칙**: `ingredient` 1건 + `product` 1건 섞인 발주, 둘 다 규칙 → 통과; 품목 규칙 하나 지우면 승인 대상.
5. **5경로 공유**: ②번 조건으로 `bulk auto_submit`·`mark-sent-external` 도 `submitted`(게이트 호출부 무접촉 증명).
6. **수정 게이트**: 예외 발주를 구매자가 고쳐 예외 아닌 줄 추가 → `pending_approval`(`edited_by_buyer`) / 예외 줄만 수량 변경 → 상태 그대로. 판매자 인상 수정도 같은 두 갈래.
7. **정기 발주**: 예외 판매자 틀 → `approval_required=false` 로 활성 · 스케줄러 1회차 `submitted` / 규칙 삭제 뒤 다음 회차 `pending_approval`.
8. **마스터 OFF** → 규칙 유무 무관 전부 `submitted`(규칙이 마스터를 켜지 못함). **오너 제출자** → 규칙 무관 `submitted`(기존).
9. **권한**: 익명 401 · RA POST/DELETE 403 · 남의 매장 오너 POST 403 · 남의 매장 재료 id POST 400 · RA GET 200 · 같은 규칙 POST 2회 = 같은 id(멱등) · `/pos/owner/po-approvals` 탭·Settings 읽기 목록 실브라우저 mount(console.error 0).
10. **Staging preview = 게이트 결과**: 초안 행 `approval_preview.required` 와 실제 제출 결과가 10건 전부 일치.

**고장주입(반증 없는 통과는 통과가 아님):** `evaluateApproval` 의 «모든 줄» 을 «한 줄이라도» 로 바꾸면 ③이 실패 · 판매자 규칙 매칭에서 `seller_entity_id` 비교를 빼면 ②의 Y 케이스가 실패 · POST 가드에서 소유 검사를 빼면 ⑨ 남의 매장 403 이 실패. 세 개 다 1회씩 실제로 깨서 확인 후 원복.

기계 게이트: `verify-all`(변경 후 `check-sensitive-diff.js` 가 권한 경계 ⑤로 분류될 것 — Fable 게이트 PASS 전 완료 선언 금지) · `check-print-guard`(인쇄 무접촉 0건) · `check-design-guard` · `npm run i18n:verify` · 프론트 빌드 1회 + `--full` sweep 1회(빌드 순서 규칙).

### G-7-8. Irene 에게 물을 것 (각 선택지에 Fable 권고)

**Q. 마스터 토글 «Require Owner approval» 을 지금처럼 매장 관리자도 끌 수 있게 둘까요, 오너만 바꾸게 옮길까요?**
- A안 **오너만**(권고): 예외 규칙을 오너만 쓰게 하면서 마스터는 매장 관리자가 끌 수 있으면 반쪽 문이다(관리자가 마스터를 끄면 예외가 필요 없다). 오너 «Approval rules» 탭의 매장 줄에 마스터 토글을 두고(저장은 새 쓰기 라우트 `PUT /purchase-orders/approval-master {restaurant_id, on}` → `operation_settings.requirePoOwnerApproval`), Settings 쪽 토글은 **오너가 연결된 매장에서는 읽기 전용**(연결 안 된 매장은 어차피 무효). 서버: `store.js PUT /settings` 에서 오너·SA 가 아니면 `requirePoOwnerApproval` 키를 기존 값으로 되돌린다. 바뀌는 건 «누가 끄는가» 뿐, 현재 값은 그대로라 운영 매장 동작 변화 0.
- B안 **지금대로**(관리자도 끔): 코드 변경 최소. 대신 예외 규칙의 «오너만» 이 형식에 그친다.
- Fable 권고 = **A안**, 이번 작업에 포함(작은 변경이고 같은 게이트에서 한 번에 검증).

**→ 2026-11-01 Irene 답: «권고대로 진행해 줘» = A안 적용.** 구현: `PUT /purchase-orders/approval-master`(오너·SA · 이 키만 고침 · activity log) · 오너 «Approval rules» 탭에 «Turn off/on approval» 버튼 · 서버 잠금은 `utils/poOwnerApproval.isPoMasterLocked/applyPoMasterKeep` 하나를 **설정을 쓰는 두 라우트**(`store.js PUT /settings` · `restaurants-crud.js PUT /:id`)가 같이 부른다(오너 연결 매장 ∧ SA 아님 ∧ 그 매장 오너 아님 → 기존 값 유지) · Settings 스위치는 오너 연결 매장에서 오너 아니면 잠김(+안내 한 줄) · GET 규칙 응답에 `has_owner`.

그 외는 묻지 않고 정했다: 섞인 발주는 승인 쪽(G-7-2) · 저장은 표(G-7-3) · 쓰기는 오너·SA 만(G-7-4 ②) · 소급 없음 · 승인 모달 체크는 판매자만(v1).

### G-7-9. 운영 반영
- 마이그 1개(표 생성 · 멱등 · `deploy`) · ENUM 신규(기존 ENUM 변경 없음) · SW bump 는 프론트 변경 마지막에 1회 · 롤백 = 표를 안 읽으면 규칙 0개와 같아 코드만 되돌리면 된다(데이터 호환).
- 운영 반영: 다음 배포 때. 배포 전 Fable 게이트(diff 범위 = 이 절 · 위 검증 숫자 · 고장주입 3건).

## §G-8. 오너 승인하면서 바로 결제 (2026-12-19 · Fable 설계 `.claude/fable-design-20261219-po-approve-and-pay.md`)

> Irene «승인하고 발주하면서 결제할 때가 있어. 외부공급업체의 경우도, 내부도 바로 결제를 해야 하는 경우들이 있잖아.»

- **승인 창 «지금 결제도 기록»**(기본 꺼짐) → `POST /purchase-orders/:id/approve` 본문 `payment:{method, paid_at?, reason?}`. 같은 트랜잭션에서 기존 `recordPayment` 한 번(금고·낼 금액·결제일 규칙 그대로). 결과 = `submitted` + `paid`(받음은 평소대로 나중에). 결제가 거절되면 승인도 롤백. `payment` 없으면 예전과 100% 같음. 통지는 일반 승인 묶음 그대로.
- **막는 경우**(400): 신고 발주 `PAYMENT_NOT_ALLOWED`(승인이 이미 결제를 닫음) · 월결제 `PAY_VIA_SOA` · 직영 `INTERNAL_SETTLEMENT`. 승인 때는 거래 청구서가 없어 `recordPayment` 의 월결제 검사가 돌지 않으므로 `services/purchaseOrderService.settlementModeForPo(po)`(기존 `resolvePaymentTerms`·`resolvePayer`·`payViaSoa.monthlySoaTermsFor` 조합 · 발행자 값은 `tradeIssuerOf` 를 청구서 발행과 같이 씀)로 미리 판정한다.
- **목록** `GET /pending-approval` 행에 `settlement_mode`(per_order·monthly_soa·internal·null) · `payable_amount`(`payableFrom`). 화면은 per_order 일 때만 칸을, 월결제·직영이면 이유 한 줄을 보인다.
- **되돌리기** `POST /revoke-approval` 본문 `reverse_payment:true` — 본인이 적은 결제만(아니면 400 PAID) `reversePayment` → 그 뒤 기존 `canRevokeApproval`(거절하면 되돌리기까지 롤백 · 판매자 확인 뒤 400 SELLER_CONFIRMED). 화면은 이번에 승인+결제한 줄에만 «승인·결제 되돌리기».
- 계약 health-check `--grep="승인결제 ·"` 8건(P1~P14) · 고장주입 7건 반증.
- 남은 일(범위 밖): `/pay` 도 청구서 생기기 전 월결제 차단이 안 돎 · `/pay` 가 `paid_at` 을 안 받음 · 발주 상세에서 다매장 오너 결제 되돌리기.

---

## §G-9. 브랜드 발주 승인 (2026-12-30 · Fable 설계 `.claude/fable-design-20261230-brand-po-approval.md`)

> Irene «레스토랑 오너처럼 브랜드제너럴에서도 매니저가 발주하면 브랜드제너럴 총괄이 승인하게 … 역할 페이지를 아예 나눌 필요는 없을 것 같은데»

- **판정(한 곳)**: `utils/poOwnerApproval.evaluateEntityApproval` — 브랜드 발주는 승인자 있음 ∧ 매니저 있음 ∧ `brands.operation_settings.requirePoApproval !== false`(기본 켬) 이면 승인 대기. 푸드코트는 해당 없음. 새 칸·새 표 없음.
- **승인자** = 그 브랜드의 활성 Brand General 전원(주인 ∪ 배정 ∪ 브랜드 제너럴 모자). 승인자가 직접 보내면 승인 생략(`isApproverFor`).
- **걸리는 길** = 매장과 같다: submit · mark-sent-external · bulk 제출 · direct-purchase(400 APPROVAL_REQUIRED → «이미 결제함» 신고) · 정기 발주 틀 · 보낸 뒤 수정. 이력 문구만 «Brand General».
- **스위치**: `GET /purchase-orders/approval-master/brands` · `PUT /purchase-orders/approval-master/brand {brand_id,on}` — 그 브랜드 제너럴·SA 만. `PUT /brands/company-info` 는 이 칸을 버린다(매니저도 부르는 길이라).
- **화면**: `/pos/purchase-orders/approvals` = 오너 승인 화면(`OwnerPoApprovalsPage`)과 같은 부품. 발주 내역·정기 발주 위 탭 띠(`OwnerPoTabs`)로 들어간다. 정기 발주 틀 승인은 오너와 같이 정기 발주 화면에서. 사이드바는 안 건드림(인쇄 보호 파일).
- **알림·할 일**: `po_approval_pending` 받는 사람 = 승인자 전원(`poNotifications.approverAddressees`) · 할 일 `po_approvals` · badge `poApprovals`.
- **없는 것**: 예외 규칙(공급업체·품목) · 금액 한도 · 매니저별 면제.
- **알려진 제한(승인과 무관 · 전부터)**: 브랜드 재고아이템 줄은 보낸 뒤 수정이 안 된다(`UNSUPPORTED_STOCK_TARGET`) — 고치려면 취소하고 다시 발주. 이 제한이 풀리면 health-check «브랜드 발주 승인 ②» 의 «매니저 수정 → 승인 대기» 를 함수 호출이 아니라 API 케이스로 바꾼다.
- **보낸 발주의 품목은 `POST /:id/amend` 로만** (매장·브랜드 공통 · Fable 게이트 F1): `PUT /purchase-orders/:id` 는 초안이 아니면 품목을 400 `ITEMS_LOCKED_AFTER_SEND` 로 거절한다 — 승인된 발주를 승인 없이 바꾸던 길.

## §G-10. 승인자의 반려 — 두 갈래 · 반려 목록 (2027-01-01 · Fable 설계 `.claude/fable-design-20270101-po-reject-merge.md` §A)

> Irene «리젝해도 어떤게 리젝된 건지 알 수도 없고 삭제도 못해»

- **«반려됨» = `status='draft'` ∧ `rejected_at` 있음.** 새 상태·새 표 없음. 매장이 다시 보내면 풀리고, 지우면 사라진다.
- **반려 창 두 갈래**: «돌려보내기»(기본 — 초안으로, 매장이 고쳐 다시 보냄) / «반려하고 삭제»(`POST /:id/reject {reason, discard:true}` — 사유가 작성자에게 가고 발주는 지워짐).
- **반려 탭** `?view=rejected` ← `GET /purchase-orders/rejected`. 삭제는 `POST /:id/discard-rejected` — 반려된 것만(보통 초안은 400 `NOT_REJECTED`).
- **지우기 판정 한 곳** `utils/poDiscard.js`: 결제·입고·재고·나눈 주문 흔적이 있으면 409 `PO_HAS_HISTORY`. 매장의 초안 삭제(`DELETE /:id`)도 같은 함수. 지운 품목은 `tracking_info.discarded.lines` 에 남는다.
- **매장 화면**: 발주 대기 카드 맨 위 빨간 띠(사유·날짜), 발주 내역은 «Draft» 대신 «Rejected» + 사유. 필터·통계 건수는 초안으로 센다.
- 초안 합치기(`consolidate-drafts`)는 반려 표시를 남는 초안에 이어 준다.

## §G-11. 승인 대기 합치기 (2027-01-01 · 같은 설계 §B)

> Irene «체크해서 두 주문을 합치거나 할 수 없을까? 같은 업체로 발주하는데 나눠져서 와서 곤란해서»

- `POST /purchase-orders/merge-pending {ids, expected:{id:updated_at}}` — 승인자만 · 2~10건. **합치기와 승인은 따로**: 합친 총액을 본 뒤 승인한다.
- **합칠 수 있는 것 한 곳** `utils/poPendingMerge.js`: 같은 구매자·판매자·통화·계약·수령 방식의 승인 대기 중 **판매자가 아직 모르는 것**만. 보낸 뒤 수정으로 돌아온 것·결제 신고·결제/입고 흔적·정기 발주·나눈 주문은 못 합친다(409 `NOT_MERGEABLE`, 전부 취소). 화면은 목록이 실어 준 `merge_block`·`merge_key` 만 본다.
- 가장 먼저 만든 번호가 남는다. 물건·옵션·단위·가격이 모두 같은 줄만 수량을 합치고, 하나라도 다르면 따로 둔다(가리키는 물건이 없는 손글씨 줄은 안 합침). 배송비는 `computeTotalsWithDelivery` 로 다시 계산.
- 없어진 번호는 `tracking_info.merged_into` + 소프트 삭제 → 옛 링크는 404 `PO_MERGED` 로 새 번호를 안내. 남는 발주 이력 `merged` 에 원래 번호·품목.
- 검사: health-check «반려 ①~⑤» «합치기 ①②» · `e2e/po-reject-merge.spec.js`.

## 장바구니 수량 병합 (2026-08-28 배포 v3.80)

**같은 품목을 다시 담으면 줄이 늘지 않고 수량이 합쳐진다.**

이전 동작: 어제 담은 draft 에 오늘 같은 품목을 담으면 **줄이 하나 더 생겼다.**
실제 사고 — PO-R10-20260827-001 에서 같은 3품목(갈색 천끈·Glass Noddle·컵덮개)이
`08-27 08:50:06` 과 `08-27 09:48:03` 에 두 번 담겨 **각각 2줄**이 됐고 그대로 제출됐다
(Irene: "내가 주문을 이렇게 지금 다 안넣었는데 왜 글라스누들이 들어있어?").

**구현** — `routes/purchase-orders-crud.js` `createPurchaseOrderCore()` 의 `mergeDraft` 분기:
- 병합 키 = `(ingredient_id, product_ingredient_id, ingredient_seller_product_id)`
- 기존 라인이 있으면 `quantity_ordered` 합산 + `line_total` 재계산, 없으면 새 줄
- 총액은 **누적 가산이 아니라 라인에서 재계산**(`computeTotals(freshItems)`) — 중복 가산 방지
- ⚠ **draft 한정**: 이 분기는 `PurchaseOrder.findOne({ ..., status: 'draft' })` 안에서만 도달한다.
  제출된 PO 에는 병합이 개입하지 않고 **새 draft 가 따로 생긴다.**

**검증**: demo 매장(38) 실호출 10/10 PASS. 고장주입(`const hit = prevByKey.get(...)` → `null`) 시 4건 FAIL 로 반증 성립.

---

## 발주 알림 메일 품목표 (2026-08-28 배포 v3.80)

**메일 본문에 주문 내역이 다 나온다** — Irene: "이메일에 내역이 다 나와야지. 굳이 들어가야만 보이면 불편하지."
그전에는 발주번호·구매자·총액·상태만 있어서 받는 쪽이 화면에 들어가야 뭘 주문했는지 알 수 있었다.

- `utils/poEmailItems.js` (신규) — 알림 경로 전용 로더. **절대 throw 하지 않는다**(실패 시 빈 배열).
  ~~표시명 = `ingredient.name` → `productIngredient.name` → `description`~~ **(2026-08-31 뒤집힘)**

  🔴 **2026-08-31 변경 — 공급업체에 나가는 문서는 공급업체 상품명을 쓴다.**
  Irene: *"공급업체에 보내는 건 우리 표시이름은 없어도 되지 않아? … 인보이스는 모두 공급업체에
  보내는 건 모두 공급업체 상품표시"*
  메일은 **공급업체가 받는 문서**라 그쪽 판매품목명이 주인공이다. 우리 내부 재고명은 싣지 않는다.
  표시명 = **`seller_product_name`** → (매핑 없을 때만) `ingredient.name` → `productIngredient.name` → `description`.
  해석은 단일 소스 `utils/sellerProductIdentity` 경유 — 화면·인쇄본·인보이스와 같은 답을 내야 한다.
  (위 괄호의 "판매자 상품명은 못 쓴다"는 **틀린 서술이었다** — 이름 컬럼이 링크 테이블에 없을 뿐,
  `ingredient_seller_product_id` → `seller_type` 으로 다리를 나눠 `supplier_products`/`brand_products`
  에서 read-time 조인하면 나온다. 이름은 실제로 다르다: 우리 `Beef Rib` ↔ 공급업체 `Australian Beef Rib`.)
  같은 라인의 **단위**(`purchase_order_items.unit`)도 함께 실린다.
- `utils/notificationTemplates.js` `poItemsTable(items, currency, poTotal)` —
  `sellerOrderReceivedEmail` · `poApprovalPendingEmail` 에 **`items` optional** 인자.
  **안 넘기면 기존과 동일 출력**(계약 불변, 실측 확인).
  20줄 상한 + `+ N more item(s)`. 표 하단 합계는 **PO 총액 우선**(헤더 `infoRow('Total')` 과 어긋나면 안 됨). HTML 이스케이프 적용.
- 호출부 3곳: `routes/purchase-orders-crud.js` · `services/poNotifications.js` ×2.
  `routes/seller-orders.js:327` 은 **구매자용 "Order Confirmed" 메일을 자체 html 로 조립**하는 곳이라 대상 아님(후속 후보).
- 라벨은 영어 하드코딩 — 기존 템플릿(`wrapTemplate(..., 'en')`, 'PO Number'/'Buyer'/'Status')과 같은 관례.

---

## 백로그 — 서버가 최소주문(min_order_quantity)을 강제하지 않음 (2026-08-30 관측) → **2026-10-05 차단 구현(미배포)**

> **2026-10-05 Fable 설계 §4-A · Irene 컨펌 ②③⑥** — 아래 «안내만» 판정을 대체한다.
> - 뜻 = **하한**(그 위로는 자유, 배수 아님). 기준 = **판매자 상품의 현재 값**(연결 사본 아님).
> - **값 1 은 «정하지 않음»** 으로 보고 검사하지 않는다 — 운영 measure 상품 114개 중 110개가 기본값 1 이고
>   매장이 0.5 kg 같은 소수 주문을 정상으로 넣는다(미제출 18줄 · 이력 66줄). 1 을 하한으로 읽으면 전부 막힌다.
> - 서버 규칙 한 곳 `utils/poMinOrder.js` — 구매자 경로만: 생성(POST·bulk 공유 core) · 수정(PUT) · 제출(submit) → `400 BELOW_MIN_ORDER` + `data.violations`.
>   판매자 대리주문·품목수정은 비차단(core `enforceMinOrder:false`).
> - 화면 `utils/unitConversion.minQtyOf` 같은 규칙 — 장바구니 수량칸 하한 · 칸 아래 «최소 22 pack» · 제출 전 확인 · 대기 화면 제출 실패 시 «줄을 지우고 다시 담기» 안내.
> - 운영 실측(2026-10-05): MOQ>1 판매 상품 supplier 6 · brand 1 / 미제출 발주 중 실제 하한(≠1) 미달 줄 **0**.
> - 미포함: Mark as Sent(`workflow.js` 외부전송)·직접구매 제출 경로는 이번 3곳 밖(생성 때 이미 검사됨).


**실측**: 최소주문 0.5 로 등록된 판매상품을 **0.3 으로 발주하니 `201` 통과**했다.
화면(`NewPurchaseOrderPage`)은 "Min 0.5" 로 안내하지만 **서버 차단은 없다.** 기존 동작이며 단위주문 작업이 만든 것이 아니다.

**왜 이번(2단계) 범위가 아닌가 (Fable 판정)**:
- 재고 무결성과 무관하다 — 0.3 발주도 환산·입고·재고 반영은 정확히 돈다. **상거래 제약이지 정합성 구멍이 아니다.**
- 강제 방식이 **사업 결정 선행 사안**이다: 경고냐 차단이냐 / 담기에서 막느냐 제출에서 막느냐 / 판매자별 예외를 두느냐.
- 회귀 위험: `min_order_quantity > 1` 인 기존 행이 supplier_products 15 · ingredient_seller_products 11 (총 26건).
  서버 강제를 넣으면 **기존 pack 발주가 어디서 걸리는지 미측정**이다.

**착수 시 선행 조건**: ①경고 vs 차단 결정 ②적용 시점(담기·제출) 결정 ③기존 26건 영향 실측.
**현재 Fable 권고**: 안내만 유지. 실사용에서 문제가 생기면 그때 차단 도입.

---

## 백로그 — 판매자 라인 단위 품절/문제 처리 (2026-08-28 실측, 미착수)

**현재 실측**: 구매자는 `PurchaseOrderDetailPage` 에서 **주문 전체 취소**(사유 입력)만 가능하고 라인 단위 삭제 UI 가 없다.
판매자(`routes/seller-orders.js`)는 `confirm`·`ship`·`reject`(전체)·`deliver`·`tracking` 뿐 —
**라인 하나를 빼며 사유를 보내는 경로가 없다.**
백엔드 `PUT /purchase-orders/:id` 는 `draft`·`submitted` 편집을 허용하나(items 전체 교체) 화면 진입점이 없다.

**요구 (Irene 2026-08-28)**: "관리자가 다시 주문취소를 한개씩 못 빼나? 품절이나 문제 있을 때" ·
"판매자가 삭제하고 이유 보내야 하는 거 아니야?"
→ 같은 대화에서 **"지금 방식 문제 없어"** 로 닫혀 **백로그**로 둔다.

**착수 시 설계 방침 (예약)**
- ⛔ `purchase_order_items.discrepancy_*`(`short`·`damaged`·`wrong_item`·`pending`) **재사용 금지** —
  그건 **구매자가 입고 시 차이를 보고**하는 필드다. 판매자의 발송 전 처리와 의미가 다르다.
- 라인 상태 신설(예: `removed_by_seller` + 사유) + 구매자 알림 + **총액은 표준 재계산 경로로만**.
- 구매자 쪽 라인 단위 빼기 UI 도 같은 묶음으로.

> **2026-10-15 — 구매자(매장) 쪽 품목 수정 완성** (Fable 설계 `.claude/fable-design-20261015-buyer-po-edit.md` · Irene «미스 발주 … 아이템별 삭제·추가를 발주내역에서 · 오너 승인 매장은 수정도 승인»)
> - 경로: `GET /purchase-orders/:id/amendable-products` · `POST /purchase-orders/:id/amend` (`routes/purchase-orders-amend.js`) — 판매자 amend 와 같은 판정(`utils/poAmend`)·금액식·`amended` 이벤트(+`by_buyer`).
> - 언제: `pending_approval`·`submitted`(판매자 확인 전). 외부 공급업체는 confirm 이 없어 수령 전까지 사실상 언제나. 막는 조건 6개 = `poAmend.buyerAmendBlock`(상세 GET `can_amend` 와 같은 함수).
> - 오너 승인 매장은 수정 = 다시 승인 대기(`poOwnerApproval.applyBuyerAmendGate`, 오너 본인 수정은 생략). 화면 = 발주 상세 «Edit items» · 오너 승인 화면 «Edited» 배지.
> - `PUT /purchase-orders/:id` 는 품목 수정 경로로 쓰지 않는다(화면 진입점 없음 유지 · 화면 단가를 믿는 기존 부채 — 다음 정리 후보).
>
> **2026-11-04 — 오너가 승인·직접 보낸 발주는 매장이 못 고친다** (Irene «이미 오너가 발주를 했는데 레스토랑관리자가 주문을 수정했어 … 오너가 했으면 아이템 추가 안되어야지» · 사례 운영 PO-R10-20261101-003 Guan Kee Poultry 1kg→2kg · RM 90.70→109.20 · 설계 §10 Q1 의 (가)를 이 범위만큼 좁힘)
> - 막는 조건 7번째 `OWNER_APPROVED` = `poAmend.buyerAmendBlock(…, { actorIsOwner })` — 상태가 `pending_approval` 이 아니고 **마지막 `submitted` 이력이 오너 손**(오너 승인 · 정기 발주 사전승인 · 오너 직접 보냄 — 새 이력 `owner_signed:true`, 옛 이력은 그 세 문구)이면 매장(RA·직원) 수정 400. 외부·가입 공급업체 똑같다.
> - 오너 본인·System Admin 은 계속 고친다(`poOwnerApproval.isOwnerActorForPo` — 수정 게이트와 같은 오너 판정). 매장이 고쳐야 하면 오너가 «승인 취소»(→ 승인 대기)한 뒤 고친다.
> - 오너 승인 매장이 아니거나 예외 규칙으로 승인 없이 나간 발주는 예전 그대로(판매자 확인 전까지 매장 수정 가능).
> - **승인 때 바뀐 판 막기**: `POST /purchase-orders/:id/approve` 가 화면이 본 `expected_updated_at` 을 받아 지금과 다르면 409 `PO_CHANGED`(오너가 화면을 연 뒤 매장이 고친 발주를 못 본 채 승인하지 않게). 오너 승인 화면이 보내고, 409 면 안내 뒤 목록을 다시 불러온다. 안 보내면 예전처럼 승인.
> - 계약: health-check `매장 발주 품목 수정 … (B1~B12)` B11·B12(고장주입 2/2 — 막기를 빼면 B12·B11 각각 실패 확인).

---

# 📌 단위 주문(UoM) · 다중 공급업체 오더 방향 — 설계 (2026-08-30, Fable 점검)

> ## ⛔ Irene 컨펌 대기 3건 — 컨펌 전 구현 착수 금지
> 1. **팩 규격이 여러 개인 품목은 옵션이 아니라 판매상품을 따로 등록** (25kg 포대 / 5kg 백 각각). *Fable 권고: 이 방식으로.* → **✅ 확정 2026-10-15** (Irene «권고대로 진행해 줘» — 질문 «20팩은 카톤 상품인가 수량할인인가» 에 (가) 카톤 상품). 같은 날 옵션 가격이 발주 줄에 실리게 완성(`purchase_order_items.options` · `utils/poLineOptions.js`).
> 2. **`order_mode='measure'`(kg/g 직접 주문) 신설.** *Fable 권고: 도입.*
> 3. **다중 공급업체는 현 구조 유지 + 3곳 보완.** *Fable 권고: 유지+보완.*
> 4. **"RA 먼저" 3단계 진행** (2026-08-30 Irene 질문 "일단 레스토랑관리자에서 하고 나서 볼까?" → Fable 찬성). *Fable 권고: 아래 §4 순서로.*

## 배경 — Irene 질문 (2026-08-30 원문)

> 공급업체 상품이나 우리 재료 아이템에서 이름을 1kg라고 단위로 지정 안하고 주문을 kg이나 g으로 주문할 수 있을까?
> 수량으로 주문하는게 어려운 품목들이 있는데 이걸 어떻게 해야 할까? 옵션으로 가격을 넣어야 하지 않을까?
> 그리고 주문을 갯수로 할지 단위로 할지도 왔다갔다 하기도 해. 공급업체별로나 우리 운영별로 다르기도 하고
> 같은 재고인데 업체가 여러 개 연결된 경우 어떻게 주문되는 거야? 해당 공급업체별로 같은 아이템이 다 나오는 거야?

## 0. 결론 — 구조는 이미 준비돼 있다. 문제는 UX 미사용 + 정수 제약 + 모드 부재

| 이미 있는 것 | 위치 |
|---|---|
| 발주 수량 소수 저장 | `PurchaseOrderItem.quantity_ordered/received` **DECIMAL(10,2)** |
| 연결별 환산비 | `IngredientSellerProduct.unit_conversion` DECIMAL(10,4) — 입고·반품·미착 계산에 **실제 사용 중** |
| 판매자 단위·규격 | `SupplierProduct.unit` STRING(50) + `base_quantity` DECIMAL(10,2) |
| 프론트 소수 입력 | `utils/unitConversion.ts:62` `qtyStepForUnit()` — 연속 단위에 step 0.01 |

## 1. 실측 (dev, 2026-08-30 · ⚠ 운영 미확인 — classifier 로 운영 DB 조회 차단)

| 항목 | 값 |
|---|---|
| 활성 판매자 링크 | 58건 (conv=1: 53 / ≠1: 5) |
| **단위 불일치인데 conv=1** | **4건** — Black Pepper(g↔kg) · Egg(kg↔tray) · Test Oil(kg↔L) · Soy Sauce(g↔L)<br>⚠ 8/30 재측정에서 보고된 "6건" 은 **계측 오류**였다 — `seller_type` 미필터 조인이 brand 링크 id 를 `supplier_products` 와 **ID 충돌**로 오결합했다(51·52 는 실제로는 piece↔pcs 동의어). **실측은 4건 불변.** |
| `supplier_products.base_quantity <> 1` | **0건 / 38행** — 규격 필드 사용 이력 **0** |
| PO 라인 소수 수량 | **0건 / 127행** |
| `min_order_quantity > 1` | supplier_products 15 · ingredient_seller_products 11 |
| 공급업체 옵션 실사용 | 그룹 5 · 옵션 15 · 상품연결 6 |
| 다중 판매자 재료 | 1개=36종 / 2개=2종 / 3개=1종 / **5개=1종** |
| 이름에 규격 박은 흔적 | 2건 (`Premium Coffee Beans 1kg`, `Tiger Beer 338ml`) |

→ **기존 데이터 마이그 부담 없음.** 규격·소수 주문 모두 신설이라 깨끗하게 시작 가능.

## 2. 절단면 (Fable 확정, 7항목)

### ① 규격 표시 통일 — 이름 오염 종료
규격은 `SupplierProduct.unit + base_quantity` 가 담는다. 표시는 **"품목명 — {base_quantity}{unit}/{판매단위}"**.
이름에 "1kg" 을 박는 것은 카탈로그·카트가 `base_quantity` 를 표시하지 않아 생긴 **우회**였다.

### ② `order_mode` 2종 (판매상품 단위)
| 모드 | 수량 의미 | 가격 | 용도 |
|---|---|---|---|
| `pack` (기본, 현행) | 팩 갯수 | 팩당 | 현재 전부 |
| `measure` (신설) | **kg/g/L/ml 직접 입력(소수)** | 단위당 | 고기·생선·채소 등 갯수가 무의미한 품목 |

재고 환산은 기존 공식 그대로 `수량 × unit_conversion`. 입고는 `quantity_received` 가 이미 DECIMAL 이라 **실중량 입고가 그대로 된다**(업계 catch-weight 방식).
**모드는 판매상품에 붙는다** → 같은 재고아이템이라도 업체 A 는 팩, 업체 B 는 kg 주문이 자연히 공존한다("업체별로 다르다" 요구가 모델에서 그대로 수용됨).

#### ②-a 구현 결과 (2026-08-30 완료) — 어디까지 손댔고 어디를 남겼나

**응답에 규격·주문방식을 싣는 지점 (실측으로 필요를 확인한 곳만):**
- `routes/restaurants-ingredients.js` seller 직렬화 — **발주 화면이 실제로 쓰는 경로**
- `routes/ingredients.js` seller 직렬화 2곳
- `routes/supplier-directory.js` `/supplier-catalog` — 옵션 모달의 소수 수량 판정에 필요

**⛔ 미확장 1곳 (확인 불가 명시):** `routes/ingredients.js` 3번째 직렬화(라인 621 부근, `prod?.name` 사용).
발주 화면을 경유하지 않아 **필요를 실측으로 확인하지 못했다.** 혹시 몰라 확장하는 것은 최소범위 위반이므로 두었다.
→ **규격 표시가 비는 화면이 발견되면 이 지점부터 본다.**

**PO 라인 스냅샷 (2026-08-30 실측):** `purchase_order_items` 는 주문 시점의
`unit` · `unit_price` · `unit_conversion` · `quantity_ordered` · `description` 을 **스냅샷한다.**
`order_mode` · `base_quantity` 는 **스냅샷하지 않는다(컬럼 없음).**
→ 판매자가 나중에 주문방식·규격을 바꿔도 **과거 라인의 금액·수량·환산은 흔들리지 않는다.**
`specTextOf()`/`perUnitPriceOf()` 는 현재 판매자 값을 읽지만 **발주 화면(담기 전)에서만** 쓰이고
확정된 PO 라인 표시에는 쓰이지 않는다.

**판정 (2026-08-30 Fable): `order_mode`·`base_quantity` 스냅샷 컬럼을 추가하지 않는다.**
확정 라인을 그리는 세 표면(상세·인쇄·메일)이 판매자 현재값을 읽지 않으므로 **무결성 무영향**이고,
담기 전 화면이 현재값을 읽는 것은 "지금 팔리는 조건"을 보여주는 **맞는** 동작이다.
지금 아무 표면도 요구하지 않는 구조 확장이라 기각.
→ **확정된 발주 라인에 규격을 그리는 화면을 새로 만들 때만 재검토한다.**

> **📌 2026-09-11 재검토 조건 충족 → 스냅샷 추가 (Fable 판정 · Irene 「권고대로 해」)**
> Irene: 「포장양은 표시 안되고 포장 단위만 나오면 어떻게 해? … 1kg 단위면 1 kg X 1pack 이렇게 되는 거 아니야?」
> 확정 발주 줄 8개 표면(Staging·상세·인쇄·PDF·WhatsApp/메일·공급업체 알림메일·공급업체 수신함·인보이스 대조)이
> 규격을 그려야 하게 됐다 → `purchase_order_items.base_quantity`·`base_unit` 스냅샷 신설, 판매 상품 3표에 `package_unit`.
> `base_quantity`(용량)는 스냅샷하고 `order_mode` 는 여전히 스냅샷하지 않는다(줄 단위에 이미 반영됨).
> 단일 기준 = `docs/TRADE_STRUCTURE.md` §2-2 «판매 상품·발주 줄도 다섯 칸을 따른다».

**수량 표시 포매터 단일화 (2026-08-30):** 카트·staging·상세·인쇄 전부 `utils/unitConversion.ts` 의
`formatQuantity` 하나를 쓴다(`1.5` / `3` / `0.01` — 정수는 소수점 없음, 소수는 잔여 0 제거).
그전엔 카트만 로컬 포매터라 같은 수가 `1.5` / `1.50` 로 갈렸다. ⛔ 로컬 포매터를 새로 만들지 말 것.
⛔ 이 함수에서 **반올림 금지** — 1.5 를 2 로 만들면 입고·청구가 틀려 보인다.

### ③ 옵션으로 규격/가격 넣기 — **비권고 (채택 금지)**
옵션(`price_adjustment`)은 **`unit_conversion` 을 못 문다.** "1kg 옵션 / 5kg 옵션"으로 규격을 흉내내면 같은 카트행의 환산비 하나로 다른 규격이 입고돼 **재고 수치가 깨진다.**
→ **팩 규격이 여러 개면 판매상품을 여러 개 등록**한다(각자 가격·`base_quantity`·링크 환산비). 발주 라인이 상품이 아니라 **연결(`ingredient_seller_product_id`)** 을 무는 현 구조와 정확히 맞물린다.
옵션은 원래 용도(등급·브랜드·손질 방식 등 품질 변형)로만 유지.

### ④ 다중 공급업체 — 현 구조가 정석. 유지한다
현재 동작(실측):
- **재료 1개 = 화면 1행.** 판매자는 그 행 안의 배열(`MyIngredientRow.sellers`). **업체별로 같은 아이템이 여러 줄 나오지 않는다.**
- 카드 표시: 판매자 1개면 이름, 2개 이상이면 **"N vendors"** (`NewPurchaseOrderPage.tsx:1855`)
- 담을 때 기본 판매자: ①공급업체 필터 → ②`is_preferred` → ③`sellers[0]` (1321~1323행)
- 카트에서 드롭다운 변경 (2165행), 제출 시 **판매자별 PO 자동 분리** (`/purchase-orders/bulk`)
- 백엔드 자동 제안: `is_preferred DESC, unit_price ASC` 로 재료당 1판매자 (`purchase-orders-crud.js:415-427`)

**보완 3곳:**
1. `NewPurchaseOrderPage.tsx:1854` — 최소주문을 여러 판매자 **`Math.max`** 로 잡는다. **버그.** → **선택된 판매자의 `min_order_quantity` 기준**으로.
2. `min_order_quantity` **INTEGER → DECIMAL(10,2)** (`SupplierProduct`·`IngredientSellerProduct` 2곳). measure 모드의 "최소 0.5kg" 을 담으려면 필수.
3. 판매자 선택 시 **공통 단위 환산가(`unit_price ÷ base_quantity`, per-kg)** 를 나란히 표시 → 규격이 다른 업체 간 가격 비교가 가능해진다. 판매자 전환 시 기존 `conversionModal` 로 수량·환산 재확인.

### ⑤ 🔴 conv=1 생성 버그 + 불일치 감지 (지뢰)
`routes/restaurants-ingredients.js:381` 주석 원문: *"생성 흐름의 매핑은 원래 unit_conversion 을 **1 로 고정**했다(body 값 무시). 보존."*
→ 단위가 다른 링크가 conv=1 로 박히면 **1kg 입고가 재고 1g 으로 기록된다.** dev 에서 4건 실증.
- 조치 ①: 생성 흐름이 `unit_conversion` 을 **받게** 수정
- 조치 ②: 단위 불일치인데 conv=1 인 링크를 **감지·표시만** 하는 멱등 점검
- ⛔ **자동 백필 금지** — `tray→kg` 같은 건 기계가 추측할 수 없다. 사람이 값을 넣어야 한다.
- **2026-09-11 외부 공급업체 등록 창(`RegisterExternalSupplierModal`, RA 재고·BG 공용)** — 이 창이 연결을 `unit_conversion: 1` **고정**으로 보내던 마지막 자리였다. 같은 날 배포로 창에 «포장당 용량 10 kg · BOX» 를 적을 수 있게 되자 10 kg 박스 3개 입고 → 재고 +3(맞는 값 +30) · 원가 kg당 48(맞는 값 4.8) 위험이 커졌다(Fable 판정).
  - 조치: 창에 **«재고 환산» 칸** — «1 {포장단위} = [값] {재고 단위}». 기본값 `utils/unitConversion.ts` `defaultLinkConversion(용량, 내용물 단위, 재고 단위)`: 같은 단위 → 용량 · 변환 가능(kg→g) → 환산 · 불가(bottle→ml, tray→kg) → **빈 칸(필수 입력)**. 사람이 고치면 그 값 우선. 0 이하·빈 값은 저장 차단.
  - 기존 연결 소급 **안 함**(위 ⛔ 그대로).

### ⑥ `min_order_quantity` DECIMAL 확폭 (④-2 와 동일 작업)

#### ⑥-a 쓰기·읽기 경로 전수 (2026-08-30 발굴 · 백엔드 완료)

**컬럼만 DECIMAL 로 넓히면 소용없다** — `min_order_quantity` 를 만지는 지점이 **15곳**이었고 전부 `parseInt` 로 잘랐다.
그중 3곳은 절삭에 더해 `Number.isInteger` 검증으로 **0.5 를 400 으로 거부**하고 있었다(= 판매자가 입력 자체를 못 함).

**공용 헬퍼로 일원화한다. 삼항식 복붙 금지** — 다음 사람이 16번째 쓰기 경로를 또 잘라 넣는다.
- 백엔드: `dev-backend/utils/quantity.js` 의 `parseMinOrderQty(v, fallback = 1)`
- 프론트: `dev-frontend/src/utils/unitConversion.ts` (단위 유틸의 집 — 새 파일 만들지 말 것)
- 경계: `0.5→0.5 · 0.01→0.01 · 0→fallback · 음수/NaN/''/null→fallback`

| # | 위치 | 성격 | 상태 |
|---|---|---|---|
| 1 | `utils/catalogLink.js` mappingAttrs | 4벌 공통 쓰기 | ✅ 헬퍼 |
| 2 | `routes/ingredient-seller-products.js` POST | 쓰기 | ✅ 헬퍼 |
| 3 | `routes/ingredient-seller-products.js` PUT | 쓰기 | ✅ 헬퍼 |
| 4 | `routes/product-ingredients.js` | 쓰기 | ✅ 헬퍼 |
| 5·6·7 | `routes/supplier-directory.js` ×3 | 직렬화(읽기) | ✅ 헬퍼 — DB 0.5 를 1 로 보여주는 것도 데이터 거짓말 |
| 8 | `routes/supplier-directory.js` 쓰기 검증 | 쓰기 + 정수거부 | ✅ 헬퍼 + `> 0` 검증 |
| 9 | `routes/supplier-products.js` POST | 쓰기 + 정수거부 | ✅ 헬퍼 + `> 0` 검증 |
| 10 | `routes/supplier-products.js` PUT | 쓰기 + 정수거부 | ✅ 헬퍼 + `> 0` 검증 |
| 11 | `pages/Supplier/SupplierProductsTab.tsx` | 판매자 등록폼 | 2단계(2-1) |
| 12 | `pages/SupplierDirectory/SupplierProfilePage.tsx` | 폼 | 2단계(2-7) |
| 13 | `pages/FoodcourtGeneral/FoodcourtProductsTab.tsx` | 폼 (FG) | 2단계(2-7) — **절삭 제거만**, measure 개념 미도입 |
| 14 | `pages/BrandProductManagement/BrandProductsTab.tsx` | 폼 (BG) | 2단계(2-7) — **절삭 제거만** |
| 15 | `pages/RecipeManagement/IngredientsTab.tsx` | 외부 공급업체 등록 | 2단계(2-7) |

**층 절단과의 관계(Fable 확정):** 층은 *기능 노출(measure UI)* 을 가르는 것이지 *공용 컬럼의 쓰기 정합성* 을 가르지 않는다.
BG/FG 폼의 절삭 제거는 "measure 기능을 여는 것"이 아니라 "입력값을 자르지 않고 저장하는 것" — 3단계 침범이 아니다.

**참고:** `base_quantity` 에는 `parseInt` 절삭이 **한 곳도 없다**(전부 parseFloat) — 규격 쪽은 원래 소수 안전.

**옛 코드 소거 증명:** 백엔드에서 `parseInt` × `min_order` 조합 전수 grep **0건**.

### ⑦ `dev-frontend/src/pages/PurchaseOrders/SupplierOptionModal.tsx:268` 정수 강제 해제
> ⚠ 경로 정정(2026-08-30 실측): 이 파일은 `components/Suppliers/` 가 **아니라** `pages/PurchaseOrders/` 아래에 있다.
```js
onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
```
→ measure 모드에서 소수가 잘린다. **이 설계에 묶어서** 처리(단독 수정 금지 — 최소범위·묶음 원칙).

## 3. 착수 조건
- **Irene 컨펌 3건 회신** (문서 머리 참조). 회신 전 구현 착수 금지.
- 컨펌 후 DB 변경(`order_mode` 신설·`min_order_quantity` 확폭)은 **`expandEnum`/멱등 마이그 + `migrations.registry.json` 등록** 필수 (2026-08-30 ENUM 소거 사고 교훈).

## 4. 진행 순서 — 역할이 아니라 **층**으로 가른다 (2026-08-30 Fable 확정)

Irene 원문: **"설계가 완벽하게 할 수 있어? 일단 레스토랑관리자에서 하고 나서 볼까?"**

**왜 순수 역할 절단은 기각인가** — `SupplierProduct.order_mode`·`base_quantity`·`min_order_quantity` 는 **판매자(공급업체)가 등록하는 데이터**다.
공급업체 상품 하나를 RA·BG·FG 가 함께 산다. 역할별로 다른 값을 두려면 판매자 데이터를 이중화해야 하고,
그러면 **재고 환산(`수량 × unit_conversion`)이 깨진다.** 그래서 절단면은 역할이 아니라 층이다.

| 단계 | 범위 | 내용 | 화면 변화 |
|---|---|---|---|
| **1** | 전 역할 공용 기반 | `min_order_quantity` INTEGER→DECIMAL(2곳) · `order_mode` 신설(**기본 `'pack'` = 현행**) · conv=1 생성 버그 수정(§2-⑤) · 단위 불일치 감지 점검 | **없음** (기본값이 현재 동작) |
| **2** | 구매 UI = **RA 한정** + 판매자 등록 폼 | measure 수량 입력 · per-kg 비교 표시 · 규격 표시 통일 → `buyerEntity.type === 'restaurants'` 게이트. 공급업체 상품 등록에 규격·주문방식 입력 추가(공급업체가 설정해야 RA 가 쓴다) | RA 만 |
| **3** | BG/FG 확장 | RA 실사용으로 익은 뒤 **게이트 제거만** | BG·FG |

**게이트 방식**: 새 구조 도입 없이 기존 분기 패턴을 그대로 쓴다 — `NewPurchaseOrderPage.tsx` 의 1091행(`!== 'brands'`) · 1104행(`=== 'restaurants'`) · 1142행(`=== 'brands'`) · 1428행(`isBG`) 와 동일 형태.

**FG 발주 실사용 여부 미측정**은 이 순서 덕에 지금 알 필요가 없다(3단계에서 판단).

### 3단계 진행 상황 (2026-08-30, 물결 C 부분 완료 — 중단)

| 물결 | 내용 | 상태 |
|---|---|---|
| **C-1** | `brand_products.order_mode` ENUM('pack','measure') 신설 + `min_order_quantity` 확폭 (`scripts/migrate-brand-unit-order.js`, registry `deploy`) | ✅ dev 적용 · 운영 미적용 |
| **C-2** | 브랜드 링크 **직렬화** — 브랜드 상품의 `unit`/`base_quantity`/`order_mode` 를 판매자 항목에 실어 보내기 | ✅ 완료 |
| **D** | BG 상품 폼 라디오 + API `order_mode` 수용 | ✅ 완료 |

**C-2 가 왜 필요했는가**: 브랜드 판매자 항목이 무조건 `seller_unit=null · base_quantity=1 ·
order_mode='pack'` 으로 나갔다 — 세 곳이 브랜드 상품의 규격을 **읽고도 버렸다**.
`routes/restaurants-ingredients.js` 146행 · `routes/ingredients.js` 138행(BG 자기 재료) ·
624행(브랜드 공유 재료). 셋 다 공급업체와 같은 모양으로 맞췄다.
반증: 파일별로 되돌리면 해당 경로만 옛 증상으로 실패하고 공급업체 경로는 무영향 —
그 과정에서 `/restaurants/:id/ingredients` 의 **실제 핸들러가 `restaurants-ingredients.js`** 임도 확정했다.

**D 에서 나온 실결함**: `routes/brand-products.js` 가 `order_mode` 를 **아예 받지 않았다.**
폼에서 '무게로 주문'을 골라도 조용히 `'pack'` 으로 저장됐다. POST/PUT 구조분해 + `ORDER_MODES`
검증 + 모델 필드로 수정.

> **📌 3단계 전제 정정 (2026-08-30 실측)**
> 위 표의 3단계는 "**게이트 제거만**"이라고 적었으나 **제거할 게이트가 없었다.**
> 구매 UI 의 measure 수량 입력·규격 표시·per-unit 비교는 처음부터 **`seller.order_mode` 만 보고**
> 동작하며 `buyerEntity.type` 분기가 걸려 있지 않다(`NewPurchaseOrderPage.tsx` 실측).
> 즉 3단계의 실체는 **판매자 데이터(브랜드 2컬럼) + 직렬화**였고, 화면은 데이터가 오는 순간 열렸다.
> 1091·1104·1142·1428행의 `buyerEntity` 분기는 **장바구니 구성·구매자 축**에 관한 것이지
> 단위주문 게이트가 아니다.

**왕복 검증 (Fable 게이트 조건)**: BG measure 상품(kg) → 매장 재고(g) 연결 환산 1000 →
매장이 **2.5kg** 발주(금액 RM75, 소수 무손실) → 입고 → **재고 +2500g = 2.5 × 1000**. 6/6 통과·잔재 0.

🔴 **C-1 이 함께 없앤 지뢰**: `routes/ingredients.js` 두 곳이 이미 `attributes: [... 'order_mode']`
로 `BrandProduct` 를 조회하고 있었다. 컬럼이 없어서 **브랜드 재료에 브랜드 판매자를 연결하는
순간 그 화면이 500** 이었다(실측 `Unknown column 'order_mode' in 'field list'`).
dev·운영 모두 그런 연결이 0건이라 안 터졌을 뿐이다 — **운영은 배포 전까지 그대로 남아 있다.**

## 5. 설계 완성도에 대한 Fable 답변 (Irene 질문 "완벽하게 할 수 있어?")

"완벽"을 약속하지 않는다. 대신 근거를 든다:
- **규격 필드 사용 이력 0 · 소수 주문 이력 0** → 옮길 기존 데이터가 없다(마이그 부담 사실상 없는 신설)
- 스키마의 80%(소수 수량 DECIMAL · 링크 환산비 · 판매상품 단위)가 **이미 존재**한다
- 모든 변경이 **기본값 = 현재 동작**인 추가형이다
- 가장 위험한 지점(입고 시 재고 환산)은 **이미 검증된 공식**(`수량 × unit_conversion`, 반품 대칭 포함)을 그대로 탄다

약속하는 것은 **"단계마다 반증(고장주입) 포함 검증을 통과해야만 다음으로 가는 진행"** 이다.

---

# 📌 다음 섹션 — 발주·재고 정합 개편 (2026-09-01 총정리 · 미착수)

> **설계·판단·결정은 Fable 이 한다** (Irene 지시 2026-09-01: *"설계 및 판단은 fable이 할게"*).
> 이 문서는 Opus 가 모은 **사실과 운영 실측**이다. §5 의 결정 항목은 **비워 둔 채** Fable 판정을 기다린다.

## 1. 어떻게 시작됐나

Irene 질문: *"위드민이 이거 주문했는데 GIT consulting 에서는 언제 재고가 빠져? 리시브 누르면?
아님 GIT에서 배송했다고 하면? 그럼 위드민이 자동으로 받은게 돼?"*

실측 답 → **안 빠진다.** 그 지점에서 재고·발주 구조 문제가 드러났고, Irene 이 요구사항을 추가했다.

대상 발주: **`PO-R10-20260827-001`** (with MIN Cafe rid 10 → GIT Consulting brand 1, `submitted`, RM195.70, 포장재 6품목)

## 2. Irene 확정 모델 (원문)

| # | 확정 내용 | 원문 |
|---|---|---|
| M1 | **"브랜드 재고"라는 개념은 없다. 재고는 각자 관리.** | *"브랜드 재고라는 건 없어!!! 재고는 각자 관리야."* |
| M2 | **BG 재고 = 프로덕트 + 프로덕트 레시피의 재료.** 브랜드 메뉴·레시피·재료는 **어떤 상관도 없다**(매장에 내려보내는 것) | *"브랜드 재료는 브랜드제너럴의 재고와 상관없어. … 상관있는 건 프로덕트와 프로덕트 레시피의 재료야."* / *"브랜드관련 레시피 메뉴 등등은 브랜드제너럴 재고와 어떤 상관도 없다고"* |
| M3 | **재고관리 루트는 2개. RA·BG 동일** | *"레시피가 있는 경우와 없는 경우 2가지 재고관리 루트가 있잖아. 이건 레스토랑 관리자랑 브랜드제너럴이랑 같은데?"* |
| M4 | 레시피 **있음** → 레시피 재료 = **재고아이템 여러 개**에서 차감 | *"프로덕트 레시피 재료나 메뉴 레시피 재료 = 재고아이템들(여러 개)"* |
| M5 | 레시피 **없음** → 프로덕트/메뉴 **자체가 재고아이템**이고 **수량이 거기 그대로 있어야 한다** | *"프로덕트나 메뉴 = 재고아이템 … 이런 경우에는 재고수량이 프로덕트나 메뉴에 수량이 그대로 있어야지"* |
| M6 | **재고추적은 항상 되는 것** — 켜고 끄는 스위치를 사용자에게 노출할 이유가 없다 | *"재고추적은 항상되는 거 아니야? 뭘 킨다는 거야?"* |
| M7 | **재고아이템 등록 입구 3개**(아래 §4-A) | *"재고 아이템은 이런 루트에서 등록되어야 해 …"* |
| M8 | 배송/수령은 **양방향 확인**이어야 한다 | *"GIT에서 배송했다고 누르면 … 받은거 승인시켜야지. 반대로 레스토랑관리자가 받았다고 누르면 … 배송완료로 할거냐고 안내해야지."* |
| M9 | staging 에서 **결제완료+배송완료 한 번에** | *"레스토랑관리자는 결제완료&배송완료 둘다 한번에 되게 처리할 수 있어야지"* |
| M10 | **현금 사용을 표시하고 현금관리와 연결** | *"현금쓴거면 현금쓴거라고 알리게 구성해서 현금관리랑 연결해야지"* |

## 3. 운영 실측 (2026-09-01)

### 3-1. 발주 상태 흐름과 재고가 움직이는 지점

```
submitted ──판매자 confirm──> confirmed ──판매자 ship──> shipped ──구매자 receive──> received
                                              │                          │
                                    판매자 재고 차감              구매자 재고 증가
```

| 동작 | 재고 | 근거 |
|---|---|---|
| 판매자 **ship** — 공급업체 | `SupplierProduct.current_stock` 차감 ✓ | `seller-orders.js` ship, `seller_type='supplier'` 분기 |
| 판매자 **ship** — 브랜드, 레시피 **있음** | 레시피(BOM)로 `ProductIngredient` 차감 ✓ | 같은 파일 `seller_type='brand'` 분기 |
| 판매자 **ship** — 브랜드, 레시피 **없음** | `brand_products.current_stock` 차감, **`track_stock` 꺼져 있으면 건너뜀** | 같은 분기 |
| 구매자 **receive / mark-received** | 구매자 재고 증가 (`product_ingredient_id` 또는 `ingredient_id`) | `purchase-orders-workflow.js` |
| 구매자 **mark-shipped** | **재고 변화 없음** (상태만) | 같은 파일 |

- **`RECEIVABLE_STATUSES = ['submitted','confirmed','shipped','in_transit','delivered','partial_received']`**
  → **판매자가 배송을 누르기 전에도 구매자가 먼저 수령할 수 있다.**
- 판매자 ship 은 상태만 바꾼다. **구매자가 자동으로 "받은 것"이 되지 않는다.**

### 3-2. GIT 포장재 6품목 — 차감 0건

| 품목 | 프로덕트 | 레시피 | track_stock | 프로덕트 수량 |
|---|---|---|---|---|
| MTP 플랫 뚜껑 | #186 | 없음 | **0** | 0 |
| MTP 360 투명컵 | #185 | 없음 | **0** | 0 |
| TK 1000 사각통 | #192 | 없음 | **0** | 0 |
| 3.25OZ 소스통 | #199 | 없음 | **0** | 0 |
| PE 비닐봉투 | #223 | 없음 | **0** | 0 |
| SC-800 원형 대 | #241 | 없음 | **0** | 0 |

**실제 수량은 별도로 만든 재고아이템에 있다** — `product_ingredients`(owner 23):
투명컵 **#307 18 pack** · 뚜껑 **#308 18 pack** (`track_stock=1`).
GIT 이 UGS 에서 **재고아이템으로 사서** 거기에 쌓였고, **파는 프로덕트는 별개 객체**라 수량이 0이다.
⇒ **같은 포장재가 물건 두 개로 갈라져 있다.**

- 프로덕트명 ↔ 재고아이템명 일치: **6개 중 2개뿐**(나머지는 프로덕트가 공급업체식 이름) → **자동 이름매칭 불가**
- `product_ingredients` 에 프로덕트를 가리키는 컬럼 **없음**
- **프로덕트·메뉴를 저장해도 재고아이템이 생성되지 않는다** — `ProductIngredient.create` 는 재고 라우트에만,
  `routes/menu.js` 에는 `Ingredient.create` 자체가 없다 ⇒ **프로덕트 ↔ 재고아이템 1:1 이 성립한 적이 없다**

> 참고: `inventoryDeductionService.js:194` 의 *"⛔ 확장 금지(레거시). `products.current_stock` 는
> 재고아이템과 별도 저장소라 이원화된다"* 는 **같은 물건을 별도 재고아이템으로도 만들면 이원화된다**는
> 경고다. M5 에 따르면 **저장 위치(프로덕트 자체 수량) 자체는 맞다.**

### 3-3. 같은 재고아이템에 공급처 여러 개

| | 공급처 1개 | **2개 이상** |
|---|---|---|
| BG 재고아이템 | 272건 | **13건 (4.6%)** |
| 매장 재고 | 329건 | **55건 (14.3%)** |

- 공급처 2개 이상인 55건 중 **43건(78%)은 가격이 서로 다르다**
- 실제 사례(전부 with MIN): 새우 IQF 31/40 **공급처 5개 `13.90~33.00`** · 꼬막살 4개 `0.00~10.00` ·
  양파 3개 `3.20~9.00` · 오징어링 3개 `0.30~13.00`
- **`is_preferred` 가 이미 쓰이고 있다** — 활성 링크 `is_preferred=1` **611건** / `0` 141건.
  다중 공급처 항목들은 **전부 선호 1개씩** 지정돼 있다
- ⚠ 가격 `0.00` 인 링크가 여럿 섞여 있다

### 3-4. 배송·수령 안내

| 방향 | 알림 | 화면 안내 |
|---|---|---|
| 판매자 → 구매자 (confirm/reject/ship/deliver) | **있음** (`seller_order_received`, `seller-orders.js` 4곳) | **없음** — 목록 상태만 바뀐다 |
| 구매자 → 판매자 (receive) | **없음** — `purchase-orders-workflow.js` 에 알림 코드 **0곳** | 없음 |

### 3-5. 결제 / 현금관리

- `purchase_orders` 에 **결제 관련 컬럼 0개** (`payment_status`/`payment_method`/`paid_at` 전부 없음)
- `cash_movements` = `shift_id, restaurant_id, type(in|out), amount, reason, source, created_by…`
  - `source` **ENUM = `manual` | `settlement`** — 발주를 가리킬 값이 없다
  - 발주를 참조할 `reference_id` **없음**
  - 실사용: `manual/in` 6건 · `manual/out` 4건
- staging 페이지 액션: **`Mark as Sent` 하나뿐**

### 3-6. 부수 관찰

- 판매상품을 매장 공유 목록으로 미러하는 `syncProductToIngredients()` 가 있고 `ingredients.brand_product_id` 로 잇는다.
  brand 1 은 63/63 연결돼 있으나, PO 6품목 중 **4개는 미러 행이 아예 없다**
  (`sync_to_ingredients=1` 인데 미러 0 — 2026-08-28 UGS 일괄 등록 스크립트가 sync 를 호출하지 않았다).
  ⚠ 단 이 미러는 **BG 재고가 아니다**(M2). 매장 노출 문제로만 다룬다.
- SKU·재고 코드 채번이 **건수 기반**이라 삭제 후 재등록 시 번호가 재발급된다 → [[reference_count_based_code_numbering]]

### 3-7. P0 실측 결과 (2026-09-01 21시 · 운영 읽기 전용 · Opus 실행)

측정 스크립트는 운영에 아무것도 쓰지 않았고 `process.exit(0)` 로 끝났다(좀비 방지).
⚠ **`products` 테이블에는 `deleted_at` 컬럼이 없다** — §6-A-1 의 `deleted_at NULL` 조건은 적용 불가라 뺐다.

**6-A-1. 레시피 없는 비세트 프로덕트 (운영)**

| 범위 | 건수 | `track_stock=1` | `current_stock>0` |
|---|---|---|---|
| RA `products` 11개 매장 합계 | **721** | **0** | **0** |
| BG `brand_products` 오너 2명 합계 | **89** | **0** | **0** |

매장별 상위: with MIN Cafe(rid10) 227 · The Fire(16/24/25) 각 117 · K-DINE IPC(rid8) 87 · Seoul Garden BBQ(rid13) 32.
BG: help@gitconsulting.group(user23) **85** · demo-brand(user24) 4.
⇒ **레시피 없는 프로덕트 810개 전부가 재고추적 꺼짐·수량 0.** 프로덕트 쪽에 수량이 산 적이 없다는 뜻이고,
Q1 의 "수량은 재고아이템에" 는 기존 데이터를 옮길 일이 사실상 없다.

**6-A-2. 이름+단위 일치 후보 / 충돌**

| 범위 | 후보 0개 | 정확히 1개 | 2개 이상 |
|---|---|---|---|
| RA 프로덕트 ↔ `ingredients` | 720 | **1** | 0 |
| BG 프로덕트 ↔ `product_ingredients` | 85 | **4** | 0 |

**양쪽 다 수량>0 인 충돌: 0건.** ⇒ 자동 이관에서 이중계상이 날 행이 운영에 없다.
자동으로 이을 수 있는 것은 5건뿐이고, 나머지는 짝이 아예 없다(= 재고아이템으로 등록된 적 없는 프로덕트).

**6-A-3. GIT 짝 후보표 — GIT 은 매장이 아니라 브랜드다**

`restaurants` 에 GIT 이름은 없다. GIT 계정은 `users` 11(irene@gitconsulting.group)·**23(help@gitconsulting.group)**,
브랜드는 `brands` 1 `with MIN` · 2 `K-DINE with MIN`(둘 다 owner_id=23). 실물은 owner 23 쪽에만 있다
(브랜드 프로덕트 145건 중 레시피 없음 85 / 재고아이템 288건).

**자동으로 이을 수 있는 4건 (이름·단위 완전 일치, 프로덕트 수량 0 이라 충돌 없음)**

| 브랜드 프로덕트 | 재고아이템 | 수량 |
|---|---|---|
| P#181 (SC-450) 450ML Round Container (국물판매용 원형 소) | #304 동일명 | 5 pack |
| P#182 (SC-800) 800ML Round Container (국물판매용 원형 대) | #305 동일명 | 7 pack |
| P#185 MTP 360 (12OZ) PP Plastic Cup (플라스틱 투명컵) | #307 동일명 | 18 pack |
| P#186 MTP 12/16/22 FL5 PET Flat Lid (플라스틱 투명컵 뚜껑) | #308 동일명 | 18 pack |

**짝이 없는 포장재 프로덕트 (Irene 확인 필요 후보)** — P#44 RECLOSABLE LID 12OZ BLACK (50PCS/PKT) ·
P#187 GOODMAID DISH WASH 900ML · P#188 THERMAL ROLL 80MM · P#189 KITCHEN TOWEL V/P 2PLY ·
P#190 PLASTIC PERFORATED ROLL BAG. 전부 프로덕트 단위가 `null` 이거나 재고아이템에 같은 이름이 없다.
GIT 재고아이템 중 수량이 있는 것은 23종(64 pack 종이밥그릇 ~ 4 pack 밥그릇(S))이고 **전부 `track_stock=1`**.
⇒ 갈라짐의 실체는 "재고아이템에는 있고 프로덕트에는 0" 이며, 이름이 다른 짝은 사람이 찍어야 한다.

**6-A-4. `track_stock=0` 인데 수량>0 (게이트 제거 시 차감이 시작될 행)**

운영 전체에서 **`ingredients` 1건뿐**(#65 Bean Sprouts 10kg, rid13) · `product_ingredients` 0 · `products` 0.
⇒ Q5(스위치 제거)로 갑자기 차감이 시작되어 놀랄 행이 사실상 없다.

**6-A-5. 공급처 링크**

활성 링크가 있는 품목 **670** · 링크 2개 이상 **68**(10.1%) · 그중 **선호 개수 ≠ 1 인 것 0건**.
**선호 링크인데 단가 0/NULL: 60건** (예: isp#48~54 등 supplier:13 다수, isp#18 supplier:5).
⇒ Q3 의 "선호 정확히 1개" 는 이미 지켜지고 있고, Q4 의 "가격 0 은 원가 미입력으로 표시" 가 걸릴 대상이 60건이다.

**6-A-6. 열린 시프트**

`closed_at IS NULL` 인 시프트가 있는 매장 **3개**(rid 10 · 13 · 25), **매장당 정확히 1개**(위반 0).

**6-A-7. 선수령 (판매자 출고 누락 의심)**

`status='received' AND shipped_at IS NULL` = **8건**, `received` **전체가 8건**이므로 **100%**.
판매자별: supplier:35 2건 / brand:1 · supplier:13 · supplier:41 · supplier:7 · supplier:10 · supplier:15 각 1건.
⇒ 운영에서 수령된 발주는 **하나도 판매자 출고를 거치지 않았다.** Q6 는 예외 처리가 아니라 현재의 유일한 경로다.


## 4. Irene 요구사항 (구현 대상)

### A. 재고아이템 등록 루트 — 입구 3개, 결과는 하나 (M7)

| 시작점 | 함께 등록 | 그 자리에서 추가로 받는 정보 |
|---|---|---|
| **① 프로덕트 / 메뉴 등록** | → **재고아이템** 함께 등록 | 재고 단위·기준수량 |
| **② 공급업체 상품 등록** | → **재고아이템** 으로도 등록 | 우리 쪽 재고명·단위 |
| **③ 재고아이템 등록** | → **공급업체 상품** + **프로덕트/메뉴** 로도 등록 | **공급업체 선택, 없으면 그 자리에서 신규 등록** · 프로덕트/메뉴 연결 시 **판매가 등** |

대상 테이블

| 역할 | 재고아이템 | 판매물 | 공급업체 상품 | 연결 |
|---|---|---|---|---|
| BG | `product_ingredients` | `brand_products` | `supplier_products` | `ingredient_seller_products` |
| RA | `ingredients`(restaurant) | `products` | `supplier_products` | `ingredient_seller_products` |

⛔ 공급업체 원가를 판매가 자리에 복사 금지 ([[reference_supplier_cost_copied_as_price]])

### B. 재고 차감 정합 (→ 판정은 §5 Q1·Q5 참조)
- 레시피 **있음** → 레시피 재료(재고아이템들)에서 차감 *(현행 유지)*
- 레시피 **없음** → 프로덕트/메뉴 **자체 수량**에서 차감 *(현행 유지)* +
  **입고가 그 수량으로 들어가게** 고친다 *(현재 별도 재고아이템으로 들어간다 — 이것이 결함)*
- 기존에 재고아이템으로 쌓인 수량을 **해당 프로덕트로 이관** 후 중복 정리
- `track_stock` 게이트 재검토 (M6)

### C. 배송·수령 양방향 확인 (M8)
- 판매자 배송 → 구매자 화면에 *"업체가 배송완료로 표시했습니다"* + **[수령 확인]**
- 구매자 수령 → 판매자에게 알림 + *"구매자가 수령 확인했습니다 — 배송완료로 처리할까요?"*

### D. staging 결제·수령 한번에 (M9)
`/pos/purchase-orders/staging` 에서 `submitted → 수령완료 + 결제완료` 를 한 동작으로. 되돌릴 수 없으므로 확인창 필수.

### E. 결제 정보 + 현금관리 연결 (M10)
- `purchase_orders` 에 `payment_status` · `payment_method`(현금/계좌이체/카드/외상) · `paid_at`
- 현금 선택 시 `cash_movements` 출금(`type='out'`) 자동 생성 → 열린 시프트 귀속
  - `source` ENUM 에 `purchase_order` **추가** (⛔ **expand-only** — `expandEnum()` 사용, 목록 하드코딩 금지)
  - 발주 참조 `reference_id` 추가
- **취소·환불 시 되돌리는 경로 필수** (없으면 마감 기대금액이 어긋난다)

## 5. Fable 판정 (2026-09-01 · Irene 승인 대기 · P0 실측 및 Irene 반박 반영 v2)

> 판정자 Fable. Irene 이 승인하면 §6 순서로 착수한다. Irene 이 뒤집으면 그 항목만 다시 판정한다.
> **v1 판정(수량을 별도 재고아이템으로 옮기고 링크로 잇는 안)은 철회.** Irene 반박 *"제대로 구조자체는 되어 있던 거 아니야?"* 가 맞다 —
> 코드에 M3·M5 구조가 이미 있다(`inventoryDeductionService.js:194~` · `seller-orders.js:435~`). v1 은 같은 물건을 두 행으로 두는 이원화를 구조로 굳히는 과설계였다.
> §4-B 의 *"레시피 없음 → 프로덕트 자체 수량에서 차감(현행 유지)"* 는 **그대로 맞다.** 고칠 것은 **입고**와 **스위치** 둘이다.

### 5-1. 결정 요약

> **2026-12-15: Q1 의 매장(RA) 쪽은 닫음** — 매장 메뉴는 발주·재고 대상이 아니다(Irene · Fable `.claude/fable-design-20261215-ra-menu-not-stock.md` · `docs/TRADE_STRUCTURE.md §5-7`). 브랜드(BG) 쪽 `brand_product_id` 길은 그대로.

| # | 결정 | 근거 |
|---|---|---|
| **Q1** | **구조 유지.** 레시피 없는 프로덕트/메뉴는 **자기 자신이 재고아이템, 수량은 프로덕트에**(`products.current_stock` / `brand_products.current_stock`). 링크 컬럼·별도 재고아이템 행 **만들지 않는다.** 고칠 것은 입고: 발주 라인(`purchase_order_items`)과 공급처 링크(`ingredient_seller_products`)에 **프로덕트를 가리키는 자리가 없어서** 사온 수량이 프로덕트에 못 들어가고 별도 재고아이템으로 갔다. → 두 테이블에 `product_id`(RA)·`brand_product_id`(BG) 추가, **수령이 프로덕트 수량을 올리고**, 발주 화면 "My Stock Items"·재고 목록에 **레시피 없는 프로덕트를 재고아이템으로 보여** 공급처를 붙이고 살 수 있게 한다. | 판매 차감·판매자 출고 차감 둘 다 이미 M5 대로다. 안 빠진 원인은 ①`track_stock` 스위치(Q5) ②입고가 프로덕트로 못 들어감 — 둘뿐. |
| **Q1-부속** | 한 물건이 **재료이면서 그대로도 파는** 경우(병음료를 칵테일 재료로도, 낱개로도)는 새 개념 없이 **재료 ×1 레시피**로 푼다 — 수량은 재료 한 곳에만 산다. 입구 ③ "재고아이템을 프로덕트로도 등록"이 만드는 것이 이것이다. | M4·M5 두 루트만으로 닫힌다. |
| **Q2** | **이관 = 합치기(merge).** GIT 자동 짝 4건(P#181←#304 5 pack · P#182←#305 7 pack · P#185←#307 18 · P#186←#308 18)은 재고아이템 수량을 **프로덕트 수량으로 옮기고**, 그 재고아이템의 공급처 링크(UGS)를 프로덕트로 옮기고, 재고아이템은 **비활성(삭제 아님)**. 과거 발주 라인 이력은 손대지 않는다(스냅샷). 짝 없는 5건(P#44·#187·#188·#189·#190)은 옮길 수량이 없으니 **단위만 채운다**(Irene 확정, 미답이면 pack). 그 외 800여 개는 손대지 않는다 — 프로덕트가 곧 재고아이템이고 수량 0 이 사실이다. | P0: 충돌 0, 짝 5. 합치면 "같은 물건 두 개"가 실제로 하나가 된다. |
| **Q3** | **다중 공급처 유지.** 등록 입구(②③)에서는 공급처 **하나만** 고르고, 추가는 지금처럼 재고아이템/프로덕트의 공급처 목록에서 붙인다. **선호 공급처는 항상 정확히 1개**(하나를 선호로 찍으면 나머지 자동 해제, 서비스 함수 한 곳). | 매장 재고 14%(55건)가 쓰고 새우 13.90~33.00 처럼 가격 비교가 존재 이유. 복잡함은 등록 입구에 있고 입구는 하나만 고르게 하면 단순하다. P0: 링크 2개 이상 68건 전부 선호 1개 — 이미 지켜지고 있다. |
| **Q4** | **원가 = 선호 공급처 링크 가격.** 평균가·최근가 없음. 가격 0 링크는 **"원가 미입력"으로 표시**(0 으로 조용히 계산하지 않는다) — 재고 목록·레시피 원가 합계에 "미입력 N개". 링크는 지우지 않는다. | [[reference_cost_two_paths]] 그대로. P0: 대상 60건(supplier:13 다수). |
| **Q5** | **`track_stock` 게이트 제거 — 재고추적은 항상.** 차감·출고·입고 4곳의 `if (!track_stock) skip` 삭제. 컬럼은 남기되(드롭 금지) 마이그로 전부 1, UI 토글 숨김, 발주 화면 `showUntracked` 필터 제거. 안 쓰는 품목은 `is_active` 로 끈다. "관리 대상만 보기"는 목록 필터(수량>0·최소치 설정)이지 스위치가 아니다. | M6. 저재고 알림은 이미 `min_stock>0` 일 때만 뜬다(`inventory-core.js:134`). GIT 포장재가 안 빠진 직접 원인. P0: 제거로 차감이 새로 시작되는 행은 운영 전체 **1건**(#65 Bean Sprouts 10kg, rid13). |
| **Q6** | **구매자 선수령 허용 유지 + 판매자 쪽 구멍 봉합.** 구매자가 배송 전에 수령하면 판매자에게 알림 + *"구매자가 수령 확인했습니다 — 출고(배송완료) 처리할까요?"* 표시, **판매자 출고 처리는 `shipped_at` 이 비어 있는 동안 상태와 무관하게 1회 허용**(재고 차감은 그때 1번). 상태는 뒤로 안 돌린다. 과거 8건 소급 차감 안 함. | 판매자 재고 차감이 ship 에만 붙어 있어 선수령이면 영영 안 빠진다. **P0: 운영 수령 8건 중 8건(100%)이 판매자 출고 없이 수령** — 예외가 아니라 유일한 경로. M8 원문이 정확히 이 처리. |
| **Q7** | **이 개편에서 제외 — 별건(K-DINE 메뉴).** 정식 해법은 **주문 조건 가격 규칙**(주문에 식사가 있으면 음료 RM3 자동). 그때까지 임시는 **메뉴 2줄(같은 레시피 연결)**. | 2줄은 직원이 골라야 해 실수, 옵션은 주문 전체를 못 본다. 임시 2줄은 재고가 같은 레시피로 빠져서. 수동 할인은 PIN 을 탄다. |

### 5-2. 정합 절단면 (Q1·Q5 — 구조 유지, 결함 2개 수정)

- **컬럼 추가(입고 타깃)** — `purchase_order_items.product_id`·`brand_product_id`, `ingredient_seller_products.product_id`·`brand_product_id`. 기존 `ingredient_id`/`product_ingredient_id` 와 **넷 중 정확히 하나**(서비스 계층 검증 + 인스펙션 불변식).
- **수령이 프로덕트 수량을 올린다** — `purchase-orders-workflow.js` receive·mark-received 에 product/brand_product 분기(수량 += quantity × unit_conversion; `InventoryTransaction` 은 이미 `product_id`/`brand_product_id` 를 받는다). 반품·차이(discrepancy) 도 같은 분기.
- **`track_stock` 게이트 제거(4곳)** — `inventoryDeductionService` 프로덕트 분기 · `seller-orders.js:440` · receive 2곳. 수량이 이미 0 이면 부족분만 세고 0 짜리 거래 행은 쓰지 않는다(노이즈 방지).
- **재고아이템으로 보이기** — 발주 화면 "My Stock Items" 와 재고 목록에 **레시피 없는 프로덕트 탭/구분** 추가(재료와 섞지 않고, **숨기지도 않는다** — 8/28 숨김 사고 재발 금지). 여기서 공급처를 붙이고 담아서 산다.
- **원가** — 레시피 없는 프로덕트 원가 = 선호 공급처 링크 가격(Q4). `products.unit_cost` 는 그 값을 읽어 채운다(쓰기 소스는 링크 하나).
- **원가 복사 금지** — 입구 ③에서 프로덕트를 같이 만들 때 **판매가는 필수 입력·원가로 미리 채우지 않는다**([[reference_supplier_cost_copied_as_price]]).
- **입구 ①** — 레시피 없는 프로덕트는 저장 즉시 재고아이템(추가 행 없음). 폼의 재고 단위·기준수량 필드(BG 는 8/22 에 있음 `brand-products.js:853`, RA 폼은 P3 에서 확인·보강)가 "함께 등록"이다.
- **입구 ②** — 공급업체 상품 등록/연결 때 우리 쪽 재고아이템을 **재료 또는 판매 프로덕트** 중 하나로 만들거나 고른다(`catalogLink.connectExisting` 에 product 타깃 추가).
- **입구 ③** — 재료 폼에서 공급업체 선택/즉석 신규(`POST /external-suppliers` 있음) + "프로덕트로도 등록"(판매가 필수) → 프로덕트 + **재료 ×1 레시피** 자동 생성(Q1-부속).

### 5-3. 결제·현금관리 절단면 (M9·M10)

- `purchase_orders` +`payment_status ENUM('unpaid','paid','refunded')` 기본 unpaid · `payment_method ENUM('cash','bank_transfer','card')` · `paid_at` · `paid_by_user_id` · `cash_movement_id`(되돌리기용). **"외상"은 별도 방법이 아니라 unpaid 상태**(나중에 `/pay`).
- `cash_movements` — `source` 에 `purchase_order` **expandEnum 으로 추가** · `purchase_order_id` 컬럼 추가(범용 reference_id 대신 명시 FK).
- **현금 규칙** — 구매자가 **매장(restaurant)** 이고 **열린 시프트가 있을 때만** 드로어 출금(`type=out`) 을 그 시프트에 만든다. 시프트가 없으면 결제는 기록하되 드로어 출금은 안 만들고 *"시프트가 열려 있지 않아 드로어 출금으로 기록되지 않았습니다"* 안내(막지 않는다 — 시프트 밖 지출은 드로어 돈이 아니다). BG 구매자는 드로어가 없으니 결제 기록만.
- **되돌리기** — 발주 취소(또는 명시 결제취소)는 **삭제가 아니라 반대 방향 `in` 이동을 그 시점의 열린 시프트에** 만든다(감사 기록 유지). 열린 시프트가 없으면 `refunded` 만 기록 + 안내. 마감 기대금액 공식(개시+현금매출+Σ입금−Σ출금)이 그대로 맞는다.
- **한 번에 처리(D)** — `POST /purchase-orders/:id/receive-and-pay` **단일 트랜잭션**. 프론트가 receive → pay 두 번 부르는 방식 금지(중간 실패 = 받았는데 미결제). receive 본체를 `services/purchaseOrderReceive.js` 로 빼서 `/receive` 와 공유(복제 금지). 결제 본체 `services/purchaseOrderPayment.js`(`recordPayment`/`reversePayment`) 한 곳.
- **화면** — staging(현재 `?status=draft` 만 조회) 에 "받을 발주(수령 가능 상태)" 블록 추가 → [수령+결제 완료] / [수령만]. 발주 상세에도 같은 버튼. 확인창은 재고 증가·결제 기록·드로어 출금(해당 시) 세 효과를 명시.

### 5-4. 양방향 확인 절단면 (M8 · Q6)

- 판매자 → 구매자: 알림은 있으니 **화면 단서만** — 구매자 발주 목록 행에 *"업체가 배송완료로 표시"* 배지 + [수령 확인].
- 구매자 → 판매자: 알림 카테고리 `buyer_received` 신설(NOTIFICATION_CATEGORIES) + 판매자 주문 목록에 *"구매자 수령 확인 — 출고 처리할까요?"* 강조 + [출고 처리](`shipped_at IS NULL` 동안 1회, 재고 차감 그때).

## 6. 규모 · 착수 순서 · 게이트 (Fable 확정 v2)

**대.** 입고 타깃 컬럼 4(PO 라인 2 + 공급처 링크 2) + 결제 컬럼 5 + cash_movements 컬럼 1 + ENUM 확장 1 + 등록 흐름 3화면 + 알림 1종 + 수령/반품/차이 프로덕트 분기 + 게이트 제거 4곳 + GIT 합치기 이관. 운영 마이그레이션 포함, 돈·재고 무결성 접촉.

### 착수 순서 — 단계마다 따로 배포, 따로 게이트

| 단계 | 내용 | 왜 이 순서 | 게이트 |
|---|---|---|---|
| **P0 실측** | 완료(§3-7) | — | — |
| **P1 정합** | 입고 타깃 컬럼 4 · 수령/반품/차이 프로덕트 분기 · `track_stock` 게이트 제거(+전부 1) · 발주 화면/재고 목록 "레시피 없는 프로덕트" 탭 · 마이그(GIT 합치기 4 + 단위 5, 나머지 미접촉) · 인스펙션(넷 중 하나 불변식) | **GIT 이 팔아도 안 빠지는 결함 자체.** 구조는 그대로, 막힌 입고와 스위치만 연다 | Fable 전체 게이트(재고 무결성·운영 마이그). 고장주입: 게이트 제거를 되돌리면 데모 매장 판매 차감 테스트가 실패해야 한다 |
| **P2 양방향** | `buyer_received` 알림 · 판매자 [출고 처리](`shipped_at` 1회) · 구매자 배지+[수령 확인] | 운영 수령 100% 가 판매자 출고 없이 일어난다 — 판매자 차감이 한 번도 안 도는 경로가 현재의 정상 경로라 P1 다음으로 급하다 | 경량 + 출고 2회 눌러도 1회만 차감 반증 |
| **P3 입구 3개** ✅ 2026-09-02 개발서버 | ① RA 프로덕트 폼 재고 필드 확인·보강 · ② 공급업체 상품 → 재료/프로덕트 선택 · ③ 재료 폼에서 공급업체(즉석 신규)+프로덕트(판매가 필수, 재료×1 레시피 자동) | P1 이 연 입고 경로를 화면에서 닫는다 | 경량(UI) + 원가→판매가 복사 금지 반증 1회 |
| **P4 결제·현금** | 결제 컬럼·ENUM 확장·`receive-and-pay` 단일 트랜잭션·드로어 출금·되돌리기·staging 블록 | 돈은 마지막에, 자기 게이트로 | Fable 전체 게이트(돈·ENUM parity·registry). 고장주입: 되돌리기를 빼면 취소 후 마감 기대금액 테스트가 실패해야 한다 |

### P4 착수 전 확인 1건
- `cashier_shifts` "매장당 열린 시프트 1개"가 **코드로 강제되는지**(open 라우트 중복 방지) 확인. 없으면 `recordPayment` 가 열린 시프트 2개를 만나면 400 으로 거절(임의 선택 금지). P0: 현재 열린 시프트 매장 3개(rid 10·13·25), 각 1개.

### 게이트 공통
- 매 단계 `verify-all` + `check-sensitive-diff` + 인쇄 보호파일 무접촉(이 개편은 인쇄 파일을 열 이유가 없다).
- 마이그는 전부 멱등 + `migrations.registry.json` 등록(P1 GIT 합치기 = `manual`, 컬럼·ENUM = `deploy`). ENUM 은 `expandEnum()` 만.
- 설계와 다른 판단이 필요해지면 **즉시 중단하고 Fable**.


---

## 7. P3 구현 결과 (2026-09-02 · 개발서버)

설계 §5-2 의 "입구 ①②③" 을 화면까지 닫았다. **구조 변경 없음** — P1 이 연 입고 경로에
화면 입구만 붙였다. 마이그레이션 0건, 운영 DB 변경 0건.

### 입구 ① 프로덕트/메뉴 폼 (2026-09-02 커밋 `2f902220`)
메뉴 폼에 `min_stock` 이 없어 **메뉴로 만든 프로덕트는 저재고 알림을 받을 방법이 아예 없었다**
(알림 조건이 `min_stock > 0`). 추가·수정 폼 2벌 + i18n 4언어.

### 입구 ② 공급업체 상품 → 재료 **또는 프로덕트**
- 서버(`from-catalog`): `existing_product_id` · `existing_brand_product_id` · `new_product` 분기.
  링크는 `stockTargetAttrs` 를 지나 **넷 중 하나만** 채운다. 레시피 있는 프로덕트를 고르면 400.
- 목록: `GET /restaurants/:rid/stock-products` · `GET /product-ingredients/stock-products`
  (재료 목록과 **같은 모양** + `kind`) → 발주 화면 *My Stock Items* 가 재료와 한 목록에 섞어 보여준다.
  프로덕트 행에는 *Product* 배지가 붙고, 카트 키는 `prod-`/`bprod-` 로 네임스페이스한다
  (재료 3번과 프로덕트 3번이 한 줄로 합쳐지면 엉뚱한 물건을 주문한다).
- 발주 제출이 `product_id`/`brand_product_id` 라인으로 나가고, 수령이 그 프로덕트 수량을 올린다(P1 경로).
- 카탈로그 행 **[Add as product]** → 판매가 필수 모달. **공급가는 안내로만 보여주고 채우지 않는다.**

### 입구 ③ 재고아이템 → 공급업체 상품 / 프로덕트
- `POST /restaurants/:rid/ingredients/:id/register-as-product` (RA)
  `POST /product-ingredients/:id/register-as-product` (BG, `brand_id` 필요)
  → **재료 ×1 레시피**를 만들어 프로덕트에 건다. 수량은 재고아이템 한 곳에만 산다(Q1-부속).
  판매가 필수(400) · 이미 그렇게 파는 프로덕트가 있으면 409(데이터로 판정 — 마커 컬럼 아님) · 한 트랜잭션.
  BG 는 소유 브랜드가 둘 이상이면 `brand_id` 없이는 400 — 임의 선택은 남의 브랜드에 만드는 사고다.
- 화면: 공유 부품 2개 신설 — `RegisterAsProductModal` · `RegisterExternalSupplierModal`.
  후자는 RA 재료 화면 안에만 있던 코드를 뺀 것이고, 그 덕에 **BG 재고 화면에 없던 외부공급업체
  등록 입구가 생겼다**(같은 코드를 복사하면 곧 갈라진다).

### 잡은 결함 (구현 중 실측)
- `products.category` 는 **NOT NULL(기본값 없음)** 인데 ②의 `new_product` 분기가 `null` 을 넣고 있었다
  → 카테고리 칸이 없는 이 화면에서는 **항상 500**. `'Uncategorized'`(기존 관행값)로 떨어뜨리고
  길이도 컬럼(varchar 50)에 맞췄다.

### 검증
- 계약: `health-check --category=inventory` **19/19** (P3 2건을 **영구 안전망으로 추가** — RA·BG 대칭).
- 고장주입 2회(영구 테스트 대상): 판매가 가드 제거 → 실패 / 중복 409 제거 → 실패. 원복 후 복귀, 주입 흔적 0.
- 실호출 22/22(데모 매장·데모 BG, 만든 행 전부 원복) · `verify-all --full` · 인쇄 보호파일 8/8 무변경 ·
  디자인 신규 위반 0 · i18n 4언어 통과.


---

## 8. P4 결제·현금관리 구현 결과 (2026-09-02 · P4-1~3 운영 배포 / P4-4~5 개발서버)

§5-3 절단면 그대로. **마감 기대금액 공식은 한 줄도 건드리지 않았다** —
`routes/cash-management.js:258` 이 `shift_id` 로만 묶고 `source` 를 보지 않으므로
발주 출금·환불 입금이 **자동으로** 그 공식에 잡힌다(실측·계약으로 증명).

| 단계 | 내용 | 상태 |
|---|---|---|
| P4-1 | 결제 컬럼 5(`payment_status`/`payment_method`/`paid_at`/`paid_by_user_id`/`cash_movement_id`) + `cash_movements.purchase_order_id` + `source` expandEnum. 멱등·추가형·**백필 0** | 운영 배포 |
| P4-2 | 수령 시 재고 반영을 `services/purchaseOrderReceive.js` 단일 소스로(라우트 -255/+45). **응답 diff 0** | 운영 배포 |
| P4-3 | `services/purchaseOrderPayment.js` + 라우트 3개 | 운영 배포 |
| P4-4 | 돈 계약 8건을 health-check **`cash` 카테고리**로 영구화 + 고장주입 2회 | 개발서버 |
| P4-5 | 화면(공용 `ReceivePayModal` · staging "받을 발주" 블록 · 상세 버튼 · 4언어) | 개발서버 |

### 라우트 4개
- `POST /purchase-orders/:id/pay` — 결제만 기록
- `POST /purchase-orders/:id/receive-and-pay` — **단일 트랜잭션**. 수령 본체는 `markAllReceived` 공유(복제 0).
  결제가 실패하면 **수령까지 롤백**된다(실측: 재고 1 그대로·상태 shipped·원장 0).
- `POST /purchase-orders/:id/refund-payment` — **명시 결제취소**
- `cancel` 에 `reversePayment` 연결(paid 일 때만)

### `refund-payment` 이 왜 생겼나 (Fable 적발)
주 결제 순간은 `receive-and-pay`(**받으면서 지불**)인데 `cancel` 은 `draft·submitted·pending_approval`
만 허용한다 → 이 라우트가 없으면 **가장 흔한 결제를 잘못 눌러도 되돌릴 길이 없었다**
(드로어 `out` 만 남고 발주는 `paid` 로 굳는다). 설계 §5-3 의 "(또는 명시 결제취소)"가 이것이다.

### 현금 규칙 (실측으로 확인)
- 열린 시프트 **정확히 1개**일 때만 드로어 `out`. **2개 이상이면 400** — 임의로 고르면 그 시프트의
  마감 기대금액이 조용히 틀어진다(앱은 1개를 강제하지만 DB 유니크가 아니다).
- 0개면 결제는 기록하되 이동 없음 + `drawerSkipped` 안내(막지 않는다).
- BG·푸드코트 구매자는 드로어가 없다 → 기록만.
- 되돌리기는 **삭제가 아니라 반대 방향 `in`**. 드로어에서 나간 적 없는 결제는 되돌려도 입금이 없다.

### 결제 뒤 금액 정정 (2026-09-30 · Irene 선택 «발주에 총액만 적으면 차액 자동» · [Claude Code])
- 결제된 **외부 공급업체** 현금 발주에 대조 «이 총액으로 확정»(총액만) → `adjustPaidAmount`(services/purchaseOrderPayment.js)가
  낼 금액(payableFrom) − 이 발주의 드로어 순출금(`netDrawerOut`, source=purchase_order) = 차액을 **그 시점 열린 시프트에 한 줄**(out/in) 넣는다. 지우지 않는다(§5-3).
- 청구서는 `syncTradeInvoiceFromReconcile(..., { allowPaid })` 로 결제됐어도 다시 맞추고 `paid_amount = total_amount`.
- 결제취소(`reversePayment`)는 원래 한 줄 금액이 아니라 **순출금**을 되돌린다 — 정정 줄이 붙은 뒤에도 드로어 0.
- 가입 판매자(basis≠supplier_invoice)는 대상 아님 — 판매자 청구서가 원본. 열린 시프트 0개면 `no_open_shift` 로 알리고 드로어는 안 건드린다.
- 규칙: 항목별 가격 정정 = 줄 대조 + «이후 반영» 체크(판매상품가) / 총액 정정 = 이번 인보이스만(원가 무반영).
  **2026-11-20 — 내가 등록한 외부 업체 + 청구 단가가 현재 상품가와 다르면 «이후 반영» 기본 켜짐** (아래 소절 D7).
- 박제: health-check cash «결제된 현금 발주에 총액만 확정 …» (고장주입 2종 반증).

### 2026-11-20 발주 249 — 읽기 해석·가격 같음 자동 연결·«이 가격으로» 기본값 · [Claude Code]
Irene 원문: «인보이스에서 항목을 제대로 못 읽는데 이게 의미가 없잖아. 직접 입력해서 항목 제대로 저장하게 하거나. 그리고 가격이 같으면 좀 알아서 가져올 수 없어? 그리고 여기서 수정하고 반영하면 기존 발주처 정보랑 스톡아이템 정보 연결된거 같이 수정되어야 하는데 제대로 되는 거 맞아?» → 기본값 A «권고대로». Fable 설계 D1~D10.
- 실측(운영 읽기만): 글자인식은 9줄 전부 정상. 틀린 곳은 해석 — 단위 옆 빈 네모 «[]» 가 수량으로(식용유 2→1 · 간장 10→3) · 표 밖 줄 6개가 고르기 목록에 · 번호에 계좌번호 · Extra Charges 가 품목 · 인보이스에 없는 줄(후추) 처리 없음 · 이름 다르고 가격 같은 줄(MSG) 확인 필요.
- **D1** 뒤 3숫자가 검산 실패면 그 앞 1~2번째 숫자 중 검산 맞는 것을 수량으로(`parseInvoiceLine`).
- **D2** 표 머리줄(Qty + Price/Total/Amount)이 있으면 그 아래 합계어·Remark·Notes·Terms 전까지만 품목. 표 안 품목이 소수점 금액을 쓰면 소수점 없는 금액 줄(구역 제목 «Storage Met: … (4:8 …)») 제외. 머리줄 없으면 예전 그대로.
- **D3** 단가·수량이 발주와 같고 검산이 맞으면 `matched`/`same_price` — 이름이 애매하게 붙은 줄 승급 + 이름 단계 뒤 **양쪽 유일**할 때만 가격으로 짝. 사전 단계가 먼저. 저장 때 인쇄명을 사전에 기억.
- **D4** 표 안 Extra Charges·Delivery·Transport·Freight·Handling·Service charge 줄(검산 통과)은 `parseInvoiceHeader().charges` → «배송비·추가 비용» 칸(저장된 값·사람이 고친 값은 덮지 않음, 예상 배송비는 덮음). 저장 칸은 `invoice_delivery` 그대로.
- **D5** `inferNotInvoiced` — 짝 줄 합 + 추가 비용 = 읽은 총액인데 못 붙은 줄이 남으면 그 줄 청구 수량 0 + 배지. 줄마다 «인보이스에 없음» 토글.
- **D6** 검산 실패 줄은 단가만 채우고 수량은 발주 값 · 번호는 마지막 «invoice» 낱말 뒤 콜론 다음 · 고르기 목록 «이름 · 수량 × 단가 = 금액».
- **D7** «이 가격으로» = 사람이 안 만졌으면 파생(내 외부 업체 + 청구 단가 ≠ 현재 상품가 → 켜짐). 가입 업체 줄은 체크박스 대신 «공급업체 가격 — 여기서 바꿀 수 없음». 소급은 기본 꺼짐 그대로.
- **D8** GET 줄마다 `seller_price_editable`·`seller_unit_price` — `isOwnedExternalSupplier(sc, po)` 하나를 GET·POST 가 같이 쓴다.
- **D9** 청구 수량 0 줄은 원가(①-b·①-c)·이름 사전·판매가 전파·소급에 안 씀(줄 값·총액은 그대로). 청구서엔 수량 0·금액 0 줄로 남는다(Fable 수용).
- **D10** 무접촉: 수령 원가 쓰기 · 총액만 모드 · 가입 업체 잠금 · 매장 소유 재료의 옛 오버레이 행(설계상 무시).
- 박제: `invoiceMatcher.guard.test.ts` «발주 249» 8건 + (c) 갱신 · health-check inventory «대조 D8·D9 …». 고장주입 D1·D2·D2-소수점·D3(b)·D5·D8·D9 전부 실패 확인.
- D7 보정(Fable 게이트): **이미 대조한 줄(`invoiced_unit_price` 있음)은 파생 켜짐 없음** — 옛 발주를 다시 저장해 지금 발주처 가격이 옛 인보이스 가격으로 되돌아가지 않게. 총액만 확정한 발주는 줄 값이 null 이라 나중 줄 대조 때 기본 켜짐 그대로.
- 한계: 실브라우저 판독(pdfjs 2배 → 1800)은 이 인보이스 번호를 «re 1-3295» 로 읽어 번호 칸은 비워 둔다(엉뚱한 값을 넣지 않음).
- 한계: 표 머리줄이 한 쪽에서만 읽히면 다른 쪽 품목은 표 밖으로 빠진다 → «자동으로 읽지 못함» 안내 + 직접 입력.
- 기존 동작(이번에 안 바꿈): 재료 원가(①-b)는 재저장 때마다 그 발주의 청구 단가로 다시 쓰인다 — 옛 발주를 재저장하면 재료 원가가 옛 값으로 가는 성질은 그대로. 필요하면 별도 건.

### 남은 백로그 (P4 뒤)
- **재고아이템을 지우면 과거 발주 라인의 포인터가 사라진다** — FK `poi_product_ingredient_fk`
  가 `ON DELETE SET NULL`. 라인의 수량·단가·판매품목명은 남으므로 "무엇을 샀는지"가 완전히
  사라지진 않는다. 운영 사고로 관측된 바 없어 마지막 순위. (2026-09-02 P4-2 중 실측으로 발견)

---

### 8-2. 인보이스 자동 읽기 (2026-09-10 · Fable 판정 D1~D4 · 배포 완료)

**§0 의 「사진 자동 판독만 빼고」 결론이 실측으로 뒤집혔다** — 무료 OCR(tesseract.js)로 된다.
운영 인보이스(발주 33, 2033×3018 이미지전용 PDF)를 **3.5초에 19줄 전부** 인식했고,
헤더(번호·일자·조건·총액)도 읽혔다. 오류 1건(금액 28.00→8.00)은 «수량×단가=금액» 검산이 잡는다.

> **⚠ 한계 — 손글씨 인보이스는 못 읽는다 (2026-09-11 · Fable 판정 · Irene 「fable 판단 오면 바로 고쳐」)**
> Irene: 「고르라는 항목이 전혀 맞지도 않아 … 리스트는 2-3개 나와 … 이미지 제대로 스캔을 못하는 거야? 수준이 낮아?」 (운영 발주 32)
> - 실측: 발주 32 Guan Kee 인보이스 = **인쇄 양식지 + 숫자·이름 수정 전부 손글씨**. tesseract(인쇄체 전용)로 1800 축소 입력 → 손글씨 0줄, 파서 통과 1줄 = 전화번호 줄(수량 19 · 단가 −3,221,326); 원본 3278×5370 입력 → 평균 신뢰도 50, 파서 통과 6줄 전부 쓰레기. **해상도·설정 문제가 아니다.**
> - 화면이 짝 0줄인데도 초록 «읽어 오른쪽을 채웠습니다» 를 띄우고, 6줄 모두의 «이 줄 고르기» 목록에 전화번호 줄만 떴다.
> - **수정 A (품질 게이트)** `InvoiceReconcilePage.tsx` `readResult` 세 상태 — 발주 기본값은 어느 경우에도 유지(§1 «다른 줄만 사람이 고친다»):
>   - `no_lines` 파서가 품목 줄로 인정한 줄 0(손글씨·흐린 사진 — 발주 32) → 노랑 «이 인보이스는 자동으로 읽지 못했습니다(손글씨·흐린 사진). 왼쪽 원본을 보면서 발주 값과 다른 줄만 고쳐 주세요.» + 고르기 목록 없음
>   - `no_match` 읽힌 줄은 있는데 발주와 짝 0 → 노랑 «읽었지만 발주와 맞는 줄을 찾지 못했습니다. 아래 목록에서 골라 붙이거나 직접 입력하세요.» + **목록 보임**
>   - `ok` 짝 1개 이상 → 초록 그대로
>   - ⛔ `no_match` 에서 목록을 숨기지 않는다(Fable 게이트 보정): 그 목록이 이름 사전(`invoice_name`)을 처음 가르치는 유일한 자리라, 숨기면 인쇄명이 안 겹치는 공급업체는 영원히 자동 읽기를 못 쓴다. 첫 구현(짝 0 이면 목록 숨김)이 이 거짓말을 새로 만들어 게이트에서 막혔다.
> - **수정 B (파서 상식 검사)** `invoiceMatcher.ts` `parseInvoiceLine`: 수량·단가 >0 · 금액 < 1,000,000 · 숫자 3개 줄은 수량×단가 ÷ 금액이 **10배 이내**. ±10% 로 조이지 않은 이유 = 한 자리 오독 줄(28.00→8.00, 3.5배)은 버리지 않고 amount_mismatch «확인 필요» 로 보여 줘야 한다(계약 (b)).
> - 계약 테스트 `invoiceMatcher.guard.test.ts` (g) 발주 32 OCR 전문 → 0줄 · (h) 서울마트 인쇄 13줄 → 12줄 · 전화번호 줄 null · 오독 줄 유지. 고장주입(상식 검사 블록 전체 제거 → (g)·전화번호 FAIL) 성립.
> - **보류(Irene 결정)**: 손글씨를 읽으려면 클라우드 비전 OCR 뿐 — 위 D1(무료·브라우저·외부 전송 0)을 뒤집는 결정. 운영 첨부 중 손글씨 비율을 잰 뒤 판단(Fable 권고: 절반 넘으면 검토).

> **⚠ PDF 는 모든 쪽을 읽는다 (2026-11-04 · 운영 발주 93 · Irene «이상한 항목들이 나와. 왜 매칭을 전혀 못해?»)**
> - 실측: LOW SEAT HOONG IV2610-1429 = CamScanner PDF 2장. **PDF 첫 장이 인보이스 «Page 2 of 2»(합계만)**, 품목 17줄은 둘째 장. 화면이 첫 장만 읽어 품목 0줄 → 16줄 짝 0, 고르기 목록엔 머리글 조각 2줄만.
> - 수정: `invoiceOcr.ts` 가 PDF **모든 쪽(최대 4)** 을 읽어 이어 붙인다(쪽 순서는 믿지 않는다). + 파서: «설명 - 1 Paket» 의 대시가 붙은 수량 «−1» 은 금액이 양수면 부호만 뗀다(반품 줄은 금액이 음수라 그대로 빠짐).
> - 결과(같은 인보이스): 첫 장만 0/16 → 모든 쪽 12/16 → 대시 고침 14/16 채움. 실브라우저 10초. 계약 테스트 «발주 93» 3건(고장주입 성립).
> - 남은 한계: 공급업체 이름이 전혀 다른 줄(깐새우 ↔ «Frozen Shrimp»)은 사람이 한 번 고르면 사전이 배운다. 두 줄로 나뉜 품목의 둘째 줄(«VALLEY ~ 3kg»)이 한 낱말로 짝을 잡을 수 있으나 20배 벽이 칸 채움을 막는다.

**어디서 도는가 — 브라우저.** 운영 서버 자원 부족이 매장 인쇄 지연의 근본이라(메모리
[[reference_prod_server_resource_constraint]]) OCR 워커를 인쇄 폴러 옆에 두지 않는다.
서버 영향 0 · 외부 전송 0 · 자격증명 0 · 비용 0.

**부품**
- `dev-frontend/src/utils/invoiceOcr.ts` — 이미지/PDF(**모든 쪽, 최대 4**) → 긴 변 1800px 축소 → tesseract
- `dev-frontend/public/tesseract/` (24MB 자체 호스팅) — ⛔ 외부 CDN 금지(매장 네트워크·SW 캐시와 충돌)
  - ⚠ pdf worker 확장자는 **`.js`** 다. `.mjs` 면 nginx 가 `application/octet-stream` 으로 내보내
    브라우저가 module script 로 거부한다(2026-09-10 실측).
  - ⚠ `public/sw.js` 가 `/tesseract/` 를 **아예 처리하지 않는다** — 배포마다 3MB 사전을 다시 캐시하지 않도록.
- `dev-frontend/src/utils/invoiceMatcher.ts`
  - `parseInvoiceHeader` — 번호·일자(**일/월/년**, 말레이시아 표기)·총액
  - `matchInvoiceToPo` — ①이름 사전 ②**전역 greedy 1:1** ③판정
    - ⛔ 사전 매칭은 **«사전 이름의 낱말이 전부 포함»** 이다. 완전일치로 하면 OCR 잡음
      (`2 XXXXX BAWANG HOLLAND k#7% (KG) .`) 때문에 **하나도 안 걸린다.**
    - ⛔ 전역 1:1 이 없으면 앞 발주 줄이 남의 짝을 채간다(실측: 청양고추가 홍청양 값을 가져감).
  - `shouldAutoFill` — **돈 칸의 마지막 문**. 발주 줄 금액 >0 이면 **20배 벽**,
    **≤0 이면 `matched` 만**. ⛔ 0원 줄에서 이 문이 열려 있으면 쓰레기 줄(사업자번호·계좌번호가
    «수량 5648 × 단가 7456» 으로 읽힌다)이 들어가 **원가 전파까지 오염**된다(Fable 게이트 적발).
    실측: 이 문을 넣기 전 줄 합계가 186 이어야 할 자리에 **18,132** 이 나왔다.

**자동 채움의 한계**: `matched`·`needs_check` 만 채우고 **`unmatched` 는 비워 둔다.**
**자동 저장은 하지 않는다** — 사람이 저장을 눌러야 `invoiced_*` 에 들어간다.

**이름 사전** `supplier_products.invoice_name` 1칸. 대조 저장 시 `invoice_line_name` 으로 기록된다.
쓰기 범위는 **그 발주의 라인이 가리키는 상품**뿐(발주 소유권 검사를 이미 통과한 경로).
실측: 우리 이름과 공급업체 인쇄명이 전혀 안 겹치는 줄이 19개 중 **6개**
(Yellow Onion↔BAWANG HOLLAND · Tofu↔TAUFU WF SAKURA · Water Spinach↔KANKONG 등).

**🔴 2026-09-24 — 저장과 매칭의 전제가 어긋나 학습이 안 되고 있었다** (Irene 「학습해서 다음에 알 수 없어?」).
매칭 1단계는 OCR 잡음을 예상해 느슨하게 만들었는데(「사전 낱말이 전부 들어 있으면」), 화면이
**읽힌 줄 이름을 통째로** 사전에 넣어(`r.parsed.name`) 그 느슨함을 무력화했다 — 잡음 낱말이 다음
인보이스에 똑같이 재현돼야만 걸렸다. 고친 것 셋:
- **저장값을 매칭과 같은 규칙으로 정규화** — `aliasFor()`(= `tokens()` 결과를 join). 백엔드는 정규화를
  따로 구현하지 않는다(저장만). `tokens()` 에 **숫자만인 토큰 제거** 추가(두 자리 줄번호 「14 …」·「17 …」).
- **1단계를 양방향 부분집합으로** — 어느 한쪽 낱말이 다른 쪽에 전부 들어 있으면 짝. 옛 사전에 잡음이
  통째로 저장돼 있어 「사전이 지저분하고 줄이 깨끗한」 경우가 실제로 많다. 2단계처럼 **전역 greedy**.
- **학습 퇴화 방지** — `aliasToRemember()`: 사전으로 붙은 줄(`viaAlias`)은 사전을 갱신하지 않는다.
  안 그러면 잘 붙은 깨끗한 사전을 이번에 읽힌 잡음으로 덮어쓴다. 사람이 직접 고른 줄은 항상 갱신.

**「총액대로만 저장」** (2026-09-24 · Fable D6) — 사진 판독이 엉망일 때 적은 총액으로 저장·결제하는 길.
`total_only: true` 면 ⓐ줄 값을 **전부 비우고**(이전 대조 값이 남아 「줄까지 맞춘 것」으로 보이지 않게)
ⓑ매장 원가·전파·소급·이름사전 **전부 건너뛰고** ⓒ헤더(총액 **필수**)와 `invoice_reconciled_at` 만 저장
ⓓ총액 불일치 검사 생략. 청구서에는 차액 크기와 무관하게 **`Supplier invoice difference` 한 줄**이 붙어
청구서 총액 = 적은 총액 = 낼 금액이 한 숫자가 된다.
판정 `isTotalOnlyReconcile(po, items)` 는 **새 칸 없이 도출**(대조 시각 있음 AND 모든 줄 단가 null).
화면은 저장이 막힌 그 자리에 버튼 하나(별도 토글 없음) + 「총액만 맞춤」 배너.
⚠ 표시 조건은 **`totals.blocked || totalMismatch`** 여야 한다 — `totalMismatch`(서버 400) 만 보면
화면이 먼저 저장을 잠가 **버튼이 영영 안 뜬다**(Fable 게이트 적발).

**계약**: `dev-frontend/src/utils/invoiceMatcher.guard.test.ts` **19건** — 픽스처가 **실제 발주 33 의 19줄 +
실제 OCR 텍스트**다. 고장주입: 1:1 제거 / 사전 제거 / 문 제거 / 양방향→한방향 / viaAlias 분기 제거 /
숫자토큰 제거 뺌 / 총액만 모드 원가 무접촉 제거 — 전부 반증됨.
⚠ **화면 jest 는 배포 게이트 밖**이다: `CI=true npx react-scripts test --testPathPattern invoiceMatcher.guard`

---

### 8-6. 총액 우선 대조 + 헤더 갭 표시 (2026-09-25 · Fable 판정 · **A 구현·운영 배포 SW 5.65** · C(AI) 는 Irene 결정 대기)

> **구현 결과(2026-09-25 [Claude Code])** — A-1~A-4 그대로. 갭 계산 한 곳 `dev-frontend/src/utils/reconcileGap.ts`(`reconcileGap`·`formatGap(gap, 통화코드)`·`isTotalOnly`). 서버 변경 0 — `total_only` 경로와 `TOTAL_MISMATCH` 안전망 그대로. 반증: 서버 줄 null 화 제거 → 실호출 2건 실패 · 갭 부호 반전 → 단위 테스트 실패.

> Fable 이 지정한 자리는 「8-2 바로 아래 8-5」였으나 §8-5(브랜드·푸드코트 청구서 결제)가 이미 있어 **8-6** 으로 둔다. 내용은 판정 원문 그대로.

> Irene 원문: 「그리고 인보이스를 넣고 실제 발주한 거랑 금액이 다르거나 배송비를 추가해야 할 때 그걸 못하고 있어. 최종 아이템 매칭을 일일이 안해도 그냥 최종 금액 픽스하게 할 수 없을까? 그냥 갭차이 - + 표시해서 저장하는 거 되면 좋겠어. 일일이 틀린 거 다 잡는게 어려운게 텍스트를 제대로 불러오지를 않아. ai 추가하면 해결돼?」

**한 줄 결론** — Irene 이 원하는 것(줄 매칭 없이 최종 금액 고정 + 갭 ± 저장)은 **서버에 이미 있고(`total_only`) 운영에도 배포돼 있다.** 문제는 그 길이 **「실패한 뒤에만 나타나는 예비 버튼」**이라 사람 눈에 없는 기능이고, 저장 뒤 **갭이 목록·상세에 안 보인다**는 것이다. 답은 AI 가 아니라 **그 길을 1차 경로로 앞에 세우고 갭을 헤더 기준으로 보여주는 화면 재배치**다. 서버 변경은 거의 0. AI(비전 판독)는 별개 사안으로 조건부 시범만 권고.

**0. 실측 사실**
- 운영 청크 `/static/js/548.65db1aa0.chunk.js` 에 `saveTotalOnly`·`blockedShort` 가 있다 → 09-24 게이트가 잡은 「버튼이 영영 안 보이던」 결함의 수정판이 **운영에 있다**(Irene 브라우저가 옛 SW 캐시를 물었을 가능성은 남음 — 확인 불가).
- 화면은 「총액 칸에 값을 넣고 → 줄 합과 RM 1 넘게 다를 때만」 노란 상자+버튼이 **맨 아래 Actions 밑**에 뜬다(`InvoiceReconcilePage.tsx:1035`). 총액을 안 적으면 저장이 그냥 통과하고 계산값이 총액이 된다 — 「줄을 다 못 맞추겠으면 총액만 적어라」는 안내가 **어디에도 없다**. 「못 하고 있어」의 가장 유력한 원인(순위 ①안내 부재 ②옛 SW 캐시 ③총액은 적고 배송비 칸을 안 채워 계산값과 어긋나 빨간 문구만 봄).
- 목록 배지 `▲ 차이 N · ±금액` 은 `purchase-orders-crud.js:335-362` 의 **줄 기준 SQL**. 총액만 모드는 줄 값이 전부 null 이라 배지가 「대조 완료」로만 보이고 **갭이 사라진다**. 줄 모드여도 배송비·세금 차이는 배지에 안 잡힌다. 헤더 갭은 결제 모달(`ReceivePayModal.tsx:139`)에서만 취소선으로 보인다.
- `total_amount = subtotal + tax_amount + delivery_fee`(`purchase-orders-crud.js:216`) → 갭 = `invoice_total − total_amount` 는 같은 기준끼리의 비교. **새 칸 불필요.**
- 총액만 모드에서도 `invoice_delivery` 는 저장되고(`cost-reconciliation.js:330`), 청구서에 「Supplier invoice difference」 한 줄이 붙어 청구서 총액 = 적은 총액 = 낼 금액(D6, 09-24 실호출 11/11).

**A. 최종 형태 — 「총액 우선 대조」(기존 `total_only` 를 1차 경로로 승격, 새 모드 아님)**
- **A-1** 헤더 블록을 첫 화면 최상단의 1차 경로로: [인보이스 총액][배송비][세금][할인] 4칸(이미 있음) + 아래 **갭 한 줄** 「발주 RM X → 청구 RM Y = **+RM Z**」(+ 주황 / − 초록 / 0 회색). 총액 칸에 값이 있으면 항상 표시.
- **A-2** 1차 버튼 **「이 총액으로 확정 (줄은 나중에)」** = 기존 `save(true)`. **총액이 적혀 있으면 항상 활성** — 줄 합 일치를 기다리지 않는다. 줄 매칭·OCR 은 아래 「줄까지 맞추기(원가 반영)」 2차 영역으로. 맨 아래 노란 예비 상자는 **제거**(버튼 2개 금지). 서버 400 `TOTAL_MISMATCH` 경로는 안전망으로 유지.
- **A-3** 이미 줄 값이 저장된 발주에서 총액 확정을 누르면 확인창 「줄 단가 N개가 지워지고 원가에 반영되지 않습니다」 — D6 「반쪽 진실 금지」 유지. 서버는 그대로(줄 전부 null 화).
- **A-4** **갭 표시 = 헤더 기준으로 통일.** 목록·상세·결제 모달 셋 다 `invoice_total − total_amount`. 총액만 모드 판정은 기존 칸으로 도출(`invoice_reconciled_at` 있음 AND `reconcile_invoiced_lines === 0`) → 「총액만 · +RM Z」 / 「대조 완료 · +RM Z」, 줄 차이 N 은 보조 텍스트. **DB 칸 추가 0 · 마이그 0.**
- **A-5** 원가 정책 무변경 — 총액 확정은 매장 원가·전파·소급·이름사전에 **무접촉**. 「갭」은 관측값이지 원가가 아니다.

**B. 배송비를 더해야 할 때의 경로**
- 지금도 길은 하나: 대조 화면 배송비 칸(발주 예상값 프리필) → 실제 청구 배송비로 고침 → 저장. 총액을 함께 적었으면 총액 = 줄합+세금+배송−할인 이어야 통과, 아니면 총액 확정 버튼.
- A 적용 후: 총액 + 배송비 두 칸만 적고 「이 총액으로 확정」 → `invoice_total`(낼 금액)·`invoice_delivery` 저장, 청구서 헤더 charges 에 배송비, 차액 줄로 총액 일치. 배송비 칸 밑 「발주 때 예상 X · 차이 +Y」 유지.
- ⛔ 발주 자체(`delivery_fee` 스냅샷·`total_amount`)에 배송비를 덧붙이는 「발주 수정」 경로는 **만들지 않는다.** 예상(발주) vs 실제(청구)를 나란히 남기는 것이 이 기능의 존재 이유(§2).

**C. 「AI 추가하면 해결돼?」**
- **총액 픽스는 AI 와 무관하다.** AI 가 있어도 사람이 숫자를 확정해야 하고(파싱 실수가 원가로 굳는 걸 막는 게 이 화면의 존재 이유), 손글씨·흐린 사진은 어떤 판독기든 틀린다. **A 가 먼저다.**
- 「텍스트를 제대로 못 불러온다」의 실체(§8-2 실측): ①인쇄 인보이스는 tesseract 가 19/19 줄을 읽고 약한 고리는 **이름 매칭**(사전으로 한 번 가르치면 다음부터 자동) ②**손글씨 인보이스(발주 32 Guan Kee)는 0줄** — 종류가 다른 입력.
- 비전 AI 는 ②손글씨와 ①첫 만남 이름 매칭을 **실제로 개선한다.** 그러나 09-10 D1(무료·브라우저·외부 전송 0·비용 0)을 뒤집는 결정이고, 인보이스 이미지가 외부로 나가며 건당 비용이 생긴다 — **Irene 결정 사안.**
- **Fable 권고**: 지금은 A 만. AI 는 「AI 로 읽기」 버튼 1개 · 매장 설정 opt-in · 조건 5개 전제로 시범 — ⓐ서버가 이미지 중계(키는 서버·인쇄 폴러 자원 무접촉) ⓑ결과는 tesseract 와 같은 자리(사람 확인 전 저장 0) ⓒtesseract 는 기본·무료 경로 유지, AI 는 실패 시에만 ⓓ건당 비용·호출 수를 매장별 기록 ⓔ실패율 실측 후 확대.
- **결정 기준**: 공급업체 중 손글씨·불량 사진 비율이 **절반을 넘으면** 붙일 가치가 있고, 아니면 사전 학습으로 충분. 운영 DB 로 못 재니(읽기 차단·OCR 결과 미저장) **Irene 이 공급업체 수로 답하는 것이 가장 빠르다.** 비용 수치는 착수 세션이 산정해 붙인다.

**D. 착수 전 실측 (코드 변경 0)**
1. Irene 이 「못 하고 있다」던 발주 번호 1개 — 그 모양(외부 공급업체·인보이스 첨부·총액 적었는지)을 개발 38 매장에 재현.
2. 개발 재현: 총액을 줄 합과 RM 5 다르게 → 노란 상자 버튼 보임 → 총액 확정 → 목록 배지가 「대조 완료」로만 나오고 갭 0 인지(예측: 그렇다 = A-4 근거).
3. 총액+배송비만 적고 총액 확정 → `invoice_delivery`·`invoice_total` 저장, 청구서 charges 에 배송비, 차액 줄, 결제 모달 낼 금액 = 적은 총액 (실호출).
4. 운영 09-24 권고 쿼리(「대조 시각 있음 AND 전 줄 단가 null」 발주 0건) — 운영 읽기 열리면 1회.
5. Irene 이 새로고침 후에도 버튼이 안 보이면 그때 ②옛 SW 캐시 원인 조사.

**E. 범위·게이트** — 규모 중(프론트 `InvoiceReconcilePage`·`PurchaseOrdersPage`·`PurchaseOrderDetailPage`·`ReceivePayModal` 라벨, i18n 4언어). 백엔드 0~1줄. 🔒 보호파일 무접촉. `check-sensitive-diff` 가 찍으면 **게이트 판정 1회(이 사안 2회차)**. 구현 중 되묻기 없이 팀원 판단.
**반증 의무**: 총액 확정에서 줄 값이 지워지는지(고장주입: null 화 제거 → 원가 오염 재현) · 헤더 갭 부호 · 총액만 배지 도출.

---

### 8-1. 지불 금액 규칙 (2026-09-10 · Fable 판정 · Irene 승인)

**대조를 마친 외부 공급업체 발주는 `invoice_total`(공급업체 청구액)을 지불한다.**
대조 전이거나, 청구액이 안 적혔거나, 우리 솔루션에 가입한 판매자면 `total_amount`(발주액).

- 단일 소스: `services/purchaseOrderPayment.js` 의 순수 함수 `payableFrom(po, isExternal)`.
  결제 경로는 `resolvePayableAmount(po)` 가 판매자를 조회해 호출하고, 목록·상세 응답
  (`routes/purchase-orders-crud.js`)은 이미 구한 `is_external` 로 같은 함수를 호출해
  `payable_amount`/`payable_basis` 를 싣는다. **화면은 다시 계산하지 않는다.**
- ⛔ 발주 스냅샷 `total_amount` 는 덮어쓰지 않는다. 차액 근거는 현금 이동의 `reason` 에
  `supplier invoice 480.00 (ordered 500.00)` 형태로 남는다.
- 결제창을 여는 곳은 **세 군데**(발주 목록·상세·staging)다. 세 곳 모두 위 필드를 모달에
  넘겨야 한다. 한 곳이라도 빠지면 **화면은 발주액을 보여주고 서랍에서는 청구액이 나가**
  직원이 화면대로 세어 주는 순간 마감이 그 차액만큼 빈다(2026-09-10 게이트에서 실제로 적발).

**알려진 한계 — 소프트 삭제된 공급업체.** `resolveSellers` 는 삭제된 `supplier_companies`
행을 못 찾고, `isExternalSeller` 는 그때 `false` 를 돌려준다. 따라서 **판매자가 삭제된 발주는
대조를 마쳤어도 발주액을 낸다.** 안전한 방향(옛 동작)이라 차단하지 않고 기록만 한다.
원시 SQL 로 공급업체를 고르는 스크립트·테스트는 `deleted_at IS NULL` 을 반드시 걸 것 —
안 걸면 삭제된 업체를 골라 «외부 아님» 으로 조용히 떨어진다.

---

### 8-3. 결제 단일화 · 금액 기준 · 날짜 (2026-09-11 · Fable 절단면 · Irene 착수 승인 「응」)

> Irene 원문(2026-09-10): 「여기 발주한 날자랑 받은 날짜 등으로 해야지 구입한 건. 왜 구독기간처럼 표시해?
> … Mark paid는 왜 작동 안해? … 여기 인보이스에 결제처리가 되어야지. … 발주내역은 발주정보 확인
> 가격과 받은 제품 확인, 그리고 인보이스는 진짜 딱 결제. 발주내역에서도 결제버튼은 그냥 둬도 좋아.
> 선불로 결제하는 경우도 많아서.」

#### 실측으로 확정된 결함 (dev 코드 · 2026-09-11)
1. **결제 손이 둘이다.** 발주 `/pay`·`/receive-and-pay` 는 `recordPayment`(드로어 출금 + 청구서 거울)를 쓰는데,
   청구서 `mark-paid-external` 은 청구서 행만 고친다(발주 `payment_status`·드로어 무접촉).
   순서 「Mark paid → 발주 Pay」면 **드로어에서 한 번 더 나간다**(발주 Pay 표시 조건이 `payment_status` 만 보므로).
2. **가입 판매자 쪽도 거울이 한 곳뿐이다.** `mirrorPaidToPurchaseOrders` 호출은 `POST /invoices/:id/payment` 하나.
   `confirm-payment`(발행자가 이체 확인) · PayPal capture · Stripe/PayPal 웹훅 · 무료청구서 확인은 발주를 안 따라간다
   → 판매자가 확인해 준 이체가 발주 목록에서는 영원히 unpaid.
3. **금액이 세 갈래다.** 발주 결제액 = `invoice_total`(적은 총액) · 청구서 총액 = 라인합+세금+배송−할인(`finalizeInvoice`)
   · 대조 저장은 둘의 불일치를 검사하지 않는다. 운영 실측: 발주 33 `invoice_total` 186.16 vs 청구서 128 총액 186.51.
4. **날짜.** `createTradeInvoice` 가 `billing_period_start = end = issued_at = 발행 시각`. 구입에 "기간"은 없다.
5. (추가 발견) `invoices-list.js` 의 발주 SELECT 에 `received_at` 이 없어 프론트 `poReceivedAt` 가 **항상 null** →
   목록 정보줄이 수령한 발주도 「미수령」으로 찍는다.
6. (추가 발견) `mark-paid-external` 실패 문구가 `paymentSubmitError` 에 들어가는데 그 자리는 결제 모달 안에만 있다 →
   실패해도 화면은 조용하다(Irene 「왜 작동 안해?」의 절반은 이것).

#### 결정 (절단면 — 이 범위 밖은 건드리지 않는다)

**A. 결제 = 한 손.** 결제 쓰기는 `services/purchaseOrderPayment.js` `recordPayment` 하나다. 어느 화면에서 누르든 같은 함수가
발주·청구서·드로어를 **같은 트랜잭션**에 쓴다.
- A-1. **인보이스 화면의 「결제함」은 발주 결제 모달을 그대로 연다.** 외부 발행 거래청구서 행에 `purchase_order_id` 가 있으면
  공용 `components/PurchaseOrders/ReceivePayModal`(mode `pay`) 을 띄우고 `POST /purchase-orders/:id/pay` 를 부른다.
  모달이 이미 낼 금액(`payable_amount`)·근거·「먼저 대조하기」·드로어 안내·실패 문구를 갖고 있다 — **새 모달을 만들지 않는다.**
  이를 위해 `invoices-list.js` 발주 SELECT 에 `payable_amount`/`payable_basis`(`payableFrom(po, is_external)` — 8-1 단일 소스)를 싣는다.
  연결 발주가 없는 외부 청구서(삭제된 발주 등)는 버튼을 숨기고 「발주 없음」 텍스트만 둔다(실측: 그런 행이 있는지 dev 에서 세어 보고할 것).
- A-2. **`mark-paid-external` 서버도 같은 손을 쓴다.** 연결 발주(`purchase_orders.trade_invoice_id = :id`, `deleted_at IS NULL`)가 있으면
  `/pay` 와 동일하게 잠금 트랜잭션 안에서 `recordPayment(po, {method, userId, reason})` 를 부르고 `/pay` 와 같은 모양으로 응답한다
  (`cash_movement_id`·`drawerSkipped`·409 `ALREADY_PAID`). 연결 발주가 없을 때만 지금의 청구서 단독 갱신을 남긴다.
  **`payment_method` 는 필수**(cash/bank_transfer/card, 없으면 400). 프론트의 `'cash'` 하드코딩 폐기.
- A-3. **두 번째 결제는 어느 원장을 먼저 썼든 거부.** `recordPayment` 에 검사 1개 추가: 연결 청구서를 읽어 `status === 'paid'` 면
  409 `ALREADY_PAID`(문구: 「연결된 청구서가 이미 결제됨」). 지금은 발주 `payment_status` 만 본다.
  (dev 실측 PO 127 = 청구서 paid·발주 unpaid 시드 1건이 이 검사에 걸리는 것이 **정상**이다.)
- A-4. **가입 판매자 거울을 한 곳으로.** `mirrorPaidToPurchaseOrders` 를 `services/invoiceLifecycle.js` `handleInvoicePaid` 안에서도
  부른다(멱등: `payment_status='unpaid'` 인 발주만). 모든 paid 경로(confirm-payment·PayPal·웹훅·무료확인·referrals)가 이미
  `handleInvoicePaid` 를 부르므로 **호출부를 하나도 안 고치고** 거울이 닫힌다. `POST /:id/payment` 의 트랜잭션 내 거울은 그대로 둔다
  (커밋 전 보장). 드로어 이동은 없다 — 가입 판매자 결제는 카드·이체다.
- A-5. 발주 쪽 Pay·Reverse 버튼·`receive-and-pay`·`refund-payment` 는 **무변경**(선불용 — Irene 「그냥 둬도 좋아」).
  되돌리기는 지금처럼 발주 화면의 Reverse payment 하나다(청구서 `pending_payment` 복귀는 `reversePayment` 가 이미 한다).

**B. 금액 = 적은 인보이스 총액.** (Irene 승인 ③)
- B-1. 계산식 한 곳: `services/reconcileInvoiceSync.js` 에 순수 함수 `computeReconciledTotal(items, header)` =
  Σ round2(실효단가 × 실효수량) + tax + delivery − discount. sync 의 라인 재작성과 저장 검증이 **같은 함수**를 쓴다.
- B-2. `POST /purchase-orders/:id/reconcile` 저장 검증(트랜잭션 전):
  - 적은 총액이 있고 `|적은 총액 − 계산값| > 1.00` → **400 `TOTAL_MISMATCH`** `{ header_total, computed, diff }`. 아무것도 저장하지 않는다.
  - `0 < |차액| ≤ 1.00` → 저장하고, sync 가 `additional_charges` 에 `{ name: 'Rounding adjustment', amount: 차액(부호 유지) }` 한 줄을 넣는다.
    `finalizeInvoice` 는 charges 합에 음수를 허용하므로 청구서 `total_amount` 가 **적은 총액과 정확히 같아진다**.
  - 적은 총액이 **비어 있으면** 서버가 `invoice_total = 계산값` 으로 채운다. 대조를 마친 외부 발주는 항상 `invoice_total` 을 갖는다
    → `payableFrom` 이 항상 청구액을 돌려주고, 청구서 총액·드로어 출금·`paid_amount` 가 한 숫자가 된다.
  - 통화 무관 「주 단위 1」(RM 1 · ₩1 · $1). 상수 한 곳 `RECONCILE_TOLERANCE = 1.00`.
- B-3. 대조 화면 `InvoiceReconcilePage.tsx` 는 이미 3종 합계를 보여준다. 차액 > 1 이면 저장 버튼을 잠그고 차액을 빨간 글씨로,
  ≤ 1 이면 「반올림 조정 ±0.xx 로 맞춥니다」 안내. **서버가 게이트고 화면은 거울이다.**
- B-4. **선불 뒤 대조**(발주 Pay 먼저 → 대조)는 지금처럼 청구서를 고치지 않는다(돈이 나간 원장은 사후 수정 금지). sync 가 돌려주는
  `reason` 이 대조 화면에 보이는지 확인하고, 안 보이면 저장 결과 영역에 그대로 띄운다. 차액 처리는 Reverse payment → 대조 → Pay(기존 경로).
  새 경로를 만들지 않는다.

**C. 날짜 = 발주일 → 수령일.** (Irene 원문 「발주한 날자랑 받은 날짜」 그대로)
- C-1. `createTradeInvoice`: `billing_period_start = COALESCE(submitted_at, approved_at, created_at)`(발주가 나간 날),
  `billing_period_end = COALESCE(received_at, 발행 시각)`. `issued_at` 은 지금처럼 **기록을 만든 시각**(소급 금지 규칙 유지).
  스키마 추가 0.
- C-2. 백필 `scripts/migrate-trade-invoice-period.js`(멱등 UPDATE … JOIN purchase_orders ON trade_invoice_id, `invoice_category='trade'`,
  `po.deleted_at IS NULL`) → `migrations.registry.json` **`deploy`** 분류(재실행해도 같은 값·돈 컬럼 무접촉).
  이 하나로 Owner/Brand/Foodcourt/Admin 인보이스 페이지의 Period 도 프론트 변경 없이 바르게 뜬다.
- C-3. `invoices-list.js` 발주 SELECT 에 `submitted_at, approved_at, created_at, received_at, invoice_date` 추가 →
  `po_ordered_at` · `po_received_at`(결함 5 수정) · `supplier_invoice_date` 로 싣는다.
- C-4. RA `InvoicesPage.tsx` 거래청구서 행(`invoiceCategory === 'trade'`)만: 목록 Period 칸 = 두 줄 「Ordered d1 / Received d2」(미수령이면 「Not received」),
  상세 모달·인쇄 HTML 의 「Billing Period」 행 → 「Order Date」·「Received」 두 행 + 대조했으면 「Supplier Invoice: 번호 · 일자」 행.
  구독·플랫폼 청구서 행은 무변경. 결함 6: 「결제함」 실패 문구는 A-1 로 모달 안에서 뜨므로 별도 자리 불필요.
  i18n 4언어.

#### 범위 밖 (이번에 하지 않는다)
- 발주 `total_amount` 스냅샷 덮어쓰기 금지(8-1 유지). 인보이스 화면에 Reverse payment 추가 안 함. SOA 발행 로직 무변경.
- 「POs 에 선불결제/구입완료」(Irene 별개 요청)는 이 절단면이 아니다 — 다음 사안.

#### 게이트 (팀원 실행 → Fable 판정 1회)
- health-check `cash` 추가 5건: ①`mark-paid-external`(cash, 연결 발주 있음) → 드로어 out 1행 + 발주 paid + 청구서 paid, 같은 발주 `/pay` → 409
  ②반대 순서(`/pay` → `mark-paid-external`) → 409 ③청구서만 paid 인 픽스처에서 `/pay` → 409(A-3) ④대조 총액 차 1.50 → 400 `TOTAL_MISMATCH`·저장 0
  ⑤차 0.35 → 청구서 `total_amount == invoice_total == payable_amount`, charges 에 Rounding 1줄. + `pos`(또는 `inventory`) 1건: 수령 발주의 거래청구서
  `billing_period_start/end` == 발주 submitted/received.
- 고장주입 3: A-2 의 `recordPayment` 호출 제거 → ① 실패 / A-3 검사 제거 → ③ 실패 / B-2 허용치 검사 제거 → ④ 실패.
- `check-sensitive-diff.js`(돈) → Fable 게이트 대상. 프론트는 빌드 1회 · `verify-all --full` 1회, SW bump 마지막.
- 운영 배포 전 `운영검증` 에서 「청구서 paid · 발주 unpaid」 건수 실측(dev 1건 = 시드). 운영에 있으면 A-3 로 발주 Pay 가 409 되는 것이 정상이고 건수만 보고.

---

### 8-4. 대조한 원가가 매장 레시피 원가까지 내려오게 (2026-09-11 · Fable 절단면 · dev 실측 기반)

> Irene: 「(K-DINE 브랜드 레시피 확인은) 지금 고치던 가격관련하고 이어지기도 하잖아.」

**실측(dev · 브랜드 1 공유 재료 3 · 레시피 6 · 매장 24 · 발주 20/청구 22, 화면원가 | 브랜드재료행 | 매장원가행):**

| 판매자 | 수령 뒤 | 대조 뒤 | 무엇이 틀렸나 |
|---|---|---|---|
| A. 브랜드가 등록한 외부 공급업체 | 1.00 \| 15 \| 20 | 1.00 \| 15 \| 20 | 청구 22 가 어디에도 안 내려옴 |
| B. 매장이 등록한 외부 공급업체 | 1.00 \| 15 \| 20 | 1.00 \| **22** \| 20 | **매장의 대조가 브랜드 공유 재료행을 고쳤다** → 오버라이드 없는 다른 매장(1·5)의 레시피 원가가 남의 청구서로 움직인다. 정작 대조한 매장은 자기 원가행 20 때문에 그대로 |
| C. 가입 공급업체 | 1.75 \| 15 \| 35 | 1.75 \| 15 \| 35 | 청구 22 가 안 내려옴 |

원인: 매장이 보는 원가의 단일 소스는 `restaurant_ingredient_costs`(오버레이 — `recipes.js:517` 오버라이드 우선)인데,
**수령**(`purchaseOrderReceive.js:128~149`)만 그 표를 쓰고 그것도 **발주가**(`item.unit_price`)로 쓴다. **대조**는 이 표를 한 번도 안 쓰고,
전파(`costSync.recomputeUnitCost`)는 매핑이 가리키는 `ingredients` 행을 **소유자를 안 보고** 고친다.

#### 결정
- **D-1. 매장의 실제 구매가는 매장 오버레이에 앉는다.** `POST /purchase-orders/:id/reconcile` 저장 트랜잭션 안에서, 구매자가 매장이고 라인에
  `ingredient_id` 와 `invoiced_unit_price` 가 있으면 `restaurant_ingredient_costs(restaurant_id, ingredient_id).unit_cost = invoiced_unit_price ÷ conv`
  (conv 는 수령이 쓰는 같은 환산). **덮어쓴다 — 평균 내지 않는다.** 대조는 «그 물건을 실제로 얼마에 사는가»가 도착한 순간이고,
  레시피 원가는 지금 내는 값이어야 한다(원가 정책 분기 없음 — 메모리 reference_cost_two_paths). 판매자 종류(A·B·C) 무관.
  `cost_change_logs` 에 source `reconcile_overlay` 로 남긴다(기존 `logCostChange` 재사용).
- **D-2. 수령이 대조보다 늦게 오면 수령도 청구가를 쓴다.** `purchaseOrderReceive.js` 의 incoming cost = `COALESCE(invoiced_unit_price, unit_price) ÷ conv`.
  한 줄. 어느 순서로 눌러도 같은 값에 닿는다.
- **D-3. 구매자가 일으킨 전파는 구매자 소유 행 밖으로 나가지 않는다.** `cost-reconciliation.js` 의 `recomputeForSellerProduct` 호출에
  `ctx.actor = { entity_type, entity_id }` 를 넘기고, `costSync.recomputeUnitCost` 는 `ctx.actor` 가 있을 때 대상 행의 소유자
  (`ingredients.owner_type/brand_id/restaurant_id`, `product_ingredients` 는 프로덕트 소유자)가 actor 와 다르면 **건너뛰고 사유를 돌려준다**
  (「브랜드 공유 재료 — 매장 원가행에 반영됨」). `ctx.actor` 가 없는 판매자 주도 전파(가입 공급업체 가격 변경 · 브랜드 프로덕트 가격 변경)는
  지금처럼 모든 구매자 행으로 퍼진다 — 그건 판매자의 권리다. 케이스 B 의 판매상품가(`supplier_products.unit_price`) 갱신은 유지(매장 자기 장부).
- **D-5. 매장 층의 자리 = 재료 소유자로 결정(2026-09-11 추가 실측).** 매장 소유 재료는 `ingredients.unit_cost` 가 매장 층이고 오버레이를 쓰지 않는다;
  브랜드 공유 재료만 오버레이. 수령·대조(D-1)·수동 upsert 는 헬퍼 `writeStoreCost` 하나를 거친다. 자기 레시피 GET 에 `effective_cost` 부착.
  전문·근거: `docs/TRADE_STRUCTURE.md` §2-3. 게이트 +2: ①매장 소유 재료 수령 → `unit_cost` 변경·오버레이 행 생성 0·자기 레시피 GET `effective_cost` 반영
  ②브랜드 공유 재료 수령 → 오버레이만·브랜드 행 불변. 고장주입 1(소유자 분기 제거 → ① 실패).
- **D-4. 하지 않는 것.** 케이스 A 에서 브랜드 재료행(15)은 그대로다 — 브랜드 장부 가격은 브랜드의 결정이고 매장 청구서로 바꾸지 않는다.
  운영의 기존 오버레이(발주가로 앉은 행) 백필 없음 — 다음 대조가 고친다. 수령 가중평균 로직 무변경.

#### 기대값 (구현 뒤 같은 스크립트 재실행 — `scratchpad/chain-cost2.js`·`chain-cost3.js`)
A: 1.10 | 15 | 22 · **B: 1.10 | 15 | 22**(브랜드행 불변이 핵심 단언) · C: 1.10 | 15 | 22 · 대조→수령 순서: 수령 뒤 오버레이 22.

#### 게이트
health-check `inventory` 3건: ①대조 뒤 매장 오버레이 = 청구가 ÷ conv, brand-recipes `effective_ingredient_cost` 가 그 값으로 ②매장 대조가 브랜드 `ingredients.unit_cost` 를 바꾸지 않음(케이스 B)
③대조 뒤 수령 → 오버레이 = 청구가. 고장주입 2(D-1 쓰기 제거 → ① 실패 / D-3 소유자 검사 제거 → ② 실패). `check-sensitive-diff` 판정에 따라 Fable 게이트 1회.
**묶음: §8-3(P0 돈) 과 별도** — 레시피 표시·CSV·재료 삭제 게이트와 한 묶음(«K-DINE 레시피 원가 정합»).

### 8-5. 구매자가 브랜드·푸드코트·오너일 때의 청구서 결제 — RA 와 같은 손 (2026-09-11 · Fable 절단면)

> Irene: 「브랜드제너럴에서도 외부공급업체 결제가 내부 솔루션공급업체처럼 페이가 나오네. 오더히스토리도 인보이스도 레스토랑 관리자 수정 다하면 여기도 맞춰야 해.」

**실측**: 받는 청구서 API `GET /invoices/to-pay`(`invoices-list.js:797~`)는 BG·FG·Owner 인보이스 페이지 4곳이 쓴다. 응답에 `issuerIsExternal` 은 있지만
RA 목록이 붙이는 **발주 정보(purchase_order_id · payable_amount/basis · 발주일/수령일 · 공급업체 인보이스 · 대조 상태 · payment_status)가 없다.**
그래서 `BrandInvoicesPage.tsx` 는 외부 발행자 분기 없이 전부 `Pay → submit-payment`(발행자 확인 대기 = 외부 공급업체는 영원히 미확인)를 낸다.
발주내역(`PurchaseOrdersPage`)·대조 화면·`ReceivePayModal`·서버 A-3/A-4 는 이미 공용이라 **BG 발주 쪽은 손댈 것이 없다.** dev 에 브랜드 구매자 거래청구서 0건 — 픽스처를 만들어 검증한다.

**결정 — 새 규칙 없음. RA 에 적용한 §8-3 A-1·C-4 를 «받는 청구서» 전체로 넓힌다.**
- **E-1. 발주 붙이기 헬퍼 1개.** `invoices-list.js:503~518`(발주 SELECT + `resolveSellers` + `payableFrom` + 응답 필드)를 `services/invoicePurchaseOrderAttach.js` `attachPurchaseOrders(invoices)` 로 빼서 **RA 목록과 `/to-pay` 가 같은 함수**를 쓴다. 응답 필드 이름은 RA 목록과 동일(camelCase 변환은 `/to-pay` 의 기존 방식대로). 복제 금지.
- **E-2. 화면 공용 조각 2개** `components/Invoices/`: ①`TradeInvoiceDates`(목록 Period 칸 «Ordered/Received» 2줄 + 상세 «Order date · Received · Supplier invoice» 행) ②`ExternalInvoicePayAction`(외부 발행자면: 연결 발주 있음 → `ReceivePayModal` mode `pay`, `buyerIsRestaurant` 는 `purchaseOrderEntityType==='restaurant'` — BG·FG 는 드로어 없음 / 없음 → 버튼 숨김 + «연결된 발주 없음»). RA `InvoicesPage.tsx` 의 오늘 구현을 이 조각으로 **옮기고**, BG·FG·Owner 페이지가 같은 조각을 쓴다. 가입 판매자 청구서의 `Pay → submit-payment` 는 무변경.
- **E-3. `mark-paid-external` 권한.** 화면은 더 이상 이 라우트를 안 쓰지만 API 는 남는다. `checkPaymentPermission` 이 `payer_type='brand_manager'/'foodcourt_manager'` 를 통과시키는지 **실측**하고, 못 시키면 그 함수 안에 조건 추가(다른 곳에 권한 문 신설 금지).
- **E-4. 하지 않는 것.** BG 발주내역·대조·모달 무변경. SOA·구독 청구서 무변경. 오너 페이지는 owner 매장 발주(entity_type restaurant)라 드로어 규칙 그대로.

**게이트**: ~~health-check `cash` +2 — ①… ②그 발주 `/pay`(bank_transfer)…~~ → **아래 E-2′ 게이트로 대체(2026-09-11 정정).**
프론트는 ③(§G)·백로그와 **같은 빌드 1회 · verify-all --full 1회**. SW bump 마지막.

#### E-2′ 결제 경로 정정 — 청구서 화면은 청구서 문으로 들어간다 (2026-09-11 · 구현 뒤 실측으로 Fable 판정)

**실측(dev)이 E-2 의 전제를 깼다.** «모달 → `POST /purchase-orders/:id/pay`» 는 발주 라우터의 문(`middleware/buyerScope.js` `requireBuyerRole`)을 지나는데, 그 문은 **로그인 사용자의 primary 엔티티 하나**로만 구매자를 정한다.
- 오너(다매장, `users.restaurant_id` NULL — dev 활성 오너 2/2) → `/pay` **403** «No buyer entity assigned». 주석 「handler must use RestaurantManager join」은 어느 핸들러도 구현하지 않았다.
- BG 가 primary 아닌 소유 브랜드로 낸 발주 → `/pay`(쿼리 없음) **404**(`checkPOOwnership` 가 브랜드 1 로 비교). 다른 화면은 `?entity_type=brand&entity_id=N` 을 붙여 넘기지만 `ReceivePayModal` 은 쿼리를 안 붙인다.
- 같은 토큰으로 `POST /invoices/:id/mark-paid-external`(§8-3 A-2 = 같은 `recordPayment` 손) → 오너 **200** · BG 두 번째 브랜드 **200**, 발주 paid·청구서 paid·현금이동 0.

**판정.** 청구서 화면의 권한은 **청구서의 payer** 로 정해지고(`invoices-helpers.js checkPaymentPermission`: RA=매장 · Owner=`RestaurantManager` ownership 매장 · BG/FG=payer user), 각 화면이 보여주는 목록도 정확히 그 기준으로 걸러진다. 발주 라우터의 구매자 문은 **다른 질문**(«이 사용자가 지금 어느 엔티티로 발주하는가»)에 답하는 문이라 오너·다중 브랜드에 맞지 않는다. 그 문에 오너 분기를 새로 뚫으면 매장 접근판정이 다섯 갈래가 된다(메모리 reference_restaurant_access_four_gates) — **E-3 「다른 곳에 권한 문 신설 금지」 그대로 적용.**
- **E-2′-1. 청구서 화면의 «결제함»은 모달을 그대로 열되 `POST /invoices/:id/mark-paid-external` 을 부른다** — RA·오너·BG·FG **네 화면 전부 한 경로**(역할별 분기 없음). 원장 쓰기는 A-2 로 이미 `/pay` 와 같은 함수·같은 트랜잭션·같은 응답 모양(`cash_movement_id`·`drawerSkipped`·409 `ALREADY_PAID`·취소 발주 400)이다. A-1 의 「`/pay` 를 부른다」는 이 줄로 **대체**한다(A-1 의 나머지 — 새 모달 금지·`payable_amount` 싣기 — 유지).
- **E-2′-2. `ReceivePayModal` 에 선택 prop 1개**(`invoiceId` 류). mode `pay` 이고 이 prop 이 있을 때만 엔드포인트가 청구서 문으로 바뀐다. `reason` 은 그 라우트의 `notes` 로 넘긴다. **prop 없는 기존 호출부(발주 목록·대조)는 오늘과 동일**(E-4 「모달 무변경」의 예외는 이 추가 prop 하나뿐). `ExternalInvoicePayAction` 은 청구서 id 를 받아 그대로 넘긴다.
- **E-2′-3. 백엔드 무변경.** `buyerScope`·발주 라우터·`checkPaymentPermission` 손대지 않는다. E-3 은 실측으로 닫혔다(brand_manager payer 통과 = BG 200, foodcourt_manager 분기 동형).
- **E-2′-4. 드로어 규칙은 그대로**(E-4 유지): `recordPayment` 가 발주 `entity_type` 으로 정한다 — 오너가 매장 발주를 cash 로 적으면 그 매장의 열린 시프트 드로어에서 출금, 없으면 `drawerSkipped`. BG·FG 는 드로어 없음.

**게이트(정정)**: health-check `cash` — ①(유지) 브랜드 구매자 외부 발주 수령 → `/to-pay` 에 `purchaseOrderId`·`payableAmount` ②(엔드포인트만 교체) 그 청구서 `mark-paid-external`(bank_transfer) → 발주 paid·청구서 paid·`cash_movements` 0행·재시도 409 ③(신설) **`restaurant_id` NULL 오너**(RestaurantManager ownership 매장의 외부 발주 청구서) `mark-paid-external`(bank_transfer) → 200·발주 paid·청구서 paid·재시도 409. 고장주입 1(E-1 attach 제거 → ① 실패) 유지 — A-2 손은 §8-3 고장주입이 이미 반증했다.
**일회 실측(테스트 신설 없음)**: FG(`foodcourt_id` 있는 Foodcourt General)로 푸드코트 외부 발주 수령 → `/to-pay` 붙음 → `mark-paid-external` 200. / Staff 계정으로 RA 인보이스 페이지(`ROLE_ROUTES` 는 Staff 에 `/pos/invoices` 를 준다)에서 결제 버튼이 보이는지 — 보이면 `checkPaymentPermission` 에 Staff 분기가 없어 403 이다(게이트웨이 Pay 도 동일한 기존 상태) → 이 절단면 밖, 백로그 기록만.

**백로그(이 절단면 밖 — 기록만)**: 다매장 오너는 발주 라우터 전체가 403 이다(`buyerScope` 가 primary 매장 없으면 null). 오너 사이드바가 발주·발주내역을 노출하므로 그 화면들과 모달의 「먼저 대조하기」(`/purchase-orders/:id/reconcile` 저장)는 오너에게 막힌다. BG 두 번째 브랜드도 발주내역·대조 화면은 스코프 쿼리를 안 붙여 404. 해법은 「오너·다중 브랜드의 발주 스코프」 사안으로 따로 설계(buyerScope 오너 분기 + 화면 스코프 전달) — 운영검증에서 `restaurant_id` NULL 오너 수만 센다.

> ✅ **2026-10-05 갱신(Fable 판정 owner-po-on-behalf ① · SW 5.83 운영)**: 오너는 소유 매장을 골라 **그 매장 자격으로** 발주를 만들고·제출·취소한다(`buyerScope.OWNER_ACTING_ROUTES` 10개, ownership 확인 · 수령·결제·반품·재료 연결·공급업체 등록은 403). 발주 주인 = 매장(그 매장 이력). **2026-10-07 예외 1개(§8-7)**: 청구서 «총액 수정»(`POST …/reconcile` total_only)만 오너 허용 — 줄 단가 대조는 계속 403(`OWNER_TOTAL_ONLY`). 오너 제출 = 승인 생략(`applySubmitGate` actor, «Submitted by Owner»). 오너 화면엔 카탈로그 탭·공급처 연결 없음(매장이 연결한 품목만).
> ✅ **2026-10-22 갱신(Fable 설계 owner-supplier-management · Irene «권고대로» · 개발)**: 오너 매장 전환이 **그 매장 공급업체·상품·가격·계약·켜기끄기·찾기·카탈로그 보기**까지 열렸다(재고아이템 연결·수령·반품은 계속 403). 매장 업체를 «오너 공통으로 올리기»(`POST /api/external-suppliers/:id/promote-to-owner`) — 상세 `SUPPLIER_CONTRACT_SYSTEM.md` §H-4. 직원 권한은 **발주 = `purchasing`(새 키) · 공급업체 = `inventory`** 로 나뉘었다(`buyerScope` 직원 분기 · 기존 inventory 직원은 마이그 `migrate-staff-purchasing-permission.js` 가 purchasing 을 더함). 푸드코트 매니저 발주 메뉴는 Operations 묶음으로.


### 8-7. 청구서에서 총액 수정 + 수정 이력 (2026-10-07 · Fable 판정 · Irene 승인 «승인. fable 권고대로 진행해»)

> Irene 원문: «토탈금액 안맞으면 수정하는 것도 인보이스에서 가능해야지. 레스토랑관리자도, 오너도.» «그리고 수정한 사람 이름이랑 시간 남겨서 히스토리 볼 수 있어야 하고»
> 판정 원문: `.claude/fable-design-20261007-invoice-total-fix.md`

**요지 — 새 저장 경로 0 · 새 DB 칸 0 · 마이그 0.**
- **D1 총액 수정 = 기존 «총액만 대조»(§8-6) 를 청구서 상세의 작은 창으로.** `POST /api/purchase-orders/:id/reconcile {total_only:true, invoice:{total,number,date}, note}`. 공용 조각 `components/Invoices/SupplierInvoiceTotalFix.tsx` 를 매장 관리자(`pages/Restaurant/InvoicesPage.tsx`)·오너(`pages/Owner/OwnerInvoicesPage.tsx`) 상세 창이 같이 쓴다.
- **D2 대상** = 거래 청구서 + 연결 발주 + 외부 공급업체 발행 + 취소 아님(`canFixSupplierInvoiceTotal`). 결제 완료 건도 허용(09-30 규칙 — 낸 금액도 맞추고, 현금이면 열린 시프트 드로어에 차액 한 줄). 가입 판매자 청구서엔 버튼 없음(그쪽이 발행 주체 — 서버도 `invoice_sync.synced=false` 로 안 고친다).
- **D3 오너 = 총액만.** `buyerScope.OWNER_ACTING_ROUTES` 에 `POST /api/purchase-orders/:id/reconcile` 추가 · 라우트가 `req.buyerIsOwnerView && total_only !== true` 면 **403 `OWNER_TOTAL_ONLY`**. 줄 단가 대조·원가 전파·소급은 매장 관리자 몫 — 10-04 «원가대조 403» 의 유일한 예외. 화면 대조 페이지 라우트는 오너에게 안 연다. 오너 창은 **그 청구서의 매장 id** 로 `?entity_type=restaurant&entity_id=` 를 붙인다(세션 저장값 아님).
- **D4 이력** = `invoices.modification_history` 에 `services/reconcileInvoiceSync.js` 가 **총액이 실제로 바뀔 때만** 한 줄: `{modified_at, modified_by, modified_by_name, changes:{total_amount:{from,to}}, reason:'Supplier invoice total — PO … · inv … · total only|line reconcile · 메모', source:'reconcile'}` + `is_modified=true`. 같은 값 재저장은 안 적는다. 이름은 `req.user.full_name`(예전 `req.user.name` 은 없는 칸이라 원가 변경 로그에 이메일이 적히던 결함 함께 수정).
- **D5 이력 표시** = 공용 조각 `components/Invoices/InvoiceModificationHistory.tsx`(시각·이름·총액 from→to·사유, 최근 것이 위) — 매장·오너 상세 창. 매장 목록은 `modification_history`/`modificationHistory`, 오너 목록(`attachOwnerInvoicePurchaseOrders`)은 이번에 `modification_history`·`is_modified` 를 새로 내려준다.
- **D6** 줄 대조 기록이 있는 발주는 창이 «줄 단가 N개 기록이 지워지고 원가엔 반영되지 않습니다» 를 띄우고 두 번째 누름으로만 저장. N = `reconcile_invoiced_lines`(`attachPurchaseOrders` SELECT 집계 — 새 칸 아님).
- **D7** 결제 완료 건 안내 + 저장 뒤 서버 `invoice_sync`·`paid_adjustment.reason`(no_open_shift·not_drawer_cash 등)을 사람 말로.
- **단일 소스 주의**: 매장 관리자 직접 수정 `PUT /api/invoices/:id` 로 총액을 고치면 발주 청구 총액·낼 금액과 갈라진다 — 이 기능은 그 길을 쓰지 않는다.
- **게이트**: health-check `invoice-total-fix` T1(매장 이력 1→같은 값 1→2) · T2(오너 총액만 200 · 줄 대조 403 · 남의 매장 403 · 오너 목록 칸) · T3(가입 판매자 무접촉) · T4(결제된 현금 발주 이력 1줄) + 고장주입 3종(이력 push 제거 / 오너 게이트 제거 / OWNER_ACTING_ROUTES 제거).

---

## 9. 판매 차감 계약 불일치 (2026-09-02 · 발견·수정·4차 배포)

> P1~P4 가 전제하던 **"팔면 재고가 빠진다"가 실제로는 한 번도 성립한 적이 없었다.**
> K-DINE IPC 매장에 브랜드 레시피를 연결하기 전, "이미 연결된 1건이 정말 깎는가"를
> 먼저 재라는 게이트에서 드러났다. 연결을 먼저 했으면 그대로 묻혔을 결함이다.

### 무엇이 잘못됐나
`services/inventoryDeductionService.js` 단품 라인 경로가 상품 id 를 이렇게 집었다:
```js
: [{ pid: item.product_id || item.id, qty: orderQty, name: item.name }];   // 옛 코드
```
그런데 **POS 가 저장하는 주문 라인에는 `product_id` 가 없다.** 상품은 `menuItem.id` 에 있고,
`id` 에는 카트 임시값(`order-<timestamp>`)이 들어 있다(`POSTerminalPage.tsx:2000` 외 5곳).
→ 폴백이 `'order-1788352827589'` 를 상품 id 로 집어 `Product.findByPk()` 가 못 찾고,
**"레시피 없음"으로 조용히 넘어갔다.**

### 범위 (운영 실측)
```
완료 주문 라인 1,444건 중 product_id 를 가진 라인      0건
  rid8 dine_in 1190 / takeaway 64 · rid10 dine_in 174 / takeaway 6 …
운영 로그 "Deducted N ingredients"                    38건 전부 N=0
       "No recipe or stock link"                      56건
매장8 inventory_transactions 의 order_deduct           0건 (전 기간)
  ↳ 그 사이 매장8 완료 주문 13,833건
```
**한 매장의 문제가 아니라 POS 로 들어온 모든 주문·모든 매장이었다.**

### 세트 경로는 정상이었다 (의심했으나 기각)
`set_components` 는 숫자 `product_id` 를 **103/103** 전부 갖고 있다. 그래서 세트 구성품은
정상 차감돼 왔고, 로그의 `Insufficient stock` 4건(상품 364·32)이 그 증거다.
표시용 `set_items` 는 `menuItemId` 를 쓰지만 서비스가 읽지 않는다 — **폴백을 만들지 않았다**
(관측되지 않은 모양을 위한 방어는 규칙을 두 벌로 만든다. 오늘 결함이 정확히 "두 벌"에서 났다).

### 수정 — 새 규칙을 만들지 않고 단일 소스를 재사용
인쇄(스테이션 라우팅)가 이미 쓰던 해석기를 그대로 쓴다:
```js
const { resolveProductId } = require('../utils/stationEnrichment');
// 후보 순서: menu_item_id → product_id → menuItem.id → id, 숫자만 인정
```
- `inventoryDeductionService.js` **182·416행** 교체, 세트 경로(181·415행) 무접촉
- `unresolved_line` 카운터 신설 — **"상품 식별 불가" ≠ "레시피 없음"**. 섞으면 계기판이 또 거짓말한다
- `utils/stationEnrichment.js` 는 🔒 보호파일 — **export 한 줄만**(`+1/-1`) 추가하고
  인쇄 계약 10/10 통과로 동작 무변화를 증명한 뒤 Fable bless

### 기존 테스트가 왜 못 잡았나
`health-check.js` 의 inventory 계약 3건(2106·2149·2180)이 **서비스를 직접** 호출하면서
`{ id: prod.id, product_id: prod.id }` 로 **상품 id 를 손으로 넣어** 줬다. POS 가 만드는 모양으로
부른 테스트가 0건이었다. → ⓪ 신설: 데모 매장에 재료·레시피·상품을 만들고 **POS 라인 모양 그대로**
주문 생성 → `PATCH /orders/:id/status completed` **실호출** → 재료 10→6 + `order_deduct` 원장 확인.
고장주입으로 옛 코드로 되돌리면 이 계약만 실패함을 확인했다.

### 소급하지 않는다
과거 주문을 되돌려 깎지 않는다. 해당 매장들의 재고가 전부 0 이라 전부 부족분이 될 뿐이고,
**원장은 사실의 기록이지 재구성이 아니다.**

### 남은 별건 — 부족분이 어디에도 안 남는다
재고 0 인 상태에서 팔리면 `actualDeductQty=0` 이라 원장 행이 안 생기고 콘솔 경고로만 끝난다
(P1 의 "0 에서 0 빼는 줄은 안 남긴다" 결정과 한 세트). `StockAlert` 모델 필드는
`restaurant_id · ingredient_id · alert_type · current_stock · min_stock · suggested_order_qty ·
is_resolved · resolved_at` 로 **`product_id`·`order_id`·부족수량 자리가 없다.**
→ "팔렸는데 못 깎은 사실"을 남기려면 설계가 먼저다. 반응 패치 금지.

---

## 10. 브랜드 공유 재료 순환 닫기 — 수령과 차감이 같은 행을 보게 (Fable 설계 · 2026-09-03)

> 배경: 2026-09-03 K-DINE IPC(매장 8) 메뉴 62건을 브랜드 레시피에 연결해 판매 차감이 브랜드 g 재료의
> **매장 오버레이**(`restaurant_ingredient_stocks`)에서 빠지게 됐다. 그 오버레이를 **채우는** 정상 경로가
> 발주 수령인데, 브랜드 공유 재료는 발주 제출에서 막힌다. 이 절은 그 한 자리를 여는 설계다.

### 10-1. 실측으로 확정된 사실 (2026-09-03 M7·M8)
| 항목 | 사실 | 근거 |
|---|---|---|
| 차감 행 | 레시피 → 브랜드 g 재료 → `restaurant_ingredient_stocks(rid)` 오버레이 | `inventoryDeductionService.js:284 stockFor` → `brandStockAccess` |
| 수령 행 | `applyReceipt → applyStock(ingredient, rid)` 이 `owner_type='brand'` 면 **같은 오버레이**에 씀 | `brandStockAccess.js:113-121` (findOrCreate → update) |
| 라인 타깃 허용 | 매장은 자기 재료 ∪ 부모 브랜드 재료를 PO 라인 `ingredient_id` 로 담을 수 있음 | `purchase-orders-crud.js:777 ingredientBelongsToBuyer` = `readableIngredient` |
| UI | 발주 담기 목록이 `brand-ingredients?include=sellers` 를 이미 가져옴(`is_brand_shared` 플래그) | `NewPurchaseOrderPage.tsx:1224` |
| **막는 것** | 제출 게이트 `MAPPING_REQUIRED` — `ingredient_seller_products` 매핑 필수인데 **브랜드 소유 재료를 가리키는 매핑이 전 브랜드 0건** | `purchase-orders-crud.js:786-796` |
| 우회 흔적 | GIT 구매자(매장 10)는 자기 재료 385개를 따로 만들어 매핑을 붙여 발주해 왔음. IPC 는 9개 | 매핑 134건 전수: 재료 `brand_id` 전부 null |
| 환산 | `unit_conversion` 은 매핑에 살고, 라인이 복사하고, 수령이 곱한다. **운영 증명**: 5 kg 주문 → 재고 +5000 | `PO-R10-20260831-004` 라인 66-68 |
| 두 벌 (A) | 브랜드 2 의 `ING-`(g, 레시피가 씀) ↔ `PRD-`(piece, 브랜드 프로덕트 미러) 11묶음. 미러는 `brand_products.sync_to_ingredients` 토글 산물(149건 전부 ON) | `brand-products.js:44 syncProductToIngredients` |
| 발주 이력 | 브랜드 2 소스는 시스템으로 발주된 적 0건. 미러 행·g 행 모두 IPC 오버레이 0 | `purchase_order_items` 전수 |

두 축을 분리한다: **(B) 수령 행 ≠ 차감 행** 이 순환을 끊는 실제 원인이고 이 절의 대상이다.
**(A) g/piece 두 벌**은 토글의 산물로, (B) 가 닫히면 발주·차감 어느 경로에서도 쓰이지 않는 잔존물이 된다(10-4).

### 10-2. 결정
- **D1. 정체성은 브랜드 g 행(`ING-`) 하나.** 레시피·차감·`base_quantity` 원가가 전부 거기 있다. 재료 행 변경 0.
- **D2. 브랜드 공유 재료 발주는 코드가 아니라 매핑 데이터로 연다.** `ingredient_seller_products` 에
  `{ ingredient_id = g 행, seller = 그 브랜드, seller_product = 해당 브랜드 프로덕트(1kg 봉), unit_conversion = 봉 1개당 재료 단위 수, unit_price = 브랜드 판매가 }`.
  브랜드 2 의 K-소스 **10묶음**부터(뚜껑 쌍 제외 — 레시피·공급처 둘 다 없고 원가 한쪽 0, GIT 포장재 건과 묶는다).
  이 매핑 하나로 제출 게이트 통과 → 수령이 오버레이 +1000 → 차감이 같은 오버레이 −40. **코드 변경 0 이 목표.**
- **D3. 브랜드 1(GIT)은 건드리지 않는다.** 매장 10 의 "자기 재료 385 + 매핑" 체계가 운영 중이고 정상 작동한다(9/9 수령 원장 정확). 그쪽을 브랜드 공유로 옮기는 것은 별도 결정.
- **D4. 매핑 생성 주체는 브랜드 관리자 화면**(공급처 연결은 브랜드 전용이라는 기존 규칙 그대로). 화면·API 가 브랜드 소유 재료에 매핑을 만들 수 있는지는 **게이트 G1**(10-5). 못 만들면 허용 조건 1곳만 고친다 — 그 경우 코드 변경이 생기므로 Fable 게이트.
- **D5. (A) PRD 미러 11행은 이번에 끄지 않는다.** 토글 OFF 의 영향(브랜드 프로덕트 판매·발주·BOM)이 미확인이고, 149건 전부 ON 인 관행에서 11건만 끄는 것은 관행 이탈이다. (B) 가 닫히면 이 행들은 레시피 0·매핑 0·오버레이 0 으로 **무해한 잔존물**이다. 정리는 동기화 덮어쓰기(D-sync) 설계와 함께(10-7).
- **D6. 이동할 재고가 없다.** IPC 오버레이는 g 행·piece 행 모두 0 → 이관 스크립트 불필요. 8/24 식 수동 이동은 다시 하지 않는다.
- **D7. 환산값은 추측하지 않는다.** 10묶음 전부 프로덕트 이름에 `1kg` 이 명시돼 있고 g 행 `base_quantity=1000` 과 일치하므로 `unit_conversion=1000` 이 Fable 판단이다. 단 `K-Yukgaejang`(g 행 6 ↔ 57 은 **kg** 단위·원가 불일치 30/34.9)은 모양이 달라 **브랜드 프로덕트 실물 확인 후** 넣는다 — 9묶음 먼저, 1묶음 보류.

### 10-3. 절단면 (Irene 컨펌 대상)
1. 데이터: 브랜드 2 매핑 **9건 생성**(K-Yukgaejang 보류) — `unit_conversion 1000`, `unit_price` = 브랜드 프로덕트 현재 판매가 그대로 복사, 매장 소유 재료 무접촉, 스냅샷·전후 지문(날짜 epoch 정규화) 형식.
2. 코드: **0** (G1 결과에 따라 최대 1곳 — 매핑 생성 API 의 소유권 허용 조건).
3. 화면: 변경 없음. IPC 발주 화면의 기존 `is_brand_shared` 목록이 그대로 쓰인다.
4. 하지 않는 것: 재료 합치기 / 미러 끄기 / 브랜드 1 변경 / 재고 이동 / `product_ingredients.linked_ingredient_id`(다른 축, 쓰기 금지 유지).

### 10-4. 검증 (게이트 — 통과 전 운영 쓰기 없음)
- **계약 ⑤ 신설(영구, health-check `po`)**: 데모 브랜드+데모 매장에 공유 재료(g, base 1000)·브랜드 프로덕트(1kg)·매핑(conv 1000)·레시피(40g)·메뉴를 만들고 →
  PO 제출 **통과** → 수령 → 오버레이 **+1000** → POS 주문 완료 → 오버레이 **960** + `order_deduct` 원장 1행. 픽스처는 `finally` 정리.
  (dev 에 브랜드 2 가 없으므로 픽스처가 브랜드까지 만든다. 만들 수 없으면 "확인 불가"로 명시 — 조용한 스킵 금지.)
- **고장주입 2건**: ⓐ 매핑 제거 → 제출 `400 MAPPING_REQUIRED`(게이트가 진짜 막는지) ⓑ `unit_conversion 1` → 오버레이 +1 (환산이 진짜 곱하는지). 둘 다 계약 ⑤가 **실패**해야 한다.
- 운영 무접촉 증명: 매핑 INSERT 9행 외 변경 컬럼 0, 재료·프로덕트·오버레이 지문 동일.
- 최종 증명은 운영에서만 가능: **IPC 의 첫 실제 발주 1건**(시험 발주 금지) → 수령 로그 오버레이 증가 → 첫 판매 `Deducted N ingredients` + `order_deduct` 1행. 이것으로 9/3 "확인 불가"(오버레이 분기 실제 차감)가 닫힌다.

### 10-5. 착수 순서
0. (독립) 대기 중인 PO 수령 수정 배포 + 과거 9건 백필.
1. **G1 실측(읽기)**: 브랜드 관리자 화면에서 공급처 매핑을 만드는 경로(`routes/ingredients.js:245·1071 catalogLink.resolveUnitConversion` 부근)가 `owner_type='brand'` 재료를 허용하는지, seller = 자기 브랜드를 허용하는지, 그리고 그 API 가 `unit_conversion` 을 입력받는지.
2. G1 통과 → 매핑 9건을 **화면과 같은 API** 로 만든다(직접 INSERT 금지 — 9/3 원가 0 사고의 교훈: 라우트를 우회하면 파생 컬럼이 빈다). API 가 브랜드 소유를 거부하면 허용 조건 1곳 수정 → Fable 게이트 → 배포 → 그 뒤 매핑.
3. 계약 ⑤ + 고장주입 2건 → Fable 게이트.
4. 운영 매핑 생성(드라이런 → 승인 → apply → 대조).
5. Irene 안내: IPC 가 브랜드 소스를 **시스템으로 발주**하고 수령하면 재고가 g 로 쌓이고 팔릴 때 빠진다. 첫 발주 1건 로그로 종결 보고.

### 10-6. 이 설계가 답하지 않는 것 (다음 절 대상)
- **D-sync**: 브랜드 재료 동기화가 매장의 수동 결정(is_active·원가)을 덮어씀 / 끄기 입구 / `all` 배포 모드에서 매장 제외 불가. (A) 미러 정리도 여기서.
- 브랜드 1(GIT) 을 공유 재료 체계로 옮길지.
- 부족분 기록(StockAlert 자리 없음) — §9 마지막 항목 그대로.

### 10-7. 백로그 (스키마·구조, 이번 아님)
- `inventory_transactions` 에 `purchase_order_item_id` 추가 — 원장이 PO 만 참조해 같은 재료 두 라인이면 라인 대조 불가(9/3 M9).
- 차감 서비스 "레시피 있음·재료 0줄" 을 "레시피 없음" 과 동일 취급 vs 편집 화면 "recipe_id 있음 = 자체재고 안 씀" — 정의 불일치(9/3). 실해는 재료 0줄 레시피 메뉴에 한정.
- health-check 프레임워크에 SKIP 개념 없음(준비물 없으면 초록) — 카운터·요약 집계 신설.

### 2026-09-04 — GIT 가격이 매장까지 내려가지 않던 것 정정 + 재료 통합 설계

> 구조는 `docs/TRADE_STRUCTURE.md` 가 단일 기준. 재료 통합은 `docs/INGREDIENT_UNIFICATION_DESIGN.md`.

- **매장 8 K-DINE IPC 정정** — GIT 연결 7건의 연결 단가·재료 원가 14칸을 GIT 판매가로. 증명 9/9 일치.
  원인 = 연결 시점에 가격이 복사되고 그 뒤 GIT 가격 변경을 따라가지 않는 구조(`TRADE_STRUCTURE.md` §5-1).
- **매장 10 with MIN Cafe 이관** — 연결 50건이 UGS 매입가가 복사된 `SP-*` 중복행을 가리키고 있던 것을
  GIT 프로덕트(`PRD-*`)로 in-place 이관(92칸), 빈 `SP-*` 50건 비활성. 증명 50/50 · SP 잔여 0.
  뿌리 = 2026-08-28 사고(공급업체 원가를 판매가 자리에 복사)의 잔재. 입고 완료 발주 `PO-R10-20260827-001` 4라인은 무접촉.
- **Stock Items 카테고리 정리** — 사용 0건 중복 3개(FISH·VEGGIES·Sauce) 삭제, `MEAT`→`Meat` 개명. 남은 18건 중복 없음.
- 남은 것: with MIN 잔재 6건 정정(드라이런 완료·적용 대기) · 재료 통합 구현(설계 완료·Irene 승인 대기).

---

# 발주 ↔ 인보이스 원가 대조 (설계 확정 2026-09-08 · 미구현)

> Fable 설계 판정 2회 + Irene 컨펌 완료. 구현 착수 전 이 절이 단일 기준이다.
> 발단: Irene "레스토랑관리자나 스탭이 발주한 외부공급업체의 인보이스를 올리면 그 인보이스랑
> 실제 주문내용 매칭할 수 있어? … 이거 원가계산에 너무 중요해서. ai 안쓰고 지금 개발된 구조에서 가능해?"

## 0. 결론 — AI 없이 된다. 단 "사진 자동 판독"만 빼고

사진·스캔은 글자 인식 없이 못 읽는다. 그런데 그게 없어도 전부 성립한다 —
**사람이 숫자만 확정**하면 대조·강조·전파·이력은 결정적으로 계산된다.

**실측(2026-09-08 운영)**: 직원이 올린 인보이스 2장 모두 **이미지 전용 PDF**였다
(`이미지 1 · 글꼴 0 · 텍스트 블록 0 · JPEG`). 즉 현장의 기본형은 "종이를 찍은 사진"이다.
자동 추출 경로는 있어도 되지만 **주 경로가 아니다.**

## 1. 입력 3층

| 공급업체가 주는 형태 | 처리 | 타이핑 |
|---|---|---|
| 종이 → 사진 (**현장 기본형**) | 화면 좌: 사진 / 우: 발주 라인 기본값. **다른 줄만** 고침 | 다른 줄 수만큼 |
| 왓츠앱·메일 **글자** | 붙여넣기 칸 → 매칭기 | 없음 |
| 프로그램으로 뽑은 **글자 PDF** | 브라우저에서 텍스트 자동 추출(pdf.js, 결정적) | 없음 |

**매칭기 = 순수 함수 하나**(프론트, 서버 저장 없음). 줄 단위 분해 → 숫자 3개(수량·단가·금액)
정규식 추출, 나머지가 이름 → 발주 라인 `seller_product_name` 과 정규화 토큰 겹침 점수
→ 금액 = 수량×단가 정합이면 가점. 결과는 라인마다 **`매칭됨` / `확인 필요` / `미매칭`** 3상태.
⛔ **자동 매칭 결과는 저장되지 않는다.** 사람이 확인을 눌러야 `invoiced_*` 에 들어간다 —
파싱 실수가 원가로 굳는 것을 막는 유일한 자물쇠.

## 2. 저장 — 새 표는 `cost_change_logs` 하나뿐

기존 행에 칸 추가:
- `purchase_order_items`: `invoiced_unit_price`, `invoiced_quantity` (nullable, null = 미대조)
- `purchase_orders`: `external_invoice_uploaded_by_user_id`, `invoice_number`, `invoice_date`,
  `invoice_total`, `invoice_tax`, `invoice_delivery`, `invoice_discount`,
  `invoice_reconciled_at`, `invoice_reconciled_by_user_id`

⛔ 발주 스냅샷 `unit_price` 는 **절대 덮어쓰지 않는다.** "예상(발주) vs 실제(청구)" 두 값이
나란히 남는 것이 이 기능의 존재 이유다. 세금·배송을 라인 단가에 섞지 않는다(헤더로 분리).

**신규 모델 `cost_change_logs`**: `subject_type`(seller_product|ingredient|product_ingredient|po_item)
· `subject_id` · 구매자 `entity_type/entity_id` · 판매자 `seller_type/seller_entity_id`
· `old_value` · `new_value` · `unit` · `source`(invoice_reconcile|seller_edit|manual|backfill|retro_apply)
· `purchase_order_id`(근거 인보이스) · `batch_id`(소급 되돌리기) · `changed_by_user_id`
· `changed_by_name`(스냅샷) · `note` · `changed_at`.

쓰는 지점은 **`services/costSync.js` 안 한 곳** — `recomputeUnitCost` 가 UPDATE 하는 순간에
old/new 를 안다. 호출부마다 로그를 쓰지 않는다.

**`activity_logs` 를 쓰지 않는 이유 3가지**: ①`restaurant_id` FK 라 BG·푸드코트 구매자가 못 쓴다
②`changes` 가 JSON 이라 그래프·평균의 소스가 못 된다 ③"이 대상의 마지막 변경"을 1쿼리로 못 뽑는다.

**두 질문을 구분한다**: *시장 가격 변동*(얼마에 사 왔나)은 발주/청구 라인에서,
*우리 원가 기준 변경*(누가 언제 바꿨나)은 `cost_change_logs` 에서 읽는다.

## 3. 원가 전파 — 새 전파 코드를 쓰지 않는다

진입점은 **공급업체 판매상품가 하나**. 대조 화면에서 라인별로 "이 청구가로 판매상품가를 바꿀까?"
를 묻고, 바꾸면 `recomputeForSellerProduct('supplier', id)` 가 이미 있는 길로
매핑 → 재료/재고아이템 `unit_cost` → 거울 → 레시피까지 흐른다.

범위 규칙 하나: **누가 샀느냐 = 누구 원가가 바뀌느냐.**
매장 발주 → 그 매장 `ingredients` / BG 발주 → `product_ingredients` → 거울 → 브랜드 레시피.
매장 대조가 브랜드 재료를 바꾸는 경로는 **없다**(브랜드 재료는 매장 읽기전용).

**⚠ 매장 원가 오버레이(`restaurant_ingredient_costs`)는 범위 안이다** — 1차 설계에서 "범위 밖"
으로 뒀다가 실측에서 뒤집혔다. dev 12행이지만 **운영 73행 · 3개 매장**이고 거의 전부가
외부 공급업체 매핑을 갖는다. 전파가 오버레이를 덮을지 말지 구현 시 반드시 결정한다.

## 4. 과거 발주 소급 — 기본 "안 함"

과거 라인 `unit_price` 는 그 시점 합의가격이고 결제·마감 기대금액·SOA 에 이미 쓰였다.
소급하면 결제된 발주 금액이 바뀌어 원장이 깨진다.
→ 묻되 **기본 off**, 대상은 같은 판매자 상품의 **미결제·미수령 라인만**, 결제분 불변.
되돌리기는 `batch_id` 역순 적용. 이미 대조된 라인(`invoiced_unit_price` 있음)은 소급 제외.

## 5. 외부 공급업체 vs 가입 공급업체 — 갈라야 한다

> 2026-10-07 추가: 외부 업체도 «월별 정산서»로 낼 수 있다 — `docs/TRADE_STRUCTURE.md` ⑩ · `docs/INVOICE_SYSTEM.md` §11-2.

> Irene: "외부공급업체는 결제했는지 안했는지도 모르잖아 … 결제했냐 안했냐는 그냥 체크만해야지
> 여기 솔루션에서 결제를 시키면 안되지 … 업로드된 인보이스가 진짜인거지 외부공급업체는."

**외부 공급업체는 로그인도 결제 확인도 못 한다. 업로드된 인보이스가 원본이고 우리 청구서는 추정치다.**

자동 발행을 끄는 안은 **기각**(인보이스 화면에서 결제관리가 불가능해진다).
채택: **자동 발행 유지 + 외부 건은 "매입 미지급 기록"으로 취급.**

필요한 변경 4개:
1. 청구서 목록·상세에 **"외부 공급업체 — 업로드 인보이스가 원본"** 배지 + 파일 링크 + 인보이스 번호/일자
2. ⛔ **게이트웨이 결제 차단** — `Restaurant/InvoicesPage.tsx:1128` 의 `Pay Now` 가 발행자 구분 없이
   뜬다. 외부 발행자면 **"결제함 체크"** 만. 서버도 `create-payment-intent`/`create-paypal-order`
   에서 400(프론트 폭 ≤ 서버 폭).
   *실측: `getStripeForIssuer` 에 **플랫폼 폴백이 없다** — 키 없으면 throw. 운영 공급업체 10·15 는
   결제 설정이 없어 지금 눌러도 에러로 끝나고 우리 계정에서 돈이 나가지 않는다. 핫픽스 불요, P1 범위.*
3. 대조 확정 시 청구서 라인·총액·세금·배송·할인을 **업로드 값으로 덮어쓴다**(외부 건만).
   대조 전엔 "미대조 · 추정" 표시.
4. 미대조 상태에서도 체크는 허용하되 "미대조 금액으로 결제 처리됨" 경고 1줄(막지 않는다 —
   매장이 이미 현금으로 냈을 수 있다).

**운영 #127·#128(TRD-SUP15·TRD-SUP10, 2026-09-08 자동 발행)은 지우지 않는다.**
이 구조에 그대로 맞는 행이고, P1 이 나가면 직원이 이미 올린 PDF 2장으로 대조해 정정된다.

## 6. 가격 변화 표시 (발주 화면)

> Irene: "다음 발주할 때도 해당 아이템이 어떤 가격변화가 있었는데 보이게 … 올랐다 안올랐다 아이콘"

소스는 **발주 라인**(새 표 없음): 같은 구매자·같은 매핑의 과거 `received` 라인,
**실효가 = `COALESCE(invoiced_unit_price, unit_price)`**.
서버가 seller-sources/catalog 응답에 상품당 1건씩 붙인다(그룹 쿼리 1개, 라인마다 호출 금지):
`price_history { last_price, last_at, prev_price, trend, n, avg, min, max }`.
표시는 **기하 글리프** `▲ +8%` / `▼ -3%` / `—` (이모지·lucide 아님 — RA 디자인 표준).
기준은 *현재 판매상품가 vs 마지막 실효가* = "지금 발주하려는 가격이 지난번 실제로 낸 값보다 높은가".

## 7. 표시 동기화 ("여기저기 담당자·날짜")

단일 API `GET /api/cost-changes?subject_type=&subject_id=` (최신 1건 + 이력) 를 세 곳이 같이 읽는다:
재고/재료 상세 원가 칸 · 공급업체 상품 목록 가격 칸 · 레시피 원가 칸.
표시 문구: "마지막 변경 · 담당자 · 날짜 · 출처(인보이스 PO#)".

## 8. 절단 순서

| 단계 | 내용 | 상태 |
|---|---|---|
| **P0** | 외부 공급업체 가격 PUT → costSync 전파 결함 수정 + `uploaded_by` 기록 | ✅ **운영 배포 완료 (2026-09-08 · v3.86)** |
| **P1** | 위 1~7 전부 | ✅ **운영 배포 완료 (2026-09-08 · SW 4.91·4.95)** |
| **P2** | 구매·원가 리포트(평균·±폭·그래프). RA Reports "구매·원가" 탭 신설 | ✅ **운영 배포 완료 (2026-09-08 · SW 4.97)** |

### 구현 결과 (2026-09-08)

전부 하루에 나갔다. 구현하면서 **설계에 없던 것 세 가지를 정해야 했다** — 아래는 그 결정과 근거다.
⚠ 이날 배포는 **Fable 판정 없이** 나갔다(한도 초과 429, 2회 시도). 사후 검토 문서 `docs/FABLE_REVIEW_2026-09-08.md`.

1. **판매가를 고칠 수 있는 범위** — 설계 §3 은 "대조 화면에서 판매상품가를 바꾼다"까지만 정했다.
   실제로는 **내가 등록한 외부 공급업체 상품만** 허용해야 했다. 가입 공급업체 상품가는 그쪽 소유이고,
   dev 실측에서 한 상품에 매핑이 4개 걸려 있어 **한 매장의 대조가 다른 세 곳 원가를 움직였다**(발주 18건·라인 56건 도달).
2. **이미 결제된 청구서** — §5-3 은 "대조 확정 시 청구서를 업로드 값으로 덮어쓴다"만 말한다.
   결제된 청구서까지 덮으면 낸 금액과 총액이 갈리고 SOA·정산이 그 위에 있다. → **미결제 건만** 고치고 사유를 돌려준다.
3. **세금이 사는 곳** — `invoices` 에는 `tax_amount` 칸이 없다. 세금은 `additional_charges` 한 곳에만 산다
   (`utils/invoiceCalculation` Path B). 헤더 칸에 쓰면 조용히 사라진다(실측: 총액 114 → 정정 후 120).

### ✅ 해결 — 발주 청구서의 마감일 (2026-09-10 Fable 판정 · 구현 완료 · **미배포**)

> **판정: 외부(미가입) 공급업체 청구서는 마감일을 비운다(NULL).** 09-23 전 배포 필요.
> 개념 — 외부 공급업체 청구서는 시스템 안에 받을 쪽이 없는 **매입채무 기록**이다.
> 합의한 적 없는 `NET_15` 는 지어낸 값이므로 붙이지 않는다.
> ⛔ 브랜드 판매자 1장은 **그대로 둔다** — `brand_billing_terms` 가 비었을 때의 NET_15 는 내부 판매자 정책이다.
> ⛔ Irene 이 제안한 «마감 = 받은 날짜» 는 채택되지 않았다 — 그러면 다음 날부터 연체가 된다.
>   주문일·수령일은 4.98 로 이미 화면에 있다.
>
> **구현** (2026-09-10):
> - `services/purchaseOrderService.js` — `isExternalSupplierWithoutTerms()` 신설.
>   판매자가 supplier 이고 계약에 `payment_terms` 가 없고 `is_system_registered=0` 이면 `due_date = null`.
> - `models/Invoice.js` — `due_date` `allowNull: true` (사유 주석 포함).
> - `scripts/migrate-external-supplier-invoice-due-null.js` (registry `deploy`, 멱등) —
>   ①`ALTER invoices.due_date NULL` ②이미 발행된 «외부 · trade · 미결제 · 마감 = 발행+15일» 을 NULL 로.
>   손으로 넣은 마감일(gap ≠ 15)은 건드리지 않는다.
> - **널 가드 6곳** — `Restaurant/Admin/Owner/BrandGeneral` 인보이스 화면의 `isInvoiceOverdue`
>   (`new Date(null)` = 1970 → «연체» 오판), Admin 목록 마감일 정렬(없는 것은 맨 뒤),
>   `utils/notificationTemplates.js`(메일에 «Due Jan 1, 1970» 방지 — 기존 널안전 `fmtDate` 재사용),
>   `routes/restaurants-subscription.js`(카테고리 필터가 없어 거래 청구서가 섞여 들어오는데
>   `.toISOString()` 이 **예외를 던졌다** — Fable 목록에 없던 것을 실측으로 추가), `routes/admin-reports.js`(NaN 일수).
> - **미결 1건** — 백필 14장의 `issued_at` 을 수령일로 소급할지. Fable 2026-09-10 판정은 «소급»,
>   그런데 `scripts/backfill-trade-invoices.js` 머리에는 2026-09-07 Fable 판정 · Irene 승인으로
>   «발행일은 실행하는 날이다. 소급하지 않는다» 가 박혀 있다. **상반된 판정 2건**이라 마이그에
>   `BACKDATE_ISSUED_AT = false` 로 꺼 두었다. 게이트에서 판정받는다.
>
> **검증** — 실호출 4/4(외부→NULL · 가입→유지 · 스케줄러가 NULL 제외 · 고장주입으로 과거일→연체 전환 재현),
> 마이그 소급 레그 4/4(대상 집기·NULL 로·가입분 무접촉·재실행 0건 멱등), 마이그 2회 실행 멱등.
>
> 아래는 판정 이전의 실측 기록이다(그대로 둔다).

### (기록) 남은 미결 — 발주 청구서의 마감일 (2026-09-08 검토)

운영 발주 청구서 16장(외부 15 · 브랜드 1) 실측:

| | 값 |
|---|---|
| 발행일 | 전부 09-08 = **문서를 만든 날**(백필분). 실제 주문 08-29~09-04, 수령 08-30~09-05 |
| 마감일 | 전부 **+15일(09-23)** = 계약 없을 때 붙는 `NET_15` 기본값 |
| 위험 | `services/invoiceOverdueScheduler.js` 가 마감일 지난 `pending_payment` 를 `overdue` 로 바꾸고 매장에 메일 → **9월 24일에 16장이 한꺼번에 연체 처리 + 연체 메일 16통** |

**⚠ 위험 범위 정정 (2026-09-09 실측)** — 종전 기록은 과대평가였다. 코드 3곳을 대조한 결과:

| 경로 | 판정식 | `trade` 청구서에 걸리나 |
|---|---|---|
| 상태 전환 (`invoiceOverdueScheduler`) | `invoice_category ≠ 'subscription'` | **걸림** → 16장 `pending_payment → overdue` |
| 연체 메일 | 매장 admin 에게 `invoice_overdue` 1통씩 | **걸림** → 16통 |
| **매장 정지** (`processOverduePayments`) | `invoice_category:'subscription'` (`subscriptionScheduler.js:291`) | **안 걸림** — 매장 정지·구독 영향 **0** |
| **D+3/7/14 반복 독촉** (`processOverdueReminders`) | 화이트리스트 `subscription·pos_subscription·brand_plan·foodcourt_plan` (`:784`) | **안 걸림** — 후속 독촉 **0** |

즉 피해는 **«라벨 16장이 Overdue 로 바뀌고 근거 없는 연체 메일 16통»** 까지다.
매장이 정지되거나 독촉이 반복되는 일은 없다. (날짜 자체도 틀리지 않았다 — 수령은 다 끝났고 발행일도 정상.)
과대평가의 원인은 `invoiceOverdueScheduler.js` 머리 주석이 «독촉은 ALL invoice categories 에 이미 나간다» 라고
사실과 다르게 적혀 있던 것이었다 → 2026-09-09 에 주석 정정(동작 무변경).


외부 공급업체와는 결제조건을 합의한 적이 없다. Irene: *"외부공급업체가 왜 마감일 관리가 필요해?"*
팀원 의견(판정 아님): ①화면은 주문일·수령일을 앞세운다 ②결제조건 없는 판매자는 **마감일을 비운다**
③`issued_at` 은 소급하지 않는다(지난달 SOA 가 흔들린다).

**P0 결함 상세**: 같은 `SupplierProduct.update` 두 경로 중
`routes/supplier-directory.js:1204`(매장이 외부 공급업체 상품 수정)에만 `costSync` 호출이 없다.
`routes/supplier-products.js:815~823`(가입 공급업체 자기 상품 수정)에는 있다.
→ 외부 공급업체 가격을 고쳐도 재료 원가가 안 따라간다. 이 설계 전체가 이 한 줄 위에 선다.
수정은 815 라인 패턴 그대로(커밋 뒤 호출 · try/catch · 실패는 로그) + dev 실호출 증명.

**원가 정책은 안 바뀐다** — `reference_cost_two_paths` 유지. 원가는 여전히 **공급업체 현재가 1개**.
"평균 ±폭·그래프"는 **리포트(관측)** 이지 원가 결정 정책이 아니다. 평균을 원가로 쓰는 분기는 만들지 않는다.

**게이트**: 돈·원가 무결성이라 P1 구현 후 Fable 게이트 판정 1회
(설계 판정 2회는 2026-09-08 에 소진). `/기능설계` 6단계는 미달(신규 모델 1·라우트 1).

## 발주일 = Submit 시각 — 단일 소스 `utils/poOrderedAt` (2026-09-21 · SW 5.46·5.47)

Irene 「Submit 한 순서대로 나와야해. 생성일이 발주일이여야지. 발주일은 POs에서 Mark나 서브밋을 한 시점」「인보이스도 뭐도 다 서브밋 기준이야」.
- 발주일 = `COALESCE(submitted_at, approved_at, created_at)` (보내는 경로는 전부 `applySubmitGate`·승인 라우트가 `submitted_at` 을 찍는다). `created_at` 은 장바구니에 담긴 시각이다.
- 쓰는 곳: 구매자 발주 기록(`GET /purchase-orders` 정렬·기간 필터·`ordered_at`·「Order date」 열) · 판매자 받은 주문(`GET /seller-orders`, BG·FC·공급업체 공용) · 공급업체 대시보드 최근 주문(+ draft·승인 대기 제외 = SELLER_HIDDEN) · 발주서 인쇄본 「Order date」 · 공급업체 발주 메일 날짜. 거래 인보이스 `billing_period_start` 는 원래 같은 식.
- 남음: 오너 승인 대기 목록 날짜는 `created_at` — 승인 흐름은 승인 순간에 `submitted_at` 이 찍혀 «승인 요청 시각» 칸이 없다.

## 판매자 주문 — 미연결 배포 상품 · 서비스 줄 수령 (2026-10-01 A안 · [Claude Code])
- Irene 「A로 해. 서비스 상품도 주문 넣을 수 있게」(09-30) · Fable 설계 `.claude/fable-design-20261001-a-plan.md`
- 주문 추가(`POST /api/seller-orders`)와 품목 수정(`GET /:id/amendable-products` · `POST /:id/amend`)이 같은 답: 매장이 아직 안 담은 배포 상품은 `link_brand_product_id` 로 내려가고, 고르면 `linkUnlinkedBrandItems` 가 트랜잭션 전에 매장의 카탈로그 담기를 대신 실행(멱등). 화면은 `−brand_product_id` 고르기 키.
- 구매자 수령: 서비스 줄은 재고·배치·원장·원가 무접촉, `quantity_received` 만 적힘(`applyReceiptToStock`). 전체 수령·분할 수령 둘 다 같은 함수.
- 계약: health-check inventory «A안 미연결 배포 상품 주문·수정 + 서비스 줄 수령 재고 무접촉 (P1~P7)» · 고장주입 2건 반증.

## 판매자 품목별 발송 표시 (2026-10-08 · Fable 판정 · [Claude Code])
> Irene 원문: «브랜드제너럴이나 공급업체들이 주문관리할 때 발송을 나눠서 할 때 어떻게 해? 일부는 보냈지만 일부는 다음 날 보낼 때.» → «배송을 했냐 안했냐의 업무처리 때문이야. 그럼 그냥 배송했다 안했다 개별표시만 하게 하던지 간략한 방법 찾아봐» → «그대로». 판정 `.claude/fable-verdict-20261008-partial-shipment.md` 개정 절.

- ⚠ **2026-12-25 바뀜(D62)**: 일부 배송의 기본 길은 아래 «일부 배송 나누기» 절. 이 절의 `item_ids` 방식은 나눌 수 없는 주문(결제됨 등)·옛 화면용으로만 남는다.
- **원칙**: 주문을 쪼개지 않는다. 줄마다 «보냄» 표시 하나(`purchase_order_items.shipped_at`, null = 미발송) — «받은 양» 의 거울이지만 수량이 아니라 보냈다/안 보냈다. 새 상태·새 표·새 차감 경로 없음.
- **`POST /api/seller-orders/:id/ship`**: 선택 `item_ids[]`. 없으면 미발송 줄 전부(예전 «한 번에 전부» 와 같음 · 하위 호환). 재고 차감 3분기(공급업체·브랜드·푸드코트)는 고른 줄만, 그 줄 수량 전부 1회. 헤더 `shipped_at` = 첫 발송 시각(출고액 보고서·알림·배지가 «출고 시작» 으로 읽음). 발송마다 `tracking_info.events` 에 `shipment_no · items · 운송사 · 송장 · partial` 한 건. 응답에 `fully_shipped · unshipped_count`.
- **가드**: 미발송 줄 0 → 409 ALREADY_SHIPPED(PO 행 잠금이 동시 발송 방어선) · 고른 줄이 전부 이미 보냄 → 400 NOTHING_TO_SHIP · 남의 줄 id → 400 · 헤더만 출고 기록 있고 줄 표시 0(백필 전 옛 주문) → 409 · 일부만 보낸 주문의 `/deliver` → 400 NOT_FULLY_SHIPPED · 보낸 줄 있는 `/amend` → 409.
- **목록·상세 GET**: 줄 `is_service`(배송 없는 줄) · 헤더 `unshipped_count`. 화면(판매자 «들어온 주문»): 보내기 창 = 품목 체크 목록(기본 전부 체크) · «N item(s) not yet dispatched» + «Ship remaining» · «배송 완료» 는 전부 보낸 뒤에만 · ✎ 는 최근 발송의 운송 정보만 고침(PUT /tracking). 구매자 발주 상세: 판매자가 한 번이라도 보낸 주문에 품목 «Shipped ✓ 날짜» 칸.
- **마이그** `scripts/migrate-po-item-shipped-at.js`(deploy · 멱등): 칸 추가 + 헤더 shipped_at 있는 옛 발주의 줄 백필.
- **변경 0**: 구매자 수령(보냄과 무관하게 받을 수 있음 — 공급업체 판매 발주는 «보내기» 없이 수령이 실사용 경로) · 반품 · 청구서 · 정산서 · `TRADE_STRUCTURE.md`.
- **범위 밖**: 한 품목 안에서 수량 나눠 보내기 · «나머지 못 보냄(품절)» 처리(돈 문제 — 별도) · 지난 발송 송장 개별 수정 · 발송별 포장 목록.
- 검사: health-check `inventory` «품목별 발송» 2건(S1~S5 · 동시 S7).
- **2026-11-05 «준비함» 표시 추가** — `purchase_order_items.prepared_at`(null = 미준비) · `POST /:id/prepare` · 보내기가 미준비 줄의 `prepared_at` 을 같이 채움 · 헤더 `unprepared_count`. 판매자 «주문 준비 보드» 용 — 상세는 `docs/SELLER_ORDER_MANAGEMENT_SYSTEM.md` «주문 준비 보드» 절.

## 일부 배송 나누기 — 남은 몫을 이어진 주문으로 (2026-12-25 · Irene «권고대로» · Fable 설계 · [Claude Code] · 개발서버)
> Irene: «일부 배송을 못할 때 체크하고 배송완료하면 체크 안된 건 주문 추가생성되서 같은 주문번호에 연결된 걸 표시하면서 분리해서 배송관리 다시 할 수 있게 하거나. 기존 주문이 일부배송으로 총배송처리를 하게 전에 추가 작업 하게» · 설계 `.claude/fable-design-20261225-partial-delivery-split.md` · 결정 D62

- **원칙**: 주문 1개 = 배송 1번 = 청구서 1장. 원래 주문엔 보내는 것만 남기고 기존 «전부 보냄 → 배송완료 → 청구서» 길을 그대로 탄다. 새 상태·줄별 «보낸 양» 칸 없음.
- **칸**: `purchase_orders.split_root_po_id`(맨 처음 주문 — B1 을 또 나눈 B2 도 처음 주문을 가리킴) · `split_seq`. 마이그 `migrate-po-split-20261225.js`(deploy · 멱등).
- **떼어 내기 한 곳** `services/poSplit.js splitRemainderInTx` — `POST /api/seller-orders/:id/ship` 본문 `split: { lines:[{item_id, quantity}], remainder:'later'|'drop', expected_date?, reason? }`. 재고 차감 전에 떼고, 그 뒤는 옛 코드 그대로. `item_ids` 와 같이 보내면 400.
  - `later` → 이어진 주문 `{처음 번호}-B{n}` 을 «확정» 으로 만든다(단가·상품 연결·승인 복사 · 배송비 0 · 결제·청구서·받음 칸 비움). `createPurchaseOrderCore` 금지(현재가·최소주문·승인 게이트가 다시 걸림).
  - `drop` → 이어진 주문 없음 · 이유 3자 이상 · 금액에서 빠짐.
  - 배송비·세금은 처음 주문에 전부 남는다 → 두 주문 합 = 나누기 전 총액.
- **나눌 수 있나** = `utils/poAmend.splitBlock` 한 함수(목록·상세 `can_split` 과 POST 거부가 같음): 확정·미발송·미결제(직영 정산은 통과)·대조 전.
- **청구서**: 이미 나온 것은 `services/tradeInvoiceRewrite.js` 로 다시 쓴다(판매자 «정정» 과 공용) + 정산서 합계 따라감. 이어진 주문은 자기 배송완료(또는 확정 때 발행 매장이면 확정 때) 따로 난다.
- **번호**: `services/poNumber.js` 한 곳 — 이어진 주문은 빼고 센다(안 빼면 다음 번호가 001 로 되돌아감).
- **화면**: 판매자 «배송완료» 창 `SellerShipLines.tsx`(요청 본문은 순수 함수 `sellerShipPlan.ts`) · 꼬리표 `components/PurchaseOrders/SplitOrderTag.tsx`(판매자 목록·보드·폰·상세, 구매자 목록·상세). 서버가 `split_root`·`split_children`·`split_next_number` 를 준다(`attachSplitLinks`).
- **같이 막음**: 품목별로 보낸 주문에서 구매자 «전부 받음» 은 안 보낸 줄을 받지 않고 «일부 받음» 으로 둔다(`markAllReceived`). 출고 표시가 하나도 없는 주문은 예전 그대로.
- ⚠ **세금**: `tax_amount` 는 처음 주문에 전부 남고 «못 보냄» 때도 줄지 않는다. 지금 운영 발주는 세금이 모두 0 이라 차이가 없다 — **주문에 세금을 쓰기 전에 다시 볼 것**(Fable 권고: `splitBlock` 에서 막고 옛 방식으로).
- ⚠ **되돌릴 때**: 코드만 되돌리면 옛 번호 매기기가 이어진 주문(`-B1`)까지 읽어 그 매장의 다음 번호가 001 로 돌아가 겹친다 — 그날 이어진 주문이 있는지 먼저 본다.
- 수량은 소수 2자리(DB 칸). 줄 금액은 각각 반올림이라 소수 수량이면 두 주문 합이 줄마다 최대 1센트 다를 수 있다.
- Fable 완료 검증 **통과** `.claude/fable-gate-20261225-partial-delivery-split.md`
- 검사: health-check `inventory` «일부 배송 나누기» 7건 · jest `sellerShipPlan.test.ts` · e2e `seller-partial-delivery-split.spec.js`.

## 정기 발주(Standing order) — 같은 품목·같은 수량을 주기마다 자동 발주 (2026-10-22 · Fable 설계 · [Claude Code])
> Irene: «외부공급업체 중에 구독구매의 경우 발주가 정기적으로 생성되게 … 매주 1회 항상 같거든 … 레스토랑오너 승인도 1번만 하면 그 다음 계속 자동으로»
> 설계 전문: `.claude/fable-design-20261022-recurring-po.md` (이 절은 요지·단일 소스 지도)
- **데이터**: `purchase_order_schedules`(틀 — 구매자·판매자 1·`line_items`(단가 없음)·주기 weekly/biweekly/monthly·`next_run_date`(구매자 시간대 날짜)·오너 승인·`approved_total` 기준선) · `purchase_order_schedule_runs`(UNIQUE(schedule_id, run_date) = 하루 1건) · `purchase_orders.schedule_id`. 마이그 `migrate-po-schedules-20261022.js`(deploy).
- **만들기 = 한 길**: 생성 `createPurchaseOrderCore`(mergeDraft **false** — 직원 장바구니에 합쳐지면 안 됨) → 제출 `services/purchaseOrderService.submitDraftInTx`(submit 라우트 본문을 옮김, 라우트도 이걸 부름) → `applySubmitGate`(+`opts.preApproved` 입구 하나). 단가는 그날 판매자 현재가.
- **승인**: 틀을 오너가 1번 승인(`/purchase-orders/schedules/:id/approve`, 승인 금액 = 그때 드라이런 총액). 생성 발주는 틀 승인 + 총액 허용폭(기본 10%) 안이면 «오너 사전 승인 발주»(approval_required·approved_by=오너)로 나감 → 기존 승인취소 그대로 가능. 밖이면 승인 대기(오너가 승인하면 그 총액이 새 기준선). 틀 수량·주기 수정 = 다시 승인. 생성 발주 반려 = 틀 일시정지. 브랜드·푸드코트 구매자는 승인 없음.
- **스케줄러**: `services/recurringPoScheduler.js` 매 정각 → `poScheduleService.runDueSchedules`(구매자 시간대 07:00 이후 · 밀려도 1건 · 승인 대기 발주가 남아 있으면 그 주 건너뜀 · 실패 3회 연속 일시정지 · SchedulerRun `recurring_po_hourly`).
- **외부 공급업체에는 아무것도 보내지 않는다** (2026-10-22 Irene 답 — Fable 원설계 §5 «이메일 자동 발송» 폐기): «구독설정된 업체라서 이미 계속 알아서 우리한테 인보이스 주고 진행하는데 … 우리가 수동으로 반복처리 하는 거 안하려는 건데. 무슨 이메일을 자동 발송해?» → 외부 구독 업체 정기 발주 = **우리 쪽 기록**(받기·인보이스 대조·결제 체크용). submitted 로 만들고 추적에 «nothing sent» 한 줄, 구매자 알림은 «기록됨 — 오면 수령 처리»(`po_schedule_placed` kind `recorded`). 가입 업체는 평소처럼 앱 알림. `auto_send_email` 칸·`needs_send` 결과 없음. (`services/poExternalEmail` 는 사람이 누르는 send-external-email 라우트 전용으로 남음 — 옛 라우트가 추적 기록을 버리던 결함·바운스 차단을 «보냄» 으로 세던 결함은 같이 고침)
- **화면**: 발주 상세·대기 초안 «↻ Repeat this order»(`RecurringOrderModal`) · `/pos/purchase-orders/recurring`(`RecurringOrdersPage` — 매장: 수정·일시정지·다시 시작·종료·기록 / 오너: 검토(지금 가격)·승인·반려·일시정지·종료, OwnerPoTabs 셋째 탭) · 목록·오너 승인 큐 «↻ 정기» 표시 · 외부 업체면 만들기 창에 «업체엔 안 보냄 — 기록만» 안내.
- **검증**: health-check inventory «정기 발주 ①~⑦ + 정리» · jest `tests/po-schedule-dates.test.js`.

## 판매자 발주 마감·배송일 — «오늘 몇 시까지 넣어야 언제 오나» (2026-10-27 · Fable 설계 · 구현 완료 개발서버 [Claude Code])
> Irene 원문: «공급업체마다 발주마감일이랑 마감시간이 있어. 이걸 정보를 넣고 매일인지 무슨 요일인지. 그리고 배송일도 있는 경우가 있어. 배송일이 마감일시 이후로 1-2일 후나 익일, 매주 토요일 이런 식으로 정해지거든. 직원들이 이런 실수를 하지 않게 공급업체에 이런 발주관리 항목 추가하고 그걸 발주하기에서 요약해서 알려주게 보게 해주는 설정을 해주고 마감일시가 정해진 건 표시가 좀 더 그날은 강조되는 거 뭐 이런 거 체계 잡을 수 있을까? 외부업체등 솔루션 내부 브랜드제너럴이든 공급업체든 fable 판단.»

### M-0. 결정 요지 (Fable 판단)
1. **판매자 3종 전부에 둔다 — 같은 이름 칸 하나.** `SupplierCompany`(가입 공급업체 + 외부 업체) · `Brand`(BG 판매자) · `Foodcourt`(FG 판매자)에 `order_schedule` JSON 한 칸. `min_order_amount`·`delivery_fee`·`delivery_policy`·`delivery_zones` 와 같은 «판매자 3종 같은 이름» 규칙(2026-09-17 ⑦ · 2026-10-07). 판매자 종류마다 다른 개념을 만들지 않는다.
   - 이유: 실수는 «어느 판매자냐» 와 상관없이 발주 화면에서 난다. 발주 화면은 이미 세 종류를 한 묶음(group) 모양으로 보여 준다 — 칸이 같아야 표시도 한 벌이다.
   - **외부 업체가 오히려 주 대상이다**(Irene 이 «외부업체» 를 먼저 말함). `delivery_zones` 는 외부 업체에 두지 않았지만(구매자 주소 자동매칭 = 판매자 쪽 약속이라서) **마감·배송일은 외부 업체에도 둔다** — 외부 업체 정보는 등록한 매장·오너·BG 가 적는 것이 정상 경로다(`delivery_policy` 와 같은 권한).
2. **새 목록·새 표·새 경로 없음.** 판매자 행의 속성 1칸. 판매자 해석은 기존 단일 자리 `utils/sellerNames.js resolveSellers` 가 읽어 함께 내린다. `TRADE_STRUCTURE.md` 의 재료·상품·가격 구조 무변경.
3. **해석(«다음 마감은 언제, 그 마감이면 배송은 언제») = 새 순수 유틸 `utils/orderSchedule.js` 한 곳.** 서버만 계산한다. 화면은 서버가 준 «마감 시각(instant)» 으로 남은 시간·강조 단계만 정한다(시계는 흐르므로).
4. **안내만, 막지 않는다.** 마감이 지나도 발주는 그대로 나간다(판매자가 늦은 주문을 받아 줄 수도 있고, 다음 배송분으로 갈 뿐이다). 화면은 «이번 마감 지남 → 다음 마감·다음 배송일» 을 보여 줄 뿐. 막기는 판매자와의 실제 약속을 우리가 강제하는 것이라 이번 범위 아님.
5. **판정 시간대 = 판매자 시간대(칸 안에 저장), 표시 = 구매 매장 시간대.** 마감은 판매자 시계 기준 약속이다. 저장 때 `timezone` 을 칸 안에 박아 둔다(아래 M-1). 화면 표시는 프로젝트 규칙대로 매장 시간대(`formatTime(…, storeTimeZone)`). 둘이 다를 때만 시간 옆에 판매자 시간대 이름을 붙인다.
6. **`delivery_policy`(자유 글)은 그대로 둔다** — 공휴일·예외·지역 같은 «규칙으로 못 적는 말» 자리. 새 메모 칸을 만들지 않는다.
7. **`lead_time_days`(상품 칸)와 섞지 않는다.** 상품별 준비일 개념이라 판매자 마감 규칙과 다르다. 이번에 읽지도 쓰지도 않는다.
8. **보낸 순간 «예상 배송일» 을 발주에 적는다(비어 있을 때만).** `purchase_orders.expected_delivery_date` 는 칸·표시(상세·인쇄·발주 대기·재고 «입고 예정»)가 이미 있는데 발주 화면이 값을 넣지 않아 늘 비어 있다(실측: `NewPurchaseOrderPage` `expectedDate` 상태에 setter 사용처 0). `submitted_at` 을 찍는 **바로 그 자리**에서, 그 시각 기준 마감 규칙의 배송일(범위면 이른 날)을 넣는다. 새 표시 경로 없음.

### M-1. DB — 칸 1개 × 3표
`brands.order_schedule` · `foodcourts.order_schedule` · `supplier_companies.order_schedule` — `JSON NULL`.
- 마이그 `scripts/migrate-add-seller-order-schedule.js` (멱등 — `information_schema.COLUMNS` 확인 후 `ADD COLUMN`) · `migrations.registry.json` 에 **deploy** 로 등록. 모양은 `migrate-add-seller-delivery-zones.js` 를 그대로 본뜬다(TABLES 3개).
- 모델 3개에 칸 추가(주석: «판매자 3종 같은 이름 · 해석 utils/orderSchedule.js 한 곳»). `sync-database --alter` 금지(SupplierCompany 주석 경고 그대로).
- 외부 업체 «브랜드 → 매장 복사»(`utils/supplierShare.js` `COMPANY_SKIP`)는 새 칸을 **복사한다**(SKIP 에 넣지 않는다 — 복사 시점 값이 따라감, 이후는 독립 = §H 원칙 그대로).

저장 모양(정규화된 값만 저장):
```json
{
  "timezone": "Asia/Kuala_Lumpur",
  "rules": [
    { "days": [1, 4], "time": "15:00", "delivery": { "kind": "weekday", "weekday": 6 } },
    { "days": [0,1,2,3,4,5,6], "time": "17:00", "delivery": { "kind": "after_days", "min": 1, "max": 2 } }
  ]
}
```
- `days`: 0=일 … 6=토. 1~7개, 중복 없음, 오름차순 정렬해 저장. **7개 = «매일»**(따로 플래그 두지 않는다).
- `time`: `HH:MM` 24시간, 00:00~23:59.
- `delivery`: `null`(배송일 안 정해짐) | `{kind:"after_days", min, max}`(0≤min≤max≤14 · `min=max=1` = «익일», `min=0` = 당일) | `{kind:"weekday", weekday}`(마감 날짜 **다음 날부터** 처음 오는 그 요일 — 토요일 마감에 «매주 토요일» 이면 다음 주 토요일).
- `rules` 최대 7개. 같은 요일이 여러 규칙에 있어도 된다(오전·오후 마감 2번인 업체) — 단 같은 요일+같은 시각 중복은 400.
- `rules` 가 비면 칸 전체를 `null` 로 저장. **`null` = 마감 정보 없음 = 화면에 아무것도 안 띄움**(«마감 없음» 이라고 쓰지 않는다 — 배송비 «미설정 ≠ 무료» 와 같은 원칙).
- `timezone`: 화면에서 고르지 않는다. 저장하는 라우트가 넣는다 — 가입 공급업체·BG·FG = 그 판매자 행 `operation_settings.timeZone` · 외부 업체 = 등록 주체(`registered_by_entity_type/id`)의 시간대(매장은 `getRestaurantTimezone`) · 없으면 `Asia/Kuala_Lumpur`. 이미 값이 있으면 덮지 않는다(나중에 판매자 시간대 설정을 바꿔도 마감 규칙 의미가 몰래 바뀌지 않게 — 편집 화면은 시간대 이름을 보여 준다).

### M-2. 해석 한 곳 — `dev-backend/utils/orderSchedule.js` (순수 함수, DB 안 읽음)
날짜는 `poScheduleDates.js` 처럼 **판매자 시간대의 'YYYY-MM-DD' 문자열**로 다루고, 마감 순간만 `dateTimeHelper.localClockToUTC(date, time, tz)` 로 instant 를 만든다.
- `normalizeScheduleForSave(raw, timezone)` → `{ schedule, error }` — M-1 규칙 검사·정렬. 판매자 3종 라우트가 전부 이것만 쓴다(`deliveryZones.normalizeZonesForSave` 와 같은 자리 역할).
- `readSchedule(raw)` → 정규화된 객체 또는 `null`(깨진 JSON·빈 rules → null, 던지지 않는다).
- `deliveryFor(rule, cutoffDate)` → `{ from, to }` 또는 `null`.
- `orderWindows(schedule, now = new Date())` → `null`(일정 없음) 또는
  ```
  { timezone,
    previous:  { cutoff_at } | null,              // now 이전 마지막 마감(최근 7일 안)
    next:      Window | null,                     // now 이후 첫 마감
    following: Window | null }                    // 그다음 마감 (화면이 열린 채 마감이 지나도 다시 부르지 않고 넘어가게)
  Window = { cutoff_at: ISO, cutoff_date: 'YYYY-MM-DD', cutoff_time: 'HH:MM', delivery_from, delivery_to }  // delivery_* 는 null 가능
  ```
  탐색: 판매자 시간대 오늘 −7일 ~ +14일의 날짜마다 규칙을 대보고 instant 정렬. **경계: `now >= cutoff_at` 이면 지난 것**(마감 시각 정각은 늦음).
- `expectedDeliveryAt(schedule, at)` → `'YYYY-MM-DD' | null` = `orderWindows(schedule, at).next` 의 `delivery_from`(M-0 ⑧ 전용).

### M-3. 서버 — 어디에 붙나
1. **`utils/sellerNames.js resolveSellers`**: `attributes` 에 `order_schedule` 추가 → 레코드에 `order_schedule: readSchedule(row.order_schedule)` · `order_windows: orderWindows(그것, new Date())` 두 키. 판매자 3종 모두(외부 업체 포함 — zones 처럼 걸러내지 않는다). 이로써 `GET /purchase-orders`(목록 `plain.seller` · 발주 대기 · 오너 승인 대기)와 상세가 자동으로 받는다.
2. **`routes/restaurants-ingredients.js`(150-260)**: 다른 `seller_*` 칸과 같은 모양으로 `seller_order_windows: getSeller(...)?.order_windows ?? null` 한 키. 따로 조회·계산하지 않는다.
3. **저장 라우트(4곳, 전부 `normalizeScheduleForSave`)** — `undefined` = 무변경, `null`/빈 rules = 지움, 오류 = 400 `{success:false, message}`:
   - BG: `routes/brands-core.js`(delivery_zones 저장 옆 765-772 부근) + GET 응답(719·833 부근)에 `order_schedule`.
   - FG: `routes/foodcourts-core.js`(618-625 부근) + GET(577·681 부근).
   - 가입 공급업체 본인: `routes/supplier.js`(normalizeZonesForSave 쓰는 회사정보 저장) + GET.
   - 외부 업체: `routes/supplier-directory.js` 등록(1094-1128) · 수정(1198 `fields` 옆 — **같은 권한 검사를 그대로 탄다**) + 프로필 GET. **가입 공급업체(is_system_registered) 행은 구매자가 못 고친다** — 수정 라우트가 이미 막는 그대로 둘 것(새 우회 경로 만들지 않기).
4. **예상 배송일 기록(M-0 ⑧)** — `submitted_at` 을 찍는 3곳에서만, `expected_delivery_date` 가 비어 있을 때만:
   `utils/poOwnerApproval.js applySubmitGate` 의 두 `po.update({status:'submitted', submitted_at…})` · `routes/purchase-orders-approval.js:~133` 오너 승인.
   공용 함수 하나 `utils/orderSchedule.js stampExpectedDelivery(po, t)`(판매자 행을 `resolveSellers` 로 읽어 `expectedDeliveryAt(schedule, now)` → 있으면 같은 update 에 칸 하나 더). 승인 대기로 가는 갈래에서는 찍지 않는다(실제로 판매자에게 가는 순간 = 승인 순간이 기준). 실패해도 제출을 막지 않는다(try/catch → 기록 생략).
   ⚠ `poOwnerApproval.js` 는 승인 관문 파일 → `check-sensitive-diff` 가 걸면 Fable 게이트 1회 대상. 이 변경은 칸 1개 채우기뿐이고 상태·금액·통지 분기 무접촉이어야 한다(diff 로 대조).

### M-4. 화면
**공용 2개를 새로 만든다(로컬 styled 복제 금지):**
- `dev-frontend/src/utils/orderCutoff.ts` — `cutoffState(windows, nowMs, storeTz)` → `{ level, window, previous, minutesLeft } | null`.
  `next.cutoff_at <= now` 면 `following` 을 next 로 당겨 쓴다(재조회 없이). `level`:
  - `closing` — 남은 시간 ≤ 120분
  - `today` — 마감이 매장 시간대 기준 오늘(그 외 남은 시간 > 120분)
  - `upcoming` — 내일 이후
  - 덧붙임 `missedToday: boolean` — `previous.cutoff_at` 이 매장 시간대 기준 오늘이고 이미 지남.
- `dev-frontend/src/components/PurchaseOrders/OrderCutoffBadge.tsx` — 한 줄 표시(작은 글자, 아이콘·이모지 없음). 색(인라인 hex 대신 상수 한 곳):
  - `closing`: 글자 `#B91C1C`, 배경 `#FEE2E2`, 굵게 — «Order by today 3:00 PM · closes in 1h 20m · Delivery Tue 28 Oct»
  - `today`: 글자 `#B45309`, 배경 `#FEF3C7`, 굵게 — «Order by today 3:00 PM · Delivery Tue 28 Oct»
  - `upcoming`: 글자 `#475569`, 배경 없음 — «Next cutoff Thu 3:00 PM · Delivery Sat 1 Nov»
  - `missedToday` 이면 앞에 `#6B7280` 로 «Today's cutoff passed (3:00 PM) —» 를 붙이고 이어서 next 표시.
  - 시간 = `formatTime(cutoff_at, storeTimeZone)`, 요일·날짜 = 매장 시간대. 배송일은 날짜 문자열이라 `timeZone:'UTC'` 로 `Date.UTC(y,m-1,d)` 를 포맷(밀림 방지 — [[reference_tz_offset_ms_bug]]). `windows.timezone !== storeTimeZone` 일 때만 시간 뒤 «(Asia/Bangkok)» 처럼 판매자 시간대 이름.
  - 남은 시간 갱신: **페이지에 1분 interval 하나**, 배지는 `nowMs` prop 만 받는다(배지마다 타이머 금지).

**편집 — `dev-frontend/src/components/Common/OrderScheduleEditor.tsx`** (`DeliveryZonesEditor` 와 같은 자리·같은 모양): 규칙 줄 목록 + «Add cutoff» · 줄마다 ① 요일 칩 7개 + «Every day» 토글 ② 마감 시각(`<input type="time">`) ③ 배송: 고르기 `Not fixed / Same day / Next day / N–M days after / Every <요일>`(N–M 은 숫자 두 칸) ④ 줄 삭제(`IconButton`). 아래 «Times are in {{tz}}» 한 줄(새 행은 저장 후 표시). 줄마다 미리보기 한 줄(«Mon, Thu 3:00 PM → delivered Sat»). 붙이는 화면 5곳:
- `Supplier/SupplierCompanyInfoPage.tsx`(가입 공급업체 본인) · `BrandGeneral/BrandPaymentSettingsPage.tsx` · `FoodcourtGeneral/FoodcourtPaymentSettingsPage.tsx` — 배송 조건(배송비·지역) 묶음 바로 아래.
- `SupplierDirectory/SupplierDirectoryPage.tsx`(외부 업체 등록 창) · `SupplierProfilePage.tsx`(외부 업체 편집) — `delivery_policy` 칸 바로 위. 가입 공급업체 프로필에서는 **읽기 전용 요약**(편집기 대신 규칙 문장 목록).

**표시 — 발주하는 사람이 보는 곳:**
1. **발주하기 `NewPurchaseOrderPage.tsx` — 맨 위 요약 띠 «Order cutoffs»** (이번 기능의 중심). 불러온 재료 줄의 `available_sellers[].seller_order_windows` 에서 판매자별 1개로 모아:
   - 오늘 마감(`closing`·`today`·`missedToday`)인 판매자를 마감 시각 순 칩으로. `closing` 이 맨 앞. 칩 = 판매자 이름 + 배지 문구.
   - 오늘 마감이 없으면 «No order cutoffs today» 한 줄 + 가장 가까운 다음 마감 1개.
   - «All suppliers (N)» 펼침 → 일정이 있는 모든 판매자의 다음 마감·배송일 표(마감 시각 순). 일정 없는 판매자는 이 표에 넣지 않는다.
   - 일정 있는 판매자가 0이면 띠 자체를 그리지 않는다.
2. **장바구니 판매자 묶음 머리(~2680-2725)**: 판매자 이름 줄 바로 아래 `OrderCutoffBadge` 한 줄(배송비 줄들 위). 묶음 데이터에 `order_windows: seller.seller_order_windows ?? null` 을 추가(`terms` 밖 — 계산식 무관).
3. **발주 대기 `PurchaseOrderStagingPage.tsx`**: 카드 `POMeta` 아래 `OrderCutoffBadge`(`po.seller.order_windows`). 실제로 보내는 곳이 여기다.
   «Submit All» 확인 창: 오늘 마감이 이미 지난 판매자(`missedToday` 이고 next 가 오늘이 아님)가 있으면 목록으로 «{{seller}}: today's cutoff (3:00 PM) has passed — this goes to the next delivery ({{date}}).» — **경고만, 버튼은 그대로**.
4. **오너 승인 대기 목록**(OwnerPoTabs 승인 큐): 같은 배지. 오너가 늦게 승인하면 마감을 넘기는 실수가 여기서 난다.
5. 발주 상세·인쇄본: 기존 «Expected» 표시가 M-3 ④ 로 채워질 뿐, 새 표시 없음.
- **범위 밖(이번 아님)**: 재료 줄의 판매자 고르기 드롭다운에 마감 표시 · 판매자 «들어온 주문» 에 «마감 후 접수» 표시 · 정기 발주 실행 시각과 마감 맞추기 · 공휴일 예외 규칙(→ `delivery_policy` 글로) · 마감 후 발주 막기.

### M-5. i18n 키 (en → ko → zh → ms, `npm run i18n:verify`)
`purchaseOrders` 네임스페이스 `orderCutoff.*`:
`title`(Order cutoffs) · `noneToday`(No order cutoffs today) · `nearestNext`(Next: {{seller}} {{when}}) · `allSuppliers`(All suppliers ({{count}})) · `orderByToday`(Order by today {{time}}) · `closesIn`(closes in {{duration}}) · `durationHm`({{h}}h {{m}}m) · `durationM`({{m}}m) · `nextCutoff`(Next cutoff {{when}}) · `passedToday`(Today's cutoff passed ({{time}})) · `delivery`(Delivery {{date}}) · `deliveryRange`(Delivery {{from}}–{{to}}) · `tomorrow`(Tomorrow {{time}}) · `weekdayTime`({{weekday}} {{time}}) · `sellerTz`(({{tz}})) · `lateConfirmTitle`(Some cutoffs have passed) · `lateConfirmLine`({{seller}}: today's cutoff ({{time}}) has passed — this goes to the next delivery ({{date}}).) · 표 머리 `colSeller`·`colCutoff`·`colDelivery`.
`common` 네임스페이스 `orderSchedule.*`(편집기 — DeliveryZonesEditor 와 같은 곳):
`title`(Order cutoff & delivery days) · `help`(Staff see these when placing orders. Leave empty if the supplier has no fixed cutoff.) · `addRule`(Add cutoff) · `everyDay`(Every day) · `cutoffTime`(Cutoff time) · `delivery`(Delivery) · `deliveryNone`(Not fixed) · `deliverySameDay`(Same day) · `deliveryNextDay`(Next day) · `deliveryAfterDays`({{min}}–{{max}} days after) · `deliveryWeekday`(Every {{weekday}}) · `preview`({{days}} {{time}} → {{delivery}}) · `timezoneNote`(Times are in {{tz}}) · `removeRule` · `readonlyTitle`(Set by the supplier) · `errors.days`·`errors.time`·`errors.range`·`errors.duplicate`·`errors.tooMany`.
요일 이름: 기존 공용 요일 키가 있으면 재사용(grep 먼저), 없으면 `Intl.DateTimeFormat(locale,{weekday:'short', timeZone:'UTC'})` 를 고정 UTC 날짜에 — 새 요일 키를 만들지 않는다.

### M-6. 검증 사례 · 고장주입
**jest `dev-backend/tests/order-schedule.test.js`** (순수, tz=Asia/Kuala_Lumpur, now 는 고정 instant):
1. 매일 15:00, 익일 — 월 14:00 KL → next = 월 15:00(= 07:00Z), 배송 화. 
2. 경계 — 월 15:00:00 정각 → 지난 것(previous=월 15:00), next = 화 15:00.
3. 월·목 15:00 + 매주 토 — 월 → 토(같은 주) · 목 → 토 · 금 10:00 → next 다음 월, 배송 그다음 토.
4. 토 마감 + 매주 토 → 다음 주 토(+7, 같은 날 아님).
5. 1–2일 후, 금 마감 → from 토 · to 일.
6. 당일(min=max=0) → from=to=마감 날.
7. 12-31 마감 익일 → 다음 해 01-01.
8. 같은 요일 09:00·15:00 두 규칙, 월 10:00 → next 월 15:00, previous 월 09:00.
9. 일정 null·빈 rules·깨진 JSON → `orderWindows` = null, 던지지 않음.
10. 저장 검사 — 요일 7(범위 밖)·`25:00`·min>max·max 15·같은 요일+시각 중복·규칙 8개 → 각각 error. 요일 순서 섞임·중복 → 정렬·제거.
11. 시간대 — 같은 규칙을 `Asia/Bangkok` 으로 → cutoff_at 이 1시간 뒤(08:00Z).
12. `expectedDeliveryAt` — 마감 지난 시각으로 부르면 다음 마감의 배송일.

**health-check `inventory` 「판매자 발주 마감」 (데모 매장·데모 판매자만, 원본 먼저 저장 후 복원 — [[feedback_test_save_original_first]]):**
- O1 BG(데모 브랜드)·FG·가입 공급업체(데모 20) 각 저장 → GET 이 같은 값 · 잘못된 값 400.
- O2 외부 업체(데모 매장 등록) 저장·지우기(null) · **등록하지 않은 다른 매장 계정**으로 수정 → 거부(기존 권한 그대로).
- O3 가입 공급업체 행을 구매자가 고치려 하면 거부.
- O4 `GET /restaurants/:id/ingredients…`(발주 화면 데이터)에 `seller_order_windows.next.cutoff_at` 이 있고, `GET /purchase-orders?status=draft` 의 `seller.order_windows` 가 같은 값.
- O5 일정 있는 판매자로 발주 제출 → `expected_delivery_date` = `expectedDeliveryAt` 값 · 이미 값 있는 발주는 안 바뀜 · 오너 승인 매장은 제출 때 null, 승인 때 찍힘 · 일정 없는 판매자 → null 그대로.
**고장주입(반증 3건 — 주입 → 실패 확인 → 원복):**
- G1 `deliveryFor` weekday 를 «당일 포함»(`>=`)으로 → jest 4번 실패.
- G2 `resolveSellers` `attributes` 에서 `order_schedule` 빼기 → health-check O4 실패(pm2 restart 뒤 — [[feedback_fault_injection_is_mandatory]]).
- G3 `orderWindows` 가 tz 대신 서버 시계(UTC) 로 날짜를 자르게 → jest 1·11 실패.
**화면**: build 1회 후 `verify-all --full`(발주하기·발주 대기 mount) · 실브라우저로 데모 매장 38 발주하기에서 요약 띠·묶음 배지 3단계(closing/today/upcoming)와 `missedToday` 확인 — 시험 판매자 일정을 지금 시각 기준 +60분 / +5시간 / 내일 / −1시간 으로 맞춰 본다(화면에 보이는 시험 이름은 영어).
**가드**: `check-print-guard`(무접촉 확인) · `check-design-guard` · `timezone-check` · `check-sensitive-diff`(poOwnerApproval 접촉 → 대상이면 Fable 게이트 1회).

### M-7. 구현 파일 목록
- 백엔드 새 파일: `utils/orderSchedule.js` · `scripts/migrate-add-seller-order-schedule.js` · `tests/order-schedule.test.js`
- 백엔드 수정: `models/SupplierCompany.js`·`Brand.js`·`Foodcourt.js` · `scripts/migrations.registry.json` · `utils/sellerNames.js` · `routes/restaurants-ingredients.js` · `routes/brands-core.js` · `routes/foodcourts-core.js` · `routes/supplier.js` · `routes/supplier-directory.js` · `utils/poOwnerApproval.js`(칸 1개) · `routes/purchase-orders-approval.js`(칸 1개) · `scripts/health-check.js`
- 프론트 새 파일: `utils/orderCutoff.ts` · `components/PurchaseOrders/OrderCutoffBadge.tsx` · `components/Common/OrderScheduleEditor.tsx`
- 프론트 수정: `pages/PurchaseOrders/NewPurchaseOrderPage.tsx` · `PurchaseOrderStagingPage.tsx` · 오너 승인 큐 화면 · `Supplier/SupplierCompanyInfoPage.tsx` · `BrandGeneral/BrandPaymentSettingsPage.tsx` · `FoodcourtGeneral/FoodcourtPaymentSettingsPage.tsx` · `SupplierDirectory/SupplierDirectoryPage.tsx` · `SupplierProfilePage.tsx` · locales 4언어 `purchaseOrders.json`·`common.json`
- 🔒 인쇄 8파일·KDS 무접촉. `TRADE_STRUCTURE.md` 무변경(판매자 속성 1칸, 새 목록 없음).
- 설계와 다른 판단이 필요해지면 구현을 멈추고 Fable 에 다시 묻는다.

### M-8. 구현 기록 (2026-10-27 [Claude Code])
- 설계대로 구현. 설계와 다른 점(작은 것만):
  - 예상 배송일 함수 이름 `expectedDeliveryPatch(po, at)` — `po.update` 에 펼쳐 넣는 객체를 돌려준다(설계 `stampExpectedDelivery` 역할 그대로).
  - 오너 승인 대기 목록(`GET /purchase-orders/pending-approval`)은 판매자 이름만 펼쳐 내리는 응답이라 `seller_order_windows` 한 키를 같은 해석기 값으로 더했다.
  - 발주하기 요약 띠는 3천 줄 화면에 넣지 않고 `components/PurchaseOrders/OrderCutoffSummary.tsx` 로 뺐다(공용 배지·유틸 그대로 사용).
  - 고장주입 G3 은 «날짜를 UTC 로 자르기» 로는 안 잡힌다 — 앞뒤 3주를 펼쳐 시각순으로 고르는 구조라 기준일이 하루 밀려도 결과가 같다(무해). 실제 위험인 «마감 시각을 판매자 시간대 대신 UTC 로 계산» 으로 주입해 jest 6건 실패로 잡힘.
  - health-check O4·O5 는 첫 데모 매장(1)에 공급업체 20 연결이 없어 조용히 «건너뜀=통과» 하던 것을 G2 주입에서 발견 → 연결 있는 데모 매장을 직접 고르고, 없으면 실패로 바꿈.
- 외부 업체 «등록 창»(SupplierDirectoryPage 의 모달)은 v3.61 이후 여는 버튼이 없는 옛 창이다(편집기를 넣었지만 쓰이지 않음 · 해 없음). 실제 등록은 `Suppliers/AllSuppliersView.tsx` 빠른 등록 → 곧바로 업체 프로필로 넘어가 거기서 마감을 적는다. 옛 창 정리는 별도.
- 게이트 조건(실브라우저 못 연 화면): 오너 승인 대기·공급업체 회사정보(390)·푸드코트 결제 설정 열어 배지/편집기 보임·오류 0 확인(2026-10-27).
- 확인용 예시(데모만): 공급업체 20 = 월·목 15:00 → 매주 토 · 외부 업체 4019(Fresh Farms KL, 매장 38) = 매일 17:00 → 익일.

## 발주에 붙인 인보이스·영수증 — 다시 올리기 · 삭제 (2026-10-30 · [Claude Code] · 개발서버)
- Irene 원문: «영수증이나 인보이스를 업로드하면 재업로드 기능이 나와야 해. 그래서 재업로드하면 이전 거 그냥 삭제하면 될 것 같아. 삭제도 가능해야 하지 않아? 검토하고 적용해줘.»
- 대상 칸: 발주 `external_invoice_url`(외부 공급업체 인보이스) · `receipt_url`(이미 낸 돈의 영수증). 청구서 «결제 제출» 영수증 칸(`ReceiptUploadField`)은 제출 전 «바꾸기·지우기»가 이미 있어 그대로.
- 서버: `DELETE /api/purchase-orders/:id/upload-invoice` · `DELETE …/upload-receipt` — 칸만 비운다(대조·총액·결제 기록 그대로 · 2026-10-09 A-3 «파일은 증거, 숫자는 장부»). 없으면 400(`NO_INVOICE_FILE`·`NO_RECEIPT`) · 스코프는 올리기와 같은 `checkPOOwnership`.
- 옛 파일 치우기: 다시 올리거나 지우면 `utils/poUploadedFile.js` 가 디스크에서 지운다 — 첨부 폴더(`/uploads/attachments/`) 안(정규화 경로) + 다른 발주 인보이스·영수증 칸·청구서 영수증이 같은 주소를 안 쓸 때만. 실패해도 요청은 성공.
- 화면: 공용 `components/PurchaseOrders/PoFileManageModal.tsx`(열기·다시 올리기·삭제, 삭제는 창 안 한 번 더 확인) — 발주 목록 «영수증 보기»·«Invoice»(외부 인보이스) · 발주 상세 «Re-upload / delete». 청구서 창 `TradeInvoiceActions` 에 «Delete invoice file»(확인창). 호출은 `utils/poAttachment.ts` 하나. 오너는 발주 목록에서 열기만(청구서 창은 스코프로 올리기·삭제 가능 — 기존 A-1 과 같음).
- 검증: health-check invoice-actions A5(옛 파일 삭제·칸 비움·대조 유지·같이 쓰면 남김·400·401·폴더 밖 안 지움 · 고장주입 1 잡힘) · e2e `po-file-manage.spec.js` 2건×3회.
- Fable 게이트 정정(2026-10-30 · `.claude/fable-gate-20261030-po-file-delete.md`): 오너가 청구서 창에서 «Delete invoice file» 을 누르면 서버가 403 이었다 — `middleware/buyerScope.js OWNER_ACTING_ROUTES` 에 POST 만 있고 DELETE `upload-invoice` 가 없었다. DELETE 를 더했다(다시 올리기 = 옛 파일 삭제라 힘이 같다 · 영수증 떼기는 그대로 매장 몫 403). A5 가 오너 스코프 떼기 200 · 영수증 떼기 403 · 올리기 200 을 상시 검사. e2e 는 데모 발주가 원래 가리키던 파일 바이트를 되돌린다.

## 배송 완료 → 청구서 · 배송 완료 + 72시간 자동 완료 (2026-10-30 · Fable 설계 · [Claude Code] · 개발서버)
- Irene: «고객이 안받았다고 주문완료가 안되면 어떻게 해? 일정기간이 지나면 그냥 완료처리 되어야 해. 인보이스가 안나오잖아. 배송완료되면 인보이스 나와야 하는 거 아니야?» · 설계 `.claude/fable-design-20261030-po-auto-complete.md`
- **청구서 발행 시점 = «배송 완료»**: 판매자 `POST /seller-orders/:id/deliver` 와 택배 웹훅 delivered 가 커밋 뒤 `issueTradeInvoiceAfterCommit(po, { when: 'delivered' })`. 멱등이라 «주문 확정 시» 옵션·구매자 수령·자동 완료와 겹쳐도 1장. 외부(계정 없는) 업체는 delivered 가 없어 그대로 수령 때. 설정값 `invoice_trigger` 는 그대로, 문구만 «Order is delivered or received (default)».
- **자동 완료**: `services/poAutoReceiveService.js`(`AUTO_RECEIVE_HOURS = 72` 한 곳) + `poAutoReceiveScheduler.js`(매시 5분 · SchedulerRun `po_auto_receive_hourly`). `delivered` 인 채 배송 완료(추적 이벤트 delivered 마지막 at) + 72h 지나면 행 잠금 + 상태 재확인 뒤 `markAllReceived(…, trackingSource:'auto_receive')` — 구매자 손 수령과 같은 재고 숫자. received 이벤트 note «Auto-completed …», `source:'auto_receive'`. 커밋 뒤 청구서 안전망 + 알림(판매자 buyer_received auto · 구매자 «자동 완료됐고 재고 들어갔다, 문제 있으면 반품»).
- 대상 아님: shipped/in_transit(판매자가 배송 완료 안 누름) · partial_received · 취소 · 외부 업체. 자동 완료 뒤에도 불량 보고·반품(크레딧 노트)·결제 그대로. 옛 delivered 데이터도 같은 규칙(배포 뒤 첫 실행에 완료).
- 화면: 응답 `auto_receive_at`(서버 계산) — 판매자 받은 주문 목록·상세 «Auto-completes …», 구매자 발주 목록·상세 진행 단계 «Confirm by … — completes automatically after». 배송 완료 메일에 «… 까지 확인 없으면 자동 완료» 한 문장.
- 검사: health-check inventory AC1~AC4(+동시 실행) · 고장주입 3건(청구서 호출 제거 / 잠근 뒤 재확인 제거 / 상수 0) 모두 잡힘.

## 브랜드 재고 부족 안내·막기 설정 · 아침 재고 알림 (2026-11-03 · Fable 설계 · [Claude Code] · 개발서버)
- Irene: «재고 부족한 거 주문들어오면 브랜드제너럴에서 관리를 하게 해줘. 재고없음 표시되서 문제 인지하게. 그리고 막을지 안막을지는 설정으로 … 재고관리 관련 설정 어딘가에 같이 묶어서 알기 쉽게» · Q2 «앱 알림+푸시만». 설계 `.claude/fable-design-20261103-stock-foresight-phase2.md`(1단계 발주 전망은 `.claude/fable-design-20261103-stock-foresight-oneclick-po.md`).
- **가용량 단일 함수** `dev-backend/utils/sellerStockPool.js`: 브랜드가 받아 두고 안 보낸 줄(`OPEN_OUTBOUND_STATUSES` · `shipped_at IS NULL`)을 **접수 순**(submitted_at)으로 재고에 배정 → 줄별 `short_units`·`available_units` · 다 배정한 뒤 남은 양(pool). 프로덕트→재고 환산은 출고 차감과 같은 갈래(레시피 Σ · 다이렉트 `directDeductConversion` · 자체 재고 `brand_products.current_stock` · 주문제작·서비스 안 셈). 1단계 `reorderMath.committedOutboundBrand` 도 이 줄 조회를 쓴다(같은 숫자).
- **보이는 곳(같은 숫자)**: 매장 발주 화면 카탈로그·내 재고 공급처 줄·장바구니 `seller_stock`(«Brand stock: N left» / «Out at brand …») · BG 받은 주문 목록 «Stock short · N item(s)»·상세 «Available now N · short M»·위 한 줄(`/seller-orders/stats` `stock_short`)·발송 창 안내 · BG 재고 화면 띠(1단계).
- **설정 한 창** `brands.operation_settings.stock = { short_order_policy: warn|block, morning_alert:{enabled,hour}, include_soon_default }` — 읽기 `utils/brandStockPolicy.js`(모르면 warn · 알림 켬 07시 · false) · `GET/PUT /api/brands/:brandId/stock-settings`(`routes/brand-stock-settings.js` · GET=BG·BM·SA, PUT=BG·SA · 범위 밖 404 · 행 잠금으로 stock 칸만 · 같은 주인 브랜드 전부 같은 값 · ActivityLog `brand_stock_settings`). 화면 = BG 재고 «Stock settings» 버튼 → `StockSettingsModal`.
- **막기(block)**: 보내는 순간만 400 `BRAND_STOCK_SHORT`(`assertLinesWithinBrandStock`) — `submitDraftInTx`(submit·정기 발주) · bulk auto-submit · mark-sent-external 3곳. 담기(`createPurchaseOrderCore`)·출고·오너 승인 뒤·판매자 대리주문에는 없다. 정기 발주가 걸리면 그 회차 failed(기존 규칙대로 연속 실패 시 일시정지). 화면 문구 `utils/unitConversion.ts brandStockShortText`(대기·상세 화면).
- **아침 알림**: `services/brandStockAlertService.runDue` + `brandStockAlertScheduler`(매 정각) — 브랜드 시간대 설정 시각 이후, 품절+지금 발주 > 0 일 때만, 관리자 전원(`getBrandManagerIds`)에게 `sendPushToUser`(앱 안 토스트+OS 푸시) · 카테고리 `inventory_low`(Brand Manager 추가) · 하루 1번 = push_logs 로 판정 · 메일 없음 · `SchedulerRun 'brand_stock_alert_hourly'`. **운영 배포 뒤 첫 07:00 부터 켜진다** — 끄기: 재고 › Stock settings 또는 Notifications › Low Stock Alert.
- 함께: 대시보드 `inventory/reorder-suggestions` 리드타임 = `leadTimeFor(품목, 우선 연결)`(발주 제안과 같은 규칙).
- 검증: jest `tests/seller-stock-pool.test.js`(A~G) · health-check inventory «재고 전망 2단계» ⑦(가용량=배지=안내=약속한 양) · ⑧⑩(설정·막기·403/404·다른 칸 보존) · ⑨(아침 알림 하루 1번·꺼짐·이른 시각) · 고장주입 3/3.
- 남은 손질: brand_id 가 비어 있는 «소유만 한» BG 계정은 재고 설정 버튼이 안 보인다(라우트 `applies_to` 로 고칠 수 있음).

## 발주 기록에 «누가» — by_user_id · by_name (2026-12-15 · [Claude Code] · 개발서버 · Fable gate PASS)
Irene «발주할 때도 스탭들 이름 표시되게 해줘 … 히스토리 단계변경 취소 등 다 찾아줘».
- **한 곳**: `services/poRealtimeService.actorFields(user)` → `{ by_user_id, by_name }`(이름 = full_name → username · **이메일 안 씀** — 기록을 거래 상대도 본다). `appendTrackingEvent` 의 5번째 인자(eventFields)로 넘긴다.
- **사람이 누른 동작만**: 보내기(`applySubmitGate` 가 actor 로 감쌈 — submit·mark-sent-external·직접 구매·bulk) · 구매자 취소·받기(`markAllReceived` — `auto_receive` 제외)·배송 표시·가격 새로고침·수정(+`applyBuyerAmendGate`) · 오너 승인·반려·승인 취소 · 판매자 확인·출고·배송·거절·취소·수정·정정·대신 주문·추적 수정 · 반품·환불(`poRefund`·`poReturnDeduction` history 포함).
- **넣지 않음**: 운송사 웹훅 · 자동 수령 · 정기 발주 · 자동 메일 — 사람이 없으니 이름 없음이 맞다. 옛 기록 백필 없음(저장 안 됨).
- API: `GET /purchase-orders`(목록 · 한 쿼리)·`/:id` 에 `created_by_name`. 화면: 목록 발주번호 아래 «by 이름» · 상세 단계 표 «by 이름»(그 단계의 **마지막** 사람 — 오너 승인 발주는 Submitted 칸에 오너) · 기록 목록(`DeliveryTimeline`) 모든 줄 « · 이름».
- 재고 입출고 이력(`GET /restaurants/:id/inventory/transactions` · `/product-ingredients/transactions`)에 `created_by_name`(`utils/userDisplayNames` 한 쿼리) · 이력 화면 «by 이름».
- 한계: full_name 이 빈 계정은 번호만 남음(`req.user` 에 username 이 없음 · auth.js 는 이번에 안 건드림).
- 남은 것(따로 한 건 · 🔒 orders-crud.js): 매장 주문 할인 적용·주문 합치기에 주문 동작 기록(`logOrderAction`) 없음.
- 검증: 실호출 13/13(만들기·보내기·취소·판매자 확인·취소·목록·재고 이력) · 고장주입(actorFields 비움 → 4건 실패) · e2e `po-actor-names.spec.js` 3회 연속.

> ✅ **2026-11-17 반품 개편(Fable 설계+게이트 PASS · 개발)**: 반품 승인 = 거래 청구서에서 금액을 바로 뺀다(음수 요금 줄 · Credit Note 안 만듦) · 발주 «낼 금액» = 발주액(또는 대조 청구액) − `returned_amount` · 결제된 주문은 반품 신청·승인 불가(`utils/poAmend.returnMoneyBlock`) · 판매자가 직접 반품(줄·주문 전체)도 넣는다. 상세 `SELLER_ORDER_MANAGEMENT_SYSTEM.md` «반품 — 판매자 직접 반품 · 금액 차감 · 결제 막기».
