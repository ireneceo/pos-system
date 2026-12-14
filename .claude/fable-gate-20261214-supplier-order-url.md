# Fable 게이트 판정 — 외부 공급업체 상품 «온라인 주문 링크» (supplier_products.order_url)

- 날짜: 2026-12-14 · 판정 주체: [Claude Code] Fable (게이트 검증 세션)
- 대상 기준: ③ DB 스키마·마이그 (`models/SupplierProduct.js` · `scripts/migrate-supplier-product-order-url.js`)
- Irene 원문: «외부공급업체 중 온라인발주를 받는 곳에는 상품주문링크 넣어야 하는데 이거 보완 가능해? Mak'Cik 여기에서 상품링크 넣어야 하거든 모든 레스토랑»

## 판정: PASS

## 1. diff 범위 대조 (설계 밖 변경 0)
이 작업 몫 파일만 읽음: 모델 1칸 · 마이그 1개 + 레지스트리 1줄 · `utils/orderUrl.js` · `routes/supplier-directory.js`(buildProductFields + 카탈로그 응답 1줄) · `utils/sellerProductIdentity.js`(발주 줄에 주소 부착) · 화면 5파일 · 번역 4언어 4키 · 테스트 1개.
- 새 표·새 목록·자동 복제 경로 없음 — 판매자 상품 행의 속성 1칸(`docs/TRADE_STRUCTURE.md` 위반 없음).
- 돈·수량·원가 식 무접촉. PUT 의 원가 전파 블록은 그대로.
- 권한 경계 무변경 — 기존 `loadOwnedExternalSupplier` 뒤에서만 쓰기.
- 🔒 인쇄·KDS 보호파일: `check-print-guard` 8/8 변경 없음(직접 실행).

## 2. 가드 스크립트 (직접 실행)
- `check-print-guard.js` → 변경 없음 8/8
- `check-sensitive-diff.js` → ③ 2건(위 두 파일)만 민감, 나머지 일반
- `jest tests/order-url.test.js` → 12/12
- 마이그 재실행 → `already exists — skip` · 칸 존재 YES · exit 0 (멱등)

## 3. 실호출 증명 (직접 — 데모 매장 38 시험 계정, [확인용] 외부 업체 15177, 만들고 지움)
팀원 검사가 `/p/croissant` 한 모양만 봤으므로 실제 쇼핑몰 주소 모양을 따로 확인했다.

| 넣은 값 | 결과 |
|---|---|
| `https://www.makcik.com/p/croissant` | 201 · 그대로 저장 |
| `…/product?id=12&variant=3` | 201 · 그대로 |
| `…/product/12#buy` | 201 · 그대로 |
| `…/products/butter--croissant` | 201 · 그대로 |
| `…/products/mak'cik-special` | 201 · 그대로 |
| `…/p?ref=a;b` | 201 · 그대로 |
| `javascript:alert(1)` | 400 |

- 의심했던 점: 전역 `sqlInjectionProtection` 이 `#`·`'`·`--` 를 막는 패턴을 갖고 있다 → 실측 결과 이 미들웨어는 `express.json()` 보다 앞(server.js 186 vs 252)이라 본문은 검사하지 않는다. 주소 저장에 영향 없음(위 표가 증명).
- 함수 단위 추가 탐침: `//evil.com/x` → `https://evil.com/x`(일반 링크) · 탭 섞은 `java\tscript:` → 거부 · `javascript://a.com/%0a…` → 거부 · `"` 포함 → `%22` 로 바뀜.
- 화면 쪽 두 번째 거름(`safeOrderUrl` — http/https 로 시작할 때만 href) + `rel="noopener noreferrer"` 확인.
- 수정 화면이 값을 지우는 길이 있는지: 수정 폼 3곳(`SupplierProfilePage` · `AllSupplierProductsView` · `RegisterExternalSupplierModal`)의 원본이 모두 `order_url` 을 실어 온다(디렉터리 상세 = 전 칸 · 상품 목록 = 전 칸 · 카탈로그 = 이번에 1줄 추가). 칸이 빠진 채 빈 값으로 덮어쓰는 길 없음.
- 브랜드가 외부 업체를 매장에 복사하는 길(`utils/supplierShare.js`)은 «빼는 칸 목록» 방식이라 새 칸이 복사본에 따라간다.
- 반증(고장주입)은 팀원 실행분 인정: 프로토콜 검사 끔 → 1건 실패 → 원복 12/12.

## 4. 배포 안전성
- 칸 추가만(NULL 허용 · 기본값 없음 · 백필 없음). 옛 코드는 이 칸을 모른 채 그대로 돈다 → 되돌리기 = 코드만 되돌리면 됨(칸은 남겨도 무해).
- 마이그는 레지스트리 `deploy` 목록 등록 · 성공/실패 모두 `process.exit`.
- ENUM 변경 없음.

## 확인 불가 / 남는 것 (PASS 를 막지 않음)
1. **실브라우저로 입력 칸에 넣고 링크를 눌러 보는 것은 아무도 안 했다**(스윕은 화면이 뜨는지만 봄). 보고 «확인할 곳» 에 그대로 적을 것.
2. `verify-all --full` 24/25 의 실패 1(deploy-ready = 배포 기록·화면 버전)은 배포 준비 단계 몫 — 팀원 보고 숫자를 인정, 재실행 안 함.
3. «모든 레스토랑» 풀이: 외부 업체는 매장마다 따로 등록되는 구조라 링크도 그 매장이 자기 상품에 넣는다. 운영 실측상 Mak'Cik 은 매장 10 한 곳·상품 1개(171)뿐이라 지금은 한 곳에 넣으면 끝. 값 입력은 매장(고객) 화면에서 한다 — 운영 DB 에 대신 넣지 않는다.
4. 사소: `makcik.com:8080/x` 처럼 «https:// 없이 포트만» 쓴 주소는 400(앞에 https:// 를 쓰면 됨). 고칠 필요 없다고 판단.
5. 통과 마커는 작업 폴더 전체 지문에 찍힌다. 다른 방 몫(SettingsPage · settings 번역 · AutoPrintFailureBanner · PRINT_RULES_MATRIX · 배포 기록)은 이 판정이 본 범위가 아니다 — 기계 분류상 민감 아님.
6. 내 탐침이 개발 DB 업체 15177 에 지워진(소프트삭제) «FG probe item» 6줄을 남겼다(화면에 안 보임).
