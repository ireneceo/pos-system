# 사실 묶음 — 매장 메뉴 발주·재고 빼기 마무리 + 커밋본 MainLayout 안내 줄 자리 (작업방 4066f4a2 · 2026-12-31 · 8d9b6959 이어받음)

종류 = gate(발주 생성 문 · 운영 데이터 끄기 마이그 · 인쇄 보호 파일 커밋). 설계 `.claude/fable-design-20261215-ra-menu-not-stock.md`.

## Irene 원문
- «레스토랑관리자는 프로덕트(메뉴)가 발주대상이 될 수 없고 재고대상이 될 수 없는데 여기 왜 나오는 거야? … fable이 정확히 검토해» / 빼기 «권고대로 진행» · 연결 3건 끄기 «권고대로 진행»(2026-12-15)
- 이번에 맡긴 말: 8d9b6959 미커밋을 마무리하고 커밋(남은 것 = verify-all --full · Fable 완료 검증 · 커밋) + MainLayout.tsx 를 작업 폴더 모양 통째로(3곳) 커밋 · 커밋본 manifest MainLayout 줄을 d3af73a5… 로 · bless-log 12-31 항목에 덧적기 · 보호 파일의 그 밖의 줄은 안 건드림 · 운영 배포 안 함

## 커밋할 파일 (아직 커밋 전 · HEAD bf6367815)
서버: routes/purchase-orders-crud.js · routes/restaurants-ingredients.js · services/restaurantCatalogLink.js · utils/{catalogLink,poApprovalExemptions,restaurantStockScopes}.js · scripts/{health-check.js, migrations.registry.json, migrate-deactivate-menu-supplier-links.js(새 파일), report-self-stock-product-links.js, print-guard.manifest.json, print-guard.bless-log.md} · server.js · models/index.js
화면: MainLayout.tsx · NewPurchaseOrderPage.tsx · MenuManagementPage.tsx · ConnectSellerModal.tsx · RegisterExternalSupplierModal.tsx · OwnerApprovalRulesPanel.tsx · locales 4언어 common.json·purchaseOrders.json · e2e/ra-menu-not-stock.spec.js(새) · e2e/brand-manager-view-only.spec.js
문서: docs/TRADE_STRUCTURE.md · 설계 문서 · 작업기록
**싣지 않는 것(다른 방 것)**: .claude/hooks/* · .claude/settings.json · .gitignore · mobile-app/* · dev-frontend/public/{llms*,sitemap.xml} · 다른 방 .claude/*.md

## 발견 — 커밋본이 작업 폴더와 어긋난 줄 (앞 커밋들이 줄을 골라 담다 생김)
위 파일에는 8d9b6959 몫 말고 «커밋본에서 줄이 엉뚱한 자리에 들어간 것» 도 있다. 파일을 통째로 커밋하면 함께 바로잡힌다.
- **NewPurchaseOrderPage.tsx (5a40d06bc)**: `useManagerAccess()`·`canOrder`·`canStock` 선언 4줄이 `setOwnerRid` useCallback 안에 들어가 있음 → 컴포넌트 본문에서 canOrder·canStock 미선언. 커밋본 파일을 babel 로 읽어 선언 없는 이름을 뽑으면 [canOrder, canStock], 작업 폴더는 []. 커밋본이 그대로 나가면 새 발주 화면이 열릴 때 ReferenceError(운영에는 아직 안 나감. 실제 브라우저로 커밋본을 열어 보지는 않음).
- MainLayout.tsx: `<ManagerViewOnlyNotice />` 가 `{children}` 아래.
- health-check.js: 시험 4덩어리(손님 영수증 열쇠 · 14 kg 상품 · 증빙 · 할 일)가 다른 define 함수 안에 있음 · hc-card-terminal-request 부르는 자리.
- server.js: `/api/owner` owner-tasks 마운트가 ownerRouter 뒤(작업 폴더는 앞). models/index.js: export 순서. locales common: 키 순서. TRADE_STRUCTURE: «관계도» 제목 자리.

## 이 방이 더한 것 (설계 §5-7·§5-9·§6 의 남은 조각)
- RegisterExternalSupplierModal 'product' 갈래 제거 · OwnerApprovalRulesPanel «(product)» 꼬리표와 subProduct 키(4언어) 제거 · ConnectSellerModal 주석 · report-self-stock 머리말
- health-check 새 계약 ④: 메뉴에만 붙은 공급업체 상품은 linkedSellerProductMap 에서 «안 담음»
- e2e ra-menu-not-stock 4건 · brand-manager-view-only 에 «안내 줄이 본문 앞(y<200 · 앞 형제 없음)» 확인 2줄

## 실측
- 운영 읽기(2026-12-31): 켜진 메뉴 연결 3건(#2077·#2078 매장 10 · #1418 매장 8) — 12-15 와 같음 · products.current_stock≠0 0건 · purchase_order_items.product_id 2건
- 마이그 개발 실행: 3건 끔(#84126~84128 시험 상품) → 다시 0건
- 빌드 1회 성공(화면 버전 6.59 그대로 — 아직 운영에 안 나간 판)
- 검사: inspection ✓ · health-check 전체 ✓(④ 넣기 전 1회 · 넣은 뒤 그 검사만 다시 ✓) · 정적/계약/인쇄 라우트/SEO 19개 ✓ · print-guard 8/8
- 고장주입: ④ catalogLink 거르기 제거 → 실패로 잡힘 → 원복(cmp 같음). ①(서버 400 제거 → 201·줄 1)은 12-15 에 8d9b6959 가 함
- e2e: ra-menu-not-stock 3회 연속 12/12(재시도 0) · brand-manager-view-only 4/4
- 진행 중: bundle-fresh · deploy-ready · type-baseline · mount sweep → 결과 `/home/irene/.claude/jobs/4066f4a2/tmp/v-mount.log` (이 글을 쓸 때 도는 중)

## 제약
- 코드 수정 금지(판정문만) · 운영 쓰기 금지 · 다른 방 파일 무접촉 · 파일 되돌리기에 git checkout/reset 금지 · 요청 한도 한 주소 15분 5,000(sweep 이 같이 씀)
