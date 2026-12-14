// Same case table as dev-backend/tests/availability-schedule.test.js — the two
// implementations must give the same answers. 2026-12-14.
import * as fs from 'fs';
import * as path from 'path';
import { isWithinSchedule, appliesToChannel, isOutsideOnlyByTime } from './availabilitySchedule';

const cases = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../../../dev-backend/tests/fixtures/availability-schedule-cases.json'), 'utf8'));

describe('appliesToChannel (shared table)', () => {
  test.each(cases.channel.map((c: any) => [JSON.stringify(c.sched), c.channel, c.expect, c]))(
    'sched %s on %s → %s', (_s: any, _ch: any, _e: any, c: any) => {
      expect(appliesToChannel(c.sched, c.channel)).toBe(c.expect);
    });
});

describe('isWithinSchedule (shared table)', () => {
  test.each(cases.within.map((c: any) => [c.name, c]))('%s', (_n: any, c: any) => {
    expect(isWithinSchedule(c.sched, new Date(c.now), c.tz)).toBe(c.expect);
  });
});

describe('isOutsideOnlyByTime', () => {
  const now = new Date('2026-12-14T02:00:00Z'); // KL Mon 10:00
  test('time window miss → true', () => {
    expect(isOutsideOnlyByTime({ start_time: '11:00', end_time: '15:00' }, now, 'Asia/Kuala_Lumpur')).toBe(true);
  });
  test('day miss → false', () => {
    expect(isOutsideOnlyByTime({ start_time: '11:00', end_time: '15:00', days: [0] }, now, 'Asia/Kuala_Lumpur')).toBe(false);
  });
  test('inside → false', () => {
    expect(isOutsideOnlyByTime({ start_time: '09:00', end_time: '15:00' }, now, 'Asia/Kuala_Lumpur')).toBe(false);
  });
});
