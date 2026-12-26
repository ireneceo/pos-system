# 덜 받은 주문 2단계 — gate 사실 자료 (작업방 331e0ba3 · 2026-12-25) [Claude Code]

설계: `.claude/fable-design-20261225-po-short-seller-confirm.md` (Ⅱ · §10). 코드는 모두 미커밋 · 개발서버에만 있음.
2단계 시작 전 원본 사본: `/home/irene/.claude/jobs/331e0ba3/tmp/base2/` (같은 폴더에 다른 방의 미커밋 변경 약 140개가 섞여 있어 `git diff` 만으로는 범위가 안 갈림).

## 바뀐 파일
- DB: `scripts/migrate-po-short-claim-20261225.js`(칸 4개 · 멱등 · registry deploy) · `models/PurchaseOrder.js`
- 새 서비스: `services/poShortClaim.js` · `services/poCorrection.js`(correct-delivery 몸통을 옮김)
- 고친 서버: `utils/poAmend.js` · `services/poRefund.js` · `services/tradeInvoiceRewrite.js` · `services/poSplit.js` · `services/purchaseOrderService.js` · `services/poNotifications.js` · `services/todos/kinds.js` · `utils/notificationTemplates.js` · `routes/purchase-orders-workflow.js`(/receive) · `routes/purchase-orders-crud.js` · `routes/seller-orders.js` · `locales/*/email.json` · `scripts/health-check.js`
- 화면: `components/PurchaseOrders/{ReceiveQuantitiesModal,ShortClaimNotice}.tsx` · `pages/PurchaseOrders/{PurchaseOrderDetailPage,PurchaseOrdersPage}.tsx` · `pages/IncomingOrders/{IncomingOrdersView,SellerShortClaimPanel}.tsx` · `sellerOrderActions.ts`(+test) · `TodosPage.tsx` · 4언어 `purchaseOrders/supplier/todos.json` · `e2e/po-receive-different-qty.spec.js`

## 실행한 검증
- health-check «부족 신고» 14건 · «받은 양 다름» 전부 통과
- health-check 전체 654건: 652 통과 · 2건은 «Too many connections»(개발 DB 접속 50개가 다른 작업과 겹쳐 참) → 그 2건만 다시 돌려 통과
- 고장주입 4개: ①줄 낮춤 제거 ②refund→rewrite 로 바꿈 ③첫 청구서를 받은 양으로 ④CLAIM_EXISTS 제거 — 각각 해당 검사 1건씩 실패 확인 후 원복
- 타입 검사 통과 · 판매 주문 단추 단위 시험 57 통과 · i18n 오류 0 · design-guard 신규 0 · print-guard 8/8 변경 없음 · 마이그 registry 통과
- 실브라우저 9/9: 외부 업체 1280·390 / 계정 있는 판매자 «매장 끝냄 → 판매자 반영 → 매장 금액» 1280·390 / «그대로 둠» 사유 전달·결제된 주문 환불 기록·목록 표식 / 전부 못 받음 막힘 / ko·zh·ms 잘림 없음. 사진 `/home/irene/.claude/jobs/331e0ba3/shots/s2-*.png`
- 메일 4언어를 만들어 치환 안 된 열쇠 0 · 이름 이스케이프 확인(제목·글자판은 이름 그대로로 고침)
- verify-all --full: 24/26 — 실패 2 = 인스펙션 R-SC-011(다른 방 시험 상품 65274~65276) · 타입 검사 600초 시간 초과(메모리 차례 대기) → 단독 재실행 «신규 0 · 전체 344(기준 436)». 실브라우저 전수(8역할) 통과

## 설계와 다르거나 더한 것
1. 폰·표의 주 단추: 신고가 열린 주문은 «출고 기록» 보다 «부족 확인» 이 먼저(출고 기록은 ⋯). 처음엔 출고 전 주문에서 «출고 기록» 이 앞서 신고를 못 찾았음. 표(1280)의 행 단추에는 «부족 확인» 이 없고 상태 칸 표식 + 행을 눌러 여는 상세에서 처리한다.
2. «부족 신고» 거르기 탭은 신고가 있을 때만, 맨 앞에 뜸(맨 뒤면 폰에서 화면 밖).
3. 환불 카드 제목 «반품 환불» → «환불», 금액 줄 «Returned −x» → «Returned or missing −x»(4언어). 부족 환불도 같은 `returned_amount` 에 더해지기 때문.
4. 청구서 잠김 안내를 둘로: 결제 신고 중 / 일부 결제·취소.
5. `tradeInvoiceLineAttrs` 의 billReceived 가지와, 부르던 두 곳의 세 번째 인자를 지움.

## 확인 못 함
- 실제 메일 도착(개발은 발송 가드 — `[notify] short_claim … recipients=227,2214` 기록까지 봄)
- 푸드코트 판매자 계정으로 화면 누르기(브랜드·공급업체는 API 검사, 공급업체는 화면까지)
- 운영 화면(운영 반영 전)

## 확인용 데이터(지우지 말 것)
- 발주 151711 `PO-R38-20261225-003`(신고 열림 · 3kg 모자람 RM 24) · 151712 `PO-R38-20261225-004`(아직 안 받음)

## 판정 뒤 바꾼 것 (15:35)
- 매장 발주 상세의 `detail.returns.returnedLine` 4언어: 앞서 문구를 바꾸면서 «· To pay {{pay}}»(낼 돈)를 빠뜨린 것을 되살림. 바뀐 기존 글자의 치환 칸을 HEAD 와 전수 대조해 다른 곳 0. e2e 에 «To pay» 확인 한 줄 추가.
- 문서의 옛 함수 이름 buyerCloseShortBlock → buyerCloseShortMode. 서버·화면 코드 변경 0.
