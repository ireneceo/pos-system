# [Fable 설계] 발주할 때 «이미 결제함» — 받음+결제 / 선금(아직 안 받음) (2026-12-26)

> Irene 원문: «발주할 때 결제도 하고 물건도 받았다고 표시하는 버튼이 있었어. 그런데 지금 없는데? 직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.»
> 사실: `.claude/fable-facts-20261226-po-prepaid.md` · 앞 설계: `.claude/fable-design-20261130-po-approval-paid-flag.md`(신고) · `.claude/fable-design-20261219-po-approve-and-pay.md`(승인하며 결제) · 문서 `docs/PURCHASE_ORDER_SYSTEM.md` §G·§H-1·§5-3
> 설계만(코드 변경 0). 구현 뒤 **Fable 게이트 1회 대상**(돈 · DB 칸 1개 · 오너 대리 라우트가 결제를 싣게 됨).

## 0. 결론

**발주 대기 카드의 «받고 결제» 단추를 «이미 결제함» 하나로 바꾸고, 창 안에서 「물건도 받았음」 / 「아직 안 받음(선금)」 을 고르게 한다.**

- 「물건도 받았음」 = 지금의 직접 구매 그대로(`/direct-purchase` · 보냄+받음+결제 · 승인 매장이면 «이미 사 왔고 결제함» 신고).
- 「아직 안 받음(선금)」 = **새 길**: 발주를 평소대로 보내면서(`/submit` · 외부 업체는 `/mark-sent-external`) 같은 트랜잭션에서 결제만 기록 → `submitted` + `paid`, 재고는 받을 때. 이 조합은 지금도 `/pay`·승인 결제로 생기는 정상 상태다.
- 승인 매장에서 선금: 돈은 바로 적지 않고 **선금 신고**로 승인 대기에 들어간다(11-30 신고와 같은 4칸 + 종류 칸 1개). 오너가 승인하면 **결제만** 기록되고 발주는 평소처럼 공급업체로 나간다(받음은 안 적음).
- 오너(소유 매장으로 행동): 단추가 보인다. **선금만**(「받았음」 선택지는 없음 — «수령은 매장 몫» 10-05 판정 유지). 오너가 만든 발주는 승인을 건너뛰어 결제를 적을 곳이 없던 구멍(사실 3)이 이것으로 닫힌다.
- 같이 고치는 것 2개(이 길이 안전하려면 필요): ① 창에서 고른 **결제일**이 버려지던 것(사실 6) — 세 라우트 + 새 길이 받게 ② `/pay` 가 초안·승인 대기 발주를 서버에서 막게(사실 7 앞절반 — 선금 신고가 생기면 «신고 + 따로 결제 → 승인이 409 로 막힘» 이 가능해진다).

«그 버튼이 없다» 에 대한 사실 답: 지워진 적은 없다. 매장 관리자·직원에겐 9개 중 7번째 회색 단추로 있고, 오너에겐 10-05 부터 숨김. 이번에 이름을 «이미 결제함» 으로 바꾸고 오너에게도(선금으로) 보이게 한다.

### 기각한 것
- **단추를 하나 더 추가(«선금»)** — 카드에 이미 9개. 같은 뜻(«돈은 이미 냈다»)을 단추 둘로 가르면 또 못 찾는다. 하나 + 창 안 선택.
- **`/direct-purchase` 에 `received:false`** — 선금은 «직접 구매» 가 아니라 **진짜로 나가는 발주**다. 보내기 검사(최소주문·판매 중지·브랜드 재고·배송비 재계산)와 통지가 `/submit` 에 있으므로 그 길에 결제를 얹는다. 보내기 로직 복제 0.
- **보낸 뒤 상세에서 «Record payment» 를 쓰라고 안내** — 승인 매장은 승인 대기 동안 결제 단추가 없고(사실 5), «발주할 때» 적고 싶다는 요청과 다르다.
- **승인 매장에서 선금을 바로 `paid` 로 기록** — 승인 전 지출 기록은 11-30 판정(«돈·재고는 오너 승인 순간에»)과 반대. 신고로 간다.
- **오너에게 «받았음» 도 열기** — 재고를 늘리는 일은 매장 몫(10-05). 이번 요청의 근거(«직원이 이미 결제… 선금»)는 결제 쪽이다. §6 참고.
- **새 표·새 결제 경로** — `recordPayment` 한 곳 그대로.

## 1. 서버

### 1-0. DB — 칸 1개
`purchase_orders.direct_claim_kind VARCHAR(20) NULL DEFAULT NULL` — `'prepaid'` = 선금 신고. **NULL = 지금까지의 뜻(받음+결제)** 이라 기존 행·기존 코드는 그대로다(ENUM 아님 — 목록 교체 사고 없음).
- `models/PurchaseOrder.js` 에 한 줄(다른 방 미커밋 변경 옆에 더하기만).
- `scripts/migrate-po-direct-claim-kind.js` — `migrate-po-direct-claim.js` 와 같은 모양(information_schema 로 없을 때만 ADD · 끝에 exit) + `migrations.registry.json` `deploy` 에 등록.

### 1-1. 공용 손 — `services/poPrepaid.js` (새 작은 파일 · 두 보내기 라우트가 같이 부른다)
```
parsePrepaidInput(body)            // 트랜잭션 전. body.payment 없으면 null.
  → { method, paidAt(Date|null), reason } 또는 throw(statusCode 400)
     · method ∉ PAYMENT_METHODS → INVALID_PAYMENT_METHOD
     · utils/paidAtInput.parsePaidAt(payment.paid_at) 실패 → INVALID_PAID_AT
     · reason = sanitizeString + 255자
assertPrepayable(po, t)            // 게이트 **앞**에서. settlementModeForPo(po)
  → 'internal' → 400 INTERNAL_SETTLEMENT · 'monthly_soa' → 400 PAY_VIA_SOA (문구는 approve 라우트의 것과 같은 문장)
applyPrepaid(po, { needsApproval, payment, actor }, t)   // 게이트 **뒤**, 같은 트랜잭션
  needsApproval=true  → po.update({ direct_claim_method: method, direct_claim_at: paidAt || new Date(),
                          direct_claim_by_user_id: actor.id, direct_claim_note: reason, direct_claim_kind: 'prepaid' })
                        + tracking 한 줄 `Marked as paid in advance (<method>)`(ev.direct_claim=true) → { claimed:true }
  needsApproval=false → recordPayment(po, { method, userId: actor.id, reason, paidAt }, t)
                        + tracking 한 줄 `Paid in advance (<method>)` → { claimed:false, movement, drawerSkipped }
```
돈 규칙(금고 `out` · 시프트 0개 `drawerSkipped` · 2개 이상 거절 · 개인금액 · 낼 금액 `payableFrom`)은 전부 `recordPayment` 그대로 — 여기서 다시 적지 않는다. 던지면 **보내기까지 통째로 롤백**(발주는 초안 그대로).

### 1-2. 보내기 두 라우트에 선택 칸 `payment: { method, paid_at?, reason? }`
**없으면 두 라우트 모두 지금과 100% 같다.**

- `POST /purchase-orders/:id/submit` — `parsePrepaidInput` → 트랜잭션 안: 먼저 발주를 읽어 `assertPrepayable`(※ `submitDraftInTx` 가 잠그고 읽으므로, `submitDraftInTx` 에 선택 인자 `beforeGate: async (locked, t) => …` 를 더해 게이트 직전에 부르게 한다 — 인자 없으면 동작 변경 0) → `submitDraftInTx` → `applyPrepaid(r.po, { needsApproval: r.needsApproval, … })`.
- `POST /purchase-orders/:id/mark-sent-external` — 같은 순서(기존 검사 뒤 · `applySubmitGate` 앞에 `assertPrepayable`, 뒤에 `applyPrepaid`). 이 라우트의 수동 트랜잭션 모양은 건드리지 않는다. `parsePrepaidInput`/`applyPrepaid` 가 던진 `statusCode` 오류는 rollback 뒤 `{ success:false, code, message }` 로.
- 두 라우트 catch 에 `err.statusCode` 분기 추가(코드·문구 그대로 전달 — `MULTIPLE_OPEN_SHIFTS`·`ALREADY_PAID`·`INVALID_PAID_AT` …).
- 커밋 뒤 통지·소켓은 **지금 분기 그대로**(승인 대기면 오너에게만 · 아니면 판매자·작성자). 결제 통지는 새로 만들지 않는다.
- 응답: 기존 + 선금 기록 `payment_recorded:true`(+`cash_movement_id`·`drawerSkipped`) 또는 선금 신고 `approval_pending:true, prepaid_claim:true`.
- 오너 대리: 두 라우트는 이미 `OWNER_ACTING_ROUTES` 에 있다 — **목록은 고치지 않는다.** 오너는 `applySubmitGate` 의 `byOwner` 로 승인을 건너뛰므로 바로 `recordPayment`(`paid_by_user_id` = 오너). `/direct-purchase`·`/pay`·`/receive-and-pay`·`/refund-payment` 는 여전히 오너 403.
- 일괄 보내기(`bulk auto_submit`·«Submit All»)·정기 발주에는 `payment` 를 넣지 않는다.

### 1-3. 승인 — `POST /purchase-orders/:id/approve` (`routes/purchase-orders-approval.js`)
지금 `isClaim = !!direct_claim_method` 한 갈래를 둘로:
- `isReceivedClaim` = method 있고 `direct_claim_kind !== 'prepaid'` → **지금 코드 그대로**(`completeDirectPurchase` · 판매자 «받았다» 통지 · `direct_claim_recorded:true`).
- `isPrepaidClaim` = `direct_claim_kind === 'prepaid'`:
  - 상태 변경 앞에서 `settlementModeForPo(locked)` 가 `per_order` 가 아니면 400 `INTERNAL_SETTLEMENT`/`PAY_VIA_SOA`(신고 뒤 거래 조건이 바뀐 경우 — 오너는 반려로 푼다).
  - 승인 update 는 일반 승인 그대로, tracking 메모 `Approved by Owner (paid in advance · <method>)`.
  - `recordPayment(locked, { method: direct_claim_method, userId: direct_claim_by_user_id || req.user.id, reason: direct_claim_note, paidAt: direct_claim_at }, t)` — 받음은 부르지 않는다. 던지면 승인 전체 롤백 + 코드·문구 그대로.
  - 커밋 뒤는 **일반 승인 묶음**(`seller-order-created` · `fireSellerSubmitted` · `fireBuyerConfirm`/정기 발주 `notePlaced` · `fireOwnerApprovalResult`) — 주문이 실제로 나간다. 응답에 `payment_recorded:true, prepaid_claim:true`(+금고 칸).
- 본문 `payment` 가 온 경우의 `PAYMENT_NOT_ALLOWED` 는 **두 신고 모두**에 그대로(지금 조건 `direct_claim_method` 유지).

### 1-4. 신고를 지우는 곳 — `direct_claim_kind: null` 을 같이
- `reject`(지금 4칸을 비우는 자리) · 그 밖에 `direct_claim_method: null` 을 쓰는 모든 자리(구현 때 `grep direct_claim_method` 로 전수 — 승인 철회·취소 등). 4칸이 비는 곳에서 kind 만 남는 일이 없어야 한다.

### 1-5. 결제일 전달 (사실 6) — 한 줄씩
- `/pay` · `/receive-and-pay` : `recordPayment(…, paidAt: req.body.paid_at)`.
- `/direct-purchase` : `completeDirectPurchase(…, paidAt)` 로 넘기고, 승인 매장 신고(`send_for_approval`)면 `direct_claim_at` = 고른 날(없으면 지금). 트랜잭션 전에 `parsePaidAt` 로 먼저 검사(400 `INVALID_PAID_AT` · 발주 무변경).
- 규칙: `direct_claim_at` = «결제한 날(안 고르면 신고한 때)». 승인 때 그 값이 `paid_at` 이 되는 것은 지금과 같다.
- 화면(`ReceivePayModal`)은 이미 `paid_at` 을 보낸다 — 오늘이면 안 보내므로 기존 호출은 지금과 같다.

### 1-6. `/pay` 서버 차단 (사실 7 앞절반)
`po.status` 가 `draft` 또는 `pending_approval` 이면 400 `BAD_STATUS`(`Cannot record a payment before the order is sent`). 화면은 이미 숨기고 있다. 월결제(청구서 전) 구멍은 이번에도 `/pay`·`/direct-purchase` 본문을 고치지 않는다(§7 백로그).

### 1-7. 읽기·통지
- 목록·상세·승인 대기 응답에 `direct_claim_kind` 가 실려 나가는지 확인(모델 칸이라 대부분 자동 — `attributes` 를 적어 둔 조회만 더한다).
- `services/poNotifications.js` 오너 승인 요청 메일: `args.directClaim = { method, name, kind }`. `utils/notificationTemplates.poApprovalPendingEmail` 이 `kind==='prepaid'` 면 새 키 `alreadyPaidValuePrepaid`(§2-5) 사용.

### 1-8. 건드리지 않는 것
`recordPayment`·`reversePayment`·`completeDirectPurchase`·`applySubmitGate`·`canRevokeApproval` 본문 · `OWNER_ACTING_ROUTES` · `requireBuyerRole` · 판매자 쪽 화면 · 일부 배송 나누기(D62 — 결제된 주문은 안 나눔, 그대로) · 덜 받음 신고(다른 방 미커밋) · 인쇄·KDS 보호 파일.

## 2. 화면 (RA 기준 · 공용 `Modal`·`Button` · `purchaseOrders` 4언어 · 장식 이모지 없음)

### 2-1. 발주 대기 카드 — `PurchaseOrderStagingPage.tsx` (2곳: 외부 업체 카드 · 가입 업체 카드)
- `{!isOwner && …}` 를 걷고 **모두에게** 단추 하나: 글자 `staging.alreadyPaid`(«이미 결제함»). 자리는 지금 자리(주 단추 바로 뒤) · `variant="secondary"` 그대로. 옛 키 `staging.directPurchase` 는 지우지 말고 안 쓰게만(다른 화면이 쓰는지 grep 후 판단).
- 누르면 `ReceivePayModal` `mode='direct_purchase'` 에 새 prop 을 넘긴다:
  - `prepaidEndpoint` — `submitOne` 과 **같은 식**으로 고른 주소(외부 업체 `/mark-sent-external` · 그 밖 `/submit`)에 `withOwnerPoScope` 를 입힌 것. 식을 두 번 적지 말고 작은 함수로 뽑아 `submitOne`·`submitAll`·여기서 같이 쓴다.
  - `allowReceived` = `!isOwner` · `needsOwnerApproval` = `!!po.approval_preview?.required`.
- `onDone` 결과에 따라 알림: 선금 신고(`prepaid_claim` + `approval_pending`) → `staging.prepaid.sentForApproval` / 선금 기록 → `staging.prepaid.done`(외부 업체면 뒤에 `staging.prepaid.nowSend` — 발주서는 이력에서 보내라는 한 줄) / `drawerSkipped` 는 기존 알림. 그 뒤 `fetchDrafts({silent:true})`.
- 「받았음」 길의 `onApprovalRequired` → `claimAsk` 확인 창은 지금 그대로(고른 결제일도 `paid_at` 으로 같이 보낸다).

### 2-2. 창 — `ReceivePayModal.tsx` (`direct_purchase` 모드에만 추가 · 다른 모드 동작 변경 0)
- 제목 `pay.title.alreadyPaid`(«이미 결제한 발주»).
- 맨 위 선택(라디오 2개 · `allowReceived` 일 때만 · 터치 44px):
  - `pay.goods.received` «물건도 받았음 (직접 사 옴)» — 기본 선택(지금 동작)
  - `pay.goods.notYet` «아직 안 받음 (선금)»
  - `allowReceived=false`(오너)면 라디오 대신 한 줄 `pay.goods.ownerNote` 로 선금 고정.
- 결제 수단 기본값: 받았음 = 현금(09-18 지시 그대로) · 선금 = 은행이체(09-14 기본). 사용자가 수단을 직접 바꾼 뒤에는 선택을 바꿔도 덮어쓰지 않는다.
- «무엇이 일어나나요» 상자:
  - 받았음: 지금 줄 그대로(`directSubmit`·`stock`·`payment`·금고/개인금액).
  - 선금: `pay.effects.prepaidSend` · `pay.effects.payment`(기존) · `pay.effects.prepaidStock` · 금고/개인금액 줄(기존). `needsOwnerApproval` 이면 맨 위에 `pay.effects.prepaidApproval` 한 줄(이때 `payment`·금고 줄은 «승인되면» 이라는 뜻이므로 그 한 줄이 먼저 온다).
- 보내기: 받았음 → 지금 `/direct-purchase`. 선금 → `POST prepaidEndpoint` 본문 `{ payment: { method, paid_at?(오늘이 아니면), reason? } }`.
- 실패: 서버 문구 그대로(기존 코드별 문구 분기 재사용). 최소주문·판매 중지·브랜드 재고 오류도 문구를 그대로 보인다(창은 열린 채 · 발주는 초안 그대로).
- `onDone` 인자에 `prepaid`, `approvalPending` 을 더한다(기존 호출부는 무시해도 됨).

### 2-3. 오너 승인 화면 — `OwnerPoApprovalsPage.tsx`
`direct_claim_kind==='prepaid'` 인 줄:
- 칩: `claim.chip`(기존 «이미 결제함 · 수단») + **`ownerApprovals.notReceivedYet`**(«물건 받음» 칩 자리에).
- 승인 창 문구 `ownerApprovals.approveConfirmPrepaid`. «지금 결제도 기록» 칸은 안 나온다(지금 조건 `!direct_claim_method` 그대로).
- 승인 뒤: 공유 단추·«이제 보내세요» 안내는 **일반 승인처럼 보인다**(지금 `!(isApproved && direct_claim_method)` 로 숨기는 조건을 «받음 신고일 때만» 으로) · 안내 문구는 기존 `ownerApprovals.pay.done` · `drawerSkipped` 기존 알림. «승인·결제 되돌리기»(`pay.undo`)는 안 보인다 — 결제한 사람이 직원이라 그 라우트가 거절한다(§5).
- 폰 카드(≤768)도 같은 칩·문구.

### 2-4. 이력·상세
- `PurchaseOrdersPage.tsx` 승인 대기 줄 칩: 그대로(`claim.chip`).
- `PurchaseOrderDetailPage.tsx` 배너: `direct_claim_kind==='prepaid'` 면 `claim.bannerPrepaid`.

### 2-5. 문구 (en / ko / zh / ms)

`purchaseOrders.json`
| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `staging.alreadyPaid` | Already paid | 이미 결제함 | 已付款 | Sudah dibayar |
| `pay.title.alreadyPaid` | Order already paid | 이미 결제한 발주 | 已付款的订单 | Pesanan sudah dibayar |
| `pay.goods.label` | Goods | 물건 | 货物 | Barang |
| `pay.goods.received` | Already received (bought it directly) | 물건도 받았음 (직접 사 옴) | 已收货（直接购买） | Sudah diterima (dibeli terus) |
| `pay.goods.notYet` | Not received yet (paid in advance) | 아직 안 받음 (선금) | 尚未收货（预付款） | Belum diterima (bayar dahulu) |
| `pay.goods.ownerNote` | Recorded as paid in advance. The store marks the goods as received when they arrive. | 선금으로 기록합니다. 물건이 오면 매장에서 받음 처리합니다. | 记录为预付款。货到后由门店确认收货。 | Direkod sebagai bayaran pendahuluan. Kedai menanda terima apabila barang tiba. |
| `pay.effects.prepaidSend` | The order is sent to the supplier as usual. | 발주는 평소처럼 공급업체로 나갑니다. | 订单照常发送给供应商。 | Pesanan dihantar kepada pembekal seperti biasa. |
| `pay.effects.prepaidStock` | Stock does not change now — it goes up when you receive the goods. | 재고는 지금 그대로 — 물건을 받을 때 늘어납니다. | 库存现在不变 — 收货时才增加。 | Stok tidak berubah sekarang — bertambah apabila barang diterima. |
| `pay.effects.prepaidApproval` | This order needs Owner approval. The payment is recorded when the Owner approves. | 오너 승인이 필요한 발주입니다. 결제는 오너가 승인하면 기록됩니다. | 此订单需要业主批准。业主批准后才记录付款。 | Pesanan ini perlu kelulusan Pemilik. Bayaran direkod apabila Pemilik meluluskan. |
| `staging.prepaid.done` | Sent and recorded as paid in advance. | 발주를 보내고 선금으로 기록했습니다. | 已发送并记录为预付款。 | Dihantar dan direkod sebagai bayaran pendahuluan. |
| `staging.prepaid.nowSend` | Send the order to the supplier from Order history. | 발주서는 발주 이력에서 공급업체에 보내세요. | 请在订单记录中把订单发给供应商。 | Hantar pesanan kepada pembekal dari Sejarah pesanan. |
| `staging.prepaid.sentForApproval` | Sent to the Owner — marked as paid in advance. | 오너에게 보냈습니다 — 선금으로 표시됨. | 已发送给业主 — 标记为预付款。 | Dihantar kepada Pemilik — ditanda bayar dahulu. |
| `ownerApprovals.notReceivedYet` | Not received yet | 아직 안 받음 | 尚未收货 | Belum diterima |
| `ownerApprovals.approveConfirmPrepaid` | Approve {{po}}? Staff already paid for this in advance ({{method}}, {{name}}). Approving records the payment and sends the order to the supplier. The goods are received later. | {{po}} 을 승인할까요? 직원이 선금으로 이미 결제했습니다({{method}} · {{name}}). 승인하면 결제가 기록되고 발주가 공급업체로 나갑니다. 물건은 나중에 받습니다. | 批准 {{po}}？员工已预付款（{{method}} · {{name}}）。批准后记录付款并把订单发给供应商，货物稍后收货。 | Luluskan {{po}}? Staf sudah bayar dahulu ({{method}}, {{name}}). Kelulusan merekod bayaran dan menghantar pesanan kepada pembekal. Barang diterima kemudian. |
| `claim.bannerPrepaid` | Staff marked this order as paid in advance ({{method}}, {{name}}). The payment is recorded when the Owner approves. | 직원이 선금으로 이미 결제했다고 표시한 발주입니다({{method}} · {{name}}). 오너가 승인하면 결제가 기록됩니다. | 员工将此订单标记为已预付款（{{method}} · {{name}}）。业主批准后记录付款。 | Staf menanda pesanan ini sebagai bayar dahulu ({{method}}, {{name}}). Bayaran direkod apabila Pemilik meluluskan. |

백엔드 `locales/*/email.json` — `alreadyPaidValue` 옆(같은 묶음)
| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `alreadyPaidValuePrepaid` | Paid in advance by staff — {{method}} · {{name}}. Goods not received yet. Approving records the payment and sends the order. | 직원이 선금으로 결제함 — {{method}} · {{name}}. 물건은 아직 안 받음. 승인하면 결제가 기록되고 발주가 나갑니다. | 员工已预付款 — {{method}} · {{name}}。尚未收货。批准后记录付款并发出订单。 | Dibayar dahulu oleh staf — {{method}} · {{name}}. Barang belum diterima. Kelulusan merekod bayaran dan menghantar pesanan. |

용어: «선금 / Paid in advance / 预付款 / Bayar dahulu» 를 `public/locales/glossary.json` 에 먼저 추가. zh·ms 의 «Owner» 표기는 그 파일의 기존 `ownerApprovals.*` 표기에 맞춘다(위 표와 다르면 기존 표기가 이긴다).

## 3. 바뀌는 파일
백엔드: `models/PurchaseOrder.js` · `scripts/migrate-po-direct-claim-kind.js`(새) · `scripts/migrations.registry.json` · `services/poPrepaid.js`(새) · `services/purchaseOrderService.js`(`submitDraftInTx` 선택 인자 `beforeGate`) · `routes/purchase-orders-workflow.js`(submit · mark-sent-external · pay · receive-and-pay · direct-purchase) · `routes/purchase-orders-approval.js`(approve · reject 등 신고 비우는 자리) · `services/poNotifications.js` · `utils/notificationTemplates.js` · `locales/{en,ko,zh,ms}/email.json` · `scripts/health-check.js`
프론트: `components/PurchaseOrders/ReceivePayModal.tsx` · `pages/PurchaseOrders/PurchaseOrderStagingPage.tsx` · `pages/Owner/OwnerPoApprovalsPage.tsx` · `pages/PurchaseOrders/PurchaseOrderDetailPage.tsx` · `public/locales/{en,ko,zh,ms}/purchaseOrders.json` · `glossary.json`
문서: `docs/PURCHASE_ORDER_SYSTEM.md` §H-1 아래 한 절(«이미 결제함 — 받음 / 선금») · `docs/DECISIONS.md` 새 번호 한 줄(«발주할 때 선금 = 보내기에 결제를 얹음 · 승인 매장은 선금 신고 · 오너는 선금만 — 10-05 ‹수령은 매장 몫› 유지»).
⚠ `purchase-orders-workflow.js`·`PurchaseOrder.js`·`PurchaseOrderDetailPage.tsx`·`health-check.js`·`email.json` 은 다른 방 미커밋 변경이 있다 — 구현 직전 `git diff` 로 다시 보고 **더하기만**. 같은 폴더를 다른 방이 지금 고치는 중이면 기다린다.
설계에 없는 것(이력 목록에 «결제만» 단추 · 장바구니 화면 결제 칸 · 영수증 올리기 · 월결제 구멍)은 넣지 않는다. 다른 판단이 필요해지면 멈추고 Fable 에게.

## 4. 검증

### 4-1. health-check 계약 (데모 매장 38·39 · 11-30/12-19 계약과 같은 준비물 · 승인 설정은 원본 저장 뒤 복원 · 멱등 sweep · 준비물을 못 만들면 0건 통과가 아니라 **실패**)
| # | 실호출 | 기대 |
|---|---|---|
| A1 | 승인 없는 매장, 가입 업체 초안 `/submit` (payment 없음) | 지금과 같음: `submitted`·`unpaid`·금고 이동 0 (회귀) |
| A2 | 같은 조건 `/submit` + `payment{bank_transfer, paid_at 어제, reason}` | 200 `payment_recorded` · `submitted` · `paid` · `payment_method` · `paid_by_user_id`=보낸 사람 · `paid_at`=어제 · `received_at` NULL · **재고 불변** · 금고 이동 0 · `direct_claim_*` 전부 NULL |
| A3 | 외부 업체 초안 `/mark-sent-external` + `payment{cash}`, 열린 시프트 1개 | `submitted`·`paid/cash` · `cash_movements` `out` 1행(금액 = 낼 금액 · `purchase_order_id`) · 시프트 0개면 `drawerSkipped:true`+이동 0 |
| A4 | `/submit` + `payment{method:'x'}` / `payment{paid_at: 미래}` | 400 `INVALID_PAYMENT_METHOD` / `INVALID_PAID_AT` · 발주 **여전히 `draft`**·`unpaid` |
| A5 | 최소주문 미달 초안 `/submit` + payment | 기존 최소주문 400 · `draft`·`unpaid`·금고 0 (보내기 실패 = 결제도 없음) |
| A6 | 월결제 쌍 초안 `/submit` + payment / 직영 쌍 | 400 `PAY_VIA_SOA` / `INTERNAL_SETTLEMENT` · `draft` 그대로 · payment 없이 보내면 200 |
| A7 | 승인 매장, 직원 `/submit` + `payment{bank_transfer, paid_at 어제}` | 200 `approval_pending`+`prepaid_claim` · `pending_approval` · `unpaid` · `direct_claim_kind='prepaid'` · `direct_claim_method` · `direct_claim_at`=어제 · 금고 0 · 재고 불변 · 판매자 통지 0 |
| A8 | A7 을 오너가 approve (payment 없음) | 200 `payment_recorded`+`prepaid_claim` · `submitted` · `paid` · `paid_by_user_id`=**직원** · `paid_at`=어제 · `received_at` NULL · **재고 불변** · `approved_by_user_id`=오너 |
| A9 | A7 식 발주 approve + 본문 `payment` | 400 `PAYMENT_NOT_ALLOWED` · 무변경 |
| A10 | A7 식 발주 reject | `draft` · `direct_claim_*` 4칸 **+ `direct_claim_kind`** NULL · 다시 payment 없이 `/submit` → 일반 승인 대기(신고 없음) |
| A11 | 기존 받음 신고(`/direct-purchase send_for_approval`) → approve | 11-30 계약 그대로: 받음+결제 · 재고 증가 · `direct_claim_kind` NULL (회귀) |
| A12 | 오너 토큰(소유 매장 전환) 승인 매장 초안 `/submit` + `payment` | 200 `payment_recorded` · `submitted`(승인 생략) · `paid` · `paid_by_user_id`=오너 · 신고 칸 NULL |
| A13 | 오너 토큰 `/direct-purchase` · `/pay` | 403 그대로 (경계 회귀) |
| A14 | 남의 매장 발주 `/submit` + payment | 404 · 무변경 |
| A15 | `/pay` on `draft` / `pending_approval` | 400 `BAD_STATUS` · 무변경 · `submitted` 발주 `/pay` 는 200(회귀) |
| A16 | `/pay` + `paid_at` 어제 · `/receive-and-pay` + `paid_at` 어제 · `/direct-purchase`(승인 없음) + `paid_at` 어제 | 각 `paid_at`=어제 · `paid_at` 없이 부르면 지금 시각(회귀) · 미래면 400 `INVALID_PAID_AT`+무변경(받음도 롤백) |
| A17 | A2 뒤 가입 판매자가 확인(청구서 발행) | 청구서 `paid` · 수단 일치 — 두 번 청구 없음 |
| A18 | A2 발주 `/cancel` | `cancelled` · `refunded` (현금이었으면 `in` 1행) — 잘못 눌렀을 때의 길이 산다 |

### 4-2. 고장주입 (각 1회 · 주입 → 그 계약 실패 확인 → 원복 · 백엔드만이라 빌드 불필요)
① `applyPrepaid` 의 `recordPayment` 제거 → A2·A3 실패 ② 승인 필요인데 신고 대신 바로 `recordPayment` → A7 실패 ③ approve 가 선금 신고를 받음 신고처럼 처리(`completeDirectPurchase`) → A8 실패(재고 증가) ④ `assertPrepayable` 이 항상 통과 → A6 실패 ⑤ 결제 실패를 삼켜 보내기만 커밋 → A4(미래 날짜) 실패 ⑥ reject 에서 kind 비우기 제거 → A10 실패 ⑦ `/pay` 상태 차단 제거 → A15 실패 ⑧ `paid_at` 전달 제거 → A16 실패.

### 4-3. 화면·게이트
- 실브라우저(데모): `[as=restaurant store=38]` 발주 대기 — 단추 «이미 결제함» · 창 라디오 2개 · 선택을 바꾸면 설명 줄·기본 수단이 바뀜 · 선금 저장 뒤 카드가 사라지고 이력에 `Sent`+`Paid` / `[as=owner store=2]` — 단추 보임 · 라디오 없이 선금 고정 / 승인 매장 직원 — 선금 → 오너 승인 화면에 «이미 결제함 · 수단» + «아직 안 받음» 칩 · 승인 문구 · 승인 뒤 공유 단추 보임 / 폰 폭(390) 창·카드 · `console.error` 0.
- `i18n:verify` · `check-design-guard` · `check-print-guard`(변경 0) · `check-migration-registry` · `check-sensitive-diff` · `npm run typecheck` · 프론트 변경 확정 뒤 빌드 1회(자리표) → `verify-all --full` 1회.
- 끝나면 Fable 게이트 1회(diff 범위 · 위 숫자 · 고장주입 결과 · 마이그 멱등 2회 실행). 통과 전 `fable-gate pass` 찍지 않는다.
- 확인 불가로 남길 것: 판매자 화면이 «확인 전인데 결제됨» 주문을 어떻게 보이는지는 안 바꾼다 — 실브라우저로 한 번 보고 이상하면 고치지 말고 보고에 적는다.

## 5. 정직한 한계
- 가입 판매자 주문은 **구매자가 적은 결제**가 나중에 청구서를 `paid` 로 만든다(판매자 입금 확인 없이) — 지금 `/pay`·승인 결제와 같은 규칙.
- 선금을 잘못 적었을 때: 매장은 상세 «결제 되돌리기»(기존) 또는 발주 취소(결제 같이 되돌림). 오너는 발주 취소(판매자 확인 전·외부 업체는 받기 전까지). 판매자가 확인한 뒤에는 기존 «결제 후 취소·환불» 흐름. 오너 승인 화면의 «승인·결제 되돌리기» 는 선금 신고 발주에 안 나온다(결제자가 직원).
- 현금 선금은 **적는 순간 그 매장의 열린 시프트**에서 나간 것으로 적힌다(결제일을 어제로 골라도). 승인 매장이면 «오너가 승인하는 순간» 의 시프트다. 11-30·12-19 와 같은 규칙.
- 선금 신고 뒤 승인 대기 동안은 `unpaid` 로 보인다(칩 «이미 결제함» 으로만 표시) — 승인 전 지출을 장부에 적지 않는다는 11-30 판정 그대로.
- 일부만 미리 낸 돈(계약금 30% 등)은 다루지 않는다 — 결제는 발주 전액 한 번이다(부분 결제 원장 없음). 필요해지면 따로 설계.

## 6. Irene 에게 물을 것
**막는 질문 없음 — 그대로 구현한다.** 보고에 한 줄로 알릴 것만:
- 오너 계정에는 «물건도 받았음» 선택지가 없다(선금만). 받음은 매장에서 처리(10-05 판정 유지). Fable 권고 = 이대로. Irene 가 «오너도 받음까지» 라고 하면 그때 `OWNER_ACTING_ROUTES` 에 `/direct-purchase` 를 여는 별도 판정(권한 경계 변경)으로 다룬다.
- «선금» 은 **전액을 미리 낸 것**으로 기록한다(일부 계약금 아님 — §5).

## 7. 백로그 (이번 범위 아님)
- `/pay`·`/direct-purchase` 가 청구서 생기기 전 월결제·직영 거래를 못 막는 것(12-19 §7 과 같은 줄) — `settlementModeForPo` 를 `recordPayment` 로 올릴지 따로 판정.
- 이력 목록 줄에 안 받은 발주용 «결제만» 단추(지금은 상세에서).
- 발주 상세에서 다매장 오너의 «결제 되돌리기».
- 부분 선금(계약금).

## 8. 운영 반영
칸 1개 추가(멱등 마이그 · `deploy` 등록). `payment` 를 안 보내는 기존 보내기·승인은 전부 지금과 같다. 다음 배포 때.
