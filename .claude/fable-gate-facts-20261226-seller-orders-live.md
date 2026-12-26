# 사실 — 받은 주문이 밤에 안 보임 · 대표 아닌 브랜드 실시간 신호 (작업방 039778ac · 2026-12-26)

Irene 원문: «이거 레스토랑 오더에서 제대로 승인했는데. 왜 GIT Consulting 주문내역에 왜 안들어와? 주문이 들어와야 하는데 안들어와서 일을 할 수가 없어.» (PO-R29-20261226-002)

## 운영에서 읽은 것
- 발주 491: submitted · 판매자 brand 13 · submitted_at 2026-12-26 15:31:52Z(말레이시아 23:31). 계정 23(Brand General) 대표 brand_id=1, 소유 1·2·13.
- 15:34:37Z 목록 요청: `status=todo&from=2019-12-31T15:00:00.000Z&to=2026-12-26T14:59:59.999Z` → 끝이 말레이시아 23:00 이라 491 이 빠짐.
- 실시간 신호는 `seller_brand_13` 룸으로 나가는데 화면·사이드바는 대표 `seller_brand_1` 만 요청.

## 바꾼 것
- `dev-frontend/src/utils/timezone.ts` dayBoundsInTimezone(새 함수) · `IncomingOrdersView.tsx` periodParams(기간 경계 = 말레이시아 날짜, «All» 은 from/to 없음) · `fetchDedupe.ts` /seller-orders 캐시 제외
- `dev-backend/services/socketService.js` join-seller: 브랜드 룸을 인증 신원의 범위로 넓힘(Brand General = sellerScope.resolveBrandScopeIds, 모자 없는 Brand Manager = brandIdsForUser). 강제 모드의 기존 신원 검사는 그대로 앞에 있음.
- 다른 방의 미커밋 변경이 같은 작업트리에 많음 — 이 방 것은 위 4파일 + 시험 3파일(`tests/socket-seller-brand-rooms.test.js` · `timezone.dayBounds.test.ts` · `e2e/incoming-orders-late-night.spec.js`).
- 운영 SOCKET_AUTH_ENFORCE 값은 확인하지 않음(개발은 true).
