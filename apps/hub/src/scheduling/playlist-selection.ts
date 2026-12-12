import { createScheduleCalendar } from './schedule-calendar.js';
import { type SchedulePlaylist, type ScheduleSceneReference, scheduleConfigSchema } from './schedule-config.js';

const fallbackRetryMs = 5000;

type Entry = SchedulePlaylist['entries'][number];
type ClockReading = { wallTimeMs: number; elapsedMs: number };

type Selection = {
  scene: ScheduleSceneReference;
  windowName: string | undefined;
  nextIndex: number;
  windowDeadlineMs: number | undefined;
  elapsedDeadlineMs: number | undefined;
};

function findEntry(entries: Entry[], start: number, eligible: (entry: Entry) => boolean) {
  for (let offset = 0; offset < entries.length; offset++) {
    const index = (start + offset) % entries.length;
    const entry = entries[index]!;
    if (eligible(entry))
      return { scene: entry.scene, durationMs: entry.duration.durationMs, nextIndex: (index + 1) % entries.length };
  }
  return { scene: undefined, durationMs: fallbackRetryMs, nextIndex: start };
}

function selectionInWindow(
  previous: Selection | undefined,
  windowName: string | undefined,
  windowDeadlineMs: number | undefined
) {
  if (!previous || windowName === undefined || previous.windowName !== windowName) return undefined;
  // The recurring window name can be the same after a clock step or a delayed timer.
  return previous.windowDeadlineMs === windowDeadlineMs ? previous : undefined;
}

function withDelay(selection: Selection, { wallTimeMs, elapsedMs }: ClockReading) {
  const delay = Math.min(
    (selection.windowDeadlineMs ?? Infinity) - wallTimeMs,
    (selection.elapsedDeadlineMs ?? Infinity) - elapsedMs
  );
  return { ...selection, delayMs: Number.isFinite(delay) ? delay : undefined };
}

/** Use one selector per config. The elapsed clock must be monotonic. */
export function createPlaylistSelector(
  input: unknown,
  readClock: () => ClockReading,
  eligible: (entry: Entry) => boolean = () => true
) {
  const config = scheduleConfigSchema.parse(input);
  const calendar = createScheduleCalendar(config);
  const playlists = new Map(config.playlists.map(({ name, entries }) => [name, entries]));

  return function select(previous?: Selection) {
    const now = readClock();
    const window = calendar.match(now.wallTimeMs);
    const windowName = window?.name;
    const windowDeadlineMs = calendar.nextBoundary(now.wallTimeMs);
    const current = selectionInWindow(previous, windowName, windowDeadlineMs);
    if (current && now.elapsedMs < (current.elapsedDeadlineMs ?? Infinity)) return withDelay(current, now);

    const start = current?.nextIndex ?? 0;
    const candidate = findEntry(window ? playlists.get(window.playlist)! : [], start, eligible);
    return withDelay(
      {
        scene: candidate.scene ?? config.fallback,
        windowName,
        nextIndex: candidate.nextIndex,
        windowDeadlineMs,
        elapsedDeadlineMs: window ? now.elapsedMs + candidate.durationMs : undefined,
      },
      now
    );
  };
}
