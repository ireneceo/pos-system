/**
 * 매장 «오늘의 할 일» API — /api/restaurants/:id/tasks/... (docs/STORE_TASKS_DESIGN.md §8)
 * 실패 본문(message)을 그대로 돌려준다 — 공용 fetchAPI 는 실패 본문을 버린다.
 */
import { getAuthHeaders } from '../../utils/auth';

export type Audience = 'team' | 'shift' | 'person' | 'managers' | 'each';
export type Priority = 'normal' | 'important' | 'urgent';
export interface Shift { id: string; label: string; start: string; end: string }
export interface Person { id: number; name: string; role: string }
export interface StoreTask {
  id: number; title: string; note: string | null; audience: Audience; shift_id: string | null;
  assignee: { id: number; name: string | null } | null; priority: Priority; pos_alert: boolean;
  due_date: string | null; due_time: string | null; status: 'open' | 'done' | 'cancelled' | 'missed'; late: boolean;
  done_at: string | null; done_by: string | null; plan_row_id: number | null; occurrence_date: string | null;
  manual: { id: number; title: string } | null;
  mission: { read: number; total: number; unread?: MissionPerson[]; no_pin?: MissionPerson[] } | null;   // each 만 · 이름은 Board(관리 자격)에서만
}
export interface MissionPerson { id: number; name: string }
export interface MissionChecks { read: (MissionPerson & { at: string })[]; unread: MissionPerson[]; no_pin: MissionPerson[]; total: number }
export interface Manual { id: number; title: string; content: string; attachments: { url: string; originalName: string; size: number; mimeType: string }[] }
export interface OwnerStoreRow { id: number; name?: string; failed?: boolean; checks_done: number; checks_total: number; late_tasks: number; manager_tasks: number; missions: number; unread_people: number }
export interface CopyResult { restaurant_id: number; name: string; plan_id: number; rows: number; to_team: number }
export type RowType = 'task' | 'meal' | 'note' | 'section';
export type LinkKind = 'stock_take' | 'reorder' | 'po_drafts';
export interface PlanRow {
  id?: number; start_time: string | null; end_time: string | null; who: 'shift' | 'team' | 'note'; shift_id: string | null;
  row_type: RowType; title: string; needs_check: boolean; priority: Priority; pos_alert: boolean; link_kind: LinkKind | null;
}
export interface TodayRow extends PlanRow { id: number; check: StoreTask | null }
export interface Plan { id: number; name: string; weekdays: number[]; valid_from: string; valid_to: string | null; is_active: boolean; rows?: PlanRow[] }
export interface Duty { shift_id: string | null; label: string | null; start: string; end: string; user_id: number; name: string }
export interface FloorItem { kind: string; count: number; urgent: number; link: string | null }
export interface TodayData {
  date: string; now: string; tz: string; store_name: string; is_today: boolean; can_manage: boolean;
  shifts: Shift[]; duty: Duty[]; plan: Plan | null; rows: TodayRow[]; tasks: StoreTask[]; floor: FloorItem[];
}
export interface BoardData {
  date: string; today: string; now: string; tz: string; is_today: boolean; shifts: Shift[];
  checks_total: number; checks_done: number; late_tasks: number | null; manager_tasks: number | null;
  unread_people: number | null; missions: StoreTask[];
  not_done: StoreTask[]; tasks: StoreTask[]; prev_date: string; prev_not_done: StoreTask[];
}
export type ClockRow = Pick<PlanRow, 'start_time' | 'end_time' | 'who' | 'shift_id' | 'row_type' | 'title'> & { id: number };
export interface ClockView {
  shifts: { id: string; label: string }[]; now_rows: ClockRow[]; next_rows: ClockRow[];
  tasks: Pick<StoreTask, 'id' | 'title' | 'audience' | 'shift_id' | 'priority' | 'late'>[]; more: number; checks_open: number;
  missions: Pick<StoreTask, 'id' | 'title' | 'note' | 'manual' | 'late'>[];
}
export interface PeopleData { people: Person[]; shifts: Shift[]; tz: string; today: string; can_manage: boolean }
export interface TodoSettings {
  staff_hidden: string[]; manager_hidden: string[];
  kinds: { kind: string; group: string; staff: boolean; manager: boolean }[];
}
export interface ApiResult<T> { ok: boolean; status: number; data: T; message?: string; code?: string }

async function call<T>(url: string, method: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    const ok = res.ok && json?.success === true;
    // 사이드바 «할 일» 숫자를 바로 맞춘다
    if (ok && method !== 'GET') window.dispatchEvent(new Event('refreshBadgeCounts'));
    return { ok, status: res.status, data: json?.data, message: json?.message || json?.error?.message, code: json?.code };
  } catch {
    return { ok: false, status: 0, data: undefined as unknown as T };
  }
}

export const tasksApi = <T = unknown>(storeId: string | number, path: string, method = 'GET', body?: unknown): Promise<ApiResult<T>> =>
  call<T>(`/api/restaurants/${storeId}/tasks${path}`, method, body);
/** 여러 매장 주인 — /api/owner/tasks… · /api/owner/plans/copy */
export const ownerTasksApi = <T = unknown>(path: string, method = 'GET', body?: unknown): Promise<ApiResult<T>> => call<T>(`/api/owner${path}`, method, body);
