import { type ScheduleConfig, minutesPerDay, weekdays, weeklyIntervals } from './schedule-config.js';

const millisecondsPerMinute = 60_000;
const minutesPerWeek = 7 * minutesPerDay;
const millisecondsPerHour = 60 * millisecondsPerMinute;
const weekdayNames: readonly string[] = weekdays;

function localClock(formatter: Intl.DateTimeFormat, instant: number) {
  const parts = new Map(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  const day = weekdayNames.indexOf(parts.get('weekday')?.toLowerCase() ?? '');
  const minute = day * minutesPerDay + Number(parts.get('hour')) * 60 + Number(parts.get('minute'));
  const elapsed = Number(parts.get('second')) * 1000 + new Date(instant).getUTCMilliseconds();
  return { minute, elapsed, offset: parts.get('timeZoneName') };
}

function findOffsetChange(
  formatter: Intl.DateTimeFormat,
  start: number,
  end: number,
  offset: string | undefined
): number {
  // The probe brackets one IANA clock transition. Find its first real instant.
  while (end - start > 1) {
    const midpoint = start + Math.floor((end - start) / 2);
    if (localClock(formatter, midpoint).offset === offset) start = midpoint;
    else end = midpoint;
  }
  return end;
}

/** Queries a validated weekly schedule using UTC epoch milliseconds. */
export function createScheduleCalendar(config: ScheduleConfig) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'shortOffset',
  });
  const intervals = weeklyIntervals(config.windows);
  const atMinute = (minute: number) => intervals.find(({ start, end }) => start <= minute && minute < end)?.window;
  const boundaries = [...new Set(intervals.flatMap(({ start, end }) => [start, end % minutesPerWeek]))]
    .filter((minute) => atMinute(minute) !== atMinute((minute + minutesPerWeek - 1) % minutesPerWeek))
    .toSorted((left, right) => left - right);

  /** Returns the first instant strictly after the input at which the selected window changes. */
  function nextBoundary(instant: number): number | undefined {
    const first = boundaries[0];
    if (first === undefined) return undefined;
    let time = instant;
    let clock = localClock(formatter, time);
    const current = atMinute(clock.minute);
    for (;;) {
      const next = boundaries.find((minute) => minute > clock.minute) ?? first + minutesPerWeek;
      const untilBoundary = (next - clock.minute) * millisecondsPerMinute - clock.elapsed;
      // Check for a clock jump before trusting the wall-clock distance.
      const probe = time + Math.min(untilBoundary, millisecondsPerHour);
      const probeClock = localClock(formatter, probe);
      if (probeClock.offset === clock.offset) {
        time = probe;
        clock = probeClock;
      } else {
        time = findOffsetChange(formatter, time, probe, clock.offset);
        clock = localClock(formatter, time);
      }
      if (atMinute(clock.minute) !== current) return time;
    }
  }

  return { match: (instant: number) => atMinute(localClock(formatter, instant).minute), nextBoundary };
}
