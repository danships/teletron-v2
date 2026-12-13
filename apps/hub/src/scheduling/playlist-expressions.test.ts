import { expect, it } from 'vitest';
import { applySchedule } from './schedule-command.js';
import { createPlaylistSelector } from './playlist-selection.js';
import { scheduleConfigSchema } from './schedule-config.js';
import { scheduleFixture } from './schedule-fixtures.js';
import { fixture } from '../sessions/session.fixture.js';

const config = scheduleFixture();
const fixed = config.playlists[0]!.entries[0]!;
const duration = { kind: 'expression', expression: '3500.0', minMs: 1000, maxMs: 3000 };

it('AT-SCH08 rejects invalid or over-budget expressions before saving a candidate', async () => {
  const f = await fixture();
  try {
    for (const condition of ['1 +', 'weatherIcon', '[1, 2].size()']) {
      const playlists = [{ name: 'clock', entries: [{ ...fixed, condition, duration }] }];
      await expect(applySchedule(JSON.stringify({ ...config, playlists }), f.nodes, f.scenes)).rejects.toThrow(
        'Invalid playlist expression'
      );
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
