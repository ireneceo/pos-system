# [Fable 게이트] 오너 승인 화면 «이미 결제함» 신고 — 판정 PASS (2026-11-30)

> Irene 원문: «주문을 넣는 사람이 결제를 했다고 표시해서 넣으면 승인할 때 알아야 해. 정보 나오게 할 수 없어? https://purplehere.com/pos/owner/po-approvals»
> 설계: `.claude/fable-design-20261130-po-approval-paid-flag.md` · 대상: 돈(발주 결제·재고) + 운영 DB 칸 4개
> 개발서버만. 운영 DB·배포 무접촉.

## 판정: PASS

## ① 설계 범위 대조 (`git diff HEAD` + 신규 4파일 직접 읽음)
- 바뀐 파일은 설계 §4 목록 안. 설계 밖 변경 0.
- `recordPayment`·`reversePayment`·`applySubmitGate`·`RECEIVABLE_STATUSES`·`/pay`·판매자 숨김·승인취소 — diff 없음(§2-5 그대로).
- 신고 넣기: 수단 검증이 트랜잭션 앞 · 신고 칸만 적고 받음·결제 호출 없음 · 커밋 뒤 오너 통지만(판매자 통지·`seller-order-created` 없음).
- 승인: 같은 트랜잭션에서 `completeDirectPurchase`(신고자·신고 시각·메모) · 실패 시 전체 롤백 + 코드·문구 전달.
- 승인 뒤 통지 묶음(검사 없음 → 코드 대조): `fireBuyerReceivedNotification`·`issueTradeInvoiceAfterCommit`·`seller-order-created`·`fireOwnerApprovalResultNotification` 만. `fireSellerSubmitted`·`fireBuyerConfirm` 은 신고 분기에서 안 불림 — 설계와 일치.
- 반려: 신고 4칸 NULL. 승인취소: 신고 승인 뒤는 paid·received 라 `canRevokeApproval` 이 막음(기존 규칙).
- 받음·결제 복제 없음: 두 라우트가 `services/poDirectPurchase.completeDirectPurchase` 하나를 부름.

## ② 가드 (내가 실행)
- `check-print-guard`: 8/8 변경 없음.
- `check-migration-registry`: 미분류·유령·중복 0.
- `check-sensitive-diff`: 기준 ②③ 접촉 = 게이트 대상(정상 판정).
- 마이그 2회차: 4칸 모두 «이미 있음» — 멱등. 칸은 전부 NULL 허용 · ENUM 아님(parity 게이트 무관).

## ③ 실호출·실브라우저 (내가 실행)
- `health-check --category=inventory`: 136/136 통과(신규 C2·C3 / C4 / C5 / C6 / C7 포함, 기존 C1·승인 OFF 직접구매 통과).
- e2e `po-approval-paid-claim` (설정 파일 지정): 3/3 통과 — 직원 Receive + pay → 확인 창 → 승인 대기 / 오너 화면 칩·이름·승인 창 문구 / 390px 가로 밀림 0 · console.error 0.
  (처음 두 번은 내가 설정 파일 없이 불러 주소 오류로 실패 — 코드 문제 아님. 그 실행들이 만든 초안은 지워진 상태, 살아 있는 것은 1건.)
- 빌드 신선도: 빌드 11:39 > 프론트 소스 마지막 수정 11:36 · 번들에 `send_for_approval` · 빌드 locales 4언어에 `approveConfirmClaim`.
- 오너 메일 렌더 4언어: 신고 줄 출력 · 이름에 넣은 `<img …>` 이스케이프됨 · 신고 없으면 줄 없음.
- 고장주입: 팀원 3건(승인 때 마무리 끔 → C4·C7 실패 / 반려 지우기 제거 → C5 실패 / 신고 때 바로 결제 → C2·C4·C5·C7 실패). 내가 다시 주입하지는 않음 — 계약 단언을 읽어 그 주입에서 실패할 수밖에 없는 식임을 확인.

## ④ 배포 안전성
- 마이그 `migrate-po-direct-claim.js` = `deploy` 등록 · 칸 추가만 · 백필 없음. 칸이 NULL 인 기존 발주는 예전 길 그대로.
- 롤백: 코드만 되돌리면 됨(남는 칸은 무해).

## 확인 불가 (그대로 적는다)
- 현금 신고를 승인할 때 열린 시프트 출금 줄 — 실호출 없음. `recordPayment` 본문 무변경 + 수단은 그대로 전달이라 코드 대조만.
- 실제 오너 메일 수신 모양(렌더 함수만) · 운영 DB.
- 설계 C8(승인 불필요 매장 **+ 플래그**): 기존 계약은 플래그 없이 부른다. 코드상 플래그는 승인 필요 분기에서만 읽혀 결과가 같음 — 실호출 없음.
- 데모 매장 2 의 승인 예외 규칙 유실 여부: 작업기록 1711행은 시험 규칙을 «매장 3 id 23» 하나로만 적고 있고 그 행은 그대로 있음. 매장 2 에 규칙이 있었다는 기록은 없음. 덤프가 없어 단정은 못 함.

## 지적 (막지 않음 — 뒷일)
1. 계약 C8 에 `send_for_approval:true` 를 실어 한 번 부르는 줄 추가(설계 표 그대로).
2. 신고 발주 승인 응답의 `drawerSkipped`(현금인데 열린 시프트 없음)를 오너 화면이 안 알린다 — 직접 구매 화면은 알린다. 설계에 없던 것(설계 누락)이라 이번 범위 아님, 백로그.
3. 정기 발주에서 나온 발주가 반려 → 초안 → 신고 → 승인되면 `notePlaced` 가 안 불린다 — 드문 길, 백로그.
4. `/pay` 가 승인 대기를 안 막는 것(설계 §2-5 백로그) — 신고 발주에 누가 API 로 먼저 결제하면 승인이 409 로 막힌다. 화면은 숨김.
5. 확인용 발주 번호가 바뀜: 데모 매장 2 승인 대기 신고 발주는 지금 id 94258(93783 은 내 재실행 때 반려·삭제됨).
6. SW 버전은 이 diff 에 없음 — /개발완료 때 올리면 지문이 바뀐다(코드 무변경 확인 후 표시 재등록).
