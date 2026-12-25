# 사실 자료 — 일부 배송 나누기 구현 결과 (작업방 4cdb8121 · 2026-12-25)
설계: `.claude/fable-design-20261225-partial-delivery-split.md` · Irene 답 원문: «권고대로 진행해 줘. (권고: Fable 권고 — 두 가지를 합친 안(나중에 보냄 / 못 보냄 고르기)으로 구현)»

## 이 방 변경 (다른 방 331e0ba3 의 미커밋 변경이 같은 파일에 섞여 있음 — 시작 때 사본 `/home/irene/.claude/jobs/4cdb8121/tmp/base/{dev-backend,dev-frontend,docs}` 과 diff 하면 이 방 것만 나온다)
- 새 파일: dev-backend `scripts/migrate-po-split-20261225.js` · `services/poSplit.js` · `services/tradeInvoiceRewrite.js` · `services/poNumber.js` / dev-frontend `components/PurchaseOrders/SplitOrderTag.tsx` · `pages/IncomingOrders/{SellerShipLines.tsx,sellerShipPlan.ts,sellerShipPlan.test.ts}` · `e2e/seller-partial-delivery-split.spec.js`
- 바뀜: dev-backend `models/{PurchaseOrder,index}.js` · `utils/poAmend.js`(splitBlock) · `routes/{seller-orders,purchase-orders-crud,purchase-orders-workflow}.js` · `services/{purchaseOrderReceive,purchaseOrderService}.js` · `scripts/{migrations.registry.json,health-check.js}` / dev-frontend `IncomingOrdersView·Board·PhoneList` · `PurchaseOrderDetailPage` · `PurchaseOrdersPage` · locales supplier/purchaseOrders 4언어 / docs `DECISIONS.md` D62 · `PURCHASE_ORDER_SYSTEM.md`

## §1 구현 전 실측 (운영 읽기)
- 배송 전 결제: 5/64(7.8%) — 전부 브랜드(브랜드1 4/23 · 13 1/14 · 2 0/27)
- 미발송인데 청구서 붙은 브랜드 주문 0건 · 확정 때 발행 매장 0곳(브랜드 소속 13곳 중) · tax≠0 0/423건
- 헤더 칸: 물려받음 = CHILD_HEADER_COPY 14칸, 나머지는 새로 채우거나 비움(결제·영수증·신고·개인금액·청구서·대조·반품·취소·반려·정기 발주). 나누기는 미결제·확정 주문만
- 번호 끝자리 해석 2곳(crud·workflow) — workflow 쪽은 아무도 안 부르는 복사본

## 설계와 다르게 된 것
1. `generatePoNumber` 를 `services/poNumber.js` 로 옮기고 workflow 의 안 쓰던 복사본 삭제(설계는 조건 추가만)
2. 수량은 소수 2자리(설계 3자리) — DB 칸이 DECIMAL(10,2)
3. 메일 문구는 영어만(설계 4개 언어) — 배송완료 메일 전체가 원래 영어 고정이고 locales 를 쓰지 않음
4. `issueTradeInvoiceAfterCommit` 이 Promise 를 돌려줌 — 확정 때 발행 매장에서 두 청구서가 동시에 나면 번호(건수+1)가 겹치므로 잇달아 냄
5. `/ship` 의 옛 409 ALREADY_SHIPPED 응답에 `code` 추가
6. `markAllReceived`: 받을 것이 «안 보낸 줄» 뿐이면 400
7. 직영 정산(이미 paid) 청구서를 다시 쓰면 `paid_amount` 도 새 총액으로
8. 줄 금액은 각각 반올림 — 소수 수량이면 두 주문 합이 줄마다 최대 1센트 다를 수 있음(정수 수량은 정확히 같음)
9. 실시간 알림에 자식 번호를 따로 싣지 않음(뿌리 tracking_info 의 split 이벤트에 들어 있음)
10. 이미 받은 주문의 «출고 기록» 과 막힌 주문은 수량 칸 없이 옛 체크 방식

## 자체 검증 숫자
- health-check «일부 배송 나누기» 7/7 (나중에·B2·합계 116·재고·청구서 3장 / 못 보냄·청구서 다시 쓰기 / 막기 9종 무변화 / 동시 2 → 200,409 / 정산서·승인·이어진 주문 취소 / 번호 / 전부 받음)
- 고장주입 4/4 실패 확인: 결제 검사 제거 · 이어진 주문 배송비 0 제거 · 번호 조건 제거 · 전부 받음 건너뛰기 제거
- 확정 때 발행 매장 1회성 시험: 주문 20 → 청구서 12 + 8, 번호 -002/-003
- 마이그 2회 실행 멱등 · check-print-guard 8/8 변경 없음 · jest IncomingOrders 56/56 · i18n 오류 0 · design-guard 신규 0 · 타입 오류 증가 0
- 최종 번들(06:43 빌드)에서 `verify-all --full` 26/26(health-check 전체·인쇄 라우트·전 화면 열기 포함). 그 뒤 바뀐 것은 e2e 시험 파일 1개뿐(픽스처 품목 이름 + 이름 표시 검사)
- 새 e2e `seller-partial-delivery-split` 1440·390px × 3회 6/6, 시험 파일 고친 뒤 2/2 · 스크린샷 `/home/irene/.claude/jobs/4cdb8121/tmp/shots/`
- e2e 로 찾아 고친 것: 이어진 주문 꼬리표가 줄바꿈이 안 돼 PC 목록 «Actions» 칸이 표 밖으로 밀림 → 줄바꿈 허용, 표 넘침 검사 추가
- 기존 e2e `seller-one-step-delivery` 2/2 (꼬리표 고치기 전 번들). 최종 번들 재실행은 07:2x 현재 차례 대기 중 — 결과 미확인
- 기존 e2e 실패 4건: `seller-hold` 390px(시험이 `tr` 을 찾음 · 폰 목록은 11-30 커밋 63a66a8a6 부터 카드), `seller-cancel-refund` 1440·390·한국어(확인용 발주 86082 가 11-29 갱신으로 paid/received 라 취소 단추 꺼짐). 이 방 변경 전 번들로 돌려 비교하지는 않음
- 운영 발주 줄 2,430건 중 description 빈 것 0건(구매자 안내 띠의 품목 이름 출처)
- 개발 로그에 `[trade-invoice] 자동 발행 실패: PO-R38-20261225-002 Validation error` 약 10건 — 이 방 시험 번호 아님, 원인 미확정
- 민감 판정: check-sensitive-diff = FABLE 게이트 대상(작업공간 전체 기준 — 다른 방 미커밋 변경 포함)
