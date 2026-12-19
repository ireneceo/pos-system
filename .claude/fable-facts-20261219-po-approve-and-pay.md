# 사실 정리 — 오너 승인 화면 «승인하면서 바로 결제» (2026-12-19 · 작업방 d27dfcb6) [Claude Code · Opus 실측]

## Irene 원문 (그대로)
> https://purplehere.com/pos/owner/po-approvals
> 승인하고 발주하면서 결제할 때가 있어. 외부공급업체의 경우도, 내부도 바로 결제를 해야 하는 경우들이 있잖아. 처리할 수 있게 기능 추가해줘.

상황판 선검사: «이미 결제함» 표시(11-30)·결제·입고 상태 표시(12-01)는 있으나 승인 때 결제 처리 자체를 만든 커밋 없음.

## 지금 코드 (실측)
- 화면 `dev-frontend/src/pages/Owner/OwnerPoApprovalsPage.tsx`(681줄): 행마다 Details·PDF·WhatsApp·앱·Email·Approve·Reject. Approve → `Modal` 확인 → `POST /api/purchase-orders/:id/approve` { expected_updated_at }. 결제 칸에 «Paid · 수단 / Not paid» · «Received / Not received» 칩(12-01). 신고 발주는 «이미 결제함» 칩(11-30).
- 승인 라우트 `dev-backend/routes/purchase-orders-approval.js:285` (authenticateToken + requireOwnerScope · 별도 라우터라 requireBuyerRole 안 탐): 트랜잭션 잠금 → pending_approval 확인 → PO_CHANGED 가드 → status submitted · approved_by/at · tracking owner_signed. `direct_claim_method` 있으면 같은 트랜잭션에서 `services/poDirectPurchase.completeDirectPurchase`(받음+결제). 실패하면 승인 전체 롤백 + 코드·문구 그대로. 커밋 뒤 통지: 일반 = fireSellerSubmitted · fireBuyerConfirm · fireOwnerApprovalResult / 정기 발주 = notePlaced.
- 결제 단일 함수 `dev-backend/services/purchaseOrderPayment.js` `recordPayment(po,{method,userId,reason,paidAt,viaSoa},t)`:
  - PAYMENT_METHODS = cash·bank_transfer·card·personal (한 곳)
  - cancelled 400 · 이미 paid 409 ALREADY_PAID · 연결 청구서(trade_invoice_id) paid 면 409 · **연결 청구서가 있고** 월결제면 400 PAY_VIA_SOA (utils/payViaSoa)
  - 금액 = payableFrom: 대조된 외부 업체면 invoice_total, 아니면 total_amount (반품 금액 뺌)
  - 현금 + 구매자 매장이면 그 매장 열린 시프트 1개 → CashMovement out · 0개 drawerSkipped · 2개 이상 400 MULTIPLE_OPEN_SHIFTS
  - personal = 금고 무접촉, 갚을 때 움직임
- 결제 라우트 `POST /purchase-orders/:id/pay` (purchase-orders-workflow.js:711) — 파일 전체 `router.use('/purchase-orders', authenticateToken, requireBuyerRole)`. 멀티매장 오너(restaurant_id 없음)는 이 가드에서 403(메모리 reference_po_owner_approval). 상태 제한은 cancelled 만(pending_approval 도 막지 않음 — 11-30 설계 백로그). paid_at 은 받지 않음.
- 승인 전에는 가입 판매자 발주에 거래 청구서가 아직 없다(trade_invoice_id NULL). 청구서는 판매자 확인(invoiceOnConfirm)·배달·받음 때 `issueTradeInvoiceAfterCommit` 로 만들어지고, 그때 발주가 이미 paid 면 청구서도 paid 로 나간다(purchaseOrderService.js:248·296). → **승인 때 결제하면 PAY_VIA_SOA 검사는 청구서가 없어서 돌지 않는다**(월결제 계약 매장이면 개별 결제가 새어 나감).
- 직영 정산(internal) = 청구서 발행 때 자동 paid(purchaseOrderService.js:375) · 돈 안 움직임.
- 승인취소 `canRevokeApproval`: payment_status paid 면 PAID 로 막음(결제 되돌리기 먼저).
- 결제 되돌리기 `/refund-payment`: paid_by_user_id 있으면 구매자가 되돌릴 수 있음(오너도 requireBuyerRole 가드 밑).
- 화면 결제 창 공용 `components/PurchaseOrders/ReceivePayModal.tsx` (수단 4개 · 기본 은행이체 · 날짜 칸 · 사유 · MULTIPLE_OPEN_SHIFTS/ALREADY_PAID 문구).
- 11-30 Fable 설계 `.claude/fable-design-20261130-po-approval-paid-flag.md` · 게이트 `.claude/fable-gate-20261130-po-approval-paid-flag.md`.
- 문서 `docs/PURCHASE_ORDER_SYSTEM.md` §G(오너 승인)·§5-3(결제) · `docs/TRADE_STRUCTURE.md`.

## 기계 제약
- 운영 쓰기·배포 없음(개발서버만). 인쇄·KDS 보호 파일 무접촉.
- 같은 폴더에 다른 방 미커밋 변경 139개(덮어쓰기 금지) — `OwnerPoApprovalsPage.tsx`·`purchase-orders-approval.js`·`purchaseOrderPayment.js` 가 그 안에 있는지는 구현 전에 다시 확인.
