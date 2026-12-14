/**
 * 온라인 주문 주소 검사 (2026-12-14 · supplier_products.order_url)
 * 화면이 이 값을 링크(href)로 그대로 연다 — javascript:·data: 같은 주소가 들어가면 누르는 순간 스크립트가 돈다.
 * 그래서 http/https 만 받는다. 앞에 아무것도 없으면 https:// 를 붙인다(«www.makcik.com/…» 그대로 붙여 넣는 경우).
 * 돌려주는 값: { value: string|null } 또는 { error }. 빈 값 = null(지우기).
 */
const MAX = 1000;
function normalizeOrderUrl(raw) {
  if (raw === undefined) return { skip: true };
  if (raw === null) return { value: null };
  let s = String(raw).trim();
  if (!s) return { value: null };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch (_) { return { error: 'order_url must be a valid web address (https://…)' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'order_url must start with http:// or https://' };
  if (!u.hostname || !u.hostname.includes('.')) return { error: 'order_url must be a valid web address (https://…)' };
  const out = u.toString();
  if (out.length > MAX) return { error: `order_url must be ${MAX} characters or fewer` };
  return { value: out };
}
module.exports = { normalizeOrderUrl };
