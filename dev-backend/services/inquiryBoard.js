// 상황판 «들어온 문의» 칸 줄 만들기 — PurpleHere 판정 한 곳 (순수 함수 · DB·네트워크 없음)
//
// 부르는 곳 scripts/inquiry-board.js (--build / --post). 계약 ~/dev-server/public/docs/SERVER-GUIDE.ko.md 3절 · 3-3절.
// 판단 낱말 5종은 개발시작 0-B 와 같다. 기계가 정하는 것은 «누가 기다리나» 뿐 — 이미 해결/개발 필요 같은 내용 판단은
// 0-B·문의 처리 방이 title·verdict 를 채울 때 한다(상황판은 기계 값이 그대로면 방이 쓴 판단을 그대로 둔다).
//
// needsIrene = «주인이 지금 손대야 하는가» (SERVER-GUIDE 3절):
//   예 = 영업·랜딩 문의가 회신 없이 남음(영업 답변은 자동 아님 · 0-B) · 사람 문의에 고객이 24시간 넘게 답을 기다림(끝까지 자동이 못 답한 것)
//   아니오 = 24시간 안(끝까지 자동 처리 방 몫) · 우리가 마지막으로 답함 · 화면 자동 오류 신고(방이 판단·닫음)

const VERDICTS = ['이미 해결', '개발 필요', '결정 필요', '답장만 필요', '확인 중'];
const MAX_ITEMS = 100;
const APP = 'https://purplehere.com';
const DAY = 24 * 3600 * 1000;

const STATUS_KO = { open: '열림', 'in-progress': '처리 중', in_progress: '처리 중', resolved: '해결됨', closed: '닫힘', new: '새 문의' };
const LANDING_KO = { free_trial: '무료 체험', pricing: '요금', demo: '데모', support: '지원', partnership: '제휴', other: '기타', card_terminal: '카드 단말기' };
const ROLE_OK = /^[A-Za-z ]{1,40}$/;

const ts = (v) => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : null; };
const mmdd = (v) => { const n = ts(v); if (n == null) return ''; const d = new Date(n); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; };
const day = (v) => { const n = ts(v); return n == null ? '' : new Date(n).toISOString().slice(0, 10); };
const hoursSince = (v, now) => { const n = ts(v); return n == null ? null : Math.floor((now - n) / 3600e3); };
const ago = (h) => (h == null ? '' : h < 24 ? `${h}시간째` : `${Math.floor(h / 24)}일째`);

/** 시스템 문의(support_tickets) 한 줄 */
function supportRow(r, now) {
  const auto = Number(r.auto) === 1 || r.auto === true;
  const st = String(r.status || '');
  const customerLast = r.lastRole !== 'System Admin';
  const staffAt = r.staffAt || null;
  const closed = st === 'resolved' || st === 'closed';
  const waitH = customerLast ? hoursSince(r.last || r.at, now) : null;
  let verdict; let needsIrene = false; let next; let tier;
  const why = [];
  if (auto) {
    verdict = '확인 중'; tier = 2;
    next = '화면 자동 오류 신고 — 개발시작 0-B 에서 이미 고쳐졌는지 재고 방이 닫음';
    why.push(r.category === 'diagnostic' ? '인쇄 진단 보고(관리자 전용)' : '화면 자동 오류 신고');
  } else if (customerLast) {
    verdict = '확인 중'; tier = 0;
    needsIrene = waitH != null && waitH >= 24;
    next = needsIrene
      ? '고객이 하루 넘게 답을 기다림 — 끝까지 자동이 못 답함(길 없음·예민) · 맨 위 질문이나 관리자 > 시스템 문의에서 답하기'
      : '끝까지 자동 «문의 처리» 방이 첫 답장·판단(대기열)';
    if (closed) why.push(`닫힌 문의(${STATUS_KO[st]})에 고객 새 글`);
    else if (staffAt) why.push(`우리 답(${mmdd(staffAt)}) 뒤 고객 새 글`);
    else why.push('아직 답 없음');
    why.push(`고객 마지막 글 ${ago(waitH)}`);
  } else {
    // 우리가 마지막으로 답함 — 고객은 기다리지 않는다
    tier = 1;
    if (st === 'in-progress') { verdict = '개발 필요'; next = '«확인해 고치는 중» 답함 — 고친 것이 운영에 나가면 완료 답장·닫기(처리 방)'; }
    else { verdict = '확인 중'; next = '답함 · 고객 새 글 없음 — 처리 방이 진행·닫기 판단'; }
    why.push(`답함(${mmdd(staffAt || r.last)}) · 그 뒤 고객 새 글 없음`);
  }
  why.push(STATUS_KO[st] || st);
  const role = ROLE_OK.test(String(r.role || '')) ? String(r.role) : '';
  const store = String(r.store || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return {
    ref: String(r.ref), kind: auto ? 'auto' : 'support', at: day(r.at),
    who: [role || '로그인 사용자', store].filter(Boolean).join(' · '),
    title: '', verdict, basis: why.filter(Boolean).join(' · ').slice(0, 200),
    replied: staffAt ? `답함(${mmdd(staffAt)})` : (auto ? '자동 신고 — 답 없음' : '접수 확인 나감 · 답 아직'),
    next, needsIrene, link: `${APP}/pos/admin/support`, queueRef: '', draft: '',
    _orig: { title: '', head: String(r.head || '').slice(0, 40) }, _tier: needsIrene ? 0 : tier,
  };
}

/** 손님 문의(contact_inquiries, 랜딩) 한 줄 — 영업·견적·제휴 답변은 자동 아님(0-B) */
function landingRow(r, now) {
  const st = String(r.status || '');
  const type = LANDING_KO[r.category] || '기타';
  const replied = !!r.staffAt;
  let verdict; let needsIrene; let next;
  const why = [`랜딩 «${type}» 문의`];
  if (!replied) {
    const sales = ['pricing', 'demo', 'partnership', 'free_trial', 'card_terminal'].includes(r.category);
    verdict = sales ? '결정 필요' : '답장만 필요';
    needsIrene = true;
    next = sales ? '영업 답변 — 관리자 > 랜딩 문의에서 Irene 가 회신' : '관리자 > 랜딩 문의에서 메일로 회신';
    why.push(`회신 안 함(${ago(hoursSince(r.at, now))})`);
  } else {
    verdict = '이미 해결'; needsIrene = false; next = '회신함 — 시간 날 때 관리자 > 랜딩 문의에서 완료로 닫기';
    why.push(`회신함(${mmdd(r.staffAt)})`);
  }
  why.push(STATUS_KO[st] || st);
  return {
    ref: String(r.ref), kind: 'landing', at: day(r.at), who: `손님(랜딩) · ${type}`,
    title: '', verdict, basis: why.join(' · ').slice(0, 200),
    replied: `자동 접수 메일 · ${replied ? `회신함(${mmdd(r.staffAt)})` : '회신 아직'}`,
    next, needsIrene, link: `${APP}/pos/admin/contact-inquiries`, queueRef: '', draft: '',
    _orig: { title: '', head: String(r.head || '').slice(0, 40) }, _tier: needsIrene ? 0 : 1,
  };
}

/** 조회 행들 → 줄 뼈대 (Irene 필요 → 고객 기다림(자동 처리 중) → 답함 → 자동 신고, 각 묶음 안 최근 순, 100건) */
function buildItems(rows, { now = Date.now() } = {}) {
  const items = [];
  for (const r of rows || []) {
    if (!r || typeof r !== 'object' || !r.ref) continue;
    const it = r.src === 'landing' ? landingRow(r, now) : r.src === 'support' ? supportRow(r, now) : null;
    if (it) items.push(it);
  }
  const tier = (x) => (x.needsIrene ? 0 : x._tier + 1);
  items.sort((a, b) => (tier(a) - tier(b)) || String(b.at).localeCompare(String(a.at)));
  const total = items.length;
  return { items: items.slice(0, MAX_ITEMS), total };
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const SECRET_RE = /(sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.)/;
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * 올리기 전 검사 — 방(또는 상황판)이 채운 줄(filled)과 기계 뼈대(base)를 비교.
 * ref·kind·at·who·replied·needsIrene·link·queueRef 는 기계 값으로 되돌린다(방이 못 고친다).
 * 걸리는 것: 빈 title · title 이 고객 원문 그대로 · 판단 낱말 5종 밖 · 메일 주소·비밀값 무늬 · 줄 수 다름 · 뼈대에 없는 줄.
 */
function checkForPost(filled, base) {
  const errors = [];
  const byRef = new Map((base || []).map((b) => [b.ref, b]));
  const out = [];
  for (const x of filled || []) {
    const b = byRef.get(x && x.ref);
    if (!b) { errors.push(`${x && x.ref}: 뼈대에 없는 줄`); continue; }
    const title = norm(x.title);
    if (!title) errors.push(`${b.ref}: title 비어 있음`);
    const head = norm((b._orig || {}).head);
    const copied = title && head.length >= 8
      && (title.includes(head.slice(0, 15)) || (title.length >= 8 && head.startsWith(title)));
    if (copied) errors.push(`${b.ref}: title 이 고객 원문 그대로 — 우리 말로 요약`);
    const verdict = norm(x.verdict);
    if (!VERDICTS.includes(verdict)) errors.push(`${b.ref}: 판단 낱말 «${verdict}» 는 5종 밖`);
    const it = {
      ref: b.ref, kind: b.kind, at: b.at, who: b.who, title, verdict,
      basis: norm(x.basis || b.basis).slice(0, 200), replied: b.replied, next: norm(x.next || b.next),
      needsIrene: b.needsIrene, link: b.link, queueRef: norm(x.queueRef || b.queueRef), draft: String(x.draft || '').trim(),
    };
    for (const [k, v] of Object.entries(it)) {
      if (typeof v !== 'string') continue;
      if (EMAIL_RE.test(v)) errors.push(`${b.ref}: ${k} 에 메일 주소 무늬`);
      if (SECRET_RE.test(v)) errors.push(`${b.ref}: ${k} 에 비밀값 무늬`);
    }
    out.push(it);
  }
  const rank = new Map((base || []).map((b, i) => [b.ref, i]));
  out.sort((a, b) => rank.get(a.ref) - rank.get(b.ref));
  if ((filled || []).length !== (base || []).length) errors.push(`줄 수가 뼈대(${(base || []).length})와 다름(${(filled || []).length})`);
  return { ok: errors.length === 0, errors, items: out };
}

module.exports = { buildItems, checkForPost, VERDICTS, MAX_ITEMS, _internal: { supportRow, landingRow } };
