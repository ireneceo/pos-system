// 인쇄 서명 지켜보기 — 기록기 계약(DB 불필요). 설계 .claude/fable-design-20261228-qz-sign-watch.md 3·8절
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
jest.mock('../middleware/auth', () => ({ authenticateToken: jest.fn() }));   // DB 연결을 부르지 않게 — 판정 함수는 시험마다 넣는다
const jwt = require('jsonwebtoken');
const { createQzSignWatch, signMode } = require('../utils/qzSignWatch');

const HEX = 'a'.repeat(64);
const MIN = 60 * 1000;
const sign = (p, o) => jwt.sign(p, process.env.JWT_SECRET, o);
const mkReq = ({ token, body = HEX, ip = '9.9.9.9', referer, headers = {}, query = {} } = {}) => ({
  headers: { host: 'x.test', 'user-agent': 'UA', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(referer ? { referer } : {}), ...headers },
  body, query, socket: { remoteAddress: ip }, get() { return undefined; },
});
function setup(over = {}) {
  const rows = []; let t = 1e12;
  const w = createQzSignWatch({
    now: () => t, write: async (r) => { rows.push(r); },
    findUser: async (id) => ({ id, restaurant_id: 38, role: 'Staff' }),
    authenticate: async (req, res, next) => { req.user = { id: 7, restaurant_id: 38, role: 'Staff' }; next(); },
    ...over,
  });
  return { rows, w, tick: (ms) => { t += ms; }, warn: () => rows.filter((r) => r.level === 'warning') };
}
const good = () => sign({ userId: 7 }, { expiresIn: '1h' });

test("모드 — 글자 그대로 'block' 만 막기", () => {
  const old = process.env.QZ_SIGN_MODE;
  for (const v of ['Block', 'on', '', 'true', ' block']) { process.env.QZ_SIGN_MODE = v; expect(signMode()).toBe('watch'); }
  process.env.QZ_SIGN_MODE = 'block'; expect(signMode()).toBe('block');
  delete process.env.QZ_SIGN_MODE; expect(signMode()).toBe('watch');
  if (old !== undefined) process.env.QZ_SIGN_MODE = old;
});

test('까닭 — 로그인 없음 · 만료(계정·매장 채움) · 꾸민 만료(계정 빔) · 모양', async () => {
  const s = setup();
  await s.w.observe(mkReq({ referer: 'https://x.test/restaurant/29/pos?secret=1' }), 200, 'watch');
  await s.w.observe(mkReq({ token: sign({ userId: 7 }, { expiresIn: -7200 }) }), 200, 'watch');
  await s.w.observe(mkReq({ token: jwt.sign({ userId: 7 }, 'wrong', { expiresIn: -7200 }) }), 200, 'watch');
  await s.w.observe(mkReq({ token: good(), body: 'abc123' }), 200, 'watch');
  await s.w.observe(mkReq({ token: good(), body: 'MARKER-글' }), 200, 'watch');
  const w = s.warn();
  expect(w.map((r) => r.details.reason)).toEqual(['no_token', 'expired', 'bad_token', 'shape_hex_len', 'shape_other']);
  expect(w[0].details).toMatchObject({ store: 29, path: '/restaurant/29/pos' });
  expect(w[1]).toMatchObject({ user_id: 7, details: { store: 38, expiredHours: 2 } });
  expect(w[2].user_id).toBeNull();
  expect(JSON.stringify(s.rows)).not.toMatch(/MARKER|secret|Bearer|eyJ/);
});

test('판정 — 서명 맞음 + 403 은 auth_error · 비활성은 deactivated', async () => {
  const deny = (status, body) => async (req, res) => res.status(status).json(body);
  const a = setup({ authenticate: deny(403, { error: { code: 'FORBIDDEN' } }) });
  await a.w.observe(mkReq({ token: good() }), 200, 'watch');
  expect(a.warn()[0]).toMatchObject({ user_id: 7, details: { reason: 'auth_error' } });
  const b = setup({ authenticate: deny(401, { error: { code: 'ACCOUNT_DEACTIVATED' } }) });
  await b.w.observe(mkReq({ token: good() }), 200, 'watch');
  expect(b.warn()[0].details.reason).toBe('deactivated');
});

test('막기 모드 — 실제 답 코드로 · blocked 줄', async () => {
  const s = setup();
  await s.w.observe(mkReq({ body: {} }), 401, 'block');
  await s.w.observe(mkReq({ token: good(), body: {} }), 403, 'block');
  await s.w.observe(mkReq({ token: good(), body: 'zz' }), 400, 'block');
  expect(s.warn().map((r) => r.details.reason)).toEqual(['no_token', 'auth_error', 'shape_other']);
  expect(s.warn()[0].message).toMatch(/^QZ sign blocked: no_token/);
});

test('묶어 세기 — 7번 부르고 다시 안 와도 창이 넘어가면 합이 7 · 정상 묶음 한 줄', async () => {
  const s = setup();
  for (let i = 0; i < 7; i++) await s.w.observe(mkReq(), 200, 'watch');
  expect(s.warn()).toHaveLength(1);
  await s.w.observe(mkReq({ token: good(), query: { algorithm: 'SHA1' } }), 200, 'watch');
  s.tick(10 * MIN);
  await s.w.observe(mkReq({ token: good() }), 200, 'watch');
  expect(s.warn().reduce((n, r) => n + r.details.n, 0)).toBe(7);
  const sum = s.rows.filter((r) => r.level === 'info');
  expect(sum).toHaveLength(1);
  expect(sum[0].details).toMatchObject({ ok: 1, stores: { 38: 1 }, sha1Stores: { 38: 1 }, droppedAnon: 0 });
});

test('넘침 — 가짜 600종이 상한에서 멈추고 버린 수가 남으며, 확인된 계정 줄은 밀리지 않는다', async () => {
  const s = setup();
  for (let i = 0; i < 600; i++) await s.w.observe(mkReq({ ip: `10.0.${i >> 8}.${i & 255}` }), 200, 'watch');
  expect(s.warn()).toHaveLength(200);
  await s.w.observe(mkReq({ token: good(), body: 'zz' }), 200, 'watch');
  expect(s.warn().filter((r) => r.user_id === 7)).toHaveLength(1);
  s.tick(10 * MIN);
  await s.w.observe(mkReq({ token: good() }), 200, 'watch');
  expect(s.rows.find((r) => r.level === 'info').details).toMatchObject({ droppedAnon: 400, droppedKnown: 0 });
});

test('기록기가 던져도 요청은 그대로 넘어간다', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const w = createQzSignWatch({ write: async () => { throw new Error('boom'); } });
  let fin; const next = jest.fn();
  w.middleware(mkReq(), { statusCode: 200, on: (e, f) => { fin = f; } }, next);
  expect(next).toHaveBeenCalledWith();
  fin(); await new Promise((r) => setTimeout(r, 20));
  w.middleware(mkReq(), { on() { throw new Error('x'); } }, next);
  expect(next).toHaveBeenCalledTimes(2);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});
