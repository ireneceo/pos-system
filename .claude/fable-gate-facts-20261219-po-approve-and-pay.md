# Fable 게이트 사실 — 오너 «승인하면서 바로 결제» (2026-12-19 · 작업방 d27dfcb6) [Claude Code · Opus 구현]

설계: `.claude/fable-design-20261219-po-approve-and-pay.md` (Irene 질문 0) · 사실: `.claude/fable-facts-20261219-po-approve-and-pay.md`

## 이 방이 바꾼 파일 (다른 방 미커밋 변경은 별개 — `git diff` 는 아래 파일만 보면 됨)
- `dev-backend/routes/purchase-orders-approval.js` — approve `payment{}`(트랜잭션 전 수단 검사 · 안에서 신고 PAYMENT_NOT_ALLOWED → settlementModeForPo internal/monthly_soa 400 → 기존 승인 update → `recordPayment`) · pending-approval `settlement_mode`(쌍마다 1회 · 실패하면 null)·`payable_amount`(payableFrom) · revoke-approval `reverse_payment:true`(본인 결제만 · reversePayment → 기존 canRevokeApproval · err.statusCode 분기 추가)
- `dev-backend/services/purchaseOrderService.js` — `tradeIssuerOf(po)`(createTradeInvoice 의 issuer_type/issuer_id 식을 뽑아 둘이 같이 씀 · 동작 동일) · `settlementModeForPo(po)` export
- `dev-backend/scripts/health-check.js` — «승인결제 ·» 8건(P1~P14) 덧붙임만 (C7 계약 바로 뒤)
- `dev-frontend/src/pages/Owner/OwnerPoApprovalsPage.tsx` — 승인 창 «Record payment now»(기본 꺼짐 · 금액 payable_amount · 수단 기본 은행이체 · 결제일 미래 불가 · 메모 · 현금/개인금액 문구) · 월결제/직영 한 줄 · 승인 뒤 Paid 칩·안내·«Undo approval and payment»(ConfirmModal) · MULTIPLE_OPEN_SHIFTS 문구 · drawerSkipped 알림
- `dev-frontend/src/components/PurchaseOrders/ReceivePayModal.tsx` — `METHODS`·`DEFAULT_METHOD` 에 export 만
- `dev-frontend/public/locales/{en,ko,zh,ms}/purchaseOrders.json` — `ownerApprovals.pay.*` 10키(설계 표 그대로)
- `docs/PURCHASE_ORDER_SYSTEM.md` §G-8
- e2e: 새 `dev-frontend/e2e/po-approve-and-pay.spec.js` · 기존 `owner-po-approval-revoke.spec.js` 시험 쪽만 3곳(설치 안내 창 미리 닫기 · 다른 승인 완료 발주가 있어도 되게 «열기 전 개수» 비교 · 고정 1.2초 대기 → DB 폴링 · 글꼴 CORS 잡음 거름) — 단언 내용은 그대로
- 마이그·모델·인쇄/KDS 보호 파일 변경 0 · `recordPayment`/`reversePayment`/`canRevokeApproval`/`/pay`/`/refund-payment`/`requireBuyerRole` 본문 무변경

## 검증 숫자
- health-check `--grep="승인결제 ·"` 8/8 (P1·P14 / P2 / P3·P9(시프트 0 drawerSkipped + 임시 시프트 out→in) / P4·P5 / P6·P7 / P8 / P10·P13·P11 / P12)
- 고장주입 7종(백엔드 · 주입 → 실패 확인 → 원본 복사로 복원 · cmp 일치): ① recordPayment 호출 제거 → P2·P3·P4P5·P10 실패 4건 ② settlementModeForPo 항상 per_order → P6/P7 실패 ②b 직영 판정만 끔 → P6/P7 테스트 실패 ③ 결제 실패를 SAVEPOINT 로 삼킴 → P4·P5 실패 ④ 신고 차단 제거 → P8 실패 ⑤a 판정을 되돌리기 앞으로 → P3·P9 + P10 실패 ⑤b 뒤 판정 제거 → P10 실패 ⑥ 결제자 검사 제거 → P10/P11 실패
- 계약 결제조건 원래 값 복원 확인(계약 38 = "monthly_soa" 글자 그대로 — 원래 객체가 아닌 문자열이라 지금 판정은 per_order)
- e2e(빌드 뒤 · 실브라우저 · 데모 매장 2 오너): po-approve-and-pay 3건 ×3 = 9/9 · po-approval-paid-claim 3/3 ×3 · owner-po-approval-revoke 3/3 ×3(시험 쪽 수정 뒤)
- typecheck 두 파일 신규 0 · i18n:verify 오류 0 · design-guard 신규 0 · print-guard 8/8 · build:dev 성공(경고는 기존 다른 파일)
- verify-all --full: 25/26 통과(health-check 전체 · 인쇄 라우트 · 타입 기준선 · i18n 포함) · 마지막 mount sweep 은 아래 결과에 붙임
- 확인 못 함: 판매자 화면이 «확인 전인데 결제됨» 주문을 어떻게 보이는지(설계 §4-3 — 고치지 않음) · 운영 화면

## 남기는 확인용 데이터
- 데모 매장 2 승인 대기 발주 notes «Check: approve and pay» (e2e 끝 상태 = 승인 대기 · refunded · 금고 이동 없음)
