/**
 * routes/todos.js — «할 일» 모아 보기 창구 (설계 .claude/fable-design-20261209-all-todos.md §6).
 *
 * GET /api/todos        → 종류별 건수 + 미리보기(최대 5줄) — 할 일 화면
 * GET /api/todos/count  → 건수만(미리보기 없음) — 사이드바 «할 일» 숫자
 *
 * 보안: 로그인만 입구에서 확인하고, 종류마다 **목적지 화면 API 의 가드를 그대로** 돌린다(services/todos/guard.js).
 *   범위(매장·브랜드·공급업체)는 토큰의 사용자에서만 푼다 — 주소·쿼리로 받은 번호는 쓰지 않는다.
 */
const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { collectTodos } = require('../services/todos');

router.get('/', authenticateToken, async (req, res) => {
  try {
    // include_hidden=1 — 설정으로 숨긴 종류까지(권한·가드는 그대로). 숫자 대조 검사가 쓴다.
    const data = await collectTodos(req.user, { preview: true, includeHidden: req.query.include_hidden === '1' });
    res.json({ success: true, data });
  } catch (e) {
    console.error('[todos] GET / error:', e.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.get('/count', authenticateToken, async (req, res) => {
  try {
    const d = await collectTodos(req.user, { preview: false });
    res.json({ success: true, data: { total: d.total, urgent: d.urgent, failed: d.failed, available: d.available.length } });
  } catch (e) {
    console.error('[todos] GET /count error:', e.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// 주인·브랜드 본사가 일정표·팀 업무를 볼 매장 고르기 — 자기 매장만(이름·번호)
router.get('/stores', authenticateToken, async (req, res) => {
  try {
    let ids = [];
    if (req.user.role === 'Restaurant Owner') ids = await require('../utils/poOwnerApproval').resolveOwnerRestaurantIds(req.user);
    else if (req.user.role === 'Brand General') ids = await require('../utils/managerBrandScope').restaurantIdsForBrandUser(req.user);
    const rows = ids.length ? await require('../models').Restaurant.findAll({ where: { id: ids }, attributes: ['id', 'name'], order: [['name', 'ASC']] }) : [];
    res.json({ success: true, data: rows.map(r => ({ id: r.id, name: r.name })) });
  } catch (e) {
    console.error('[todos] GET /stores error:', e.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

module.exports = router;
