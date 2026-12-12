# 판매자 배송 «한 번에 배송완료» + 할 일 목록 정리 + 결제 보기 분리 — 설계

- 작성: Fable (설계 `design`) · 2026-12-12 · 구현: Opus
- 종류: 설계 1회. **끝난 뒤 Fable 검증(gate) 1회 필요** — 청구서 발행 시점·자동 완료(재고·돈)·구매자 메일(외부 발송)을 건드린다(§10).
- 코드 줄 번호는 2026-12-12 작업 폴더 기준. 구현 전에 한 번 다시 확인한다.

## 0. Irene 원문 (그대로)

> "배송 액션 버튼이 배송시작 배송완료라고 있어서 이상해. 배송완료. 그리고 고객이 받은 거 컴펌하는 거 있는 거 아냐? 우린 배송시작 완료를 누를 이유가 없어. 우린 배송완료. 고객이 확인완료야. 할일 목록에 우리가 배송시작을 한 단계는 이미 우리 일은 완료이니 나올 필요도 없는 거지. 그리고 이 내용들은 왜 나와? 더 이상 할 일이 아닌데. 결제 관련해서 푸시를 남겨야 하면 주문/배송관리와 결제관리를 나눠주는게 맞을 것 같아. 결제요청ㅇ이 월별인 경우에는 나올필요도 없고 고객이 아니라 내부 우리 매장이면 뭘하라고 할일목록에 나오는 거야?"

> (선택지 A·B·C 에) "권고대로 진행해 줘" → A 전체.

## 1. 한 줄 결론

1. 판매자 버튼은 **«배송완료» 하나**. 누르면 곧바로 «고객 확인 대기»(기존 상태 `delivered`)가 되고 72시간 자동 완료 시계가 돈다. **새 상태·새 라우트·DB 변경 없음.**
2. 주문 목록 첫 화면은 **«할 일» 탭**(우리가 아직 손댈 주문만). 확인 대기·완료는 탭으로만 본다.
3. 결제는 주문 목록에서 빼고 **이미 있는 «Trade Invoices» 화면**에 «받을 돈» 보기를 더한다(월 정산 고객의 건별 청구서·직영 매장 제외). 새 화면·새 메뉴를 만들지 않는다.

## 2. 지금 구조 (실측)

| 무엇 | 어디 |
|---|---|
| 출고 `POST /:id/ship` — 줄 단위 발송·재고 차감·상태 `confirmed→shipped` | `dev-backend/routes/seller-orders.js:721-1050` (상태 바꾸는 곳 `:826-832`) |
| 배송 완료 `POST /:id/deliver` — `shipped` 만, 미발송 0 일 때. `delivered` + 청구서 발행 + 구매자 메일 | `seller-orders.js:1198-1260` |
| 자동 완료 — `delivered` 만, 마지막 `delivered` 이력 + 72h | `dev-backend/services/poAutoReceiveService.js:17-41` |
| 청구서 발행 한 곳 — `po.status === when` 일 때만 | `dev-backend/services/purchaseOrderService.js:399-409` |
| 판매자 목록 where(상태 탭) | `dev-backend/utils/sellerVisibility.js:127-152` |
| 통계·탭 숫자 | `seller-orders.js:288-354` |
| 버튼 조건 한 곳 | `dev-frontend/src/pages/IncomingOrders/sellerOrderActions.ts:57-104` |
| 탭 정의·기본 탭 `all` | `IncomingOrdersView.tsx:560`, `:605`, 목록 요청 `:797-836` |
| 보드 칸 | `boardColumn.ts:1-66`, `IncomingOrdersBoard.tsx:76-77`, `:309-317` |
| 할 일 메뉴 «출고할 주문» = `confirmed` | `dev-backend/services/todos/kinds.js:219-231` |
| 월 정산 판정 한 곳 | `dev-backend/utils/payViaSoa.js:74-121` |
| 직영 판정 한 곳 | `dev-backend/utils/paymentTerms.js:29` · 결제조건 읽기 `purchaseOrderService.js:94` (`resolvePaymentTerms`) |
| 브랜드/푸드코트 청구서 목록 | `dev-backend/routes/brand-soa.js:291-343`, `foodcourt-soa.js:257-` · 화면 `BrandTradeInvoicesPage.tsx` (푸드코트도 같은 부품) |

알아낸 것 두 가지:
- 지금 `delivered` 주문은 **«All» 탭에만** 보인다(탭이 상태 하나씩만 묻고 `delivered` 탭이 없다 — `IncomingOrdersView.tsx:560`, 통계 `seller-orders.js:296-302`). 새 흐름에선 `delivered` 가 주 상태가 되므로 자리를 만들어야 한다.
- Irene 이 붙인 줄들은 전부 `received`(끝난 주문)인데 기본 탭 `all` 이 «취소만 뺀 전부» 라 나온 것이다(`:836`).

## 3. 새 흐름 — 상태 규칙

상태 목록은 그대로 쓴다. **뜻만 정리한다.**

| 상태 | 새 뜻 | 판매자 버튼 |
|---|---|---|
| `submitted` | 새 주문 | 확정 / 거부 (그대로) |
| `confirmed` | 확정, 아직 안 보냄 | **«배송완료»** (id `ship`) · 서비스 전용은 «완료 처리» 그대로 |
| `shipped` | **아직 우리 일이 남음** — ①일부만 보냄(미발송 줄 있음) ②예전 방식으로 «배송 시작» 만 누른 옛 주문 | ① **«나머지 배송완료»** (id `shipRemaining`) ② **«배송완료»** (id `deliver`, 기존 라우트) |
| `delivered` | 우리 일 끝 · 고객 확인 대기 · 72h 자동 완료 | 없음(배송정보 수정·정정·반품·취소는 지금 조건 그대로) |
| `received` / `partial_received` | 고객 확인 완료 | 그대로(출고 기록·나머지 보내기 조건 그대로) |

핵심 불변식: **`shipped` = 판매자가 아직 눌러야 할 것이 있는 주문.** (그래서 «할 일» 에 들어간다.)

### 3-1. 서버 — `POST /:id/ship` 하나만 바꾼다 (`seller-orders.js`)

트랜잭션 안(`:826` 근처):

- `becomesDelivered = (unshippedAfter === 0) && ['confirmed','shipped'].includes(locked.status)`
- `becomesDelivered` 이면: 상태를 **`delivered`** 로. 이력은 지금의 `shipped` 이벤트(발송 품목·운송 정보가 여기 담긴다 — 그대로 남긴다) **바로 뒤에** `delivered` 이벤트를 하나 더 붙인다:
  `appendTrackingEvent({ tracking_info: tracking }, 'delivered', 'Order delivered to buyer')`.
- 아니면 지금 그대로: `confirmed → shipped`(일부 발송), 그 밖 상태는 건드리지 않음.
- `partial_received`·`received` 에서 보내는 경우(출고 기록·나머지 보내기)는 **상태를 바꾸지 않는다** — 지금과 같다(받은 주문을 뒤로 돌리지 않는다, `:827` 주석).
- 재고 차감·줄 `shipped_at`·`prepared_at`·잠금·`item_ids`·오류 코드: **한 글자도 안 바꾼다**(`:833-990`).

커밋 뒤:

- `becomesDelivered` 이면 `issueTradeInvoiceAfterCommit(po, { when: 'delivered' })` — `/deliver` 와 같은 한 줄(`:1231`). 멱등이라 확정 때 이미 낸 청구서와 겹치지 않는다.
- 메일은 **한 통만**:
  - `becomesDelivered` → «배송 완료 · 확인해 주세요» 메일(지금 `/deliver` 의 것 `:1233-1250`) + 지금 발송 메일의 운송사·송장·도착 예정·«이번 발송/아직 안 보낸 것» 블록(`:1003-1024`)을 본문에 끼운다. 제목 `Delivered: {po} · confirm receipt`, action key `confirm_receipt_now` 그대로.
    본문 첫 문장은 `Your purchase order {po} has been delivered by the seller. Please confirm receipt once you have it.` (택배로 보낸 경우도 거짓이 되지 않게) + 자동 완료 시각 문장(지금 문장 그대로).
  - 아니면(일부 발송) → 지금 «Out for delivery» 메일 그대로.
  - 두 곳(`/ship`·`/deliver`)이 같은 글을 쓰도록 `seller-orders.js` 안에 `sendDeliveredMail(po, { extraHtml })` 로컬 함수 하나로 뺀다(복붙 금지).
- 응답: 지금 모양 + `data.status` 가 `delivered` 로 나간다. `message` 는 `becomesDelivered ? 'Order marked delivered' : 'Selected items out for delivery'`.

`/deliver` 라우트(`:1198`)는 **그대로 둔다** — 옛 `shipped`(전량 발송) 주문을 끝내는 유일한 길이다. 메일 부분만 위 공용 함수로 바꾼다.

`/complete`(서비스 전용 → `received`)·`/confirm`·`/prepare`·`/tracking`·`/amend`·`/correct-delivery`·`/cancel`: **안 바꾼다.**

### 3-2. 이미 `shipped` 인 옛 주문

- 데이터 일괄 변경·마이그레이션 **하지 않는다**(운영 쓰기·메일 대량 발송을 피한다).
- 전량 발송된 옛 `shipped` 주문은 «할 일» 탭에 «배송완료» 버튼(id `deliver`)과 함께 남는다 → 한 번 누르면 `delivered` 가 되어 빠진다. 고객이 먼저 «받았어요» 를 눌러도 빠진다.
- 구현자는 완료 보고에 **운영 건수(읽기 전용)** 를 적는다: 판매자별 `status='shipped'` 이면서 미발송 줄 0 인 주문 수. (Irene 이 몇 번 눌러야 하는지 알게.)

### 3-3. 자동 완료 시작점 (`poAutoReceiveService.js`)

- 시작점 = **«배송완료» 를 누른 시각**(= 마지막 `delivered` 이력). 지금 규칙 그대로다.
- 추가 하나 — **도착 예정일 보호**: 판매자가 도착 예정일을 미래로 적었으면(택배) 그날부터 72h 를 센다. 물건이 오기도 전에 자동 완료되어 구매자 재고가 늘면 안 된다.
  - `autoReceiveDeadlineOf(po)` (`:36-40`) 안에서만: `base = max(deliveredAtOf(po), etaOf(po))`, `deadline = base + 72h`.
  - `etaOf(po)`: `tracking_info.estimated_arrival || tracking_info.est_arrival`. `YYYY-MM-DD` 만 있으면 그날 `T23:59:59Z` 로 읽는다. 날짜가 아니거나, `delivered` 시각보다 **14일 넘게** 뒤면 무시(오타 보호).
  - 기한 계산은 여전히 이 함수 한 곳. 화면·메일은 `auto_receive_at`/`autoReceiveLabel` 을 그대로 쓴다(자동으로 따라온다).
- 일부만 보낸 `shipped`·`partial_received` 는 지금처럼 자동 완료 대상이 아니다.

### 3-4. 청구서 발행 시점

- **«배송완료» 로 전부 보낸 순간**(= `delivered` 가 되는 순간). 지금 «배송 완료» 버튼을 누를 때와 같은 시점이고, 버튼이 하나로 합쳐져 그 순간이 앞당겨질 뿐이다.
- 일부만 보냈을 땐 발행하지 않는다 → 마지막 줄까지 보낼 때, 또는 고객이 먼저 받을 때(기존 수령 경로) 발행.
- «확정 때 발행» 매장(`invoice_trigger='on_confirmed'`)·직영(결제됨/internal)·월 정산(마감일 = 정산서)·발행일 = 배송 완료일 규칙: **전부 그대로**(`purchaseOrderService.js` 무접촉).

### 3-5. 구매자 쪽

- 구매자 화면·수령 라우트·`RECEIVABLE_STATUSES`·`ARRIVING_STATUSES`: **안 바꾼다.** `delivered` 는 이미 «받을 배송»·수령 가능 상태다(`poStatuses.js:11`, `:22`).
- 구매자는 «배송 중» 을 건너뛰고 바로 «배송 완료 — 확인해 주세요» 를 본다(전량 발송일 때).

## 4. 화면 — 버튼 (`sellerOrderActions.ts`)

조건은 **거의 그대로**. 바뀌는 건 글자와 순서 설명뿐이다.

| id | 조건 | 새 글자(ko / en) |
|---|---|---|
| `ship` | `confirmed` · 서비스 전용 아님 (그대로) | 배송완료 / Mark delivered |
| `shipRemaining` | `shipped_at` 있고 미발송 > 0 (그대로) | 나머지 배송완료 / Deliver remaining |
| `deliver` | `shipped` · 미발송 0 (그대로 — 이제 옛 주문 전용) | 배송완료 / Mark delivered |
| `recordDispatch` | 그대로 | 그대로 |
| `tracking` | `shipped`·`delivered` (그대로) | 그대로 |

- `PRIMARY_ORDER`·`MORE_ORDER` 그대로.
- 배송 창(`IncomingOrdersView.tsx:2215-` · `handleShip` `:1249-`):
  - 제목 «배송완료 처리», 확인 버튼 «배송완료».
  - 체크 목록 아래 안내 한 줄(새 키 `orders.ship.afterNote`): «누르면 고객 확인 대기로 넘어갑니다. 고객이 3일 안에 확인하지 않으면 자동 완료됩니다.» — `shipMode==='ship'` 일 때만.
  - **운송사 필수 해제**(`:1251-1254` 의 빈 값 막기 삭제, 라벨의 `*` 제거). 직접 배달은 적을 게 없다. 서버는 이미 빈 값을 받는다(`:812-814`). `carrier_name` 은 빈 문자열이면 보내지 않는다.
  - 품목 체크·재고 부족 안내·«배송정보 수정» 모드: 그대로.
- 상태 표시(판매자 화면만 · `sellerStatusKey` `IncomingOrdersView.tsx:542`): `shipped` 이고 `unshipped_count > 0` 이면 새 키 `status.partlyDelivered`(«일부 배송»). 그 밖은 지금 키. 함수에 행을 넘기도록 호출부(폰 목록 `:1972`, PC 표, 상세)를 같이 고친다.
- 보드(`IncomingOrdersBoard.tsx`): 칸 규칙(`boardColumn.ts`) **무변경** — `delivered` 는 이미 «끝» 칸이다. «보냄» 칸은 **카드가 0 장이면 숨긴다**(옛 주문이 있을 때만 보임). 카드 버튼 글자는 위 키를 그대로 쓴다(`:309`, `:314`).

## 5. 화면 — 목록 «할 일» 탭

### 5-1. «할 일» 조건 — 서버 한 곳 (`utils/sellerVisibility.js` `sellerVisibleWhere`)

`statusParam === 'todo'` 분기를 더한다. 조건(전부 판매자 범위 `base` 안에서 OR):

1. `status IN ('submitted','confirmed','shipped')`
2. 오너 승인 대기 hold (`holdIds` — 지금 «새 주문» 과 같은 취급)
3. 반품 신청이 걸린 주문 — `id IN (SELECT purchase_order_id FROM <PurchaseOrderReturn 표> WHERE status='requested')`
4. 환불할 돈이 남은 주문 — `id IN (SELECT purchase_order_id FROM <PurchaseOrderRefund 표> WHERE status='pending')`
5. 고객이 먼저 받아서 출고 기록이 필요한 주문 — `status IN ('received','partial_received') AND shipped_at IS NULL AND received_at >= 지금−30일` 중 **서비스 전용이 아닌 것**. 후보 id 를 먼저 읽고 `isServiceOnlyOrder` 로 거른 뒤 `id IN (...)` 으로 넣는다(hold 와 같은 방식 — 쪽수·건수는 SQL 로). 30일 제한 = 옛 기록이 «할 일» 로 다시 올라오지 않게.

표 이름은 모델의 `tableName` 을 읽어 쓴다(글자로 적지 않는다). 3·4 는 `sequelize.literal` 서브쿼리 — 사용자 입력이 들어가지 않는다.

`TODO` 상태 목록 `['submitted','confirmed','shipped']` 는 `utils/poStatuses.js` 에 **`SELLER_TODO_STATUSES`** 로 한 번만 적고(= `OPEN_OUTBOUND_STATUSES` 와 같은 값이지만 뜻이 달라 이름을 따로 둔다 — 주석으로 «같은 값, 다른 질문» 명시) `sellerVisibility`·`kinds.js` 가 같이 읽는다.

`sellerVisibleWhere` 는 `'delivered'` 등 다른 상태 값은 지금처럼 그대로 통과시킨다(변경 없음).

### 5-2. 통계 (`seller-orders.js:288-354`)

`counts` 에 두 개 추가 — **목록과 같은 함수로 센다**(따로 계산 금지):
- `counts.todo` = `PurchaseOrder.count({ where: (await sellerVisibleWhere(baseWhere, 'todo')).where })`
- `counts.delivered` = `status='delivered'` 수
기존 값(`pending`·`confirmed`·`shipped`·`counts.*`)은 그대로 둔다(공급업체 대시보드·할 일 대조 검사가 읽는다).

### 5-3. 탭 (`IncomingOrdersView.tsx`)

- `TAB_KEYS = ['todo', 'submitted', 'confirmed', 'delivered', 'received', 'cancelled', 'all']`
  - `shipped` 탭을 빼고 그 자리에 `delivered`(«고객 확인 대기»). `shipped` 주문은 «할 일»·«전체» 에 나온다.
- 기본 탭 `useTabParam<TabKey>('todo')` (`:605`). 주소의 `?tab=` 이 목록에 없는 값(옛 `shipped` 즐겨찾기)이면 `todo` 로 본다.
- `fetchList`: `todo` → `status=todo`, `delivered` → `status=delivered`, `all` 은 지금 그대로.
- 숫자: `counts.todo`·`counts.delivered` 를 읽는다. `all` 합계에 `delivered` 를 더한다(`:868`).
- 빈 «할 일»: 새 키 `orders.emptyTodo` «지금 할 일이 없습니다.»
- 폰 «손볼 것» 알약·통계 줄·검색·기간·소리·보드 전환: **안 바꾼다.**

### 5-4. 할 일 메뉴·배지

- `kinds.js:219-231` `orders_to_ship`: where 를 `status IN ('confirmed','shipped')` 로(= `SELLER_TODO_STATUSES` 에서 `submitted` 를 뺀 것 — `submitted` 는 `incoming_orders` 가 센다). 링크는 `sellerOrdersLink(role)` (탭 인자 없이 — 기본이 «할 일»). `urgent: 0` 그대로.
- `incoming_orders`·`stock_short`·사이드바 빨간 점(`badgeCounts.js:239-247` = `submitted`): **그대로.**
- 반품·환불은 할 일 메뉴 종류를 새로 만들지 않는다(이번 범위 밖 — 목록 «할 일» 탭에는 보인다).

## 6. 결제 보기 분리

원칙: **주문 목록은 «보낼 일», 결제는 «Trade Invoices»**. 새 화면·새 메뉴·새 할 일 종류·새 푸시를 만들지 않는다.
(`MainLayout.tsx` 는 🔒 인쇄 보호 파일 — 사이드바를 건드리지 않는다. 메뉴 «Trade Invoices» 는 이미 있다.)

### 6-1. 주문 줄의 결제 표시 — `payment_mode`

- 서버: 목록·상세 응답 줄에 `payment_mode` 를 붙인다(`seller-orders.js` 목록 `:254-266`, 상세 `:583-`). 새 로컬 함수 `attachPaymentMode(list)`:
  - `terms = await resolvePaymentTerms(po)` (`purchaseOrderService.js:94` — 청구서 발행이 쓰는 그 함수. 구매자별로 한 번만 읽게 `seller_type:seller_entity_id:entity_type:entity_id:contract_id` 키로 메모)
  - `isInternalSettlement(terms)` 또는 `po.payment_method === 'internal'` → `'internal'`
  - `terms?.invoice_cycle === 'monthly_soa'` → `'monthly'`
  - 그 밖 → `'per_order'`
  - 실패해도 목록은 준다(`try/catch` · 기본 `'per_order'`) — 표시용이다.
- 화면(폰 카드 `paymentLabel`/`paymentTone` `:1976-1977`, PC 칸 `:2139-2141`, 상세 `:2945`):
  - `per_order` → 지금 그대로(미결제/결제완료/환불).
  - `monthly` → 회색 «월 정산» (미결제 경고색을 쓰지 않는다 — 건별로 받을 돈이 아니다).
  - `internal` → 회색 «직영 · 결제 없음».
  - 단, `payment_status === 'refunded'` 는 어떤 모드든 지금 표시 그대로.
- 판정 함수는 `sellerOrderActions.ts` 에 순수 함수 `sellerPaymentTag(row)` 로 두고 세 곳이 같이 쓴다(jest 대상).

### 6-2. «받을 돈» 보기 — `BrandTradeInvoicesPage.tsx` (브랜드·푸드코트 공용)

- 서버(`brand-soa.js:291-343`, `foodcourt-soa.js:257-`): 각 줄에 `collect_mode` 를 붙인다.
  - `invoice_category === 'soa'` → `'statement'` (월 정산서 — 이게 월 정산 고객의 결제 요청이다)
  - `payment_method === 'internal'` → `'internal'`
  - `parent_soa_invoice_id` 있음, 또는 그 매장이 월 정산 → `'monthly'`
  - 그 밖 → `'per_order'`
  - «그 매장이 월 정산» 판정은 `payViaSoa.js` 의 브랜드/푸드코트 가지(`:106-118`)를 **동기 함수 `monthlyTermsOfRestaurant(inv, restaurant)` 로 뽑아** `monthlySoaTermsFor` 와 이 라우트가 같이 쓴다(동작 변경 0 인 기계적 추출). 라우트는 이미 매장을 한 번에 읽으므로(`:321-325`) 읽는 칸에 `brand_id`/`brand_billing_terms`(푸드코트는 `foodcourt_id`/`foodcourt_billing_terms`)만 더한다 — 줄마다 쿼리하지 않는다.
- 화면: 필터 줄 맨 앞에 보기 전환 두 개 — «전체»(지금 화면 그대로 · 기본) / **«받을 돈»**.
  - «받을 돈» = `status ∈ {pending_payment, payment_submitted, overdue}` **이고** `collect_mode ∈ {per_order, statement}`. 이미 받은 줄을 화면에서 거르기만 한다(서버 추가 호출 없음).
  - 주소 `?view=collect` 로 바로 열린다(`useSearchParams`). 보기 아래 회색 한 줄: «월 정산 고객의 건별 청구서와 직영 매장은 빠집니다. 월 정산은 정산서로 받습니다.»
  - 통계 카드·상세 창·날짜/상태 필터: 안 바꾼다. 공용 부품(Button/DataTable)만 쓴다 — 새 `styled.button` 금지.
- 주문 화면 → 결제 화면 연결: 주문 목록 탭 줄 오른쪽(폰은 탭 아래)에 글자 링크 «결제 관리 →».
  - 브랜드 `/pos/brand/trade-invoices?view=collect` · 푸드코트 `/pos/foodcourt/trade-invoices?view=collect` · 공급업체 `/pos/supplier/trade-invoices?status=pending_payment`(이미 쓰는 주소 — `routes/supplier.js:302`).
  - 그 역할이 그 주소에 못 들어가면(매니저 권한 등) 링크를 안 그린다 — `AuthContext` 의 허용 경로 판정을 쓴다(구현자가 `isRouteAllowed` 를 화면에서 쓸 수 있는 형태로 확인. 없으면 역할로: Brand General/Manager·Foodcourt General/Manager·Supplier Admin).
- 공급업체 청구서 화면(`SupplierTradeInvoicesPage.tsx`)·공급업체 할 일 `receivables_overdue`: **이번에 안 바꾼다.**

## 7. 번역 키 (4언어 전부 · `public/locales/{en,ko,zh,ms}/`)

`supplier.json` (브랜드·푸드코트·공급업체가 같이 읽는다 — `IncomingOrdersView.tsx:1029-1034`):

| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `orders.actions.ship` (고침) | Mark delivered | 배송완료 | 标记已送达 | Tandakan dihantar |
| `orders.actions.deliver` (고침) | Mark delivered | 배송완료 | 标记已送达 | Tandakan dihantar |
| `orders.actions.shipRemaining` (고침) | Deliver remaining | 나머지 배송완료 | 其余已送达 | Hantar baki |
| `orders.ship.title` (고침) | Mark as delivered | 배송완료 처리 | 标记为已送达 | Tandakan sebagai dihantar |
| `orders.ship.submit` (고침) | Mark delivered | 배송완료 | 标记已送达 | Tandakan dihantar |
| `orders.ship.itemsLabel` (고침) | Items delivered now | 이번에 배송한 품목 | 本次送达的商品 | Item dihantar kali ini |
| `orders.ship.leftForLater` (고침) | Unchecked items stay as not yet delivered — finish them later with «Deliver remaining». | 체크를 푼 품목은 «미배송» 으로 남습니다 — 나중에 «나머지 배송완료» 로 처리하세요. | 未勾选的商品保持未送达——稍后用«其余已送达»完成。 | Item yang tidak ditanda kekal belum dihantar — selesaikan kemudian dengan «Hantar baki». |
| `orders.ship.selectAtLeastOne` (고침) | Select at least one item | 품목을 하나 이상 고르세요 | 请至少选择一项商品 | Pilih sekurang-kurangnya satu item |
| `orders.ship.afterNote` (새) | The order moves to «Awaiting buyer». If the buyer does not confirm within 3 days it completes automatically. | 누르면 고객 확인 대기로 넘어갑니다. 고객이 3일 안에 확인하지 않으면 자동 완료됩니다. | 订单将进入«待买家确认»。买家 3 天内未确认则自动完成。 | Pesanan beralih ke «Menunggu pembeli». Jika pembeli tidak mengesahkan dalam 3 hari, ia selesai secara automatik. |
| `orders.tabs.todo` (새) | To do | 할 일 | 待办 | Perlu tindakan |
| `orders.tabs.delivered` (새) | Awaiting buyer | 고객 확인 대기 | 待买家确认 | Menunggu pembeli |
| `orders.emptyTodo` (새) | Nothing to do right now. | 지금 할 일이 없습니다. | 目前没有待办事项。 | Tiada tindakan buat masa ini. |
| `orders.paymentLink` (새) | Payments → | 결제 관리 → | 收款管理 → | Urus bayaran → |
| `status.partlyDelivered` (새) | Partly delivered | 일부 배송 | 部分送达 | Dihantar sebahagian |
| `payment.monthly` (새) | Monthly statement | 월 정산 | 月结 | Penyata bulanan |
| `payment.internal` (새) | Internal · no payment | 직영 · 결제 없음 | 直营 · 无需付款 | Dalaman · tiada bayaran |

`brand.json`:

| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `tradeInvoices.view.all` (새) | All | 전체 | 全部 | Semua |
| `tradeInvoices.view.collect` (새) | To collect | 받을 돈 | 待收款 | Perlu dikutip |
| `tradeInvoices.view.collectHint` (새) | Per-order invoices of monthly-statement buyers and internal stores are left out. Monthly buyers pay through the statement. | 월 정산 고객의 건별 청구서와 직영 매장은 빠집니다. 월 정산은 정산서로 받습니다. | 不含月结买家的单笔发票和直营门店。月结通过对账单收款。 | Invois setiap pesanan bagi pembeli penyata bulanan dan kedai dalaman tidak disertakan. Pembeli bulanan membayar melalui penyata. |

- `orders.tabs.shipped`·`status.shipped`·`board.col.shipped`: 지우지 않는다(옛 주문·보드가 쓴다).
- `purchaseOrders.json` 의 `markShipped.*`(= 구매자 발주 상세 `PurchaseOrderDetailPage.tsx:1223`, `:2067` — 다른 흐름): **안 바꾼다.**
- 코드의 fallback 글자도 새 영어로 맞춘다. `npm run i18n:verify` 통과.

## 8. 건드리지 않는 것 (명시)

- 🔒 인쇄 보호 파일 8개(`MainLayout.tsx` 포함) · KDS — 열지도 않는다. 끝에 `check-print-guard.js` 변경 0.
- PO 상태 ENUM·새 컬럼·마이그레이션·`migrations.registry.json` — 없음.
- 출고 재고 차감·줄 발송 기록·`/complete`·`/prepare`·`/tracking`·정정·반품·취소·환불 로직.
- 구매자 화면·수령 3경로·`RECEIVABLE_STATUSES`·`ARRIVING_STATUSES`·`OPEN_OUTBOUND_STATUSES`.
- `createTradeInvoice`·정산서 묶기·연체·신용 한도.
- 공급업체 대시보드 숫자(`routes/supplier.js:165-167`), 사이드바 배지.
- `PUT /:id/tracking` 이 `delivered` 이력을 하나 더 남겨 72h 가 다시 시작되는 기존 동작(구매자에게 불리하지 않다) — 그대로.
- 옛 `shipped` 주문 일괄 전환, 결제 푸시·결제 할 일 종류 신설, 공급업체 청구서 화면.
- 다른 방의 미커밋 파일(직원 식대 관련 — git status 의 `staff-meal*`·`PaymentModal.tsx`·`LiveOrdersPage.tsx` 등).

설계와 다른 판단이 필요해지면 **멈추고 Fable 에게** 묻는다.

## 9. 검사

### 9-1. jest
- `dev-frontend/src/pages/IncomingOrders/sellerOrderActions.test.ts` 추가: ① `delivered` → primary 없음, more 에 `tracking` ② `shipped`+미발송 2 → primary `shipRemaining` ③ `shipped`+미발송 0 → primary `deliver` ④ `sellerPaymentTag`: monthly/internal/per_order/refunded 4가지.
- `dev-backend/tests/po-auto-receive-deadline.test.js`(새): ETA 없음 → +72h · ETA 5일 뒤 → ETA(그날 끝)+72h · ETA 과거 → 누른 시각+72h · ETA 20일 뒤 → 무시 · ETA 쓰레기 값 → 무시 · `delivered` 아님 → null.
- `dev-backend/tests/seller-visibility.test.js`: `todo` 분기 where 모양(상태 3개 + hold).

### 9-2. health-check (데모 매장만 · 기존 `/ship` 픽스처 틀 `scripts/health-check.js:8142-` 재사용)
| # | 계약 |
|---|---|
| H1 | `confirmed` 전량 `/ship` → `status=delivered` · 이력 끝이 `shipped`,`delivered` · 줄 전부 `shipped_at` · 재고 차감 1회 · 청구서 1장 생김 · 다시 `/ship` 409 · `/deliver` 400 |
| H2 | 일부 `/ship` → `shipped` · 청구서 없음 · `auto_receive_at` null → 나머지 `/ship` → `delivered` · 청구서 정확히 1장 |
| H3 | 옛 주문(모델로 `shipped`+전 줄 발송 상태를 만든다) `/deliver` → `delivered` (기존 길 살아 있음) |
| H4 | 고객이 일부 수령(`partial_received`) 뒤 나머지 `/ship` → 상태 그대로 `partial_received`(뒤로 안 감) |
| H5 | `delivered` + 도착 예정 5일 뒤: `runAutoReceive(now=+73h)` 완료 0 · `now=ETA+73h` 완료 1 |
| H6 | `GET ?status=todo`: submitted·confirmed·shipped·반품 신청 걸린 received·환불 대기 주문 포함 / 깨끗한 delivered·received 제외 · `stats.counts.todo === 목록 pagination.total` · `?status=delivered` 는 delivered 만 |
| H7 | `payment_mode`: 직영 매장 주문 `internal` · 월 정산 매장 `monthly` · 그 밖 `per_order` / 청구서 목록 `collect_mode` 4값 |
| H8 | 할 일 «출고할 주문» 수 = `stats.confirmed + stats.shipped` (지금 대조 `:17906`, `:17914` 를 이 식으로 고친다) |
| H9 | 전량 `/ship` 한 번에 구매자 메일 **1통**(메일 가드 기록으로 센다 — 수신은 `@example.com` 시험 계정) |

기존 검사 고치기: 전량 `/ship` 뒤 `shipped` 를 기대하거나 이어서 `/deliver` 를 부르는 곳(`:8297-8350`, `:8470-8472`, `:8523-8760` 의 자동 완료 픽스처, `:17416-17453`)은 **새 계약으로 고친다 — 지우지 않는다.** `/deliver` 가 필요한 검사는 H3 방식(옛 주문 픽스처)으로 준비한다.

### 9-3. 고장주입 (각 1회 · 실패하는 걸 본 뒤 원복)
1. `/ship` 의 `delivered` 전환을 뺀다 → H1 실패.
2. `/ship` 의 청구서 발행 호출을 뺀다 → H1(청구서) 실패.
3. `becomesDelivered` 를 항상 true 로 → H2 실패(일부 발송이 `delivered`).
4. 상태 조건에서 `partial_received` 도 `delivered` 로 가게 → H4 실패.
5. `etaOf` 가지를 뺀다 → H5·jest 실패.
6. `todo` 조건에 `delivered` 를 넣는다 → H6 실패.
7. `orders_to_ship` 를 `confirmed` 만으로 되돌린다 → H8 실패.
8. 화면: `sellerPaymentTag` 가 monthly 에 `unpaid` 를 돌려주게 → jest 실패.
프론트 고장주입(8)은 jest 로만 — 빌드를 늘리지 않는다.

### 9-4. e2e (`dev-frontend/e2e/seller-one-step-delivery.spec.js` · 데모 브랜드 · 3회 연속 통과)
`[as=brand]` 로: 주문 목록 첫 화면이 «할 일» → 확정 주문 «배송완료» → 창 확인 → 줄이 «할 일» 에서 사라지고 «고객 확인 대기» 탭에 «자동 완료 …» 와 함께 보임 → 월 정산 매장 주문 줄에 «월 정산», 직영 매장 줄에 «직영 · 결제 없음» → «결제 관리 →» 가 «받을 돈» 보기로 열림. 폰 폭(390)에서도 한 번.

### 9-5. 순서 (빌드 1회)
백엔드 → jest·health-check·고장주입(초 단위) → 프론트 전부 확정 → `npm run build:dev` 1회(자리표 규칙 그대로) → `verify-all --full` 1회 → e2e 3회 → `check-sensitive-diff.js` → Fable 검증.

## 10. 되돌리기 어려운 부분 — Fable 검증(gate) 대상

| 무엇 | 왜 |
|---|---|
| `/ship` 이 `delivered` 로 보냄 + 청구서 발행 | 돈·주문 무결성 — 청구서가 한 단계 일찍 난다 |
| 자동 완료 기한 식 변경(도착 예정일) | 자동 수령 = 구매자 재고·청구 |
| 구매자 메일 합치기 | 외부 발송 |
| 할 일·탭 조건 | 되돌릴 수 있음(검증 범위에는 포함) |

배포: 마이그레이션 없음 · SW 버전은 프론트가 다 끝난 뒤 한 번. 되돌리기 = 코드 되돌리기만(이미 `delivered` 가 된 주문은 정상 상태라 그대로 둬도 된다). 운영 반영: 다음 배포 때.

## 11. 완료 뒤 문서

- `docs/SELLER_ORDER_MANAGEMENT_SYSTEM.md` 끝에 «한 번에 배송완료 — 2026-12-12» 절: §3 상태 표 + «`shipped` = 판매자 할 일이 남은 주문» 불변식 + 이 설계 경로.
- 작업기록·`DEVELOPMENT_PLAN.md` 갱신. 보고에 §3-2 운영 건수.

## 12. Irene 에게 물을 것

없음. 아래는 보고에 «이렇게 정했다» 로만 적는다(Fable 권고 = 결정):
- 옛 `shipped` 주문은 일괄 전환하지 않고 «할 일» 에 «배송완료» 버튼으로 남긴다(운영 대량 변경·메일 대량 발송 회피).
- 도착 예정일을 미래로 적은 주문은 그날부터 3일을 센다.
- 결제는 새 화면이 아니라 기존 «Trade Invoices» 의 «받을 돈» 보기.
