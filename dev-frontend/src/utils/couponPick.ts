// POS 쿠폰 칸 — 친 글자로 어느 쿠폰인지 고르기 + 서버 거절 이유를 화면 문구로 (2026-12-11)
// Irene «등록한 쿠폰이 제대로 검색이 안되고 되고» · 운영 매장 기록: 이름·일부를 친 채 «쿠폰 적용» → validate 404 두 번.
// 순서(Fable 판정 2026-12-11): 친 글자 그대로 먼저 서버에 묻고, 서버가 «없음(404)» 일 때만 이 판정을 쓴다.

export interface CouponLike { code?: string | null; name?: string | null }

export type CouponPick =
  | { kind: 'empty' }
  | { kind: 'none' }
  | { kind: 'one'; code: string }
  | { kind: 'many'; count: number };

const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[\s_-]+/g, '');

/**
 * 목록에서 친 글자에 걸리는 쿠폰 판정.
 * - 띄어쓰기·-·_ 를 빼고 비교, 대소문자 무시.
 * - 코드가 똑같은 쿠폰 → 그 하나. 이름이 똑같은 쿠폰이 하나 → 그 하나.
 * - 그 밖엔 코드·이름에 «포함» 되는 쿠폰을 센다(2글자 이상일 때만). 하나면 그 하나, 둘 이상이면 many.
 */
export function pickCoupon(typed: string, coupons: CouponLike[]): CouponPick {
  const q = norm(typed);
  if (!q) return { kind: 'empty' };
  const list = (coupons || []).filter(c => c && c.code);
  const byCode = list.filter(c => norm(c.code) === q);
  if (byCode.length === 1) return { kind: 'one', code: String(byCode[0].code).toUpperCase() };
  const byName = list.filter(c => norm(c.name) === q);
  if (byName.length === 1) return { kind: 'one', code: String(byName[0].code).toUpperCase() };
  if (byCode.length + byName.length > 1) return { kind: 'many', count: byCode.length + byName.length };
  if (q.length < 2) return { kind: 'none' };
  const partial = list.filter(c => norm(c.code).includes(q) || norm(c.name).includes(q));
  if (partial.length === 1) return { kind: 'one', code: String(partial[0].code).toUpperCase() };
  if (partial.length > 1) return { kind: 'many', count: partial.length };
  return { kind: 'none' };
}

export interface CouponErrorText { key: string; fallback: string; values?: Record<string, string | number> }

/** 서버 validate 응답(상태·본문) → 화면 문구 키. 서버 판정 규칙은 그대로, 문구만 나눈다. */
export function couponErrorText(status: number, body: any): CouponErrorText {
  const msg = String((body && (typeof body.error === 'string' ? body.error : body.error?.message)) || '');
  const P = 'pos:couponError.';
  if (status === 404 || /invalid coupon code/i.test(msg)) return { key: P + 'notFound', fallback: 'No coupon with this code. Check the code or pick one from the list.' };
  if (/no longer active/i.test(msg)) return { key: P + 'inactive', fallback: 'This coupon is turned off.' };
  if (/not yet valid/i.test(msg)) return { key: P + 'notYetValid', fallback: 'This coupon has not started yet.' };
  if (/expired/i.test(msg)) return { key: P + 'expired', fallback: 'This coupon has expired.' };
  if (/reached its usage limit/i.test(msg)) return { key: P + 'usageLimit', fallback: 'This coupon has been used up.' };
  if (/already used this coupon/i.test(msg)) return { key: P + 'perUserLimit', fallback: 'This customer has already used this coupon as many times as allowed.' };
  if (/minimum order amount/i.test(msg)) {
    const n = Number(body?.minOrder ?? (msg.match(/([\d.]+)\s*$/) || [])[1]);
    return { key: P + 'minOrder', fallback: 'Order must be at least {{amount}} for this coupon.', values: { amount: Number.isFinite(n) ? n.toFixed(2) : '' } };
  }
  if (/not applicable for/i.test(msg)) return { key: P + 'orderType', fallback: 'This coupon does not apply to this order type.' };
  if (/specific customers only|not available for your account/i.test(msg)) return { key: P + 'customerOnly', fallback: 'This coupon is only for certain customers. Select the customer first.' };
  if (/membership tier/i.test(msg)) return { key: P + 'tierOnly', fallback: 'This coupon is only for certain membership levels.' };
  return { key: P + 'generic', fallback: 'This coupon cannot be used. Please check and try again.' };
}
