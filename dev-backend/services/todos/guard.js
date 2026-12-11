/**
 * services/todos/guard.js — «이 사람이 그 화면의 API 를 열 수 있나» 를 **그 API 의 가드 그대로** 돌려 본다.
 *
 * 할 일 한 종류는 목적지 화면이 부르는 API 가 있다. 거기 걸린 가드(역할·매장 접근·요금제 모듈·직원 권한·
 * 판매자/구매자 범위)를 여기서 다시 쓰면 곧 갈라진다 — «할 일엔 보이는데 눌러 보면 403» 이 된다.
 * 그래서 가드 함수 자체를 가짜 요청으로 한 번 돌려, 통과하면 그 가드가 req 에 남긴 범위(buyerEntity ·
 * sellerEntity · supplierCompany …)를 그대로 쓴다. 가짜 요청은 서버 안에서만 만들고, 사용자 값(주소·쿼리)은
 * 넣지 않는다 — 범위는 토큰의 사용자에서만 푼다(설계 §6 보안).
 *
 * authenticateToken 은 /api/todos 입구에서 이미 돌았으므로 체인에서 건너뛴다.
 */
const { authenticateToken } = require('../../middleware/auth');

/**
 * @param {Function[]} chain  목적지 API 의 미들웨어 목록(그 라우트 파일이 쓰는 것과 같은 함수)
 * @param {object} user       req.user (토큰에서 푼 사용자)
 * @param {object} opts       { method, url, params } — 목적지 API 의 주소 모양(가드가 주소로 판정하는 경우)
 * @returns {Promise<object|null>} 통과하면 가드가 채운 req, 막히면 null
 */
async function passGuard(chain, user, opts = {}) {
  const req = {
    user,
    method: opts.method || 'GET',
    originalUrl: opts.url || '/',
    url: opts.url || '/',
    path: (opts.url || '/').split('?')[0],
    params: { ...(opts.params || {}) },
    query: {},
    body: {},
    headers: {},
    get() { return undefined; },
  };
  for (const mw of chain.flat()) {
    if (mw === authenticateToken) continue;
    const ok = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json() { done(false); return this; },
        send() { done(false); return this; },
        end() { done(false); return this; },
        set() { return this; },
        setHeader() { return this; },
      };
      try {
        const r = mw(req, res, (err) => (err ? reject(err) : done(true)));
        if (r && typeof r.then === 'function') r.then(() => done(false), reject);
      } catch (e) { reject(e); }
    });
    if (!ok) return null;
  }
  return req;
}

module.exports = { passGuard };
