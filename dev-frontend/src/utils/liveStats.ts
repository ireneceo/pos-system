/**
 * 통계 화면 자동 갱신의 순수 부분 (2026-12-28 Irene «숫자들이 왜 실시간으로 안 바뀌고 리프레시를 해야 해?»).
 * 타이머·화면 복귀는 hooks/useLiveStats, 여기는 «무엇을 어떻게 합치나» 만.
 */
import { shiftDateKey } from './orderLocalTime';

/** 통계 화면을 다시 읽는 간격 */
export const LIVE_STATS_MS = 30_000;
/** 화면 하나가 여러 가지를 한꺼번에 읽는 대시보드 */
export const LIVE_DASHBOARD_MS = 60_000;
/** 주문 목록으로 계산하는 화면 — 지난 날짜 주문의 정정까지 받으려고 전체를 다시 읽는 간격 */
export const FULL_RELOAD_MS = 10 * 60_000;

/**
 * 다음 갱신까지 기다릴 시간. 한 번 읽는 데 오래 걸리면 그만큼 뜸하게 — 갱신에 쓰는 시간이 전체의 1/20 을 넘지 않는다.
 */
export const nextDelay = (baseMs: number, tookMs: number): number => Math.max(baseMs, Math.min(tookMs * 20, FULL_RELOAD_MS));

/**
 * 자동 갱신 때 쓰는 fetch — 서버가 잠깐 못 주면(5xx·429·401) 던진다. 부른 쪽은 화면의 숫자를 그대로 둔다
 * (0 으로 덮지 않는다). 권한 없음(403) 같은 답은 처음 열 때와 똑같이 넘긴다.
 */
export const strictFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input as any, init);
  if (res.status >= 500 || res.status === 429 || res.status === 401) throw new Error(`live refresh: ${res.status}`);
  return res;
};

/** quiet(자동 갱신)이면 strictFetch, 아니면 보통 fetch */
export const fetchFor = (quiet?: boolean): typeof fetch => (quiet ? strictFetch : ((input: any, init?: any) => fetch(input, init)) as typeof fetch);

/**
 * 자동 갱신이 다시 받을 «최근 주문» 창. 서버는 날짜를 UTC 로 자르므로(🔒 orders-crud) 앞뒤 하루를 넓힌다 —
 * 어떤 시간대 매장의 «오늘» 도 들어온다.
 */
export const recentWindow = (now: Date = new Date()): { start_date: string; end_date: string } => {
  const utcToday = now.toISOString().slice(0, 10);
  return { start_date: shiftDateKey(utcToday, -1), end_date: shiftDateKey(utcToday, 1) };
};

const stamp = (o: any): string => `${o?.id}|${o?.updatedAt || o?.updated_at || ''}|${o?.status || ''}|${o?.payment_status || ''}|${o?.total_amount ?? ''}`;

/**
 * 가진 주문에서 창(start_date 0시 UTC 이후)을 새로 받은 것으로 갈아 끼운다 — 그 사이 지워진 주문도 빠진다.
 * 달라진 것이 없으면 prev 를 그대로 돌려줘 다시 그리지 않는다.
 */
export function replaceRecentOrders<T extends { id: any; createdAt?: any }>(prev: T[], fresh: T[], startDate: string): T[] {
  const from = Date.parse(`${startDate}T00:00:00Z`);
  const freshIds = new Set(fresh.map(o => String(o.id)));
  const inWindow = (o: T) => Date.parse(o.createdAt as any) >= from;
  const prevRecent = prev.filter(o => inWindow(o) || freshIds.has(String(o.id)));
  const a = prevRecent.map(stamp).sort();
  const b = fresh.map(stamp).sort();
  if (a.length === b.length && a.every((v, i) => v === b[i])) return prev;
  return [...fresh, ...prev.filter(o => !inWindow(o) && !freshIds.has(String(o.id)))];
}

/** 어느 시간대로 봐도 이미 끝난 기간인가 — 끝난 기간의 숫자는 다시 읽지 않는다 */
export const isPastPeriod = (end: string, now: Date = new Date()): boolean => !!end && end < recentWindow(now).start_date;

/** 볼 수 있는 매장(또는 고른 매장 하나)의 최근 주문만 받는다. 실패하면 던진다 */
export async function fetchRecentOrders(token: string | null, restaurantId?: string | number): Promise<{ orders: any[]; from: string }> {
  const w = recentWindow();
  const res = await strictFetch(
    `/api/orders?start_date=${w.start_date}&end_date=${w.end_date}&limit=0${restaurantId ? `&restaurant_id=${restaurantId}` : ''}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const json = await res.json();
  if (!res.ok) throw new Error(`live refresh: ${res.status}`);
  return { orders: Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [], from: w.start_date };
}
