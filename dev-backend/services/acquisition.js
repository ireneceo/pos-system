/**
 * 가입·문의 출처 한 줄 쓰기 (설계 §5). **절대 throw 하지 않는다** — 출처를 못 써도 가입·문의는 성공해야 한다.
 * 출처를 몰라도(옛 화면 · 이상한 값) 줄은 쓴다: 줄이 있다는 것 자체가 «공개 길로 들어옴» 표식이다.
 */
const { sequelize } = require('../config/database');
const { channelOf, cleanUtm, cleanClickKind, parseReferrer } = require('./trafficSource');
const { allowedPath } = require('./landingPaths');
const { userAgent, deviceOf, langOf, countryOfReq } = require('./visitContext');

const SUBJECTS = new Set(['user', 'referral_partner', 'contact_inquiry', 'hardware_quote']);
const MAX_AGE_MS = 90 * 24 * 3600 * 1000;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 브라우저가 보낸 src → 저장할 칸. 이상하면 channel 'unknown' */
async function readSource(src) {
  const empty = { channel: 'unknown', referrer_host: null, utm: cleanUtm(null), click_kind: null, landing_path: null, first_touch_at: null, lang: null };
  if (!isObject(src) || JSON.stringify(src).length > 2048) return empty;
  const lang = langOf(src.l);
  const first = src.first;
  if (!isObject(first) || typeof first.r !== 'string') return { ...empty, lang };
  const channel = channelOf({ utm: first.u, referrer: first.r, clickKind: first.c });
  const at = Number(first.at);
  const age = Date.now() - at;
  return {
    channel: channel === 'internal' ? 'direct' : channel,
    referrer_host: parseReferrer(first.r).host.slice(0, 120) || null,
    utm: cleanUtm(first.u),
    click_kind: cleanClickKind(first.c),
    landing_path: await allowedPath(first.p),
    first_touch_at: Number.isFinite(at) && age >= 0 && age <= MAX_AGE_MS ? new Date(at) : null,
    lang,
  };
}

async function record(subjectType, subjectId, { src, req, role } = {}) {
  try {
    if (!SUBJECTS.has(subjectType) || !Number(subjectId)) return false;
    const s = await readSource(src);
    await sequelize.query(
      `INSERT IGNORE INTO acquisition_sources
         (subject_type, subject_id, role, channel, referrer_host, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
          click_kind, landing_path, first_touch_at, lang, country, device, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      { replacements: [subjectType, Number(subjectId), role || null, s.channel, s.referrer_host,
        s.utm.source, s.utm.medium, s.utm.campaign, s.utm.content, s.utm.term,
        s.click_kind, s.landing_path, s.first_touch_at, s.lang, countryOfReq(req), deviceOf(userAgent(req)), new Date()] },
    );
    return true;
  } catch (e) {
    console.warn('[acquisition]', subjectType, subjectId, e.message);
    return false;
  }
}

module.exports = { record };
