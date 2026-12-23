import React from 'react';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';

interface SEOHeadProps {
  title?: string;
  description?: string;
  keywords?: string;
  ogImage?: string;
  ogType?: 'website' | 'article';
  canonicalUrl?: string;
  author?: string;
  publishedTime?: string;
  modifiedTime?: string;
  // AEO: Structured data for AI engines
  jsonLd?: object | object[];
  noindex?: boolean;
  twitterSite?: string;
  // i18n SEO
  language?: 'en' | 'ms' | 'zh' | 'ko';
  alternateUrls?: { [lang: string]: string };  // { en: 'https://...', ms: '...', zh: '...' }
}

// ISO 639-1 → og:locale mapping (Malaysia-first)
const OG_LOCALE_MAP: Record<string, string> = {
  en: 'en_MY',
  ms: 'ms_MY',
  zh: 'zh_CN',
  ko: 'ko_KR',
};

const SEOHead: React.FC<SEOHeadProps> = ({
  title,
  description,
  keywords,
  ogImage,
  ogType = 'website',
  canonicalUrl,
  author,
  publishedTime,
  modifiedTime,
  jsonLd,
  noindex = false,
  twitterSite = '@purplehere',
  language,
  alternateUrls
}) => {
  const { settings } = useSiteSettings();
  const { i18n } = useTranslation();
  // 페이지 언어 — 넘겨받은 값(블로그 글) 우선, 없으면 지금 화면 언어(한 주소가 4개 언어를 보여주므로)
  const pageLang = (language || (i18n.language || 'en')).slice(0, 2);

  // Use site settings as fallbacks
  const siteName = settings.site_name || 'PurpleHere';
  const finalDescription = description || settings.seo_description || 'Subscription-based cloud POS system for restaurants, brands, and food courts.';
  const finalOgImage = ogImage || settings.og_image_url || '';
  const finalKeywords = keywords || settings.seo_keywords || '';

  const fullTitle = title ? `${title} | ${siteName}` : (settings.seo_title || siteName);
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  // Prepare JSON-LD structured data
  const renderJsonLd = () => {
    if (!jsonLd) return null;

    const dataArray = Array.isArray(jsonLd) ? jsonLd : [jsonLd];
    // ⚠ react-helmet-async 는 dangerouslySetInnerHTML 을 옮기지 않는다 — 그렇게 넣은 script 는 **빈 채로** 나가
    //   운영 전 페이지에서 JSON-LD 가 0개였다(2026-09-21 SEO 검사 H1). 내용은 자식 문자열로 넘긴다.
    return dataArray.map((data, index) => (
      <script key={index} type="application/ld+json">{JSON.stringify(data)}</script>
    ));
  };

  return (
    <Helmet>
      {/* 페이지 언어 — index.html 의 lang="en" 고정을 페이지 언어로 (2026-09-21 SEO 검사 L1) */}
      <html lang={pageLang} />
      {/* Basic Meta Tags */}
      <title>{fullTitle}</title>
      <meta name="description" content={finalDescription} />
      {finalKeywords && <meta name="keywords" content={finalKeywords} />}
      {author && <meta name="author" content={author} />}
      {noindex && <meta name="robots" content="noindex, nofollow" />}

      {/* Canonical URL */}
      {canonicalUrl && <link rel="canonical" href={canonicalUrl} />}

      {/* hreflang alternate links (SEO language targeting) */}
      {language && <meta httpEquiv="content-language" content={language} />}
      {alternateUrls && Object.entries(alternateUrls).map(([lang, url]) => (
        <link key={lang} rel="alternate" hrefLang={lang} href={url} />
      ))}
      {alternateUrls && (alternateUrls.en || canonicalUrl) && (
        <link rel="alternate" hrefLang="x-default" href={alternateUrls.en || canonicalUrl!} />
      )}

      {/* Open Graph Tags */}
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={finalDescription} />
      <meta property="og:type" content={ogType} />
      <meta property="og:url" content={canonicalUrl || currentUrl} />
      {finalOgImage && <meta property="og:image" content={finalOgImage} />}
      <meta property="og:site_name" content={siteName} />
      {language && <meta property="og:locale" content={OG_LOCALE_MAP[language] || 'en_MY'} />}

      {/* Article specific OG tags */}
      {ogType === 'article' && publishedTime && (
        <meta property="article:published_time" content={publishedTime} />
      )}
      {ogType === 'article' && modifiedTime && (
        <meta property="article:modified_time" content={modifiedTime} />
      )}
      {ogType === 'article' && author && (
        <meta property="article:author" content={author} />
      )}

      {/* Twitter Card Tags */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={finalDescription} />
      {finalOgImage && <meta name="twitter:image" content={finalOgImage} />}
      {twitterSite && <meta name="twitter:site" content={twitterSite} />}

      {/* JSON-LD Structured Data */}
      {renderJsonLd()}
    </Helmet>
  );
};

// «PurpleHere 가 무엇인가» 한 문장·이름들 — dev-backend/config/seoPages.js 와 같은 값(check-seo-pipeline 이 대조)
export const SITE_DEFINITION = 'PurpleHere is a cloud POS and restaurant management platform from Malaysia for restaurants, multi-outlet brands and franchises, food court operators, restaurant owners and food suppliers.';
const SITE_NAMES = ['PurpleHere', 'PurpleHere POS', 'Purple POS'];

// 페이지 성격(회사 소개·연락·보안 등) — 크롤러 HTML routes/seo-html.js pageLd 와 같은 모양
export const generatePageSchema = (type: 'AboutPage' | 'ContactPage' | 'WebPage', name: string, description: string, url: string) => ({
  '@context': 'https://schema.org',
  '@type': type,
  '@id': `${url}#webpage`,
  url,
  name,
  description,
  isPartOf: { '@id': 'https://purplehere.com/#website' },
  about: { '@id': 'https://purplehere.com/#organization' },
});

// 장비 묶음 목록 — 크롤러 HTML routes/seo-html.js packagesLd 와 같은 모양(MYR 가격이 있는 것만 가격)
export const generatePackagesSchema = (packages: Array<{ name: string; description?: string | null; priceMyr?: number }>) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: 'POS hardware packages',
  itemListElement: packages.map((p, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    item: {
      '@type': 'Product',
      name: p.name,
      ...(p.description ? { description: p.description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() } : {}),
      ...(p.priceMyr ? { offers: { '@type': 'Offer', price: p.priceMyr.toFixed(2), priceCurrency: 'MYR', url: 'https://purplehere.com/packages' } } : {}),
    },
  })),
});

// Helper function to generate Organization schema (now accepts settings)
// 연락 메일은 사이트 설정(/api/site-settings)의 `email` 칸이 단일 소스. 모르면 지어내지 않고 빼고, 문의 페이지 주소만 둔다.
export const generateOrganizationSchema = (settings?: {
  site_name?: string;
  brand_logo_url?: string | null;
  email?: string | null;
  contact_email?: string | null;
}) => {
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://purplehere.com';
  const contactEmail = settings?.email || settings?.contact_email || null;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': 'https://purplehere.com/#organization',
    name: settings?.site_name || 'PurpleHere',
    alternateName: SITE_NAMES.filter(n => n !== (settings?.site_name || 'PurpleHere')),
    legalName: 'GIT CONSULTING SDN. BHD.',
    url: baseUrl,
    logo: settings?.brand_logo_url || `${baseUrl}/logo512.png`,
    description: SITE_DEFINITION,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'sales',
      url: `${baseUrl}/contact`,
      ...(contactEmail ? { email: contactEmail } : {})
    }
  };
};

// Helper function to generate Article schema
export const generateArticleSchema = (article: {
  title: string;
  description: string;
  url: string;
  image?: string;
  author?: string;
  publishedTime?: string;
  modifiedTime?: string;
}) => {
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://purplehere.com';
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    url: article.url,
    image: article.image,
    author: {
      '@type': 'Organization',
      name: article.author || 'PurpleHere'
    },
    publisher: {
      '@type': 'Organization',
      name: 'PurpleHere',
      logo: {
        '@type': 'ImageObject',
        url: `${baseUrl}/logo512.png`
      }
    },
    datePublished: article.publishedTime,
    dateModified: article.modifiedTime || article.publishedTime
  };
};

// Helper function to generate FAQ schema (AEO optimized)
export const generateFAQSchema = (faqs: Array<{ question: string; answer: string }>) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map(faq => ({
    '@type': 'Question',
    name: faq.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: faq.answer
    }
  }))
});

// Helper function to generate Product/SoftwareApplication schema
export const generateSoftwareSchema = (siteName?: string) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: `${siteName || 'PurpleHere'} POS`,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web Browser, Android, Windows',
  description: 'Cloud-based Point of Sale system for restaurants with real-time order management, inventory tracking, and multi-location support.',
  offers: {
    '@type': 'Offer',
    priceCurrency: 'MYR',
    url: 'https://purplehere.com/pricing',
    description: 'Plans and prices are listed on the Pricing page (billed in Malaysian Ringgit). 14-day free trial with self-service signup at purplehere.com/signup — no credit card required.'
  },
  featureList: [
    'Real-time order management',
    'Inventory tracking',
    'Multi-location support',
    'Kitchen display system',
    'Customer display',
    'Reports & Analytics',
    'Staff management',
    'Recipe management'
  ]
});

// Helper function to generate BreadcrumbList schema
export const generateBreadcrumbSchema = (items: Array<{ name: string; url: string }>) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: item.name,
    item: item.url
  }))
});

// Helper function to generate WebSite schema with SearchAction
export const generateWebSiteSchema = (siteName?: string) => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: siteName || 'PurpleHere',
  url: 'https://purplehere.com',
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: 'https://purplehere.com/blog?search={search_term_string}'
    },
    'query-input': 'required name=search_term_string'
  }
});

// Helper function to generate SoftwareApplication schema with provider info
// 크롤러 HTML(dev-backend/routes/seo-html.js softwareLd)과 같은 «@id» — 화면이 뜨면 이 값으로 바뀌므로 내용도 맞춘다 (2026-12-06)
// offers: 요금 페이지는 실제 요금표(MYR)로 만든 Offer 목록을 넘긴다. 없으면 «무료 플랜부터» 묶음 가격.
export const generateLocalBusinessSchema = (offers?: Array<Record<string, unknown>>) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  '@id': 'https://purplehere.com/#software',
  name: 'PurpleHere POS',
  applicationCategory: 'BusinessApplication',
  applicationSubCategory: 'Restaurant POS',
  operatingSystem: 'Web browser, Android, Windows',
  url: 'https://purplehere.com',
  description: SITE_DEFINITION,
  featureList: [
    'POS terminal with split bill and multiple payments',
    'QR code mobile ordering',
    'Self-order kiosk',
    'Kitchen display and per-station kitchen printing',
    'Card terminal and e-wallet QR payments',
    'Offline mode for the main counter',
    'Floor plan and table management',
    'Menu, recipe and ingredient management',
    'Inventory, purchase orders and supplier management',
    'Staff attendance, roster and leave',
    'Profitability analysis',
    'Multi-outlet brand and franchise management',
    'Food court tenancy and rent billing',
    'Supplier portal for B2B orders and invoices',
  ],
  provider: {
    '@type': 'Organization',
    name: 'GIT CONSULTING SDN. BHD.',
    address: {
      '@type': 'PostalAddress',
      addressCountry: 'MY'
    },
    url: 'https://purplehere.com'
  },
  offers: offers && offers.length ? offers : {
    '@type': 'AggregateOffer',
    lowPrice: '0',
    priceCurrency: 'MYR',
    url: 'https://purplehere.com/pricing',
    description: 'Plans and prices are listed on the Pricing page (billed in Malaysian Ringgit). Free ordering plan; 14-day free trial of paid plans with self-service signup at purplehere.com/signup — no credit card required.'
  }
});

// Helper function to generate HowTo schema
export const generateHowToSchema = () => ({
  '@context': 'https://schema.org',
  '@type': 'HowTo',
  name: 'How to Get Started with PurpleHere POS',
  description: 'Set up your cloud POS system in minutes with PurpleHere.',
  step: [
    {
      '@type': 'HowToStep',
      position: 1,
      name: 'Start Your Free Trial',
      text: 'Sign up yourself at purplehere.com/signup to start a 14-day free trial. No credit card required.',
      url: 'https://purplehere.com/signup'
    },
    {
      '@type': 'HowToStep',
      position: 2,
      name: 'Set Up Your Restaurant',
      text: 'Add your restaurant details, configure menus, categories, and pricing in the dashboard.'
    },
    {
      '@type': 'HowToStep',
      position: 3,
      name: 'Start Taking Orders',
      text: 'Use the POS terminal to process orders, manage kitchen display, and track analytics in real-time.'
    }
  ]
});

// Helper function to generate ItemList schema (for blog listing, etc.)
export const generateItemListSchema = (items: Array<{ name: string; url: string; position: number }>) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  itemListElement: items.map(item => ({
    '@type': 'ListItem',
    position: item.position,
    name: item.name,
    url: item.url
  }))
});

export default SEOHead;
