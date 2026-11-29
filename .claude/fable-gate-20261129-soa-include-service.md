# Fable 완료 검증(gate) — 별도로 넣은 청구서도 정산서(SOA)에 묶기 (2026-11-29)

> Irene 원문: «별도로 넣은 인보이스도 SOA로 묶여야 하는데 왜 안되는 거야? 확인 좀 해줘. 기능이 연결되지 않았어.»
> 설계: `.claude/fable-design-20261129-soa-include-service.md`
> 운영 서버·운영 DB 는 보지 않았다. 실호출은 데모 매장 38·39 만.

## 판정: 통과 (개발서버) — 게이트 안에서 빈틈 2개를 메운 뒤

운영 배포 전에 남은 일 1개: 설계 §4-5 운영 읽기(배포 방 몫 · 아래 «배포 전»).

## 1. 설계 범위 대조 (diff)

| 설계 | 구현 | 결과 |
|---|---|---|
| ① `utils/payViaSoa.js` 정의 한 곳(`soaBundleKind` · `manualBundleWhere` · 판정) | 그대로 · trade 검사가 먼저 · 공급업체는 trade 만 | 일치 |
| ② `soaScheduler.issueSoaForPair` 수집 | `[Op.or]` 두 갈래 · 거래 조건 글자 그대로 · 손 청구서는 brand/foodcourt→restaurant 일 때만 | 일치 |
| ③ `invoices-list` 메모 키 · `owner.js` 키 | 키에 묶음 종류 포함 | 일치 |
| ④ 묶인 손 청구서 잠금(PUT · PATCH status · DELETE) | `lockedInLiveSoa` — 거래 자식·정산서 자신은 해당 없음 | 일치 |
| ⑤ 판매자 Trade Invoices 목록 | brand·foodcourt 둘 다 | 일치 |
| ⑥ 화면 무변경 | 프론트 diff 0 | 일치 |
| ⑦ 문서 | `INVOICE_SYSTEM.md` §11-7 · `BG_FG_TRADE_BILLING.md` | 일치 |
| 건드리지 않는 것 | 인쇄 보호파일 8/8 변경 없음 · `soaChildSync`·연체기·공급업체 길 diff 0 | 일치 |

설계 밖 변경: 0 (아래 §3 의 두 건은 이 게이트가 넣은 것).

## 2. 내가 직접 돌린 것 (숫자)

- 팀원 실호출 스크립트 재실행: **26/26** · 원복 확인(남은 시험 청구서 0 · 매장 38 조건 null).
- 보충 실호출(`/tmp/fg/supp.js` · 팀원 스크립트에 없던 것): **12/12**
  - 푸드코트 발행자(44 → 매장 39): 목록 `pay_via_soa` true · 임대료(자동)는 false · 안 묶임 · 판매자 목록에 안 섞임
  - V5: 거래 청구서 0 · 손 청구서 1 뿐인 쌍에서 정산서 발행됨(총액 33 = 자식 합 33)
  - 실제 길: 매장이 정산서에 `submit-payment` → 손 자식 payment_submitted → 정산서 `confirm-payment` → 자식 paid · 상태 불일치 0
  - 원복: 남은 시험 0 · 조건 38·39 null · 기존 청구서 23건 상태·묶임 달라진 것 0
- 거래 수집 회귀(읽기): 15쌍 — 거래 목록 같음 14 · 손 청구서만 더해짐 1 · 이상 0.
- health-check 전체 **526/526** · `payment` 26/26 · print-guard **8/8** · 인스펙션 I-SOA-001·002 ✅(신규 실패 0, baseline 11 그대로).
- check-sensitive-diff: 게이트 대상(② invoices-crud · invoices-list · invoices-payment).
- verify-all: 아래 §5.

## 3. 게이트에서 찾아 메운 것 2건 (내가 고침 · 백엔드만 · 프론트 빌드 없음)

1. **발행자 화면에 «Unknown error»** — 설계 §3-⑥ 이 «안 뜨면 그때 고친다» 고 남긴 자리. 브랜드·푸드코트 청구서 화면의 수정·취소·삭제·받았음 실패 창은 응답의 `error` 글자만 읽는다(`BrandInvoicesPage.tsx:1298,1379,1396,1406` · Foodcourt 6곳). `in_soa` 응답엔 `message` 만 있어 «Failed to … : Unknown error» 로 뜨고, 정산서를 먼저 취소하라는 안내가 안 보였다.
   → `routes/invoices-crud.js` `IN_SOA_BODY` 에 같은 글의 `error` 칸 추가(1줄).
2. **묶인 자식만 따로 확인·반려되는 길** — 설계 §2-3 이 PUT·PATCH·DELETE 만 적어 빠진 자리(내 설계의 빈틈). 정산서가 제출돼 자식이 «제출됨» 이 된 상태에서 `POST /:id/confirm-payment`·`reject-payment` 를 자식에 직접 부르면 200 이었다(실측: 자식 paid · 정산서 payment_submitted). 그 뒤 정산서를 반려하면 낸 것으로 찍힌 금액이 정산서 총액에 남는다.
   → `routes/invoices-payment.js` 두 라우트에 `lockedInLiveSoa` → 400 `in_soa`(권한 검사 뒤). 실측 400·400, 자식·정산서 상태 그대로.
- 두 건 다 health-check `payment` «월 정산 매장의 손 청구서 …» 에 박음.
- 고장주입 2건: `error` 칸 제거 → ✗(«in_soa 응답에 화면이 읽는 error 글자 없음») / confirm 잠금 끔 → ✗(«묶인 자식 낱개 확인 200») → 원복(cmp 동일) → ✓.
- 문서 `INVOICE_SYSTEM.md` §11-7 «묶인 뒤» 줄에 반영.

## 4. 팀원이 설계와 다르게 한 것 — 판정

- **§4-4 «정산서 총액 = 자식 합 + additional_charges» 상시 검사를 안 넣음 → 수용.** 외부 공급업체 대조 줄·반품 차감으로 정상 차이가 나는지 확인 안 된 채 넣으면 오탐이 배포를 막는다. 이번 변경이 만들 수 있는 어긋남(§5-1 열어 둔 결제창)은 I-SOA-002 가 잡고, 발행 시점 총액은 V3·보충 S-A 가 실측했다.
- 팀원 V5 는 스크립트에 주석만 있고 실행이 없었다 → 보충 S-A 로 채움.

## 5. 확인 못 한 것 (감추지 않는다)

- **실브라우저 V10**(정산서 상세 «묶인 청구서» 표 · PDF · 판매자 배지): 안 돌림. 프론트 무변경이고 화면이 읽는 값(`pay_via_soa`·`parent_soa_invoice_id`·목록 행)은 API 로 확인했다. 화면 그림 자체는 «확인 못 함».
- 발행자 화면에서 새 `error` 글이 실제 창에 뜨는 모습: 코드 읽기 + API 응답으로만 확인.
- 오너 목록(`owner.js`)의 손 청구서 `pay_via_soa`: 데모 오너가 닿는 매장(2·3)에 맞는 쌍이 없어 실호출 못 함 — 같은 `payViaSoa` 를 그대로 부르는 코드만 확인.
- **운영 데이터 전부**(830 · 매장 28 조건 · 영향 건수).

## 6. 배포 전 (배포 방 몫 · 설계 §4-5 그대로 · SELECT 만)

1. 830: `type`=manual · `payer_type`=restaurant · `payer_id`=`restaurant_id`=28 · `issuer_id`=13 · `status`.
2. 매장 28: `brand_id`=13 · `brand_billing_terms.invoice_cycle`=monthly_soa.
3. 운영 전체에서 «월 정산 매장의 미납 손 청구서» 건수·합계 — 배포 순간 «Pay» → «Pay via SOA» 로 바뀌고 **다음 정산서에 지난 미납분까지 한 번에 들어간다**(`includeOlderUnbundled` 기본값). 숫자를 Irene 보고에 붙인다.
4. 그중 `payment_intent_id` 있음 + 미납 건수 — 0 이 아니면 그 건만 Fable 에 되묻는다(설계 §5-1).
- 마이그 0 · 프론트 0 · 롤백 = 백엔드 파일 되돌리기(이미 묶인 손 청구서는 정산서 취소로 풀린다).
- `releases/2026-11-29-roster-board.json` `verification.fable_note` 는 이 파일 경로로.

## 7. 남는 것 (이번 범위 밖 · 알림만)

- 거래 청구서 자식에도 §3-2 와 같은 «자식만 따로 확인» 길이 원래부터 있다(이번에 안 건드림 — 설계가 거래 쪽 묶인 뒤 동작을 무변경으로 정했다). I-SOA-002 가 생기면 잡는다.
- «제출됨» 상태의 정산서를 취소하면 풀린 손 자식이 «제출됨» 으로 남아 다음 정산서에 안 들어간다 — 발행자가 그 청구서를 반려(대기로)하면 들어간다. 거래 자식도 원래 같은 모양.
- 데모 브랜드 계정(22)은 브랜드 10·17 을 같이 갖는데 `checkConfirmPermission` 이 첫 브랜드만 본다 → 브랜드 17 정산서 `confirm-payment` 가 403(PATCH status 길은 통과). 설계 §5-4 와 같은 뿌리(다브랜드 계정) — 방 423086a0 쪽 일.
- 설계 §6-2 보고 2줄(자동 청구서는 따로 냄 · 이번 달 정산서엔 자동으로 안 끼워짐)은 그대로 Irene 보고에.
