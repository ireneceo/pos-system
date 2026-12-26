# [사실 자료] Fable gate — 발주할 때 «이미 결제함»(받음 / 선금) (작업방 cd826493 · 2026-12-26)
Irene 원문: «발주할 때 결제도 하고 물건도 받았다고 표시하는 버튼이 있었어. 그런데 지금 없는데? 직원이 이미 결제를 하고 진행하는 경우도 있어. 선금.»
설계: `.claude/fable-design-20261226-po-prepaid.md`

## 바뀐 파일 (이 방 몫만 — 같은 파일에 다른 방 미커밋 변경이 섞여 있음)
백엔드: services/poPrepaid.js(새) · scripts/migrate-po-direct-claim-kind.js(새) · scripts/migrations.registry.json · models/PurchaseOrder.js(direct_claim_kind) · services/purchaseOrderService.js(submitDraftInTx beforeGate) · routes/purchase-orders-workflow.js(submit·mark-sent-external·pay·receive-and-pay·direct-purchase) · routes/purchase-orders-approval.js(approve·reject) · services/poNotifications.js · utils/notificationTemplates.js · locales/*/email.json(alreadyPaidValuePrepaid) · scripts/health-check.js(«계약 A1~A18» 블록)
프론트: ReceivePayModal.tsx · PurchaseOrderStagingPage.tsx · OwnerPoApprovalsPage.tsx · PurchaseOrderDetailPage.tsx(1곳) · purchaseOrders.json 4언어 · glossary.json
문서: PURCHASE_ORDER_SYSTEM.md §H-1-b · DECISIONS.md D64

## 설계에 없던 것 2개 (팀원이 더함)
1. `/mark-sent-external` — payment 가 있을 때만 발주 행을 잠근다. 이유: 이 라우트는 잠그지 않고 읽어, 동시에 두 번 부르면 둘 다 200 + 현금 출금 2행(고장주입 ⑨ 로 재현).
2. approve 가 선금 신고를 끝낸 뒤 신고 5칸을 비운다. 이유: 남아 있으면 결제를 되돌린 뒤 다시 승인 대기로 온 발주를 승인할 때 옛 신고로 또 결제가 적힌다. 받음 신고(kind NULL)는 예전 그대로 남긴다.

## 숫자
- 마이그 2회: 1회차 칸 추가 · 2회차 «이미 있음»
- health-check A1~A18: 9개 검사 전부 통과 · 기존 «승인결제» 8/8 · «신고 발주» 3/3 통과
- 고장주입 10/10 해당 계약 실패 확인(① 결제 제거 ② 신고 대신 바로 결제 ③ 받음 신고로 처리 ④ 정산 방식 검사 통과 ⑤ 날짜 오류 삼킴 ⑥ 반려가 kind 남김 ⑦ /pay 상태 차단 제거 ⑧ 결제일 전달 제거 ⑨ 잠금 제거 ⑩ 승인 뒤 신고 안 비움) · 원복 지문 일치
- i18n:verify 오류 0 · design-guard 신규 0 · print-guard 8/8 변경 없음 · migration-registry 통과

## 실브라우저 (dev · 새 번들 · console 오류 0) — 그림 /home/irene/.claude/jobs/cd826493/tmp/ (m38-prepaid · m38-390 · m38-done · m2-owner-prepaid · m2-owner-approve · m2-owner-after .png)
- 매장 38 관리자 1440: 라디오 2개 · 받았음=cash → 선금 고르면 bank_transfer · 저장 → 발주 152072 submitted/paid/받음 없음
- 매장 2 직원(승인 매장): 선금 → 152073 pending_approval/unpaid/prepaid · 상세 띠 문구 · 오너 줄 칩 «Already paid · Bank transfer» «Not received yet» · 승인 → submitted/paid/낸 사람 326(직원) · 공유 단추 보임 · «Approved and payment recorded» · 되돌리기 단추 없음
- 오너(매장 2): 라디오 0 · 152074 submitted/paid/낸 사람 289(오너)
- 390(ko): 가로 넘침 0
- 남긴 확인용 발주: 152070(매장 2 · 선금 신고 승인 대기) · 152072 · 152073 · 152074
- 있는 그대로: 외부(미가입) 업체 카드에서도 창 설명 줄은 «발주는 평소처럼 공급업체로 나갑니다»(설계 문구 그대로). 외부 업체는 시스템이 보내지 않고, 저장 뒤 알림이 «발주서는 발주 이력에서 공급업체에 보내세요» 라고 안내한다.
- 메일 4언어 문구 렌더 확인(실제 발송은 안 해 봄) · 판매자 화면(/pos/supplier/orders)은 «Pending · Paid» + Confirm·Reject 단추로 보임
- 인스펙션 신규 실패 1건 R-SC-011 = 매장 38 시험 상품 65274~65276(12-25 07:27 생성, 다른 방 4cdb8121 것 — 작업기록에 이미 적힘). 이 변경과 무관, 지우지 않음. verify-all 은 이것 때문에 전체 «실패» 로 끝난다.

## 전체 검사
- verify-all --full: 26 중 24 통과(타입 신규 0 · i18n · 인쇄 라우트 · 계약 · 권한 · 실브라우저 8역할 전수 840초 크래시 0). 실패 2 = 인스펙션 R-SC-011(다른 방 시험 상품) · health-check(개발 DB «Too many connections» 로 중간 종료)
- health-check 단독 재실행(서버 재시작 0 확인): 662/664. 남은 2건(«거울 백필 마이그» · «직원식 ④»)은 그 순간 Too many connections — 두 검사만 다시 돌린 결과는 아래
- 같은 시각 다른 방(331e0ba3)이 같은 폴더에서 일하는 중 · 그 사이 spec-follow 방이 health-check.js·brand-products.js 를 고침(이 방 파일 아님)
