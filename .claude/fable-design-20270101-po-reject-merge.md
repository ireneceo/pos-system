# Fable 설계 — 오너 반려 뒤 표시·삭제 / 승인 대기 합치기 (2027-01-01)

사실: `.claude/fable-facts-20270101-po-reject-merge.md` · 내가 직접 읽은 코드: `routes/purchase-orders-approval.js`(approve·reject·pending-approval) · `routes/purchase-orders-workflow.js`(DELETE /:id · consolidate-drafts) · `routes/purchase-orders-crud.js`(목록·상세 PO_MERGED·mergeDraft) · `utils/sellerVisibility.js` · `utils/poOwnerApproval.js` · `models/PurchaseOrder*.js` · `OwnerPoApprovalsPage.tsx` · `OwnerPoTabs.tsx`.

## 0. 판단 요지

운영에서 반려 5건 중 3건의 사유가 «Cancel» 이다. 오너는 승인 화면의 «Reject» 를 **«이 발주 없애기»** 로 썼는데, 시스템은 **«매장에 돌려보내 고치게 하기»**(초안으로 되돌림)로만 처리했다. 그래서 ① 오너 쪽에선 사라져 무엇을 반려했는지 볼 곳이 없고 ② 매장 발주 대기에는 표시 없는 보통 초안으로 남고 ③ 그 초안은 다음에 같은 업체 물건을 담으면 **조용히 새 주문에 섞여 다시 올라온다**(mergeDraft 는 가장 오래된 초안에 합침 · consolidate 도 구분 없음). 세 번째가 실제 위험이다.

두 주문이 나뉘어 오는 까닭은 직원이 하나를 승인으로 보낸 뒤 담은 것은 새 초안이 되기 때문이고(정상), 승인 대기끼리 합칠 길이 없어서 오너는 523 을 새로 만들고 497·520 을 반려했다.

정하는 것:
- **A. 반려** — 반려 창에서 «돌려보내기(기본) / 없애기» 를 고른다 · 오너 승인 화면에 «반려» 탭(지금 반려 상태인 발주 · 삭제 가능) · 매장 발주 대기·발주내역·상세에 반려 표시. **새 상태·새 칸·마이그 없음.**
- **B. 합치기** — 승인 대기 목록에서 같은 매장·같은 업체 발주를 체크해 하나로 합친다(가장 오래된 번호가 남음). 합치기와 승인은 **따로**(합친 총액을 본 뒤 승인). **새 칸·마이그 없음.**

«반려됨» 의 정의(한 곳): **`status === 'draft' && rejected_at != null`**. 다시 보내면 초안이 아니므로 저절로 풀린다(초안으로 돌아오는 길은 반려뿐). `rejected_*` 는 지우지 않는다(지금 그대로).

---

## A. 반려

### A-1. 서버

**(1) 공용 손 `utils/poDiscard.js` (신규) — 초안 버리기 한 곳**
- `discardBlockOf(po, t)` → `null | { code:'PO_HAS_HISTORY', message }`. 아래 중 하나라도 있으면 막는다(돈·재고·다른 주문과 이어진 초안은 지우지 않고 Cancel 로 남겨야 한다):
  `payment_status !== 'unpaid'` · `paid_at` · `cash_movement_id` · `trade_invoice_id` · `received_at` · `split_root_po_id` · 품목 중 `quantity_received > 0` 또는 `shipped_at` · 이 발주를 가리키는 행이 있음(`inventory_transactions` · `inventory_batches` · `cash_movements` · `purchase_order_returns` · `purchase_order_refunds` — purchase_order_id 건수 > 0) · 이 발주를 `split_root_po_id` 로 가리키는 발주가 있음.
- `discardDraftPo(po, t, { actor, note })` — `status==='draft'` 확인 → `tracking_info` 에 `discarded: { at, by(actorFields), note, lines:[{description, quantity_ordered, unit, unit_price}] }` 를 적고(품목은 진짜로 지워지므로 지원용 흔적) → 품목 destroy → 발주 destroy(소프트). 지금 DELETE /:id 가 하는 일과 같다.
- **기존 `DELETE /purchase-orders/:id` 도 이 손으로 바꾼다**(복붙 금지). 달라지는 것은 위 차단 하나 — 409 `PO_HAS_HISTORY`. 보통 초안은 전과 100% 같다.
  - 팀원 실측(개발 DB · 운영 읽기): 초안 중 `discardBlockOf` 에 걸리는 건수. 0 이 아니면 어떤 것인지 보고에 적는다(막는 게 맞다 — 승인취소로 돌아와 결제가 refunded 인 것 등).

**(2) `POST /purchase-orders/:id/reject` — `discard: true` 칸 추가**
- 없거나 false = 지금과 100% 같다.
- true = 같은 트랜잭션에서 지금의 반려 처리(사유·rejected_* · 신고 5칸 NULL · 정기 발주 틀 일시정지 · 이력 메모 «Rejected by Owner: 사유») 뒤 `discardBlockOf` → 걸리면 **전체 롤백** 409 `PO_HAS_HISTORY`(화면: «이 발주는 결제·입고 기록이 있어 없앨 수 없습니다 — 돌려보내거나 상세에서 취소하세요») → 안 걸리면 `discardDraftPo(note:'Rejected and removed by <Owner|Brand General>')`.
- 사유는 둘 다 필수(지금 그대로).
- 알림: `fireOwnerApprovalResultNotification(po, { approved:false, reason, discarded:true })` — 문구에 «발주가 삭제되었습니다» 한 줄, 링크는 발주 상세가 아니라 **발주 대기 화면**(상세는 404). 품목표는 커밋 전에 읽어 넘긴다(지워진 뒤엔 `loadPoEmailItems` 가 빈다). 템플릿 4언어.
- 응답 `{ success, data:{ id, po_number }, discarded:true }`. `emitPoEvent(… 'seller-order-updated', { sellerSawBefore })` 는 지금 그대로.

**(3) `GET /purchase-orders/rejected` (신규 · approval 라우터 · requireOwnerScope)**
- `where = { ...approverWhere(req), status:'draft', rejected_at: { [Op.ne]: null } }` · items include · `rejected_at DESC`.
- 붙이는 값: `buyer_name` · `restaurant_name` · `seller_name` · `created_by_name` · `rejected_by_name` · `discard_block`(= `discardBlockOf` 의 code 또는 null). pending-approval 의 이름 해석기(buyerNamer·resolveSellers)를 그대로 쓴다.
- ⚠ `/purchase-orders/:id/…` 보다 **앞**에 둔다. 글자 경로라 `/:id` GET(숫자 아님 → 404)에 먹히지 않게 이 라우터에서 먼저 잡는지 실호출로 확인.

**(4) `POST /purchase-orders/:id/discard-rejected` (신규 · approval 라우터 · requireOwnerScope + ownsPO)**
- 조건: 반려됨(정의 그대로) 아니면 400 `NOT_REJECTED` · `discardBlockOf` 걸리면 409 · 통과 → `discardDraftPo(note:'Removed by <approver> after rejection')`.
- 까닭: 기존 DELETE 는 «그 매장으로 행동» 전환이 필요하고 브랜드 제너럴은 **주인인 브랜드만** 전환된다. 승인자 범위(주인·배정·모자)가 더 넓어, 자기가 반려한 것을 못 지우는 승인자가 생긴다. 승인자가 지울 수 있는 것은 **반려된 초안뿐** — 보통 초안(직원 장바구니)은 이 문으로 못 지운다.
- 알림 없음(반려 때 이미 알렸다).

**(5) 초안 합치기가 반려 표시를 잃지 않게 — `consolidate-drafts` 한 줄 규칙**
- 합쳐 남는 초안(primary)에 반려 표시가 없고 지워지는 초안 중 반려된 것이 있으면, 그중 `rejected_at` 이 가장 늦은 것의 `rejected_by_user_id·rejected_at·rejected_reason` 을 primary 에 옮긴다. primary 가 이미 반려됨이면 그대로.
- **반려된 초안을 자동 합치기에서 빼지 않는다**(판단): «최소 주문에 맞게 더 담아 주세요» 같은 돌려보내기는 매장이 더 담아 다시 보내는 것이 맞는 흐름이고, 담는 길은 장바구니(mergeDraft)뿐이다. «없애려던» 반려는 이제 (2)(4)로 오너가 직접 없앤다 — 남는 반려 초안은 «고쳐서 다시» 뿐이게 된다.
- mergeDraft(crud 1334~)는 손대지 않는다.

### A-2. 화면

**(1) 오너 승인 화면 반려 창** (`OwnerPoApprovalsPage.tsx` rejectTarget 창)
- 사유 칸 위에 고르기 2개(라디오 · 기본 = 첫째):
  - «Send back to the store» — 작은 글 «The store can fix it and send it again.»
  - «Reject and remove» — 작은 글 «The order is deleted. The store is told why.»
- 확인 단추 글: 첫째 «Send back» · 둘째 «Reject and remove»(danger `#EF4444` 공용 단추).
- 409 `PO_HAS_HISTORY` 면 창 맨 위 안내(창 저장 안내는 맨 위 — 기존 규칙)에 서버 문구.
- 브랜드 모드는 approverKey 로 «the store» → «the manager» 문구 갈래(기존 패턴).

**(2) 탭 «Rejected»** (`OwnerPoTabs.tsx` — pending 과 approved 사이 · `active: 'rejected'` 추가)
- 주소 `${approvalsPath}?view=rejected`(기존 `?view=rules` 와 같은 방식 · 같은 페이지 · 공용 DataTable).
- 열: PO 번호 · 매장(브랜드) · 업체 · 품목 수 · 합계 · **반려 사유**(아래 작은 글 «반려한 사람 · 날짜» — 매장 타임존 `formatDate`) · 동작 = «Details»(기존 openDetail) · «Delete»(danger-outline · ConfirmModal «이 발주를 삭제할까요? 공급업체에 보낸 적 없는 발주입니다.»).
- `discard_block` 이 있으면 Delete 대신 회색 글 «Has payment records — cancel from Details».
- 빈 상태 = `DataTableEmpty` 글만: «No rejected orders» / «Orders you send back stay here until the store resends or deletes them.»
- 탭 글에 건수는 붙이지 않는다(배지 API 를 늘리지 않음). 이 화면 안 StatCard 하나에 건수.
- 반려 직후 화면: 돌려보냈으면 대기 목록에서 빠지고(지금 그대로) 그 자리에 한 줄 안내 «Sent back — see Rejected»(탭으로 가는 링크 · 화면 상태만). 없앴으면 «Rejected and removed».

**(3) 매장 발주 대기** (`PurchaseOrderStagingPage.tsx` 초안 카드)
- 반려됨이면 카드 맨 위 빨간 띠(상세 1178 의 상자와 같은 색 `#FEF2F2/#FECACA/#991B1B`): «Rejected by Owner: {사유}» + 작은 글 날짜. 브랜드는 approverKey.
- 단추는 그대로(Submit·Discard 등). 새 단추 없음.

**(4) 발주내역** (`PurchaseOrdersPage.tsx`)
- 상태 칩: 반려됨이면 «Draft» 대신 «Rejected»(DataTableStatus danger 계열) + title/작은 글로 사유. 상태 필터·통계 건수(draft++)는 그대로 초안으로 센다.

**(5) 상세** — 지금 빨간 상자 그대로. 추가 없음.

번역: `purchaseOrders` 네임스페이스 4언어(en→ko→zh→ms) + 백엔드 메일 문구 4언어. 날짜는 매장 타임존.

### A-3. 하지 않는 것
- 새 상태 `rejected` — ENUM·판매자 숨김 목록·통계·필터 수십 곳이 갈린다. 정의 한 줄이면 충분하다.
- «없애기» 를 cancelled 로 남기기 — Irene 말은 «삭제». 기록으로 남기고 싶은 취소는 상세의 Cancel 이 이미 있다.
- 다시 보낸 발주에 «반려 뒤 재제출» 칩 — 요청 밖.
- 운영 497·520 데이터 손대기 — 배포 뒤 오너 «Rejected» 탭에 보이고 오너가 직접 지운다.

---

## B. 승인 대기 합치기

### B-1. 합칠 수 있는 발주 — `utils/poPendingMerge.js` (신규 · 판정 한 곳)

`mergeBlockOf(po, items)` → `null | code`. **하나라도 걸리면 그 발주는 합치기 대상이 아니다**:

| code | 조건 | 까닭 |
|---|---|---|
| `NOT_PENDING` | status ≠ pending_approval | |
| `SELLER_KNOWS` | `sellerHoldOf(po)` 있음 · 이력에 `created_by_seller` · `delivery_fee_waived` · `submitted_at` 있음 | 판매자가 이미 그 번호로 본 주문 — 합치면 판매자 쪽 주문이 사라진다 |
| `HAS_CLAIM` | `direct_claim_method` | 신고(이미 결제·이미 받음)는 그 발주 한 건의 돈·물건 |
| `HAS_MONEY_OR_STOCK` | `discardBlockOf` 와 같은 검사(결제·입고·금고·청구서·참조 행) + `receipt_url`·`external_invoice_url` | 파일·돈·재고가 옛 번호를 가리킨다 |
| `STANDING` | `schedule_id` | 승인이 틀의 기준 총액을 다시 쓴다 |
| `SPLIT` | `split_root_po_id` 또는 자식 있음 | 이어진 주문 |

같은 묶음 조건 `mergeKeyOf(po)` = `entity_type:entity_id|seller_type:seller_entity_id|currency|contract_id|delivery_method`. 키가 같은 것끼리만 합친다(수령 방식이 다르면 다른 묶음 — 배송비 규칙이 달라 오너가 조용히 고를 일이 아니다).

`GET /purchase-orders/pending-approval` 이 행마다 `merge_block`(code|null)·`merge_key` 를 붙인다 — 화면은 규칙을 다시 쓰지 않는다. (참조 행 건수는 목록에선 발주 id 묶음으로 한 번에 센다 — 행마다 쿼리 금지.)

### B-2. `POST /purchase-orders/merge-pending` (신규 · approval 라우터 · requireOwnerScope)

요청 `{ ids:[…2~10개], expected:{ "<id>": "<updated_at>" } }`.

한 트랜잭션:
1. id 오름차순으로 전부 `FOR UPDATE`(품목 포함). 하나라도 없거나 `ownsPO` 아님 → 404.
2. 발주마다 `expected` 대조(승인의 `expected_updated_at` 과 같은 비교) — 다르거나 빠졌으면 409 `PO_CHANGED`(오너가 본 판만 합친다 · 2026-11-04 규칙). **expected 는 필수**.
3. 전부 `mergeBlockOf === null` 이고 `mergeKeyOf` 가 같아야 한다 — 아니면 409 `NOT_MERGEABLE` + `{ id, block }`.
4. **남는 발주 = created_at 이 가장 이른 것**(같으면 id 작은 것 · 초안 합치기와 같은 규칙 · 고르지 않는다).
5. 품목 옮기기 — 나머지 발주의 줄을 하나씩:
   - 남는 발주에 **같은 줄**이 있으면 수량을 더하고 그 줄은 지운다. 같은 줄 = `ingredient_id · product_ingredient_id · product_id · brand_product_id · ingredient_seller_product_id · optionsKey(options) · unit · unit_price · unit_conversion · base_quantity · base_unit` 전부 같음. `quantity = round2(합)` · `line_total = round2(quantity × unit_price)` · notes 는 서로 다르면 « / » 로 이음(255자).
   - 하나라도 다르면(특히 **단가가 다르면**) 줄을 합치지 않고 `purchase_order_id` 만 바꿔 옮긴다 — 가격을 고르지 않는다.
6. 머리 칸: `notes` = 서로 다른 비어 있지 않은 것을 줄바꿈으로 이음 · `expected_delivery_date`·`delivery_address` = 남는 발주 값(비어 있으면 나머지 중 처음 있는 값) · 그 밖은 남는 발주 그대로(`created_by_user_id` 포함).
7. 총액 = `computeTotalsWithDelivery(남는 발주의 모든 줄, 남는 발주, { orderCurrency })` → subtotal·tax_amount·delivery_fee·delivery_fee_basis·total_amount (초안 합치기와 같은 호출).
8. 남는 발주 이력: `appendTrackingEvent(남는 발주, 'merged', 'Merged N orders by <Owner|Brand General>', null, { merged_from:[{ id, po_number, total_amount, created_by_user_id, lines:[{description, quantity_ordered, unit, unit_price}] }], total_before, total_after, ...actorFields })`.
   - ⚠ 이벤트 이름은 **상태 이름이 아니어야** 한다(`sellerHoldOf` 가 상태 이름만 센다) — `appendTrackingEvent` 가 'merged' 를 받아 발주 status 를 건드리지 않는지 팀원이 먼저 읽는다. 건드리면 status 를 안 바꾸는 기존 방식(amended 가 쓰는 길)을 쓴다.
   - 지워지는 발주의 `source==='stock'` 이벤트는 초안 합치기처럼 남는 발주로 옮긴다.
9. 나머지 발주: `tracking_info.merged_into = 남는 id` → destroy(소프트). → 옛 번호 상세·알림 링크는 기존 `PO_MERGED` 가 남는 발주로 보낸다(지금은 문구가 «This draft was merged» — «This order was merged» 로 한 단어 고침).
10. status·approval_required·rejected_* 는 손대지 않는다. updated_at 이 바뀌므로 옛 판으로 누른 승인은 PO_CHANGED 로 막힌다(의도).

커밋 뒤: 구매자 쪽 실시간 이벤트는 남는 발주에 기존 갱신 이벤트 1번(판매자 룸은 `emitPoEvent` 가 숨김 상태라 스스로 생략 — 확인). 알림 1종: 지워진 발주의 작성자(행위자 본인·남는 발주 작성자와 같으면 생략)에게 `po_approval_result` 범주로 «PO-520 이 오너에 의해 PO-497 에 합쳐졌습니다» · 링크 = 남는 발주 상세 · 4언어. 오너 승인 요청 알림은 다시 보내지 않는다.

응답 `{ success, data:{ id, po_number, total_amount, merged_ids:[…] } }`.

하지 않는 것: 가격 새로 고침 · 최소 주문 재검사(수량은 늘기만 한다) · 승인 예외 재판정(이미 승인 대기) · 합치면서 승인 · 되돌리기(나누기).

### B-3. 화면 (`OwnerPoApprovalsPage.tsx` 승인 대기 표)

- 맨 앞 체크 칸. **체크 상자는 `merge_block == null` 이고 같은 `merge_key` 의 다른 행이 하나 이상 있는 행에만** 보인다(혼자인 행엔 빈 칸). 그 행 업체 칸 아래 작은 글 «2 orders to this supplier».
- 하나를 체크하면 다른 `merge_key` 행의 상자는 비활성. 방금 승인한 행(approved 상태)은 상자 없음.
- 2개 이상 체크 → 표 **위** 한 줄 띠(바닥 고정 띠 아님 — 바닥 띠는 안내 카드에 덮인다): «2 selected · RM 234.00» + 단추 «Merge into one order»(primary) + «Clear».
- 확인 창(공용 Modal):
  - 제목 «Merge 2 orders?» · 본문: 발주마다 «PO 번호 · 보낸 사람 · 합계» 줄, 남는 번호에 «kept» 표시.
  - 안내 3줄: «Items go into {남는 번호}. The same item at the same price becomes one line.» / «Delivery fee is worked out again.» / «The other order number disappears. You still need to approve the merged order.»
  - 메모·배송 희망일·배송지가 서로 다르면 그 줄만 «Delivery date: {남는 값} (from {번호})» 로 알린다(화면이 가진 행으로 비교 — 서버 미리보기 없음).
  - 단추 «Merge»(busy 가드) · «Cancel».
- 성공: 목록 다시 읽기 → 남는 행 위에 초록 한 줄 «Merged — review the total and approve». 409 `PO_CHANGED`/`NOT_MERGEABLE` → 알림 창 + 목록 다시 읽기.
- 폰 카드 모드(≤1280)에서 체크 상자는 카드 첫 줄(번호 옆). 터치 크기 유지.
- 브랜드 제너럴 화면도 같은 표라 그대로 된다(D79 같은 문).

---

## C. 검증 설계 (팀원 실행 → 내 판정)

**health-check 계약(데모 매장 38 · 멱등 sweep · `[확인용]`)** — 각 가드는 제거했을 때 실패하는지 1회 반증:
1. 반려(기본) → draft + rejected_* · `GET /rejected` 에 나옴 · 다시 Submit → 목록에서 빠짐.
2. 반려 `discard:true` → 발주 소프트삭제·품목 0·`tracking_info.discarded.lines` 있음 · 작성자 알림 1통(링크가 상세 아님).
3. `discard-rejected`: 반려 안 된 초안 → 400 · 남의 매장 → 404 · 반려된 것 → 삭제. 직원·RA 토큰 → 403.
4. `PO_HAS_HISTORY`: 결제 refunded 인 반려 초안(승인+결제 → 결제 되돌림 → 승인취소 → 반려) → reject discard·discard-rejected·DELETE 셋 다 409, 발주 그대로. **반증: 차단 제거 시 이 검사가 실패.**
5. 초안 합치기: 반려 초안 + 새 초안 → 남는 초안이 반려됨 유지 · 새 초안(더 오래됨) + 반려 초안 → 표시가 옮겨짐.
6. 합치기 정상: 같은 업체 승인 대기 2건(같은 품목 3+1 같은 단가 · 다른 품목 1) → 남는 것 = 오래된 번호 · 줄 수 = 2 · 수량 4 · subtotal = 줄 합 · total = `computeTotalsWithDelivery` 재계산값과 같음(무료배송 기준을 넘기는 사례 1개 포함 — 합치기 전 배송비 2번 → 합친 뒤 0 또는 1번) · 지워진 번호 GET → 404 `PO_MERGED` + merged_into · 남는 발주 승인 → submitted, 판매자에겐 1건.
7. 합치기 차단: 단가 다른 같은 품목 → 줄 2개로 남음(합계 보존) · 신고 발주 / 정기 발주 / 판매자가 본 것(보낸 뒤 수정으로 돌아온 것) / 다른 업체 / 다른 매장 / pickup≠delivery → 409 `NOT_MERGEABLE`, **아무것도 안 바뀜** · expected 어긋남·빠짐 → 409 `PO_CHANGED` · 남의 매장 id 섞음 → 404. **반증: `SELLER_KNOWS`·`HAS_CLAIM` 검사 제거 시 실패.**
8. 합친 뒤 옛 updated_at 으로 approve → 409 `PO_CHANGED`.
9. 금액 보존: 합치기 전 줄 합(Σ line_total) = 합친 뒤 subtotal (소수 2자리).

**실브라우저(e2e 1 spec · 3회 연속)**: 오너 로그인 → 승인 대기에서 2건 체크 → 합치기 → 합친 행 승인 / 반려 창 두 갈래 / «Rejected» 탭 삭제 / 매장 발주 대기 빨간 띠 · 발주내역 «Rejected» 칩. 폰 폭 1회.

**게이트**: 프론트 확정 뒤 빌드 1회 → `verify-all --full` 1회 · `check-print-guard`(보호파일 무접촉) · `check-sensitive-diff`(주문 무결성 = gate 대상 → 끝나면 내 검증 1회) · i18n verify.

**기록**: `docs/PURCHASE_ORDER_SYSTEM.md` §G 에 «G-10 반려 두 갈래·반려 목록» «G-11 승인 대기 합치기» · `docs/DECISIONS.md` 새 번호 2줄(반려됨 정의 = draft+rejected_at · 합치기는 판매자가 모르는 첫 승인 대기만, 승인과 따로).

## D. 설계와 다른 판단이 필요해지면 즉시 중단

특히: `appendTrackingEvent` 가 상태 아닌 이름을 못 받는 경우 · `inventory_*` 등이 승인 대기 발주를 실제로 가리키는 사례가 개발 DB 에 있는 경우 · `GET /rejected` 가 crud 라우터에 먼저 먹히는 경우 · 보호파일을 건드려야 하는 경우.

## E. Irene 에게 물을 것

없음. (화면 표시·삭제 방식은 위에서 정했다. 보고에 한 줄: «운영의 497·520 은 배포 뒤 오너 화면 Rejected 탭에서 직접 지우면 됩니다».)
