# 사실 — 공급업체·푸드코트 상품 규격 수정이 연결·안 받은 발주로 따라가기 (작업방 b0aba802 · 2027-01-01)

## Irene 원문 · 맡긴 일
- 2026-12-26: «60g 기본으로 했는데 왜 20g으로 그냥 나오는 곳이 있는거야?» · «브랜드제너럴이 바꾸면 바뀌는 거 아니야?»
- 맡긴 일: services/sellerSpecFollow.js 를 routes/supplier-products.js · routes/foodcourt-products.js 수정에 브랜드와 같은 방식으로 연결. 사람이 맞춘 값·확정된 발주는 그대로. 시험을 두 판매자 종류로 넓히고 고장주입. Fable gate 1회.
- 하지 말 것: 이미 어긋난 운영 공급업체 연결 약 60줄 일괄 수정.

## 바뀐 파일 (git diff HEAD)
- dev-backend/routes/supplier-products.js · routes/foodcourt-products.js — 저장 트랜잭션 안에서 저장 전 linksFollowingSpec, 저장 후 followProductSpec
- dev-backend/routes/supplier-directory.js — PUT /external-suppliers/:id/products/:productId 에도 같은 연결. **맡긴 글에는 없던 세 번째 수정 주소**
- dev-backend/scripts/health-check.js — 시험 3건 추가
- services/sellerSpecFollow.js 는 안 바꿈

## 운영 읽기 (쓰기 없음)
- 켜진 supplier 연결 951줄: 전부 외부 공급업체(매장 등록 646 · 브랜드 등록 305). 가입 공급업체 0 · foodcourt 연결 0
- 살아 있는 상품의 938줄을 지금 규격식(linkConversionOf)과 대조: 같음(값 1 아님) 294 · 같음(값 1) 306 · 환산 불가 쌍 267 · 값 다름 71
- conversion_confirmed_at 이 찬 supplier 연결 0줄
- supplier 연결에서 나온, 받은 수량 0 인 발주 줄: submitted 840줄(139건) · pending_approval 4 · draft 1

## 관련 결정
- D67 외부 업체 가격 수정은 앞으로의 발주에만, 원가는 입고 때 · D78 어긋난 연결은 표시만, 자동 수정 없음 (docs/DECISIONS.md)
- 매장이 오너 공통 업체 상품의 규격을 바꾸는 것은 다른 매장이 쓰고 있으면 403 SPEC_OWNER_ONLY (supplier-directory.js)

## 코드에서 읽은 동작
- linksFollowingSpec 은 conversion_confirmed_at 을 보지 않는다(값이 같으면 따라감) — 브랜드도 같음
- product_id · brand_product_id 로 붙은 연결은 stockOf 가 null 이라 건너뜀 (운영 supplier: 메뉴 3 · 브랜드 상품 2)
- 상품 단위가 빈칸이면 linkConversionOf 는 {conv:1, compatible:true}. 외부 업체 수정은 unit 을 안 보내면 null 로 저장된다
- 공급업체 상품 저장은 커밋 뒤 costSync 로 원가를 다시 계산(기존 동작) · 푸드코트는 원가 전파 없음(기존 동작)
- 상품 행 잠금: 외부 업체 수정은 FOR UPDATE, 나머지 둘은 잠금 없음(기존 동작)

## 실측
- 고치기 전: 새 시험 3건 모두 빨강(재현) · 고친 뒤 4/4 통과
- 고장주입 4종 모두 잡힘: 세 라우트 호출 제거 → 3건 빨강 / 사람 값 구별 제거 → 4건 / 확정·일부 받은 발주 문지기 제거 → 4건 / 가입 공급업체에서 저장 뒤에 셈 → 그 1건
- 마이그레이션·화면 변경 없음 · 전체 기계 검사 결과: $CLAUDE_JOB_DIR/tmp/verify.log (/home/irene/.claude/jobs/b0aba802/tmp/verify.log)

## 2차 — 조건 2건 반영 (services/sellerSpecFollow.js · 시험 3건에 단계 추가)
- 조건 1: 저장 전 규격(following.before)과 비교해 주문 방식이 바뀌었거나 무게 주문의 단위가 바뀌면 연결만 따라가고 발주 줄은 그대로
- 추가: 발주 줄의 환산이 연결의 옛 값과 다르면 그 줄은 그대로. 무게로 담은 줄이 남은 채 팩으로 바뀌고 이어서 팩 규격을 또 고치는 경우(500 → 600 g)에 조건 1 만으로는 줄이 바뀌었다
- 조건 2: 저장 뒤 상품 단위가 빈칸이면 연결·발주 줄 모두 건너뜀
- 시험 단계: 빈칸 · 되돌림 · 팩→무게 g · 무게 g→kg · 무게→팩 500 g · 이어서 600 g (푸드코트는 주문 방식이 없어 앞 둘만). 4/4 통과
- 고장주입: 조건 1 문지기 제거 → 가입·외부 2건 빨강 / 빈 단위 검사 제거 → 3건 / 옛 값 비교 제거 → 2건
- 전체 health-check: 단독 실행 기록 /home/irene/.claude/jobs/b0aba802/tmp/health.log
