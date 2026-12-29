# 사실 묶음 — 재고+레시피+발주 유료 개시 전 점검 (2026-12-29 · 작업방 a3b8b13e · 조사 = Opus)

Irene 원문: «우리 재고+레시피+발주 관리 유료고객 받을 거야. 그 전에 검토하고 수정해야 할 거 없나 봐. fable»

## A. 새 매장 여정 실호출 (개발서버 · 데모 아님 · Enterprise · 임시 매장 만들고 삭제)
스크립트: `/home/irene/.claude/jobs/a3b8b13e/tmp/journey.js` (다시 돌리면 매장 생성→시험→삭제)
정상: 빈 화면 GET 21개 200 · 외부업체→상품→재고아이템 연결 · 직접 재료 · 초기재고 · 발주 생성/제출/PDF · 부분 수령 · 수령 두 번 눌러도 1회 · 레시피 원가 · 판매 3개 차감(200g×3, 0.15kg×3) · 실사 반영 · 장부 합=현재고.
어긋남(실측):
1. 완료 → 되돌림(preparing) → 다시 완료: 재고가 또 빠짐(9400→8800).
2. 같은 주문 완료 요청 3개 동시: 400g 빠짐(1회분 200g).
3. 완료된 주문 취소: 재고 그대로(되돌림 없음). 완료 주문 삭제(DELETE /orders/:id)·되돌림(completed→served)도 재고 처리 코드 없음.
4. `PATCH /orders/:id` 에 status:completed 를 보내면 완료되지만 차감 0. (운영 최근 21일 실매장 8·10·28·29 완료 주문은 전부 /status 경로)
5. 레시피 10인분(yield 10, 닭 1000g) 1접시 판매: 1000g 차감. 메뉴 원가도 10.00(레시피 화면은 «단위당 원가» 1.00 표시). `utils/productCost.js` 머리말: «수율로 나누지 않음 — 차감이 그러하므로».
6. kg 재료에 레시피 줄 150 «g»(API 로만 가능 — 화면은 단위 칸 고정): 저장 200, 원가는 환산(0.60), 차감은 환산 없이(150 → 있는 재고 8.8kg 전부).
7. 음수 입력이 받아짐(POST …/inventory/): waste −500 → 재고 +500 · receive −500 → −500 · deduct −500 → +500 · initial −5 → 재고 −5. 빈 값/0 도 200 성공.
8. 재료 저장: 이름 빈 값·원가 −5·최소재고 −4·같은 이름 둘째 줄 → 저장됨. 이름/단위 누락·잘못된 단위 → 500.
9. 레시피 저장: 수량 −1 저장됨. 수량 빈 값 → 500 이면서 줄 없는 레시피가 남음(트랜잭션 없음).
10. 공급업체 가격 50→60 수정: 재료 원가·레시피 원가 50 기준 그대로.
11. 레시피가 쓰는 재료 삭제 → 500(«Failed to delete ingredient», 까닭 안내 없음). 끄기는 409 IN_USE_BY_RECIPES.
12. 메뉴가 쓰는 레시피 삭제 → 안내 없이 200, 메뉴 연결 해제.
13. 발주 단가 −5 → 201 생성(합계 −5.00). 수량 1e9×단가 1e6 → 500.
14. `PUT /restaurants/:rid/inventory/alerts/:alertId/resolve`: 다른 매장(38) 알림을 처리함으로 바꿀 수 있음(200).
15. 재고 0 인 재료를 팔면 장부에 아무 줄도 없음(음수 금지 규칙) — 화면 안내 없음, 서버 로그만.

## B. 코드 사실
- 차감 호출부는 🔒 보호파일 `routes/orders-crud.js:1843` 한 곳(`willBeCompleted && !wasCompleted`). 차감 함수 `services/inventoryDeductionService.js` 는 보호파일 아님. 장부 줄에 order_id 가 남음. 장부 유형 ENUM: initial purchase order_deduct stock_take waste adjustment return_in return_out production.
- 식재료비·발주점(`reorderMath`)·수익성은 장부 `order_deduct` 줄을 셈.
- 거래 청구서 번호 `purchaseOrderService.generateTradeInvoiceNumber` = «그날 그 판매자 개수 + 1». 중간 번호가 지워졌거나 두 건 동시면 같은 번호 → 청구서가 조용히 안 만들어짐. 운영 수령/마감 260건 중 누락 0(12-25). `createTradeInvoice` 동시 이중 발행 가능성은 별도 미해결로 적혀 있음(session-state).
- 장부 수량 decimal(10,2).

## C. 운영 실측(읽기 전용)
- 요금(월 MYR): buyer_free 0 · basic 29 · professional 59 · enterprise 99. 발주·공급업체·매입청구서는 전 요금제. recipe_management+ingredients = professional·enterprise. inventory_management = enterprise 만.
- 소개 문구(en landing): «An order placed via QR mobile flows straight to the kitchen, deducts inventory…», 기능 페이지 «Cost calculation per serving», «Recipe versioning».
- 실매장 4곳(8·10·28·29) 전부 Enterprise. 최근 21일 완료 주문 중 장부 줄이 생긴 것: 8번 155/1177 · 10번 0/48 · 28번 0/403 · 29번 0/205.
- 메뉴에 레시피·재료가 연결된 수: 8번 77/112 · 10·28·29 번 0. 8번 레시피 재료 줄 483 중 472 가 재고 0.
- 최소재고 입력 0건(4매장 전부). 원가 없는 재료 10번 53 · 8번 2 · 29번 2.
- 완료→취소 기록: 8번 26건 · 10번 9건 · 16번 2건. 완료→served 되돌림: 8번 4 · 10번 6 · 16번 10 · 29번 1. 이미 두 번 차감된 주문 0건, 차감 뒤 취소 2건(8번).
- 레시피 yield≠1: 브랜드2 에 3개(2kg·0.02 portion·350g), 메뉴 연결된 것 0. 레시피 줄 단위≠재료 단위 0건.
- 실사·폐기는 고객 사용 거의 없음(폐기 마지막 06-24, 실사 08-20).
- 발주: 제출·미결제 134 · 받음+결제 186 · 받음+미결제 82.

## D. 기계적 제약
- 운영 배포·운영 DB 쓰기 없음(개발서버까지). 작업트리에 다른 방 미커밋 약 175개(예: routes/purchase-orders-crud.js, restaurants-ingredients.js, supplier-directory.js, health-check.js, docs/TRADE_STRUCTURE.md) — 덮어쓰지 않음, 내 조각만 커밋.
- 🔒 인쇄 보호파일 8개(orders-crud.js 포함)는 Irene 명시 승인 전 무접촉. KDS 단계 로직 동일.
- docs/TRADE_STRUCTURE.md · docs/DECISIONS.md 우선.
- 확인 못 함: 스테이징된 화면 전수(브라우저로는 아직 안 밟음), 브랜드·공급업체 쪽 여정.

---
# 2회차 검증용 사실 (2026-12-29 · 팀원 기록 · 방 a3b8b13e)

## 구현에서 판정문과 갈린 곳 / 덧붙은 곳
- M1: 주문 행을 잠근 뒤 «이미 차감했나» 는 **잠금 없는 조회**로 본다(FOR UPDATE 로 하면 빈 구간 잠금끼리 교착이 나서). 주문 행 잠금이 순서를 세운다.
- M6: `cup` 을 «몇 개» 단위로 분류(SERVING_YIELD_UNITS 9개). 무게·부피는 나누지 않음.
- M5: 레시피 줄 단위가 재료 단위로 환산되지 않으면 400.
- M7: 화면·API 의 «10.00» 모양은 모델 getter(stockQtyColumn)로 유지, 16칸 DECIMAL(12,4). dev DB 에는 적용됨, 운영은 배포 때(`deploy` 등록).
- M8: 같은 발주 동시 호출은 `GET_LOCK('trade_invoice_po_<id>',20)` 을 고정 연결로 잡음 → 잡는 동안 연결 1개를 더 쓴다.
- M9: 레시피 삭제 409 `IN_USE_BY_MENUS`, `?confirm_unlink=1` 로 진행. 재료 삭제 게이트는 있던 공용 함수를 재사용.
- 도중에 찾은 버그: 매장 레시피 수정이 `recipe_category_id` 를 저장하지 않던 것 → 저장.
- 거절된 저장이 조용히 지나가던 화면(재고·실사·재료 삭제·브랜드 레시피 삭제)에 안내창.
- M11 에서 고친 것(판정문에 항목 이름은 없음, «뻔한 버그» 로 보고 고침):
  1. 새 매장은 재료 분류 0개인데 분류가 필수라 첫 재료를 못 만들었음 → 분류 0개일 때만 분류 없이 저장 가능 + 안내.
  2. 실사 화면 차이 부호: 저장값은 «기대−실측»(+ = 모자람)인데 화면이 그대로 «+1.00» 초록으로 보여 줬음 → 화면만 «−0.50» 빨강/남으면 + 초록. **저장값·보고서 무변경.** 이력의 «Loss» 도 남은 경우 «Gain».
  3. 실사 화면 영어 고정 글(단추·확인창·이력) 19개 4언어.
  4. 실사 묶음 제목이 모두 «other» → 매장이 만든 분류 이름(조회 4곳에 ingredientCategory 추가).
  5. 발주 대기 머리줄 단추 2줄일 때 위가 잘림(1360px) → 높이 자동. 빈 화면 글에 주소 «/pos/purchase-orders» 가 그대로 → 문장으로.
  6. 레시피 이미지 칸 «Upload an image for your logo» 삭제.
  7. «프린터 미지정» 알림 왼쪽 절반이 둘째 메뉴 칸 뒤에 숨음 → 둘째 칸 오른쪽부터(PrinterSetupGapBanner.tsx · 🔒 8파일 아님).
- 시험 중 알게 된 것(고치지 않음): `PATCH /orders/:id` 로 완료하면 차감 0(🔒 orders-crud.js, 실제 화면은 전부 /status) · 재고 화면 재고목록 표가 1360px 에서 오른쪽 단추가 잘림(가로 스크롤) · 주소로만 가는 옛 화면 `/restaurant/:id/suppliers` 가 남아 있음(메뉴는 /pos/suppliers).
- 실브라우저 한 줄 확인(PC, 새 매장): 분류→재료→같은 이름 409 안내→−5 입력 거절 안내→재고 10→공급업체·상품→장바구니→발주 대기→보냄→받음(+5000 g)→레시피(10인분 RM8.00, 1인분 RM0.80)→재료 삭제 거절 안내→메뉴 연결→판매 3접시(10인분·2kg → 0.60 kg 차감, 3.50→2.90)→이력→실사(10→9.5, −0.50, RM2.00)→레시피 삭제 2차 확인창. 폰 390px: 8화면 가로 넘침 0. 공급업체(데모 20): 접수→출고→취소, 재고 120 → 120. 페이지 오류 0.
  - 메뉴·판매·공급업체 등록은 API 로 넣고 화면으로 확인(그 입력 화면을 직접 채우지는 않음). 브랜드 쪽 화면은 이번에 누르지 않음 = 확인 못 함.

## 기계 검사 (2026-12-29 최종 코드)
- verify-all --full: 26개 중 24 통과(health-check 전체·인쇄 라우트·보호파일·디자인·타입·i18n·인스펙션·실브라우저 전 역할 sweep 855초 포함). 실패 2:
  - timezone: 입력 안내 숫자에 쓴 toLocaleString 2곳 오인 → 직접 쉼표 찍기로 바꾸고 단독 재실행 통과(그 뒤 백엔드 1파일 `utils/stockInput.js` 만 바뀜, 화면 번들 무변경).
  - deploy-ready: 이번 배포의 기록 파일(releases/…json) 없음 — 배포 준비 때 만드는 파일, 이 일의 코드 문제 아님. 그대로 둠.
- 고장주입 7/7 잡힘(health-check «유료 점검 ①~④»).
- check-sensitive-diff: 게이트 대상(①②③⑤) — ⑤(middleware/auth.js·managerWriteGate.js·server.js)와 .claude/hooks·verify-all.js·suppliers.js·InquiryAutomationAction 등은 **다른 방의 미커밋 변경**.
- 이 방 파일 목록: 방 임시 폴더의 comm 결과 — 이 방만의 파일 57개 + 같이 고친 파일 8개(TRADE_STRUCTURE.md·health-check.js·migrations.registry.json·models/Product.js·purchase-orders-crud.js·restaurants-ingredients.js·menu.js·MenuManagementPage.tsx). 고치기 전 사본: /home/irene/.claude/jobs/a3b8b13e/tmp/base/ (diff 로 이 방 조각만 볼 수 있음).
- 마지막 여정 스크립트 출력: /home/irene/.claude/jobs/a3b8b13e/tmp/journey-final.log
