# Fable 게이트 판정 — 메뉴 시간 스케줄 «적용할 곳» (모바일 / POS / 둘 다)

- 판정: **PASS** · Fable · 2026-12-14
- 설계: `.claude/fable-design-20261214-schedule-channel.md` · 구현: Opus
- Irene 원문: «스케줄로 메뉴 할인하는 기능을 모바일메뉴와 포스에 둘다 적용할지 각각할지 선택하게 해줘.»

## 1. diff 범위 대조 (설계 밖 변경 0)

- 바뀐 파일 = 설계 §2~§4 목록 + 팀원이 알린 이탈 5건뿐. `orders-crud.js`·`billPrint`·`useAutoPrintPoller`·`MainLayout`·`KitchenDisplayPage`·`stationEnrichment`·`orderTotals` 무변경.
- 🔒 `POSTerminalPage.tsx` (+9/-1): import 1줄 · 훅 호출 1줄 · 담기 가드 2줄(`handleAddItemDirectly`·`handleShowOptions`) · 타일 2종의 style/문구. 인쇄 블록·주문 생성·`soldOut`·필터·세트 모달·`MenuItem` styled 정의 무접촉. §4-4 범위와 일치.
- `mobile-public.js`: `appliesToChannel` 2줄만. 상위→하위 상속·hide/disable 로직 무변경.
- `menu.js`: 카테고리에 `schedule` 원본만 붙임(거르지 않음). 설계대로.
- 백엔드·프론트 판정 함수는 줄 단위로 같은 로직(직접 대조).

### 이탈 5건 — 전부 수용
1. `isShownOff`(그리기용, 30초 틱) 분리 — 설계의 «30초마다 다시 그리지 않기» 와 «담는 순간 즉시 판정» 을 둘 다 지키는 맞는 분리.
2. `isOutsideOnlyByTime` — 설계 §3 문구 규칙(시간 창 밖 vs 요일·날짜 밖)의 구현.
3. `itemTimeRestrictionsHint` 문구 수정 — «모바일 주문에서만» 이 틀린 말이 되므로 필요.
4. `MenuItem.availability` 공용 타입 — 타입만.
5. 설정 «Item Time Restrictions» 기본 객체 `apply_to:'mobile'` — 설계 «새 스케줄은 명시 저장» 과 같은 뜻.

## 2. 가드 스크립트 (Fable 이 직접 실행)

| 검사 | 결과 |
|---|---|
| `check-print-guard.js` | 변경 1건 = `POSTerminalPage.tsx` 만 (나머지 7개 지문 그대로) — 설계 §8 이 예고한 상태 |
| backend jest `availability-schedule.test.js` | 27/27 |
| 프론트 jest `availabilitySchedule.test.ts` | 30/30 (같은 사례표) |
| `health-check --category=mobile` | 12/12 (새 apply_to 케이스 포함) |
| 번역 키 4개 언어 | menu 6개 + pos 2개 전부 있음 |

## 3. 실호출·실브라우저

- Fable 재실행: `e2e/pos-menu-schedule.spec.js` 4/4 (--retries=0, 22.9초). 단언 내용 직접 읽음 — opacity 0.45 · «Available HH–HH» · 눌러도 장바구니 그대로 · 옛 모양은 평소대로 담김 · 카테고리 both = 메뉴 회색·탭 유지 · 창 안에서 담은 줄 유지 · 설정 칸 옛 값 «mobile» 표시 → pos 고르면 저장(`/api/menu` 로 재확인). 형식뿐인 단언 아님.
- 재실행 뒤 데모 38 원복 확인: `availability` 있는 메뉴 = 기존 209 하나, `category_schedules` = [].
- 팀원 측정(다시 돌리지 않음, 숫자 그대로 받음): 실호출 15/15 · 고장주입(모바일 채널 줄 2개 제거 → 정확히 2건 실패 → 원복 15/15) · verify-all --full 22/25(실패 3건 = print-guard 1건과 그 그림자 1건 + deploy-ready) · mount sweep 크래시 0 · typecheck 신규 0 · design-guard 신규 0.
- 반증: 고장주입이 엉뚱한 곳이 아니라 판정 줄 자체를 뺐고, 기대한 2건만 떨어짐 → 검사가 살아 있음.

## 4. 배포 안전성

- 마이그 0 · DB 구조 0. 필드 없는 기존 스케줄 = `'mobile'` 해석 → 배포 순간 POS 변화 0, 모바일 변화 0 (health-check «옛 모양» 케이스가 상시 증명).
- 롤백: 코드만 되돌리면 됨. 그 사이 저장된 `apply_to:'pos'` 스케줄은 옛 코드에서 모바일에 걸린다(=기능 생기기 전 동작) — 데이터 손상 없음.
- SW 버전 미상승 · deploy-ready 실패 = 배포 준비 방 몫(이 게이트 대상 아님).

## 5. 브라우저로 재지 않은 것 (확인 못 함 — 코드로만 봄)

설계 §9-4 중 e2e 에 없는 항목: 옵션 버튼 눌러도 안 열림(가드 1줄은 있음) · 창 안으로 바뀌면 30초 안에 풀림 · 길게 눌러 품절 · ko/zh/ms 실제 표시 · 담긴 줄의 주문 전송 · 메뉴관리 화면에 시간 밖 항목 그대로 보임. 전부 되돌릴 수 있는 화면 동작이고 돈·인쇄 경로가 아니라 판정을 막지 않는다. Irene 확인 때 «확인할 곳» 으로 넘긴다.

## 6. 알고 넘어가는 것 (수정 불필요)

- 경계 시각 직후 최대 30초: 타일은 평소 색인데 눌러도 안 담김(또는 반대로 회색인데 담김). 설계가 택한 절충.
- 세트 모달을 창 안에서 열고 경계 뒤에 확정하면 담긴다 — «여는 순간 판정» 으로 본다.
- `/api/menu` 는 한 카테고리에 스케줄이 둘이면 마지막 것만 싣는다. 설정 화면이 카테고리당 1개만 허용하므로 현재 생기지 않음.
- 배포 전에 저장된 카테고리 캐시에는 `schedule` 이 없다 — API 응답이 오면 채워짐(안전 쪽: 안 막힘).
- 설정 «Mobile Order» 탭은 모듈 게이트 없이 보임 — §10 대로 보고만.

## 7. 다음 (방이 할 일)

1. `node dev-backend/scripts/check-print-guard.js --bless` (POSTerminalPage 1건)
2. `node dev-backend/scripts/fable-gate.js pass --note "스케줄 적용 채널 — PASS, .claude/fable-gate-20261214-schedule-channel.md"`
3. bless 뒤 코드 한 줄이라도 고치면 이 판정은 무효 — 다시 게이트.
4. 보고에 알릴 것: ① 기존 스케줄은 «모바일만» 그대로, POS 에 걸려면 매장이 고름 ② POS 는 시간 밖 메뉴를 회색으로 막음 · 매니저 PIN 예외와 서버 차단은 이번에 없음 ③ §5 의 «확인 못 함» 목록.
