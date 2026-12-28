#!/usr/bin/env node
/**
 * 방문·가입 통계 검사 (설계 .claude/fable-design-20261228-growth-analytics.md §6 검산 사례 · §10)
 *   node scripts/check-growth-stats.js [--host=http://localhost:3001]
 * 라우트를 이 프로세스에 직접 얹고 시계를 2019 년으로 돌려 부른다 → 실제 방문 숫자와 섞이지 않고,
 * 끝나면 2019 년 줄과 이 검사가 만든 계정만 지운다. 메일·알림은 보내지 않는다(빈 함수로 바꿈).
 * 개발 전용.
 */
require('dotenv').config({ quiet: true });
if (process.env.NODE_ENV === 'production') { console.error('개발 전용'); process.exit(1); }
const log = console.log; console.log = () => {};
const RealDate = Date;
const HOST = (process.argv.find((a) => a.startsWith('--host=')) || '--host=http://localhost:3001').slice(7);

// 라우트가 꺼내 쓰기 전에 바깥으로 나가는 길을 막는다
require('../utils/emailService').sendPlatformEmail = async () => {};
require('../utils/notificationService').sendNotificationBatch = async () => {};
const express = require('express');
const jwt = require('jsonwebtoken');
const { sequelize } = require('../config/database');
const authService = require('../services/authService');
const acquisition = require('../services/acquisition');
const { growthSummary } = require('../services/growthStats');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const TAG = `hcgrowth${RealDate.now()}`;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
const q = async (sql, replacements) => (await sequelize.query(sql, { replacements, logging: false }))[0];
const setClock = (iso) => {
  const now = RealDate.parse(iso);
  global.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  };
};
const userIds = []; const leadIds = { contact_inquiries: [], hardware_quotes: [] }; const invoiceIds = [];

async function makeUser(email, role, extra = {}) {
  const [id] = await sequelize.query(
    'INSERT INTO users (username, email, password, full_name, role, is_demo, is_test, email_verified, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)',
    { replacements: [`${TAG}${userIds.length}`, email, 'x', '[Check] growth', role, extra.is_demo || 0, extra.is_test || 0, extra.verified || 0, '2019-03-10 04:00:00', '2019-03-10 04:00:00'], logging: false });
  userIds.push(id);
  return id;
}

async function main() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/landing-visits', require('../routes/landing-visits'));
  app.use('/api/auth', require('../routes/auth'));
  app.use('/api/public', require('../routes/public'));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, { ip = '203.0.113.10', ua = UA } = {}) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ua, 'X-Real-IP': ip }, body: JSON.stringify(body) });
  const visit = async (body, opt) => (await post('/api/landing-visits', body, opt)).status;
  const day = (d, to = d) => growthSummary({ from: d, to });

  try {
    // C1 · 같은 사람 두 번
    setClock('2019-03-01T04:00:00Z');
    await visit({ p: '/', l: 'en' }); await visit({ p: '/?a=1#x', l: 'en' });
    let s = await day('2019-03-01');
    check('C1 같은 사람 두 번 = 조회 2 · 방문자 1', s.totals.views === 2 && s.totals.visitor_days === 1, JSON.stringify(s.totals));

    // C2 · 들어온 방문과 사이트 안 이동
    setClock('2019-03-02T04:00:00Z');
    await visit({ p: '/', r: 'https://www.google.com', l: 'en' });
    await visit({ p: '/pricing/', r: 'internal', l: 'en' }); await visit({ p: '/features', r: 'internal', l: 'en' });
    s = await day('2019-03-02');
    check('C2 조회 3 · 들어온 방문 1 · 유입 google', s.totals.views === 3 && s.totals.entries === 1 && s.channels.length === 1 && s.channels[0].channel === 'google', JSON.stringify(s.channels));

    // C3 · 갈래별 합 = 전체
    setClock('2019-03-03T04:00:00Z');
    await visit({ p: '/', l: 'ms' }, { ip: '8.8.8.8' });
    await visit({ p: '/', l: 'zh', u: { source: 'xhs' } }, { ip: '175.139.142.25', ua: PHONE });
    await visit({ p: '/faq', l: 'xx', r: 'https://chatgpt.com' }, { ip: '203.0.113.77' });
    s = await day('2019-03-03');
    const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
    const byCountry = sum(s.countries.rows, 'visitors') + s.countries.other.visitors + s.countries.unknown.visitors;
    check('C3 나라·언어·기기·유입 합 = 방문자 3', s.totals.visitor_days === 3 && byCountry === 3 && sum(s.languages, 'visitors') === 3 && sum(s.devices, 'visitors') === 3 && sum(s.channels, 'visitors') === 3);
    check('C3 유입별 들어온 방문 합 = 전체', sum(s.channels, 'entries') === s.totals.entries);
    check('나라 판정 MY·US·모름', s.countries.rows.map((r) => r.country).sort().join() === 'MY,US' && s.countries.unknown.visitors === 1, JSON.stringify(s.countries));
    const [raw] = await q("SELECT SUM(views) v, SUM(IF(source<>'internal',views,0)) e, (SELECT COUNT(*) FROM landing_visitors WHERE visit_date='2019-03-03') u FROM landing_visits WHERE visit_date='2019-03-03'");
    check('화면 숫자 = DB 직접 합계', Number(raw.v) === s.totals.views && Number(raw.e) === s.totals.entries && Number(raw.u) === s.totals.visitor_days);

    // C7 · 하루 경계는 사이트 시간대(말레이시아 자정 = 16:00Z)
    setClock('2019-03-04T15:59:00Z'); await visit({ p: '/', l: 'en' });
    setClock('2019-03-04T16:01:00Z'); await visit({ p: '/', l: 'en' });
    s = await day('2019-03-04', '2019-03-05');
    check('C7 23:59 와 00:01 은 다른 날', s.timezone !== 'Asia/Kuala_Lumpur' || s.daily.map((d) => d.visitors).join() === '1,1', JSON.stringify(s.daily));

    // C12 · 세지 않는 것
    setClock('2019-03-06T04:00:00Z');
    const codes = [await visit({ p: '/blog/zzz-not-published' }), await visit({ p: '/pos/terminal' }), await visit({ p: '/shop/abc' }), await visit({ p: 5 }), await visit({}),
      await visit({ p: '/' }, { ua: 'Googlebot/2.1' }), await visit({ p: '/' }, { ua: 'Mozilla/5.0 HeadlessChrome/143' })];
    s = await day('2019-03-06');
    check('C12 모르는 주소·봇 저장 0 · 전부 204', s.totals.views === 0 && s.totals.visitor_days === 0 && codes.every((c) => c === 204), codes.join());
    const [post1] = await q("SELECT slug FROM contents WHERE type='blog' AND status='published' AND slug IS NOT NULL LIMIT 1");
    if (post1) { await visit({ p: `/blog/${encodeURIComponent(post1.slug)}`, l: 'en' }); s = await day('2019-03-06'); check('발행된 글은 세고 글 언어를 붙임', s.totals.views === 1 && !!s.pages[0]?.content_lang, JSON.stringify(s.pages)); }

    // C10 · 출처가 망가져도 가입 성공 (가입 본체는 바꿔 끼움 — 메일·업체 생성 없이 라우트만 본다)
    setClock('2019-03-07T04:00:00Z');
    authService.signup = async (d) => { await makeUser(d.email, d.role); return { email_verification_required: true, email: d.email }; };
    const signup = (email, src, ip) => post('/api/auth/signup', { role: 'Brand General', full_name: 'x', email, username: `${TAG}x`.slice(-20), password: 'Abcdefg1', brand_name: 'x', plan_id: 1, src }, { ip });
    const bad = ['text', ['a'], { x: 'y'.repeat(10240) }, undefined, { first: { r: 5, u: 'x', at: 'z', p: {} }, l: 9 }];
    const status = [];
    for (let i = 0; i < bad.length; i++) status.push((await signup(`${TAG}.bad${i}@growth-check.invalid`, bad[i], `203.0.113.${100 + i}`)).status);
    const rows = await q("SELECT channel FROM acquisition_sources WHERE subject_type='user' AND subject_id IN (?) ORDER BY subject_id", [userIds]);
    check('C10 이상한 출처 5가지 — 가입 201 · 줄은 남음', status.every((c) => c === 201) && rows.map((r) => r.channel).join() === 'unknown,unknown,unknown,unknown,unknown', `${status} / ${rows.map((r) => r.channel)}`);
    const realRecord = acquisition.record;
    acquisition.record = async () => { throw new Error('injected'); };
    const thrown = (await signup(`${TAG}.throw@growth-check.invalid`, {}, '203.0.113.120')).status;
    acquisition.record = realRecord;
    check('출처 쓰기가 터져도 가입 201', thrown === 201, String(thrown));

    // C11 · 가입 화면을 보고 가입 + C5 · is_test=1 도 센다 + 시험 메일·데모는 뺌
    setClock('2019-03-08T04:00:00Z');
    await visit({ p: '/', u: { source: 'facebook' }, l: 'ms' }); await visit({ p: '/signup', r: 'internal', l: 'ms' });
    const first = { r: '', u: { source: 'facebook', medium: 'social' }, p: '/', at: Date.now() - 1000 };
    await signup(`${TAG}.ok@growth-check.invalid`, { first, l: 'ms' }, '203.0.113.121');
    const okId = userIds[userIds.length - 1];
    await q('UPDATE users SET is_test = 1 WHERE id = ?', [okId]);
    await signup(`${TAG}@example.com`, { first }, '203.0.113.122');
    await signup(`${TAG}.demo@growth-check.invalid`, { first }, '203.0.113.123');
    await q('UPDATE users SET is_demo = 1 WHERE id = ?', [userIds[userIds.length - 1]]);
    s = await day('2019-03-08');
    check('C11 가입 화면 본 사람 1 · 가입 1', s.totals.signup_viewers === 1 && s.totals.signups === 1, JSON.stringify(s.totals));
    check('C5 is_test=1 이어도 가입에 셈', s.totals.signups === 1);
    const r0 = s.recent_signups[0] || {};
    check('가입 줄에 유입·처음 연 페이지·언어', r0.channel === 'facebook' && r0.landing_path === '/' && r0.lang === 'ms', JSON.stringify(r0));
    check('응답에 이메일 없음', !JSON.stringify(s).includes('@growth-check'));
    check('C6 분모 10 미만이면 비율 없음', s.totals.signup_rate === null);

    // C4 · 0원 청구서는 유료가 아님
    const invoice = async (amount) => {
      const { Invoice } = require('../models');
      const inv = await Invoice.create({ invoice_number: `${TAG}-${invoiceIds.length}`, issuer_type: 'system_admin', payer_type: 'brand_manager', payer_id: okId, invoice_category: 'subscription', status: 'paid', total_amount: amount, subtotal: amount, currency: 'MYR', issued_by: okId, issue_date: '2019-03-08', due_date: '2019-03-08', items: [] });
      invoiceIds.push(inv.id);
    };
    await invoice(0);
    const free = (await day('2019-03-08')).totals.paid;
    await invoice(10);
    const paid = (await day('2019-03-08')).totals.paid;
    check('C4 0원 paid 청구서 = 유료 0 · 금액 있으면 1', free === 0 && paid === 1, `${free},${paid}`);

    // 지워진 계정은 가입에는 남고 뒤 단계에서 빠짐
    await q('DELETE FROM users WHERE id = ?', [okId]);
    s = await day('2019-03-08');
    check('지워진 계정 — 가입 1 · 유료 0', s.totals.signups === 1 && s.totals.paid === 0);

    // 경로 모름(S0)은 가입에 더하지 않음
    setClock('2019-03-10T05:00:00Z');
    const s0 = await day('2019-03-10');
    check('출처 줄 없는 계정은 «경로 모름» 으로만', s0.totals.signups === 0 && s0.untracked_total === 1, JSON.stringify(s0.totals));

    // 문의·견적 — 이상한 출처도 접수되고 출처가 남음
    setClock('2019-03-09T04:00:00Z');
    const c1 = await (await post('/api/public/contact', { name: '[Check]', email: `${TAG}@example.com`, message: 'x', inquiry_type: 'pricing', src: { first: { r: 'https://www.bing.com', u: {}, p: '/contact', at: Date.now() } } })).json();
    if (c1.inquiry_id) leadIds.contact_inquiries.push(c1.inquiry_id);
    const h1 = await (await post('/api/public/hardware-quotes', { contact_name: '[Check]', contact_email: `${TAG}@example.com`, package_product_id: null, package_snapshot: { name: 'x' }, total_amount: 1, currency: 'MYR', src: 'bad' })).json();
    if (h1.data?.id) leadIds.hardware_quotes.push(h1.data.id);
    s = await day('2019-03-09');
    const lead = Object.fromEntries(s.channels.map((c) => [c.channel, c.leads]));
    check('문의·견적 출처', s.totals.inquiries === 1 && s.totals.quotes === 1 && lead.bing === 1 && lead.unknown === 1, JSON.stringify([c1.message, h1.message, lead]));

    // 집계 시작 전 날이 섞인 기간은 방문 비율 없음
    s = await day('2019-02-20', '2019-03-08');
    check('집계 시작 전이 섞이면 방문 비율 없음', s.visit_rates === false && s.funnels.all.slice(1, 3).every((f) => f.rate === null));
  } finally {
    global.Date = RealDate;
    server.close();
    await q("DELETE FROM landing_visits WHERE visit_date < '2020-01-01'");
    await q("DELETE FROM landing_visitors WHERE visit_date < '2020-01-01'");
    await q("DELETE FROM acquisition_sources WHERE created_at < '2020-01-01'");
    if (invoiceIds.length) await q('DELETE FROM invoices WHERE id IN (?)', [invoiceIds]);
    for (const [t, ids] of Object.entries(leadIds)) if (ids.length) await q(`DELETE FROM ${t} WHERE id IN (?)`, [ids]);
    await q('DELETE FROM users WHERE username LIKE ?', [`${TAG}%`]);
  }

  // 살아 있는 서버 — 문 지키기(마운트 순서 포함)
  const token = async (role) => {
    const [u] = await q('SELECT id FROM users WHERE role = ? AND is_active = 1 ORDER BY id LIMIT 1', [role]);
    return { Authorization: `Bearer ${jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '5m' })}` };
  };
  const live = async (headers = {}) => (await fetch(`${HOST}/api/landing-visits/admin/summary`, { headers })).status;
  const gate = [await live(), await live(await token('Restaurant Admin')), await live(await token('Brand General')), await live(await token('System Admin'))];
  check('요약: 로그인 없음 401 · 매장·브랜드 403 · 시스템 관리자 200', gate.join() === '401,403,403,200', gate.join());
  const open = await fetch(`${HOST}/api/landing-visits`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: '{"p":"/pos"}' });
  check('방문 보내기는 로그인 없이 204', open.status === 204, String(open.status));
}

main().catch((e) => check('검사 실행', false, e.stack)).finally(() => {
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => log(`${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ` — ${r.detail}`}`));
  log(`방문·가입 통계 ${results.length - failed.length}/${results.length}`);
  process.exit(failed.length ? 1 : 0);
});
