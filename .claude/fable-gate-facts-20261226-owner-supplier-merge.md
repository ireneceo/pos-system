# 게이트용 사실 — 오너 공급업체 합치기 · 매장 가격 수정 · 앞으로의 발주에만 (2026-12-26 · 작업방 4cd4615e)

앞 문서: 사실 `.claude/fable-facts-20261226-owner-supplier-merge.md` · 설계 `.claude/fable-design-20261226-owner-supplier-merge.md` · 최종 규칙 `docs/SUPPLIER_CONTRACT_SYSTEM.md` §H-5 · 결정 D67~D69

## Irene 원문(최종 · 앞 답보다 우선)
1) 가격 고정 먼저: 공급사 가격 수정은 앞으로의 발주에만. 지난 발주·입고·재고 원가는 당시 가격 그대로.
2) 합치기: 지난 기록 삭제하지 않고 한쪽 숨김, 발주·명세서·영수증·크레딧 노트의 공급사 연결만 옮김(매장·금액·날짜 그대로). 부분 입고는 합친 뒤에도 이어서. 재고 로트는 수량·원가 그대로 연결만. 연락처·결제 조건 다르면 합치기 화면에서 오너가 고름. 실행 전 미리보기(건수·충돌), 전부 성공 아니면 전부 취소. 운영 실행 직전 DB 백업.
3) 상품 자동 매칭은 이름+단위 모두 같을 때만. 단위 다르면 따로. 가격만 다르면 합치고 최근 입고가 사용.
4) 변경 기록 필수(누가·어느 매장에서·언제). 저장마다 팝업 대신 공유 공급사 화면에 한 줄 안내. 재확인은 30% 이상 오르내릴 때 «이전 → 새 가격».
5) 오너 알림(다른 매장에 영향 준 가격 변경) + «이전 가격으로 되돌리기» 버튼.
시험 ① 합친 뒤 두 매장 과거 발주·명세서 건수·합계 동일 ② 부분 입고 나머지·크레딧 노트 ③ 재고 수량·원가 그대로 ④ 단위 다른 동명 상품 안 합쳐짐 ⑤ 가격 수정 후 지난 발주 금액 그대로·새 발주만 ⑥ 매니저 계정으로 이름변경·삭제·끄기·상품삭제 막힘 ⑦ 29%/30% 경계·변경 기록·오너 알림·되돌리기 ⑧ 중간 실패 시 전부 취소, 두 번 실행해도 안전.
앞 답: ①A(오너 화면 합치기) ②B(상품 추가·가격 수정은 매장 관리자도 · 업체 이름·삭제·전체 끄기·상품 삭제는 오너만). 운영 자료는 배포 후 오너 화면에서 합치기.

## 바뀐 파일(이 방 것)
서버: services/supplierPriceEdit.js(새) · services/ownerSupplierMerge.js(새) · services/supplierMergeBackup.js(새) · services/costSync.js(onlyIfZero 옵션·주석) · routes/supplier-directory.js · routes/notification-settings.js(카테고리 shared_price_changed) · utils/notificationTemplates.js · locales/*/email.json · scripts/hc-owner-supplier-merge.js(새) · scripts/health-check.js(다른 방 변경 섞임) · scripts/inspection/suites/suppliers.js(S-SUP-005)
화면: pages/Suppliers/MergeSuppliersSection.tsx(새) · components/Suppliers/{PriceChangeConfirm,SharedPriceHistory}.tsx(새) · pages/Suppliers/{AllSuppliersView,AllSupplierProductsView}.tsx · pages/SupplierDirectory/SupplierProfilePage.tsx · locales/*/supplier.json
DB 구조 변경 없음. 🔒 보호파일 8개 접촉 없음(지문 8/8).

## 설계 판정문과 다르게 만든 것
- 상품 짝: 설계의 계보(source_product_id) 우선 → Irene 3) 이름+단위. 같은 이름+단위가 여럿일 때만 계보로 가름, 못 가르면 짝짓지 않고 옮김.
- 실패: 업체별 부분 성공 → 하나라도 막히면 전부 취소(409 MERGE_BLOCKED + 막힌 까닭).
- 연락처·배송·결제 충돌: 오너가 골라야 진행(400 CHOOSE_DETAILS).
- 실행 직전 자동 백업: 관련 표 15개 mysqldump → /var/www/backups/supplier-merge(0600 · 최근 20개). 실패하면 503, 합치지 않음. 운영에서 그 폴더에 쓸 수 있는지는 확인 못 함.
- 매장 수정 범위: 다른 매장이 쓰는 상품의 이름·SKU·단위·양은 403 SPEC_OWNER_ONLY. 켜짐/꺼짐은 무시.
- inventory_batches.supplier_id 는 옛 suppliers 표를 가리키는 FK → 로트 행은 안 건드리고 옛 suppliers.supplier_company_id 만 옮김.
- 가입(플랫폼) 공급업체의 가격 변경(routes/supplier-products.js)과 브랜드 상품 가격 변경은 전처럼 구매자 원가에 바로 전파된다 — 손대지 않음.
- 외부 공급업체 가격 수정은 공통 업체뿐 아니라 매장 자기 외부 업체에서도 원가를 바로 바꾸지 않는다(원가 0 인 재료만 채움).

## 측정
- health-check po 새 3건(①②③④⑧ / ⑧ 전부 취소·백업 실패 / ⑤⑥⑦) 통과.
- 고장주입 7가지 → 시험 실패로 잡힘: 원가 전파 켜기 · 30% 경계 «초과» 로 · 알림 대상 뒤집기 · 단위 비교 제거 · 최근 입고가 무시 · 청구서 발행자 안 옮김 · 실패 때 commit.
- 운영 8짝 예행(운영 상품 목록·단위·가격을 읽어 개발 데모 매장 38·39 + 임시 오너에 재현, 업체마다 재고아이템·발주 최대 8건: 입고/부분입고/제출/초안): 8/8 합쳐짐, 미리보기 = 실제 결과 7/7(나머지 1짝은 화면으로 실행), 발주 건수·합계·줄·재고 수량·원가 전후 동일. 합친 뒤 상품 수 38·2·6·40·13·79·4·66. 단위 다름 0, 가격 차이 KK Mart 4건. 운영 8짝의 연락처·주소·배송비·은행은 양쪽 다 비어 있음(두 업체만 order_schedule 2칸씩).
- 실브라우저(오너·매장 관리자 · 1280/820/390 · 4언어): 합치기·충돌 고르기·30% 확인·돌아가기·저장·기록·되돌리기 18/18, 페이지 오류 0(콘솔은 의도한 409 두 줄).
- 타입 검사 통과 · 디자인 신규 0 · i18n 오류 0 · 인스펙션 신규 0 · IDOR 신규 0.
- 개발 데모 오너(매장 2·3)에 확인용: Sample Merge Mart(안 합친 짝 57200·57201), Sample Shared Mart(합친 업체 57202 · 가격 기록 1).
- 전체 health-check 통과(225초). verify-all --full 의 역할별 화면 전수(mount sweep)는 이 문서를 쓰는 지금 도는 중.
- 고장주입 중 «매장이 보낸 is_active 무시» 1가지는 결과를 못 봄(출력 잘림) — sweep 이 끝난 뒤 다시 한다.
