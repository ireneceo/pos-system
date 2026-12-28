// 요청에서 읽는 공통 값 — 방문 집계와 가입·문의 출처가 같은 규칙을 쓴다.
const { clientIp } = require('../utils/clientIp');
const { countryOf } = require('./geoCountry');

const LANGS = ['en', 'ms', 'zh', 'ko'];
const BOT_RE = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|headless|lighthouse|pagespeed|curl|wget|python|axios|node-fetch|go-http|java\/|puppeteer|playwright|phantom/i;
const MOBILE_RE = /mobi|android|iphone|ipad|ipod/i;

const userAgent = (req) => String(req.get?.('user-agent') || '');
const isBot = (ua) => !ua || BOT_RE.test(ua);
const deviceOf = (ua) => (MOBILE_RE.test(ua) ? 'mobile' : 'desktop');
const langOf = (l) => (LANGS.includes(l) ? l : null);
const countryOfReq = (req) => countryOf(clientIp(req));

module.exports = { userAgent, isBot, deviceOf, langOf, countryOfReq };
