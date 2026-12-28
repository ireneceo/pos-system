# 신규고객 방문 늘리기 — 언어별 검색어 · 연결 방법

> 2026-12-28 조사 (작업방 ebff43c6 · Irene «신규고객 방문 올릴 방법 찾아내줘. 언어별로 키워드나 연결방법»).
> 한국어 글은 만들지 않는다(`docs/SEO_OPERATIONS.md` 머리말). 효과는 관리자 «방문·가입» 화면으로 본다.

## 1. 지금 상태 (2026-12-28 확인)
- 운영에 시험·데모 아닌 업체 관리자 계정 8개, 마지막 생성 2026-06-09. 문의 3건(3월) · 장비 견적 1건(4월) · 추천 링크 클릭 0.
- 블로그 조회 합계: 영어 477(103편) · 중국어 65(12편) · 말레이어 0(12편). 조회는 새로고침도 세므로 사람 수가 아니다.
- `purplehere.com` 은 이름으로 검색하면 나온다. 업종 검색어(POS·QR 주문)로는 조사한 5개 검색에서 나오지 않았다.
- 운영 `sitemap.xml` 에 비교 글(`purplehere-vs-…`)이 없다. 개발에는 들어 있어 다음 배포 때 나간다.

## 2. 근거와 한계
- **[자동완성]** 구글 자동완성(지역 말레이시아)에 실제로 뜬 말 — 사람들이 친다는 뜻이지만 **검색 횟수는 아니다**.
- **[후보]** 우리 기능과 맞지만 자동완성에 안 뜬 말 — 검색이 적을 수 있다.
- 월 검색량·우리 순위는 **확인 못 함**. 서치콘솔 자료가 있어야 한다(§6).

## 3. 언어별 검색어

### 말레이어 (먼저)
| 검색어 | 근거 | 데려갈 곳 |
|---|---|---|
| sistem pos restoran · sistem pos kedai makan | 자동완성 | 새 글 «식당용 POS 고르기·가격»(기존 `cara-pilih-pos-restoran-malaysia` 에서 연결) |
| sistem pos murah · sistem pos percuma · sistem pos free | 자동완성 | 무료 요금제가 무엇까지 되는지 쓴 글 → 요금 화면 |
| harga sistem pos · mesin cashier | 자동완성 | 가격 글 · 장비 패키지 화면 |
| sistem order kedai makan · sistem order qr | 자동완성 | QR 주문 글 → 체험 화면 |
| cara / modal / kos / syarat buka kedai makan | 자동완성 | 창업 준비 글(비용·허가·장비). 아직 살 사람은 아니지만 자동완성이 가장 많았다 |
| francais makanan malaysia | 자동완성 | 프랜차이즈 본사 관리 글. 가맹점을 찾는 사람도 섞인다 |

### 중국어(간체)
| 검색어 | 근거 | 데려갈 곳 |
|---|---|---|
| 餐厅 pos 系统 · 餐厅 pos 系统 推荐 · 马来西亚 pos机 | 자동완성 | 기존 «고르는 법» 글 + 가격 글 |
| 扫码点餐系统 · 扫码点餐系统价格 · 扫码点餐系统推荐 | 자동완성 | QR 주문 글(가격·수수료) |
| 收银系统 餐饮 · 收银系统 免费 | 자동완성 | 무료 요금제 글 |
| 咖啡店 pos系统 | 자동완성 | 기존 카페 POS 글(498·499 묶음) |
| 餐厅 库存 管理 · 餐厅 库存 盘点 表 | 자동완성 | 재고표 내려받기 + 재고 기능 글 |
| 美食中心 管理系统 | 후보 | «美食中心» 은 대부분 근처 푸드코트를 찾는 검색이라 뒤로 미룬다 |

자동완성에 대만에서 쓰는 말이 섞인다. 제목에 «马来西亚» 와 RM 을 넣어 구분한다.

### 영어
| 검색어 | 근거 | 데려갈 곳 |
|---|---|---|
| food court management system / software · pos system for food court | 자동완성 | 푸드코트 전용 글(임대 계약·월 임대료 청구·매장별 매출). «수수료 자동 정산» 이라고 쓰지 않는다 — 계약의 임대료 청구는 고정 임대료+관리비만 자동이고 매출 비율은 직접 계산한다(2026-12-28 코드 확인) |
| pos system malaysia price · pos system malaysia f&b · best free pos system malaysia | 자동완성 | 가격 글. HashMicro·Eats365·StoreHub 가 이미 두꺼워 오래 걸린다 |
| qr ordering system malaysia | 자동완성 | QR 주문 글 → 체험 화면 |
| feedme pos price · storehub alternative | 자동완성 | StoreHub 는 비교 글 있음. FeedMe 비교 글은 없음(사실 확인 뒤) |
| restaurant inventory sheet excel free · template | 자동완성 | 엑셀 재고표 무료 내려받기 → 재고 기능. 전 세계 검색이라 말레이시아 밖 방문이 섞인다 |
| e invoice for restaurant malaysia · pos system malaysia e invoice | 자동완성 | 기존 e-Invoice 글(먼저 고쳐야 함 — §4-1) |

## 4. 할 일 순서 (우리 쪽)
1. ✅ **e-Invoice 글 6편 고침 (2026-12-28 · 다음 배포 때 운영 반영)** — 135·136·137 은 RM3M 기준으로, 115·116·117 은 «완화 기간에도 RM10,000 규칙 적용» 이라는 반대 내용을 바로잡음. «PurpleHere 는 MyInvois 에 제출하지 않는다» 를 분명히 씀. 근거·본문 `dev-backend/scripts/data/einvoice-blog-fix-20261228.js`. 주소는 그대로.
2~4. ✅ **푸드코트 · POS 가격/무료 · QR 주문 글 (영·말·중 9편) 개발 발행 (2026-12-28 Irene 승인 · 다음 배포 때 운영)** — 본문 `dev-backend/scripts/data/blog-drafts-20261228.js`.
5. **식당 창업 준비 글(말레이어)** — 비용·허가는 공식 자료로 확인해서.
6. **재고표 엑셀 내려받기(영·중)**.
- 글은 `/글쓰기` 절차(발행 전 Irene 승인). 발행 뒤 sitemap·llms·rss 를 다시 만든다.
- 글 안의 내부 링크에는 utm 을 붙이지 않는다 — 처음 들어온 곳이 지워진다.

## 5. 밖에서 들어오는 길
링크마다 표시를 붙여야 관리자 화면에서 구분된다. 표시는 이 표대로 쓴다.

| 길 | 언어 | 링크 |
|---|---|---|
| Google 비즈니스 프로필 | 영·말 | `https://purplehere.com/?utm_source=google_business&utm_medium=profile` |
| 소프트웨어 목록(SoftwareSuggest 말레이시아 식당 POS 목록이 검색에 나옴) | 영 | `…/?utm_source=softwaresuggest&utm_medium=listing` |
| Facebook·Instagram(식당 사장님 모임 글 포함) | 말·영 | `…/?utm_source=facebook&utm_medium=social` · `utm_source=instagram` |
| 小红书 | 중 | `…/?utm_source=xiaohongshu&utm_medium=social` (글에 링크가 안 되면 프로필·QR) |
| WhatsApp 소개 문구 | 전부 | `…/?utm_source=whatsapp&utm_medium=message` |
| 기존 고객 추천(추천 프로그램 있음 · 클릭 0) | 전부 | 매장 관리자가 자기 추천 링크를 보냄 |
| 손님 주문 화면의 «Powered by Purple Here POS» | 전부 | 이미 `https://purplehere.com` 로 이어짐. 표시(utm)는 없음 — 손님 화면 변경이라 따로 정한다 |

- 소프트웨어 목록 등록이 무료인지, 조건이 무엇인지는 **확인 못 함**.
- 정부 디지털 지원금: 2025년 회차는 50%·최대 RM5,000 이고 끝났다. 새 회차는 **찾지 못했다**. 2025년 공급사는 MD/MSC Status 회사만 받았다.

## 6. 있으면 정확해지는 것
- **구글 서치콘솔 자료** — 어떤 말로 검색해 몇 번 보이고 눌렀는지는 여기에만 있다. 우리 방문 집계로는 «구글에서 왔다» 까지만 안다.

## 출처
- e-Invoice RM3M: https://www.hasil.gov.my/wp-content/uploads/20260830-Kenyataan-Media-HASiL_AMBANG-PENGECUALIAN-E_INVOIS-DINAIKKAN.pdf · https://kpmg.com/us/en/taxnewsflash/news/2026/09/malaysia-e-invoicing-threshold-increased-rm3-million-effective-september-1-2026.html
- 지원금: https://mdec.my/announcement/digitalisation-partner-PMKS · https://main.bcl.my/msme-digital-grant-2025/
- 경쟁: https://klikit.io/en/learn/best-pos-system-food-courts-asia · https://hashmicro.com/my/blog/best-pos-system-restaurant-malaysia · https://www.eats365pos.com/blog/post/top-restaurat-pos-in-malaysia · https://www.storehub.com/my/blog/pos-system-for-restaurant-malaysia · https://www.softwaresuggest.com/restaurant-pos-software/malaysia
