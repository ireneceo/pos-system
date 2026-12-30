/**
 * 발주 승인자를 부르는 말 (2026-12-30 Fable 설계 brand-po-approval §3-6)
 *   매장 발주 = 오너 · 브랜드 발주 = 브랜드 제너럴. 번역 키에 «…Brand» 짝이 있는 문장만 이 함수로 고른다.
 */
export const approverKey = (key: string, entityType?: string | null): string =>
  entityType === 'brand' ? `${key}Brand` : key;

/** 발주 행이 없는 자리(정기 발주 만들기 창 등) — 지금 로그인한 역할로 구매자 종류를 안다. */
export const buyerTypeOfRole = (role?: string | null): 'brand' | 'restaurant' =>
  role === 'Brand General' || role === 'Brand Manager' ? 'brand' : 'restaurant';
