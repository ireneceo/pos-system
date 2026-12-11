# [Claude Code · Fable 판정] 연결 관리자 PIN «새로 정하기» — gate 검증 (2026-12-11)

- 설계: `.claude/fable-design-20261211-admin-sets-hat-pin.md` · 요청: `.claude/fable-gate-request-20261211-admin-sets-hat-pin.md`
- 범위: 요청서의 파일 목록만 봤다. 작업트리에 섞인 다른 작업방의 미커밋 변경은 이 판정에 들어 있지 않다.

## 판정: **PASS** (막는 것 없음 · 아래 «다음에 손댈 때» 3건은 배포를 막지 않음)

## 1. 설계 범위 대조 (diff 직접 읽음)

| 항목 | 결과 |
|---|---|
| `routes/users.js` | `canSetContextPin` 이 설계 §2.3 과 글자 그대로 같음 · 새 경로의 검사 순서 = §2.2 (PIN 세션 403 → 번호 400 → 행 읽기 → 404 → 형식 400 → 비활성 400 → 쓰기 → 200) · `canManageContextRow`·`canManageContextRowOrOwnBrandHat` 변경 없음 |
| `utils/storePin.js` | `setHatPin` 추가만 · `isPinTaken`·`findStorePinHolder` 변경 없음 · 한 트랜잭션(행 잠금 → 겹침 → 갱신 → 기록) |
| `routes/auth.js` | 본인 경로는 쓰기 부분만 바뀜 · 앞의 검사·응답 그대로 |
| 화면 | StaffPage: 기존 My PIN 창 재사용 + `pinTarget` 하나 · UserContextsSection: 매장 × Restaurant Admin 줄에만 단추 + 공용 Modal · 새 모달 부품 없음 |
| 문구 | 4개 언어 모두 staff 4키 · auth 9키 있음 · «본인만» 문구 4개 언어에서 사라짐 · JSON 정상 |
| DB | 구조 변경 없음 — 개발 DB `activity_logs.entity_type` 은 varchar(50), `action_type` 은 enum 에 `update` 있음(직접 확인) |
| 설계 밖 변경 | 이 일의 줄에서는 0. (StaffPage·staff.json·auth.json 에 다른 일의 번역 키 변경이 같이 들어 있음 — 이 일 것이 아님) |

`GET /api/users/:id/contexts` 는 System Admin 전용이라, UserContextsSection 을 같이 쓰는 ManagersPage 에서도 다른 역할에게 단추가 보일 길이 없다(직접 확인).

## 2. 내가 직접 돌린 것 (숫자)

- `health-check --category=security` **127/127** — «연결 관리자 PIN 새로 정하기» 시험 포함 통과. 이 시험이 건너뛴 게 아니라 실제로 돈 것 확인(데모 매장 2곳·시스템 관리자 계정 있음).
- `check-print-guard` **8/8 변경 없음**.
- 실브라우저 스펙 `e2e/admin-sets-hat-pin.spec.js` **4/4** (1회) · 끝난 뒤 확인용 행(2540) PIN 비어 있음.
- **기록 실패 → PIN 되돌림**: 기록 쓰기를 던지게 바꿔 끼우고 `setHatPin` 호출 → 던짐 · PIN 그대로(비어 있음) · 기록 건수 11 → 11. 없는 행 번호 → `CONTEXT_NOT_FOUND`.
- 실호출(데모 매장 38 관리자 토큰 · 확인용 행 2540 · 끝나고 원복):
  - 정하기 200, 응답은 `{has_pin:true}` 뿐 — PIN 값 없음
  - 익명 401 · 사람 번호와 행 번호 주인이 다름 404 · 번호가 글자 400 · 본문 없음 400 · 객체 400
  - 직원 목록의 그 줄: `pin_code:null · has_pin:true · linked_admin:true · is_self:false`
  - 기록 2행: 바꾼 사람(데모 관리자 id·이메일·이름) · 매장 38 · 대상 13064 · `by admin` · `had_pin_before` false → true 로 맞게 바뀜 · IP 있음 · **PIN 숫자 없음**

## 3. 직접 하지 않은 것 (요청서 숫자에 기댐)

- 고장주입 6건 — 코드를 고치지 말라는 제약이라 다시 넣지 않았다. 요청서의 6/6 과, 시험이 각 갈래를 따로 판정하는 구조(실패 항목 이름 출력)를 읽은 것으로 갈음.
- `verify-all --full` 24/25 — 다시 돌리지 않았다. 실패 1건(R-SC-011 상품 48477)이 이 일과 무관하다는 것은 요청서 설명 기준이고 직접 재확인하지 않았다. **이 1건이 남아 있으면 배포 게이트는 막힌다** — 이 일의 결함은 아니지만 배포 전에 누군가 치워야 한다.
- 운영 DB 의 `activity_logs.entity_type` 칸 모양 — 확인 못 함(모델 정의는 문자열 50자라 같을 것으로 보지만 추측). 배포 게이트의 구조 대조가 본다.

## 4. 다음에 손댈 때 (배포를 막지 않음)

1. **`pin_code` 를 배열로 보내도 통과한다** — `{"pin_code":["7701"]}` → 200(글자로 바뀌어 `7701` 저장). 저장되는 값은 정상 4자리라 해는 없다. 본인 경로도 원래 같은 모양. 고친다면 두 경로 모두 «문자열 또는 숫자만» 으로.
2. **상시 시험에 빠진 두 가지** — 설계 §6.1-7 의 «다른 모자 PIN 과 겹침 → 400» 갈래(지금은 본래 계정 PIN 겹침만 봄), 그리고 «기록 실패 시 되돌림»(이번엔 구현자 1회 + 내가 1회 손으로 확인). 이 함수를 다음에 고칠 때 시험에 넣는다.
3. **동시에 두 줄이 같은 PIN 을 정하는 경우** — 잠금은 자기 줄만 잡아서 이론상 둘 다 통과할 수 있다. 예전(트랜잭션 없음)보다 나빠진 것은 아니고 이번 범위 밖.

## 5. 배포 안전성

- 마이그레이션 없음 · 되돌리기 = 코드만 되돌리면 됨(남는 것은 `activity_logs` 행뿐).
- 운영 데이터 쓰기 없음. 운영 매장 29 의 PIN 은 배포 뒤 화면에서 사람이 정한다(설계 §7 그대로).
- 통과 표식은 이 판정 세션이 찍었다 — note 에 «이 일의 파일만 봤다» 고 적음.
