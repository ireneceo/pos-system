# 사실 — 매장 «오늘의 할 일» 2단계 나머지 gate (2026-12-24 · 작업방 0245cde1 · [Claude Code] Opus)

Irene 원문: «2단계 시작 — 1단계는 AI 테스트 통과 7/7 확인했고 Irene «권고대로». 2단계(POS 알림 단추·출근 화면·관리 현황) 이어서 해 줘.»
설계: `docs/STORE_TASKS_DESIGN.md` §5-1 · §6-3 · §6-5 · §8 · §12 2단계 / 구현 기록·설계와 다른 점: 같은 문서 §16. POS 단추는 앞서 끝남(`e454484ab`·`01b6e1792` · §15).

## 바뀐 파일(이 방 것만 — 작업 폴더에 다른 방의 미커밋 변경이 많다)
- 새: `dev-backend/services/storeTasks/board.js` · `dev-backend/services/storeTaskScheduler.js` · `dev-frontend/src/pages/Todos/StoreBoard.tsx` · `dev-frontend/src/pages/Attendance/ClockTasks.tsx`
- 전체가 이 방 것: `dev-backend/routes/{store-tasks,attendance,attendance-shared}.js` · `dev-frontend/src/pages/Attendance/TimeClockPage.tsx` · `dev-frontend/src/pages/Todos/{TodosPage.tsx,storeTasksApi.ts,storeTasksUi.tsx}` · `dev-frontend/public/locales/*/tasks.json`
- 섞인 파일: `dev-backend/server.js`(이 방 것 = `storeTaskScheduler` 시작 3줄) · `dev-backend/scripts/health-check.js`(이 방 것 = `defineStoreTaskTests` 안 새 검사 4개)
- DB 구조 변경 0 · 마이그 0 · 새 권한 키 0 · 인쇄 보호파일 8/8 변경 없음

## 실측
- health-check «매장 업무» 9/9(새 4개) · 연속 2회 통과. 고장주입 6곳(현황 가드 member · 태블릿 로그인 판정 제거 · 맞는 PIN 도 셈 · 남의 앞 업무 거르기 제거 · 시작 전 줄 거르기 제거 · 매장 시간 대신 UTC) → 관련 검사 4개 모두 실패 확인 → 원복 9/9
- 정기 작업: 개발 서버에서 16:12 에 스스로 돎 → scheduler_runs success {stores:1, failed:0}
- 실브라우저(개발 서버): 현황 = 매장 관리자 1280/1024(ms)/375 · 주인 1280 · Brand General 375(ko) · 권한 없는 직원은 탭 0·주소로 와도 Today. 출근 = 1024(en)·375(ms) 할 일 보임·5초 뒤에도 남음·OK 로 닫힘 / 퇴근 확인 수 줄(응답의 수를 2로 바꿔 확인) / 업무 창구 500 → 출근 저장 1·예전처럼 2.9초 닫힘 / 답이 4.5초 늦으면 다음 사람 화면에 안 뜸. 가로 넘침 0 · 단추 겹침 0 · 화면 오류 0. 사진: `/home/irene/.claude/jobs/0245cde1/tmp/shots/`
- verify-all --full: 26개 중 25개 통과(mount sweep 885초 통과 포함). health-check 는 616/617 — 남은 1건 «직원식 ④ 분류 표시 마이그 멱등» 이 전체로 돌릴 때만 «Too many connections». 따로 돌리면 통과. 접속 수 실측: 개발 MySQL 상한 50 · 이 솔루션 최대 26(서버 20 + 검사 5 + 재는 것 1, 일이 끝나면 4 로 내려감) · 다른 솔루션 최대 26
- 지각 검사는 매장 시각 00:00~00:10 에 실패, 00:36 이후 통과(근무 시작 1분 전이 전날이 됨) — 이 방이 만든 검사 아님, 안 고침

## 기계적 제약
- 개발서버만 · 운영 접속·쓰기 금지 · 데모 매장(38·39)만 · 코드는 고치지 않음(판정만)
- 개발서버 요청 제한 15분 5000회: health-check 전체를 15분 안에 두 번 돌리면 429 로 여러 건이 실패하고 정리도 막혀 잔재가 남는다(이 방이 한 번 겪고 치움). 마지막 전체 실행은 17:22 UTC. `--grep='매장 업무'` 는 가볍다
- verify-all·health-check 를 도중에 끊지 않는다
