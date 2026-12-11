# [Claude Code · Opus] Fable 검증 요청 — 연결 관리자 PIN «새로 정하기» (2026-12-11)

설계: `.claude/fable-design-20261211-admin-sets-hat-pin.md` · Irene 원문은 설계 문서 머리에 있음(«권고대로 진행해 줘»).

## 바꾼 파일 (이 일만)
- `dev-backend/utils/storePin.js` — `setHatPin` 추가(겹침→갱신→activity_logs 한 트랜잭션, `SELECT … FOR UPDATE`, IP = utils/clientIp)
- `dev-backend/routes/users.js` — `canSetContextPin` + `PUT /:id/contexts/:contextId/pin` (기존 `PUT /:id/contexts/:contextId` 바로 앞)
- `dev-backend/routes/auth.js` — `PUT /context-pin` 쓰기 부분만 `setHatPin` 으로 · 주석 1줄
- `dev-backend/scripts/health-check.js` — `defineAdminSetsHatPinTests` 새 함수 + 등록 1줄(다른 일의 미커밋 줄은 안 건드림)
- `dev-frontend/src/pages/Staff/StaffPage.tsx` — `pinTarget` 상태 · 남의 연결 관리자 줄 «Set new PIN» · 기존 My PIN 모달 재사용(제목·설명·주소·PIN_SESSION 문구 갈림) · linkedAdminHint 기본 문구
- `dev-frontend/src/components/Admin/UserContextsSection.tsx` — 매장×RA 모자 줄 «Set new PIN» + 공용 Modal 1칸
- locales en/ko/zh/ms `staff.json`(4키 추가 + linkedAdminHint 고침) · `auth.json` context.admin 9키
- `dev-frontend/e2e/admin-sets-hat-pin.spec.js` 새 스펙 · `docs/MULTI_CONTEXT_LOGIN_DESIGN.md` §5.7
- 개발 DB 확인용: users `chk-linked-admin`(Check Linked Admin, is_test, 본래 매장 없음) + 매장 38 RA 모자 행(2540), PIN 비움

## 자체 검증 숫자
- health-check `--category=security` 127/127 · 새 시험 11항목(na·login·linked·sa·pinSession·outsiders·rows·dup·format·inactive·log·regress) 통과
- 고장주입 6/6 잡힘 → 원복 cmp 일치 → 재통과: PIN 세션 검사 제거(pinSession, outsiders) · 매장 일치 제거(outsiders) · 요청자 역할 제거(outsiders) · 대상 역할 제거(rows) · 겹침 제거(dup, format) · 기록 쓰기 제거(log)
- 기록 실패 강제(ActivityLog.create throw) → setHatPin 던짐 · PIN null 그대로(되돌림 확인)
- typecheck 신규 0(UserContextsSection 은 기존 Button size 오류 패턴을 새로 만들지 않게 size 뺌) · i18n:verify 오류 0 · design-guard 신규 0 · print-guard 8/8 변경 없음
- 빌드 1회 성공(내 파일 경고 0) · 실브라우저 스펙 4건 × 3회 = 12/12 (RA 1440·390 저장→**** · 직원 단추 0 · SA 창 단추·입력칸) — 콘솔 오류 0(시험 도구 머리글 탓 글꼴 CORS 는 걸러냄)
- 예전 개발서버 재현(구현 전): 본인 경로 저장 200
- verify-all --full: 24/25 통과(health-check 전체 · 인쇄 라우트 · 타입 · i18n · mount sweep 962.8s 크래시 0 포함). 실패 1 = inspection R-SC-011 «products 재고추적 꺼진 행» 1건 — 개발 DB 상품 48477 `ZZ-HC-Q6-BUY-1796575220005`(2026-12-06 16:40 UTC 생성, 다른 health-check Q6 시험이 남긴 것). 이 일의 파일·데이터와 무관해 손대지 않음.
- check-sensitive-diff: FABLE 게이트 대상(①③⑤ — 작업트리에 다른 일 미커밋 변경 165건이 섞여 있음; 이 일의 보안 경계 파일 = routes/auth.js·routes/users.js·utils/storePin.js)
