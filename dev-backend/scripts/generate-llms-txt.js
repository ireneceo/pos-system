#!/usr/bin/env node
/**
 * llms.txt · llms-full.txt 생성 — AI 검색·비서용 요약 (2026-12-06 SEO/AEO · docs/SEO_OPERATIONS.md §5-2)
 *
 * 왜: 손으로 쓴 public/llms.txt 가 2026-03-03 에 멈춰 사실이 틀려 있었다(체험 = 문의 접수 · «7개 역할» ·
 *     브랜드/푸드코트 «맞춤 가격» · 없는 공개 API · 통화 19개 가격 등). AI 답변이 이 파일을 그대로 인용한다.
 * 무엇을 읽나 — 화면·크롤러 HTML 과 같은 원본만(새 문구 목록 금지):
 *   - 페이지 목록: config/seoPages.js (sitemap·seo-html 과 공유)
 *   - 기능: dev-frontend/public/locales/en/landing.json (utils/seoLandingBody.featureCatalog — 기능 페이지와 같은 키)
 *   - 요금·FAQ·글: **운영 공개 API**(/api/public/plans · /api/contents/public/faq · blog · news) — sitemap 생성기와 같은 이유
 *     (개발에만 있는 초안이 운영 파일에 새지 않게)
 *   - 아래 CORE_FACTS: 코드로 확인한 사실(근거 주석). 바뀌면 여기만 고친다.
 * 무엇을 쓰나: dev-frontend/public/llms.txt(요약) · llms-full.txt(기능 설명·FAQ 답 전문). 운영 반영은 /배포.
 *
 * 사용:  node scripts/generate-llms-txt.js           # 파일 쓰기
 *        node scripts/generate-llms-txt.js --check   # 쓰지 않고 비교만(다르면 exit 1)
 * 새 글·FAQ 를 운영에 올린 뒤, 랜딩 문구·요금을 바꾼 뒤 sitemap 과 함께 다시 만든다.
 */
const { TRIAL_PERIOD_DAYS } = require('../config/trial');
const fs = require('fs');
const path = require('path');
const { SITE, SITE_DEFINITION, STATIC_PAGES } = require('../config/seoPages');
const { featureCatalog, planPrice, plain, FEATURE_TABS } = require('../utils/seoLandingBody');

const REPO = path.resolve(__dirname, '../..');
const PUB = path.join(REPO, 'dev-frontend/public');
const LANDING = path.join(PUB, 'locales/en/landing.json');

// 코드로 확인한 사실 (2026-12-06)
const CORE_FACTS = [
  // 체험 기간 = config/trial.js · services/authService.js 가입 즉시 trial(무료 플랜은 바로 active)
  `Free trial: ${TRIAL_PERIOD_DAYS} days of the paid plan you choose. Sign up yourself at https://purplehere.com/signup — you are signed in as soon as the account is created and no credit card is required. The free Ordering plan has no trial because it is free.`,
  // plan_prices = MYR · routes/currencies.js = 매장 통화 설정
  'Billing currency: Malaysian Ringgit (RM / MYR). Each store can set its own display currency.',
  // 운영 FAQ «What payment methods do you accept?»
  'Paying the subscription: monthly or annual invoices, paid by card (Stripe) or bank transfer with proof upload.',
  // src/i18n.ts
  'App languages: English, Bahasa Malaysia, Chinese and Korean.',
  // /download · DownloadPage · FAQ «What devices»
  'Devices: runs in any modern web browser and can be installed to the home screen. Free Android and Windows apps are available for counter devices that drive receipt and kitchen printers or a card terminal.',
  // FAQ «Can I print receipts» · billPrint 경로
  'Printers: network, USB and Bluetooth receipt/kitchen printers through the Android or Windows app; kitchen tickets are routed to each kitchen station.',
  // routes/terminal-payments.js · utils/ghlEcr.js · featuresPage.restaurant.ewallet_qr
  'Payments at the counter: cash, GHL card terminal auto-connect (card, DuitNow QR and e-wallets on the terminal), and the store\'s own e-wallet QR (Touch \'n Go, GrabPay, Boost and more).',
  // models/Order.js order_type
  'Order types: dine-in, takeaway, pickup and the store\'s own delivery (delivery zones and fees). Third-party delivery apps are not connected.',
  // featuresPage.restaurant.offline_mode
  'Offline: the main counter POS keeps taking orders, recording payments and printing kitchen tickets when the internet drops, then syncs automatically.',
  // models/User.js 역할
  'Business types on one platform: restaurant (admin and staff), brand / franchise HQ (general and managers), food court operator (general and managers), restaurant owner, and supplier (admin and staff).',
  'Company: operated by GIT CONSULTING SDN. BHD., Malaysia. Contact: https://purplehere.com/contact · help@purplehere.com',
];

const ROLE_LABEL = { restaurant: 'Restaurants', brand: 'Brands and franchises', foodcourt: 'Food court operators', owner: 'Restaurant owners', supplier: 'Suppliers' };
const TARGET_LABEL = { restaurant: 'Restaurant', brand: 'Brand', foodcourt: 'Food court', owner: 'Owner', supplier: 'Supplier' };

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'purplehere-llms-generator' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}
const itemsOf = (b) => { const x = b && b.data !== undefined ? b.data : b; return Array.isArray(x) ? x : ((x && (x.items || x.rows || x.posts)) || []); };

function priceText(p) {
  const pr = planPrice(p);
  if (pr.kind === 'paid') return `RM ${pr.monthly.toFixed(2)}/month${pr.annual ? ` or RM ${pr.annual.toFixed(2)}/year` : ''}`;
  return pr.kind === 'free' ? 'Free' : 'Contact us';
}
const lim = (v) => (Number(v) === -1 ? 'unlimited' : String(v));
function planLimits(p) {
  if (p.plan_target === 'restaurant') return `staff ${lim(p.staff_limit)}, orders/month ${lim(p.order_limit)}, menu items ${lim(p.menu_item_limit)}`;
  return p.restaurant_limit != null ? `restaurants ${lim(p.restaurant_limit)}` : '';
}

function build({ L, plans, faqs, blog, news }, full) {
  const cat = featureCatalog(L);
  const out = [];
  out.push('# PurpleHere');
  out.push('');
  out.push(`> ${SITE_DEFINITION} POS terminal, QR mobile ordering, self-order kiosk, kitchen display and printing, inventory and purchasing, staff attendance, profitability and billing run in one system.`);
  out.push('');
  out.push(`Website: ${SITE} · Pricing: ${SITE}/pricing · Features: ${SITE}/features · FAQ: ${SITE}/faq · Sign up: ${SITE}/signup · Card terminal: ${SITE}/card-terminal · Security: ${SITE}/security`);
  out.push('');
  out.push('## Key facts');
  out.push('');
  for (const f of CORE_FACTS) out.push(`- ${f}`);
  out.push('');
  out.push('## Plans and prices (MYR)');
  out.push('');
  for (const t of ['restaurant', 'brand', 'foodcourt', 'owner', 'supplier']) {
    const list = plans.filter((p) => p.plan_target === t);
    if (!list.length) continue;
    out.push(`### ${TARGET_LABEL[t]} plans`);
    for (const p of list) {
      const l = planLimits(p);
      out.push(`- ${p.display_name || p.name}: ${priceText(p)}${l ? ` (${l})` : ''}`);
    }
    out.push('');
  }
  out.push(`Prices are listed live at ${SITE}/pricing.`);
  out.push('');
  out.push('## Features by business type');
  out.push('');
  for (const tab of FEATURE_TABS) {
    const list = cat[tab] || [];
    if (!list.length) continue;
    out.push(`### ${ROLE_LABEL[tab]}`);
    const heading = plain(L[`featuresPage.tab.${tab}.heading`] || '');
    if (heading) out.push(heading);
    out.push('');
    for (const f of list) {
      if (full) {
        out.push(`- **${f.title}** — ${f.desc}${f.points.length ? `: ${f.points.join('; ')}` : ''}`);
      } else {
        out.push(`- ${f.title}: ${f.desc}`);
      }
    }
    out.push('');
    out.push(`More: ${SITE}/features#${tab}`);
    out.push('');
  }
  out.push('## Frequently asked questions');
  out.push('');
  for (const f of faqs) {
    if (full) {
      out.push(`### ${plain(f.title)}`);
      out.push('');
      // 줄바꿈을 살린 글자만
      const text = String(f.content || '').replace(/<\s*(br|\/p|\/li|\/h\d)\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
        .replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
        .split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
      out.push(text);
      out.push('');
    } else {
      out.push(`- ${plain(f.title)}`);
    }
  }
  if (!full) out.push('', `Answers: ${SITE}/faq · full text: ${SITE}/llms-full.txt`);
  out.push('');
  out.push('## Pages');
  out.push('');
  for (const p of STATIC_PAGES) out.push(`- [${p.loc === '/' ? 'Home' : p.title.split(/ [-—|] /)[0]}](${p.loc === '/' ? SITE : SITE + p.loc}): ${p.description}`);
  out.push('');
  const posts = (label, base, list) => {
    if (!list.length) return;
    out.push(`## ${label}`);
    out.push('');
    for (const x of list) out.push(`- [${plain(x.title)}](${SITE}/${base}/${encodeURIComponent(x.slug)})${x.excerpt ? `: ${plain(x.excerpt)}` : ''}`);
    out.push('');
  };
  posts('Recent articles', 'blog', blog);
  posts('Product news', 'news', news);
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

async function main() {
  const check = process.argv.includes('--check');
  const L = JSON.parse(fs.readFileSync(LANDING, 'utf8'));
  const plans = await getJson(`${SITE}/api/public/plans`);
  const faqBody = await getJson(`${SITE}/api/contents/public/faq?lang=en`);
  const catOrder = new Map((faqBody.categories || []).map((c, i) => [c.slug, i]));
  const faqs = (faqBody.items || []).filter((f) => !f._is_fallback)
    .map((f, i) => ({ ...f, _i: i }))
    .sort((a, b) => ((catOrder.get(a.category && a.category.slug) ?? 99) - (catOrder.get(b.category && b.category.slug) ?? 99)) || a._i - b._i);
  const blog = itemsOf(await getJson(`${SITE}/api/contents/public/blog?lang=en&page=1&limit=20`)).filter((x) => !x.language || x.language === 'en');
  const news = itemsOf(await getJson(`${SITE}/api/contents/public/news?lang=en&page=1&limit=10`)).filter((x) => !x.language || x.language === 'en');
  const data = { L, plans: Array.isArray(plans) ? plans : itemsOf(plans), faqs, blog, news };

  let bad = 0;
  for (const [file, full] of [['llms.txt', false], ['llms-full.txt', true]]) {
    // FAQ 는 운영에 올라간 글을 읽는다 — 체험 기간이 바뀐 배포에서는 글보다 이 파일이 먼저 만들어지므로 날수를 상수로 맞춘다
    const next = build(data, full).replace(/\b\d+-day free trial/g, `${TRIAL_PERIOD_DAYS}-day free trial`);
    const p = path.join(PUB, file);
    const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    if (check) {
      const same = cur === next;
      if (!same) bad++;
      console.log(`${same ? '✓' : '✗'} ${file}: ${same ? '최신' : '다시 만들어야 함(node scripts/generate-llms-txt.js)'}`);
    } else {
      fs.writeFileSync(p, next);
      console.log(`✓ ${file}: ${next.length}자 · 줄 ${next.split('\n').length}`);
    }
  }
  console.log(`  요금 ${data.plans.length} · FAQ ${faqs.length} · 글 ${blog.length} · 뉴스 ${news.length}`);
  process.exit(bad ? 1 : 0);
}

if (require.main === module) {
  main().catch((e) => { console.error('✗ llms 생성 실패:', e.message); process.exit(1); });
}
module.exports = { build, CORE_FACTS };
