# [Fable 설계] 오너 승인 화면 — 승인하면서 바로 결제 기록 (2026-12-19)

> Irene 원문: «https://purplehere.com/pos/owner/po-approvals 승인하고 발주하면서 결제할 때가 있어. 외부공급업체의 경우도, 내부도 바로 결제를 해야 하는 경우들이 있잖아. 처리할 수 있게 기능 추가해줘.»
> 사실: `.claude/fable-facts-20261219-po-approve-and-pay.md` · 앞 설계: `.claude/fable-design-20261130-po-approval-paid-flag.md` · 문서 `docs/PURCHASE_ORDER_SYSTEM.md` §G·§5-3(결제 P4-3)
> 이 문서는 설계만(코드 변경 0). 구현 뒤 Fable 게이트 1회 대상(돈 + 오너 권한 라우트).

## 0. 결론

**승인 확인 창에 «지금 결제도 기록» 을 넣고, 승인 라우트가 같은 트랜잭션에서 기존 결제 함수(`recordPayment`)를 한 번 부른다.** 새 표·새 칸·새 결제 경로 없음(DB 변경 0).

- 결과 상태 = `submitted` + `paid`(아직 안 받음). 이 조합은 지금도 `/pay` 로 생기는 정상 상태다(«이미 받은 또는 아직 안 받은 발주의 결제»). 받음은 평소대로 나중에.
- 외부 업체·가입 업체·브랜드/푸드코트 판매자 전부 같은 길. 단 **월결제(정산서) 거래와 직영(결제 없음) 거래는 서버가 막고 화면은 칸 대신 이유 한 줄**을 보인다.
- 직원이 «이미 결제함» 으로 신고한 발주(11-30)는 그대로 — 그 발주에는 결제 칸이 안 나온다(승인이 이미 받음+결제를 닫는다).
- 잘못 눌렀을 때: 방금 승인한 줄에 **«승인·결제 되돌리기»** 하나. 다매장 오너는 구매자 쪽 «결제 되돌리기» 가 403 이라 길이 없기 때문이다.

### 기각한 것
- **승인 뒤 화면에서 `/pay` 를 따로 부르기** — 두 번 호출이라 «승인됐는데 결제 실패» 가 남고, 다매장 오너는 `requireBuyerRole` 에서 403. `requireBuyerRole` 을 오너에게 여는 것은 권한 경계를 넓히는 일이라 하지 않는다.
- **`recordPayment` 본문에 «청구서 없어도 월결제 차단» 을 넣기** — 받으면서 지불·직접 구매·신고 승인까지 한꺼번에 바뀐다. 이번에는 새 길(승인 결제)에서만 막고, 기존 `/pay` 의 같은 구멍은 백로그 한 줄(§7).
- **결제 창(`ReceivePayModal`)을 승인 뒤에 한 번 더 띄우기** — 창 두 번 + 그 창은 자기 주소로 직접 보낸다. 승인 창 안에 칸으로 넣는다(수단 목록만 그 파일에서 내보내 같이 쓴다).

## 1. 서버

### 1-1. 승인 — `POST /purchase-orders/:id/approve` (`routes/purchase-orders-approval.js`)
본문에 선택 칸 `payment: { method, paid_at?, reason? }`. **없으면 지금과 100% 같다.**

있을 때(순서 고정):
1. 트랜잭션 **전**: `method` 가 `PAYMENT_METHODS` 에 없으면 400 `INVALID_PAYMENT_METHOD`(발주 무변경). `reason` 은 `sanitizeString` + 255자.
2. 트랜잭션 안, 기존 검사(소유·`pending_approval`·`PO_CHANGED`) 뒤 · 상태 변경 **앞**:
   - `locked.direct_claim_method` 있음 → 400 `PAYMENT_NOT_ALLOWED`(신고 발주는 승인이 결제를 닫는다 — 두 번 결제 방지).
   - `settlementModeForPo(locked)`(§1-2) 가 `internal` → 400 `INTERNAL_SETTLEMENT` · `monthly_soa` → 400 `PAY_VIA_SOA`(문구는 `recordPayment` 의 것과 같은 문장).
3. 기존 승인 update(→ `submitted` · approved_by/at · 정기 발주 기준선) 그대로. tracking 메모만 `Approved by Owner (paid · <method>)`.
4. 같은 트랜잭션에서 `recordPayment(locked, { method, userId: req.user.id, reason, paidAt: paid_at }, t)`.
   - 던지면(`MULTIPLE_OPEN_SHIFTS` · `ALREADY_PAID` · `INVALID_PAID_AT` …) **승인 전체 롤백** + 코드·문구 그대로(기존 `err.statusCode` 분기가 이미 처리).
   - 돈 규칙(현금+열린 시프트 1개 → 금고 `out` · 0개 `drawerSkipped` · 개인금액 = 금고 무접촉 · 낼 금액 `payableFrom`)은 전부 `recordPayment` 그대로. 여기서 다시 적지 않는다.
5. 커밋 뒤 통지는 **일반 승인 묶음 그대로**(`fireSellerSubmitted` · `fireBuyerConfirm` · `fireOwnerApprovalResult` / 정기 발주 `notePlaced`) — 주문은 실제로 판매자에게 나간다. 결제 통지는 새로 만들지 않는다.
6. 응답: 기존 + `payment_recorded: true` · `cash_movement_id`(있으면) · `drawerSkipped`(있으면).

### 1-2. 청구서가 생기기 전의 정산 방식 판정 — `settlementModeForPo(po)` (`services/purchaseOrderService.js` 에 추가·export)
승인 때는 거래 청구서가 아직 없어 `recordPayment` 의 월결제 검사가 돌지 않는다(사실 문서). 그래서 **청구서가 나중에 받게 될 값과 같은 답**을 발주로 미리 낸다. 새 규칙을 짓지 않고 있는 함수만 조합한다.

- `internal` : `isInternalSettlement(await resolvePaymentTerms(po))`
- `monthly_soa` : `resolvePayer(po)` 로 payer 를 얻어 `utils/payViaSoa.monthlySoaTermsFor({ invoice_category:'trade', issuer_type: <createTradeInvoice 가 쓰는 것과 같은 값>, issuer_id: po.seller_entity_id, payer_type, payer_id })` 가 값이 있으면
- 그 밖 `per_order`

`issuer_type` 은 `createTradeInvoice` 가 청구서에 실제로 넣는 식을 **그대로 재사용**(값을 새로 적지 말고 그 자리에서 작은 함수로 뽑아 둘이 같이 부른다 — 동작 변경 0). 순환 require 가 생기면 `utils/` 의 새 작은 파일로 옮긴다.

### 1-3. 승인 대기 목록 — `GET /purchase-orders/pending-approval`
행마다 2칸 추가: `settlement_mode`(위 함수 · 판매자↔구매자 쌍마다 한 번만 계산) · `payable_amount`(`payableFrom(p, o.is_external).amount` — 라우트가 이미 가진 `sellerMap` 사용, 화면에서 다시 계산 금지).

### 1-4. 되돌리기 — `POST /purchase-orders/:id/revoke-approval` 에 선택 칸 `reverse_payment: true`
- 없으면 지금과 같다(결제된 발주는 `PAID` 로 막힘).
- 있고 `payment_status==='paid'` 이면, 같은 트랜잭션에서 `canRevokeApproval` **앞에**:
  - `locked.paid_by_user_id !== req.user.id`(System Admin 제외) → 400 `PAID`(남이 적은 결제는 여기서 못 되돌린다).
  - `reversePayment(locked, { userId: req.user.id, reason })`(현금이면 지금 열린 시프트에 `in` · 직영은 함수가 거절).
  - 그 뒤 기존 `canRevokeApproval(locked, isExternal)` — 통과 못 하면(판매자 확인됨·받음) 던져서 **결제 되돌리기까지 롤백**. `canRevokeApproval` 본문은 고치지 않는다.
- 결과: `pending_approval` + `refunded`. 다시 승인(결제 포함)할 수 있다(`recordPayment` 는 `paid` 만 막는다).

### 1-5. 건드리지 않는 것
`recordPayment`·`reversePayment`·`canRevokeApproval` 본문 · `/pay`·`/refund-payment` · `requireBuyerRole` · 신고(direct_claim) 흐름 · 반려 · 정기 발주 틀 승인 · 판매자 쪽 화면 · 인쇄·KDS 보호 파일.

## 2. 화면 — `OwnerPoApprovalsPage.tsx` (RA 기준 · 공용 `Modal`·`Button`·`FormSelect`·`DateField` · `purchaseOrders` 4언어)

### 2-1. 승인 확인 창
기존 문구·«다음부터 이 공급업체 묻지 않기» 아래에:
- 체크 `ownerApprovals.pay.toggle`(기본 꺼짐). 켜면:
  - 금액 한 줄 `ownerApprovals.pay.amount`(= `payable_amount`, 통화 표시는 기존 금액 표시 함수)
  - 수단(기본 은행이체 · 목록은 `ReceivePayModal` 의 `METHODS`·기본값을 **export 해서 같이** — 목록 복제 금지)
  - 결제일(기본 오늘 · 미래 불가) · 메모(선택)
  - 현금 + 매장 구매자면 기존 문구 `pay.effects.drawer` 재사용 · 개인금액이면 `pay.effects.personalNoDrawer`
  - 확인 단추 글자가 `ownerApprovals.pay.approveAndPay` 로 바뀐다
- 칸을 안 보이는 경우(체크 대신 회색 한 줄): 신고 발주(지금 문구 그대로) · `settlement_mode==='monthly_soa'` → `ownerApprovals.pay.monthly` · `internal` → `ownerApprovals.pay.internal` · 이미 `paid` → 없음.
- 실패: 서버 문구를 지금 알림 창에. `MULTIPLE_OPEN_SHIFTS` 는 기존 키 `pay.error.multipleShifts`. 승인은 안 된 것이므로 줄은 그대로 승인 대기.

### 2-2. 승인 직후 줄
- 결제 칸 칩이 `Paid · 수단`(이미 있는 `paidChip`)으로. 안내 한 줄 `ownerApprovals.pay.done`(외부 업체면 뒤에 기존 «이제 보내세요» 안내·공유 단추 그대로).
- `drawerSkipped` 면 기존 `pay.drawerSkipped.title/desc` 알림.
- **`ownerApprovals.pay.undo`** 단추(보조 · `ConfirmModal` `ownerApprovals.pay.undoConfirm`) → `revoke-approval { reverse_payment:true }` → 성공하면 줄이 승인 대기로 돌아오고 `ownerApprovals.pay.undone`. 이번 화면에서 방금 결제까지 한 줄에만 보인다.
- 폰 카드(≤768)에서도 같은 칸·단추.

### 2-3. 문구 (en / ko / zh / ms)
| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `ownerApprovals.pay.toggle` | Record payment now | 지금 결제도 기록 | 同时记录付款 | Rekod bayaran sekarang |
| `ownerApprovals.pay.amount` | Amount to pay: {{amount}} | 낼 금액: {{amount}} | 应付金额：{{amount}} | Jumlah bayaran: {{amount}} |
| `ownerApprovals.pay.date` | Payment date | 결제일 | 付款日期 | Tarikh bayaran |
| `ownerApprovals.pay.approveAndPay` | Approve and record payment | 승인 + 결제 기록 | 批准并记录付款 | Lulus dan rekod bayaran |
| `ownerApprovals.pay.monthly` | Billed monthly — paid through the Statement of Account. | 월 정산 거래 — 정산서로 결제합니다. | 按月结算 — 通过对账单付款。 | Dibil bulanan — dibayar melalui Penyata Akaun. |
| `ownerApprovals.pay.internal` | Brand-operated store — no payment needed. | 직영 매장 — 결제가 필요 없습니다. | 直营门店 — 无需付款。 | Kedai kendalian jenama — tiada bayaran diperlukan. |
| `ownerApprovals.pay.done` | Approved and payment recorded. | 승인하고 결제를 기록했습니다. | 已批准并记录付款。 | Diluluskan dan bayaran direkodkan. |
| `ownerApprovals.pay.undo` | Undo approval and payment | 승인·결제 되돌리기 | 撤销批准和付款 | Batal kelulusan dan bayaran |
| `ownerApprovals.pay.undoConfirm` | Undo the approval and the payment for {{po}}? The order goes back to awaiting approval. A cash payment is put back into the open shift drawer. | {{po}} 의 승인과 결제를 되돌릴까요? 발주는 승인 대기로 돌아갑니다. 현금 결제는 열린 시프트 금고로 되돌려 적습니다. | 撤销 {{po}} 的批准和付款？订单将回到待批准。现金付款会记回当前班次钱箱。 | Batalkan kelulusan dan bayaran {{po}}? Pesanan kembali menunggu kelulusan. Bayaran tunai direkod semula ke laci syif terbuka. |
| `ownerApprovals.pay.undone` | Approval and payment undone. | 승인과 결제를 되돌렸습니다. | 已撤销批准和付款。 | Kelulusan dan bayaran dibatalkan. |

수단·메모·금고 문구는 기존 `pay.*` 키 재사용. 새 도메인 용어 없음(glossary 추가 없음). 장식 이모지 없음.

## 3. 바뀌는 파일
백엔드: `routes/purchase-orders-approval.js`(approve · revoke-approval · pending-approval) · `services/purchaseOrderService.js`(`settlementModeForPo` 추가·export, issuer_type 식 추출) · `scripts/health-check.js`
프론트: `pages/Owner/OwnerPoApprovalsPage.tsx` · `components/PurchaseOrders/ReceivePayModal.tsx`(`METHODS`·기본값 export 만 — 동작 변경 0) · `public/locales/{en,ko,zh,ms}/purchaseOrders.json`
문서: `docs/PURCHASE_ORDER_SYSTEM.md` §G 아래 한 절(새 문서 없음)
마이그·모델 변경 없음. 구현 직전 위 파일에 다른 방 미커밋 변경이 있는지 다시 확인(`health-check.js` 는 이미 수정 중 — 덧붙이기만).
설계에 없는 것(영수증 올리기 · 상세 화면 되돌리기 단추 · `/pay` 수정)은 넣지 않는다. 다른 판단이 필요해지면 멈추고 Fable 에게.

## 4. 검증

### 4-1. health-check 계약 (데모 매장 · 11-30 신고 계약과 같은 준비물 · 승인 설정은 원본 저장 뒤 복원 · 멱등 sweep)
| # | 실호출 | 기대 |
|---|---|---|
| P1 | 승인 대기 발주, `payment` 없이 approve | 지금과 같음: `submitted` · `unpaid` · 금고 이동 0 (회귀) |
| P2 | approve + `payment{bank_transfer, paid_at 어제, reason}` | 200 `payment_recorded` · `submitted` · `paid` · `payment_method` · `paid_by_user_id`=오너 · `paid_at`=보낸 날 · `approved_by_user_id`=오너 · `received_at` NULL · 재고 불변 · 금고 이동 0 |
| P3 | approve + `payment{cash}`, 열린 시프트 1개 | `paid/cash` · `cash_movements` `out` 1행(금액 = `payable_amount`, `purchase_order_id` 일치) · 시프트 0개면 `drawerSkipped:true` + 이동 0 |
| P4 | approve + `payment{method:'x'}` | 400 `INVALID_PAYMENT_METHOD` · 발주 여전히 `pending_approval`·`unpaid`·`approved_at` NULL |
| P5 | approve + `payment{paid_at: 미래}` | 400 `INVALID_PAID_AT` · **승인도 롤백**(`pending_approval`) |
| P6 | 월결제(`monthly_soa`) 쌍의 발주 approve + payment | 400 `PAY_VIA_SOA` · `pending_approval`·`unpaid` · 목록 행 `settlement_mode='monthly_soa'` · 같은 발주 payment 없이 approve 는 200 |
| P7 | 직영(`INTERNAL`) 쌍 approve + payment | 400 `INTERNAL_SETTLEMENT` · 무변경 · 목록 `settlement_mode='internal'` |
| P8 | 신고(direct_claim) 발주 approve + payment | 400 `PAYMENT_NOT_ALLOWED` · 무변경 (payment 없이는 11-30 C4 그대로) |
| P9 | P3 발주 `revoke-approval{reverse_payment:true}` | 200 · `pending_approval` · `refunded` · `approved_at` NULL · 금고 `in` 1행(= `out` 금액) |
| P10 | P2 식 발주를 판매자가 확인한 뒤 `revoke-approval{reverse_payment:true}` | 400 `SELLER_CONFIRMED` · **결제 그대로 `paid`**(되돌리기도 롤백) · `reverse_payment` 없이 결제된 발주 revoke → 400 `PAID`(기존) |
| P11 | 다른 사용자가 적은 결제(`paid_by_user_id`≠오너)에 `reverse_payment:true` | 400 `PAID` · 무변경 |
| P12 | 다른 오너·매장 관리자 토큰으로 approve + payment | 404/403 · 무변경 (권한 회귀) |
| P13 | P2 뒤 가입 판매자가 확인(청구서 발행) | 청구서 `paid` · `payment_method` 일치 — 두 번 청구 없음 |
| P14 | `GET pending-approval` | 모든 행에 `settlement_mode` · `payable_amount`(= `total_amount − returned_amount`) |

P6·P7 준비물(월결제·직영 쌍)이 데모에 없으면 검사가 계약 조건을 만들고 끝에 원본으로 복원한다. 못 만들면 0건 통과가 아니라 **실패로** 끝나게 한다(검사기 고장 = 통과 아님).

### 4-2. 고장주입 (각 1회 · 주입 → 실패 확인 → 원복 · 백엔드만이라 빌드 불필요)
① approve 의 `recordPayment` 호출 제거 → P2·P3 실패 ② `settlementModeForPo` 가 항상 `per_order` → P6·P7 실패 ③ 결제 실패를 삼켜 승인만 커밋 → P5 실패 ④ 신고 발주 차단 제거 → P8 실패(이중 결제 `ALREADY_PAID` 로 바뀌는지도 기록) ⑤ revoke 에서 `canRevokeApproval` 을 `reversePayment` 앞으로 → P9 실패 / 뒤 검사 제거 → P10 실패 ⑥ `paid_by_user_id` 검사 제거 → P11 실패.

### 4-3. 화면·게이트
- 실브라우저(데모 · `[as=owner]`): 체크 켜기 → 칸 4개 · 단추 글자 변경 / 승인 뒤 `Paid` 칩·안내·되돌리기 / 월결제·직영 줄은 칸 대신 이유 한 줄 / 신고 줄은 지금 그대로 / 폰 폭 카드 · `console.error` 0.
- `i18n:verify` · `check-design-guard` · `check-print-guard`(변경 0) · `check-sensitive-diff` · `npm run typecheck` · 프론트 변경 확정 뒤 빌드 1회 → `verify-all --full` 1회.
- 끝나면 Fable 게이트 1회. 통과 전 `fable-gate pass` 찍지 않음.
- 확인 불가(코드로 못 가림): 판매자 화면이 «확인 전인데 결제됨» 주문을 어떻게 보이는지는 이번에 안 바꾼다 — 실브라우저로 한 번 보고 이상하면 고치지 말고 보고에 적는다.

## 5. 정직한 한계
- 가입 판매자 주문은 **구매자가 적은 결제**가 청구서를 `paid` 로 만든다(판매자 입금 확인 없이). 지금 `/pay` 와 같은 규칙이고 새로 생긴 것이 아니다.
- 현금으로 승인 결제하면 금고 출금은 **승인하는 순간 그 매장의 열린 시프트**에 적힌다(오너가 매장 밖에 있어도). 창의 금고 문구가 이것을 미리 말한다.
- 결제 뒤 판매자가 거절·수량 수정하면 기존 «결제 후 취소·환불» 흐름으로 간다(변경 없음).

## 6. Irene 에게 물을 것
**없음.** 체크 기본값은 꺼짐(실수 결제 방지) · 수단 기본은 은행이체(09-14 지시) — 둘 다 이미 정해진 규칙을 따른 것이다.

## 7. 백로그 (이번 범위 아님)
- `POST /purchase-orders/:id/pay` 도 청구서가 생기기 전에는 월결제 차단이 안 돈다(승인 뒤·판매자 확인 전 구간). `settlementModeForPo` 를 `recordPayment` 로 올릴지 따로 판정.
- 화면이 보내는 `paid_at` 을 `/pay` 가 받지 않는다(11-30 백로그와 같은 줄).
- 발주 상세에서 다매장 오너의 «결제 되돌리기».

## 8. 운영 반영
DB 변경 없음. 다음 배포 때. `payment` 를 안 보내는 기존 승인은 전부 지금과 같다.
