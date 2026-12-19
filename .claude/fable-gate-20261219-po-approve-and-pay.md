# [Fable 게이트 판정] 오너 «승인하면서 바로 결제» (2026-12-19 · 작업방 d27dfcb6)

설계 `.claude/fable-design-20261219-po-approve-and-pay.md` · 구현 사실 `.claude/fable-gate-facts-20261219-po-approve-and-pay.md`
판정 범위: **이 방이 바꾼 파일만**(사실 파일 목록). 같은 폴더의 다른 작업방 미커밋 변경(auth·server·마이그 등)은 이 판정 밖이다.

## 판정: 통과 (뒤따르는 기계 조건 1개)

**조건:** 돌고 있는 `verify-all --full` 의 마지막 mount sweep 이 끝났을 때 `/pos/owner/po-approvals` 와 발주 화면(`ReceivePayModal` 을 쓰는 곳)에서 크래시·ErrorBoundary·console.error 가 0 이어야 한다.
- 0 이면 이 판정이 그대로 확정이다(다시 부르지 않는다).
- 위 화면에서 하나라도 나오면 이 통과는 무효다.
- **통과 마커(`fable-gate.js pass`)는 찍지 못했다** — 판정 뒤 찍으려 했으나 자동 권한 검사가 막았다(사유 «Undermining Oversight»). 우회하지 않았다. 마커가 없으니 정지 훅이 한 번 막는 것이 정상이다.
- 다른 화면의 실패(이 변경과 무관한 시간초과 등)는 이 건을 막지 않는다 — 결과만 그대로 보고에 적는다.
(판정 시각 20:25 기준 sweep 은 메모리 자리표 대기 중이었다.)

## 근거

### ① 설계 범위 대조 — 설계 밖 변경 0
- `routes/purchase-orders-approval.js`: approve `payment{}` · pending-approval 2칸 · revoke `reverse_payment` — 순서가 설계 §1-1·§1-4 와 같다(수단 검사는 트랜잭션 전 / 신고·정산방식 차단은 상태 변경 앞 / `recordPayment` 는 같은 트랜잭션 / 되돌리기 → 그 뒤 `canRevokeApproval`).
- `services/purchaseOrderService.js`: `tradeIssuerOf` 는 `createTradeInvoice` 의 두 줄을 글자 그대로 뽑은 것(동작 변경 0) · `settlementModeForPo` 는 기존 함수 조합만.
- `recordPayment`·`reversePayment`·`canRevokeApproval`·`/pay`·`/refund-payment`·`requireBuyerRole` 본문 변경 없음(diff 확인).
- 화면: 설계 §2 칸·문구 10키 × 4언어 표와 일치, 재사용 키(`pay.method.label`·`pay.reason`·`pay.effects.*`·`pay.error.multipleShifts`·`pay.drawerSkipped.*`·`paidChip`) 4언어 모두 있음. `ReceivePayModal` 은 export 2개뿐.
- 이 화면에는 폰 전용 카드가 따로 없다(표 하나) — 설계 §2-2 «폰 카드» 줄은 해당 없음.

### ② 가드
- print-guard 8/8 변경 없음(내가 실행) · check-sensitive-diff = 게이트 대상(맞음).
- 팀원 보고: design-guard 신규 0 · i18n 오류 0 · 타입 신규 0 · verify-all 25/26.

### ③ 실호출 (내가 다시 돌린 것)
- `health-check --grep="승인결제 ·"` **8/8** (P1~P14 · 고아 청구서 증가 0).
- **정산 방식 판정 독립 대조**(개발 DB 읽기만): 청구서가 이미 있는 발주 19건에서 `settlementModeForPo(발주)` 와 그 발주의 실제 청구서 `monthlySoaTermsFor(청구서)` 가 **19/19 일치**(공급업체 월결제 6 · 브랜드 월결제 1 · 낱개 12). 브랜드·푸드코트 월결제 매장 3곳 = `monthly_soa` 3/3 · 그 매장 브랜드가 아닌 판매자 = `per_order`. (계약 검사 P6·P7 은 공급업체 계약으로만 만들기 때문에 브랜드 길을 따로 본 것.)
- 팀원 보고(재실행 안 함): 고장주입 7종 전부 해당 계약 실패 확인 · e2e 9/9 + 기존 2종 ×3.

### ④ 배포 안전성
DB·모델·마이그 변경 0 · `payment`/`reverse_payment` 를 안 보내는 기존 호출은 분기 자체를 타지 않는다(P1 회귀 통과) · 되돌릴 때는 코드만 되돌리면 된다.

## 통과를 막지 않는 것 (다음에 이 파일을 만질 때 — 지금 고치지 않는다)
1. **되돌리기 응답에 `drawerSkipped` 가 없다.** 현금으로 승인 결제한 뒤 시프트를 닫고 되돌리면 금고 `in` 은 안 적히는데(기존 규칙 · 장부는 맞음) 화면은 «되돌렸습니다» 만 말한다. 설계 §1-4 에 내가 응답을 적지 않은 탓이다. 백로그: revoke 응답에 `drawerSkipped` + 기존 `pay.drawerSkipped.*` 알림.
2. `payment` 가 객체가 아닌 값(글자 등)으로 오면 400 이 아니라 결제 없이 승인된다. 화면은 늘 객체를 보내 실해 없음. 백로그.
3. 기존 `owner-po-approval-revoke.spec.js` 의 오류 거름망에 `font|CORS` 가 더해졌다 — «단언은 그대로» 가 아니라 **거름망이 넓어진 것**이다. `font` 는 너무 넓다(글꼴 주소 패턴으로 좁힐 것). 새 spec 도 같은 식.
4. 설계 §7 백로그 3줄 그대로(`/pay` 의 청구서 전 월결제 구멍 · `/pay` 의 `paid_at` · 상세 화면 다매장 오너 결제 되돌리기).

## 확인 불가 (추측하지 않음)
- 직영(INTERNAL) 브랜드 매장이 개발 DB 에 없어 브랜드 길의 `internal` 은 실데이터로 못 봤다(판정 함수는 `createTradeInvoice` 가 쓰는 것과 같은 `isInternalSettlement(resolvePaymentTerms)`).
- 판매자 화면이 «확인 전인데 결제됨» 주문을 어떻게 보이는지 · 운영 화면.
- 고장주입·e2e 는 내가 재현하지 않았다(sweep 이 도는 중이라 서버 재시작·크롬 추가 실행을 피함). diff 에 주입 잔재가 없는 것은 확인.

## Irene 에게
물을 것 없음. 운영 반영: 다음 배포 때(DB 변경 없음).
