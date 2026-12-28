import { isPastPeriod, nextDelay, recentWindow, replaceRecentOrders, strictFetch } from './liveStats';

const o = (id: number, createdAt: string, extra: any = {}) => ({ id, createdAt, updatedAt: createdAt, status: 'served', total_amount: '10', ...extra });

describe('통계 자동 갱신', () => {
  const old = o(1, '2026-12-01T05:00:00Z');
  const recent = o(2, '2026-12-28T05:00:00Z');

  test('새 주문은 더하고 지난 주문은 그대로 둔다', () => {
    const next = replaceRecentOrders([recent, old], [o(3, '2026-12-28T06:00:00Z'), recent], '2026-12-27');
    expect(next.map(x => x.id).sort()).toEqual([1, 2, 3]);
  });
  test('바뀐 주문은 한 번만 남는다', () => {
    const next = replaceRecentOrders([recent, old], [{ ...recent, status: 'cancelled' }], '2026-12-27');
    expect(next.filter(x => x.id === 2)).toHaveLength(1);
    expect(next.find(x => x.id === 2)!.status).toBe('cancelled');
  });
  test('지워진 최근 주문은 빠진다', () => {
    expect(replaceRecentOrders([recent, old], [], '2026-12-27').map(x => x.id)).toEqual([1]);
  });
  test('달라진 것이 없으면 같은 목록을 돌려준다(다시 안 그림)', () => {
    const prev = [recent, old];
    expect(replaceRecentOrders(prev, [{ ...recent }], '2026-12-27')).toBe(prev);
  });
  test('최근 창은 어느 시간대의 «오늘» 도 담는다', () => {
    // KL 12-28 00:30 = UTC 12-27 16:30 → KL 오늘은 UTC 12-27 16:00 부터
    expect(recentWindow(new Date('2026-12-27T16:30:00Z'))).toEqual({ start_date: '2026-12-26', end_date: '2026-12-28' });
  });
  test('끝난 기간 판정', () => {
    const now = new Date('2026-12-28T12:00:00Z');
    expect(isPastPeriod('2026-12-26', now)).toBe(true);
    expect(isPastPeriod('2026-12-28', now)).toBe(false);
    expect(isPastPeriod('', now)).toBe(false);
  });
  test('느리면 뜸하게', () => {
    expect(nextDelay(30000, 200)).toBe(30000);
    expect(nextDelay(30000, 5000)).toBe(100000);
  });
  test('서버 오류는 던지고 권한 없음은 넘긴다', async () => {
    const real = global.fetch;
    for (const [status, throws] of [[500, true], [429, true], [403, false], [200, false]] as [number, boolean][]) {
      global.fetch = (async () => ({ status, ok: status < 400 })) as any;
      const p = strictFetch('/x');
      if (throws) await expect(p).rejects.toThrow(); else expect((await p).status).toBe(status);
    }
    global.fetch = real;
  });
});
