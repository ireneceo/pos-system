#!/usr/bin/env node
/**
 * 문의 답글 길 — 개발서버 실호출 검사 (2026-12-15 · 설계 .claude/fable-design-20261215-inquiry-reply-path.md §9)
 *
 *   node scripts/test-inquiry-automation.js
 *
 * - 개발 백엔드(127.0.0.1:3001)만. 운영 접속 없음. 메일은 개발서버에서 안 나감([dev-email-blocked]) + 시험 계정이라 건너뜀.
 * - 시험 고객 = 데모 매장 38 의 시험 계정(chk-att-manager@example.com · is_test). 만든 문의·글·기록은 끝나면 지운다.
 * - «알림 시도» 는 dev-backend 로그의 «[Notification] Skip: user <id> …» 줄 수로 센다(관리자 라우트는 응답에 결과가 없어서).
 * 끝 코드: 0 전부 통과 · 1 하나라도 실패.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const jwt = require('jsonwebtoken');
const { sequelize } = require('../config/database');
const { SupportTicket, Comment, InquiryAutomationAction, User } = require('../models');
const ContactInquiry = require('../models/ContactInquiry');

const PORT = process.env.PORT || 3001;
const KEY = process.env.INQUIRY_AUTOMATION_KEY;
const LOG = path.join(os.homedir(), '.pm2/logs/dev-backend-out.log');
const TAG = `IAT${Date.now().toString(36)}`;
// 실행마다 다른 시험 주소 — 틀린 열쇠 잠금(주소당 15분 10번)·주소 제한을 127.0.0.1 하나로 쌓지 않게(Fable gate 12-15 ①)
const r8 = () => 1 + Math.floor(Math.random() * 250);
const FAKE_IP = `10.${r8()}.${r8()}.${r8()}`;
const results = [];
const ok =(name, cond, extra = '') => { results.push({ name, pass: !!cond }); console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); };

function req(method, p, body, headers = {}) {
  return new Promise((resolve) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api' + p, method,
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': FAKE_IP, ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}), ...headers } }, (res) => {
      let d = ''; res.on('data', c => (d += c)); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (_) {} resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', e => resolve({ status: 0, body: { error: e.message } }));
    if (payload) r.write(payload); r.end();
  });
}
const act = (body, key = KEY) => req('POST', '/inquiry-automation/act', body, key ? { 'X-Inquiry-Key': key } : {});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const logSize = () => { try { return fs.statSync(LOG).size; } catch (_) { return 0; } };
function attemptsSince(pos, userId) {
  try {
    const fd = fs.openSync(LOG, 'r'); const size = fs.statSync(LOG).size; const buf = Buffer.alloc(Math.max(0, size - pos));
    fs.readSync(fd, buf, 0, buf.length, pos); fs.closeSync(fd);
    return buf.toString('utf8').split('\n').filter(l => l.includes(`[Notification] Skip: user ${userId} `)).length;
  } catch (_) { return -1; }
}
const isoSec = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');
const counts = async (t) => ({
  pub: await Comment.count({ where: { entity_type: 'support_ticket', entity_id: t.id, is_internal: false } }),
  internal: await Comment.count({ where: { entity_type: 'support_ticket', entity_id: t.id, is_internal: true } }),
  rec: await InquiryAutomationAction.count({ where: { ref: t.ticketNumber } }),
  status: (await SupportTicket.findByPk(t.id)).status,
});
async function lastOf(t) {
  const c = await Comment.findOne({ where: { entity_type: 'support_ticket', entity_id: t.id, is_internal: false }, order: [['createdAt', 'DESC'], ['id', 'DESC']] });
  return isoSec(c ? c.createdAt : t.createdAt);
}

(async () => {
  const made = { tickets: [], landings: [] };
  try {
    if (!KEY) { console.log('✗ 개발 .env 에 INQUIRY_AUTOMATION_KEY 없음'); process.exit(1); }
    const cust = await User.findOne({ where: { email: 'chk-att-manager@example.com' } });
    const admin = await User.findOne({ where: { role: 'System Admin', is_active: true } });
    if (!cust || !cust.is_test) throw new Error('시험 고객 계정 없음');
    const adminTok = jwt.sign({ userId: admin.id }, process.env.JWT_SECRET, { expiresIn: '10m' });
    const custTok = jwt.sign({ userId: cust.id }, process.env.JWT_SECRET, { expiresIn: '10m' });
    const mk = async (suffix, extra = {}, who = cust) => {
      const t = await SupportTicket.create({ id: `ticket-${TAG}-${suffix}`, ticketNumber: `${TAG}-${suffix}`, customerId: String(who.id), customerName: '[확인용] test',
        customerEmail: who.email, customerRole: who.role, restaurantId: 38, subject: `[확인용] inquiry test ${suffix}`, description: 'test', status: 'open', ...extra });
      made.tickets.push(t.id); return t;
    };

    // ── 3. 문지기 ──
    const T = await mk('A');
    const base = { ref: T.ticketNumber, action: 'reply', body: 'We are looking into this and will fix it.', statusTo: 'in-progress', memo: 'AI 판단 — 시험: 고칠 것 있음', expectLast: isoSec(T.createdAt), idemKey: `${TAG}-k1` };
    ok('열쇠 없음 → 401', (await act(base, null)).status === 401);
    ok('틀린 열쇠 → 401', (await act(base, 'x'.repeat(64))).status === 401);
    const lockIp = { 'X-Real-IP': `10.${r8()}.${r8()}.${r8()}` };
    for (let i = 0; i < 10; i++) await req('GET', '/inquiry-automation/ping', null, { ...lockIp, 'X-Inquiry-Key': 'z'.repeat(64) });
    const lk = await req('GET', '/inquiry-automation/ping', null, { ...lockIp, 'X-Inquiry-Key': KEY });
    const other = await req('GET', '/inquiry-automation/ping', null, { 'X-Inquiry-Key': KEY });
    ok('틀린 열쇠 10번 → 그 주소는 맞는 열쇠도 429 locked · 다른 주소는 200', lk.status === 429 && lk.body?.code === 'locked' && other.status === 200, `${lk.status} ${other.status}`);
    ok('관리자 토큰만 → 401',(await req('POST', '/inquiry-automation/act', base, { Authorization: `Bearer ${adminTok}` })).status === 401);

    // ── 4. 시험 실행은 아무것도 안 씀 ──
    const c0 = await counts(T);
    const dry = await act({ ...base, apply: false });
    const c1 = await counts(T);
    ok('시험 실행 200 · applied:false', dry.status === 200 && dry.body?.data?.applied === false, JSON.stringify(dry.body?.data || dry.body));
    ok('시험 실행 전후 글·기록·상태 같음', JSON.stringify(c0) === JSON.stringify(c1), `${JSON.stringify(c0)} → ${JSON.stringify(c1)}`);

    // ── 5. 적용 ──
    let pos = logSize();
    const ap = await act({ ...base, apply: true });
    await sleep(800);
    const c2 = await counts(T);
    ok('적용 200 · applied', ap.status === 200 && ap.body?.data?.applied === true, JSON.stringify(ap.body?.data || ap.body));
    ok('공개 글 +1 · 내부 메모 +1 · 기록 +1 · 상태 in-progress', c2.pub === c1.pub + 1 && c2.internal === c1.internal + 1 && c2.rec === c1.rec + 1 && c2.status === 'in-progress', JSON.stringify(c2));
    ok('답글 알림 시도 1번(상태 메일 없음)', attemptsSince(pos, cust.id) === 1, `log=${attemptsSince(pos, cust.id)} notify=${ap.body?.data?.notify}`);
    const custView = await req('GET', `/comments/support_ticket/${T.id}`, null, { Authorization: `Bearer ${custTok}` });
    const cv = custView.body?.data || [];
    ok('고객이 읽으면 공개 글만(내부 메모 안 보임)', custView.status === 200 && cv.length === c2.pub && cv.every(c => !c.is_internal), `status=${custView.status} n=${cv.length}`);
    ok('응답에 고객 메일·이름 없음', !JSON.stringify(ap.body).includes(cust.email) && !JSON.stringify(ap.body).includes('[확인용] test'));

    // ── 6. 멱등 ──
    pos = logSize();
    const again = await act({ ...base, apply: true });
    await sleep(500);
    const c3 = await counts(T);
    ok('같은 열쇠 두 번째 → replayed · 줄 변화 0 · 알림 0', again.body?.data?.replayed === true && JSON.stringify(c3) === JSON.stringify(c2) && attemptsSince(pos, cust.id) === 0);
    const last2 = await lastOf(T);
    const par = { ...base, body: 'Parallel test reply.', idemKey: `${TAG}-par`, expectLast: last2, apply: true };
    const ps = await Promise.all([1, 2, 3, 4, 5].map(() => act(par)));
    const c4 = await counts(T);
    const kinds = ps.map(p => (p.status === 200 && p.body?.data?.applied && !p.body?.data?.replayed) ? 'applied'
      : (p.status === 200 && p.body?.data?.replayed) ? 'replayed' : (p.body?.code === 'stale' ? 'stale' : `${p.status}:${p.body?.code}`));
    ok('동시에 5번 → 공개 글 1개 · 응답 = 적용 1 + replayed/stale 4', c4.pub === c3.pub + 1 && kinds.filter(k => k === 'applied').length === 1
      && kinds.every(k => ['applied', 'replayed', 'stale'].includes(k)), `${kinds.join(',')} pub ${c3.pub}→${c4.pub}`);
    const memoRow = await Comment.findOne({ where: { entity_type: 'support_ticket', entity_id: T.id, is_internal: true }, order: [['id', 'ASC']] });
    ok('내부 메모 머리말 한 번만', memoRow && memoRow.content === 'AI 판단 — 시험: 고칠 것 있음', memoRow && memoRow.content);
    // 고객 «안 읽은 글» — 자동 답글(작성자 번호 없음)도 센다
    const uc = await req('GET', `/comments/unread-counts?entity_type=support_ticket&entity_ids=${encodeURIComponent(T.id)}`, null, { Authorization: `Bearer ${custTok}` });
    const ucT = (uc.body?.data || []).find(x => String(x.entity_id) === String(T.id));
    ok('자동 답글 뒤 고객 unread_count = 공개 글 수', ucT && Number(ucT.unread_count) === c4.pub, JSON.stringify(ucT));

    // ── 7. 거절 ──
    const last3 = await lastOf(T);
    const r = async (b) => (await act({ ...base, idemKey: `${TAG}-${Math.random()}`, expectLast: last3, ...b }));
    ok('stale → 409', (await r({ expectLast: '2020-01-01T00:00:00Z' })).body?.code === 'stale');
    const A = await mk('auto', { subject: '[auto] /pos/x — TypeError' });
    ok('[auto] 신고 → 422', (await r({ ref: A.ticketNumber, expectLast: isoSec(A.createdAt) })).body?.code === 'not_human_inquiry');
    ok('statusTo closed → 400', (await r({ statusTo: 'closed' })).status === 400);
    ok('본문 < → 400', (await r({ body: 'hi <b>x</b>' })).status === 400);
    ok('환불 낱말·ownerAnswer 없음 → 422', (await r({ body: 'We will refund you.' })).body?.code === 'needs_owner');
    ok('환불 낱말 + ownerAnswer → 통과(시험 실행)', (await r({ body: 'We will refund you.', ownerAnswer: 'Irene 12-15 환불 승인' })).status === 200);
    ok('같은 열쇠·다른 본문 → 409 idem_conflict', (await r({ idemKey: `${TAG}-k1`, body: 'different' })).body?.code === 'idem_conflict');
    ok('다른 열쇠·같은 본문(24시간) → 409 duplicate_content', (await r({ body: base.body })).body?.code === 'duplicate_content');
    ok('memo 없음 → 400', (await r({ memo: '' })).status === 400);
    // 상한: 이 문의 답글 기록을 3개로 채움
    const have = await InquiryAutomationAction.count({ where: { ref: T.ticketNumber, action: 'reply' } });
    for (let i = have; i < 3; i++) await InquiryAutomationAction.create({ idem_key: `${TAG}-fill-${i}`, ref: T.ticketNumber, kind: 'support', action: 'reply', body_hash: `fill${i}`, customer_key: `u:${cust.id}` });
    const cap = await r({ body: 'Fourth reply today.' });
    ok('한 문의 하루 3번 넘김 → 429 daily_limit', cap.status === 429 && cap.body?.code === 'daily_limit', `${cap.status} ${cap.body?.code}`);
    const closedT = await mk('closed', { status: 'closed' });
    ok('closed 문의 상태 바꾸기 → 409', (await r({ ref: closedT.ticketNumber, expectLast: isoSec(closedT.createdAt) })).body?.code === 'closed');
    ok('expectLast 날짜 아님 → 400', (await r({ expectLast: 'not-a-date' })).status === 400);

    // 내부 메모만 남긴 문의 → 고객 안 읽은 글 0
    const N = await mk('note');
    const nn = await act({ ref: N.ticketNumber, action: 'note', memo: '시험 — 내부 메모만 남김', expectLast: isoSec(N.createdAt), idemKey: `${TAG}-note`, apply: true });
    const ucN = (await req('GET', `/comments/unread-counts?entity_type=support_ticket&entity_ids=${encodeURIComponent(N.id)}`, null, { Authorization: `Bearer ${custTok}` })).body?.data || [];
    ok('내부 메모만 → 고객 unread 0', nn.status === 200 && ucN.every(x => Number(x.unread_count) === 0), JSON.stringify(ucN));

    // 상태 뒤집기도 고객 상한(5)에 센다 — 다른 시험 고객으로
    const cust2 = await User.findOne({ where: { email: 'test-supplier-staff@example.com' } });
    const S = await mk('flip', {}, cust2);
    const flips = [];
    for (let i = 0; i < 7; i++) {
      const to = i % 2 === 0 ? 'in-progress' : 'resolved';
      const f = await act({ ref: S.ticketNumber, action: 'status', statusTo: to, memo: `시험 — 상태 뒤집기 ${i}`, expectLast: isoSec(S.createdAt), idemKey: `${TAG}-flip-${i}`, apply: true });
      flips.push(f.status === 200 ? 'ok' : f.body?.code);
    }
    ok('상태 뒤집기 7번 → 5번 적용 후 daily_limit', flips.filter(x => x === 'ok').length === 5 && flips.slice(5).every(x => x === 'daily_limit'), flips.join(','));

    // 같은 고객 문의 8개에 동시 답글 → 5개만(거래 안 상한 + 전체 잠금)
    const cust3 = await User.findOne({ where: { email: 'test-foodcourt-manager@example.com' } });
    const many = [];
    for (let i = 0; i < 8; i++) many.push(await mk(`m${i}`, {}, cust3));
    const mr = await Promise.all(many.map((m, i) => act({ ref: m.ticketNumber, action: 'reply', body: `Concurrent reply ${i}.`, statusTo: 'in-progress', memo: `시험 — 동시 답글 ${i}`, expectLast: isoSec(m.createdAt), idemKey: `${TAG}-m${i}`, apply: true })));
    const applied = mr.filter(x => x.status === 200 && x.body?.data?.applied).length;
    ok('같은 고객 8개 동시 답글 → 5개 적용 · 나머지 daily_limit', applied === 5 && mr.filter(x => x.body?.code === 'daily_limit').length === 3, mr.map(x => x.status === 200 ? 'ok' : x.body?.code).join(','));

    // ── 8. 랜딩 ──
    const L = await ContactInquiry.create({ name: '[확인용] tester', email: `iat-${TAG}@example.com`, inquiry_type: 'support', message: 'test message', status: 'new' });
    made.landings.push(L.id);
    const lref = `landing#${L.id}`;
    const l1 = await act({ ref: lref, action: 'reply', body: 'Thanks — we are checking this.', statusTo: 'in_progress', memo: 'AI 판단 — 시험 랜딩 첫 답', expectLast: isoSec(L.createdAt), idemKey: `${TAG}-l1`, apply: true });
    await L.reload();
    ok('랜딩 첫 답 → in_progress (resolved 로 안 감)', l1.status === 200 && L.status === 'in_progress', `${l1.status} ${L.status} notify=${l1.body?.data?.notify}`);
    const l2 = await act({ ref: lref, action: 'reply', body: 'Done — it is fixed now.', statusTo: 'resolved', memo: 'AI 판단 — 시험 랜딩 완료', expectLast: isoSec(L.replied_at), idemKey: `${TAG}-l2`, apply: true });
    await L.reload();
    const lrecs = await InquiryAutomationAction.findAll({ where: { ref: lref }, order: [['id', 'ASC']] });
    ok('랜딩 완료 답 → resolved · 기록에 두 답 모두', l2.status === 200 && L.status === 'resolved' && lrecs.length === 2 && lrecs.every(x => x.body), `${l2.status} ${L.status} recs=${lrecs.length}`);
    ok('랜딩 메모가 notes 에 날짜 줄로(머리말 한 번)', /AI 판단\] 시험 랜딩 완료/.test(L.notes || ''));
    const L2 = await ContactInquiry.create({ name: '[확인용] tester', email: `iat2-${TAG}@example.com`, inquiry_type: 'pricing', message: 'price?', status: 'new' });
    made.landings.push(L2.id);
    ok('랜딩 영업 종류·ownerAnswer 없음 → 422', (await act({ ref: `landing#${L2.id}`, action: 'reply', body: 'Hello', statusTo: 'in_progress', memo: 'AI 판단 — 영업 문의', expectLast: isoSec(L2.createdAt), idemKey: `${TAG}-l3` })).body?.code === 'needs_owner');

    // ── 2. 관리자 라우트 그대로 ──
    const B = await mk('B');
    pos = logSize();
    const p1 = await req('POST', '/comments', { entity_type: 'support_ticket', entity_id: B.id, content: 'admin public reply' }, { Authorization: `Bearer ${adminTok}` });
    await sleep(800);
    ok('관리자 공개 답글 → 201 · 알림 시도 1', p1.status === 201 && p1.body?.data?.author_role === 'System Admin' && attemptsSince(pos, cust.id) === 1, `${p1.status} log=${attemptsSince(pos, cust.id)}`);
    pos = logSize();
    const p2 = await req('POST', '/comments', { entity_type: 'support_ticket', entity_id: B.id, content: 'admin internal memo', is_internal: true }, { Authorization: `Bearer ${adminTok}` });
    await sleep(800);
    ok('관리자 내부 메모 → 201 · 알림 0 (예전엔 메일 나감)', p2.status === 201 && p2.body?.data?.is_internal === true && attemptsSince(pos, cust.id) === 0, `${p2.status} log=${attemptsSince(pos, cust.id)}`);
    pos = logSize();
    const p3 = await req('PUT', `/support-tickets/${B.id}`, { status: 'in-progress' }, { Authorization: `Bearer ${adminTok}` });
    await sleep(800);
    ok('관리자 상태 변경 → 200 · 상태 메일 시도 1', p3.status === 200 && p3.body?.data?.status === 'in-progress' && attemptsSince(pos, cust.id) === 1, `${p3.status} log=${attemptsSince(pos, cust.id)}`);
    const L3 = await ContactInquiry.create({ name: '[확인용] tester', email: `iat3-${TAG}@example.com`, inquiry_type: 'support', message: 'admin reply test', status: 'new' });
    made.landings.push(L3.id);
    const p4 = await req('POST', `/public/admin/inquiries/${L3.id}/reply`, { reply_message: 'admin landing reply', send_email: true }, { Authorization: `Bearer ${adminTok}` });
    await L3.reload();
    ok('관리자 랜딩 답변 → resolved · 답변 칸 저장 · 응답 모양 그대로', p4.status === 200 && p4.body?.success === true && p4.body?.inquiry && L3.status === 'resolved' && L3.reply_message === 'admin landing reply', `${p4.status} ${L3.status}`);
    const p5 = await req('PATCH', `/public/admin/inquiries/${L3.id}`, { status: 'closed', notes: 'n' }, { Authorization: `Bearer ${adminTok}` });
    await L3.reload();
    ok('관리자 랜딩 PATCH → closed · resolved_at', p5.status === 200 && L3.status === 'closed' && !!L3.resolved_at);
  } catch (e) {
    ok('검사 실행', false, e.stack);
  } finally {
    const tn = made.tickets.map(id => id.replace(/^ticket-/, ''));
    await Comment.destroy({ where: { entity_type: 'support_ticket', entity_id: made.tickets } });
    await InquiryAutomationAction.destroy({ where: { ref: [...tn, ...made.landings.map(id => `landing#${id}`)] } });
    await SupportTicket.destroy({ where: { id: made.tickets } });
    await ContactInquiry.destroy({ where: { id: made.landings } });
    const fail = results.filter(r => !r.pass).length;
    console.log(`\n${results.length - fail}/${results.length} 통과`);
    await sequelize.close().catch(() => {});
    process.exit(fail ? 1 : 0);
  }
})();
