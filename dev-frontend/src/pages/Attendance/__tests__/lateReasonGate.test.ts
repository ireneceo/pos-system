// 지각 사유 관문 — 늦었으면 사유 고르기 전 출근 버튼 막힘 (근무표 설계 §6 프론트 고장주입 대상)
import { clockInBlockedByReason, lateNowMinutes, ShiftInfo } from '../attendanceApi';

const shift = (late: number | null): ShiftInfo => ({ date: '2026-12-01', kind: 'work', segments: [], leave: null, next: null, late_now_minutes: late, can_notify_late: false, grace: 5 });

test('늦었는데 사유 없음 = 막힘 · 고르면 풀림', () => {
  expect(clockInBlockedByReason(shift(12), false, null)).toBe(true);
  expect(clockInBlockedByReason(shift(12), false, 'traffic')).toBe(false);
});
test('제시간·판정 없음·이미 출근 = 안 막힘', () => {
  expect(clockInBlockedByReason(shift(0), false, null)).toBe(false);
  expect(clockInBlockedByReason(shift(null), false, null)).toBe(false);
  expect(clockInBlockedByReason(null, false, null)).toBe(false);
  expect(clockInBlockedByReason(shift(12), true, null)).toBe(false);
  expect(lateNowMinutes(shift(12), false)).toBe(12);
});
