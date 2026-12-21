/**
 * 5xx 응답에서 내부 오류 문구 가리기 (점검 amxwpssvd69-14 · 2026-12-21).
 *
 * 라우트 여러 곳이 `res.status(500).json({ message: error.message })` 처럼 예외 문구를 그대로 내보낸다.
 * 라우트마다 고치는 대신 응답 직전 한 곳에서, «내부 구조가 보이는 문구»(DB·SQL·코드 오류·서버 경로)만
 * 일반 문구로 바꾸고 원문은 서버 로그에 남긴다. 사람이 쓴 업무 안내 문구(예: «결제 설정이 없습니다»)는 그대로 둔다.
 * 개발·운영 모두 켠다(운영과 같은 모양을 개발에서 시험) — 원문은 서버 로그 «[safe-error]» 줄에서 본다.
 */
const GENERIC = 'Internal server error';

// 내부 구조가 드러나는 문구의 모양
const INTERNAL_RE = new RegExp([
  'Sequelize', '\\bSQL', 'ER_[A-Z_]{3,}', 'Unknown column', 'Table \'', 'doesn\'t exist', 'syntax',
  'column', 'constraint', 'foreign key', 'Duplicate entry', 'Deadlock', 'Lock wait', 'notNull Violation',
  'Validation error', 'cannot be null', 'Data truncated', 'Incorrect \\w+ value', 'Out of range value',
  'ECONN', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'EACCES', 'ENOENT', 'EPIPE', 'socket hang up',
  'Cannot read propert', 'Cannot set propert', 'is not a function', 'is not defined', 'is not iterable',
  'undefined', 'Unexpected token', 'Maximum call stack', 'out of memory',
  '/var/www', '/home/', 'node_modules', '\\bat \\S+ \\(', '\\.js:\\d+',
].join('|'), 'i');

const looksInternal = (s) => typeof s === 'string' && INTERNAL_RE.test(s);

/** body 를 고친 사본과 가린 원문 목록을 돌려준다. 바꿀 것이 없으면 같은 body. */
function sanitizeErrorBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { body, hidden: [] };
  const hidden = [];
  const out = { ...body };
  for (const k of ['message', 'error', 'details', 'detail', 'reason']) {
    if (looksInternal(out[k])) { hidden.push(out[k]); out[k] = k === 'details' || k === 'detail' ? undefined : GENERIC; }
  }
  if ('stack' in out) { hidden.push(String(out.stack).split('\n')[0]); delete out.stack; }
  if (out.error && typeof out.error === 'object' && !Array.isArray(out.error)) {
    const inner = { ...out.error };
    let touched = false;
    for (const k of ['message', 'details', 'detail']) {
      if (looksInternal(inner[k])) { hidden.push(inner[k]); inner[k] = k === 'message' ? GENERIC : undefined; touched = true; }
    }
    if ('stack' in inner) { hidden.push(String(inner.stack).split('\n')[0]); delete inner.stack; touched = true; }
    if (touched) out.error = inner;
  }
  return hidden.length ? { body: out, hidden } : { body, hidden };
}

/** Express 미들웨어 — 5xx JSON 응답을 거른다. */
function safeErrorBodyMiddleware(req, res, next) {
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      const { body: safe, hidden } = sanitizeErrorBody(body);
      if (hidden.length) console.error(`[safe-error] ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode}:`, hidden.join(' | ').slice(0, 1000));
      return origJson(safe);
    }
    return origJson(body);
  };
  next();
}

module.exports = { sanitizeErrorBody, safeErrorBodyMiddleware, looksInternal, GENERIC };
