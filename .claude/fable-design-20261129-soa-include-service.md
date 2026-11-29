# Fable 설계 — 별도로 넣은 청구서도 정산서(SOA)에 묶기 (2026-11-29)

> Irene 원문: «별도로 넣은 인보이스도 SOA로 묶여야 하는데 왜 안되는 거야? 확인 좀 해줘. 기능이 연결되지 않았어.»
> 대상 화면(운영): INV-BR13261128001 · Service · RM 1,398.93 → «Pay» / TRD-BRD13-20261125-001 · Trade → «Pay via SOA»
> 이 문서는 설계만이다. 코드는 고치지 않았다. 운영 서버·운영 DB 는 보지 않았다(개발 DB 읽기만).

## 0. 결론

- **원인**: 결함이 아니라 **처음부터 만들지 않은 연결**이다. 정산서는 «발주에서 나온 거래 청구서(trade)» 만 묶도록 지어졌고, 손으로 넣는 청구서(service 등)는 판정·수집 어디에도 들어 있지 않다. 그래서 같은 매장·같은 브랜드인데 한 줄은 «Pay via SOA», 한 줄은 «Pay» 가 뜬다.
- **고칠 방향**: «정산서에 들어가는 청구서» 의 정의를 한 곳(`utils/payViaSoa.js`)에서 넓힌다 — **거래 청구서 + 브랜드·푸드코트가 손으로 넣은 청구서**. 판정(Pay 숨김·서버 결제 차단)과 수집(정산서 발행)이 같은 정의를 쓴다.
- **Irene 에게 물을 것: 없음.** (§6 에 근거. 보고에 알릴 것 2줄은 §6-2)
- **크기**: 백엔드 5파일 + 문서 2. 화면 코드는 바꿀 것이 없다(화면은 이미 `payViaSoa`·`parentSoaInvoiceId` 값만 보고 그린다 — §3). DB 구조 변경 0 · 마이그 0.
- **돈이 걸린 변경**(결제 차단·정산서 합계) → 구현 뒤 **Fable 완료 검증 1회** 대상(`gate`).

## 1. 실측한 사실 (설계 근거)

| # | 사실 | 근거 |
|---|---|---|
| 1 | 손으로 넣는 청구서는 `type:'manual'` · `status:'draft'` · `payer_type:'restaurant'` · `payer_id = restaurant_id = 매장 번호` · `issuer_type:'brand'` 로 만들어진다 | `dev-frontend/src/pages/BrandGeneral/BrandInvoicesPage.tsx:1337-1349` · 개발 DB 실측(INV-BR10261128003~012 전부 이 모양) |
| 2 | 발주 청구서는 `type:'automatic'` · `invoice_category:'trade'` | `services/purchaseOrderService.js:274` |
| 3 | 브랜드·푸드코트가 매장에 내는 **자동** 청구서가 따로 있다: `brand_plan`(요금제) · `foodcourt_plan` · `rent`(임대료) — 전부 `type:'automatic'` | `routes/brands-plans.js:1000-1004` · `routes/foodcourts-plans.js:819` · `services/rentBilling.js:101` |
| 4 | 카테고리는 표(`invoice_categories`)라 늘어난다 — 지금 service · consulting · hardware · training · others · trade · rent. 발행자가 새로 만들 수도 있다(`POST /api/invoices/categories`) | 개발 DB 실측 · `routes/invoices-crud.js:46` |
| 5 | 정산서 상태 연동(`soaChildSync`) · 정산서 취소 때 풀기 · 연체 건너뛰기 · 정산서 결제 → 자식 결제됨은 **카테고리를 안 본다**(`parent_soa_invoice_id` 만 봄) | `services/soaChildSync.js:27` · `routes/invoices-crud.js:678,760` · `services/invoiceOverdueScheduler.js:49` |
| 6 | 화면 3곳(매장·오너·브랜드 청구서)의 «Pay 숨김 / Pay via SOA» 와 정산서 상세의 «묶인 청구서 표» 도 카테고리를 안 본다 | `InvoicesPage.tsx:850,1328,1348,1659-1683` · `OwnerInvoicesPage.tsx:460,1084,1104` · `BrandInvoicesPage.tsx:799,1417-1420` |
| 7 | 손으로 넣은 청구서는 발행자가 `PUT /:id`(금액 수정) · `PATCH /:id/status`(paid·cancelled·draft) · `DELETE /:id` 를 할 수 있다. 묶인 뒤에 이걸 하면 **정산서 합계가 따라가지 않는다**(따라가는 장치 `followChildToSoa` 는 발주 대조 길에만 붙어 있다) | `routes/invoices-crud.js:302,615,718` · `services/reconcileInvoiceSync.js:203` |
| 8 | `issueSoaForPair` 의 수집 조건은 `status NOT IN (paid, cancelled)` — 거래 청구서에는 없던 `draft` 가 손 청구서에는 있다 | `services/soaScheduler.js:193-204` |
| 9 | 직영(INTERNAL) 매장은 조건 저장 때 `invoice_cycle:'immediate'` 로 고정된다 → 이번 변경에 걸리지 않는다 | `utils/paymentTerms.js:105-116` |
| 10 | `soa/current` 3개(brand·foodcourt·purchase-invoices)는 화면에서 부르지 않는다(«B1 재설계» 때 제거). `remind` 도 화면 호출 없음 | 프론트 grep — `InvoicesPage.tsx:429` 주석 · 호출 0 |
| 11 | 개발 DB: 브랜드 발행 손 청구서 11건(draft 6 · pending 5), 묶인 것 0 | 개발 DB 실측 |

확인 못 함(운영 미접속): 운영 830 의 `type`·`payer_type`·`payer_id` · 매장 28 의 `brand_id`·청구 조건 · 이번 주기 정산서가 이미 있는지. 화면에 TRD-BRD13 가 «Pay via SOA» 로 나오므로 «매장 28 은 브랜드 13 소속 + 월 정산» 은 사실로 본다(아니면 그 글자가 못 나온다).

## 2. 규칙 (단일 정의)

### 2-1. 정산서에 들어가는 청구서 = 아래 둘 중 하나
- **(가) 거래 청구서** — `invoice_category = 'trade'`. **지금 규칙을 한 글자도 바꾸지 않는다**(공급업체·브랜드·푸드코트 전부 그대로).
- **(나) 손으로 넣은 청구서** — 아래 전부:
  - `type = 'manual'`
  - `invoice_category` 가 `soa` · `credit_note` · `trade` 가 **아님**
  - `issuer_type` 이 `brand` 또는 `foodcourt` (공급업체 제외 — 공급업체는 손 청구서 길이 없다)
  - `payer_type = 'restaurant'` 이고 그 매장의 `brand_id`/`foodcourt_id` = `issuer_id` (지금 trade 와 같은 소속 검사)
  - 그 매장 청구 조건이 `invoice_cycle = 'monthly_soa'`
  - `total_amount > 0` (0원은 매장의 «Confirm» 길 그대로)

왜 카테고리 목록이 아니라 `type='manual'` 인가: 카테고리는 늘어나는 표다(사실 4). 목록으로 적으면 새 카테고리마다 또 «연결 안 됨» 이 난다. «손으로 넣었다» 가 Irene 이 말한 «별도로 넣은» 과 같은 뜻이고 DB 에 이미 표시(`type`)가 있다.

왜 자동 청구서(요금제·임대료)는 빼는가: 이번 지시 범위가 아니고(«별도로 넣은»), 자기 주기·마감일·중복 방지(기간 키)가 따로 있는 청구라 묶으면 그 규칙들과 부딪힌다. 개발 DB 만 해도 연체된 `brand_plan` 43건이 «지난 미납분도 넣기»(기본값)로 한 번에 쓸려 들어간다. 넣을지 말지는 따로 정할 일이다(§6-2).

### 2-2. 수집 때 상태 (정산서 발행)
- (가) 거래: 지금 그대로 `NOT IN (paid, cancelled)`.
- (나) 손 청구서: **`IN (pending_payment, overdue)` 만.**
  - `draft` = 아직 안 보낸 것 → 안 넣는다.
  - `payment_submitted` = 매장이 이미 그 청구서로 이체 증빙을 냈다 → 넣으면 두 번 청구다. 발행자가 확인(paid) 또는 반려(→ pending_payment, 다음 정산서에 들어감)하면 끝난다.

### 2-3. 묶인 뒤 (손 청구서 한정)
정산서가 살아 있는 동안(취소 아님) 그 안의 손 청구서는 **낱개로 못 바꾼다** — 금액 수정 · 상태 변경(paid/cancelled/draft) · 삭제 전부 400 `in_soa`.
- 바로잡는 길은 이미 있는 정규 절차 하나: **정산서 취소(자식이 풀림) → 청구서 수정 → 정산서 다시 발행**(`soaScheduler.js:660` 주석이 말하는 그 절차).
- 왜 «합계 따라가기» 가 아니라 «막기» 인가: 따라가기는 금액·취소·삭제·되돌리기 네 길마다 붙여야 하고 정산서가 결제 제출된 뒤엔 어차피 막아야 한다. 막기는 한 줄이고 틀릴 자리가 없다.
- 거래 청구서의 묶인 뒤 동작은 **건드리지 않는다**(발주 대조·반품·판매자 취소가 각자 정산서를 따라가게 이미 지어져 있다).

### 2-4. 묶이기 전 (월 정산 매장의 손 청구서)
- 매장: «Pay» 대신 «Pay via SOA». 서버도 카드·이체 제출 400 `pay_via_soa`(거래 청구서와 같은 신호).
- 발행자: 수정·취소·«받았음» 표시는 지금처럼 가능(아직 정산서 합계에 안 들어갔다). paid/cancelled 가 되면 수집에서 자연히 빠진다.

## 3. 파일별 변경

### ① `dev-backend/utils/payViaSoa.js` — 정의의 집
- 새 함수 `soaBundleKind(inv)` → `'trade' | 'manual' | null`.
  - `invoice_category === 'trade'` → `'trade'` (**이 검사가 먼저** — 호출부 여러 곳이 `type` 칸 없이 일부 칸만 넘긴다: `purchase-orders-crud.js:385` · `purchaseOrderPayment.js:118` · `cost-reconciliation.js:131`. 전부 거래 청구서라 먼저 걸리면 안전하다)
  - 아니면 §2-1 (나)의 «행만 보고 아는 조건»(type · 카테고리 제외 · issuer brand/foodcourt · payer restaurant · total>0) → `'manual'`, 아니면 `null`.
- `monthlySoaTermsFor(inv)` :22 — `invoice_category !== 'trade'` 를 `soaBundleKind(inv)` 로 바꾼다. `'manual'` 이면 공급업체 가지로 가지 않고(null) 브랜드/푸드코트 가지만 탄다. 브랜드/푸드코트 가지의 소속·조건 검사는 그대로.
- 새 내보내기 `manualBundleWhere()` — 수집용 Sequelize 조건(§2-1 (나)의 행 조건 + §2-2 상태). **판정과 수집이 이 파일의 같은 상수(제외 카테고리 목록)를 쓴다.**
- 머리 주석의 «조건: 거래 청구서 …» 를 새 정의로 고친다.

### ② `dev-backend/services/soaScheduler.js` — 수집
- `issueSoaForPair` :192-206 where 를 `[Op.or]` 두 가지로:
  - `{ invoice_category:'trade', status: NOT IN (paid,cancelled) }` — 지금 그대로
  - `issuerType` 이 brand/foodcourt 이고 `payer.payer_type === 'restaurant'` 일 때만 `manualBundleWhere()` 추가
  - 공통: issuer · payer · `parent_soa_invoice_id: null` · `createdAt` 조건 그대로.
- :253-254 글자 `… N invoices` — notes 의 «trade invoices» 를 «invoices» 로.
- `generateSoaNow` · `processMonthlySoa` · `planAutoCycle` · `issueMissingTradeInvoices` 는 무변경(쌍을 찾는 기준이 매장 청구 조건이라 손 청구서만 있는 달도 발행된다 — 검증 V5).

### ③ `dev-backend/routes/invoices-list.js` :64-75 `payViaSoaMemo`
- :70 `invoice_category !== 'trade'` → `const kind = soaBundleKind(inv); if (!kind) return false;`
- 메모 키에 `kind` 를 넣는다(같은 쌍이라도 공급업체+manual 은 false).
- `routes/owner.js:704` 키는 이미 카테고리가 들어 있고 `payViaSoa` 를 그대로 부른다 → 무변경(단 0원·type 은 행마다 다르므로 **키에 `soaBundleKind(inv)` 를 넣어** 같은 카테고리의 0원 청구서 답이 유료 청구서로 번지지 않게 한다).

### ④ `dev-backend/routes/invoices-crud.js` — 묶인 손 청구서 잠금 (§2-3)
- 공용 작은 함수(같은 파일 또는 `utils/payViaSoa.js`) `lockedInLiveSoa(invoice)`:
  `parent_soa_invoice_id` 있음 · `invoice_category !== 'trade'` · 부모 정산서가 있고 `status !== 'cancelled'` → true.
- `PUT /:id`(:356 상태 검사 옆) · `PATCH /:id/status`(권한 통과 뒤 :658 앞) · `DELETE /:id`(권한 통과 뒤) 에서 true 면
  `400 { success:false, code:'in_soa', message:'This invoice is in a statement (SOA). Cancel the statement first, then change the invoice.' }`.
- 정산서 자신(`invoice_category:'soa'`)과 거래 자식은 이 가드에 걸리지 않는다.

### ⑤ `dev-backend/routes/brand-soa.js` :299 · `routes/foodcourt-soa.js` :264 — 판매자 «Trade Invoices» 목록
- where 를 `invoice_category IN (trade, soa)` **또는** `parent_soa_invoice_id IS NOT NULL` 로. 안 하면 그 화면에서 정산서 총액이 보이는 줄 합보다 크다(묶인 손 청구서가 목록에 없다). 이미 있는 «Bundled in SOA» 배지가 그대로 붙는다.
- `soa/current`(:86 · :68 · `purchase-invoices.js:200`) · `remind`(:172 · :149)는 **건드리지 않는다** — 화면에서 안 부르는 길이다(사실 10). 문서에 «거래 청구서만 보는 옛 길» 한 줄만.
- `routes/purchase-invoices.js:111,320,358,470` · `routes/supplier.js:180,884,992` 는 무변경 — 이름 그대로 «거래 청구서» 화면·공급업체 길이다.

### ⑥ 화면(`dev-frontend`) — 변경 없음
사실 6 대로 값만 바뀌면 그대로 그린다. 빌드·SW 올림 불필요. 단 V8(실브라우저 확인)은 한다.
- 예외 한 가지: 발행자 화면에서 묶인 손 청구서의 수정·삭제를 눌렀을 때 서버 400 `in_soa` 의 글이 그대로 뜨는지 본다(V7). 안 뜨고 «Failed» 만 나오면 그때 그 창의 실패 글만 서버 message 를 쓰게 고친다(그 경우에만 프론트 1파일 + 빌드 1회).

### ⑦ 문서
- `docs/INVOICE_SYSTEM.md` §11.8 «월결제 결제 가드» 줄 + 새 소절 «정산서에 들어가는 청구서(2026-11-29)» — §2 규칙 그대로.
- `docs/BG_FG_TRADE_BILLING.md` — 정산서 수집 설명에 한 줄.

### 건드리지 않는 것 (명시)
🔒 인쇄 보호파일 8개 · KDS · `soaChildSync` · `invoiceOverdueScheduler` · `entity-billing`(직영 정리) · `purchaseOrderPayment` · 공급업체 길 · 요금제·임대료 발행기 · DB 구조.

## 4. 검증해야 할 것

### 4-1. 실호출 (데모만 — 브랜드 10·17 / 매장 38·39, 이름에 `[확인용]`)
준비: 데모 매장 하나를 «그 브랜드 소속 + monthly_soa» 로(원래 값 먼저 저장 → 끝나고 원복). 지금 데모는 조건이 비어 있다(개발 DB 실측 `cyc = null`, 그리고 브랜드 10 청구서가 `brand_id 17` 매장 38 로 나가 있어 소속 검사에 안 걸린다 — 소속이 맞는 쌍으로 잡을 것).

| # | 무엇 | 기대 |
|---|---|---|
| V1 | 손 청구서 발행(draft → 보냄) 뒤 매장 목록 | `pay_via_soa: true` · «Pay via SOA» |
| V2 | 그 청구서로 `submit-payment` · `create-payment-intent` · `create-paypal-order` | 전부 400 `pay_via_soa` |
| V3 | 정산서 «지금 만들기» | 정산서 총액 = 거래 청구서 합 + 손 청구서 합 · 손 청구서 `parent_soa_invoice_id` 채워짐 |
| V4 | 같은 쌍에 draft 1 · payment_submitted 1 · paid 1 · cancelled 1 · 0원 1 을 두고 발행 | 다섯 다 안 묶임 |
| V5 | 거래 청구서 0 · 손 청구서 1 뿐인 달 발행 | 정산서 생김(«no_invoices» 아님) |
| V6 | 정산서 결제 제출 → 확인 / 반려 | 손 자식이 payment_submitted → paid / pending_payment 로 같이 감(I-SOA-001 불일치 0) |
| V7 | 묶인 손 청구서에 PUT · PATCH status(paid·cancelled·draft) · DELETE | 전부 400 `in_soa` · 정산서 총액 그대로 |
| V8 | 정산서 취소 | 손 자식 풀림(parent NULL) → PUT 가능 → 다시 발행하면 새 금액으로 묶임 |
| V9 | 경계: 월 정산 **아닌** 매장의 손 청구서 / 소속이 다른 브랜드가 낸 손 청구서 / `brand_plan` 자동 청구서 / 공급업체 거래 청구서 | 앞 셋은 지금처럼 «Pay» · 묶이지 않음. 공급업체 거래는 지금과 같은 답 |
| V10 | 실브라우저(매장·오너·브랜드 청구서 화면): 정산서 상세 «묶인 청구서» 표에 손 청구서 줄 · 정산서 PDF/인쇄에 손 청구서 장이 품목표로 붙음 · 판매자 Trade Invoices 에 배지 | 줄 합 = 정산서 총액 |

### 4-2. 거래 청구서 회귀 (바꾸지 않았다는 증명)
- `issueSoaForPair` 를 손 청구서가 없는 쌍에 돌려 **변경 전후 묶이는 id 집합이 같음**(브랜드·푸드코트·공급업체 각 1쌍).
- health-check 전체 · 특히 `scripts/health-check.js:1785` 근처 pay_via_soa 케이스.

### 4-3. 고장주입 (반증 — 각 1회, 주입 → 실패 확인 → 원복)
1. `monthlySoaTermsFor` 를 옛 줄(`!== 'trade'`)로 되돌림 → V1·V2 가 실패해야 한다.
2. `manualBundleWhere` 의 상태를 `NOT IN (paid,cancelled)` 로 풀기 → V4(draft·payment_submitted)가 실패해야 한다.
3. `lockedInLiveSoa` 를 항상 false → V7 이 실패해야 한다.
4. 제외 목록에서 `type='manual'` 조건 제거 → V9(`brand_plan`)가 실패해야 한다.

### 4-4. 새 상시 검사 (health-check `payment` 또는 `pos` 칸에 추가)
- «월 정산 매장의 손 청구서는 낱개 결제 400» (V2) · «묶인 손 청구서 수정 400» (V7) · «정산서 총액 = 취소 아닌 자식 합 + additional_charges» — 마지막 것은 기존 인스펙션 `invoice-soa` 에 같은 SQL 로 한 건 추가(지금은 상태 불일치만 본다).

### 4-5. 배포 전 운영 읽기(배포 방 몫 · SELECT 만)
- 830: `type` = manual · `payer_type` = restaurant · `payer_id` = `restaurant_id` = 28 · `status`. (다른 방 423086a0 이 같은 청구서의 payer 를 보려는 중 — 읽기 1회로 같이 본다.)
- 매장 28: `brand_id` = 13 · `brand_billing_terms.invoice_cycle` = monthly_soa.
- 운영 전체에서 §2-1 (나)에 걸리는 미납 손 청구서 건수·합계(배포 순간 «Pay» 가 «Pay via SOA» 로 바뀌는 대상) — 숫자를 Irene 보고에 붙인다.
- 그중 결제창(카드)을 열어 둔 흔적(`payment_intent_id` 있음 + 미납) 건수 — §5-1.

## 5. 남는 위험 (감추지 않는다)

1. **열어 둔 카드 결제창** — 매장이 손 청구서의 카드 결제창을 연 채로 두었다가, 그 사이 그 청구서가 정산서에 묶인 뒤 결제를 마치면 자식만 paid 가 되고 정산서 총액엔 그 금액이 남는다. 창은 하루 안에 닫히고 배포 뒤로는 새로 못 연다. 이걸 막는 코드는 넣지 않는다(«결제창 흔적이 있으면 안 묶기» 는 버려진 창 하나가 그 청구서를 영영 못 내게 만든다). §4-5 숫자가 0 이 아니면 그 건만 배포 전에 Fable 에 되묻는다. §4-4 «총액 = 자식 합» 검사는 paid 자식을 합에 넣으므로 이 경우를 못 잡는다 — 검사 SQL 에 «미납 정산서 아래 paid 자식» 한 건을 같이 넣는다.
2. **마감일** — 손 청구서의 자기 마감일(예: Dec 15)이 정산서 발행 전에 지나면 연체 표시·연체 메일이 나간다(묶이기 전이라 연체기가 본다). 거래 청구서도 지금 같은 모양이라 이번에 바꾸지 않는다. 묶인 뒤엔 정산서 마감일이 기준이다.
3. **이미 발행된 이번 주기 정산서** — 손 청구서는 «다음» 정산서에 들어간다. 이번 달 것에 넣으려면 정산서 취소 → 다시 발행. «열려 있는 정산서에 끼워 넣기» 는 만들지 않는다.
4. **다브랜드 계정** — 화면이 `issuer_id` 를 로그인 계정의 `brand_id` 하나로 넣는다(`BrandInvoicesPage.tsx:1345`). 매장 소속 브랜드와 다른 번호로 나간 손 청구서는 묶이지 않고 «Pay» 로 남는다(데모 10→38 이 그 모양). 발행 브랜드 고르기는 방 423086a0 이 보는 830 수정 403 과 같은 뿌리라 그쪽 일이다 — 이 설계는 «소속이 맞을 때» 만 다룬다.

## 6. Irene 에게

### 6-1. 물을 것 — 없음
- «어떤 청구서를 묶나» 는 Irene 말 그대로(«별도로 넣은») = `type:'manual'`.
- «묶이면 어떻게 내나» 는 2026-09-29 Irene 결정 그대로(«월 결제 설정한 고객은 … SOA에만 토탈 결제»).
- 나머지는 되돌릴 수 있는 구현 선택이다.

### 6-2. 보고에 알릴 것 (질문 아님)
- 요금제·임대료처럼 **자동으로 나가는 청구서는 지금처럼 따로 낸다**(이번엔 손으로 넣은 것만 묶음). 그것도 정산서에 넣기를 원하면 따로 지시.
- 이미 나온 이번 달 정산서에는 자동으로 끼워지지 않는다 — 다음 정산서에 들어가고, 이번 달에 넣으려면 정산서를 취소하고 다시 만들면 된다.

## 7. 구현 순서 (팀원용)
1. ① → ③ → ② → ④ → ⑤ (전부 백엔드 · 빌드 없음) → `pm2 restart dev-backend`
2. 4-1 실호출 → 4-3 고장주입 4건 → 4-4 검사 추가 → 4-2 회귀 → `verify-all`(프론트 무변경이면 `--full` 불필요, V10 만 실브라우저로)
3. `check-sensitive-diff.js` → Fable 완료 검증 1회(결과 파일 + 이 문서 경로만 전달)
4. 문서 ⑦ · session-state
- 설계와 다른 판단이 필요해지면(예: V9 에서 공급업체 답이 달라짐 · 거래 수집 id 집합이 달라짐) 멈추고 Fable 에.
