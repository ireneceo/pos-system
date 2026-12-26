# Design 4: Seller Order Management & Trade Invoice

> **Created:** 2026-04-07
> **Status:** Design Confirmed (verified 2026-04-07)
> **Scale:** Large
> **Dependency:** Design 3 (Purchase Order & Receiving)
> **Parent:** Supply Chain System (docs/SUPPLY_CHAIN_SYSTEM_OVERVIEW.md)

---

## 1. Purpose

판매자(SA, Brand, Foodcourt, Supplier)가 수신한 발주를 처리하고, 거래 인보이스를 발행한다. 구매자는 수신 인보이스를 확인하고 결제한다.

---

## 2. Current State

### 기존 활용

| 항목 | 위치 | 활용 |
|------|------|------|
| LiveOrders UI 패턴 | pages/LiveOrders/ | 주문 관리 UI 참고 (상태 탭, 통계 바, 실시간) |
| Invoice 모델 + CRUD | models/Invoice.js, routes/invoices.js | 거래 인보이스에 **기존 Invoice 모델 재사용** |
| InvoiceItem 모델 | models/InvoiceItem.js | PO 항목을 인보이스 항목으로 변환 |
| Invoice 넘버링 | invoices.js:39-82 | 기존 generateInvoiceNumber() 재사용 |
| Invoice 이메일 | invoices.js:2955-3095 | 기존 sendIssuerEmail 패턴 재사용 |
| Invoice 결제 흐름 | invoices.js:2477-2742 | submit-payment → confirm/reject 흐름 그대로 |
| NOTIFICATION_CATEGORIES | notification-settings.js | 신규 카테고리 추가 |
| Socket.IO /orders | LiveOrders | 참고만 (PO는 실시간 필수 아님) |

### 필요한 변경

| 항목 | 변경 |
|------|------|
| Invoice.issuer_type ENUM | 'supplier' 추가 |
| Invoice.payer_type ENUM | 변경 없음 ('brand_manager', 'foodcourt_manager', 'restaurant' 이미 있음) |
| InvoiceCategory | 'trade' 카테고리 추가 |
| NOTIFICATION_CATEGORIES | 'trade_invoice_created', 'trade_invoice_paid' 추가 |

---

## 3. 역할별 주문 관리 특성

| | System Admin | Brand General | Foodcourt General | Supplier |
|--|:-----------:|:------------:|:-----------------:|:--------:|
| **고객** | 전체 자동 | 자기 브랜드 자동 | 자기 입점 자동 | 계약 고객 |
| **상품 성격** | 장비+소모품 | 식자재+원재료 | 식자재+소모품 | 전문 공급 |
| **주문 빈도** | 낮음 (비정기) | 중간 (주 1-2회) | 중간 (주 1-2회) | 높음 (매일) |
| **결제 조건** | 주문별 즉시 | 브랜드 정책 | 푸드코트 정책 | 고객별 개별 설정 |
| **인보이스 주기** | 즉시 | 즉시 or 월 SOA | 즉시 or 월 SOA | 고객별 (Immediate/Monthly SOA) |
| **배송 추적** | O (장비 배송) | X (내부 분배) | X (내부 분배) | O (외부 배송) |

> ⚠ 2026-11-05 고침: 위 «X (내부 분배)» 는 옛말이다. 2026-09-01(Q6)부터 브랜드·푸드코트도 «보내기» 를 쓰고(재고가 그때 빠짐), 2026-10-08 품목별 발송 표시, 2026-11-05 «주문 준비 보드» 가 붙었다 — 아래 «주문 준비 보드» 절.

### 결제 조건 설정 주체

| 판매자 | 결제 조건 설정 |
|--------|:----------:|
| System Admin | SA가 전역 설정 (기본: Immediate) |
| Brand General | Brand가 브랜드 정책으로 설정 (전 레스토랑 동일) |
| Foodcourt General | Foodcourt가 정책 설정 (전 입점 동일) |
| Supplier | 고객별 개별 설정 (SupplierContract.payment_terms/invoice_cycle — 설계 2) |

---

## 4. PO 상태 전환 (판매자 측)

설계 3에서 구매자가 PO를 Submitted하면, 판매자가 나머지를 처리:

```
[구매자]                    [판매자]
Draft → Submitted ───────→  New Order 수신
                             │
                             ├─ [Confirm] → Confirmed (출고 준비)
                             │
                             ├─ [Ship] → Shipped (배송 시작)
                             │              + tracking info (optional)
                             │
                             ├─ [구매자 Receive] → Received
                             │    → 인보이스 자동 발행 트리거
                             │
                             └─ [Reject/Cancel] → Cancelled
                                  + 사유 입력
```

**인보이스 발행 시점:** PO status가 'received'로 변경될 때 자동 발행.
- 구매자가 [Receive]하면 → purchaseOrderService에서 invoice 자동 생성
- 판매자가 수동으로 발행하는 게 아님

---

## 5. Trade Invoice 구조

### 5-1. 기존 Invoice 모델 재사용

**새 모델 생성 안 함.** 기존 Invoice + InvoiceItem 그대로 사용.

```
Invoice 생성 시:
  type: 'automatic' (PO 기반 자동)
  invoice_category: 'trade'
  category_display_name: 'Purchase Order'

  issuer_type: 'supplier' | 'brand' | 'foodcourt' | 'system_admin'
  issuer_id: seller_entity_id

  payer_type: 결정 로직 →
    구매자가 Restaurant → 'restaurant'
    구매자가 Brand → 'brand_manager'
    구매자가 Foodcourt → 'foodcourt_manager'
  payer_id: buyer_id

  restaurant_id: 구매자가 Restaurant이면 restaurant.id, 아니면 null

  currency: PO의 currency
  total_amount: PO의 total_amount
  due_date: 결제 조건에 따라 계산
    Immediate → 발행일 + 7일
    Monthly SOA → 익월 payment_due_day

  notes: "Purchase Order: PO-260407001"
  custom_description: "Supply order delivery"
```

**InvoiceItem 생성 (PO 항목 기반):**
```
PO의 각 PurchaseOrderItem → InvoiceItem:
  item_type: 'product'
  description: "{product_name} × {quantity} {unit}"
  calculation_method: 'fixed'
  fixed_amount: total_price (quantity × unit_price)
  calculated_amount: total_price
  tax_rate: 0 (기본, 설정에 따라)
  tax_amount: 0
  total_amount: total_price
```

### 5-2. Invoice 넘버링

기존 패턴 확장:
```
System Admin:  INV-YYMMDDNNN     (기존)
Brand:         INV-BR{id}YYMMDDNNN  (기존)
Foodcourt:     INV-FC{id}YYMMDDNNN  (기존)
Supplier:      INV-SP{id}YYMMDDNNN  (신규)
```

기존 `generateInvoiceNumber(issuerType, issuerId)` 함수에 'supplier' 분기 추가.

### 5-3. Invoice.issuer_type ENUM 변경

```
기존: 'system_admin' | 'brand' | 'foodcourt'
변경: 'system_admin' | 'brand' | 'foodcourt' | 'supplier'
```

이 1개 ENUM 변경이 기존 Invoice 시스템에 영향:
- 기존 쿼리: `WHERE issuer_type = 'system_admin'` → 'supplier' 반환 안 함 → **영향 없음**
- 기존 인보이스 목록 페이지: issuer_type별 필터링 → 'supplier' 추가 시 Supplier 인보이스도 표시 가능
- **주의:** 기존 BrandInvoicesPage 등에서 issuer_type 필터링이 정확한지 확인 필요

---

## 6. SOA (Statement of Account)

### 6-1. SOA = 별도 모델 아님

SOA는 **기존 Invoice 테이블의 필터링 뷰 + 이메일 안내**:

```
SOA 조회 API:
  GET /api/invoices/soa?issuer_type=supplier&issuer_id=5&customer_type=restaurant&customer_id=10&month=2026-04

  → WHERE:
    issuer_type = 'supplier'
    issuer_id = 5
    (payer_type = 'restaurant' AND restaurant_id = 10)
    invoice_category = 'trade'
    status IN ('pending_payment', 'payment_submitted', 'overdue')
    billing_period 또는 issued_at이 2026-04 범위

  → 반환:
    {
      period: "2026-04",
      customer: "Kim's Cafe",
      invoices: [...미결 인보이스 목록],
      total_outstanding: 2450.00,
      due_date: "2026-05-15",
      currency: "MYR"
    }
```

### 6-2. SOA 월말 자동 발송

```
invoiceScheduler에 cron 추가 (매월 말일 또는 1일):
  → invoice_cycle = 'monthly_soa'인 SupplierContract 조회
  → 각 계약의 해당 월 미결 인보이스 집계
  → SOA 이메일 발송 (구매자에게)
  → 이메일 내용: 인보이스 목록 + 총 미결 금액 + 결제 링크
```

### 6-3. SOA 페이지 (구매자 측)

```
┌──────────────────────────────────────────────────────────────┐
│  Statement of Account                                         │
│  ABC Supplies — April 2026                                   │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  Total Outstanding: RM 2,450.00                              │
│  Due Date: May 15, 2026                                      │
│  Payment Terms: Net 30                                        │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ □ Invoice       Date       PO           Amount  Status │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ ✓ INV-SP5260401 04/01  PO-260401001  RM 877.60  Due  │   │
│  │ ✓ INV-SP5260408 04/08  PO-260408002  RM 650.00  Due  │   │
│  │ ✓ INV-SP5260415 04/15  PO-260415001  RM 922.40  Due  │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  Selected: 3 invoices  Total: RM 2,450.00                    │
│                                                               │
│  [Pay Selected]  [Pay All]                                    │
│                                                               │
│  ※ 개별 체크 → [Pay Selected] 선택 결제                        │
│  ※ [Pay All] 전체 일괄 결제                                    │
│  ※ 결제 흐름: 기존 Invoice 결제 흐름 재사용                      │
│    (submit-payment → confirm/reject)                          │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

---

## 7. 화면 설계

### 7-1. Seller Order Management (판매자 공통 — LiveOrders 참고)

```
┌──────────────────────────────────────────────────────────────┐
│  Order Management                                             │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  [All] [New (3)] [Confirmed] [Shipped] [Delivered] [Cancelled]│
│                                                               │
│  Search: [________]  Customer: [All ▾]  Period: [This Month] │
│                                                               │
│  ── Stats Bar ──                                              │
│  New: 3 │ Processing: 5 │ This Month: RM 45,200 │ Avg: RM 890│
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ PO Number     Customer      Items  Amount  Status      │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ PO-260407001  Kim's Cafe    5      1,250   New        │   │
│  │               Restaurant    ordered 2h ago             │   │
│  │                              [Confirm] [Reject]        │   │
│  │                                                         │   │
│  │ PO-260406003  Seoul BBQ Br  8      2,100   Confirmed  │   │
│  │               Brand         confirmed yesterday        │   │
│  │                              [Ship]                     │   │
│  │                                                         │   │
│  │ PO-260405002  FC Central    3        680   Shipped     │   │
│  │               Foodcourt     shipped 04/06              │   │
│  │                              (awaiting delivery)        │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

**상태 탭 (PO status 기준):**

| Tab | PO Status | 판매자 Action |
|-----|-----------|:----------:|
| New | submitted | [Confirm] [Reject] |
| Confirmed | confirmed | [Ship] (SA/Supplier만) |
| Shipped | shipped | (구매자 수령 대기) |
| Delivered | received | (완료 — 인보이스 발행됨) |
| Cancelled | cancelled | (취소됨) |

~~Brand/Foodcourt는 [Ship] 없음~~ — **옛말(2026-11-05 고침).** 지금은 모든 판매자가 [Ship] 을 쓴다(2026-09-01 Q6 · 재고 차감 시점). 구매자는 보내기 전에도 바로 Receive 할 수 있다(공급업체 판매 발주의 실사용 경로).

**Stats Bar:**

| 판매자 | 표시 항목 |
|--------|---------|
| 공통 | New orders, Processing (confirmed+shipped), This month revenue, Avg order |
| Supplier 추가 | Outstanding invoices, Credit used |

### 7-2. Order Detail (판매자)

```
┌──────────────────────────────────────────────────────────────┐
│  ← Back to Orders                                             │
│                                                               │
│  PO-260407001                              Status: New       │
│  Customer: Kim's Cafe (Restaurant)                            │
│  Ordered: 2026-04-07                                          │
│  Expected: 2026-04-09                                         │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ Product          Qty    Unit   Price    Total          │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ Chicken Breast   35     kg     12.50    437.50        │   │
│  │ Salmon Fillet     8     kg     45.00    360.00        │   │
│  │ Soy Sauce         9     bottle  8.90     80.10        │   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │                              Total      877.60        │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  Customer Notes: Fresh delivery preferred                     │
│                                                               │
│  (New)       [Confirm Order]  [Reject]                        │
│  (Confirmed) [Mark as Shipped]  (SA/Supplier만)               │
│  (Delivered) Invoice: INV-SP5260407 [View Invoice]            │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 7-3. Trade Invoices 목록 (판매자 — 발행한 인보이스)

```
┌──────────────────────────────────────────────────────────────┐
│  Trade Invoices                                               │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  [All] [Pending] [Submitted] [Paid] [Overdue]                │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ Invoice         Customer     PO           Amount Status│   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ INV-SP5260407   Kim's Cafe   PO-260407001 877.60 Pending│  │
│  │ INV-SP5260401   Kim's Cafe   PO-260401001 650.00 Paid  │   │
│  │ INV-SP5260408   Seoul BBQ    PO-260408002 2,100  Pending│  │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  ※ 기존 Invoice 목록 UI 패턴 재사용                             │
│  ※ 필터: invoice_category = 'trade' AND issuer_type/id = 나    │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 7-4. Purchase Invoices (구매자 — 수신한 인보이스)

```
┌──────────────────────────────────────────────────────────────┐
│  Purchase Invoices                                            │
├──────────────────────────────────────────────────────────────┤
│                                                               │
│  [All] [Pending] [Submitted] [Paid] [Overdue]                │
│                                                               │
│  Supplier: [All ▾]   Period: [This Month]                    │
│                                                               │
│  ┌────────────────────────────────────────────────────────┐   │
│  │ Invoice         Supplier      PO          Amount Status│   │
│  │ ─────────────────────────────────────────────────────  │   │
│  │ INV-SP5260407   ABC Supplies  PO-260407001 877.60 Due │   │
│  │ INV-BR6260405   Seoul Brand   PO-260405001 450.00 Paid│   │
│  │ INV-260403001   Purple POS    PO-260403001 120.00 Due │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                               │
│  [View SOA by Supplier]                                       │
│                                                               │
│  ※ 기존 Invoice 결제 흐름 재사용                                │
│  ※ 필터: invoice_category = 'trade' AND payer = 나             │
│                                                               │
└──────────────────────────────────────────────────────────────┘
```

### 7-5. 사이드바 메뉴

```
[System Admin]
  ...
  ── Sales ──                 ← NEW 섹션
  Sales Orders               ← NEW (수신 PO 관리)
  Trade Invoices             ← NEW (발행 인보이스)
  ...

[Brand General]
  ...
  ── Sales ──                 ← NEW
  Sales Orders               ← NEW
  Trade Invoices             ← NEW
  ...

[Foodcourt General]
  ...
  ── Sales ──                 ← NEW
  Sales Orders               ← NEW
  Trade Invoices             ← NEW
  ...

[Supplier Admin]
  Dashboard
  ── Products ──
  Products
  ── Inventory ──
  Inventory
  ── Customers ──            (설계 2)
  Contract Requests
  Customers
  ── Sales ──                ← NEW
  Sales Orders              ← NEW
  Trade Invoices            ← NEW
  ── Account ──
  Company Info
  Profile

[구매자 — Restaurant / Brand(구매) / Foodcourt(구매)]
  ...
  ── Procurement ──
  My Suppliers               (설계 2)
  Supplier Directory         (설계 2)
  Purchase Orders            (설계 3)
  Purchase Invoices          ← NEW
  ...
```

---

## 8. Technical Design

### 8-1. Model Changes

**Invoice.js:**
```
issuer_type ENUM: 'system_admin' | 'brand' | 'foodcourt' | 'supplier' (add 'supplier')
```

**InvoiceCategory (DB seed):**
```
INSERT: { code: 'trade', name: 'Trade Invoice', is_system: true }
```

### 8-2. Invoice 자동 발행 로직

```javascript
// purchaseOrderService.js에 추가 (PO received 시 호출)

async function createTradeInvoice(purchaseOrder) {
  // 1. PO 정보로 Invoice 데이터 구성
  const invoiceData = {
    type: 'automatic',
    invoice_category: 'trade',
    category_display_name: 'Purchase Order',
    
    issuer_type: mapSellerType(po.seller_type),  // 'supplier' | 'brand' | 'foodcourt' | 'system_admin'
    issuer_id: po.seller_entity_id,
    
    payer_type: mapBuyerToPayer(po.buyer_type),  // 'restaurant' | 'brand_manager' | 'foodcourt_manager'
    payer_id: po.buyer_id,
    restaurant_id: po.buyer_type === 'restaurant' ? po.buyer_id : null,
    
    total_amount: po.total_amount,
    currency: po.currency,
    due_date: calculateDueDate(po),  // 결제 조건에 따라
    
    status: 'pending_payment',
    notes: `Purchase Order: ${po.order_number}`,
    issued_by: 0,  // system-generated
    issued_at: new Date()
  };
  
  // 2. 기존 generateInvoiceNumber 재사용
  invoiceData.invoice_number = await generateInvoiceNumber(
    invoiceData.issuer_type, invoiceData.issuer_id
  );
  
  // 3. Invoice + InvoiceItems 생성
  const invoice = await Invoice.create(invoiceData);
  
  for (const item of po.items) {
    await InvoiceItem.create({
      invoice_id: invoice.id,
      item_type: 'product',
      description: `${item.product_name} × ${item.quantity} ${item.unit}`,
      calculation_method: 'fixed',
      fixed_amount: item.total_price,
      calculated_amount: item.total_price,
      total_amount: item.total_price
    });
  }
  
  // 4. PO에 invoice_id 연결
  await purchaseOrder.update({ invoice_id: invoice.id });
  
  // 5. 구매자에게 알림
  sendNotification(buyerUserId, 'trade_invoice_created', emailContent);
  
  return invoice;
}
```

### 8-3. Due Date 계산

```javascript
function calculateDueDate(purchaseOrder) {
  const now = new Date();
  
  // Supplier → 고객별 설정 (SupplierContract)
  if (po.seller_type === 'supplier') {
    const contract = await SupplierContract.findOne({
      where: { supplier_company_id: po.seller_entity_id, customer_type: po.buyer_type, customer_id: po.buyer_id, status: 'active' }
    });
    
    if (contract.invoice_cycle === 'monthly_soa') {
      // 익월 payment_due_day
      const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, contract.payment_due_day);
      return nextMonth;
    }
    // Immediate: payment_terms 기반 (Net 30 → 30일 후)
    const days = parsePaymentTermsDays(contract.payment_terms); // COD=0, Net15=15, Net30=30, Net60=60
    return addDays(now, days || 7);
  }
  
  // SA/Brand/Foodcourt → 기본 7일
  return addDays(now, 7);
}
```

### 8-4. SOA 월말 발송

```javascript
// invoiceScheduler.js에 cron 추가
// 매월 1일 오전 3시 실행

async function generateMonthlySoaEmails() {
  // monthly_soa인 SupplierContract 조회
  const contracts = await SupplierContract.findAll({
    where: { invoice_cycle: 'monthly_soa', status: 'active' }
  });
  
  for (const contract of contracts) {
    // 전월 미결 인보이스 조회
    const invoices = await Invoice.findAll({
      where: {
        issuer_type: 'supplier',
        issuer_id: contract.supplier_company_id,
        invoice_category: 'trade',
        // payer 매칭
        status: { [Op.in]: ['pending_payment', 'overdue'] },
        issued_at: { [Op.gte]: prevMonthStart, [Op.lt]: thisMonthStart }
      }
    });
    
    if (invoices.length === 0) continue;
    
    // SOA 이메일 발송
    const total = invoices.reduce((sum, inv) => sum + inv.total_amount, 0);
    await sendNotification(buyerUserId, 'soa_generated', {
      subject: `Statement of Account — ${supplierName} — ${monthLabel}`,
      html: soaEmailTemplate(invoices, total, dueDate, paymentLink)
    });
  }
}
```

### 8-5. API Endpoints

**판매자 주문 관리:**
```
GET  /api/seller-orders                    내 수신 PO 목록 (seller 기준)
     ?status=&customer=&period=
GET  /api/seller-orders/:poId              PO 상세 (판매자 뷰)
PUT  /api/seller-orders/:poId/confirm      Submitted → Confirmed
PUT  /api/seller-orders/:poId/ship         Confirmed → Shipped (tracking info optional)
PUT  /api/seller-orders/:poId/reject       Submitted → Cancelled (사유 필수)
```

**거래 인보이스 (판매자 — 기존 invoices.js 활용):**
```
GET  /api/invoices?invoice_category=trade&issuer_type=supplier&issuer_id=X
     → 기존 Invoice 목록 API에 필터 추가만
     → 신규 엔드포인트 불필요
```

**구매 인보이스 (구매자):**
```
GET  /api/invoices/purchase
     → invoice_category = 'trade' AND payer = 나
     → 또는 기존 /api/invoices?invoice_category=trade 필터

GET  /api/invoices/soa
     ?issuer_type=supplier&issuer_id=X&month=2026-04
     → SOA 뷰 (미결 인보이스 목록 + 총액)
```

**결제 (기존 엔드포인트 그대로):**
```
POST /api/invoices/:id/submit-payment      (기존)
POST /api/invoices/:id/confirm-payment     (기존)
POST /api/invoices/:id/reject-payment      (기존)
```

### 8-6. Existing Code Changes

| File | Change | Risk |
|------|--------|:----:|
| **Invoice.js** | issuer_type ENUM에 'supplier' 추가 | Low |
| **invoices.js** | generateInvoiceNumber에 'supplier' → 'SP' prefix 분기 | Low |
| **invoiceScheduler.js** | SOA 월말 cron 추가 | Low |
| **notification-settings.js** | NOTIFICATION_CATEGORIES에 2개 추가 | Low |
| **MainLayout.tsx** | 판매자 4역할에 Sales 섹션 + 구매자 3역할에 Purchase Invoices | Low |
| **AuthContext.tsx** | ROLE_ROUTES에 seller-orders, purchase invoices 추가 | Low |
| **App.tsx** | 라우트 추가 | Low |
| **ProtectedRoute.tsx** | 라우트 추가 | Low |
| **server.js** | seller-orders 라우트 등록 | Low |
| **purchaseOrderService.js** (설계 3) | createTradeInvoice 로직 추가 | Low |

**변경 없음:** 기존 Invoice CRUD, 결제 흐름, 이메일 발송, InvoiceItem

### 8-7. New Files

```
Backend:
  routes/seller-orders.js              (판매자 주문 관리 API)

Frontend:
  pages/Sales/SellerOrdersPage.tsx      (판매자 공통 — 역할별 분기 내부)
  pages/Sales/SellerOrderDetailPage.tsx
  pages/Sales/TradeInvoicesPage.tsx      (판매자 발행 인보이스 — 기존 Invoice UI 패턴)
  pages/Procurement/PurchaseInvoicesPage.tsx  (구매자 수신 인보이스)
  pages/Procurement/SoaPage.tsx              (SOA 뷰 + 일괄 결제)
```

---

## 9. Conflict Prevention

### Conflict 1: Invoice.issuer_type 'supplier' 추가
- 기존 쿼리: `WHERE issuer_type = 'system_admin'` 등 → 'supplier' 반환 안 함 → **영향 없음**
- 기존 인보이스 목록: `WHERE issuer_type = 'brand'` → Supplier 인보이스 미포함 → **영향 없음**
- generateInvoiceNumber: switch/if 분기에 'supplier' case 추가 → 기존 case 영향 없음

### Conflict 2: 기존 Invoice 결제 흐름과 Trade Invoice
- Trade Invoice도 같은 결제 흐름 (submit → confirm/reject)
- **완전히 동일한 API 사용** — 신규 엔드포인트 불필요
- invoice_category로 구분 가능 (기존: 'service'/'subscription', 신규: 'trade')

### Conflict 3: SOA cron과 기존 invoiceScheduler cron
- 기존: 매일 2AM (구독 인보이스)
- 신규: 매월 1일 3AM (SOA 발송)
- **시간 다름, 충돌 없음**

### Conflict 4: 기존 Invoice 목록 페이지에 Trade Invoice 혼입
- 기존 BrandInvoicesPage: `WHERE issuer_type = 'brand'` → Brand가 발행한 거래 인보이스도 포함됨
- **의도된 동작:** Brand가 발행한 인보이스는 구독이든 거래든 보여야 함
- invoice_category 필터 추가로 구분 가능 → 탭으로 "Subscription" / "Trade" 분리 가능 (선택)

---

## 10. Edge Cases

| Situation | Handling |
|-----------|---------|
| PO 부분 수령 → 인보이스 | 수령된 부분만 인보이스 발행. 나머지 수령 시 추가 인보이스 |
| PO 취소 후 이미 발행된 인보이스 | 인보이스 status: cancelled 처리 |
| SOA 기간에 인보이스 0건 | SOA 이메일 미발송 |
| 구매자가 SOA에서 일부만 결제 | 각 Invoice 개별 결제 — 선택된 것만 submit-payment |
| Supplier 구독 만료 | 기존 인보이스는 유지, 신규 PO 수신 차단 (설계 2 계약 상태 체크) |
| 같은 PO에 대해 인보이스 중복 발행 | PO.invoice_id FK로 방지. 이미 인보이스 있으면 생성 차단 |
| Brand가 판매자이면서 구매자 | Sales 섹션과 Procurement 섹션이 모두 표시됨. 각각 독립 동작 |

---

## 11. Implementation Plan

### Phase 1: Order Management
| # | Task |
|---|------|
| 1 | routes/seller-orders.js (수신 PO 목록/상세/confirm/ship/reject) |
| 2 | SellerOrdersPage (상태 탭 + 통계 바 + 목록) |
| 3 | SellerOrderDetailPage (상세 + 액션 버튼) |
| 4 | 사이드바 Sales 섹션 (4개 판매자 역할) |

### Phase 2: Trade Invoice
| # | Task |
|---|------|
| 5 | Invoice.issuer_type에 'supplier' 추가 + InvoiceCategory 'trade' seed |
| 6 | generateInvoiceNumber 'supplier' 분기 추가 |
| 7 | purchaseOrderService.createTradeInvoice (PO received → 자동 발행) |
| 8 | TradeInvoicesPage (판매자 — 발행 인보이스, 기존 Invoice UI 재사용) |
| 9 | PurchaseInvoicesPage (구매자 — 수신 인보이스) |

### Phase 3: SOA + Polish
| # | Task |
|---|------|
| 10 | SoaPage (구매자 — 공급업체별 월간 미결 + Pay All/Pay Selected) |
| 11 | SOA 월말 cron (invoiceScheduler 확장) |
| 12 | SOA 이메일 템플릿 |
| 13 | NOTIFICATION_CATEGORIES 추가 (trade_invoice_created, trade_invoice_paid, soa_generated) |
| 14 | 이메일 알림 연동 |

---

## 12. Verification Results (2026-04-07)

### 수정 반영

| # | 원래 설계 | 수정 |
|---|----------|------|
| 1 | 부분 수령 시 인보이스 여러 개 | **PO당 인보이스 1개**. 부분 수령 시 같은 인보이스에 InvoiceItem 추가, 전체 수령 후 pending_payment |
| 2 | PO.invoice_id 미정의 | **설계 3 PurchaseOrder에 invoice_id FK 추가 필요** (cross-design dependency) |
| 3 | Trade Invoice 기존 페이지 혼입 방치 | 기존 Invoice 페이지에 **[Subscription] [Trade] 카테고리 탭** 추가 (기본: Subscription → 기존 경험 유지) |
| 4 | [Pay All] 구현 미정의 | **POST /api/invoices/batch-submit-payment** 신규 API (기존 개별 결제 안 건드림) |
| 5 | TradeInvoicesPage 신규 생성 | **불필요** — 기존 InvoicesPage에 Trade 탭 추가로 통합 |
| 6 | PurchaseInvoicesPage 신규 생성 | **불필요** — 기존 InvoicesPage에 [Issued] [Received] 탭 추가로 통합 |

### 수정된 신규 파일 목록

```
Backend:
  routes/seller-orders.js

Frontend:
  pages/Sales/SellerOrdersPage.tsx         (판매자 공통 — 역할별 조건부 렌더링)
  pages/Sales/SellerOrderDetailPage.tsx
  pages/Procurement/SoaPage.tsx            (SOA 뷰 + 일괄 결제)
```

**삭제된 항목:**
- ~~TradeInvoicesPage~~ → 기존 InvoicesPage에 Trade 탭 추가
- ~~PurchaseInvoicesPage~~ → 기존 InvoicesPage에 Received 탭 추가

### 수정된 기존 코드 변경 목록

| File | Change | Risk |
|------|--------|:----:|
| **Invoice.js** | issuer_type ENUM에 'supplier' 추가 | Low |
| **invoices.js** | generateInvoiceNumber에 'supplier'→'SP' 분기 + batch-submit-payment API 추가 | Low |
| **invoiceScheduler.js** | SOA 월말 cron 추가 | Low |
| **notification-settings.js** | NOTIFICATION_CATEGORIES 3개 추가 | Low |
| **MainLayout.tsx** | 판매자 4역할에 Sales 섹션 + 구매자 Procurement에 Purchase Invoices 미추가 (기존 Invoices 탭으로 대체) | Low |
| **BrandInvoicesPage.tsx** | [Subscription] [Trade] 카테고리 탭 추가 | Low |
| **FoodcourtInvoicesPage.tsx** | [Subscription] [Trade] 카테고리 탭 추가 | Low |
| **AdminInvoicesPage (SA)** | [Subscription] [Trade] 카테고리 탭 추가 | Low |
| **RestaurantInvoicesPage** | [Issued] [Received] 탭 또는 invoice_category 필터 | Low |
| **AuthContext.tsx** | ROLE_ROUTES에 seller-orders 추가 | Low |
| **App.tsx** | 라우트 추가 | Low |
| **ProtectedRoute.tsx** | 라우트 추가 | Low |
| **server.js** | seller-orders 라우트 등록 | Low |
| **purchaseOrderService.js** (설계 3) | createTradeInvoice + PO received 시 호출 | Low |

### Cross-Design Dependency
- **설계 3 PurchaseOrder 모델에 invoice_id FK 추가 필요** — 설계 3 문서 업데이트 필요

### 기존 코드 충돌 없음 확인
- Invoice.issuer_type 'supplier' 추가: 기존 쿼리에 영향 없음 (존재하지 않는 값)
- generateInvoiceNumber: 기존 case 영향 없음 (신규 case 추가만)
- SOA cron: 기존 cron과 시간/목적 다름
- Invoice 페이지 탭 추가: 기존 기본 탭 = Subscription → 기존 경험 유지
- batch-submit-payment: 기존 개별 결제 API 독립

### 중복 개발 해소
- TradeInvoicesPage → 기존 InvoicesPage 탭 추가로 대체 (신규 페이지 불필요)
- PurchaseInvoicesPage → 기존 InvoicesPage 탭 추가로 대체 (신규 페이지 불필요)
- batch 결제: 기존 개별 결제 안 건드림, 독립 구현

---

# 📌 Sprint 4 Implementation Spec (2026-04-26 — /기능설계)

> Sprint 1+2+3 완료 후 진입. Sprint 4 마지막 단계. Irene 자율 위임 (전 결정 confirmed).

## A. 확정 결정사항

1. **Buyer 구조 (Irene 명시):**
   - Restaurant → 발주: BG/FG/Supplier 3종
   - BG → 발주: Supplier 만 (자기 ingredient 용)
   - FG → 발주: Supplier 만 (자기 ingredient 용)
2. **Seller 구조:**
   - Supplier — 외부, 계약 필수 (Sprint 2)
   - BG → Restaurant 자동 (brand_id 매칭)
   - FG → Restaurant 자동 (foodcourt_id 매칭)
   - SA → Restaurant 자동 (장비/소모품)
3. **Sprint 4 활성 페이지 4종 (Sprint 1 placeholder 교체)** + 신규 4종:
   - **Supplier 측**: SupplierOrdersPage / SupplierShippingPage(통합 가능) / SupplierTradeInvoicesPage / SupplierSoaPage
   - **BG/FG 측**: BrandIncomingOrdersPage / FoodcourtIncomingOrdersPage (산하 Restaurant 의 PO 처리)
   - **SA 측**: SystemIncomingOrdersPage (장비 PO 처리, optional Sprint 4 minimal)
   - **Buyer 측**: PurchaseInvoicesPage (받은 trade invoice 조회/결제)
4. **PaymentTerms default**: Supplier seller = SupplierContract.payment_terms / BG/FG/SA seller = Immediate (post-MVP 에서 per-entity 정책)
5. **Sprint 3 buyer-self progression 보존** (POS 미사용 seller fallback)

## B. API (Stage 2)

### B-1. Seller-side (`routes/seller-orders.js` 신규)

`authenticateToken + requireSellerRole`. 신규 미들웨어 `requireSellerRole` (Supplier Admin / Brand General / Brand Manager / Foodcourt General / Foodcourt Manager / System Admin) — 자기 seller scope 자동 도출.

| # | METHOD 경로 | 설명 |
|---|------------|------|
| 1 | `GET /api/seller-orders` | 자기 앞으로 온 PO list (filter status, date) |
| 2 | `GET /api/seller-orders/:id` | 단건 상세 |
| 3 | `POST /api/seller-orders/:id/confirm` | submitted → confirmed |
| 4 | `POST /api/seller-orders/:id/ship` | confirmed → shipped, body: `{ tracking_info? }` (JSON) <br>2026-10-08: 선택 `item_ids[]` 로 품목별 발송(없으면 남은 줄 전부) · 줄 `shipped_at` · 다시 보냄 409 · 일부만 보낸 주문은 deliver 400 — `docs/PURCHASE_ORDER_SYSTEM.md` «판매자 품목별 발송 표시» |
| 5 | `POST /api/seller-orders/:id/reject` | submitted → cancelled, body: `{ reason }` 필수 |
| 6 | `GET /api/seller-orders/stats` | dashboard 카드 (pending/confirmed/shipped/received this month) · `period`(from·to 기간 합계, 취소 제외 · 2026-12-22) |

### B-2. Trade Invoice 자동 발행 (`services/purchaseOrderService.js` 신규)

```javascript
// 내부 헬퍼, Sprint 3 receive endpoint 끝에서 호출
async function createTradeInvoice(po, opts = {}) {
  // Idempotent: 이미 trade invoice 있으면 skip
  // Issuer/Payer mapping (Stage 1 명시)
  // Due date 계산 (Immediate=+7days, Monthly SOA=익월 due_day)
  // generateInvoiceNumber: TRD-{prefix}{id}-{date}-{seq}
  // finalizeInvoice() 호출 (v3.18 패턴)
  // 이메일 발송 (entity 브랜딩, non-blocking)
  // Inbox 알림
  return invoice;
}
```

### B-3. Monthly SOA Cron (`services/soaScheduler.js` 신규)

```javascript
// 매월 1일 00:30 cron
// SupplierContract WHERE status='active' AND payment_terms.invoice_cycle='monthly_soa'
// 각 계약별 지난 달 발행된 trade invoice 그룹 → SOA 이메일 발송
// SchedulerRun 기록 (Sprint 1 monitoring 자동 노출)
```

API endpoint:
- `GET /api/supplier/soa` — supplier 측 월별 buyer SOA 요약
- `GET /api/supplier/soa/:contractId/:month` — 특정 계약/월의 SOA 상세

### B-4. Buyer Purchase Invoices (`routes/purchase-invoices.js` 신규)

`authenticateToken + requireBuyerRole`.

| # | METHOD 경로 | 설명 |
|---|------------|------|
| 7 | `GET /api/purchase-invoices` | 받은 trade invoice list (filter status) |
| 8 | `GET /api/purchase-invoices/:id` | 단건 (기존 invoice 응답 형식) |
| 9 | `GET /api/purchase-invoices/soa/current` | 이번 달 monthly_soa 결제조건 invoice 묶음 |

결제 flow 는 기존 invoice 결제 API (`POST /api/invoices/:id/submit-payment` 등) 활용.

## C. DB (Stage 3)

### C-1. PurchaseOrder 컬럼 추가
```sql
ALTER TABLE purchase_orders
  ADD COLUMN tracking_info JSON NULL COMMENT 'Sprint 4: shipping carrier/tracking number',
  ADD COLUMN trade_invoice_id INT NULL COMMENT 'FK to invoices.id (auto-issued)';
```

### C-2. 신규 모델 0개 (Invoice 모델 재사용)

### C-3. AddonModule 시드 추가

```js
// buyer 측 신규
{ module_code: 'buyer_purchase_invoices', name: 'Purchase Invoices', category: 'basic', target_user_type: 'all' }

// seller 측 신규 (Restaurant Admin 은 seller 안 됨 — supplier/BG/FG/SA 만)
// Sprint 1 에서 등록한 supplier_orders/shipping/trade_invoices/soa 는 이미 존재 → 사이드바 활성만
```

## D. UI (Stage 4)

### D-1. 페이지

**Supplier 측 (Sprint 1 placeholder 교체 + 신규):**
- `/pos/supplier/orders` (REPLACE) — Incoming PO 관리, Tabs: Pending/Confirmed/Shipped/Received/Cancelled
- `/pos/supplier/trade-invoices` (REPLACE) — 발행한 trade invoice 리스트 + 결제 상태
- `/pos/supplier/soa` (NEW) — buyer 별 월별 SOA, 결제 현황

**BG/FG/SA 측 (NEW):**
- `/pos/brand/general/incoming-orders` (BG)
- `/pos/foodcourt/general/incoming-orders` (FG)
- `/pos/admin/incoming-orders` (SA, optional Sprint 4 minimal)

**Buyer 측 (NEW):**
- `/pos/purchase-invoices` — 받은 trade invoice 리스트 + 상세 모달 + 결제 흐름
- `/pos/purchase-invoices/soa` — Monthly SOA buyer 의 이번 달 미결제 묶음 + Pay All

### D-2. 사이드바
- Supplier: orders/trade-invoices/soa 활성화 (placeholder 교체)
- BG: "Incoming Orders" 추가 (Suppliers 섹션 아래)
- FG: 동일
- Buyer 4 역할: "Purchase Invoices" 추가 (Suppliers 섹션 아래, /pos/suppliers/contracts 옆)

### D-3. i18n
- `purchaseInvoices.json` 신규 namespace (4 언어)
- `supplier.json` 확장 (orders/tradeInvoices/soa 키)

### D-4. 알림 카테고리 신규 4종
- `seller_order_received` (Supplier/BG/FG seller 에게 — PO submitted 시점)
- `trade_invoice_created` (Buyer 에게 — receive 시 자동 발행)
- `trade_invoice_paid` (Seller 에게 — buyer 결제 시)
- `monthly_soa` (Monthly SOA buyer 에게)

### D-5. 이메일 템플릿 신규
- `tradeInvoiceCreatedEmail` (entity 브랜딩 적용)
- `monthlySoaEmail` (월말 요약, invoice 리스트 + 합계)

## E. 검증 (Stage 6)

### E-1. test-sprint4.js 시나리오
1. Setup: SupplierContract active + PO submitted (Sprint 3 활용)
2. Seller: GET /seller-orders → submitted PO 1건 보임
3. Seller: POST /confirm → confirmed
4. Buyer (Sprint 3): mark-shipped 또는 Seller: ship → shipped
5. Buyer (Sprint 3): receive → status=received + **Trade Invoice 자동 발행**
6. Trade Invoice 검증: issuer_type='supplier', payer_type, total_amount, due_date, contract_id
7. Buyer: GET /purchase-invoices → 1건 보임
8. Buyer: 결제 흐름 (기존 API)
9. Seller reject: submitted → cancelled
10. IDOR: 다른 supplier 의 PO confirm → 404
11. Anon → 401
12. Cross-role: Buyer → /seller-orders → 403


---

# 📌 Sprint 5 — Smart Reorder + Live Sales Order + Delivery Tracking (2026-04-27)

## 배경
Sprint 4 후 점검 결과:
1. **Inventory list 의 Order 버튼이 UI 만 있고 실제 발주 미구현** (`useOrderModal.handleSend` TODO/alert)
2. **Seller IncomingOrdersView 가 단순 테이블** — Restaurant LiveOrdersPage 의 Socket.IO/사운드/카드 패턴 미적용
3. **`tracking_info` JSON 필드는 있으나 timeline 시각화 부족 + carrier 카탈로그 부재**

본 Sprint 가 위 3가지를 한 번에 해결. Restaurant LiveOrders 의 카드/탭/Socket.IO/사운드 패턴을 **추출 → 공유 hook + 컴포넌트** 로 만들고, Seller 측 Live Sales Order 가 동일 패턴 사용. Buyer-Seller 양쪽이 같은 Delivery Timeline 공유.

## A. 확정 정책 (Irene 2026-04-27)

| # | 결정 | 정책 |
|---|------|------|
| Q1 | 다중 발주 (Cart) | ✓ 추가 — checkbox + sticky bottom CTA + seller 자동 그룹화 |
| Q2 | IncomingOrdersView | **deprecated → Live Sales Order 로 대체**. 사이드바 라벨 통일 ("Live Orders") |
| Q3 | Carrier 카탈로그 | ✓ system_admin 마스터 + free input fallback |
| Q4 | 작업 범위 | 3 모듈 (Reorder + LiveSalesOrder + DeliveryTracking) 통째 1 sprint |

## B. API (Stage 2)

### B-1. 신규 endpoints

| Method | Path | 권한 | 용도 |
|--------|------|------|------|
| GET | /api/carriers | optionalAuth | 활성 carrier 카탈로그 (Seller ship 시 select) |
| GET | /api/admin/carriers | System Admin | CRUD list (비활성 포함) |
| POST | /api/admin/carriers | System Admin | Create |
| PUT | /api/admin/carriers/:id | System Admin | Update |
| DELETE | /api/admin/carriers/:id | System Admin | Soft delete |
| **POST** | **/api/purchase-orders/bulk** | Buyer | 다중 PO 일괄 생성 (seller 별 그룹화). req.body.groups: `[{ seller_type, seller_entity_id, items, expected_delivery_date?, notes? }, ...]` |
| GET | /api/seller-orders/live-stream | Seller | (선택) Polling fallback for clients without Socket.IO. 마지막 30초 변경 PO ID 목록 |

### B-2. 보강 endpoints (기존)
- `POST /purchase-orders/:id/submit`: 성공 후 `io.of('/orders').to(sellerRoom).emit('seller-order-created', { id, status, seller_type, seller_entity_id })`. tracking_info.events 에 `{ at, status: 'submitted', note }` push
- `POST /seller-orders/:id/confirm`: 성공 후 양쪽 room 에 `seller-order-updated` emit. events push
- `POST /seller-orders/:id/ship`: 동일 + tracking_info 의 carrier_code 에서 carrier 마스터 join 해서 tracking_url 자동 생성
- `POST /seller-orders/:id/reject`: 동일 (status=cancelled)
- `POST /purchase-orders/:id/receive`: 동일 + receive 시 events push

### B-3. Socket.IO 이벤트 정리

**Namespace:** `/orders` (이미 존재 — Restaurant Live Orders 와 공용)

**신규 join 이벤트:**
- `join-seller` — `{ seller_type, seller_id }` → room `seller_${type}_${id}` (system_admin 은 `seller_system_admin_0`)
  - 브랜드는 목록과 **같은 범위**의 룸 전부에 들어간다(2026-12-27 · `socketService.sellerBrandRoomIds` — 인증 신원 기준, 보낸 번호로 넓히지 않음). 목록 기간의 하루 경계 = 말레이시아 날짜(`dayBoundsInTimezone`), «All» 은 from/to 없음.
- `join-buyer` — `{ buyer_type, buyer_id }` → room `buyer_${type}_${id}`

**Emit 이벤트 (server → client):**
- `seller-order-created` — buyer submit 시 → seller room
- `seller-order-updated` — confirm/ship/reject/receive 시 → seller room + buyer room

**Payload 형식:**
```json
{
  "id": 31, "po_number": "PO-R38-...", "status": "shipped",
  "seller_type": "supplier", "seller_entity_id": 20,
  "buyer_type": "restaurant", "buyer_id": 38,
  "total_amount": "31.50", "currency": "MYR",
  "tracking_info": { ... }
}
```

## C. DB (Stage 3)

### C-1. 신규 모델 — `Carrier`

```js
{
  id: INTEGER PK AI,
  code: STRING(50) UNIQUE NOT NULL,        // 'lalamove', 'grab_express', 'jnt', 'pos_laju'
  name: STRING(100) NOT NULL,              // display name
  tracking_url_template: STRING(500),      // e.g. 'https://www.lalamove.com/track/{tracking_number}'
  logo_url: TEXT,
  country: CHAR(2),                        // 'MY' / null=global
  is_active: BOOLEAN DEFAULT true,
  sort_order: INTEGER DEFAULT 0,
  created_at, updated_at
}
```

테이블: `carriers`. Seed 5건: Lalamove / Grab Express / J&T Express / Ninja Van / Pos Laju (MY)

### C-2. tracking_info JSON 표준 (PurchaseOrder.tracking_info)

```js
{
  carrier_code: 'lalamove',         // FK to Carrier.code (선택)
  carrier_name: 'Lalamove',         // 자유 입력 fallback
  tracking_number: 'LA12345',
  tracking_url: 'https://...',      // 서버가 carrier 마스터에서 자동 생성
  estimated_arrival: '2026-05-01',  // ISO date
  events: [
    { at: '2026-04-27T10:00:00Z', status: 'submitted', note: 'Order placed by buyer' },
    { at: '2026-04-27T11:00:00Z', status: 'confirmed', note: 'Confirmed by seller' },
    { at: '2026-04-28T09:30:00Z', status: 'shipped', note: 'Picked up by Lalamove' },
    { at: '2026-04-29T14:00:00Z', status: 'received', note: 'Delivered to buyer' }
  ]
}
```

이벤트는 서버가 status 전환 시점에 자동 push (frontend 가 수동으로 events 배열 보낼 필요 없음).

### C-3. 마이그레이션 — 신규 테이블 1개만, 기존 데이터 무영향
- `node scripts/sprint5-migration.js` — Carrier 테이블 생성 + 5건 seed

## D. UI (Stage 4)

### D-1. Inventory `tab=list` 보강

**StockListSection (`components/Inventory/sections/StockListSection.tsx`):**
- 컬럼 추가: `Supplier` 영역에 preferred IngredientSellerProduct 의 seller name 자동 표시 + "🟢 Mapped" / "⚠️ No Source" badge
- 행 머리에 `<Checkbox />` 추가 (다중 선택)
- 행 우측 `Order` 버튼: 매핑이 있으면 활성, 없으면 disabled + tooltip
- 페이지 상단 stat strip 옆에 "재고 부족 N개" CTA → suggestions 모달 열어서 일괄 발주
- 다중 선택 시 sticky bottom 바: `[3 items selected] [Clear] [Order Selected →]`

**OrderModal (`components/Inventory/modals/OrderModal.tsx`):**
- props 추가: `restaurantId`, `mappedSellers` (preferred + alternative)
- seller select dropdown (preferred 가 default)
- "Send Order" → `useOrderModal.handleSend` 가 `/api/purchase-orders` POST + `/submit` 자동 → success 토스트 + 모달 close + 행에 "PO-XXX submitted" badge

**BulkOrderModal (신규 `components/Inventory/modals/BulkOrderModal.tsx`):**
- 선택된 ingredients → seller 별 자동 그룹 (Supplier/BG/FG/SA 각 그룹)
- 각 그룹별 fold/unfold 카드 + 수량 조정 + seller 선택
- "Send All" → `/api/purchase-orders/bulk` POST → seller 별 PO 여러 건 생성

### D-2. Live Sales Order (Seller-side, LiveOrders 패턴 재활용)

**파일 구조 (신규):**
```
src/pages/LiveSalesOrders/
  LiveSalesOrderView.tsx        ← 메인 (LiveOrders 패턴 추출)
  styles.ts                     ← Card/Tab 스타일
  helpers.ts                    ← TimeAgoDisplay 재활용
src/hooks/
  useSellerLiveSync.ts          ← Socket.IO + sound + state hook
src/pages/Supplier/SupplierLiveOrdersPage.tsx     ← wrapper
src/pages/IncomingOrders/BrandIncomingOrdersPage.tsx (수정 — LiveSalesOrderView 사용)
src/pages/IncomingOrders/FoodcourtIncomingOrdersPage.tsx (수정)
src/pages/Admin/AdminLiveOrdersPage.tsx (신규 — SA 용)
```

**LiveSalesOrderView 구조:**
- 상단 4 KPI stat cards (today_submitted / pending / shipped / month_revenue)
- 탭: submitted / confirmed / shipped / received / cancelled (count badge)
- 카드 grid: PO 번호 + Buyer 배지 + 시간 + items 미리보기 (최대 3개) + 총액 + 다음 액션 버튼
- 카드 클릭 → 상세 drawer 열림 (DeliveryTimeline + items 전체 + 액션)
- 사운드 toggle 헤더 (`seller_sound_enabled` localStorage)
- 카드 hover: 약간 lift + shadow

**Sidebar 라벨 통일:**
- Supplier: `Orders` → `Live Orders`
- Brand General: `Incoming Orders` → `Live Orders`
- Foodcourt General: 동일

### D-3. DeliveryTimeline 공유 컴포넌트

`components/Inventory/DeliveryTimeline.tsx`:
- props: `events: TrackingEvent[]`, `tracking_url?: string`, `compact?: boolean`
- 5단계 dot (submitted → confirmed → shipped → in_transit → received)
- 각 dot 아래 시간 + note
- shipped 인 경우 carrier 로고 + "Track →" link (tracking_url)
- buyer 측 PurchaseOrderDetailPage + seller 측 LiveSalesOrder drawer 양쪽 사용

### D-4. CarrierAdminPage (System Admin)

`/pos/admin/carriers` 신규:
- DataTable (이름 / 코드 / 트래킹 URL 템플릿 / 로고 / 활성 / 정렬 / 액션)
- + Add Carrier 모달 (CRUD)
- 사이드바 — Admin > "Carriers" 메뉴 추가

### D-5. i18n 4 언어 (en/ko/zh/ms)
신규 keys (필수):
- `purchaseOrders.json`: `inventory.order.success`, `inventory.order.bulk.title`, `inventory.order.bulk.send`, `inventory.order.notMapped`
- `supplier.json` / `brand.json` / `foodcourt.json`: `liveOrders.title`, `liveOrders.subtitle`, `liveOrders.kpi.*`, `liveOrders.tabs.*`, `liveOrders.action.*`, `liveOrders.sound.on/off`
- `admin.json`: `carriers.title`, `carriers.add`, `carriers.fields.*`
- `inventory.json` (또는 기존 namespace): `list.checkbox`, `list.bulkBar.selected`, `list.bulkBar.clear`, `list.bulkBar.send`

## E. 코드 단계 (Stage 5) — 7 단위 PR 흐름

| 단위 | 변경 | 파일 (대표) |
|---|---|---|
| **U1** Carrier 인프라 | 모델 + 라우트 + seed + server.js mount | models/Carrier.js, routes/carriers.js, scripts/sprint5-migration.js |
| **U2** Bulk PO + Socket.IO + tracking events | 신규 라우트 + emit + 자동 push | routes/purchase-orders.js (bulk + submit emit), routes/seller-orders.js (confirm/ship/reject emit + events) |
| **U3** useSellerLiveSync hook | Socket.IO + sound + tab counts + state | src/hooks/useSellerLiveSync.ts |
| **U4** LiveSalesOrderView | 카드 + 탭 + 액션 모달 + drawer | src/pages/LiveSalesOrders/* |
| **U5** Inventory list 보강 + OrderModal 동작 + BulkOrderModal | StockListSection / OrderModal / BulkOrderModal / useOrderModal | components/Inventory/* |
| **U6** DeliveryTimeline + Carrier admin | components/Inventory/DeliveryTimeline + pages/Admin/CarriersPage | (multiple) |
| **U7** Sidebar 라벨 + 라우트 + i18n + 검증 | MainLayout + App.tsx + 4언어 + test-sprint5.js | (multiple) |

## F. 검증 (Stage 6) — test-sprint5.js (E2E)

### F-1. 시나리오 (15+ 항목)

1. Setup: R#38 + supplier#20 active contract + brand#10 + 2 ingredient with mapping
2. **Inventory→Order 단일**: R 의 ingredient#46 행 Order 클릭 → POST /purchase-orders → 201 → submit → submitted
3. **다중 발주**: 5 ingredients 선택 (3 supplier#20 + 2 brand#10) → POST /purchase-orders/bulk → PO 2건 생성
4. **bulk 응답 형식**: `{ success: true, data: { orders: [...] } }` — 각 PO 의 ID 배열
5. **GET /api/carriers** → 5 carrier (active 만)
6. **System Admin POST /api/admin/carriers** → 201 → updated → DELETE → soft delete
7. Cross-role: Buyer → /api/admin/carriers → 403
8. **Supplier login → Socket.IO connect /orders → join-seller** → confirmed
9. **R submit PO** → Socket.IO seller-order-created event 도착 (server log)
10. **Seller confirm** → seller-order-updated event 양쪽 room 도착
11. **Seller ship + carrier_code='lalamove' + tracking_number** → tracking_info.tracking_url 자동 생성 (template 치환) + events 배열 4개
12. **Buyer receive** → events 5개 (submitted/confirmed/shipped/in_transit/received) + Trade Invoice 자동 발행 (Sprint 4)
13. **Tracking event 자동 push 검증**: 각 status 전환 시 events 배열에 정확한 timestamp + status + note 추가
14. IDOR 검증: 다른 seller PO confirm → 404
15. Anon Socket.IO connect → join-seller 실패 (ack 없음)
16. health-check 회귀 통과

### F-2. UI/UX 통일성 검증
- LiveSalesOrderView 카드 = LiveOrders OrdersCard 동일 시각 언어 (radius/shadow/spacing)
- 사운드 toggle = Restaurant LiveOrders 와 동일 (localStorage `seller_sound_enabled`)
- DeliveryTimeline = buyer/seller 양쪽 동일 컴포넌트
- 사이드바 4 역할 모두 "Live Orders" 일치


---

# 📌 Sprint 6 — Lifecycle Completion (Delivered/Cancel/Returns/Print) (2026-04-27)

## 배경
Sprint 1~5 완료 후 발주/주문 라이프사이클 정합성 갭 9개 일괄 마무리. Irene 정책: "발주/주문관리 모두 완료할 때까지 배포 안한다 — 완성도 있게."

## A. 정책 확정

| # | 항목 | 결정 |
|---|------|------|
| T1-1 | Delivered status | shipped → **delivered** (seller 능동) → received (buyer 수령). DeliveryTimeline 5단계 (`in_transit` → `delivered` 명칭 통일) |
| T1-2 | Supplier stock 차감 | seller_type='supplier' 시 ship endpoint 에서 SupplierProduct.current_stock -= qty (× conv) + SupplierInventoryTransaction record (`transaction_type='po_shipped'`) |
| T1-3 | Buyer cancel | `draft` + **`submitted`** (seller confirm 전) 허용. confirmed 이후는 returns 흐름 |
| T1-4 | Partial Receive | UI: receive modal 에 per-item qty + max=ordered 검증. 백엔드는 이미 partial_received 지원 |
| T1-5 | Trade Invoice paid → revenue | Dashboard 가 invoices live aggregate (확인 필요). **No-op if true** |
| T1-6 | Tracking edit | PUT /api/seller-orders/:id/tracking — status='shipped'/'delivered' 시 carrier_code/name/tracking_number 변경 가능 (events 추가 push: 'tracking_updated') |
| T2-1 | Returns / Credit Notes | 신규 모델 PurchaseOrderReturn. Buyer initiate → 'requested' → Seller approve → 'approved' + Credit Note Invoice 자동. Stock 양쪽 reversal (buyer ingredient -=, supplier += 만약 supplier seller) |
| T2-2 | PO Print | Frontend `/pos/purchase-orders/:id/print` window.print() route. PDF 라이브러리 X |
| T2-3 | PO edit submitted | PUT /api/purchase-orders/:id `submitted` 까지 허용 (seller confirm 전 buyer 수정) |

## B. API (Stage 2)

### B-1. 신규 endpoints
- `POST /api/seller-orders/:id/deliver` — status='shipped' → 'delivered' (Sprint 6)
- `PUT /api/seller-orders/:id/tracking` — carrier/tracking 정보 사후 수정
- `POST /api/purchase-orders/:id/returns` — buyer initiate
- `GET /api/purchase-orders/:id/returns` — buyer/seller 양쪽 list
- `POST /api/seller-orders/:id/returns/:returnId/approve` — seller approve + Credit Note 자동 발행
- `POST /api/seller-orders/:id/returns/:returnId/reject` — seller reject

### B-2. 보강 endpoints (기존)
- `POST /api/purchase-orders/:id/cancel` — `submitted` 까지 허용 (현재는 `draft`만)
- `PUT /api/purchase-orders/:id` — `submitted` 까지 허용
- `POST /api/seller-orders/:id/ship` — Sprint 6: SupplierProduct.current_stock 차감 + Inventory Transaction
- DeliveryTimeline 컴포넌트 — 단계 명명 `in_transit` → `delivered` 통일

## C. DB (Stage 3)

### C-1. 신규 모델 — `PurchaseOrderReturn`
```js
{
  id: INTEGER PK AI,
  purchase_order_id: INTEGER NOT NULL,
  purchase_order_item_id: INTEGER NOT NULL,
  ingredient_id: INTEGER NOT NULL,
  quantity: DECIMAL(10,2) NOT NULL,
  reason: TEXT,
  status: ENUM('requested','approved','rejected') DEFAULT 'requested',
  requested_by_user_id: INTEGER NOT NULL,
  approved_by_user_id: INTEGER,
  rejected_by_user_id: INTEGER,
  resolved_at: DATE,
  rejection_reason: TEXT,
  credit_invoice_id: INTEGER,  // FK to invoices
  created_at, updated_at
}
```

### C-2. PurchaseOrder.status enum 확장
- 'draft','submitted','confirmed','shipped','**delivered**','partial_received','received','cancelled','closed'
- ALTER TABLE 실행 필요 — `node scripts/sprint6-migration.js`

## D. 코드 단위

| 단위 | 변경 |
|------|------|
| **U1** PO 상태 머신 | status='delivered' 추가, /deliver endpoint, /tracking PUT, cancel/edit 허용 확장, DeliveryTimeline 명명 통일 |
| **U2** Supplier 정합성 | services/purchaseOrderService 의 ship 후 stock 차감, T1-5 dashboard 검증 |
| **U3** Returns | PurchaseOrderReturn 모델 + 4 endpoints + Credit Note 자동 + buyer/seller UI |
| **U4** PO Print | `pages/PurchaseOrders/PurchaseOrderPrintPage.tsx` + window.print() + @media print CSS |
| **U5** 검증 | E2E 30+ |

## E. 검증 시나리오 (Stage 6)

1. Buyer cancel on submitted PO → cancelled
2. Seller deliver shipped PO → delivered (events 5단계)
3. Buyer receive delivered PO → received (Trade Invoice 자동)
4. Supplier ship → SupplierProduct.current_stock 차감 + transaction record
5. Tracking 사후 수정 (carrier_code 'lalamove' → 'grab_express') → tracking_url 재계산
6. Buyer edit submitted PO (qty 변경) → 정상
7. Buyer edit confirmed PO → 400 (locked)
8. Buyer initiate return on received PO line → 'requested'
9. Seller approve return → 'approved' + Credit Note Invoice + stock reversal
10. Seller reject return → 'rejected' (no stock change)
11. PO print page renders + window.print() trigger
12. health-check 회귀 통과

---

## Sprint 7 보강 (2026-04-28, 미배포)

### Socket.IO seller room 격리
`services/poRealtimeService.js:75` `emitPoEvent` — system_admin seller는 emit 자체 skip (POS 자체가 seller라 알릴 사람 없음). 이전엔 `seller_entity_id || 0` fallback으로 `seller_system_admin_0` 단일 room에 모든 SA-seller PO 가 모여 격리 깨짐. 비-system-admin인데 seller_entity_id null이면 `console.error`로 surfacing.

### 글로벌 seller socket (MainLayout)
`components/Layout/MainLayout.tsx` — BG/FG/Supplier 역할에 page-agnostic socket listener 추가. Dashboard 등 다른 페이지에 있어도 새 PO 도착 시 NavIcon hasPending pulse 즉시 반응 (이전 15s polling 의존 제거).

### TDZ ordering fix
`pages/IncomingOrders/IncomingOrdersView.tsx` — `dateRange` useState 를 `fetchList` useCallback 위로 이동. deps array `[dateRange]` 가 const 선언 전에 evaluate 되면서 발생한 TDZ 차단.

### 이모지 제거
빈 상태/carrier chip/delivery 주소의 📭/📦/📍 모두 텍스트 전환. Restaurant LiveOrdersPage 패턴(`<DataTableEmpty>` 한 줄)과 통일.


---

## 판매자 주문 수정 (amend) — 2026-09-24

Irene 원문: 「주문내역 좀 바꿔줘. … 이런 거 주문관리 수정하고 수정했다고 주문자에게 안내하는 거, 이유도 설명 옵션넣는 거 포함해서 검토시켜줘.」
계기: GIT Consulting 에 들어온 `PO-R8-20260924-001` 에 짜장소스가 잘못 담겨, 더 싼 `_2nd` 로 바꿔야 했다.
그때까지 **판매자에게도 구매자에게도 품목을 바꿀 화면 경로가 없었다**(구매자용 `PUT /api/purchase-orders/:id` 는 서버에만 있고 호출하는 화면이 0건).

### 원칙 (2026-10-15 Fable 설계 — Irene «브랜드제너럴이 추가하고 수정하는게 자유로워야 해» 로 대체)

> **발주서는 구매자의 돈 약속이다. 판매자는 그 약속을 줄이거나 바꿀 수 있고, 늘릴 때는
> ①판매자가 확인하고 ②구매자에게 전후 금액이 안내되며 ③오너 승인이 켜진 매장이면 새 주문과 같은 승인을 다시 받는다.**

(옛 원칙 2026-09-24: «구매자 동의 없이 늘릴 수는 없다 — 올리려면 Reject + 재발주». 판매자 대리 주문 추가는 상한이 없는데
기존 주문 인상만 막아 일관성이 없어 대체. 지키려던 ①오너 승인 우회 방지 ②구매자 모르게 금액 변경 방지는 아래 «총액 인상» 이 지킨다.)
「수정 제안 → 구매자 승인」 같은 왕복 상태는 여전히 만들지 않는다.

### 계약

| 항목 | 값 |
|---|---|
| 라우트 | `POST /api/seller-orders/:id/amend` · 후보 조회 `GET /api/seller-orders/:id/amendable-products` |
| 허용 상태 | `submitted` · `confirmed` (출고 전). 그 외 400 |
| 소유권 | `checkSellerOwnership`(= `ownsPurchaseOrder`) — 남의 주문 404. 구매자 토큰은 `requireSellerRole` 에서 403 |
| 🔒 돈 게이트 | 새 총액 ≤ 기존 총액(1 센트 오차 포함) → 그대로 200. **인상인데 `confirm_increase:true` 없음 → 400 `TOTAL_EXCEEDS`**(+`requires_confirmation`·`approval_required`·`total_before`·`total_after`). 확인 있으면 200 → 아래 «총액 인상» |
| 품목 범위 | 수량 변경 · 상품 교체 · 줄 삭제 · 줄 추가. 최소 1줄 |
| 단가 | **서버가 판매자 카탈로그에서 채운다** — 요청 본문의 `unit_price` 는 믿지 않는다 |
| 고른 옵션 (2026-10-15) | 원래 줄이 같은 연결로 남으면 그 줄의 옵션 스냅샷(`options`)이 따라간다 — 화면이 `item_id` 를 같이 보내고 단가 = 연결가 + 조정액(`utils/poLineOptions.js` `carriedOptionsFor`). 수정 창은 옵션을 고르지 못하므로 새 줄은 옵션 없음 |
| 상품 조건 | 이 주문의 판매자 카탈로그 ∩ 구매자에게 재고 자리가 있는 것. 아니면 400 `NOT_LINKED_TO_BUYER` |
| 수령된 줄 | `quantity_received > 0` 이 하나라도 있으면 400 `ALREADY_RECEIVED` |
| 총액 계산 | 구매자 경로와 **같은** `computeTotalsWithDelivery`. 별도 계산식 금지 |
| 상태 ENUM | **바꾸지 않는다** — `amended` 는 이력 이벤트 이름일 뿐 |

### 기록·안내

- `appendTrackingEvent(po, 'amended', note, null, { changes, reason, by_user_id, total_before, total_after })`
  — **새 테이블 없음**. 이벤트 **안**에 담는다(최상위에 두면 두 번째 수정이 첫 번째를 덮어써 이력이 사라진다).
  이를 위해 `appendTrackingEvent` 에 5번째 인자 `eventFields` 를 더했다(기존 호출부 무영향).
- **이유는 선택, 변경 내역(diff)은 서버가 항상 만든다** — 이유가 비어도 구매자는 무엇이 바뀌었는지 안다.
- 구매자 안내: 소켓 `seller-order-updated` + 메일 `Order Amended: {po_number}`(변경 표 + 이유 블록, 카테고리는 기존 `seller_order_received` 재사용)
  + 상세 화면 상단 배너(마지막 `amended` 이벤트의 변경 줄과 전후 총액을 직접 표시).

### 지원 범위 밖 (의도적)

- `product_ingredient` · `brand_product` 재고 타깃(= BG 가 구매자인 경우) → 400 `UNSUPPORTED_STOCK_TARGET`.
  구매자 수정 라우트도 `ingredient` 만 받는다. 넓히려면 그때 사안으로 올린다.
- 수령 후 수정 · 구매자 쪽 「수정 제안 승인/거부」 UI · 청구서 재발행.

### 총액 인상 — 2026-10-15

- 화면(`IncomingOrdersView`): 저장 버튼은 막지 않는다. 인상이면 호박색 안내(«RM a → RM b, 구매자에게 안내») + 저장 때 `ConfirmModal` «Raise the order total?» → 확인이 `confirm_increase:true` 를 보낸다. 옛 번들·직접 호출은 확인 없이 못 올린다(서버가 요구).
- 오너 승인 매장(`isApprovalRequiredForPo` = 오너 연결 AND `requirePoOwnerApproval !== false`): 인상 저장 뒤 같은 트랜잭션에서 `applyAmendRaiseGate` → `pending_approval`+`approval_required` + 이벤트(`raised_by_seller`·`status_before`·전후 총액) → 커밋 뒤 오너 메일 `po_approval_pending`. 판매자 목록·상세에서 빠진다(`SELLER_HIDDEN` 그대로). **(→ 2026-11-17 아래 «오너 승인 대기 중에도 판매자에게 남는 주문» 설계가 구현되면 대체 — 이미 받은 주문은 남는다.)** 승인 → `submitted`(판매자가 다시 확인) · 반려 → 구매자 `draft`. 감량·동액은 게이트를 타지 않는다. 행위자 예외 없음(대리 주문 추가와 같다).
- 후보 조회 응답 `raise_requires_approval` = 저장 게이트와 같은 함수 → 확인 창 문구가 서버 행동과 같다.
- 기록: `amended` 이벤트에 `total_increased`. 구매자 «Order Amended» 메일에 승인 대기면 호박색 블록. 새 테이블·ENUM·상태값 없음.
- 검사: health-check `inventory` «A안 … (P1~P8)» — P7 미확인 인상 400·확인 인상 200(상태 그대로)·감량 200 / P8 오너 승인 매장 감량 무게이트·인상 → pending_approval·판매자 404·오너 목록·승인 → 판매자 200. 고장주입 2건(확인 요구 제거·게이트 호출 제거) 모두 실패 확인.

### 오너 승인 대기 중에도 판매자에게 남는 주문 (seller hold) — 2026-11-17 · Fable 설계 · 미구현

> Irene: «…신규 오늘 주문이 있었어. 그런데 갑자기 없어졌어.» · «오너승인해도 관리되는 거» → 질문 (가)/(나) → «권고대로 진행해 줘» = (가).
> 계기(운영 실측): `PO-R28-20261115-002`(매장 28 → K-DINE Noodles) — 판매자가 3→8kg 로 올리자 `pending_approval` 로 가서 오너 승인까지 14분간 판매자 목록에서 사라짐. 옛 계약대로의 동작이었고, 그 계약을 아래로 바꾼다.

**바뀌는 계약 한 줄:** «승인 전 주문은 판매자에게 존재하지 않는다» → **«판매자가 한 번도 받은 적 없는 승인 전 주문은 존재하지 않는다. 이미 받은 주문이 다시 승인 대기로 간 것은 «오너 승인 대기» 로 보이되, 판매자는 아무 동작도 못 한다.»**
`draft` 는 지금처럼 언제나 비공개. 새로 보낸 주문의 승인 전 비공개도 그대로.

#### 1. 판정 — 단일 함수 (새 파일 `dev-backend/utils/sellerVisibility.js`)

지금 숨김 목록이 세 곳에 글자로 흩어져 있다(`routes/seller-orders.js:65` · `services/poRealtimeService.js:109` · `routes/supplier.js:233`). 전부 이 파일로 모은다.

| 내보내는 것 | 뜻 |
|---|---|
| `SELLER_HIDDEN` | `['draft','pending_approval']` (값 그대로) |
| `sellerHoldOf(po)` → `null` \| `{ cause, since, status_before, total_before, total_after }` | **순수 함수.** 이 주문이 «판매자가 이미 받은 채 승인 대기» 인가 |
| `isVisibleToSeller(po)` | `!SELLER_HIDDEN.includes(status) \|\| !!sellerHoldOf(po)` |
| `sellerVisibleWhere(baseWhere, statusParam)` (async) | 목록·대시보드가 쓰는 where 조각(아래 2) |
| `sellerActionBlock(po)` → `null` \| `{ http, code, message }` | 판매자 동작 라우트 공용 가드(아래 3) |

`sellerHoldOf` 규칙 — **이번 승인 대기가 «판매자에게 보이던 상태» 에서 시작했는가**:
1. `po.status !== 'pending_approval'` → `null`.
2. `tracking_info.events` 를 **뒤에서부터** 읽는다. PO 상태 이름이 아닌 이벤트(`amended`·`corrected` 등)는 건너뛴다. `status === 'pending_approval'` 이벤트는 모으며 계속 거슬러 간다. 그 밖의 상태 이벤트(`draft`·`submitted`·`confirmed`…)를 만나면 멈춘다. → 모인 것 중 **가장 오래된 것** = 이번 승인 대기의 시작 이벤트.
3. 시작 이벤트의 `status_before` 가 `SELLER_HIDDEN` 밖의 상태(실제로는 `submitted`·`confirmed`)면 hold. `status_before` 가 없거나 `draft`/`pending_approval` 이면 `null`.
4. `cause` = 시작 이벤트의 꼬리표: `raised_by_seller` → `'seller_raise'` · `edited_by_buyer` → `'buyer_edit'` · `approval_revoked` → `'owner_revoke'`. `since` = 시작 이벤트 `at`. 전후 총액은 있으면 싣는다.

왜 이 기준인가(다른 후보를 버린 이유):
- **`submitted_at` 이 있는가**로 보면 안 된다 — 반려(→ `draft`)는 `submitted_at` 을 지우지 않는다. 반려된 뒤 매장이 고쳐 다시 보낸 주문은 «새로 보낸 주문» 인데 판매자에게 새 내용이 승인 전에 샌다.
- **마지막 이벤트 하나만** 보면 안 된다 — 승인 대기 중 매장이 한 번 더 고치면 `applyBuyerAmendGate` 가 `status_before:'pending_approval'` 이벤트를 또 쓴다. 그 순간 주문이 다시 사라진다. 그래서 «이번 대기의 시작» 까지 거슬러 간다.
- **새 컬럼·최상위 표시**를 두지 않는다 — 나가는 길(승인·반려·취소)마다 지워야 해서 빠뜨리면 샌다. 이력에서 계산하면 쓰는 쪽(게이트 3개·승인 라우트)은 **한 줄도 안 바뀐다.** 새 ENUM·테이블·마이그 0.

해당하는 길(전부 이미 `status_before` 를 쓴다): ① 판매자 총액 인상 `applyAmendRaiseGate` ② 매장이 보낸 뒤 수정 `applyBuyerAmendGate`(보낸 뒤일 때만 — 첫 승인 대기 중 수정은 시작이 `draft` 쪽이라 비공개 유지) ③ 오너 승인취소 `revoke-approval`(가입 업체는 `submitted` 에서만 가능).
해당하지 않는 것: 새 발주 제출 · 반려 뒤 다시 보냄 · 정기 발주 승인 대기 · **판매자가 대신 넣은 새 주문**(`POST /api/seller-orders` → 승인 매장이면 `pending_approval`) — Irene 답의 범위가 «이미 받은 주문» 이라 이번에는 그대로 비공개. 넓히려면 따로 올린다.

#### 2. 읽기 — 어디에 어떻게 보이나

- **목록 `GET /api/seller-orders`**: `sellerVisibleWhere` 가 먼저 이 판매자의 `pending_approval` 주문만 `id, status, tracking_info` 로 읽어(소수) `sellerHoldOf` 로 hold id 를 고르고, where 를 만든다.
  - 상태 지정 없음 → `status NOT IN 숨김 OR id IN (hold)`
  - `status=submitted` → `status='submitted' OR id IN (hold)` — hold 는 **«새 주문» 자리**에 선다(승인되면 어디서 왔든 `submitted` 로 돌아와 판매자가 다시 확인하므로).
  - 그 밖의 상태 → 지금 그대로. `status=draft|pending_approval` 요청 → 지금처럼 무시(지정 없음과 같음).
  - 쪽수·건수는 SQL where 로 정해지므로 그대로 맞는다(JS 뒤거르기 금지).
- **상세 `GET /api/seller-orders/:id`**: `isVisibleToSeller` 아니면 404(지금과 같음), hold 면 200.
- **응답 필드**(목록·상세 공통): `status` 는 사실대로 `'pending_approval'` + `seller_hold`(위 객체, 아니면 `null`). 내용(줄·총액)은 DB 의 현재 값 그대로 — 매장이 고친 경우 «오너가 아직 승인하지 않은 내용» 임을 화면이 밝힌다(4).
- **통계 `GET /api/seller-orders/stats`**: `counts.submitted` = submitted + hold 수(탭 숫자 = 탭 목록). 새 칸 `awaiting_owner` = hold 수. `pending`(할 일 수)은 submitted 만 — 지금 그대로.
- **사이드바 배지 `routes/badgeCounts.js`**: **안 바꾼다.** 배지는 «판매자가 지금 할 일» 이고 hold 는 할 일이 아니다. (탭 숫자와 hold 수만큼 다를 수 있다 — 의도.)
- **공급업체 대시보드 `routes/supplier.js:233` 최근 주문 5건**: 같은 `sellerVisibleWhere` 를 쓴다(공급업체 판매자도 같은 규칙). 응답에 `seller_hold` 를 싣고, 대시보드 상태 라벨에 «Awaiting owner approval» 을 더한다.
- 브랜드·푸드코트·공급업체 판매자 전부 같은 라우트·같은 화면(`IncomingOrdersView`)이라 **한 번에 같이** 적용된다. 외부(미가입) 업체는 판매자 화면이 없어 무관.
- 안 바꾸는 것: 재고 부족 수(`stockShortOrderCount`) · 브랜드 재고 가용량 · 정산서 대상 · 매장/오너 쪽 화면과 승인 목록.

#### 3. 쓰기 — 잠금

hold 중 판매자는 **읽기만.** 판매자 동작 라우트 전부가 주문을 읽은 직후 `sellerActionBlock(po)` 를 부른다:
- 숨김이고 hold 아님 → 404 `Order not found` (지금 일부 라우트는 400 에 상태 이름을 실어 준다 — 존재가 새던 자리, 같이 닫힌다)
- hold → **409 `AWAITING_OWNER_APPROVAL`** «This order is waiting for the buyer's owner to approve the change»
- 그 밖 → `null`(각 라우트의 기존 상태 검사 그대로)

대상: `complete` · `confirm` · `ship` · `prepare` · `reject` · `deliver` · `PUT tracking` · `amend` · `correct-delivery`(지금의 `SELLER_HIDDEN` 404 줄을 이것으로 바꿈). `GET amendable-products` 는 hold 면 200 `amendable:false`, 숨김이면 404.
`NOT_SHIPPABLE`·`NOT_PREPARABLE` 의 `pending_approval` 은 그대로 둔다(둘째 방어선).
판매자 쪽에서 인상을 되돌리는 길은 만들지 않는다(오너가 반려/승인으로 끝낸다).

#### 4. 실시간·화면

- **소켓 `emitPoEvent`**: 판매자 룸 차단 조건을 `!isVisibleToSeller(po)` 로 바꾼다 → hold 로 들어갈 때 `seller-order-updated` 가 판매자에게 가서 화면이 «사라짐» 이 아니라 «오너 승인 대기» 로 바뀐다. 한 번도 안 받은 승인 전 주문은 지금처럼 판매자 룸에 안 나간다.
- **판매자 시야에서 나갈 때**(hold → 오너 반려 → `draft`): 지금은 신호가 없어 화면에 죽은 줄이 남는다. `emitPoEvent(req, po, name, { sellerSawBefore })` 넷째 인자를 더하고, 반려 라우트가 **update 전에** `sellerHoldOf(locked)` 를 재서 넘긴다. 참이면 판매자 룸에 **`{ id, po_number, removed:true }` 만** 보낸다(반려된 초안 내용은 싣지 않는다). 화면은 기존 `seller-order-updated` 처리(다시 불러오기) 그대로.
- 승인 → `seller-order-created`(알림음·새 주문 표시)는 그대로 둔다 — 판매자가 다시 확인해야 하는 주문이 돌아온 것이라 맞다.
- **목록(`IncomingOrdersView`)**: `POStatus` 에 `pending_approval` 추가. hold 줄은 «전체»·«새 주문» 탭에 보이고, 상태 칸 = 호박색 글자 칩 «Awaiting owner approval»(이모지·아이콘 없음), 아래 한 줄 = 원인:
  `seller_raise` «You raised the total RM a → RM b» · `buyer_edit` «The buyer edited this order — not final until their owner approves» · `owner_revoke` «The owner withdrew approval».
  동작 단추는 전부 `status === 'submitted'` 등에 걸려 있어 저절로 안 나온다 — 「보기」·인쇄만 남는지 실측으로 확인. 상세 창 머리에 같은 문구의 안내 띠 + «Don't prepare or ship until it is approved».
  인상 저장 뒤 뜨는 안내(`amendPendingNotice`) 문구를 «목록에서 빠진다» 에서 «목록에 남고 승인되면 다시 확인» 으로 고친다.
  화면 위 기간 통계(매출·평균 주문 등)는 ~~hold 줄을 세지 않는다~~ → **2026-12-22 바뀜(D53)**: 들어온 주문 전부 − 취소(hold 포함). 서버 `GET /stats` 의 `data.period`(from·to)가 계산하고 화면은 다시 더하지 않는다.
- **보드(`boardColumn.ts`)**: `pending_approval` 이면서 `seller_hold` 가 있으면 `'new'` 칸, 없으면 지금처럼 `null`. 카드는 흐리게 + 같은 칩, 확인·거절 단추 없음. 보드의 `status=submitted` 불러오기가 위 2 규칙으로 hold 를 같이 받아 오므로 불러오기 코드는 안 바뀐다.
- i18n 4개 언어(en→ko→zh→ms). 🔒 `MainLayout.tsx` 는 안 건드린다(배지 무변경이라 필요 없음). 인쇄·KDS 보호 파일 무접촉.

#### 5. 검사 — 바뀌는 항목과 반증

| 항목 | 지금 | 바뀐 뒤 |
|---|---|---|
| `inventory` P8 (판매자 인상) | 인상 → 판매자 상세 404 | 상세 **200** · `seller_hold.cause='seller_raise'` · `?status=submitted` 목록에 있음 · `confirm`/`ship`/`prepare`/`amend` **409 `AWAITING_OWNER_APPROVAL`** · 승인 뒤 200 · `seller_hold=null` |
| `inventory` B5 (매장이 보낸 뒤 수정) | 판매자에게 안 보여야 통과 | 200 · `cause='buyer_edit'` |
| `pos` «판매자에게 draft/pending_approval 미노출» | 목록에 `pending_approval` 0 | 목록의 `pending_approval` 줄은 **전부 `seller_hold` 가 있어야** 하고 `draft` 0 · 상세 404 확인은 `sellerHoldOf` 가 `null` 인 주문으로 |
| 새 N1 | — | 승인 매장에서 매장이 새로 보낸 주문(한 번도 안 나감) → 판매자 목록에 없음 · 상세 404 · 동작 라우트 404 |
| 새 N2 | — | hold 중 매장이 한 번 더 고침 → **여전히 200**(시작 이벤트까지 거슬러 감) |
| 새 N3 | — | hold → 오너 반려(`draft`) → 판매자 404 → 매장이 다시 보냄(`pending_approval`, `submitted_at` 남아 있음) → **404** |
| 새 N4 | — | 승인된 `submitted` 주문을 오너가 승인취소 → 200 · `cause='owner_revoke'` |
| 새 N5 | — | 통계: hold 1건이면 `awaiting_owner=1` · `counts.submitted` 에 포함 · 배지 수(submitted)는 그대로 |
| jest `tests/seller-visibility.test.js` | — | `sellerHoldOf` 이벤트 열 사례(위 N1~N4 + `amended` 끼어듦 + `tracking_info` 문자열/없음) · `emitPoEvent` 가짜 io 로: 안 받은 승인 전 = 판매자 룸 0회 · hold = 1회 · 반려+`sellerSawBefore` = `removed` 만 |
| jest `boardColumn.test.ts` | 13건 | + hold → `'new'` · hold 표시 없는 `pending_approval` → `null` |

고장주입(각각 그 검사가 실제로 실패하는지 1회씩, HTTP 주입은 `pm2 restart` 뒤):
1. `sellerHoldOf` 가 늘 `null` → P8·B5·N4 실패(다시 사라짐).
2. `sellerHoldOf` 가 승인 대기면 늘 hold → N1·N3 실패(**승인 전 유출** — 이 설계에서 가장 중요한 반증).
3. 시작까지 거슬러 가지 않고 마지막 이벤트만 봄 → N2 실패.
4. `sellerActionBlock` 호출 제거 → P8 의 409 코드 단언 실패.
5. `emitPoEvent` 차단을 옛 글자 목록으로 되돌림 → jest «hold = 1회» 실패.

검증 기준(완료 조건): 위 검사 전부 통과 + 고장주입 5/5 실패 확인 · `verify-all --full`(프론트 변경 — 빌드 1회·sweep 1회) · 실브라우저로 데모 판매자 화면에서 인상 → 줄이 남고 칩·잠금 확인 → 오너 승인 → 새 주문으로 돌아옴(목록·보드 둘 다) · `check-print-guard` 변경 0 · `check-sensitive-diff`.
**되돌리기 어려운 변경(승인 전 주문의 공개 범위 = 보안 경계)** 이라 구현 뒤 Fable 판정 1회 대상. 설계와 다른 판단이 필요해지면 즉시 멈추고 올린다.

#### 6. 범위 밖

- 판매자가 대신 넣은 새 주문의 승인 대기 표시(위 1) · 판매자 쪽 인상 취소 · 반려됐을 때 판매자에게 메일(지금도 없음 — 화면에서 줄이 빠질 뿐) · hold 진입 때 판매자 메일(승인취소는 기존 메일 유지) · 매장이 고치기 전 내용의 보관·비교 표시.
- 운영 자료 손질 없음 — 배포 순간 hold 에 해당하는 기존 주문은 그냥 보이기 시작한다.

### 관련 파일

`utils/poOwnerApproval.js`(`applyAmendRaiseGate`·`isApprovalRequiredForPo`) · `utils/poAmend.js`(판정 단일 소스 — 후보 목록과 저장 검증이 같은 함수를 본다) ·
`routes/seller-orders.js`(라우트 2개) · `services/poRealtimeService.js`(`appendTrackingEvent` 확장) ·
`pages/IncomingOrders/IncomingOrdersView.tsx`(「품목 수정」 버튼·모달) ·
`pages/PurchaseOrders/PurchaseOrderDetailPage.tsx`(구매자 배너).

---

# 주문 준비 보드 (2026-11-05 · Fable 설계 · [Claude Code])
> Irene 원문: «브랜드제너럴에 주문관리를 할 수 있게 레스토랑 키친디스플레이처럼 관리하게 해주면 좋겠어. 항목별로 준비했다 배송하면 된다 정도로.» → Fable 권고 A → Irene «권고대로 진행해 줘». 판정 `.claude/fable-verdict-20261105-bg-order-kds.md`.

- **원리만 가져옴**: 칸 = 단계, 카드 = 주문, 카드는 가장 덜 끝난 품목 기준 한 칸. 🔒 주방화면(KitchenDisplayPage) 코드는 import·공용화하지 않는다.
- **화면**: «들어온 주문»(`IncomingOrdersView` — 브랜드·푸드코트·공급업체 공용) 머리에 «보드 / 목록» 전환. 기기마다 기억(`localStorage incomingOrders.view.<scope>`, 기본 목록). 보드 = `IncomingOrdersBoard.tsx`, 칸 배치 = `boardColumn.ts` `boardColumnOf`(순수 함수 · jest).
  - 칸: 새 주문(확인·거절) → 준비 중(품목마다 ✓ 준비함) → 보낼 준비 끝(보내기 — 기존 창) → 보냄(배송 완료 · ✎) → 오늘 끝남(접힌 줄 · 판매자 시간대 «오늘»).
  - 서비스 줄은 준비 대상 아님 · 서비스만 주문은 «보낼 준비 끝» 에서 «완료 처리» · 취소·거절은 보드에 없음 · 끌어다 놓기 없음(태블릿 실수 방지) · 체크 칸 44px.
  - 자료: 목록 API 를 진행 상태별(submitted·confirmed·shipped·in_transit 100건씩) + 끝난 상태 최근 30건씩 불러 «오늘» 만. 실시간 신호·확인/보내기 뒤 다시 불러옴.
- **데이터**: `purchase_order_items.prepared_at`(null = 미준비) 하나. 주문 상태 목록 무변경 · 새 표 0 · 재고·금액 무관(재고는 지금처럼 «보내기» 때만). 마이그 `scripts/migrate-po-item-prepared-at.js`(deploy · 멱등 · 백필 없음 — 보낸 줄은 «준비됨» 취급).
- **서버**: `POST /api/seller-orders/:id/prepare` { item_ids, prepared(기본 true) } — PO 행 잠금 · 확인 전 상태(submitted 등) 409 BAD_STATUS · 남의 줄 400 BAD_ITEM · 보낸 줄 400 ALREADY_SHIPPED_LINE(준비 취소도) · 서비스 줄 조용히 뺌 · 추적 이력 안 남김 · `seller-order-updated` 소켓. `/ship` 은 보낸 줄의 비어 있는 `prepared_at` 을 같이 채움. 목록·상세 GET 헤더 `unprepared_count`.
- **범위 밖**: 매장(구매자) 화면의 «준비 중» 표시 · 수량 나눠 준비 · 스테이션(냉장/냉동) 나눔 · 피킹 목록 인쇄(기존 인쇄 단추) · 주문 상태 추가.
- **검사**: health-check `inventory` «주문 준비» 2건(P1 가드 · P2 보내기가 준비 채움 — 고장주입 반증) · jest `boardColumn.test.ts` 13건.

## 출고 뒤 수량 정정 (correct-delivery) — 2026-11-07

> Irene: «고객이 받은 거 완료하거나 인보이스 결제 전에는 그대로 브랜드제너럴에서 주문내역 수정할 수 있어야 하는데 배송하고 나면 안되네. 그럼 미스했을 때 해결을 못하잖아.»
> 설계: `.claude/fable-design-20261107-post-delivery-amend.md` (Fable) · 판정 함수 `utils/poAmend.sellerCorrectionBlock`

| | 품목 수정 `amend` | **실제 보낸 양 정정 `correct-delivery`** |
|---|---|---|
| 때 | 출고 전 `submitted`·`confirmed` | 출고 뒤 `shipped`·`in_transit`·`delivered`·`partial_received`·`received` · **결제 전**(발주 `unpaid` · 대조 안 됨 · 청구서 paid/payment_submitted/cancelled 아님) |
| 할 수 있는 것 | 수량↑↓·교체·추가/삭제·인상(확인+오너 승인) | **줄이기만**(0 = 줄 제거, 최소 1줄) · 사유 필수 |
| 줄 | 지우고 다시 만듦 | 제자리 UPDATE(shipped_at·불량·반품 참조 보존) |
| 재고 | 없음 | 판매자 재고 되돌림(출고된 줄) · 구매자 재고 차감(이미 받은 양 > 새 양일 때) — 장부 `adjustment` · reason_code `seller_correction` |
| 청구서 | 있으면 거부 | 같은 트랜잭션에서 줄 다시 쓰기 + `finalizeInvoice` + 수정 이력(source `seller_correction`) · 묶인 정산서는 커밋 뒤 `followChildToSoa` |
| 배송비 | 판매자 규칙으로 재계산 | **그대로** |
| 상태 | 불변 | 불변(이벤트 `corrected`) |

- API `POST /api/seller-orders/:id/correct-delivery` `{ items: [{ item_id, quantity }], reason }`. 오류 코드: `BAD_STATUS` `ALREADY_PAID` `ALREADY_RECONCILED` `INVOICE_LOCKED`(409) `BAD_ITEM` `QTY_INCREASE` `NO_CHANGE` `LINE_HAS_RETURNS` `NO_LINES` `REASON_REQUIRED`.
- 목록·상세 응답 `can_correct` · `correct_blocked{code,message}` · `trade_invoice{id,invoice_number,status,total_amount}` — POST 와 같은 함수로 판정.
- 재고 되돌림은 반품 승인과 같은 함수 `services/poStockReversal.js`(`reverseBuyerStock`·`restoreSellerStock`) — 이때 반품 승인에 빠져 있던 «브랜드 자체 재고 프로덕트» 환원 분기도 출고와 대칭으로 더했다.
- 청구서 줄 모양은 `purchaseOrderService.tradeInvoiceLineAttrs` 하나(createTradeInvoice 와 공용).
- 화면: 받은 주문 목록 행·상세 «Correct quantities» → 정정 창(보낸 수량 입력·줄 금액 전후·배송비 그대로·청구서도 바뀜 안내·사유 필수) → 확인 창. 구매자 발주 상세 상단 정정 배너. 구매자에게 «Order Corrected» 메일(`seller_order_received`).
- 범위 밖: 주문 전체 미발송(출고 취소) · 단가·상품 교체·배송비 정정 · 더 보낸 경우(→ «주문 추가» 로 새 발주) · 외부(미가입) 공급업체(→ 인보이스 대조). 입고 배치 잔량·매장 마지막 매입가는 반품과 같이 건드리지 않는다(기존 한계).
- 검증: health-check `inventory` «출고 뒤 수량 정정» 5건(C1·C6·C8 / C2·C4 / C3·C5 / C9 / C10 자체재고 부풀림 금지) · 고장주입 6건(판매자 되돌림·청구서 재작성·받은 양 낮추기·ALREADY_PAID·C10 상한·pos net 0 글자 검사) · Fable 게이트 PASS `.claude/fable-gate-20261107-post-delivery-amend.md`.
- 자체재고 되돌림 상한: 출고(`/ship`)는 브랜드 자체재고 분기만 `min(주문량, 재고)` 로 0 에서 멈추므로(레시피·다이렉트는 음수 허용), 되돌림도 그 분기만 «장부 order_deduct 합 − 이미 되돌린 양» 까지. 반품 승인도 같은 상한을 탄다.

## 반품 — 판매자 직접 반품 · 금액 차감 · 결제 막기 — 2026-11-17

> Irene «incoming-orders 여기에서 아이템 한개씩 또는 주문 전체 반품 처리할 수 있어야 해. 그리고 고객도 신청해야 하고, 그럼 비용이 차감되고 결제가 된 경우 말고는 되어야 해.»
> 설계(Fable) `.claude/fable-design-20261117-po-returns-seller-and-deduct.md`

| 무엇 | 어디 |
|---|---|
| 판정 하나 `returnMoneyBlock(po, invoice, soa)` — 배송 뒤(received·partial_received·delivered) · 결제 안 된 주문만. 막힘 코드 `BAD_STATUS`·`ALREADY_PAID`·`INVOICE_LOCKED`(청구서 paid/payment_submitted/cancelled/낸 금액>0)·`SOA_LOCKED`. 통과: unpaid · refunded · 직영 정산(INTERNAL) · 대조 끝난 외부 업체 | `utils/poAmend.js` |
| 판매자 직접 반품 `POST /api/seller-orders/:id/returns` `{ items:[{purchase_order_item_id, quantity}], reason }` — 넣는 즉시 승인(한 트랜잭션 · 한 줄 실패면 전부 롤백). «주문 전체» 는 화면이 모든 줄을 `returnable_qty` 로 채워 같은 POST | `routes/po-returns.js` |
| 구매자 신청 `POST /api/purchase-orders/:id/returns` (그대로) → 판매자 승인. 외부 업체는 구매자가 닫음(그대로) | 같은 파일 |
| 승인 본체 `approveReturnCore` — 판정 → 합산 검사 → 재고 되돌림(`poStockReversal`) → **금액 차감** → 반품 행 승인. 커밋 뒤 정산서 따라가기 · 구매자 메일 | 같은 파일 |
| 금액 차감 — 거래 청구서 `additional_charges` 에 음수 줄(`kind:'po_return'`) + `finalizeInvoice` + 수정 이력 `source:'po_return'` · 발주 `returned_amount` += · 이벤트 `returned`. 차감액 = 수량 × 반품 행 단가(대조된 줄은 청구가). 배송비·세금 그대로. **Credit Note 는 더 안 만든다** | `services/poReturnDeduction.js` |
| 발주 낼 금액 = 기존 금액 − `returned_amount` (두 갈래 모두) | `services/purchaseOrderPayment.payableFrom` |
| 외부 업체 대조가 요금 줄을 다시 만들 때 승인 반품 줄을 덧붙임 — «청구서 총액 = 적은 총액 − 반품» | `services/reconcileInvoiceSync.js` |
| 목록·상세 장식 `can_return`·`return_blocked`·`returned_amount` · 줄 `returned_qty`·`return_pending_qty`·`returnable_qty` | `poReturnDeduction.attachReturnState` (판매자 목록/상세 · 구매자 상세) |
| DB 칸 4 — `purchase_order_returns.initiated_by`·`deducted_invoice_id`·`deducted_amount` · `purchase_orders.returned_amount` | `scripts/migrate-po-return-deduction.js` (deploy) |
| 화면 — 판매자 «Return items»(목록 행·상세) + `SellerReturnModal.tsx` · 승인/거절은 공용 확인 창 · 구매자 «Return all»·합계·«Returned −X · To pay Y» | `pages/IncomingOrders/*` · `pages/PurchaseOrders/PurchaseOrderDetailPage.tsx` |

**알려진 한계:** 외부 업체가 반품을 이미 뺀 새 청구서를 보내 그 금액으로 다시 대조하면 두 번 빠질 수 있다(반품 줄이 청구서에 보이므로 사람이 알아챌 수 있음).
**범위 밖:** 결제된 주문의 반품·환불 · 받기 전 회수(«수량 정정» 몫) · 구매 통계가 `po.total_amount` 를 그대로 더하는 곳 · 옛 승인 반품(Credit Note 만 있고 청구서 그대로) 소급 — Irene 결정 대기.
**검사:** health-check `inventory --grep=반품` R1~R4·R5~R8·R10 · `invoice-pay-flow` R9 · 고장주입 3건(차감 호출 제거 / paid 판정 제거 / 대조 반품 줄 제거 → 각각 실패 확인).

## 주문 취소 · 결제 후 반품 환불 — 2026-11-23

> Irene «incoming-orders 이거 주문 삭제하는 게 없어. 배송완료해도 수정이나 삭제가 필요한 경우 해야 해. 인보이스도 같이 바뀌어야 하고 결제 안된 건. 그리고 고객이 돌려보내거나 환불요청 하는 거 기능 정확히 하고 서로 승인하고 대응하게 제대로 검증하고 보완해줘.»
> 설계(Fable) `.claude/fable-design-20261123-seller-order-cancel-edit-refund.md`

**주문 취소(«삭제»)** — 기록을 지우지 않고 취소로 남긴다(청구서 번호·재고 장부가 끊기지 않게). 되살리기 없음(«Add order» 로 다시 넣기).

| 무엇 | 어디 |
|---|---|
| 판정 `sellerCancelBlock(po, invoice, soa, returns)` — 확정 뒤 모든 단계(confirmed~received·delivery_failed). 막힘 `BAD_STATUS`(submitted=기존 Reject) · `RETURN_PENDING` 409 · `HAS_RETURNS` · `ALREADY_PAID` · `INVOICE_LOCKED` 409(청구서 paid/payment_submitted/낸 금액>0) · `SOA_LOCKED` 409. 직영 정산 통과 | `utils/poAmend.js` |
| `POST /api/seller-orders/:id/cancel {reason}`(3자 이상) — 한 트랜잭션: 받은 줄 구매자 재고 −(받은 양 0) · 출고된 줄 판매자 재고 +(주문 양) · 청구서 `cancelled`(번호·줄·총액 그대로 · 정산서에서 풀림 · 직영은 낸 금액 0 · 이력 `seller_cancel`) · 발주 `cancelled`. 커밋 뒤 정산서 합계 재계산 → 비면 정산서도 취소(`externalSoa.closeSoaIfEmpty`) · 구매자 메일 | `routes/seller-orders.js` |
| 목록·상세 `can_cancel`·`cancel_blocked` — 반품 장식과 같은 쿼리 | `poReturnDeduction.attachReturnState` |
| 취소된 발주에 결제 기록 금지(`recordPayment` 400) | `services/purchaseOrderPayment.js` |

**배송 뒤 수정** — 기존 «Correct quantities»(줄이기·줄 빼기·청구서 다시 쓰기) 그대로. 전부 0 이면 `NO_LINES` «cancel the order instead» + 화면이 «대신 주문 취소» 단추. 늘리기·단가·상품 교체는 취소 후 다시 넣기.

**반품·환불 — 누가 시작하고 누가 닫나**

| 상황 | 시작 | 닫음 | 돈 |
|---|---|---|---|
| 결제 전 | 구매자 신청 / 판매자 직접 | 판매자 승인·거절 / 즉시 | 청구서에서 뺌(11-17) |
| **결제 후** | 구매자 신청 / 판매자 직접 | 판매자 승인 / 즉시 | **환불할 금액(pending) → 판매자 «환불 보냄»(sent) → 구매자 «받았음»(confirmed) / «못 받았음»(pending 으로)** |
| 외부(미가입) 업체 | 구매자 | 구매자 | 결제 후면 구매자가 pending 에서 바로 «받았음» |
| 신청 철회 | 구매자(requested 만) | — | 없음 |

| 무엇 | 어디 |
|---|---|
| 정산 방식 `returnSettlement(po, invoice, soa)` → `{block}` 또는 `{mode:'deduct'|'refund'}`. 결제된 발주·청구서·정산서 = refund · 청구서/정산서 결제 제출 중·청구서 취소·부분 결제 = 막힘. `returnMoneyBlock` 은 껍데기 | `utils/poAmend.js` |
| 승인 본체가 mode 로 갈림 — refund 면 낸 청구서·정산서 무접촉, `poRefund.addToPending`(같은 발주 pending 행에 더함) · 반품 행 `refund_id` · `returned_amount` += | `routes/po-returns.js` · `services/poRefund.js` |
| 환불 라우트 — `GET /seller-orders/:id/refunds` · `GET /purchase-orders/:id/refunds` · `POST /seller-orders/:id/refunds/:rid/sent {method, reference?, note?}` · `POST /purchase-orders/:id/refunds/:rid/confirm {received_method}` · `.../dispute {note}`. 발주·환불 행 잠금 | `routes/po-refunds.js` |
| 드로어 — 구매자 «현금으로 받음» + 매장 발주: 넣는 금액 = min(환불액, 순출금 − 낼 금액). 이체·카드로 낸 주문은 0 | `services/poRefund.confirmReceived` |
| 신청 철회 `POST /purchase-orders/:id/returns/:rid/withdraw` → `withdrawn`(새 상태값) | `routes/po-returns.js` |
| 판매자 알림(신청·철회·받았음·못 받았음) — 새 틀·카테고리 없음 | `services/poNotifications.fireSellerReturnRefundNotification` |
| 구매자 «결제 되돌리기» 가드 — 판매자가 입금 확인한 결제(`paid_by_user_id` 없음·직영 아님·외부 업체 아님)는 409 `SELLER_CONFIRMED`(실호출 재현 뒤 넣음) | `routes/purchase-orders-workflow.js` refund-payment |
| DB — 새 표 `purchase_order_refunds` · `purchase_order_returns.refund_id` · 반품 상태 `withdrawn`(expandEnum) | `scripts/migrate-po-cancel-refund.js` (deploy) |
| 화면 — 판매자 «Cancel order»(행·상세) + `SellerCancelModal.tsx` · `SellerRefundPanel.tsx` · 행 표시 «Return requested»·«Refund due»·«Refund sent» · 구매자 `BuyerRefundCard.tsx` · «Withdraw request» · «The seller cancelled this order» | `pages/IncomingOrders/*` · `pages/PurchaseOrders/*` |

**범위 밖:** 결제된 주문의 취소(반품→환불로) · 결제됐는데 아직 «받음» 전인 주문은 반품 수량 0(자동 수령 뒤 가능) · 카드 자동 환불·환불 문서 · 구매자의 확정 주문 취소 «요청» · 통계의 환불·취소 반영 · 구매자 발주 목록의 환불 표시(상세·메일만).
**검사:** health-check `inventory` F1~F11 · 고장주입 4건(취소의 판매자 재고 복귀 제거 / 청구서 취소 제거 / 취소 판정 paid 줄 제거 / 승인 mode 를 항상 차감 → 각각 실패 확인).

## 한 번에 배송완료 · 할 일 탭 · 결제는 청구서 화면 — 2026-12-12

설계(단일 진실): `.claude/fable-design-20261212-seller-delivery-one-step.md` (Fable). Irene 지시 «우린 배송완료. 고객이 확인완료야» · «결제 관련은 주문/배송관리와 결제관리를 나눠».

| 상태 | 뜻 | 판매자 단추 |
|---|---|---|
| `submitted` | 새 주문 | 확정 / 거부 |
| `confirmed` | 확정, 아직 안 보냄 | **배송완료** (`ship`) — 전부 보내면 곧바로 `delivered` |
| `shipped` | **판매자 할 일이 남은 주문** — 일부만 보냄 / 옛 «배송 시작» 주문 | 나머지 배송완료 (`shipRemaining`) / 배송완료 (`deliver`, 옛 주문 전용) |
| `delivered` | 우리 일 끝 · 고객 확인 대기 · 자동 완료 | 없음 |
| `received` / `partial_received` | 고객 확인 완료 | 그대로 |

- 불변식: **`shipped` = 판매자가 아직 눌러야 할 것이 있는 주문.** 전량 `/ship` → `delivered` + 청구서 발행(`when:'delivered'`) + 구매자 메일 «Delivered · confirm receipt» **한 통**. 일부 발송은 `shipped`·청구서 없음·자동 완료 없음.
- 자동 완료 기한 = max(배송완료 시각, 도착 예정일) + 72h. 도착 예정일이 날짜가 아니거나 14일 넘게 뒤면 무시(`poAutoReceiveService.etaOf`).
- 옛 `shipped` 주문은 일괄 전환하지 않는다 — «할 일» 에 «배송완료» 단추로 남는다(2026-12-12 운영 2건: 브랜드 13·2 각 1건).
- 판매 주문 탭: `할 일(todo · 첫 화면)` · 새 주문 · 확정 · `고객 확인 대기(delivered)` · 완료 · 취소 · 전체. «할 일» 조건 = `utils/sellerVisibility.sellerTodoCond`(submitted/confirmed/shipped · 승인 대기 · 반품 신청 · 환불 대기 · 30일 안 받은 주문 중 출고 기록 없음). 판매자 할 일 `orders_to_ship` = confirmed + shipped.
- 결제 표시: 서버 `payment_mode`(per_order/monthly/internal) → 화면 `sellerPaymentTag` — 월 정산·직영은 회색. 결제 일은 «Trade Invoices» 의 «받을 돈» 보기(`?view=collect` · 미결제 중 `collect_mode` ∈ per_order·statement). 주문 화면 «결제 관리 →» 링크.
