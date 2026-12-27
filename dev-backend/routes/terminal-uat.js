/**
 * GHL 인증 시험 API — /api/terminal/uat (Fable 설계 .claude/fable-design-20261227-ghl-uat.md §3-7).
 * routes/terminal-payments.js 의 로그인·결제 권한 문 뒤에 붙는다. 여기서 더 보는 것:
 *   매장 접근 + 관리자 역할 + 데모 매장 + 단말기 켜짐(services/terminalUat.isAllowed). 실매장은 언제나 403.
 */
const express = require('express');
const router = express.Router();
const { userCanAccessRestaurant } = require('../middleware/auth');
const { TerminalTransaction } = require('../models');
const svc = require('../services/terminalPayments');
const uat = require('../services/terminalUat');

const forbidden = () => Object.assign(new Error('Certification test is only available for demo restaurants'), { status: 403, code: 'UAT_FORBIDDEN' });

async function assertAllowed(req, rid) {
  if (!(await userCanAccessRestaurant(req.user, rid))) throw forbidden();
  if (!(await uat.isAllowed(req.user, rid, await svc.terminalConfig(rid)))) throw forbidden();
}

const handle = (fn, status = 201) => async (req, res) => {
  try {
    let row = null; let rid;
    if (req.params.id !== undefined) {
      const id = parseInt(req.params.id, 10);
      row = Number.isFinite(id) ? await TerminalTransaction.findByPk(id) : null;
      if (!row || !(await userCanAccessRestaurant(req.user, row.restaurant_id))) {
        return res.status(404).json({ success: false, message: 'Transaction not found' });
      }
      rid = row.restaurant_id;
    } else {
      rid = parseInt(req.method === 'GET' ? req.query.restaurant_id : req.body?.restaurant_id, 10);
      if (!Number.isFinite(rid)) return res.status(400).json({ success: false, message: 'restaurant_id is required' });
    }
    await assertAllowed(req, rid);
    res.status(status).json({ success: true, data: await fn(req.body || {}, { rid, row, user: req.user }) });
  } catch (e) {
    if (e && e.status) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
    console.error('terminal-uat error:', e);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

router.get('/transactions', handle((b, c) => uat.list(c.rid), 200));
router.post('/sale', handle((b, c) => uat.createSale({ restaurantId: c.rid, testCase: b.case, amount: b.amount, product: b.product || null, accountType: b.account_type || null, user: c.user })));
router.post('/preauth', handle((b, c) => uat.createTop({ restaurantId: c.rid, testCase: b.case, command: 'preauth', amount: b.amount, user: c.user })));
router.post('/settlement', handle((b, c) => uat.createTop({ restaurantId: c.rid, testCase: b.case, command: 'settlement', user: c.user })));
router.post('/transactions/:id/query', handle((b, c) => uat.query(c.row, { testCase: b.case, kind: b.kind })));
router.post('/transactions/:id/void', handle((b, c) => uat.voidTxn(c.row, { testCase: b.case })));
router.post('/transactions/:id/reprint', handle((b, c) => uat.reprint(c.row, { testCase: b.case })));
router.post('/transactions/:id/completion', handle((b, c) => uat.completion(c.row, { testCase: b.case, by: b.by })));

module.exports = router;
