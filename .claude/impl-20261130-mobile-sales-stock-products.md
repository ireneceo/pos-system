# 구현 사실 — 폰 화면 재설계 (판매 주문 · 재고 · 상품) [Claude Code · 작업방 26b8943c · 2026-11-30]

설계: `.claude/fable-design-20261130-mobile-sales-stock-products.md` (Fable)
측정 사진·숫자: `/home/irene/.claude/jobs/26b8943c/tmp/after3/` (result.json · *.png) · 상세 창 `/home/irene/.claude/jobs/26b8943c/tmp/after2/detail-*.png` · 스크립트 `tmp/measure.js` `tmp/detail.js` `tmp/flow.js` `tmp/pctext.js`

## 바뀐 파일 (프론트만 · 서버·DB 0)
새 파일
- `dev-frontend/src/hooks/useIsPhone.ts`
- `dev-frontend/src/components/UI/MobileListCard.tsx` (카드 + 꼬리표·줄 조각)
- `dev-frontend/src/components/UI/FilterSheetButton.tsx`
- `dev-frontend/src/components/UI/MobileControls.tsx` (MobilePill · MobileSegment · MobileLineButton — design-guard 가 페이지 안 styled.button 을 잡아 공용으로 옮김)
- `dev-frontend/src/pages/IncomingOrders/sellerOrderActions.ts` + `.test.ts` (jest 41/41, 폴더 전체)
- `dev-frontend/src/pages/IncomingOrders/IncomingOrdersPhoneList.tsx`
고친 파일
- `components/UI/OverflowMenu.tsx` — `description`·`presentation:'sheet'`·`sheetTitle`·`closeLabel`·`triggerLabel` 추가. 기본값 dropdown 그대로(Floor Plan·POS 무접촉)
- `components/UI/Modal.tsx` — `phoneFullScreen` 선택 속성(기본 꺼짐) 추가. 켠 창은 판매 주문 상세 창 하나
- `pages/IncomingOrders/IncomingOrdersView.tsx` — 폰 머리줄·검색+Filters·카드 목록·상세 창(폰 한 줄 버튼·한 상자 요약·반품/환불 위로·품목 줄·끝난 주문 배송 기록 접힘). PC 목록 줄·PC 상세 창 아래 버튼을 `sellerOrderButtons` 로 그림
- `pages/IncomingOrders/IncomingOrdersBoard.tsx` — 폰 칸 고르기 줄 + 카드 경고 꼬리표 1개
- `components/Inventory/sections/StockListSection.tsx` — 폰 카드·Filters 창·발주 누름 함수 하나로(표·카드 같은 함수)
- `components/Inventory/sections/ForesightPanel.tsx` — 폰: 설명 접힘·숫자 칸 한 줄
- `components/Inventory/InventoryManager.tsx` — 폰 머리줄 한 줄(제목 + PAR)
- `pages/BrandProductManagement/BrandProductsTab.tsx` — 폰 카드·Filters 창·수정 창 이름/SKU 줄 공용 FormRow(≤640 한 칸)·폰 저장 줄 아래 고정
- `components/Settings/SellerShopLinkCard.tsx` — 폰 접힌 상자 한 줄(이 부품을 쓰는 4화면 공통)
- i18n en·ko·zh·ms: supplier(orders.*) · common(mobileList.*) · inventory(foresight·reorderAt·phone) · brand(productsTab.phoneAdd/phoneMore)

## 설계와 다르게 한 것 (측정 기준을 맞추려고)
1. 판매 주문 폰 머리줄: 제목 · Board｜List · 소리 · «+»(글자 없는 44px, 읽기 이름 «Add order») 를 **한 줄**에. 설계는 2줄(제목+소리+«+ Add order» / 아래 Board｜List). 2줄이면 첫 주문이 424px(기준 340).
2. 판매 주문 목록 위: «Needs attention (n)» 꼬리표 오른쪽 한 칸 = 재고 부족이 있으면 «n orders short on stock ›», 없으면 «Total RM … ▾». 재고 부족이 보일 때 통계 5개는 **Filters 창 맨 위**로.
3. 지금 할 일이 없는 주문 카드의 ⋯ 는 요약 둘째 줄 오른쪽이 아니라 **펼친 곳 버튼 줄**(Details · Print · ⋯). 요약 오른쪽에 두면 구매자 이름이 «FOODCOURT CENT…» 로 잘림.
4. 재고 숫자 칸: 3칸 + «곧 부족» 한 줄 → **4칸 한 줄**(Out · Order now · Running low · No number). 설명 «n need a supplier link» 는 «How this works ▾» 안으로.
5. 재고 «+ Add stock»: 목록 제목 줄 오른쪽 → **검색 줄 오른쪽 «+»**(읽기 이름 «Add General Stock»).
6. 재고 카드: 기준 없는 품목은 «No reorder number» 꼬리표 + «Set» 링크를 **한 꼬리표**로(두 개면 «No supplier» 가 셋째 줄로 밀려 121px).
7. 상품 카드: 판매 켜기/끄기는 요약 **셋째 줄 오른쪽**(설계대로), ⋯(Edit·Copy·Delete)는 **펼친 곳**(Edit 옆). 이름은 **1줄**(2줄이면 107px). 28자 넘는 이름은 펼친 곳 첫 줄에 전체.
8. 상세 창 «Review return»·«Refund»: 목록 카드에서 누르면 상세 창을 열고 그 칸으로 굴림. 상세 창 안에서 누르면 그 칸으로 굴림.
9. 공용 부품 4개 외에 `MobileControls.tsx` 1개 더(위 이유).

## 실측 — 390×844 (개발서버 · 데모 Brand General · 빌드 4회차 전 3회차 번들, 4회차는 상품 저장 줄 고정만)
| 화면 | 첫 건 위치(기준) | 접힌 카드 높이(기준) | 첫 화면 건수(기준) | 가로 밀림 |
|---|---|---|---|---|
| 판매 주문 | 322 (≤340) | 88 / 144(버튼 줄) (≤110 / ≤150) | 4 (≥3) | 0 |
| 재고 | 461 (≤480) | 71~90 (≤100) | 4 (≥3) | 0 |
| 상품 | 328 (≤330) | 71~88 (≤100) | 5 (≥4) | 0 |
- 상세 창(주문 3개): 화면 전체 390×844 · 아래 버튼 줄 61px (≤80) · 품목 시작 169/190px, 반품 있는 주문은 반품 칸 다음 345px · 가로 밀림 0
- 새로 만든 부분 누름 크기 44 미만: 검색칸 43px(공용 SearchInput 높이 그대로) 1종 · 12px 미만 글씨 0
- 펼친 카드도 가로 밀림 0 · ⋯ 목록: 결제된 주문의 «Correct quantities» 아래 이유 글 «This order has been paid — reverse the payment…», «Cancel order» 아래 «Approve or reject the pending return request first.» 보임
- 상태별 카드 버튼(실데이터 17건): 반품 신청→Review return · 환불 줄 돈→Refund · 새 주문→Confirm · 확정→Start Delivery(=ship 키 영어 번역) · 완료→버튼 없음 · 승인 대기→버튼 없음·주황 띠·꼬리표 1개(중복 제거) · 재고 부족→빨강 띠
- 보드: 칸 고르기 «New 4 · Preparing 1 · Ready to ship 1 · Shipped 0», 한 칸만 보임, Preparing 누르면 그 칸만 · 경고 꼬리표 2개
- 같은 부품 화면: 공급업체 주문 322px·3건 · 매장 재고(38) 471px·4건·71~90px · 푸드코트 주문은 데모 주문 0건(빈 목록 · 크래시 0)
- 상품 수정 창: 첫 줄 한 칸(342px) · 가로 밀림 0 · 저장 줄 아래 고정은 4회차 빌드(측정 안 함)
- 콘솔 오류·페이지 오류 0

## 반증
- `useIsPhone` 을 강제로 false(matchMedia 가로채기)로 같은 측정 → 세 화면 카드 0개(기준 실패) → 측정기가 폰 동작에 붙어 있음

## PC·태블릿 대조 (1366 · 1024 · 769 · 같은 로그인)
- 판매 주문·재고·상품 본문 글자: 바뀐 것은 **이 시험이 만든 주문 1건 줄 + 그 때문의 통계·재고 숫자**뿐(Total RM 522.60→541.60 · 밀가루 −1000→−1500 · 제안 20→21). 목록 버튼 글자·순서 차이 0. 상품은 차이 0
- 상세 창 아래 버튼 대조는 잡은 글자가 앱 전체 버튼까지 섞여 판정 못 함 — **확인 못 함**(설계상 늘어나는 것: Reject · Edit items · Record dispatch · Edit tracking · Mark complete)

## 동작 실호출 (데모 매장 38 · [확인용] 주문 92549 «PO-R38-20261130-001» — 남겨 둠)
- 폰 카드 «Confirm» → 확인 창 → confirmed ✓ · «Start Delivery» → 보내기 창(운송사 «[확인용] Own van») → shipped → «Delivered» → delivered ✓ (서버 조회로 확인)
- 재고 카드 «Receive» → Receive Stock 창 열림(저장 안 함 — 핸들러는 기존 그대로)
- 상품 켜기/끄기 1번 → 꺼짐(«Active only» 라 목록에서 빠짐) → API 로 원래대로 켬 ✓

## 기계 게이트
- verify-all --full **24/24** (실브라우저 mount sweep 8역할 크래시 0 · health-check 전체 · 인쇄 라우트 · i18n · 타입 신규 0 · design-guard 신규 0 · TDZ · 죽은 핸들러)
- check-print-guard 8/8 변경 0 · 빌드 경고 3건은 이전부터 있던 것(내 파일 아님)
- check-sensitive-diff: «FABLE 게이트 대상» — 원인은 이전 방들이 커밋한 invoices-*.js·health-check·invoice-soa(지난 운영 배포 이후 누적). **이번 변경 파일은 전부 «일반»**
