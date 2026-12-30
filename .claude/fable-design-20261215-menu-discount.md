# [Claude Code · Fable 설계] 메뉴 할인·이벤트 가격 (2026-12-15)

> Irene 원문: «스케줄 이멘트 하거나 하는 거 전체 설정에서도 메뉴별 설정에서도 가격을 바꿀지 할인율을 정할지 해야지. 그리고 할인되는 표시를 제대로 해줘야지. 왜 이런 당연한 기능이 없어. 그리고 메뉴 자체에서도 할인가격이 없네. 유연하게 할인 적용할 수도 있는건데.»
> 범위 밖: 첫 문장(가격 수정 시 카테고리 사라짐) — 팀원이 이미 고침.
> 종류: 설계(`design`) + 계산(`calc`) + 핵심 흐름 화면(`ux`). 돈이 걸리므로 구현 뒤 Fable 검증(`gate`) 1회 대상.

## 0. 한 줄 결론

메뉴 하나에 **«가격 규칙» 한 칸**(`products.price_rule`)을 새로 두고, 카테고리용은 설정 안 **목록 한 칸**(`mobile_settings.category_price_rules[]`)을 둔다.
규칙 = «할인율(%) 또는 바꿀 가격» + «언제(항상 / 기간·요일·시간)» + «어디(모바일·POS·둘 다)».
**«지금 실제 가격» 은 한 함수(`menuPricing`)만 계산**하고, 주문 줄에는 지금처럼 `price`(실제 받은 값)를 넣되 `original_price` 를 덧붙인다.
그래서 금액 공식·주문 저장·영수증·주방 티켓·통계는 **한 줄도 안 바뀐다**. 🔒 보호 파일은 `POSTerminalPage.tsx` 한 개만(추가만 4곳) 닿는다.

## 1. 실측한 사실 (설계 근거)

| 항목 | 실측 |
|---|---|
| 메뉴 스케줄 | `products.availability`(메뉴 1개당 1개) · `mobile_settings.category_schedules[]` — 뜻은 «이 시간에만 판다». 판정 `utils/availabilitySchedule.js`(백) / `.ts`(프론트) 두 벌 + 같은 사례표 |
| 주문 생성 | `orders-crud.js`(🔒) 는 줄을 `...item` 으로 통째 저장, 금액은 `parseFloat(item.price)×수량`. 서버가 `products.price` 와 대조하지 않음(팀원 실측 + 899·825줄 확인) |
| POS | `POSTerminalPage.tsx`(🔒) 가 `item.menuItem.price` 를 6곳 넘게 읽음. 담는 입구는 `handleAddItemDirectly`(2113) · `handleShowOptions`(2163) 둘. 타일 가격 표시 3640·3678 |
| 모바일·키오스크 | 서버 `mobile-public.js`(445줄)가 `price` 를 내려 주고 `MenuPage`·`ItemDetailPage`·`CartPage` 가 그대로 씀. 키오스크 = 같은 화면 |
| 메뉴 폼 | `MenuManagementPage.tsx` 안에 폼 3벌(스케줄 편집기 2112·2499·2848줄). 저장 `PUT /api/menu/product/:id` — 브랜드 잠금(`locks.price`) 검사 있음 |
| 설정 | `SettingsPage.tsx` «Mobile Order» 탭: 카테고리 스케줄(5700~) · 메뉴별 시간 제한(5998, `ItemScheduleEditor hideToggle`) |

## 2. 왜 기존 스케줄 칸에 넣지 않고 새 칸인가

- 기존 스케줄의 뜻 = **«창 밖이면 못 판다»**. 가격 규칙의 뜻 = **«창 안이면 값이 다르다»**. 반대 방향이다.
- 한 메뉴가 둘 다 필요하다(점심에만 파는 메뉴 + 12월 20% 행사). `availability` 는 메뉴당 1개라 한 칸에 넣으면 둘 중 하나를 포기해야 한다.
- 기존 스케줄에는 «`apply_to` 없음 = 모바일만 · 백필 금지» 안전장치가 걸려 있다(12-14 설계). 뜻을 섞으면 그 장치가 깨진다.
- 그래서 **칸은 따로, 시간 판정 함수(`isWithinSchedule`)는 그대로 재사용**한다. 시간 계산을 새로 짓지 않는다.

## 3. 데이터

### 3-1. 메뉴별 — `products.price_rule` (JSON, NULL 허용, 기본 NULL)

```
{
  "mode": "percent" | "fixed",      // percent = 할인율, fixed = 바꿀 가격
  "value": 20,                      // percent: 0 < v ≤ 100  /  fixed: v ≥ 0 (통화 단위)
  "when": null | {                  // null = 항상.  객체 = 기존 스케줄과 같은 모양
     "start_time","end_time","days":[0-6],"start_date","end_date" },
  "apply_to": "mobile" | "pos" | "both"   // 없음/모르는 값 = "both"
}
```
- NULL = 규칙 없음(지금과 똑같이 동작). **배포해도 기존 메뉴 변화 0.**
- `apply_to` 기본이 스케줄(=mobile)과 달리 **both** 인 이유: 새 칸이라 지켜야 할 옛 데이터가 없고, 할인은 보통 매장 전체에 건다. 화면에서 늘 명시해 저장한다.
- `fixed` 가 원래 가격보다 **높아도 허용**(주말 가격 등 «가격을 바꾼다»). 이때는 할인 표시 없이 그 가격만 보인다.
- `when` 안에는 `display`·`apply_to` 를 넣지 않는다(바깥 `apply_to` 하나만).

### 3-2. 카테고리 — `restaurants.mobile_settings.category_price_rules[]`

```
{ "category_id": 12, "mode": "percent", "value": 10, "when": null | {…}, "apply_to": "both" }
```
- `category_schedules[]` 옆에 같은 방식으로 둔다(새 테이블 없음). 카테고리당 1개.
- **카테고리는 할인율(%)만.** «카테고리 전체를 한 가격으로» 는 값이 제각각인 메뉴에 맞지 않아 넣지 않는다(Fable 결정). «가격 바꾸기» 는 메뉴별 칸에서.
- 칸 이름은 `mobile_settings` 지만 POS 도 여기서 고른다(카테고리 스케줄과 같은 선례).

### 3-3. 주문 줄(order_items JSON 안, 덧붙이는 키만)

| 키 | 값 |
|---|---|
| `price` | **지금과 같은 뜻 — 실제 받는 단가**(옵션 포함). 규칙이 걸렸으면 할인된 값 |
| `original_price` | 규칙이 없었다면의 단가(옵션 포함). 규칙이 안 걸린 줄에는 **넣지 않는다** |
| `price_rule_applied` | `{ "mode","value","source":"item"|"category" }` — 나중에 «왜 이 값이었나» 추적용 |

- 주문의 `discount`·`discount_policy_amount`·`coupon_discount` 는 **건드리지 않는다.** 메뉴 할인은 «주문 할인» 이 아니라 «그 메뉴의 가격» 이다 → `orderTotals`(🔒) 무접촉, 세금·봉사료는 할인된 소계에 붙는다(옳은 계산).
- 쿠폰·포인트·직원 할인은 할인된 가격 위에 지금 규칙대로 그대로 얹힌다(쿠폰 최소 주문액도 할인된 소계 기준). 할인 PIN 은 필요 없다(관리자가 미리 정한 값).

### 3-4. 마이그레이션

- `scripts/migrate-product-price-rule.js` — `products.price_rule JSON NULL` 을 **없을 때만 추가**(멱등, 끝나면 exit). `migrations.registry.json` 에 `deploy` 로 등록. 모델 `Product.js` 에 필드 추가.
- ENUM 변경 없음. 백필 없음. 운영 쓰기 없음(배포 때 칸 추가만).

## 4. 계산 — 한 곳

**백엔드 `utils/menuPricing.js` + 프론트 `utils/menuPricing.ts` (같은 사례표 `tests/fixtures/menu-pricing-cases.json` 를 양쪽이 돌림 — availabilitySchedule 과 같은 구조).**

```
effectivePrice({ price, itemRule, categoryRule, parentCategoryRule }, channel, now, tz)
  → { price, original_price, discounted, percent_off, source }   // 규칙 안 걸리면 { price } 만
```

규칙(순서대로):
1. 후보 = 메뉴 규칙 → 그 카테고리 규칙 → 부모 카테고리 규칙. **«지금 걸리는» 첫 번째 하나만 쓴다. 겹쳐 곱하지 않는다.**
   - «지금 걸린다» = `apply_to` 가 이 채널을 포함(키오스크 = mobile) **그리고** `when` 이 null 이거나 `isWithinSchedule(when, now, tz)`(매장 시간대).
2. `percent`: `round(price×100×(100−value)/100) / 100` (센트로 계산 후 반올림 — 소수 오차 방지).
   `fixed`: `value`.
3. 결과 < 0 → 0. 결과가 원래 가격과 같거나 `price` 가 0·없음 → 규칙 안 걸린 것으로 처리.
4. `discounted` = 결과 < 원래 가격. `percent_off` = percent 면 `value`, fixed 면 `round((1−결과/원래)×100)`(표시용, 1 미만이면 배지 없음).
5. **할인은 메뉴 기본 가격에만.** 옵션 추가금·세트 구성 추가금·포장비는 그대로 더한다.
6. 모양이 깨진 규칙(모르는 mode, 숫자 아님, 범위 밖) = **규칙 없음**으로 처리(값이 0원이 되는 사고 방지).

사례표 필수 줄(검산 — 구현 전에 표부터 만든다):
`12.00·20% → 9.60` / `9.99·15% → 8.49` / `0.05·50% → 0.03(반올림)` / `100% → 0.00` / `fixed 8 (원래 12) → 8, 배지 −33%` / `fixed 15 (원래 12) → 15, 배지 없음` / 메뉴 규칙 창 밖 + 카테고리 10% → 카테고리 적용 / 메뉴·카테고리 둘 다 걸림 → 메뉴만 / `apply_to: pos` 를 mobile 로 물음 → 미적용 / 자정 넘는 창(22:00–02:00) 01:00 → 적용 / 종료일 다음 날 → 미적용 / 깨진 규칙 → 원래 가격 / price 0 → 그대로 0.

## 5. 어디서 계산해 어디로 흐르나

| 채널 | 계산하는 곳 | 흐름 |
|---|---|---|
| 모바일·키오스크 | **서버** `mobile-public.js` 메뉴 응답 | `price` = 실제 가격, `original_price`·`discount:{percent_off}` 덧붙임. 화면은 받은 대로 표시·담기(카트 줄에 `original_price`·`price_rule_applied` 실어 보냄). 상세(`/item`) 응답·추천 메뉴 응답도 같은 함수 통과 |
| POS | **화면** `hooks/usePosPricing.ts`(새 훅 — `usePosSchedule` 과 같은 틀: 매장 시간대·30초·담는 순간 재계산) | `/api/menu` 는 메뉴에 `price_rule`, 카테고리에 `price_rule` **원본만** 실어 보냄(거르지 않음 — 메뉴 관리 화면과 공용). POS 가 담는 순간 `priced(menuItem)` = `{...menuItem, price: 실제값, original_price, price_rule_applied}` 로 바꿔 담음 |
| 메뉴 관리 | 계산 안 함(원본 편집) | 목록에 «할인 중/예약됨» 표시만 |

- POS 는 **담는 순간의 가격이 그 줄의 가격**이다. 행사 시간이 끝나도 이미 담긴·이미 주문된 줄은 안 바뀐다(업계 표준).
- 서버가 `/api/menu` 에서 미리 계산해 내려 주지 않는 이유: POS 는 메뉴를 오래 들고 있고(오프라인 포함) 시간은 흐른다. 스케줄과 같은 이유로 화면이 판정한다.

## 6. 서버가 가격을 믿는 문제 — 이번 범위에서 다루지 않음 (알림)

- **지금도** 주문 생성은 화면이 보낸 `price` 를 그대로 믿는다(할인과 무관한 기존 상태). 이번 기능은 그 구멍을 넓히지도 좁히지도 않는다.
- 여기서 서버 검증을 넣으려면 `orders-crud.js`(🔒)의 주문 생성·추가주문·합치기 전 경로를 고쳐야 하고, 오프라인 동기화 주문·이미 담긴 줄을 거절해 **주문이 사라지는** 위험이 있다(12-14 스케줄 설계에서 같은 이유로 서버 차단을 뺌).
- Fable 판단: **별도 설계 1건**(«모바일 주문 가격 서버 대조» — 가격·옵션·할인·품절을 한꺼번에, 거절이 아니라 «서버 값으로 다시 계산 + 차이 기록» 방식 검토)으로 분리. 이번 `original_price`·`price_rule_applied` 기록이 그때 대조 근거가 된다.
- 알려진 한계 1건: 손님이 행사 중에 담아 둔 카트를 행사 끝난 뒤 주문하면 담을 때 가격으로 들어간다(위 별도 설계에서 같이 닫는다).

## 7. 화면

### 7-1. 편집 — 새 부품 하나 `pages/MenuManagement/ItemPriceRuleEditor.tsx`

메뉴 폼 3벌 모두, **Price 칸 바로 아래**에 «Discount / Event price» 묶음:

```
Discount / Event price
( None )( Discount % )( Set price )          ← 3칸 선택
[ 20 ] %                                     ← 또는  RM [ 9.90 ]
RM 12.00 → RM 9.60  (−20%)                   ← 바로 보이는 미리보기(같은 계산 함수)
When   ( Always )( Scheduled )
        └ Scheduled: 시작·끝 시간 / 요일 / 시작일·종료일   ← ItemScheduleEditor 의 칸 묶음을 떼어 공용으로
Apply to  [ POS and mobile ▾ ]               ← ScheduleChannelSelect 재사용(기본 both)
```
- `ItemScheduleEditor` 에서 «시간·요일·날짜» 칸 묶음만 `ScheduleWindowFields` 로 떼어 두 편집기가 같이 쓴다(동작 변화 없는 추출). «창 밖일 때 숨김/회색» 칸은 가격 규칙에 없다.
- 브랜드가 가격을 잠근 메뉴(`brand_menu_locks_snapshot.price`)는 이 묶음도 읽기 전용 + 기존 잠금 안내 문구. 서버도 400 으로 막는다.
- 잘못된 값(0%·100% 초과·음수·빈 값)은 저장 전에 칸 아래 안내, 서버도 400.
- 기존 «판매 시간 제한» 묶음과 제목을 나란히 맞춰 «언제 파나» 와 «얼마에 파나» 가 구분되게.
- 공용 부품 규칙: 새 `styled.button` 금지 — `components/UI/Button`·`SelectComponents`·`DateField` 사용, 색은 primary `#635BFF`.

### 7-2. 설정 › Mobile Order 탭 (전체 설정)

- «카테고리 스케줄» 묶음 바로 아래 **«Category discounts»** 목록: 카테고리 고르기 → 할인율 % → When → Apply to. 추가/삭제 방식은 카테고리 스케줄 목록과 같게.
- «Item Time Restrictions» 묶음 바로 아래 **«Item discounts / event prices»** 목록: 메뉴 검색해 추가 → `ItemPriceRuleEditor`(같은 부품) → 저장은 메뉴 저장 길(`PUT /api/menu/product/:id`) 그대로. 메뉴 폼에서 넣은 것과 **같은 칸**이라 양쪽에서 같은 내용이 보인다.

### 7-3. 표시 (할인이 걸렸을 때만 — `discounted` 가 참)

| 화면 | 표시 |
|---|---|
| 모바일·키오스크 메뉴 목록·추천·상세 | ~~RM 12.00~~(회색·작게·취소선) **RM 9.60**(기존 가격 글자 그대로) + 배지 `−20%`. 상세의 합계·«담기» 버튼 금액은 할인된 값 |
| 모바일 카트 | 줄 금액 옆에 ~~원래 금액~~ 작게 |
| POS 타일(그리드·리스트 둘 다) | ~~12.00~~ **9.60** + `−20%` 작은 글자 |
| POS 카트·결제·손님 화면 | 할인된 값만(추가 변경 없음 — 담긴 `menuItem.price` 가 이미 그 값) |
| 메뉴 관리 목록 | 가격 옆 `−20%` 표식, 창 밖이면 `Scheduled` 표식(지금 적용 중인지 매장 시간대로 판정) |

- 배지: 글자만(`−20%`), 장식 이모지 금지. 색은 기존 danger `#EF4444` 계열 하나로 통일(RA 기준 실측 후 맞춤). `fixed` 로 값이 오른 경우는 표시 없음.
- 번역: `menu`·`mobile` 네임스페이스에 4언어(en→ko→zh→ms) 키 추가, `i18n:verify`.

### 7-4. 영수증·주방 티켓·통계 (명시)

- **주방 티켓**: 가격이 원래 없다 → 변화 없음.
- **빌·영수증**(`billPrint.js` 🔒 무접촉): 줄 금액이 할인된 값으로 찍히고 합계가 맞는다. «원래 가격/할인액» 줄은 **이번엔 넣지 않는다**(넣으려면 인쇄 보호 파일 변경 + 실프린터 확인이 필요 — 원하시면 다음 묶음).
- **통계·매출**: 실제 받은 값(`price`) 기준이라 자동으로 맞다. «메뉴 할인으로 깎인 총액» 보고서는 이번 범위 밖(줄에 `original_price` 가 남으므로 나중에 만들 수 있다).
- **원가·마진 화면**: `products.price`(정가) 기준 그대로. 바꾸지 않는다.

## 8. 🔒 보호 파일

| 파일 | 닿는가 | 내용 |
|---|---|---|
| `POSTerminalPage.tsx` | **닿는다 — Irene 승인 필요** | ① 훅 한 줄(`usePosPricing`) ② `handleAddItemDirectly`·`handleShowOptions` 첫머리에서 `menuItem = priced(menuItem)` ③ 타일 가격 표시 2곳(3640·3678)에 취소선·배지. 인쇄 블록·금액 계산·주문 전송은 무접촉. 끝나면 `check-print-guard --bless`(승인 뒤) |
| `orders-crud.js` · `orderTotals.js` · `billPrint.js` · `useAutoPrintPoller.ts` · `MainLayout.tsx` · `KitchenDisplayPage.tsx` · `stationEnrichment.js` | **안 닿는다** | 주문 줄 `price` 의 뜻이 그대로라 필요 없음 |

**멈춤 조건(하나라도 해당하면 구현 중단 → Fable 에게):**
- 주문 생성·추가주문·합치기·오프라인 동기화 중 어느 길이든 줄의 `original_price`·`price_rule_applied` 를 떨어뜨린다(실호출 저장→재조회로 확인) → 🔒 변경이 필요해지므로 중단.
- POS 가 기존 주문을 다시 열 때 줄 가격을 **주문 줄이 아니라 현재 메뉴 가격**에서 다시 가져온다 → 행사 끝난 뒤 다시 열면 값이 바뀌므로 중단.
- POS 에 위 두 입구 말고 메뉴를 담는 길이 더 있다(세트 창 `setModalProduct`·Floor Plan `TableDetailPanel`/`ItemListView` 등) → 목록을 Fable 에게.
- 브랜드 메뉴 동기화가 매장 `price_rule` 을 지우거나 덮는다.
- `mobile_settings` 저장 길(`guardShallowSettings`·`store.js`·`restaurants-crud.js`)이 `category_price_rules` 를 떨어뜨리거나, 다른 화면의 부분 저장이 이 목록을 지운다.

## 9. 범위 밖 (이번에 안 함)

- 브랜드(본사)가 내려 보내는 할인 — 매장 칸만. 잠긴 가격은 매장이 할인 못 함.
- 메뉴당 규칙 여러 개(점심 10% + 주말 20% 동시 등) — 메뉴 1개·카테고리 1개. 필요해지면 배열로 확장(칸 모양은 그대로 원소가 됨).
- 영수증에 할인 내역 줄 · 할인 총액 보고서 · 서버 가격 대조(§6) · 쿠폰 시스템 변경.

## 10. 구현 순서 (팀원)

1. 사례표 `tests/fixtures/menu-pricing-cases.json` 작성(§4 줄 전부) → 백 `utils/menuPricing.js` + jest, 프론트 `utils/menuPricing.ts` + 같은 표 테스트.
2. 모델 `Product.price_rule` + `scripts/migrate-product-price-rule.js`(멱등) + 레지스트리 `deploy` 등록.
3. `routes/menu.js`: 생성·수정에 `price_rule` 저장 + 검증(400) + 브랜드 가격 잠금 시 거절 / 목록 응답에 메뉴 `price_rule`·카테고리 `price_rule` 원본.
4. `mobile_settings.category_price_rules` 저장·보존 확인(가드·부분 저장) + 검증.
5. `routes/mobile-public.js`: 메뉴 목록·상세·추천 응답을 `effectivePrice(…, 'mobile')` 로 — `price`·`original_price`·`discount`.
6. 편집 화면: `ScheduleWindowFields` 추출 → `ItemPriceRuleEditor` → 메뉴 폼 3벌 · 설정 탭 목록 2개 · 메뉴 목록 표식.
7. 모바일·키오스크 표시: `MenuPage`(목록 3곳)·`ItemDetailPage`·`CartPage` + 카트 줄에 `original_price`·`price_rule_applied` 싣기.
8. **(Irene 승인 뒤)** `hooks/usePosPricing.ts` + `POSTerminalPage.tsx` 4곳.
9. 번역 4언어 · health-check 에 계약 추가(규칙 건 메뉴의 모바일 응답 가격 / 잘못된 규칙 400 / 잠긴 가격 거절 / 주문 줄 `original_price` 보존).
10. 검증: 프론트 변경 다 끝낸 뒤 빌드 1회 → `verify-all --full` 1회. 실호출(데모 매장 38): 규칙 저장→재조회, 모바일 주문·POS 주문 각각 합계 = 할인된 값×수량 + 세금, 창 안/밖(시각을 바꾼 규칙으로), 쿠폰 겹침 1건, 100% 할인 0원 주문 1건. 고장주입 1회(계산 함수를 깨면 사례표·health-check 가 실패하는지). `check-print-guard`(POS 외 7개 변화 0) · `check-sensitive-diff`.
11. Fable 검증(`gate`) 1회 → 통과 뒤 `--bless`·fable-gate 마커.

## 11. Irene 확인이 필요한 것

1. **POS 화면 파일(🔒 `POSTerminalPage.tsx`)을 4곳 고쳐도 되는가** — Fable 권고: **승인**. 안 고치면 할인이 모바일·키오스크에만 걸리고 POS 는 정가로 받는다. 인쇄 부분은 안 건드리며, 끝난 뒤 개발서버에서 빌 1장 출력으로 금액만 확인하면 된다. 승인 전까지 1~7번·9번은 먼저 진행 가능(POS 만 뒤에 붙임).

알림(결정 필요 없음, Fable 결정): 영수증에는 할인된 값만 찍힘(§7-4) · 카테고리는 할인율만(§3-2) · 서버 가격 대조는 별도 설계로 분리(§6).

---

## 12. 정정 (2026-12-15 · 팀원 실측 뒤 Fable 판정) — §6 을 대체

**§6 의 «서버가 가격을 믿는다» 는 로그인 주문(POS)에만 맞다.** 손님 주문(모바일·키오스크 = 로그인 없음)은 `utils/guestOrderPricing.js`(10-09 S1 · 🔒 아님)가 `products.price` 로 다시 계산한다. 그대로 두면 화면은 할인가·주문은 정가가 된다 → **손님 주문 재계산에 같은 계산 함수를 넣는다. 이번 범위 안.**

### 12-1. 고치는 곳 — `resolveGuestLines` 하나

- 줄마다 `base` = `effectivePrice({ price: product.price, itemRule: product.price_rule, ...lookup(product.category) }, 'mobile', now, 매장 tz).price`.
  - `lookup` = `categoryRuleLookup(restaurant.mobile_settings, categories)` — **`mobile-public.js` 가 쓰는 것과 같은 함수·같은 카테고리 목록 조회**(화면 값 = 청구 값이 구조로 보장되게). 두 곳이 조회 코드를 따로 갖게 되면 `menuPricing.js` 에 «매장 → lookup» 함수 하나로 모은다.
  - `now` = 주문이 서버에 닿은 시각 **한 번**(줄마다 새로 재지 않는다). 유예 시간 없음. tz = `operation_settings.timeZone`(없으면 Asia/Kuala_Lumpur).
  - 채널은 늘 `'mobile'`(키오스크 포함). `apply_to:'pos'` 규칙은 손님 주문에 안 걸린다.
- `resolveGuestLines(restaurantId, items)` 서명은 `restaurant`(또는 lookup·now·tz 묶음)를 더 받게 바꾼다. `priceGuestOrder` 에 이미 `restaurant` 가 있다 → **`orders-crud.js`(🔒)·`mobile-orders.js` 호출부는 안 바뀐다.** 바뀌어야 하면 중단.
- **세트**: `computeSetPricing(setGroups, 할인된 base, comps)` — 할인은 세트 기본가에만, 구성품 추가금(upcharge)·구성품 옵션·자기 옵션은 정가로 더한다(§4-5 와 같고, 화면이 «할인된 기본가 + 추가금» 으로 보여 주는 것과 같다). `setMenu.js` 무변경. `price_share` 는 할인된 기본가로 안분(실제 받은 돈 기준 — 통계에 맞다).
- 줄에 쓰는 값(서버가 덮어씀 — 화면이 보낸 값은 버린다):
  - `price` = unit(지금과 같은 식) · `basePrice` = **할인된 base** · `optionPrice` = unit − base (지금 식 그대로)
  - 규칙이 걸렸으면 `original_price` = `round2(정가 base + (unit − 할인된 base))`, `price_rule_applied` = `{mode,value,source}`
  - 안 걸렸으면 `delete out.original_price; delete out.price_rule_applied` (손님이 실어 보낸 가짜 값 제거)
- 같은 이름 후보가 여럿일 때의 가격 힌트 비교(144줄): 화면이 이제 할인가를 보내므로 **할인가와 먼저 비교, 없으면 정가와 비교**, 그래도 없으면 지금처럼 비싼 것.
- 포장비·배달비·쿠폰·포인트·세금(`computeGuestTotals`)은 무변경 — `metas.unit` 이 할인된 값이라 자동으로 따라온다.

### 12-2. 따라오는 결과

- §6 의 «알려진 한계»(행사 중 담은 카트를 행사 뒤 주문) 는 **닫힌다**: 서버가 주문 시각으로 다시 계산해 정가로 받는다. 화면 합계와 달라지는 것은 S1 의 기존 동작(`[GUEST-REPRICE]` 기록) 그대로.
  - 확인 의무: 그때 손님 화면(결제·주문 확인)이 **서버가 돌려준 합계**를 보여 주는지 실호출로 본다. 화면이 자기 계산값을 계속 보여 주면 Fable 에게(화면 쪽 한 줄 안내가 필요한지 판단).
- POS(로그인 주문)는 여전히 화면 값을 믿는다 — §6 의 별도 설계 대상은 **POS 쪽만** 남는다.
- 손님이 보낸 `original_price`·`price_rule_applied` 를 그대로 남기던 구멍(표시·추적 위조)도 같이 닫힌다.

### 12-3. 테스트 (`tests/guest-order-pricing.test.js` 에 추가 — 사례표 방식)

가격 정하는 부분을 **DB 없이 부를 수 있는 순수 함수**로 떼어(상품 행·lookup·now·tz·옵션합·세트 → base/unit/original_price) 아래를 표로:
1. 규칙 없음 → 지금과 같은 값, `original_price` 키 없음 (기존 테스트 전부 그대로 통과)
2. 메뉴 20% + 옵션 2.00 → unit = 할인 base + 2.00, original_price = 정가 + 2.00
3. 카테고리 10%, 메뉴 규칙 없음 → 카테고리 적용 / 메뉴·카테고리 둘 다 → 메뉴만
4. `apply_to:'pos'` 규칙 → 미적용(정가)
5. 창 밖(종료 1분 뒤) → 정가, 화면이 보낸 `original_price`·`price_rule_applied` 제거됨
6. 세트: 기본가 20% + upcharge 3.00 + 구성품 옵션 1.00 → 할인은 기본가에만
7. 100% 할인 → unit = 옵션합, 0원 줄 허용
8. 깨진 규칙 → 정가
9. `fixed` 가 정가보다 높음 → 그 값, `original_price` 는 실리되 `discounted:false` 인 표시는 화면이 안 함(§3-1)
10. **화면 = 청구 일치**: 같은 상품·같은 시각에 `priceFields(…,'mobile')`.price === 재계산 base (규칙 5종 돌림)

health-check 계약 1건 추가(데모 매장 38): 규칙 건 메뉴를 **토큰 없이** 주문 → 주문 줄 `price` = 할인가, `original_price` = 정가, 합계 = 서버 계산. 끝나면 규칙·주문 원복.
고장주입 1회: 재계산에서 `effectivePrice` 호출을 빼면 10번·health-check 가 실패하는지.

### 12-4. 구현 순서 보정

- §10 의 5번 뒤에 **5-1. `guestOrderPricing.js` 재계산 연결 + 위 테스트** 를 넣는다(화면 작업보다 먼저 — 이게 없으면 모바일 할인은 표시만 되는 거짓이 된다).
- 모바일 화면이 카트 줄에 `original_price`·`price_rule_applied` 를 실어 보내는 것(§10-7)은 **표시용으로만** 두고, 서버 저장값은 12-1 이 정한다.
- gate 범위에 `guestOrderPricing.js` 추가(S1 판정 문서의 «화면 값 폴백 없음» 원칙이 그대로인지 대조).

---

## 13. POS·검토 지시 (2026-12-15 · Fable — 구현 검토 + POS 실측 뒤)

> Irene 답: «설정을 다 제대로 되게 해. 선택하고 말고에 따라. 그리고 fable이 검토하고 시켜»

### 13-0. 이 답의 해석 (Fable)

«POS 에 걸까요» 는 Irene 에게 물을 일이 아니었다 — **그건 설정 화면의 «적용할 곳»(모바일 / POS / 둘 다)이 정한다.**
요구 = **화면에서 고를 수 있는 것은 전부, 고른 대로 실제로 동작해야 한다. 고르지 않은 곳에는 안 걸려야 한다.**
지금은 «POS»·«둘 다» 를 골라도 POS 는 정가다 = 거짓 설정. 그래서:
1. 직원이 메뉴를 담는 **모든 길**에 POS 규칙이 걸려야 한다(POS 화면만이 아니라 Floor Plan·Live Orders 의 추가 주문까지).
2. 고를 수 있는데 조용히 다르게 동작하는 칸을 없앤다(13-2 의 R1·R2).
3. 관리 화면이 «어디에 걸리는지» 를 보여 준다(R4).
POS 🔒 파일 수정은 이 답으로 승인된 것으로 본다. 다만 §8 의 «4곳» 은 실측 결과 모자라다 — 아래 P1~P7(같은 파일, 전부 덧붙임, 인쇄·금액식 무접촉).

### 13-1. «멈춤 조건» 판정 (실측)

| 조건 | 실측 | 판정 |
|---|---|---|
| 주문 줄 `original_price`·`price_rule_applied` 떨어뜨림 | 서버(`orders-crud.js` 🔒)는 생성 900줄·합치기 2270줄·추가 401/422줄 모두 `...item` 으로 보존. **떨어뜨리는 곳은 화면 2겹**: `POSTerminalPage.tsx` 주문 줄 만들기 2곳(2557~2585 · 2804~2833, 칸을 골라 담는 방식) + `contexts/OrderContext.tsx` 185~200(같은 방식) | **중단 아님.** 🔒 `orders-crud.js` 변경 불필요. 승인된 POS 파일 안 2곳 + 🔒 아닌 OrderContext 로 해결(P6·O1) |
| POS 가 기존 주문을 다시 열 때 현재 메뉴 가격으로 다시 읽음 | `setOrderItems` 12곳 전수 — 담기 3 · 수량/메모/삭제 4 · 비우기 4 · 세트 1. **기존 주문을 카트로 다시 싣는 길 없음**(POS 는 늘 새 주문 또는 `forceMergeIntoOrderId` 합치기) | 해당 없음 |
| 담는 길이 더 있음 | POS 화면 안: 타일 2곳 → `handleAddItemDirectly`/`handleShowOptions` → 바로 담기·옵션 창(`handleConfirmOptions`)·세트 창(`handleConfirmSet`) 3갈래 — 전부 두 입구를 지난다. **POS 화면 밖 2개 발견**: `pages/FloorPlan/TableDetailPanel.tsx` «Add Items»(787·820, 자체 `/api/menu` 조회) · `pages/LiveOrders/LiveOrdersPage.tsx`(904·940) + `OrderDetailModal.tsx`(표시) — 둘 다 `POST /api/orders/:id/merge-items`. `ItemListView.tsx` 는 담는 길 없음 | **범위에 포함**(둘 다 🔒 아님). F1~F4 |
| 브랜드 동기화가 `price_rule` 을 지움 | `brandMenuSyncService.js` 204~232: 칸을 지정해 갱신(name·price·category…), `price_rule` 없음 | 코드상 통과. 실호출은 **확인 불가**(개발 DB brand_menus 0행) — 보고에 그대로 적는다 |
| `mobile_settings` 부분 저장이 목록을 지움 | `settingsGuard.guardShallowSettings` 391~398: 안 보낸 키는 기존 값 보존 | 코드상 통과. 실호출 1건 추가(V5) |

### 13-2. 지금까지 구현 검토 — 고칠 것 6건

계산(`menuPricing.js`/`.ts`)·손님 주문 재계산(`priceGuestLine`)·모바일 응답 5곳·브랜드 잠금·카테고리 사라짐 수정은 설계대로다. 아래만 고친다.

- **R1 (돈 · 반드시). 반쪽 시간·빈 «Scheduled» 가 «항상» 으로 동작한다.** 실측(12.90·20%·POS·12:00): `when` 이 전부 빈 값 → 10.32 / 시작만 11:00 → 10.32 / **끝만 11:00(이미 지남) → 10.32**. «Scheduled» 를 골랐는데 항상 할인된다.
  - `priceRuleError`(백·프론트 둘 다): `when` 이 객체면 ① `start_time`·`end_time` 은 **둘 다 있거나 둘 다 없어야** 한다 ② 시간·요일(1개 이상)·시작일·종료일 중 **하나는 있어야** 한다. 아니면 오류 문구.
  - 편집기: 그 오류를 칸 아래에 보여 주고 저장을 막는다(지금 % 오류와 같은 자리·같은 방식). 번역 4언어.
  - 사례표(`menu-pricing-cases.json`)에 3줄 추가: 빈 when → 규칙 없음(정가) / 시작만 → 정가 / 끝만 → 정가. (`normalizeRule` 이 오류 규칙을 null 로 만드므로 계산도 자동으로 «규칙 없음».)
- **R2 (반드시). 카테고리 할인 검사가 «안 보낸 저장» 에도 돈다.** `restaurants-crud.js` 1855~: `r.value` 는 기존 값과 합친 뒤라, 다른 화면이 `mobile_settings` 를 조금만 저장해도 저장돼 있던 목록을 다시 검사한다 → R1 로 기준이 조여지면 **무관한 설정 저장이 400** 이 된다. 검사·정규화는 **이번 요청 본문에 `category_price_rules` 키가 있을 때만** 한다(없으면 저장된 목록 그대로 둠).
- **R3. 편집기의 «RM» 글자 고정**(`ItemPriceRuleEditor.tsx` 금액 입력 앞 `RM`, 기본 `money`): 매장 통화 표시로(이미 받는 `formatMoney`/매장 통화 사용 — 통화 규칙: 저장 MYR·표시 RM 은 매장 설정에서).
- **R4. 메뉴 목록 표식이 «어디» 인지 안 보인다**(`MenuManagementPage.tsx` 847 `discountMark`): POS·모바일 중 한쪽만 걸려 있으면 표식 옆에 `POS` 또는 `Mobile` 글자를 붙인다(둘 다면 지금처럼). 두 채널 값이 다르면(메뉴 규칙 mobile + 카테고리 규칙 pos 등) 채널별로 따로.
- **R5. «적용할 곳» 의 모바일에 키오스크가 들어간다는 말**: `ScheduleChannelSelect` 의 문구에 키오스크 포함이 안 보이면, 할인 편집기 쪽에만 도움말 한 줄(«Mobile includes kiosk»). 이미 보이면 손대지 않는다. 스케줄 쪽 문구는 건드리지 않는다.
- **R6. 검사 잔재**: 인스펙션 R-SC-011 의 상품 54082(ZZ-HC-Q6, 12-14 health 잔재)는 개발 DB 검사 잔재가 맞는지 확인 후 정리 — gate 때 인스펙션이 0 이어야 한다.

판정 메모(고치지 않음): 카테고리 목록의 `🍽️` 대체 글자·줄 안 버튼 모양은 바로 위 «카테고리 스케줄» 목록과 같은 틀이라 그대로 둔다(design-guard 0).

### 13-3. POS 구현 지시

**원칙:** 계산은 `utils/menuPricing.ts` 순수 함수 한 벌. 세 화면(POS·Floor Plan·Live Orders)이 그 함수를 부른다. 화면마다 따로 계산식을 쓰지 않는다.

#### (a) `utils/menuPricing.ts` — 덧붙임 (+ `menuPricing.test.ts`)

- `buildCategoryRuleLookup(categories)` — `{id,name,parent_id,price_rule}[]` → `(productCategory) => {categoryRule, parentCategoryRule}`. 키는 **카테고리 번호와 이름 둘 다**(백 `categoryRuleLookup` 과 같은 규칙 — `product.category` 는 번호일 수도 이름일 수도 있다).
- `pricedForPos(item, lookup, now, tz)` — `effectivePrice({price:item.price, itemRule:item.price_rule, ...lookup(item.category)}, 'pos', now, tz)`.
  규칙 안 걸림 → **받은 `item` 그대로**(같은 참조). 걸림 → `{...item, price, original_price, price_rule_applied:{mode,value,source}, discount:{percent_off, discounted}}`. `price` 가 문자열로 올 수 있다(Floor Plan) → 숫자로.
- 테스트: 번호 키·이름 키·부모 카테고리 / `apply_to:'mobile'` → 그대로 / `'pos'`·`'both'` → 할인 / 창 밖 → 그대로 / fixed 인상 → `discounted:false` / 문자열 가격.

#### (b) `hooks/usePosPricing.ts` — 새 훅 (`usePosSchedule` 과 같은 틀)

- `useMenu()` 의 `allCategories`·`menuItems`, `useStore()` 의 시간대.
- `hasPosRules` = POS 에 걸릴 수 있는 규칙(`apply_to` pos/both, 유효)이 메뉴·카테고리에 하나라도 있는가. 없으면 전부 no-op(대부분 매장).
- 30초마다 «지금 값이 바뀐 메뉴» 목록을 `id:센트` 이어 붙인 문자열로 들고, **문자열이 달라질 때만** 상태를 바꾼다(큰 화면 다시 그리기 방지 — `offKey` 와 같은 방식).
- 돌려주는 것: `priced(item)` — **부르는 순간** 다시 계산(담는 순간 가격) · `shownPrice(item)` — 30초 박자를 따르는 표시용 `{price, original_price?, percent_off?, discounted?}`.

#### (c) 🔒 `pages/POSTerminal/POSTerminalPage.tsx` — 7자리, 전부 덧붙임

| # | 자리(현재 줄) | 내용 |
|---|---|---|
| P1 | import(34 옆) · 2067 `usePosSchedule()` 바로 아래 | `import { usePosPricing }` · `const { priced, shownPrice } = usePosPricing();` |
| P2 | `handleAddItemDirectly` 2115 `isOffSchedule` 줄 바로 아래 | `menuItem = priced(menuItem);` — 세트 창(`setSetModalProduct`)·필수 옵션 창(`setSelectedMenuItem`)·바로 담기 셋 다 이 뒤라 한 줄로 다 덮인다 |
| P3 | 같은 함수 2134 `existingItem` 찾기 | 조건에 `&& item.menuItem.price === menuItem.price` — 행사 전 담은 줄(정가)에 행사 중 수량이 얹히거나 그 반대가 되지 않게. 값이 다르면 새 줄 |
| P4 | `handleShowOptions` 2165 `isOffSchedule` 줄 바로 아래 | `menuItem = priced(menuItem);` |
| P5 | `handleConfirmOptions` 2193 `existingItem` 찾기 | 조건에 `&& item.menuItem.price === selectedMenuItem.price` |
| P6 | 주문 줄 만들기 **2곳**(2565~2583 · 2812~2831의 `return {…}`) | 줄에 두 키 덧붙임: `original_price` 가 있으면 `original_price: round2(menuItem.original_price + (itemPrice − item.menuItem.price))`(= 정가 + 옵션 합, 줄 `price` 와 같은 뜻), `price_rule_applied: menuItem.price_rule_applied`. 없으면 키를 넣지 않는다. **`menuItem:{…}` 안쪽·`price: itemPrice`·그 밖의 칸은 건드리지 않는다** |
| P7 | 타일 가격 2곳(3640 · 3678 `<MenuPrice>`) | `shownPrice(item)` 로: 할인이면 ~~정가~~(회색·작게) + 값 + `−N%`(#EF4444, N≥1 일 때만) / 인상 fixed 면 값만 / 규칙 없으면 지금과 글자 하나 안 다르게. 새 `styled` 만들지 않는다(줄 안 `<s>`·`<span>`) |

**손대지 않는 곳(대조용):** `calculateTotal`(3032~) · 카트 줄 금액(3899) · 손님 화면 전송(3145) · 결제창(4330) · 세트 확정(`handleConfirmSet` — P2 로 값이 이미 들어 있음) · 직접 인쇄 블록 · 그 밖 전부. diff 에 P1~P7 밖의 줄이 하나라도 있으면 중단하고 되돌린다.

#### (d) 🔒 아님 — 줄이 서버까지 가게

- **O1** `contexts/OrderContext.tsx` 185~200 `order_items` 만들기: `special_instructions` 줄과 같은 방식으로 `original_price`·`price_rule_applied` 통과(있을 때만).
- `utils/offlineSync.ts`·`offlineOps.ts` 는 보낼 본문을 통째로 넣어 두므로 손대지 않는다(오프라인 주문도 담을 때 값 그대로 — V4 에서 확인).

#### (e) Floor Plan · Live Orders «추가 주문» (같은 수정 2벌)

`pages/FloorPlan/TableDetailPanel.tsx` · `pages/LiveOrders/LiveOrdersPage.tsx`(+ 표시는 `OrderDetailModal.tsx`):
- **F1** 메뉴 조회 때 같은 `/api/menu` 응답의 `data.categories`(여기에 `price_rule`·`parent_id` 가 있다)로 `buildCategoryRuleLookup` 을 만들어 둔다. Live Orders 가 따로 부르는 `/api/menu/categories` 는 `price_rule` 이 없으니 쓰지 않는다(그 호출 자체는 그대로 둠).
- **F2** `handleAddToItemsCart(item, …)` 첫머리: `item = pricedForPos(item, lookup, new Date(), 매장 시간대)`. 카트 줄에 `price`(할인 기본가)·`unitPrice`(할인 기본가 + 옵션)·`original_price`·`price_rule_applied` 를 싣고, 같은 줄 찾기에 가격 일치 조건 추가(P3 과 같은 이유). 옵션 창에 넘기는 `price` 도 이 값.
- **F3** `handleSubmitAddItems` 의 줄 만들기에 `original_price`·`price_rule_applied` 통과(있을 때만). 오프라인 `add_items` 기록에도 같은 줄이 들어간다.
- **F4** 검색 결과 목록 가격 표시: P7 과 같은 모양(정가 취소선 + 값 + `−N%`).
- 이 두 길은 줄 `price` 가 **옵션 뺀 기본가**다(서버 합치기는 `item.price` 만 더한다). 그래서 여기 `original_price` 도 **기본 정가**(옵션 안 더함) — 줄 `price` 와 같은 뜻으로 맞춘다.

**관찰(이 일 범위 밖 · 고치지 않는다):** 위 두 길에서 화면은 `price`=기본가·`unitPrice`=옵션 포함을 보내는데 서버 `mergeItemsIntoOrder` 는 `item.price` 만 합산하고 `unitPrice` 를 읽는 곳이 없다(grep 0) → **추가 주문의 옵션 추가금이 합계에 안 들어가는 것으로 보인다. 실호출 확인 안 함.** 팀원은 V3 때 옵션 추가금 있는 메뉴 1건을 할인 없이 넣어 합계 숫자만 기록해 gate 에 넘긴다. 사실이면 별건(🔒 `orders-crud.js` 또는 화면 쪽 — 따로 판단).

### 13-4. 검증 지시 (팀원 — 숫자로)

순서: R1~R6 + (a)~(e) 를 **전부 끝낸 뒤** 빌드 1회 → `verify-all --full` 1회. 그 전 확인은 빌드 없는 것(jest·실호출)으로.

- **V1 선택표(«고른 대로»)** — 데모 38, 메뉴 1개·카테고리 1개. `apply_to` 3값 × 길 5개 = 15칸을 표로:

  | `apply_to` | 모바일 메뉴 응답 | 손님 주문 줄 | POS 주문 줄 | Floor Plan 추가 | Live Orders 추가 |
  |---|---|---|---|---|---|
  | mobile | 할인 | 할인 | **정가·키 없음** | 정가 | 정가 |
  | pos | **정가** | 정가 | 할인 | 할인 | 할인 |
  | both | 할인 | 할인 | 할인 | 할인 | 할인 |

  직원 길은 실브라우저(Playwright, 데모 계정)로 담아 저장된 주문 줄(`price`·`original_price`·`price_rule_applied`)과 합계를 재조회해 적는다. 손님 길은 이미 한 실호출 방식.
- **V2 종류·시점**: percent / fixed 인하 / fixed 인상(표시 없음·값만 오름) / 100%(0원 줄) · 항상 / 창 안 / 창 밖(종료 1분 뒤) / 요일 불일치 — POS 타일 표시와 담긴 값. 메뉴 규칙이 카테고리 규칙을 이김, 부모 카테고리 규칙이 자식 메뉴에 걸림.
- **V3 POS 줄 보존**: 새 주문 · `forceMergeIntoOrderId` 합치기 · Floor Plan 추가 · Live Orders 추가 — 각 저장 → `GET` 재조회로 두 키 보존 + 합계 = 할인된 소계 + 세금·봉사료. 옵션 있는 메뉴 1건(P6 의 `original_price` = 정가 + 옵션). 세트 1건(세트 창 합계 = 할인 기본가 + 추가금). 쿠폰 겹침 1건.
- **V4 섞임 방지**: 창 안에서 1개 담고 → 규칙을 꺼서(또는 창을 닫아) 메뉴 새로 받은 뒤 같은 메뉴 담기 → **두 줄**(할인 줄·정가 줄). 오프라인 큐 주문 1건이 재연결 뒤 담을 때 값 그대로인지.
- **V5 설정 보존**: `mobile_settings` 를 `category_price_rules` 키 없이 저장 → 목록 그대로 / 반쪽 시간 규칙 저장 → 400 / 저장돼 있던 목록이 있을 때 무관한 `mobile_settings` 저장 → 200(R2).
- **V6 무변화 증명**: 규칙이 하나도 없는 매장 상태에서 POS 주문 1건의 저장 본문이 이 일 전과 같은 키 집합인지(두 키 없음), 타일 글자가 그대로인지.
- **고장주입(프론트 것은 빌드 전에 몰아서)**: ① `pricedForPos` 의 채널을 `'mobile'` 로 바꾸면 V1 용 jest 가 깨지는지 ② `priceRuleError` 의 반쪽 시간 검사를 빼면 사례표가 깨지는지. 둘 다 원복.
- **health-check 추가**(`mobile`·`pos` 카테고리): 직원 토큰 `POST /api/orders` 에 두 키 실은 줄 → 재조회 보존 / `merge-items` 보존 / `mobile_settings` 키 없는 저장이 목록 보존. 끝나면 원복.
- **가드**: `check-print-guard` — 변화는 `POSTerminalPage.tsx` **1개뿐**이어야 한다(나머지 7개 0). `check-sensitive-diff`. `--bless`·fable-gate 마커는 **gate 통과 뒤**에만.
- health 11건(작업방 8d9b6959 미커밋에 걸린 옛 시험)은 이 일 파일이 아니라는 근거로 **실패 항목 이름 목록**을 붙인다. 그 방 일이 정리된 뒤 다시 돌린 숫자가 gate 에 필요하다 — 안 되면 «확인 불가» 로 적는다(통과라고 쓰지 않는다).

### 13-5. 중단 조건 (이 지시 중)

- P1~P7 밖의 POS 파일 줄을 고쳐야 값이 맞는다 → 중단.
- 🔒 `orders-crud.js`·`orderTotals.js`·`billPrint.js` 를 고쳐야 한다 → 중단.
- V3 에서 서버가 두 키를 떨어뜨리거나 합계가 할인 소계와 다르다 → 중단.
- V6 에서 규칙 없는 매장의 주문 본문·화면이 달라진다 → 중단.

### 13-6. Irene 에게 전할 것 (Fable 보고 — 그대로)

- 할인이 어디에 걸리는지는 **설정의 «적용할 곳» 이 정합니다.** 모바일만 고르면 모바일·키오스크만, POS 만 고르면 직원이 넣는 주문(POS 화면·Floor Plan 추가·Live Orders 추가)만, 둘 다면 전부.
- POS 화면 파일은 §8 에서 말한 4곳이 아니라 **7자리**를 고칩니다(담는 입구 2 · 같은 줄 합치기 조건 2 · 주문 줄에 «원래 값» 기록 2곳 묶음 · 타일 표시). 인쇄·금액 계산은 안 건드립니다.
- 검토에서 찾은 것: «Scheduled» 를 고르고 시간을 반만 넣으면 항상 할인되던 것 → 저장을 막도록 고칩니다.
- 따로 보이는 것 1건(이 일 아님·확인 전): Floor Plan·Live Orders 추가 주문에서 **옵션 추가금이 합계에 안 들어가는 것으로 보임** — 숫자 확인 뒤 따로 보고.
- 확인할 곳(끝난 뒤): 개발서버 POS 에서 할인 메뉴 1개 주문 → 빌 1장 금액.
