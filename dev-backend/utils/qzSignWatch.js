/**
 * 인쇄 서명 주소(/api/qz-tray/sign) 지켜보기 — 설계 .claude/fable-design-20261228-qz-sign-watch.md
 *
 * 답이 나간 뒤(res 'finish')에만 돈다. 서명하는 길에는 아무것도 끼우지 않고, 여기서 무슨 일이 나도 삼킨다.
 * «막기 모드였으면 거절됐을 요청인가» 를 진짜 authenticateToken 으로 다시 판정해 system_logs 에 남긴다.
 *   어긋남 = warning 한 줄(10분에 같은 것은 한 줄 + 창이 넘어갈 때 남은 횟수 한 줄) · 정상 = 10분 묶음 info 한 줄(분모).
 *   error·critical 은 알림 메일이 나가므로 쓰지 않는다.
 * ⛔ 적지 않는 것: 본문 내용 · 로그인 토큰 · 쿠키 · Referer 의 물음표 뒤.
 * 집계: node scripts/qz-sign-watch-report.js --days 5
 */
const jwt = require('jsonwebtoken');
const { authenticateToken } = require('../middleware/auth');
const { clientIp } = require('./clientIp');

const SERVICE = 'qz-sign-watch';
const QZ_SIGN_SHAPE = /^[0-9a-f]{64}$/i;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_KEYS = 500;
const MAX_ROWS = 200;
const MAX_STORES = 300;

/** 글자 그대로 'block' 일 때만 막기. 없음·오타·빈 값은 지켜보기(인쇄가 되는 쪽). */
const signMode = () => (process.env.QZ_SIGN_MODE === 'block' ? 'block' : 'watch');

function bodyShape(req, status) {
  if (status === 413) return 'too_big';
  const b = req.body;
  if (typeof b === 'string') {
    const s = b.trim();
    if (!s) return 'empty';
    if (QZ_SIGN_SHAPE.test(s)) return 'ok';
    return /^[0-9a-f]+$/i.test(s) ? 'hex_len' : 'other';
  }
  if (/json/i.test(req.headers['content-type'] || '')) return 'json';
  return 'empty';
}

// 진짜 authenticateToken 을 빈 껍데기 응답으로 한 번 더 — 나간 답에는 닿지 않는다.
function shadowAuth(req, authenticate) {
  return new Promise((resolve, reject) => {
    const out = { status: 200, body: null };
    const res = {
      status(c) { out.status = c; return res; },
      json(b) { out.body = b; resolve(out); return res; },
      send(b) { out.body = b; resolve(out); return res; },
      end() { resolve(out); return res; },
      set() { return res; }, setHeader() { return res; }, type() { return res; },
    };
    Promise.resolve(authenticate(req, res, () => resolve({ status: 200, passed: true }))).catch(reject);
  });
}

/** → { reason: null | 까닭, known: 토큰 서명이 맞았나, userId, user, expiredHours } */
async function judgeAuth(req, { mode, status, authenticate, findUser }) {
  const header = req.headers.authorization;
  const token = header && header.split(' ')[1];
  if (!token) return { reason: 'no_token', known: false };
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
  } catch {
    return { reason: 'bad_token', known: false };   // 서명이 틀린 토큰의 내용은 어디에도 적지 않는다
  }
  const userId = decoded.userId || decoded.id || null;
  const base = { known: true, userId };
  const lookup = async () => {
    try { return userId ? await findUser(userId) : null; } catch { return null; }
  };
  const lateMs = decoded.exp ? Date.now() - decoded.exp * 1000 : -1;
  if (lateMs >= 0) {
    return { ...base, reason: 'expired', user: await lookup(), expiredHours: Math.round(lateMs / 360000) / 10 };
  }
  if (mode === 'block') {                            // 막기: 실제로 나간 답 코드로 가른다
    if (status === 401 || status === 403) {
      return { ...base, reason: status === 403 ? 'auth_error' : 'rejected_401', user: await lookup() };
    }
    return { ...base, reason: null, user: req.user };
  }
  const r = await shadowAuth(req, authenticate);
  if (r.passed) return { ...base, reason: null, user: req.user };
  const code = r.body && (r.body.code || (r.body.error && r.body.error.code));
  let reason = 'user_gone';
  if (code === 'ACCOUNT_DEACTIVATED') reason = 'deactivated';
  else if (code === 'PIN_CONTEXT_REVOKED') reason = 'pin_revoked';
  else if (r.status === 403) reason = code === 'FORBIDDEN' ? 'auth_error' : 'manager_gate';
  else if (r.status >= 500) reason = 'auth_error';
  return { ...base, reason, user: await lookup() };
}

function refererPath(req) {
  try { return new URL(req.headers.referer).pathname.slice(0, 120); } catch { return null; }
}
function foreignOrigin(req) {
  try {
    const host = new URL(req.headers.origin).host;
    return host === req.headers.host ? null : host.slice(0, 120);
  } catch { return null; }
}

function createQzSignWatch(deps = {}) {
  const now = deps.now || Date.now;
  const authenticate = deps.authenticate || authenticateToken;
  const findUser = deps.findUser || ((id) => require('../models/User').findByPk(id));
  const write = deps.write || ((row) => require('../models/SystemLog').createLog(row));

  let win = null;
  const newBucket = () => ({ keys: new Map(), rows: 0, dropped: 0 });
  const newWindow = (t) => ({ from: t, ok: 0, stores: {}, sha1Stores: {}, known: newBucket(), anon: newBucket() });
  const bump = (map, store) => {
    const k = store == null ? '-' : String(store);
    if (map[k] === undefined && Object.keys(map).length >= MAX_STORES) return;
    map[k] = (map[k] || 0) + 1;
  };

  // 창이 넘어간 뒤 첫 요청 때: 정상 묶음 한 줄 + 창 안에서 되풀이된 것들의 남은 횟수
  async function roll(old, mode, t) {
    await write({
      level: 'info', category: 'security', service: SERVICE,
      message: `QZ sign ok summary · n=${old.ok}`,
      details: {
        kind: 'summary', mode, from: new Date(old.from).toISOString(), to: new Date(t).toISOString(),
        ok: old.ok, stores: old.stores, sha1Stores: old.sha1Stores,
        droppedKnown: old.known.dropped, droppedAnon: old.anon.dropped,
      },
    });
    for (const bucket of [old.known, old.anon]) {
      let rows = 0;
      for (const { row, extra } of bucket.keys.values()) {
        if (!extra || rows >= MAX_ROWS) continue;
        rows++;
        await write(withCount(row, extra, true));
      }
    }
  }

  const withCount = (row, n, rollup) => ({
    ...row,
    message: `${row.message} · n=${n}`,
    details: { ...row.details, n, ...(rollup ? { rollup: true } : {}) },
  });

  async function observe(req, status, mode) {
    const auth = await judgeAuth(req, { mode, status, authenticate, findUser });
    const unread = mode === 'block' && (status === 401 || status === 403);   // 본문을 읽기 전에 거절
    const shape = unread ? 'unread' : bodyShape(req, status);
    let reason = auth.reason || (shape === 'ok' ? null : `shape_${shape}`);
    if (!reason && status >= 400) reason = 'server_error';

    const path = refererPath(req);
    const fromPath = path && (path.match(/\/restaurant\/(\d+)(?:\/|$)/) || [])[1];
    const store = (auth.user && auth.user.restaurant_id) || (fromPath ? Number(fromPath) : null);
    const algo = String(req.query.algorithm || 'SHA512').toUpperCase() === 'SHA1' ? 'SHA1' : 'SHA512';

    const t = now();
    const old = win && t - win.from >= WINDOW_MS ? win : null;
    if (!win || old) win = newWindow(t);
    const writes = old ? [roll(old, mode, t)] : [];

    if (!reason) {
      win.ok++;
      bump(win.stores, store);
      if (algo === 'SHA1') bump(win.sha1Stores, store);
      return Promise.all(writes);
    }

    const bucket = auth.known ? win.known : win.anon;
    const ip = clientIp(req);
    const key = `${reason}|${auth.userId || ip}|${store || '-'}`;
    const seen = bucket.keys.get(key);
    if (seen) {
      seen.extra++;
    } else if (bucket.keys.size >= MAX_KEYS || bucket.rows >= MAX_ROWS) {
      bucket.dropped++;
    } else {
      const len = typeof req.body === 'string' ? Buffer.byteLength(req.body) : Number(req.headers['content-length']) || 0;
      const row = {
        level: 'warning', category: 'security', service: SERVICE,
        message: `QZ sign ${mode === 'block' ? 'blocked' : 'would-block'}: ${reason} · store=${store || '-'}`,
        user_id: auth.userId || null,
        ip_address: ip || null,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
        status_code: status,
        details: {
          mode, reason, auth: auth.reason || 'ok', shape, len, algo, path, origin: foreignOrigin(req),
          store: store || null, role: (auth.user && auth.user.role) || null,
          ...(auth.expiredHours !== undefined ? { expiredHours: auth.expiredHours } : {}),
        },
      };
      bucket.keys.set(key, { row, extra: 0 });
      bucket.rows++;
      writes.push(write(withCount(row, 1, false)));
    }
    return Promise.all(writes);
  }

  function middleware(req, res, next) {
    try {
      const mode = signMode();
      res.on('finish', () => {
        observe(req, res.statusCode, mode).catch((e) => console.error('[QZ sign watch]', e.message));
      });
    } catch { /* 기록이 안 돼도 서명은 그대로 */ }
    next();
  }

  return { middleware, observe };
}

module.exports = { createQzSignWatch, signMode, QZ_SIGN_SHAPE, SERVICE };
