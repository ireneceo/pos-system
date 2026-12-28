// 세는 주소 — 새 목록을 만들지 않는다: config/seoPages.js 고정 페이지 + 발행된 블로그·뉴스 글 주소(10분 캐시).
const { sequelize } = require('../config/database');
const { STATIC_PAGES } = require('../config/seoPages');

const TTL = 10 * 60 * 1000;
const STATIC = new Set(STATIC_PAGES.map((p) => p.loc));
let cache = { at: 0, slugs: new Set() };

async function publishedSlugs() {
  if (Date.now() - cache.at < TTL) return cache.slugs;
  const [rows] = await sequelize.query("SELECT slug FROM contents WHERE type = 'blog' AND status = 'published' AND slug IS NOT NULL");
  cache = { at: Date.now(), slugs: new Set(rows.map((r) => String(r.slug).toLowerCase())) };
  return cache.slugs;
}

function normalizePath(p) {
  if (typeof p !== 'string') return null;
  let s = p.split(/[?#]/)[0].trim();
  if (!s.startsWith('/') || s.length > 600) return null;
  try { s = decodeURIComponent(s); } catch { return null; }
  s = s.toLowerCase().replace(/\/+$/, '') || '/';
  return s.length <= 200 ? s : null;
}

/** 세는 주소면 정리된 주소, 아니면 null */
async function allowedPath(p) {
  const s = normalizePath(p);
  if (!s) return null;
  if (STATIC.has(s)) return s;
  const m = /^\/(?:blog|news)\/([^/]+)$/.exec(s);
  return m && (await publishedSlugs()).has(m[1]) ? s : null;
}

module.exports = { allowedPath, normalizePath };
