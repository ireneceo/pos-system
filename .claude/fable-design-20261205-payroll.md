# 급여 관리 설계 — 레스토랑 (출퇴근·휴가와 한 몸으로)

> [Claude Code · Fable 설계] 2026-12-05 · 구현 전 설계 문서 · 코드 변경 0
> 참고한 것: 첨부 급여 파일(2026-09, 2쪽) · `docs/STAFF_ATTENDANCE_DESIGN.md`(§9 급여 자리) · `utils/workSchedule.js` · `routes/attendance*.js` · `pages/Attendance/*`
> 첨부 파일의 신분증·계좌 번호는 이 문서에 옮기지 않았다.

## Irene 원문 (그대로)
«이게 우리가 쓰는 급여파일이야. 계속을 이렇게 하거든. 급여관리가 되게 해줘. 레스토랑에서만 일단. 그리고 출퇴근이랑 휴가관리랑 연결하는 거야. 지금 어떻게 되어 있는지 모르겠는데 바로 알게 엮어줘. 동기화 되게. 관리자가 바로 바로 알게 UI/UX 관리도 제대로 해줘. 파트타이머랑 정규 근무시간 있는 거 같이 관리되게 fable이 제대로 설계해. 출퇴근 누르는 것도 같이 묶어서 확인이 다들 수월하게 해. 이거 너무 중요하거든.»

---

## 0. 한눈에

- **급여는 «Attendance» 화면의 새 탭 «Payroll» 하나에서 끝난다.** 왼쪽 메뉴는 안 바꾼다(🔒 `MainLayout` 무접촉).
- **출퇴근·휴가 숫자를 급여가 따로 베껴 두지 않는다.** 달을 마감하기 전까지는 열 때마다 출퇴근 기록·근무표·휴가에서 바로 계산한다 → 기록을 고치면 급여 화면도 그 즉시 바뀐다(«동기화» 의 뜻).
- **달을 마감(Finalize)하면 그 달 숫자가 통째로 얼어붙는다.** 뒤에 출퇴근을 고쳐도 마감한 급여는 안 변하고, «마감 뒤 바뀐 기록 n건» 으로만 알려 준다.
- **월급제와 시급제를 한 표에서** 본다. 월급제 = 정해진 월급 그대로 + 더하고 빼기. 시급제 = 찍힌 시간 × 시급.
- **첨부 파일 그대로 따라간다**: 매출 인센티브(매출 합 × %) · 더하고 빼기(파일의 «Overtime» 칸, 마이너스 포함) · 가불(Advance) · 지급액 · 넘어가는 잔액(Balance) · 급여명세서 · 1년 표.
- **자동은 확실한 것만.** 판단이 필요한 것(초과근무 수당·결근 공제)은 시스템이 «제안» 만 하고 관리자가 한 번 눌러 넣는다.

### 0-1. Irene 가 정할 것 4건 (전부 기본값이 있어 구현은 바로 진행)

| # | 정할 것 | Fable 권고(기본값) |
|---|---|---|
| Q1 | «Shop Sales» 숫자를 어디서 가져오나 | **우리 시스템의 그 달 매장 매출(매출 보고 화면과 같은 숫자)을 자동으로 채우고, 관리자가 고칠 수 있게.** Grab Food · Online Shop 은 우리 시스템 밖이라 달마다 손으로 넣는다 |
| Q2 | 직원이 자기 급여명세서를 폰에서 보나 | **본다 — 마감한 달, 자기 것만.** 매장 설정에서 끌 수 있음 |
| Q3 | EPF·SOCSO·EIS·PCB(법정 공제)를 시스템이 계산하나 | **1단계는 계산하지 않고 «사람별 매달 금액» 을 손으로 넣는다(기본 0).** 요율표·세금표는 해마다 바뀌고 틀리면 법 문제라, 자동 계산은 2단계에서 따로 검증해 넣는다 |
| Q4 | 무급휴가를 승인하면 월급에서 자동으로 빼나 | **자동으로 뺀다 — 월급 ÷ 26 × 무급휴가 일수.** 매장 설정에서 끄거나 «그 달 날수로 나누기» 로 바꿀 수 있음 |

> Q3 덧붙임: 첨부 명세서는 법정 공제가 전부 0 이다. 2025년 10월부터 외국인 직원도 EPF(직원 2%·회사 2%) 대상이 된 것으로 알고 있다 — **회계 담당에게 한 번 확인 권장**(시스템은 넣어 주는 금액을 그대로 쓴다).

### 0-2. 첨부 파일을 이렇게 읽었다 (Fable 판단 — 숫자로 확인함)

| 파일 칸 | 뜻 | 우리 시스템에서 |
|---|---|---|
| Standard 2,200 | 정해진 월급 | 직원 급여 설정 «월급» |
| Shop · Grab · Online → Total Sales | 그 달 매장 매출 3갈래의 합 | 달마다 «매출» 카드(Shop 자동 · 나머지 손 입력) |
| Incentive (%) · Incentive | 매출 합 × 직원별 % (센 단위 반올림) | 직원 급여 설정 «인센티브 %» · 자동 계산 |
| Salary | 월급 + 인센티브 | 자동 |
| Overtime (2025-10 에 −800) | 이름은 초과근무지만 **«더하고 빼는 칸»** 으로 쓰고 있다 | «더하기/빼기 항목»(이름·금액·메모, 여러 줄) |
| Total Salary | 그 달 줄 돈 | 자동(법정 공제가 있으면 뺀 뒤) |
| Advance payment (2026-04 에 500) | 월급날 전에 먼저 준 돈 | «가불» 기록 |
| Payment of salary | 월급날 실제 준 돈 | «지급» 기록 |
| Balance (−500 이 계속) | **지금까지 쌓인 차이. 마이너스 = 직원이 회사에 갚을 돈** | 자동 — `잔액 = 지난 잔액 + Total Salary − 가불 − 지급` |

잔액 공식은 파일의 모든 줄과 맞는다(2026-04: 0 + 2,231.52 − 500 − 2,231.52 = −500 · 그 뒤 달마다 전액 지급이라 −500 유지).
즉 4월에 500 을 먼저 주고 월급도 전액 줘서, 그 500 이 아직 안 돌아온 상태다.

---

## 1. 기능 정의

### 1-1. 누가
- **관리자** = 그 매장 Restaurant Admin(+System Admin). 출퇴근과 같다. 단 급여는 민감해서 매장 설정 «Payroll 을 열 수 있는 사람» 으로 관리자 중 일부만 고를 수 있다(비워 두면 관리자 전원).
- **직원** = Staff · Restaurant Admin(관리자도 급여 대상이 될 수 있다). 자기 것만 본다.
- 오너·브랜드·푸드코트 화면에는 1단계에 없다(«레스토랑에서만 일단»).
- 모듈은 기존 `staff_attendance` 를 그대로 쓴다(새 모듈·요금제 변경 없음).

### 1-2. 급여 종류 2가지 — 한 표에서 같이
| | 월급제 (Monthly) | 시급제 (Hourly) |
|---|---|---|
| 기본급 | 정해진 월급 그대로 | 그 달 찍힌 근무 시간 × 시급 |
| 출퇴근이 급여에 주는 영향 | 금액은 안 바뀜. 지각·결근·초과근무는 **사실로 보여 주고**, 필요하면 한 번 눌러 더하기/빼기 | 시간이 곧 돈. 퇴근 안 찍힌 기록은 계산에서 빠지고 빨갛게 표시 |
| 무급휴가 | 자동으로 뺌(Q4) | 일을 안 했으니 저절로 0 |
| 유급휴가 | 월급 그대로(뺄 것 없음) | «계획 시간 × 시급» 을 **제안**(한 번 눌러 넣기) |
| 인센티브 | 둘 다 가능(직원별 %, 기본 0) | |

### 1-3. 한 달의 흐름 (화면 위에 순서 줄로 보인다)
① **출퇴근 확인** — 퇴근 안 찍힘·대기 중 휴가·결근을 «확인할 것» 목록에서 바로 고친다
② **매출 넣기** — Shop(자동) · Grab · Online
③ **살펴보기** — 사람별 줄, 더하기/빼기, 제안 받기
④ **마감** — 숫자 고정, 명세서 발행
⑤ **지급 기록** — 가불·지급을 적으면 잔액이 따라간다

### 1-4. 자동 / 제안 / 손 입력 구분 (틀리면 안 되는 돈이라 선을 분명히)
| 자동 계산 | 제안(한 번 눌러야 들어감) | 손 입력 |
|---|---|---|
| 월급 · 시급×시간 · 인센티브 · 무급휴가 공제(Q4) · 잔액 | 초과근무 수당 · 결근 공제 · 시급제 유급휴가 | 더하기/빼기 항목 · 법정 공제 금액 · Grab/Online 매출 · 가불 · 지급 |

### 1-5. 1단계 밖(2단계 — §10)
법정 공제 자동 계산 · 은행 이체 파일 · 입사/퇴사 달 일할 계산 제안 · 조퇴 · 쉬는 날·공휴일 근무 배수 수당 · 지각 공제 · 급여 변경 이력(언제부터 얼마) · 오너/브랜드 화면 · 급여 알림(푸시·메일) · 매장 간 인건비 정산.

---

## 2. 계산 규칙 (calc — 이 절이 정의이고, 구현은 `utils/payrollCalc.js` 한 곳)

**돈은 전부 센(1/100) 단위 정수로 계산한다.** 반올림은 사사오입(0.5 올림) 한 가지. 소수 곱셈을 그대로 쓰지 않는다(100.50 × 1% 가 1.00 으로 깎이는 사고 방지).
**달** = 매장 시간대 기준 그 달 1일~말일. 출퇴근 기록은 `work_date` 가 그 달인 것. 소속(`restaurant_id`) 기준이라 **다른 매장에 지원 간 날도 집 매장 급여에 들어간다.**

### 2-1. 근무 시간(분)
- 닫힌 기록만 센다(`clock_out_at` 있음). 열린 기록은 0 분 + «퇴근 안 찍힘» 표시.
- 한 기록의 분 = 지금 Records 가 쓰는 계산 그대로(`minutesBetween`).
- **식사 시간 빼기(설정 `unpaid_meal_breaks`, 기본 켬):** 매장 «Shift rules» 에 식사 시간이 있을 때만. 그 날의 실제 출퇴근을 매장 시계 구간으로 바꿔 `workSchedule.plannedMinutes` 와 **같은 함수**로 뺀다(근무표의 «식사 뺀 시간» 과 같은 규칙). 식사 규칙이 없는 매장은 아무것도 안 뺀다. 사람별 날짜 목록에 «식사 −30분» 이 보인다.

### 2-2. 기본급
- 월급제: `기본급 = 월급`.
- 시급제: `기본급 = 반올림(근무 분 × 시급(센) ÷ 60)`.

### 2-3. 인센티브
- `매출 합 = Shop + 다른 채널들` (센 단위 합).
- `인센티브 = 반올림(매출 합(센) × %)` — % 는 소수 셋째 자리까지(0.3 · 1 · 0.125).
- % 가 0 이면 0. % 가 0 보다 큰 직원이 있는데 매출 칸이 비어 있으면(0 을 직접 넣은 것은 괜찮음) **마감을 막는다.**

### 2-4. 무급휴가 공제 (월급제 · 자동 · Q4)
- 무급휴가 일수 = 그 달 날짜 중 «승인된 휴가이고 · 휴가 종류가 무급이고 · 휴가가 아니었으면 일하는 날» 의 수(반차 0.5). 판정은 `workSchedule.resolveDay` 그대로 — 휴가 일수 계산과 같은 규칙이라 쉬는 요일·매장 휴일은 안 센다.
- `공제 = 반올림(월급 × 일수 ÷ 26)` (설정 `unpaid_day_divisor`: `26`(기본) 또는 `month_days`(그 달 날수)).
- 공제가 기본급보다 크면 기본급까지만.

### 2-5. 제안 금액 (눌러야 들어감 — 누르면 «더하기/빼기 항목» 한 줄이 되고 금액을 고칠 수 있다)
- **초과근무**: 그 날 `실제 근무 분 − 계획 근무 분`(둘 다 식사 뺀 것)이 30분 이상인 날만 더한 분. 계획 시간이 없는 날(쉬는 날 근무·시간 미정)은 «쉬는 날 근무 n일 · h시간» 사실로만 보이고 금액 제안은 없다.
  - 월급제: `반올림(월급 ÷ 26 ÷ 8 × 배수 × 초과 분 ÷ 60)` · 시급제: `반올림(시급 × (배수 − 1) × 초과 분 ÷ 60)`(시간 자체는 이미 기본급에 들어 있음). 배수 설정 `ot_multiplier` 기본 1.5.
- **결근**(월급제): 어제까지의 날 중 «근무표에 시간이 있는 근무 날인데 출근 기록이 없는 날» 수. `반올림(월급 × 일수 ÷ 26)`.
- **유급휴가**(시급제): 유급휴가 날의 «원래 계획 시간(식사 뺀 것)» 합 × 시급.
- 지각은 횟수·분만 보여 준다. 금액 제안은 하지 않는다.

### 2-6. 합계
```
버는 돈 합(Total Earnings) = 기본급 + 인센티브 + 더하기 항목들
빼는 돈 합(Total Deductions) = 무급휴가 공제 + 빼기 항목들 + 직원 몫 법정 공제(EPF·SOCSO·EIS·PCB)
줄 돈(Net · 파일의 Total Salary) = 버는 돈 합 − 빼는 돈 합      (0 아래로 내려가면 마감을 막는다)
잔액(Balance) = 시작 잔액 + Σ(마감한 달의 줄 돈) − Σ가불 − Σ지급     (그 달까지 누적 · 마이너스 = 직원이 갚을 돈)
```
회사 몫(EPF·SOCSO·EIS·HRDF)은 명세서에 보여 주기만 하고 줄 돈에는 안 들어간다.
**시작 잔액** = 시스템을 쓰기 전부터 있던 잔액(예: −500.00)을 직원 급여 설정에 한 번 넣는다.

### 2-7. 검산 사례 (jest `tests/payroll-calc.test.js` 에 그대로 — 전부 통과해야 함)

| # | 입력 | 기대 |
|---|---|---|
| C1 | 월급 2,200 · 매출 5,813.18 / 2,091.33 / 6,282.50 · 1% | 매출 합 14,187.01 · 인센티브 **141.87** · 줄 돈 **2,341.87** |
| C2 | 월급 2,200 · 매출 5,041.02 / 1,485.40 / 3,979.50 · 0.3% | 매출 합 10,505.92 · 인센티브 **31.52** · 줄 돈 **2,231.52** |
| C3 | C2 + 가불 500 + 지급 2,231.52 · 시작 잔액 0 | 잔액 **−500.00** |
| C4 | 월급 2,200 · 매출 8,011.75 / 1,893.31 / 1,765.80 · 0% · 빼기 800 | 매출 합 11,670.86 · 인센티브 0.00 · 줄 돈 **1,400.00** · 지급 1,400 → 잔액 0.00 |
| C5 | 0.3% 반올림 6건: 12,924.72 → 38.77 · 12,574.03 → 37.72 · 11,647.01 → 34.94 · 13,703.07 → 41.11 · 12,965.98 → 38.90 · 15,194.16 → 45.58 | 파일과 전부 같음 |
| C6 | C1 + 시작 잔액 −500 + 지급 2,341.87 | 잔액 **−500.00**(파일 2026-09) |
| C7 | 지난 잔액 −500 · 줄 돈 2,241.11 · 지급 1,741.11 | 잔액 **0.00**(가불 회수) |
| C8 | 매출 합 100.50 · 1% | 인센티브 **1.01**(1.00 이면 실패 — 소수 오차 함정) |
| C9 | 시급 9.50 · 725분 | 기본급 **114.79** |
| C10 | 시급 12.00 · 기록 270분 + 480분(식사 30분 겹침) | 720분 · 기본급 **144.00** · 식사 빼기 끄면 750분 · 150.00 |
| C11 | 월급 2,200 · 무급휴가 1.5일 · ÷26 | 공제 **126.92** · `month_days`(30일 달)면 110.00 |
| C12 | 월급 2,200 · 초과 90분 · 배수 1.5 | 제안 **23.80** |
| C13 | 시급 10.00 · 초과 120분 · 배수 1.5 | 제안 **10.00** |
| C14 | 월급 2,200 · 결근 2일 | 제안 **169.23** |
| C15 | C1 + 직원 EPF 242.00 · 회사 EPF 286.00 | 줄 돈 **2,099.87** · 회사 몫은 줄 돈에 영향 없음 |
| C16 | % 0.3 인데 매출 칸 비어 있음 | 마감 막힘 `SALES_REQUIRED` · 매출 0 을 넣으면 인센티브 0.00 으로 통과 |
| C17 | 열린 기록(퇴근 없음) 1건 + 닫힌 480분 · 시급 10 | 근무 480분 · 80.00 · 퇴근 안 찍힘 1 |
| C18 | 빼기 합이 버는 돈 합보다 큼 | 마감 막힘 `NEGATIVE_NET` |

---

## 3. 동기화와 마감 — «바로 알게» 의 구조

### 3-1. 마감 전 = 살아 있는 숫자
- 급여 표는 **저장된 사본이 아니라 그때그때 계산**이다: 출퇴근 기록 + `resolveDay`(휴가 > 이 날만 > 휴일 > 주간) + 휴가 종류(유급/무급) + 급여 설정 + 그 달 매출 + 손으로 넣은 항목.
- 그래서 Records 에서 기록을 고치거나, 휴가를 승인하거나, 근무표를 바꾸면 Payroll 탭을 다시 열 때 이미 반영돼 있다. 따로 «동기화» 버튼이 없다.
- 하루의 답은 계속 `utils/workSchedule.js` 한 곳. 급여가 자기 식으로 «근무 날» 을 다시 정하지 않는다. 날짜별 자료는 지금 있는 `attendance-shared.loadDayContext` 를 그대로 쓴다.

### 3-2. «확인할 것» — 관리자가 바로 아는 자리
Payroll 탭 맨 위 카드. 빨강 = 마감을 막음, 노랑 = 알고 넘어갈 수 있음. 줄마다 바로 가는 단추가 있다.

| 종류 | 예 | 단추 |
|---|---|---|
| 빨강 | 퇴근 안 찍힘 2건 (Aina 11/14 · Bala 11/20) | «고치기» → 지금 있는 기록 고치기 창 |
| 빨강 | 대기 중인 휴가 신청 1건이 이 달에 걸림 | «Leave 열기» |
| 빨강 | 인센티브 받는 직원이 있는데 매출이 비어 있음 | «매출 넣기» |
| 빨강 | 줄 돈이 0 아래인 직원 | 그 직원 줄 열기 |
| 노랑 | 급여 설정이 없는 직원 2명(급여 표에서 빠짐) | «Pay setup» |
| 노랑 | 결근으로 보이는 날 3일 | 그 직원 날짜 목록 |
| 노랑 | 직원이 «시간이 안 맞아요» 라고 남김 | 그 직원 줄(메모 보임) |
| 노랑 | 받지 않은 제안(초과근무 등) n건 | 그 직원 줄 |

- Attendance 탭 줄의 «Payroll» 글자 옆에 빨강 건수가 붙는다(Leave 탭의 대기 건수와 같은 방식).
- Today 탭에도 한 줄: «이번 달 급여 전에 확인할 것 n건 → Payroll».

### 3-3. 마감(Finalize)
- 조건: 그 달이 끝났고(매장 시간대로 말일이 지남) · 빨강 0건. 노랑은 «알고 마감합니다» 체크 후 통과.
- 마감하면 사람마다 **계산 결과 전체(근무 사실·금액·그때의 급여 설정·매출)를 통째로 저장**한다. 그 뒤 화면·명세서·1년 표는 저장된 값만 읽는다. 급여 설정을 나중에 바꿔도 마감한 달은 그대로다.
- 발행일(Issue date)은 마감할 때 고른다(기본 = 오늘).
- **마감 뒤에 출퇴근·휴가가 바뀌면**: 급여는 안 바뀐다. Payroll 탭에 «마감 뒤 바뀐 기록이 있습니다 — Aina · Bala» 띠가 뜨고(마감 때의 근무 사실 지문과 지금을 비교), 관리자가 고른다: 그대로 두기 / **다시 열기(Reopen · 사유 필수)**.
- 다시 열면 그 달이 살아 있는 숫자로 돌아간다. 가불·지급 기록은 그대로 남는다. 누가·언제·왜 다시 열었는지 남긴다.
- 마감한 달의 기록을 고칠 때, 기록 고치기 창이 «이 달 급여는 이미 마감됐습니다. 급여는 바뀌지 않습니다» 를 한 줄 보여 준다(고치기는 막지 않는다).
- **지난 달을 마감하지 않은 채 급여 설정(월급·%)을 바꾸면** 그 지난 달 미리보기도 같이 바뀐다 → 급여 설정 저장 창이 «마감 안 한 지난 달이 있습니다(2026-10). 먼저 마감하세요» 를 알려 준다(막지는 않음).

### 3-4. 가불·지급
- 가불·지급은 «돈이 실제로 나간 기록» 이라 마감과 따로 움직인다 — 마감 전에도(가불), 마감 뒤에도(지급) 넣는다. 날짜·금액·방법(현금/이체)·메모.
- 지우지 않고 «취소(사유)» 로 남긴다.
- 지급 창은 미리 채워 준다: «줄 돈 2,341.87 · 지난 잔액 −500.00(직원이 갚을 돈)» → 단추 2개 **«전액 지급 2,341.87»**(잔액 −500 유지 — 지금 파일 방식) / **«잔액 빼고 지급 1,841.87»**(잔액 0).

---

## 4. 화면

디자인 기준은 RA. 공용 부품만 쓴다 — `DataTable` · `Button` · `IconButton` · `Modal` · `ConfirmModal` · `StatCard` · `Tabs` · `DateField` · `SelectComponents` · 폰은 `MobileListCard`(폰 요약 카드 규칙). 장식 이모지 없음 · danger `#EF4444` · primary `#635BFF`. 날짜·시각은 매장 시간대. 금액은 매장 통화(저장 MYR · 표시 RM). 새 번역 묶음 `payroll.json` 4언어(en → ko → zh → ms).

### 4-1. 관리자 — Attendance › **Payroll** 탭
탭 순서: Today · Schedule · Records · Leave · **Payroll** · Calendar · Settings. 주소 `?tab=payroll&month=2026-11`.

위에서 아래로:
1. **달 고르기 줄**: `‹ Nov 2026 ›` · 상태 칩(«Open — live» 초록 / «Finalized 5 Dec» 회색) · 오른쪽 단추 `Pay setup` · `Export CSV` · 주 단추 **`Finalize month`**(마감 뒤엔 `Payslips` · `Reopen`).
2. **순서 줄**(1-3 의 ①~⑤): 끝난 단계는 ✓, 지금 할 단계가 강조. 글자만(기하 글리프).
3. **숫자 카드 4개**(`StatCard`): 줄 돈 합 · 직원 수(월급 n · 시급 n) · 확인할 것(빨강 n · 노랑 n) · 지급(준 돈 / 남은 돈).
4. **확인할 것** 카드(3-2). 0건이면 «확인할 것 없음 — 마감할 수 있습니다» 한 줄.
5. **매출 카드**: Shop Sales(자동 숫자 + «시스템 값» 꼬리표 · 연필로 고치면 «직접 입력» 꼬리표 + «시스템 값으로 되돌리기») · Grab Food · Online Shop 입력 칸 · Total Sales. 인센티브 받는 직원이 없으면 접힌 채.
6. **급여 표**(`DataTable`) — 한 줄 = 한 사람:

| 칸 | 내용 |
|---|---|
| Staff | 이름 · 직책 · 칩 `Monthly`/`Hourly` · 직원 확인 표시(✓ 확인함 / «안 맞아요») |
| Work | 근무 일수 · 시간(«22 d · 176 h 30 m») — 시급제는 굵게 |
| Attendance | 지각 n회 · 결근 n · 퇴근 안 찍힘 n(빨강) — 없으면 «—» |
| Leave | 유급 n · 무급 n |
| Base | 기본급 |
| Incentive | 금액(작게 «1% of 14,187.01») |
| Adjust | 더하기 − 빼기 합(마이너스는 `−800.00` · 빨강 아님, 숫자 그대로) |
| Statutory | 직원 몫 법정 공제 합 |
| **Net** | 줄 돈(굵게) |
| Paid / Balance | 준 돈 · 잔액(마이너스면 «owes 500.00») |
| 행 단추 | `IconButton` — 열기 · 지급 기록 · 명세서 |

   - 아래 합계 줄. 급여 설정이 없는 직원은 표 아래 «Not on payroll (2): … — Set up pay».
   - 1024px 이하: 표 대신 사람 카드(이름·칩 / Net 크게 / 근무·문제 한 줄 / 단추 2개 `Open` `Pay`).
7. **사람 줄 열기**(`Modal` · 폰은 전체 화면) — 위에서 아래로 한 장:
   - 머리: 이름 · 종류 · Net 크게 · 상태.
   - **Attendance this month**: 숫자 한 줄 + `Show days` → 날짜 목록(날짜 · 계획 · 출근–퇴근 · 근무 시간 · 식사 빼기 · 지각 · 휴가 · 근무지). 문제 있는 날이 위로 모이고 줄마다 «고치기»(지금 있는 `CorrectRecordModal`). 고치면 창 안 숫자가 바로 다시 계산된다.
   - **Earnings**: Salary (Basic) · Sales incentive · 더하기 항목들 `+ Add`.
   - **Deductions**: Unpaid leave(자동 · «1.5 days ÷ 26») · 빼기 항목들 `+ Add` · EPF / SOCSO / EIS / PCB 금액 칸(급여 설정의 값이 미리 채워짐).
   - **Suggestions**: «Overtime 1 h 30 m → 23.80 `Add`» · «Absent 2 days → −169.23 `Add`» — 넣으면 위 항목으로 올라가고 금액을 고칠 수 있다. `Dismiss` 가능.
   - **Employer contributions**: EPF · SOCSO · EIS · HRDF 금액 칸.
   - **Payments**: 가불·지급 목록 `+ Advance` `+ Payment` · 잔액.
   - **Year**: 파일 2쪽과 같은 1년 표(아래 4-3).
   - 마감한 달이면 돈 계산 칸은 전부 읽기 전용(«Finalized — Reopen to change»), Payments 만 살아 있다.
8. **Pay setup**(같은 탭 안 두 번째 보기 `[Month] [Pay setup]`): 직원 표 — 종류 · 월급/시급 · 인센티브 % · 매달 법정 공제 금액 · 시작 잔액 · 명세서에 찍을 정보(신분증/여권 번호 · EPF 번호 · 세금 번호 — 목록에선 뒤 4자리만 보임) · 은행(지금 있는 `users.bank_*` 를 보여 주고 여기서 고침). 한 사람 = 한 수정 창. 처음엔 «급여를 설정한 직원이 없습니다 — 직원을 눌러 월급 또는 시급을 넣으세요».
9. **매장 급여 설정**(Attendance › Settings 탭에 «Payroll» 절 하나): 다른 매출 채널 이름(기본 Grab Food · Online Shop, 최대 4개) · 식사 시간 빼기 · 무급휴가 자동 공제와 나누는 수 · 초과근무 배수 · 직원이 명세서 보기 · Payroll 을 열 수 있는 관리자.

### 4-2. 급여명세서 (첨부 파일 1쪽 모양)
- 인쇄 전용 화면 `/restaurant/:id/attendance/payslip-print?month=&user=`(여러 명이면 사람마다 새 쪽) — 근무표 인쇄(`RosterPrintPage`)와 같은 방식: 앱 틀 없는 화면 + 브라우저 인쇄(«PDF 로 저장» 포함). 🔒 주방·빌 인쇄 코드와 무관, 가져다 쓰지 않는다.
- 구성(파일 순서 그대로): 위 한 줄 요약(Standard … Balance) → 회사(매장의 법인 이름·주소 = 청구서가 쓰는 법인 정보와 같은 곳, 없으면 매장 이름) · 직원(이름·직책·신분증/EPF/세금 번호·은행) · 기간·발행일 → Earnings → Deductions → **Net Income** → Employer Contributions → (0 이 아닐 때) Payments: 가불·지급·잔액.
- 파일과 다르게 한 것 1가지: 파일은 «Salary (Basic) 2,341.87» 한 줄에 인센티브를 합쳐 놓았다. 우리는 **«Salary (Basic) 2,200.00» + «Sales incentive (1% of 14,187.01) 141.87»** 두 줄로 나눠 보여 준다(합은 같다 · 직원이 왜 그 금액인지 안다). 시급제는 Rate 칸에 «176.5 h × 12.00».
- 시급제는 한 줄 요약의 Standard 칸에 «시급 × 시간» 결과가 들어간다.
- 선택 `Include year table` → 2쪽에 1년 표.

### 4-3. 1년 표 (첨부 파일 2쪽)
한 사람 · 최근 12달 · 칸은 파일 그대로: `Standard | Shop Sales | Grab Food | Online Shop | Total Sales | Incentive (%) | Incentive | Salary | Overtime | Total Salary | Advance payment | Payment of salary | Balance`.
- «Overtime» 칸 머리글은 **«Adjustments»** 로 쓴다(더하기 − 빼기 − 무급휴가 공제 − 법정 공제 · 그래서 `Salary + Adjustments = Total Salary` 가 항상 맞는다).
- 마감한 달만 나온다(열려 있는 달은 «open» 회색 줄).
- **지난 달도 넣을 수 있다**: 지나간 달을 열어 매출·항목·가불·지급을 넣고 마감하면 파일의 지난 줄(2025-10~)을 그대로 옮길 수 있다(월급제는 출퇴근 기록이 없어도 계산된다). 그때는 시작 잔액을 0 으로 둔다.

### 4-4. 직원 — My Attendance 에 묶기 («확인이 다들 수월하게»)
지금 화면(큰 출근/퇴근 단추 → 오늘 → 이번 달 → 휴가) 구조는 그대로 두고 두 가지를 더한다.

1. **«이번 달 내 근무»(This month) 카드를 급여 눈으로 다시 정리**: 근무 n일 · h시간 · 지각 n회 · 휴가 유급 n/무급 n · **퇴근 안 찍힌 날은 빨간 줄로 맨 위**(«14 Nov — no clock-out · 관리자에게 알리기»).
   - 지난 달이 아직 마감 전이면 카드 위에 **«10월 근무 시간을 확인해 주세요»**: 날짜별 목록 + 단추 2개 `맞아요(Looks right)` / `안 맞아요(Something's wrong)`(메모 한 줄). 관리자 급여 표의 그 직원 줄에 ✓ 또는 메모가 뜬다 → 마감 전에 서로 확인이 끝난다.
2. **«My pay» 카드**(설정이 켜져 있을 때): 마감한 달 목록(달 · 줄 돈 · `View payslip`). 명세서는 4-2 와 같은 모양, 자기 것만(`/restaurant/:id/my-attendance/payslip?month=`). 열려 있는 달의 금액은 안 보여 준다(바뀌는 숫자라 오해가 생김) — 시간만 보인다.
3. **출근/퇴근을 누른 바로 뒤**: 결과에 한 줄 더 — 퇴근이면 «오늘 8 h 05 m · 이번 달 132 h 20 m», 출근인데 **지난 기록에 퇴근이 안 찍힌 게 있으면** «11/14 퇴근이 안 찍혔어요 — 관리자에게 알리세요».
4. **공용 태블릿 Time Clock**: PIN 뒤 결과 화면에도 같은 한 줄(시간만). **금액은 공용 태블릿에 절대 안 나온다.**

---

## 5. 데이터 구조 (새 표 4개 · 기존 표 변경 0 · ENUM 0)

종류 칸은 전부 `VARCHAR` + 코드에서 검사(ENUM 을 안 써서 expand-only 문제를 만들지 않는다). 금액 `DECIMAL(12,2)`.

> §9(옛 메모)는 «시급 칸은 `staff_work_profiles` 에» 라고 했다. **바꾼다 — 급여 칸은 따로 표에 둔다.** 그 표는 근무표·근무지원 화면이 통째로 읽고 다른 매장 관리자에게도 일부가 보인다. 돈 칸이 거기 타고 나가면 안 된다.

### 5-1. `staff_pay_settings` — 직원 급여 설정 (한 사람 한 줄)
`user_id` PK · `restaurant_id` · `pay_type`('monthly'|'hourly') · `monthly_amount` · `hourly_rate` · `incentive_pct` DECIMAL(6,3) 기본 0 · `statutory_defaults` JSON(`{epf_ee, socso_ee, eis_ee, pcb, epf_er, socso_er, eis_er, hrdf}` 매달 금액) · `opening_balance` 기본 0 · `id_number` VARCHAR(40) · `epf_number` VARCHAR(40) · `tax_number` VARCHAR(40) · `is_active` 기본 true(끄면 다음 달부터 급여 표에서 빠짐) · `updated_by` · created/updated.
은행 정보는 지금 있는 `users.bank_name / bank_account_number / bank_account_holder` · 직책은 `users.position` 을 쓴다(새 칸 없음).

### 5-2. `payroll_months` — 매장의 한 달
`id` · `restaurant_id` · `month` CHAR(7) · `status`('open'|'finalized') · `sales` JSON(`[{key:'shop', label, amount, source:'system'|'manual'}, {key:'ch1', label:'Grab Food', amount}, …]` — amount null = 안 넣음) · `issue_date` DATE · `finalized_by/at` · `reopened_by/at` · `reopen_reason` · `facts_fingerprint` CHAR(64)(마감 때 근무 사실 지문) · `warnings_ack` JSON · created/updated. UNIQUE(`restaurant_id`,`month`).
행은 그 달에 처음 무언가를 저장할 때 만든다(보기만 해서는 안 만든다).

### 5-3. `payroll_lines` — 그 달의 한 사람
`id` · `payroll_month_id` · `restaurant_id` · `user_id` · `staff_confirm`(null|'ok'|'issue') · `staff_confirm_note` VARCHAR(300) · `staff_confirm_at` · `dismissed_suggestions` JSON · **마감 때 채우는 칸**: `snapshot` JSON(근무 사실 · 날짜 목록 요약 · 그때의 급여 설정 · 매출 · 항목 · 계산 결과 전부) · `base_amount` · `incentive_amount` · `earnings_total` · `deductions_total` · `net_amount` · `finalized_at`. UNIQUE(`payroll_month_id`,`user_id`) · 인덱스(`user_id`).
다시 열면 마감 칸을 비운다(지우기 전 값은 `payroll_months` 의 다시 열기 기록 + 서버 로그).

### 5-4. `payroll_items` — 손으로 넣은 줄 + 돈 나간 기록
`id` · `payroll_line_id` · `restaurant_id` · `user_id` · `kind`('earning'|'deduction'|'statutory_ee'|'statutory_er'|'advance'|'payment') · `code` VARCHAR(20)(overtime·bonus·allowance·absence·paid_leave·other / epf·socso·eis·pcb·hrdf) · `label` VARCHAR(80) · `amount` DECIMAL(12,2) (0 초과 — 방향은 kind 가 정함) · `item_date` DATE NULL · `method`(null|'cash'|'bank') · `note` VARCHAR(300) · `source`('manual'|'suggestion') · `voided_at/by` · `void_reason` · `created_by` · created/updated. 인덱스(`payroll_line_id`) · (`user_id`,`kind`).
- `earning·deduction·statutory_*` 는 마감하면 잠긴다. `advance·payment` 는 마감과 무관.
- 무급휴가 공제·인센티브·기본급은 여기 저장하지 않는다(계산값 · 마감 때 snapshot 에만).

### 5-5. 매장 설정 — `restaurants.operation_settings.attendance.payroll` (새 표 없음)
```json
{ "sales_channels": ["Grab Food", "Online Shop"], "unpaid_meal_breaks": true,
  "unpaid_leave_auto": true, "unpaid_day_divisor": "26", "ot_multiplier": 1.5,
  "staff_can_view_payslip": true, "admin_user_ids": [] }
```
`attendance` 칸 **안**에 둔다 — 설정 화면 저장이 이 칸을 지우지 않게 하는 자물쇠(`settingsGuard`)가 이미 `attendance` 를 통째로 지킨다. 저장은 출퇴근 설정과 같은 방식(행 잠금 → 읽기 → 이 칸만 바꿔 통째 저장). **주의(실측함):** 지금 있는 `PUT /attendance/settings` 는 `readSettings()` 가 돌려주는 칸만 다시 써 넣는다 — `readSettings`(`utils/attendanceNetwork.js`)가 `payroll` 을 모르면 출퇴근 설정을 저장하는 순간 급여 설정이 지워진다. 그래서 **`readSettings` 가 `payroll` 칸을 (기본값을 채워) 같이 돌려주게 하는 것이 필수**이고, 검증 V-12 가 이것을 증명한다(고장주입: 그 줄을 빼면 V-12 가 실패해야 한다).

마이그: `scripts/migrate-create-payroll.js` 1개(표 4개 `CREATE TABLE IF NOT EXISTS` · 멱등) → `migrations.registry.json` `deploy`.

---

## 6. API

새 파일 2개, `server.js` 에 출퇴근 라우터 바로 아래 정확한 경로로 마운트(다른 `/api/restaurants` 라우터보다 먼저):
`/api/restaurants/:restaurantId/payroll` → `routes/payroll.js`(관리자) · `routes/payroll-me.js`(직원). 가드는 파일 안에서 — `attendance-shared` 의 `common`(로그인 + 매장 접근 + 모듈) 재사용.
- 관리자 가드 `payrollAdmin` = `common` + 역할(RA·System Admin) + `admin_user_ids` 가 비어 있지 않으면 그 안에 있는 사람만(System Admin 은 통과).
- 직원 가드 = `common` + `requireOwnStaff`. 직원 쪽 응답은 **언제나 `req.user.id` 것만**(주소에 user id 를 받지 않는다).
- 응답 형식 `{ success, data }` / `{ success:false, code, message }`.

| 메서드 · 경로 | 하는 일 |
|---|---|
| GET `/settings` · PUT `/settings` | 매장 급여 설정(5-5) |
| GET `/staff` · PUT `/staff/:userId` | 급여 설정 목록·저장(은행 칸 포함). 응답에 «마감 안 한 지난 달» 목록 |
| GET `/months?year=` | 달 목록(상태·줄 돈 합·지급 합) |
| GET `/months/:month` | 급여 표 — open 이면 살아 있는 계산, finalized 면 저장값 + `changed_after_finalize` · `issues`(빨강/노랑) · `suggested_shop_sales` |
| GET `/months/:month/lines/:userId` | 한 사람 자세히(날짜 목록·항목·제안·지급) |
| PUT `/months/:month/sales` | 매출 저장 |
| POST `/months/:month/lines/:userId/items` · PATCH `/items/:id` · POST `/items/:id/void` | 항목·가불·지급(마감한 달의 계산 항목은 409 `MONTH_FINALIZED`) |
| POST `/months/:month/lines/:userId/suggestions/dismiss` | 제안 넘기기 |
| POST `/months/:month/finalize` | 마감 — 서버가 다시 계산해 빨강이 있으면 409(코드 목록) · 노랑은 `ack:true` 필요 · 한 트랜잭션 + 달 행 잠금 |
| POST `/months/:month/reopen` | 다시 열기(사유 필수) |
| GET `/months/:month/payslips?user=` | 명세서 자료(여러 명) |
| GET `/staff/:userId/year?to=` | 1년 표 |
| GET `/months/:month/export.csv` | 표 내려받기 |
| GET `/issues/count` | 탭 배지용 숫자(가벼운 조회) |
| (직원) GET `/me` | 이번 달 근무 사실 · 확인 요청 대상 달 · 마감한 달 목록(설정 켜짐일 때 금액) |
| (직원) GET `/me/days?month=` | 내 날짜 목록(금액 없음) |
| (직원) POST `/me/confirm` | `{month, result:'ok'|'issue', note}` — 열려 있는 달만 |
| (직원) GET `/me/payslips/:month` | 내 명세서 — 마감한 달 + 설정 켜짐일 때만, 아니면 404 |

기존 라우트 손대는 곳(작게): `routes/attendance.js` 의 기록 고치기·수동 추가 응답에 `payroll_finalized: true/false` 한 칸(그 `work_date` 의 달이 마감됐는지) · 퇴근 응답과 `/me/status` 에 `month_minutes` · `open_issue`(지난 열린 기록 날짜) 칸. 판정·저장 로직은 안 바꾼다.

---

## 7. 손댈 파일

| 구분 | 파일 | 내용 |
|---|---|---|
| 새 모델 4 | `models/StaffPaySetting.js` · `PayrollMonth.js` · `PayrollLine.js` · `PayrollItem.js` | + `models/index.js` 연결·내보내기 |
| 새 유틸 2 | `utils/payrollCalc.js`(순수 함수 — §2 전부, DB 없음) · `utils/payrollFacts.js`(DB → 근무 사실: `loadDayContext` · `resolveDay` · `plannedMinutes` 호출만) | 계산은 calc 한 곳, 화면은 계산하지 않는다 |
| 새 라우트 2 | `routes/payroll.js` · `routes/payroll-me.js` | 500줄 넘으면 `payroll-months.js` 로 더 나눔 |
| 수정(작게) | `server.js`(마운트 2줄) · `routes/attendance.js`(응답 칸 추가만) · `utils/attendanceNetwork.js` `readSettings`(payroll 기본값) | |
| 매출 | `utils/payrollFacts.js` 안 `shopSales(restaurantId, month)` — `revenueOrders.revenueOrderWhere()` + **매출 보고 화면이 쓰는 날짜 칸·제외 조건을 먼저 실측해 같은 조건**으로 `total_amount` 합 | 새 «매출 정의» 를 만들지 않는다 |
| 마이그 | `scripts/migrate-create-payroll.js` + `migrations.registry.json` | |
| 시험 | `tests/payroll-calc.test.js`(C1~C18) · `scripts/health-check.js` 케이스 · `scripts/seed-payroll-demo.js`(개발만·멱등 — 데모 38: Aina 월급 2,200 · 1% / Bala 시급 12.00 / Sara 월급 · 무급휴가 1일, 지난 달 마감 1개 + 이번 달 열림) | |
| 프론트 새 것 | `pages/Attendance/tabs/PayrollTab.tsx` · `pages/Attendance/payroll/`(`payrollApi.ts` · `PayrollSheet.tsx` · `PayrollIssues.tsx` · `SalesCard.tsx` · `PayrollLineModal.tsx` · `PayItemModal.tsx` · `PaymentModal.tsx` · `PaySetupView.tsx` · `PaySetupModal.tsx` · `PayslipView.tsx` · `PayslipPrintPage.tsx` · `YearTable.tsx` · `MyPayCard.tsx` · `MonthConfirmCard.tsx`) | 파일마다 800줄 아래 |
| 프론트 수정 | `AttendancePage.tsx`(탭 1개 + 배지) · `tabs/SettingsTab.tsx`(Payroll 절) · `tabs/TodayTab.tsx`(한 줄) · `CorrectRecordModal.tsx`(마감 안내 한 줄) · `MyAttendancePage.tsx`(카드 2개 + 결과 한 줄) · `TimeClockPage.tsx`(결과 한 줄) · `App.tsx`(인쇄 경로 2개 + lazy) · `locales/*/payroll.json` 4언어 + 번역 묶음 등록 | |
| **손대지 않음** | 🔒 인쇄 보호 8파일(`MainLayout.tsx` 포함 — 메뉴 줄도 안 건드림) · KDS · `utils/workSchedule.js`(읽기만) · 휴가·근무표 저장 로직 · 접근 판정 4곳 · `settingsGuard` · 주문·결제 | |

구현 순서(빌드 1회 규칙): 모델·마이그 → `payrollCalc` + jest(C1~C18 먼저 통과) → `payrollFacts` → 라우트 → health-check → API 실호출 → 프론트 전부 → `build:dev` 1회 → `verify-all --full` 1회 → Fable 완료 검증(돈 = gate) → Fable 화면 점검 1회(ux).
**설계와 다른 판단이 필요해지면 그 자리에서 멈추고 Fable 에게 묻는다.**

---

## 8. 검증 시나리오 (구현 뒤 팀원이 실행, 판정은 Fable)

데모 매장 38 만. 시험 이름은 영어(«(test …)»), 금액 메모에 `[확인용]` 은 넣지 않는다(화면에 보임).

| # | 무엇을 | 기대 |
|---|---|---|
| V-1 | jest C1~C18 | 전부 통과 · **고장주입**: 반올림을 내림으로 바꾸면 C5·C8 이 실패하는지 1회 확인 후 원복 |
| V-2 | 급여 설정 저장 → 다시 읽기(월급·시급 각 1명) | 값 일치 · 은행 칸은 `users` 에 저장 |
| V-3 | 열린 달: 출퇴근 기록 1건 고치기 → 표 다시 읽기 | 시급제 직원의 시간·기본급이 바뀜(동기화) |
| V-4 | 무급휴가 1일 승인 → 표 | 월급제 공제 84.62 생김 · 휴가 취소 → 사라짐 |
| V-5 | 퇴근 안 찍힌 기록 있는 채 마감 | 409 `OPEN_RECORDS` · 고친 뒤 통과 |
| V-6 | 매출 3칸 넣기(C1 숫자) → 마감 | Aina 141.87 / 2,341.87 · 명세서 자료가 같은 숫자 |
| V-7 | 마감 뒤: 급여 설정 % 변경 · 출퇴근 기록 고치기 | 마감한 달 숫자 **불변** · `changed_after_finalize` 참 · 기록 고치기 응답 `payroll_finalized:true` |
| V-8 | 마감한 달에 항목 추가 | 409 `MONTH_FINALIZED` · 가불/지급 추가는 201 |
| V-9 | 가불 500 + 지급 전액 → 다음 달 표 | 잔액 −500.00 이 넘어옴 · «잔액 빼고 지급» 금액 = 줄 돈 − 500 |
| V-10 | 다시 열기(사유 없음 400 · 있음 200) → 다시 마감 | 가불·지급 그대로 · 다시 열기 기록 남음 |
| V-11 | 같은 달 마감 요청 동시에 5번 | 1번만 성공(줄 중복 0) |
| V-12 | 출퇴근 설정 저장 · 매장 설정 화면 저장 뒤 `attendance.payroll` | 그대로 남아 있음(바이트 비교) |
| V-13 | 보안: 익명 401 · 다른 매장 관리자 403 · 직원이 관리자 경로 403 · 직원이 `/me/payslips` 로 남의 것 볼 길 없음(주소에 user 없음) · `admin_user_ids` 에 없는 관리자 403 · 열린 달 `/me/payslips` 404 · 설정 끄면 404 | health-check `security` 에 추가 |
| V-14 | Shop Sales 자동 숫자 | 같은 달 매출 보고 화면 숫자와 일치(데모 38) · 취소·삭제 주문 제외 |
| V-15 | 근무지원 날이 있는 직원 | 집 매장 급여에 그 시간 포함 · 상대 매장 급여 표에는 안 나옴 |
| V-16 | 직원 확인 `ok` / `issue`+메모 | 관리자 표 줄에 표시 · 마감한 달엔 409 |
| V-17 | 화면(실브라우저): Payroll 탭 · 사람 줄 창 · Pay setup · 명세서 인쇄 · My Attendance 카드 · Time Clock 결과 — 1280 · 768 · 390 폭 | 크래시 0 · console.error 0 · 가로 넘침 0 · **Time Clock 에 금액 글자 0** |
| V-18 | 급여 설정 0명 매장 · 출퇴근 기록 0건 달 · 직원 1명 | 빈 상태 안내가 뜨고 오류 없음 |
| V-19 | 가드: `check-print-guard`(변경 0) · `check-design-guard` · 타임존 · i18n 4언어 · `check-sensitive-diff` | 통과 |
| V-20 | 판정 기계 의심: 시드 없이 표를 열어 «직원 0명 = 통과» 로 끝나지 않는지 | 시험이 실제 직원 3명·줄 3개를 세는지 확인 |

요구사항 대조:

| Irene 원문 | 설계 |
|---|---|
| 우리가 쓰는 급여파일 그대로 | §0-2 · §2 · 4-2(명세서) · 4-3(1년 표) · C1~C7 |
| 급여관리 · 레스토랑에서만 | §1-1 · Attendance › Payroll 탭 |
| 출퇴근·휴가와 연결, 동기화 | §3-1(사본 없이 바로 계산) · 2-1·2-4 |
| 관리자가 바로바로 알게 | §3-2 «확인할 것» · 탭 배지 · Today 한 줄 · 4-1 숫자 카드 |
| 파트타이머·정규 같이 | §1-2 · 한 표에 칩으로 |
| 출퇴근 누르는 것도 묶어서 확인 수월하게 | §4-4(누른 뒤 한 줄 · 이번 달 내 근무 · 맞아요/안 맞아요 · 내 명세서) |

---

## 9. 배포 안전성
- 새 표 4개만 만든다. 기존 표·ENUM 변경 0 → 되돌리기 = 코드만 되돌리면 된다(표는 남아도 무해).
- 설정은 `attendance` 칸 안의 새 키라 기존 설정 저장 자물쇠가 그대로 지킨다(V-12 로 증명).
- 🔒 보호 파일 무접촉 → `check-print-guard` 지문 변경 0 이어야 한다(뜨면 사고).
- 돈 계산이라 **완료 뒤 Fable 검증 1회**(범위 대조 · 가드 · 실호출 · 배포 안전) + **화면 점검 1회**. Fable 통과 전 운영 배포 없음.
- 운영 데이터 이행 없음 — 매장이 Pay setup 을 넣기 전에는 아무 직원도 급여 표에 안 나온다(켜도 기존 화면 영향 0).
- SW 버전은 프론트 변경이 다 끝난 뒤 1회.
- 개인정보: 신분증·EPF·세금 번호·계좌는 급여 관리자 응답과 본인 명세서에만 나간다. 목록 응답은 뒤 4자리만. 서버 로그에 금액·번호를 찍지 않는다.

## 10. 2단계 (이번에 안 함)
1. 법정 공제 자동 계산 — `payroll_rules/MY.js`(EPF·SOCSO·EIS 구간표 · PCB) + 해마다 표 갱신 절차. 별도 설계·검산.
2. 은행 일괄 이체 파일 · 지급 완료 알림(푸시·메일) · 직원 «안 맞아요» 알림.
3. 입사·퇴사 달 일할 계산 제안 · 조퇴 · 쉬는 날/공휴일 근무 배수 · 시간 반올림 규칙(15분 단위 등).
4. 급여 변경 이력(«1월부터 0.3%») — 지금은 마감 때 그 달 값이 저장되는 것으로 대신한다.
5. 채널 매출 자동 연동(Grab 등) · 직원별 매출 기준 인센티브 · 구간별 %.
6. 오너·브랜드 화면에서 여러 매장 인건비 보기 · 매장 간 근무지원 인건비 정산 · 수익성 분석에 인건비 연결.
7. 연말 서류(EA Form 등).
