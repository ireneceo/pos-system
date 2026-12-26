import { dayBoundsInTimezone } from './timezone';

// 2026-12-26 운영 PO-R29-20261226-002 — 한국에서 볼 때 말레이시아 23시 이후 주문이 «받은 주문» 에서 빠짐
describe('dayBoundsInTimezone', () => {
  const iso = (ymd: string, tz?: string) => { const b = dayBoundsInTimezone(ymd, tz); return [b.start.toISOString(), b.end.toISOString()]; };
  test('말레이시아 하루 = UTC 전날 16:00 ~ 15:59:59.999 (브라우저 시간대와 무관)', () => {
    expect(iso('2026-12-26')).toEqual(['2026-12-25T16:00:00.000Z', '2026-12-26T15:59:59.999Z']);
    expect(new Date('2026-12-26T15:31:52Z') <= dayBoundsInTimezone('2026-12-26').end).toBe(true);
  });
  test('달·해 끝', () => expect(iso('2026-12-31')[1]).toBe('2026-12-31T15:59:59.999Z'));
  test('서머타임이 바뀌는 날 23시간·25시간', () => {
    const hours = (d: string) => { const b = dayBoundsInTimezone(d, 'America/New_York'); return Math.round((b.end.getTime() - b.start.getTime()) / 36e5); };
    expect([hours('2026-03-08'), hours('2026-11-01'), hours('2026-07-01')]).toEqual([23, 25, 24]);
  });
});
