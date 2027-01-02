# 정책 결정 목록 — PurpleHere (COLLAB_GUARD_PLAN.md 4단계 · 2026-12-16 시작)

> 갈림길에서 **고른 것만** 적는다(살아 있는 것 50개 안쪽 · 모든 고침을 적지 않음). 근거(날짜·원문)가 작업기록·git log·규칙 문서·메모리에 있는 것만.
> 새 지시가 아래 «살아 있음» 항목과 반대이면 **고치기 전에 먼저 짚는다** — «N번 결정(날짜·정한 사람)과 반대입니다».
>   옛 결정을 알고 바꾸는 지시가 분명하면 그대로 진행하고, 같은 커밋에서 옛 항목 상태를 «바뀜→새 번호» 로 고친다. 모르고 한 지시 같으면 ⏸ 질문 하나.
> 형식: 번호 · 날짜 · 정한 사람 · 결정 · 까닭 · 지키는 곳 · 상태 · 출처. 새 항목은 맨 아래에 다음 번호로.
> 출처의 «메모리» = `~/.claude/projects/-var-www/memory/<이름>.md`.

## 일하는 방식

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D1 | 2026-08-20 | Irene | Fable = 리더(설계·판정·제안), Opus = 팀원(구현·실측) · 보고 라인 Fable → Irene · 팀원은 Fable 에 사실만 넘김 | «너가 뭔데 fable에게 지시를 하는 거야?» · «넌 리더가 아니야» | CLAUDE.md §0 | 살아 있음 | CLAUDE.md §0 · 메모리 feedback_fable_leads_opus_executes |
| D2 | 2026-10-08 | Irene | Fable 은 공용 기준(되돌리기 어렵거나 기계로 못 가르는 판단)에만 · Irene 질문엔 필요한 곳만 «Fable 권고», 나머지는 «Opus 의견» | «fable 쓸데없이 쓰지 마»(09-11) · «필요없는 곳은 괜찮아. 오퍼스 의견이라고 붙이고» | CLAUDE.md «🎯 Fable 언제 부르나» · ~/dev-server/FABLE.md | 살아 있음 | CLAUDE.md §0 · 메모리 feedback_fable_call_criteria |
| D3 | 2026-08-20 | Irene | 민감 변경(돈·보안·운영 DB 마이그·🔒 보호파일·새 구조)은 Fable 통과 마커 없이 완료로 끝나지 못하게 정지 훅이 막는다 | 무검증 완료 선언 반복 | `.claude/hooks/fable-gate.sh` · `dev-backend/scripts/fable-gate.js` · `check-sensitive-diff.js` | 살아 있음 | CLAUDE.md «🚧 Fable 게이트 정지 훅» |
| D4 | 2026-04-15 | Irene | 운영 배포는 Irene 지시(상황판 배포 버튼·/배포·정기 점검)로만 · 일하는 방은 배포를 묻지 않고 «다음 배포 때» 한 줄 | «배포는 나만이야»(04-15) · «자꾸 배포하는 거 묻게 하지 마»(10-11) | CLAUDE.md «배포 규칙» · ~/.claude/CLAUDE.md 4 | 살아 있음 | 메모리 feedback_deploy_only_irene · feedback_morning_check_auto_deploy |
| D5 | 2026-09-06 | Irene | 프론트가 걸린 일은 코드 확정 → 빌드 1회 → verify-all --full 1회 · SW 버전은 마지막에 | «왜 이렇게 오래 걸려? 문제 해결해» — 빌드 5번·검증 2번으로 30분+ | CLAUDE.md «⏱️ 빌드 1회 · sweep 1회» | 살아 있음 | 메모리 feedback_frontend_build_once |
| D6 | 2026-06-02 | Irene | 지목한 것만 최소 범위로 고친다 — 인접·전체 쓸어 바꾸기 금지 | «다크에서만 활성 글자 흰색» 요청에 전 모드를 바꿔 디자인을 망침 | 규칙(기계 장치 없음) | 살아 있음 | 메모리 feedback_minimal_scoped_change · feedback_change_only_what_was_asked |
| D7 | 2026-07-01 | Irene | 새 요청은 이미 구현됐는지 코드로 먼저 확인하고 갭만 고친다 | «전에 너가 한거야. 한거 체크 안하고 또하진 마» | 규칙 | 살아 있음 | 메모리 feedback_check_existing_before_redo |
| D8 | 2026-12-05 | Irene | 통계·화면 «어떻게 보일지» 선택지를 Irene 에게 A/B/C 로 묻지 않는다 — 뻔하면 하고, 판단이 필요하면 Fable | 브랜드 매출 «카테고리별» 표시를 A/B/C 로 물었다가 지적 | 규칙 | 살아 있음 | 메모리 feedback_report_display_choice_goes_to_fable |

## 🔒 인쇄 · KDS

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D9 | 2026-06-30 | Irene(운영 확정 SW4.50) | 주방 인쇄 = POS1 폴러 단일 경로 · 주문 1개 = 주인 1명 · 하이브리드 다이렉트·capped 히트비트·통합 claim 재도입 금지 | 다이렉트 vs 폴러 다툼이 이중·3장·누락의 뿌리 | `dev-frontend/src/utils/hybridKitchenPrint.ts`(`__ENABLE_HYBRID_DIRECT`) · `hooks/useAutoPrintPoller.ts` · `check-print-guard.js` | 살아 있음 | CLAUDE.md «🔒🔒 주방인쇄 구조» · 메모리 reference_print_single_poller_architecture |
| D10 | 2026-05-29 | Irene | 인쇄 보호파일 8개는 인쇄 무관 작업에서 열지도 않는다 · 인쇄 동작 변경은 Irene 승인 + 실프린터 확인 뒤에만(`--bless`) | 매장 인쇄 = 영업 생명선 · 4일치 장애 악화 | `dev-backend/scripts/check-print-guard.js` · `print-guard.manifest.json` · 배포 게이트 | 살아 있음 | CLAUDE.md «🔒🔒 인쇄 코드 보호» |
| D11 | 2026-05-29 | Irene | KDS = 표시 전용(자동 인쇄 안 함) | KDS 도 인쇄하면 티켓 2장 | `KitchenDisplayPage.tsx`(보호파일) | 살아 있음 | CLAUDE.md 인쇄 절대규칙 5 |
| D12 | 2026-06-25 | Irene | 소켓은 폴링 위 가속으로만 — 소켓으로 폴링을 대체·제거 금지 | 매장에서 소켓이 자주 끊겨 소켓만 믿으면 티켓 분실 | `useAutoPrintPoller.ts` · `MainLayout.tsx _printPollFn` | 살아 있음 | CLAUDE.md «확정된 인쇄 구조 (2026-06-25)» 2 |
| D13 | 2026-06-25 | Irene | 프린터 설정은 레스토랑 관리자·System Admin 만 바꾼다(비상모드만 직원 예외) · 설정 wipe 자물쇠 3개 유지 | thefire 설정 미로드 자동저장이 주방 프린터 마스터를 끔 | 프론트 로드가드 · settingsGuard · store.js RA 게이트 | 살아 있음 | CLAUDE.md 같은 절 4 · 메모리 project_printer_settings_wipe_locks |
| D14 | 2026-06-25 | Irene | 인쇄 변경은 관련 수정을 묶어 매장 실프린터 시험을 1회로 끝낸다 | «한 번에 하나» 를 빌미로 매장 왕복 반복 | 규칙 | 살아 있음 | CLAUDE.md 같은 절 5 |
| D15 | 2026-05-29 | Irene | `printer-availability` 게이트(qzHasPrinter) 재도입 금지 | 수동 인쇄까지 막은 사고 | `billPrint.js`(보호파일) | 살아 있음 | CLAUDE.md 인쇄 절대규칙 5 |
| D16 | 2026-06-24 | Irene(재확인) | KDS All 탭 Ready = 주문 전체 완료분만 · 주방 탭 Ready = 그 주방 몫 — 정상 설계 · 이 범위 요청은 실측·설명·Irene 재확인 뒤에만 고친다 | «All Ready 비었다» 를 바로 고쳤으면 정상 동작을 망칠 뻔 | `KitchenDisplayPage.tsx`(보호파일 지문) · docs/KITCHEN_DISPLAY_RULES.md | 살아 있음 | CLAUDE.md «🔒🔒 KDS 단계» · 메모리 feedback_kds_stage_logic_caution |
| D72 | 2026-12-28 | Irene | 인쇄 서명 주소(`/api/qz-tray/sign`)는 «지켜보기»(전부 서명 + 기록만)로 먼저 내보내고, 운영 기록 3~5일이 깨끗하면 Irene 승인 뒤 «막기» 를 켠다 — 종이 확인 없이. 막기에서도 데모·빠른 로그인 계정은 서명을 받는다 | Irene 2개월 한국 체류로 매장 종이 시험 불가 · 지금은 로그인 없이 아무 글이나 서명 | `.env QZ_SIGN_MODE`(글자 그대로 `block` 만 막기) · health-check «인쇄 프로그램 서명» · `scripts/qz-sign-watch-report.js` | 살아 있음 | `.claude/fable-design-20261228-qz-sign-watch.md` |

## 디자인 · 화면

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D17 | 2026-06-21 | Irene | RA(레스토랑 관리자) 화면 = 디자인 기준 · 공용 컴포넌트 의무 · danger 빨강 #EF4444(#FF6B6B 는 LiveOrders 단계 버튼 전용) · 대시보드 아이콘 = 기하 글리프(이모지·lucide 아님) | 가이드가 애매해 안 지켜짐 · danger 빨강 오변경 | `dev-backend/scripts/check-design-guard.js`(배포 게이트) | 살아 있음 | CLAUDE.md «🎨 디자인 단일 기준» · 메모리 reference_ra_design_standard |
| D18 | 2026-05-17 | Irene | 모달·팝업은 표준 컴포넌트(`components/UI/Modal`·`ConfirmModal`)만 — 자체 styled overlay 금지 | AllSuppliersView 에서 4번 반복 | check-design-guard · 규칙 | 살아 있음 | 메모리 feedback_standard_modal_components |
| D19 | 2026-07-01 | Irene | POS 컨트롤은 늘 같은 자리 — 0 이어도 자리 지키고 숫자·비활성만 바뀜 | «있다 없다 하면 헷갈려» | 규칙 | 살아 있음 | 메모리 feedback_pos_ui_persistent_controls |
| D20 | 2026-10-23 | Irene | 화면에 그대로 보이는 시험 이름(직원·휴일 등)엔 한글 «[확인용]» 을 달지 않는다 — «[확인용]» 은 주문·청구서만 | 영어 화면에 한글이 뜸 | `utils/checkDataTag.js` · 규칙 | 살아 있음 | 메모리 feedback_check_tag_english_screens |
| D21 | 2026-10-01 | Irene | 기계가 바뀌는 값(단말기 IP 등)은 시스템이 자동으로 찾는다 — 매장에 «고정하세요» 금지 | «기계는 자동으로 바뀐다는데? 왜 너는 이렇게 말하는 거야?» | 규칙 | 살아 있음 | 메모리 feedback_auto_over_manual_setup |

## DB · 구조

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D22 | 2026-08-30 | Irene(원인 확정 뒤 규칙화) | ENUM 마이그는 expand-only — 현재 정의를 읽어 부족한 값만 더한다 · dev 값이 운영에 없으면 배포 차단 | sprint6 하드코딩 목록이 `pending_approval` 을 3배포 연속 지움 | `dev-backend/scripts/lib/enumExpand.js` · `check-enum-parity.js` | 살아 있음 | CLAUDE.md «DB 스키마 변경» · 메모리 reference_enum_expand_only |
| D23 | 2026-09-04 | Irene | 재료·상품·가격에 새 목록·테이블·자동 복제 경로를 만들지 않는다 — 필요하면 docs/TRADE_STRUCTURE.md 먼저 고치고 Fable 판정 | «재료» 를 네 번 새로 지어 레시피와 발주·재고가 갈라짐 | docs/TRADE_STRUCTURE.md · 인스펙션 `ingredient-unification`(배포 게이트) | 살아 있음 | CLAUDE.md «🔴 기존 개념에 새 목록·경로» |
| D24 | 2026-12-15 | Irene(Fable 판정) | 매장(RA)에서 «메뉴 자체가 재고» 길을 닫는다 — 매장 메뉴는 발주·재고 대상 아님(브랜드는 그대로) | «레스토랑관리자는 프로덕트(메뉴)가 발주대상·재고대상이 될 수 없는데 왜 나와?» | `routes/purchase-orders-crud.js`(400 MENU_NOT_STOCK_ITEM) · `services/restaurantCatalogLink.js` · `utils/poAmend.js`(발주 수정·판매자 주문 추가) · health inventory | 살아 있음 · D25 를 바꿈 | session-state 작업방 8d9b6959 · `.claude/fable-design-20261215-ra-menu-not-stock.md` |
| D25 | 2026-09-01 | Irene·Fable | 레시피 없는 메뉴는 그 자체가 재고아이템 | 발주 화면에 메뉴를 섞어 보여 줌 | docs/PURCHASE_ORDER_SYSTEM.md §5 Q1 | 바뀜→D24(매장 쪽만) | session-state 작업방 8d9b6959 |
| D26 | 2026-12-12 | Irene(Fable 설계) | 재고 g · 공급업체 kg 은 정상 구조 — 공급업체 1곳이면 화면만 공급업체 기준으로 보이고 저장값은 백필하지 않는다 | 재고 단위를 kg 로 바꾸면 레시피 차감이 1000배 틀림 | `dev-frontend/src/utils/unitConversion.ts buyBasisOf` · docs/TRADE_STRUCTURE.md §2-2 | 살아 있음 | 메모리 reference_supplier_basis_display |

## 발주 · 청구

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D27 | 2026-09-18 | Irene | 발주 대기(staging) = 아직 안 보낸 초안만 · «받을 게 N건» 목록 다시 두지 않음 | «이게 왜 여기 남아? … 그냥 오더히스토리에 들어가면 되는 건데» | 발주 대기 화면 · 초안을 `RECEIVABLE_STATUSES` 에 넣지 않음 | 살아 있음 | 메모리 reference_po_staging_is_unsent_only |
| D28 | 2026-11-10 | Irene | 재고 화면 발주는 발주 대기 초안에만 담는다(바로 보내지 않음) | 판매자에게 나가는 곳은 발주 대기 Submit 하나 | components/Inventory · health «재고 화면 발주 K1~K3» | 살아 있음 | 메모리 reference_stock_order_goes_to_staging |
| D29 | 2026-10-01 | Irene | 수령 처리는 매장(고객)이 할 일 · 판매자가 배송 완료했으면 실무상 끝 — Irene 할 일·«할 일» 목록에 두지 않음 | «수령처리를 내가 어떻게 해? 고객이 하는 거지» | 규칙 · D30 | 살아 있음 | 메모리 feedback_receive_is_customer_action |
| D30 | 2026-12-14 | Irene(Fable gate) | «할 일» 목록 = 처리할 업무만 — 공지·문의·받을 배송 빼고, 다 보낸 주문은 판매자 할 일에서 빠짐 | «우리가 배송을 했으면 완료라고, 고객이 받고 안받고는 우리랑 상관없어» | `services/todos/kinds.js` · `utils/sellerVisibility.sellerShipTodoConds` | 살아 있음 | session-state 작업방 b8d2fd1e |
| D31 | 2026-09-30 | Irene | 월 정산서(SOA)엔 판매자가 확정한 주문이 전부 들어간다(입고·배송 단계로 빼지 않음) | 확정 주문이 정산서에서 빠짐 | `services/soaScheduler.js issueMissingTradeInvoices` | 살아 있음 | 메모리 feedback_soa_includes_all_confirmed_orders |
| D32 | 2026-11-29 | Irene | 정산서 묶음 = 거래 청구서 + 브랜드·푸드코트 손 청구서(manual) | «별도로 넣은 인보이스도 SOA로 묶여야 하는데 왜 안되는 거야?» | `dev-backend/utils/payViaSoa.js` | 살아 있음 | 메모리 reference_soa_bundle_kinds |
| D33 | 2026-11-02 | Irene·Fable | 직영점 «결제 필요 없음» = 결제조건 `terms:'INTERNAL'` — 새 매장 플래그·청구서 상태를 만들지 않음 | 새 상태는 10곳+ 파급 | `dev-backend/utils/paymentTerms.js isInternalSettlement` | 살아 있음 | 메모리 reference_direct_store_internal_settlement |
| D34 | 2026-10-22 | Irene | 정기 발주는 외부 구독 업체에 아무것도 보내지 않는다(기록만) · 이메일 자동 발송 재제안 금지 | 외부 업체 발송 위험 | createPurchaseOrderCore + submitDraftInTx 한 길 | 살아 있음 | 메모리 reference_standing_order_recurring_po |
| D61 | 2026-12-25 | Fable 설계(Irene «받은게 다를 수도 있어 … ui ux쉽게 fable이 검토해») | 수령 창은 **«받은 양» 하나만** 입력한다(남은 양이 미리 채워짐 · 모자란 양과 이유는 화면이 보여 줌 · 반품 자동 생성 없음). **외부(미가입) 공급업체 발주는 구매자가 받은 만큼으로 끝낼 수 있다** — 주문 수량·금액을 낮추고(원래 양은 이력에) «받음». 계정 있는 판매자 발주의 끝내기는 D63. 초과 수령은 계속 막음 | 옛 창은 «부족» 에 친 숫자를 못 받은 양으로 읽어 운영 주문 2건이 받은 양 0·일부로 멈춤 · 모자란 채 끝낼 길이 없었음 | `components/PurchaseOrders/ReceiveQuantitiesModal.tsx` · `services/poReceiveClose.js` · `utils/poAmend.js` buyerCloseShortMode · health-check «받은 양 다름» | 살아 있음(개발서버 · 미배포) | `.claude/fable-design-20261225-po-receive-different-qty.md` · 작업방 331e0ba3 |
| D62 | 2026-12-25 | Irene(«권고대로 진행해 줘» · Fable 권고) | 판매자가 일부만 배송하면 **남은 몫을 주문에서 떼어 낸다** — «나중에 보냄» = 이어진 주문(번호 뒤 `-B1`) 자동 생성, «못 보냄» = 이유 적고 뺌. 주문 1개 = 배송 1번 = 청구서 1장. 이어진 주문은 단가 그대로·배송비 0·오너 승인 다시 안 받음. **결제된 주문은 나누지 않고** 옛 방식(같은 주문에 남김). 2026-10-08 판정(«주문을 쪼개지 않는다 · 줄마다 보냄 표시만»)은 **바뀜→D62** | 10-08 방식은 실제로 1건만 쓰였고, 일부 배송 주문이 청구·자동 완료·«전부 받음» 에서 어긋남 | `dev-backend/services/poSplit.js` · `utils/poAmend.splitBlock` · health-check «일부 배송 나누기» 7건 | 살아 있음 | `.claude/fable-design-20261225-partial-delivery-split.md` |
| D63 | 2026-12-25 | Irene(답 «① 로 하되 셋으로 나눠» · 결제 전 청구서는 금액을 줄이는 것도 12-26 «권고대로» 확정) · 결제된 주문 처리는 Fable 권고 | **덜 받았을 때 끝내기 3갈래** — (가) 계정 있는 판매자(브랜드·푸드코트·가입 공급업체): 구매자가 «더 안 와요» → 판매자에게 확인 요청, 판매자가 «신고대로 반영» 해야 금액이 줄어듦(«그대로 둠» 은 사유 필수). (나) 재고는 금액 확인과 상관없이 받은 만큼 바로. (다) 계정 없는 외부 업체는 누르는 즉시 금액 반영(D61). 돈 방식은 반품과 같은 판정: **결제 전 = 주문·청구서·정산서를 줄임(수정 이력 남음) / 결제 후 = 청구서 그대로 + 돌려줄 돈 기록 / 결제 신고 중 = 잠금 / 다음 청구서 크레딧은 만들지 않음**. 판매자 무응답 규칙은 Irene 이 따로 정함(지금은 대기 + 알림 1통 + 할 일). 거래 청구서는 늘 주문량대로 나온다 — 2026-10-08 판정 Ⅱ-4(«받은 양으로 청구») **바뀜→D63** | 구매자 혼자 상대방 금액을 낮추지 않게 · 이미 낸 돈의 청구서는 증빙이라 고치지 않음 · 돈 길을 반품과 하나로 | `.claude/fable-design-20261225-po-short-seller-confirm.md` · `services/poShortClaim.js` · `utils/poAmend.js` | 살아 있음 | 작업방 331e0ba3 |
| D64 | 2026-12-26 | Fable 설계(Irene «직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.») | 발주할 때 선금 = **보내기에 결제를 얹는다**(«이미 결제함» 단추 하나 → 물건도 받았음 / 아직 안 받음). 승인 매장은 선금 신고 → 오너 승인 때 결제 기록. **오너는 선금만**(«수령은 매장 몫» 2026-10-05 유지) · 선금은 전액 기준 | 단추를 늘리면 또 못 찾음 · 승인 전 지출을 장부에 적지 않음 | `docs/PURCHASE_ORDER_SYSTEM.md` §H-1-b · `services/poPrepaid.js` | 살아 있음 |
| D67 | 2026-12-26 | Irene(Fable 재검토) | 외부 공급업체 가격 수정은 **앞으로의 발주에만** — 지난 발주·입고·재고 원가는 그때 값 그대로, 원가는 입고 때 바뀐다(원가 0 인 재료만 채움) | 가격표를 고치면 재고 금액이 바로 바뀌고 있었음(2026-09-05 «원가는 원래 공급업체 가격» 전파를 외부 업체 가격 수정에서만 바꿈 · 가입 공급업체·브랜드 상품은 종전대로) | `dev-backend/services/supplierPriceEdit.js` · health-check «공통 공급업체 가격 ⑤⑥⑦» | 살아 있음 | docs/SUPPLIER_CONTRACT_SYSTEM.md §H-5 |
| D68 | 2026-12-26 | Irene(①A · Fable 재검토) | 같은 주인 매장에 따로 있는 같은 업체는 **오너가 화면에서 눌러** 하나로 합친다 — 자동 병합 없음 · 상품은 이름+단위가 모두 같을 때만 · 가격만 다르면 최근 입고가 · 지난 기록은 안 지움 · 전부 성공 아니면 전부 취소 · 직전 백업 | 매장마다 한 번씩 고쳐야 하고 공유하면 두 장으로 보임 | `dev-backend/services/ownerSupplierMerge.js` · health-check «오너 공급업체 합치기» | 살아 있음 | 같은 문서 §H-5 |
| D69 | 2026-12-26 | Irene(②B) | 오너 공통 업체의 **상품 추가·가격 수정은 매장 관리자도** — 업체 이름·삭제·전체 끄기·상품 삭제는 오너만. 기록 필수 · 30% 이상이면 재확인 · 다른 매장에 영향이 가면 오너 알림 · 이전 가격으로 되돌리기 | 물건을 매일 받는 쪽이 매장 | `routes/supplier-directory.js` loadProductEditableSupplier · 같은 시험 | 살아 있음 | 같은 문서 §H-5 |
| D70 | 2026-12-27 | Fable 설계 | 카드단말기(GHL) 신청은 **전용 화면 `/card-terminal` + 매장 설정 안 창** 두 곳, 폼 부품·서버 길은 하나. 신청은 매장 책임자(Restaurant Admin)만 · 매장당 열린 신청 1건. «인증 완료·공식 파트너·수수료 숫자·기간» 은 GHL 인증 시험 통과 전까지 쓰지 않음 | Irene «GHL을 연결해서 … 바로 사용 가능하다는 걸 안내하고 신청하게 하는 루트» — 일반 문의 폼에서는 매장·계산대 수를 다시 물어야 했음 | `services/cardTerminalRequest.js` · `check-seo-pipeline.js` | 살아 있음 | docs/CARD_TERMINAL_ECR_DESIGN.md §4-5 |
| D73 | 2026-12-29 | Fable | 메뉴 1개 원가·재고 차감 = 레시피 합계 ÷ 산출량(인분·컵·개처럼 **세는 단위일 때만**) · 무게·부피 산출(kg·g·L·ml)은 레시피 전체 그대로 · 재고·장부 수량은 소수 4자리(돈은 2자리) | 10인분 레시피를 메뉴에 걸면 한 접시에 10인분이 빠지고 원가도 10배였음 · 0.002 pack 차감이 0 으로 반올림됐음(유료 고객 받기 전 점검) | `dev-backend/utils/recipeYield.js`+프론트 `.ts` · `utils/stockQty.js` · health-check «유료 점검 ①» | 살아 있음 | `.claude/fable-verdict-20261229-paid-launch-stock-recipe-po.md` M5~M7 |
| D74 | 2026-12-29 | Fable | 주문 1건은 재고를 한 번만 뺀다(다시 완료·동시 완료 포함) · **완료 뒤 취소는 재고를 되돌리지 않는다** — 이미 만든 음식, 틀렸으면 재고 조정으로 | 되돌렸다 다시 완료하면 두 번 빠졌음 | `dev-backend/services/inventoryDeductionService.js` · health-check «유료 점검 ①» | 바뀜→D81 | 같은 판정 M1·§2 |
| D81 | 2027-01-01 | Fable(Irene 이 맡긴 글 3번 범위) | 주문 차감은 «이 주문이 요구하는 양 − 이미 처리한 양(뺀 것 + 부족분으로 적은 것)» 만 — **같은 몫은 한 번만**, 다시 완료하면 늘어난 만큼만 빠지고 줄이거나 뺀 품목은 되돌리지 않는다. **완료 뒤 취소도 재고를 되돌리지 않는다**(D74 에서 옮김). 재고가 모자라 못 뺀 몫은 장부가 아니라 `stock_shortfalls` 에 적는다(음수 재고 금지). 발주점 하루 사용량에는 장부 줄이 있는 재료만 부족분을 더한다 | 재고 0 판매가 아무 데도 안 남고, 되돌려 추가한 품목이 안 빠졌음 | `dev-backend/services/inventoryDeductionService.js` · `utils/reorderMath.js` · health-check «재고 부족 ①②» | 살아 있음 | `.claude/fable-design-20270101-stock-shortfall-first-month.md` |
| D82 | 2027-01-01 | Fable | 식재료비: 이론 사용 = 뺀 것 + 부족분(부족분은 따로 보이고 «설명 안 됨» 에 안 넣음) · 초기 재고 등록(과 재료의 장부 첫 줄인 양수 조정·실사)은 기초 재고에 더한다 · 합계 실제 사용이 음수면 % 를 숨기고 까닭을 적는다 | 첫 달 실제 사용이 −36.6% 로 보였음(초기 재고를 «안 쓴 것» 으로 뺐기 때문 — 같은 여정이 이제 85.10 = 판매 22.10 + 손으로 줄인 조정 61 + 실사 2) | `dev-backend/utils/foodCostMath.js` · `tests/food-cost-math.test.js` | 살아 있음 | 같은 설계 §3 |
| D75 | 2026-12-30 | Irene | 꺼진(비활성) 재고아이템은 **검색·고르기 목록에 나오지 않는다**(발주·재고 검색·메뉴/상품/옵션/레시피의 재고아이템 고르기). 예외 = 다시 켜는 곳인 «재고아이템(Stock Items)» 화면, 이미 붙어 있는 그 품목 | «검색에서는 비활성화된 것들 다 안나와야 해» | `dev-frontend/src/utils/activeStock.ts` | 살아 있음 | docs/INVENTORY_MANAGEMENT_SYSTEM.md |
| D76 | 2026-12-30 | Fable(Irene «fable 검토») | 재고아이템은 **공급업체 포장(발주 단위)** 기준, 브랜드 상품은 **파는 규격** 기준 — 서로 맞추지 않고 출고 때 환산해 뺀다(14 kg 재고 ↔ 1 kg 상품 = 1개에 −1 kg). 기준양만 고치면 원가는 **취급단위당 값을 보존**해 따라간다(매장별 원가도 같은 배수 · 판매자 현재가로 다시 매기지 않음 · 옛 행 백필 없음) | 기준을 1→14 kg 로 바꿨더니 kg 당 원가가 14분의 1 로 읽힘 | `dev-backend/services/costSync.js` saveWithSpecCost · health-check «기준양만 바꾸면» | 살아 있음 | `.claude/fable-design-20261230-product-vs-stock-unit.md` |

## 매출 · 메뉴 · POS

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D35 | 2026-12-15 | Irene(«권고대로») | 매출에서 스탭밀을 뺀다 — 모든 역할 통계·비율 요금·급여 Shop Sales · 식재료비 % 분모·IOI 몰 매출 보고는 일부러 포함 | «모든 역할 모든 통계 체크» · 몰 보고는 임대 계약 정의 | `dev-backend/utils/staffMealAllowance.js revenuePart/REVENUE_SQL` · `dev-frontend/src/utils/orderRevenue.ts` | 살아 있음 | 메모리 reference_staff_meal_revenue_rule · session-state 작업방 9d9a0723 |
| D77 | 2026-12-30 | Irene | 통계의 «매출» = 완료·서빙된 주문 · «전체 매출» = 받은 주문 모두(진행 중 포함) — 둘 다 취소·삭제·스탭밀 제외라 매출이 더 클 수 없다. «Order Value» 이름은 쓰지 않는다 | «매출(완료된거), 전체매출(진행중까지, 주문 받은 거 모두) … revenue가 높을 수가 없는건데» | `dev-frontend/src/utils/brandPerformanceMath.ts` · `dev-backend/utils/revenueOrders.js` | 살아 있음 | docs/STATISTICS_GUIDE.md · 작업방 a9f7bf8e |
| D78 | 2026-12-30 | Irene | 같은 단위 연결에서 «1 주문단위 받으면 느는 재고» 가 공급업체 규격과 다르면 재료 화면에 «확인 필요» 로 **표시만** 한다. 자동으로 고치지 않는다 · 사람이 저장하면(1 이어도) 확인으로 본다 | «띄우기 … 표시만, 자동 수정 없음» | `dev-backend/utils/unitConversionRule.js` | 살아 있음 | docs/TRADE_STRUCTURE.md §2-2 |
| D79 | 2026-12-30 | Irene(«매니저가 발주하면 브랜드제너럴 총괄이 승인») · 세부 Fable | 브랜드 발주 승인 = 매장 오너 승인과 **같은 문** · 승인자 = 그 브랜드 Brand General 전원(주인·배정·모자) · 매니저가 있는 브랜드는 기본 켬(제너럴만 끌 수 있음) · 제너럴이 보낸 것은 승인 생략 · 승인 예외 규칙·금액 한도·푸드코트는 없음 · 보낸 발주 품목은 «Edit order»(amend)로만 고침(매장도 같음) | 역할 화면을 나누지 않고 매니저 발주만 거르기 위해 | health-check «브랜드 발주 승인 ①②③» · `utils/poOwnerApproval.js` | 살아 있음 | docs/PURCHASE_ORDER_SYSTEM.md §G-9 |
| D83 | 2027-01-01 | Fable(Irene «리젝된 건지 알 수도 없고 삭제도 못해») | «반려됨» = 초안 + 반려 시각(새 상태 없음) · 승인자는 «돌려보내기» 와 «반려하고 삭제» 중 고른다 · 결제·입고 흔적이 있는 발주는 아무도 못 지운다 | 상태를 늘리면 초안을 읽는 곳이 모두 갈라진다 | `utils/poDiscard.js` · health-check «반려 ①~⑤» | 살아 있음 | docs/PURCHASE_ORDER_SYSTEM.md §G-10 |
| D84 | 2027-01-01 | Fable(Irene «체크해서 두 주문을 합치거나») | 승인 대기 합치기는 **판매자가 아직 모르는** 같은 업체 발주끼리만 · 합치기와 승인은 따로 · 가격이 다른 같은 품목은 줄을 나눠 둔다 | 판매자가 본 번호가 사라지거나 승인자가 못 본 금액이 나가면 안 된다 | `utils/poPendingMerge.js` · health-check «합치기 ①②» | 살아 있음 | docs/PURCHASE_ORDER_SYSTEM.md §G-11 |
| D85 | 2027-01-02 | Irene | 공급처가 **모두 꺼진**(판매 중지 상품 · 내가 끈 공급업체 · 비활성 업체) 품목은 주문할 때 나오지 않는다 — 새 발주 목록·검색·분류, 재고 주문 창, 발주 제안. 다른 공급처가 살아 있으면 꺼진 공급처만 빠진다. 계약 기록이 아예 없는 연결은 숨기지 않는다 | «주문할 때 비활성화된 브랜드제너럴 상품이랑 공급업체도 비활성화된게 다 나와» | `utils/supplierAccess.suppliersTurnedOff` · `utils/poSellerProductActive.js` · 화면 `utils/activeStock.ts isSellerOff` · health-check «꺼진 공급업체» | 살아 있음 | docs/INVENTORY_MANAGEMENT_SYSTEM.md |
| D86 | 2027-01-02 | Irene | 레시피가 쓰는 재고아이템도 **쓰는 레시피를 보여 주고 확인하면** 끌 수 있다. 레시피 줄·원가·재고 차감은 그대로 (2026-09-17 Fable 판정 «레시피가 쓰면 끄기 금지» 를 바꿈 · 삭제는 계속 막음) | «확인 뒤 끌 수 있게 — … 쓰는 레시피를 보여 주고 확인하면 끌 수 있게 해줘» | `utils/ingredientRecipeUsage.turnOffNeedsConfirm` (라우트 3곳) · 인스펙션 ING-UNI-020 은 알림만 | 살아 있음 | docs/INVENTORY_MANAGEMENT_SYSTEM.md |
| D36 | 2026-12-16 | Irene → Opus 의견 | 스탭밀 주문 푸시는 끄지 않고 제목을 «Staff meal · 매장» 으로 | «알림 안오게 하던가 스탭밀이라고 표시해줘야지» — 주방은 만들어야 하고 한도 넘은 금액은 실제 받는 돈 | `services/orderNotificationService.js` | 바뀜→D65 | session-state 작업방 dfeff8d2 · 커밋 8ab3236a4 |
| D65 | 2026-12-26 | Irene | 스탭밀 주문은 새 주문 푸시를 보내지 않는다 (매장 화면 소리·주방 화면은 그대로) | «스탭밀은 알림 보내지마» | `services/orderNotificationService.js` · `tests/order-notification-staff-meal.test.js` | 살아 있음 | session-state 작업방 d8497a47 |
| D37 | 2026-12-14 | Irene(Fable 설계) | 메뉴 시간 스케줄은 «모바일/계산대/둘 다» 고르기 · 칸 없음 = 모바일만(백필 금지) · 서버 주문 차단·매니저 PIN 예외는 일부러 없음 | 배포해도 POS 변화 0 · 담긴 줄·오프라인 주문 유실 위험 | `dev-backend/utils/availabilitySchedule.js` + 프론트 같은 이름 `.ts`(같은 사례표) | 살아 있음 | 메모리 reference_menu_schedule_channel |
| D38 | 2026-12-15 | Irene(«설정을 다 제대로 되게 해 … fable이 검토하고 시켜») | 메뉴 할인은 설정 선택(모바일·POS·둘 다)에 따라 POS 까지 건다 | 할인 표시·가격이 채널마다 달랐음 | `dev-backend/utils/menuPricing.js` + `.ts` · `hooks/usePosPricing.ts` | 살아 있음 | session-state 작업방 ffd7a7b8 · `.claude/fable-design-20261215-menu-discount.md` |
| D39 | 2026-12-15 | Irene(«권고대로») | 새 주문 소리 끄기는 «이 기기만» 한 스위치 — 아이디 전체로 넓히지 않음 | 카운터·홀 태블릿이 한 아이디를 쓰면 한 곳 끔이 다른 곳 소리까지 끔 | `dev-frontend/src/utils/orderSoundMute.ts` | 살아 있음 | session-state 작업방 e4e4ce32 |
| D40 | 2026-11-10 | Irene(Fable 판단) | «Different store on this device» 계산대 입구 차단 제거 — 다시 넣자는 제안 금지 | «업무처리는 온갖 디바이스에서 하는데 … 막아야 하는 이유가 있어?» · 차단이 서버 권한·인쇄를 지키지 않았음 | ProtectedRoute(가드 없음) · docs/MULTI_CONTEXT_LOGIN_DESIGN.md §6.3 | 살아 있음 | 메모리 reference_pos_device_anchor |
| D41 | 2026-10-09 | Irene | K-DINE IPC(운영 매장 8) 메뉴는 절대 무접촉 — 연결 칸·잠금 스냅샷도 안 됨 | «절대 K-DINE IPC 메뉴를 건드리면 안돼» | 규칙 | 살아 있음 | 메모리 feedback_kdine_ipc_menu_untouchable |
| D42 | 2026-05-29 | Irene | 모바일 QR → 메뉴 로딩 흐름은 리팩토링 금지 — 안정성 최우선 | «여러 번 하다가 문제 많았어 … 문제 절대 만들지 마» | 규칙 · health mobile | 살아 있음 | 메모리 feedback_mobile_load_fragile |
| D43 | 2026-11-18 | Irene(Fable 설계+gate) | 안드로이드(Play) 앱 안에서는 구독·플랜 결제 길과 그리로 이끄는 글을 숨긴다 — 웹·윈도우 앱은 그대로 | Google Play 결제 정책 | `dev-frontend/src/utils/playApp.ts`(PLAY_BLOCKED_ROUTES·canPayInvoiceHere) | 살아 있음 | 메모리 reference_play_app_billing_hide |

## 매니저 · 직원

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D44 | 2026-12-14 | Irene(Fable 설계·gate) | 기존 아이디로 연결한 매니저 = 같은 주인 브랜드 묶음의 «회사 매니저» 한 장(브랜드마다 한 장 아님) | «브랜드 선택한게 다같이 보여야 하는데 주문이 위드민만보이고» | `dev-backend/utils/managerBrandScope.js` · `services/userContexts.js` | 살아 있음 | session-state 작업방 cdc3d1e5 |
| D71 | 2026-12-28 | Irene(«시간수정+이유 승인요청 넣게 해서 스스로 추가하게» · Fable 설계) | 안 찍은 출퇴근은 직원이 Time Clock 에서 시각+사유로 요청 → **관리자 승인 뒤에만** 기록이 바뀐다(자동 승인 없음) · 실제 누른 시각은 원래 값으로 남는다 · 관리자는 퇴근 없이 출근만 추가할 수 있다(일하는 중) | 직원은 전부 태블릿 PIN 만 써서 내 출퇴근 화면의 요청 길에 닿지 못했고 채팅으로 말했다 | `dev-backend/utils/attendanceCorrection.js` createRequestTx·createManualRecord · docs/STAFF_ATTENDANCE_DESIGN.md §21 | 살아 있음 | `.claude/fable-design-20261228-clock-missed.md` · 작업방 10558f65 |
| D66 | 2026-12-26 | Fable 설계(Irene «fable 검토하고 다 적합하게 진행해») | 근무표 = 계획 · 기록 = 실제 — 다르면 기록에 꼬리표만, **근무표를 고쳐 쓰지 않는다** · 크게(기본 120분) 다르거나 근무지가 다르면 지각 아님 · 승인 줄 없음(관리자는 예외만 한 번 누름) · 지각의 답은 `late_minutes > 0` 하나 · 연결 매장 직원 PIN 은 기본으로 받음(매장이 끔) | 현장은 대타·매장 이동이 잦은데 승인 줄은 쌓이기만 한다 | `dev-backend/utils/workSchedule.js` clockVerdict · docs/STAFF_ATTENDANCE_DESIGN.md §20 | 살아 있음 | 작업방 3670d6ec · D45 는 살아 있음(찍는 순간 박음 + 관리자 판정이 더해짐) |
| D45 | 2026-11-28 | Irene(Fable 설계) | 근무 하루의 답은 `resolveDay` 한 곳 · 지각은 출근 찍는 순간 박아 근무표를 나중에 바꿔도 불변 | 쉬는 날·시간이 두 목록으로 갈릴 위험 | `dev-backend/utils/workSchedule.js` · docs/STAFF_ATTENDANCE_DESIGN.md §12 | 살아 있음 | 메모리 reference_work_schedule_single_source |
| D46 | 2026-12-05 | Irene(Fable 설계) | 급여 금액은 서버 한 곳 · 마감 달은 사람마다 고정 · 가불·지급은 고치지 않고 취소 후 다시 · 공용 Time Clock 엔 돈을 보이지 않음 | 마감 뒤 출퇴근 수정이 급여를 흔듦 | `dev-backend/utils/payrollCalc.js` · `payrollFacts.js` | 살아 있음 | 메모리 reference_payroll_single_source · `.claude/fable-design-20261205-payroll.md` |
| D50 | 2026-12-20 | Irene(«기존 데이터 보존이 우선» · Fable 설계) | 직원 «Remove» = 퇴사 처리 — 계정 행을 지우지 않는다(`is_active=false` + `removed_at` · Login ID·이메일·PIN·직원 수 자리 반납 · 출퇴근·급여·주문 기록 그대로) · 비활성 계정은 살아 있던 세션도 401 · 비-직원 계정은 활동 기록 있으면 지우지 않음(409) | 운영 직원 삭제 500 «Column 'user_id' cannot be null» · 지우면 출퇴근·급여 줄이 이름 없는 줄이 됨 | `dev-backend/routes/users.js` removeStaffAccount · `middleware/auth.js` · `utils/payrollFacts.js` · docs/STAFF_ATTENDANCE_DESIGN.md §18 | 살아 있음 | `.claude/fable-design-20261220-staff-remove.md` · 작업방 bb658816 |
| D51 | 2026-12-22 | Irene(Fable 설계) | 매장 «할 일» 목록에 무엇을 보일지는 **매장 설정에서 체크**한다(직원 / 매장 관리자 따로) — 기본: 새 주문·예약 확인은 모두에게 숨김(실시간 대응이지 할 일이 아님) · 낼 청구서는 직원에게 숨김(돈은 주인 일). 숨기기만 한다 — 권한이 없어 안 보이는 것을 설정이 켜 주지 않는다. 하루 일정표·팀 업무는 설정과 상관없이 늘 보임 | «이건 할일목록에 있을게 아닌게 실시간 대응이잖아 … Money 이건 주인만 할 일이 대부분 … 뭘 보이게 할지 설정에서 체크하게 하자» · 직원 계정에 권한이 넓게 켜져 있어 관리 일이 공용 기기에 다 뜸 | `dev-backend/services/storeTasks/settings.js`(hiddenKindsFor) · `services/todos/index.js` collectTodos · docs/STORE_TASKS_DESIGN.md §3-4·§13 | 살아 있음(개발서버 구현 중 · 미배포) | D30 을 잇는다(바꾸지 않음) · 작업방 0245cde1 |
| D52 | 2026-12-22 | Irene(Fable 설계) | 연결(기존 아이디) 매니저도 주인이 고르면 «회사 브랜드 전체(나중 브랜드 포함)» — 모자 행을 채우는 방식(범위 계산은 그대로 행) · 안 고른 사람은 종전대로 자동 포함 없음 | «다 관리해야 하는데 … Aidan Min은 나오는데» | `dev-backend/services/userContexts.js` extendCompanyAllToBrand · `routes/brands-core.js` · 인스펙션 UC-012 | 살아 있음 | `.claude/fable-design-20261222-linked-manager-all-brands.md` |
| D80 | 2026-12-31 | Irene(«읽기만하거나 수정까지 하거나 하는 권한이 나눠져야» · Fable 설계·gate) | 브랜드 매니저 메뉴 권한 = 끔 / 보기만 / 수정까지 — «보기만» 의 저장은 **서버가 막는다**(표에 없는 쓰기 주소도 막음). 이미 켜져 있던 메뉴는 «수정까지» 로 본다 | 화면에서 단추만 숨기면 저장이 뚫림 · 쓰던 매니저가 갑자기 막히면 안 됨 | `middleware/managerWriteGate.js` · `utils/managerRouteMap.js` · `tests/manager-route-map.test.js` | 살아 있음 | `.claude/fable-gate-20261230-manager-view-edit.md` |
| D53 | 2026-12-22 | Irene | 판매자 «받은 주문» 통계 = 그 기간에 들어온 주문 **전부**, 취소만 뺀다 — 탭·쪽과 무관 · 완료·배송 포함 · 이미 받은 뒤 오너 승인 대기로 되돌아간 주문도 넣는다(2026-11-17 «확정 안 된 금액은 뺀다» 를 바꿈) · 반품 금액은 빼지 않음 | «주문 들어온 거 모두 계산해야지. 취소된거 빼고» | `dev-backend/routes/seller-orders.js` sellerPeriodTotals · health-check «받은 주문 기간 통계» | 살아 있음 | 작업방 2bd1cbda |
| D54 | 2026-12-22 | Irene(Fable 설계) | POS 할 일 안내 = «POS 에 표시» 를 켠 업무가 **마감 날짜가 된 날부터** 뜬다(날짜 없으면 바로 · 지나면 Late). «요청일» 은 마감 날짜로 읽음 — 칸을 새로 만들지 않음. 단추 옆 안내 한 줄은 있음, 소리·저절로 열리는 창은 없음. 휴대폰(599 이하)은 Menu/Order 막대 끝에 숫자 단추만(12-22 «고쳐 줘» · 작업방 15766ea0) | «포스에 경고 안내 뜨게 할일/업무요청일아 연결할 수 있어?» | `services/storeTasks/day.js` posDue · `components/POSTerminal/StoreTaskDock.tsx` · docs/STORE_TASKS_DESIGN.md §15 | 살아 있음(개발서버 · 미배포) | D51 을 잇는다 · 작업방 afe69a6d |
| D55 | 2026-12-23 | Fable 설계(Irene «가입해서 트라이얼 쓰고 바로 바로 사용할 수 있게») | 가입하면 화면이 기존 로그인을 불러 **바로 대시보드로** 들어간다 — 메일 인증은 로그인을 막지 않음(2026-06-01). 로그인이 안 되면 «메일 확인» 화면으로. 가입 응답에 토큰을 싣지 않는다 | 가입 끝이 막다른 화면이라 손님이 다시 로그인해야 했음 | `SignupPage.tsx` | 살아 있음 | `.claude/fable-design-20261223-signup-trial-seo.md` A1 |
| D56 | 2026-12-23 | Fable 설계(같은 지시) | 새 매장 첫 화면 할 일은 **메뉴 → 시험 주문이 먼저, 회사 정보(사업자·세금번호)는 맨 끝** — 회사 정보가 다른 할 일을 막지 않는다 | 제품을 보기도 전에 서류를 요구하고 다음을 막았음 | `hooks/useSetupStatus.ts` · `locales/*/onboarding.json` | 살아 있음 | 같은 문서 B |
| D57 | 2026-12-23 | Irene(«권고대로 진행해 줘» · Fable 권고) | 무료 체험 **14일**(7일에서) — 새로 가입하는 계정부터, 이미 체험 중인 곳의 날짜와 연체 유예 7일은 그대로. 첫 구독 청구서 기한 = 체험 끝나는 날. 공식 이름은 **PurpleHere**(앱 이름 «Purple POS» 는 그대로). IndexNow 는 배포 스모크 통과 뒤 자동 전송(실패해도 배포 결과 무관) | 메뉴·프린터·직원까지 갖추기엔 7일이 짧고 비교 상대도 14일 | `dev-backend/config/trial.js` · `check-seo-pipeline.js`(문구 날수 대조) · `deploy-to-production.sh` 끝 | 살아 있음 | 작업방 8e1bb31a |
| D58 | 2026-12-23 | Fable 설계 | 예시 메뉴는 **눌렀을 때만**, 카테고리 0·메뉴 0·브랜드 소속 아닌 매장에만. 보통 메뉴 9개일 뿐 재료·재고는 안 만듦. 빼기: 안 쓴 것 지움 · 주문된 것 끔 · 고친 것 남김 | 동의 없이 공개 메뉴에 가짜 품목이 생기면 안 됨(D23 새 목록 금지와도 맞춤) | `services/sampleMenu.js` | 살아 있음 | 같은 방 |
| D59 | 2026-12-23 | Fable 설계 | 체험 안내 메일은 최대 3통(1~2일 첫 주문 3단계 · 3~6일 막혔을 때만 · 7일부터 중간 점검) — 기존 만료 알림 장치 안에서, 실제로 보냈을 때만 표식. 매장 관리자 1명 · 알림 설정에서 끌 수 있음 | 가입 직후엔 메일 미인증이 흔해 «정확히 그날» 이면 놓침 | `utils/trialOnboarding.js` · `subscriptionScheduler.sendTrialOnboarding` · jest | 살아 있음 | 같은 방 |
| D60 | 2026-12-23 | Irene «권고대로» | 비교 글 상대는 StoreHub·Loyverse·Eats365 — 공식 화면 가격만, 읽은 날짜와 «PurpleHere 발행» 을 글에 밝히고 상대가 나은 경우도 적음. FeedMe 는 공식 가격 확인 못 해 제외 | 말레이시아 식당이 견주는 제품 · 근거 있는 비교만 | contents 묶음 42~44 · `.claude/drafts-compare-20261223*.md` | 살아 있음 | 작업방 8e1bb31a |

## 운영 지원

| # | 날짜 | 정한 사람 | 결정 | 까닭 | 지키는 곳 | 상태 | 출처 |
|---|---|---|---|---|---|---|---|
| D47 | 2026-11-15 | Irene(«권고대로» · Fable 권고 ①) | 자동 오류 신고(`[auto]`)만 — 고친 커밋 운영 배포 + 재신고 0 이면 방이 resolved 로 닫는다 · 사람이 쓴 문의는 자동으로 닫지 않음 | 닫는 사람이 없어 40일 남음 | `dev-backend/scripts/close-auto-reports.js` | 살아 있음 | 메모리 reference_auto_report_close |
| D48 | 2026-11-15 | Irene | 매장·브랜드 관리자가 자기 화면에서 할 데이터 정리는 Irene 할 일·추적 대상이 아님 — 설명만 하고 넘긴다 | «이거 그냥 넘겨. 알아서 관리자가 할 일이야» | 규칙 | 살아 있음 | 메모리 feedback_store_admin_data_not_ours |
| D49 | 2026-09-21 | Irene | SEO 는 운영 검사 → 분석 → 개발 수정 → 검증 → /배포 → 운영 재검사 순서 · 개발 사이트 noindex 는 정상(제거 금지) | 검사·수정 순서가 섞임 | docs/SEO_OPERATIONS.md · `/SEO점검` | 살아 있음 | CLAUDE.md «🔎 SEO 작업 규칙» |
