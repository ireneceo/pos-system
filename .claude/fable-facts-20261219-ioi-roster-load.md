# 사실 — IOI몰 근무표 운영 입력 (작업방 47011240 · 2026-12-19 · [Claude Code] Opus 수집)

## Irene 원문 (그대로)
«이거 운영에 IOI몰 근무스케줄이야. 이대로 12월만 별도, 그리고 1월부터는 다른 탭에 표시된 근무일정으로 제대로 넣어줘. 이름에 맞게. 그리고 넣기에 안맞는 개발된 곳이 있으면 수정해줘. 관리에 중요하니까 fable 검토 꼭 하고»
원본: claude.ai artifact «Schedule» (#ioi-mall) — 탭 «December 2026» / «Regular (from January 2027)».

## 원본 근무표 (artifact 코드에서 그대로 옮김)
IOI Mall (탭 둘):
- December 2026 (09:30–21:30):
  - 월: Yuki 09:30–20:30(«떠나기 전 1st clean + tidy ingredients») · Nayem 09:30–21:30 · Aiden 20:30–21:30(Cover · 식사 없음)
  - 화~토: Shakill 09:30–21:30 · Nayem 09:30–21:30
  - 일: Yuki 09:30–20:30(duty 같음) · Shakill 09:30–21:30 · Aiden 20:30–21:30(Cover)
  - 규칙 글: Nayem 월~토 · 일 쉼 / Shakill 화~일 · 월 쉼 / Yuki 일·월 09:30–20:30 / Aiden 일·월 20:30–21:30 / Yuki 떠나기 전 1st clean+tidy
- Regular from 1 January 2027 (Open 09:30–20:30 duty «1st clean + tidy ingredients» · Close 10:30–21:30 «20분 식사는 20:30 뒤 늦게 가능»):
  - 월: Yuki Open · Nayem Close
  - 화·수·목: Shakill Open · Nayem Close
  - 금·토: Nayem Open · Shakill Close
  - 일: Yuki Open · Shakill Close
  - (Nayem 일 쉼 · Shakill 월 쉼 · Yuki 화~금 = with MIN Cafe 11:00–21:30 · 토 쉼)
- 두 지점 공통 식사: 14:00–17:00 사이 40분 + 20:00–22:00 사이 20분(근무시간은 교대마다 식사 1시간 뺌). Aiden Cover 는 식사 없음.
- with MIN Cafe(지점 2): 월 휴무 · 화~금 Vina·Yuki·Protim 11:00–21:30 · 토·일 Vina·Protim·Part-time · Vina 손님 있으면 22:00 까지. (Irene 지시 범위는 IOI 몰)
- 원본 artifact 는 오늘 날짜가 2027-01-01 전이면 December 탭을 기본으로 보여 줌.

## 운영 DB 실측 (읽기 전용 `scripts/prod-query.js` · 2026-12-19)
- IOI 몰 = restaurants 29 «K-DINE Noodles with MIN» (branch «IOI mall Damansara» · brand 13 · tz Asia/Kuala_Lumpur · businessHours 꺼짐).
- with MIN Cafe = restaurants 10 (brand 1). 둘 다 ownership 매니저 23(GIT Consulting · Brand General) → `utils/supportStores` 의 «같은 오너» 로 근무지원 가능할 것(확인은 코드상).
- 매장 29 Staff 계정 (모두 is_active=1, staff_work_profiles 0줄 · overrides 0줄 · operation_settings.attendance = NULL):
  - 80 r29:Sam «Sam» — 원본 근무표에 없음. 출퇴근 기록 12-11·12·14 (3건)
  - 81 r29:Shakil «Shakil» — 원본 «Shakill». 기록 12-11~12-19 매일(대략 09:30–21:50 현지)
  - 82 r29:Yuki «Yuki» — 기록 12-13~12-18 (12-15~18 은 17:30~21:50 현지 저녁 — 원본상 카페 날인데 매장 29 로 찍힘)
  - 83 r29:kdine «K-DINE IOI Staff» — 공용 계정(12-05 만듦 · POS 로그인용)
  - 87 r29:nayem «Nayem» — 기록 없음(새 계정)
- Aiden: 매장 29 직원 계정 없음. 비슷한 것 = users 65 «aidan» «Aidan Min» Brand Manager(restaurant_id NULL).
- 매장 10 직원: 84 r10:vina · 85 r10:protim (Yuki 계정은 매장 29 소속 하나뿐).
- attendance_records 매장 29 = 17건, 전부 scheduled_start_at NULL(근무표 없을 때 찍힘 → 이후 근무표 넣어도 지난 지각 판정 안 바뀜).

## 지금 개발된 구조 (코드 실측)
- 하루의 답 `utils/workSchedule.resolveDay`: 승인 휴가 > 이 날만(staff_shift_overrides · user×date 1줄 · work_restaurant_id 로 근무지) > 매장 휴일 > 주간 기본(staff_work_profiles.rest_days + shift_times).
- 주간 기본은 **하나뿐** — 기간(«1월부터») 개념 없음. 주간 기본에 근무지 칸 없음(§14 «2단계: shift_places» 미구현).
- 이 날만 API `PUT /schedule/overrides` : 한 번에 최대 31일(`to`) · 오늘 -31일 ~ +366일 · 쉬는 요일 건너뜀 · 근무지원 날은 시간 비워도 됨.
- 매장 규칙 `operation_settings.attendance`: shift_presets ≤8 {label≤16, start,end, duty≤60} · meal_breaks ≤3 {from,to,minutes} · roster_notes ≤1500자 (검사 `utils/rosterRules.js`). 저장 길 = 기존 `PUT /settings`(attendance 칸만, settingsGuard 보호).
- 구간 JSON `{start,end,shift}` — shift 는 이름표 id, 시간은 구간에 박힌 값.
- 계획 시간 `plannedMinutes`: 식사 창과 그 날 근무가 식사 분 이상 겹치면 그 분을 뺌 → Open 09:30–20:30 = 11h−1h=10h · Close 10:30–21:30 = 10h · Day 09:30–21:30 = 11h · (Cover 20:30–21:30 이면 20분이 빠짐 — 원본은 식사 없음).
- 근무표 화면 목록 = 매장의 Staff·Restaurant Admin 전부(공용 계정 kdine·Sam 도 줄로 나옴 · 한 주 내내 시간 미정이면 인쇄에서는 한 줄로 모음).
- 급여 사실 `utils/payrollFacts.js`: 지난 날짜에 계획(근무+시간)이 있는데 기록 0이면 «absent»(월급이면 결근 공제 제안 · 마감 때 노랑), 계획보다 OT_MIN_DAY 이상 더 일하면 overtime, 계획 없는 날 일하면 rest_day_work. 즉 **12월 지난 날짜에 근무표를 넣으면 12월 급여 화면의 결근·초과근무·쉬는날근무 표시가 바뀐다.** (매장 29 급여 설정 = operation_settings.attendance NULL → 급여 미설정 상태로 보임)
- 지각 판정은 출근 순간 박음 — 앞으로 찍는 출근부터 근무표 기준 지각 계산(grace 기본 5분).

## 기계적 제약
- 운영 쓰기 = scp+ssh 스크립트(트랜잭션 · 영향 행 확인 · 전후 SELECT). 백그라운드 방은 운영 접속이 허락 창에서 멈출 수 있음 → Irene 가 방에 있을 때 실행될 수 있음.
- 🔒 인쇄·KDS 보호파일 무관. 코드 수정이 필요하면 개발서버에서 구현·검증 후 다음 배포 때 운영 반영(배포는 이 방이 안 함). 데이터 입력은 지금 운영 코드가 받아들이는 모양이어야 함.
