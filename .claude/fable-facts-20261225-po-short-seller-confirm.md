# 사실 자료 — 2단계: 판매자가 확인하면 금액이 줄어듦 (2026-12-25 · 팀원 Opus · 작업방 331e0ba3)

## Irene 답 원문
> ① 로 하되 셋으로 나눠: (가) 계정 있는 판매자(브랜드·푸드코트·가입 공급업체)는 판매자가 확인하면 금액이 줄어듦 — 확인 요청 알림을 판매자에게 보내기. (나) 재고는 금액 확인과 상관없이 실제 받은 수량대로 바로 반영. (다) 계정 없는 외부 공급업체는 매장이 «덜 받았다» 누르면 바로 금액 반영. 이미 결제·청구서 발행된 주문은 금액을 고치지 말고 차감(크레딧) 처리할지 Fable 로 확인해서 보고. 판매자가 답하지 않을 때 규칙은 따로 정할 테니 지금은 확인 대기 + 알림으로.

## 코드 사실
- 1단계(통과)와 그 뒤 721b9d22e «일부 배송 나누기»(D62)가 같은 파일에 있음. 설계 Ⅲ 는 D62 전에 쓴 것.
- 외부 업체(다): `buyerCloseShortBlock` 은 결제됨 / 대조됨 / 청구서 있음(HAS_INVOICE) 이면 막음. 그 밖은 바로 금액 반영(1단계).
- 판매자 정정 `correct-delivery`: 결제 전만. 청구서가 있으면 줄을 다시 쓰고(`tradeInvoiceRewrite`, 이력 modification_history) 정산서 합계가 따라감. 결제·결제 신고·취소된 청구서는 막음. 줄어든 만큼 판매자 재고를 되돌림(`restoreSellerStock`).
- 반품: 결제 전 = 청구서에 음수 줄(`poReturnDeduction`, returned_amount), 결제 후 = 돌려줄 돈 기록(`poRefund` addToPending → markSent → confirmReceived). 판정 `utils/poAmend.returnSettlement`(deduct/refund/막음). 2026-11-17 «Credit Note 는 더 만들지 않는다(같은 돈의 문서 두 장)».
- 반품 승인은 구매자 재고를 되돌림 — 덜 받은 양은 재고에 들어간 적 없음.
- 결제된 주문의 «열어 두기» 는 지금도 가능. 일부 배송 나누기는 결제된 주문을 막음.
- 청구서 줄: `tradeInvoiceLineAttrs` 의 «received + 덜 받음 = 받은 양으로 청구»(수령 뒤 청구서가 처음 나올 때). 브랜드 중 `invoice_trigger='on_confirmed'` 는 확정 때 청구서가 먼저 나옴.
- 자동 완료(auto-receive), 월 정산 `soaScheduler.BILLABLE_PO_STATUSES`(정산서 직전 청구서 채우기)가 `received`/그 전 상태를 읽음.

## 운영 숫자 (읽기 · 2026-12-25)
- 수령 가능한 주문: 외부 업체 125(모두 결제 0·청구서 0) · 브랜드 5(submitted 1 청구서 없음 · delivered 2 청구서 미결제 · delivered 1 결제됨 · partial_received 1 청구서 없음 = 479, 18개 모자람, RM 644.90). 가입 공급업체·푸드코트 0.
- 일부 받은 채 멈춘 주문 2: 245(외부, 1개), 479(브랜드, 18개).
- 받기까지 끝난 주문 260건 모두 청구서 있음.

## 기계적 제약
- 운영 쓰기·배포 금지 · 개발 데모 매장 38/39 · 메일은 개발에서 실제 고객에게 안 나감 · 🔒 인쇄·KDS 보호 파일 무접촉 · 마이그는 멱등 + registry · ENUM 은 expandEnum · 작업 폴더에 다른 방 미커밋 변경 있음(특히 `purchase-orders-crud.js` 8줄 · `health-check.js`).
