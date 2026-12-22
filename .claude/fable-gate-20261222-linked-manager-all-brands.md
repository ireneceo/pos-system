# Fable 게이트 — 연결 매니저 «회사 브랜드 전체(나중 브랜드 포함)» (2026-12-22)

[Claude Code · Fable 판정] · 작업방 8c0b80b1 · 설계 `.claude/fable-design-20261222-linked-manager-all-brands.md` · HEAD e4a840798 대비 미커밋 변경

## 판정: **통과(PASS)** — 이 방 범위만

범위 = 설계 §3·§4 의 파일(마이그·레지스트리 1줄·UserContext 모델·services/userContexts 의 «전체» 함수 3개 + grantContext 이어받기·brands-core 의 PUT linked-managers / GET staff 연결 줄 / POST 브랜드 만들기·users.js DELETE 모자·인스펙션 UC-012·시험·BrandStaffPage 연결 가지·초대 창 안내 글·4언어 1줄·sw 6.40).
같은 워킹트리의 다른 방 변경(12-15 매니저 보기/수정 단계 — `middleware/auth.js`·`managerWriteGate`·권한 정규화 등, 매장 할 일 0245cde1 — `migrate-store-tasks`·`task_manage` 등)은 **보지 않았다. 이 판정에 들어 있지 않다.**

## 본 것 (Fable 이 직접)

1. **diff 대조 — 설계 밖 변경 0.**
   - `utils/managerBrandScope.js`·`routes/context-requests.js`·전환 토큰: 변경 없음. `middleware/auth.js` 의 5줄은 12-15 방의 쓰기 막기(이 방 것 아님).
   - 표시를 읽고 쓰는 SQL 은 전부 `services/userContexts.js` 안. 모든 읽기에 유효 조건(행의 브랜드 주인 = 칸 값)이 걸려 있다(isCompanyAll · extend 대상 · GET staff · UC-012a).
   - PUT: «전체» 여도 «대상이 이 주인 브랜드에 모자 1개 이상»(404)·꺼진 계정(400)·데모(403) 검사가 그대로 앞에 있다. 주인 id 는 BG = 본인, SA = 본문 owner_id(없으면 400).
   - 모자 행을 지우는 곳은 2곳뿐(users.js DELETE · brands-core PUT) — 둘 다 표시 끄기가 따라온다. 브랜드를 만드는 곳은 2곳(brands-core POST = 덮임 · 가입 = 새 주인이라 해당 없음). 브랜드 주인을 다른 사람으로 바꾸는 길 없음(계정 삭제 때 NULL 로만 → 표시 저절로 무효).
2. **실호출 재실행:** `jest tests/linked-manager-company.test.js` **19/19**(Fable 재실행). 12~19 의 단언을 줄 단위로 읽음 — 표시 값·행 수·권한·다른 회사 0·주인 바뀜 무효·404/400 이 실제로 검사된다.
3. **가드:** print-guard 8/8 변경 없음(재실행) · 인스펙션 user-contexts UC-012a/b 포함 전부 통과(재실행) · check-sensitive-diff = 대상(정상).
4. **DB:** 개발 DB 칸 `company_all_owner_id INT NULL` 있음 · 표시된 행 0(시험 찌꺼기 없음) · 마이그는 칸 추가만·멱등·exit 있음·레지스트리 등록.
5. **화면:** `/tmp/e2e-bm-linked-all.png` — 연결 매니저 수정 창에 자체 계정과 같은 «Brand Access»(전체 / 고른 브랜드) 칸. A7(권한 먼저 → 브랜드) 순서 코드 확인.

## 팀원 보고로만 받은 것 (Fable 재실행 안 함)

- 고장주입 ⓐ~ⓔ 5건(떨어진 시험 이름 미기록 — 건수만) · e2e 4/4 ×3 · 빌드·mount sweep · design-guard·i18n · 관련 6파일 134/134.

## 확인 못 함

- **설계 §5 실브라우저 ④**(대상 계정 화면의 회사 카드·범위가 바로 바뀜). 서버 범위는 jest(대상 토큰으로 보이는 브랜드 3→4, 전환 200)로 증명됐고 신호는 12-14 의 `emitContextChanged` 그대로라 막지 않는다. 보고에 «확인 못 함» 으로 적는다.

## 지적 (막지 않음)

1. **verify-all 실패 2건은 이 방 범위 밖** — deploy-ready(배포 기록 sw_version 6.39 ≠ 6.40)는 배포 준비 때 기록을 새로 쓰면 풀린다. R-SC-011 은 0245cde1 방의 시험 상품. 둘 다 배포 전에는 풀려야 하고, 보고에 그대로 적는다(«통과» 로 쓰지 않는다).
2. `brands-core.js` 에 userContexts 불러오기가 세 벌(맨 위 · PUT 안 · POST 안 inline) — 동작 무해. 다음에 이 파일을 만질 때 맨 위 하나로.
3. PUT 은 더하기 → 빼기 → 표시 순서가 한 묶음(트랜잭션)이 아니다. 중간 실패 시 반쪽 상태는 UC-012a 가 잡는다. 지금 고칠 것 없음.
4. 브랜드 주인이 바뀐 뒤(지금은 그런 길 없음) 새 주인이 옛 표시가 남은 행을 떼면 옛 주인 쪽 «전체» 도 꺼진다 — 좁아지는 방향이라 안전. 주인 바꾸기 라우트를 만들게 되면 그때 설계에 넣는다.
5. 고장주입은 다음부터 떨어진 시험 이름을 같이 남긴다(엉뚱한 시험이 떨어진 통과를 가리기 위해).

## 배포 안전성

- 마이그 = 칸 하나 추가(NULL) · 백필 없음 · 전부 NULL 이면 종전 동작. 롤백 = 코드만 되돌리면 칸은 무해하게 남는다.
- 운영 DB 손 쓰기 없음. 배포 뒤 with MIN Cafe 는 Irene 가 수정 창에서 «All company brands» 를 고르면 된다(설계 §7).
- 운영 반영: 다음 배포 때. **단 같은 트리의 다른 방 변경(12-15 단계 · 매장 할 일)은 각자 게이트를 받아야 한다.**

## 마커

Fable 이 직접 찍음(범위를 note 에 적음). 워킹트리에 다른 방이 계속 고치는 중이라 지문은 곧 바뀐다 — 그건 그 방들의 게이트 몫이다.
