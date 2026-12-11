/**
 * routes/payroll-shared.js — 급여 라우트 세 파일(payroll · payroll-docs · payroll-me)이 같이 쓰는 가드·헬퍼.
 * 설계 .claude/fable-design-20261205-payroll.md §6. 가드는 출퇴근의 common(로그인 + 매장 접근 + staff_attendance 모듈) 재사용.
 */
const { requireRole } = require('../middleware/auth');
const { User, StaffPaySetting, PayrollMonth, PayrollLine } = require('../models');
const { common, rid, fail, serverError, loadStore, ADMIN_ROLES, STAFF_ROLES, isActiveUser, requireOwnStaff } = require('./attendance-shared');
const { formatAddress } = require('../utils/formatAddress');

/** 급여 관리자 — 관리자 역할 + 매장 설정 «Payroll 을 열 수 있는 관리자» 가 비어 있지 않으면 그 안의 사람만(System Admin 통과) */
async function payrollGate(req, res, next) {
  try {
    if (req.user.role === 'System Admin') return next();
    const store = await loadStore(rid(req));
    if (!store) return fail(res, 404, 'NOT_FOUND', 'Restaurant not found');
    const allow = store.settings.payroll.admin_user_ids || [];
    if (allow.length && !allow.includes(Number(req.user.id))) return fail(res, 403, 'PAYROLL_FORBIDDEN', 'You are not allowed to open payroll for this store');
    req.payrollStore = store;
    return next();
  } catch (e) { return serverError(res, e, 'payroll gate'); }
}

const payrollAdmin = [...common, requireRole(...ADMIN_ROLES), payrollGate];
const payrollStaff = [...common, requireOwnStaff];

/** 이 매장 직원(활성 여부 무관) — 다른 매장 사람의 급여를 건드리지 않게 */
async function storeStaffUser(restaurantId, userId) {
  const u = await User.findOne({ where: { id: Number(userId), restaurant_id: restaurantId, role: STAFF_ROLES } });
  return u || null;
}

/** 달 행 — 없으면 만든다(동시에 두 번 = UNIQUE 로 하나) */
async function ensureMonth(restaurantId, month, transaction) {
  const found = await PayrollMonth.findOne({ where: { restaurant_id: restaurantId, month }, transaction });
  if (found) return found;
  try {
    return await PayrollMonth.create({ restaurant_id: restaurantId, month, status: 'open' }, { transaction });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') return PayrollMonth.findOne({ where: { restaurant_id: restaurantId, month }, transaction });
    throw e;
  }
}

async function ensureLine(monthRow, userId, transaction) {
  const where = { payroll_month_id: monthRow.id, user_id: Number(userId) };
  const found = await PayrollLine.findOne({ where, transaction });
  if (found) return found;
  try {
    return await PayrollLine.create({ ...where, restaurant_id: monthRow.restaurant_id }, { transaction });
  } catch (e) {
    if (e.name === 'SequelizeUniqueConstraintError') return PayrollLine.findOne({ where, transaction });
    throw e;
  }
}

/** 명세서 회사 칸 — 청구서와 같은 법인 정보, 없으면 매장 이름·주소 */
function companyOf(r) {
  const j = r.toJSON ? r.toJSON() : r;
  const legal = j.legal_name
    ? { address: j.legal_address, address_line_2: j.legal_address_line_2, city: j.legal_city, state: j.legal_state, postal_code: j.legal_postal_code, country: j.legal_country }
    : { address: j.address, address_line_2: j.address_line_2, city: j.city, state: j.state, postal_code: j.postal_code, country: j.country };
  return { name: j.legal_name || j.name, address: formatAddress(legal, 'full'), store_name: j.name };
}

const mask = (v) => (v ? `••••${String(v).slice(-4)}` : null);

module.exports = { payrollAdmin, payrollStaff, storeStaffUser, ensureMonth, ensureLine, companyOf, mask, rid, fail, serverError, loadStore, isActiveUser, StaffPaySetting };
