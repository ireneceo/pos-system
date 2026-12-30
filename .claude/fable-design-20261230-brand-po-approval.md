# 브랜드 발주 승인 — 매니저가 보내면 브랜드 제너럴이 승인 (Fable 설계 · 2026-12-30)

> Irene 원문: «브랜드제너럴에서 발주를 할 때도 승인절차가 있어야 하는데. 레스토랑 오너처럼 브랜드제너럴에서도 매니저가 발주하면 브랜드제너럴 총괄이 승인하게 해줄래? 역할 페이지를 아예 나눌 필요는 없을 것 같은데. 아니면 더 좋은 방법이 있어? fable»
>
> 이 문서 = 구현 지시서. **여기 없는 판단이 필요해지면 구현을 멈추고 Fable 에 다시 묻는다.**
> 끝난 뒤 Fable 검증(gate) 1회 필수 — 돈이 나가는 길의 권한을 바꾼다.

---

## 0. Irene 에게 전할 답 (그대로 옮겨도 됨)

**역할 화면을 나누지 않는 쪽이 맞습니다. 더 좋은 방법은 «새로 만들지 않고 매장 오너 승인을 브랜드까지 넓히는 것» 입니다.**

- 매니저와 제너럴은 지금처럼 **같은 발주 화면**을 씁니다. 달라지는 것은 하나 — 매니저가 «보내기» 를 누르면 공급업체로 바로 안 나가고 «승인 대기» 가 되고, 제너럴 화면에만 «승인 대기» 탭이 생겨 거기서 승인·반려합니다.
- 제너럴이 직접 보내는 발주는 승인 없이 바로 나갑니다(승인하는 사람이 보낸 것).
- 매장 오너 승인과 **같은 문 하나**를 지나게 하므로, 보내기·한꺼번에 보내기·외부 업체 «보냄 표시»·이미 결제함(선금)·보낸 뒤 수정·정기 발주·공급업체가 대신 넣은 주문·공급업체가 금액을 올린 수정이 전부 한 번에 막힙니다. 따로 만들면 이 중 몇 개가 빠집니다(실제로 매장 쪽에서 두 길이 빠졌던 적이 있음).
- 사이드바 메뉴는 늘리지 않습니다. 제너럴은 발주 내역 위 탭, 할 일 메뉴, 메일·알림으로 들어갑니다.

**제가 정한 기본값 4개 (다르게 원하시면 한 마디로 바꿀 수 있습니다 — 모두 되돌릴 수 있는 선택):**

| | 정한 것 | 까닭 |
|---|---|---|
| ① 누가 승인 | 그 브랜드의 **브랜드 제너럴 전원**(브랜드 주인 + 그 브랜드에 배정된 제너럴) | 지금도 배정된 제너럴은 주인과 같은 화면·같은 권한. 주인만으로 좁히면 주인이 자리를 비울 때 발주가 멈춤. 운영에선 with MIN 의 23번(주인)·11번(배정) 두 분 |
| ② 기본 켬/끔 | **매니저가 있는 브랜드는 기본 켬**, 제너럴이 브랜드별로 끌 수 있음. 매니저가 없는 브랜드는 아무것도 안 바뀜 | 매장 오너 승인과 같은 기본값. 운영에서 켜지는 곳 = 브랜드 1(매니저 2명)·브랜드 4(매니저 1명) |
| ③ 승인 예외 규칙 | 이번엔 **없음**(«이 업체·이 품목은 묻지 말고 보내» — 매장 오너에만 있는 것) | 운영에 매니저 발주가 아직 0건. 쓰임을 본 뒤 필요하면 덧붙임. 없어도 «더 많이 묻는» 쪽이라 안전 |
| ④ 푸드코트 | 이번엔 **안 함** | 요청이 브랜드만. 같은 문에 한 갈래만 더하면 되게 만들어 둠 |

**검토했지만 권하지 않는 방법:** 금액 한도(«RM 500 이하는 자동 승인»)·매니저별 «승인 없이 발주» 권한 — 둘 다 좋은 다음 단계지만, 매니저 발주 실적이 0건이라 한도를 정할 근거가 없고, 매니저 메뉴 권한은 아직 서버가 강제하지 않아 그 위에 돈 통제를 얹으면 구멍이 됩니다. 이번 구조에 나중에 얹을 수 있습니다.

**Irene 에게 꼭 물어야 하는 것: 없음.** 위 ①~④ 는 기본값대로 진행하고 보고에 한 줄로 알리면 됩니다.

**배포되면 달라지는 것(미리 알림):** 브랜드 1·4 의 매니저가 보낸 발주는 그날부터 제너럴 승인을 기다립니다. 제너럴에게 메일·알림이 갑니다. 이미 나간 발주는 그대로이고, 매니저가 그 발주를 **고치면** 그때 승인 대기로 들어갑니다.

---

## 1. 규칙 (단일 진실)

### 1-1. 판정 — «이 발주는 승인이 필요한가»

브랜드 발주(`po.entity_type === 'brand'`)는 아래 **셋이 모두 참**일 때 승인 대상.

1. 그 브랜드에 **승인자**가 1명 이상 있다 — `brandApproverUserIds(brandId)` (§2-1)
2. 그 브랜드에 **매니저**가 1명 이상 있다 — `brandHasManager(brandId)` (§2-1)
3. `brands.operation_settings.requirePoApproval !== false` (칸이 없으면 켬)

reason 값: `no_approver` · `no_manager` · `master_off` · `required`. 브랜드에는 예외 규칙이 없으므로 `required` 일 때 blocking = 모든 줄.
매장(`restaurant`)은 지금과 100% 같다. 푸드코트·그 밖은 `required:false`(`not_applicable`).

### 1-2. 행위자 예외 — «승인자가 보낸 것은 승인 생략»

`isApproverFor(user, entityType, entityId, t)`:
- restaurant → 지금 그대로(`resolveOwnerRestaurantIds` 에 포함)
- brand → `user.role === 'Brand General'` ∧ (그 브랜드 `owner_id === user.id` ∨ `Number(user.brand_id) === brandId`)
  — `utils/managerBrandScope.brandIdsForUser` 의 Brand General 갈래와 **같은 답**(소유 ∪ 배정). 형제 브랜드는 넣지 않는다.
- System Admin 은 지금처럼 제출 예외가 아니다(승인 라우트에서는 전체 허용 그대로).

행위자가 없는 길(정기 발주 실행 · 공급업체 대리 주문)과 공급업체 인상 수정은 매장과 똑같이 예외 없음.

### 1-3. 길마다 결과 (매장 규칙을 그대로 따른다 — 새 규칙 없음)

| 길 | 매니저 | 제너럴(그 브랜드) |
|---|---|---|
| submit · bulk auto_submit · mark-sent-external | 승인 대기 | 바로 나감(이력 `owner_signed:true`) |
| direct-purchase(이미 사 왔고 결제) · 선금 | 신고만 남고 승인 대기 → 승인 때 받음·결제 기록(기존 그대로) | 바로 기록 |
| 보낸 뒤 구매자 수정(amend) | 승인 대기로 되돌아감 | 게이트 없음 |
| 제너럴이 승인·직접 보낸 발주를 매니저가 수정 | 막힘(`OWNER_APPROVED` 그대로) | 가능 |
| 정기 발주 틀 만들기·고치기 | 틀 `pending_approval` | 틀 `active` + 승인자=작성자 |
| 정기 발주 실행(스케줄러) | 틀이 승인됐고 허용폭 안이면 통과, 아니면 승인 대기 — 기존 로직 그대로 | 같음 |
| 공급업체 대리 주문 · 공급업체 인상 수정 | 승인 대기(행위자 무관) | 승인 대기(행위자 무관) |
| 승인 · 반려 · 승인취소 · 스위치 바꾸기 | 403/404 | 가능 |

### 1-4. 스위치

- 저장: `brands.operation_settings.requirePoApproval` (boolean). **마이그레이션 없음**(칸이 이미 있고 발주·정기 발주 틀의 승인 칸은 entity 공용).
- 바꿀 수 있는 사람: 그 브랜드 승인자 · System Admin. 전용 라우트로만 쓴다(§2-3).
- `PUT /api/brands/company-info` 의 operation_settings 병합에서 **이 키는 항상 버린다**(`delete incoming.requirePoApproval`) — 매니저도 부를 수 있는 라우트라 그대로 두면 매니저가 끈다. `PUT /api/brands/:id` 는 operation_settings 를 받지 않는 것을 구현 때 눈으로 확인(받고 있으면 같은 처리).
- 브랜드별 값이다(같은 주인 브랜드끼리 달라도 됨 — 결제 설정 7칸 일치 검사 B-ACC 와 무관).

---

## 2. 서버

> ⚠ 다른 방의 미커밋 변경이 있는 파일: `badgeCounts.js` · `brands-core.js` · `notification-settings.js` · `purchase-orders-crud.js` · `services/todos/kinds.js` · `utils/notificationTemplates.js` · `locales/*/email.json`. **Edit 로 덧붙이기만**, 통째 쓰기·되돌리기 금지. 작업 전 `git status` 로 다시 확인.
> ⛔ 인쇄·KDS 보호 파일 무접촉. `MainLayout.tsx` 는 이번에 **안 고친다**(§3-5). 끝나고 `check-print-guard.js` 변경 0.

### 2-1. `utils/poOwnerApproval.js` — 판정을 구매자 종류 공용으로

파일·함수 이름은 그대로 둔다(부르는 곳이 많다). 더하는 것:

```js
const APPROVER_LABEL = { restaurant: 'Owner', brand: 'Brand General' };
const approverLabel = (entityType) => APPROVER_LABEL[entityType] || 'Owner';

/** 브랜드 승인자 = 활성 Brand General 중 (주인 ∪ 배정 ∪ 브랜드 제너럴 모자). */
async function brandApproverUserIds(brandId, t)
//  SELECT u.id FROM users u JOIN brands b ON b.id = :bid
//   WHERE u.is_active = 1 AND u.role = 'Brand General' AND (u.id = b.owner_id OR u.brand_id = b.id)
//  UNION
//  SELECT uc.user_id FROM user_contexts uc JOIN users u ON u.id = uc.user_id
//   WHERE uc.entity_type='brand' AND uc.entity_id = :bid AND uc.role='Brand General' AND u.is_active = 1

/** 이 브랜드를 홈으로 둔 활성 매니저가 있는가(자체 계정 ∪ 매니저 모자). */
async function brandHasManager(brandId, t)
//  users(role='Brand Manager', brand_id=:bid, is_active=1) 또는 user_contexts(brand, :bid, 'Brand Manager')+활성

async function isBrandApprover(user, brandId, t)      // §1-2
async function isApproverFor(user, entityType, entityId, t)
async function resolveApproverScope(user)             // { restaurantIds, brandIds }
//  restaurantIds = resolveOwnerRestaurantIds(user) (지금 그대로 · 역할 무관)
//  brandIds = user.role === 'Brand General' ? brandIdsForUser(user) : []

/** 구매자 종류 공용 판정 — evaluatePoApproval 과 정기 발주 틀이 같이 부른다. */
async function evaluateEntityApproval({ entity_type, entity_id, seller_type, seller_entity_id, lines }, t)
//  restaurant → Restaurant 를 읽어 기존 evaluateApproval 그대로
//  brand      → §1-1 (Brand.findByPk attributes ['id','operation_settings'])
//  그 밖       → { required:false, reason:'not_applicable', … }
```

- **모든 쿼리에 `transaction: t` 를 넘긴다.** 트랜잭션 안에서 `brandIdsForUser` 를 부르지 않는다(t 를 못 받는다 → 2026-11-02 연결 풀 멈춤과 같은 모양). 트랜잭션 안 판정은 `isBrandApprover` 만.
- `evaluatePoApproval(po, t)` — 맨 위 `entity_type !== 'restaurant'` 조기 반환을 없애고 줄을 읽은 뒤 `evaluateEntityApproval` 로.
- `applySubmitGate` — `if (po.entity_type === 'restaurant') { … }` 감싸기를 없애고: `verdict = evaluatePoApproval(po, t)` → `needsApproval && actor` 면 `byOwner = await isApproverFor(actor, po.entity_type, po.entity_id, t)`. 예외 규칙 갈래(exemptKind)는 매장에서만 나오므로 그대로.
- `isApprovalRequiredForPo` — `entity_type !== 'restaurant'` 조기 반환 삭제.
- `applyBuyerAmendGate` — 행위자 예외를 `isApproverFor` 로.
- `isOwnerActorForPo` — SA·`buyerIsOwnerView` 그대로, 그 뒤 `return isApproverFor(user, po.entity_type, po.entity_id, t)`.
- 이력 문구는 `approverLabel(po.entity_type)` 로: `Awaiting {L} approval` · `Submitted by {L} (approval skipped)` · `Pre-approved by {L} via standing order #…` · `Awaiting {L} approval — seller raised…/buyer edited…`. 매장은 글자 하나 안 바뀐다.
  **`owner_signed: true` 표식은 브랜드도 같은 이름으로 단다**(= «승인자가 손댐»). `utils/poAmend.js` 의 `OWNER_SIGNED_NOTE` 정규식은 옛 이력용이라 고치지 않는다.
- `keepPoMasterUnlessOwner`·`isPoMasterLocked`·`isApprovalRequiredForRestaurant`·`restaurantHasOwner` 는 매장 전용 그대로.
- exports 에 새 함수 추가.

### 2-2. 판정을 직접 가르던 곳 — 전부 위 함수로 (빠지면 우회)

| 파일 | 지금 | 바꿈 |
|---|---|---|
| `routes/purchase-orders-crud.js` ~412 `approval_preview` | restaurant 만 | `entity_type` 이 restaurant·brand 인 draft 전부. `byOwner = v.required && await isApproverFor(req.user, plain.entity_type, plain.entity_id)` (목록 한 번에 `resolveApproverScope` 를 구해 Set 으로 봐도 됨 — 같은 답). reason 은 지금 값 `'owner_submitter'` 그대로 |
| `routes/purchase-orders-recurring.js` `approvalStateFor` | restaurant 만 | `evaluateEntityApproval({entity_type, entity_id, …})` + `byOwner = isApproverFor(user, entityType, entityId)` |
| `services/poScheduleService.js` | 승인 판정은 `applySubmitGate` 경유 | **고칠 것 없음** 확인만(195줄 매장 정지 검사는 승인과 무관 — 그대로) |
| `services/poNotifications.js` `fireOwnerApprovalPendingNotification` | restaurant 아니면 return | brand 면 수신자 = `brandApproverUserIds(po.entity_id)`, 자격 `{ kind:'brand', entity_type:'brand', entity_id, entity_name }`(이름은 `getEntityAddressees('brand', id)` 가 주는 것과 같은 값). 템플릿에 `approverKind: 'brand'` |
| `services/poNotifications.js` `fireOwnerApprovalResultNotification` | 공용 | 템플릿에 `approverKind`(po.entity_type 로) 만 넘김 |
| `services/poScheduleNotifications.js` ~103 | restaurant 아니면 return | 위와 같은 수신자 규칙 |
| `routes/seller-orders.js` · `routes/purchase-orders-amend.js` · `routes/purchase-orders-workflow.js` | 공용 함수 호출 | **고칠 것 없음** — 단 workflow direct-purchase 의 `APPROVAL_REQUIRED` 문구(«이 매장은 … 오너 승인») 는 브랜드 발주면 `This order needs Brand General approval. Mark as Sent → after approval use Receive & pay.` |

구현 마지막에 `grep -n "entity_type !== 'restaurant'\|entity_type === 'restaurant'" ` 를 위 파일들과 `routes/purchase-orders-approval.js` 에 돌려, **승인과 관련된** 갈래가 이 표·§2-3 밖에 남지 않았는지 확인하고 보고에 결과를 적는다.

### 2-3. `routes/purchase-orders-approval.js`

- `requireOwnerScope`: `resolveApproverScope(user)` 로 `req.ownerRestaurantIds`(그대로) + `req.approverBrandIds` 를 채운다. **둘 다 비면 403.** SA 는 지금 그대로(전체).
- `ownsPO(po, req)`: restaurant → 지금 그대로 · brand → `req.approverBrandIds.includes(po.entity_id)` · SA 는 restaurant·brand 모두 true · 그 밖 false.
- `GET /pending-approval`: where = status `pending_approval` ∧ ((restaurant ∧ id ∈ restaurantIds) ∨ (brand ∧ id ∈ brandIds)) — 빈 쪽은 조건에서 뺀다. SA = entity_type ∈ (restaurant, brand).
  응답 행에 `buyer_name`(매장 이름 또는 브랜드 이름)·`created_by_name` 추가. `restaurant_name` 은 매장 행에 지금처럼.
- `approve`·`reject`·`revoke-approval`: 범위 검사가 `ownsPO` 라 그대로 넓어진다. 이력 문구의 `Owner` 를 `approverLabel(po.entity_type)` 로(`Approved by {L}…` · `Approval revoked by {L}…`). 결제·신고·선금 갈래는 **한 줄도 바꾸지 않는다**.
- 정기 발주 틀: `ownsSchedule`·`ownerSchedulesWhere` 를 같은 두 갈래로. `withRestaurantNames` 는 브랜드 틀이면 브랜드 이름을 같은 칸에. `Rejected/Paused/Ended by Owner` → `approverLabel`.
- 예외 규칙 라우트(`approval-exemptions…`)와 `PUT approval-master {restaurant_id}`: **매장 전용 그대로**(`ownsRestaurantId` — 제너럴은 restaurantIds 가 비어 403).
- 새 라우트 2개(이 파일 · `/:id` 라우트보다 앞):
  - `GET /purchase-orders/approval-master/brands` — `authenticateToken` + `requireOwnerScope`. 응답 `data: [{ brand_id, name, on, has_manager }]` (대상 = `req.approverBrandIds`, SA 는 `?brand_id=` 필수).
  - `PUT /purchase-orders/approval-master/brand` `{ brand_id, on:boolean }` — 범위 밖 403. 기존 매장 PUT 과 같은 방식(행 잠금 → 원문 읽기 → 이 키만 → 저장). JSON 파싱 실패면 **덮어쓰지 않고 500**(`brand-stock-settings.js` 와 같은 원칙). `logActivity` 는 `brand-stock-settings.js` PUT 과 같은 모양(`entity_type:'brand_settings'`, `entity_name:'requirePoApproval'`).

### 2-4. 빨간 점 · 할 일 · 알림

- `services/todos/conditions.js` `poApprovalWhere(restaurantIds, brandIds = [])` — brandIds 가 비면 **지금과 같은 모양**을 돌려준다(오너 결과 불변). 있으면 §2-3 과 같은 OR.
- `routes/badgeCounts.js` — Brand General 일 때 `counts.poApprovals = PurchaseOrder.count(poApprovalWhere([], brandIds))`. 오너 블록은 안 건드린다. (탭 띠가 이 값을 읽는다. 사이드바는 이 값을 오너 메뉴에서만 쓴다.)
- `services/todos/kinds.js` `po_approvals` — 한 항목 그대로 두고 `roles: [...OWNER, 'Brand General']`, 가드 `ownerScopeMw` 를 `resolveApproverScope` 로(둘 다 비면 403), 건수·정기 발주 틀 건수는 두 갈래 where, link = 제너럴이면 `/pos/purchase-orders/approvals`. 매니저 권한 키 검사는 붙이지 않는다(제너럴 전용).
- `routes/notification-settings.js` — `po_approval_pending.roles` 에 `'Brand General'`, `po_approval_result.roles` 에 `'Brand General','Brand Manager'`. 설명 문구는 «Owner» 를 «approver (Owner / Brand General)» 로.
- `utils/notificationLinks.js` — `po_approvals: { owner: '/pos/owner/po-approvals', brand: '/pos/purchase-orders/approvals' }`. 끝나고 `node scripts/check-notification-links.js`.
- `utils/notificationTemplates.js` `poApprovalPendingEmail`·`poApprovalResultEmail`(+ 정기 발주 틀 승인 메일) — `approverKind` 가 `'brand'` 면 «Owner» 자리에 브랜드 제너럴 말을 쓴다. 문장은 `locales/{en,ko,zh,ms}/email.json` 에 **새 키로 덧붙임**(옛 키 수정 금지). 메일 객체 spread 금지(`mailFor`·`Object.assign`).

### 2-5. `routes/brands-core.js`
`PUT /company-info` 의 병합 직전에 `delete incoming.requirePoApproval;` 한 줄 + 주석(§1-4).

---

## 3. 화면

원칙: **새 화면·새 표·새 단추 부품 0.** 오너 승인 화면(`OwnerPoApprovalsPage`)을 제너럴에게 그대로 열어 준다. RA 기준 공용 부품만.

### 3-1. 라우트 — `App.tsx`
`/pos/purchase-orders/approvals` → `OwnerPoApprovalsPage`, `requiredRole={['Brand General']}`. `/pos/purchase-orders/:id` 보다 앞. (`AuthContext` 가 `/pos/purchase-orders/*` 를 이미 허용 — 허용 화면 시드·사이드바 변경 없음.)

### 3-2. `pages/Owner/OwnerPoApprovalsPage.tsx`
`const brandMode = user?.role === 'Brand General'`. 바꾸는 곳만:
- `scopedUrl` — `entity_type=${row.entity_type}&entity_id=${row.entity_id}` (매장 행은 결과가 지금과 같다).
- 표의 «Restaurant» 칸 → brandMode 면 머리글 «Brand», 값 `row.buyer_name`, 그 아래 작은 글씨로 `row.created_by_name`(누가 올렸나). 반려 창의 이름도 `buyer_name`.
- «이 업체는 앞으로 묻지 않기»(예외 규칙 빠른 추가 — 239줄 근처)와 `OwnerApprovalRulesPanel` 은 brandMode 에서 **렌더하지 않는다**(그 부품은 다른 방 미커밋 변경이 있어 무접촉).
- `?view=rules` → brandMode 면 새 작은 부품 `components/PurchaseOrders/BrandApprovalSwitchPanel.tsx`: `GET …/approval-master/brands` 의 브랜드마다 한 줄 — 브랜드 이름 · 켬/끔 토글(공용 토글 부품) · `has_manager=false` 면 «매니저가 없어 지금은 적용되지 않습니다» 한 줄. 토글 → `PUT …/approval-master/brand`. 저장 실패 안내는 창 맨 위 규칙대로.
- 문구의 «Owner» 는 §3-6.
- 결제 같이 적기·신고 표시·마감 경고·보내기 단추(WhatsApp·PDF·Email)는 그대로 둔다.

### 3-3. `components/PurchaseOrders/OwnerPoTabs.tsx`
- 역할이 Brand General 이면 경로만 다르다: pending → `/pos/purchase-orders/approvals`, rules → `/pos/purchase-orders/approvals?view=rules`(탭 이름 «Approval setting»). approved·standing 은 같은 경로.
- `active` 에 `'none'` 허용(아무 탭도 강조 안 함).

### 3-4. 발주 내역·정기 발주·상세·발주 대기
- `PurchaseOrdersPage.tsx`: `const isBrandApprover = role === 'Brand General'`. **`isOwner` 는 건드리지 않는다**(수령 숨김 등 오너 전용 동작이 딸려 있다). 더하는 것만:
  - 탭 띠: `isBrandApprover && <OwnerPoTabs active={approvedOnly ? 'approved' : 'none'} …/>` (제너럴에겐 이 화면이 전체 발주 목록이라 «승인 완료» 를 늘 강조하지 않는다).
  - `approved=1` 요청 파라미터·«승인 완료만» 단추·승인취소 단추(`approval_revocable`)를 `isOwner || isBrandApprover` 로.
- `RecurringOrdersPage.tsx`: 제너럴에게 `<OwnerPoTabs active="standing" />` 만. 틀 승인·반려는 승인 화면의 두 번째 목록(오너와 같음)에서.
- `PurchaseOrderDetailPage.tsx`: 승인취소 단추 조건 = 지금 조건 ∨ (`role==='Brand General'` ∧ `detail.entity_type==='brand'`). 매니저에게는 안 보이게(눌러도 서버가 403). 문구 §3-6.
- `PurchaseOrderStagingPage.tsx`: 로직 그대로(`approval_preview.required` 가 매니저에게만 true). 문구 §3-6.
- `NewPurchaseOrderPage.tsx`: 다른 방 미커밋 변경 있음 — **무접촉**.

### 3-5. 사이드바 — 이번엔 안 건드림
`MainLayout.tsx` 는 인쇄 보호 파일이라 메뉴 한 줄도 지문이 바뀐다. 제너럴의 들머리는 ①발주 내역·정기 발주 위 탭 띠(대기 수 표시) ②할 일 메뉴 ③메일·알림 링크. 사이드바 빨간 점은 **하지 않는다**(나중에 Irene 이 원하면 인쇄 지문 재등록과 함께 따로).

### 3-6. 말 — «Owner» 가 브랜드 사람에게 보이지 않게
- 판단 기준은 발주의 `entity_type`(목록·상세 행에 이미 있음). 서버 칸을 새로 만들지 않는다.
- 작은 유틸 `utils/poApproverWord.ts`: `approverKey(key, entityType)` → brand 면 `${key}Brand`, 아니면 `key`.
- 대상 = `public/locales/en/purchaseOrders.json` 에서 값에 «Owner» 가 들어간 키 중 **발주 대기·상세·내역·정기 발주·승인 화면이 쓰는 것**(예: `staging.sendAfterApproval` · `detail.rejectedByOwner` · `detail.editItems.savedPendingApproval` · `ownerApprovals.*` 중 Owner 를 말하는 것). 각 키에 `…Brand` 짝을 en·ko·zh·ms 네 언어에 더하고 그 호출부만 `approverKey` 로 바꾼다. 옛 키·옛 문장은 수정 금지.
- 브랜드 제너럴을 부르는 말은 **이미 있는 역할 이름 번역**(common 의 Brand General)을 그대로 쓴다 — 새 말을 짓지 않는다.
- 할 일(`todos.json` `po_approvals`) 문구가 Owner 를 말하면 같은 방식으로 짝 키.
- `npm run i18n:verify` 통과.

---

## 4. 검증 (구현자가 돌리고, 판정은 Fable gate)

데모 브랜드 10 · `demo-brand@purplehere.com`(제너럴) · `test-brand-manager@example.com`(매니저). 설정을 바꾸는 검사는 **원본 먼저 저장 → finally 복원**. 만든 발주는 검사가 지운다(끊기면 남는 것 주의 — 메모리 `reference_health_check_killed_leaves_owner`).

health-check 에 «브랜드 발주 승인» 묶음(새 케이스):
1. 매니저 submit → `pending_approval` · `approval_required=1`
2. 제너럴 submit → `submitted` · 마지막 이력 `owner_signed:true`
3. 스위치 끔 → 매니저 submit → `submitted` (복원)
4. 매니저가 approve → 403 · 매장 오너가 브랜드 발주 approve → 404 · 다른 회사 제너럴 → 404
5. 제너럴 approve → `submitted`+`approved_by_user_id` · reject → `draft`+사유 · revoke → `pending_approval`
6. 제너럴 대기 목록 = 자기 브랜드 것만 · 오너 대기 목록에 브랜드 발주 0건
7. 매니저 `PUT approval-master/brand` → 403 · 매니저 `PUT /brands/company-info {operation_settings:{requirePoApproval:false}}` → 값 그대로
8. 보낸 발주를 매니저가 amend → `pending_approval` · 제너럴이 승인한 발주를 매니저가 amend → `OWNER_APPROVED` · 제너럴 amend → 게이트 없음
9. draft 목록 `approval_preview.required`: 매니저 true · 제너럴 false
10. 제너럴 `badge-counts.poApprovals` = 할 일 `po_approvals` 건수 = 대기 목록 길이
11. 정기 발주 틀: 매니저가 만들면 `pending_approval` · 제너럴이 만들면 `active`
12. 개발 DB 의 모든 Brand General × 모든 브랜드에서 `isBrandApprover` ⇔ `brandIdsForUser` 포함 여부가 같다
13. 매니저가 없는 브랜드(시험용으로 판정 함수만 호출) → `no_manager` · 푸드코트 발주 → `not_applicable`
14. 기존 매장 오너 승인 케이스 전부 그대로 통과(문구·상태 불변)

고장 주입(반증 · 프론트 빌드 전에 서버에서 몰아서): ① `evaluateEntityApproval` 의 brand 갈래를 `required:false` 로 → 1·8·11 실패 확인 ② `ownsPO` 의 brand 갈래를 항상 true 로 → 4 실패 확인 ③ company-info 의 `delete` 줄 제거 → 7 실패 확인. 주입 뒤 원복(git checkout·reset 금지 — 손으로).

그 밖: `check-sensitive-diff.js` · `check-print-guard.js`(변경 0) · `check-design-guard.js` · `check-notification-links.js` · `npm run typecheck` · 프론트 변경 확정 뒤 `build:dev` 1회 → `verify-all --full` 1회. 실브라우저로 제너럴 승인 화면·설정 탭·매니저 발주 대기 화면 mount(크래시·console.error 0).

확인 못 한 것은 «확인 못 함» 으로 적는다. 메일 실제 수신은 개발서버 메일 가드 범위 안에서만.

---

## 5. 문서 · 기록

- `docs/PURCHASE_ORDER_SYSTEM.md` §G 끝에 «G-9 브랜드 발주 승인» — 이 문서 §1 규칙 요약 + 경로.
- `docs/DECISIONS.md` 새 줄(다음 번호): «브랜드 발주 승인 = 매장 오너 승인과 같은 문 · 승인자 = 그 브랜드 제너럴 전원 · 매니저 있는 브랜드 기본 켬 · 예외 규칙·푸드코트 제외» · 강제 장치 = health-check «브랜드 발주 승인».
- 릴리즈 노트 한 줄(브랜드 제너럴·매니저 대상). 랜딩·FAQ 는 이번에 손대지 않는다.

## 6. 하지 않는 것 (범위 밖 — 손대면 설계 이탈)

푸드코트 승인 · 브랜드 승인 예외 규칙 · 금액 한도 · 매니저별 승인 면제 권한 · 사이드바 메뉴/빨간 점 · 승인 화면 새로 만들기 · `po_approval_exemptions` 표 변경 · 마이그레이션 · 매장 오너 승인 동작/문구 변경 · 결제·신고·선금 로직 변경.

## 7. 순서

1. `poOwnerApproval.js`(§2-1) → 2. 판정 호출부(§2-2) → 3. 승인 라우터(§2-3) → 4. 빨간 점·할 일·알림·brands-core(§2-4·2-5) → 5. health-check 케이스 + 고장 주입 3건 → 6. 화면(§3) + 번역 → 7. 빌드 1회 · `verify-all --full` 1회 → 8. 문서(§5) → 9. Fable gate.

## 8. 근거로 본 실측

- 운영 브랜드 주인 7행 전부 역할 Brand General·활성. 브랜드 1: 주인 23 · 배정 제너럴 11 · 매니저 65 · 매니저 모자 22(본 역할 Restaurant Admin). 브랜드 4: 주인 24 · 매니저 49. 브랜드 5: 주인 29 · 매니저 없음.
- 운영 브랜드 발주 11건 전부 제너럴 작성 · 매니저 발주 0건 · 정기 발주 틀 0건 → 기존 데이터에 소급할 것 없음.
- 발주·정기 발주 틀의 승인 칸(`approval_required`·`approved_by_user_id`·`approved_at`·`rejected_reason`)과 상태 `pending_approval` 은 구매자 종류와 무관 → 스키마 변경 0.
- `AuthContext` 는 `/pos/purchase-orders/*` 를 브랜드 역할에 이미 허용. 사이드바(`MainLayout`)는 `badgeCounts.poApprovals` 를 오너 메뉴에서만 쓴다.
- `PUT /api/brands/company-info` 는 매니저도 부를 수 있고 operation_settings 를 병합한다 → 스위치 키를 여기서 버려야 한다.
