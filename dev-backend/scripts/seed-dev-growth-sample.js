#!/usr/bin/env node
/**
 * 개발서버 전용 — Report › Growth 화면을 눈으로 보기 위한 예시 방문·가입 출처.
 *   node scripts/seed-dev-growth-sample.js          넣기(여러 번 돌려도 한 벌)
 *   node scripts/seed-dev-growth-sample.js --clear  지우기
 * 예시 줄은 updated_at = 2000-01-01(방문) · utm_content = 'sample-row'(가입)로 표시해 진짜 방문과 가른다. 운영에서는 돌지 않는다.
 */
require('dotenv').config({ quiet: true });
if (process.env.NODE_ENV === 'production') { console.error('개발 전용'); process.exit(1); }
const crypto = require('crypto');
const { sequelize } = require('../config/database');
const { SIGNUP_ROLES, isTestEmail } = require('../services/growthStats');

const MARK = '2000-01-01 00:00:00';
const q = async (sql, replacements) => (await sequelize.query(sql, { replacements, logging: false }))[0];
const SOURCES = ['google', 'google', 'google', 'direct', 'direct', 'facebook', 'xiaohongshu', 'whatsapp', 'chatgpt', 'utm:softwaresuggest', 'paid:google', 'foodblog.example'];
const LANGS = ['en', 'en', 'en', 'ms', 'zh', 'ko']; const COUNTRIES = ['MY', 'MY', 'MY', 'MY', 'SG', 'KR', 'ID', 'ZZ'];
const PATHS = ['/', '/pricing', '/features', '/signup', '/faq', '/blog'];
let seed = 7; const pick = (a) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a[Math.floor((seed / 2147483648) * a.length)]; };

(async () => {
  for (const t of ['landing_visits', 'landing_visitors']) await q(`DELETE FROM ${t} WHERE updated_at = ?`, [MARK]);
  await q("DELETE FROM acquisition_sources WHERE utm_content = 'sample-row'");
  if (process.argv.includes('--clear')) { console.log('예시 지움'); process.exit(0); }
  let visitors = 0;
  for (let back = 29; back >= 1; back--) {
    const date = new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
    for (let i = 0; i < 6 + ((back * 7) % 9); i++) {
      const [source, lang, country, device] = [pick(SOURCES), pick(LANGS), pick(COUNTRIES), pick(['desktop', 'mobile', 'mobile'])];
      const paths = [pick(PATHS), pick(PATHS)];
      for (const [n, path] of paths.entries()) {
        await q(`INSERT INTO landing_visits (visit_date, path, source, device, country, lang, views, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)
                 ON DUPLICATE KEY UPDATE views = views + 1`, [date, path, n ? 'internal' : source, device, country, lang, MARK, MARK]);
      }
      await q('INSERT INTO landing_visitors (visit_date, visitor_hash, country, source, lang, device, saw_signup, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [date, crypto.createHash('sha256').update(`sample${date}${i}`).digest('hex').slice(0, 32), country, source, lang, device, paths.includes('/signup') ? 1 : 0, MARK, MARK]);
      visitors++;
    }
  }
  const users = (await q('SELECT u.id, u.email, u.role FROM users u LEFT JOIN restaurants r ON r.id = u.restaurant_id WHERE u.role IN (?) AND COALESCE(u.is_demo,0) = 0 AND COALESCE(r.is_real_customer,0) = 0 ORDER BY u.id DESC LIMIT 60', [SIGNUP_ROLES])).filter((u) => !isTestEmail(u.email)).slice(0, 8);
  for (const [i, u] of users.entries()) {
    await q(`INSERT IGNORE INTO acquisition_sources (subject_type, subject_id, role, channel, landing_path, lang, country, utm_content, created_at) VALUES ('user',?,?,?,?,?,?,'sample-row',?)`,
      [u.id, u.role, ['google', 'facebook', 'direct'][i % 3], ['/', '/pricing'][i % 2], LANGS[(i * 2) % 6], 'MY', new Date(Date.now() - (i * 3 + 1) * 86400000)]);
  }
  console.log(`예시 방문자 ${visitors} · 가입 출처 ${users.length}`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
