# Fable 검증(gate) 판정 — POS·모바일 할인가 «RM / 13.50» 줄 갈라짐 (작업방 5096fd34 · 2026-12-31)

**판정: PASS** (조건 2개 — 맨 아래)

사실 문서: `.claude/fable-facts-20261231-discount-price-wrap.md`
게이트 대상인 까닭: 🔒 보호 파일(`POSTerminalPage.tsx`) 접촉.

## ① 바뀐 범위 대조 — 설계 밖 변경 0
- `git diff -- dev-frontend/src` = 3파일, +13 −10. 그 밖에 새 시험 `e2e/discount-price-wrap.spec.js` 1개.
- `POSTerminalPage.tsx`: 2줄(3693·3733 — 메뉴 카드 가격 표시, Compact·Image 두 보기). 바뀐 것은 금액 span 에 `display:inline-block; white-space:nowrap` 를 붙이고, 맨글자이던 할인가를 span 으로 감싼 것뿐. 금액 계산(`shownPrice`)·글자 내용·색 무변경. 인쇄 관련 줄(파일 안 25~3461줄대의 인쇄 호출)과 겹치지 않음 → **인쇄 동작 무접촉**.
- `DiscountPrice.tsx`: 공용 상수 `AMOUNT_NOWRAP` 추가, 원래가·할인가·−N% 세 덩어리에 적용. `CartContents.tsx`: 같은 상수를 장바구니 두 줄 모양에 적용. 계산식(`cartLineOriginal`) 무변경.
- 요청(«통화와 숫자가 한 덩어리, 자리가 모자라면 금액 단위로만 줄바꿈, 인쇄 무접촉»)과 일치.

## ② 가드 스크립트 (내가 직접 실행)
- print-guard: 변경 1건 = `POSTerminalPage.tsx`(공유 등급) — 예상된 것, 나머지 7개 무변경.
- design-guard: 신규 위반 0 (295 = 기준 295). timezone: 신규 0.
- typecheck(팀원 기록 tc.log): 신규 0 (344 / 기준 436).

## ③ 실호출·실브라우저 (내가 직접 실행)
- health-check 전체: **701/702** — 유일한 실패는 `[print] 보호 파일 무결성`(위 기준 미등록 1건). 인쇄 계약(1번만 인쇄·+Round·동시 claim·금액 공식) 포함 나머지 전부 통과.
  - 팀원 hc.log 는 중간에 SIGTERM 으로 끊겨 결과가 없었음 → 내 실행으로 대체. 끝난 뒤 «끊긴 검사 잔재 정리: orders 2» 를 검사기가 스스로 치움.
- `discount-price-wrap` e2e: **7/7** (POS 1280·390 × Image·Compact, 모바일 메뉴·상세·장바구니, 키오스크 세로·가로). 화면마다 칸 너비 60~260px 로 좁혀도 갈라진 금액 0, 좁은 칸에서 금액 사이 줄바꿈 발생(wrapped 4~7), pageerror 0. 팀원 3회 21/21 과 합쳐 4회 연속 100%.
- **반증(고장주입)**: `INJECT_OLD=1` → 7/7 실패(재시도 포함 전부 ✘, «RM 17.01» 갈라짐 보고). 고치기 전 번들 사진(`shots/old/pos-1280-Image.png`)에서 «RM / 16.20» 갈라짐을 눈으로 확인, 고친 뒤 사진(`shots/new/`)은 한 줄.
  - 한계: 고장주입은 화면에서 nowrap 을 떼는 방식이라 옛 코드와 완전히 같지는 않다(모든 화면이 같은 목록으로 실패). «시험이 갈라짐을 잡는다» 는 증명으로는 충분, 옛 번들 실패는 사진 1장으로만 내가 확인.
- 연관 e2e(팀원 기록 e2e2.log): mobile-order·pos-menu-schedule·pos-terminal **8/8**.
- 빌드: build:dev 끝 코드 0, 빌드본(13:33)이 소스(13:28)보다 뒤 → 검증한 번들 = 현재 소스.
- 시험 뒷정리: 데모 38 의 `price_rule` 남은 것 0 (DB 확인).

## ④ 배포 안전성
- 화면만 바뀜 · DB 변경·마이그 없음 · 서버 코드 없음. 되돌리기 = 3파일 되돌림.
- 화면 버전 dev `6.59-…` / 운영 `6.42-…` → 6.59 가 아직 운영에 안 나갔으므로 버전 올릴 필요 없음(다음 배포에 같이 실림).
- 미커밋 상태 — 커밋해야 배포에 실린다(이 방 4파일만 골라 커밋, 다른 방 M/?? 섞지 말 것).

## 확인 못 함 / 안 한 것
- `verify-all --full`(전 화면 mount sweep)은 안 돌림. POS·모바일 메뉴·상세·장바구니·키오스크는 위 e2e 가 실제로 열어 크래시 0 을 봄 — 바뀐 부품을 쓰는 화면(MenuPage·ItemDetailPage·CartContents·POS)은 전부 포함.
- 금액 하나가 칸보다 넓은 극단(60px 칸)에서는 줄이 안 바뀌고 칸 밖으로 나간다 — 요청한 규칙(금액은 안 쪼갬) 그대로이고 실제 카드 너비에서는 생기지 않음.
- 별개 발견(메뉴→상세에서 할인 표시 빠짐, 금액은 맞음)은 이 건 범위 밖 — 미수정 그대로. 따로 일로 넘길 것.

## 인쇄 보호 파일 기준 등록(`--bless`) — 해도 됨
까닭: 인쇄 변경이 아니라 Irene 이 맡긴 가격 표시 수정이 공유 등급 파일의 표시 줄 2개에 닿은 것이고, 인쇄 계약 검사 통과·인쇄 줄 무접촉을 확인함. 실프린터 확인은 필요 없음(인쇄 동작 무변경).
조건: 등록 직전 `git diff --stat -- dev-frontend/src/pages/POSTerminal/POSTerminalPage.tsx` 가 **2줄 추가·2줄 삭제 그대로**이고 print-guard 가 이 1건만 보고할 것. 다르면 등록하지 말고 다시 판정.
등록 뒤 작업기록에 «print-guard 기준 등록 — 가격 표시 2줄, 인쇄 무접촉, 판정문 이 파일» 한 줄.

## fable-gate pass 마커 — 지금은 찍지 않음. 찍어도 되는 조건
1. 위 조건대로 `--bless` 가 끝나 print-guard 8/8 통과.
2. 그 시점 `git diff -- dev-frontend/src` 의 이 방 3파일과 시험 파일이 이 판정 때와 글자 그대로 같음(한 줄이라도 고쳤으면 재판정).
3. 기록(작업기록·커밋)까지 끝난 마지막 지문에서 찍는다. note 예: «할인가 줄 갈라짐(5096fd34): PASS — 표시 3파일·POS 2줄 인쇄 무접촉 · health 701/702(실패=기준 미등록 1건) · e2e 7/7+반증 7/7 실패 · 판정문 .claude/fable-gate-20261231-discount-price-wrap.md».
