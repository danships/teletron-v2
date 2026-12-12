import { afterEach, describe, expect, it, vi } from 'vitest';

import { createScheduleCalendar } from './schedule-calendar.js';
import { scheduleConfigSchema } from './schedule-config.js';
import { scheduleFixture } from './schedule-fixtures.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

function calendarFor(...windows: ReturnType<typeof scheduleFixture>['windows']) {
  return createScheduleCalendar(scheduleConfigSchema.parse({ ...scheduleFixture(), windows }));
}

describe('AT-SCH02 local weekday window selection', () => {
  const [morning] = scheduleFixture().windows;

  it.each([
    ['2026-03-22T01:14:59.999Z', undefined, '2026-03-22T01:15:00Z'],
    ['2026-03-22T01:15:00Z', 'morning', '2026-03-22T01:45:00Z'],
    ['2026-03-22T01:45:00Z', undefined, '2026-04-05T00:15:00Z'],
    ['2026-03-29T00:59:59Z', undefined, '2026-04-05T00:15:00Z'],
    ['2026-03-29T01:00:00Z', undefined, '2026-04-05T00:15:00Z'],
    ['2026-10-25T00:15:00Z', 'morning', '2026-10-25T00:45:00Z'],
    ['2026-10-25T00:45:00Z', undefined, '2026-10-25T01:15:00Z'],
    ['2026-10-25T01:15:00Z', 'morning', '2026-10-25T01:45:00Z'],
    ['2026-10-25T01:45:00Z', undefined, '2026-11-01T01:15:00Z'],
  ])('matches Amsterdam independently of the host at %s', (instant, name, next) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const calendar = calendarFor(morning!);
    expect(calendar.match(Date.parse(instant))?.name).toBe(name);
    expect(calendar.nextBoundary(Date.parse(instant))).toBe(Date.parse(next));
  });

  it.each([
    ['2026-03-29T00:59:59Z', undefined, '2026-03-29T01:00:00Z'],
    ['2026-03-29T01:00:00Z', 'morning', '2026-03-29T01:15:00Z'],
    ['2026-10-25T00:59:59Z', 'morning', '2026-10-25T01:00:00Z'],
    ['2026-10-25T01:00:00Z', undefined, '2026-10-25T01:30:00Z'],
  ])('treats a clock jump as a boundary when selection changes at %s', (instant, name, next) => {
    const calendar = calendarFor({ ...morning!, start: '02:30', end: '03:15' });
    expect(calendar.match(Date.parse(instant))?.name).toBe(name);
    expect(calendar.nextBoundary(Date.parse(instant))).toBe(Date.parse(next));
  });

  it('switches adjacent windows at midnight and respects the next weekday', () => {
    const calendar = calendarFor(
      { ...morning!, name: 'late', start: '23:00', end: '24:00' },
      { ...morning!, name: 'early', weekdays: ['mon'], start: '00:00', end: '00:15' }
    );
    const midnight = Date.parse('2026-03-22T23:00:00Z');
    expect(calendar.match(midnight - 1)?.name).toBe('late');
    expect(calendar.nextBoundary(midnight - 1)).toBe(midnight);
    expect(calendar.match(midnight)?.name).toBe('early');
    expect(calendar.nextBoundary(midnight)).toBe(midnight + 15 * 60_000);
    expect(calendar.match(midnight + 15 * 60_000)).toBeUndefined();
  });

  it('has no boundary for a continuously selected window or an empty calendar', () => {
    const calendar = calendarFor({
      ...morning!,
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      start: '00:00',
      end: '24:00',
    });
    const time = Date.parse('2026-03-29T01:00:00Z');
    expect(calendar.match(time)?.name).toBe('morning');
    expect(calendar.nextBoundary(time)).toBeUndefined();
    expect(calendarFor().match(time)).toBeUndefined();
    expect(calendarFor().nextBoundary(time)).toBeUndefined();
  });
});
