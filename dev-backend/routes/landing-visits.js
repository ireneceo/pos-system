/**
 * 방문 집계 (설계 .claude/fable-design-20261228-growth-analytics.md §4-2 · §7)
 *   POST /api/landing-visits               공개 — 소개 화면이 페이지를 열 때 한 번. 무엇이 걸려도 204(이유를 알리지 않음)
 *   GET  /api/landing-visits/admin/summary System Admin
 * 가드는 라우트마다 붙인다(router.use 금지 — 공개 POST 까지 막힌다).
 */
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { sequelize } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { clientIp } = require('../utils/clientIp');
const { getSiteTimezone, getCurrentLocalDate } = require('../utils/dateTimeHelper');
const { channelOf } = require('../services/trafficSource');
const { allowedPath } = require('../services/landingPaths');
const { userAgent, isBot, deviceOf, langOf, countryOfReq } = require('../services/visitContext');

const router = express.Router();
const TZ_TTL = 10 * 60 * 1000;
let tzCache = { at: 0, tz: null };

async function siteToday() {
  if (!tzCache.tz || Date.now() - tzCache.at > TZ_TTL) tzCache = { at: Date.now(), tz: await getSiteTimezone() };
  return getCurrentLocalDate(tzCache.tz);
}

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => ipKeyGenerator(clientIp(req) || req.ip),
  handler: (req, res) => res.status(204).end(),
  standardHeaders: false,
  legacyHeaders: false,
});

router.post('/', limiter, async (req, res) => {
  try {
    const ua = userAgent(req);
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const path = isBot(ua) ? null : await allowedPath(b.p);
    if (path) {
      const date = await siteToday();
      const source = channelOf({ utm: b.u, referrer: b.r, clickKind: b.c });
      const device = deviceOf(ua);
      const country = countryOfReq(req);
      const lang = langOf(b.l) || 'en';
      const now = new Date();
      await sequelize.query(
        `INSERT INTO landing_visits (visit_date, path, source, device, country, lang, views, created_at, updated_at)
         VALUES (?,?,?,?,?,?,1,?,?) ON DUPLICATE KEY UPDATE views = views + 1, updated_at = VALUES(updated_at)`,
        { replacements: [date, path, source, device, country, lang, now, now] },
      );
      // IP·브라우저는 해시에만 쓰고 버린다. 날짜가 들어가 다음 날이면 이어지지 않는다.
      const hash = crypto.createHash('sha256').update(`${process.env.JWT_SECRET}:lv:${date}:${clientIp(req)}:${ua}`).digest('hex').slice(0, 32);
      const saw = path === '/signup' ? 1 : 0;
      await sequelize.query(
        `INSERT INTO landing_visitors (visit_date, visitor_hash, country, source, lang, device, saw_signup, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE saw_signup = GREATEST(saw_signup, VALUES(saw_signup))`,
        { replacements: [date, hash, country, source === 'internal' ? 'direct' : source, lang, device, saw, now, now] },
      );
    }
  } catch (e) {
    console.warn('[landing-visits]', e.message);
  }
  res.status(204).end();
});

router.get('/admin/summary', authenticateToken, requireRole('System Admin'), async (req, res) => {
  try {
    const { growthSummary } = require('../services/growthStats');
    res.json({ success: true, data: await growthSummary({ from: req.query.from, to: req.query.to }) });
  } catch (e) {
    console.error('[landing-visits] summary', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/** 400일 지난 방문 숫자를 지운다(하루 통계 작업이 부름). 가입·문의 출처는 지우지 않는다. */
async function pruneLandingVisits() {
  const cut = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  for (const table of ['landing_visits', 'landing_visitors']) {
    await sequelize.query(`DELETE FROM ${table} WHERE visit_date < ?`, { replacements: [cut] });
  }
}

module.exports = router;
module.exports.pruneLandingVisits = pruneLandingVisits;
