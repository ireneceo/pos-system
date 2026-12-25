# 사실 자료 — 일부 배송 뒤 남은 품목 처리 (2026-12-25 · Opus 조사 · 코드 변경 0 · 운영 읽기만)

## Irene 원문
> 브랜드제너럴하고 공급업체에서 배송관리할 때 일부 배송을 못할 때 체크하고 배송완료하면 체크 안된 건 주문 추가생성되서 같은 주문번호에 연결된 걸 표시하면서 분리해서 배송관리 다시 할 수 있게 하거나. 기존 주문이 일부배송으로 총배송처리를 하게 전에 추가 작업 하게 해야 하는데 검토 좀 해줘. 중요하니까 fable.

## 지난 판정 (살아 있는 것)
- 2026-10-08 `.claude/fable-verdict-20261008-partial-shipment.md`: 주문 쪼개기 기각, 원안 «보낸 양 칸» → Irene «개별표시만» → «그대로» 로 줄 단위 `shipped_at` 채택·구현. 범위 밖으로 남긴 것: 한 품목 안 수량 나눠 보내기 · «나머지 못 보냄(품절)».
- 2026-12-12 `.claude/fable-design-20261212-seller-delivery-one-step.md`: 단추 «배송완료» 하나. 다 보내면 `delivered`+청구서+메일, 일부면 `shipped`(화면 «일부 배송»), 청구서 없음·자동 완료 없음.
- D30(배송했으면 우리 일 끝, 일부만 보낸 주문은 할 일에 남음) · D31(확정 주문은 전부 정산서에) `docs/DECISIONS.md`. 문서 `docs/PURCHASE_ORDER_SYSTEM.md` 2875줄~.

## 지금 되는 것 (코드)
- 배송완료 창 = 품목 체크 목록(기본 전부 체크, 배송 품목 2줄 이상일 때만 보임) `IncomingOrdersView.tsx` Ship Modal. 체크 푼 줄은 남고 «N item(s) not yet dispatched» + «Deliver remaining». 할 일 탭에 남음. BG·FG·가입 공급업체 공용 화면.
- `/ship`(`routes/seller-orders.js:820`): `item_ids` 줄 단위, 수량은 줄 전부. 재고 차감도 고른 줄만.

## 지금 안 되는 것·빈틈 (코드로 확인, 실호출 재현은 안 함)
1. 한 줄 안의 수량 일부(40 중 30)는 못 보냄. 품목이 1줄뿐이면 체크 목록도 안 보임.
2. 남은 줄을 «언제 보낼지» 적을 칸이 없음(주문 헤더 expected_delivery_date 만). 남은 줄을 «더 못 보냄» 으로 끝내는 전용 길 없음 — `amend` 는 보낸 줄이 있으면 409, `correct-delivery` 는 shipped 상태에서 미발송 줄을 0 으로 지울 수 있으나 (문구 «delivered quantities corrected») 지운 뒤 상태는 shipped 그대로라 `/deliver` 를 한 번 더 눌러야 함. 되돌림 재고는 보낸 줄만.
3. 구매자 «전부 받음»(`markAllReceived`, mark-received·receive-and-pay)은 `shipped_at` 을 안 본다 → 일부만 보낸 주문도 안 보낸 줄까지 구매자 재고에 들어가고 `received` + 청구서 전액. `shipped` 는 RECEIVABLE_STATUSES 에 포함. (판매자 쪽에는 미발송 줄·«Deliver remaining» 이 계속 남음.) 단, 공급업체 판매 발주는 «보내기» 기록 없이 받는 것이 정상 경로(운영 10-08 이후 received 140건 전부 출고 기록 0).
4. 정산서 직전 `issueMissingTradeInvoices`(soaScheduler BILLABLE_PO_STATUSES)는 `shipped`(일부 발송) 주문에도 **전체 금액** 청구서를 낸다. `createTradeInvoice` 는 주문 총액·전 줄 기준, 발주 1 = 청구서 1(`trade_invoice_id`).
5. 구매자 발주 상세: 줄별 Shipped ✓날짜 칸만. 남은 줄이 언제 오는지 안내 없음. 일부 발송 메일에는 «Not yet dispatched» 목록 있음.
6. 주문끼리 잇는 칸은 없음(`schedule_id` 만). 새 주문 생성은 `createPurchaseOrderCore`, 판매자 대리주문은 `applySubmitGate`(오너 승인) · 배송비 재계산(`waive_delivery_fee` 가능)·최소주문 미적용 길이 있음.

## 줄 수량/shipped_at 을 읽는 곳(파급 후보)
sellerStockPool(미출고 줄 약속 재고 `shipped_at IS NULL`) · reorderMath · boardColumn.ts · sellerOrderActions.ts · sellerVisibility.sellerShipTodoConds · attachShipmentState · correct-delivery / poStockReversal(보낸 줄 재고 되돌림) · poReturnDeduction · foodCostReport(헤더 shipped_at 기간) · 자동 완료(delivered 만) · 구매자 상세.

## 운영 실측 (2026-12-25)
- 10-08 이후 판매자 «브랜드» 주문 47건(received 41 · delivered 3 · partial_received 1 · cancelled 2). 브랜드 2 = 18건(결제 0, 월 정산), 13 = 15건, 1 = 14건(전부 결제됨).
- **품목별 일부 발송 실사용 = 1건**(PO-R8-20261116-002: 17줄 중 16줄 11-20, 1줄 같은 날 8분 뒤).
- **보내기 전에 판매자가 수량을 줄이거나 줄을 뺀 주문 = 7건 가량**: 쌀 3→1 · 소스통 1→삭제 · 쌀 3→2(12-24) · 소스통 2→1 · 종이그릇 1→삭제 · 소스통 4→1→삭제 · K-Bulgogi 40→30(12-24). 이유는 안 적혀 있음(재고 부족인지 주문 변경인지 **확인 불가**). 줄인 양은 추적 이력에만 남고 남은 주문으로 이어지지 않음. 10-08 이후에도 계속 이 방법을 씀.
- 배송 뒤 정정(corrected) 1건: «Miss» 1줄 삭제.
- 받는 쪽 short 표시 2줄. 지금 열린 예: PO-R29-20261224-003(브랜드 13, 9줄, 12-25 오전 매장이 «일부 받음» · 판매자 확정·출고 기록 없음).
- 10-08 이후 공급업체 판매 발주: 출고 기록 있는 것 0건(매장이 바로 받음). 발주 상위 공급업체 15곳은 모두 소유 계정 없음(외부 업체).
- 줄 1,826개 중 994개가 수량 2 이상.

## 제약
- 이번 의뢰는 검토. 코드 변경·운영 쓰기 없음. 🔒 인쇄·KDS 보호 파일은 이 화면과 무관.
- 다른 방의 미커밋 변경이 폴더에 많음(purchase-orders-crud.js 포함).
