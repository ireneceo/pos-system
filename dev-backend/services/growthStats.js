/**
 * 방문·가입 통계 (System Admin › Report › Growth) — 정의는 설계 .claude/fable-design-20261228-growth-analytics.md §6
 *
 * 기간 = 사이트 시간대 날짜 from~to(둘 다 포함, 최대 400일). 가입·문의 시각(UTC)은 사이트 하루의 시작·끝으로 자른다.
 * 방문
 *   V1 페이지 조회 = SUM(views) · V2 들어온 방문 = V1 중 사이트 안 이동(internal) 뺀 것
 *   V3 순방문자 = landing_visitors 줄 수 — **하루 단위 합이지 사람 수가 아니다**(같은 사람이 3일 오면 3)
 *   V4 가입 화면을 본 방문자 = V3 중 saw_signup
 * 가입
 *   S1 신규 가입 = acquisition_sources 'user' 줄 · 업체 역할 5개 · 시험 메일 아님 · is_demo 아님.
 *      is_test 로 거르지 않는다 — 배포마다 mark-demo-accounts.js 가 실고객 명단 밖을 is_test=1 로 바꿔 가입 수가 0 이 된다.
 *      계정이 지워졌으면 S1 에는 세고 뒤 단계에서는 뺀다.
 *   S0 경로 모름 = 출처 줄이 없는 계정(기록 전이거나 관리자가 만듦) — S1 에 더하지 않는다.
 *   첫 메뉴·첫 주문·최근 7일 주문은 매장 가입(Restaurant Admin)만.
 *   P1 유료 = 플랫폼 청구서 paid · **금액 > 0** · 구독 종류. 금액 조건을 빼면 0원 무료 요금제가 유료로 세어진다(운영 47 → 실제 3).
 *      매장 청구서는 restaurant_id, 관리자 청구서는 payer_id(= 계정 id)로 잇는다(2026-12-28 개발·운영 실제 줄로 확인).
 * 비율: 분모 10 미만이면 null. 기간에 집계 시작 전 날이 있으면 방문이 분모인 비율은 null.
 */
const { sequelize } = require('../config/database');
const { getSiteTimezone, getDateBounds } = require('../utils/dateTimeHelper');
const { groupOf } = require('./trafficSource');

const SIGNUP_ROLES = ['Restaurant Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner', 'Supplier Admin'];
const MAX_DAYS = 400;
const MIN_BASE = 10;
const DAY_MS = 86400000;
const PAID_WHERE = "issuer_type = 'system_admin' AND status = 'paid' AND total_amount > 0 AND invoice_category IN ('subscription','pos_subscription')";

const q = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const num = (v) => Number(v || 0);
const rate = (n, base) => (base >= MIN_BASE ? Math.round((n / base) * 1000) / 10 : null);
const siteDate = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(d));
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;

function resolveRange({ from, to }, tz) {
  const today = siteDate(new Date(), tz);
  let end = isYmd(to) && to <= today ? to : today;
  let start = isYmd(from) && from <= end ? from : addDays(end, -29);
  if (start < addDays(end, -(MAX_DAYS - 1))) start = addDays(end, -(MAX_DAYS - 1));
  return { from: start, to: end };
}

function isTestEmail(email) {
  const { isAutomatedTestSignup } = require('./authService');
  return /@example\.com$/i.test(email || '') || isAutomatedTestSignup({ email });
}

const countBy = (rows, keyOf) => rows.reduce((m, r) => { const k = keyOf(r); m.set(k, (m.get(k) || 0) + 1); return m; }, new Map());

/** 계정들에 업체 이름·체험 끝·메뉴·주문·유료를 붙인다 */
async function enrichAccounts(accounts) {
  if (!accounts.length) return [];
  const ids = accounts.map((a) => a.user_id);
  const restIds = [...new Set(accounts.filter((a) => a.role === 'Restaurant Admin' && a.restaurant_id).map((a) => a.restaurant_id))];
  const restIn = restIds.length ? restIds : [0];
  const since7 = new Date(Date.now() - 7 * DAY_MS);
  const [rests, brands, foodcourts, suppliers, menus, orders, paidStores, paidUsers] = await Promise.all([
    q('SELECT id, name, trial_end_date, is_real_customer FROM restaurants WHERE id IN (?)', [restIn]),
    q('SELECT owner_id, name, trial_end_date, is_real_customer FROM brands WHERE owner_id IN (?)', [ids]),
    q('SELECT owner_id, name, trial_end_date FROM foodcourts WHERE owner_id IN (?)', [ids]),
    q('SELECT owner_id, name, trial_end_date FROM supplier_companies WHERE owner_id IN (?)', [ids]),
    q('SELECT restaurant_id, COUNT(*) n FROM products WHERE restaurant_id IN (?) AND brand_scope_active = 1 GROUP BY restaurant_id', [restIn]),
    q('SELECT restaurant_id, COUNT(*) n, SUM(createdAt >= ?) n7 FROM orders WHERE restaurant_id IN (?) GROUP BY restaurant_id', [since7, restIn]),
    q(`SELECT DISTINCT restaurant_id id FROM invoices WHERE ${PAID_WHERE} AND payer_type = 'restaurant' AND restaurant_id IN (?)`, [restIn]),
    q(`SELECT DISTINCT payer_id id FROM invoices WHERE ${PAID_WHERE} AND payer_type IN ('brand_manager','foodcourt_manager','restaurant_owner') AND payer_id IN (?)`, [ids]),
  ]);
  const by = (rows, key) => new Map(rows.map((r) => [r[key], r]));
  const maps = {
    rest: by(rests, 'id'), 'Brand General': by(brands, 'owner_id'), 'Foodcourt General': by(foodcourts, 'owner_id'),
    'Supplier Admin': by(suppliers, 'owner_id'), menu: by(menus, 'restaurant_id'), order: by(orders, 'restaurant_id'),
    paidStore: by(paidStores, 'id'), paidUser: by(paidUsers, 'id'),
  };
  return accounts.map((a) => {
    const store = a.role === 'Restaurant Admin';
    const entity = store ? maps.rest.get(a.restaurant_id) : maps[a.role]?.get(a.user_id);
    const trialEnd = entity ? entity.trial_end_date : a.trial_end_date;
    const order = maps.order.get(a.restaurant_id);
    return {
      created_at: a.created_at,
      role: a.role,
      name: entity?.name || a.full_name || null,
      restaurant_id: store ? a.restaurant_id : null,
      channel: a.channel || null,
      landing_path: a.landing_path || null,
      lang: a.lang || null,
      country: a.country || null,
      deleted: !!a.deleted,
      email_verified: !!a.email_verified,
      has_menu: store ? num(maps.menu.get(a.restaurant_id)?.n) > 0 : null,
      has_order: store ? num(order?.n) > 0 : null,
      orders_7d: store ? num(order?.n7) : null,
      trial_days_left: trialEnd ? Math.ceil((new Date(trialEnd).getTime() - Date.now()) / DAY_MS) : null,
      paid: store ? maps.paidStore.has(a.restaurant_id) : maps.paidUser.has(a.user_id),
      real_customer: entity && entity.is_real_customer !== undefined ? !!entity.is_real_customer : null,
    };
  });
}

const USER_COLS = 'u.id user_id, u.email, u.full_name, u.is_demo, u.email_verified, u.restaurant_id, u.trial_end_date';

async function loadSignups(start, end) {
  const rows = await q(
    `SELECT a.subject_id, a.created_at, a.role, a.channel, a.landing_path, a.lang, a.country, ${USER_COLS}
       FROM acquisition_sources a LEFT JOIN users u ON u.id = a.subject_id
      WHERE a.subject_type = 'user' AND a.role IN (?) AND a.created_at BETWEEN ? AND ?
      ORDER BY a.created_at DESC`, [SIGNUP_ROLES, start, end]);
  return enrichAccounts(rows
    .filter((r) => r.user_id === null || (!r.is_demo && !isTestEmail(r.email)))
    .map((r) => ({ ...r, user_id: r.user_id || 0, deleted: r.user_id === null })));
}

async function loadUntracked(start, end) {
  const rows = await q(
    `SELECT u.createdAt created_at, u.role, ${USER_COLS}
       FROM users u LEFT JOIN acquisition_sources a ON a.subject_type = 'user' AND a.subject_id = u.id
      WHERE u.role IN (?) AND u.createdAt BETWEEN ? AND ? AND a.id IS NULL AND COALESCE(u.is_demo, 0) = 0
      ORDER BY u.createdAt DESC`, [SIGNUP_ROLES, start, end]);
  return enrichAccounts(rows.filter((r) => !isTestEmail(r.email)));
}

function funnelOf(signups, visitors, signupViewers, visitRates, storeOnly) {
  const alive = signups.filter((s) => !s.deleted);
  const steps = [
    { key: 'visitors', count: visitors },
    { key: 'saw_signup', count: signupViewers, rate: visitRates ? rate(signupViewers, visitors) : null },
    { key: 'signups', count: signups.length, rate: visitRates ? rate(signups.length, signupViewers) : null },
  ];
  const push = (key, count) => steps.push({ key, count, rate: rate(count, signups.length) });
  push('email_verified', alive.filter((s) => s.email_verified).length);
  if (storeOnly) {
    push('has_menu', alive.filter((s) => s.has_menu).length);
    push('has_order', alive.filter((s) => s.has_order).length);
    push('active_7d', alive.filter((s) => s.orders_7d > 0).length);
  }
  push('paid', alive.filter((s) => s.paid).length);
  return steps;
}

async function growthSummary(query = {}) {
  const tz = await getSiteTimezone();
  const { from, to } = resolveRange(query, tz);
  const start = getDateBounds(from, tz).startOfDay;
  const end = getDateBounds(to, tz).endOfDay;
  const span = [from, to];
  const visits = (cols, extra = '', tail = '') => q(`SELECT ${cols} FROM landing_visits WHERE visit_date BETWEEN ? AND ? ${extra} ${tail}`, span);
  const visitors = (col) => q(`SELECT ${col} k, COUNT(*) n FROM landing_visitors WHERE visit_date BETWEEN ? AND ? GROUP BY ${col}`, span);

  const [[since], [tot], [vis], dayViews, dayVisitors, entriesBySource, visitorsBySource, viewsByLang, visitorsByLang,
    visitorsByCountry, visitorsByDevice, pageRows, signups, untracked, inquiries, quotes] = await Promise.all([
    q("SELECT DATE_FORMAT(MIN(visit_date), '%Y-%m-%d') d FROM landing_visits"),
    visits("SUM(views) views, SUM(IF(source <> 'internal', views, 0)) entries"),
    q('SELECT COUNT(*) n, SUM(saw_signup) s FROM landing_visitors WHERE visit_date BETWEEN ? AND ?', span),
    visits("DATE_FORMAT(visit_date, '%Y-%m-%d') d, SUM(views) views, SUM(IF(source <> 'internal', views, 0)) entries", '', 'GROUP BY visit_date'),
    q("SELECT DATE_FORMAT(visit_date, '%Y-%m-%d') d, COUNT(*) n FROM landing_visitors WHERE visit_date BETWEEN ? AND ? GROUP BY visit_date", span),
    visits('source k, SUM(views) n', "AND source <> 'internal'", 'GROUP BY source'),
    visitors('source'),
    visits('lang k, SUM(views) n', '', 'GROUP BY lang'),
    visitors('lang'),
    visitors('country'),
    visitors('device'),
    visits('path, SUM(views) n', '', 'GROUP BY path ORDER BY n DESC LIMIT 50'),
    loadSignups(start, end),
    loadUntracked(start, end),
    q(`SELECT i.inquiry_type type, i.createdAt created_at, a.channel FROM contact_inquiries i
         LEFT JOIN acquisition_sources a ON a.subject_type = 'contact_inquiry' AND a.subject_id = i.id
        WHERE i.createdAt BETWEEN ? AND ?`, [start, end]),
    q(`SELECT h.created_at, a.channel FROM hardware_quotes h
         LEFT JOIN acquisition_sources a ON a.subject_type = 'hardware_quote' AND a.subject_id = h.id
        WHERE h.created_at BETWEEN ? AND ?`, [start, end]),
  ]);

  const trackingSince = since?.d || null;
  const visitRates = !!trackingSince && from >= trackingSince; // 집계 시작 전 날이 섞이면 방문 분모가 모자란다
  const visitorDays = num(vis?.n);
  const signupViewers = num(vis?.s);
  const leads = [...inquiries, ...quotes];

  // 날짜별 — 빈 날도 0 으로
  const mv = new Map(dayViews.map((r) => [r.d, r]));
  const mu = new Map(dayVisitors.map((r) => [r.d, num(r.n)]));
  const ms = countBy(signups, (s) => siteDate(s.created_at, tz));
  const daily = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    daily.push({ date: d, views: num(mv.get(d)?.views), entries: num(mv.get(d)?.entries), visitors: mu.get(d) || 0, signups: ms.get(d) || 0 });
  }

  // 유입별
  const toMap = (rows) => new Map(rows.map((r) => [r.k, num(r.n)]));
  const eS = toMap(entriesBySource); const vS = toMap(visitorsBySource);
  const sS = countBy(signups, (s) => s.channel || 'unknown');
  const lS = countBy(leads, (l) => l.channel || 'before_tracking');
  const channels = [...new Set([...eS.keys(), ...vS.keys(), ...sS.keys(), ...lS.keys()])].map((c) => ({
    channel: c, group: c === 'before_tracking' ? c : groupOf(c),
    visitors: vS.get(c) || 0, entries: eS.get(c) || 0, signups: sS.get(c) || 0, leads: lS.get(c) || 0,
    signup_rate: visitRates && c !== 'unknown' ? rate(sS.get(c) || 0, vS.get(c) || 0) : null,
  })).sort((a, b) => b.visitors - a.visitors || b.signups - a.signups || b.leads - a.leads);

  // 언어별
  const vwL = toMap(viewsByLang); const vL = toMap(visitorsByLang); const sL = countBy(signups, (s) => s.lang || 'unknown');
  const languages = [...new Set([...vL.keys(), ...vwL.keys(), ...sL.keys()])].map((l) => ({
    lang: l, visitors: vL.get(l) || 0, views: vwL.get(l) || 0, signups: sL.get(l) || 0,
    signup_rate: visitRates && l !== 'unknown' ? rate(sL.get(l) || 0, vL.get(l) || 0) : null,
  })).sort((a, b) => b.visitors - a.visitors || b.signups - a.signups);

  // 나라별 — 상위 30 + 가입이 있는 나라, 나머지는 «그 밖», ZZ 는 «모름»
  const vC = toMap(visitorsByCountry); const sC = countBy(signups, (s) => s.country || 'ZZ');
  const all = [...new Set([...vC.keys(), ...sC.keys()])].filter((c) => c !== 'ZZ').map((c) => ({
    country: c, visitors: vC.get(c) || 0, signups: sC.get(c) || 0,
    signup_rate: visitRates ? rate(sC.get(c) || 0, vC.get(c) || 0) : null,
  })).sort((a, b) => b.visitors - a.visitors || b.signups - a.signups);
  const shown = all.filter((r, i) => i < 30 || r.signups > 0);
  const rest = all.filter((r, i) => i >= 30 && r.signups === 0);
  const countries = {
    rows: shown,
    other: { countries: rest.length, visitors: rest.reduce((n, r) => n + r.visitors, 0) },
    unknown: { visitors: vC.get('ZZ') || 0, signups: sC.get('ZZ') || 0 },
  };

  // 페이지별 — 블로그·뉴스 글은 글 언어를 붙인다(화면 언어와 다른 값)
  const slugs = pageRows.map((p) => (/^\/(?:blog|news)\/(.+)$/.exec(p.path) || [])[1]).filter(Boolean);
  const posts = slugs.length ? await q("SELECT LOWER(slug) slug, title, language FROM contents WHERE type = 'blog' AND slug IN (?)", [slugs]) : [];
  const postBySlug = new Map(posts.map((p) => [p.slug, p]));
  const pages = pageRows.map((p) => {
    const post = postBySlug.get((/^\/(?:blog|news)\/(.+)$/.exec(p.path) || [])[1]);
    return { path: p.path, views: num(p.n), title: post?.title || null, content_lang: post?.language || null };
  });

  const funnels = { all: funnelOf(signups, visitorDays, signupViewers, visitRates, false) };
  for (const r of SIGNUP_ROLES) funnels[r] = funnelOf(signups.filter((s) => s.role === r), visitorDays, signupViewers, visitRates, r === 'Restaurant Admin');

  return {
    from, to, timezone: tz, tracking_since: trackingSince, visit_rates: visitRates,
    totals: {
      views: num(tot?.views), entries: num(tot?.entries), visitor_days: visitorDays, signup_viewers: signupViewers,
      signups: signups.length, inquiries: inquiries.length, quotes: quotes.length,
      paid: signups.filter((s) => !s.deleted && s.paid).length,
      signup_rate: visitRates ? rate(signups.length, visitorDays) : null,
    },
    funnels, daily, channels, languages, countries, pages,
    devices: visitorsByDevice.map((r) => ({ device: r.k, visitors: num(r.n) })),
    inquiry_types: [...countBy(inquiries, (i) => i.type || 'other')].map(([type, count]) => ({ type, count })),
    recent_signups: signups.slice(0, 100),
    untracked_accounts: untracked.slice(0, 100),
    untracked_total: untracked.length,
  };
}

module.exports = { growthSummary, resolveRange, rate, isTestEmail, SIGNUP_ROLES, PAID_WHERE };
