# 사실 — 오너 반려 뒤 표시·삭제 / 승인 때 주문 합치기 (2027-01-01 · 작업방 8c618ebd)

## Irene 원문
«레스토랑 오너가 리젝하면 어떻게 되는 거야? 리젝해도 어떤게 리젝된 건지 알 수도 없고 삭제도 못해.
그리고 레스토랑 오너가 발주승인할 때 체크해서 두 주문을 합치거나 할 수 없을까? 같은 업체로 발주하는데 나눠져서 와서 곤란해서.»

## 지금 반려하면 (코드)
- `routes/purchase-orders-approval.js` POST /:id/reject: pending_approval → draft · rejected_by/at/reason 기록 · 신고(direct_claim_*) 지움 · 정기 발주면 틀 일시정지 · 작성자에게 결과 알림.
- 오너 승인 화면(`pages/Owner/OwnerPoApprovalsPage.tsx`): 반려하면 목록에서 그냥 사라진다. 탭 = 승인 대기 / 승인 완료(발주내역 ?approved=1) / 정기 발주 / 승인 규칙(`components/PurchaseOrders/OwnerPoTabs.tsx`). 반려 보는 곳 없음.
- 발주내역(`PurchaseOrdersPage.tsx`): 반려된 것도 «Draft» 로만 보인다(rejected_* 를 쓰지 않음).
- 발주 대기(`PurchaseOrderStagingPage.tsx`): 반려 표시·사유 없음. 보통 초안과 구별 안 됨. 여기엔 Discard(DELETE /:id, 초안만) 있음.
- 상세(`PurchaseOrderDetailPage.tsx:1178`): 초안 + rejected_reason 이면 빨간 상자. 오너 화면 단추 = Submit · Edit · Cancel(상태 cancelled 로 남음). Delete 없음.
- rejected_* 는 다시 보내도 지워지지 않는다(정기 발주 틀만 지움).
- 서버는 오너의 DELETE /purchase-orders/:id?entity_type=restaurant&entity_id=N 을 이미 허용(middleware/buyerScope OWNER_ACTING_ROUTES · 라우트가 초안만). Brand General 도 자기 브랜드로 전환 가능(주인인 브랜드만. 승인자 범위 = 주인·배정·모자 는 더 넓다).
- 발주 대기 화면은 열 때마다 `POST /purchase-orders/consolidate-drafts` 로 같은 판매자 초안을 **자동으로** 하나로 합친다(가장 오래된 것이 남음 · 나머지는 merged_into 적고 소프트삭제 · 반려된 초안도 구분 없이 섞임).

## 지금 합치기
- 초안만 위 라우트로 합쳐진다. pending_approval 은 합칠 길이 없다. 옛 번호로 상세를 열면 404 PO_MERGED + merged_into → 화면이 남은 번호로 옮긴다(crud GET /:id).
- 승인은 1건씩(`POST /:id/approve`, expected_updated_at 로 바뀐 판 409).
- 총액 = `utils/purchaseOrderTotals.computeTotalsWithDelivery`(배송비·무료배송 기준 다시 계산, po 의 delivery_method·delivery_fee_waived 읽음).
- pending_approval 에 올 수 있는 것: 매장 직원 제출 / 정기 발주(schedule_id) / «이미 결제함» 신고(direct_claim_*) / 판매자가 올린 수정·구매자가 보낸 뒤 수정으로 되돌아온 것(판매자가 이미 봄 — utils/sellerVisibility.sellerHoldOf) / 승인취소로 되돌아온 것(결제가 refunded 일 수 있음) / 이어진 주문(split_root_po_id).
- 발주를 가리키는 다른 표: inventory_transactions · inventory_batches · cash_movements · purchase_order_returns · purchase_order_refunds · cost_change_logs · carrier_webhook_events (purchase_order_id), 발주 행의 영수증·인보이스 파일.

## 운영 실측 (읽기만)
- 전체 반려 5건, 모두 매장 29. 사유: «Cancel» 2 · «Cancelled» 1 · «Please add more items for the minimum order.» 1 · «수량 맞춰서 해주세요.» 1. 뒤의 둘은 매장이 나중에 지움.
- 매장 29 · 공급업체 122(외부): 497(RM208 · 직원 65 가 12-28 만듦)·520(RM26 · 직원 81 이 01-01 만듦)가 둘 다 승인 대기로 옴(같은 상품 Gimmari 가 두 주문에 3개·1개, 단가 같음). 오너가 01-01 14:35 에 직접 523(RM327)을 새로 만들어 보내고, 14:37 에 497·520 을 «Cancel» 로 반려. 522(RM30 같은 업체)는 취소. 497·520 은 지금도 초안으로 남아 매장 발주 대기에 표시 없이 있음.
- 직원이 발주를 승인으로 보내고 나면 그 다음 초안은 새 주문으로 시작한다(합쳐지는 것은 초안끼리만) — 나뉘는 까닭.

## 관련 결정
- D27 발주 대기 = 아직 안 보낸 초안만 · D79 브랜드 승인은 매장 오너 승인과 같은 문·같은 화면 · D62 이어진 주문 · D64 선금 · 보낸 발주 품목은 amend 로만 · 2026-11-04 오너가 바뀐 판을 못 본 채 승인하지 않게(PO_CHANGED).
- 문서 `docs/PURCHASE_ORDER_SYSTEM.md` §G.

## 기계적 제약
- 운영 쓰기 없음 · 인쇄/KDS 보호파일 무접촉 · 번역 4언어 · 새 표/칸이 필요하면 마이그+레지스트리 · 배포는 다음 배포 때.
