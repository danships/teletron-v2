import { createScheduleCalendar } from './schedule-calendar.js';
import {
  entryExpressions,
  type PlaylistEntry,
  type ScheduleSceneReference,
  scheduleConfigSchema,
} from './schedule-config.js';
import type { ExpressionInputs } from '../sources/expression-inputs.js';
import type { Failure, PickedEntry } from './cel-worker.js';
import { expressionWorker } from './expression-worker.js';

const fallbackRetryMs = 5000;

type ClockReading = { wallTimeMs: number; elapsedMs: number };

type Selection = {
  scene: ScheduleSceneReference;
  windowName: string | undefined;
  nextIndex: number;
  windowDeadlineMs: number | undefined;
  elapsedDeadlineMs: number | undefined;
};

function findFixed(entries: PlaylistEntry[], start: number, eligible: (entry: PlaylistEntry) => boolean) {
  for (let offset = 0; offset < entries.length; offset++) {
    const index = (start + offset) % entries.length;
    const entry = entries[index]!;
    if (entry.condition === undefined && entry.duration.kind === 'fixed' && eligible(entry))
      return { index, durationMs: entry.duration.durationMs };
  }
  return undefined;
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
  eligible: (entry: PlaylistEntry) => boolean = () => true
) {
  const config = scheduleConfigSchema.parse(input);
  const calendar = createScheduleCalendar(config);
  const playlists = new Map(config.playlists.map(({ name, entries }) => [name, entries]));

  function prepare(previous?: Selection) {
    const now = readClock();
    const window = calendar.match(now.wallTimeMs);
    const windowName = window?.name;
    const windowDeadlineMs = calendar.nextBoundary(now.wallTimeMs);
    const current = selectionInWindow(previous, windowName, windowDeadlineMs);
    if (current && now.elapsedMs < (current.elapsedDeadlineMs ?? Infinity)) return { held: withDelay(current, now) };

    const start = current?.nextIndex ?? 0;
    const entries = window ? playlists.get(window.playlist)! : [];
    return {
      now,
      windowDeadlineMs,
      entries,
      start,
      finish(picked: PickedEntry | undefined, at = now, retryMs = fallbackRetryMs) {
        const scene = picked ? entries[picked.index]!.scene : config.fallback;
        const nextIndex = picked ? (picked.index + 1) % entries.length : start;
        const elapsedDeadlineMs = window ? at.elapsedMs + (picked?.durationMs ?? retryMs) : undefined;
        return withDelay({ scene, windowName, nextIndex, windowDeadlineMs, elapsedDeadlineMs }, at);
      },
    };
  }

  function select(previous?: Selection, retryMs?: number) {
    const next = prepare(previous);
    return (
      next.held ?? next.finish(retryMs ? undefined : findFixed(next.entries, next.start, eligible), next.now, retryMs)
    );
  }

  async function cached(
    previous: Selection | undefined,
    inputs: (now: number) => ExpressionInputs,
    failure: (reason: Failure) => void = () => undefined,
    retried = false
  ): Promise<ReturnType<typeof select>> {
    const next = prepare(previous);
    if (next.held) return next.held;
    const { entries, start, now, windowDeadlineMs } = next;
    if (!entries.some((entry) => entryExpressions(entry).length > 0))
      return next.finish(findFixed(entries, start, eligible));
    const result = await expressionWorker.scan({ entries, start, inputs: inputs(now.wallTimeMs) });
    const at = readClock();
    if (calendar.nextBoundary(at.wallTimeMs) !== windowDeadlineMs)
      return retried ? select(previous, 1) : cached(previous, inputs, failure, true);
    const outcome = result ?? { picked: findFixed(entries, start, eligible), failures: ['evaluation_limit' as const] };
    for (const reason of outcome.failures ?? []) failure(reason);
    return next.finish(outcome.picked, at);
  }

  return Object.assign(select, { cached });
}
