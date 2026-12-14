# 메뉴 시간 스케줄 — 적용 채널 선택 (모바일 / POS / 둘 다) 설계

- 작성: Fable (설계) · 2026-12-14 · 구현: Opus
- Irene 원문: «스케줄로 메뉴 할인하는 기능을 모바일메뉴와 포스에 둘다 적용할지 각각할지 선택하게 해줘.»
- 규모: 중 (DB 구조 변경 0 · 마이그 0 · 🔒 보호파일 1개(POSTerminalPage) 비인쇄 구역 소량 접촉)

## 0. 결정 요약

| 항목 | 결정 |
|---|---|
| 필드 | 스케줄 항목 안에 `apply_to`: `'mobile'` \| `'pos'` \| `'both'` (카테고리 스케줄·아이템 스케줄 같은 모양) |
| 기존 스케줄(필드 없음) | **`'mobile'` 로 해석** — 지금 동작 그대로. thefire 포함 어떤 매장도 배포 순간 POS 가 막히지 않는다. 백필·마이그 없음 |
| 새 스케줄 기본값 | **`'mobile'`** (필드를 명시해 저장). 매장이 직접 «POS»·«둘 다» 를 골라야 POS 에 걸린다 |
| 알 수 없는 값 | `'mobile'` 로 해석 (안전 쪽) |
| 키오스크 | 모바일 메뉴를 쓰므로 `'mobile'` 에 포함. 선택지 이름에 «키오스크» 를 같이 적는다 |
| POS 판정 주체 | **POS 화면이 직접 계산**(매장 시간대, 30초마다 다시). 서버 계산 플래그 안 씀 — POS 는 몇 시간씩 켜 두므로 서버가 준 값은 낡고, 오프라인에서도 돌아야 함 |
| POS 표시 | 시간 밖 = **항상 회색 + 못 담음**. 스케줄의 `display`(숨김/회색)는 **모바일 전용**, POS 는 무시 (카테고리 탭도 그대로 보임) |
| 판정 시점 | 장바구니에 담는 순간. 이미 담긴 줄은 그대로 |
| 서버 차단(주문 생성) | **이번에 하지 않음** — `orders-crud.js` 무접촉 (이유 §6) |
| 매니저 PIN 예외 | **이번에 넣지 않음** (이유 §7) |
| 🔒 보호파일 | `POSTerminalPage.tsx` 만, 인쇄 블록 밖 약 10줄. 끝난 뒤 Fable 게이트 1회 → 통과 뒤 `--bless` (선례 33c8497a4) |

## 1. 데이터

```
{ start_time, end_time, days[], start_date, end_date, display, apply_to? }   // apply_to 없음 = 'mobile'
```
- 카테고리: `restaurants.mobile_settings.category_schedules[]` (지금 위치 그대로 — 옮기지 않는다. 새 목록·새 칸 금지)
- 아이템: `products.availability`
- 두 곳 모두 JSON 이라 DB 변경 없음.

### 판정 함수 — 한 곳
`dev-backend/utils/availabilitySchedule.js` 에 추가:
```js
/** channel: 'mobile' | 'pos'. apply_to 없음/모르는 값 = 'mobile'. */
function appliesToChannel(sched, channel) {
  if (!sched) return false;
  const a = sched.apply_to === 'pos' || sched.apply_to === 'both' ? sched.apply_to : 'mobile';
  return a === 'both' || a === channel;
}
```
파일 맨 위 주석의 «for the mobile customer menu» 설명과 Entry shape 에 `apply_to` 한 줄 추가.

## 2. 백엔드 변경

### 2-1. `routes/mobile-public.js` (2곳, 각 1줄)
- 카테고리 루프(~229): `if (!catId) continue;` 다음에 `if (!appliesToChannel(sched, 'mobile')) continue;`
- 아이템(~430): `itemSched` 를 `… && appliesToChannel(product.availability, 'mobile') ? product.availability : null`
- 결과: `apply_to:'pos'` 스케줄은 모바일·키오스크에서 없는 것처럼 동작. 나머지 로직(상위→하위 상속, id/name 두 키, hide/disable) 무변경.

### 2-2. `routes/menu.js` GET `/` (POS·메뉴관리 공용)
- 매장 `mobile_settings` 를 한 번 읽어(`Restaurant.findByPk(restaurantId, { attributes: ['id','mobile_settings'] })`) 각 카테고리에 `schedule: <그 카테고리의 스케줄 항목 원본> | null` 을 붙인다.
- **걸러내지 않는다** — 메뉴관리 화면은 전부 보여야 하므로 원본만 내려주고 판단은 POS 화면이 한다. 아이템은 이미 `availability` 를 내려줌(변경 없음).
- 주석 «Per-item mobile availability schedule» → 채널 설명으로 고침.

### 2-3. 저장 경로
- 새 저장 API 없음. 확인만: 아이템 저장(PUT)·`mobile_settings` 저장(`guardShallowSettings`)이 `apply_to` 를 **버리지 않고 왕복**하는지 실호출로 확인(§9-2). 버리면 그 허용 목록에 키만 추가.

### 2-4. 건드리지 않는 것
`orders-crud.js` · 인쇄 · KDS · `orderTotals` · 브랜드 메뉴 동기화 · DB 모델.

## 3. 프론트 — 설정 화면(채널 고르기)

공용 작은 부품 1개 새로: `dev-frontend/src/pages/MenuManagement/ScheduleChannelSelect.tsx`
- 기존 «When off-schedule» 과 같은 모양의 기본 select(같은 `inputStyle`), 값 3개. `value` 없으면 `'mobile'` 로 표시.
- 쓰는 곳 2곳:
  1. `ItemScheduleEditor.tsx` — «When off-schedule» **위**에 한 칸. (메뉴관리 3곳 + 설정 «Item Time Restrictions» 가 자동으로 같이 바뀜) `ItemSchedule` 타입에 `apply_to?: 'mobile'|'pos'|'both'`. 체크박스로 새로 켤 때 기본 객체에 `apply_to:'mobile'`.
  2. `SettingsPage.tsx` 카테고리 스케줄 카드 — 같은 위치(표시 방식 select 위). 타입(~1259)에 `apply_to` 추가, «Add Schedule» 기본 객체(~5698)에 `apply_to:'mobile'`, 바꾸면 기존 칸들과 같은 방식으로 `triggerSave()`.
- «When off-schedule»(숨김/회색) 칸 아래 도움말 한 줄: POS 에서는 항상 회색으로 보인다는 안내 — `apply_to` 가 `pos`/`both` 일 때만 표시. `apply_to==='pos'` 면 «When off-schedule» 칸은 숨긴다(모바일에 안 걸리니 의미 없음).
- 카테고리 절 위 설명문(지금 영어 하드코딩 «…on mobile order only…») → 번역 키로 바꾸고 문구 수정.

### 문구 (4개 언어 — `menu.json` 에 추가, 두 화면이 같은 키 사용)
| 키 (`menu:menuManagementPage.`) | en | ko | zh | ms |
|---|---|---|---|---|
| `scheduleApplyTo` | Applies to | 적용할 곳 | 适用范围 | Digunakan untuk |
| `scheduleApplyMobile` | Mobile menu & kiosk | 모바일 메뉴·키오스크 | 手机菜单和自助点餐机 | Menu mudah alih & kiosk |
| `scheduleApplyPos` | POS | POS | POS | POS |
| `scheduleApplyBoth` | Mobile menu, kiosk & POS | 모바일·키오스크·POS 모두 | 手机菜单、自助点餐机和POS | Menu mudah alih, kiosk & POS |
| `schedulePosAlwaysGrey` | On POS, off-schedule items are always shown greyed out and cannot be added. | POS 에서는 판매 시간 외 메뉴가 항상 회색으로 보이고 담을 수 없습니다. | 在POS上，非供应时段的菜品始终显示为灰色且无法添加。 | Di POS, item di luar jadual sentiasa dipaparkan kelabu dan tidak boleh ditambah. |
| `categoryScheduleIntro` | Limit categories to certain hours. Choose where each schedule applies. Categories without a schedule are always available. | 카테고리를 정해진 시간에만 팔도록 합니다. 스케줄마다 적용할 곳을 고르세요. 스케줄이 없는 카테고리는 항상 판매됩니다. | 将分类限制在特定时段供应。可为每个时间表选择适用范围。未设置时间表的分类始终可售。 | Hadkan kategori kepada waktu tertentu. Pilih tempat setiap jadual digunakan. Kategori tanpa jadual sentiasa tersedia. |

POS 타일 문구 (`pos.json`):
| 키 (`pos:posScreen.`) | en | ko | zh | ms |
|---|---|---|---|---|
| `offScheduleWindow` | Available {{from}}–{{to}} | {{from}}–{{to}} 판매 | {{from}}–{{to}} 供应 | Tersedia {{from}}–{{to}} |
| `offScheduleNow` | Not available now | 지금은 판매 안 함 | 当前不可售 | Tidak tersedia sekarang |

(시간 창 밖이면 `offScheduleWindow`, 요일·날짜 때문에 밖이면 `offScheduleNow`.) `npm run i18n:verify` 통과.

## 4. 프론트 — POS 판정

### 4-1. `MenuContext.tsx`
- `Category` 타입에 `schedule?: ItemSchedule | null`, 카테고리 매핑(~255-262)에 `schedule: cat.schedule || null` 한 줄. (캐시·오프라인 경로는 매핑 결과를 그대로 쓰므로 따로 없음 — 구현 때 확인)
- 필터링 없음(메뉴관리 공용).

### 4-2. 새 파일 `dev-frontend/src/utils/availabilitySchedule.ts`
- 백엔드 `localParts` / `isWithinSchedule` / `appliesToChannel` 를 **같은 로직 그대로** 옮긴 순수 함수(브라우저 로컬 시간 금지 — `Intl.DateTimeFormat(..., { timeZone })` 만).

### 4-3. 새 파일 `dev-frontend/src/hooks/usePosSchedule.ts`
- 안에서 `useMenu()`(categories, menuItems) · `useStore()`(`operationSettings.timeZone`) 사용.
- 계산: 아이템이 «POS 시간 밖» =
  - 아이템 스케줄이 POS 에 적용되고 지금 창 밖 **또는**
  - 그 아이템의 카테고리(또는 그 **상위** 카테고리) 스케줄이 POS 에 적용되고 지금 창 밖.
  - 카테고리 찾기: `String(item.category)` 를 카테고리 id 로, 없으면 이름으로(모바일과 같은 두 키).
- 30초마다 다시 계산하되 **밖인 아이템 id 묶음이 실제로 바뀔 때만** state 갱신(4,500줄 화면을 30초마다 다시 그리지 않게).
- 돌려주는 것: `isOffSchedule(item): boolean` · `offScheduleLabel(item): string | null`(위 두 문구) — 호출 시점에 한 번 더 즉시 판정(경계 30초 오차 없이 담는 순간 기준).

### 4-4. `POSTerminalPage.tsx` (🔒 shared — 인쇄 블록 밖, 아래만)
1. import 1줄 + `const { isOffSchedule, offScheduleLabel } = usePosSchedule();` 1줄 (`effSoldOut` 근처)
2. `handleAddItemDirectly` 첫 줄 가드 다음: `if (isOffSchedule(menuItem)) return;`
3. `handleShowOptions` 의 `soldOut` 가드 다음: 같은 한 줄
4. 타일 2종(simple / 일반) 각각: `style` 에 시간 밖이면 `opacity: 0.45, cursor: 'not-allowed'` 합치기 + 가격 아래 작은 회색 글씨 한 줄 `{offScheduleLabel(item)}` (12px, `#6B7280`, 이모지·아이콘 없음)
- `MenuItem` styled 정의·`soldOut` 로직·카테고리 필터·아이템 필터·길게 눌러 품절·세트 모달·주문 생성·인쇄 블록은 **건드리지 않는다**. «SOLD OUT» 빨간 딱지를 재사용하지 않는다(품절과 다른 상태).
- 플로어플랜 오버레이는 같은 화면이라 자동 적용.
- 세트 구성품으로 들어가는 단품은 판정 대상 아님(세트 자체의 스케줄만 봄 — 모바일과 같은 수준).
- 여기서 설계와 다른 줄을 고쳐야 할 일이 생기면 **중단하고 Fable 에 되묻는다.**

## 5. 화면 동작 정리

| 스케줄 `apply_to` | 모바일·키오스크 (시간 밖) | POS (시간 밖) |
|---|---|---|
| 없음 / `mobile` | `display` 대로 숨김 또는 회색 (지금과 같음) | 영향 없음 (지금과 같음) |
| `pos` | 영향 없음 | 회색 + 못 담음 + «11:00–15:00 판매» |
| `both` | `display` 대로 | 회색 + 못 담음 |

## 6. 서버 차단을 이번에 넣지 않는 이유 (orders-crud.js 무접촉)

1. 지금 주문 생성은 품절·꺼진 메뉴도 서버에서 막지 않는다(화면에서만). 스케줄만 서버에서 막으면 기준이 어긋난다.
2. «담는 순간 판정 · 이미 담긴 줄은 유지» 와 충돌한다 — 14:59 에 담고 15:01 에 보낸 주문, 오프라인에서 쌓였다 나중에 올라오는 주문이 서버에서 거부되면 **주문 유실**(돈·주문 무결성 사고)이다.
3. `orders-crud.js` 는 🔒 보호파일(주문·인쇄 대기 줄)이고, 이 요청은 «어디에 적용할지 고르기» 다. 주문 생성 차단은 Irene 요청 범위 밖.
- 위험 평가: POS 는 로그인한 직원 기기라 화면 가드로 충분. 모바일은 지금과 같은 수준(변화 없음).
- 나중에 필요해지면 «품절·꺼짐·스케줄을 주문 생성에서 한꺼번에 검사» 로 별도 설계(담은 시각 전달 포함).

## 7. 매니저 PIN 예외 — 이번엔 없음

- 서버 차단이 없는 상태의 PIN 은 화면 장치일 뿐이고, 보호파일 안에 PIN 흐름(상태·모달)을 더 넣어야 한다.
- 시간 밖에 꼭 팔아야 하면 관리자가 스케줄을 고치거나 그 스케줄을 «모바일만» 으로 두면 된다(그게 이번 기능의 선택지).
- 매장에서 실제 요구가 나오면 그때 추가. 되돌릴 수 있는 결정이라 Irene 질문으로 올리지 않는다 — 보고에 한 줄로 알림.

## 8. 🔒 보호파일 접촉 판단

- `POSTerminalPage.tsx`: Irene 요청이 «POS 에 적용» 을 직접 말하므로 POS 주문 화면 변경은 요청 범위 안. 인쇄 방식·타이밍·라우팅 변경 0 → 실프린터 확인 대상 아님. 선례: 2026-11-09 «끈 메뉴 POS 숨김»(33c8497a4 — 인쇄 블록 무접촉 · Fable 게이트 PASS · bless).
- 절차: 구현 → diff 가 §4-4 범위뿐인지 대조 → Fable 게이트 검증 1회 → PASS 뒤에만 `check-print-guard.js --bless`. 그 전에는 print-guard 가 빨간 게 정상.
- `orders-crud.js`·`KitchenDisplayPage`·`MainLayout`·`billPrint`·`useAutoPrintPoller`: 지문 변화 0 이어야 한다.

## 9. 검증

### 9-1. 단위 (backend jest 새 파일 `tests/availability-schedule.test.js`)
- `appliesToChannel`: 없음→mobile만 true / `'pos'`→pos만 / `'both'`→둘 다 / 이상한 값→mobile만 / null→false
- `isWithinSchedule` 기본 사례(창 안·밖·자정 넘김·요일·날짜 범위·시간대 다른 날짜) — 사례 표를 프론트 jest(`availabilitySchedule.test.ts`)에도 **같은 표로** 넣어 두 구현이 같은 답을 내는지 확인. (프론트 jest 는 배포 게이트 밖 — 이번에 1회 직접 돌리고 숫자 보고)

### 9-2. 실호출 (데모 매장 38 · 원본 먼저 저장 → 끝나면 복원)
시간 창은 «지금 매장 시각이 확실히 밖» 이 되게 잡는다(예: 지금+2h ~ 지금+3h).
1. 아이템 `availability.apply_to='pos'` 저장 → 다시 읽어 값 유지(왕복) / 모바일 메뉴에서 그 아이템 **정상 판매** / `/api/menu` 에 `availability.apply_to='pos'`
2. `'both'` → 모바일 메뉴에서 숨김(또는 `display:'disable'` 이면 `schedule_unavailable`)
3. `apply_to` 없음(옛 모양) → 모바일 지금과 같음(숨김)
4. 카테고리 스케줄 `apply_to='pos'` 저장 왕복 → 모바일 카테고리 탭 그대로 보임 / `/api/menu` 그 카테고리에 `schedule` 실림, 스케줄 없는 카테고리는 `schedule:null`
5. 하위 카테고리: 상위에 `'both'` 스케줄 → 모바일에서 하위도 같이 처리(기존 동작 유지)

`health-check.js` `mobile` 카테고리에 1·2·3 을 상시 케이스로 추가(원본 저장·복원 포함).

### 9-3. 고장주입 (1회, 프론트 빌드 전에 백엔드만으로)
- `mobile-public.js` 의 `appliesToChannel` 줄 2개를 빼면 9-2 의 1번·4번이 **실패**하는지 확인 → 원복.

### 9-4. 실브라우저 (빌드 1회 뒤)
- POS(데모 38, `[as=restaurant store=38]`): `'both'`·`'pos'` 시간 밖 아이템 = 회색 + 문구 + 눌러도 장바구니 그대로 / 옵션 버튼도 안 열림 / 창 안으로 바꾸면 30초 안에 풀림 / `'mobile'`·필드 없음 = 평소대로 담김 / 검색·All 탭·카테고리 탭 동일 / 길게 눌러 품절 그대로 동작 / 시간 밖 카테고리 스케줄 → 그 카테고리 아이템 전부 회색, 탭은 보임
- 이미 담긴 줄: 창 안에서 담고 스케줄을 밖으로 바꿔도 장바구니 줄 유지·주문 전송 성공
- 설정: 카테고리·아이템 편집기에 «적용할 곳» 표시, 옛 스케줄은 «모바일 메뉴·키오스크» 로 표시, 4개 언어
- 메뉴관리 화면: 시간 밖 아이템·카테고리 전부 그대로 보임
- 콘솔 오류 0

### 9-5. 기계 게이트 순서
백엔드 변경+jest+실호출+고장주입 → 프론트 변경 전부 확정 → SW 버전 → `build:dev` 1회 → `verify-all --full` 1회(이때 print-guard 는 POSTerminalPage 1건만 떠야 함 — 다른 파일이 뜨면 사고) → Fable 게이트 → bless.

### 9-6. 운영
- 마이그 없음. 배포 직후 모든 기존 스케줄은 `'mobile'` 해석 → POS 변화 0. thefire 3개 매장 운영 데이터는 읽지 않아도 안전하다(필드가 없으면 POS 에 안 걸리는 구조라서).
- thefire 가 «LUNCH MENU» 를 POS 에도 걸려면 배포 뒤 매장 관리자가 설정에서 «POS» 또는 «모두» 를 고르면 된다(우리가 운영 데이터를 대신 바꾸지 않는다).

## 10. 구현 때 확인하고 넘어갈 것 (판단이 갈리면 Fable 에 되묻기)
- 카테고리 스케줄 칸이 있는 설정 탭이 모바일 주문 모듈이 꺼진 매장에도 보이는지. 안 보이면 **고치지 말고 보고만**(POS 전용 매장은 아이템 스케줄로 가능 — 탭 이동은 별도 결정).
- `MenuContext` 캐시 경로(오프라인 복원)에서 카테고리 `schedule` 이 살아 있는지.
- 아이템 PUT 이 `availability` 안의 모르는 키를 지우는지(§2-3).

## 11. Irene 질문
없음. (보고에 알릴 것 2줄: ① 기존 스케줄은 «모바일만» 으로 그대로 — POS 에 걸려면 매장이 고름 ② POS 는 시간 밖 메뉴를 회색으로 막고, 매니저 PIN 예외·서버 차단은 이번에 넣지 않음)
