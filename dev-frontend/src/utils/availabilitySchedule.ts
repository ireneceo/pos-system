/**
 * Menu time-schedule evaluation — browser copy of dev-backend/utils/availabilitySchedule.js.
 * SAME logic (both run the shared case table dev-backend/tests/fixtures/availability-schedule-cases.json).
 * Used by the POS (hooks/usePosSchedule). The mobile menu is evaluated on the server.
 *
 * Store-local time only — the timezone is the restaurant's operationSettings.timeZone,
 * never the browser clock's zone. 2026-12-14.
 */

export type ScheduleChannel = 'mobile' | 'pos';
export type ScheduleApplyTo = 'mobile' | 'pos' | 'both';

export interface ScheduleEntry {
  start_time?: string;            // "HH:MM"
  end_time?: string;              // "HH:MM"; end < start = overnight
  days?: number[];                // JS getDay() 0=Sun; empty/absent = every day
  start_date?: string | null;     // "YYYY-MM-DD" inclusive
  end_date?: string | null;       // "YYYY-MM-DD" inclusive
  display?: 'hide' | 'disable';   // mobile only — how to show when off-schedule
  apply_to?: ScheduleApplyTo;     // where it applies; absent/unknown = 'mobile'
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(now: Date, tz?: string): { date: string; time: string; dow: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz || 'Asia/Kuala_Lumpur',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
    weekday: 'short'
  }).formatToParts(now);
  const m: Record<string, string> = {};
  for (const p of parts) m[p.type] = p.value;
  const hour = (m.hour === '24') ? '00' : m.hour; // some runtimes emit "24" at midnight
  return { date: `${m.year}-${m.month}-${m.day}`, time: `${hour}:${m.minute}`, dow: DOW[m.weekday] };
}

/** Is the schedule currently inside its available window? No schedule → always available. */
export function isWithinSchedule(sched: ScheduleEntry | null | undefined, now: Date, tz?: string): boolean {
  if (!sched) return true;
  const { date, time, dow } = localParts(now, tz);
  if (sched.start_date && date < sched.start_date) return false;
  if (sched.end_date && date > sched.end_date) return false;
  if (Array.isArray(sched.days) && sched.days.length > 0 && !sched.days.includes(dow)) return false;
  const s = sched.start_time, e = sched.end_time;
  if (s && e) {
    const inRange = (s <= e) ? (time >= s && time < e) : (time >= s || time < e);
    if (!inRange) return false;
  }
  return true;
}

/** Does this schedule apply to the channel? apply_to absent/unknown = 'mobile'. */
export function appliesToChannel(sched: ScheduleEntry | null | undefined, channel: ScheduleChannel): boolean {
  if (!sched) return false;
  const a = (sched.apply_to === 'pos' || sched.apply_to === 'both') ? sched.apply_to : 'mobile';
  return a === 'both' || a === channel;
}

/** True when only the daily time window (not day/date) puts `now` outside the schedule. */
export function isOutsideOnlyByTime(sched: ScheduleEntry, now: Date, tz?: string): boolean {
  if (isWithinSchedule(sched, now, tz)) return false;
  if (!sched.start_time || !sched.end_time) return false;
  return isWithinSchedule({ ...sched, start_time: undefined, end_time: undefined }, now, tz);
}
