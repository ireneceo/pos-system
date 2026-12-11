/**
 * utils/seoLandingBody — 크롤러 본문·구조화 데이터 순수 함수 (2026-12-06 SEO/AEO)
 */
const fs = require('fs');
const path = require('path');
const { pageBodyHtml, featureCatalog, faqSchema, planOffers, planPrice, plain } = require('../utils/seoLandingBody');

const L = JSON.parse(fs.readFileSync(path.join(__dirname, '../../dev-frontend/public/locales/en/landing.json'), 'utf8'));

const plans = [
  { name: 'buyer_free', display_name: 'Ordering (Free)', plan_target: 'restaurant', base_price_monthly: '0.00', currency_prices: {}, staff_limit: -1, order_limit: -1, menu_item_limit: -1, included_modules: ['staff_attendance'] },
  { name: 'basic', display_name: 'Basic Plan', plan_target: 'restaurant', base_price_monthly: '29.00', currency_prices: { MYR: { monthly: 49, annual: 490 } }, staff_limit: 5, order_limit: 1000, menu_item_limit: 50, included_modules: ['pos_terminal'] },
  { name: 'brand_x', display_name: 'Brand X', plan_target: 'brand', base_price_monthly: '149.00', currency_prices: { KRW: { monthly: 1, annual: 1 } }, restaurant_limit: 5, manager_limit: 3, included_modules: [] },
];
const faqs = [
  { title: 'Is there a free trial?', content: '<p>Yes &mdash; 7 days.</p><script>alert(1)</script>', category: { slug: 'pricing', name: 'Pricing' } },
  { title: 'What is PurpleHere?', content: 'A cloud POS.', category: { slug: 'getting-started', name: 'Getting Started' } },
];
const sanitize = (h) => String(h).replace(/<script[\s\S]*?<\/script>/gi, '');

describe('seoLandingBody', () => {
  test('기능 목록 = landing.json 탭별 키 (제목·설명·항목)', () => {
    const cat = featureCatalog(L);
    expect(cat.restaurant.length).toBeGreaterThan(30);
    const att = cat.restaurant.find((f) => f.code === 'staff_attendance');
    expect(att.title).toBe('Attendance, Roster & Leave');
    expect(att.points.length).toBe(5);
    expect(cat.foodcourt.find((f) => f.code === 'fc_stats')).toBeUndefined();
  });

  test('요금: MYR 있으면 유료 · 기본가 0 이면 무료 · 나머지 문의(Offer 에서 빠짐)', () => {
    expect(planPrice(plans[0]).kind).toBe('free');
    expect(planPrice(plans[1])).toEqual({ kind: 'paid', monthly: 49, annual: 490 });
    expect(planPrice(plans[2]).kind).toBe('contact');
    const offers = planOffers(plans);
    expect(offers.map((o) => o.price)).toEqual(['0.00', '49.00']);
    expect(offers.every((o) => o.priceCurrency === 'MYR')).toBe(true);
  });

  test('요금 본문에 RM 가격·한도·모듈 이름', () => {
    const h = pageBodyHtml('/pricing', { L, plans, faqs });
    expect(h).toContain('RM 49.00/month');
    expect(h).toContain('Attendance &amp; Leave');
    expect(h).toContain('Contact Us');
  });

  test('FAQ 본문은 sanitize 를 거치고, 구조화 데이터는 글자만', () => {
    const h = pageBodyHtml('/faq', { L, plans, faqs, sanitize });
    expect(h).not.toContain('<script>');
    expect(h).toContain('<h3>Is there a free trial?</h3>');
    const ld = faqSchema(faqs);
    expect(ld['@type']).toBe('FAQPage');
    expect(ld.mainEntity).toHaveLength(2);
    expect(ld.mainEntity[0].acceptedAnswer.text).not.toMatch(/</);
  });

  test('홈: 한눈에 보기 + 역할별 링크 · 가장 싼 유료 식당 플랜', () => {
    const h = pageBodyHtml('/', { L, plans, faqs });
    expect(h).toContain('from RM 49.00 per month');
    expect(h).toContain('href="/features#supplier"');
  });

  test('글자 값의 태그는 벗기고 본문은 이스케이프', () => {
    expect(plain('The Future of POS,<br/>Start Now')).toBe('The Future of POS, Start Now');
    expect(pageBodyHtml('/', { L: { ...L, 'homePage.feature1Title': '<img src=x onerror=1>' }, plans, faqs })).not.toContain('<img');
  });

  test('모르는 주소·글 없음 = 빈 본문', () => {
    expect(pageBodyHtml('/privacy', { L, plans, faqs })).toBe('');
    expect(pageBodyHtml('/features', { L: null })).toBe('');
  });
});
