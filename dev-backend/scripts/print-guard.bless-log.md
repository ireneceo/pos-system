
## 2026-09-04 — MainLayout.tsx bless (인쇄 동작 변경 아님)

**변경 내용**: 사이드바 nav 항목 1줄 삭제(`Shared Ingredients` — 재료 목록 통합으로 없앤 화면)
  + 같은 화면을 두 이름으로 부르던 라벨 통일(`nav.ingredients` → `nav.stockItems`, 주석 3줄).
**왜 이 파일인가**: 그 nav 항목은 `AuthContext` 허용 목록이 아니라 `MainLayout` 배열에 있고,
  허용은 `'/pos/brand/general/*'` **와일드카드**라 목록에서 뺄 수 없다(빼면 BG 다른 화면이 같이 막힘).
**승인**: Irene 명시 지시 — "쉐어드 재로 지워. 이거 없던 메뉴야. 당장 지워."(2026-09-04)
**인쇄 무접촉 증명** (종이 확인 대체 — 인쇄 동작 변경이 아니므로 기계 증명, Fable 판정):
  - 파일 내 인쇄 심볼(`_printPollFn` 등) 14곳 그대로
  - `health-check --category=print` → **11/11 통과**
  - `verify-all --only print-routes`(자동인쇄 전 루트 실제 실행) → **통과**
  - `verify-all --only print-field-contract` → **통과**
  - `check-print-guard` → 재등록 후 **8/8 변경 없음**

## 2026-10-04T12:00Z — MainLayout.tsx (사이드바 프로필 칸 여백·두 줄 표시 + 앱 안 도움말 «새로고침») — Fable 게이트 PASS 뒤 bless
- Irene 원문 「이 내용 위아래 좌우에 여백 왜 안줄였어?」 · 「안드로이드앱에 리플래시 있어야해」
- diff 안 'print' 문자열 0줄 · `_printPollFn` 무접촉 · 새로고침은 `window.location.reload()`(주방인쇄는 POS1 폴러 DB 단일경로라 분실 없음)
- `health-check --category=print` → **11/11** · `check-print-guard` → 재등록 후 **8/8 변경 없음**
- 판정문 `.claude/fable-verdict-20261004-terminal-direct-gate.md` §5 — manifest 가 git 추적 파일이라 **bless → 마커** 순서

## 2026-10-04T14:53Z — POSTerminalPage.tsx (화면 문구 32곳 → t() 번역, 인쇄 동작 변경 아님) — Fable 게이트 2회차 PASS 뒤 bless
- Irene 원문 「한글로 설정했는데 포스터미널만 영어로 표시되네」 (+ 「듀얼 아니면 고객화면 안열려야」 · 「고객 디스플레이도 대시보드로 가기」 같은 묶음, SW 5.80)
- diff `+/-` 줄 안 'print' 문자열 **0** · `t` 는 1302줄 `useTranslation('pos')` 하나 · 직접 인쇄 블록·주문 로직·데이터 비교 문자열 무접촉 · 'Drawer error' 는 안내창 제목만
- OrderCompleteModal(보호파일 아님)은 Print Bill/Ticket **라벨만**, 핸들러·510줄 이후 영수증 템플릿 무접촉
- e2e `pos-display-language` **5/5**(Fable 직접 실행, retries=0) · `health-check --category=print` → **11/11** · `check-print-guard` → 재등록 후 **8/8 변경 없음**
- 판정문 `.claude/fable-verdict-20261004-display-language-gate.md` — manifest 가 git 추적 파일이라 **bless → 마커** 순서

## 2026-10-07T15:46Z — orders-crud.js · MainLayout.tsx · useAutoPrintPoller.ts (키오스크 결제 분리 + 설정 › Kiosk) — Fable 최종 게이트 PASS 뒤 bless
- Irene 원문 「Fable 권고대로 해. 우리 완벽한 키오스크 필요해. 카드단말기랑 자동 연동 된」 · 「좌측메뉴에 키오스크 링크 모바일오더처럼 안나오는데 어떻게 접속해?」 · 실프린터 확인 「다 확인했어」(키오스크 주문 → 주방 티켓 1장 · 계산원 칸 «Kiosk» · 중복 0)
- `orders-crud.js` 243·287·331-334·559-565·582·629·645-647 — 손님 주문 계열 = mobile+kiosk(머지 상대·채널 가드·테이블 필수·상태), 키오스크 카드는 승인 전 outstanding. pending-print / printed / print-claim / kitchen_items **무접촉**
- `useAutoPrintPoller.ts` 176 — 티켓 계산원 칸 `'Kiosk'` 글자뿐. 폴러 판정·발행 로직 무접촉
- `MainLayout.tsx` 24(Tablet 아이콘 import) · 1241(알림 판정 kiosk) · 1390(계산원 칸 'Kiosk') · 1573(타입 kiosk?) · 2013-2015(상단 Kiosk 열기) · 2099-2100(설정 › Kiosk) · 2686-2691(열기 클릭 분기) — 전부 메뉴·클릭 분기, `_printPollFn` 무접촉
- `health-check --category=print` 10/10(지문 제외) · 인쇄 라우트 가드 ✓ · 동시 print-claim N→1 ✓ · `check-print-guard` → 재등록 후 **8/8 변경 없음**
- 판정문 `.claude/fable-verdict-20261007-kiosk-final-gate.md`(앞선 §7 PASS: `…-kiosk-payment-split-gate.md`) — manifest 가 git 추적 파일이라 **bless → 마커** 순서

## 2026-10-30T04:06Z — MainLayout.tsx (수익성 분석 사이드바 3항목 — 브랜드·오너·매장) — Fable 게이트 조건부 PASS «bless 해도 된다» 뒤 bless
- Irene 원문 「권고대로 진행해 줘」(설계 Q1~Q5 · 빌드 재시작) · 「권고대로」(이 bless) — 설계 `.claude/fable-design-20261029-brand-profitability.md` §6
- `MainLayout.tsx` 23(lucide `PieChart` import) · 사이드바 항목 3블록(`/pos/brand/general/profitability` · `/pos/owner/profitability` · `/restaurant/${rid}/profitability?tab=…`)뿐 — `_printPollFn`·인쇄 분기 무접촉(Fable 이 git diff 로 직접 확인)
- `health-check --category=print` 인쇄 계약 10/10(지문 1건 = 이 파일) · 보호파일 7개 변경 0 · `check-print-guard` → 재등록 후 8/8 변경 없음
- 종이 확인 대상 아님(인쇄 동작 변경 없음) — manifest 가 git 추적 파일이라 bless → Fable 마커 순서

## 2026-11-11 — orders-crud.js (주문 삭제 DELETE /:id 에 «관할 매장만» 확인 4줄) — Fable 게이트 PASS(서버 쪽) 뒤 bless
- Irene 원문 「권고대로 진행해 줘」((가) 고침 — 삭제 길 하나만, 인쇄 부분 손 안 댐 · 다른 매장이면 403 · 자동 검사 추가 · Fable 검증 1회)
- 기준 지문(70383edb…) = git HEAD 파일 지문과 같음을 Fable 이 직접 대조 → 달라진 것은 2129~2132 의 4줄(`userCanAccessRestaurant` 아니면 403)뿐. pending-print / printed / print-claim / kitchen_items 무접촉
- `health-check --category=print` 인쇄 계약 10/10(실패 1 = 이 파일 지문) · 보호파일 7개 변경 0 · security 110/110(새 검사 «남의 매장 주문 DELETE → 403» 건너뜀 없이 통과)
- 종이 확인 대상 아님(인쇄 동작 변경 없음). Fable 통과 마커는 찍지 않음 — 작업공간에 다른 방의 미검증 민감 변경(restaurants-crud.js · store.js 등)이 같이 있고 화면 쪽 빌드·실브라우저 확인이 남음

## 2026-12-14T10:05Z — POSTerminalPage.tsx (메뉴 시간 스케줄 «적용할 곳» POS/모두 — 시간 밖 메뉴 회색·못 담음) — Fable 게이트 PASS 뒤 bless
- Irene 원문 「스케줄로 메뉴 할인하는 기능을 모바일메뉴와 포스에 둘다 적용할지 각각할지 선택하게 해줘」 — 설계 `.claude/fable-design-20261214-schedule-channel.md` §4-4
- `POSTerminalPage.tsx` +9/−1: import 1 · `usePosSchedule()` 1 · 담기 가드 2줄(`handleAddItemDirectly`·`handleShowOptions`) · 타일 2종 style(opacity 0.45) + 문구 한 줄 — 인쇄 블록·주문 생성·soldOut·필터·세트 모달 무접촉(Fable 이 diff 직접 대조)
- 보호파일 7개 변경 0 · e2e `pos-menu-schedule` 3회 연속 4/4 · mount sweep 크래시 0 · `check-print-guard` → 재등록 후 **8/8 변경 없음**
- 종이 확인 대상 아님(인쇄 동작 변경 없음 — 선례 33c8497a4). 판정문 `.claude/fable-gate-20261214-schedule-channel.md` — manifest 가 git 추적 파일이라 bless → 마커 순서

## 2026-12-17T16:36Z — POSTerminalPage.tsx (머리줄 «고객 화면 자동 열기» 켜기/끄기 ▾ 메뉴) — Fable 게이트 조건부 PASS 조건 충족 뒤 bless
- Irene 원문 「포스터미널에서 고객디스플레이 쓸지 말지 선택하게 하자. 너무 불편해 자꾸 뜨고 수정하려면 설정 찾아가야 하고.」 · 승인 «권고대로 진행해 줘»(A안 — 머리줄 단추 칸만) · bless 허락 «권고대로 진행해 줘»(작업방 de2396cd 질문)
- 이 방(70b8e14a)이 더한 것 = 세 군데뿐: 36줄 import `setAutoOpenEnabled` · 1461~1462 `cdAuto` state · 3377~3425 머리줄 단추 칸. 나머지 hunk(usePosPricing 등)는 2026-12-15T16:58Z 기준에 이미 포함. 세 군데만 되돌린 사본 지문 = 그 기준 지문(Fable 직접 대조)
- 조건 «verify-all --full 이 지문 1건 말고 실패 0 · mount 크래시 0» → 2026-12-17 작업방 de2396cd 실행: 24/26 통과 · 실패 2 = 둘 다 이 지문 1건 · mount sweep 크래시 0. 파일은 판정 뒤 무변경(12-16 11:27)
- `health-check --category=print` 17/17 · `check-print-guard` → 재등록 후 **8/8 변경 없음**
- 종이 확인 대상 아님(인쇄 동작 변경 없음 — 선례 2026-12-14). 판정문 `.claude/fable-gate-20261216-customer-display-toggle.md`. manifest·기능 커밋은 하지 않음(작업본 manifest 엔 다른 방 미커밋 지문이 섞임 · 기능 커밋은 70b8e14a 몫)

## 2026-12-31T02:10Z — MainLayout.tsx (매니저 «보기만 / 수정까지» — 사이드바 판정·안내 줄) — Fable 게이트 PASS 뒤 bless
- Irene 원문 「인쇄 보호 지문(MainLayout) 재등록을 허락해. Fable 재확인을 통과하면 등록하고, 커밋 빠진 일을 기다리지 말고 이 일의 줄만 커밋해」(작업방 1d1bbd23)
- 이 일 4곳뿐: import 2줄 · `hasManagerPermission` 판정 · 주석 1줄 · `<ManagerViewOnlyNotice />` — `_printPollFn` 블록 무접촉(Fable 직접 대조)
- 지문 둘: 커밋본 `8af125b9…`(이 일의 줄만) · 작업 폴더 `d3af73a5…`(8d9b6959 방의 메뉴 이름 «Menu» 2줄 포함). 8d9b6959 방이 그 2줄을 커밋할 때 커밋본 manifest 의 MainLayout 줄을 그 방이 다시 맞춘다
- 종이 확인 대상 아님(인쇄 동작 변경 없음 — 선례 12-14 · 12-17). 판정문 `.claude/fable-gate-20261230-manager-view-edit.md`
- **커밋본 = 작업 폴더로 맞춤 (2026-12-31 · 작업방 4066f4a2 · 8d9b6959 마무리)**: 커밋본 `8af125b9…` → `d3af73a5…`. 달라진 곳 = 안내 줄 자리 1곳 포함 3곳 — ① 매장 섹션 이름 `nav.section.menu`(레일 items) ② 같은 이름(옛 NavSection) ③ `<ManagerViewOnlyNotice />` 를 `{children}` 위로(1차 커밋이 줄을 골라 담다 아래로 들어간 것). 이미 등록·기록된 지문이라 새 bless 가 아니다 · `_printPollFn` 무접촉. 근거 `.claude/fable-gate-20261231-manager-view-edit-2.md` «남은 일 1»
