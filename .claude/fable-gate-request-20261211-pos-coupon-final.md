# Fable 재판정 요청 — POS 쿠폰 칸 (작업방 02d6b65c 가 ddfde401 이어받음 · 2026-12-11)

## Irene 원문
- (ddfde401) «쿠폰 하나 만들었는데 왜 거기 매장에서 검색하면 안뜨고 내가 하면 뜨는 거야??» · «등록한 쿠폰이 제대로 검색이 안되고 되고 다른게 지금 가장 큰 문제야»
- (ddfde401) Irene 가 붙여 준 문서 «수정 요청: POS 터미널 쿠폰 검색 목록이 안드로이드 태블릿에서 보이지 않음»(필수 4-1~4-5 · 선택 7-1~7-3)
- (이 방 02d6b65c) «쿠폰 사용문제 해결. 권한 있는 스탭이 쿠폰 검색하는게 안되고, 내가 스탭 핀번호로 하면 되고 그래. 이유가 뭐야? 샘이 푸드머천드 쿠폰을 사용할 수 있는건지 체크해»

## 사실
- 앞 판정: .claude/fable-verdict-20261211-pos-coupon-phone.md (PASS-with-changes · 「새로 들어온 줄」 조건 1~5)
- ddfde401 은 verify-all --full 뒤 Fable 최종 판정을 띄운 채 멈춤(판정서 없음). 이 방은 코드 변경 0 — 조사만.
- 현재 diff(쿠폰·배너·pos.json·새 파일 2개): /home/irene/.claude/jobs/02d6b65c/tmp/coupon-diff.patch
- 마지막 빌드 11:14:37 · POSTerminalPage 수정 11:13:08 · 그 뒤 src 변경 없음(번들 = 소스).
- verify-all --full 결과: /home/irene/.claude/jobs/ddfde401/tmp/verify4.log (22/25 · 실패 print-guard·health = POSTerminalPage 지문 · inspection = 개발DB R-SC-011)
- 실브라우저 결과: /home/irene/.claude/jobs/ddfde401/tmp/coupon7.out (+ 스크립트 coupon7.js) · 작업기록 .claude/session-state.md 맨 위 ddfde401 절
- 단위 시험 couponPick.test.ts 8/8 (이 방 11:5x 재실행)

## 운영 읽기 (이 방 · 읽기만)
- 매장 29 직원: users 80 r29:Sam(Staff · 활성 · PIN 있음 · 권한 access_pos·access_payment·access_void·…·marketing·reports) · 81 Shakil · 82 Yuki · 83 r29:kdine. 모자: 65 aidan RA · 23 gitconsulting RA.
- 쿠폰 19 FOODMERCHANT «Food Merchant Staff» 10% · 켜짐 · 기간·횟수 제한 없음 · target_type all · 주문유형 제한 없음 · usage_count 1(updatedAt 10:50:58 UTC).
- 서버 규칙: GET /api/coupons = 같은 매장 Staff 통과(userCanAccessRestaurant) · validate = 매장+코드만(역할·직원 권한 검사 없음).
- 운영 nginx 12-11 UTC (/api/coupons 전부):
  03:56 쿠폰 생성(113.211.116.245)
  202.185.223.185: 06:39 목록 200(579B) · 08:00:28 목록 200(579B) → 08:00:34 validate 404 · 08:01:24 validate 404
  113.211.116.245: 07:41 목록 200(579B) → 07:42·07:46 validate 200
  202.185.212.119: 10:49 목록 200 → validate 200 · 11:36:12 목록 200 → 11:36:26 200 · 11:36:42 404 · 11:36:47 404 · 11:36:55 200
  → 모든 기기 목록 응답 크기 579B 동일(쿠폰이 들어 있음). 404 는 validate 에서만. 같은 기기 30초 안에 200/404 가 섞임.
- 운영 화면(HEAD): 목록은 코드·이름 «포함» 으로 걸러 보여 주고, «적용»/Enter 는 친 글자 그대로 코드로 보냄.

## 판정 받을 것
gate(🔒 POSTerminalPage 비인쇄 줄 변경) 최종 판정 · 통과면 check-print-guard --bless 와 fable-gate pass 를 누가 어떻게 찍을지 · 선택 7-1/7-2(조사만 한 것) 처리 권고 · Irene 질문(이유 · 샘이 쓸 수 있나)에 대한 판단.
