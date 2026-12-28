/**
 * 직원 출퇴근·휴가 API — /api/restaurants/:id/attendance/...
 * 설계 .claude/fable-design-20261016-staff-attendance.md §3.
 * 실패 본문(code·message)을 그대로 돌려준다 — 공용 fetchAPI 는 실패 본문을 버린다([[reference_fetchapi_drops_error_body]]).
 */
import { getAuthHeaders } from '../../utils/auth';

export interface ApiResult<T = any> {
  ok: boolean;
  status: number;
  data: T;
  code?: string;
  message?: string;
}

export async function attendanceApi<T = any>(
  restaurantId: string | number,
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<ApiResult<T>> {
  const res = await fetch(`/api/restaurants/${restaurantId}/attendance${path}`, {
    method: init.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  let json: any = null;
  try { json = await res.json(); } catch { json = null; }
  return {
    ok: res.ok && json?.success !== false,
    status: res.status,
    data: json?.data,
    code: json?.code || json?.error?.code,
    message: json?.message || json?.error?.message,
  };
}

export interface AttendanceRecord {
  id: number;
  user_id: number;
  user_name: string | null;
  work_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  minutes: number;
  is_open: boolean;
  clock_in_method: 'self' | 'pos_pin' | 'admin';
  clock_out_method: 'self' | 'pos_pin' | 'admin' | null;
  clock_in_network: 'ok' | 'off' | 'override' | null;
  clock_out_network: 'ok' | 'off' | 'override' | null;
  status: 'open' | 'closed' | 'corrected';
  corrected: boolean;
  original_clock_in_at: string | null;
  original_clock_out_at: string | null;
  correction_reason: string | null;
  note: string | null;
  overdue?: boolean;
  // 근무표 연동 — null = 판정 안 함 · 0 = 제시간 · >0 = 지각 분
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  late_minutes?: number | null;
  late_reason_code?: string | null;
  late_reason_text?: string | null;
  // 근무지원(2026-11-29) — null = 집 매장에서 일함
  work_restaurant_id?: number | null;
  work_restaurant_name?: string | null;
  foreign?: boolean;
  home_store?: StoreRef | null;
  // 퇴근 안 찍은 기록·고치기 요청(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md)
  left_open_at?: string | null;
  needs_clock_out?: boolean;
  stale?: boolean;
  long?: boolean;
  pending_request?: PendingFix | null;
  // 근무표와 다름 · 관리자 지각 판정(2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md)
  plan_diff?: PlanDiff | 'flex' | null;
  planned_restaurant_id?: number | null;
  planned_restaurant_name?: string | null;
  late_decided?: 'not_late' | 'late' | null;
  left_early_minutes?: number | null;
  stayed_late_minutes?: number | null;
}

/** 화면에 «근무표와 다름» 으로 보이는 값(서버 utils/workSchedule PLAN_DIFFS · 'flex' 는 꼬리표 없음) */
export const PLAN_DIFFS = ['place', 'time', 'rest', 'holiday', 'leave'] as const;
export type PlanDiff = typeof PLAN_DIFFS[number];
export const isPlanDiff = (k: string | null | undefined): k is PlanDiff => (PLAN_DIFFS as readonly string[]).includes(k || '');

/** 기록 줄에 붙는 대기 중 고치기 요청 */
export interface PendingFix { id: number; requested_clock_in_at: string; requested_clock_out_at: string | null; reason: string; created_at: string; }

/** 직원 «고치기 요청» 한 줄 */
export interface CorrectionRequestRow {
  id: number;
  user_id: number;
  user_name: string | null;
  record_id: number | null;
  work_date: string;
  record_clock_in_at: string | null;
  record_clock_out_at: string | null;
  requested_clock_in_at: string;
  requested_clock_out_at: string | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decided_at: string | null;
  decision_note: string | null;
  applied_clock_in_at: string | null;
  applied_clock_out_at: string | null;
  created_at: string;
  /** Time Clock 에서 보낸 요청(2026-12-28) — null = 본인 로그인으로 직접 쓴 글 */
  reason_code?: string | null;
  source?: 'tablet' | null;
  work_restaurant_id?: number | null;
  work_restaurant_name?: string | null;
  /** 대기 요청 — 그 기록의 지금 값(요청 뒤 퇴근했을 수 있음) */
  current_clock_in_at?: string | null;
  current_clock_out_at?: string | null;
}

/** Time Clock 사유 단추 — 서버 utils/attendanceCorrection FIX_REASONS 와 같은 코드 */
export const FIX_REASONS = ['forgot', 'device', 'away', 'other'] as const;
export type FixReason = typeof FIX_REASONS[number];
/** /clock 에 같이 보내는 «실제는 이 시각» */
export interface ClockClaim { at: string; reason_code: FixReason; }
/** /pin-lookup 의 fix — 퇴근 안 찍은 기록 · 대기 수 · 최근 반려 */
export interface PinFix {
  unclosed: { id: number; work_date: string; clock_in_at: string; scheduled_end_at: string | null }[];
  pending: number;
  rejected: { work_date: string; note: string | null } | null;
}
/** 요청 사유 글 — 단추로 고른 것은 번역, 직접 쓴 것은 그대로 */
export function fixReasonText(t: (k: string, d?: any) => string, q: { reason: string; reason_code?: string | null }): string {
  return q.reason_code ? t(`clockFix.reasons.${q.reason_code}`, q.reason) : q.reason;
}

/** 매장 이름표 {id,name} */
export interface StoreRef { id: number; name: string | null; }

export interface LeaveTypeRow {
  id: number;
  code: string;
  name: string;
  is_paid: boolean;
  default_days: string | number | null;
  requires_approval: boolean;
  color: string | null;
  is_active: boolean;
}

export interface LeaveRequestRow {
  id: number;
  user_id: number;
  user_name: string | null;
  leave_type_id: number;
  leave_type: { id: number; name: string; color: string | null; is_paid: boolean } | null;
  start_date: string;
  end_date: string;
  half_day: 'am' | 'pm' | null;
  days: number;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decision_note: string | null;
  created_at: string;
}

export interface LeaveBalance {
  leave_type_id: number;
  name: string;
  color: string | null;
  is_paid: boolean;
  is_active: boolean;
  entitled: number | null;
  entitlement_source: 'staff' | 'type_default' | 'untracked';
  used: number;
  pending: number;
  remaining: number | null;
}

export interface StaffProfile {
  user_id: number;
  name: string;
  role: string;
  has_pin: boolean;
  rest_days: number[];
  joined_at: string | null;
  shift_times?: Record<string, { start: string; end: string }[]>;
}

/** 분 → «7h 30m» */
export function formatMinutes(min: number): string {
  const m = Math.max(0, Math.round(min || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h}h ${String(r).padStart(2, '0')}m` : `${r}m`;
}

/** 'YYYY-MM-DD' 기간 표시 */
export function formatPeriod(r: { start_date: string; end_date: string; half_day?: string | null }): string {
  const base = r.start_date === r.end_date ? r.start_date : `${r.start_date} – ${r.end_date}`;
  return r.half_day ? `${base} (${r.half_day.toUpperCase()})` : base;
}

/** 매장 타임존의 오늘 'YYYY-MM-DD' */
export function todayIn(timeZone?: string | null): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: timeZone || 'Asia/Kuala_Lumpur' });
}

/** 매장 타임존 기준 'YYYY-MM-DDTHH:mm' (datetime-local 입력 값) */
export function toLocalInput(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t: string) => parts.find(p => p.type === t)?.value || '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

/** 매장 타임존의 'YYYY-MM-DDTHH:mm' → UTC ISO (저장용) */
export function fromLocalInput(local: string, timeZone?: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local || '');
  if (!m) return null;
  const tz = timeZone || 'Asia/Kuala_Lumpur';
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // 그 순간의 매장 시계와 원하는 시계의 차이만큼 보정(서머타임 없는 지역 기준 1회 보정이면 충분, 2회로 안전하게)
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const shown = toLocalInput(new Date(t).toISOString(), tz);
    const sm = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(shown)!;
    const shownUtc = Date.UTC(+sm[1], +sm[2] - 1, +sm[3], +sm[4], +sm[5]);
    t += guess - shownUtc;
  }
  return new Date(t).toISOString();
}

export const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

// ───────── 근무표 연동 (2026-11-28 · .claude/fable-design-20261128-attendance-roster.md) ─────────

export interface Segment { start: string; end: string; start_at?: string; end_at?: string; matched?: boolean; date?: string; place_id?: number | null;
  /** 근무 이름 id(매장 shift_presets) · label·duty 는 서버가 붙여 줌(보드 2026-11-29) */
  shift?: string; label?: string; duty?: string; }

/** 매장 «Shift rules» — 근무 이름 · 식사 · 메모 (operation_settings.attendance) */
export interface ShiftPreset { id?: string; label: string; start: string; end: string; duty?: string; }
export interface MealBreak { from: string; to: string; minutes: number; }
/** 사람의 주간 계획 시간(서버 weekTotals — 화면은 계산하지 않음) */
export interface WeekTotals { work_days: number; gross_minutes: number; net_minutes: number; unset_days: number; }
export type StoreHours = Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', { closed: boolean; open: string | null; close: string | null }>;

/** 분 → «57.5 h» (소수 한 자리 · 0 은 떼기) */
export function hoursText(min: number): string {
  const h = Math.round((min / 60) * 10) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

/** 서버가 정한 하루(utils/workSchedule.resolveDay) — 화면은 따로 계산하지 않는다 */
export interface ScheduleDay {
  date: string;
  kind: 'work' | 'rest' | 'holiday' | 'leave';
  source: 'weekly' | 'override' | 'holiday' | 'leave';
  segments: Segment[];
  leave: { id: number; type: string | null; color: string | null; half_day: string | null } | null;
  override: { id: number; note: string | null; is_off: boolean; work_restaurant_id?: number | null } | null;
  holiday: { name: string; kind: string } | null;
  base_kind?: string;
  /** 그 날 일하는 다른 매장(근무지원) — null = 이 매장 */
  place?: StoreRef | null;
}

/** 다른 매장에서 이 매장으로 오는 지원(읽기만) — 오지 않는 날은 null */
export interface SupportInRow {
  user_id: number;
  name: string;
  home_store: StoreRef | null;
  days: ({ date: string; segments: Segment[]; note: string | null } | null)[];
}

/** 오늘 이 매장에 지원 온 직원(/live.support_in) */
export interface SupportLiveRow {
  user_id: number;
  name: string;
  home_store: StoreRef | null;
  segments: Segment[];
  state: 'upcoming' | 'due' | 'not_in' | 'missed' | 'working' | 'done' | 'no_time';
  late_by: number | null;
  open: { id: number; clock_in_at: string } | null;
}

export type ShiftTimes = Record<string, Segment[]>;

export interface ScheduleStaff {
  user_id: number;
  name: string;
  role: string;
  rest_days: number[];
  shift_times: ShiftTimes;
  /** 주간 근무지(요일 → 매장 id · 2026-12-19) — 없으면 집 매장 */
  shift_places?: Record<string, number>;
  days: ScheduleDay[];
  week?: WeekTotals;
  /** 유연 근무 — 지각을 세지 않음(2026-12-26) */
  flex_hours?: boolean;
}

/** 오늘 근무(me/status · pin-lookup 의 shift) */
export interface ShiftInfo {
  date: string;
  kind: ScheduleDay['kind'];
  segments: Segment[];
  leave: ScheduleDay['leave'];
  next: Segment | null;
  late_now_minutes: number | null;
  /** 지금 찍으면 «근무표와 다름» 인가(2026-12-26) */
  diff_now?: PlanDiff | 'flex' | null;
  can_notify_late: boolean;
  grace: number;
  place_id?: number | null;
}

export interface LateNotice {
  id: number;
  work_date: string;
  shift_start: string;
  expected_at: string | null;
  reason_code: string | null;
  reason_text: string | null;
}

export const LATE_REASONS = ['traffic', 'transport', 'health', 'family', 'schedule_change', 'other'] as const;
export type LateReason = typeof LATE_REASONS[number];

/** [{10:00,18:00},{…}] → «10:00–18:00 · 19:00–22:00» */
export function formatSegments(segs: Segment[] | null | undefined): string {
  return (segs || []).map(s => `${s.start}–${s.end}`).join(' · ');
}

/** 'YYYY-MM-DD' + n일 */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' 의 요일 0=일 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** 'HH:MM' + 분 → 'HH:MM' (하루를 넘으면 돌아감) */
export function addMinutesHHMM(hhmm: string, min: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const v = (((h * 60 + m + min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}

/** 실제 시각 → 매장 시계 'HH:MM'(24시간 · time 입력 값) */
export function hhmmIn(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

/** 'HH:MM' → «9:40 AM» */
export function clock12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** 'HH:MM' 을 5분 단위로 내림 */
export function floor5(hhmm: string): string {
  return addMinutesHHMM(hhmm, -(Number(hhmm.slice(3, 5)) % 5));
}

/** 매장 시계의 그 시각 중 nowIso 보다 앞이면서 가장 가까운 것(오늘 그 시각이 아직이면 어제) → ISO */
export function timeBefore(nowIso: string, hhmm: string, timeZone?: string | null): string | null {
  const day = toLocalInput(nowIso, timeZone).slice(0, 10);
  const at = fromLocalInput(`${day}T${hhmm}`, timeZone);
  return at && at < nowIso ? at : fromLocalInput(`${addDays(day, -1)}T${hhmm}`, timeZone);
}

/** 매장 시계의 그 시각 중 baseIso 뒤로 처음 오는 것(자정 넘김) → ISO */
export function timeAfter(baseIso: string, hhmm: string, timeZone?: string | null): string | null {
  const base = new Date(baseIso).toISOString();
  const day = toLocalInput(base, timeZone).slice(0, 10);
  const at = fromLocalInput(`${day}T${hhmm}`, timeZone);
  return at && at > base ? at : fromLocalInput(`${addDays(day, 1)}T${hhmm}`, timeZone);
}

/** 근무 하루 → 한 줄 글 (오늘 줄 · My schedule 공용) */
export function dayText(t: (k: string, d?: any, o?: any) => string, d: { kind: string; segments: { start: string; end: string }[]; leave?: { type: string | null } | null }): string {
  if (d.kind === 'leave') return t('my.onLeave', 'On leave ({{type}})', { type: d.leave?.type || '' });
  if (d.kind === 'holiday') return t('my.storeHoliday', 'Store holiday');
  if (d.kind === 'rest') return t('my.restDay', 'Rest day');
  if (!d.segments.length) return t('my.hoursNotSet', 'Working · hours not set');
  return formatSegments(d.segments);
}

/** 'YYYY-MM-DD' → «Tue 2 Dec» (번역 키 weekday.* · month.*) */
export function dayLabel(t: (k: string, d?: any) => string, date: string): string {
  const wd = WEEKDAY_KEYS[weekdayOf(date)];
  return `${t(`weekday.${wd}`, wd)} ${Number(date.slice(8, 10))} ${t(`month.${Number(date.slice(5, 7))}`, date.slice(5, 7))}`;
}

/**
 * 지금 찍으면 늦은 분(0 = 안 늦음) — My Attendance · Time Clock 공용. 서버가 준 late_now_minutes 그대로(화면이 따로 계산 안 함).
 * 늦었으면 사유를 하나 고르기 전에는 출근 버튼을 막는다(D3 — 서버는 막지 않음).
 */
export function lateNowMinutes(shift: ShiftInfo | null | undefined, isOpen: boolean): number {
  return !isOpen && shift?.late_now_minutes != null && shift.late_now_minutes > 0 ? shift.late_now_minutes : 0;
}
export function clockInBlockedByReason(shift: ShiftInfo | null | undefined, isOpen: boolean, reason: string | null): boolean {
  return lateNowMinutes(shift, isOpen) > 0 && !reason;
}
