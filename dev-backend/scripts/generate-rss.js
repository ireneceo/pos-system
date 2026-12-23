#!/usr/bin/env node
/**
 * rss.xml 생성 — 공개 블로그·뉴스(영어) 최신 30개 (2026-12-23 · docs/SEO_OPERATIONS.md §5-3)
 *
 * 무엇을 읽나: **운영 공개 API** — sitemap·llms 생성기와 같은 이유(개발에만 있는 초안이 새지 않게).
 * 무엇을 쓰나: dev-frontend/public/rss.xml. 운영 반영은 /배포.
 * 사용:  node scripts/generate-rss.js [--check]   (sitemap·llms 와 함께 다시 만든다)
 */
const fs = require('fs');
const path = require('path');
const { SITE, SITE_DEFINITION } = require('../config/seoPages');

const OUT = path.resolve(__dirname, '../../dev-frontend/public/rss.xml');
const LIMIT = 30;
const esc = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function posts(type) {
  const url = `${SITE}/api/contents/public/${type}?lang=en&page=1&limit=${LIMIT}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'purplehere-rss-generator' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const body = await res.json();
  const x = body.data !== undefined ? body.data : body;
  const items = Array.isArray(x) ? x : (x.items || x.rows || []);
  return items
    .filter((i) => i.slug && i.published_at && (!i.status || i.status === 'published') && (!i.language || i.language === 'en'))
    .map((i) => ({ title: i.title, excerpt: i.excerpt, at: new Date(i.published_at), url: `${SITE}/${type}/${encodeURIComponent(i.slug)}` }));
}

async function main() {
  const seen = new Set();
  const items = [...await posts('news'), ...await posts('blog')]
    .filter((i) => { const k = i.url.split('/').pop(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.at - a.at).slice(0, LIMIT);
  if (!items.length) throw new Error('공개 글 0개 — 운영 공개 API 응답을 확인할 것');
  const xml = `${[
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- 생성: dev-backend/scripts/generate-rss.js — 손으로 고치지 말 것 -->',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>PurpleHere — Blog and product news</title>',
    `    <link>${SITE}/blog</link>`,
    `    <atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>`,
    `    <description>${esc(SITE_DEFINITION)}</description>`,
    '    <language>en</language>',
    `    <lastBuildDate>${items[0].at.toUTCString()}</lastBuildDate>`,
    ...items.map((i) => `    <item>\n      <title>${esc(i.title)}</title>\n      <link>${i.url}</link>\n      <guid isPermaLink="true">${i.url}</guid>\n      <pubDate>${i.at.toUTCString()}</pubDate>${i.excerpt ? `\n      <description>${esc(i.excerpt)}</description>` : ''}\n    </item>`),
    '  </channel>',
    '</rss>',
  ].join('\n')}\n`;
  if (process.argv.includes('--check')) {
    const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === xml;
    console.log(same ? `✓ rss 최신 (${items.length}개)` : '✗ rss 가 운영 공개 글과 다르다 — node scripts/generate-rss.js');
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(OUT, xml);
  console.log(`✓ rss.xml: ${items.length}개`);
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
