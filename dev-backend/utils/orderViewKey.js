// 손님 주문 조회 열쇠 (점검 amxwpssvd69-11 · 2026-12-21)
//
// 손님(비회원)이 자기 주문 영수증·추적 화면을 열 때 쓰는 열쇠.
// 주문을 만든 응답에만 실어 주고(POST /api/orders · POST /api/mobile/order),
// 손님 화면은 그 열쇠를 기기에 들고 있다가 조회할 때 같이 보낸다.
// 주문 번호에서 서버 비밀로 계산하므로 DB 칸이 따로 없다(되돌리기 쉬움).
const crypto = require('crypto');

const PURPOSE = 'mobile-order-view:v1:';

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET environment variable is required');
  return s;
}

function normalizeOrderId(id) {
  const s = String(id == null ? '' : id).trim().replace(/^ORD/i, '');
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : null;
}

function viewKeyFor(orderId) {
  const id = normalizeOrderId(orderId);
  if (!id) return null;
  return crypto.createHmac('sha256', secret()).update(PURPOSE + id).digest('base64url').slice(0, 32);
}

function isValidViewKey(orderId, key) {
  if (typeof key !== 'string' || key.length !== 32) return false;
  let expected;
  try { expected = viewKeyFor(orderId); } catch { return false; }
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 응답 data 에 view_key 를 붙인다(Sequelize 인스턴스면 평범한 객체로 바꿔서).
function withViewKey(data) {
  if (!data || typeof data !== 'object' || data.id == null) return data;
  let key;
  try { key = viewKeyFor(data.id); } catch { key = null; }
  if (!key) return data;
  const plain = typeof data.toJSON === 'function' ? data.toJSON() : { ...data };
  return { ...plain, view_key: key };
}

// /api/orders 앞에 거는 미들웨어 — 주문 만들기(POST /) 성공 응답에만 view_key 를 더한다.
// 🔒 orders-crud(인쇄 보호 파일) 무접촉 · 요청은 그대로, 성공 응답 data 에 칸 하나만 더함.
function attachOrderViewKey(req, res, next) {
  if (req.method !== 'POST' || req.path !== '/') return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    try {
      if (res.statusCode < 300 && body && body.success && body.data && !Array.isArray(body.data)) {
        body = { ...body, data: withViewKey(body.data) };
      }
    } catch { /* 열쇠를 못 붙여도 주문 응답은 그대로 보낸다 */ }
    return origJson(body);
  };
  next();
}

module.exports = { viewKeyFor, isValidViewKey, withViewKey, normalizeOrderId, attachOrderViewKey };
