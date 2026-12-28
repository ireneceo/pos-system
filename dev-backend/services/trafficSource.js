/**
 * 유입 판정 — 한 곳 (설계 .claude/fable-design-20261228-growth-analytics.md §4-3)
 * 방문 집계와 가입·문의 출처가 같은 함수를 쓴다. 두 표가 다른 말을 하면 비교가 거짓이 된다.
 * 호스트는 «같거나 .도메인 으로 끝날 때만» 맞는다(includes 금지 — notgoogle.example 이 google 이 된다).
 */
const INVALID = '(invalid)';
const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'];
const CLICK_KINDS = ['gclid', 'gbraid', 'wbraid', 'fbclid'];
const PAID_CLICKS = new Set(['gclid', 'gbraid', 'wbraid']); // fbclid 는 일반 공유에도 붙어 광고로 안 본다
const PAID_MEDIUM = /^(cpc|ppc|paid|ads|display)$|^paid_/;

const AI_HOSTS = [
  ['chatgpt.com', 'chatgpt'], ['chat.openai.com', 'chatgpt'], ['perplexity.ai', 'perplexity'],
  ['gemini.google.com', 'gemini'], ['bard.google.com', 'gemini'], ['copilot.microsoft.com', 'copilot'], ['claude.ai', 'claude'],
];
const HOSTS = [
  ['bing.com', 'bing'], ['baidu.com', 'baidu'], ['duckduckgo.com', 'duckduckgo'],
  ['facebook.com', 'facebook'], ['fb.com', 'facebook'], ['instagram.com', 'instagram'], ['tiktok.com', 'tiktok'],
  ['wa.me', 'whatsapp'], ['whatsapp.com', 'whatsapp'], ['xiaohongshu.com', 'xiaohongshu'], ['xhslink.com', 'xiaohongshu'],
  ['t.co', 'x'], ['x.com', 'x'], ['twitter.com', 'x'], ['youtube.com', 'youtube'], ['linkedin.com', 'linkedin'],
];
// 링크에 적은 utm_source 이름 통일 (docs/GROWTH_KEYWORDS.md §5 의 표시와 같은 이름)
const ALIASES = {
  fb: 'facebook', facebook: 'facebook', ig: 'instagram', instagram: 'instagram', tiktok: 'tiktok',
  wa: 'whatsapp', whatsapp: 'whatsapp', xhs: 'xiaohongshu', xiaohongshu: 'xiaohongshu',
  google: 'google', gbp: 'google', google_business: 'google', bing: 'bing', youtube: 'youtube', linkedin: 'linkedin',
  chatgpt: 'chatgpt', perplexity: 'perplexity', gemini: 'gemini', copilot: 'copilot', claude: 'claude',
};
const ANDROID_APPS = [['com.google.', 'google'], ['com.facebook.', 'facebook'], ['com.instagram.', 'instagram'], ['com.whatsapp', 'whatsapp']];

const GROUPS = {
  search: ['google', 'bing', 'baidu', 'yahoo', 'duckduckgo'],
  social: ['facebook', 'instagram', 'tiktok', 'whatsapp', 'xiaohongshu', 'x', 'youtube', 'linkedin'],
  ai: ['chatgpt', 'perplexity', 'gemini', 'copilot', 'claude'],
};

const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const lookup = (host, table) => (table.find(([d]) => under(host, d)) || [])[1] || null;

function cleanField(v, max = 60) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  return s.length <= max && /^[a-z0-9._-]+$/.test(s) ? s : INVALID;
}

function cleanUtm(u) {
  const o = u && typeof u === 'object' && !Array.isArray(u) ? u : {};
  return Object.fromEntries(UTM_KEYS.map((k) => [k, cleanField(o[k])]));
}

function cleanClickKind(c) {
  return typeof c === 'string' && CLICK_KINDS.includes(c) ? c : null;
}

/** 리퍼러 → { app, host }. 못 읽으면 host '' */
function parseReferrer(ref) {
  const s = typeof ref === 'string' ? ref.trim().slice(0, 300) : '';
  if (!s || s === 'internal') return { app: false, host: '', raw: s };
  const app = /^android-app:\/\/([a-z0-9._-]+)/i.exec(s);
  if (app) return { app: true, host: app[1].toLowerCase(), raw: s };
  try {
    const u = new URL(s);
    const host = /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase().replace(/^www\./, '') : '';
    return { app: false, host, raw: s };
  } catch {
    return { app: false, host: '', raw: s };
  }
}

/** @returns {string} 유입 이름 */
function channelOf({ utm, referrer, clickKind } = {}) {
  const u = cleanUtm(utm);
  const ref = parseReferrer(referrer);
  if (ref.raw === 'internal' || (!ref.app && ref.host && under(ref.host, 'purplehere.com'))) return 'internal';

  const src = u.source && u.source !== INVALID ? u.source : null;
  const named = src ? (lookup(src, AI_HOSTS) || ALIASES[src] || null) : null;
  if (src && u.medium && PAID_MEDIUM.test(u.medium)) return `paid:${named || src}`.slice(0, 80);
  if (PAID_CLICKS.has(cleanClickKind(clickKind))) return 'paid:google';

  const ai = (src && lookup(src, AI_HOSTS)) || (!ref.app && ref.host && lookup(ref.host, AI_HOSTS));
  if (ai) return ai;
  if (src) return named || `utm:${src}`;

  if (ref.app) return (ANDROID_APPS.find(([p]) => ref.host.startsWith(p)) || [])[1] || 'app';
  if (ref.host) {
    if (/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(ref.host)) return 'google';
    if (/(^|\.)yahoo\.[a-z]{2,3}(\.[a-z]{2})?$/.test(ref.host)) return 'yahoo';
    return lookup(ref.host, HOSTS) || ref.host.slice(0, 80);
  }
  return ref.raw ? 'other' : 'direct';
}

function groupOf(channel) {
  const c = String(channel || '');
  if (c.startsWith('paid:')) return 'paid';
  if (c.startsWith('utm:')) return 'campaign';
  if (c === 'direct' || c === 'internal' || c === 'unknown') return c;
  return Object.keys(GROUPS).find((g) => GROUPS[g].includes(c)) || 'referral';
}

module.exports = { channelOf, groupOf, cleanUtm, cleanClickKind, parseReferrer, INVALID };
