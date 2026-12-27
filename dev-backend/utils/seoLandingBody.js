/**
 * 크롤러용 랜딩 본문 — 화면과 같은 글(landing.json · FAQ · 요금표)로 만든다 (2026-12-06 SEO/AEO)
 *
 * 왜: seo-html 이 넣던 본문은 «제목 + 설명 한 줄» 뿐이었다. 구글은 화면을 그려 보지만
 *     ChatGPT·Claude·Perplexity 같은 AI 검색 봇은 스크립트를 실행하지 않아 기능·FAQ·요금을 하나도 못 읽었다
 *     (운영 실측 2026-12-06: /faq 본문 = 질문 0개, JSON-LD = Breadcrumb 1개 · FAQPage 없음).
 * 무엇을: 화면이 쓰는 **같은 원본**에서 본문·구조화 데이터를 만든다 — 새 문구 목록을 두지 않는다.
 *   - 글: 빌드된 locales/en/landing.json (화면 i18n 과 같은 파일)
 *   - FAQ: contents 표(type=faq · en) — /api/contents/public/faq 와 같은 범위
 *   - 요금: plan_templates + plan_prices(MYR) — /api/public/plans 와 같은 범위
 * 순수 함수만 둔다(DB·파일 읽기는 routes/seo-html.js). 테스트: tests/seo-landing-body.test.js
 */
const { SITE, SITE_DEFINITION } = require('../config/seoPages');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// landing.json 일부 값에 <br/> 가 들어 있다 — 글자만 남긴다
const plain = (s) => String(s == null ? '' : s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const tx = (L, key) => (L && typeof L[key] === 'string' ? plain(L[key]) : '');

// FeaturesPage.tsx ROLE_TABS 의 탭 순서 — 기능 목록은 landing.json 의 featuresPage.<탭>.<코드>.* 키 순서를 그대로 따른다
// (화면 목록과 키가 같은지는 scripts/check-seo-pipeline.js 가 대조한다)
const FEATURE_TABS = ['restaurant', 'brand', 'foodcourt', 'owner', 'supplier'];

/** landing.json → { tab: [{code,title,desc,points[]}] } (키 순서 유지) */
function featureCatalog(L) {
  const out = {};
  for (const tab of FEATURE_TABS) {
    const codes = [];
    const pre = `featuresPage.${tab}.`;
    for (const k of Object.keys(L || {})) {
      if (!k.startsWith(pre)) continue;
      const parts = k.slice(pre.length).split('.');
      if (parts.length !== 2) continue;
      if (!codes.includes(parts[0])) codes.push(parts[0]);
    }
    out[tab] = codes.map((code) => {
      const b = `${pre}${code}.`;
      const points = [];
      for (let i = 1; i <= 12; i++) { const p = tx(L, `${b}p${i}`); if (p) points.push(p); }
      return { code, title: tx(L, `${b}title`), desc: tx(L, `${b}desc`), points };
    }).filter((f) => f.title);
  }
  return out;
}

function featuresHtml(L) {
  const cat = featureCatalog(L);
  let h = '';
  const sub = tx(L, 'featuresPage.heroSubtitle');
  if (sub) h += `<p>${esc(sub)}</p>`;
  for (const tab of FEATURE_TABS) {
    const list = cat[tab] || [];
    if (!list.length) continue;
    h += `<section id="${tab}"><h2>${esc(tx(L, `featuresPage.tab.${tab}.label`) || tab)} — ${esc(tx(L, `featuresPage.tab.${tab}.heading`))}</h2>`;
    const d = tx(L, `featuresPage.tab.${tab}.description`);
    if (d) h += `<p>${esc(d)}</p>`;
    for (const f of list) {
      h += `<h3>${esc(f.title)}</h3>${f.desc ? `<p>${esc(f.desc)}</p>` : ''}`;
      if (f.points.length) h += `<ul>${f.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
    }
    h += '</section>';
  }
  return h;
}

/** 홈·기능 요약: 역할별 한 단락 + 기능 페이지 탭 링크 */
function rolesSummaryHtml(L) {
  const cat = featureCatalog(L);
  let h = '';
  for (const tab of FEATURE_TABS) {
    const heading = tx(L, `featuresPage.tab.${tab}.heading`);
    if (!heading) continue;
    const top = (cat[tab] || []).slice(0, 8).map((f) => f.title).join(', ');
    h += `<h3>${esc(tx(L, `featuresPage.tab.${tab}.label`) || tab)}: ${esc(heading)}</h3>`
      + `<p>${esc(tx(L, `featuresPage.tab.${tab}.description`))}${top ? ` Key tools: ${esc(top)}.` : ''} `
      + `<a href="/features#${tab}">See all ${esc((tx(L, `featuresPage.tab.${tab}.label`) || tab).toLowerCase())} features</a></p>`;
  }
  return h;
}

// ── 요금: 화면 PricingPage 와 같은 규칙(MYR 가격이 있으면 그 값 · 없고 기본가 0 이면 Free · 아니면 문의)
const TARGET_ORDER = ['restaurant', 'brand', 'foodcourt', 'owner', 'supplier'];
// 금액 글자(1,234.50) — 날짜가 아니라 숫자지만 toLocaleString 은 타임존 가드에 걸리므로 직접 만든다
const money = (n) => { const [i, d] = Number(n).toFixed(2).split('.'); return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${d}`; };

function planPrice(plan) {
  const myr = plan.currency_prices && plan.currency_prices.MYR;
  if (myr && Number(myr.monthly) > 0) return { kind: 'paid', monthly: Number(myr.monthly), annual: Number(myr.annual) || 0 };
  if (Number(plan.base_price_monthly) === 0) return { kind: 'free' };
  return { kind: 'contact' };
}

function pricingHtml(L, plans) {
  let h = '';
  const sub = tx(L, 'pricingPage.chooseThePlanThatFitsYourBusinessNoHidde');
  if (sub) h += `<p>${esc(sub)}</p>`;
  const trial = tx(L, 'pricingPage.freeTrialBadge');
  if (trial) h += `<p><strong>${esc(trial)}</strong></p>`;
  const lim = (v) => (Number(v) === -1 ? (tx(L, 'pricingPage.unlimited') || 'Unlimited') : String(v));
  for (const target of TARGET_ORDER) {
    const list = (plans || []).filter((p) => p.plan_target === target);
    if (!list.length) continue;
    h += `<section><h2>${esc(tx(L, `pricingPage.tab.${target}`) || target)} plans</h2>`;
    for (const p of list) {
      const pr = planPrice(p);
      const price = pr.kind === 'paid'
        ? `RM ${money(pr.monthly)}${tx(L, 'pricingPage.perMonth') || '/month'}${pr.annual ? ` · RM ${money(pr.annual)}${tx(L, 'pricingPage.perYear') || '/year'}` : ''}`
        : (pr.kind === 'free' ? (tx(L, 'pricingPage.free') || 'Free') : (tx(L, 'pricingPage.contactUs') || 'Contact us'));
      const limits = [];
      if (target === 'restaurant') {
        limits.push(`${tx(L, 'pricingPage.staffLimit') || 'Staff'}: ${lim(p.staff_limit)}`);
        limits.push(`${tx(L, 'pricingPage.ordersmonth') || 'Orders/month'}: ${lim(p.order_limit)}`);
        limits.push(`${tx(L, 'pricingPage.menuItems') || 'Menu items'}: ${lim(p.menu_item_limit)}`);
      } else if (p.restaurant_limit != null) {
        limits.push(`${tx(L, 'pricingPage.restaurants') || 'Restaurants'}: ${lim(p.restaurant_limit)}`);
        if (p.manager_limit != null) limits.push(`${tx(L, 'pricingPage.managers') || 'Managers'}: ${lim(p.manager_limit)}`);
      }
      const mods = (Array.isArray(p.included_modules) ? p.included_modules : [])
        .map((m) => tx(L, `pricingPage.module.${typeof m === 'string' ? m : (m && m.code)}`)).filter(Boolean);
      h += `<h3>${esc(p.display_name || p.name)}</h3><p>${esc(price)}</p>`;
      if (limits.length) h += `<ul>${limits.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
      if (mods.length) h += `<p>${esc(tx(L, 'pricingPage.modules') || 'Modules')}: ${esc([...new Set(mods)].join(', '))}</p>`;
    }
    h += '</section>';
  }
  const note = tx(L, 'pricingPage.cardTerminalNote');
  if (note) h += `<p>${esc(note)}</p>`;
  h += `<p>${esc(tx(L, 'pricingPage.chooseFromReadymadeHardwarePackagesWithE'))} <a href="/packages">${esc(tx(L, 'pricingPage.viewHardwarePackages') || 'View hardware packages')}</a></p>`;
  return h;
}

/** 요금 → schema.org Offer 목록(유료·무료만 — «문의» 는 값이 없어 뺀다) */
function planOffers(plans) {
  return (plans || []).map((p) => {
    const pr = planPrice(p);
    if (pr.kind === 'contact') return null;
    return {
      '@type': 'Offer',
      name: p.display_name || p.name,
      price: pr.kind === 'paid' ? pr.monthly.toFixed(2) : '0.00',
      priceCurrency: 'MYR',
      ...(pr.kind === 'paid' ? { priceSpecification: { '@type': 'UnitPriceSpecification', price: pr.monthly.toFixed(2), priceCurrency: 'MYR', unitText: 'MONTH', referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' } } } : {}),
      category: p.plan_target,
      url: `${SITE}/pricing`,
    };
  }).filter(Boolean);
}

// ── FAQ: 답 HTML 은 seo-html sanitize 를 거쳐 넣고, 구조화 데이터에는 글자만
function faqHtml(L, faqs, sanitize) {
  const groups = [];
  for (const f of faqs || []) {
    const slug = (f.category && f.category.slug) || 'other';
    let g = groups.find((x) => x.slug === slug);
    if (!g) { g = { slug, name: tx(L, `faqPage.category.${slug}`) || (f.category && f.category.name) || 'Other', items: [] }; groups.push(g); }
    g.items.push(f);
  }
  return groups.map((g) => `<section><h2>${esc(g.name)}</h2>${g.items.map((f) => `<h3>${esc(plain(f.title))}</h3><div>${sanitize(f.content)}</div>`).join('')}</section>`).join('');
}

function faqSchema(faqs) {
  const items = (faqs || []).filter((f) => f.title && f.content);
  if (!items.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((f) => ({
      '@type': 'Question',
      name: plain(f.title),
      acceptedAnswer: { '@type': 'Answer', text: plain(f.content) },
    })),
  };
}

function aboutHtml(L) {
  const a = (k) => tx(L, `aboutPage.${k}`);
  let h = `<p>${esc(a('hero.subtitle'))}</p>`;
  h += `<h2>${esc(a('problem.title'))}</h2><p>${esc(a('problem.lead'))}</p><ul>`;
  for (const i of [1, 2, 3]) h += `<li><strong>${esc(a(`problem.card${i}.title`))}</strong> — ${esc(a(`problem.card${i}.desc`))}</li>`;
  h += `</ul><h2>${esc(a('solutions.title'))}</h2><p>${esc(a('solutions.lead'))}</p>`;
  for (const r of ['singleStore', 'brand', 'foodcourt', 'owner', 'supplier']) {
    if (!a(`solutions.${r}.title`)) continue;
    h += `<h3>${esc(a(`solutions.${r}.role`))}: ${esc(a(`solutions.${r}.title`))}</h3>`
      + `<p>${esc(a(`solutions.${r}.problem`))}</p><p>${esc(a(`solutions.${r}.solution`))}</p>`;
  }
  h += `<h2>${esc(a('why.title'))}</h2><p>${esc(a('why.lead'))}</p>`;
  for (const i of [1, 2, 3, 4, 5, 6]) {
    if (!a(`why.point${i}.title`)) continue;
    h += `<h3>${esc(a(`why.point${i}.title`))}</h3><p>${esc(a(`why.point${i}.desc`))}</p>`;
  }
  h += `<p>${esc(a('cta.subtitle'))}</p>`;
  return h;
}

/** 키 목록 그대로 단락으로 — 연락·데모·회사처럼 짧은 페이지 */
const keysHtml = (L, keys) => keys.map((k) => tx(L, k)).filter(Boolean).map((s) => `<p>${esc(s)}</p>`).join('');

const PAGE_KEYS = {
  '/contact': ['contactPage.ourTeamIsHereToHelpYouGetStartedWithPurp', 'contactPage.freeTrialBody', 'contactPage.responseTimeBody'],
  '/demo': ['demoPage.experienceOurSystemWithDemoAccountsNoSig', 'demoPage.account.restaurant_admin.description', 'demoPage.account.brand_general.description', 'demoPage.contactOurSalesTeamToSetUpYourPersonaliz'],
  '/packages': ['packagesPage.chooseTheRightHardwareSetupForYourRestau', 'packagesPage.selectTheTypeOfHardwareConfigurationForYourRestaurant', 'packagesPage.allScreensUseTabletsCompactSetupEasyToInstall', 'packagesPage.softwareChargedSeparately'],
  '/company': ['companyPage.companyIntro', 'companyPage.expertiseBody', 'companyPage.consultingBody', 'companyPage.technicalSupportBody', 'companyPage.businessServicesBody', 'companyPage.approachBody'],
};

/** 홈 «한눈에 보기» — 답부터 쓰는 짧은 사실(AEO). 값은 요금표·landing.json 에서 */
function quickFactsHtml(L, plans) {
  const paid = (plans || []).filter((p) => p.plan_target === 'restaurant').map(planPrice).filter((x) => x.kind === 'paid').map((x) => x.monthly);
  const from = paid.length ? Math.min(...paid) : null;
  const facts = [
    `What it is: ${SITE_DEFINITION}`,
    'What it covers: POS terminal, QR mobile ordering, kitchen display, inventory, purchasing, staff and billing in one system.',
    from != null ? `Price: restaurant plans from RM ${money(from)} per month (billed in Malaysian Ringgit). See the pricing page for every plan.` : null,
    tx(L, 'pricingPage.freeTrialBadge') ? `Free trial: ${tx(L, 'pricingPage.freeTrialBadge')}.` : null,
    'Runs on: any modern web browser (installable as an app), plus Android and Windows apps for counter devices with printers.',
    'Based in: Malaysia — operated by GIT Consulting Sdn. Bhd.',
  ].filter(Boolean);
  return `<h2>PurpleHere at a glance</h2><ul>${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`;
}

function homeHtml(L, plans) {
  let h = quickFactsHtml(L, plans);
  h += `<h2>${esc(tx(L, 'homePage.heroTitle'))}</h2><p>${esc(tx(L, 'homePage.heroSubtitle'))}</p><ul>`;
  for (const i of [1, 2, 3]) h += `<li><strong>${esc(tx(L, `homePage.feature${i}Title`))}</strong> — ${esc(tx(L, `homePage.feature${i}Desc`))}</li>`;
  h += `</ul><h2>One platform for every role</h2>${rolesSummaryHtml(L)}`;
  h += '<p><a href="/pricing">Pricing</a> · <a href="/faq">FAQ</a> · <a href="/demo">Try the demo</a> · <a href="/signup">Start a free trial</a> · <a href="/security">Security</a> · <a href="/contact">Contact us</a></p>';
  return h;
}

/** 가입 — 받는 것과 첫 주문까지 3단계 (첫 화면 할 일 목록 locales/en/onboarding.json 과 같은 순서) */
function signupHtml(L, plans) {
  const paid = (plans || []).filter((p) => p.plan_target === 'restaurant').map(planPrice).filter((x) => x.kind === 'paid').map((x) => x.monthly);
  const roles = ['restaurant', 'brand', 'foodcourt', 'owner', 'supplier']
    .map((r) => [tx(L, `signupPage.role.${r}.title`), tx(L, `signupPage.role.${r}.subtitle`)]).filter(([a]) => a);
  return `<p>${esc(tx(L, 'signupPage.allPlansIncludeA7dayFreeTrialNoPaymentRequired'))} ${esc(tx(L, 'signupPage.changePlanAnytime'))}</p>`
    + '<h2>From sign-up to first order</h2><ol>'
    + '<li>Create your account — you are signed in straight away.</li>'
    + '<li>Add a category and your first menu item.</li>'
    + '<li>Take a test order on the POS, then share your QR menu.</li></ol>'
    + `<h2>${esc(tx(L, 'signupPage.chooseYourAccountType'))}</h2><ul>${roles.map(([a, b]) => `<li><strong>${esc(a)}</strong> — ${esc(b)}</li>`).join('')}</ul>`
    + (paid.length ? `<p>Restaurant plans start from RM ${money(Math.min(...paid))} per month after the trial. <a href="/pricing">See all plans</a></p>` : '')
    + `<p>${esc(tx(L, 'signupPage.freeOrderingHint'))}</p>`;
}

/** 보안 — 화면 SecurityPage 와 같은 키(securityPage.<항목>.title/body) */
const SECURITY_ITEMS = ['connection', 'passwords', 'roles', 'separation', 'payments', 'backups', 'ownership', 'report'];
function securityHtml(L) {
  return `<p>${esc(tx(L, 'securityPage.heroSubtitle'))}</p>`
    + SECURITY_ITEMS.map((k) => `<h2>${esc(tx(L, `securityPage.${k}.title`))}</h2><p>${esc(tx(L, `securityPage.${k}.body`))}</p>`).join('')
    + '<p><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a> · <a href="/contact">Contact us</a></p>';
}

/** 카드단말기 — 화면 CardTerminalPage 와 같은 키(cardTerminalPage.*) */
const CARD_TERMINAL = { auto: ['auto1', 'auto2', 'auto3'], steps: ['step1', 'step2', 'step3'], needs: ['need1', 'need2', 'need3'], faqs: ['faq1', 'faq2', 'faq3', 'faq4'] };
const cardTerminalText = (L, k) => tx(L, `cardTerminalPage.${k}`);
const cardTerminalFaqs = (L) => CARD_TERMINAL.faqs.map((k) => ({ q: cardTerminalText(L, `${k}.q`), a: cardTerminalText(L, `${k}.a`) }));
function cardTerminalHtml(L) {
  const c = (k) => esc(cardTerminalText(L, k));
  const list = (tag, keys) => `<${tag}>${keys.map((k) => `<li>${c(k)}</li>`).join('')}</${tag}>`;
  return `<p>${c('heroSubtitle')}</p><h2>${c('autoTitle')}</h2><ul>${CARD_TERMINAL.auto.map((k) => `<li><strong>${c(`${k}.title`)}</strong> — ${c(`${k}.body`)}</li>`).join('')}</ul>`
    + `<h2>${c('stepsTitle')}</h2>${list('ol', CARD_TERMINAL.steps)}<h2>${c('needTitle')}</h2>${list('ul', CARD_TERMINAL.needs)}`
    + `<h2>${c('faqTitle')}</h2>${cardTerminalFaqs(L).map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}`
    + '<p><a href="/download">Download the POS app</a> · <a href="/pricing">Pricing</a> · <a href="/contact">Contact us</a></p>';
}

/** 장비 묶음 — /api/public/packages 와 같은 상품(이름·설명·MYR 가격) */
function packagesHtml(packages) {
  if (!packages || !packages.length) return '';
  return `<h2>Packages</h2><ul>${packages.map((p) => `<li><strong>${esc(p.name)}</strong>${p.price ? ` — RM ${money(p.price)}` : ''}${p.description ? ` · ${esc(plain(p.description))}` : ''}</li>`).join('')}</ul>`;
}

/** 페이지 주소 → 본문(제목·설명 다음에 붙는 부분). 모르는 주소면 '' */
function pageBodyHtml(loc, { L, plans, faqs, packages, sanitize }) {
  if (!L) return '';
  switch (loc) {
    case '/': return homeHtml(L, plans);
    case '/features': return featuresHtml(L);
    case '/pricing': return pricingHtml(L, plans);
    case '/faq': return faqHtml(L, faqs, sanitize || esc);
    case '/about': return aboutHtml(L);
    case '/signup': return signupHtml(L, plans);
    case '/security': return securityHtml(L);
    case '/card-terminal': return cardTerminalHtml(L);
    case '/packages': return keysHtml(L, PAGE_KEYS[loc]) + packagesHtml(packages);
    default: return PAGE_KEYS[loc] ? keysHtml(L, PAGE_KEYS[loc]) : '';
  }
}

module.exports = {
  pageBodyHtml, featureCatalog, faqSchema, planOffers, planPrice, plain, FEATURE_TABS, PAGE_KEYS, SECURITY_ITEMS, CARD_TERMINAL, cardTerminalFaqs,
};
