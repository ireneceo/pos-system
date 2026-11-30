import { sellerOrderActions, sellerOrderButtons, sellerOrderAlerts, sellerOrderAccent, SellerActionRow } from './sellerOrderActions';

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
