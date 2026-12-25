# 받은 양이 주문과 다를 때 «받음» 처리 — 사실 자료 (2026-12-25 · 작업방 331e0ba3)

## Irene 원문
> «레스토랑이나 다른 역할들 다 발주를 한 다음 받은 거 처리할 때 받은게 다를 수도 있어. 그럼 수정해서 받은 표시 해야 하는데 이게 제대로 안되는데 ui ux쉽게 fable이 검토해.»

## 지금 길 (구매자: 매장·브랜드·푸드코트가 같은 화면, 오너는 수령 버튼 없음)
| 자리 | 버튼 | 가는 곳 |
|---|---|---|
| 발주 목록 `PurchaseOrdersPage.tsx:1019~1170` | 전량 입고 / 부분 입고 / 수령·결제 | mark-received(주문량 전부) / 상세 화면으로 이동만(창 안 열림) / receive-and-pay(주문량 전부) |
| 발주 상세 `PurchaseOrderDetailPage.tsx:1204·1244·1904` | 수령+결제 / 수령 | 주문량 전부 / 품목별 창 → `POST /receive` |
| 재고 화면 Receive `useIngredientAdjustModal.ts` | 발주 줄 고르면 | `POST /receive` (한 줄, quantity_received) |
서버: `routes/purchase-orders-workflow.js:807(receive-and-pay)·963(mark-received)·1097(receive)`, 재고 `services/purchaseOrderReceive.js`, 청구서 `services/purchaseOrderService.js:180(tradeInvoiceLineAttrs)·createTradeInvoice`.

## 화면 실측 (사진 `/home/irene/.claude/jobs/331e0ba3/shots/` list·detail·modal × 1280·390)
- 품목별 창: 줄마다 정상/부족/파손/오배송/보류 + 수량 + 배치 번호 + 유통기한 + 단가. 1280 에서 배치 번호 칸이 수량 칸을 덮음(수량 칸 앞 98px 만 보임). 글자가 세로로 꺾임. 한 품목 높이 1280=약 285px, 390=약 400px.
- 수량 기본값 비어 있음(0). 안 친 줄은 «안 받음» 으로 남음.
- 단가 칸은 배치 원가(InventoryBatch.unit_cost)에만 쓰이고 발주 금액·매장 원가는 안 바뀜.

## 서버 실측 (데모 매장, 3줄 주문 3/10/20 = RM 215)
- «2 정상 + 1 부족» + 나머지 전부 → 200, `partial_received` 2/3(short). 외부 업체 = 청구서 없음 · 브랜드(배송완료) = 청구서 215.00 그대로.
- 이어 «전량 입고» → 3/3, 청구서 215.00. 부족 1개까지 재고에 들어감. short 표시는 남음.
- 모자란 채로 «끝» 내는 길 없음: 주문량=받은 양일 때만 `received`. `partial_received` 는 자동 완료(72시간, delivered 만) 대상 아님, 청구서는 `received`(또는 배송완료) 때만 발행.
- 받은 양 > 주문량 → 400(exceeds remaining).
- `short` 로 친 수량은 «못 받은 양» 으로 읽음 → 재고·받은 양 0.
- 파손·오배송 → 반품 행 자동 생성(requested), 받은 양에는 안 들어감. 반품 승인 검사 `po-returns.js:413` 은 받은 양을 봄. 메뉴/브랜드 상품(product_id·brand_product_id) 줄은 정상 외 사유를 조용히 버림(workflow 1252~).
- 청구서 줄은 `received` 이고 0<받은 양<주문량이면 받은 양으로 청구(2026-10-08). 받은 양 0 인 줄은 주문량 그대로 청구.
- 판매자 쪽 «실제 보낸 양 정정» `POST /seller-orders/:id/correct-delivery`(줄이기만 · 결제 전 · 주문량·재고·청구서·정산서 다시 씀, seller-orders.js:1898).

## 운영 실측 (읽기만)
- 받은 발주 256건(외부 업체 195 · 브랜드 61) 전부 주문량=받은 양. 주문과 다르게 끝난 건 0. 반품 행 1(수동).
- 다르게 처리하려 한 것 2건, 둘 다 `partial_received` 로 멈춤·청구서 없음:
  - PO-R29-20261224-003(매장 29 ← 브랜드, 9줄 18개, 644.90, 판매자 배송 표시 없음): **오늘 02:53** 한 줄(3 kg)에 `short`, 메모 «emergency receive» → 모든 줄 받은 양 0. 입력한 숫자는 저장되지 않아 모름.
  - PO-B1-20261110-001(브랜드 ← 외부 업체): 10 중 9 받음, 11-30 이후 25일째 멈춤.
- 상태 분포: 외부 업체 submitted 125 · received 195. 외부 업체는 배송 표시 없이 바로 수령.

## 겹치는 것
- `.claude/fable-design-20261225-partial-delivery-split.md` (판매자가 일부만 보낼 때 — Irene 답 기다림, 구현 0). §6 이 `markAllReceived` 를 건드림.
- 결정 D29(수령은 매장 몫 · 판매자 배송완료면 실무상 끝) · D30 · D31(정산서엔 확정 주문 전부).
- docs/PURCHASE_ORDER_SYSTEM.md:646~647 (부분 수령 후 나머지 취소 = partial_received 유지 / 초과 수령 허용 — 코드는 400).

## 기계적 제약
- 운영 쓰기 금지 · 인쇄/KDS 보호파일 무접촉 · 화면 4개 언어 · 공용 부품(components/UI) · 프론트 빌드 1회.
- 작업 폴더에 다른 방 미커밋 변경 150여 개(발주 관련 `purchase-orders-crud.js` 포함) — 되돌리기 금지.
