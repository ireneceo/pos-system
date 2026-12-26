# gate 사실 자료 — 받은 양이 주문과 다를 때 1단계 (작업방 331e0ba3 · 2026-12-25)

설계: `.claude/fable-design-20261225-po-receive-different-qty.md` Ⅱ. 2단계(Ⅲ)는 Irene 답 대기(ask `askmy2h1k8z`) — 구현하지 않음.

## 이 방이 바꾼 파일 (폴더의 나머지 미커밋 변경은 다른 방 것)
- 새 파일: `dev-backend/services/poReceiveClose.js` · `dev-frontend/src/components/PurchaseOrders/ReceiveQuantitiesModal.tsx` · `dev-frontend/e2e/po-receive-different-qty.spec.js`
- 서버: `utils/poAmend.js`(buyerCloseShortBlock) · `routes/purchase-orders-workflow.js`(/receive 새 본문·preview) · `routes/purchase-orders-crud.js`(목록·상세 can_close_short — 이 파일에는 다른 방 변경 8줄도 있음) · `routes/seller-orders.js`(correct-delivery 의 줄 낮추기·총액을 공용 함수로 뽑음) · `scripts/health-check.js`(«받은 양 다름» 10건 — 다른 방 변경도 있음)
- 화면: `PurchaseOrderDetailPage.tsx`(옛 수령 창 제거) · `PurchaseOrdersPage.tsx` · `purchaseOrders.json` 4언어(다른 방 변경도 있음)
- 문서: DECISIONS D61 · PURCHASE_ORDER_SYSTEM §8
- DB 구조·마이그 0 · 인쇄/KDS 보호파일 0 · SW 버전 6.40 그대로(운영 6.38)

## §1 구현 전 실측 (운영 읽기)
외부 업체 수령 가능 발주 126건 — 결제 기록 0 · 대조됨 0 · 수령 전 청구서 0. 외부 판정은 기존 `utils/sellerNames.isExternalSeller` 재사용.
돈 칸: subtotal·total_amount 만 다시 계산. tax_amount·delivery_fee·delivery_fee_basis·delivery_fee_waived·returned_amount·direct_claim_* 그대로. payment_*·paid_*·invoice_* 는 막힘 조건 때문에 비어 있음. correct-delivery 도 subtotal·total 만 바꿈.

## 설계와 다르게 했거나 판단한 것
- `closeWithReceivedInTx` 인자 `{ user, shortfalls }`(설계 `{userId, actor}`). 이력에 `closed_with_received` 다음 `received` 도 남김. 줄어든 줄이 없으면 앞 이벤트 없음.
- `buyerCloseShortBlock(po, lines, {isExternal, targets, returns})` — invoice 인자 대신 `po.trade_invoice_id` 를 봄.
- `remainder` 도 `shortfall_reason` 도 없으면 옛 길. `shortfall_reason` 만 있으면 `open`.
- 전부 받음이면 화면은 `remainder:'open'` 으로 보냄.
- `open` 에서도 이유를 이력 `partial_received` 의 `shortfalls` 에 남김.
- `LINE_HAS_RETURNS` 는 수량이 정해져야 알 수 있어 읽기 칸에는 안 나오고, 확인을 누르면 서버 문구(영어)가 창 위에 나옴.
- 서버 막힘 문구는 영어(기존과 같음).

## 검증 숫자
- health-check «받은 양 다름» 10/10 (열기·전부·끝내기+미리보기+청구서 205·0 줄·전부 0·빠진 줄·초과·이어 닫기·등록 판매자·결제·동시 2요청·401/404/승인대기 400·메뉴 상품 줄 이유). 재고아이템 줄(product_ingredient_id)은 따로 돌리지 않음 — 이유 기록은 줄 모양 분기 앞의 같은 코드.
- 고장주입: 외부 조건 제거 → 1 실패 · 결제 조건 제거 → 1 실패 · 총액 재계산 제거 → 4 실패 · 원복 후 po 25/25 · inventory 151/151(correct-delivery 기존 검사 포함)
- 옛 본문(splits) 실호출: 바꾸기 전과 결과 같음(200 · 2/3 short · partial · 외부 청구서 없음 · 브랜드 215 그대로 → 전량 입고 3/3 · 215)
- 재고 화면 Receive: 화면에서 누르는 실호출은 안 함. 같은 본문(`quantity_received` 한 줄)은 기존 health-check 가 통과.
- e2e 6개 × 3회 = 18/18, 마지막 빌드에서 다시 한 번(결과는 아래). 줄 높이 1280=65px · 390=109px · 겹침/세로 꺾임/잘림/44px 미만 0 · 9줄 중 한 줄 고치고 확인 = 입력 1 + 누르기 2.
- e2e 가 잡은 결함 2개를 고침: 상세 화면이 읽기 전 `detail.id` 로 멈춤 · 번역이 늦게 오면 고친 수량이 지워짐(번역을 1.5초 늦춘 시험으로 고정).
- 인스펙션: 한때 LEDGER-004 신규 1 — 데모 매장 «Chicken Thigh» 재고가 예전에 기록 없이 41→36 이 돼 있었고 이 방 시험 발주가 드러냄. 이 방 시험 발주 4건과 재고 기록을 거둬 신규 0. 바탕의 기록 없는 5kg 차이는 그대로 있음.

- 마지막 빌드에서 e2e 6/6 (1280=65px · 390=109px). po-approval-paid-claim 3/3.
- verify-all --full: 26개 중 25 통과(실브라우저 mount·인쇄 라우트·타입·i18n 포함), health 만 실패 → 원인은 이 방이 health 를 15분 안에 여러 번 돌려 `apiLimiter` 5000회/15분에 걸린 429(응답 머리말 Remaining 0 확인). 그 사이 단독 실행은 631/631. 제한이 풀린 뒤 1회: health·인스펙션 포함 25/25 통과(2026-12-25 05:18).
- **주의: 같은 제한에 다시 걸리지 않게 health-check 전체를 연달아 돌리지 말 것.**

## 확인용 (지우지 않음)
발주 147419(외부 업체 · submitted) · 147420(브랜드 · delivered · 청구서 103585), 둘 다 데모 매장 38, 3줄 RM 215.
사진 `/home/irene/.claude/jobs/331e0ba3/shots/after-*.png`

## 마무리 자료 — R1·R2 (판정 05:24 뒤)
- R1 서버: `routes/purchase-orders-workflow.js` `else if (sum <= 0)` (뒤 조건 뺌 + 주석). 화면: `ReceiveQuantitiesModal.tsx` `blockOpen` + `receive.nothingOpen` 4개 언어.
- R1 검사: health-check «전부 못 받음 + 이유 + 열어 두기 → 막힘 · 변화 0 · 그 뒤 취소 됨». 고장주입(옛 조건 되돌림) → 이 1건만 실패(200·partial_received·취소 400 재현), 원복 뒤 «받은 양 다름» 11/11.
- R1 e2e: 외부·계정 있는 판매자 둘 다 확인 막힘 + 안내, 1을 적으면 풀림. spec 7/7.
- R2 검사: 데모 브랜드 구매 · 재고아이템 줄 10 중 9 받고(열기) → 0 + close. 결과 `200|partial_received|200|received|9/9|short|95|18 · 청구서 95` (환산 2 → 재고 18 · 배송비 5 포함 105→95).
- `verify-all --full`(05:4x~06:0x): 26개 중 25 통과(실브라우저 mount 포함), health 만 실패 = 개발 DB 접속 50개 참(`Too many connections`).
- 커밋: 다른 방(4cdb8121)이 07:37 `721b9d22e` 에 이 1단계(R1·R2 고침 포함)를 함께 넣음. 커밋 문구·작업기록에 «331e0ba3 · Fable 통과» 라고 적혔으나 실제 판정은 «보완 필요» 였고, 그 방 gate 도 이쪽을 읽지 않았다고 적음. 운영은 SW 6.38 — 아직 안 나감.
- 그 커밋에서 같은 파일(workflow·seller-orders·상세 화면)에 «일부 배송 나누기» 도 함께 바뀜(그 방 gate 통과).
- 11:0x 재실행에서 청구서 검사 7건 실패 → 원인: `services/purchaseOrderService.generateTradeInvoiceNumber` 가 «그날 개수 + 1» 로 번호를 만들어, 앞 번호 청구서가 지워지면 이미 있는 번호와 겹쳐 그날 그 판매자의 자동 발행이 모두 실패(`[trade-invoice] 자동 발행 실패 … Validation error`). 이 줄은 2026-04 부터 그대로(이 방 변경 아님). 겹친 것은 이 방 확인용 청구서 103585(-003, 앞 번호 시험 청구서를 이 방이 지움) → 개발 데이터에서 번호만 -001 로 옮김. 동시에 두 건이 발행돼도 같은 번호가 나와 한 건이 실패함(검사 3개를 동시에 돌려 재현). 코드는 고치지 않음.
- 인스펙션 신규 1(R-SC-011): 다른 방(4cdb8121)이 07:27 에 만든 확인용 상품 65274~65276 의 track_stock=0. 이 방 것 아님, 그대로 둠.
- 위 번호 정리 뒤 health-check 전체 640/640 통과(요청 한도 여유 있을 때 1회).
