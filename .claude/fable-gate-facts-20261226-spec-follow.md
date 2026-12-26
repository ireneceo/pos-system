# 사실 자료 — 브랜드 상품 규격 변경이 연결·발주로 따라가기 (작업방 01f2179c · 2026-12-26)

Irene 원문: «GIT consulting에서 수정을 60g 기본으로 했는데 왜 20g으로 그냥 나오는 곳이 있는거야? 이거 확인해봐. 브랜드제너럴이 바꿔면 바뀌는 거 암ㅈ아?» (매장 29 재료 화면 · Seafood «1 pack = 20 g · RM 1.67/pack», Beef 는 60 g)

## 원인(운영 읽기)
- 상품 #270·#271 과 거울 재료 #1933·#1934 는 60 g, 연결 #2205·#2206 의 unit_conversion 은 20 그대로. 갱신하는 코드가 없었다.
- 화면은 공급처 1곳이면 연결값, 2곳이면 재료 규격을 보여 줘 Seafood 만 20 으로 보임.
- 발주 PO-R29-20261225-001(submitted · 안 받음) 두 줄 10 pack 도 20 g · 환산 20.

## 바꾼 것 (이 방 것만 — 작업 폴더에 다른 방 미커밋 많음)
- 새 `dev-backend/services/sellerSpecFollow.js`
- `dev-backend/routes/brand-products.js` PUT 상품 수정에 두 줄 호출(고치기 전 linksFollowingSpec · 거울 동기화 뒤 followProductSpec)
- 새 `dev-backend/scripts/migrate-source-link-conversion-20261226.js` (deploy 등록 · 멱등)
- `scripts/health-check.js` 시험 1개(«상품 규격 20 g → 60 g») · `docs/TRADE_STRUCTURE.md` 한 줄

## 배포 때 바뀔 운영 연결(예상 5)
#2205·#2206 20→60 · #1269 K-Chili 1000→1(재고 kg) · #1272 K-Bulgogi 100g 1000→100 · #1449 K-Kimchi Sauce 1→1000(재고 g). 뒤 셋은 열린 발주 없음. 다섯 모두 conversion_confirmed_at NULL · buyer NULL.
매장 8 현재고(K-Chili 2000 kg = 1 kg 두 번 수령 · K-Bulgogi 11850 g)는 안 건드림.

## 자체 검증
- 새 시험 통과 · 고장주입 5/5 실패 확인(연결 안 고침·사람 값 덮음·발주 줄 안 고침·확정 발주 고침·확인 값 덮음)
- 정리 스크립트: 개발에서 옛 값 재현 → 드라이런 롤백 → 적용 20→60 → 재실행 0
- 실브라우저: 매장 38 재료 화면 «1 pack = 60 g · RM 5.00 / pack» · 발주 152714 줄 60 g
- health-check inventory 181/182(새 시험의 준비 코드 오류 1 → 고쳐 통과) · security 159/160(동시 실행 간섭 · 단독 통과) · jest 937/938(store-cost-base-quantity ③ — 이 변경과 무관한 커밋된 파일, 옛 평균 기준)
- print-guard 8/8

## 안 한 것
- 공급업체·푸드코트 상품 수정은 같은 처리를 안 붙임(운영에 규격과 환산이 다른 공급업체 연결 약 60줄)
- 매장 자기 재료 연결 #1405(매장 10 쌀 10 kg ↔ 환산 1000)
