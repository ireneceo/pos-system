# 사실 묶음 — 매니저 «보기만» 2차 (작업방 5d9f8b39 · 2026-12-31)

## 맡긴 말 (상황판 · Irene «권고대로» 로 이어진 일)
- «매니저 «보기만» 2차 — 저장 단추 숨기기 · 매장 쪽 저장도 메뉴 권한 따르게»
- ① 보기만인 메뉴에서 추가·수정·삭제·저장 단추를 숨긴다. 매장 관리자와 같이 쓰는 화면은 브랜드 매니저일 때만. 인쇄 보호 파일은 건드리지 않는다.
- ② 매장 쪽 저장(매장 설정·예약·멤버십·가져오기·현금)을 management 묶음으로. 인쇄 길 5개는 그대로.
- 1차 판정문 `.claude/fable-gate-20261230-manager-view-edit.md` (커밋 5733bdb96)

## 바뀐 것 (미커밋)
- 서버 표 `dev-backend/utils/managerRouteMap.js`: store·reservations·membership·customers·import·cash·ai-serving = MGMT. store 밑 printer-setup-device·printer-station-seed·printer-emergency = pass. membership/points/calculate-discount·import/preview = read. 인쇄 길 5개 pass 유지. customers·ai-serving 은 맡긴 글에 이름이 없던 것인데 같이 옮겼다.
- 시험 `dev-backend/tests/manager-route-map.test.js` · `dev-backend/scripts/health-check.js`(④-2 · 이 파일엔 다른 방 변경도 섞임)
- 화면: `useManagerAccess` 의 canEdit/canEditAny 로 단추·입력칸을 감쌈 — `git diff -- dev-frontend/src` 에서 useManagerAccess 를 쓰는 파일(약 60개) + `components/Settings/SellerShopLinkCard.tsx` · `pages/IncomingOrders/sellerOrderActions.ts`. useManagerAccess 는 Brand Manager 가 아니면 늘 true.
- e2e `dev-frontend/e2e/brand-manager-view-only.spec.js`(고침) · `brand-manager-view-only-buttons.spec.js`(새)
- 문서 `docs/ROLES_AND_PERMISSIONS.md` §3 · 화면 버전 6.59
- 작업트리에는 다른 방의 미커밋 변경(약 60파일 — NewPurchaseOrderPage 의 장바구니 줄 거르기, ConnectSellerModal, OwnerApprovalRulesPanel, purchase-orders-crud, server.js 등)이 같이 있다. 이 방 것이 아니다.

## 실측
- 운영 권한 분포(읽기 전용): management 없이 매장 쪽 저장을 하던 매니저 0명.
- jest manager-route-map + brand-manager-hat-permissions 62/62. 고장주입: `/api/store` 를 pass 로 → «PUT /api/store/settings» 1건 실패 → 되돌림.
- health-check security 176/176 (매장 쪽 7길 × 끔/보기만/수정까지 · 인쇄 길 2 · 매장 관리자 무접촉 실호출 포함)
- verify-all --full 25/26. 실패 1 = 배포 준비(배포 기록의 화면 버전 6.57 ≠ 6.59 — 배포 준비 때 새 기록). health-check 전체 · 인쇄 라우트 가드 · mount sweep 8역할 · 타입 · 디자인 · i18n 통과.
- print-guard 8/8 변경 없음.
- e2e 전수: 데모 브랜드에 붙인 임시 is_test 매니저 둘(보기만 전부 / 수정까지 전부)로 메뉴 화면·탭 40여 개 + 발주 상세(상태마다) + 계약 상세(단계마다 · 접힌 절 펼침)를 열어 보이는 단추 이름과 열린 입력칸을 비교. 누르지 않는다.
  - 새 전수 시험 + 기존 시험(5건) 3번 연속 5/5 (재시도 0 · 요청 한도 15분 5,000 이 모자라면 풀릴 때까지 기다린 뒤 돌림 — 기다리지 않고 이어 돌린 앞선 3번째는 한도 0 으로 로그인 화면에 튕겨 실패했다). 보기만에서 저장 단추 0 · 계약 상세와 메일 발송 설정의 열린 칸 0.
  - 고장주입: «보기만» 계정에 products 수정 권한을 주고 돌리면 상품·재고·발주 화면 17곳의 단추 이름을 대며 실패.
  - 이 시험이 도중에 찾아 고친 빠짐: 분류 순서 바꾸기 5화면 · 상품 화면 Create link · 계약 할 일 추가 칸과 필수 표시 · 알림 설정의 메일 발송 설정과 가져오기.

## 확인 못 한 것·남겨 둔 것
- 수정 창 안쪽(창을 여는 단추를 숨겼으므로 열 수 없음)은 재지 않았다.
- 매니저가 주소를 직접 쳐서 여는 매장 화면(`/restaurant/:id/…`)에서는 단추가 그대로 보인다. 누르면 서버가 막고 안내 창이 뜬다. 매니저 메뉴에 그 화면으로 가는 링크는 없다.
- 폰 크기 전수는 안 했다(기존 시험 390 1화면만). 운영 화면은 확인하지 않았다.
