import { afterEach, expect, it, vi } from 'vitest';
import { compileCel } from './cel-plan.js';
import { expressionWorker } from './expression-worker.js';
import { applySchedule } from './schedule-command.js';
import { createPlaylistSelector } from './playlist-selection.js';
import { expressionDurationSchema, scheduleConfigSchema } from './schedule-config.js';
import { scheduleFixture } from './schedule-fixtures.js';
import { fixture } from '../sessions/session.fixture.js';

const config = scheduleFixture();
const fixed = config.playlists[0]!.entries[0]!;
const duration = { kind: 'expression', expression: '3500.0', minMs: 1000, maxMs: 3000 };
const chain = (n: number) => '1+'.repeat(n - 1) + '1';

afterEach(() => vi.restoreAllMocks());
it.each([{ expression: undefined }, { minMs: undefined }, { maxMs: 0 }, { minMs: 4000 }, { durationMs: 2000 }])(
  'AT-SCH08 rejects malformed expression durations (%j)',
  (patch) => expect(expressionDurationSchema.safeParse({ ...duration, ...patch }).success).toBe(false)
);

it('AT-SCH08 enforces literal, byte and AST limits in the production compiler', () => {
  for (const value of [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n]) {
    expect(compileCel(String(value))({})).toBe(value);
    expect(() => compileCel(String(value + (value < 0n ? -1n : 1n)))).toThrow();
  }
  const balanced = (n: number): string =>
    n === 1 ? '1' : `(${balanced(Math.floor(n / 2))}+${balanced(Math.ceil(n / 2))})`;
  for (const source of ['1'.padStart(256), balanced(24), chain(12)])
    expect(compileCel(source)({})).toBeTypeOf('bigint');
  for (const source of ['1'.padStart(257), balanced(25), chain(13), '('.repeat(13) + '1' + ')'.repeat(13)])
    expect(() => compileCel(source)).toThrow();
});

it('AT-SCH08 reevaluates the new window when a pending scan crosses a boundary', async () => {
  let wallTimeMs = Date.parse('2026-12-13T01:44:59Z');
  const first = config.windows[0]!;
  const windows = [first, { ...first, name: 'next', playlist: 'next', start: first.end, end: '03:00' }];
  const next = { ...fixed, scene: { ...fixed.scene, sceneId: 'next' }, condition: 'true', duration };
  const playlists = [
    { name: 'clock', entries: [{ ...fixed, condition: 'true' }] },
    { name: 'next', entries: [next, fixed] },
  ];
  vi.spyOn(expressionWorker, 'scan').mockImplementationOnce(async () => {
    wallTimeMs += 1000;
    return { picked: { index: 0, durationMs: 2000 } };
  });
  const select = createPlaylistSelector({ ...config, playlists, windows }, () => ({ wallTimeMs, elapsedMs: 0 }));
  expect(await select.cached(undefined, () => ({}))).toMatchObject({ scene: next.scene, delayMs: 3000 });
});

it('AT-SCH08 rejects invalid or over-budget expressions before saving a candidate', async () => {
  const f = await fixture();
  try {
    for (const condition of ['1 +', 'weatherIcon', '[1, 2].size()']) {
      const playlists = [{ name: 'clock', entries: [{ ...fixed, condition, duration }] }];
      const json = JSON.stringify({ ...config, playlists });
      await expect(applySchedule(json, f.nodes, f.scenes)).rejects.toThrow('Invalid playlist expression');
    }
    expect(f.storage.update).not.toHaveBeenCalled();
    const entry = { ...fixed, condition: 'true', duration };
    const playlists = Array.from({ length: 4 }, (_, index) => ({
      name: `p${index}`,
      entries: Array.from({ length: 64 }, () => entry),
    }));
    expect(scheduleConfigSchema.safeParse({ ...config, windows: [], playlists }).success).toBe(true);
    playlists.push({ name: 'overflow', entries: [entry] });
    expect(scheduleConfigSchema.safeParse({ ...config, windows: [], playlists }).success).toBe(false);
  } finally {
    await f.close();
  }
});

it('AT-SCH08 skips unavailable or mistyped results and clamps a qualifying duration', async () => {
  const entries = [
    { ...fixed, condition: 'true || youtubeFollowerCount > 0' },
    { ...fixed, condition: '1' },
    { ...fixed, duration: { ...duration, expression: '1.0 / 0.0' } },
    { ...fixed, duration: { ...duration, expression: '1 / 0' } },
    { ...fixed, condition: 'weatherTemperatureC >= 10.0', duration },
  ];
  const wallTimeMs = Date.parse('2026-12-13T01:20:00Z');
  const select = createPlaylistSelector({ ...config, playlists: [{ name: 'clock', entries }] }, () => ({
    wallTimeMs,
    elapsedMs: 0,
  }));
  expect(await select.cached(undefined, () => ({}))).toMatchObject({ delayMs: 5000, nextIndex: 0 });
  expect(await select.cached(undefined, () => ({ weatherTemperatureC: 12.5 }))).toMatchObject({
    delayMs: 3000,
    nextIndex: 0,
  });
});
