/**
 * 급여 API — /api/restaurants/:id/payroll/... (설계 .claude/fable-design-20261205-payroll.md §6).
 * 금액 계산은 서버(utils/payrollCalc) 한 곳 — 화면은 받은 숫자를 보여 주기만 한다.
 * 실패 본문(code·message·issues)을 그대로 돌려준다(공용 fetchAPI 는 실패 본문을 버림).
 */
import { getAuthHeaders } from '../../../utils/auth';
import { formatCurrency } from '../../../utils/currency';

export interface PayrollResult<T = any> { ok: boolean; status: number; data: T; code?: string; message?: string; issues?: PayrollIssue[]; }

export async function payrollApi<T = any>(restaurantId: string | number, path: string, init: { method?: string; body?: unknown } = {}): Promise<PayrollResult<T>> {
  const res = await fetch(`/api/restaurants/${restaurantId}/payroll${path}`, {
    method: init.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return { ok: res.ok && json?.success !== false, status: res.status, data: json?.data, code: json?.code, message: json?.message, issues: json?.issues };
}

/** 금액 표시 — 저장 MYR · 표시 RM (매장 통화) */
export const money = (v: number | string | null | undefined, currency = 'MYR') => (v == null || v === '' ? '—' : formatCurrency(Number(v), currency));
/** 표 안 숫자(통화 글자 없이) — 1,234.50 */
const NUM2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (v: number | string | null | undefined) => (v == null || v === '' ? '—' : NUM2.format(Number(v)));

export type IssueCode = 'OPEN_RECORDS' | 'PENDING_LEAVE' | 'SALES_REQUIRED' | 'NEGATIVE_NET' | 'ABSENT_DAYS' | 'STAFF_SAYS_WRONG' | 'SUGGESTIONS' | 'NOT_ON_PAYROLL' | 'PENDING_CORRECTIONS' | 'LONG_RECORDS';
export interface PayrollIssue { level: 'red' | 'yellow'; code: IssueCode; user_id?: number; name?: string; count?: number; dates?: string[]; note?: string; people?: { id: number; name: string }[]; }

export interface Facts {
  worked_minutes: number; gross_minutes: number; meal_minutes: number; work_days: number;
  late_count: number; late_minutes: number; open_count: number; open_dates: string[];
  paid_leave_days: number; unpaid_leave_half_days: number; paid_leave_planned_minutes: number;
  absent_days: number; absent_dates: string[]; ot_minutes: number; ot_days: number;
  rest_work_days: number; rest_work_minutes: number; support_minutes: number; corrected_count: number;
  days?: DayRow[];
}
export interface DayRow {
  date: string; kind: string; planned_minutes: number | null; segments: { start: string; end: string }[];
  worked_minutes: number; meal_minutes: number; flags: string[];
  leave?: { name: string | null; half_day: string | null; paid: boolean };
  records: { id: number; clock_in_at: string; clock_out_at: string | null; late_minutes: number | null; corrected: boolean; work_restaurant_id: number | null }[];
}
export interface PayItem { id?: number; kind: 'earning' | 'deduction'; code: string | null; label: string | null; amount: number; source?: string; note?: string | null; }
export interface PaymentRow { id: number; kind: 'advance' | 'payment'; amount: number; item_date: string | null; method: string | null; note: string | null; created_at: string; }
export interface Suggestion { code: 'overtime' | 'absence' | 'paid_leave'; kind: 'earning' | 'deduction'; minutes?: number; days?: number; dates?: string[]; amount: number; }

export interface PersonLine {
  user_id: number; name: string; role: string; position: string | null;
  pay_type: 'monthly' | 'hourly'; monthly_amount: number; hourly_rate: number; incentive_pct: number;
  facts: Facts;
  base: number; incentive: number; unpaid_leave: number; adds: number; subs: number; adjustments: number;
  statutory_ee: number; statutory_er: number; earnings_total: number; deductions_total: number; net: number;
  blockers: string[]; items: PayItem[]; statutory: Record<string, number>; suggestions: Suggestion[]; payments: PaymentRow[];
  advances_total: number; payments_total: number; balance_before: number; balance_after: number;
  pay_options: { full: number; settle: number };
  staff_confirm: 'ok' | 'issue' | null; staff_confirm_note: string | null; changed_after_finalize: boolean;
}
export interface SalesRow { key: string; label: string; amount: number | null; source: 'system' | 'manual'; }
export interface PayrollSettings {
  sales_channels: string[]; unpaid_meal_breaks: boolean; unpaid_leave_auto: boolean; unpaid_day_divisor: '26' | 'month_days';
  ot_multiplier: number; staff_can_view_payslip: boolean; admin_user_ids: number[];
}
export interface MonthView {
  month: string; from: string; to: string; status: 'open' | 'finalized'; month_ended: boolean;
  issue_date: string | null; finalized_at: string | null; reopen_log: { at: string; reason: string }[];
  sales: { rows: SalesRow[]; total: number | null; system_shop: number };
  people: PersonLine[]; not_on_payroll: { id: number; name: string; role: string }[];
  issues: PayrollIssue[]; red_count: number; yellow_count: number;
  changed_after_finalize: { user_id: number; name: string }[];
  totals: { net: number; paid: number; monthly_count: number; hourly_count: number };
  settings: PayrollSettings; time_zone: string;
}
export interface PayStaff {
  user_id: number; name: string; role: string; position: string | null; is_active_user: boolean; on_payroll: boolean;
  pay_type: 'monthly' | 'hourly' | null; monthly_amount: number | null; hourly_rate: number | null; incentive_pct: number; opening_balance: number;
  statutory_defaults: Record<string, number>; id_number: string | null; epf_number: string | null; tax_number: string | null;
  bank_name: string | null; bank_account_number: string | null; bank_account_holder: string | null;
}

export const STAT_EE = ['epf_ee', 'socso_ee', 'eis_ee', 'pcb'] as const;
export const STAT_ER = ['epf_er', 'socso_er', 'eis_er', 'hrdf'] as const;

/** 'YYYY-MM' ± n 달 */
export function addMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
/** 'YYYY-MM' → «Nov 2026» (날짜 계산 없이 이름만) */
export function monthLabel(month: string, lang = 'en'): string {
  const [y, m] = month.split('-').map(Number);
  try { return new Intl.DateTimeFormat(lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15))); } catch { return month; }
}
/** 'YYYY-MM-DD' → «5 Dec 2026» (날짜 계산 없이 이름만 — 브라우저 시계와 무관) */
export function dateLabel(date: string | null | undefined, lang = 'en'): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return date || '';
  const [y, m, d] = date.split('-').map(Number);
  try { return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d, 12))); } catch { return date; }
}
/** 분 → «176 h 30 m» */
export function hoursText(min: number): string {
  const m = Math.max(0, Math.round(min || 0));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
}
