/**
 * 2026-12-26 — 브랜드를 여러 개 가진 계정이 대표 브랜드 룸에만 들어가 다른 브랜드로 온 주문의 실시간 신호를 못 받던 것.
 *   룸 범위 = 받은 주문 목록과 같은 범위. 남의 브랜드로는 넓어지지 않는다. (dev DB 의 데모 브랜드 계정 · 읽기만)
 */
const http = require('http');
const jwt = require('jsonwebtoken');
const { io: ioClient } = require('socket.io-client');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-socket-auth';
process.env.SOCKET_AUTH_ENFORCE = 'true';
const { initSocketServer } = require('../services/socketService');
const { sequelize } = require('../config/database');
const { Brand, User } = require('../models');

let server, io, port, bg, home, sibling, foreign;
beforeAll(async () => {
  bg = await User.findOne({ where: { email: 'demo-brand@purplehere.com' } });
  home = Number(bg.brand_id);
  const all = await Brand.findAll({ attributes: ['id', 'owner_id'] });
  const homeOwner = all.find((b) => Number(b.id) === home).owner_id;
  sibling = Number(all.find((b) => b.owner_id === homeOwner && Number(b.id) !== home).id);
  foreign = Number(all.find((b) => b.owner_id !== homeOwner && b.owner_id !== bg.id).id);
  server = http.createServer();
  io = initSocketServer(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
}, 20000);
afterAll(async () => { io.close(); await sequelize.close(); });

async function join(claims, sellerId) {
  const token = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '5m' });
  const sock = ioClient(`http://127.0.0.1:${port}/orders`, { transports: ['websocket'], forceNew: true, reconnection: false, auth: { token } });
  await new Promise((res, rej) => { sock.on('connect', res); sock.on('connect_error', rej); });
  sock.emit('join-seller', { seller_type: 'brand', seller_id: sellerId });
  await new Promise((r) => setTimeout(r, 400));
  const got = [];
  sock.on('seller-order-created', (p) => got.push(p.id));
  [home, sibling, foreign].forEach((id) => io.of('/orders').to(`seller_brand_${id}`).emit('seller-order-created', { id }));
  await new Promise((r) => setTimeout(r, 300));
  sock.close();
  return got.sort((a, b) => a - b);
}
const claims = (over) => ({ userId: bg.id, role: 'Brand General', brand_id: home, ...over });

test('대표 브랜드로 들어와도 같은 주인의 다른 브랜드 주문 신호를 한 번씩 받는다 · 남의 브랜드는 안 온다', async () => {
  expect(await join(claims(), home)).toEqual([home, sibling].sort((a, b) => a - b));
});
test('남의 브랜드 번호로 요청하면 아무 룸에도 못 들어간다', async () => {
  expect(await join(claims(), foreign)).toEqual([]);
});
test('다른 역할은 브랜드 룸이 넓어지지 않는다', async () => {
  expect(await join(claims({ role: 'Restaurant Admin' }), home)).toEqual([home]);
});

describe('Brand Manager', () => {
  const scope = require('../utils/managerBrandScope');
  const contexts = require('../services/userContexts');
  afterEach(() => jest.restoreAllMocks());
  const bmClaims = async (over) => {
    const bm = await User.findOne({ where: { email: 'test-brand-manager@example.com' } });
    return { userId: bm.id, role: 'Brand Manager', brand_id: Number(bm.brand_id), ...over };
  };
  test('모자 없는 매니저 = brandIdsForUser 범위 그대로 · 남의 브랜드 없음', async () => {
    const c = await bmClaims();
    const real = (await scope.brandIdsForUser({ id: c.userId, role: c.role, brand_id: c.brand_id })).map(Number);
    const watched = [home, sibling, foreign];
    expect(await join(c, c.brand_id)).toEqual(watched.filter((id) => real.includes(id)).sort((a, b) => a - b));
    // 맡은 브랜드가 둘인 매니저 — 둘 다 들어간다
    jest.spyOn(scope, 'brandIdsForUser').mockResolvedValue([home, sibling]);
    expect(await join(c, c.brand_id)).toEqual([home, sibling].sort((a, b) => a - b));
  });
  test('모자 쓴 매니저는 대표 하나만 — 범위 조회를 부르지 않는다', async () => {
    jest.spyOn(contexts, 'validateGrantedContext').mockResolvedValue(true);
    const wide = jest.spyOn(scope, 'brandIdsForUser').mockResolvedValue([home, sibling]);
    const c = await bmClaims({ ctx: { t: 'brand', id: home, r: 'Brand Manager' } });
    expect(await join(c, home)).toEqual([home]);
    expect(wide).not.toHaveBeenCalled();
  });
});
