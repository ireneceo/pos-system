/**
 * 자동 완료 기한 — 2026-12-12 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §3-3
 * 기점 = max(배송완료 시각, 도착 예정일) + 72h · 도착 예정일이 날짜가 아니거나 14일 넘게 뒤면 무시.
 */
jest.mock('../config/database', () => ({ sequelize: {} }));
jest.mock('../models', () => ({ PurchaseOrder: {}, SchedulerRun: {} }));
const { autoReceiveDeadlineOf } = require('../services/poAutoReceiveService');

const H = 3600 * 1000;
const AT = '2026-12-10T05:00:00.000Z';
const po = (extra = {}, status = 'delivered') => ({
  status,
  tracking_info: { events: [{ status: 'shipped', at: AT }, { status: 'delivered', at: AT }], ...extra },
});

describe('autoReceiveDeadlineOf', () => {
  test('도착 예정 없음 → 배송완료 + 72h', () => {
    expect(autoReceiveDeadlineOf(po()).toISOString()).toBe(new Date(Date.parse(AT) + 72 * H).toISOString());
  });
  test('도착 예정 5일 뒤 → 그날 끝 + 72h', () => {
    expect(autoReceiveDeadlineOf(po({ estimated_arrival: '2026-12-15' })).toISOString())
      .toBe(new Date(Date.parse('2026-12-15T23:59:59Z') + 72 * H).toISOString());
  });
  test('옛 칸 이름 est_arrival 도 읽는다', () => {
    expect(autoReceiveDeadlineOf(po({ est_arrival: '2026-12-15' })).toISOString())
      .toBe(new Date(Date.parse('2026-12-15T23:59:59Z') + 72 * H).toISOString());
  });
  test('도착 예정이 과거 → 배송완료 + 72h', () => {
    expect(autoReceiveDeadlineOf(po({ estimated_arrival: '2026-12-01' })).toISOString())
      .toBe(new Date(Date.parse(AT) + 72 * H).toISOString());
  });
  test('도착 예정 20일 뒤(오타) → 무시', () => {
    expect(autoReceiveDeadlineOf(po({ estimated_arrival: '2026-12-30' })).toISOString())
      .toBe(new Date(Date.parse(AT) + 72 * H).toISOString());
  });
  test('도착 예정 쓰레기 값 → 무시', () => {
    expect(autoReceiveDeadlineOf(po({ estimated_arrival: 'next week' })).toISOString())
      .toBe(new Date(Date.parse(AT) + 72 * H).toISOString());
  });
  test('delivered 아님 → null', () => {
    expect(autoReceiveDeadlineOf(po({}, 'shipped'))).toBeNull();
  });
});
