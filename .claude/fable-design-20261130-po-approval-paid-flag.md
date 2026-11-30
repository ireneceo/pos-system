# [Fable 설계] 오너 승인 화면에 «이미 결제함» 정보 — 승인 매장의 직접 구매 신고 길 (2026-11-30)

> Irene 원문: «주문을 넣는 사람이 결제를 했다고 표시해서 넣으면 승인할 때 알아야 해. 정보 나오게 할 수 없어? https://purplehere.com/pos/owner/po-approvals»
> 근거 문서: `docs/PURCHASE_ORDER_SYSTEM.md` §G·§G-5·§G-6·§H-1 / `docs/TRADE_STRUCTURE.md` ⑨(개인금액)
> 이 문서는 설계만. 코드 변경 0. 구현 뒤 Fable 게이트 1회 대상(돈 + 운영 DB 칸 추가).

## 0. 결론

**표시만으로는 요청이 채워지지 않는다 — 길도 같이 연다.**
승인 매장에는 지금 «결제했다고 표시해서 넣는» 길이 없다(초안 «Receive + pay» 는 400 `APPROVAL_REQUIRED` 로 통째 롤백, 상세 «Record payment» 는 승인 대기에서 숨김). 승인 화면에 칸만 만들면 늘 빈칸이다.

그래서 두 가지를 한 묶음으로 한다.

1. **신고(claim)**: 승인 매장에서 초안 «Receive + pay» 를 누르면, 거절 대신 «이미 사 왔고 결제함(수단·누가·언제)» 을 **적어서 승인 요청으로** 넣을 수 있다.
2. **표시**: 오너 승인 화면·발주 상세·승인 확인 창·오너 알림에 그 신고(그리고 드물게 실제 결제 기록)가 보인다.

**돈·재고 기록은 승인 순간에 한다(넣을 때는 «신고» 만).** 오너가 승인하면 그 한 트랜잭션에서 보냄 → 받음 → 결제가 한 번에 닫힌다(기존 직접 구매와 같은 함수). 반려하면 초안으로 돌아가고 되돌릴 돈·재고 기록이 없다.

### 왜 «넣을 때 바로 결제 기록» 이 아닌가 (기각)
- §H-1 확정 규칙 «직접 구매도 지출 통제를 우회하지 않는다» 를 그대로 지킨다. 넣을 때 금고 출금·재고 입고를 적으면 승인은 사후 통보가 된다.
- 넣을 때 적으면 `paid + pending_approval`, `received + pending_approval` 이라는 지금 0건인 상태 조합이 생긴다 — 승인취소(PAID 차단)·구매자 수정(ALREADY_PAID)·판매자 숨김(§G-6)·`RECEIVABLE_STATUSES`(초안 수령 금지) 가드와 전부 부딪힌다.
- 반려 때 «결제 되돌리기 + 재고 되돌리기» 규칙을 새로 지어야 한다(실제로는 돈이 안 돌아왔는데 금고에 `in` 을 만드는 거짓 기록).
- 지금도 승인 매장은 «승인 뒤 이력에서 Receive & pay» 로 **승인 뒤에** 적는다. 이 설계는 그 시점을 바꾸지 않고, 사람이 다시 누르던 것을 승인이 대신 닫아 줄 뿐이다 → 마감 기대금액 규칙 변화 0.

정직한 한계: 현금으로 금고에서 꺼내 사 왔으면 **승인 전까지 금고 실물이 장부보다 적다**(지금과 같음). 출금 줄은 승인 시점의 열린 시프트에 생긴다. `paid_at` 은 신고한 시각으로 적는다.

## 1. 데이터 — 발주 행에 칸 4개 (새 표 없음)

`purchase_orders`:

| 칸 | 타입 | 뜻 |
|---|---|---|
| `direct_claim_method` | VARCHAR(20) NULL | 신고한 결제수단. `PAYMENT_METHODS`(cash·bank_transfer·card·personal) 로 서버 검증. **ENUM 아님**(ENUM 소거 지뢰·parity 게이트 회피) |
| `direct_claim_at` | DATETIME NULL | 신고 시각(= 승인 때 `paid_at` 으로 씀) |
| `direct_claim_by_user_id` | INT NULL | 신고한 사람(= 승인 때 `paid_by_user_id`. 개인금액이면 이 사람 앞으로 빚) |
| `direct_claim_note` | VARCHAR(255) NULL | 결제 창에서 넣은 사유(`reason`)가 있으면 |

- `direct_claim_method IS NOT NULL` = «직접 구매 신고가 붙은 발주». 판정은 이 한 줄.
- 실제 결제 칸(`payment_status`·`payment_method`·`paid_at`·`paid_by_user_id`)은 **승인 전까지 손대지 않는다**(unpaid 유지) — «payment_method 가 있으면 결제된 것» 이라는 기존 읽기와 섞이지 않게 칸을 따로 둔다.
- 마이그: `scripts/migrate-po-direct-claim.js` 멱등(`ADD COLUMN` 존재 확인 후) + `process.exit` + `migrations.registry.json` 에 `deploy`. 모델 `PurchaseOrder.js` 에 칸 4개.

## 2. 서버

### 2-1. 신고 넣기 — `POST /purchase-orders/:id/direct-purchase` (routes/purchase-orders-workflow.js)
- 본문에 `send_for_approval: true` 가 **없으면 지금과 100% 같다**(승인 필요 → 400 `APPROVAL_REQUIRED` 롤백). 기존 health-check 계약 3건 무변경.
- `send_for_approval: true` + 게이트가 승인 필요로 판정:
  1. `payment_method` 를 `PAYMENT_METHODS` 로 **먼저** 검증(상태 바꾸기 전 400 `INVALID_PAYMENT_METHOD`).
  2. `applySubmitGate` 가 이미 `pending_approval` 로 바꿨다 — 롤백하지 않고 `direct_claim_*` 4칸을 같은 트랜잭션에서 적는다. tracking 메모는 `Awaiting Owner approval — marked as already paid (<method>)`.
  3. **받음·결제는 하지 않는다**(재고·`cash_movements`·`payment_status` 무접촉).
  4. 커밋 뒤: 일반 submit 이 승인 대기로 갈 때 보내는 **오너 통지를 같은 함수로** 보내되 본문에 «이미 결제함 — <수단> · <이름>» 한 줄. 판매자 통지·`seller-order-created` 는 내보내지 않는다(§G-5).
  5. 응답 200 `{ success, data: po, approval_pending: true }`.
- `send_for_approval: true` 인데 승인이 필요 없으면(오너 본인·예외 규칙·승인 OFF) 플래그는 무시하고 기존 직접 구매로 끝난다.

### 2-2. 승인 — `POST /purchase-orders/:id/approve` (routes/purchase-orders-approval.js)
- `locked.direct_claim_method` 가 있으면, 기존 승인 update(→ submitted · approved_by/at) **뒤 같은 트랜잭션에서**:
  `markAllReceived(po, { userId: claim_by, trackingSource: 'direct_purchase' })` → `recordPayment(po, { method: claim_method, userId: claim_by, reason: claim_note, paidAt: claim_at })`.
- **복제 금지**: direct-purchase 라우트의 ②③(받음+결제)을 함수 하나로 빼서(예: `services/poDirectPurchase.completeDirectPurchase(po, {method,userId,reason,paidAt}, t)`) 두 라우트가 같이 부른다. `markAllReceived` 가 라우트 파일 안에 있으면 순환 require 가 안 생기는 자리로 옮기는 것까지가 범위(동작 변경 0).
- 받음·결제 중 하나라도 던지면(예: `MULTIPLE_OPEN_SHIFTS`) **승인 전체 롤백** + 그 코드·문구를 그대로 응답. 화면은 그 문구를 알림 창에 보인다.
- 커밋 뒤 통지는 **직접 구매 쪽 묶음**: `fireBuyerReceivedNotification` · `issueTradeInvoiceAfterCommit` · `emitPoEvent('seller-order-created')` · `fireOwnerApprovalResultNotification(approved)`. `fireSellerSubmittedNotification`·`fireBuyerConfirmNotification`(«확인해 주세요») 는 **보내지 않는다** — 이미 받은 주문이다(§H-1 과 같은 이유).
- `expected_updated_at`(PO_CHANGED) 가드는 그대로 앞에서 돈다.
- 신고 칸 4개는 승인 뒤에도 **지우지 않는다**(누가 신고했는지의 기록).

### 2-3. 반려 — `POST /purchase-orders/:id/reject`
- 기존 그대로 draft 로 + **`direct_claim_*` 4칸을 NULL 로**. 돈·재고 기록이 없으니 되돌릴 것 없음.
- 이유: 반려된 초안이 나중에 일반 Submit·Mark as Sent·bulk 세 길 중 하나로 다시 나가도 낡은 신고가 따라가지 않게(세 길에 지우는 코드를 흩지 않고 한 곳에서 끊는다). 다시 신고하려면 «Receive + pay» 를 다시 누른다. 이력은 tracking 에 남는다.

### 2-4. 승인 대기 목록 — `GET /purchase-orders/pending-approval`
- 응답에 이름 2개만 더한다: `direct_claim_by_name`, `paid_by_name` (User 한 번 조회, `id IN`). 나머지 칸은 이미 toJSON 에 실려 있다.
- 구매자 쪽 상세/목록 응답이 `direct_claim_*` 을 싣는지 확인하고(모델 칸이라 toJSON 이면 자동) 상세에는 `direct_claim_by_name` 을 같은 식으로.

### 2-5. 건드리지 않는 것
`recordPayment`·`reversePayment` 본문 / `applySubmitGate` / `RECEIVABLE_STATUSES` / `/pay` 라우트 / 판매자 숨김(§G-6) / 승인취소 / 정기 발주 승인 / 인쇄·KDS 보호 파일 전부.
(`/pay` API 가 `pending_approval` 을 안 막는 것은 화면이 숨기고 있고 실데이터 0건 — 이번 범위 아님. 백로그 한 줄로만 남긴다.)

## 3. 화면 (RA 디자인 기준 · 공용 컴포넌트 · `purchaseOrders` 네임스페이스 4언어)

### 3-1. 넣는 쪽 — `PurchaseOrderStagingPage.tsx`
- 초안 «Receive + pay» → 기존 결제 창 → 서버가 400 `APPROVAL_REQUIRED` 를 주면 오류 대신 `ConfirmModal`:
  - 제목 `staging.claim.title` / 본문 `staging.claim.body` / 확인 단추 `staging.claim.confirm`
  - 확인 → 같은 요청을 `send_for_approval: true` 로 다시. 성공하면 행이 승인 대기로 빠지고 안내 `staging.claim.sent`.
- 승인 대기 발주(목록·이력·상세)에 칩 `claim.chip` — `DataTableStatus` 계열, 장식 이모지 없음.

### 3-2. 승인하는 쪽 — `OwnerPoApprovalsPage.tsx`
- 칸을 늘리지 않는다(이미 8칸). **합계 칸 아래 한 줄**:
  - 신고: 칩 `claim.chip`(«이미 결제함 · 현금») + 작은 글씨 `claim.byLine`(«홍길동 · 11/30 14:20»), 사유가 있으면 그 아래 한 줄(잘림 + title).
  - 실제 결제 기록(`payment_status==='paid'`, 판매자 인상 수정으로 되돌아온 드문 경우): 칩 `ownerApprovals.paidChip`(«결제됨 · 수단») + `paid_by_name`·`paid_at`.
  - `receipt_url` 이 있으면 «영수증» 링크(`ownerApprovals.receipt`) — 새 올리기 길은 만들지 않는다.
  - 날짜는 매장 타임존 유틸(`formatDateTime`)로. 폰 카드(≤768)에서도 같은 줄이 보여야 한다.
- 승인 확인 창: 신고 발주면 문구를 `ownerApprovals.approveConfirmClaim` 으로 — **승인하면 받음·결제가 기록되고 공급업체에는 아무것도 안 나간다**는 것을 말한다. «다음부터 이 공급업체 묻지 않기» 체크는 그대로.
- 승인 직후 행: 신고 발주는 WhatsApp/Email/공유 단추와 «이제 보내세요» 안내를 **보이지 않고** `ownerApprovals.justApprovedClaim` 한 줄.
- 발주 상세(`PurchaseOrderDetailPage.tsx`, 오너·구매자 공통): 승인 대기 + 신고면 상단에 `claim.banner` 한 줄.

### 3-3. 문구 (키 → en / ko / zh / ms)
| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `claim.chip` | Already paid · {{method}} | 이미 결제함 · {{method}} | 已付款 · {{method}} | Sudah dibayar · {{method}} |
| `claim.byLine` | {{name}} · {{date}} | 같음 | 같음 | 같음 |
| `claim.banner` | Staff marked this order as already bought and paid ({{method}}, {{name}}). It is recorded when the Owner approves. | 직원이 이미 사 와서 결제했다고 표시한 발주입니다({{method}} · {{name}}). 오너가 승인하면 기록됩니다. | 员工已标记此订单为已自购并付款（{{method}} · {{name}}）。老板批准后才会记账。 | Staf menanda pesanan ini sudah dibeli dan dibayar ({{method}} · {{name}}). Ia direkodkan apabila Pemilik meluluskan. |
| `staging.claim.title` | Owner approval needed | 오너 승인이 필요합니다 | 需要老板批准 | Kelulusan Pemilik diperlukan |
| `staging.claim.body` | Send this to the Owner marked as already paid ({{method}})? Stock and payment are recorded when the Owner approves. | «이미 결제함({{method}})» 으로 표시해 오너에게 승인 요청할까요? 재고와 결제는 오너가 승인하면 기록됩니다. | 以“已付款（{{method}}）”提交给老板批准？库存和付款将在批准后记录。 | Hantar kepada Pemilik dengan tanda sudah dibayar ({{method}})? Stok dan bayaran direkodkan selepas diluluskan. |
| `staging.claim.confirm` | Send for approval | 승인 요청 | 提交审批 | Hantar untuk kelulusan |
| `staging.claim.sent` | Sent to the Owner — marked as already paid. | 오너에게 보냈습니다 — 이미 결제함으로 표시됨. | 已提交给老板 — 标记为已付款。 | Dihantar kepada Pemilik — ditanda sudah dibayar. |
| `ownerApprovals.paidChip` | Paid · {{method}} | 결제됨 · {{method}} | 已支付 · {{method}} | Dibayar · {{method}} |
| `ownerApprovals.receipt` | Receipt | 영수증 | 收据 | Resit |
| `ownerApprovals.approveConfirmClaim` | Approve {{po}}? Staff already bought and paid for this ({{method}}, {{name}}). Approving records the goods as received and the payment. Nothing is sent to the supplier. | {{po}} 을 승인할까요? 직원이 이미 사 와서 결제했습니다({{method}} · {{name}}). 승인하면 입고와 결제가 기록되고, 공급업체에는 보내지 않습니다. | 批准 {{po}}？员工已自购并付款（{{method}} · {{name}}）。批准后将记录收货和付款，不会发送给供应商。 | Luluskan {{po}}? Staf sudah beli dan bayar ({{method}} · {{name}}). Kelulusan merekodkan penerimaan dan bayaran. Tiada apa dihantar kepada pembekal. |
| `ownerApprovals.justApprovedClaim` | Recorded as received and paid. | 입고·결제로 기록했습니다. | 已记录为已收货并付款。 | Direkodkan sebagai diterima dan dibayar. |

수단 이름은 기존 결제수단 라벨 키를 그대로 쓴다(개인금액 = Personal money / 개인금액 / 个人垫付 / Wang peribadi). 새 도메인 용어 없음 → glossary 추가 없음. 백엔드 오너 통지 한 줄은 `locales/` 4언어.

## 4. 구현 범위 (파일)

백엔드: `models/PurchaseOrder.js` · `scripts/migrate-po-direct-claim.js`(신규) · `scripts/migrations.registry.json` · `routes/purchase-orders-workflow.js`(direct-purchase 분기 + 받음·결제 함수 추출) · `routes/purchase-orders-approval.js`(approve·reject·pending-approval) · 새 서비스 파일 1개(추출 자리) · 오너 승인 대기 통지 함수(한 줄) + `locales/` 4언어 · `scripts/health-check.js`.
프론트: `PurchaseOrderStagingPage.tsx` · `OwnerPoApprovalsPage.tsx` · `PurchaseOrderDetailPage.tsx` · 발주 목록/이력의 승인 대기 행 칩(해당 파일) · `public/locales/{en,ko,zh,ms}/purchaseOrders.json`.
문서: `docs/PURCHASE_ORDER_SYSTEM.md` §H-1 의 «승인 매장은 400» 문단 아래에 이 설계 요지 추가(새 문서 만들지 않음).
설계에 없는 것(메모 입력칸·영수증 올리기·`/pay` 상태 차단)은 넣지 않는다. 설계와 다른 판단이 필요해지면 멈추고 Fable 에게.

## 5. 검증 기준

### 5-1. health-check 계약 (데모 매장 · 멱등 sweep · 승인 켠 매장은 원래 설정 먼저 저장 후 복원)
| # | 실호출 | 기대 |
|---|---|---|
| C1 | 승인 매장, 플래그 없이 direct-purchase | 400 `APPROVAL_REQUIRED` + 발주 무변경 (기존 계약 그대로) |
| C2 | 같은 발주, `send_for_approval:true`, cash | 200 · `pending_approval` · `direct_claim_*` 4칸 · `payment_status='unpaid'` · `cash_movements` 신규 0 · 재고 불변 · 판매자 목록에 없음 |
| C3 | `GET pending-approval` | 그 행에 `direct_claim_method`·`direct_claim_by_name` |
| C4 | approve | `received` · `paid` · `payment_method`=신고 수단 · `paid_by_user_id`=신고자 · `paid_at`=신고 시각 · 재고 증가 · 열린 시프트 있으면 `out` 1행(없으면 `drawerSkipped`) |
| C5 | 다른 발주 C2 뒤 reject | `draft` · `direct_claim_*` NULL · 결제·재고·이동 0 |
| C6 | `send_for_approval:true` + 잘못된 수단 | 400 · 발주 여전히 `draft` |
| C7 | personal 로 신고 → approve | `paid/personal` · `cash_movements` 0 · 신고자가 «개인금액 미정산» 목록에 |
| C8 | 승인 불필요 매장 + 플래그 | 기존 직접 구매와 같은 결과(received·paid) |
| C9 | 신고 없는 일반 승인 | 지금과 같음(`submitted`, 결제·입고 없음) — 회귀 |

### 5-2. 고장주입 (각 1회, 주입 → 실패 확인 → 원복)
① approve 에서 결제 호출 제거 → C4 실패 ② reject 의 신고 지우기 제거 → C5 실패 ③ 신고 넣을 때 결제를 바로 기록하게 → C2 실패 ④ approve 통지를 일반 승인 묶음으로 → (통지 검사가 있으면) 실패, 없으면 «확인 불가» 로 적고 코드 대조.

### 5-3. 화면·게이트
- 실브라우저(데모): 직원 계정으로 초안 «Receive + pay» → 확인 창 → 승인 대기 칩 / 오너 계정 `/pos/owner/po-approvals` 에서 칩·이름·시각·확인 창 문구 / 승인 뒤 공유 단추 없음 / 폰 폭 카드. `console.error` 0.
- `check-migration-registry` · `check-enum-parity` · `i18n:verify` · `check-design-guard` · `check-print-guard`(변경 0) · `check-sensitive-diff` · 프론트 빌드 1회 뒤 `verify-all --full` 1회.
- 끝나면 Fable 게이트 1회(돈·운영 DB 칸). 통과 전 `fable-gate pass` 찍지 않음.
- 확인 불가: 운영 DB 에 `paid` 이면서 `pending_approval` 인 발주가 있는지(운영 미조회). 있어도 3-2 의 «결제됨» 칩으로 보이므로 설계는 안 바뀐다.

## 6. Irene 에게 물을 것

**막는 질문 없음.** «돈·재고는 승인 때 기록» 은 이미 확정된 규칙(§H-1 «직접 구매도 지출 통제를 우회하지 않는다»)을 그대로 따른 것이라 새 선택이 아니다.
보고에 한 줄로 알리면 된다 — **Fable 권고: 승인 때 기록.** Irene 이 «넣을 때 바로 금고에서 빠져야 한다» 고 하면 그때 반려 시 되돌리기 규칙을 포함해 다시 설계한다(그 방향은 0절 기각 사유 참조).

## 7. 운영 반영
칸 추가 마이그(`deploy` 등록) 포함 → 다음 배포 때. 칸이 NULL 인 기존 발주는 전부 지금과 같게 동작한다(신고 없음 = 기존 길).
