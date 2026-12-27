# UI/UX 통합 디자인 가이드

> **이 문서는 모든 새 기능 개발 시 반드시 참조해야 합니다.**
> 기준 페이지: Admin Pages (RestaurantsPage, PlansPage, ManagersPage)
> **색상 사용:** `COLOR_GUIDE.md` 참조 — 허용된 색상만 사용. 이모지 아이콘 사용 금지.

---

## 1. 필수 규칙

### 1.1 브라우저 alert() 절대 금지

```javascript
// ❌ 절대 금지
alert('Success!');
alert('Error occurred');
window.alert('Something');

// ❌ 성공 메시지도 표시하지 않음
if (response.success) {
  alert('Saved successfully'); // 금지
}
```

### 1.2 성공 메시지 처리

```javascript
// ✅ 올바른 방법: 성공 시 알림 없이 처리
if (response.success) {
  setShowModal(false);  // 모달 닫기
  fetchData();          // 데이터 리프레시
  // 끝. 성공 메시지 표시 안함
}
```

### 1.3 에러 메시지 처리

```javascript
// ✅ 에러 상태 선언
const [formError, setFormError] = useState<string | null>(null);

// ✅ 에러 설정
if (!response.success) {
  setFormError(response.message || 'Failed to save');
  return;
}

// ✅ 성공 시 에러 초기화
setFormError(null);
```

```jsx
// ✅ JSX: 버튼 바로 위에 에러 표시
{formError && <ErrorMessage>{formError}</ErrorMessage>}
<Button variant="primary" onClick={handleSubmit}>Save</Button>
```

### 1.4 삭제 확인

```javascript
// ✅ 삭제 등 되돌릴 수 없는 작업만 confirm 사용
if (!window.confirm('Delete this item? This action cannot be undone.')) {
  return;
}
```

### 1.5 이모지/아이콘 금지

- 페이지 내 안내 메시지에 이모지 사용 금지
- 경고 아이콘, 장식용 이모지 등 UI에 넣지 않음
- 텍스트만으로 명확하게 전달

---

## 2. 공통 컴포넌트 사용

### 2.1 필수 Import

```typescript
// 페이지 레이아웃
import {
  Container,
  Header,
  Title,
  ActionSection,
  Content,
  Button
} from '../../components/UI';

// 통계 카드
import {
  StatsGrid,
  StatCard,
  StatValue,
  StatLabel,
  StatDescription
} from '../../components/UI';

// 필터 (Admin 페이지)
import { FilterBar, SearchInput, FilterSelect } from '../../components/Common/FilterComponents';

// 모달 & 폼
import {
  Modal,
  ModalWarning,
  FormRow,
  FormGroup,
  FormLabel,
  FormInput,
  FormSelect,
  FormTextArea,
  ModalButton
} from '../../components/UI';

// 테이블
import {
  Table,
  TableHeader,
  TableRow,
  EmptyState
} from '../../components/UI';
```

### 2.2 페이지 구조

```jsx
<MainLayout>
  <Container>
    <Header>
      <Title>Page Title</Title>
      <ActionSection>
        <Button variant="primary" onClick={handleAdd}>Add New</Button>
      </ActionSection>
    </Header>

    <Content>
      {/* 1. 통계 카드 (선택) */}
      <StatsGrid>
        <StatCard>...</StatCard>
      </StatsGrid>

      {/* 2. 필터 바 */}
      <FilterBar>
        <SearchInput placeholder="Search..." />
        <FilterSelect>...</FilterSelect>
      </FilterBar>

      {/* 3. 테이블 또는 그리드 */}
      <Table>...</Table>
    </Content>
  </Container>
</MainLayout>
```

### 2.3 페이지 헤더 ⚙️ Settings 단축 (산업 표준 — 2026-05-11 도입)

Stripe/Toast/Square 패턴: 페이지 우상단 ⚙️ 아이콘 → 관련 Settings 페이지/탭으로 deep link. 모든 페이지에서 일관된 UX.

```jsx
// PageHeader 에 settingsHref + settingsLabel 전달
<PageHeader
  title="Reservations"
  settingsHref={`/restaurant/${restaurantId}/settings?tab=reservation`}
  settingsLabel="Reservation settings"
>
  <Button onClick={handleNew}>+ New</Button>
</PageHeader>
```

**또는 어디서든 단독 사용:**
```jsx
import { PageSettingsLink } from '../components/Common/PageHeader';
<PageSettingsLink to="/restaurant/1/settings?tab=membership" label="Membership settings" />
```

**원칙:**
- 관련 Settings 탭이 **실제 존재**하고 **의미적으로 적합**할 때만 추가. 부적합한 deep link 보다 ⚙️ 없는 게 정직.
- 신규 사용자 안내는 별도 — v3.27 Walkthrough 시스템이 담당. 가이드 패널 중복 금지.
- 동작: 36×36 button, `#6B7280` → `#635BFF` hover, `transition: all 0.15s`, focus-visible 2px outline.

**현재 적용 (4 페이지):**
- Reservations → `?tab=reservation`
- LiveOrders → `?tab=operations`
- KitchenDisplay → `?tab=kitchenStations`
- Customers → `?tab=membership`

---

### 2.4 사이드바 2단 구조 (2026-05-11 도입)

모든 역할(System Admin / Brand / Foodcourt / Owner / Supplier / Restaurant Admin)이 동일한 2단 사이드바 사용 (Sentry / Stripe / Linear 패턴).

**구조** (v3.36 폭 축소 + 동적 반응형):
- **1뎁스 (좌측 카테고리 rail)**: **180px** (collapsed 64px), 배경 `#EEF0F4`, lucide-react 라인 아이콘 + 라벨. RailItem padding `6px 10px` + gap 8px
- **2뎁스 (sub-menu panel)**: **180px** white, 텍스트만 (아이콘 없음). collapse 가능 (`ChevronsLeft`) → localStorage 저장. collapsed 상태에서 1뎁스 hover → floating popover
- **2뎁스 자동 접힘 (v3.36+)**: 윈도우 가로 폭 **≤1280px** (10-12" POS) 진입 시 자동 collapsed 강제 (localStorage 옛 값 무시). >1280px 일 때만 사용자 토글값 존중. `useEffect` resize listener (120ms debounce) 로 동적 폭 변경 시 즉시 반응 — 리프레시 불필요. ≤768px 에서 1뎁스도 CSS @media translateX(-100%) 햄버거 모드
- **사이드바 헤더**: 로고 max 100×40px, padding `14px 14px`, gap 10px (로고 ↔ 토글 사이 여백)
- **푸터 4요소 (Refer & Earn / Install App / Language / Profile)**: 펼침 상태는 풀폭 카드. 1뎁스 수동 접힘(64px) 시 40×40 icon rail 자동 재배치 — Gift+잔액 dot, Download, 깃발 이모지, 이니셜 아바타. hover translateY(-1px) + shadow + tooltip
- **헤더 통일**: SidebarHeader / SecondaryHeader / PageHeader 모두 `height: 80px / box-sizing: border-box` strict (회색 라인 한 줄 정렬)

**Active / Hover**:
- 1뎁스 active: 흰 배경 (`#FFFFFF`) + 좌측 3px 보라 라인 + 글자 보라 (`#635BFF`, font-weight 600)
- 2뎁스 active: `#F0F4FF` 배경 + 좌측 3px 보라 라인 + 글자 보라
- Hover: 글자만 보라 (배경 없음) — active 일 때 hover 시에도 active 배경 유지

**카테고리 데이터 구조** (`MainLayout.tsx` 의 `AdminCategory`):
```ts
type AdminCategory = {
  id: string;
  label: string;
  icon: React.ReactNode;
  path?: string;                 // 단독 메뉴 (sub-menu 없음)
  items?: AdminSubItem[];        // 2뎁스 sub-menu
  hasPending?: boolean;          // 알림 dot
  visible?: boolean;             // 권한 가시성
  openInNewTab?: boolean;        // 풀화면 메뉴 (POS Terminal, Floor Plan 등)
  mobileOrder?: boolean;         // Mobile Order 전용 (slug fetch 후 새 창)
};
```

**규칙**:
- 풀화면 메뉴 (POS Terminal / Floor Plan / Kitchen Display / Customer Display / Mobile Order) 는 1뎁스 단독 + `openInNewTab: true`
- Reports 같이 페이지 안 탭이 명확한 메뉴는 1뎁스 카테고리 + 탭을 2뎁스 sub-menu 로 (`/path?tab=xxx` URL)
- Settings 카테고리는 실제 설정 페이지만 (Company Info / Site Settings / Notifications / System Config 등). 다른 의미의 페이지는 별도 카테고리

---

### 2.5 화면 뼈대·반응형 규칙 (2026-11-10 전 역할 통일 — Fable 설계 `.claude/fable-design-20261110-ui-unify-responsive.md`)

**뼈대 순서(목록형 화면)**: 머리(제목 + 행동) → 통계 카드 → 탭 → 필터(**검색 먼저** → 고르기 → 행동) → 목록 → 쪽 나눔. 예외: 탭마다 통계가 다른 화면은 탭이 통계 위.

| 부품 | 규칙 (로컬로 다시 만들지 말 것) |
|---|---|
| 머리 `Header`·`Title`·`ActionSection`·`HeaderRight` (UI/PageComponents) | 로컬 복사본 금지. 버튼 순서 = 보조 왼쪽 → 주 행동 오른쪽(보라 1개). 폰에선 행동 줄이 균등 폭 |
| 통계 `StatsGrid`·`DashboardStatsGrid` | 카드 수만큼 한 줄(1~6장, 5장 ≤1024 은 3+2 넓게, 7장은 끝 카드 두 칸) · 600 미만 2열(홀수 끝 두 칸) · ≤1024 낮은 카드(96px 이하 목표) |
| 탭 `Common/TabComponents`·`UI/Tabs` | **한 줄 + 그 줄만 가로 밀기**(스크롤 막대 숨김·고른 탭 자동으로 보이게·밀어도 페이지 안 흔들림). 줄바꿈 금지. 예외: Live Orders 상태 탭(06-15 승인 줄바꿈) |
| 필터 `FilterBar`·`SearchInput`·`FilterSelect` / `ListControlsBar` | 검색칸 먼저 · 태블릿에서 검색칸이 남는 폭 채움 · 폰은 칸마다 전폭, 행동 버튼 줄 전폭 |
| 표 `DataTable` | ≤1024 카드: 칸 전부 왼쪽, 칸마다 `data-label` 필수 · 빈 상태는 `<tr><td colSpan><DataTableEmpty>` (표 몸통에 바로 넣지 말 것) · 카드·상자 안에 표를 바로 넣으면 `DataTableScroll` 로 감싸 오른쪽 열이 화면 밖으로 안 나가게 |
| 카드 격자 | `grid-template-columns` 는 `minmax(0, 1fr)` / `minmax(min(Npx, 100%), 1fr)` — 그냥 `1fr`·`minmax(400px,1fr)` 은 폰에서 칸보다 넓어짐 · 카드 글 칸(flex:1)엔 `min-width: 0` (꼬리표가 화면 밖으로 밀림) |
| 누름 크기 | 관리 화면 32px 이상 · 행 행동 = 공용 `IconButton` 32×32 회색 |
| 빈 상태 | 글자만(아이콘 그림 없음) · 제목·안내 같은 14px · 목록 자리 전폭 |

**반응형 판정 폭**: 375 · 768 · 1024 · 1100 · 1366 (1100 = 표↔카드 경계 바로 위, 사이드바 2단). 실측 도구·탐지기: 작업방 a70016ad `sweep2.js`·`measure2.js`(R1 잘림 · R3 통계 · R4 탭 줄 · R5 필터 · R6 카드 정렬 · R7 빈 상태 · R8 누름 크기 · R12 오류 글자 · R13 아래 띠 가림).

#### 2.5.1 «기능 알아보기» 규칙 (2026-11-18 — Fable 설계 `.claude/fable-design-20261118-mobile-tablet-header-table.md` · 리스트업 `.claude/listup-20261118-mobile-tablet.md`)

| 항목 | 규칙 |
|---|---|
| 칸 많은 표(9칸급) | 태블릿 가로에서도 카드로: `<DataTable data-card-upto="1280">` — 1025~1280 에서 ≤1024 와 같은 카드(칸 이름·왼쪽 정렬·행동 줄 아래). 전체 기준점 1024 는 그대로 |
| 표 상태(1025~1440) | 칸 여백 세로 12·가로 10 · 금액(`align="right"`) 칸 줄바꿈 금지. 날짜·행 버튼까지 줄바꿈 금지하면 1366·2단 사이드바에서 버튼이 칸 밖으로 밀림(실측 — 하지 말 것) · 상태 꼬리표는 `word-break: keep-all`(«대/기/중» 쪼개짐 방지) |
| 카드 칸 이름 | `data-label={t('…')}` — 영어 글자 하드코딩 금지(한국어 화면에 INVOICE·ISSUER 로 보였음) |
| 상태·우선순위·종류 «값» | 화면에 찍을 땐 `statusLabel(t, 값)` (`utils/statusLabel.ts` — common `status.*` → `statusExtra.*` → 첫 글자 대문자). 비교·조건엔 원래 값 |
| 역할 이름 | `getRoleDisplayName(role, t)` (`utils/roleDisplay`) — `user.role` 을 그대로 찍지 말 것 |
| 그림만 있는 버튼 | 누구나 아는 그림(× ‹ ☰ ⋯ 검색·내려받기·인쇄·연필·휴지통·복사·새로고침·종)만 그림만 허용, 그것도 `aria-label`·`title` 을 지금 언어로 |
| 떠 있는 띠·알림 | 사이드바·하위 메뉴 창([data-sec-popover])·결제 줄을 덮지 않게 — 왼쪽 기준은 본문 칸 · ≤1024 는 한 줄로 접기 |
| 폰 머리줄(≤480) | 매장·역할 전환은 아랫줄 전체(글자) · 새 CSS 문법(`:has`)에 기대지 않고 속성(`data-two-row`)으로 가름 |

#### 2.5.2 «폰 요약 카드» 규칙 (2026-11-30 — Fable 설계 `.claude/fable-design-20261130-mobile-sales-stock-products.md` · 점검 `.claude/fable-review-20261130-mobile-sales-stock-products.md`)

폰(≤768px · `hooks/useIsPhone`)에서 칸 많은 업무 목록은 표를 세로로 쌓지 않고 **요약 카드**로 그린다. 769px 이상은 표 그대로. 첫 적용: 판매 주문 · 재고 목록 · 브랜드 상품. 발주(새 발주)는 2026-12-25 — 담기 목록이라 카드 대신 한 가지 줄 배치 + «위쪽 접기»(설계 `.claude/fable-design-20261225-po-mobile.md`).

| 항목 | 규칙 |
|---|---|
| 카드 | `components/UI/MobileListCard` — 요약 2~3줄(칸 이름 없이 위치·굵기로) · 누르면 그 자리에서 펼침 · 왼쪽 4px 띠 빨강(막힘)/주황(할 일) · 로컬 카드 새로 만들지 말 것 |
| 중요한 것 | 가장 급한 경고 1개만 `MobileTag`(12px 굵게) + `+n` · 꼬리표 줄은 한 줄(넘치면 말줄임) |
| 버튼 | «지금 할 일» 1개(44px) + `⋯`(`OverflowMenu presentation="sheet"`) · 못 하는 항목은 흐리게 + 이유를 글로(`description`) · 빨강은 맨 아래 |
| 목록 위 | 첫 건이 첫 화면 40% 안 — 고르기 칸은 `FilterSheetButton` 하나로 · 설명·통계는 접기 · 한 줄 조각은 `components/UI/MobileControls` |
| 상세 창 | `Modal phoneFullScreen`(켠 창만) · 아래 버튼 한 줄(≤80px) |
| 기준 숫자 | 360×740 · 390×844 둘 다: 접힌 카드 ≤150px(버튼 줄 없으면 ≤110) · 첫 화면 3건 이상 · 가로 밀림 0 · 누르는 곳 44px · 글씨 12px 이상 |
| 다음 적용 | 발주 내역 · 청구서 · Stock Items · 공급업체 · 매장 쪽 같은 목록(폰 실측 한 건 높이 큰 순) |


## 3. 컬러 팔레트

### 3.1 기본 색상

| 용도 | 색상 코드 | 사용처 |
|------|-----------|--------|
| Primary | `#635BFF` | 주요 버튼, 포커스 |
| Primary Hover | `#5A51E6` | 버튼 호버 |
| Text Dark | `#0A2540` | 제목, 주요 텍스트 |
| Text Gray | `#6B7280` | 부제목, 설명 |
| Text Light | `#6B7C93` | 라벨, 힌트 |
| Border | `#E6EBF1` | 테두리, 구분선 |
| Background | `#FAFBFC` | 페이지 배경 |
| Card Background | `#FFFFFF` | 카드 배경 |

### 3.2 상태 색상

| 상태 | Background | Text Color |
|------|------------|------------|
| Success/Active | `#ECFDF5` | `#059669` |
| Error/Danger | `#FEE2E2` | `#DC2626` |
| Warning | `#FEF3C7` | `#D97706` |
| Info | `#DBEAFE` | `#2563EB` |
| Inactive | `#F3F4F6` | `#6B7280` |

---

## 4. 버튼 스타일

### 4.1 버튼 Variants

```jsx
// Primary - 주요 액션
<Button variant="primary">Save</Button>

// Secondary - 보조 액션
<Button variant="secondary">Cancel</Button>

// Danger - 삭제, 위험한 액션
<Button variant="danger">Delete</Button>
```

### 4.2 버튼 크기

```jsx
<Button size="small">Small</Button>   // padding: 8px 14px
<Button size="medium">Medium</Button> // padding: 12px 20px (기본)
<Button size="large">Large</Button>   // padding: 16px 28px
```

### 4.2.1 상태 전환 액션 버튼 (테이블/리스트 인라인)

**규칙:** 테이블 행 안의 상태 전환 액션 버튼은 LiveOrders 패턴을 그대로 따른다. **새 색 발명 금지** — LiveOrders 에서 이미 쓰는 색만 사용.

**공용 컴포넌트** (모든 페이지에서 import):
- `ActionButton`, `ActionButtons`, `IconButton` from `components/UI/TableComponents`

**LiveOrders 색 팔레트 (이것 외 사용 금지):**
| 색 | 값 | 용도 |
|----|----|------|
| Green | `#10B981` | 단계 전환 (advance to next status) — Confirm / Arrived / Seated / Completed / Mark Ready 등 |
| Gray  | `#9CA3AF` | 중립 부정 상태 — No-show / Served 등 단계전환은 아니지만 진행이 아닌 상태 |
| Amber | `#F59E0B` | 결제 경고 — Proceed Without Payment 등 |
| Red   | `#FF6B6B` | 모달 내 destructive — Delete confirm, Cancel confirm |

**3 종 분류:**
| 종류 | 컴포넌트 + 색 | 용도 |
|------|--------------|------|
| **단계 전환 (Forward)** | `<ActionButton style={{ background: '#10B981', borderColor: '#10B981', color: 'white' }}>` | 다음 단계로 진행 |
| **Cancel / Decline** | `<IconButton variant="delete">×</IconButton>` (변형은 `delete`) | 취소 — compact, 비파괴적 |
| **No-show / 중립 부정** | `<ActionButton style={{ background: '#9CA3AF', borderColor: '#9CA3AF', color: 'white' }}>` | cancel 과 구분 필요한 중립 상태 |

```jsx
import { ActionButton, ActionButtons, IconButton } from 'components/UI/TableComponents';

<ActionButtons>
  {/* ✅ 단계 전환 */}
  <ActionButton
    onClick={() => changeStatus(id, 'confirmed')}
    style={{ background: '#10B981', borderColor: '#10B981', color: 'white' }}
  >Confirm</ActionButton>

  {/* ✅ No-show */}
  <ActionButton
    onClick={() => markNoShow(id)}
    style={{ background: '#9CA3AF', borderColor: '#9CA3AF', color: 'white' }}
  >No-show</ActionButton>

  {/* ✅ Cancel - 아이콘 버튼 */}
  <IconButton variant="delete" onClick={() => cancel(id)} title="Cancel">×</IconButton>
</ActionButtons>

// ❌ 금지 — 새 색 발명 (status badge fg 같은 진한 Material 색)
<ActionButton style={{ background: '#2E7D32', color: 'white' }}>Confirm</ActionButton>

// ❌ 금지 — 파스텔 bg 채움
<ActionButton style={{ background: '#E8F5E9', color: '#2E7D32' }}>Confirm</ActionButton>

// ❌ 금지 — 자체 styled-component (공용 컴포넌트 import 해서 사용)
const MyActionBtn = styled.button`...`;
```

**참조 구현:** `pages/LiveOrders/LiveOrdersPage.tsx` (정본), `pages/Reservations/ReservationsTimelinePage.tsx`

### 4.3 주요 액션 버튼 배치 (필수)

**규칙:** 상세 페이지의 주요 진행 액션 (예: Proceed, Submit, Save & Continue) 버튼은 **반드시 상단과 하단 양쪽에 배치**한다.

**이유:**
- 긴 폼 스크롤 시 사용자가 하단 버튼에 도달하기 번거로움
- 상단 헤더의 액션 버튼은 즉시 발견 가능
- 전형적인 모바일 UX 패턴

**패턴:**
```jsx
// 헤더 내 우측에 ActionRow 배치
<DetailHeader>
  <DetailTitle>...</DetailTitle>
  <HeaderActions>
    {primaryAction && <Button variant="primary" onClick={...}>Proceed to Setup →</Button>}
  </HeaderActions>
</DetailHeader>

// 페이지 하단에도 동일 버튼
<ButtonRow>
  {primaryAction && <Button variant="primary" onClick={...}>Proceed to Setup →</Button>}
</ButtonRow>
```

### 4.3-1 필수는 «서버가 막는 것»만 (2026-09-12 Irene 지시)

> 원문: 「모든 폼들 필수랑 아닌 거 표시가 없어. 필수를 최소화하고 불편함 없게 하자.」

- **기준**: 화면의 필수 = **서버가 400 으로 되돌리는 칸**만. 서버가 안 막으면 별표를 붙이지 않는다(실측 사례: 브랜드 상품 화면은 별표 4곳인데 서버는 이름·단위 정도).
- **표시는 한 방식**: 공용 `components/Form/FormComponents.tsx` 의 `FormLabel` 에 `required` 속성 → 라벨 뒤 빨간 `*`. **화면마다 로컬 `RequiredStar` 를 새로 만들지 않는다.**
  - **구현됨(2026-09-13)**: `FormLabel` 은 `styled.label<{ required?: boolean }>` 이고 `&::after { content:' *' }` 로 별을 붙인다. 라벨 안에 `<span>*</span>` 를 손으로 넣지 않는다.
    `components/UI/Modal.tsx` 의 `FormLabel` 도 같은 모양으로 맞췄다(두 곳 다 같은 색 `#EF4444`).
  - 로그인 전 화면처럼 공용 부품을 못 쓰는 곳(가입)은 **로컬 라벨에 같은 `required` 속성**을 달아 모양을 맞춘다 — 별표를 손으로 넣는 방식으로 돌아가지 않는다.
  - 적용 순서: ①무료 발주 등급 경로(가입·매장 회사정보) ✅ ②자주 쓰는 폼(상품·재료·재고·매장 설정) ③나머지.
- **선택 칸에는 아무 표시도 하지 않는다.** 별표 없음 = 선택. 「선택」 배지를 달면 화면만 복잡해진다.
- **막지 않는다.** 저장·다음 버튼은 항상 활성 — 누르면 누락 칸으로 데려간다(아래 §4.4).
- **자동저장 폼**(설정·계약 상세)은 빈 값도 저장되므로, 별표는 «아직 안 채운 칸» 표시일 뿐 저장을 막는 장치가 아니다.
- ⚠ 2026-09-12 실측: 표시를 쓰는 파일 **5개** / 폼이 있는 파일 **약 178개** — 대부분의 폼에 표시가 없다. 폼을 새로 만들거나 고칠 때 이 규칙으로 정리한다.

### 4.4 필수 항목 미입력 — "클릭 허용 + 자동 안내" 패턴 (2026-04-19 개정)

**규칙:** 필수 필드 미입력 상태에서도 진행/저장 버튼은 **활성 상태 유지**. 클릭 시 자동으로 해당 섹션을 펼치고 누락 필드로 스크롤 + 시각 하이라이트를 띄운다.

**이전 정책 (disabled + tooltip) 폐기 이유:**
- 여러 섹션/탭이 있는 폼에서 사용자가 "왜 disabled인지" 파악 불가 (누락 필드가 다른 영역에 숨어 있음)
- Tooltip은 hover/long-press 로만 노출되어 모바일 환경에서 발견 어려움
- 클릭 후 안내 패턴이 visibility of system status (Nielsen #1) 측면에서 우수

**패턴:**
```jsx
const sectionReqs = getSectionRequirements(form, contract, nextStage);
// 배너에 부족 필드 집계 표시 (상시 노출)
{sectionReqs.length > 0 && (
  <RequiredBanner>
    ⚠ {sectionReqs.length} required
    {groupBySection(sectionReqs).map(g => (
      <Chip onClick={() => openSectionAndScroll(g.section, g.firstField)}>
        {g.label} ({g.count})
      </Chip>
    ))}
  </RequiredBanner>
)}

<Button onClick={() => {
  if (sectionReqs.length > 0) {
    setAttemptedSave(true);
    openSectionAndScroll(sectionReqs[0].section, sectionReqs[0].fieldKey);
    return;
  }
  handleProceed();
}}>
  Proceed to Setup →
</Button>
```

**필수 시각 요소:**
- Label 옆 빨간 `*` 표시 (시각적 마킹)
- **RequiredBanner 상단 노출** — 부족 필드 전체 집계 + 섹션별 chip 네비게이션
- **attemptedSave 상태**: true 시 미입력 필드 `field-error` 클래스 → 빨간 테두리 + `field-error-msg` 인라인 메시지
- **field-highlight 클래스**: chip 클릭 대상 필드에 1.2s × 2회 보라 pulse 애니메이션
- `data-field-key="xxx"` 속성으로 scroll target 지정

**실제 구현 참조:** `components/Contract/ContractDetail.tsx` — FormAccordion + RequiredBanner + fieldShellClass 조합 패턴

---

## 5. 모달 사용

### 5.1 기본 모달

```jsx
<Modal
  isOpen={showModal}
  onClose={() => setShowModal(false)}
  title="Modal Title"
  size="medium"  // 'small' | 'medium' | 'large'
  footer={
    <>
      <ModalButton variant="secondary" onClick={() => setShowModal(false)}>
        Cancel
      </ModalButton>
      <ModalButton variant="primary" onClick={handleSubmit} disabled={saving}>
        {saving ? 'Saving...' : 'Save'}
      </ModalButton>
    </>
  }
>
  {/* 모달 내용 */}
  <FormGroup>
    <FormLabel>Field Name</FormLabel>
    <FormInput value={value} onChange={handleChange} />
  </FormGroup>

  {/* 에러 메시지 (푸터 바로 위에) */}
  {formError && <ModalWarning>{formError}</ModalWarning>}
</Modal>
```

### 5.2 모달 사이즈

| Size | Max Width |
|------|-----------|
| small | 400px |
| medium | 600px |
| large | 800px |

---

## 6. 폼 컴포넌트

### 6.1 기본 폼 구조

```jsx
<FormGroup>
  <FormLabel>Field Label</FormLabel>
  <FormInput
    type="text"
    value={value}
    onChange={(e) => setValue(e.target.value)}
    placeholder="Enter value"
  />
</FormGroup>
```

### 6.2 2열 레이아웃

```jsx
<FormRow>
  <FormGroup>
    <FormLabel>First Name</FormLabel>
    <FormInput value={firstName} onChange={...} />
  </FormGroup>
  <FormGroup>
    <FormLabel>Last Name</FormLabel>
    <FormInput value={lastName} onChange={...} />
  </FormGroup>
</FormRow>
```

### 6.3 날짜 입력 컴포넌트 (필수)

**`<input type="date">` 사용 금지** — 브라우저별로 스타일 다름. 반드시 아래 컴포넌트 사용:

```jsx
import DateField from '../../components/Common/DateField';
import DateRangeField from '../../components/Common/DateRangeField';

// 단일 날짜 (due_date, signing_date, received_date 등)
<DateField
  value={form.due_date}
  onChange={(v) => setForm({ ...form, due_date: v })}
  disabled={!isEditable}
/>

// 범위 날짜 (start + end 한 세트)
<DateRangeField
  startDate={form.start_date}
  endDate={form.end_date}
  onChange={(s, e) => setForm({ ...form, start_date: s, end_date: e })}
  disabled={!isEditable}
/>
```

- CalendarPicker와 동일한 보라색(#635BFF) 팔레트 사용
- 날짜 표시 포맷 자동 적용 (`Apr 17, 2026` 형식)
- Clear(×) 버튼 자동 제공
- Today 단축 버튼 포함 (DateField)
- 창(Modal) 안에서 쓸 때는 `dropdownPortal="fit"` — 창 아래에 잘리지 않고, 자리가 없으면 위로 펼침 (폰은 아래에서 올라오는 모양 그대로)

### 6.4 금액/퍼센트 입력 (Contract 등)

```jsx
// ContractDetail.tsx 내부 CurrencyInput/PercentInput 패턴 참고
<CurrencyInput currency="MYR" value={value} onChange={setValue} />
// 결과: [ RM | 5000.00 ]

<PercentInput value={value} onChange={setValue} />
// 결과: [ 5 | % ]
```

---

## 7. 에러 메시지 컴포넌트

### 7.1 모달 내 에러 (ModalWarning 사용)

```jsx
// components/UI/Modal.tsx에서 import
import { ModalWarning } from '../../components/UI';

// 모달 내 버튼 위에 배치
{formError && <ModalWarning>{formError}</ModalWarning>}
```

### 7.2 페이지 내 에러 (직접 정의)

```typescript
const ErrorMessage = styled.div`
  color: #DC2626;
  font-size: 14px;
  margin-top: 8px;
  margin-bottom: 8px;
  padding: 12px 16px;
  background: #FEE2E2;
  border: 1px solid #FECACA;
  border-radius: 8px;
`;
```

---

## 8. 필터 컴포넌트 (Admin 페이지)

### 8.1 기본 사용법

```jsx
import { FilterBar, SearchInput, FilterSelect } from '../../components/Common/FilterComponents';

<FilterBar>
  <SearchInput
    placeholder="Search..."
    value={searchTerm}
    onChange={(e) => setSearchTerm(e.target.value)}
  />
  <FilterSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
    <option value="">All Status</option>
    <option value="active">Active</option>
    <option value="inactive">Inactive</option>
  </FilterSelect>
</FilterBar>
```

### 8.2 상세 가이드

> `/var/www/dev-frontend/FILTER_STYLE_GUIDE.md` 참조

---

## 9. 상태 Badge

### 9.1 공통 StatusBadge (CommonStyles에서 import)

```jsx
import { StatusBadge } from '../../components/UI';

<StatusBadge status="active">Active</StatusBadge>
<StatusBadge status="inactive">Inactive</StatusBadge>
<StatusBadge status="error">Error</StatusBadge>
```

### 9.2 주문 상태 Badge

> `/var/www/dev-frontend/ORDER_STATUS_STYLE_GUIDE.md` 참조

---

## 10. Select 컴포넌트

### 10.1 기본 사용법

```jsx
import { Select } from '../../components/UI';

<Select value={value} onChange={handleChange}>
  <option value="">Select...</option>
  <option value="1">Option 1</option>
</Select>
```

### 10.2 상세 가이드

> `/var/www/dev-frontend/src/components/UI/SELECT_COMPONENT_GUIDE.md` 참조

---

## 11. 금지 사항 체크리스트

### ❌ 절대 하지 말 것

- [ ] `alert()` 사용
- [ ] `window.alert()` 사용
- [ ] 성공 메시지 팝업/토스트 표시
- [ ] 이모지를 UI 텍스트에 사용
- [ ] 페이지 내에서 새로운 styled-component로 동일한 컴포넌트 재정의
- [ ] 공통 컴포넌트 무시하고 직접 스타일 작성

### ✅ 반드시 할 것

- [ ] 에러 메시지는 버튼 근처에 인라인으로 표시
- [ ] 성공 시 모달 닫기 + 데이터 리프레시만
- [ ] 공통 UI 컴포넌트 import해서 사용
- [ ] 삭제 확인은 ConfirmModal 사용 (window.confirm 금지)

---

## 12. 자동저장 (AutoSaveField)

설정 페이지에서는 Save 버튼 대신 AutoSaveField 컴포넌트를 사용합니다.

### 12.1 사용법
```tsx
import AutoSaveField from '../../components/Common/AutoSaveField';

// Input — 자동 onChange 감지, ref 불필요
<AutoSaveField onSave={handleSave}>
  <Input value={...} onChange={(e) => setState(e.target.value)} />
</AutoSaveField>

// Select
<AutoSaveField onSave={handleSave} type="select">
  <Select value={...} onChange={(e) => setState(e.target.value)}>...</Select>
</AutoSaveField>

// Toggle — ToggleSwitch만 감싸기 (Toggle 전체 X)
<Toggle>
  <ToggleLabel>Label</ToggleLabel>
  <AutoSaveField ref={toggleRef} onSave={handleSave} type="toggle">
    <ToggleSwitch>
      <ToggleInput onChange={(e) => { setState(...); toggleRef.current?.triggerSave(); }} />
      <ToggleSlider />
    </ToggleSwitch>
  </AutoSaveField>
</Toggle>

// Image — ref + 수동 triggerSave 필수
<AutoSaveField ref={imageRef} onSave={handleSave} type="image">
  <ImageUploadDropzone value={...} onChange={(v) => { setState(v); imageRef.current?.triggerSave(); }} />
</AutoSaveField>

// Radio 버튼 — 각 옵션을 개별 AutoSaveField로 감싸기
<div style={{ display: 'flex', gap: '12px' }}>
  <AutoSaveField ref={optionARef} onSave={handleSave} type="toggle" style={{ flex: 1 }}>
    <label>
      <input type="radio" checked={value === 'a'} onChange={() => { setState('a'); optionARef.current?.triggerSave(); }} />
      Option A
    </label>
  </AutoSaveField>
  <AutoSaveField ref={optionBRef} onSave={handleSave} type="toggle" style={{ flex: 1 }}>
    <label>
      <input type="radio" checked={value === 'b'} onChange={() => { setState('b'); optionBRef.current?.triggerSave(); }} />
      Option B
    </label>
  </AutoSaveField>
</div>
```

### 12.4 필수 규칙
- **모든 설정 입력은 반드시 AutoSaveField로 감싸야 한다** (예외 없음)
- **커스텀 컴포넌트** (ImageUploadDropzone, 라디오, 커스텀 셀렉트)는 ref + 수동 triggerSave 필수
- **네이티브 input/select**는 AutoSaveField가 onChange를 자동 감지하므로 ref 불필요
- **라디오/체크박스**: 클릭한 항목에 저장 아이콘이 나오도록 각각 개별 AutoSaveField
- **handleSave() 직접 호출 금지** — 항상 AutoSaveField의 triggerSave()를 통해야 함 (stale state 방지)

### 12.2 타입별 배지 위치
| type | 위치 | debounce |
|------|------|----------|
| input (기본) | 입력란 우측 안 | 2초 |
| select | 우측 상단 코너 | 300ms |
| toggle | ToggleSwitch 위 오버레이 | 300ms |
| image | 드롭존 우측 하단 | 300ms |
| list | 그룹 우측 상단 | 300ms |

### 12.3 배지 스타일
- Saved: 파스텔 녹색 (#D1FAE5) + 진한 녹색 체크 (#065F46) — LiveOrders Served 스타일
- Saving: 스피너 (#E6EBF1 + #8898AA)
- Error: 빨간색 (#EF4444)

---

## 13. 관련 문서

| 문서 | 경로 | 내용 |
|------|------|------|
| Filter Guide | `/var/www/dev-frontend/FILTER_STYLE_GUIDE.md` | 필터 컴포넌트 |
| Order Status Guide | `/var/www/dev-frontend/ORDER_STATUS_STYLE_GUIDE.md` | 주문 상태 Badge |
| Select Guide | `/var/www/dev-frontend/src/components/UI/SELECT_COMPONENT_GUIDE.md` | Select 컴포넌트 |
| UI Components | `/var/www/dev-frontend/src/components/UI/README.md` | Modal, Form 컴포넌트 |

---

## 13. 새 기능 개발 시 체크리스트

### 개발 전

- [ ] 이 가이드 문서 읽기
- [ ] 유사한 기존 페이지 참조 (RestaurantsPage, PlansPage 등)
- [ ] 필요한 공통 컴포넌트 확인

### 개발 중

- [ ] `alert()` 사용하지 않음
- [ ] 에러는 인라인으로 표시
- [ ] 성공 메시지 표시 안함
- [ ] 공통 컴포넌트 사용

### 개발 후

- [ ] 디자인 일관성 확인
- [ ] 모바일 반응형 확인

---

**마지막 업데이트:** 2026-04-19 (4.4 개정 — "클릭 허용 + 자동 안내" 패턴 / Accordion 패턴 규정 추가)
**기준 파일:** Admin Pages (RestaurantsPage.tsx, PlansPage.tsx, ManagersPage.tsx), Contract Detail (ContractDetail.tsx + FormAccordion)

---

## 14. 다중 섹션 폼 — Accordion 패턴 (2026-04-19)

**규칙:** 계약서·상세 프로파일·설정 같이 "하나의 대상을 여러 섹션으로 편집"하는 페이지는 **Tab 대신 Accordion** 사용.

**Tab vs Accordion 선택 기준:**
- **Tab**: 서로 독립적인 맥락 (예: Admin 메뉴 카테고리, Settings 대분류)
- **Accordion**: 하나의 문서/대상을 분할 편집 (예: 계약서, 프로파일, 상세 폼)

**이유:**
- Tab은 다른 섹션의 필수 필드 상태를 숨김 → "버튼 왜 disabled" 혼란
- 계약서는 사용자 멘탈 모델상 단일 문서 → 전체 진행도를 한눈에 봐야 함

**사용:**
```jsx
import { FormAccordion, FormAccordionSection } from 'components/UI';

<FormAccordion expanded={expandedSet} onChange={setExpandedSet}>
  <FormAccordionSection
    id="parties"
    title="Parties"
    status="required"        // complete | required | optional | empty
    statusLabel="⚠ 2 required"
  >
    ...sections inside...
  </FormAccordionSection>
</FormAccordion>
```

**동작 규칙:**
- 진입 시 모든 섹션 접힘 (auto-expand 금지 — 사용자가 직접 선택)
- 동시 펼침 허용 (exclusive 아님)
- URL `?section=foo,bar` 로 상태 기록
- 외곽 박스 없음, 섹션 사이 `border-bottom 1px` 만
- 안쪽 `<Section>` 카드가 자기 영역 제공 (중첩 박스 금지)
- 섹션 상태 배지 색: complete=#D1FAE5/#065F46, required=#FEF3C7/#92400E, optional/empty=투명

**참조 구현:** `components/Contract/ContractDetail.tsx`
