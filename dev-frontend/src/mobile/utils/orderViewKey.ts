/**
 * 손님 주문 열쇠 (점검 amxwpssvd69-11 · 2026-12-21)
 *
 * 서버는 주문을 만든 응답에만 `view_key` 를 준다. 손님 영수증·추적 화면(GET /api/mobile/order/:id)과
 * 결제 증빙 다시 내기(PATCH …/retry-payment)는 이 열쇠(또는 그 주문의 회원 로그인)가 있어야 열린다.
 * 열쇠는 이 기기 localStorage 에 주문 번호별로 둔다.
 */
import { mobileFetch } from './mobileApi';

const KEYS = 'customerOrderKeys';
const IDS = 'customerOrderIds';

function normId(id: string | number | null | undefined): string | null {
  const s = String(id ?? '').trim().replace(/^ORD/i, '');
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : null;
}

function readKeys(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEYS) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function rememberOrderViewKey(id: string | number, key?: string | null): void {
  const n = normId(id);
  if (!n || !key) return;
  try {
    const keys = readKeys();
    if (keys[n] === key) return;
    keys[n] = key;
    localStorage.setItem(KEYS, JSON.stringify(keys));
  } catch { /* ignore */ }
}

export function getOrderViewKey(id: string | number): string | null {
  const n = normId(id);
  return n ? readKeys()[n] || null : null;
}

/** 새로 만든 주문을 «내 주문» 목록과 열쇠 보관함에 넣는다(비회원 주문 내역·추적 화면용). */
export function rememberGuestOrder(saved: { id: number | string; view_key?: string | null }): void {
  try {
    const ids = JSON.parse(localStorage.getItem(IDS) || '[]');
    if (Array.isArray(ids) && !ids.includes(saved.id)) {
      ids.push(saved.id);
      localStorage.setItem(IDS, JSON.stringify(ids));
    }
  } catch { /* ignore */ }
  rememberOrderViewKey(saved.id, saved.view_key);
}

/** 손님 주문 주소 호출 — 열쇠 머리말 + (로그인했으면) 회원 토큰을 같이 보낸다. */
export function fetchGuestOrder(id: string | number, suffix = '', init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const key = getOrderViewKey(id);
  if (key) headers.set('X-Order-View-Key', key);
  return mobileFetch(`/api/mobile/order/${id}${suffix}`, { ...init, headers });
}
