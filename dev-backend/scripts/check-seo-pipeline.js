#!/usr/bin/env node
/**
 * SEO/AEO 파이프라인 대조 — 랜딩 문구가 화면·검색봇·AI 요약에서 같은지 (2026-12-06 · docs/SEO_OPERATIONS.md §5-2)
 *
 * 왜: 같은 문구가 세 곳(화면 SEOHead · config/seoPages.js · 크롤러 HTML)에 쓰이고, 기능 목록은 화면(FeaturesPage ROLE_TABS)과
 *     landing.json 키 두 곳에 있다. 한쪽만 고치면 검색봇·AI 가 다른 말을 읽는데 눈에 안 띈다(실제: 연락 페이지 설명이 어긋나 있었다,
 *     화면에서 뺀 fc_stats 문구가 남아 있었다, 로고 /logo.png 404).
 * 무엇을:
 *   A 정적  ① 기능 코드: ROLE_TABS ↔ landing.json featuresPage.<탭>.<코드> 양방향
 *           ② seoPages.js title·description = 그 페이지 SEOHead 의 title·description
 *           ③ robots.txt 모든 User-agent 묶음이 같은 차단 목록 · Sitemap 줄
 *           ④ llms.txt·llms-full.txt 있음 · 개발 주소(dev.purplehere.com) 없음
 *           ⑤ rss.xml 글 있음·index.html 이 가리킴 · IndexNow 열쇠 파일 · 정의 한 문장이 화면·llms 에서 같음 · /security 문구
 *   B 실호출(개발 백엔드 /seo-html) — 각 랜딩: 200 · canonical 1개 · JSON-LD 전부 파싱 · /logo.png 없음 · og:image 절대주소
 *           본문 글자 수 하한(홈·기능·요금·FAQ·About) · /faq FAQPage 질문 ≥ 10 · 홈 Organization+SoftwareApplication · /pricing Offer ≥ 1
 *   백엔드에 못 붙으면 **실패**(건너뛰고 통과 금지 — 판정 기계 고장 = 통과 아님).
 * 사용: node scripts/check-seo-pipeline.js [--host=http://localhost:3001]   (실패 있으면 exit 1)
 */
const fs = require('fs');
const path = require('path');
const { STATIC_PAGES, SITE, SITE_DEFINITION, SITE_NAMES, INDEXNOW_KEY } = require('../config/seoPages');
const { FEATURE_TABS, SECURITY_ITEMS, CARD_TERMINAL } = require('../utils/seoLandingBody');

const REPO = path.resolve(__dirname, '../..');
const FE = path.join(REPO, 'dev-frontend');
const HOST = (process.argv.find((a) => a.startsWith('--host=')) || '').slice(7) || `http://localhost:${process.env.PORT || 3001}`;

let fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) fail++; return cond; };

// ── A ① 기능 코드
const L = JSON.parse(fs.readFileSync(path.join(FE, 'public/locales/en/landing.json'), 'utf8'));
const featSrc = fs.readFileSync(path.join(FE, 'src/pages/Landing/FeaturesPage.tsx'), 'utf8');
const tabs = {};
for (const m of featSrc.matchAll(/key: '(\w+)',\s*features: \[([\s\S]*?)\n {4}\]/g)) tabs[m[1]] = [...m[2].matchAll(/code: '(\w+)'/g)].map((x) => x[1]);
ok(FEATURE_TABS.every((t) => tabs[t]) && Object.keys(tabs).length === FEATURE_TABS.length, `기능 탭 ${Object.keys(tabs).join(',')} = seoLandingBody FEATURE_TABS`);
for (const t of FEATURE_TABS) {
  const inJson = [...new Set(Object.keys(L).filter((k) => k.startsWith(`featuresPage.${t}.`) && k.split('.').length === 4).map((k) => k.split('.')[2]))];
  const codes = tabs[t] || [];
  const missing = codes.filter((c) => !L[`featuresPage.${t}.${c}.title`]);
  const orphan = inJson.filter((c) => !codes.includes(c));
  ok(!missing.length && !orphan.length, `기능 ${t}: 화면 ${codes.length} = 글 ${inJson.length}${missing.length ? ` · 글 없음 ${missing}` : ''}${orphan.length ? ` · 화면에 없는 글 ${orphan}` : ''}`);
}

// ── A ② seoPages ↔ SEOHead
for (const p of STATIC_PAGES) {
  const src = fs.readFileSync(path.join(FE, 'src/pages/Landing', p.file), 'utf8');
  const head = src.match(/<SEOHead[\s\S]*?\/>/);
  if (!head) { ok(false, `${p.loc}: ${p.file} 에 SEOHead 없음`); continue; }
  const lit = (attr) => { const m = head[0].match(new RegExp(`\\b${attr}="([^"]*)"`)); return m ? m[1] : null; };
  const t = lit('title');
  const d = lit('description');
  // 화면이 번역 키로 넘기는 페이지(About)는 글자 비교 대신 landing.json seo 키와 비교
  const tOk = t === null ? Object.values(L).includes(p.title) : t === p.title;
  const dOk = d === null ? Object.values(L).includes(p.description) : d === p.description;
  ok(tOk && dOk, `${p.loc}: seoPages 제목·설명 = 화면 SEOHead${tOk ? '' : ' · 제목 다름'}${dOk ? '' : ' · 설명 다름'}`);
}

// ── A ③ robots
const robots = fs.readFileSync(path.join(FE, 'public/robots.txt'), 'utf8');
const groups = robots.split(/\n\s*\n/).filter((g) => /User-agent:/i.test(g));
const disallows = (g) => g.split('\n').filter((l) => /^Disallow:/i.test(l)).map((l) => l.trim()).sort().join('|');
const base = disallows(groups[0] || '');
ok(groups.length >= 2 && groups.every((g) => disallows(g) === base) && base.includes('/pos/') && base.includes('/admin/'), `robots: User-agent 묶음 ${groups.length}개 모두 같은 차단 목록`);
ok(/^Sitemap: https:\/\/purplehere\.com\/sitemap\.xml$/m.test(robots), 'robots: Sitemap 줄');

// ── A ④ llms
for (const f of ['llms.txt', 'llms-full.txt']) {
  const p = path.join(FE, 'public', f);
  const s = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  ok(s.length > 2000 && !s.includes('dev.purplehere.com'), `${f}: 있음(${s.length}자) · 개발 주소 없음`);
}

// ── A ⑤ RSS · IndexNow · 정의 한 문장 · 보안 페이지
const read = (rel) => { const p = path.join(FE, rel); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
const rss = read('public/rss.xml');
ok((rss.match(/<item>/g) || []).length >= 5 && !rss.includes('dev.purplehere.com'), `rss.xml: 글 ${(rss.match(/<item>/g) || []).length}개 · 개발 주소 없음`);
ok(/type="application\/rss\+xml"[^>]*rss\.xml|rss\.xml[^>]*type="application\/rss\+xml"/.test(read('public/index.html')), 'index.html: RSS 링크');
ok(read(`public/${INDEXNOW_KEY}.txt`).trim() === INDEXNOW_KEY, 'IndexNow 열쇠 파일 = 설정값');
const headSrc = read('src/components/Common/SEOHead.tsx');
ok(headSrc.includes(SITE_DEFINITION) && SITE_NAMES.every((n) => headSrc.includes(`'${n}'`)), '정의 한 문장·이름 목록: 화면 SEOHead = seoPages.js');

// 체험 기간 문구 = config/trial.js (2026-12-23 D57) — 다른 날수가 적힌 «무료 체험» 이 남아 있으면 실패
{
  const { TRIAL_PERIOD_DAYS } = require('../config/trial');
  const root = require('path').join(__dirname, '../..');
  const read = (f) => require('fs').readFileSync(require('path').join(root, f), 'utf8');
  const files = ['dev-backend/config/seoPages.js', 'dev-backend/scripts/generate-llms-txt.js', 'dev-frontend/src/components/Common/SEOHead.tsx',
    ...['HomePage', 'PricingPage', 'ContactPage', 'SignupPage', 'DemoPage'].map((n) => `dev-frontend/src/pages/Landing/${n}.tsx`),
    ...['en', 'ko', 'zh', 'ms'].map((l) => `dev-frontend/public/locales/${l}/landing.json`)];
  const re = /(\d+)[\s-]*(?:day|일|天|hari)[^".\n]{0,12}(?:free trial|무료|免费|percuma)|(?:free trial: |免费试用 ?|percubaan percuma )(\d+)/gi;
  let hits = 0; const wrong = [];
  for (const f of files) for (const m of read(f).matchAll(re)) { hits += 1; if (Number(m[1] || m[2]) !== TRIAL_PERIOD_DAYS) wrong.push(`${f}: ${m[0]}`); }
  ok(hits >= 20 && wrong.length === 0, `체험 기간 문구 ${hits}곳 = ${TRIAL_PERIOD_DAYS}일${wrong.length ? ` — 다름: ${wrong.join(' · ')}` : ''}`);
}
ok(read('public/llms.txt').includes(SITE_DEFINITION), '정의 한 문장: llms.txt');
const secMissing = SECURITY_ITEMS.filter((k) => !L[`securityPage.${k}.title`] || !L[`securityPage.${k}.body`]);
const secScreen = [...(read('src/pages/Landing/SecurityPage.tsx').match(/SECURITY_ITEMS = \[([^\]]*)\]/) || ['', ''])[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
ok(!secMissing.length && secScreen.join() === SECURITY_ITEMS.join(), `보안 페이지: 항목 ${SECURITY_ITEMS.length} 화면 = 크롤러${secMissing.length ? ` · 글 없음 ${secMissing}` : ''}`);

// 카드단말기 화면 — 화면 키 = 크롤러 키 · 글 있음 · 근거 없는 약속(인증·제휴·수수료 숫자·DuitNow/MyDebit) 0 (4언어)
const ctScreen = read('src/pages/Landing/CardTerminalPage.tsx');
const ctKeys = [...CARD_TERMINAL.auto, ...CARD_TERMINAL.steps, ...CARD_TERMINAL.needs, ...CARD_TERMINAL.faqs];
const ctSame = ctKeys.every((k) => ctScreen.includes(`'${k}'`));
const ctText = ['en', 'ko', 'zh', 'ms'].map((l) => {
  const land = JSON.parse(read(`public/locales/${l}/landing.json`)); const com = JSON.parse(read(`public/locales/${l}/common.json`));
  const mail = JSON.parse(fs.readFileSync(path.join(REPO, `dev-backend/locales/${l}/email.json`), 'utf8')).cardTerminalRequest || {};
  return [...Object.entries(land).filter(([k]) => k.startsWith('cardTerminalPage.')), ...Object.entries(com).filter(([k]) => k.startsWith('cardTerminalRequest.'))].map(([, v]) => v).join('\n') + JSON.stringify(mail);
}).join('\n') + ctScreen.split('export default')[0].replace(/\/\*[\s\S]*?\*\//g, '');
const ctBad = ctText.match(/certif|official|partner|duitnow|mydebit|pre-?auth|settlement|free terminal|RM ?\d|\d ?%|인증|공식|제휴|무료 단말기|认证|官方|合作伙伴|disahkan|rasmi|rakan kongsi/gi) || [];
ok(ctSame && ctText.length > 4000 && !ctBad.length, `카드단말기 화면: 키 ${ctKeys.length} 화면 = 크롤러 · 근거 없는 약속 ${ctBad.length}건${ctBad.length ? ` (${[...new Set(ctBad)]})` : ''}`);

// ── B 실호출
const MIN_TEXT = { '/': 1500, '/features': 8000, '/pricing': 1200, '/faq': 6000, '/about': 2000, '/signup': 600, '/security': 1200, '/card-terminal': 1800 };
const textOf = (html) => {
  const m = html.match(/<div id="root">([\s\S]*)<\/div>\s*<\/body>/);
  return (m ? m[1] : '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};

(async () => {
  for (const p of STATIC_PAGES) {
    let res; let html = '';
    try {
      res = await fetch(`${HOST}/seo-html${p.loc === '/' ? '/' : p.loc}`, { redirect: 'manual' });
      html = await res.text();
    } catch (e) {
      ok(false, `${p.loc}: 백엔드 ${HOST} 연결 실패 — ${e.message}`);
      continue;
    }
    const canon = [...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map((m) => m[1]);
    const lds = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    let parsed = [];
    let parseOk = true;
    try { parsed = lds.map((s) => JSON.parse(s)); } catch { parseOk = false; }
    const types = parsed.map((o) => o['@type']);
    const og = (html.match(/property="og:image" content="([^"]*)"/) || [])[1] || '';
    const text = textOf(html);
    const checks = [
      [res.status === 200, `HTTP ${res.status}`],
      [canon.length === 1 && canon[0] === (p.loc === '/' ? SITE : SITE + p.loc), `canonical ${canon.length}개`],
      [parseOk && parsed.length >= 1, `JSON-LD ${parsed.length}개 파싱${parseOk ? '' : ' 실패'}`],
      [!html.includes('/logo.png'), '/logo.png 없음'],
      [/^https:\/\//.test(og), `og:image 절대주소(${og || '없음'})`],
      [text.length >= (MIN_TEXT[p.loc] || 80), `본문 ${text.length}자 ≥ ${MIN_TEXT[p.loc] || 80}`],
    ];
    if (p.loc === '/') {
      const org = parsed.find((o) => o['@type'] === 'Organization');
      const names = org ? [org.name, ...(org.alternateName || [])] : [];
      checks.push([org && org.description === SITE_DEFINITION && SITE_NAMES.every((n) => names.includes(n)), `회사 정보 이름 ${names.join('/')} · 정의 문장`]);
      checks.push([types.includes('Organization') && types.includes('SoftwareApplication'), `홈 구조화 ${types.join(',')}`]);
    }
    const wantType = { '/about': 'AboutPage', '/contact': 'ContactPage', '/demo': 'WebPage', '/security': 'WebPage', '/card-terminal': 'WebPage', '/signup': 'WebPage', '/packages': 'ItemList' }[p.loc];
    if (wantType) checks.push([types.includes(wantType), `구조화 ${types.join(',')} (${wantType} 필요)`]);
    if (p.loc === '/card-terminal') checks.push([(parsed.find((o) => o['@type'] === 'FAQPage') || { mainEntity: [] }).mainEntity.length === 4, 'FAQPage 질문 4개']);
    if (p.loc === '/faq') {
      const faq = parsed.find((o) => o['@type'] === 'FAQPage');
      checks.push([faq && faq.mainEntity.length >= 10, `FAQPage 질문 ${faq ? faq.mainEntity.length : 0}개 ≥ 10`]);
    }
    if (p.loc === '/pricing') {
      const sw = parsed.find((o) => o['@type'] === 'SoftwareApplication');
      checks.push([sw && Array.isArray(sw.offers) && sw.offers.length >= 1 && sw.offers.every((o) => o.priceCurrency === 'MYR' && o.price != null), `요금 Offer ${sw && Array.isArray(sw.offers) ? sw.offers.length : 0}개(MYR·가격 있음)`]);
    }
    const bad = checks.filter(([c]) => !c).map(([, m]) => m);
    ok(!bad.length, `${p.loc}: ${bad.length ? bad.join(' · ') : checks.map(([, m]) => m).slice(-1)[0]}`);
  }
  console.log(fail ? `\n✗ 실패 ${fail}건` : '\n✓ SEO 파이프라인 대조 통과');
  process.exit(fail ? 1 : 0);
})();
