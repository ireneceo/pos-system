# 사실 — POS 할인가 «RM / 13.50» 줄 갈라짐 (작업방 5096fd34 · 2026-12-31)
Irene 원문: «고쳐 줘» (AI 테스트 871b6e6a 발견). 할 일 글: «통화와 숫자가 한 덩어리로 붙고, 자리가 모자라면 금액 단위로만 줄이 바뀐다 … 가격 표시 자리만 고치고 인쇄 동작은 건드리지 않는다».
- 변경 파일(이 방 것만): dev-frontend/src/pages/POSTerminal/POSTerminalPage.tsx(2줄 · 🔒 보호 파일) · src/mobile/components/common/DiscountPrice.tsx · src/mobile/components/CartContents.tsx · 새 시험 e2e/discount-price-wrap.spec.js. 작업 폴더의 다른 M/?? 는 다른 방 것.
- 빌드 반영됨(build:dev 끝 코드 0). 화면 버전은 6.59 그대로(아직 운영에 안 나감).
- e2e 7건 × 3회 = 21/21 통과(POS 1280·390 × Image·Compact, 모바일 메뉴·상세·장바구니, 키오스크 세로·가로 · 칸 너비 60~260px 마다 측정). 고치기 전 번들에서 POS 1280 실패 확인, INJECT_OLD=1(옛 표시로 되돌림) 7/7 실패.
- 데모 38 의 price_rule 남은 것 0. 사진 /home/irene/.claude/jobs/5096fd34/shots/new
- print-guard: POSTerminalPage 1건 변경 감지(기준 미등록).
- 별개로 발견(안 고침): 메뉴를 눌러 상세로 가면 MenuContext 목록 변환이 original_price·discount 를 버려 할인 표시가 안 나옴(금액은 맞음).
- 제약: 운영 쓰기 금지 · 데모 매장 38 만.
