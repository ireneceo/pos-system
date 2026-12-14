# 게이트 판정 — 연결(기존 아이디) 매니저 = «회사 매니저» 한 장 (Fable · 2026-12-14)

[Claude Code · Fable 판정] · 작업방 cdc3d1e5 · 설계 `.claude/fable-design-20261214-linked-manager-company-scope.md` · 입력 `.claude/fable-gate-input-20261214-linked-manager.diff`

## 판정: **PASS** (이 작업 범위만 · 운영 반영은 다음 배포 때)

같은 작업트리에 있는 다른 방의 변경(공급업체 주문 링크 `SupplierProduct.js`·마이그, 인쇄 실패 안내 등)은 **이 판정 범위 밖**이다(공급업체 주문 링크는 따로 `.claude/fable-gate-20261214-supplier-order-url.md`).

## 1. 설계 범위 대조 (diff)

- 서버 9개 파일은 작업트리의 `git diff HEAD` 와 입력 diff 의 변경 줄 수가 파일마다 같다(managerBrandScope 20 · auth.js 미들웨어 2 · userContexts 85 · routes/auth 8 · authService 4 · context-requests 198 · users 7 · brands-core 101 · health-check 45). 입력 diff 에 없는 변경이 이 파일들에 섞여 있지 않다.
- `middleware/auth.js` 는 주석 1줄뿐(투영 값·필드 무변경). 전환 토큰 모양·`projectContext`·`grantContext` 내부·`sellerScope`/`buyerScope` 무접촉. DB 칸·마이그 0.
- 🔒 인쇄·KDS 보호 파일: `check-print-guard` 8/8 변경 없음(직접 실행).
- `brand_scope_fixed` 를 읽는 곳은 `managerBrandIds` 한 곳뿐(직접 grep). `req.user.brand_id === x` 직접 비교로 남은 3곳은 전부 Brand General 전용 기존 판정이라 연결 매니저가 한 브랜드로 남는 길이 아니다.

## 2. 설계와 다른 점 6건 — 전부 수용

1. 단건 수락도 권한을 회사 묶음에 맞춤 → 수용. C5(사람×회사에 하나)를 옛 화면 경로에서도 지키는 쪽이고, 맞추기 전에 `brandInviterStillValid` 를 지난다.
2. 회사 이름 = 같은 주인 브랜드의 company_name → 주인의 첫 브랜드 이름 → 브랜드 이름 → 수용. «어느 브랜드로 물어도 같은 답» 이 C8 의 목적이다.
3. 더하기는 트랜잭션 밖 · 대기 초대는 DELETE → 수용. ENUM 이 pending/approved/rejected 3값임을 직접 확인했다(값 추가는 마이그라 이 설계의 «DB 0» 에 어긋남). 중간 실패 시 «더해지고 안 빠진» 상태가 남을 수 있으나 같은 요청을 다시 보내면 맞춰진다.
4. 알림·신호 1회 → 설계 그대로.
5. `isCurrentContext` 그대로 → 수용(같은 회사 다른 브랜드 알림에서 «전환» 안내가 한 번 뜰 수 있음 — 범위·권한 영향 없음).
6. SW 버전·배포 기록 미상승 → 배포 준비 방 몫.

## 3. 직접 실행한 것 (숫자)

- jest 6묶음(새 `linked-manager-company` + 회귀 5개) 순차 실행: **123/123**. (팀원 보고의 «회귀 123/123» 은 새 12건을 포함한 숫자다 — 회귀 5묶음은 111건.)
- health-check `security`: **134/134**.
- `check-sensitive-diff`: 게이트 대상(⑤ auth.js·routes/auth.js·authService.js — 이 작업 / ③ 은 다른 방 것).
- **독립 실호출(내 임시 스크립트 · 데모 브랜드 10·17 · 임시 계정 1개 · 끝에 지움 · 남은 행 0 확인)** — 설계 §6-3 이 요구한 «판매 주문» 을 팀원 테스트는 `/brands` 목록으로 대신했으므로 직접 봤다:
  - 모자 없이 ctx 만 꾸민 토큰 → `/seller-orders` **403 · X-Context-Fallback: revoked**
  - 브랜드 10 모자 1개 → 판매 주문 **4건** · `/brands` = [10] · 브랜드 17 로 꾸민 토큰 → 403 revoked
  - 모자 2개(10·17) → 어느 브랜드로 들어가도 **19건**(같음) · `/brands` = [17, 10]
  - 연결 매니저 토큰으로 `PUT /brands/linked-managers/:id/brands` → **403**(주인 전용)
- 서빙 중인 빌드(15:01)가 화면 소스 마지막 수정(14:58)보다 뒤이고, 번들에 `accept-group`·`linked-managers` 가 들어 있다(옛 번들 검증 아님).
- 스크린샷 3장 직접 확인: 착지 = «Brand Manager Dashboard» + 브랜드 화면 사이드바(매장 화면 아님) · 초대 2장이 카드 1장(«Brands: Alpha, Beta» · Accept 1개) · 주인 수정 창 «Brands this manager works on» 체크칸.
- 개발 DB 잔여 시험 데이터: 임시 사용자 0 · 임시 브랜드 0 · 주인 없는 모자 0.

## 4. 직접 하지 않은 것 (팀원 보고에 의존)

- 고장주입 4건 재현 — 테스트가 실행 중인 dev 서버를 치므로 재현하려면 소스를 고치고 서버를 다시 띄워야 해 다른 방에 영향. 대신 단언이 비어 있지 않은지 읽어 확인했다(사례 3·4 는 같은 주인의 모자 없는 브랜드 A3 · 다른 주인 B1 이 실제로 있는 상태에서 목록이 정확히 일치해야 통과 · health-check 도 같은 주인 브랜드 2개 중 1개만 보여야 통과).
- `verify-all --full` 24/25 · mount sweep · typecheck · i18n · design-guard · e2e 3회 — 다시 돌리지 않음.

## 5. 확인 불가

- 운영 값(브랜드 1·2·13 의 주인이 같은지 · withmin1 모자 권한) — 운영 읽기 안 함. 주인이 다르면 카드가 갈린다.
- 알림 실제 건수(DB 단언 없음 — 코드상 `notifyInviteResult` 1회 호출만 확인).
- 폰 폭 실브라우저(회사 카드·묶음 초대 카드·수정 창 체크칸).

## 6. 지시 (막지 않음 — 이 게이트 뒤 코드를 고치면 마커가 죽으니 아래 순서로)

1. **배포 준비 방에 넘길 것:** 배포 전 점검에서 운영 읽기 1회 — 브랜드 1·2·13 의 `owner_id` 가 같은지, withmin1 의 모자·대기 초대 행. 다르면 배포는 하되 Irene 보고에 «카드가 회사별로 갈린다» 를 적는다.
2. **다음 설계(`fable-design-20261214-brand-manager-read-write.md`) 구현 때 같은 수정 창에서 같이 고칠 것 2건** (지금 고치지 않는다):
   - `BrandStaffPage` 연결 계정 저장: 맡은 브랜드를 **전부 새 브랜드로 바꾸면서** 메뉴 권한도 같이 바꾸면 권한 변경이 말없이 버려진다(창만 닫힘). 브랜드 저장 응답 뒤 목록을 다시 읽어 남은 행으로 권한을 보내야 한다.
   - 브랜드 체크칸은 `isGeneral` 이면 보이는데 저장은 `isOwnerGeneral` 일 때만 한다 — 조건을 하나로.
3. 작업기록 «확인 못 함» 에 위 §5 세 줄을 그대로 둔다. 폰 폭은 완료 보고 «확인할 곳» 에 «폰에서» 한 줄.
4. Irene 에게 알릴 것(질문 아님 — 설계 §10 그대로): ① 이미 회사 매니저인 사람에게 브랜드를 더할 때는 다시 수락을 받지 않는다 ② 주인의 새 브랜드는 연결 매니저에게 자동으로 붙지 않는다.
