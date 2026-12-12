# 판매자 «한 번에 배송완료» — Fable 완료 검증(gate) 판정

- 판정: **PASS** · 2026-12-12 · Fable (gate 1회)
- 설계: `.claude/fable-design-20261212-seller-delivery-one-step.md`
- 범위: 이 작업방(판매자 배송·할 일·결제 보기) 변경만. 같은 트리의 직원 식대(4fc0e384) 변경은 2026-12-11 21:25 에 따로 PASS(2차) 받았고, 그 뒤 고쳐진 파일은 전부 이 방 것임을 파일 시각으로 확인(식대 파일 마지막 수정 12-11 20:54 이전 · 이 방 파일 12-12 05:32 이후).

## 1. 설계 대조 (diff 를 직접 읽음)

| 설계 | 구현 | 결과 |
|---|---|---|
| §3-1 `/ship` 전량 → `delivered` + `delivered` 이력 1개, 일부 → `shipped`, 수령 뒤 상태는 뒤로 안 감 | `becomesDelivered = unshippedAfter===0 && status∈{confirmed,shipped}` · 재고 차감·줄 발송·잠금 코드 무변경 | 일치 |
| §3-1 청구서 = `/deliver` 와 같은 한 줄, 커밋 뒤 | `issueTradeInvoiceAfterCommit(po,{when:'delivered'})` — `purchaseOrderService.js` 무접촉 | 일치 |
| §3-1 메일 한 통 · 공용 함수 | `sendDeliveredMail` 한 곳, `/ship` 은 보낸 뒤 `return` (발송 메일과 동시에 못 나감) | 일치 |
| §3-3 기한 = max(배송완료, 도착 예정일)+72h · 14일 상한 | `etaOf`·`autoReceiveDeadlineOf` 한 곳 | 일치 |
| §5 «할 일» 조건 서버 한 곳 · 통계는 같은 함수 | `sellerTodoCond` · `/stats` 가 `sellerVisibleWhere(…,'todo')` 로 셈 | 일치 |
| §5-4 `orders_to_ship` = confirmed+shipped · 링크 탭 인자 없음 | 일치 | 일치 |
| §6 `payment_mode` · `collect_mode` · «받을 돈» 보기 · 링크 권한 가림 | `attachPaymentMode`(resolvePaymentTerms 재사용) · `collectModeOf`/`monthlyTermsOfRestaurant`(기계적 추출) · `canAccessRoute` | 일치 |
| §8 건드리지 않는 것 | 🔒 print-guard 8/8 변경 없음(직접 실행) · 마이그레이션·ENUM 없음 · 구매자 화면·수령 경로 무변경 | 일치 |

설계 밖 변경: 없음. (배송 창 제목·확인 버튼이 «배송정보 수정» 모드에서 «Edit tracking»/«Save» 로 나오게 한 것은 §4 창 글자 변경의 자연스러운 뒤처리로 받아들임.)

## 2. 내가 직접 돌린 것 (보고 숫자를 믿지 않고 재실행)

- `check-print-guard` 8/8 변경 없음.
- jest `po-auto-receive-deadline` + `seller-visibility` 18/18.
- health-check 실호출(데모 매장): H2 · H3·H4 · H5 · H6 · H7 · AC1(청구서 1장·구매자가 뒤에 받아도 같은 1장) · AC2·AC5(71h 0건·73h 완료·재고·멱등) · «할 일 숫자 = 목적지 화면 숫자»(H8) — 전부 통과.
- **H6 이 안 덮는 가지(반품 신청·환불 대기)** 를 개발 DB 실데이터로 확인: 반품 신청 걸린 `received` 2건(46664·86085)·환불 대기 1건(86084) 모두 «할 일» 조건에 들어옴. 브랜드 17 «할 일» 구성 = submitted 3·confirmed 2·오너 승인 대기 1·received 2(반품·환불) — `delivered`·깨끗한 `received` 0.
- 실브라우저 e2e `seller-one-step-delivery` 1440·390 — 내가 1회 다시 돌려 2/2 통과. 끝난 뒤 매장 38 결제조건 원복(null)·오늘 만든 시험 주문 0건 확인.
- 빌드 신선도: `dev-frontend-build/index.html`(06:00) 보다 새 화면 소스·번역 파일 0개.
- 번역: 새 키 16+3개 4언어 전부 있음.
- 택배 웹훅이 `delivered` 주문을 `in_transit` 으로 되돌리는지: `isStatusProgression` 이 막음(코드 확인).

## 3. 보고된 실패 3종 — 이번 변경과 무관함을 확인

- jest `store-cost-base-quantity ③`(29.9 기대·31.9): 부르는 `purchaseOrderReceive.js` 는 이번 diff 0줄. 내가 다시 돌려도 같은 값. 이번 방과 무관 — 따로 정리할 일(테스트 기대값과 현재 원가 규칙 불일치).
- e2e `seller-cancel-refund` 판매자 3건: 확인용 주문 86082 가 **2026-11-26 자동 완료**(이력 `auto_receive`)되고 그 뒤 결제됨 → «Cancel order» 비활성이 정상. 픽스처가 낡은 것.
- e2e `seller-hold` 390: 폰 폭이 카드 목록으로 바뀐(11-30) 뒤 스펙이 `tr` 을 찾는 문제. 1440 통과.

## 4. 확인 못 한 것 (감추지 않음)

- 구매자 메일 «1통»: 메일 기록 표가 없어 구현자의 pm2 로그 관측 + 내 코드 확인(보낸 뒤 `return`)까지. 실제 메일함 수신·본문 모양은 확인 불가.
- `verify-all --full`·mount sweep 은 내가 다시 돌리지 않음(보고 24/25 · 실패 1 = 배포 기록 파일 없음 — 배포 준비 칸 몫). 빌드 뒤 소스 변경 0 은 확인.
- 고장주입 9건은 구현자 보고(내가 다시 깨뜨리지 않음). 내가 재실행한 통과 결과와 모순 없음.

## 5. 남기는 것 (막지 않음)

1. health-check H6 에 «반품 신청·환불 대기 주문이 할 일에 든다» 단정이 없다(설계 §9-2 H6 에는 있었음). 오늘은 실데이터로 확인했으니 다음 판매 주문 작업 때 묶어서 추가한다 — 지금 고치면 지문이 바뀌어 이 판정이 무효가 되므로 이번엔 손대지 않는다.
2. «결제 관리 →» 가 일반 링크(`<a href>`)라 화면 전체가 다시 열린다. 동작은 맞음. 다음 화면 손볼 때 앱 안 이동으로.
3. 낡은 확인용 주문(CANCEL)·`seller-hold` 390 스펙·`store-cost-base-quantity ③` 은 각각 따로 정리.
4. 운영에 옛 `shipped` 주문 2건(브랜드 13·브랜드 2 각 1건) — 배포 뒤 «할 일» 에 «배송완료» 버튼으로 남고 한 번씩 누르면 끝난다(설계 §3-2 대로 일괄 전환 안 함).

## 6. 배포 안전성

마이그레이션 없음 · 새 상태 없음 · 되돌리기 = 코드 되돌리기(이미 `delivered` 가 된 주문은 정상 상태). SW 버전은 배포 준비 칸에서. 운영 반영: 다음 배포 때.
