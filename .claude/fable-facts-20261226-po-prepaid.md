# [사실 자료] 발주할 때 «결제함(+받음)» 버튼 · 선금 (2026-12-26 · 작업방 cd826493) — 실측만

## Irene 원문
«발주할 때 결제도 하고 물건도 받았다고 표시하는 버튼이 있었어. 그런데 지금 없는데? 직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.»

## 실측 (코드 · 개발서버 실브라우저 · 운영 읽기)
1. 그 버튼 = 발주 대기 `/pos/purchase-orders/staging` 초안 카드의 «Receive + pay»(ko «받고 결제») → `POST /purchase-orders/:id/direct-purchase`. 2026-09-18(v3.93) 추가. 삭제된 적은 없음.
2. 매장 관리자·직원: 지금도 보임(1440 실측). 카드 아래 버튼 9개(Refresh prices · PDF · WhatsApp · 다른 앱 · Email · Mark as Sent · Receive + pay · Repeat · Discard) 중 7번째, 회색 테두리 보조 단추.
3. 오너: 안 보임. `PurchaseOrderStagingPage.tsx` `{!isOwner && …}` 2곳 — 2026-10-05 760c8c886(오너 대리 발주)에서 숨김. 주석 «수령은 매장 몫 — 오너에겐 없음». 서버도 `middleware/buyerScope.js` OWNER_ACTING_ROUTES 에 direct-purchase·pay·receive-and-pay 없음 → 오너는 403.
   이력(`PurchaseOrdersPage.tsx`)·상세도 오너에겐 결제·수령 단추 없음. 오너가 결제를 적는 곳은 승인 화면(2026-12-19 «지금 결제도 기록»)뿐이며, 오너가 직접 만든 발주는 승인을 생략하므로 그 화면을 안 거친다.
4. 발주 담는 화면(`/pos/purchase-orders`)의 장바구니에는 결제·받음 표시가 없음(초안을 만들고 발주 대기로 이동).
5. 선금(냈는데 아직 못 받음)을 «발주할 때» 적는 길: 없음.
   - 발주 대기: «받고 결제» 하나뿐 — 누르면 재고가 바로 늘어난다.
   - 보낸 뒤: 상세 화면 «Record payment»(`/pay`)로 가능(submitted+paid). 이력 목록 줄에는 안 받은 발주면 «Receive & pay» 만 있음.
   - 승인 매장: 직원 신고(`send_for_approval` → `direct_claim_*`)는 «이미 사 왔고 결제함» 하나의 뜻. 승인하면 `completeDirectPurchase` = 받음+결제. «결제만 했음» 신고는 없음. 일반 «Submit for approval» 뒤 승인 대기 동안에는 이력·상세 어디에도 결제 단추 없음(화면에서 숨김).
6. 날짜: `ReceivePayModal` 은 결제일을 고르게 하고 `paid_at` 을 보내지만 `/direct-purchase`·`/pay`·`/receive-and-pay` 세 라우트가 그 값을 안 넘긴다 → 늘 지금 시각으로 기록(12-19 백로그에도 적혀 있음). `recordPayment` 는 `paidAt` 을 받을 수 있고 검증(`utils/paidAtInput`)도 한다.
7. `/pay` 는 `pending_approval`·`draft` 를 서버에서 막지 않는다(화면만 숨김). 또 청구서가 생기기 전에는 월결제(PAY_VIA_SOA) 차단이 안 돈다 — `settlementModeForPo` 는 승인 결제에서만 쓴다. `/direct-purchase` 도 같다.
8. 운영(읽기): 발주 457건 · «직접 구매» 기록 0건 · «이력에서 Receive & pay» 26건 · `direct_claim_method` 신고 0건. paid+미수령 상태는 지금 1건(직영 internal). 승인 켜진 매장 10·28·29, 꺼진 매장 8. 최근 발주 만든 역할: Restaurant Admin·Staff·Brand Manager·Brand General.
9. DB: `direct_claim_method/at/by_user_id/note` 4칸 있음(운영 배포됨). «받았는지» 를 가르는 칸은 없음.
10. 오너 승인 화면(`OwnerPoApprovalsPage.tsx`)은 신고 발주에 «Already paid · 수단» + «Goods in hand» 를 보이고, 승인 창 문구는 `approveConfirmClaim`(받음+결제 기록 · 공급업체에 안 보냄), 승인 뒤 공유 단추를 숨긴다.

## 근거 코드·문서
`dev-backend/routes/purchase-orders-workflow.js`(/pay 680 · /receive-and-pay 773 · /direct-purchase 837) · `routes/purchase-orders-approval.js`(approve·reject·pending-approval·revoke) · `services/poDirectPurchase.js` · `services/purchaseOrderPayment.js` · `services/purchaseOrderService.settlementModeForPo` · `services/poNotifications.js` · `utils/poOwnerApproval.js` · `middleware/buyerScope.js` · `components/PurchaseOrders/ReceivePayModal.tsx` · `docs/PURCHASE_ORDER_SYSTEM.md` §G·§H-1 · 앞 설계 `.claude/fable-design-20261130-po-approval-paid-flag.md` · `.claude/fable-design-20261219-po-approve-and-pay.md` · `docs/DECISIONS.md`

## 기계적 제약
- 운영 쓰기 없음. 운영 반영은 다음 배포 때.
- 미커밋 변경이 많은 공유 작업 폴더(다른 방: 덜 받음 신고 331e0ba3 등이 `purchase-orders-workflow.js`·`PurchaseOrder.js`·`PurchaseOrdersPage/DetailPage`·`health-check.js` 를 고쳐 둠) — 덮어쓰지 않고 더하기만.
- 인쇄·KDS 보호 파일 무접촉. 번역 4언어. 프론트 빌드 1회.
