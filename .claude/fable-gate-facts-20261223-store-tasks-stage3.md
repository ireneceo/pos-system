# 사실 — 매장 «오늘의 할 일» 3단계 gate (2026-12-23 · 작업방 472f8e7c · [Claude Code] Opus)

Irene 원문: «매장 «오늘의 할 일» 3단계(마지막)를 만들어 줘 — 학습 미션(사람마다 PIN 으로 «읽고 확인», 안 읽은 사람이 관리 현황에 보임)과 여러 매장 주인 보기. 승인한 설계 그대로.»
설계: `docs/STORE_TASKS_DESIGN.md` §6-5 · §6-6 · §12 3단계 / 구현 기록·설계와 다른 점: 같은 문서 §17

## 바뀐 파일(이 방 것만 — 작업 폴더에 다른 방의 미커밋 변경이 많다)
- 새(백엔드): `models/StoreTaskCheck.js` · `services/storeTasks/{missions,tasks,owner}.js` · `routes/owner-tasks.js`
- 새(화면): `src/pages/Todos/{MissionReader,MissionPeople,OwnerStores,StorePicker}.tsx` · `e2e/store-missions.spec.js`
- 고침(백엔드): `models/StoreTask.js` · `scripts/migrate-store-tasks.js` · `services/storeTasks/{plans,day,board}.js` · `routes/store-tasks.js`
- 고침(화면): `src/pages/Todos/{TaskModal,StoreTaskList,StoreToday,StoreBoard,TodosPage}.tsx` · `storeTasksApi.ts` · `storeTasksUi.tsx` · `src/pages/Attendance/{ClockTasks,TimeClockPage}.tsx` · `src/components/POSTerminal/StoreTaskDrawer.tsx` · `public/locales/*/tasks.json`
- 섞인 파일: `models/index.js`(이 방 것 = StoreTaskCheck 2줄) · `server.js`(이 방 것 = owner-tasks 마운트) · `scripts/health-check.js`(이 방 것 = 새 검사 4개)
- DB: 새 표 `store_task_checks` 1개(기존 `deploy` 마이그에 추가 · 두 번 실행 = 멱등)

## 실측
- health-check: «학습 미션» 2/2 · «여러 매장 주인» 2/2 · «매장 업무» 9/9. 고장주입 7곳 → 새 검사 4개 모두 실패 확인 → 원복 뒤 위 숫자
- print-guard 8/8 변경 없음 · 디자인 신규 0 · 타입 신규 0 · 훅 TDZ 0 · 무방비 라우트 신규 0 · 번역 오류 0
- 빌드 뒤 실브라우저 e2e: `store-missions` 3회 연속 21/21 · 기존 `pos-store-task-dock` 18/18. 그 앞 1회는 «화면 오류 0» 확인에서 실패 — trace 상 페이지 이동 0.02초 뒤 브라우저가 끊은 인쇄 폴러 요청(ERR_ABORTED)이라 시험에서 그 문구 하나를 제외함
- verify-all --full: 26개 중 25개 통과(mount sweep 854초 통과 포함). health-check 는 620/621 — 남은 1건 «직원식 ④ 분류 표시 마이그 멱등» 은 전체로 돌릴 때만 «Too many connections»(2단계 때와 같음), 단독 통과. 전체 health-check 를 단독으로 다시 돌렸을 때(18:19 UTC) 같은 1건 + 기존 검사 «ZZ-HC-Q6» 의 0원 청구서 1장이 남아(발행이 뒷정리보다 늦은 것으로 보임 · 원인 확정 안 함) 지움. 이 방이 만든 검사 아님
- 18:24 UTC 에 이 방의 실수(검사 이름이 빈 값)로 전체 health-check 가 한 번 더 돌아 요청 제한(429)으로 591/621 — 숫자로 쓰지 않음. 뒤에 새벽 백업과 매장·브랜드·사용자·재료·상품·재고 표를 대조: 이 실행으로 바뀐 것은 실사 시각·시험 사진 이름뿐, 새 고아 청구서 0. «ZZ-HC-Q6» 고아 청구서는 2026-12-21 것도 1장 남아 있음
- 첫 화면 확인 뒤 고친 것: PIN 치기 전에도 «Done» 이 눌리던 것(확인된 뒤에만 보임) · 폰 카드 맨 위 빈 줄
- 못 고친 것: 폰에서 기존 «No printer» 알림이 창 아래 왼쪽 단추 일부를 덮음(알림은 인쇄 보호파일 쪽 기존 동작 · 모든 창에서 같음 · 안 건드림)
- 사진: `/home/irene/.claude/jobs/472f8e7c/tmp/shots/` · 확인용 데이터: 데모 38 미션(1명 읽음) · 데모 주인 매장 2·3 미션 각 1

## 기계적 제약
- 개발서버만 · 운영 접속·쓰기 금지 · 데모 매장(38·39, 주인 2·3)만 · 코드는 고치지 않음(판정만)
- 전체 health-check 마지막 실행 18:24 UTC — 15분 안에 다시 돌리면 요청 제한(429)으로 거짓 실패·잔재. `--grep` 은 가벼움
- 판정 마커: `node dev-backend/scripts/fable-gate.js pass --note "…"` (Fable 만 찍음)
