# 브랜드 발주 승인 — Fable 완료 검증(gate) · 2026-12-30

설계: `.claude/fable-design-20261230-brand-po-approval.md` · 대상: 작업방 9a20a5c7 의 미커밋 변경

## 판정: 조건부 PASS — 배포 전 필수 1건(F1). 통과 마커는 지금 찍지 않음

이번에 바꾼 코드 자체는 설계대로이고 실호출로 확인됐다. 다만 **승인받은 발주를 매니저가 승인 없이 바꿀 수 있는 길 하나가 실호출로 재현**됐다(전부터 있던 코드 · 매장 오너 승인에도 같은 구멍). Irene 에게 «보낸 뒤 수정까지 한 번에 막힌다» 고 답한 기능이므로 이것을 닫아야 완료다.

---

## 1. 내가 직접 돌린 것 (개발서버 localhost:3001 · 만든 발주 2건은 지움 · 남은 것 0건 확인)

| # | 한 것 | 결과 |
|---|---|---|
| 1 | `health-check --grep="브랜드 발주 승인"` | 3/3 통과 |
| 2 | 매니저(2212) 초안 → submit | `pending_approval` |
| 3 | 승인 대기 중 매니저가 PUT·pay·receive-and-pay·mark-received·receive·mark-shipped | 전부 400, 상태 불변 |
| 4 | 매니저가 `approval-master/brands` · `schedules/pending-approval` · `schedules/owned` | 403 · 403 · 403 |
| 5 | 제너럴(22)이 매장 전용 라우트(`approval-exemptions` POST · `approval-master` PUT, 매장 38) | 403 · 403 (제너럴이 승인 라우터를 통과하게 됐어도 매장 쪽은 안 열림) |
| 6 | 제너럴 approve | `submitted` · `approved_by_user_id=22` |
| 7 | **승인된 그 발주에 매니저가 `PUT /api/purchase-orders/:id` 로 품목 교체(ingredient 3986 × 999 @ 99)** | **200 · 합계 42.00 → 98,901.00 · 상태 `submitted` 그대로 · 승인자 22 그대로** ← F1 |
| 8 | 매니저 direct-purchase + `send_for_approval` | `pending_approval` + 신고만 기록(결제·받음 안 적힘) |
| 9 | 제너럴 reject | `draft` · 신고 칸 비워짐 |
| 10 | `check-print-guard` | 8/8 변경 없음 |
| 11 | `check-notification-links` | 없는 주소 0건 |
| 12 | `check-sensitive-diff` | 게이트 대상 맞음(작업 폴더 전체 기준 — 다른 방 변경 포함) |

## 2. diff 대조 (설계 범위 밖 변경 0 인가)

- `utils/poOwnerApproval.js` · `routes/purchase-orders-approval.js` · `routes/purchase-orders-recurring.js` · `services/todos/conditions.js` · `services/poNotifications.js` · `services/poScheduleNotifications.js` · `utils/notificationLinks.js` · `routes/purchase-orders-workflow.js` · `services/poScheduleService.js`: 설계 §2 그대로. 매장 갈래는 문구·조건 모양이 그대로다(`approverEntityWhere` 는 브랜드가 비면 옛 모양 반환).
- 발주가 `submitted` 로 가는 곳은 `applySubmitGate`(2곳)와 approve 라우트뿐 — 게이트를 직접 가르는 곳이 남지 않았다. 호출 6곳(submit · mark-sent-external · bulk · direct-purchase · 공급업체 대리 주문 · 정기 발주 실행) 모두 같은 함수.
- 스위치(`requirePoApproval`)를 쓰는 곳 = 새 PUT 하나. `PUT /brands/company-info` 는 키를 버리고 병합(기존 값 보존), `PUT /brands/:id` 는 operation_settings 를 받지 않음 — 눈으로 확인.
- 매니저는 홈 브랜드 이름으로만 발주한다(`middleware/buyerScope` — 다른 브랜드는 GET 만). 그래서 «홈 매니저가 있는 브랜드» 판정(`brandHasManager`)으로 매니저 발주가 빠지는 길은 없다.
- 같은 파일에 섞인 다른 방 변경(`brands-core.js` 권한 정규화 · `badgeCounts.js` 댓글 수 · `kinds.js` mgrPerm · `purchase-orders-crud.js` MENU_NOT_STOCK_ITEM · `notification-settings.js` shared_price_changed · `notificationTemplates.js` sharedPriceChangedEmail)은 이 판정 범위 밖 — 보지 않았다.
- 화면: 새 화면 0 · 승인 화면 재사용 · `MainLayout.tsx` 의 이번 일 관련 변경 0 · 폰 화면 스크린샷(ko) 확인.

## 3. 설계 글자와 다른 4가지에 대한 판단

1. **정기 발주 틀 승인을 RecurringOrdersPage 에서** — 받아들임. 설계 §3-4 의 «승인 화면 두 번째 목록» 은 내가 사실을 잘못 적은 것이다. 오너와 같은 자리에서 하는 것이 설계 원칙(새로 만들지 않기)에 맞다.
2. **상세 주소에 `entity_type=brand&entity_id=`** — 받아들임. 소유 확인은 서버(`buyerScope` — owner_id 일치 아니면 403)가 한다. 화면은 주소 값을 옮기기만 한다.
3. **amend → 승인 대기를 API 로 못 재현** — 받아들임. 브랜드 재고아이템 줄의 보낸 뒤 수정은 승인과 무관한 옛 제한(400)에 먼저 막힌다. 게이트 함수 직접 호출 + 잠금(`OWNER_APPROVED`)의 API 확인으로 충분하다. 그 제한이 풀리는 날 이 케이스를 API 로 바꿀 것 — 문서 §G-9 에 한 줄 남길 것.
4. **`PUT /purchase-orders/:id` 가 submitted 품목 교체를 게이트 없이 받음** — 받아들이지 않음. «ingredient_id 줄만 받음» 은 막힘이 아니다. 브랜드 10 에 `ingredients.brand_id=10` 행이 5개 있고 위 7번처럼 실제로 뚫린다 → F1.

## 4. 고칠 것

### F1 (필수 · 배포 전) — 보낸 발주의 품목은 PUT 으로 못 바꾸게
- 위치: `dev-backend/routes/purchase-orders-crud.js:1652` (`if (Array.isArray(items)) {` 바로 안, 빈 배열 검사 앞)
- 넣을 것: `po.status !== 'draft'` 이면 롤백 후 400 `{ success:false, code:'ITEMS_LOCKED_AFTER_SEND', message:'Items of a sent order can only be changed with Edit order' }`. 메모·배송일·주소(품목 아닌 칸)는 지금처럼 둔다.
- 매장·브랜드 공통으로 막는다. 설계 §6 «매장 오너 승인 동작 변경 금지» 의 예외로 내가 허락한다 — 조이는 쪽이고, 화면에서 이 PUT 을 부르는 곳은 발주 대기(초안) 한 곳뿐이다(`PurchaseOrderStagingPage.tsx:794` · grep 확인). 보낸 뒤 품목 수정의 정식 길은 `POST …/amend`(게이트·잠금 있음) 하나로 남는다.
- 이 파일은 다른 방 미커밋 변경이 있다 — Edit 로 그 자리에만 덧붙일 것.
- 검사: health-check «브랜드 발주 승인 ②» 에 «제너럴 승인 뒤 매니저 PUT items → 400 · 합계 불변» 추가, 매장 오너 승인 기존 케이스에도 같은 한 줄. 고장 주입 1회(가드 줄 제거 → 두 케이스 실패 확인 → 손으로 원복).
- 문서: `docs/PURCHASE_ORDER_SYSTEM.md` §G-9 와 `docs/DECISIONS.md` D79 에 한 줄.
- 프론트 변경 없음 → 빌드·verify-all --full 다시 돌릴 필요 없음. health-check 전체 1회면 된다.

### F2 (같이 · 작음 · 막지는 않음) — 브랜드 사람에게 보이는 «Owner»
- `routes/purchase-orders-workflow.js:796 · 964 · 1116` `'Purchase order is awaiting Owner approval'`, `routes/purchase-orders-amend.js:214` `'Order edited — awaiting Owner approval'` → `approverLabel(po.entity_type)` 로(매장은 글자 그대로). 위 3번 실호출에서 브랜드 발주에 «Owner» 가 그대로 나왔다.

## 5. 확인 못 한 것 (추측하지 않음)

- 메일 실제 수신.
- 공급업체 대리 주문·공급업체 인상 수정이 브랜드 구매자에서 승인 대기로 가는지 — 실호출 안 함(행위자 없는 같은 함수 경로라는 코드 확인만).
- 브랜드 제너럴·매니저 «모자»(user_contexts) 로 들어온 사람의 승인·발주 — 실호출 안 함. 개발 DB 에 브랜드 제너럴 모자 0건.
- System Admin 의 브랜드 발주 승인 — 실호출 안 함.
- e2e 30/30 · verify-all --full · 전체 health-check 698/698 · 고장 주입 3건은 구현 방의 보고 숫자다(다시 돌리지 말라는 제약 · 나는 새 3케이스만 재실행).
- verify-all 실패 2건: 배포 기록 파일은 /개발완료 때 쓰면 되고, 인스펙션 3건은 다른 방 데이터(R-SC-007 · O-INT-006)라는 보고 — 내가 원인을 따로 확인하지는 않았다.

## 6. 배포 안전성

- 마이그레이션 없음 · 스키마 변경 없음 · 되돌리기 = 코드 롤백만(스위치 칸은 남아도 무해).
- 배포되면 운영 브랜드 1·4 의 매니저 발주가 그날부터 승인 대기로 간다(설계 §0 «미리 알림» 그대로 Irene 에게 전할 것).
- SW 6.56 은 마지막에 올림 — 이 뒤 프론트 변경 없음.

## 7. 통과 마커

**지금 찍지 않는다.** 이유 둘:
1. F1 이 남았다. 고치면 지문이 바뀌어 지금 찍은 마커는 어차피 죽는다.
2. 마커 지문은 작업 폴더 전체다. 지금 폴더에는 다른 방의 미커밋 변경 300여 건(`middleware/auth.js` · `server.js` · 마이그레이션 포함)이 섞여 있고 나는 그것들을 보지 않았다.

F1·F2 를 고치고 health-check 숫자와 고장 주입 결과를 **이 판정에 이어서**(새 Fable 호출 아님) 사실만 보내면, 그 diff 만 보고 마커를 찍는다. 그때 note 에 «brand-po-approval 파일만 판정 · 다른 방 변경 미판정» 을 적는다.

---

## 8. 이어서 — F1·F2 고친 뒤 재확인 (2026-12-30) · 최종 판정: PASS

구현 방이 보낸 사실: F1 가드 추가 · health-check 두 케이스에 «PUT → 400 · 합계 불변» 추가 · 고장 주입(가드 false → 브랜드 500→98901, 매장 10→4950 로 두 케이스 실패 → 원복 뒤 통과) · F2 4곳 · 문서 §G-9·D79 · health-check 698/698 · print-guard 8/8.

내가 직접 다시 본 것:
- `routes/purchase-orders-crud.js` items 갈래 첫머리의 가드 — 지시한 자리·모양 그대로. 빈 배열 검사보다 앞.
- `purchase-orders-workflow.js:796·964·1116` · `purchase-orders-amend.js:214` — `approverLabel` 로 바뀜.
- `health-check --grep="브랜드 발주 승인"` 3/3 · `--grep="B12"` 1/1 · `check-print-guard` 8/8 변경 없음.
- 독립 실호출(만든 발주 1건 지움 · 남은 것 0건):
  - 초안에서 매니저 PUT(메모) 200 — 초안 편집은 그대로.
  - 승인 대기 중 mark-received → 400 «Purchase order is awaiting Brand General approval» (F2 확인).
  - 제너럴 승인 뒤 매니저 PUT items → **400 `ITEMS_LOCKED_AFTER_SEND` · 합계 42.00 그대로**. 제너럴 PUT items 도 400(보낸 뒤 품목 수정은 amend 한 길).
  - 승인 뒤 매니저 PUT(메모만) 200 — 품목 아닌 칸은 그대로.

확인 못 한 것은 §5 그대로다(F2 문구를 재는 자동 검사는 없음 — 위 실호출 1건으로 봄).

### 통과 마커 — 찍음
- 찍은 이유: 필수 조건(F1)이 닫혔고 실호출로 확인했다. 이 훅은 «무검증 완료 선언» 을 막는 장치이고, 이 방 조각은 검증을 받았다.
- 한계(note 에 적음): 지문은 작업 폴더 전체(변경 197건)라 다른 방 미커밋 변경이 같이 들어 있다. **이 마커는 이 방 조각만 판정했다는 뜻이고 다른 방 변경의 통과가 아니다.**
- 이 방이 자기 파일만 골라 커밋하면 지문이 바뀌어 마커는 무효가 된다. 그때 남는 변경은 전부 다른 방 것이므로 이 일로 Fable 을 다시 부르지 않는다. 커밋 전후로 이 방 파일을 한 줄이라도 더 고치면 그 diff 는 미검증이다.

### 배포 전 남은 것
- 배포 기록 파일(`releases/2026-12-30-*.json`) — /개발완료 때.
- Irene 에게 전할 것: 설계 §0 «배포되면 달라지는 것»(브랜드 1·4 매니저 발주가 그날부터 승인 대기) + F1 로 매장 쪽도 «보낸 발주 품목은 수정 창(amend)으로만» 이 됨(화면 동작 변화 없음 — 화면은 원래 그 길만 씀).
