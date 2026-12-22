# Fable gate — mysql2 3.27 공개키 받기 허용 (배포 막음 r363e982d ①) · 2026-12-22

## 판정: 조건부 PASS (범위 = 아래 3파일 5줄만)

- 범위: `dev-backend/config/database.js` · `dev-backend/sync-seed-data.js` · `dev-backend/scripts/mark-demo-accounts.js` 의 `allowPublicKeyRetrieval: true`.
- 같은 작업 폴더의 다른 미커밋 변경(약 140건, 다른 방 것)은 **보지 않았고 통과시키지 않는다.**
- **fable-gate 마커는 찍지 않았다** — 지문이 작업 폴더 전체를 덮어, 찍으면 다른 방 변경까지 통과된다. 이 문서가 판정 기록이다.
- 막음 ②(인쇄 서명 909399e7c·dc581f76b)는 이 판정과 무관 — 그대로 막힘.

## 내가 직접 확인한 것 (Fable 재실행)

1. **diff 범위**: 3파일 5줄(옵션 1줄 + 주석)뿐. 설계 밖 변경 0.
2. **원인·옵션 대조(코드 읽음)**: mysql2 3.27.0 `auth_plugins/caching_sha2_password.js` — 전체 로그인 요구(01 04)가 오면 TLS·소켓·고정 키가 없을 때 `assertPublicKeyRetrievalAllowed` 가 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` 로 끊는다. `allowPublicKeyRetrieval: true` 가 정확히 그 관문을 여는 값이고, Sequelize `dialectOptions` 로 그대로 전달된다(`connection_config.js` 허용 키·boolean 검사 통과).
3. **접속 경로 전수**: dev-backend 전체(node_modules 제외)에서 DB 를 직접 여는 곳은 `new Sequelize` 7곳뿐, mysql2 직접 사용(createConnection/createPool) 0곳. `deploy-to-production.sh` 가 부르는 것은 `sync-seed-data.js`(993·1000행)와 `mark-demo-accounts.js`(1019행) — 둘 다 고쳐짐. 나머지(마이그·서버)는 `config/database.js` 를 탄다.
4. **중계 재현(팀원 중계 cold.js 를 내가 다시 띄워 실행 · 끝난 뒤 내 프로세스만 종료)**
   | 대상 | 고치기 전(HEAD 사본) | 고친 뒤 |
   |---|---|---|
   | config/database.js | `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` 실패 | 접속 + 동시 4질의 성공(`n:33`), 중계 «password match true» 6회 |
   | scripts/mark-demo-accounts.js | 같은 오류로 실패(중계 로그인 0회 증가) | 로그인 성공(쓰기 전 멈춤), 중계 전체 로그인 2회 |
   | sync-seed-data.js --export | (팀원 보고: 실패 — 내가 다시 안 돌림) | 성공(101건 내보냄) |
   - 반증 성립: 옵션을 뺀 판은 실제로 실패한다. 중계에서 «password match false» 0회.
5. **가드**: `check-print-guard.js` 8/8 변경 없음.

## 확인 못 한 것 (추측하지 않음)

- **진짜 빈 로그인 기억(MySQL 재시작·FLUSH)으로는 시험 안 됨** — 공유 MySQL 이라 금지. 중계는 프로토콜 흉내다(01 04 → 키 요청 02 → 키 → RSA 비밀번호). 문서화된 규약과 mysql2 코드 경로가 일치해 신뢰는 높지만 실서버 증명은 아니다.
- **운영 `DB_HOST`·운영 DB 계정의 로그인 방식·TLS 여부** — 이 방에서 운영 접속 금지라 확인 불가.
- health-check 613/613 · pm2 재시작 뒤 연결 성공은 팀원 보고(다시 안 돌림).
- 참고: 팀원의 `ro.js`(-r 미리 불러오기)로는 `config/database.js` 가 중계를 타지 않았다(중계 기록 0). database.js·seed 는 `DB_HOST=127.0.0.1 DB_PORT=33999` 로 중계에 붙여 재현했다. mark-demo 는 `ro.js` 로 중계를 탄 것 확인.
- 재현 중 `scripts/` 에 임시 파일을 1개 만들었다가 즉시 지웠다(남은 것 없음).

## 조건 (배포 전·배포 때)

1. **커밋은 이 3파일만 경로 지정**(`git commit -- <3파일>`). 다른 방 변경을 같이 싣지 않는다.
2. **배포 방이 운영 `DB_HOST` 를 읽기로 확인**: localhost/127.0.0.1(또는 사설망)이면 그대로 진행. 공용망 너머 원격 DB 이고 TLS 가 꺼져 있으면 Irene 에게 알린다 — 다만 이 옵션은 3.14 까지의 기본 동작으로 되돌리는 것이라 **지금 운영보다 나빠지지는 않는다**(새 위험 아님, 원래 있던 위험 유지).
3. **배포 직후 운영 백엔드 재시작 로그에서 DB 연결 성공 1줄 확인**(평소 배포 확인에 포함). 이것이 실서버 증명을 대신한다.
4. 되돌리기: 옵션 1줄 제거 — DB 구조·데이터 변경 없음, 마이그 없음. 화면 변경 없어 SW 버전 올림 불필요.

## 권고

- ① 막음은 위 조건으로 **풀어도 된다**(3파일 커밋 뒤). ② 는 별개로 계속 막힘.
- 안 고친 4개(`scripts/e2e-damage-recipe-cost.js` · `normalize-phone-numbers.js` · `cleanup-ugs-duplicate-products.js` · `migrate-logos-to-files.js`)는 배포가 부르지 않는 손 실행용이고, 걸려도 조용히 틀리는 게 아니라 로그인 오류로 크게 실패한다 → **막지 않음**. 다음에 그 파일을 만질 때 같은 1줄을 넣으면 된다.
- 길게는 운영 DB 가 원격이면 `DB_SSL=true` 가 정석(그러면 이 옵션 자체가 필요 없다) — 지금 일의 범위 밖.

Fable 검증 1회 · 실행: 중계 재현 3대상 + print-guard · 전체 health-check·mount 는 다시 안 돌림.
