# SEO 운영 규칙 — PurpleHere (purplehere.com)

> 2026-09-21 Irene 지시로 제정. 범위는 **PurpleHere 한 솔루션의 랜딩(마케팅) 페이지와 블로그·뉴스**다 — 홈·About·Features·Pricing·Packages·FAQ·Blog·News·Contact·Demo·Company·Privacy·Terms. **POS 시스템 안(`/pos` `/admin` `/kitchen` 등 로그인 뒤 화면)은 대상이 아니다**(robots 로 차단 유지, Irene 「우리가 적용하는 SEO는 랜딩페이지이지 포스 시스템 안에 내용들이 아니야」). PlanQ(`/opt/planq`)는 이 저장소 밖이며 여기서 다루지 않는다.
> **대상 시장: 말레이시아 기반 해외용** — 콘텐츠·키워드·hreflang 은 영어·말레이어·중국어 기준. **한국어 콘텐츠는 만들지 않는다**(Irene 2026-09-21 「한국어글 필요없어. 이거 말레이시아가 기반이고 해외용이야」). 한국어 목록이 영어 글을 보여주는 것은 문제로 올리지 않는다.
> 도구: Claude SEO (사용자 공통 설치 `~/.claude/skills/seo`, 공식 https://claude-seo.md · 설치/업데이트는 공식 `install.sh`, 점검 `~/.claude/skills/seo/scripts/claude-seo doctor`).

## 1. 작업 순서 (고정)

**운영 사이트 검사 → 문제 분석 → 개발환경에서 수정 → 개발환경 검증 → 기존 배포 절차(`/배포`)로 운영 반영 → 운영 사이트 재검사**

- 검사 기준 도메인은 **운영 `https://purplehere.com`** 이다. 운영에서 발견한 문제는 **개발 소스**(`/var/www/dev-frontend`, `/var/www/dev-backend`)에서 원인을 찾아 고친다.
- **운영 소스·운영 서버 파일을 SEO 목적으로 직접 수정하지 않는다.** 운영 반영은 `deploy-to-production.sh`(= `/배포`)뿐이다. 새 배포 체계를 만들지 않는다.
- 개발 사이트 `https://dev.purplehere.com` 은 외부 접근이 되므로 수정 후 검증에 쓴다.
- 개발환경의 검색엔진 차단·noindex 같은 보호설정은 **정상 설정**이다. SEO 문제로 보고 제거하지 않는다.

## 2. 판정 기준

- 결과는 **Critical / High / Medium / Low** 로 나누고, 항목마다 ①실제 검색 노출에 미치는 영향 ②원인 코드·설정 위치(파일:줄) ③수정 방향을 함께 적는다.
  - Critical: 색인·크롤링 자체가 막히거나 페이지가 서로 구분되지 않는 것
  - High: 색인은 되지만 노출·순위에 직접 손해(누락된 sitemap 항목, 따라갈 수 없는 내부 링크, 중복 콘텐츠)
  - Medium: 리치 결과·클릭률에 영향(schema 오류, 메타 품질)
  - Low: 개선 여지
- **도구 점수를 올리는 것은 목표가 아니다.** 실제 크롤링·색인·메타데이터·canonical·sitemap·structured data·콘텐츠·검색 노출로 판단한다.
- 확인하지 못한 항목은 추측하지 않고 **「확인 불가」** 로 적는다.

## 3. 수정 규칙

- 수정 전 `git status` 로 현재 변경 상태를 확인하고 다른 작업자의 미커밋 변경을 훼손하지 않는다.
- SEO 와 관계없는 리팩터링·구조 변경을 같은 작업에 섞지 않는다.
- 🔒 인쇄·KDS 보호 파일은 SEO 작업에서 열지도 않는다(CLAUDE.md 절대 규칙). 공개 마케팅 페이지(`src/pages/Landing/*`, `components/Landing/*`, `components/Common/SEOHead.tsx`, `public/robots.txt`·`sitemap.xml`·`index.html`)가 주 대상이다.
- **먼저 보고하고 승인 후 적용하는 영역**: 서버·nginx 설정, DB, DNS, SSL, CDN(Cloudflare), 인증, API, 결제, 배포 체계, **URL 구조**, 빌드 방식(사전 렌더링 도입 등). 보고에는 이유·영향 범위·되돌리는 법을 담는다.
- 프론트 변경은 CLAUDE.md 의 «빌드 1회 · verify-all --full 1회» 순서를 따른다.

## 4. 배포 후 재검사 (의무)

- 운영 도메인에서 바뀐 항목을 다시 검사해 반영을 확인한다. Cloudflare 가 HTML 을 약 5분 캐시하므로 필요하면 시간을 두고 확인한다.
- 기존 기능 이상 여부를 확인한다(배포 스모크 10/10 + 해당 공개 페이지 실제 로드).
- 결과를 이 문서 끝 «기록» 에 한 줄 남긴다.

## 5. 현재 구조 요약 (2026-09-21 조사)

| 항목 | 현재 |
|---|---|
| 프레임워크 | React 19 · CRA(react-scripts 5) · react-router 7 · 클라이언트 렌더링만(SSR/prerender 없음) |
| 메타 | `components/Common/SEOHead.tsx`(react-helmet-async) — 공개 페이지 14개. 크롤러가 받는 HTML 은 `public/index.html` 하나 → **2026-09-24 C1 이후(nginx 적용 시)**: 마케팅 주소는 백엔드 `routes/seo-html.js` 가 페이지별로 채운 HTML(아래 §5-1) |
| 마케팅 주소 목록 | **`dev-backend/config/seoPages.js` 한 곳** — sitemap 생성기·seo-html 이 같이 읽는다. nginx 정규식만 따로 적혀 있어 `scripts/check-seo-nginx.js`(verify-all)가 대조 |
| robots | 정적 `dev-frontend/public/robots.txt` (개발·운영 동일 파일) |
| sitemap | `dev-frontend/public/sitemap.xml` — **`node dev-backend/scripts/generate-sitemap.js` 로 생성**(운영 공개 API 기준: 고정 14 + 블로그 + 뉴스). 새 글 발행 뒤·SEO 작업 때 다시 만들어 배포. `--check` 로 최신 여부 확인 |
| canonical | 각 페이지 코드에 `https://purplehere.com/...` 하드코딩, 블로그는 `BlogPostPage.tsx` |
| schema | `SEOHead.tsx` 도우미(Organization·SoftwareApplication·WebSite·FAQPage·Article·BreadcrumbList·HowTo·ItemList) |
| 블로그 | DB `contents` + `/api/contents/public/blog(/:slug)`, 번역은 슬러그별 + `translation_group_id` |
| 배포 | `/var/www/deploy-to-production.sh` — 게이트 → 백업 → 재빌드 → rsync → 운영 재시작 → 스모크 |
| 앞단 | Cloudflare (HTML `max-age=300`) |

## 5-1. 크롤러용 페이지별 HTML (C1 · 2026-09-24 Fable 판정)

- **구조**: nginx 가 마케팅 주소(`/` + 랜딩 — 목록은 `config/seoPages.js` + `/blog/:slug`·`/news/:slug`)만 백엔드 `/seo-html<주소>` 로 넘긴다 → 빌드된 `index.html` 을 요청 때 읽어(mtime 캐시) 제목·설명·canonical·hreflang·og·JSON-LD 와 `#root` 본문을 채운다. 주입 태그는 전부 `data-rh="true"`(화면이 뜨면 Helmet 이 교체). 봇 판별 없음(모두 같은 HTML). POS 안쪽 경로는 정적 그대로.
- **실패 시**: 백엔드 502/503/504(정지·3초 연결 실패·10초 무응답) → nginx 가 정적 `index.html` 로 복귀. 없는 글·미공개 글은 **404**(예전엔 200 = soft 404).
- **헤더**: 라우터는 helmet·securityHeaders·API 제한 **앞**에 마운트 — 백엔드 CSP·X-Frame-Options 가 붙으면 gtag·Fonts 가 막힌다(고장주입으로 확인: 뒤에 달면 X-Frame-Options: DENY 가 붙음).
- **canonical 규칙**: 글은 **종류로** 정한다 — 뉴스 카테고리(`product-news`·`updates`)면 `/news/`, 나머지 `/blog/`. 화면 `BlogPostPage.tsx` 도 같은 규칙(예전엔 뉴스 글도 `/blog/` 를 선언해 sitemap 의 `/news/` 와 어긋났다).
- **www·끝 슬래시(B)**: 끝 슬래시 → 같은 호스트의 슬래시 없는 주소 301(전 경로). **www → apex 301 은 마케팅 주소에만** — 앱 경로(`/pos` 등)를 www 로 쓰는 기기가 있으면 주소를 옮기는 순간 그 기기의 localStorage(로그인·`printerSettings`)가 안 보이는데, 운영 접속 로그를 읽을 권한이 없어 사용 여부를 **확인 불가**라 넓히지 않았다.
- **설정 파일**: `docs/nginx-purplehere.com.conf`(운영 전체본) · `docs/nginx-dev.purplehere.com.noindex.conf`(개발 전체본, noindex 포함) · `docs/nginx-snippet-purplehere-seo-proxy.conf`(공통 → `/etc/nginx/snippets/purplehere-seo-proxy.conf`). 되돌리기 = 백업 파일 복원 + reload.
- **적용 순서(운영)**: 백엔드 배포(`/배포`) → `curl localhost:3002/seo-html/pricing` 이 200 HTML 인지 확인 → 그 뒤에 nginx 교체. 순서가 뒤집히면 옛 백엔드가 `/seo-html` 에 JSON 404 를 준다.
- **블로그 주소(M3)**: 기존 주소는 그대로. 새 글만 — 겹치면 `-2`·`-3`(예전 `-타임스탬프`), 비라틴 제목은 영어 형제 주소 + `-zh`/`-ms`/`-ko`, 형제 없으면 400 `SLUG_REQUIRED`. 제목 수정은 **제목이 실제로 바뀔 때만** 주소를 다시 정한다(예전엔 저장마다 다시 만들어 본문만 고쳐도 공개 주소가 바뀔 수 있었다).
- **끝**: 배포 후 3주 뒤 Search Console 재판독(색인 수·미색인 이유). 방문자 증가는 이 작업으로 바로 오지 않는다(Fable).

## 5-2. 본문·구조화 데이터·AI 요약 파이프라인 (2026-12-06 SEO/AEO)

- **왜**: §5-1 크롤러 HTML 은 제목·설명 한 줄뿐이었다. 구글은 화면을 그려 보지만 **AI 검색 봇(GPTBot·ClaudeBot·PerplexityBot 등)은 스크립트를 실행하지 않아** 기능·FAQ·요금을 못 읽었다(운영 실측: /faq 질문 0개·FAQPage 없음 · 홈 JSON-LD 1개 · /logo.png 404 · llms.txt 3월에 멈춰 틀림).
- **원본은 하나** — 새 문구 목록을 만들지 않는다:
  | 내용 | 원본 | 크롤러 HTML(`routes/seo-html.js` + `utils/seoLandingBody.js`) | 화면 | llms |
  |---|---|---|---|---|
  | 기능 | `landing.json` featuresPage.<탭>.<코드>.* (빌드의 locales/en) | /features 전체 · 홈 역할 요약 | FeaturesPage ROLE_TABS | ✓ |
  | 요금 | plan_templates + plan_prices(MYR) | /pricing 본문 + SoftwareApplication offers | PricingPage(같은 규칙으로 offers) | ✓(운영 API) |
  | FAQ | contents(type=faq, en) | /faq 본문 전문 + FAQPage | FAQPage | ✓(운영 API) |
  | 제목·설명 | `config/seoPages.js` = 각 페이지 SEOHead | ✓ | ✓ | Pages 절 |
- **AI 요약**: `node dev-backend/scripts/generate-llms-txt.js` → `public/llms.txt`(요약)·`llms-full.txt`(기능 설명·FAQ 답 전문). 운영 공개 API 를 읽는다(sitemap 과 같은 이유). 사실 문장은 스크립트 `CORE_FACTS` 한 곳(근거 주석). `--check` 로 최신 여부.
- **robots**: 모든 User-agent 묶음이 같은 차단 목록(AI 봇 15종 포함).
- **자동 대조**: `node dev-backend/scripts/check-seo-pipeline.js` (verify-all `seo-pipeline`) — ① 기능 코드 화면↔글 ② seoPages↔SEOHead ③ robots 묶음 ④ llms 있음·개발 주소 없음 ⑤ /seo-html 실호출: canonical·JSON-LD 파싱·본문 길이·FAQPage ≥10·홈 Organization+SoftwareApplication·요금 Offer(MYR). 백엔드에 못 붙으면 실패.
- **언제 다시 만드나**: 새 글·FAQ 를 운영에 올린 뒤, 랜딩 문구·요금·기능을 바꾼 뒤 → `generate-sitemap.js` + `generate-llms-txt.js` + `generate-rss.js` 를 함께 돌려 커밋 → `/배포`.

## 5-3. PlanQ 대조로 더한 것 (2026-12-23)

- **정의 한 문장·이름**: `config/seoPages.js` `SITE_DEFINITION`·`SITE_NAMES` — Organization·SoftwareApplication·홈 «한눈에 보기»·llms 첫 줄·RSS 가 같은 문장. 화면 쪽 같은 값은 `SEOHead.tsx`(자동 대조). 공식 프로필 주소(`sameAs`)는 **확인된 주소가 생길 때만** 더한다.
- **페이지 성격**: about=AboutPage · contact=ContactPage · demo·security·signup=WebPage · packages=ItemList(장비 상품 + MYR 가격).
- **새 크롤러 주소**: `/signup`(가입) · `/security`(보안과 데이터) · `/card-terminal`(카드단말기 안내·신청, 2026-12-27). 운영 nginx 정규식에 `signup|security|card-terminal` 를 더해야 크롤러 HTML 이 나간다 — 순서는 §5-1(백엔드 배포 → `/seo-html/security` 200 확인 → nginx). 그 전에는 공통 HTML 이 나갈 뿐 깨지지 않는다.
- **`/security` 문구 규칙**: 코드·운영 문서로 확인되는 것만. 인증서·가동률·저장 데이터 암호화는 근거가 생기기 전에는 쓰지 않는다.
- **RSS**: `generate-rss.js` → `public/rss.xml`(영어 뉴스+블로그 최신 30 · 운영 공개 API).
- **IndexNow**: `scripts/indexnow-ping.js` — 운영 sitemap 주소를 Bing 계열 색인에 알린다. 기본은 미리보기, `--send` 만 실제 전송. 열쇠 파일이 운영에 있어야 보낸다. 2026-12-23 Irene «권고대로» 로 `deploy-to-production.sh` 맨 끝에 연결(스모크 실패 0일 때만 · 실패해도 배포 결과 무관).
- **하지 않기로 한 것**: 언어별 주소(`/en/` 등)·`/compare/*` 새 주소 — 비교·업종 글은 `/blog/` 글로.

## 6. 기록

| 날짜 | 작업 | 결과 |
|---|---|---|
| 2026-09-21 | 규칙 제정 · Claude SEO v2.2.4 → v2.3.1 (공식 install.sh) | doctor: Runtime ready · Chromium ready |
| 2026-09-21 | 첫 운영 검사(랜딩 12개 페이지 · robots · sitemap · 주소 처리) | Critical 1 · High 6 · Medium 4 · Low 3 — 수정 전, Irene 보고 |
| 2026-09-21 | 배포 SW 5.48 — H1 JSON-LD 출력 · H4 메뉴 `<a href>` · M2 설명 중복 · L1 html lang (백업 `20260921_163921`, 스모크 10/10) | 운영 재검사: JSON-LD 0→2~4(홈·요금·FAQ·기능·블로그·뉴스·블로그 글) · 설명 2→1 · 내부 링크 0~3→9~11. About·Contact 는 schema 를 원래 안 넘김(설계) |
| 2026-09-21 | M4(한국어 블로그 없음) 종결 — 대상 시장이 말레이시아·해외라 한국어 콘텐츠 불필요 (Irene) | 문제 목록에서 제외 |
| 2026-09-21 | 배포 SW 5.49 — H3 sitemap 생성기(116개) · 홈 SoftwareApplication 1개로 (백업 `20260921_172118`, 스모크 10/10) | 운영 재검사: sitemap 116개·XML 유효·robots 참조 · 홈 JSON-LD Organization·WebSite·SoftwareApplication · 설명 1 · 링크 11. 대기: H5 dev noindex(sudo 명령 Irene) · H2 site_name(Irene) · C1·M3 Fable · H6 적용 안내 |
| 2026-09-24 | 배포 SW 5.58 — C1 백엔드 페이지별 HTML(`/seo-html`) · M3 새 글 주소 · 뉴스 canonical /news/ · sitemap 117 (백업 `20260924_160526`, 스모크 10/10) + **운영 nginx 교체**(Irene sudo · 백업 `/etc/nginx/purplehere.com.bak-20260924` · 1월 사본 `sites-enabled/purplehere.com.bak` → `/etc/nginx/purplehere.com.bak-20260131`) | 운영 재검사: www /pricing → 301 apex · /pricing/ → 301 · Googlebot 로 /·/pricing·/features·/blog·/news·/news/release-v3.100 md5 전부 다름·canonical 각 1개 · 없는 글 404 · /pos·/restaurant/8/pos·/kitchen·/login·/api 200 · www /pos 200(그대로) · `health-check --host=https://purplehere.com` seo 3/3. **대기: 2026-10-15 전후 Search Console 재판독**(색인 수·미색인 이유). 개발 nginx 는 미적용(선택) |
| 2026-10-18 | 마케팅 측정(GTM·GA4 이벤트·메타 픽셀)은 별도 문서 `docs/MARKETING_TRACKING.md` 로 분리 · 서치콘솔 사이트맵 제출·GA4 연결은 Irene 이미 해 둠(이 서버엔 서치콘솔 API 열쇠 없음 — 직접 확인 불가) | 개발서버·미배포 · GTM 번호 오면 index.html gtag 직접 삽입 제거(§5-1 «gtag 막히지 않게» 는 그때 «GTM» 으로 읽는다) |
| 2026-12-06 | 개발 — §5-2 본문·구조화 데이터·llms 파이프라인 · 랜딩 문구 사실 보완(새 기능 7 · 틀린 문구 5) · FAQ 4문항(마이그 `migrate-faq-landing-aeo-20261206`) · robots AI 봇 통일 · sitemap 126 · 추천 페이지 SEOHead 추가 (작업방 e0ac775c) | 개발 검증: check-seo-pipeline 통과(고장주입 2 잡힘) · jest 7/7. 운영 반영: 다음 배포 — 배포 후 운영에서 `check-seo-pipeline.js --host=http://localhost:3002` 성격의 재검사(§4) |
| 2026-12-23 | 개발 — §5-3 PlanQ 대조분(정의·이름·페이지 성격·/signup·/security·RSS·IndexNow 스크립트) + 가입→체험 바로 쓰기 (작업방 8e1bb31a) | 개발 검증은 작업기록 · 운영 반영은 다음 배포, 그 뒤 nginx `signup\|security` |
