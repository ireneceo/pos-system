/**
 * GHL 인증 시험(UAT) — 스크립트 케이스를 번호와 함께 단말기에 보낸다 (Fable 설계 .claude/fable-design-20261227-ghl-uat.md).
 *
 * 계산대 제품 기능이 아니다: 데모 매장 + 단말기 켜짐 + 관리자만. 승인된 것 다시 조회 · 취소된 것 다시 취소 ·
 * 선승인/매입 · 정산은 캐셔가 쓸 일이 없어 결제창에 넣지 않는다.
 * 케이스 번호는 device_label 머리 `uat#<번호> ` 에 남는다(표 칸 추가 없음). 상태 전이는 terminalPayments.applyResponse 한 곳.
 */
const { Op } = require('sequelize');
const ecr = require('../utils/ghlEcr');
const { TerminalTransaction, Restaurant } = require('../models');
const svc = require('./terminalPayments');

const CASES = Object.freeze(['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '5.3', '5.4', '5.5',
  '6.1', '7.1', '7.2', '8.1', '8.2', '8.3', '8.4', '8.5', '9.1']);
const ROLES = ['System Admin', 'Restaurant Admin'];
const MAX_AMOUNT = 10;
const ANY_STATUS = ['approved', 'declined', 'cancelled', 'pending', 'timeout', 'comm_error', 'recovering', 'not_found', 'voided', 'manual'];

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

/** 시험 화면을 열 수 있는가 — 실매장(is_demo 아님)은 언제나 false. 매장 접근은 라우트가 먼저 확인한다. */
async function isAllowed(user, restaurantId, cfg) {
  if (!user || !ROLES.includes(user.role) || !cfg.enabled) return false;
  const r = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'is_demo'] });
  return !!(r && r.is_demo);
}

function labelOf(testCase) {
  const c = String(testCase || '');
  if (!CASES.includes(c)) throw err(400, 'BAD_CASE', 'Unknown test case');
  return `uat#${c} `;
}
const isUatRow = (row) => String(row.device_label || '').startsWith('uat#');

/** 시험 도구는 시험 행만 다룬다 — 실제 주문에 붙은 결제는 건드리지 않는다. */
function assertUatParent(row, command) {
  if (!isUatRow(row)) throw err(404, 'NOT_FOUND', 'Transaction not found');
  if (row.order_id) throw err(409, 'HAS_ORDER', 'This payment belongs to an order');
  if (row.command !== command) throw err(409, 'BAD_STATE', `Not a ${command} transaction`);
}

function checkAmount(amount) {
  const n = Number(amount);
  if (!(n > 0)) throw err(400, 'BAD_AMOUNT', 'Invalid amount');
  if (n > MAX_AMOUNT) throw err(400, 'AMOUNT_LIMIT', `Test amount is limited to ${MAX_AMOUNT}.00`);
}

function createSale({ restaurantId, testCase, amount, product, accountType, user }) {
  const deviceLabel = labelOf(testCase);
  checkAmount(amount);
  if (accountType && !ecr.ACCOUNT_TYPE[accountType]) throw err(400, 'BAD_ACCOUNT_TYPE', 'Unknown account type');
  return svc.createSale({ restaurantId, orderId: null, amount, user, deviceLabel, product, accountType });
}

/** 부모 없는 시험 거래(선승인·정산) 1건. */
async function createTop({ restaurantId, testCase, command, amount, user }) {
  const label = labelOf(testCase);
  const cfg = await svc.terminalConfig(restaurantId);
  if (!cfg.enabled) throw err(409, 'TERMINAL_DISABLED', 'Card terminal is not set up for this restaurant');
  let amt = null;
  if (command === 'preauth') {
    checkAmount(amount);
    try { amt = (Number(ecr.toCents(amount)) / 100).toFixed(2); } catch { throw err(400, 'BAD_AMOUNT', 'Invalid amount'); }
  }
  const row = await TerminalTransaction.create({
    restaurant_id: restaurantId, command, amount: amt, status: 'created', device_label: label,
    cashier_id: user?.id || null, cashier_name: (user?.full_name || user?.username || '').slice(0, 150) || null,
  });
  const inv = command === 'preauth' ? `PH${restaurantId}A${row.id}` : null;
  const req = ecr.bufToHex(command === 'preauth' ? ecr.preauthRequest({ amount: amt, ecrInvoiceNo: inv }) : ecr.settlementRequest());
  await row.update({ ecr_invoice_no: inv, request_hex: req, status: 'sent', sent_at: new Date() });
  return svc.job(row, cfg, req);
}

async function query(parent, { testCase, kind }) {
  const label = labelOf(testCase);
  assertUatParent(parent, 'sale');
  if (kind === 'inquiry') return svc.createChild(parent, 'inquiry', ANY_STATUS, ecr.inquiryRequest, null, label);
  return svc.createChild(parent, 'check_status', ANY_STATUS, ecr.checkStatusRequest, null, label);
}

async function voidTxn(parent, { testCase }) {
  const label = labelOf(testCase);
  assertUatParent(parent, 'sale');
  return svc.createChild(parent, 'void', [...svc.VOIDABLE, 'voided'], ecr.voidRequest, null, label);
}

async function reprint(parent, { testCase }) {
  const label = labelOf(testCase);
  assertUatParent(parent, 'sale');
  return svc.recover(parent, null, label);
}

async function completion(parent, { testCase, by }) {
  const label = labelOf(testCase);
  assertUatParent(parent, 'preauth');
  const done = await TerminalTransaction.count({ where: { parent_id: parent.id, command: 'completion', status: 'approved' } });
  if (done) throw err(409, 'ALREADY_COMPLETED', 'This authorisation is already completed');
  const byCode = by === 'approval_code';
  if (byCode && !parent.approval_code) throw err(409, 'NO_APPROVAL_CODE', 'The authorisation has no approval code');
  if (!byCode && !parent.txn_ref) throw err(409, 'NO_TXN_REF', 'The authorisation has no transaction reference');
  return svc.createChild(parent, 'completion', ['approved'],
    (p) => ecr.completionRequest(byCode ? { amount: p.amount, approvalCode: p.approvalCode } : { amount: p.amount, txnRef: p.txnRef }), null, label);
}

/** 최근 7일 시험 행(자식도 자기 케이스 번호를 갖는다). */
async function list(restaurantId) {
  const rows = await TerminalTransaction.findAll({
    where: { restaurant_id: restaurantId, device_label: { [Op.like]: 'uat#%' }, created_at: { [Op.gte]: new Date(Date.now() - 7 * 86400000) } },
    order: [['id', 'ASC']], limit: 1000,
  });
  return rows.map((r) => ({ ...svc.publicRow(r), test_case: String(r.device_label).slice(4).trim() }));
}

module.exports = { CASES, isAllowed, createSale, createTop, query, voidTxn, reprint, completion, list };
