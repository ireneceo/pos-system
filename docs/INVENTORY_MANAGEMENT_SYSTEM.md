> 구조는 `docs/TRADE_STRUCTURE.md` 가 단일 기준입니다. 재료·상품·가격 판단은 그 문서부터 읽으세요.

# Inventory Management System - 재고 관리 시스템

**작성일:** 2025-12-19
**프로젝트:** Purple POS System
**Phase:** Phase 3 - Advanced Inventory
**상태:** 개발 예정

---

## 목차

1. [개요](#개요)
2. [핵심 개념](#핵심-개념)
3. [사용자 워크플로우](#사용자-워크플로우)
4. [데이터베이스 설계](#데이터베이스-설계)
5. [API 설계](#api-설계)
6. [Frontend 설계](#frontend-설계)
7. [계산 로직](#계산-로직)
8. [UI/UX 가이드](#uiux-가이드)

---

## 개요

### 목적
- 레스토랑의 재료 재고를 체계적으로 관리
- 판매 시 자동 재고 차감으로 실시간 재고 파악
- 정기 재고 실사를 통한 Loss(로스) 분석
- 발주 필요 시점 및 수량 자동 제안

### 핵심 원칙
1. **단순함**: 복잡한 설정 없이 바로 사용 가능
2. **자동화**: 판매 시 자동 차감, 알림 자동 생성
3. **투명성**: 모든 재고 변동 내역 기록
4. **실용성**: 실제 레스토랑 운영에 맞는 기능

---

## 핵심 개념

### 1. 두 가지 재고

| 구분 | 설명 | 관리 방식 |
|------|------|----------|
| **이론 재고** | 시스템이 계산한 재고 | 자동 (입고 - 판매) |
| **실사 재고** | 실제로 센 재고 | 수동 (재고 실사) |

```
이론 재고 = 초기 재고 + 입고량 - 판매 차감량 - 폐기량
```

### 2. Loss (로스)

```
Loss = 이론 재고 - 실사 재고
```

**Loss가 발생하는 원인:**
- 폐기 (유통기한 만료, 품질 불량)
- 파손 (취급 중 파손)
- 레시피 오차 (실제 사용량 > 레시피 기준)
- 미등록 사용 (시식, 직원 식사 등)
- 도난

### 3. 안전 재고 (Min Stock)

```
안전 재고 = 발주 후 입고까지 필요한 최소 재고량
```

재고가 안전 재고 이하로 떨어지면 알림 발생

### 4. 발주점 (Reorder Point)

```
발주점 = (일평균 사용량 × 발주 리드타임) + 안전 재고
```

재고가 발주점 이하면 발주 필요

---

## 사용자 워크플로우

### Step 1: 초기 재고 설정 (최초 1회)

```
재고 관리 시작:
1. Inventory 메뉴 진입
2. "재고 초기화" 버튼 클릭
3. 각 재료별 현재 보유 수량 입력
4. 저장 → 이것이 시작점
```

**안내 메시지:**
> "현재 보유한 재료의 실제 수량을 입력해주세요.
> 이 수량이 재고 관리의 시작점이 됩니다."

### Step 2: 일상 운영 (자동)

```
[주문 발생]
    │
    ├─→ 주문 완료 시
    │      └─→ 레시피에 따라 재료 자동 차감
    │
[입고 처리]
    │
    ├─→ 물건 도착 시
    │      └─→ 입고 등록 → 재고 증가
    │
[폐기 처리]
    │
    └─→ 폐기 발생 시
           └─→ 폐기 등록 → 재고 감소
```

**자동 차감 예시:**
> 토마토 수프 2개 판매
> → 토마토 1kg, 양파 0.4kg, 소금 0.02kg 자동 차감

### Step 3: 정기 재고 실사 (주기적)

```
실사 권장 주기:
- 소규모 매장: 주 1회
- 중규모 매장: 주 2회
- 대규모 매장: 매일

실사 프로세스:
1. "새 재고 실사" 시작
2. 각 재료 실제 수량 측정 후 입력
3. 시스템이 이론 재고와 비교
4. 차이(Loss) 확인 및 원인 선택
5. 실사 완료 → 재고 리셋
```

**안내 메시지:**
> "재고 실사를 완료하면 이론 재고가 실사 재고로 업데이트됩니다.
> 차이가 있는 재료는 Loss로 기록됩니다."

### Step 4: 발주 (필요 시)

```
발주 제안 확인:
1. "발주 제안" 섹션에서 부족한 재료 확인
2. 제안 수량 참고하여 발주
3. 입고 시 "입고 처리"로 재고 반영
```

---

## 데이터베이스 설계

### ingredients 테이블 (기존 + 추가 필드)

```sql
-- 추가 필드
ALTER TABLE ingredients ADD COLUMN (
  -- 마지막 실사 정보
  last_actual_stock DECIMAL(10, 2) DEFAULT 0
    COMMENT '마지막 실사 시 측정값',
  last_stock_take_at TIMESTAMP NULL
    COMMENT '마지막 실사 일시',

  -- 사용량 분석
  avg_daily_usage DECIMAL(10, 4) DEFAULT 0
    COMMENT '최근 30일 평균 일일 사용량',

  -- 발주 설정
  lead_time_days INT DEFAULT 2
    COMMENT '발주 후 입고까지 소요일'
);

-- current_stock: 현재 이론 재고
-- min_stock: 안전 재고 (기존)
```

### inventory_transactions 테이블

```sql
CREATE TABLE inventory_transactions (
  id INT PRIMARY KEY AUTO_INCREMENT,
  restaurant_id INT NOT NULL,
  ingredient_id INT NOT NULL,

  -- 거래 유형
  transaction_type ENUM(
    'initial',        -- 초기 재고 설정
    'purchase',       -- 구매 입고
    'order_deduct',   -- 주문 차감 (자동)
    'stock_take',     -- 재고 실사 조정
    'waste',          -- 폐기
    'adjustment'      -- 기타 조정
  ) NOT NULL,

  -- 수량
  quantity_change DECIMAL(10, 4) NOT NULL
    COMMENT '양수: 증가, 음수: 감소',
  unit VARCHAR(20) NOT NULL,
  stock_after DECIMAL(10, 2) NOT NULL
    COMMENT '거래 후 재고',

  -- 참조
  order_id INT NULL,
  stock_take_id INT NULL,

  -- 메타
  notes TEXT,
  created_by INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),

  INDEX idx_restaurant_date (restaurant_id, created_at),
  INDEX idx_ingredient (ingredient_id)
);
```

### stock_takes 테이블

```sql
CREATE TABLE stock_takes (
  id INT PRIMARY KEY AUTO_INCREMENT,
  restaurant_id INT NOT NULL,

  stock_take_date DATE NOT NULL,
  status ENUM('in_progress', 'completed', 'cancelled') DEFAULT 'in_progress',

  -- 요약 (완료 시)
  total_items INT DEFAULT 0,
  items_with_variance INT DEFAULT 0,
  total_variance_value DECIMAL(12, 2) NULL
    COMMENT 'Loss 총 금액',
  variance_percentage DECIMAL(5, 2) NULL
    COMMENT 'Loss 비율(%)',

  completed_at TIMESTAMP NULL,
  notes TEXT,
  created_by INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  INDEX idx_restaurant_date (restaurant_id, stock_take_date)
);
```

### stock_take_items 테이블

```sql
CREATE TABLE stock_take_items (
  id INT PRIMARY KEY AUTO_INCREMENT,
  stock_take_id INT NOT NULL,
  ingredient_id INT NOT NULL,

  -- 재고 비교
  theoretical_stock DECIMAL(10, 2) NOT NULL,
  actual_stock DECIMAL(10, 2) NULL,
  variance DECIMAL(10, 2) NULL
    COMMENT '이론 - 실사',

  -- 금액
  unit_cost DECIMAL(10, 4) NOT NULL,
  variance_value DECIMAL(10, 2) NULL,

  -- 차이 원인
  variance_reason ENUM(
    'waste',           -- 폐기
    'breakage',        -- 파손
    'recipe_variance', -- 레시피 오차
    'unrecorded',      -- 미등록 사용
    'measurement',     -- 측정 오차
    'other'            -- 기타
  ) NULL,

  notes TEXT,
  counted_at TIMESTAMP NULL,

  FOREIGN KEY (stock_take_id) REFERENCES stock_takes(id) ON DELETE CASCADE,
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id)
);
```

### stock_alerts 테이블

```sql
CREATE TABLE stock_alerts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  restaurant_id INT NOT NULL,
  ingredient_id INT NOT NULL,

  alert_type ENUM('low_stock', 'out_of_stock') NOT NULL,

  current_stock DECIMAL(10, 2),
  min_stock DECIMAL(10, 2),
  suggested_order_qty DECIMAL(10, 2),

  is_resolved BOOLEAN DEFAULT FALSE,
  resolved_at TIMESTAMP NULL,

  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
  FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),

  INDEX idx_unresolved (restaurant_id, is_resolved, created_at)
);
```

---

## API 설계

### 재고 현황

| Method | Endpoint | 설명 |
|--------|----------|------|
| GET | `/api/restaurants/:id/inventory` | 재고 현황 (전체) |
| GET | `/api/restaurants/:id/inventory/summary` | 요약 (Low Stock 개수 등) |
| GET | `/api/restaurants/:id/inventory/alerts` | 알림 목록 |
| PUT | `/api/restaurants/:id/inventory/alerts/:id/resolve` | 알림 해결 |

### 재고 변동

| Method | Endpoint | 설명 |
|--------|----------|------|
| POST | `/api/restaurants/:id/inventory/initial` | 초기 재고 설정 |
| POST | `/api/restaurants/:id/inventory/receive` | 입고 처리 |
| POST | `/api/restaurants/:id/inventory/waste` | 폐기 처리 |
| POST | `/api/restaurants/:id/inventory/adjust` | 수동 조정 |
| GET | `/api/restaurants/:id/inventory/transactions` | 거래 내역 |

### 재고 실사

| Method | Endpoint | 설명 |
|--------|----------|------|
| GET | `/api/restaurants/:id/stock-takes` | 실사 목록 |
| POST | `/api/restaurants/:id/stock-takes` | 새 실사 시작 |
| GET | `/api/restaurants/:id/stock-takes/:id` | 실사 상세 |
| PUT | `/api/restaurants/:id/stock-takes/:id/items` | 실사 항목 업데이트 |
| POST | `/api/restaurants/:id/stock-takes/:id/complete` | 실사 완료 |

### 발주 제안

| Method | Endpoint | 설명 |
|--------|----------|------|
| GET | `/api/restaurants/:id/inventory/reorder-suggestions` | 발주 제안 목록 |

### ⚠️ 연결 여부와 부족 여부는 다른 질문이다 (2026-08-25)

**발주 제안(suggestions)은 "재고가 부족한가"만 답한다.** `min_stock > 0 && 현재고 < min_stock`
인 것만 담기 때문에, **최소치를 정하지 않은 품목은 공급처가 멀쩡히 연결돼 있어도 여기에 안 나온다.**

> 2026-11-03 갱신: 발주 제안(`GET /api/purchase-orders/suggestions`)은 이제 `min_stock` 필터 없이 **발주점 단일 공식**(`utils/reorderMath`)으로 판단한다 — 아래 «발주 전망» 절. 그래도 «기준 없음»(최소치·사용량 둘 다 없음) 품목은 제안에 안 나온다. 연결 여부와 부족 여부를 나누는 원칙은 그대로다.

재고 화면이 이걸 "공급처가 연결됐는가"의 근거로 쓴 적이 있었고(2026-08-24~25),
그 결과 **운영 브랜드 285건·매장 77건이 "No supplier linked" 로 표시되며 주문 버튼이 사라졌다.**
게다가 이 라우트는 `ingredients`/`ingredient_id` 만 보므로 BG 재고아이템
(`product_ingredients`/`product_ingredient_id`)은 애초에 잡히지 않는다.

**연결 여부는 별도 필드로 답한다:**

| 대상 | 연결 여부 판정 |
|------|----------------|
| 매장(RA) | `GET /api/restaurants/:id/inventory` 응답의 **`has_seller_source`** (`routes/inventory-core.js`) |
| 브랜드(BG) | `GET /api/product-ingredients?include=sellers` 의 **`sellers` 배열 길이** |

화면(`components/Inventory/sections/StockListSection.tsx`)에서
- **주문 가능 여부** = `has_seller_source`
- **일괄발주 체크박스**(부족분 담기) = 발주 제안 유무 (`canBulkSelect`)
로 분리돼 있다. 이 둘을 다시 한 값으로 합치지 말 것.
회귀 스펙: `dev-frontend/e2e/inventory-seller-link.spec.js`

### 발주 전망 · 누르면 끝나는 발주 (2026-11-03 · Fable 설계 `.claude/fable-design-20261103-stock-foresight-oneclick-po.md`)

- **한 공식:** `GET /api/purchase-orders/suggestions`(재고 화면 일괄 발주·발주 목록 제안 패널) = `utils/reorderMath` (`compute` — 대시보드 `reorder-suggestions` 와 같은 식). 매장·브랜드 두 분기가 `buildSuggestionRows` 하나를 쓴다.
- **입력:** 하루 사용량(장부 28일 · 7일 미만이면 수동 `manual_daily_usage`) · 리드타임 `max(품목, 우선 연결)` · 오는 중 발주 · **브랜드(BG)는 «약속한 양»** = 매장이 브랜드에 주문해 아직 안 보낸 줄(`OPEN_OUTBOUND_STATUSES`, `shipped_at IS NULL`)을 재고아이템 단위로 환산(출고 차감과 같은 갈래)해 가용 재고에서 뺀다.
- **단계:** `out`(가용 ≤ 0 · 약속 초과면 기준 없어도) · `order_now`(발주점 이하) · `soon`(7일 안에 발주점) · `ok` · `no_basis`. 목록에는 out·order_now·soon 만, ok·no_basis 는 `summary` 수(+ `no_basis_ids`)만.
- **주문 수량:** `orderQtyFor` = 재고 단위 제안 → 주문 단위 **올림** → 판매자 **최소주문수량**(`minOrderRulesByMapping`, 값 1 = 미정) 올려 맞춤. `suggested_qty` = 주문 단위 수량(이전엔 재고 단위라 conv≠1 이면 단위가 틀렸다). 무료배송 기준금액은 창에서 **안내만**(자동으로 채우지 않는다).
- **화면:** 재고 화면 위 «Reorder outlook» 띠(4칸 · 누르면 목록 필터) · «Add what's needed» = out+order_now(토글로 soon) 중 연결 있는 것 → 판매자별 창 → Send(확인 없이 보내지 않음) · 연결 없는 품목은 창 아래 «Needs a supplier link — not sent».
- **검사:** jest `tests/reorder-math.test.js` · health-check «재고 전망» ①~⑥.

---

## Frontend 설계

### 페이지 구조

```
/restaurant/:id/inventory
├── Dashboard (기본) - 재고 현황 요약
├── /list - 재료별 재고 목록
├── /stock-take - 재고 실사
└── /history - 거래 내역
```

### Dashboard (재고 현황)

**레이아웃:**
```
┌─────────────────────────────────────────────────────────────┐
│  Inventory                                    [재고 실사]   │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌────────────┐ ┌────────────┐ ┌────────────┐              │
│  │ 총 재료    │ │ 재고 부족  │ │ 이번달 Loss │              │
│  │   24개    │ │    3개    │ │  RM 156    │              │
│  └────────────┘ └────────────┘ └────────────┘              │
│                                                             │
│  Low Stock Alerts                                           │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ 토마토   1.2kg / 3kg (안전재고)     [입고] [무시]   │   │
│  │ 양파     0.5kg / 2kg (안전재고)     [입고] [무시]   │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  발주 제안                                                   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ 재료   │ 현재고 │ 일평균 │ 제안수량 │ 예상금액      │   │
│  │ 토마토 │ 1.2kg │ 2kg  │ 10kg   │ RM 50       │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  Quick Actions                                              │
│  [+ 입고 등록]  [+ 폐기 등록]  [거래 내역 보기]              │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 재료별 재고 목록 (/list)

**레이아웃:**
```
┌─────────────────────────────────────────────────────────────┐
│  Stock List                              [Search...] [필터] │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ 토마토                                    LOW STOCK │   │
│  │ 현재고: 1.2kg  |  안전재고: 3kg  |  단가: RM 5/kg  │   │
│  │ 일평균: 2kg    |  마지막 실사: 2일 전              │   │
│  │                               [입고] [폐기] [내역] │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ 양파                                       NORMAL   │   │
│  │ 현재고: 5.0kg  |  안전재고: 2kg  |  단가: RM 3/kg  │   │
│  │ 일평균: 1kg    |  마지막 실사: 2일 전              │   │
│  │                               [입고] [폐기] [내역] │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 재고 실사 (/stock-take)

**레이아웃:**
```
┌─────────────────────────────────────────────────────────────┐
│  Stock Take - 2025-12-19                   [완료] [취소]    │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  안내: 각 재료의 실제 수량을 측정하여 입력해주세요.          │
│       완료 시 이론 재고가 실사 재고로 업데이트됩니다.        │
│                                                             │
│  진행률: ████████░░ 16/20 완료                              │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ 재료     │ 이론재고 │ 실사재고  │ 차이    │ 원인    │   │
│  ├──────────┼──────────┼───────────┼─────────┼─────────┤   │
│  │ 토마토   │ 8.5kg   │ [7.2    ] │ -1.3kg  │ [폐기▼] │   │
│  │ 양파     │ 3.2kg   │ [3.0    ] │ -0.2kg  │ [선택▼] │   │
│  │ 소금     │ 0.5kg   │ [       ] │ -       │         │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  Loss 예상: RM 7.10 (0.8%)                                  │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 입고/폐기 모달

**입고 모달:**
```
┌─────────────────────────────────────────┐
│  입고 등록                         [X]  │
├─────────────────────────────────────────┤
│                                         │
│  재료 선택                              │
│  [토마토                           ▼]   │
│                                         │
│  수량                                   │
│  [10        ] kg                        │
│                                         │
│  메모 (선택)                            │
│  [                                  ]   │
│                                         │
│           [취소]  [입고 등록]           │
│                                         │
└─────────────────────────────────────────┘
```

---

## 계산 로직

### 🔴 0. 주문 라인에서 상품을 알아내는 법 (2026-09-02 — 반드시 먼저 읽을 것)

**차감이 도는 것보다 먼저 "무엇이 팔렸는지"를 알아내야 한다. 여기가 조용히 깨져 있었다.**

POS 가 저장하는 주문 라인에는 **`product_id` 가 없다.** 상품은 `menuItem.id` 에 있고,
`id` 에는 카트 임시값(`order-<timestamp>`)이 들어 있다:
```json
{ "id": "order-1788352827589", "menuItem": { "id": "43", "name": "S1 Sundubu-jjigae" },
  "name": "S1 Sundubu-jjigae", "price": 15, "quantity": 2 }
```
차감 서비스만 `item.product_id || item.id` 로 읽어 **임시값을 상품 id 로 오인**했고, 그 결과
**POS 로 들어온 모든 주문이 전 매장에서 한 번도 재고를 깎지 못했다**(운영 실측: 완료 라인
1,444건 중 `product_id` 를 가진 라인 **0건**, `order_deduct` 원장 0건).

**규칙: 주문 라인 → 상품 id 해석은 `utils/stationEnrichment.js` 의 `resolveProductId` 하나만 쓴다.**
인쇄(스테이션 라우팅)와 **같은 함수**다. 후보 순서 `menu_item_id → product_id → menuItem.id → id`,
숫자만 인정(`order-…` 는 걸러진다). **새 해석 규칙을 만들지 말 것** — 이 결함이 정확히 "규칙 두 벌"에서 났다.

- 세트는 `set_components` 를 쓴다. 여긴 숫자 `product_id` 가 정상적으로 들어 있다(운영 103/103).
  표시용 `set_items`(`menuItemId`)는 **읽지 않는다**.
- 해석 실패는 `unresolved_line` 으로 따로 센다. **"상품 식별 불가" ≠ "레시피 없음"** —
  둘을 섞은 것이 이 결함을 오래 숨긴 관측 구멍이었다.
- 안전망: `health-check --category=inventory` 의 **POS 라인 모양 계약**(라우트 실호출).
  서비스를 `{ id, product_id }` 로 직접 호출하는 테스트만으로는 이 결함을 **못 잡는다**.

### 1. 주문 시 재고 차감

> 2027-01-01 (결정 D81): 처리할 양 = 주문 요구량 − 이미 처리한 양. 재고가 모자라면 있는 만큼만 빼고 못 뺀 몫은 `stock_shortfalls` 에 적는다(재고·장부는 음수로 안 감). 되돌려 품목을 더하면 늘어난 만큼만 더 처리한다 — 구조는 `docs/TRADE_STRUCTURE.md` §5-13.
>
> 2026-12-29 (결정 D73): 같은 몫은 두 번 빼지 않는다. 실제 코드 = `services/inventoryDeductionService.js` · 수율 규칙 = `utils/recipeYield.js`. 아래는 줄인 예시.

```javascript
// Order 완료 시 호출
async function deductInventoryForOrder(order) {
  for (const item of order.items) {
    const product = await Product.findByPk(item.product_id);
    if (!product.recipe_id) continue;

    const recipeIngredients = await RecipeIngredient.findAll({
      where: { recipe_id: product.recipe_id }
    });

    for (const ri of recipeIngredients) {
      // 차감량 = 재료 단위로 환산한 레시피 수량 × 주문 수량 × perSaleFactor(1/수율 · 무게 수율은 1)
      const deductQty = convertQuantity(ri.quantity, ri.unit, stockUnit) * item.quantity * perSaleFactor(recipe);

      // 재고 차감
      await Ingredient.decrement('current_stock', {
        by: deductQty,
        where: { id: ri.ingredient_id }
      });

      // 거래 기록
      await InventoryTransaction.create({
        restaurant_id: order.restaurant_id,
        ingredient_id: ri.ingredient_id,
        transaction_type: 'order_deduct',
        quantity_change: -deductQty,
        // ...
      });

      // 알림 체크
      await checkAndCreateAlert(ingredient);
    }
  }
}
```

### 2. 발주 제안 계산

```javascript
async function getReorderSuggestions(restaurantId) {
  const ingredients = await Ingredient.findAll({
    where: { restaurant_id: restaurantId }
  });

  const suggestions = [];

  for (const ing of ingredients) {
    // 발주점 = (일평균 × 리드타임) + 안전재고
    const reorderPoint = (ing.avg_daily_usage * ing.lead_time_days)
                        + parseFloat(ing.min_stock);

    // 현재고 ≤ 발주점이면 발주 필요
    if (parseFloat(ing.current_stock) <= reorderPoint) {
      // 제안 수량 = 발주점 - 현재고 + (일평균 × 7일)
      const suggestedQty = reorderPoint
                          - parseFloat(ing.current_stock)
                          + (ing.avg_daily_usage * 7);

      // effective_cost: restaurant override가 있으면 My Cost, 없으면 Brand Cost
      const effectiveCost = getEffectiveCost(ing, costMap);
      suggestions.push({
        ingredient: ing,
        current_stock: ing.current_stock,
        reorder_point: reorderPoint,
        suggested_qty: Math.ceil(suggestedQty),
        estimated_cost: suggestedQty * effectiveCost
      });
    }
  }

  return suggestions;
}
```

### 3. 일평균 사용량 계산

```javascript
// 매일 자정 또는 실시간 계산
async function updateAvgDailyUsage(ingredientId) {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const result = await InventoryTransaction.findOne({
    where: {
      ingredient_id: ingredientId,
      transaction_type: 'order_deduct',
      created_at: { [Op.gte]: thirtyDaysAgo }
    },
    attributes: [
      [sequelize.fn('SUM', sequelize.fn('ABS', sequelize.col('quantity_change'))), 'total']
    ],
    raw: true
  });

  const avgDailyUsage = (parseFloat(result?.total) || 0) / 30;

  await Ingredient.update(
    { avg_daily_usage: avgDailyUsage },
    { where: { id: ingredientId } }
  );
}
```

---

## UI/UX 가이드

### 디자인 원칙

1. **기존 디자인 시스템 준수**
   - 색상: Primary #635BFF, Success #00D924, Warning #FFB800, Danger #DC2626
   - 카드: 흰색 배경, border-radius 12px, border #E6EBF1
   - 버튼: ThemedButton 컴포넌트 사용

2. **상태 표시 색상**
   - NORMAL: 초록색 (#00D924)
   - LOW STOCK: 노란색 (#FFB800)
   - OUT OF STOCK: 빨간색 (#DC2626)

3. **안내 메시지 스타일**
   ```css
   .info-box {
     background: #F0F9FF;
     border: 1px solid #BAE6FD;
     border-radius: 8px;
     padding: 12px 16px;
     color: #0369A1;
     font-size: 14px;
   }
   ```

### 필수 안내 메시지

| 위치 | 안내 내용 |
|------|----------|
| 초기 재고 설정 | "현재 보유한 재료의 실제 수량을 입력해주세요. 이 수량이 재고 관리의 시작점이 됩니다." |
| 재고 실사 | "각 재료의 실제 수량을 측정하여 입력해주세요. 완료 시 이론 재고가 실사 재고로 업데이트됩니다." |
| 발주 제안 | "최근 30일 사용량과 발주 리드타임을 기준으로 계산된 제안입니다." |
| Loss 리포트 | "Loss = 이론 재고 - 실사 재고. 폐기, 파손, 레시피 오차 등이 원인일 수 있습니다." |

### 숫자 포맷

| 항목 | 포맷 | 예시 |
|------|------|------|
| 재고 수량 | 소수점 2자리 | 1.25kg, 3.00L |
| 금액 | RM + 소수점 2자리 | RM 12.50 |
| 비율 | 소수점 1자리 + % | 2.5% |

---

## 권한

| 역할 | 재고 조회 | 입고/폐기 | 재고 실사 | 설정 변경 |
|------|---------|---------|---------|---------|
| System Admin | 전체 | 전체 | 전체 | 전체 |
| Restaurant Admin | 본인 매장 | O | O | O |
| Staff | 본인 매장 | X | X | X |

---

## 파일 위치

### Backend
- Models: `/var/www/dev-backend/models/InventoryTransaction.js`, `StockTake.js`, `StockAlert.js`
- Routes: `/var/www/dev-backend/routes/inventory.js`

### Frontend
- Pages: `/var/www/dev-frontend/src/pages/Inventory/`
  - `InventoryPage.tsx` - 메인 대시보드
  - `InventoryListPage.tsx` - 재료별 재고 목록
  - `StockTakePage.tsx` - 재고 실사
  - `InventoryHistoryPage.tsx` - 거래 내역

---

## 변경 이력

| 날짜 | 버전 | 변경 내용 | 작성자 |
|------|------|-----------|--------|
| 2025-12-19 | 1.0 | 초안 작성 | Claude |
| 2026-02-24 | 1.1 | 레스토랑 코스트 오버라이드(effective_cost) 반영 - 입고/실사/발주제안에 적용 | Claude |
| 2026-04-05 | 2.0 | 구조 재정리 — 레시피 없는 상품 재고 차감, 역할별 확장 (RECIPE_MANAGEMENT_SYSTEM.md v5.0 참조) | Claude |
| 2026-11-03 | 2.1 | 발주 전망(단계·약속한 양·최소주문 자동 맞춤) · 발주 제안 공식 단일화 | Claude Code |

---

## 구조 재정리 (v2.0, 2026-04-05)

상세 설계는 `RECIPE_MANAGEMENT_SYSTEM.md` v5.0 "구조 재정리" 섹션 참조.

### 재고 차감 확장 요약

기존: Product → Recipe → Ingredient 경로에서만 차감
추가: Product → Ingredient 직접 연결 시에도 동일 FIFO 차감

```
주문 완료 → recipe_id 있으면 → 기존 레시피 경로 (변경 없음)
         → ingredient_id 있으면 → Ingredient 직접 FIFO 차감 (신규)
         → 둘 다 없으면 → skip (변경 없음)
```

### 역할별 재고 관리 확장

| 역할 | 재고 방식 | 비고 |
|------|----------|------|
| Restaurant Admin | Ingredient FIFO (기존 + 직접 연결 추가) | 기존 데이터 영향 없음 |
| Brand General | ProductIngredient 기반 | 기존 구조 활용 |
| System Admin | SystemProduct.track_stock + current_stock | 신규 필드 추가 |
| Foodcourt General | FoodcourtProduct.track_stock + current_stock | 신규 테이블 |

> ⚠ **2026-09-01(Q5) 갱신 — `track_stock` 스위치는 폐기됐다.**
> `products`·`brand_products`·`ingredients`·`product_ingredients` 의 재고추적 스위치는
> **꺼져 있으면 판매 차감·입고·반품을 건너뛰었고**, 그게 GIT 포장재가 팔려도 재고가 안 빠진
> 직접 원인이었다(포장재 6개 전부 꺼짐). 이제 **항상 추적**하고, 안 쓰는 품목은 `is_active=false`
> 로 끈다. 컬럼은 호환용으로만 남았고 **게이트로 재사용 금지** — 인스펙션 `R-SC-011` 이 4개
> 테이블에 꺼진 행이 하나라도 생기면 배포를 막는다. 위 표의 SystemProduct/FoodcourtProduct 항목은
> 그 시절 설계 기록이다.

## 레시피 없는 프로덕트 = 그 자체가 재고아이템 (2026-09-01 P1)

레시피가 있으면 재고는 **재료**에서 빠지고, 없으면 **프로덕트 자체**에서 빠진다 — 이 두 루트는
원래부터 맞았다. 문제는 **입고가 프로덕트로 들어올 길이 없었다**는 것이다(발주 라인·공급처
연결이 재료만 가리킬 수 있었다). 그래서 같은 물건이 "프로덕트"와 "따로 만든 재고아이템"으로 갈라졌다.

- `purchase_order_items` · `ingredient_seller_products` 에 `product_id` / `brand_product_id` 추가.
  네 컬럼(ingredient / product_ingredient / product / brand_product) 중 **정확히 하나만** 채운다 —
  강제는 `utils/stockTarget.js`, 재검사는 인스펙션 `R-SC-008`.
- 수령하면 `receiveIntoProduct()` 가 프로덕트 수량을 올린다(소유권 재검사 포함).
- 레시피 있는 프로덕트를 발주 대상으로 고르면 400 — 이중 계상 방지(`R-SC-010`).
- 레시피 없는 프로덕트는 **판매 단위 = 재고 단위**여야 한다(환산 필드가 없어 차감이 그대로 빠진다).
  `R-SC-012` 가 감시.

---

**문서 끝**


---

## 🔒 재고 소유 주체 — 매장과 브랜드는 **각자 자기 재고** (2026-08-24 Irene 확정)

> Irene 원문: **"매장 재고가 브랜드제너럴이랑 무슨 상관이냐고. 각자 자기 재고를 관리하는 건데."**
> / **"브랜드 재고를 브랜드제너럴은 관리하지 않아. 판매하는 거지."**

| 주체 | 재고가 사는 곳 | 화면 |
|---|---|---|
| 매장(RA) 자기 재료 | `ingredients.current_stock` | `/restaurant/:id/inventory` |
| 매장이 쓰는 **브랜드 공유 재료** | `restaurant_ingredient_stocks` (매장별 오버레이) | 〃 (`inventory-core.js:141-146`) |
| 브랜드(BG) **매입재고** | `product_ingredients.current_stock` (owner_user_id 단위) | `/pos/brand-inventory` · Stock Items · Purchase Order |

**규칙**
1. **BG 화면에 매장 수량을 끌어와 보여주지 않는다.** 섞으면 BG 가 자기 창고에 뭐가 있는지 알 수 없고,
   그 숫자를 믿고 발주하면 실제로는 재고가 없다.
2. `product_ingredients.linked_ingredient_id` 는 **읽기 경로만** 따르고 쓰기 경로는 전부 무시한다
   (`product-ingredients.js:548` · `purchase-orders-workflow.js:464/790` · `seller-orders.js:492`).
   **채우면 안 된다** — 화면은 연결값을 보여주는데 입고·차감은 다른 칸에 쌓여 숫자가 안 움직인다.
3. 브랜드 행(`ingredients`, brand_id 있고 restaurant_id NULL)에 매장 수량을 **복사해 넣지 말 것.**
   2026-08-20 에 화면을 맞추려고 18건을 복사해 둔 적이 있고, 그게 "누구 재고인지" 판단을 망가뜨렸다.
4. 코드 주석을 도메인 사실의 근거로 쓰지 말 것 — 주석은 이전 세션의 해석일 수 있다(실제로 그랬다).
5. **원가도 같은 소유 규칙 (2026-09-11)** — 수량 오버레이(`restaurant_ingredient_stocks`)와 짝인 원가 오버레이(`restaurant_ingredient_costs`)는
   **브랜드 공유 재료에만** 쓴다. 매장 소유 재료의 원가는 재료 행 자체. 수령·대조·수동 입력 모두 `services/storeCost.js` 를 거친다
   (상세 `docs/TRADE_STRUCTURE.md` §2-3 · `docs/RECIPE_MANAGEMENT_SYSTEM.md` 코스트 오버라이드 절).

**해소(2026-10-07 Fable 판정)** — BG 축은 2026-09-04 재료 통합(`docs/INGREDIENT_UNIFICATION_DESIGN.md`, SW 4.78)으로 닫혔다: 목록은 Stock Items 하나, 브랜드 `ingredients` 행은 거울(`source_product_ingredient_id`, 기계 유지), `linked_ingredient_id` 는 폐기(쓰기·읽기 모두 거울 열쇠로 대체, 운영 0건 유지 — 2026-10-07 실측: 코드에 남은 언급은 `routes/stock-ledger.js:13` 쓰기 금지 주석 하나, `already_linked_ingredient_id` 는 공급처 연결 기준이라 옛 칸을 안 읽음). 표 2개는 결함이 아니라 설계(인쇄 보호 코드가 `ingredients` 를 공용) — 재발은 ING-UNI 게이트가 막는다.
**FG 축은 보류** — 화면(`foodcourt_products.current_stock`) 과 구매 수령(`ingredients.foodcourt_id`) 이 갈라져 있으나 FG 가 구매자로 쓰인 데이터가 없다. FG 가 발주 구매자로 실제 쓰이기 시작하면 **BG 거울 모델을 그대로 적용**한다(새 표·새 경로 금지). 그때까지 FG 수령 경로는 건드리지 않는다.

---

## 판매자 자체 재고와 «상품 종류» (2026-09-13, SW 5.19)

판매자(브랜드·공급업체)가 **레시피도 재고아이템도 걸지 않은 상품**은 상품 행 자체에 수량을 둔다
(`brand_products.current_stock` · `supplier_products.current_stock`). 출고를 누를 때 여기서 빠진다.

- **상품 종류가 `stock` 이 아니면(주문제작·서비스) 이 차감을 건너뛴다.** 재고 0에서 빼려다
  «stock_shortfall» 문구만 이력에 쌓이던 것을 막는다. 단일 기준 = `docs/TRADE_STRUCTURE.md` §2-4.
- **차감 산식은 `current_stock -= quantity_ordered`** 이고 `quantity_ordered` 는 **주문 단위**
  (개수로 주문이면 포장단위)다. 즉 이 숫자는 포장단위로 세는 수다 — «10 kg/BOX» 3 BOX 판매 = 재고 3 감소.
- `brand_products.stock_unit` 은 **환산에 쓰이지 않는 이름표**(원장 줄 `inventory_transactions.unit`)다.
  칸과 숫자가 다른 말을 할 수 있고 막는 장치가 없다. 어떻게 정리할지는 **Fable 판정 대기** —
  `docs/TRADE_STRUCTURE.md` §5-12(실측·갈리는 길 3갈래).
- 매장(RA) 재고와는 별개 경로다. 이 표의 나머지 내용은 매장 재고 기준으로 읽는다.

## 재고 장부 동시 쓰기 — 잠금 규칙 (2026-10-16 · Fable 설계·게이트 PASS)

- **재고 수량을 바꾸는 단일 함수 `services/stockLedger.record` 가 대상 행을 잠근다** — 마스터 행 `FOR UPDATE` → 잠금 읽기로 «지금 재고»(브랜드 공유 재료는 매장 오버레이도 잠금 읽기) → PK 기준 UPDATE → 장부 한 줄. 예전엔 잠금 없이 읽어, 같은 재료를 두 요청이 겹쳐 바꾸면 한쪽 변화가 사라지고 장부 `stock_after` 사슬이 끊겼다(개발 장부 30830~30833 · 재현: 입고+1/조정−1 동시 → 최종 101, 정답 100).
- 호출부가 `record` 앞에서 재고를 읽어 수량을 정하면(부족 판정·FIFO) **`stockLedger.lockAndReadStock`** 으로 읽는다(주문 차감·수동 차감).
- 잠금 때문에 여러 재료를 다른 순서로 잡는 두 주문이 데드락날 수 있다 → `inventoryDeductionService.deductInventoryForOrder` 가 그 주문 차감을 통째로 다시 한다(최대 3회). Sequelize 는 데드락(1213)에서 트랜잭션을 스스로 되돌려 두므로 catch 의 rollback 은 `if (!transaction.finished)` 로만.
- 재고 트랜잭션 안에서는 **모든 읽기를 같은 트랜잭션으로** — 연결을 쥔 채 둘째 연결을 기다리면 같은 행을 기다리는 요청들이 풀을 다 잡아 50초 잠금 대기로 실패한다(서버 풀은 실제로 5, 아래 별건).
- 상시 검사: health-check `inventory` 장부 ③ 잠금 계약 · ④ 동시 HTTP 12건 · ⑤ 동시 입고 20건 · ⑥ 주문 차감 데드락 재시도. 인스펙션 LEDGER-004(사슬 끊김 0)가 배포 차단.
- 별건(미조치): `config/database.js` 의 «서버면 풀 20» 판별이 pm2 에선 안 맞아 풀이 5 — 고칠 땐 운영 max_connections 실측 먼저.
- 설계·판정: `.claude/fable-design-20261016-stock-ledger-lock.md` · `.claude/fable-gate-20261016-stock-ledger-lock.md`

## 브랜드 재고 목록 — 그 자리에서 공급업체 연결 (2026-11-03 · [Claude Code] · 개발서버)
- 화면만(서버 변경 0): `components/Inventory/sections/StockListSection.tsx` «Link» = 이동하지 않고 그 자리 창(공유 부품 `ConnectSellerModal`·`RegisterExternalSupplierModal`, `InventoryManager.tsx` 브랜드 모드만) · «New supplier».
- 공급업체 필터(업체별 개수 + «No supplier linked») · 공급업체 칸 = 대표 업체 + «+N» · 연결된 상품이 전부 삭제·판매중지면 «다시 연결» 표시.
- 데이터: `hooks/useInventoryData.ts` `seller_source_names` · `seller_source_all_off` — 판정은 기존 `GET …?include=sellers`(ingredient_seller_products 활성 연결) 그대로.
- 시험: `e2e/inventory-inline-link.spec.js`.

## PAR 추천 공용 창 · 발주 창 공급처 연결 (2026-11-10 · [Claude Code] · 개발서버)
- PAR 추천 = 공용 창 `components/PurchaseOrders/ParSuggestions.tsx` 하나 — 재고관리(매장·브랜드 `InventoryManager`)·발주 이력·발주 본 화면에서 같이 연다. 줄마다 체크(기본 전부) → «Create PO (n)» 은 고른 줄만 · 발주 본 화면은 «발주에 담기»(장바구니). 계산·서버 변경 0.
- 브랜드 재고 일괄 발주 창(`modals/BulkOrderModal.tsx` · `hooks/useBulkOrder.ts`): «연결 필요» 줄에서 바로 공급처 연결·새 공급업체 → 연결되면 창 안 발주 줄로 올라가고 발주 전망을 다시 읽음.

## 꺼진 재고아이템 = 상태 «꺼짐(off)» (2026-11-11 · [Claude Code] · 개발서버)
- 재고 상태 판정 한 함수 `components/Inventory/stockVerdict.ts` 에 `'off'` — `is_active` 가 false/0 이면 다른 판정보다 먼저 «꺼짐». 서버 발주 판정(`brandStockItemSuggestionsFor`·`/purchase-orders/suggestions`)은 꺼진 품목을 세지 않으므로, 화면도 상태 필터(`FILTER_TO_VERDICT`)·띠 숫자에 넣지 않고 «전체»에서만 회색 배지로 보인다.
- 브랜드 목록은 `/api/product-ingredients` 가 꺼진 품목도 주므로 `useInventoryData` 브랜드 변환이 `is_active` 를 싣는다. 꺼진 행은 발주 칸 대신 «Product & Recipe › Stock Items 에서 켜야 발주» 안내(`inventory:verdict.offHint`).
- 배경: 운영 SC-450·SC-800(브랜드 owner 23)이 꺼져 있어 «탭에 안 나온다» 로 보였음 — 고장이 아니라 꺼짐. 다시 켜기는 Stock Items «Activate»(운영 쓰기 = 사람 손).

## 매장 재고아이템 끄기·켜기 (2026-12-20 · [Claude Code] · 개발서버 · 작업방 1124acaa)
- Irene «레스토랑에서 재고아이템 비활성화 기능이 없어». 칸(`ingredients.is_active`)과 재고 목록 필터는 있었고 매장 쪽 길(서버·단추)만 없었다.
- 서버 `PUT /api/restaurants/:rid/ingredients/:id` 가 `is_active` 를 받는다 — 브랜드 재료 PUT 과 같은 규칙: 문자열 "false"·"0" 도 끄기 · 살아 있는 레시피가 쓰면 409 `IN_USE_BY_RECIPES`(값 그대로 · 2027-01-02 부터 확인하면 꺼짐) · 거울 행은 기존 `MIRROR_READONLY`.
- 화면 `pages/RecipeManagement/IngredientsTab.tsx` (RA 자기 아이템만): 카드 «Deactivate/Activate» · 꺼진 카드 «Inactive» 표시(흐리게 남아 다시 켤 수 있음) · 막히면 안내 창.
- 끄면 빠지는 곳: 재고 목록(`/inventory` — 원래 `is_active: true`) · 발주 화면 «My items»(`NewPurchaseOrderPage` 매장만 거름).
- 시험: health-check «매장 재고아이템 끄기·켜기» · `e2e/stock-item-toggle.spec.js`.
- **2026-12-30 (D75 · 작업방 e0775316)**: 브랜드·푸드코트 발주 화면도 거르고, 재고 화면은 검색어가 있으면 꺼진 품목을 빼며(검색어 없는 «전체» 에서만 «꺼짐»), 메뉴·상품·옵션·레시피·공급업체 상품 «기존 품목에 연결» 의 고르기 목록에서도 뺀다. 판정 한 곳 `utils/activeStock.ts`(`isStockActive`·`pickableStock` — 이미 붙은 품목은 남김). 시험 `e2e/inactive-stock-search.spec.js`.

## 꺼진 공급처 숨기기 · 레시피가 쓰는 품목 끄기 (2027-01-02 · [Claude Code] · D85·D86 · 작업방 ecfc52fb)
- **꺼진 공급업체 판정 한 곳** `utils/supplierAccess.suppliersTurnedOff(ids, buyer)`: 업체 비활성·삭제 / 내 계약 행이 active 아님 / 오너 공통 업체인데 오너 계약이 끝남. «누구나 주문 가능» 업체는 내가 직접 끈 것만. 계약 행이 없는 연결은 판정하지 않는다. 본사(브랜드)는 그 소유자의 브랜드 중 하나라도 켜져 있으면 켜짐(`buyer.ids`).
- 목록 응답의 공급처마다 `seller_product_active`(상품) · `seller_supplier_active`(업체). 화면은 `isSellerOff` 하나로 본다. 발주 제안·대시보드 제안·재고 `has_seller_source` 는 서버가 `orderableLinks` 로 거른다.
- 새 발주 화면은 공급처가 모두 꺼진 품목을 숨긴다(`shownMine`). 다시 연결하는 곳은 재고 화면(«Supplier or product turned off — relink» · 매장은 «No supplier linked»).
- **끄기**: 레시피가 쓰면 409 `IN_USE_BY_RECIPES` + `error.recipes[]`(이름) → 확인 창 → 본문 `confirm_in_recipes: true` 로 다시 보내면 꺼진다. 본사 재고아이템·브랜드 재료·매장 재료 세 길이 `turnOffNeedsConfirm` 을 같이 쓴다. 그전 본사 화면은 막혔을 때 아무 안내도 없었다.
- 시험: health-check «꺼진 공급업체» · «본사 재고아이템 끄기» · «매장 재고아이템 끄기·켜기» T5 · `e2e/turned-off-sellers.spec.js` · `e2e/stock-item-toggle.spec.js`.

## 브랜드 매니저 발주 = 브랜드 소유자의 재고아이템 (2026-12-30 · [Claude Code] · 작업방 e0775316)
- 증상: 운영 브랜드 매니저가 발주하면 «Stock item 181 not accessible to this buyer». 목록은 회사(소유자) 것을 보여 주는데(2026-10-11 규칙), 발주 저장(`createPurchaseOrderCore`)만 «만든 사람 = 주인» 으로 검사했다.
- 고침: 허용 주인 = 만든 사람 ∪ 구매 브랜드의 `brands.owner_id`. 재고아이템·브랜드 상품 줄 둘 다 · 정기 발주도 같은 함수. 남의 것은 그대로 400.
- 시험: health-check «브랜드 매니저 발주».
