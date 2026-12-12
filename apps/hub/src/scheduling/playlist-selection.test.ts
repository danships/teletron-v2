import { describe, expect, it, vi } from 'vitest';

import { createPlaylistSelector } from './playlist-selection.js';
import { scheduleFixture } from './schedule-fixtures.js';

const start = Date.parse('2026-12-13T08:00:00Z');
const minute = 60_000;
const scene = (sceneId: string) => ({ ...scheduleFixture().fallback, sceneId });
const first = scene('first');
const second = scene('second');
const fallback = scene('clock');

function config() {
  return {
    ...scheduleFixture(),
    fallback,
    playlists: [
      {
        name: 'main',
        entries: [first, second].map((reference) => ({
          scene: reference,
          duration: { kind: 'fixed', durationMs: 2000, minMs: 1000, maxMs: 3000 },
        })),
      },
    ],
    windows: [
      { name: 'early', weekdays: ['sun'], start: '09:00', end: '09:01', playlist: 'main' },
      { name: 'late', weekdays: ['sun'], start: '09:01', end: '09:02', playlist: 'main' },
    ],
  };
}

function fakeClock(wallTimeMs = start) {
  let elapsedMs = 0;
  return {
    read: () => ({ wallTimeMs, elapsedMs }),
    advance(ms: number, wallMs = ms) {
      elapsedMs += ms;
      wallTimeMs += wallMs;
    },
  };
}

describe('AT-SCH06 fixed playlist selection', () => {
  it('cycles in order at exact elapsed deadlines and holds a scene between them', () => {
    const clock = fakeClock();
    const select = createPlaylistSelector(config(), clock.read);
    const initial = select();
    expect(initial).toMatchObject({ scene: first, delayMs: 2000 });
    expect(select(initial)).toEqual(initial);
    clock.advance(1999);
    expect(select(initial)).toMatchObject({ scene: first, delayMs: 1 });
    clock.advance(1);
    const next = select(initial);
    expect(next).toMatchObject({ scene: second, delayMs: 2000 });
    clock.advance(2000);
    expect(select(next)).toMatchObject({ scene: first, delayMs: 2000 });
  });

  it('holds fallback in a gap until the next window starts', () => {
    const clock = fakeClock(start - 1500);
    const eligible = vi.fn(() => true);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const gap = select();
    expect(gap).toMatchObject({ scene: fallback, delayMs: 1500 });
    expect(eligible).not.toHaveBeenCalled();
    clock.advance(1500);
    expect(select(gap)).toMatchObject({ scene: first, delayMs: 2000 });
  });

  it('recomputes the gap deadline after the wall clock steps backward across windows', () => {
    const clock = fakeClock(start + 2 * minute + 1000);
    const eligible = vi.fn(() => true);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const gap = select();
    expect(gap).toMatchObject({ scene: fallback, delayMs: 7 * 24 * 60 * minute - 2 * minute - 1000 });

    clock.advance(250, -2 * minute - 2000);
    const earlierGap = select(gap);
    expect(earlierGap).toMatchObject({ scene: fallback, delayMs: 1000 });
    expect(eligible).not.toHaveBeenCalled();

    clock.advance(1000);
    expect(select(earlierGap)).toMatchObject({ scene: first, delayMs: 2000 });
  });

  it('skips an ineligible entry and wraps from the selected position', () => {
    const clock = fakeClock();
    const eligible = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const next = select();
    expect(next.scene).toEqual(second);
    expect(eligible).toHaveBeenCalledTimes(2);
    clock.advance(2000);
    expect(select(next).scene).toEqual(first);
  });

  it.each([1000, 2000])('resets at a window boundary %i ms after activation', (untilBoundary) => {
    const clock = fakeClock(start + minute - untilBoundary);
    const select = createPlaylistSelector(config(), clock.read);
    const initial = select();
    expect(initial).toMatchObject({ scene: first, delayMs: untilBoundary });
    clock.advance(untilBoundary);
    expect(select(initial)).toMatchObject({ scene: first, delayMs: 2000 });
  });

  it('retries fallback only after a bounded pause and scans once per decision', () => {
    const clock = fakeClock();
    const eligible = vi.fn(() => false);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const skipped = select();
    expect(skipped).toMatchObject({ scene: fallback, delayMs: 5000 });
    expect(eligible).toHaveBeenCalledTimes(2);
    clock.advance(4999);
    expect(select(skipped)).toMatchObject({ scene: fallback, delayMs: 1 });
    expect(eligible).toHaveBeenCalledTimes(2);
    eligible.mockReturnValue(true);
    clock.advance(1);
    expect(select(skipped)).toMatchObject({ scene: first, delayMs: 2000 });
    expect(eligible).toHaveBeenCalledTimes(3);
  });

  it('preempts the fallback retry at an earlier window boundary', () => {
    const clock = fakeClock(start + 2 * minute - 1000);
    const eligible = vi.fn(() => false);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const skipped = select();
    expect(skipped).toMatchObject({ scene: fallback, delayMs: 1000 });
    clock.advance(1000);
    expect(select(skipped)).toMatchObject({ scene: fallback, delayMs: 7 * 24 * 60 * minute - 2 * minute });
    expect(eligible).toHaveBeenCalledTimes(2);
  });

  it('starts fresh when a delayed timer wakes in a later occurrence of the same window', () => {
    const clock = fakeClock();
    const eligible = vi.fn(() => true);
    const select = createPlaylistSelector(config(), clock.read, eligible);
    const initial = select();
    clock.advance(7 * 24 * 60 * minute + 333);
    expect(select(initial)).toMatchObject({ scene: first, delayMs: 2000 });
    expect(eligible).toHaveBeenCalledTimes(2);
  });

  it('resets the cursor when the wall clock steps back into an earlier occurrence of the same window', () => {
    const laterStart = start + 7 * 24 * 60 * minute;
    const clock = fakeClock(laterStart);
    const select = createPlaylistSelector(config(), clock.read);
    const initial = select();
    clock.advance(2000);
    const later = select(initial);
    expect(later).toMatchObject({ scene: second, delayMs: 2000 });

    const earlier = start + minute - 1000;
    clock.advance(250, earlier - (laterStart + 2000));
    expect(select(later)).toMatchObject({ scene: first, delayMs: 1000 });
  });

  it('advances a delayed singleton once and starts its duration at the current elapsed time', () => {
    const clock = fakeClock();
    const input = config();
    input.playlists[0]!.entries.pop();
    const eligible = vi.fn(() => true);
    const select = createPlaylistSelector(input, clock.read, eligible);
    const initial = select();
    clock.advance(9000, 500);
    const next = select(initial);
    expect(next).toMatchObject({ scene: first, delayMs: 2000 });
    expect(eligible).toHaveBeenCalledTimes(2);
    clock.advance(1999);
    expect(select(next)).toMatchObject({ scene: first, delayMs: 1 });
    expect(eligible).toHaveBeenCalledTimes(2);
  });

  it('leaves fallback untimed for a schedule without windows', () => {
    const clock = fakeClock();
    const select = createPlaylistSelector({ ...config(), windows: [] }, clock.read);
    expect(select()).toMatchObject({ scene: fallback, delayMs: undefined });
  });

  it('rejects invalid window and duration inputs before selection', () => {
    const clock = fakeClock();
    const input = config();
    input.playlists[0]!.entries[0]!.duration.durationMs = 0;
    expect(() => createPlaylistSelector(input, clock.read)).toThrow();
    expect(() =>
      createPlaylistSelector({ ...config(), windows: [{ ...config().windows[0], end: '09:00' }] }, clock.read)
    ).toThrow();
  });
});
