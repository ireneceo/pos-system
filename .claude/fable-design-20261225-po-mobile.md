# 발주 화면(Purchase Order) 폰 최적화 설계 — [Claude Code · Fable] 2026-12-25

Irene 원문: «Purchase order창 이에요. 모바일에서 리스트 보이는 창이 너무 작아요. 상단 내용도 접을 수 있게 하고 모바일 최적화 해줘. 중요하니까 fable»

대상: `dev-frontend/src/pages/PurchaseOrders/NewPurchaseOrderPage.tsx` (/pos/purchase-orders)
함께 고치는 파일: `components/PurchaseOrders/OrderCutoffSummary.tsx` · `components/PurchaseOrders/ParSuggestions.tsx`(선택 인자 1개만) · `public/locales/{en,ko,zh,ms}/purchaseOrders.json`
**고치지 않는 파일**: `components/UI/PageComponents.tsx`(공용 Header) · `MainLayout.tsx`(🔒) · 서버 전부 · 공용 부품(MobileControls·FilterSheetButton·OverflowMenu — 쓰기만 함)

---

## 0. 원인 (실측 + 코드)

폰 첫 화면에서 목록 위에 쌓인 것: 앱 머리줄 80 → 제목+버튼 줄 약 115(공용 Header 가 폰에서 세로로 쌓음) → 마감 띠 약 120 → 탭 49 → 고르기 칸 3줄 약 170(공급업체 탭은 2줄 + 분류 칩 57) → **목록** → 빈칸 56(SheetSpacer) → 장바구니 띠 52(아래 24px 은 화면 밖).
즉 «목록이 작다» 는 한 가지 원인이 아니라 **위 5층 + 아래 빈칸 + 높이 계산 24px 오차**의 합이다. 하나씩 줄인다.

## 1. 결정 요약 (폰 = ≤768px, `useIsPhone`)

| # | 결정 | 근거 |
|---|---|---|
| D1 | 화면 높이 = `100dvh - 80px` (지금 `100vh - 56px`) | 폰 앱 머리줄은 80px 고정(MainLayout 본문 padding-top 80). 주소창 높이 변화는 dvh 로 |
| D2 | SheetSpacer 삭제 (≤1024 전부) | 띠가 격자 둘째 줄이 된 뒤로는 그냥 빈칸 |
| D3 | 제목 줄을 **한 줄 52px** 로 (제목 왼쪽 · PAR·발주 대기 오른쪽) | 공용 Header 는 안 바꾸고 이 화면에서만 `styled(Header)` 로 덮어씀 |
| D4 | 마감 띠를 **한 줄 요약(44px)** 로, 누르면 지금 상자 그대로 펼침 | 가장 급한 1건 + `+n` 만 |
| D5 | 고르기 칸 = **검색 + «Filters (n)» + 접기 단추** 한 줄(52px). 카테고리·발주처·공급업체·분류 칩은 Filters 창 안으로 | §2.5.2 «고르기 칸은 FilterSheetButton 하나로» |
| D6 | **«위쪽 접기»**: 접으면 제목 줄 + 마감 한 줄이 사라지고 탭 + 검색 줄만 남음. **기본 = 펼침, 고른 값은 기억** | Irene «상단 내용도 접을 수 있게» |
| D7 | 폰은 **리스트 한 가지 보기** — 카드/리스트 전환을 폰에서 숨김(저장된 값은 건드리지 않음) | 폰 폭에선 카드가 1열이라 한 건 104~147px — 리스트가 유일하게 촘촘함. 검사 갈래도 절반 |
| D8 | 폰 리스트 줄 새 배치: 이름·정보 2줄 왼쪽 / 가격·단추 오른쪽. 공급업체 탭 단추 3개 → `⋯` 하나(아래에서 올라오는 목록) | 액션 칸 206px 고정이 이름을 누르던 원인 |
| D9 | 장바구니를 펴면 **목록 칸 전체를 덮음**(지금 60vh 를 나눠 씀) | 폰에서 반씩 나누면 둘 다 못 씀 |
| D10 | 폰 글씨: 입력칸 16px(아이폰 자동 확대 방지) · 그 밖 12px 이상 · 누르는 곳 44px | §2.5.2 기준 숫자 |
| D11 | 오너는 폰에서 탭 줄을 그리지 않음(탭이 하나뿐) · 매장 고르기 줄은 **접어도 남김** | 어느 매장 발주인지는 항상 보여야 함 |

**MobileListCard 를 쓰지 않는 이유**: 그 카드는 «누르면 펼침» 이다. 이 목록은 «누르면 담김» 이라 뜻이 충돌한다. 기존 `ListRow` 를 폰 배치로 다듬어 쓴다(새 로컬 `styled.button` 만들지 않음 — design-guard).

**769px 이상은 그대로**다. 예외는 D2 하나(769~1024 에서 목록이 56px 늘어남).

---

## 2. 폰 화면 구조 (위 → 아래)

```
[앱 머리줄 80]                                   ← 무접촉
[제목 줄 52]  Purchase Order      [PAR 5] [Pending (3) →]     ← 접으면 숨김
[오너만: 매장 고르기 56]                                        ← 항상 보임
[PAR 추천 창 — 열었을 때만, 최대 45vh]
[마감 한 줄 52]  Fresh Farms KL · today 5:00 PM   +1 ▾        ← 접으면 숨김(«곧 마감» 이면 남김)
[탭 44]  My Stock Items | Supplier Catalog                    ← 항상 보임(오너는 없음)
[검색 줄 52]  [ Search products...   ] [Filters (1)] [▴]      ← 항상 보임
[목록 — 남는 높이 전부]
[장바구니 띠 52]  Planned Order (3)            128.00 ▴
```

### 2-1. PageWrap (D1)
```css
@media (max-width: 768px) {
  height: calc(100vh - 80px);
  @supports (height: 100dvh) { height: calc(100dvh - 80px); }
}
```

### 2-2. 제목 줄 (D3)
파일 안에 로컬로:
- `PoHeader = styled(Header)` — ≤768: `flex-direction: row; align-items: center; padding: 4px 12px 4px 16px; min-height: 52px; gap: 8px;`
- `PoTitle = styled(Title)` — ≤768: `font-size: 18px; min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.2;`
- `PoHeaderRight = styled(HeaderRight)` — ≤768: `width: auto; flex-wrap: nowrap; flex-shrink: 0; justify-content: flex-end; gap: 6px;`
- 폰에서 두 버튼: 높이 44px · `padding: 0 12px` · `white-space: nowrap` · 글씨 13px.
  - PAR: `ParSuggestionsBadge` 에 선택 인자 `compact?: boolean` 추가(기본 false — 다른 두 화면 무변경). compact 면 글 = `t('purchaseOrders:list.suggestions.badgeShort', { n })` → «PAR 5»(앞의 ▲ 유지), `aria-label`·`title` = 기존 긴 글(`badge`).
  - 발주 대기: 폰은 `t('newPo.pendingLinkShort')` + `(n)` + ` →`.
- 접힘(D6)일 때 `PoHeader` 를 그리지 않는다.

### 2-3. 오너 매장 고르기 줄 (D11)
≤768: `padding: 6px 16px; flex-wrap: nowrap;` · 글자 라벨 `flex-shrink: 0` · 고르기 칸 감싼 div 는 `flex: 1; min-width: 0; width: auto`. 한 줄 56px.

### 2-4. PAR 추천 창
폰에서 바깥 여백만 `8px 12px 0`(지금 `12px 32px 0`). 나머지 그대로. **접으면 `setParOpen(false)`** (여는 단추가 사라지므로).

### 2-5. 마감 띠 (D4) — `OrderCutoffSummary`
인자 추가: `compact?: boolean`, `urgentOnly?: boolean` (둘 다 기본 false = 지금 그대로).
- `compact` 이고 안 펼친 상태 → 상자 대신 **한 줄 단추**(`MobileLineButton`, `data-testid="order-cutoff-line"`, 바깥 `margin: 4px 12px`, 44px):
  - 왼쪽(말줄임 한 줄, 13px): 오늘 마감이 있으면 맨 앞 1건(곧 마감 → 오늘 순) `{{판매자}} · {{cutoffWhen}}`, 글자색 `CUTOFF_COLORS[level].fg`. 곧 마감(closing)이면 `$tone="danger"`.
    오늘 마감이 없으면 지금 쓰는 글 그대로 `noneToday · nearestNext`.
  - 오른쪽: 오늘 마감이 2건 이상이면 `+{n-1}` (굵게) · `▾`.
  - `aria-expanded=false`, `aria-label` = `orderCutoff.title`.
- 누르면 지금 상자(Box) 그대로 펼침. 펼친 상자의 제목 «Order cutoffs» 를 누르는 단추로 만들어(`▴` 붙임) 다시 한 줄로. 펼침 여부는 **기억하지 않음**(들어올 때마다 한 줄).
- `urgentOnly` 이면 곧 마감(closing)이 하나도 없을 때 아무것도 안 그림.
- 화면 쪽: `<OrderCutoffSummary … compact={isPhone} urgentOnly={folded} />`.
- 일정 있는 판매자 0 이면 지금처럼 아무것도 안 그림.

### 2-6. 탭 줄
≤768: `TabBar height: 44px`, `TabBtn padding: 0 8px; font-size: 14px`. 폰 + 오너면 그리지 않음.

### 2-7. 검색 줄 (D5·D6·D7)
≤768 `FilterRow`: `padding: 4px 12px; gap: 8px; flex-wrap: nowrap;`
1. `SearchBox` — ≤768: `min-width: 0; max-width: none; flex: 1; height: 44px; font-size: 16px; box-sizing: border-box;`
2. `<FilterSheetButton data-testid="po-filter-sheet" activeCount={n} onClear={…}>` — 폰에서만. 창 안(위→아래, 각 칸 위에 12px 굵은 라벨, 칸은 기존 `FilterSel` 을 폭 100% · 높이 44 · 16px 로):
   - 내 재고 탭: «Category»(전체 + myCategories + 미분류) → `categoryFilter` · «Supplier»(전체 + mineSellers `이름 (n)`) → `mineSellerFilter`
   - 공급업체 탭: «Supplier»(catalogSuppliers) → `supplierFilter` · «Category»(전체 + catalogCategories, 이모지 포함) → `categoryFilter`
   - **폰 창 안은 전부 기본 고르기 칸(select)** 으로 — 검색되는 고르기 칸(SearchableSelect)·칩 줄은 아래 창 안에서 목록이 잘릴 수 있고 폰은 기본 고르기가 더 편하다. 값·바꾸는 함수는 지금 것 그대로(거르는 동작 무변경).
   - `activeCount` = 'all' 이 아닌 조건 수(검색어 제외). `onClear` = 그 탭의 두 조건을 'all' 로.
   - 고를 것이 하나도 없으면(두 칸 다 조건상 안 그려짐) Filters 단추도 안 그림.
3. 접기 단추 — 공용 `IconButton`(`components/UI/TableComponents`)을 44×44 로, `data-testid="po-top-fold"`, 글자 `▴`(펼친 상태)/`▾`(접힌 상태), `aria-expanded`, `aria-label`·`title` = `newPo.phone.hideTop` / `newPo.phone.showTop`.
4. 폰에서는 `ViewToggle`·`FilterSelectBox` 두 개·`FilterSel`(줄 안)·`CategoryRow` 를 그리지 않는다. 769 이상은 지금 그대로.

보기: `const effView = isPhone ? 'list' : viewMode;` — 목록 그리는 곳의 `viewMode` 를 `effView` 로. `po_view_mode` 저장값은 읽기·쓰기 그대로(폰에서 덮어쓰지 않음).

### 2-8. 접힘 상태 (D6)
- 저장: `localStorage['po_top_folded']` = `'1' | '0'`. 없으면 `'0'`(펼침). 누를 때마다 저장. 탭·역할 공통 한 값.
- `const folded = isPhone && storedFold && !(isOwner && !ownerRid);` (매장을 아직 안 고른 오너는 검색 줄이 없어 펼칠 길이 없으므로 접지 않음)
- 접히면 숨는 것: 제목 줄, 마감 한 줄(곧 마감이면 남음), PAR 창(닫힘). 남는 것: 오너 매장 줄, 탭, 검색 줄, 연결 안내 띠(connectTarget), 목록, 장바구니 띠.
- 769 이상에서는 값이 있어도 무시.

### 2-9. 목록 칸
- `ScrollArea` ≤768: `padding: 8px 12px 12px;` · `data-testid="po-list-scroll"`.
- `SheetSpacer` 정의와 쓰는 곳 삭제(D2).

---

## 3. 폰 리스트 줄 (D8)

`ListRow` 에 `$phone?: boolean` 을 더해 폰 배치를 넣는다(컨테이너 기준 규칙은 769 이상용으로 그대로 둠). 줄마다 `data-po-row`.

```
┌──────────────────────────────────────────────┐
│ [그림40] 이름 (14px 굵게, 최대 2줄)  [×3]     12.00 │
│          분류 · kg · 재고 0 g  (12px 한 줄 말줄임)  [⋯] │
│          /kg · Demo Supplier Co. · Min 5 (12px)     │
└──────────────────────────────────────────────┘
```
- `$phone`: `grid-template-columns: minmax(0, 1fr) auto; column-gap: 10px; row-gap: 0; padding: 8px 12px; min-height: 56px; align-items: start;`
- 왼쪽 칸 = `ListName`(세로): ① `ListNameTop`(그림·이름·꼬리표 가로, 넘치면 줄바꿈) ② `ListMeta`(metaText) ③ 폰 전용 둘째 정보줄(같은 `ListMeta` 모양) = 내 재고 탭 `vendorText` / 공급업체 탭 `sellerText`(비면 안 그림) ④ `BrandStockNote`(있을 때).
  - 내 재고 탭에서 판매자 없는 줄: ③ 자리에 `noSellerText` 를 주황(#92400E) 12px, 2줄까지.
  - 꼬리표(Badge) ≤768: `font-size: 12px; padding: 1px 7px`. 폰 리스트에는 지금 리스트 보기에서 보이는 꼬리표만(«Linked»·연결 안내 꼬리표는 지금처럼 리스트에선 안 보임 — 공급업체 탭의 «Linked» 는 지금처럼 보임).
  - `ListMeta` ≤768 `font-size: 12px`. 그림(`ListThumb`) 폰 40×40 · radius 6.
- 오른쪽 칸(세로, 오른쪽 정렬, gap 2): 가격(`ListPrice` 14px 굵게) → 단추.
  - 내 재고 탭: 옵션 있는 상품만 `OptionsButton`(≤768 `min-height: 44px`). 지금 동작 그대로.
  - 공급업체 탭: 단추가 1개 이상이면 **`OverflowMenu presentation="sheet" triggerSize={44}`** 하나. `sheetTitle` = 상품 이름, `ariaLabel`·`triggerTitle` = `newPo.phone.moreActions`, `closeLabel` = `t('common:close')`. 항목 = 지금 조건 그대로 순서대로: 옵션(`newPo.optionsButton` → openCatalogOptionModal) · 내 스톡에 추가(`newPo.addToStock` → registerCatalogToStock, `description` = `newPo.addToStockHint`) · 메뉴/프로덕트로 등록(`addAsMenu`/`addAsProduct` → openNewProductModal, `description` = 지금 title 글). 단추 0개면 안 그림.
  - ⚠ `OverflowMenu` 는 누름이 줄(담기)로 올라간다(여는 단추가 전파를 안 막고, 아래 창도 React 상 자식). **반드시 `<span onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>` 로 감싼다.** 검사 시나리오 S6 이 이걸 잡는다.
- 공급업체 탭 줄은 **폰일 때만** 위 구조로 그린다(`isPhone ? 폰 구조 : 지금 JSX`). 지금 JSX(769 이상)는 손대지 않는다.
  - 참고(이번에 안 고침): 769 이상 공급업체 탭 리스트는 자식 5개가 4칸 격자에 들어가 꼬리표가 가로로 길게 늘어나고 단추가 아랫줄로 떨어진다. 폰 요청 범위 밖이라 보고에만 적는다.
- 줄 누름 = 담기 / 판매자 없으면 연결 창 — **동작 무변경**. 두 번 누름 동작도 그대로.

합격 높이: 이름 1줄인 보통 줄 ≤ 76px · 이름 2줄 ≤ 96px · 브랜드 재고 안내가 붙은 줄 ≤ 116px.

---

## 4. 장바구니 (D9·D10) — ≤768 만

- `Layout` ≤768: `position: relative;`
- `CartPane` ≤768 + 펼침: `position: absolute; inset: 0; max-height: none; height: 100%;` (접힘은 지금처럼 격자 둘째 줄 52px). 769~1024 는 지금(60vh) 그대로.
- `CartSheetBar`: `data-testid="po-cart-bar"`. 펼친 상태에서 누르면 닫힘(지금 동작).
- `CartScroll` ≤768 `padding: 8px 12px`. `CartFooter` ≤768 `padding: 10px 12px`; «Create POs» 버튼 높이 48.
- `CartLineHead` ≤768: 두 줄로.
  `grid-template-columns: minmax(0,1fr) auto 44px;`
  1번째 자식(이름 묶음) `grid-column: 1 / 3; grid-row: 1` · 4번째(×) `grid-column: 3; grid-row: 1` · 2번째(수량) `grid-column: 1; grid-row: 2; width: 140px` · 3번째(줄 금액) `grid-column: 2 / 4; grid-row: 2; align-self: center; font-size 14px`.
- `QtyInput` ≤768: `height: 44px; font-size: 16px`. `QtyUnit` ≤768 `font-size: 12px`. `VendorMini` ≤768 `min-height: 44px; font-size: 16px`(줄 안 inline `fontSize: 11` 은 폰일 때 빼기). `RemoveX` ≤768 `width: 44px; height: 44px`.
- 장바구니 안 inline `fontSize: 11` 들(판매자 머리글·합계 줄·재고 줄·부라인·최소 주문·옵션 칩): 파일에 `const small = isPhone ? 12 : 11;` 하나 두고 바꿔 끼움. 글·계산·순서는 손대지 않는다.
- 자가픽업 체크칸 줄 ≤768 `min-height: 44px`(label 에).

---

## 5. 문구 키 (4개 언어 모두 · `purchaseOrders.json`)

| 키 | en | ko | zh | ms |
|---|---|---|---|---|
| `newPo.pendingLinkShort` | Pending | 발주 대기 | 待提交 | Menunggu |
| `list.suggestions.badgeShort` | PAR {{n}} | PAR {{n}} | PAR {{n}} | PAR {{n}} |
| `newPo.phone.hideTop` | Hide top section | 위쪽 접기 | 收起顶部 | Sembunyikan bahagian atas |
| `newPo.phone.showTop` | Show top section | 위쪽 펼치기 | 展开顶部 | Tunjukkan bahagian atas |
| `newPo.phone.filterCategory` | Category | 카테고리 | 类别 | Kategori |
| `newPo.phone.filterSeller` | Supplier | 발주처 | 供应商 | Pembekal |
| `newPo.phone.moreActions` | More actions | 더 보기 | 更多操作 | Lagi tindakan |

고르기 칸의 «전체» 항목은 기존 키(`allCategoriesFilter`·`allSellers`·`allSuppliers`·`allCategories`·`uncategorized`) 재사용. Filters/Clear/Done 은 공용 `common:mobileList.*`. `npm run i18n:verify` 통과.

---

## 6. 합격 숫자

재는 것: 목록 칸(`[data-testid=po-list-scroll]`)의 시작 y 와 높이, 온전히 보이는 줄 수(`[data-po-row]` 중 위·아래가 목록 칸 안), 장바구니 띠 아래 끝.
**검사기는 줄이 1개 이상 그려진 것을 먼저 확인한다(0줄이면 실패 — «0건 통과» 금지).**

| 경우 (폰 · 펼침 기본) | 360×640 | 390×664 | 390×844 |
|---|---|---|---|
| 매장 38 내 재고(마감 띠 있음) — 목록 높이 | ≥ 300 (전 19) | ≥ 324 (전 43) | ≥ 500 (전 223) |
| 매장 38 공급업체 상품 | ≥ 300 (전 100) | ≥ 324 (전 124) | ≥ 500 (전 304) |
| 브랜드(마감 띠 없음) | ≥ 350 (전 62) | ≥ 374 (전 168) | ≥ 550 (전 348) |
| 오너(매장 고른 뒤) | ≥ 285 | ≥ 310 | ≥ 490 |
| 온전히 보이는 줄 | ≥ 3 | ≥ 3 | ≥ 5 |

| 경우 (폰 · 접힘, 곧 마감 없음) | 360×640 | 390×844 |
|---|---|---|
| 매장 38 — 목록 시작 y / 높이 | ≤ 180 / ≥ 404 | ≤ 180 / ≥ 608 |

공통(폰 세 크기 × 두 탭):
- 장바구니 띠 아래 끝 ≤ 화면 높이(잘림 0) · 목록 칸 아래 끝과 띠 위 끝 사이 빈칸 ≤ 1px
- 가로 밀림 0 · 제목 줄 한 줄(높이 ≤ 56) — en/ko/zh/ms 넷 다
- 누르는 곳 높이 ≥ 44: 제목 줄 버튼·탭·검색칸·Filters·접기·`⋯`·옵션·장바구니 띠·수량칸·×
- 글씨 ≥ 12px(이 화면 본문 안) · 입력칸(검색·수량·판매자 고르기) = 16px
- 줄 높이: 이름 1줄 ≤ 76 · 2줄 ≤ 96

769 이상(되돌림 없음):
- 1366×768 네 장(역할 2 × 탭 2, 저장된 보기 그대로): 목록 칸 시작 y·높이가 고치기 전과 ±1px, 카드/리스트 전환·분류 칩·고르기 칸 그대로 보임
- 1024×768: 목록 칸 아래 빈칸 0(전 56), 그 밖 그대로 · 장바구니 펼침은 60vh 그대로
- 769×1024 에서 폰 규칙이 안 먹음(제목 줄·Filters 단추 없음)

## 7. 검사 시나리오 (빌드 1회 뒤 실브라우저 1회 — 데모 매장만)

역할: restaurant(store=38) · brand · foodcourt · owner(store=2) · 가능하면 매장 직원. 크기: 360×640 · 390×664 · 390×844 · 1024×768 · 1366×768.

- S1 재기: §6 표 전부(역할 × 크기 × 탭). 고치기 전 사진과 같은 이름으로 `…/tmp/after/` 에 저장.
- S2 접기: 접기 누름 → 제목 줄·마감 줄 사라짐, 탭·검색 줄 남음, 목록 높이 늘어남 → 새로고침해도 접힌 채 → 펼침 누름 → 돌아옴·새로고침해도 펼친 채. 1366 에서는 `po_top_folded=1` 이어도 제목 줄 보임.
- S3 마감 한 줄: 누르면 상자 펼침(«All suppliers» 표까지 열림) → 제목 눌러 다시 한 줄. 접힘 상태에서 곧 마감 판매자가 없으면 줄 없음(곧 마감 판매자를 만들 수 있으면 남는 것까지, 못 만들면 «확인 못 함» 으로 보고).
- S4 Filters: 내 재고 — 카테고리 고름 → 목록 줄어듦·단추 «Filters (1)» → 발주처까지 «(2)» → Clear → 전체. 공급업체 탭 — 공급업체·분류 같은 식. 탭을 바꾸면 지금처럼 조건 초기화.
- S5 담기: 줄 누름 → 띠의 개수·합계 오름, 줄에 ×N. 판매자 없는 줄 누름 → 연결 창(오너·브랜드 공유 재료는 무반응 — 지금과 같음).
- S6 `⋯`(공급업체 탭, 아직 연결 안 된 상품): `⋯` 누름 → 아래 목록 열림, **장바구니 개수 그대로**(전파 차단 확인) → «내 스톡에 추가» → 지금과 같은 결과. 목록 바깥 눌러 닫아도 담기지 않음.
- S7 장바구니: 띠 누름 → 목록 칸 전체를 덮음(위쪽 줄들은 그대로 보임) → 수량 바꿈·판매자 바꿈·× → 합계 맞음 → «Create POs» 가 화면 안 → 띠 눌러 닫힘. (제출은 데모 매장에서 1회, 발주 대기로 넘어가는 것까지 — 기존 흐름 무변경 확인)
- S8 오너: 매장 안 고름 → 안내 글, 접기 단추 없음·제목 줄 보임 → 매장 고름 → 탭 줄 없이 검색 줄·목록.
- S9 PAR: «PAR n» 누름 → 추천 창 → 접기 누르면 창도 닫힘.
- S10 언어: ko·zh·ms 로 360×640 한 장씩 — 제목 줄 한 줄·잘린 글자 없음.
- S11 기존 e2e `e2e/owner-po-on-behalf.spec.js` 통과(이 화면을 지나감).
- 기계 검사: `verify-all --full`(print-guard 변경 0 · design-guard 신규 0 · 타임존 · i18n) · `npm run typecheck`.

## 8. 구현 주의

- 같은 파일의 다른 방 미커밋 변경(182~185줄 · 1175~1980줄 부근 · 2520줄 부근 — 매장 메뉴 줄 제거)은 **그 줄을 건드리지 않고** 보존한다. 이 설계가 고치는 곳은 styled 정의(186~1080)와 렌더(2187~) 그리고 상태 2개(`isPhone`, 접힘) 추가뿐이다.
- 금액·수량·담기·제출 함수, 서버 호출은 한 글자도 바꾸지 않는다. 설계와 다른 판단이 필요해지면 멈추고 Fable 에 묻는다.
- 새 로컬 `styled.button`·`styled.table` 0 (기존 부품에 폰 규칙만 더함 · `styled(Header)` 류는 해당 없음).
- 순서: 코드 전부 → 빌드 1회 → 실브라우저 1회 → SW 판 올림은 맨 끝.
- 끝나면 고치기 전·후 사진과 §6 실측표를 Fable 완성 화면 점검(1회)에 넘긴다 — «통과 = 완료» 는 그 점검이 정한다.
