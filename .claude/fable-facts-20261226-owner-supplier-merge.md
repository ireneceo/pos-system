# 사실 자료 — 오너 공급업체가 매장끼리 공유되나 (2026-12-26 · 작업방 4cd4615e) [Claude Code]

## Irene 원문
«https://purplehere.com/pos/suppliers?tab=products 레스토랑 오너에게 있는 공급업체가 제대로 공유되게 개발되었는지 확인해줘. 각 레스토랑에게도 제대로 적용되는 거 맞아? 각 레스토랑에서도 추가 가능해? 연결해서 추가 가능해? 오너아이디 같이 되어 있는 계정이면?? 상태 이해가 안가. 그리고 IOI 몰이랑 with MIN이 같이 관리하는 곳인데 쉐어된 레스토랑이 없게 다 따로 되었어. 확인하고 알 수 있을까??? fable이 검토 좀 해줘.»

## 기준 문서
docs/SUPPLIER_CONTRACT_SYSTEM.md §H-3·§H-4 · .claude/fable-design-20261019-owner-supplier-management.md · .claude/fable-gate-20261029-owner-multistore.md(§5 «알려진 한계»)

## 운영 실측 (prod-query 읽기만 · 2026-12-26)
- 매장 10 «with MIN Cafe»(brand 1) · 29 «K-DINE Noodles with MIN»(brand 13 · IOI몰). 두 곳 모두 ownership = user 23 «GIT Consulting»(본래 역할 Brand General · user_contexts 로 10·29 RA 모자 · 오너 카드). user 65 «aidan» = 29 RA 모자 · 10 Staff 모자(소유 아님). user 22 = 10 의 RA. 64 withmin_owner = 비활성·소유행 없음.
- 매장 8 «K-DINE IPC» · 28 «Pavilion» ownership = user 19(본래 RA 8). 메뉴는 무접촉 규칙(K-DINE IPC 메뉴). 업체는 각각 9곳·11곳 따로.
- `registered_by_entity_type='owner'` 업체 = **0곳**. 즉 오너 공통은 운영에서 한 번도 쓰이지 않음. 버튼은 운영 번들에 있음(promote-to-owner 문자열 확인).
- 29 의 업체 10곳은 전부 2026-12-03 11:01:08 에 한꺼번에 생김(매장 열 때 복사). 상품 254개 중 247개에 `copied_from_supplier_product_id` 가 있고 원본은 10 의 상품(일부 28 쪽): LSH 72+7(28) · New Seoul Mart 62+3(28)+직접 1 · TaiYangFresh 40 · KK Mart 38 · Guan Kee 13 · Lee's 6 · Seafood 4 · Shopee 1+1(28). 회사 행의 `copied_from_supplier_company_id` 는 NULL(그래서 409 ALREADY_PROMOTED_COPY 가드가 29 것에는 안 걸림). 29 만 있는 것: 해물공급처(3) · The Food Merchant(3).
- 이름으로 짝: 29 의 8곳 ↔ 10 의 8곳(21·30·60·63·67·73·75·76 ↔ 115·116·117·118·119·120·121·122) 1:1. 복사 원본 상품은 전부 살아 있음. 규격 차이 0 · 이름 차이 1(Shopee·28 원본) · 가격 차이 KK Mart 4개(Egg D 11.90/12.10, Battery 12.90/14.90, Sugar 2.95/2.85, Mop Stick 17.90/2.00) + Shopee 1(28 원본).
- 10 쪽만 있는 업체 약 28곳.
- 재고아이템 연결(활성): 29 = Guan Kee 8 · KK Mart 0 · Lee's 2 · LSH 19 · New Seoul 17 · Seafood 4 · TaiYang 16 · Shopee 1 · 해물 3 · Food Merchant 3. 10 의 같은 8곳 = 13·32·6·77·69·4·37·1.
- 발주(공급업체): 29 받음 9·보냄 3·초안 9 / 10 받음 136·보냄 5·승인 대기 1·초안 7(매장별 집계로 확인). 옵션 그룹 0. payment_terms 가 있는 계약 0(=월결제 0). 29 의 KK Mart 는 매장이 꺼 둠(terminated).
- 업체 id 를 가리키는 표: purchase_orders · ingredient_seller_products · cost_change_logs · purchase_order_schedules · supplier_contracts · supplier_products(·_categories·_option_groups·_buyers) · suppliers · invoices(발행자) 등.

## 개발서버 실호출 (데모 오너 289 · 매장 2·3, 임시 데이터는 지움)
- 오너 공통 등록 → 두 매장에 «오너 등록» 으로 보임 · 매장 관리자 «내 아이템에 추가» 201 · 매장이 상품 가격 수정 403 · 오너 수정 200(매장 원가 따라감) · health-check security 162/162.
- 매장 관리자가 «공급업체 추가» → 그 매장 것만(다른 매장에 안 보임). 매장 관리자의 올리기 403.
- 매장 2·3 이 같은 이름 업체를 각자 가진 상태에서 오너가 매장 2 것을 올리면 200 → **매장 3 목록에 같은 이름 2장**(자기 것 + 오너 등록). 이어서 매장 3 것도 올리면 **200(경고 없음)** → 두 매장 모두 같은 이름 «오너 등록» 2장, 오너도 2장.
- 매장 3 의 기존 재고아이템에 공통 업체 상품을 더 연결하는 것은 201(연결이 2개가 됨).
- 화면: 오너가 `?tab=products` 로 열어도 범위가 «내 공통 공급업체» 면 탭이 없고 업체 카드만 나온다(빈 목록이면 안내 «No suppliers yet»). 매장 관리자 화면에는 «같은 주인의 다른 매장과 공유됨/안 됨» 표시가 없다. «모든 내 매장에 공유» 버튼은 오너가 매장을 고른 뒤 카드마다 하나씩. 전체 상품 탭의 출처 필터는 오너 등록 업체 상품을 «Platform & brand sellers» 로 묶는다(AllSupplierProductsView isMine = scope 'owner' 제외).
- 캡처: /home/irene/.claude/jobs/4cd4615e/tmp/{owner-common,owner-products-url,owner-store2,ra3-before,ra3-after}.png

## 기계적 제약
- 이 방은 아직 코드 변경 0. 작업공간에 다른 방의 미커밋 변경 180여 줄. 운영 DB 쓰기는 Irene 지시 없이 못 함.
