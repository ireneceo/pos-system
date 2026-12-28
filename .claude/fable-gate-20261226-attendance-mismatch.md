# Fable gate — 근무표와 다름 (작업방 3670d6ec · 2026-12-26) : PASS
- 설계 §3·§4 밖 변경 0 · 판정 로직 줄 단위 일치 · jest 69/69 · health 새 3건 직접 실행 통과 · 마이그 멱등 · print-guard 8/8 · design 신규 0 · 새 e2e 1회 통과
- 재현 안 함(구현 기록 의존): 고장주입 5건 · 급여 전후 금액 · 전체 health/verify-all/sweep
- 지켜볼 것: ① 연결 매장끼리 같은 PIN 이면 이름 고르기가 뜸 ② My Attendance 를 쉬는 날 열기만 해도 «근무표와 다름» 안내 ③ 배포 전 큰 지각은 «Not late» 뒤 «Undo» 해도 옛 분수로 안 돌아감(필요하면 Count as late)
- 판정 뒤 바꾼 것(팀원): e2e/roster-board.spec.js 만(날짜 고정 풀기 · 2회 통과). 제품 코드 변경 없음
