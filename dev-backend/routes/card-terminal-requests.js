/**
 * GHL 카드단말기 신청 길 (설계 .claude/fable-design-20261227-ghl-apply-route.md §5-2)
 *   publicRouter → /api/public/card-terminal-request (로그인 없음 · IP 당 1시간 5건)
 *   storeRouter  → /api/restaurants/:restaurantId/card-terminal-request
 * 가드는 라우트마다 붙인다(router.use 로 걸면 /api/restaurants 의 다른 길로 샌다).
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { authenticateToken, requireRole, checkRestaurantAccess } = require('../middleware/auth');
const { clientIp } = require('../utils/clientIp');
const service = require('../services/cardTerminalRequest');

const REQUEST_ROLES = ['System Admin', 'Restaurant Admin'];

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => ipKeyGenerator(clientIp(req) || req.ip),
  skipFailedRequests: true, // 칸을 잘못 채운 400 은 세지 않는다(전체 한도 apiLimiter 는 그대로 센다)
  message: { success: false, code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
});

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof service.RequestError) {
      return res.status(e.status).json({ success: false, code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) });
    }
    console.error('[card-terminal-request]', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

const publicRouter = express.Router();
publicRouter.post('/', limiter, handle(async (req, res) => {
  // 사람 눈에 안 보이는 칸이 채워져 오면 자동 프로그램 — 저장하지 않고 받은 척한다
  if (req.body && req.body.website) return res.status(201).json({ success: true, data: null });
  const data = await service.createPublic(req.body);
  try {
    await require('../services/acquisition').record('contact_inquiry', data?.id, { src: req.body.src, req });
  } catch (e) {
    console.warn('[lead-source]', e.message); // 출처를 못 써도 신청은 성공
  }
  res.status(201).json({ success: true, data });
}));

const storeRouter = express.Router();
const PATH = '/:restaurantId/card-terminal-request';
const guard = [authenticateToken, requireRole(...REQUEST_ROLES), checkRestaurantAccess];
storeRouter.get(PATH, ...guard, handle(async (req, res) => {
  res.json({ success: true, data: await service.latestForStore(Number(req.params.restaurantId)) });
}));
storeRouter.post(PATH, ...guard, handle(async (req, res) => {
  res.status(201).json({ success: true, data: await service.createForStore(Number(req.params.restaurantId), req.body) });
}));

module.exports = { publicRouter, storeRouter };
