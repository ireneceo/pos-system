# 근무표 «보드» — 참고 근무표(IOI Mall roster) 모양으로 보고·관리·인쇄 — Fable 설계 (2026-11-29)

> 작성: Fable(리더) · 요청: Irene 2026-11-29 · 구현: Opus · 상태: **설계 확정 · 구현 전**
> 앞 설계(이 위에 얹는다): `.claude/fable-design-20261128-attendance-roster.md`(근무표) · `.claude/fable-design-20261129-attendance-support.md`(근무지원) · 요지 `docs/STAFF_ATTENDANCE_DESIGN.md` §12·§13. 구현 뒤 그 문서에 **§14** 로 요지를 옮긴다(새 docs 파일 만들지 않음).
> 참고 자료: `docs/reference-roster/ioi-mall-staff-roster.html`(원본) · `.pdf`(IOI Mall 만 인쇄한 2쪽).
> Fable 호출: 이 설계 1회 + **1단계 완성 화면 점검 1회**(§7-4) / 2단계는 따로 gate 1회(보안 경계 + 마이그).

## Irene 질문 0

막는 질문 없음. 아래 «Fable 이 정한 것» 은 전부 나중에 설정·코드 한 곳만 바꾸면 되는 것이라 묻지 않는다. 보고 때 «이렇게 정했습니다, 바꾸려면 말씀» 으로만 붙인다.

| # | 정한 것(Fable 권고 기본값) | 다르게 하려면 |
|---|---|---|
| R1 | **모양은 참고 자료, 옷은 우리 것.** 구조(주 표 칩 · 날마다 시간 막대 · 식사 칸 · 주간 시간 · 규칙 메모 · A4 2쪽)는 참고 자료 그대로, 색·글꼴·버튼은 RA 기준(#635BFF · 공용 컴포넌트). 참고 자료의 진녹색 머리띠·전용 글꼴은 가져오지 않는다 | 인쇄물만 머리띠를 넣는 것은 CSS 한 곳 |
| R2 | **화면 주 표 = 직원이 줄 · 요일이 칸**(첨부 HTML 원본과 같음 · 직원이 10명이어도 됨). **인쇄 1쪽 = 요일이 줄 · 직원이 칸**(첨부 PDF 와 같음 · 직원 6명 넘으면 표를 나눠 이어 찍음) | — |
| R3 | **식사 시간은 «계획 시간» 에서만 뺀다.** 실제 출퇴근 기록 시간·월 합계는 지금 그대로(안 뺌) | 급여 단계에서 정함(비범위) |
| R4 | 식사 빼는 규칙: 식사 구간(예 14:00–17:00 에 40분)과 그 날 근무가 **그 식사 분(40분) 이상 겹칠 때만** 뺀다 → 참고 자료의 60 · 60 · 58 시간과 같은 답. 반나절 근무(09:30–13:00)는 안 뺀다 | 규칙은 함수 한 곳(§3-2) |
| R5 | «Open / Close» 같은 근무 이름·식사 규칙·규칙 메모는 **매장마다** 관리자가 넣는다(없으면 화면은 지금과 같다) | — |
| R6 | 직원 색은 자동(8색 · 직원 번호 순). 직원마다 색 고르기는 안 만든다 | 다음 |
| R7 | 직원 본인은 지금처럼 **자기 일정만** 본다. 팀 전체는 인쇄물로 붙인다(참고 자료의 쓰임 «주방 문 옆에 붙이는 표») | 직원 화면 팀 보기는 다음 |
| R8 | 시간 막대는 **보기 + 눌러서 고치기**(«이 날만» 창). 끌어서 옮기기는 안 만든다 | 다음 |
| R9 | 2단계 오너·브랜드 화면은 **보기·인쇄만**. 고치기는 매장 관리자 | 다음 |
| R10 | 2단계 들어가는 곳 = 오너 «Restaurants» · 브랜드 «Management» 화면의 **«Staff roster» 단추**. 사이드바 메뉴는 넣지 않는다(🔒 `MainLayout.tsx` 무접촉) | 사이드바에 넣으려면 그 파일 변경 + Irene 승인이 따로 필요 |

## Irene 원문 (그대로, 순서대로)
1. «지금 첨부한 스타일로 제대로 스케줄표까지 확인하면서 관리하게 가능해?» (+ HTML)
2. «내가 참고하라고 준거 이거 맞아? 제대로 코딩하고 반응형 잡고 우리 기능에 접목할 수 있어?» (+ PDF)
3. «권고대로 진행해 줘»

---

## 0. 판단

### 0-1. 참고 자료에 있는 것 ↔ 우리에게 있는 것

| 참고 자료 | 지금 | 이번에 |
|---|---|---|
| 주 표: 직원×요일 칩(근무지·근무 이름·시간·Off) | 표는 있음(시간 글자만) · 근무지 `→ 매장` 있음 | 칩 모양 · 근무 이름 · 직원 색 (1단계) |
| 주간 시간 «60 h work / 66 h incl. meals · 6 days» | 없음 | 서버가 계산(1단계) |
| 날마다 시간 막대 + 식사 칸 + «Off: …» · «At Cafe: …» | 없음 | 새 보기 «Timeline»(1단계) |
| Open/Close 근무 이름 · «퇴근 전 1차 청소» 꼬리표 | 없음 | 매장 «근무 이름» 목록(1단계) |
| 식사 규칙(14–17 에 40분 · 20–22 에 20분) | 없음 | 매장 설정(1단계) |
| Shift rules 메모 | 없음 | 매장 설정 글(1단계) |
| A4 가로 2쪽 인쇄 | 없음 | 인쇄 화면(1단계) |
| Yuki 가 **매주** 화~금은 Cafe | 날짜마다 «이 날만»(최대 31일씩 반복)으로만 가능 | 주간 기본에 근무지(2단계 2-A) |
| IOI·Cafe 두 매장을 한 화면에 | 없음(출퇴근은 매장 단위) | 오너·브랜드 보드(2단계 2-B) |
| 손님 있으면 22시까지(빗금) | 없음 | **비범위** — «이 날만» 메모로 적는다 |

### 0-2. 구조 결정
1. **새 표 0 · 1단계는 마이그 0.** 근무 이름·식사 규칙·메모는 이미 있는 `operation_settings.attendance` 에 키 3개. 근무 이름은 구간 JSON(`shift_times` · `staff_shift_overrides.segments`)에 선택 칸 `shift` 하나.
2. **하루의 답은 여전히 `utils/workSchedule.js` 한 곳.** 계획 시간(식사 뺀 것) 계산도 그 파일에 순수 함수로 넣고 **화면은 계산하지 않는다**(주 표·인쇄·2단계 보드가 같은 숫자).
3. **1단계는 출퇴근 찍기·지각 판정·기록·합계 경로를 건드리지 않는다**(`POST /clock` · `pin-lookup` · `me/status` · `live` · `records` · `summary` 무변경). 읽는 응답 2개에 칸이 늘고, 설정 저장에 키 3개가 는다.
4. **2단계의 «여러 매장» 은 새 접근 판정을 만들지 않는다.** 매장마다 이미 있는 근무표 읽기(`GET /schedule`)를 화면이 매장 수만큼 부른다 — 누가 그 매장을 볼 수 있는지는 기존 판정 그대로.

### 0-3. 구현 중 이 설계와 다른 판단이 필요해지면 즉시 멈추고 Fable 에 묻는다.

---

## 1단계 — 매장 근무표를 참고 모양으로 (RA · `/restaurant/:id/attendance?tab=schedule`)

## 1. 기능 정의
1. **Shift rules(매장 규칙) 넣기** — Schedule 탭 «Shift rules» 단추 → 창 하나에 세 묶음: ①근무 이름(예 Open 09:30–20:30 · 꼬리표 «1st clean + tidy ingredients before leaving») ②식사(몇 시~몇 시 사이에 몇 분) ③메모(한 줄에 규칙 하나).
2. **근무 넣을 때 이름 고르기** — 주간 창·«이 날만» 창의 시간 칸 위에 근무 이름 단추들. 누르면 시간이 채워지고 그 구간에 이름이 붙는다. 근무 이름이 하나도 없는 매장은 단추가 안 보인다(지금과 같은 화면).
3. **주 표(Week)** — 칸이 칩이 된다: 윗줄 근무 이름(또는 `→ 다른 매장`), 아랫줄 시간. 맨 오른쪽 «Week» 칸에 계획 시간.
4. **시간 막대(Timeline)** — 날마다 한 줄 묶음: 왼쪽에 요일·인원·«Off: …»·«At 매장: …», 오른쪽에 직원별 막대와 그 아래 식사 칸. 막대를 누르면 «이 날만» 창.
5. **인쇄(Print)** — A4 가로. 1쪽 = 주 표 + 주간 시간 + 규칙(넘치지 않음) · 2쪽부터 시간 막대(하루 인원이 많으면 여러 쪽) — 2026-11-29 화면 점검 #7 로 고침.
6. **직원 «My schedule»** — 줄에 근무 이름이 같이 보이고, 목록 아래 식사 규칙 한 줄.

## 2. 데이터 (마이그 0 · ENUM 0 · 새 표 0)

### 2-1. `operation_settings.attendance` 키 3개 (`utils/attendanceNetwork.js` `DEFAULT_SETTINGS` 에 기본값)
| 키 | 모양 | 한도·검사 |
|---|---|---|
| `shift_presets` | `[{ id, label, start, end, duty }]` 기본 `[]` | 최대 8개 · `id` = 서버가 만든 소문자·숫자 2–12자(새 줄은 id 없이 보내면 서버가 붙임 · 있던 id 는 그대로) · `label` 1–16자 · `start`/`end` 'HH:MM'(끝<=시작 = 자정 넘김, 30분–16시간 — `normalizeSegments` 한 구간 검사 재사용) · `duty` 0–60자 · label 중복(대소문자 무시) 400 |
| `meal_breaks` | `[{ from, to, minutes }]` 기본 `[]` | 최대 3개 · `from < to`(같은 날 안 · 자정 넘는 식사 구간은 안 받음) · `minutes` 5–120 정수이고 구간 길이 이하 · 서로 겹치면 400 |
| `roster_notes` | 글 기본 `''` | 1500자 이하 · 줄바꿈 유지 · 화면은 줄마다 한 항목(HTML 로 그리지 않음 — 글자 그대로) |

- 저장은 **기존 `PUT /settings`**(행 잠금 · attendance 칸만 · 다른 키 바이트 그대로)에 세 키 검사만 더한다. 새 저장 경로 만들지 않는다. `settingsGuard` 변경 없음.
- 근무 이름을 지워도 이미 붙은 구간의 시간은 그대로 — 이름만 안 보인다. 근무 이름의 시간을 바꿔도 **이미 넣은 근무표 시간은 안 바뀐다**(지각 판정이 뒤에서 움직이면 안 됨 · 창에 한 줄로 알림).

### 2-2. 구간 JSON 에 선택 칸 `shift`
`{ "start":"09:30", "end":"20:30", "shift":"p3k9" }` — `shift_times`(주간)·`staff_shift_overrides.segments`(이 날만) 둘 다. 없으면 지금과 같은 `{start,end}`.
- `normalizeSegments` 가 `shift` 를 통과시킨다: 문자열이고 `/^[a-z0-9]{2,12}$/` 일 때만, 아니면 버림. **`shift` 가 없으면 결과는 지금과 바이트 동일**(`{start,end}` 두 키만 — 기존 jest 가 그대로 통과해야 한다).
- 저장 때 그 매장 `shift_presets` 에 없는 id 는 조용히 뗀다(오류 아님).

## 3. 백엔드

### 3-1. 손대는 곳
| 파일 | 바뀌는 것 |
|---|---|
| `utils/workSchedule.js` | `normalizeSegments` 의 `shift` 통과 · 새 순수 함수 `plannedMinutes` · `weekTotals` (§3-2) |
| `utils/attendanceNetwork.js` | `DEFAULT_SETTINGS` 키 3개 |
| `routes/attendance.js` | `PUT /settings` 검사 3개(§2-1) — 그 밖 무변경 |
| `routes/attendance-shared.js` | 새 `decorateSegments(segments, presets)` — 구간에 `label`·`duty` 를 붙여 돌려줌(모르는 id 는 그대로) |
| `routes/attendance-schedule.js` | `GET /schedule` · `GET /me/schedule` 응답 확장(§3-3) · `PUT /schedule/weekly`·`/overrides` 는 저장 전 모르는 `shift` 떼기 |
| `tests/work-schedule.test.js` · `scripts/health-check.js`(attendance 묶음) | §6 |

**손대지 않는 것:** `POST /clock` · `pin-lookup` · `me/status` · `live` · `records` · `summary` · `supportStores.js` · `middleware/auth.js` · 🔒 인쇄 보호 8파일 · KDS · `MainLayout.tsx`.

### 3-2. 계획 시간 — 정의(계산은 이 함수 한 곳 · 분 단위 정수)
```
plannedMinutes(segments, breaks) → { gross, net }
  gross = 구간 길이 합(끝<=시작이면 +24시간)
  식사 구간 b(from,to,minutes)마다, 그 날 구간을 앞에서부터 보며
    겹친 분 = 구간 [s,e) 와 [from,to) 의 겹침 (자정 넘김 구간은 [from+1440,to+1440) 과의 겹침도 더함)
    겹친 분 >= b.minutes 인 **첫 구간 하나**에서만 b.minutes 를 뺀다(식사 하나는 하루 한 번)
  net = max(0, gross − 뺀 합)        // breaks 가 비면 net = gross
weekTotals(days[7], breaks) → { work_days, gross_minutes, net_minutes, unset_days }
  kind === 'work' 인 날만 센다(쉬는 날·휴일·승인 휴가 날은 0 — 반차 날도 휴가로 보아 0)
  구간이 있는 날 → work_days+1, 시간 더함 / 구간이 없는 근무 날(시간 미정) → unset_days+1
  다른 매장에서 일하는 날(place 있음)도 그 사람의 주간 시간에 들어간다
```
**검산 사례(jest 에 그대로 · 식사 = 14:00–17:00 40분 + 20:00–22:00 20분):**
| 근무 | gross | net | 이유 |
|---|---|---|---|
| 09:30–20:30 (Open) | 660 | 600 | 14–17 겹침 180≥40 · 20–22 겹침 30≥20 |
| 11:00–22:00 (Close) | 660 | 600 | 둘 다 |
| 11:00–21:30 | 630 | 570 | 둘 다 |
| 11:00–21:00 | 600 | 540 | 20–22 겹침 60≥20 |
| 09:30–13:00 | 210 | 210 | 겹침 0 |
| 14:00–14:30 | 30 | 30 | 겹침 30 < 40 |
| 11:00–20:10 | 550 | 510 | 20–22 겹침 10 < 20 → 40만 |
| 10:00–15:00 + 17:00–22:00 | 600 | 540 | 40분은 첫 구간에서 한 번 · 20분은 둘째 구간 |
| 18:00–02:00 (자정 넘김) | 480 | 460 | 20–22 겹침 120 |
| 식사 규칙 없음 · 09:30–20:30 | 660 | 660 | |
| 주: Open×2 + 11:00–21:30×4 + Off 1 (참고 자료 Yuki) | 3840 | **3480 = 58 h** | PDF «58 h work · 64 h incl. meals · 6 days» |
| 주: Open×5 + Close×1 + Off 1 (Shakill) | 3960 | **3600 = 60 h** | PDF «60 h work · 66 h incl. meals · 6 days» |

### 3-3. API (새 주소 0 · 기존 응답에 칸 추가)
- `GET /schedule?week=` (admin · 그대로) 응답에 추가:
  `store:{id,name}` · `breaks:[…]` · `presets:[…]` · `notes:''` · `hours:{mon..sun:{closed,open,close}}|null`(`operation_settings.businessHours` 가 켜져 있을 때만 그 값을 읽기만 — `utils/businessHours.js` 무변경) · `staff[].week = weekTotals(...)` · `staff[].days[].segments[]` 에 `shift`·`label`·`duty`.
  `support_in[].days[].segments` 는 꾸미지 않는다(이름은 그 직원 집 매장 것).
- `GET /me/schedule` (직원 본인 · 그대로) 응답에 추가: `breaks` · `days[].segments[]` 에 `label`·`duty`. (`presets`·`notes` 는 주지 않는다.)
- `PUT /settings` — 키 3개(§2-1). 응답은 지금처럼 합쳐진 설정 전체.
- `PUT /schedule/weekly/:userId` · `PUT /schedule/overrides` — 구간의 `shift` 저장(모르는 id 는 뗌). 그 밖 동작 그대로.

## 4. 화면 (RA 기준 · 공용 Button/Modal/DataTable/IconButton · 장식 이모지 금지 · 글은 영어 원문 + `attendance.json` 4언어 `roster.*`)

### 4-1. Schedule 탭 윗줄
`‹ 24 – 30 Nov 2026 › [This week]` (지금 그대로) · 가운데 보기 고르기 **[Week] [Timeline]**(공용 Button 두 개 — 고른 쪽 primary, 다른 쪽 outline · 주소 `&view=timeline`) · 오른쪽 **[Shift rules]**(outline) **[Print]**(outline · 새 창으로 인쇄 화면).
폰에서는 두 줄로 접힌다(주 이동 줄 / 보기·단추 줄 — 단추 높이 44px 이상 · 가로 넘침 0).

### 4-2. Week 보기 (지금 표를 고친다 — 새 표 컴포넌트 만들지 않음)
- 직원 이름 앞에 **색 네모 12px**(§4-7).
- 칸 = 칩: 왼쪽 3px 색 띠 + 연한 바탕.
  - 이 매장 근무: 윗줄 근무 이름(굵게 12px · 없으면 줄 없음) / 아랫줄 `09:30–20:30`(2구간이면 두 줄)
  - 다른 매장 근무: 윗줄 `→ 매장명`(+ 근무 이름) / 아랫줄 시간 · 색은 «다른 매장» 색
  - Rest = 회색 바탕 가운데 `Off` / Leave · Holiday · «Set hours» = 지금 그대로
  - «이 날만» 점 `●` · 오늘 보라 테두리 · 클릭 동작 = 지금 그대로
- 새 마지막 칸 **Week**(오른쪽 맞춤 · 숫자는 tabular): `60 h work` / 작게 `66 h incl. meals · 6 days`. 식사 규칙이 없으면 `66 h · 6 days` 한 줄. `unset_days>0` 이면 호박색 `+1 day hours not set`. 시간은 분÷60, 소수 한 자리까지(57.5 h · 60 h).
- 폰(<768px): 지금의 직원 카드 그대로 + 카드 맨 아래 Week 한 줄. 칩은 같은 모양.
- 표 아래 **Shift rules 보기 카드**(읽기): «Meals» 카드(식사 규칙에서 문장 자동 생성 — «40-minute meal between 14:00 and 17:00» …) + «Store notes» 카드(`roster_notes` 줄마다 한 항목). 둘 다 비면 Muted 한 줄 «No shift rules yet» + [Add shift rules]. 카드는 `repeat(auto-fit, minmax(min(100%, 300px), 1fr))`.

### 4-3. Timeline 보기 (새 파일 `RosterTimeline.tsx`)
- **축**: 그 주 이 매장에서 일하는 모든 구간(집 직원 중 근무지가 이 매장인 날 + `support_in`)의 가장 이른 시작을 시 단위로 내리고 가장 늦은 끝을 시 단위로 올린다(자정 넘김은 24 넘는 값 · 최소 8시간 폭). 구간이 하나도 없으면 빈 상태 «Set work hours to see the timeline» + [Week 보기로].
- **머리**: 범례(직원 색 · `40-min meal` · `20-min meal` 점선 견본) + 시 눈금 + 눈금 아래 식사 구간 띠.
- **날 한 묶음**(월~일 · 오늘은 왼쪽 보라 띠):
  - 왼쪽(132px): 요일 이름 + 날짜 · `2 staff` · `Off: Shakill`(쉬는 날) · `On leave: …` · `At {매장}: Yuki`(그 날 다른 매장 근무) · `Hours not set: …`
  - 오른쪽 트랙(전부 % 위치 — 가로 스크롤 없음): 직원마다 한 줄 = **막대**(직원 색 · 이름 굵게 · 근무 이름 · 시간 · 오른쪽 끝에 꼬리표(duty) — 좁으면 잘림) + 막대 아래 **식사 칸**(식사 구간을 그 막대 범위로 잘라 점선 상자 `40-min meal · 14:00–17:00`, 좁으면 `20m`).
  - 지원 온 직원(`support_in`): 같은 막대에 점선 테두리 + `from {집 매장}` · 누를 수 없음.
  - 집 직원 막대 클릭/Enter = 그 직원·그 날 «이 날만» 창(주 표 칸과 같은 창).
  - 아무도 없는 날: 매장 휴일이거나 `hours` 가 그 요일 closed → 회색 `CLOSED` 블록 / 아니면 호박색 글 `No one scheduled`.
- **<768px**(참고 자료의 폰 방식 그대로): 왼쪽 칸이 위로 올라가고, 직원마다 **글 줄**(`Sam · Close 11:00–22:00` / `Meal 40 min 14:00–17:00 · Meal 20 min 20:00–22:00` / 꼬리표) + 그 아래 **얇은 막대 16px + 식사 띠 9px**(글자 없음). 눈금은 2시간마다.
- 768–1100px(태블릿): 데스크톱 구성 그대로, 꼬리표만 숨김(글 줄로 내려감).

### 4-4. Shift rules 창 (새 파일 `RosterRulesModal.tsx` · 공용 Modal medium)
- **Named shifts**: 줄마다 [Name][Start][End][Before-leaving note(선택)] · ✕ · [+ Add shift](8개까지). 아래 Muted «Changing a time here does not change hours already on the schedule.»
- **Meal breaks**: 줄마다 [From][To][Minutes] · ✕ · [+ Add meal break](3개까지). 아래 Muted «Planned hours subtract these. Clock records are not changed.»
- **Store notes**: 여러 줄 글 칸(«One rule per line»).
- Save → `PUT /settings` 에 **이 세 키만** 보냄. 서버 400 문구는 그대로 ErrorBox.
- 시간 칸은 지금 `SegmentsEditor` 와 같은 `<input type="time" step=300>`. 폰에서는 줄이 두 단으로 접힌다.

### 4-5. 근무 이름 고르기 (`WeeklyHoursModal.tsx` 의 `SegmentsEditor` · `DayShiftModal.tsx`)
`presets` 가 있을 때만: 각 구간 시간 칸 위에 작은 단추 줄(근무 이름들 · size small outline, 고른 것은 primary). 누르면 start/end 채움 + `shift` 저장. 고른 뒤 시간을 손으로 바꿔도 이름은 남는다(«오늘만 10시 출근하는 Open»). 고른 단추를 다시 누르면 이름만 뗀다. `presets` 가 비면 줄 자체를 안 그림.

### 4-6. 인쇄 화면 (새 파일 `RosterPrintPage.tsx` · 새 경로 `/restaurant/:restaurantId/attendance/roster-print?week=YYYY-MM-DD`)
- `App.tsx` 에 경로 1개(같은 역할 제한: Restaurant Admin·System Admin · 같은 모듈). 앱 틀(사이드바·머리)을 인쇄에서 숨기는 방법은 **`PurchaseOrderPrintPage.tsx` 가 쓰는 방식을 실측해 그대로**(🔒 `MainLayout.tsx` 를 고치지 않는다 — 고쳐야만 된다면 멈추고 Fable 에).
- 이것은 브라우저 인쇄(`window.print`)다. 🔒 주방·빌 인쇄 경로(`billPrint.js` 등)와 무관 — 그 파일들을 import 하지 않는다.
- `@page { size: A4 landscape; margin: 10mm }` · `print-color-adjust: exact`.
- **1쪽**: 제목 `{매장명} weekly staff roster` · 주 범위 · 근무 이름 요약 한 줄(`Open 09:30–20:30 · Close 11:00–22:00`) → **Week at a glance**(줄 = 월~일, 칸 = 직원 · 칸마다 칩 · 맨 아래 줄 Week = 계획 시간) → **Shift rules**(Meals + Store notes 두 단). 직원이 6명을 넘으면 6명씩 표를 나눠 이어 찍는다(`break-inside: avoid`).
- **2쪽~**: Timeline(데스크톱 구성 고정 · 날 묶음마다 `break-inside: avoid`).
- 화면에서만 보이는 윗줄: [Back] [Print]. 자동 인쇄는 걸지 않는다(먼저 보고 누름).
- 날짜는 전부 서버가 준 'YYYY-MM-DD' 글자와 `dayLabel` — 브라우저 시계로 날짜를 만들지 않는다(타임존 규칙).

### 4-7. 색 (새 파일 `rosterColors.ts` 한 곳 — 화면 곳곳에 hex 를 흩지 않는다)
- 직원 8색(참고 자료 계열의 연한 색 6 + 2): 그 매장 직원을 `user_id` 오름차순으로 놓은 순서의 `index % 8`. 새 직원이 와도 기존 직원 색은 안 바뀐다.
- 칩: 이 매장 근무 = 연파랑 바탕 + 파랑 띠 · 다른 매장 = 연갈색 바탕 + 갈색 띠 · Off = 회색 · 식사 40분 계열 = 연노랑 점선 · 20분 계열(둘째 이후 식사) = 연초록 점선. Leave·Holiday·오늘·«이 날만» 표시는 지금 색 그대로.
- 막대 글자색은 짙은 회색(#1F2937) 고정 — 8색 모두 대비 4.5:1 이상이 되는 색만 고른다(구현 때 수치 확인).

### 4-8. 직원 화면 (`MyAttendancePage.tsx` «My schedule»)
줄: `Mon 30 Nov · Open 09:30–20:30`(이름 있으면 앞에). 목록 아래 식사 규칙이 있으면 Muted 한 줄 «Meals: 40 min between 14:00–17:00 · 20 min between 20:00–22:00». 그 밖 무변경(Time Clock·오늘 줄은 이번에 안 건드림).

### 4-9. 손댈 프론트 파일
새 파일 `RosterTimeline.tsx` · `RosterRulesModal.tsx` · `RosterPrintPage.tsx` · `rosterColors.ts`(전부 `pages/Attendance/` 아래 · 주 표 칩·Week 칸·규칙 카드는 화면과 인쇄가 같이 쓰게 작은 컴포넌트로 뺀다)
수정 `tabs/ScheduleTab.tsx` · `WeeklyHoursModal.tsx` · `DayShiftModal.tsx` · `MyAttendancePage.tsx` · `attendanceApi.ts`(타입) · `attendanceStyles.ts` · `App.tsx`(경로 1 + lazy import) · 경로 허용 목록이 따로 있으면 그 파일(`hooks/useAllowedRoutes.ts` — 지금 attendance 경로가 어떻게 허용되는지 실측해 같은 방식) · `public/locales/{en,ko,zh,ms}/attendance.json` · SW 버전(맨 마지막)
**무접촉**: `MainLayout.tsx` · Today/Records/Leave/Calendar/Settings 탭 · TimeClockPage.

## 5. 구현 순서 (빌드 1회 · sweep 1회)
1. 백엔드: `workSchedule.js`(+jest) → 설정 키·검사 → 응답 확장 → health-check 케이스 → 실호출·고장주입(전부 빌드 없이).
2. 프론트 전부 + i18n 4언어 → (프론트 고장주입이 있으면 이 안에서) → `npm run build:dev` 1회 → `verify-all --full` 1회.
3. 시험 데이터(§6-4) → 화면 캡처(§7-4) → Fable 화면 점검 1회.
4. `docs/STAFF_ATTENDANCE_DESIGN.md` §14 요지 · 작업기록.

## 6. 검증 시나리오 (Opus 실행 → 숫자를 Fable 에)

### 6-1. jest `tests/work-schedule.test.js`
1. §3-2 표의 12줄 전부(값 그대로).
2. `normalizeSegments`: `shift` 없는 입력 → 결과 키가 `start,end` 뿐(기존 테스트 전부 그대로 통과) · `shift:'p3k9'` 유지 · `shift:'<b>'`·숫자·13자 → 버림.
3. `weekTotals`: 휴가 날·휴일·쉬는 날 0 · 시간 미정 근무 날 → `unset_days` · 다른 매장 날 포함.

### 6-2. health-check `attendance` 묶음 (데모 매장 38 시험 직원 · **설정 원본을 먼저 떠 두고 끝에 되돌림** · 만든 것 삭제)
4. `PUT /settings {shift_presets,meal_breaks,roster_notes}` → `GET /schedule` 의 `presets`·`breaks`·`notes` 가 그대로 · 같은 저장 뒤 `operation_settings` 의 다른 키(예 `businessHours`·`timeZone`)가 바이트 그대로.
5. 검사 400: 근무 이름 9개 · label 중복 · 식사 `from>=to` · minutes 가 구간보다 김 · 식사 구간 겹침 · 메모 1501자.
6. `PUT /schedule/weekly` 에 `shift` 넣어 저장 → `GET /schedule` 그 칸 `label`·`duty` 나옴 · 없는 id 로 저장 → `shift` 없이 저장됨 · 근무 이름을 지운 뒤 다시 읽으면 시간은 그대로·`label` 없음.
7. `GET /schedule` `staff[].week` = 6-1 과 같은 함수 값(주 하나를 정해 기대값 계산: Open×5 + Rest 1 + 시간 미정 1 → net 3000 · unset 1).
8. `GET /me/schedule`(직원 토큰) 에 `breaks`·`label` 있음 · `presets`·`notes` 없음.
9. 권한: Staff 토큰 `PUT /settings` 403 · 다른 매장 id 403 · 익명 401(기존 검사 유지 확인).
10. **회귀**: 근무 이름·식사·메모가 없는 매장의 `GET /schedule`·`/me/schedule` 이 새 칸(빈 배열·`week`) 말고 전과 같음 · 기존 attendance 검사·`work-schedule` jest 전부 통과 · `POST /clock` 지각 판정 케이스 그대로(구간에 `shift` 가 붙어 있어도 `late_minutes` 같음).

### 6-3. 고장주입(의무 · 각각 넣고 → 실패 확인 → 원복 · 백엔드라 빌드 없음)
- F1 `plannedMinutes` 의 «겹친 분 >= minutes» 를 «> 0» 으로 → 6-1 «11:00–20:10 = 510» 실패해야.
- F2 `PUT /settings` 근무 이름 label 중복 검사 제거 → 5번 실패해야.
- F3 `normalizeSegments` 가 `shift` 를 검사 없이 통과 → 6-1 의 2번 실패해야.

### 6-4. 실브라우저(Playwright · 빌드 뒤 1회) — 데모 38(+근무지원은 데모 2↔3)
11. RA: Schedule → [Shift rules] 에 Open/Close·식사 2개·메모 3줄 저장 → 주간 창에서 Open 단추로 시간 채워 저장 → 주 표 칩에 «Open» · Week 칸 숫자 = API 값.
12. [Timeline]: 막대 수 = 그 날 근무 직원 수 · 식사 칸 보임 · 막대 클릭 → «이 날만» 창 → Rest 저장 → 그 날 막대 사라지고 «Off: 이름».
13. [Print] → 인쇄 화면 콘솔 오류 0 · `page.pdf({landscape:true, format:'A4'})` 로 PDF 저장 → **1쪽 = 주 표 + 규칙 · 2쪽부터 시간 막대**(화면 점검 #7) · 1쪽에 사이드바 글자 없음.
14. 폭 390 · 820 · 1280 에서 Week·Timeline·Shift rules 창 **가로 넘침 0**(`scrollWidth <= clientWidth`) · 단추 높이 ≥ 44(폰).
15. 매장 2(근무지원 있음): 주 표 `→ 매장 3` 칩이 «다른 매장» 색 · Timeline 왼쪽 «At 매장 3: …» · 매장 3 Timeline 에 점선 막대 `from 매장 2`.
16. Staff: My schedule 줄에 «Open …» · 식사 한 줄.
17. `npm run i18n:verify` · `check-design-guard` · `check-print-guard`(변경 0) · `check-sensitive-diff` · `npm run typecheck`.

**시험 데이터**(지우지 않음 · 화면 글 영어 · 데모 매장만 — **참고 자료의 실제 매장·직원 이름을 실매장에 넣지 않는다**): 매장 38 에 Open 09:30–20:30(«1st clean + tidy ingredients before leaving»)·Close 11:00–22:00 · 식사 2개 · 메모 3줄 · 시험 직원 주간 시간을 Open/Close 로.
보고 «확인할 곳»:
- `https://dev.purplehere.com/restaurant/38/attendance?tab=schedule` — 주 표 칩·주간 시간·규칙 `[as=restaurant store=38]`
- `https://dev.purplehere.com/restaurant/38/attendance?tab=schedule&view=timeline` — 날마다 시간 막대·식사 칸 `[as=restaurant store=38]`
- `https://dev.purplehere.com/restaurant/38/attendance/roster-print` — A4 가로 인쇄 미리보기 `[as=restaurant store=38]`

**요구 대조(보고에 ✅/❌)**: 첨부 모양의 주 표 / 날마다 시간 막대 / 식사 규칙 / Open·Close 이름 / 식사 뺀 주간 시간 / 규칙 메모 / A4 인쇄 / 반응형(390·820·1280) / 표를 보면서 바로 고치기 / 기존 출퇴근·지각 무변화.
**확인 불가로 남는 것**: 실제 종이 인쇄(프린터마다 여백·색) — «확인할 곳» 에 한 줄.

## 7. 안전성·게이트
1. 마이그 0 · 기존 값 변경 0. 새 설정 키가 없는 매장은 화면이 지금과 같다(§6-2-10 이 증명). 되돌리기 = 코드만.
2. 구간 JSON 의 `shift` 는 옛 코드가 읽어도 무시된다(start/end 만 봄).
3. 공용 기준 `gate` 대상 아님(돈·운영 DB 구조·권한·보호 영역 0) — `check-sensitive-diff` 가 대상이라고 하면 그 결과를 Fable 에 넘긴다. 계산식은 이 문서 §3-2 가 정의·검산 사례다.
4. **Fable 화면 점검 1회**(1단계 끝): 캡처 8장 — Week·Timeline 각 1280/820/390 + 인쇄 PDF 2쪽 — 과 §6 숫자를 넘긴다. 판정 전 «완료» 선언하지 않는다.
5. 운영 반영: 다음 배포 때. SW 버전은 프론트 끝에 1회.

---

## 2단계 — 여러 매장을 한 화면에 (1단계를 Irene 가 본 뒤 시작 · 별도 gate)

### 2-A. 주간 기본에 «근무지» — «Yuki 는 매주 화~금 Cafe»
- **왜:** 지금 근무지는 «이 날만»(날짜)에만 있다. 매주 같은 요일에 다른 매장에서 일하는 사람은 한 달마다 다시 넣어야 한다.
- **데이터:** `staff_work_profiles.shift_places TEXT NULL` — JSON `{"2":39,"3":39}`(요일 → 매장 id). 마이그 `scripts/migrate-attendance-weekly-place.js`(칸 유무 보고 추가 · 멱등 · `migrations.registry.json` `deploy`). 쉬는 요일의 키는 저장 때 지움(`saveWeekly` 한 곳).
- **하루의 답:** `baseDay` 주간 가지가 `place: shiftPlaces[요일] || null`. 우선순위 불변(휴가 > 이 날만 > 휴일 > 주간). «이 날만» 으로 `This store` 를 고르면 그 날만 집 매장.
- **저장:** `PUT /schedule/weekly/:userId` 의 요일 값에 `work_restaurant_id?` — `isSupportStore(집, 그 매장)` 아니면 400 `NOT_SUPPORT_STORE`(근무지원과 같은 함수). 주간 창 요일 줄에 Work location 고르기(지원 매장이 있을 때만).
- **출퇴근:** 자기 폰은 이미 `day.place` 를 따라간다(재확인 `isSupportStore` 포함 — 무변경). **태블릿 PIN 후보**(`findClockTarget` ②)와 **받는 매장의 보기**(`/schedule.support_in` · `/live.support_in`)는 지금 «이 날만» 줄만 찾는다 → 후보 찾기를 한 함수로: `listSupportStores(이 매장)` 의 매장들 직원 중 (그 기간 override 로 이 매장) ∪ (`shift_places` 에 이 매장) 을 후보로 모아 **`loadDayContext` 로 하루의 답을 구해 `place === 이 매장` 인 날만** 남긴다(휴가·«이 날만»이 주간을 이기는 것이 자동으로 맞는다).
- **gate 대상**(태블릿 PIN 대상 = 매장 경계 + 운영 DB 칸). 검증에 근무지원 §6 의 5·6·8번을 주간 근무지로 한 벌 더 + 고장주입(후보에서 `place === 이 매장` 거르기 제거 → 다른 날에도 PIN 통함 = 실패해야).

### 2-B. 오너·브랜드 «Staff roster» 보드 (보기·인쇄만)
- **읽기 권한:** `GET /schedule` **하나만** 읽기 역할을 넓힌다 — `attendance-shared.js` 에 `viewer = [인증, 매장 접근 판정, 모듈, requireRole(Restaurant Admin, System Admin, Restaurant Owner, Brand General, Brand Manager)]`. **매장 접근 판정은 기존 미들웨어 중 하나를 그대로 쓴다**(새 함수·새 SQL 금지): `checkRestaurantAccess` 가 브랜드 역할의 자기 매장을 통과시키는지 실측하고, 안 되면 `middleware/auth.js` 의 `requireRestaurantScope('restaurantId')`(= `userCanAccessRestaurant`)를 쓴다. 고치기 라우트(`PUT`·`DELETE`)·설정·기록은 `admin` 그대로.
- **화면:** 한 컴포넌트 `RosterBoardPage` 를 두 경로에 — `/pos/owner/roster` · `/pos/brand/general/roster`. 매장 목록은 그 역할이 이미 쓰는 매장 목록 API(오너 Restaurants · 브랜드 Management 화면이 부르는 것 — 실측) 그대로. 화면이 고른 매장마다 `GET /schedule?week=` 를 부른다(동시에 4개씩 · 한 번에 최대 6매장 고름 · 모듈이 꺼진 매장은 «Attendance not enabled» 한 줄).
  - 윗줄: 주 이동 · 매장 고르기 칩(여러 개) · [Week][Timeline] · [Print].
  - **Week**: 고른 매장의 직원을 **집 매장별 묶음**으로 한 표에. 칩 색 = **그 날 일하는 매장 색**(매장마다 색 하나 + 범례 — 참고 자료의 IOI 파랑 / Cafe 갈색). 두 매장을 오가는 사람은 **집 매장 줄에 한 번만** 나오고 칩 색으로 어디인지 보인다(참고 자료의 Yuki). 집 매장이 고른 목록에 없는 지원 직원만 받는 매장 묶음에 `from {매장}` 줄로.
  - **Timeline**: 매장마다 한 구획(구획 이동 알약 단추 · 참고 자료의 nav) — 1단계 `RosterTimeline` 재사용.
  - **Shift rules**: 매장마다 카드. **Print**: 1쪽 합친 주 표 → 매장마다 Timeline 쪽.
  - 반응형은 1단계 규칙 그대로(폰 = 카드 · 가로 넘침 0).
- **들어가는 곳:** 오너 «Restaurants»·브랜드 «Management» 화면 머리에 [Staff roster] 단추(공용 Button outline) + `App.tsx` 경로 2개 + 경로 허용 목록. **`MainLayout.tsx` 무접촉**(R10).
- **gate 대상**(읽기 역할 확대 = 보안 경계). 검증: 오너(매장 2·3) 200 · 오너가 남의 매장 38 → 403 · 브랜드(38·39) 200 · 브랜드 매니저는 담당 매장만 · Foodcourt 역할 403 · 오너 토큰으로 `PUT /schedule/weekly`·`PUT /settings`·`GET /records` 403(넓어진 것은 읽기 하나뿐) · health-check `security` 영구 케이스 · 고장주입(`viewer` 에서 매장 접근 판정 제거 → 남의 매장 200 이 되어 케이스 실패해야).
- 보고 «확인할 곳»: `https://dev.purplehere.com/pos/owner/roster` `[as=owner]`(매장 2·3) · `https://dev.purplehere.com/pos/brand/general/roster` `[as=brand]`(매장 38·39).

---

## 8. 비범위 (다음)
막대를 끌어서 시간 바꾸기 · «손님 있으면 22시까지» 같은 조건부 연장(빗금) · 직원마다 색 고르기 · 직원 화면에서 팀 전체 근무표 보기 · 실제 출퇴근 기록에서 식사 시간 빼기·급여 · 한 명씩 식사하게 겹침 검사·인원 부족 경고(지금은 «No one scheduled» 글만) · 반차 날의 계획 시간(지금은 0) · 근무표를 다음 주로 복사 · PDF 파일로 내려받기(브라우저 인쇄의 «PDF 로 저장» 을 쓴다) · 오너·브랜드가 보드에서 직접 고치기 · 사이드바 메뉴 · Time Clock·오늘 줄에 근무 이름.

## 9. 요구사항 대조
| Irene 원문 | 설계 |
|---|---|
| 첨부한 스타일로 | §4-2 주 표 칩 · §4-3 시간 막대 · §4-6 A4 2쪽(PDF 와 같은 배치) · R1 |
| 스케줄표까지 확인하면서 관리 | 표·막대에서 바로 «이 날만»/주간 창(§4-2·§4-3) · 주간 시간(§3-2) · 규칙(§4-4) |
| 제대로 코딩 | 계산 한 곳 + 검산 12줄 + 고장주입 3(§3-2·§6) · 출퇴근 경로 무접촉(§0-2) |
| 반응형 | §4-1~4-4 폰/태블릿 규칙 · 390·820·1280 넘침 0(§6-4-14) |
| 우리 기능에 접목 | 하루의 답 한 곳 유지 · 근무지원 `→ 매장` 그대로 · 새 표 0 · 마이그 0(1단계) |
| (권고) 2단계: 오너·브랜드가 IOI·Cafe 한 화면 | 2-A 주간 근무지 · 2-B 보드 |
