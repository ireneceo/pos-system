# 덜 받은 주문 2단계 — 계정 있는 판매자: «판매자가 확인하면 금액이 줄어듦» · Fable 설계 (2026-12-25)

- 종류: 설계(`design`) · Irene 답(①을 셋으로) · 사실 자료 `.claude/fable-facts-20261225-po-short-seller-confirm.md`
- 앞 설계 `fable-design-20261225-po-receive-different-qty.md` Ⅲ 을 **이 문서가 대체**한다(D62 «일부 배송 나누기» 뒤 기준으로 다시 씀).
- 코드·데이터 변경 0(읽기만). 내가 직접 읽은 것: `seller-orders.js` correct-delivery 전체 · `utils/poAmend.js`(sellerCorrectionBlock · returnSettlement · sellerCancelBlock) · `services/poRefund.js` addToPending · `purchaseOrderService.tradeInvoiceLineAttrs`/createTradeInvoice 의 internal 가지 · `poAutoReceiveService` 대상 조건 · 1단계 `/receive`·`poReceiveClose.js`·`ReceiveQuantitiesModal.tsx`. 나머지는 사실 자료.
- **끝난 뒤 Fable 검증(gate) 1회 필요** — 청구서·환불·판매자 재고·DB 칸.

---

## Ⅰ. Irene 에게 올리는 보고문

### 한 줄
**답하신 (가)(나)(다) 대로 만듭니다. 물으신 «이미 결제·청구서가 나간 주문» 은 새 크레딧 문서를 만들지 않고, 지금 반품에 쓰는 규칙 그대로 — 결제 전이면 청구서 금액을 줄이고, 결제 후면 청구서는 그대로 두고 «돌려받을 돈» 으로 적습니다.** 구현 전에 더 정하실 것은 없습니다.

### 이렇게 됩니다
- **매장(구매자)**: 받은 수량 창에서 «더 안 와요» 를 누르면 그 자리에서 끝납니다. 재고는 실제 받은 만큼만 들어가고(나), 주문은 «받음 · 판매자 확인 대기» 가 됩니다. 금액은 아직 그대로입니다.
- **판매자(브랜드·푸드코트·가입 공급업체)**: 알림과 할 일에 «부족 신고 — 확인 필요» 가 뜹니다. 주문을 열면 품목별로 `주문 10 · 받음 9 · 모자람 1 · 이유` 가 보이고 단추 두 개:
  - **신고대로 반영** — 아래 표대로 돈이 정리됩니다. 이때 «안 보낸 물건이라 내 재고로 되돌림 / 보냈는데 파손·분실이라 재고는 그대로» 를 한 번 고릅니다.
  - **그대로 둠** — 이유를 적으면 매장에 전달되고 금액은 안 바뀝니다.
- 판매자가 답하지 않으면: 말씀대로 «확인 대기» 로 남고 알림만 갑니다(규칙은 나중에).
- **외부 업체(다)**: 1단계 그대로 — 누르는 즉시 주문 금액이 받은 만큼으로 줄어듭니다.

### 물으신 것 — 결제·청구서가 이미 있는 주문 (Fable 권고)
판매자가 «신고대로 반영» 을 누르는 순간의 돈 상태로 갈립니다.

| 그때 상태 | 처리 | 근거 |
|---|---|---|
| 청구서 아직 없음 | 주문 금액이 줄고, 청구서는 줄어든 금액으로 나옴 | — |
| 청구서 나감 · **결제 전** | **그 청구서 금액을 줄임**(고친 이력이 청구서에 남음 · 월 정산서 합계도 따라감) | 지금 판매자 «보낸 양 정정» 이 이미 이렇게 함 |
| **결제 끝남** | **청구서·정산서는 건드리지 않고 «돌려줄 돈 RM x» 를 기록** → 판매자 «환불 보냄» → 매장 «받았음» | 11월 23일 반품·환불에서 정하신 길 그대로 |
| 매장이 결제 신고만 해 둔 상태(확인 전) | 반영 단추가 잠기고 «결제 확인/반려 먼저» 안내 | 반품과 같은 규칙 |

- **«다음 청구서에서 빼 주는 크레딧» 은 만들지 않기를 권합니다.** 11월 17일에 «크레딧 노트는 더 만들지 않는다(같은 돈에 문서 두 장)» 로 정하셨고, 다음 청구서로 넘기는 잔액 장부가 지금 서비스에 없어 새 돈 개념을 하나 만들어야 합니다. 환불 기록은 이미 있고 «보냄/받았음» 확인까지 됩니다. 실제로는 다음 결제 때 상계하고 «환불 보냄(방법: 기타)» 으로 적어도 됩니다.
- **외부 업체 + 이미 결제 기록한 주문**은 1단계 그대로 «결제 되돌리기 후 받은 만큼으로 끝내기» 로 둡니다. 상대 계정이 없어 «돌려받을 돈» 을 확인해 줄 사람이 없고, 그 결제 기록은 매장 자신의 장부라 되돌려 고치는 것이 맞습니다. 운영에 이런 주문은 지금 0건입니다(외부 125건 모두 결제 전).

### 같이 바뀌는 것 하나
10월 8일에 정한 «덜 받은 주문은 받은 양만큼 청구»(청구서가 처음 나올 때 자동으로 줄어듦)는 (가)와 맞지 않아 없앱니다 — 이제는 주문대로 청구하고, **판매자가 확인했을 때** 줄어듭니다. 이 규칙은 지금까지 실제로 닿은 주문이 없습니다.

### 운영에 미치는 것
- 지금 멈춰 있는 브랜드 주문 1건(18개 모자람 · RM 644.90)은 배포 뒤 그 매장이 «더 안 와요» 로 끝낼 수 있고, 브랜드에 확인 요청이 갑니다. 우리가 대신 고치지 않습니다.
- 하나도 못 받은 주문은 이 길로 끝낼 수 없습니다(판매자에게 주문 취소를 요청하는 안내가 나옵니다).

운영 반영: 다음 배포 때.

---

## Ⅱ. 구현자용 설계

### 0. 원칙
- **돈을 고치는 새 길을 만들지 않는다.** 결제 전 = `correct-delivery` 의 몸통, 결제 후 = `poRefund` 의 pending 행. 판정은 반품과 같은 함수.
- 구매자가 누른 것만으로는 **재고(구매자 쪽)와 주문 상태만** 바뀐다. 금액·청구서·정산서·판매자 재고는 판매자 «반영» 에서만.
- 1단계 외부 업체 길(`closeWithReceivedInTx`)은 한 글자도 안 바꾼다. 옛 본문(`splits`·한 줄)도 그대로.
- 🔒 인쇄/KDS 보호파일 무접촉. 다른 방 미커밋 변경 위에 얹는다(되돌리지 않음).
- 구현 전 `docs/DECISIONS.md` **D63**: «계정 있는 판매자 발주의 부족은 구매자가 끝내고(재고=받은 양) 판매자 확인으로 금액 정리 — 결제 전 청구서 고침 / 결제 후 환불 기록 · 크레딧 문서 없음». 2026-10-08 Ⅱ-4(받은 양으로 청구)는 «바뀜→D63». D61 의 «끝내기 방식은 Irene 답 대기» 문구도 고친다. `PURCHASE_ORDER_SYSTEM.md` §8 한 줄.

### 1. 구현 전 실측 (숫자를 gate 에 넘긴다 · 하나라도 «멈춤» 이면 Fable)
1. **`received` 인데 받은 양 < 주문량** 을 틀리다고 보는 곳 전수: 인스펙션·health-check 불변식, `allReceived` 를 다시 계산하는 곳, 통계(구매액·원가 대조), 정산 `BILLABLE_PO_STATUSES`, 판매자 화면 문구. 표로(파일:줄 · 영향 · 고칠지). 불변식이 있으면 «`short_claim_state` 가 있는 주문은 예외» 로 고친다.
2. **`returned_amount` 를 «승인된 반품 합» 과 대조하는 검사**가 있는지. 있으면 부족 환불 금액을 식에 더한다(§3-4 가 `short_claim_amount` 를 남기는 이유).
3. **직영 정산(INTERNAL)**: 청구서가 처음부터 `paid/internal` 이라 `sellerCorrectionBlock` 이 `INVOICE_LOCKED` 로 막는다. 반품은 이 경우 `deduct`. `rewriteTradeInvoiceInTx` 가 internal 청구서를 «줄 다시 쓰고 paid_amount = 새 총액» 으로 처리할 수 있는지 읽는다. 플래그 하나로 되면 §3-3 `internal` 모드로, 안 되면 **멈춤**.
4. 운영(읽기): 계정 있는 판매자 발주 중 `received` 가 된 시점에 결제 끝난 비율(환불 모드가 얼마나 흔한지 — 숫자만).
5. 판매자 알림: `fireBuyerReceivedNotification` 이 쓰는 카테고리·수신자 규칙(메모리 `reference_notification_addressee`) — §5 알림이 같은 수신자 규칙을 쓴다.

### 2. DB (마이그 1개 · 멱등 · registry `deploy`)
`purchase_orders` 에 칸 4개 — ENUM 을 쓰지 않는다(`PurchaseOrderRefund.status` 와 같은 방식):
- `short_claim_state VARCHAR(16) NULL` — `open` | `accepted` | `declined`
- `short_claim_at DATETIME NULL` · `short_claim_resolved_at DATETIME NULL`
- `short_claim_amount DECIMAL(12,2) NULL` — 반영 때 실제로 줄어든/돌려줄 금액(반영 전에는 NULL)

줄별 내용은 이미 있는 `quantity_ordered/received` + `discrepancy_*` 가 진실이고, 누가·언제·이유는 `tracking_info` 이벤트(`short_claimed` · `short_claim_accepted` · `short_claim_declined`).

### 3. 서버

#### 3-1. 판정 한 곳 — `utils/poAmend.js`
- `buyerCloseShortBlock` 을 고친다: `REGISTERED_SELLER` 는 더 이상 막힘이 아니다. 돌려주는 모양을 `{ block } | { mode: 'direct' } | { mode: 'seller_confirm' }` 로 바꾼 새 함수 `buyerCloseShortMode(po, lines, { isExternal, targets, returns })` 를 두고 옛 이름은 `block` 만 돌려주는 얇은 껍데기로 남긴다(부르는 곳 최소 변경).
  - 외부 업체 → 1단계 조건 그대로 → `direct`.
  - 계정 있는 판매자 → 상태가 `RECEIVABLE_STATUSES` · 이미 `short_claim_state` 가 있으면 `CLAIM_EXISTS` · 끝낸 뒤 받은 양 > 0 인 줄이 없으면 `NO_LINES`(문구: 판매자에게 취소 요청) · 그 밖은 `seller_confirm`. **결제·청구서 유무로 막지 않는다.**
- `shortClaimSettlement(po, invoice, soa)` — 판매자 «반영» 의 돈 방식. **`returnSettlement` 를 그대로 부르고** 결과만 옮긴다: `block` 그대로 / `refund` 그대로 / `deduct` → 직영 정산이면 `internal`, 아니면 `rewrite`. 조건을 다시 적지 않는다.
- 읽기 칸과 POST 거부가 이 두 함수만 부른다(«화면엔 떴는데 누르면 400» 금지).

#### 3-2. 구매자 — `POST /purchase-orders/:id/receive` `remainder:'close'`
모드가 `seller_confirm` 일 때(그 밖은 1단계 그대로):
1. 이번 수령분 재고 반영(지금 로직).
2. `services/poShortClaim.js` `openClaimInTx(po, { user, shortfalls }, t)`: 줄은 **낮추지 않는다**. 상태 `received` · `received_at` · `actual_delivery_date` · `short_claim_state='open'` · `short_claim_at` · 이벤트 `short_claimed`(줄별 주문/받음/모자람/이유 · 행위자) 다음 `received`. 이유가 없는 모자란 줄은 `short` 로 적는다.
3. 커밋 뒤: `emitPoEvent` · `issueTradeInvoiceAfterCommit`(청구서가 아직 없던 주문은 **주문량대로** 나온다 — §3-5) · 판매자 알림은 «받음» 알림 대신 §5 «부족 신고» 한 통.
- `preview:true` + `seller_confirm`: `{ total_before, total_if_accepted, settlement_now: 'rewrite'|'refund'|'internal'|null }` — 화면 안내용. 식은 `previewClose` 재사용.
- `close` 는 모든 줄 필요 · 초과 400 · 동시 2요청 중 하나만(행 잠금 + `CLAIM_EXISTS`).

#### 3-3. 판매자 — `POST /seller-orders/:id/short-claim`
본문 `{ action: 'accept'|'decline', restore_seller_stock?: boolean, reason?: string }`. 소유권·숨김·hold 판정은 correct-delivery 와 같은 앞머리. PO 행(+청구서 행) 잠금. `short_claim_state !== 'open'` → 409 `NO_OPEN_CLAIM`.

**accept** — `shortClaimSettlement` 로:
- `rewrite`: **correct-delivery 의 몸통을 함수로 뽑아**(`services/poCorrection.js` `correctDeliveredInTx({ po, invoice, lines, wanted, reason, source, restoreSellerStock, user }, t)`) 라우트와 이 길이 같이 부른다. `wanted` = 모자란 줄마다 `받은 양`(0 이면 줄 삭제), `source:'short_claim'`, 사유 기본 `Buyer reported short receipt`. 구매자 재고는 받은 양 = 새 수량이라 움직이지 않는다. 커밋 뒤 `followRewriteToSoa`. 뽑기는 **동작 변경 0** 이어야 한다(기존 correct-delivery 검사로 증명) — `restoreSellerStock` 인자만 새로 생기고 기본값 true.
  - `sellerCorrectionBlock` 이 막는데 `returnSettlement` 는 `deduct` 인 틈(실측 §1-3 의 internal 말고 다른 경우)이 나오면 **멈춤**.
- `refund`: 주문 줄·총액·청구서·정산서 **무접촉**. `poRefund` 에 `addShortClaimToPending({ po, lines:[{item, qty}], t, actor })` 를 더한다 — pending 행 더하기·`returned_amount +=`·이벤트 부분은 `addToPending` 과 **같은 안쪽 함수**로 뽑아 둘이 같이 쓴다(이벤트 `short_claim_accepted` · `settlement:'refund'` · `refund_id`). 금액 = Σ 모자란 양 × 단가(2자리). 그 뒤는 기존 환불 화면(보냄 → 받았음) 그대로.
  - `restore_seller_stock` 이 true 면 줄마다 `restoreSellerStock`(correct-delivery 와 같은 인자 · `reasonCode:'seller_correction'`)만 따로 부른다.
- `internal`: §1-3 실측 결과에 따라(주문 줄 낮춤 + 청구서 기록 다시 씀, 돈 이동 없음).
- 공통: `short_claim_state='accepted'` · `short_claim_resolved_at` · `short_claim_amount` · 구매자 알림.
- `restore_seller_stock` 기본값: 모자란 줄 이유가 전부 `short` 면 true, `damaged`/`wrong_item` 이 섞이면 false — 화면이 고르게 하고 서버는 받은 값을 쓴다(없으면 이 기본).

**decline** — `reason` 3자 이상 필수. 금액·재고 무접촉. `declined` + 이벤트 + 구매자 알림(사유 포함).

**그 밖의 길과 만나는 곳**
- 판매자가 claim 이 열린 주문에 보통 `correct-delivery` 를 해서 모든 줄이 `주문량 ≤ 받은 양` 이 되면 `correctDeliveredInTx` 끝에서 `accepted` 로 닫는다(한 곳). 일부만 줄였으면 `open` 유지.
- 판매자 취소(`sellerCancelBlock`)는 그대로 — 취소되면 화면은 claim 표식을 안 그린다(상태가 `cancelled`).
- 일부 배송 나누기(D62): 떼어 낸 주문(-B1)과 원 주문은 각각 자기 줄로 claim 을 가진다. 나누기 코드 무접촉.
- 자동 완료: 대상이 `delivered` 뿐이라 무관. 오너 승인: 금액이 내려가기만 해서 다시 받지 않는다.
- 구매자 «열어 두기»(나중에 와요)는 1단계 그대로(claim 없음).

#### 3-4. 읽기
- 구매자 목록·상세: `can_close_short` · `close_short_mode` · `close_short_blocked` + `short_claim: { state, at, resolved_at, amount, settlement }`(없으면 null).
- 판매자 목록·상세(`attachCorrectionState` 옆 한 함수): `short_claim: { state, lines:[{item_id,name,ordered,received,short,unit,reason,note,amount}], amount_if_accepted, settlement, blocked }`. 청구서·정산서는 한 번에 모아 읽는다(N+1 금지).

#### 3-5. 청구서 줄 규칙
`tradeInvoiceLineAttrs` 의 `billReceived` 가지를 **없앤다**(항상 주문량·`line_total`). 지금 닿는 길이 없다는 것을 먼저 숫자로 확인(운영: `received` 이면서 받은 양 < 주문량인 줄 0건)하고 gate 에 넘긴다. 외부 업체 끝내기는 주문량 = 받은 양이라 결과가 같다.

### 4. 화면
**구매자 — `ReceiveQuantitiesModal`**(부품 추가 없음)
- `close_short_mode==='seller_confirm'` 이면 «더 안 와요» 줄 글자: «더 안 와요 — 받은 만큼만 재고에 넣고, 판매자에게 금액 확인을 요청합니다». 아래 작은 글자는 `settlement_now` 로: `rewrite/internal` «판매자가 확인하면 RM 220.00 → RM 205.00» / `refund` «이미 결제한 주문 — 판매자가 확인하면 RM 15.00 을 돌려받습니다» / block «판매자가 결제를 확인한 뒤 정리됩니다». 기본 선택은 «더 안 와요».
- 1단계의 `REGISTERED_SELLER` 안내 줄·번역 키는 지운다.
- 상세: 주문 위 한 줄 띠 — `open` «판매자 확인 대기 · 모자람 n품목 · RM x» / `accepted` «반영됨 — 청구서 RM a → b» 또는 «돌려받을 돈 RM x»(환불 구역으로 이동 링크) / `declined` «판매자가 그대로 둠 — 사유». 목록 행에는 상태 글자 옆 작은 텍스트 표식 «확인 대기». 색은 기존 상태 칩 팔레트, 이모지 없음.

**판매자 — 주문 상세·목록**(기존 판매 주문 화면 · 폰 요약 카드 규칙 `reference_phone_summary_card` 준수)
- 목록: 행에 «부족 신고» 표식 + 걸러 보기 하나(이미 있는 필터 줄에).
- 상세: 맨 위 구역 «매장이 덜 받았다고 알렸어요» — 표(품목 · 주문 · 받음 · 모자람 · 이유/메모 · 금액), 아래 한 줄에 반영하면 생기는 일(서버 `settlement` 로 문장 선택), 단추 `신고대로 반영`(primary) · `그대로 둠`(outline).
  - 반영 확인 창(공용 `Modal`): 재고 고르기 두 줄(§3-3 기본값) + 결과 문장 + 확인. `refund` 면 «청구서는 바뀌지 않습니다».
  - 그대로 둠: 사유 입력(필수) 확인 창.
  - `blocked` 면 단추를 잠그고 서버 이유를 번역 키로.
- 공용 `Button`/`Modal`/`DataTable`, i18n 4개 언어(`purchaseOrders:shortClaim.*` · 판매자 쪽 namespace 는 기존 판매 주문 것), 날짜는 매장 타임존.

### 5. 알림·할 일
- 판매자에게: claim 이 열릴 때 메일+앱 알림 1통(«{매장}이 {발주번호}를 받았고 n품목이 모자란다고 알렸습니다 — 확인해 주세요» · 줄 표 · 주문 링크). 그 주문의 «받음» 알림은 이 한 통으로 갈음(두 통 금지).
- 할 일: `services/todos/kinds.js` 에 `short_claims`(group `orders` · 역할 = `incoming_orders` 와 같음) — `short_claim_state='open'` 인 내 판매 주문 수, 링크는 걸러 본 목록. «처리할 업무» 라 할 일 대상이 맞다.
- 구매자에게: 반영/그대로 둠 때 1통. 할 일은 만들지 않는다(구매자가 처리할 것이 없다 — 환불 «받았음» 은 기존 길이 이미 알린다).
- 다시 알리기·기한·자동 처리는 **만들지 않는다**(Irene «따로 정할 테니»).

### 6. 불변식 (gate 가 숫자로 본다)
- 구매자 `close`(seller_confirm) 전후: 주문 총액·줄 주문량·청구서·정산서·판매자 재고 **변화 0**. 구매자 재고 += 이번 받은 양 × 환산뿐.
- `accept/rewrite` 뒤: 모든 줄 주문량 = 받은 양 · 주문 총액 = 청구서 총액 = 이전 − Σ(모자란 양 × 단가)(배송비 그대로) · 정산서 합 따라감 · 구매자 재고 변화 0 · 판매자 재고는 고른 대로(되돌림이면 + 모자란 양 1회).
- `accept/refund` 뒤: 주문 총액·청구서·정산서 변화 0 · pending 환불 += Σ(모자란 양 × 단가) · `returned_amount` 같은 만큼 += · «낼 금액» 식이 음수로 가지 않음.
- `decline`: 전부 변화 0(상태 칸·이력만).
- 외부 업체 길·옛 본문·correct-delivery 단독 호출의 결과는 2단계 전과 같다.

### 7. 검증 기준 (데모 38/39 · 시험 주문 메모 `[확인용]` · 청구서 만드는 검사는 동시에 돌리지 않는다)
1. 브랜드 판매자 · 배송완료 · 청구서 미결제 · 2/10/20 `close` → `received` · claim `open` · 총액·청구서 그대로 · 재고 받은 만큼 → `accept` → 총액 = 청구서 = 줄어든 값 · 이력 2건 · 청구서 수정 이력.
2. 같은 주문이 월 정산서에 묶인 경우 → 정산서 합이 따라감. 정산서 결제 신고 중이면 `SOA_LOCKED`, 변화 0.
3. 결제 끝난 주문 → `accept` = 환불 pending RM x · 청구서·총액 그대로 → 기존 «보냄 → 받았음» 까지 한 번 돌림. pending 환불이 이미 있던 주문이면 금액이 더해짐.
4. 구매자 결제 신고 중(`payment_submitted`) → `INVOICE_LOCKED`, 변화 0.
5. 청구서가 아직 없던 주문(가입 공급업체 · 수령 때 발행) → `close` 뒤 청구서 = **주문량대로** → `accept` → 줄어듦.
6. `restore_seller_stock` true/false 각각 — 판매자 재고 원장 1회/0회.
7. `decline` → 변화 0 · 구매자 화면에 사유.
8. 한 줄 0(나머지 받음) → accept 뒤 그 줄 삭제(rewrite) / 환불액에 그 줄 전액(refund). 전부 0 → `NO_LINES`.
9. 이미 claim 있는 주문에 다시 `close` → `CLAIM_EXISTS`. accept 2요청 동시 → 하나만, 돈·재고 1회.
10. 판매자 보통 correct-delivery 로 받은 양까지 낮춤 → claim 자동 `accepted`. 일부만 → `open`.
11. 직영 정산 주문(§1-3 결과대로).
12. 일부 배송으로 떼어 낸 주문(-B1)과 원 주문 각각 claim — 서로 무영향.
13. 권한: 남의 판매 주문 404 · 익명 401 · 구매자가 판매자 주소 호출 403/404 · 숨김/hold 주문 기존 응답 → health-check `security`/`po` 에 계약.
14. 회귀: 1단계 «받은 양 다름» 11건 · correct-delivery 기존 검사 · 반품(차감·환불) 검사 전부 그대로 통과.
15. 화면(실브라우저 1280·390): 구매자 창 글자 3갈래 · 상세 띠 3상태 · 판매자 표·확인 창 · 겹침/잘림 0 · e2e(매장 끝내기 → 판매자 반영 → 매장 화면 금액)로 고정 · 4개 언어 키 누락 0.
16. 고장주입(최소 4): ① `seller_confirm` 에서 줄을 낮추게 함 → 6절 첫 불변식 실패 ② `refund` 를 `rewrite` 로 보내게 함 → 3 실패 ③ `tradeInvoiceLineAttrs` 가지 되살림 → 5 실패 ④ `CLAIM_EXISTS` 제거 → 9 실패.
17. 마이그: 두 번 실행 멱등 · registry 검사 통과 · 칸이 없던 DB 사본에서 서버 기동.
18. 기계 게이트: 프론트 확정 뒤 빌드 1회 → `verify-all --full` 1회 · print-guard 변경 0 · check-sensitive-diff.

### 8. 하지 않는 것
- 판매자 무응답 규칙(기한·자동 반영·다시 알림) · 그대로 둔 뒤의 재신고/이의 · 판매자가 «일부만 인정» 하는 창(보통 correct-delivery 로 가능) · 크레딧/다음 청구서 상계 장부 · 외부 업체 + 결제된 주문의 새 길 · 하나도 못 받은 주문의 구매자 종료 · 초과 수령 · 운영에서 멈춘 주문 데이터 고치기 · 옛 `splits` 자동 반품 코드 정리 · 거래 청구서 번호 겹침(별도 일).

### 9. 멈춤 조건
§1-1 에서 `received` + 모자람을 전제로 깨지는 곳이 화면·검사 밖(돈 계산)에 있음 · §1-3 internal 이 플래그 하나로 안 됨 · correct-delivery 몸통 뽑기가 동작 변경 없이 안 됨 · `returnSettlement` 와 `sellerCorrectionBlock` 이 어긋나는 새 경우 · 환불 pending 더하기를 같은 안쪽 함수로 못 묶음 → **구현을 멈추고 Fable 에 사실만 넘긴다.**

---

## 10. 덧붙임 — 구현 전 실측 뒤 판정 (2026-12-25)

**`payment_status='refunded'`(구매자가 결제를 되돌린 주문) = `rewrite` 로 간다. 막지 않는다.**
- 근거: 되돌리기는 청구서를 `pending_payment · paid_amount 0` 으로 복귀시킨다(`purchaseOrderPayment.js:245~262`). 판매자가 쥔 돈이 없으니 돈 상태는 결제 전과 같고, 반품도 같은 이유로 `deduct` 로 보낸다(11-17 «결제가 된 경우 말고는 되어야 해»). 여기서 막으면 판매자는 «그대로 둠» 밖에 못 누른다.
- 방법: **`sellerCorrectionBlock` 은 고치지 않는다**(보통 correct-delivery 의 동작은 그대로 — `refunded` 는 계속 `ALREADY_PAID`). 뽑아내는 몸통 `correctDeliveredInTx` 에는 **막힘 판정을 넣지 않고**, 판정은 부르는 쪽이 한다: correct-delivery 라우트 = `sellerCorrectionBlock`, short-claim accept = `shortClaimSettlement`. 몸통의 돈·재고 처리는 `payment_status` 를 읽지 않는다.
- 반영 뒤 `payment_status` 는 `refunded` 그대로 둔다(구매자가 줄어든 금액으로 다시 결제).
- `invoice_reconciled_at`: 계정 있는 판매자에는 생기지 않으므로 `shortClaimSettlement` 에 조건을 더하지 않는다.
- 검증 추가(§7 에 19번): 결제 → 되돌리기 → `close` → `accept` = `rewrite`(총액 = 청구서 = 줄어든 값 · 청구서 `pending_payment` · 드로어 추가 움직임 0), 같은 주문에 보통 correct-delivery 는 여전히 `ALREADY_PAID`.
- 나머지 실측(§1-1·1-2·1-4·1-5)은 설계대로 진행. §1-3 internal 은 `poSplit.js:155~172` 와 **같은 두 줄을 한 함수로 묶어** 둘이 같이 쓴다(복제 금지) — 묶기가 poSplit 동작을 바꾸면 그때 멈춤.
- §1-4 숫자(받기 전 결제 15/61)로 보아 환불 모드는 드물지 않다 — 검증 3번(환불 길 끝까지)은 생략 불가.
