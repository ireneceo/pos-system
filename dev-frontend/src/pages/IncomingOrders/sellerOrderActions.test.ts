import { sellerOrderActions, sellerOrderButtons, sellerOrderAlerts, sellerOrderAccent, sellerPaymentTag, SellerActionRow } from './sellerOrderActions';

const ids = (xs: { id: string }[]) => xs.map(x => x.id);
const prim = (row: SellerActionRow) => sellerOrderActions(row).primary?.id ?? null;

describe('sellerOrderActions — primary 고르는 순서 (설계 §3-1 1~9)', () => {
  test('1 새 주문 → Confirm', () => expect(prim({ status: 'submitted' })).toBe('confirm'));
  test('1 오너 승인 대기(pending_approval + hold) → 없음', () =>
    expect(prim({ status: 'pending_approval', seller_hold: { cause: 'seller_raise' } })).toBeNull());
  test('2 확정 + 서비스 전용 → Mark complete', () => expect(prim({ status: 'confirmed', is_service_only: true })).toBe('complete'));
  test('3 확정 → Ship', () => expect(prim({ status: 'confirmed' })).toBe('ship'));
  test('4 구매자가 먼저 받음 + 미출고 → Record dispatch', () => {
    expect(prim({ status: 'received' })).toBe('recordDispatch');
    expect(prim({ status: 'partial_received' })).toBe('recordDispatch');
  });
  test('4 서비스 전용은 출고 기록 없음', () => expect(prim({ status: 'received', is_service_only: true })).toBeNull());
  test('5 일부만 보냄 → Ship remaining', () => expect(prim({ status: 'shipped', shipped_at: '2026-11-01', unshipped_count: 2 })).toBe('shipRemaining'));
  test('6 배송 중 + 남은 것 없음 → Delivered', () => expect(prim({ status: 'shipped', shipped_at: '2026-11-01', unshipped_count: 0 })).toBe('deliver'));
  test('7 반품 신청 → Review return', () => expect(prim({ status: 'received', shipped_at: 'x', pending_return_count: 1 })).toBe('reviewReturn'));
  test('7-1 부족 신고 확인 대기 → Review shortage (반품보다 먼저) · 처리 끝나면 없음', () => {
    expect(prim({ status: 'received', shipped_at: 'x', pending_return_count: 1, short_claim: { state: 'open', lines: [1] } })).toBe('reviewShort');
    expect(prim({ status: 'received', shipped_at: 'x', short_claim: { state: 'accepted' } })).toBeNull();
    const un = sellerOrderActions({ status: 'received', short_claim: { state: 'open' } });   // 출고 기록 전 — 신고 확인이 먼저, 출고 기록은 ⋯
    expect([un.primary?.id, ids(un.more).includes('recordDispatch')]).toEqual(['reviewShort', true]);
    expect(sellerOrderAlerts({ status: 'received', shipped_at: 'x', short_claim: { state: 'open', lines: [1, 2] } })[0]).toMatchObject({ id: 'shortClaim', count: 2 });
  });
  test('8 환불 줄 돈 → Refund', () => expect(prim({ status: 'received', shipped_at: 'x', refund: { pending_amount: 12.5 } })).toBe('refund'));
  test('9 그 밖(완료) → 없음', () => expect(prim({ status: 'received', shipped_at: 'x' })).toBeNull());
  test('취소됨 → 없음', () => expect(prim({ status: 'cancelled' })).toBeNull());
});

describe('more(⋯) — 순서·빨강 맨 끝·못 하는 이유', () => {
  test('새 주문: View·Print·Edit items·Reject, primary 는 more 에 없음', () => {
    const { more } = sellerOrderActions({ status: 'submitted' });
    expect(ids(more)).toEqual(['view', 'print', 'amend', 'reject']);
  });
  test('결제된 주문: 정정·반품·취소는 비활성 + 이유 글', () => {
    const row: SellerActionRow = {
      status: 'received', shipped_at: 'x',
      can_correct: false, correct_blocked: { code: 'PAID', message: 'paid' },
      can_return: false, return_blocked: { code: 'PAID', message: 'paid' },
      can_cancel: false, cancel_blocked: { code: 'PAID', message: 'paid' },
    };
    const { more } = sellerOrderActions(row, { correct: 'C', return: 'R', cancel: 'X' });
    expect(ids(more)).toEqual(['view', 'print', 'correct', 'return', 'cancel']);
    expect(more.find(m => m.id === 'correct')).toMatchObject({ disabled: true, reason: 'C' });
    expect(more.find(m => m.id === 'return')).toMatchObject({ disabled: true, reason: 'R' });
    expect(more.find(m => m.id === 'cancel')).toMatchObject({ disabled: true, reason: 'X', kind: 'danger' });
  });
  test('BAD_STATUS 면 아예 안 보임', () => {
    const { more } = sellerOrderActions({ status: 'submitted', can_cancel: false, cancel_blocked: { code: 'BAD_STATUS', message: '' } });
    expect(ids(more)).not.toContain('cancel');
  });
  test('일부 발송 + 배송 중: primary Ship remaining, Delivered 는 없음(전부 보낸 뒤에만)', () => {
    const { primary, more } = sellerOrderActions({ status: 'shipped', shipped_at: 'x', unshipped_count: 1 });
    expect(primary?.id).toBe('shipRemaining');
    expect(ids(more)).toEqual(['view', 'print', 'tracking']);
  });
  test('가능한 취소는 맨 끝 빨강', () => {
    const { more } = sellerOrderActions({ status: 'confirmed', can_cancel: true, cancel_blocked: null });
    expect(more[more.length - 1]).toMatchObject({ id: 'cancel', kind: 'danger', disabled: false });
  });
});

describe('sellerOrderButtons — PC 목록 줄 순서 그대로', () => {
  test('확정 주문', () => expect(ids(sellerOrderButtons({ status: 'confirmed', can_cancel: true }))).toEqual(['view', 'print', 'amend', 'cancel', 'ship']));
  test('배송 중', () => expect(ids(sellerOrderButtons({ status: 'shipped', shipped_at: 'x' }))).toEqual(['view', 'print', 'deliver', 'tracking']));
});

describe('sellerOrderAlerts — 급한 순서·색', () => {
  test('재고 부족 + 반품 신청 → 빨강 먼저, 띠 빨강', () => {
    const a = sellerOrderAlerts({ status: 'confirmed', stock_short_count: 2, pending_return_count: 1 });
    expect(a.map(x => x.id)).toEqual(['stockShort', 'returnRequested']);
    expect(sellerOrderAccent(a)).toBe('danger');
  });
  test('환불 못 받음(분쟁) 빨강 · 환불 줄 돈 주황 — 둘은 같이 안 뜸', () => {
    expect(sellerOrderAlerts({ status: 'received', shipped_at: 'x', refund: { pending_amount: 5, disputed: true } }).map(x => x.id)).toEqual(['refundDisputed']);
    expect(sellerOrderAlerts({ status: 'received', shipped_at: 'x', refund: { pending_amount: 5, disputed: false } }).map(x => x.id)).toEqual(['refundDue']);
  });
  test('승인 대기 → 주황 띠', () => {
    const a = sellerOrderAlerts({ status: 'pending_approval', seller_hold: { cause: 'x' } });
    expect(a.map(x => x.id)).toEqual(['hold']);
    expect(sellerOrderAccent(a)).toBe('warn');
  });
  test('경고 없음 → 띠 없음', () => expect(sellerOrderAccent(sellerOrderAlerts({ status: 'received', shipped_at: 'x' }))).toBe('none'));
});

describe('한 번에 배송완료 (2026-12-12 설계 §9-1)', () => {
  test('고객 확인 대기(delivered) → 판매자 primary 없음 · ⋯ 에 배송정보 수정', () => {
    const r = sellerOrderActions({ status: 'delivered', shipped_at: 'x', unshipped_count: 0 });
    expect(r.primary).toBeNull();
    expect(ids(r.more)).toContain('tracking');
  });
  test('일부 배송(shipped + 미발송 2) → 나머지 배송완료', () =>
    expect(prim({ status: 'shipped', shipped_at: 'x', unshipped_count: 2 })).toBe('shipRemaining'));
  test('옛 «배송 시작» 주문(shipped + 미발송 0) → 배송완료(deliver)', () =>
    expect(prim({ status: 'shipped', shipped_at: 'x', unshipped_count: 0 })).toBe('deliver'));
  test('확정 단추 글자 = «Mark delivered»', () =>
    expect(sellerOrderActions({ status: 'confirmed' }).primary?.fallback).toBe('Mark delivered'));
});

describe('sellerPaymentTag — 월 정산·직영은 회색, 환불은 그대로 (설계 §6-1)', () => {
  test('monthly → 월 정산 회색', () => expect(sellerPaymentTag({ payment_status: 'unpaid', payment_mode: 'monthly' })).toMatchObject({ key: 'monthly', tone: 'neutral' }));
  test('internal → 직영 회색', () => expect(sellerPaymentTag({ payment_status: 'paid', payment_mode: 'internal' })).toMatchObject({ key: 'internal', tone: 'neutral' }));
  test('per_order 미결제 → 경고', () => expect(sellerPaymentTag({ payment_status: 'unpaid', payment_mode: 'per_order' })).toMatchObject({ key: 'unpaid', tone: 'warning' }));
  test('refunded 는 방식과 상관없이 그대로', () => expect(sellerPaymentTag({ payment_status: 'refunded', payment_mode: 'monthly' })).toMatchObject({ key: 'refunded', tone: 'error' }));
  test('값 없음 → 미결제(옛 응답)', () => expect(sellerPaymentTag({})).toMatchObject({ key: 'unpaid', tone: 'warning' }));
});
