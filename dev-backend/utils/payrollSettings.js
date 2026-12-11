/**
 * 매장 급여 설정 — restaurants.operation_settings.attendance.payroll (설계 .claude/fable-design-20261205-payroll.md §5-5).
 * attendance 칸 안에 두어 settingsGuard 가 통째로 지킨다. 읽기 = readPayroll(기본값 채움) · 검사 = cleanPayroll.
 */
const DEFAULT_PAYROLL = Object.freeze({
  sales_channels: ['Grab Food', 'Online Shop'],
  unpaid_meal_breaks: true,
  unpaid_leave_auto: true,
  unpaid_day_divisor: '26',
  ot_multiplier: 1.5,
  staff_can_view_payslip: true,
  admin_user_ids: [],
});

function readPayroll(raw) {
  const p = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = { ...DEFAULT_PAYROLL, ...p };
  out.sales_channels = Array.isArray(out.sales_channels) ? out.sales_channels.filter(s => typeof s === 'string' && s.trim()).slice(0, 4) : [...DEFAULT_PAYROLL.sales_channels];
  out.admin_user_ids = Array.isArray(out.admin_user_ids) ? out.admin_user_ids.map(Number).filter(Number.isInteger) : [];
  out.unpaid_day_divisor = out.unpaid_day_divisor === 'month_days' ? 'month_days' : '26';
  const m = Number(out.ot_multiplier);
  out.ot_multiplier = Number.isFinite(m) && m >= 1 && m <= 5 ? m : 1.5;
  for (const k of ['unpaid_meal_breaks', 'unpaid_leave_auto', 'staff_can_view_payslip']) out[k] = out[k] !== false;
  return out;
}

/** 저장할 값 검사 → { value } | { error:{code,message} } — 바뀐 키만 받는다 */
function cleanPayroll(body, current) {
  const next = { ...readPayroll(current) };
  const err = (message) => ({ error: { code: 'VALIDATION_ERROR', message } });
  if ('sales_channels' in body) {
    const v = body.sales_channels;
    if (!Array.isArray(v) || v.length > 4) return err('sales_channels must be a list of up to 4 names');
    const names = v.map(s => String(s || '').trim()).filter(Boolean);
    if (names.some(s => s.length > 30)) return err('Channel names must be 30 characters or less');
    next.sales_channels = names;
  }
  for (const k of ['unpaid_meal_breaks', 'unpaid_leave_auto', 'staff_can_view_payslip']) {
    if (k in body) { if (typeof body[k] !== 'boolean') return err(`${k} must be true/false`); next[k] = body[k]; }
  }
  if ('unpaid_day_divisor' in body) {
    if (!['26', 'month_days'].includes(String(body.unpaid_day_divisor))) return err('unpaid_day_divisor must be 26 or month_days');
    next.unpaid_day_divisor = String(body.unpaid_day_divisor);
  }
  if ('ot_multiplier' in body) {
    const m = Number(body.ot_multiplier);
    if (!Number.isFinite(m) || m < 1 || m > 5) return err('ot_multiplier must be 1–5');
    next.ot_multiplier = Math.round(m * 100) / 100;
  }
  if ('admin_user_ids' in body) {
    if (!Array.isArray(body.admin_user_ids) || body.admin_user_ids.length > 30) return err('admin_user_ids must be a list');
    next.admin_user_ids = [...new Set(body.admin_user_ids.map(Number).filter(Number.isInteger))];
  }
  return { value: next };
}

module.exports = { DEFAULT_PAYROLL, readPayroll, cleanPayroll };
