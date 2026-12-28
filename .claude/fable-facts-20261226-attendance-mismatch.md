# 사실 자료 — 근무표와 실제 근무가 다를 때 (작업방 3670d6ec · 2026-12-26 · 작업 모델 정리)

## 1. Irene 말 · 맡긴 일 (원문)
- 12-26 «fable 검토하고 다 적합하게 진행해» · «완벽히 관리 안 되고 유연하게 움직이는 경우가 있다» · 유키 건 답: «개발 이상 없으면 뭘 바꾸지 마»
- 맡긴 일: 근무표와 실제 근무가 다를 때(대타·매장 이동·연장·근무표 없는 날) 관리 구조 — Fable 설계(design) 1회 → 판정대로 개발 → 실제 화면 확인까지.
- 상황판에 적힌 권고안(«Fable 이 검토·수정»): 1) 근무표와 다르게 찍힌 출근(다른 매장·근무표 없는 날·시간 큰 차이)은 «지각» 대신 «근무 변경?» 으로 표시 → 관리자에게 하루 한 번 모아 보여 주고 한 번 눌러 승인 → 승인하면 그날 근무표가 실제대로 바뀌고 지각·결근 표시 사라짐. 2) 직원별 «유연 근무» 켜기: 지각 판정 없이 실제 시간만 기록, 급여는 실제 시간. 3) 직원 앱에서 «오늘 근무 바꿈»(대타·매장 이동·이유 한 줄) 남기기.
- «Fable 이 꼭 볼 것»: 급여 계산(출퇴근·휴가·급여 연결 기존 설계와 충돌 없게) · 매장 간 이동 시 어느 매장 인건비로 잡을지 · 승인 안 한 «근무 변경?» 이 쌓일 때 처리 · 남용(아무 때나 바꿈) 막기 · 관리자 손 최소(Irene 원칙: 사람 부담 최소) · 같은 종류(휴가·스탭밀 등 다른 근태 표시)와 일관성. 운영 데이터는 바꾸지 않음(개발서버에서 만들고 확인).

## 2. 운영 실측 (2026-12-26 읽기 전용)
- 출퇴근 기록이 있는 매장은 2곳: 29(K-DINE IOI몰 · 브랜드 13) 31줄·직원 4명(12-11~12-26) · 10(MIN Cafe · 브랜드 1) 1줄. 전부 태블릿 PIN(`pos_pin`) — 자기 폰(`self`) 출퇴근 0건.
- 급여 설정 줄(`staff_pay_settings`) 0 — 운영에서 급여는 아직 안 쓴다.
- 지각으로 찍힌 6건: 7·9·18분(실제 지각 3건) · 238·282·343분(유키 82번 3건). 그 사이 값 없음.
- 유키(집 매장 29): 화~금 «이 날만» 줄 = 근무지 10 · 11:00–21:30 (12-01~2027-12-17 · 220줄 전부 다른 매장). 실제는 29 태블릿에서 14:58·15:42·16:43 출근 → 21:3x 퇴근. 기록 `work_restaurant_id` = NULL(집 매장). 카페(10)에는 유키 계정이 따로 있고 그쪽 출퇴근 기록은 없음. 낮에 어디서 일하는지는 모름.
  - 태블릿은 늦으면 사유를 하나 골라야 출근 단추가 눌린다 → 유키는 매번 «other» 를 고름(3건).
- 87번: 12-23 09:31→10:10 (39분 만에 퇴근 · 근무표 09:30–21:30). 12-20 근무표 없이 출근 1건(판정 NULL).
- 운영에는 주간 근무지 칸 `shift_places` 가 아직 없음(미배포분).

## 3. 지금 코드가 하는 일
- 하루의 답: `utils/workSchedule.js resolveDay` 한 곳 — 승인 휴가 > 이 날만(`staff_shift_overrides` · 직원·날짜 UNIQUE · is_off/segments/work_restaurant_id/note/created_by) > 매장 휴일 > 주간 기본(`staff_work_profiles` rest_days·shift_times·shift_places).
- 출근 찍기 `routes/attendance.js POST /clock`: 태블릿이면 근무지 = 태블릿 매장(집이면 NULL) · 자기 폰이면 근무지 = 근무표의 근무지. 근무지가 근무표와 달라도 비교하지 않는다. `judgeClockIn`(utils/attendanceCorrection.js) → `matchSegment`: 끝나지 않은 첫 구간(시작 180분 전부터)에 붙여 `scheduled_start_at/end_at/late_minutes` 를 기록에 박음. 근무표 없음·쉬는 날·휴일·휴가 = 셋 다 NULL. 여유분 `late_grace_minutes`(기본 5).
- 태블릿 PIN 후보 `findClockTarget`: 이 매장 소속 + 어제·오늘 이 매장으로 배정된 지원 직원 + 이 매장에서 열린 지원 기록. **배정 없는 다른 매장 직원은 PIN 이 안 먹는다**(INVALID_PIN) — 같은 브랜드·오너 매장(supportStores)이라도.
- D45(결정): «지각은 출근 찍는 순간 박아 근무표를 나중에 바꿔도 불변». 기록 고치기(`applyCorrection`)만 박아 둔 시작 기준으로 다시 셈.
- «이 날만» 쓰기: 관리자 `PUT /schedule/overrides`(지난 31일~앞 366일) 하나. 직원이 쓰는 길 없음. 30분 미만·16시간 초과 구간·겹침은 `normalizeSegments` 가 거부.
- 화면: Today(`/live`: expected not_in/missed·working·finished(left_early_minutes)·overdue·support_in·pending_leave·pending_corrections) · Records(지각 거르기 `late=1` · 고치기 요청 검토) · 직원 My Attendance(사유 고르기·늦어요·휴가 신청·고치기 요청) · Time Clock(PIN·사유·키보드 없음). 월 요약 `/summary` late_count.
- 휴가 = 직원 신청 pending → 관리자 approve/reject/cancel · 메일+푸시 `staff_leave` · To-Do 종류 `leave_requests`. 고치기 요청 = 같은 모양(`attendance_correction_requests`) · `staff_correction` · 급여 «확인할 것» 빨강 PENDING_CORRECTIONS · To-Do 종류는 없음. «늦어요» = `attendance_late_notices` 승인 없음.
- To-Do 규칙(Irene 12-14 등): 할 일에는 처리할 업무만. 자동 알림 메일은 최소로.
- 급여(`utils/payrollFacts.loadFacts`): 근무 분 = 실제 출퇴근(식사 빼기) · 시급제 = 실제 분 × 시급 · 월급제는 근무 분과 무관. 근무표를 읽는 것은 ① 결근 제안(근무 구간 있는 지난 날 기록 0 → 월급제 공제 **제안**) ② 연장 제안(실제 − 계획 ≥ 30분 → 배수 제안) ③ 쉬는 날 근무 표시 ④ 유급휴가 계획 분. 지각은 돈에 안 닿음(표시·횟수만). 제안은 관리자가 눌러야 들어감. 마감한 달은 snapshot 고정, 지문(`factsFingerprint`)이 달라지면 «마감 뒤 바뀜» 표시 — 지문에는 ot_minutes·absent_days·late_count·support_minutes 등 날짜 목록을 뺀 facts 전체가 들어간다.
  - 따라서 그날 근무표를 실제대로 바꾸면: 결근 제안 사라짐, **연장 제안도 사라짐**(계획 = 실제).
- 매장 이동 급여: 기록 주인 = 집 매장(`restaurant_id`) · 일한 매장 = `work_restaurant_id` · 급여는 집 매장이 전부 줌 · `support_minutes` 로 다른 매장 몫 분만 보여 줌(근무지원 설계 §13). 매장별 인건비 배분 화면·통계는 없음.
- 매장 업무(일정표) `storeTasks/duty.js` 도 하루의 답을 읽는다 — place 가 있는 날은 이 매장 근무가 아님.
- 관련 결정: D45·D46(`docs/DECISIONS.md`) · 설계 `docs/STAFF_ATTENDANCE_DESIGN.md` §12~18.

## 4. 기계적 제약
- 운영 쓰기 없음 · 개발서버에서만. DB 칸·표 추가는 멱등 마이그 + 레지스트리 등록(자동 배포). ENUM 은 expand-only.
- 화면은 공용 컴포넌트(RA 기준) · 4언어 · 태블릿은 키보드 없음 · 인쇄/KDS 보호 파일 무접촉(MainLayout.tsx 포함).
- 시험: 데모 매장 38·39(같은 브랜드) · 화면 시험 이름은 영어 · 이름 붙은 시험 직원 chk-att-a/b 는 health-check 가 기록을 지움.
- 지금 작업 폴더에 다른 방 미커밋 변경이 섞여 있음(출퇴근 쪽은 `utils/payrollFacts.js` shopSalesCents 한 곳뿐).
- 하는 순서: 백엔드 → 프론트 확정 뒤 빌드 1회 · 화면 전수 1회.
