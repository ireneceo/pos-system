/**
 * 문의 자동 처리 주소 — 전용 열쇠로만 열림 (2026-12-15 · Irene «문의가 들어오면 일단 고객에게 답변 … 완료하면 고객에게 답변. 완료처리»)
 * 설계: .claude/fable-design-20261215-inquiry-reply-path.md §3-3
 *
 *   GET  /api/inquiry-automation/ping   연결·열쇠·허용 주소 확인(쓰기 없음)
 *   POST /api/inquiry-automation/act    동작 하나(reply · status · note) — apply:false 면 시험 실행(저장·발송 없음)
 *
 * - server.js 는 INQUIRY_AUTOMATION_KEY 가 40자 이상일 때만 이 라우터를 붙인다(없으면 404).
 * - 로그인 토큰은 보지 않는다 — 머리글 X-Inquiry-Key 만. INQUIRY_AUTOMATION_ALLOW_IPS(쉼표)가 있으면 그 주소만.
 * - 받는 사람은 그 문의를 올린 고객뿐(요청이 정하지 못함). 응답에 고객 이름·메일·글을 싣지 않는다.
 * - 답글·상태는 관리자 화면과 같은 함수(services/inquiryReply.js).
 */
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const SupportTicket = require('../models/SupportTicket');
const ContactInquiry = require('../models/ContactInquiry');
const Comment = require('../models/Comment');
const InquiryAutomationAction = require('../models/InquiryAutomationAction');
const inquiryReply = require('../services/inquiryReply');
const { isAutoReport } = require('../utils/inquiryAck');
const { clientIp } = require('../utils/clientIp');

const router = express.Router();

const SUPPORT_ACTOR = { id: null, name: 'PurpleHere Support', role: 'System Admin' };
const MEMO_ACTOR = { id: null, name: 'PurpleHere Support — AI 판단', role: 'System Admin' };
const MONEY_RE = /(환불|refund|보상|배상|compensat|무상|free of charge|할인|discount|credit|RM\s?\d|\$\s?\d|₩|\d\s?원)/i;
const SALES_TYPES = ['pricing', 'demo', 'partnership', 'free_trial', 'card_terminal'];
const LIMIT_PER_REF = 3;
const LIMIT_PER_CUSTOMER = 5;
const LIMIT_TOTAL = 20;
const DAY_MS = 24 * 3600 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
const sha256hex = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
const isoSec = (d) => (d ? new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);

function fail(res, status, code, message) {
  return res.status(status).json({ success: false, code, message: message || code });
}

// ── 문지기 ───────────────────────────────────────────────

const ipKey = (req) => clientIp(req) || 'unknown';
// 열쇠가 틀린 요청만 센다 — 15분 10번에서 잠금.
// express-rate-limit 의 skipSuccessfulRequests 는 처리 중인 요청을 먼저 세어 두었다가 끝나면 빼서,
// 맞는 열쇠로 동시에 여러 번 보내면 잠깐 넘쳐 «locked» 가 났다 — 틀린 응답만 직접 센다.
const BAD_WINDOW_MS = 15 * 60 * 1000;
const BAD_MAX = 10;
const badKeyHits = new Map(); // ip → [시각…]
function badKeyCount(ip, now = Date.now()) {
  const arr = (badKeyHits.get(ip) || []).filter(t => now - t < BAD_WINDOW_MS);
  if (arr.length) badKeyHits.set(ip, arr); else badKeyHits.delete(ip);
  return arr.length;
}
function badKeyLimiter(req, res, next) {
  if (badKeyCount(ipKey(req)) >= BAD_MAX) return fail(res, 429, 'locked', 'Too many failed attempts');
  next();
}
function noteBadKey(req) {
  const ip = ipKey(req);
  const arr = badKeyHits.get(ip) || [];
  arr.push(Date.now());
  badKeyHits.set(ip, arr);
  if (badKeyHits.size > 5000) badKeyHits.delete(badKeyHits.keys().next().value); // 메모리 상한
}
const pathLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 60, keyGenerator: ipKey,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, code: 'rate_limited', message: 'Too many requests' },
});

function keyGate(req, res, next) {
  const want = process.env.INQUIRY_AUTOMATION_KEY || '';
  const got = req.get('X-Inquiry-Key') || '';
  if (want.length < 40 || !got || !crypto.timingSafeEqual(sha256(got), sha256(want))) {
    noteBadKey(req);
    return fail(res, 401, 'unauthorized', 'Unauthorized');
  }
  const allow = String(process.env.INQUIRY_AUTOMATION_ALLOW_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (allow.length && !allow.includes(clientIp(req))) {
    // 열쇠가 맞은 요청에만 — 허용 주소를 어떤 값으로 맞출지 알 수 있게 서버가 본 주소를 싣는다
    return res.status(403).json({ success: false, code: 'ip_not_allowed', message: 'Forbidden', data: { ip: clientIp(req) } });
  }
  next();
}

router.use(badKeyLimiter, keyGate, pathLimiter);

router.get('/ping', (req, res) => {
  res.json({ success: true, data: { ip: clientIp(req), time: new Date().toISOString() } });
});

// ── 문의 찾기·마지막 글 ──────────────────────────────────

async function loadTarget(ref, transaction) {
  const m = /^landing#(\d+)$/.exec(ref);
  if (m) {
    const inquiry = await ContactInquiry.findByPk(Number(m[1]), transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {});
    return inquiry ? { kind: 'landing', row: inquiry } : null;
  }
  const ticket = await SupportTicket.findOne({ where: { ticketNumber: ref }, ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}) });
  return ticket ? { kind: 'support', row: ticket } : null;
}

/** 마지막 글 시각 — 시스템 문의 = 내부 메모를 뺀 마지막 글(없으면 접수) · 랜딩 = 답한 시각(없으면 접수). probe 와 같은 기준. */
async function lastAt(target, transaction) {
  if (target.kind === 'landing') return isoSec(target.row.replied_at || target.row.createdAt);
  const c = await Comment.findOne({
    where: { entity_type: 'support_ticket', entity_id: target.row.id, [Op.or]: [{ is_internal: false }, { is_internal: null }] },
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    attributes: ['createdAt'],
    transaction,
  });
  return isoSec(c ? c.createdAt : target.row.createdAt);
}

function customerKeyOf(target) {
  return target.kind === 'landing'
    ? 'm:' + sha256hex(String(target.row.email || '').trim().toLowerCase()).slice(0, 32)
    : 'u:' + String(target.row.customerId);
}

// ── 검사(시험 실행·적용 같은 길) ─────────────────────────

async function validate(body) {
  const ref = String(body.ref || '').trim();
  const action = String(body.action || '');
  const text = typeof body.body === 'string' ? body.body : '';
  const statusTo = body.statusTo ? String(body.statusTo) : null;
  const memo = typeof body.memo === 'string' ? body.memo.trim() : '';
  const ownerAnswer = typeof body.ownerAnswer === 'string' && body.ownerAnswer.trim() ? body.ownerAnswer.trim().slice(0, 500) : null;
  const idemKey = typeof body.idemKey === 'string' ? body.idemKey.trim() : '';

  if (!ref) return { err: [400, 'bad_request', 'ref required'] };
  if (!['reply', 'status', 'note'].includes(action)) return { err: [400, 'bad_request', 'action must be reply|status|note'] };
  if (!idemKey || idemKey.length > 120) return { err: [400, 'bad_request', 'idemKey required (≤120)'] };
  if (!body.expectLast || isNaN(new Date(body.expectLast).getTime())) return { err: [400, 'bad_request', 'expectLast required (ISO date)'] };
  if (memo.length < 10) return { err: [400, 'bad_request', 'memo required (≥10 chars)'] };
  if (memo.length > 4000) return { err: [400, 'bad_request', 'memo too long'] };

  const target = await loadTarget(ref);
  if (!target) return { err: [404, 'not_found', 'Inquiry not found'] };
  const row = target.row;

  if (target.kind === 'support') {
    if (isAutoReport(row) || String(row.category || '') === 'diagnostic' || String(row.customerRole || '') === 'System Admin') {
      return { err: [422, 'not_human_inquiry', 'Auto report / diagnostic / staff-owned inquiry'] };
    }
  }

  const allowed = target.kind === 'landing' ? ['in_progress', 'resolved'] : ['in-progress', 'resolved'];
  if (statusTo && !allowed.includes(statusTo)) return { err: [400, 'bad_status', `statusTo must be ${allowed.join('|')}`] };
  if (action === 'status' && !statusTo) return { err: [400, 'bad_status', 'statusTo required for status'] };
  if (action === 'note' && statusTo) return { err: [400, 'bad_status', 'note does not change status'] };
  if (action === 'reply' && target.kind === 'landing' && !statusTo) return { err: [400, 'bad_status', 'statusTo required for landing reply'] };
  if (statusTo && row.status === 'closed') return { err: [409, 'closed', 'Inquiry is closed — reply only'] };

  if (action === 'reply') {
    if (!text.trim()) return { err: [400, 'bad_body', 'body required'] };
    if (text.length > 4000) return { err: [400, 'bad_body', 'body too long (≤4000)'] };
    if (/[<>]/.test(text)) return { err: [400, 'bad_body', 'body must not contain < or >'] };
    if (MONEY_RE.test(text) && !ownerAnswer) return { err: [422, 'needs_owner', 'Money/compensation wording needs ownerAnswer'] };
    if (target.kind === 'landing' && SALES_TYPES.includes(String(row.inquiry_type || '')) && !ownerAnswer) {
      return { err: [422, 'needs_owner', 'Sales inquiry needs ownerAnswer'] };
    }
  }

  const bodyHash = sha256hex(action === 'reply' ? text : `${action}|${statusTo || ''}|${memo}`);
  return { ok: { ref, action, text, statusTo, memo, ownerAnswer, idemKey, target, bodyHash, expectLast: isoSec(body.expectLast) } };
}

function resultOf(rec, extra = {}) {
  return {
    applied: true, replayed: false, ref: rec.ref, action: rec.action,
    statusFrom: rec.status_from, statusTo: rec.status_to, commentId: rec.comment_id,
    notify: rec.notify_result, ...extra,
  };
}

// ── 하루 상한·같은 본문 ───────────────────────────────────
// 고객 메일이 가는 동작 = 공개 답글(reply) + 시스템 문의 상태 변경(status·support) — 고객 5 · 전체 20 에 같이 센다.
// 한 문의 3번 · 같은 본문 24시간은 답글만. 적용 때는 거래 안(전체 잠금 아래)에서 한 번 더 센다(Fable gate 12-15 ②③).
const mailing = () => ({ [Op.or]: [{ action: 'reply' }, { action: 'status', kind: 'support' }] });
async function checkLimits({ ref, customerKey, action, kind, bodyHash }, transaction) {
  const mails = action === 'reply' || (action === 'status' && kind === 'support');
  if (!mails) return null;
  const since = new Date(Date.now() - DAY_MS);
  const at = { createdAt: { [Op.gt]: since } };
  if (action === 'reply') {
    const dup = await InquiryAutomationAction.count({ where: { ref, action: 'reply', body_hash: bodyHash, ...at }, transaction });
    if (dup) return [409, 'duplicate_content', 'Same reply already sent to this inquiry within 24h'];
  }
  const [perRef, perCustomer, total] = await Promise.all([
    action === 'reply' ? InquiryAutomationAction.count({ where: { ref, action: 'reply', ...at }, transaction }) : 0,
    InquiryAutomationAction.count({ where: { customer_key: customerKey, ...mailing(), ...at }, transaction }),
    InquiryAutomationAction.count({ where: { ...mailing(), ...at }, transaction }),
  ]);
  if (perRef >= LIMIT_PER_REF || perCustomer >= LIMIT_PER_CUSTOMER || total >= LIMIT_TOTAL) {
    return [429, 'daily_limit', `Daily limit (ref ${perRef}/${LIMIT_PER_REF} · customer ${perCustomer}/${LIMIT_PER_CUSTOMER} · total ${total}/${LIMIT_TOTAL})`];
  }
  return null;
}

let lockRowReady = false;
async function ensureLockRow() {
  if (lockRowReady) return;
  await sequelize.query(
    "INSERT IGNORE INTO inquiry_automation_actions (idem_key, ref, kind, action, body_hash, memo, notify_result, createdAt, updatedAt) VALUES ('__apply_lock__', '__lock__', 'lock', 'lock', 'lock', '적용 구간 잠금용 자리 줄 — 지우지 말 것', 'none', NOW(), NOW())");
  lockRowReady = true;
}

// ── 동작 ─────────────────────────────────────────────────

router.post('/act', async (req, res) => {
  try {
    const v = await validate(req.body || {});
    if (v.err) return fail(res, ...v.err);
    const { ref, action, text, statusTo, memo, ownerAnswer, idemKey, target, bodyHash, expectLast } = v.ok;
    const apply = req.body.apply === true;
    const memoText = memo.replace(/^AI 판단\s*[—-]\s*/, '');

    // 멱등 — 같은 열쇠
    const prev = await InquiryAutomationAction.findOne({ where: { idem_key: idemKey } });
    if (prev) {
      if (prev.body_hash !== bodyHash || prev.ref !== ref) return fail(res, 409, 'idem_conflict', 'Same idemKey with different content');
      return res.json({ success: true, data: resultOf(prev, { replayed: true }) });
    }

    // 고객이 그 사이 글을 썼거나 누가 먼저 답함
    const nowLast = await lastAt(target);
    if (nowLast !== expectLast) return fail(res, 409, 'stale', `Last activity is ${nowLast}`);

    const customerKey = customerKeyOf(target);
    const limitErr = await checkLimits({ ref, customerKey, action, kind: target.kind, bodyHash });
    if (limitErr) return fail(res, ...limitErr);

    const statusFrom = target.row.status;
    const plan = {
      kind: target.kind, action, statusFrom, statusTo: statusTo || statusFrom,
      publicReply: action === 'reply', internalMemo: target.kind === 'support',
      notify: action === 'reply' ? (target.kind === 'support' ? 'reply_mail' : 'landing_reply_mail')
        : (action === 'status' && target.kind === 'support' && statusTo !== statusFrom ? 'status_mail' : 'none'),
    };
    if (!apply) return res.json({ success: true, data: { applied: false, dryRun: true, ref, ...plan } });

    // 적용 — 한 거래 안에서 기록 → 답글 → 상태 → 내부 메모
    let rec, comment = null, landingRow = null, ticketRow = null;
    try {
      await sequelize.transaction(async (t) => {
        // 적용 구간 전체를 한 줄로 — 문의 줄 잠금은 문의마다 달라 고객·전체 상한을 못 지킨다.
        // 자리 줄 1개를 FOR UPDATE 로 잡아 거래가 끝날(commit) 때까지 쥔다(GET_LOCK 은 commit 전에 풀려 다음 요청이 새 줄을 못 봄).
        // 거래 첫 문장이라 이후 읽기의 스냅숏은 앞 요청 commit 뒤에 잡힌다. 자리 줄은 action='lock' 이라 상한에 안 센다.
        await ensureLockRow();
        await sequelize.query("SELECT id FROM inquiry_automation_actions WHERE idem_key = '__apply_lock__' FOR UPDATE", { transaction: t });
        {
        const fresh = await loadTarget(ref, t);
        if (!fresh) throw Object.assign(new Error('gone'), { http: [404, 'not_found'] });
        const again = await InquiryAutomationAction.findOne({ where: { idem_key: idemKey }, transaction: t });
        if (again) throw Object.assign(new Error('replay'), { replay: again });
        if ((await lastAt(fresh, t)) !== expectLast) throw Object.assign(new Error('stale'), { http: [409, 'stale'] });
        const le = await checkLimits({ ref, customerKey, action, kind: fresh.kind, bodyHash }, t);
        if (le) throw Object.assign(new Error(le[2]), { http: le });
        rec = await InquiryAutomationAction.create({
          idem_key: idemKey, ref, kind: fresh.kind, action,
          status_from: fresh.row.status, status_to: statusTo || null,
          body_hash: bodyHash, body: action === 'reply' ? text : null, memo, owner_answer: ownerAnswer,
          customer_key: customerKey, notify_result: 'none',
          room: req.body.room ? String(req.body.room).slice(0, 60) : null, client_ip: String(clientIp(req) || '').slice(0, 64),
        }, { transaction: t });

        if (fresh.kind === 'support') {
          ticketRow = fresh.row;
          if (action === 'reply') {
            comment = await inquiryReply.replyToSupportTicket(ticketRow, SUPPORT_ACTOR, { content: text, transaction: t });
          }
          if (statusTo && statusTo !== ticketRow.status) await inquiryReply.setSupportTicketStatus(ticketRow, statusTo, { transaction: t });
          // 머리말은 서버만 붙인다(방이 «AI 판단 —» 로 시작해 보내도 한 번만 · Fable gate 12-15 ⑥)
          await inquiryReply.replyToSupportTicket(ticketRow, MEMO_ACTOR, { content: `AI 판단 — ${memoText}`, isInternal: true, transaction: t });
        } else {
          landingRow = fresh.row;
          const line = `[${new Date().toISOString().slice(0, 10)} AI 판단] ${memoText}`;
          const notes = landingRow.notes ? `${landingRow.notes}\n${line}` : line;
          if (action === 'reply') {
            await inquiryReply.replyToLandingInquiry(landingRow, SUPPORT_ACTOR, { message: text, statusTo, transaction: t });
            await inquiryReply.setLandingInquiryStatus(landingRow, { notes }, { transaction: t });
          } else {
            await inquiryReply.setLandingInquiryStatus(landingRow, { status: statusTo || undefined, notes }, { transaction: t });
          }
        }
        if (comment) await rec.update({ comment_id: comment.id }, { transaction: t });
        }
      });
    } catch (e) {
      if (e.replay) {
        if (e.replay.body_hash === bodyHash && e.replay.ref === ref) return res.json({ success: true, data: resultOf(e.replay, { replayed: true }) });
        return fail(res, 409, 'idem_conflict', 'Same idemKey with different content');
      }
      if (e.http) return fail(res, e.http[0], e.http[1], e.message);
      if (e.name === 'SequelizeUniqueConstraintError') {
        const again = await InquiryAutomationAction.findOne({ where: { idem_key: idemKey } });
        if (again && again.body_hash === bodyHash) return res.json({ success: true, data: resultOf(again, { replayed: true }) });
        return fail(res, 409, 'idem_conflict', 'Same idemKey with different content');
      }
      throw e;
    }

    // 거래가 끝난 뒤 메일 — 결과를 기다려 기록
    let n = { sent: false, reason: 'none' };
    try {
      if (plan.notify === 'reply_mail') n = await inquiryReply.notifySupportTicketReply(ticketRow, comment, SUPPORT_ACTOR);
      else if (plan.notify === 'status_mail') n = await inquiryReply.notifySupportTicketStatus(ticketRow, statusTo);
      else if (plan.notify === 'landing_reply_mail') n = await inquiryReply.sendLandingReplyEmail(landingRow, text);
    } catch (e) {
      n = { sent: false, reason: 'error' };
    }
    const notifyResult = plan.notify === 'none' ? 'none'
      : (n && n.sent ? 'sent' : (n && n.reason === 'error' ? 'failed' : `skipped:${(n && n.reason) || 'unknown'}`)).slice(0, 60);
    await rec.update({ notify_result: notifyResult });
    return res.json({ success: true, data: resultOf(rec) });
  } catch (error) {
    console.error('[inquiry-automation] act error:', error.message);
    return fail(res, 500, 'internal', 'Internal server error');
  }
});

module.exports = router;
module.exports._test = { MONEY_RE, validate, lastAt };
