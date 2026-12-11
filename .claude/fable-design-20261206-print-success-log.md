# Fable 설계 — 인쇄 «성공» 도 남기기 (인쇄 지킴이 2차) · 2026-12-06

Irene 원문: «프린터가 성공했다는 로그도 실패처럼 남겨야 하는 거 아니야? 제대로 되는지를 알 수가 없으면 실패가 없다고 의미 없지 않나 해서»

앞 설계: `.claude/fable-design-20261113-print-monitoring.md` (§2-1 «성공은 안 쓴다 — 분모는 주문 수로 충분»). 이 문서가 그 한 줄을 **바꾼다.**

## 0. 결론

**Irene 말이 맞다.** 지금 «실패 0» 은 두 가지를 구별하지 못한다.

- (가) 종이가 다 잘 나가서 실패가 없다
- (나) 기기가 아무 보고도 안 보내서 실패가 안 보인다 (보고 길이 끊김 · 인쇄 담당 기기가 꺼짐 · 브라우저 매장은 원래 실패를 안 보냄)

앞 설계는 «분모는 주문 수로 충분» 이라고 했지만, 그 주문 수를 **어디에도 같이 보여 주지 않았고**, «성공했다는 신호가 하나도 없다» 를 문제로 잡는 규칙도 없었다. 매장 28 보고가 «실패 12건» 만 나오고 «그동안 몇 건이 나갔는지» 가 없는 것이 그 결과다.

**그리고 성공 신호는 이미 서버에 오고 있다 — 🔒 보호 파일을 한 줄도 안 건드리고 셀 수 있다.**
자동 인쇄 기기는 주방 티켓을 찍은 **뒤에만** 서버에 «찍었다» 를 알린다(`PATCH /api/orders/:id/printed` — 폴러 두 곳 모두 «인쇄 성공 뒤에만» 호출). 실패하면 «다시 대기열로»(`print-rearm`)를 부른다. 이 둘은 **앱·브라우저(QZ·RawBT) 구분 없이 전 매장**에서 온다. 지금은 아무도 세지 않을 뿐이다.

→ **Irene 에게 물을 것 없음. 바로 구현한다.** (앞 설계 질문 2 «브라우저 매장 때문에 🔒 billPrint.js 를 고칠까» 는 이번에도 **고치지 않는다** — 위 두 신호로 브라우저 매장의 성공·실패 «건수» 가 생긴다. 못 얻는 것은 브라우저 매장의 실패 «사유» 뿐이고, 그것 때문에 생명선 파일을 열 값어치는 아직 없다.)

## 1. 근거 (실측)

- `useAutoPrintPoller.ts:296-298` · `MainLayout.tsx:1495-1496`(둘 다 🔒 · 읽기만 함): `kitchenPrinted` 가 참일 때만 `PATCH /printed`. 인쇄가 실패하면 `print-rearm` + 화면 알림. 켜기 전 밀린 주문은 `print-dismiss`.
- `print-rearm` 을 부르는 곳은 폴러 두 곳과 꺼져 있는 하이브리드뿐 → «실패해서 다시 시도» 로 읽어도 된다.
- 앱(`__NATIVE_PRINT`)은 추가로 장마다 `print-debug` 에 `ok:true/false` 를 보낸다. 지금 `printTraceTee` 는 `ok:false` 만 쓴다.
- `orders-crud.js` 의 이 라우트들은 응답 코드만으로 구분된다(남의 매장 주문 403 · 없는 주문 404) → `pollerObserver`·`printTraceTee` 와 같은 «응답이 끝난 뒤 관측만» 으로 충분하다.
- 주문 한 건의 «찍힘» 흔적은 이미 주문 품목 안 `printed_at` 에 남는다 → **성공을 주문마다 한 줄씩 새로 쌓을 필요가 없다.** 필요한 것은 «매장별 · 시간별 건수» 와 «마지막 성공 시각» 이다.
- 운영 서버는 자원이 빠듯하다 → 성공 한 건마다 DB 에 쓰지 않는다.

## 2. 무엇을 기록하나 — 시간별 건수표 (새 표 1개)

### 2-1. 새 표 `print_hourly_counts`

| 칸 | 뜻 |
|---|---|
| `restaurant_id` INT | 매장 |
| `hour_start` DATETIME | 그 시간의 시작(UTC, 정각) |
| `kind` VARCHAR(24) | 아래 5가지 (ENUM 안 씀) |
| `n` INT | 건수 |
| `last_at` DATETIME | 그 시간 안 마지막 관측 시각 |

- 기본키 `(restaurant_id, hour_start, kind)`. 다른 색인 없음.
- 크기 어림: 매장 30 × 영업 14시간 × 종류 4 ≈ 하루 1,700행. 60일 보관 ≈ 10만 행.
- 마이그 `scripts/migrate-create-print-hourly-counts.js`(멱등 · `migrate-create-print-watch-findings.js` 와 같은 모양) + `migrations.registry.json` 에 `deploy` + 모델 `models/PrintHourlyCount.js` + `models/index.js` export.
- 정리: `printWatch.runWatch` 의 기존 정리 자리에서 60일 지난 행 삭제(회당 5000행 상한).

### 2-2. 세는 종류 5가지

| kind | 언제 +1 | 쉬운 뜻 | 어느 매장 |
|---|---|---|---|
| `confirmed` | `PATCH /api/orders/:id/printed` 가 200 | 기기가 «이 주문 주방 티켓 찍었다» 고 확인 | 전 매장(자동 인쇄) |
| `retry` | `PATCH /api/orders/:id/print-rearm` 가 200 | 찍다 실패해서 다시 대기열로 | 전 매장(자동 인쇄) |
| `backlog_skip` | `PATCH /api/orders/:id/print-dismiss` 가 200 | 자동 인쇄 켜기 전 주문이라 안 찍고 넘김 | 전 매장 |
| `app_ok` | `POST /api/orders/print-debug` 200 이고 `ok === true` | 앱이 «이 장 프린터로 보냈고 오류 없음» | 앱 매장 + 전 매장의 통합 티켓 |
| `app_fail` | 같은 곳 `ok === false` | 앱이 «이 장 실패» (기존 `print_events` 한 줄은 **그대로** 같이 남김) | 〃 |

- `ok` 가 없는 줄(route-qz·route-browser 경로 관찰)은 지금처럼 세지 않는다.
- `app_fail` 을 따로 세는 이유: `print_events` 는 매장당 하루 200행 상한이라 폭주 때 건수가 잘린다. 비율은 같은 건수표끼리 본다.
- 매장 번호는 `req.user.restaurant_id`. 없으면(시스템 관리자 토큰 등) 세지 않는다.

### 2-3. 어떻게 세나 (자원 아끼기)

- 신규 `dev-backend/utils/printCounters.js`: 메모리에 `매장|시간|종류 → {n, last}` 를 모아 **30초마다 한 번**, 쌓인 것이 있을 때만 한 문장으로 쓴다
  (`INSERT … ON DUPLICATE KEY UPDATE n = n + VALUES(n), last_at = GREATEST(last_at, VALUES(last_at))`).
  더하기라서 프로세스가 여럿이어도 맞는다. 타이머는 `unref()`.
- 쓰기가 실패하면 모아 둔 것을 버리지 않고 다음 회에 다시 시도, 키가 5000개를 넘으면 가장 오래된 시간부터 버린다. 실패는 삼키고 경고 로그 한 줄.
- `middleware/printTraceTee.js`(보호 파일 아님)를 넓힌다: 지금 보는 `print-debug` 외에 위 PATCH 3개 경로를 정규식으로 알아보고, 응답이 끝난 뒤(`finish`) 200 일 때 `printCounters.bump(rid, kind)` 만 부른다. `server.js` 는 **안 바뀐다**(이미 걸려 있음).
- 요청·응답은 한 글자도 안 바뀐다. 응답 본문을 들여다보지 않는다(그래서 `print-claim` 은 세지 않는다 — «잡았다/못 잡았다» 가 본문에만 있어서).
- 알고 두는 것: 서버가 재시작되면 마지막 30초 분은 사라진다. 건수가 조금 적게 잡힐 뿐 해는 없다. 종료 처리 코드는 건드리지 않는다.

## 3. 지킴이·진단·화면이 무엇을 보여 주나

공통 재료(매장별 · 지난 24시간): `orders`(인쇄가 필요했던 주문 수 — `COALESCE(print_needed_at, createdAt)` 기준 COUNT) · `confirmed` · `retry` · `app_ok` · `app_fail` · `still_waiting`(기존 `unprinted_orders` 수) · `last_ok_at`(confirmed·app_ok 의 가장 늦은 `last_at`).
`printWatch.evaluate` 가 묶음 쿼리 2개(건수표 GROUP BY · 주문 COUNT)를 더 돌려 `judge` 입력에 `signals` 로 넣는다.

### 3-1. 기존 규칙 `print_failures` — 옆에 성공을 붙인다

- evidence 에 `signals` 를 넣는다. 문구: «실패 12 · 같은 기간 성공 확인 340(주문 142건 중 확인 139) · 마지막 성공 12/06 13:20».
- **심각도 기준(1~4건 warn · 5건 이상 critical)은 이번에 안 바꾼다.** 비율로 바꿀지는 운영 숫자 2주를 보고 Fable 이 따로 판정한다.

### 3-2. 새 규칙 `no_success_signal` — «성공 신호 없음» (Irene 질문의 핵심)

- 걸리는 조건(모두): 자동 인쇄 켜짐(기존 `kitchenAutoOn`) · 지난 24시간 인쇄가 필요했던 주문 **5건 이상** · 같은 기간 `confirmed + app_ok = 0`.
- 쉬운 한 줄: «주문은 23건 들어왔는데 «찍었다» 는 확인이 하나도 없어요 — 종이가 나오는지 알 수 없습니다».
- 심각도: 처음엔 **warn**. 운영에서 24시간 넘게 돌린 숫자를 보고 Fable 이 critical 로 올릴지·조건을 좁힐지 정한다(멀쩡한 매장이 걸리는 경로가 있는지 운영 숫자로만 알 수 있다).
- **켜지는 시점 보호**: 건수표의 가장 오래된 행이 24시간보다 최근이면(= 배포한 지 하루 안 됨) 이 규칙을 건너뛴다. 안 그러면 배포 직후 전 매장이 걸린다.
- 자동 인쇄를 끄고 손으로 찍는 매장은 대상이 아니다(성공 신호가 원래 없다) — 화면에는 «수동 인쇄 매장 — 집계 없음» 으로 표시.
- `RULE_CODES` 에 추가. 발견 표·수명(열림→풀림)은 기존 그대로.

### 3-3. 집계 자체가 고장 났는지 (판정 기계부터 의심)

- 전 매장 합계가 `orders ≥ 20` 인데 건수표 24시간 합이 0 이면, 매장 문제가 아니라 **세는 장치 고장**이다. `print-watch-report.js` 맨 위에 «⚠ 인쇄 성공 집계가 0 — 집계 장치 확인 필요» 를 찍고, 이때는 `no_success_signal` 을 매장별로 쏟아내지 않는다(한 줄로 대신).

### 3-4. 자가진단 S7 (`routes/print-diagnostics.js` `recent_failures`)

- evidence 에 같은 `signals` 를 더한다. 문구: «지난 24시간 실패 3 · 성공 확인 120».
- 판정 한 가지를 바꾼다: 실패 0 이고 성공 확인도 0 이고 주문이 1건 이상이고 자동 인쇄가 켜져 있으면 `pass` 가 아니라 **`unknown`** — «실패 보고도 성공 확인도 없어요 — 되는지 알 수 없습니다». (집계가 켜진 지 24시간 안 됐으면 종전대로.) 나머지 S1~S6·S8 은 그대로.

### 3-5. 관리자 › Print Health

- 매장 목록(fleet)에 칸 하나 «지난 24시간 인쇄»: `확인 139 / 주문 142 · 실패 12 · 마지막 12/06 13:20`. 문제가 없는 매장도 숫자가 보인다 — «제대로 되는지» 를 여기서 본다.
- 맨 위 «Needs attention» 은 기존 그대로 + 새 규칙 한 종류. `print_failures` 줄에 성공 수가 붙는다.
- `/fleet` 응답에 칸을 **더하기만** 한다(기존 칸·권한 그대로). 공용 `DataTable`, 장식 이모지 없음, 시각은 매장 타임존 유틸, 문구는 `printDiagnostics` 4개 언어 모두.

### 3-6. 매일 정기 점검 보고 (`scripts/print-watch-report.js`)

- 발견 줄마다 성공 수를 같이: «28 print_failures critical — 실패 12(PRINTER_NOT_FOUND «기본 프린터») · 성공 확인 0 · 주문 31».
- 끝에 한 절 «성공 신호 없는 매장» 과 전체 한 줄 «전 매장: 주문 N · 확인 N · 다시 시도 N · 앱 실패 N».

## 4. 그래도 알 수 없는 것 (감추지 않는다)

1. **«성공» 은 «기기가 프린터로 보냈고 오류가 안 났다» 까지다. 종이가 실제로 나왔는지는 어떤 로그로도 모른다.** 용지 없음·걸림·프린터 전원 꺼짐인데 윈도우 대기열이 받아 준 경우·RawBT(앱에 넘기면 끝)는 «성공» 으로 잡힌다. 이건 프린터가 되돌려 주는 신호가 없어서이고, 사람 눈(자가진단의 시험 인쇄 «나왔어요» 단추)으로만 닫힌다.
2. 손으로 누른 인쇄(주방 티켓 단추·영수증·마감)는 세지 않는다 — 자동 인쇄 길과 앱 보고만 센다.
3. 브라우저 매장은 실패 «건수» 는 생기지만 «사유»(어느 프린터·무슨 오류)는 없다. 주방별(스테이션별) 성공도 나누지 않는다 — 주문 단위.
4. `confirmed` 는 «확인 횟수» 다. 추가 주문(+Round)마다 한 번씩 늘고, 드물게 두 길이 같이 부르면 한 주문에 두 번 셀 수 있다. 정확한 주문별 답은 주문 품목의 `printed_at`.
5. 시간당 한 번 점검 · 재시작 때 마지막 30초 분 유실 — 앞 설계와 같다.

## 5. 구현 범위

신규(백엔드): `utils/printCounters.js` · `models/PrintHourlyCount.js` · `scripts/migrate-create-print-hourly-counts.js`
수정(백엔드): `middleware/printTraceTee.js` · `models/index.js` · `scripts/migrations.registry.json` · `services/printWatch.js`(signals · 새 규칙 · 정리) · `routes/print-diagnostics.js`(S7 · fleet 칸 추가) · `scripts/print-watch-report.js` · `scripts/health-check.js`(print 카테고리) · `tests/print-watch.test.js`
수정(프론트): `pages/Admin/PrintHealthPage.tsx` · 자가진단 S7 문구가 나오는 곳 · `public/locales/*/printDiagnostics.json` 4개
문서: `docs/PRINT_SELF_DIAGNOSE_DESIGN.md` «인쇄 지킴이» 절에 추가(새 문서 없음).

**무접촉(어기면 즉시 중단하고 Fable 에게)**: 🔒 보호 파일 8개 전부(`billPrint.js` · `useAutoPrintPoller.ts` · `MainLayout.tsx` · `KitchenDisplayPage.tsx` · `POSTerminalPage.tsx` · `orders-crud.js` 등) · `server.js` · 자동 인쇄 설정·claim·폴러 · 메일 발송 · S1~S6·S8 판정식 · `print_failures` 심각도 기준.

## 6. 검증 계획

기계로 가르는 것(팀원이 실제로 돌려 숫자로):
1. `check-print-guard.js` 변경 0건(전·후).
2. 실호출(데모 매장 38 · 원본 먼저 저장 · 끝나면 복원 · 시험 주문은 `[확인용]`): 주문 만들고 `printed` → 30초 안에 `confirmed` +1 / `print-rearm` → `retry` +1 / `print-dismiss` → `backlog_skip` +1 / `print-debug ok:true` → `app_ok` +1·`print_events` +0 / `ok:false` → `app_fail` +1·`print_events` +1(종전 동작 유지) / `ok` 없음 → 전부 +0 / 토큰 없음 401 → +0 / 다른 매장 주문 403 → +0 / 다섯 라우트 응답 본문이 넣기 전과 같음.
3. 더하기 확인: 같은 시간·같은 종류로 두 번 쓰면 행은 1개·`n` 은 합.
4. **고장주입(반증)** — 각각 1회, 넣었다 빼고 다시 통과 확인:
   - `bump` 호출을 빼면 health-check 새 케이스가 **실패**하는가.
   - 건수 쓰기가 던지게 해도 다섯 라우트 응답이 200 이고 `print_events` 실패 한 줄은 그대로 남는가.
   - `no_success_signal`: 자동 인쇄 켠 데모 매장 + 주문 5건 + 건수 0 → 열림 / `confirmed` 1 추가 → 풀림 / 주문 4건이면 안 걸림 / 자동 인쇄 끄면 안 걸림 / 건수표가 24시간 안 됐으면 안 걸림.
   - 3-3: 건수표를 비우고 주문 20건 → 보고서가 «집계 장치 확인» 한 줄을 내고 매장별 발견을 쏟아내지 않는가.
5. 규칙 단위 테스트: `print_failures` evidence 에 signals 가 실리는지 · 심각도 기준이 종전과 같은지(회귀).
6. S7: 실패 0·성공 0·주문 있음 → `unknown` / 성공 1 → `pass` / 실패 1 → 종전 `warn`.
7. `/fleet`: SA·브랜드 200(칸 추가 확인) · 매장 관리자 403 · 익명 401 — 종전과 같음.
8. 프론트: 변경을 다 확정한 뒤 빌드 1회 → `verify-all --full` 1회. Print Health 실브라우저로 «숫자 있는 매장 · 성공 0 매장 · 수동 인쇄 매장» 세 모양.
9. health-check `print` 카테고리에 «성공 집계 기록» · «성공 신호 없음 열림→풀림» 2건 상시 등록.

**Fable 검증 1회(끝난 뒤 · gate)**: 운영 DB 에 새 표가 생기고 🔒 라우트 옆 관측을 넓히므로 대상이다. 넘길 것 = diff 범위(§5 무접촉 대조) · 2~7번 숫자. 인쇄 동작은 안 바뀌므로 실프린터 확인은 필요 없다.

**운영에 나간 뒤(정기 점검 방)**: 24시간이 지나면 `print-watch-report.js` 숫자(매장별 주문·확인·다시 시도, `no_success_signal` 에 걸린 매장 목록)를 Fable 에게 넘긴다 → warn 을 critical 로 올릴지, `print_failures` 를 비율로 바꿀지 그때 판정.

## 7. Irene 에게 물을 것

**없다.** 보호 파일을 안 건드리고, 외부 발송 없고, 되돌리기 어려운 선택이 없다. 구현 → 검증 → 보고 ✅, 운영 반영은 다음 배포 때.
