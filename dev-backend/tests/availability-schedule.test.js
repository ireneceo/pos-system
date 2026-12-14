'use strict';
// Menu time schedule — channel (apply_to) + window evaluation. 2026-12-14.
// Same case table as frontend src/utils/availabilitySchedule.test.ts.
const { isWithinSchedule, appliesToChannel } = require('../utils/availabilitySchedule');
const cases = require('./fixtures/availability-schedule-cases.json');

describe('appliesToChannel', () => {
  test.each(cases.channel.map(c => [JSON.stringify(c.sched), c.channel, c.expect, c]))(
    'sched %s on %s → %s', (_s, _ch, _e, c) => {
      expect(appliesToChannel(c.sched, c.channel)).toBe(c.expect);
    });
});

describe('isWithinSchedule', () => {
  test.each(cases.within.map(c => [c.name, c]))('%s', (_n, c) => {
    expect(isWithinSchedule(c.sched, new Date(c.now), c.tz)).toBe(c.expect);
  });
});
