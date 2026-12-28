import { clock12, floor5, timeAfter, timeBefore } from '../attendanceApi';

// Time Clock «Forgot to clock?» 날짜 정하기 — 브라우저 시간대와 무관하게 매장 시계로(2026-12-28)
const KL = 'Asia/Kuala_Lumpur';
const NOW = '2026-12-28T07:55:00.000Z'; // KL 15:55

test('timeBefore: 오늘 그 시각이 지났으면 오늘, 아직이면 어제', () => {
  expect(timeBefore(NOW, '09:40', KL)).toBe('2026-12-28T01:40:00.000Z');
  expect(timeBefore(NOW, '16:00', KL)).toBe('2026-12-27T08:00:00.000Z');
  expect(timeBefore(NOW, '15:55', KL)).toBe('2026-12-27T07:55:00.000Z'); // 지금과 같음 = 앞이 아님
});

test('timeAfter: 출근 뒤 처음 오는 그 시각(자정 넘김)', () => {
  expect(timeAfter('2026-12-27T01:49:00.000Z', '21:30', KL)).toBe('2026-12-27T13:30:00.000Z');
  expect(timeAfter('2026-12-27T11:00:00.000Z', '02:00', KL)).toBe('2026-12-27T18:00:00.000Z');
  expect(timeAfter('2026-12-27T01:49:00Z', '09:49', KL)).toBe('2026-12-28T01:49:00.000Z');
});

test('표시·내림', () => {
  expect([clock12('00:05'), clock12('12:00'), clock12('21:30')]).toEqual(['12:05 AM', '12:00 PM', '9:30 PM']);
  expect([floor5('09:49'), floor5('10:00'), floor5('00:03')]).toEqual(['09:45', '10:00', '00:00']);
});
