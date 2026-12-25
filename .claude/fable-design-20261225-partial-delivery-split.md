# 일부만 배송할 때 남은 품목 처리 — Fable 설계 판정 (2026-12-25)

- 종류: 설계(`design`) 1회 · Irene 직접 의뢰 · 사실 자료 `.claude/fable-facts-20261225-partial-delivery-split.md`
- 코드·운영 데이터 변경 0(읽기만). Ⅰ 은 Irene 에게 그대로 옮긴다. Ⅱ 는 구현자용.
- **끝난 뒤 Fable 검증(gate) 1회 필요** — 주문 금액·청구서·재고·구매자 메일·DB 칸을 건드린다.

---

## Ⅰ. Irene 에게 올리는 보고문

### 한 줄 결론
**말씀하신 두 가지를 하나로 합치는 것을 권고합니다 — «배송완료» 를 누를 때 못 보내는 것이 있으면 그 자리에서 «나중에 보냄 / 못 보냄» 을 고르게 하고(추가 작업), «나중에 보냄» 이면 남은 것만 담은 주문이 같은 번호 뒤에 «-B1» 을 달고 자동으로 생깁니다(주문 추가 생성).** 원래 주문은 보낸 것만 남아 바로 «배송완료» 로 끝납니다.

### 먼저 짚을 것
10월 8일에 Fable 이 «주문을 둘로 나누는 방식» 을 기각하고, 주문 하나 안에서 품목별로 «보냄 표시» 만 하도록 정했습니다. 이번 권고는 그 판정을 뒤집는 것입니다. 뒤집는 이유는 그 뒤 두 달의 실제 사용입니다.

### 실제로 어떻게 쓰이고 있었나 (운영 실측)
- 10월에 만든 «품목별 일부 보내기» 는 브랜드 주문 47건 중 **1건**만 썼습니다.
- 대신 판매자는 **보내기 전에 주문 수량을 줄이거나 품목을 빼는 방법을 7번** 썼습니다(쌀 3→1, K-Bulgogi 40→30 등 · 어제도 2건). 이렇게 하면 주문은 깔끔하게 끝나지만 **못 보낸 양은 어디에도 남지 않습니다** — 매장이 알아서 다시 주문해야 합니다. 줄인 이유(재고 부족인지 주문 변경인지)는 기록이 없어 확인하지 못했습니다.
- 왜 만든 기능을 안 쓰는지: 지금 방식은 ① 한 품목의 수량 일부(40개 중 30개)는 못 나누고 ② 일부만 보낸 주문은 «끝나지 않은 주문» 으로 계속 남아 청구서도 안 나오고 자동 완료도 안 되며 ③ 남은 것을 언제 보낼지 적을 곳도, «더 못 보냄» 으로 끝낼 길도 없습니다.
- 숨은 구멍 하나: 일부만 보낸 주문에서 매장이 «전부 받음» 을 누르면 **안 보낸 품목까지 매장 재고에 들어가고 청구서도 전액**으로 나옵니다(코드로 확인 · 실제 발생 기록은 없음).

### 권고안 — 바뀌는 모습
1. **«배송완료» 창**: 품목마다 «이번에 보낼 양» 칸(기본 = 전부). 그대로 누르면 지금과 똑같습니다. 품목이 한 줄뿐이어도 수량을 줄일 수 있습니다.
2. **못 보내는 것이 있으면 그 창에서 꼭 하나를 고릅니다**
   - **나중에 보냄**(기본) + 보낼 예정일 → 남은 것만 담은 주문이 자동으로 생깁니다. 번호는 원래 번호 + «-B1»(예: PO-R8-20261116-002-B1), 두 주문 화면에 서로 «이어진 주문» 이 보이고 눌러서 오갑니다. 새 주문은 «확정됨» 상태로 판매자 할 일에 그대로 남아, 평소 주문처럼 배송완료·취소·수정합니다.
   - **못 보냄** + 이유 → 남은 것은 주문에서 빠지고 이유가 기록됩니다(지금 «미리 수량 줄이기» 를 한 번에, 흔적을 남기며 하는 것).
3. **원래 주문**은 보낸 것만 남아 곧바로 «배송완료 · 고객 확인 대기» 가 됩니다. 청구서는 **보낸 만큼만** 나오고, 매장이 «전부 받음» 을 눌러도 보낸 것만 들어가며, 72시간 자동 완료도 정상으로 돕니다. 위 숨은 구멍이 구조적으로 없어집니다.
4. **돈**: 값은 원래 주문 때 단가 그대로, 배송비는 원래 주문에만(이어진 주문은 배송비 0), 오너 승인은 다시 받지 않습니다(이미 승인된 주문의 일부). 두 주문 금액의 합 = 원래 금액.
5. **매장(구매자)**: 배송완료 메일 한 통에 «이번에 온 것 / 나머지는 PO-…-B1 로 ○월 ○일 예정(또는 공급 불가 · 이유)» 이 적히고, 발주 상세에도 같은 안내가 보입니다.
6. **이미 결제가 끝난 주문**은 나누지 않습니다 — 돈이 주문 전체로 이미 치러졌기 때문에, 지금처럼 같은 주문 안에 «남은 품목» 으로 두고 나중에 보냅니다(못 보내면 기존 환불 길). 드문 경우로 보지만, 배송 전 결제가 실제로 얼마나 있는지는 이번에 재지 못해 **구현 전에 먼저 실측**하게 했습니다.
7. 브랜드·푸드코트·가입 공급업체가 같은 화면을 쓰므로 한 번에 같이 바뀝니다. 외부 공급업체(계정 없는 곳) 주문은 이 화면을 안 쓰므로 그대로입니다.

### 다른 선택과 그 결과
- **1안만(체크 안 된 것은 무조건 새 주문 자동 생성)**: 단순하지만 «더 못 보내는 것» 도 주문으로 생겨 판매자가 다시 취소해야 합니다. 실제로 7번 있었던 «줄이기» 가 이 경우일 수 있어 권고하지 않습니다.
- **2안만(주문은 하나로 두고, 일부 배송으로 끝내기 전에 추가 작업)**: 주문 수는 안 늘지만 «주문 1개 = 배송 1번 = 청구서 1장» 이 깨진 채로 남아, 보낸 만큼만 청구·일부 자동 완료·매장의 «전부 받음» 을 전부 따로 고쳐야 합니다(돈·재고 길 여러 곳을 새로 만드는 일). 10월 판정이 이 방향이었고 실제로 안 쓰였습니다.
- **권고안(둘을 합침)**: 새로 만드는 것은 «주문 나누기» 한 곳뿐이고, 나머지는 지금 있는 배송완료·청구서·취소·정산 길을 그대로 탑니다.

### 정하실 것
**권고안(못 보내는 것은 «나중에 보냄 = 이어진 주문 자동 생성» 또는 «못 보냄 = 이유 적고 빼기» 중 고르게)대로 구현을 시작할까요?**
- «권고대로» → 구현 → Fable 검증 1회 → 개발서버 확인 안내. 운영 반영은 다음 배포 때.
- 다르게 하시려면 «1안만» 또는 «2안만» 이라고 답해 주시면 그 방향으로 설계를 다시 맞춥니다.

---

## Ⅱ. 구현자용 설계

### 0. 원칙
**주문 1개 = 배송 1번 = 청구서 1장.** 일부만 보낼 때는 «보내지 않는 몫» 을 주문에서 떼어 낸 뒤, 원래 주문은 지금 있는 «전부 보냄» 길을 그대로 탄다. 새로 만드는 것은 **떼어 내기 한 함수**와 **이어진 주문 표시**뿐. 새 상태(ENUM) 없음 · 줄별 «보낸 양» 칸 없음 · 🔒 인쇄/KDS 무접촉.

구현 전에 `docs/DECISIONS.md` 에 새 번호로 적는다: «일부 배송 = 남은 몫을 이어진 주문으로 떼어 냄 · 10-08 판정(주문 쪼개기 기각) 바뀜». `docs/PURCHASE_ORDER_SYSTEM.md` 2875줄~ 절에 이어 쓴다(새 문서 만들지 않음).

### 1. 구현 전 실측 (숫자를 gate 에 넘긴다)
1. 운영: `shipped_at`(헤더) 보다 먼저 `paid_at` 이 찍힌 판매자 주문 건수(브랜드/푸드코트/공급업체 별) — §4 «나누지 못하는 경우» 의 실제 크기.
2. 운영: 주문 확정 때 청구서가 나오는 매장(`brand_billing_terms.invoice_trigger='on_confirmed'`) 수, 월 정산 중 «확정됐지만 미발송인데 청구서가 이미 붙은» 주문 수 — §3-3 경로의 실제 크기.
3. `PurchaseOrder` 헤더 칸 전부를 표로: 이어진 주문에 **복사 / 0·비움 / 나눔** 중 무엇인지(§2-3 표가 기준, 표에 없는 칸이 나오면 멈추고 Fable 에 묻는다).
4. `po_number` 를 끝자리 숫자로 해석하는 곳 전수(`grep -rn "po_number" | grep -i "match\|split\|LIKE\|REGEXP"`).

### 2. 데이터
#### 2-1. 칸 (전용 마이그 · 멱등 · `migrations.registry.json` `deploy`)
`purchase_orders`:
- `split_root_po_id INT NULL` + 인덱스 — 이어진 주문이 가리키는 **맨 처음 주문**(B1 에서 또 나누면 B2 도 같은 뿌리를 가리킨다 — 사슬이 아니라 한 단).
- `split_seq SMALLINT NULL` — 1,2,3… (뿌리는 NULL).
모델 `models/PurchaseOrder.js` + `models/index.js` 자기 참조 연결(`splitRoot` / `splitChildren`).

#### 2-2. 번호
- 이어진 주문 번호 = `{뿌리 po_number}-B{split_seq}` (STRING(50) 안에 들어감 · unique).
- 🔴 **`generatePoNumber`(routes/purchase-orders-crud.js:191) 를 같이 고친다.** 지금은 `LIKE 'base-%' ORDER BY po_number DESC LIMIT 1` 뒤 `/-(\d+)$/` 로 다음 번호를 뽑는다 → 그날 마지막 주문이 `…-002-B1` 이면 정규식이 안 맞아 **다음 번호가 001 로 되돌아가 충돌**한다. 조회에 `AND split_root_po_id IS NULL`(soft-delete 포함 raw SQL 유지)을 넣는다. 반증 시험: 그날 마지막 주문을 나눈 뒤 새 주문 생성 → 번호가 `…-003` 인지, 조건을 빼면 실패하는지.

#### 2-3. 이어진 주문 헤더 값
| 칸 | 값 |
|---|---|
| 구매자·판매자·통화·결제 조건·배송지·만든 사람·`created_by` 류 | 뿌리에서 복사 |
| `status` | `confirmed` (확정 시각·확정자 복사) |
| 오너 승인 칸 | 복사(승인된 상태) — **`applySubmitGate` 를 타지 않는다** |
| `delivery_fee` | 0 · `delivery_fee_waived=true` · basis 는 «split» 표식 |
| `tax_amount` | §3-2 불변식에 맞게 나눔 |
| `expected_delivery_date` | 판매자가 넣은 날짜(없으면 NULL = 날짜 미정) |
| `shipped_at`·`received_at`·`paid_*`·`trade_invoice_id`·`invoice_reconciled_at`·`schedule_id` | 비움 |
| `tracking_info` | 새로 시작 — 첫 이벤트 `split_from`(뿌리 번호·이유·누가) + `confirmed` |
| `notes` | 뿌리 notes 뒤에 `Remaining items of {뿌리 번호}` |

줄: 뿌리 줄을 **복제**(상품 연결·옵션·환산 칸·`unit_price` 그대로)하고 수량만 남은 양, `line_total = lineTotalOf(qty, unit_price)`, `shipped_at`·`prepared_at`·`quantity_received` 는 비움. ⛔ `createPurchaseOrderCore` 를 쓰지 않는다 — 현재가 재계산·최소주문·판매중지 400·승인 게이트가 걸려 «같은 약속의 일부» 가 다른 값이 된다.

### 3. 서버

#### 3-1. 떼어 내기 = 한 함수 `services/poSplit.js` `splitRemainderInTx(po, lines, plan, opts, t)`
- `plan: Map<item_id, shipQty>` (0 ≤ shipQty ≤ 주문량, 소수 3자리). 서비스 줄(`serviceLineIdsOf`)은 늘 전량·뿌리에 남는다.
- `opts.remainder`: `'later'`(이어진 주문 생성 · `expected_date` 선택) | `'drop'`(생성 없음 · `reason` 3자 이상 필수).
- 검증(전부 변경 전에): 모르는 item → `BAD_ITEM` · 초과 → `EXCEEDS_ORDERED` · 남는 것이 없음(전부 전량) → 호출하지 말 것(호출부가 건너뜀) · **보내는 상품 줄이 0** → `NOTHING_TO_SHIP`(«전부 못 보내면 날짜를 바꾸거나 주문을 취소») · 이미 보낸 줄(`shipped_at`)·받은 양·열린 반품이 있는 줄은 건드리지 못함(`LINE_LOCKED`) · §4 `splitBlock` 통과.
- 동작(호출부의 PO 행 `LOCK.UPDATE` 안):
  1. 뿌리 줄: shipQty==0 → 삭제, 줄어든 줄 → `quantity_ordered`/`line_total` 갱신.
  2. 뿌리 총액: `computePurchaseOrderTotals(남은 줄, { delivery_fee: 그대로, tax_amount })` — correct-delivery 와 같은 함수(배송비 재계산 금지 · `computeTotalsWithDelivery` 금지).
  3. `'later'` 면 이어진 주문·줄 생성(§2-3), `split_seq = 뿌리의 max+1`(뿌리 행 잠금 아래에서 센다. 나누는 대상이 이미 이어진 주문이면 그 뿌리 행도 잠근다 — 잠금 순서는 항상 뿌리 → 자식).
  4. 뿌리 이력 `split` 이벤트: `changes`(amend 의 diff 모양 재사용) · `remainder` · `child_po_id/number` · `expected_date` · `reason` · `total_before/after` · 행위자.
  5. 뿌리에 청구서가 이미 있으면(§3-3) 청구서 줄 다시 쓰기.
- 반환 `{ child, changes, totalBefore, totalAfter, invOut }`.

#### 3-2. 돈 불변식 (gate 가 숫자로 본다)
- `'later'`: 뿌리.subtotal + 자식.subtotal = 전 subtotal · tax 합 = 전 tax · delivery_fee 합 = 전 delivery_fee · total 합 = 전 total (반올림 1센트 이내 — 남는 1센트는 뿌리에).
- `'drop'`: 뿌리 total = 전 total − 뺀 줄 금액(−해당 tax). 배송비 그대로.
- tax 를 줄 금액 비례로 나눌지, 줄별 세금이 따로 있는지는 `computeTotalsWithDelivery` 를 읽고 그 공식을 따른다(새 공식 금지). 헤더 tax 가 줄에서 재계산되는 구조면 두 주문 각각 그 공식으로 구하고 합이 맞는지만 본다. 안 맞으면 멈추고 Fable.
- 그 밖에 주문 단위 돈 칸(개인금액 등 — 메모리 `reference_po_personal_money`)이 있으면 §1-3 표에서 분류하고 합 보존.

#### 3-3. 청구서
- 뿌리에 청구서가 없으면(보통): 아무것도 안 한다 — 이어지는 `/ship` 이 `delivered` 로 만들며 `issueTradeInvoiceAfterCommit(po,{when:'delivered'})` 가 줄어든 뿌리로 낸다.
- 이미 있으면(확정 때 발행 · 정산 직전 발행): correct-delivery 의 «청구서 다시 쓰기» 블록(`tradeInvoiceLineAttrs` → `finalizeInvoice` → `modification_history` source=`seller_split`)을 **함수로 뽑아 둘이 같이 쓴다**(복붙 금지). 커밋 뒤 정산서 합계 따라가기도 correct-delivery 와 같은 호출.
- 이어진 주문 청구서: 새 길 없음 — `invoiceOnConfirm(child)` 이면 커밋 뒤 `issueTradeInvoiceAfterCommit(child,{when:'confirmed'})`, 아니면 배송완료 때·정산 직전(`issueMissingTradeInvoices`, D31 그대로).

#### 3-4. `POST /api/seller-orders/:id/ship` — 본문에 선택 칸 추가
```
split: { lines: [{ item_id, quantity }], remainder: 'later'|'drop', expected_date?, reason? }
```
- `split` 이 오면: 잠금·소유·차단 검사 뒤 **재고 차감 전에** `splitRemainderInTx` → 줄 목록을 다시 읽고 → 기존 로직을 `item_ids` 없이(= 남은 줄 전부) 그대로 실행. 결과는 `fullyShipped` → `becomesDelivered`(12-12 설계) 그대로. 재고 차감 3분기·줄 `shipped_at`·오류 코드는 **한 글자도 안 바꾼다**.
- `split` 과 `item_ids` 를 같이 보내면 400.
- `item_ids`(주문 안 품목별 보내기)는 지우지 않는다 — §4 나누지 못하는 주문과 옛 번들용.
- 응답 `data.split = { remainder, child: { id, po_number } | null }`.
- 메일은 지금처럼 **한 통**(배송완료 메일). 본문 블록 교체: «이번 발송» + `'later'` → «Remaining items continue on **{자식 번호}** · expected {날짜|to be confirmed}» + 품목표 / `'drop'` → «Not supplied: {품목} — {이유}». 4개 언어 `locales/`.
- 실시간 알림: 자식에 `order-created` 류를 새로 쏘지 않는다(구매자·오너에게 «새 주문» 으로 보이면 안 됨). 뿌리 갱신 알림에 자식 번호를 싣는다.

#### 3-5. 읽기
- 판매자 목록/상세·구매자 목록/상세: 헤더에 `split_root`({id, po_number}) · `split_children`([{id, po_number, status, expected_delivery_date}]) · `can_split`(§4) 를 붙인다. 시야 규칙은 그대로(자식도 같은 구매자·판매자라 `sellerVisibility`·`checkRestaurantAccess` 가 그대로 가른다 — 새 조회 길 없음).
- `sellerStockPool`(약속 재고)·`reorderMath`(들어올 양)·`sellerShipTodoConds`·보드 칸: 자식이 `confirmed`·미발송이라 **코드 변경 없이** 맞아야 한다 — 바꾸지 말고 시험으로 증명(§6).

### 4. 나눌 수 있는가 — 한 함수 `utils/poAmend.js` `splitBlock(po, lines, invoice)`
통과: 상태 `confirmed`(일부 받은 주문·옛 `shipped` 는 대상 아님) · 미발송 상품 줄이 있음 · 그리고 **청구서 없음** 또는 **청구서 미결제(paid·payment_submitted·cancelled 아님)이고 주문 `payment_status='unpaid'`** 또는 **직영 정산(`isInternalSettlement`)** · `invoice_reconciled_at` 없음.
막힘 → `can_split=false` + 이유 코드. 화면은 지금의 «품목 체크 → 남은 품목은 같은 주문에 남음(Deliver remaining)» 으로 떨어지고 한 줄 안내(«This order is already paid — remaining items stay on this order»). 수량 칸은 잠근다.

### 5. 화면 (`IncomingOrdersView.tsx` Ship Modal · BG/FG/공급업체 공용)
- 품목 표를 **줄 수와 상관없이 항상** 보인다. 줄마다 체크 + «이번에 보낼 양»(기본 = 주문량 · 0~주문량 · 터치 스테퍼, 키보드 강제 없음). 체크 해제 = 0.
- 남는 것이 생기면 표 아래 한 구역이 열린다(필수 선택, 기본 `나중에 보냄`):
  - `Send later` + 날짜(`DateField`, 선택 — 비우면 «date to be confirmed») → 버튼 아래 미리보기 «{n} item(s) will continue on {번호}-B{n}».
  - `Can't supply` + 이유(필수).
- 단추 문구는 그대로 «배송완료». 남는 것이 없으면 화면·요청 모두 지금과 같다(`split` 안 보냄).
- 목록·보드·상세: 자식에 꼬리표 `↳ {뿌리 번호}`, 뿌리에 `→ {자식 번호}`(여럿이면 개수) — 눌러서 이동. 구매자 발주 상세(`PurchaseOrders` 상세)에도 같은 줄 + 예정일. 공용 부품(Button·Modal·DateField) 사용, 장식 이모지 금지(기하 글리프·텍스트), i18n 4언어, 폰 요약 카드(≤768)에도 꼬리표.
- 버튼 조건은 `sellerOrderActions.ts` 한 곳에서: `can_split` 로 모달 모드만 가른다. 옛 «N item(s) not yet dispatched / Deliver remaining» 은 그런 주문(결제된 주문·옛 주문)에만 계속 보인다.

### 6. 같이 막는 구멍 (같은 묶음 · 작게)
`markAllReceived`(services/purchaseOrderReceive.js:234): **줄 출고 표시가 하나라도 있는 주문**에서 미발송 상품 줄은 건너뛰고, 건너뛴 줄이 있으면 상태를 `received` 가 아니라 `partial_received` 로 둔다. 줄 출고 표시가 하나도 없는 주문(공급업체 «바로 받음» 140건 경로)은 지금과 완전히 같아야 한다 — 이 두 갈래를 시험으로 고정. 자동 완료(`poAutoReceiveService`)는 `delivered` 만 보므로 영향 없음을 확인.

### 7. 검증 (구현자가 돌리고 숫자를 gate 에 넘긴다 · 데모 매장 38/39 · 이름 `[확인용]`)
1. 3줄 주문, 한 줄 40→30 · 한 줄 0 · `later`: 뿌리 `delivered` · 자식 `confirmed` 2줄(10, 전량) · §3-2 합 일치 · 판매자 재고는 보낸 만큼만 감소 · 뿌리 청구서 = 보낸 금액 · 구매자 «전부 받음» → 보낸 양만 입고.
2. 자식을 다시 일부만 보냄 → `-B2` 가 **뿌리**를 가리킴. 자식 전량 배송 → 자기 청구서. 자식 취소(기존 `/cancel`) → 약속 재고 풀림.
3. `drop`: 자식 없음 · 이유 없으면 400 · 뿌리 총액 감소 · 메일 «Not supplied».
4. 1줄 주문 수량 일부. 전부 0 → `NOTHING_TO_SHIP`.
5. 청구서가 이미 있는 주문(확정 때 발행 매장): 청구서 줄·합계 다시 쓰임 · 정산서 합계 따라감 · 자식 청구서 따로.
6. 결제된 주문: `can_split=false` · `split` 보내면 막힘 · `item_ids` 길은 지금과 같음.
7. 오너 승인 매장: 자식이 승인 대기로 가지 않음 · 오너 화면에 새 승인 요청 0.
8. 동시 2요청(같은 `split`): 자식 1개 · 둘째는 `ALREADY_SHIPPED`(또는 상태 오류) · 재고 1회.
9. 번호: §2-2 반증 시험.
10. 약속 재고·들어올 양: 나누기 전후 합이 같음(뿌리 보낸 몫 빼고).
11. 고장주입(최소 3): ① `splitBlock` 의 결제 검사 제거 → 6 이 실패 ② 자식 배송비 0 제거 → 1 의 합이 실패 ③ `generatePoNumber` 조건 제거 → 9 가 실패.
12. 기계 게이트: 프론트 변경 확정 뒤 빌드 1회 → `verify-all --full` 1회 · `check-sensitive-diff` · e2e(판매자 배송 창 · 구매자 상세 · 폰 폭). health-check `pos`/`security` 에 `split` 계약(남의 주문 404 · 익명 401) 추가.

### 8. 하지 않는 것
- 새 상태 · 줄별 «보낸 양» 칸 · 이어진 주문끼리 합쳐 한 청구서로 묶기 · 결제된 주문의 결제 금액 나누기 · 구매자가 나누기를 요청하는 길 · 외부 공급업체 주문.
- 줄어든 뿌리 금액이 무료배송 기준·최소주문 아래로 내려가도 배송비·최소주문을 다시 따지지 않는다(판매자 사정으로 나눈 것).
- 보내기 전 «주문 수정»(amend)은 그대로 둔다 — 구매자가 주문을 바꿔 달라고 한 경우의 길.

### 9. 멈춤 조건
§1 실측에서 «배송 전 결제» 가 흔하다고 나오거나(판매자 주문의 1할 이상), §1-3 표에 분류 못 하는 돈 칸이 나오거나, tax 합이 안 맞으면 **구현을 멈추고 Fable 에 사실만 넘긴다.**
