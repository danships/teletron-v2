import { describe, expect, it } from 'vitest';

import { parseScheduleConfigJson, scheduleConfigSchema } from './schedule-config.js';
import { scheduleFixture } from './schedule-fixtures.js';

function timeOfDay(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

describe('AT-SCH01 scheduling configuration', () => {
  const fixture = scheduleFixture();
  const [window] = fixture.windows;
  const [playlist] = fixture.playlists;
  const [entry] = playlist!.entries;

  it('accepts a fallback-only calendar and adjacent windows through midnight', () => {
    expect(scheduleConfigSchema.parse({ ...fixture, playlists: [], windows: [] }).fallback).toEqual(fixture.fallback);
    const adjacent = { ...window, name: 'late', start: '02:45', end: '24:00' };
    expect(scheduleConfigSchema.parse({ ...fixture, windows: [adjacent, ...fixture.windows] }).windows).toHaveLength(2);
  });

  it.each([
    ['fallback', { fallback: undefined }],
    ['capability address', { address: 'wall-pi' }],
    ['invalid zone', { timeZone: 'Mars/Olympus' }],
    ['numeric offset zone', { timeZone: '+01:00' }],
    ['blank scene ID', { fallback: { ...fixture.fallback, sceneId: ' ' } }],
    ['invalid version ID', { fallback: { ...fixture.fallback, versionId: 'latest' } }],
    ['duplicate playlist names', { playlists: [playlist, playlist] }],
    ['empty playlist', { playlists: [{ ...playlist, entries: [] }] }],
    ['duplicate window names', { windows: [window, { ...window, weekdays: ['mon'] }] }],
    ['overlap on a shared weekday', { windows: [window, { ...window, name: 'other', weekdays: ['mon', 'sun'] }] }],
    ['unknown playlist', { windows: [{ ...window, playlist: 'missing' }] }],
    ['unknown top-level key', { target: 'wall-pi/hdmi' }],
    ['unknown entry key', { playlists: [{ ...playlist, entries: [{ ...entry, condition: true }] }] }],
    ['unknown scene key', { fallback: { ...fixture.fallback, credentials: 'example' } }],
  ])('rejects %s and keeps the previous config available', (_label, patch) => {
    const previous = scheduleConfigSchema.parse(fixture);
    const result = scheduleConfigSchema.safeParse({ ...previous, ...patch });
    expect(result.success).toBe(false);
    expect(previous).toEqual(scheduleFixture());
  });

  it.each([
    { start: '24:00' },
    { start: '2:15' },
    { start: '02:99' },
    { end: '24:01' },
    { end: '02:15' },
    { end: '01:59' },
    { weekdays: [] },
    { weekdays: ['monday'] },
    { weekdays: ['sun', 'sun'] },
    { extra: true },
  ])('rejects an invalid window %j', (patch) => {
    expect(scheduleConfigSchema.safeParse({ ...fixture, windows: [{ ...window, ...patch }] }).success).toBe(false);
  });

  it.each([
    { kind: 'expression' },
    { minMs: 0 },
    { minMs: 4000 },
    { maxMs: 1500 },
    { maxMs: Number.MAX_SAFE_INTEGER + 1 },
    { durationMs: 2000.5 },
    { durationMs: Number.POSITIVE_INFINITY },
    { extra: true },
  ])('rejects an invalid fixed duration %j', (patch) => {
    const changed = { ...entry, duration: { ...entry!.duration, ...patch } };
    const config = { ...fixture, playlists: [{ ...playlist, entries: [changed] }] };
    expect(scheduleConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe('approved schedule authoring limits', () => {
  const fixture = scheduleFixture();

  it('counts UTF-8 file bytes including whitespace before parsing', () => {
    const config = { ...fixture, windows: [{ ...fixture.windows[0], name: 'été' }] };
    const json = JSON.stringify(config);
    const exact = Buffer.from(json + ' '.repeat(262_144 - Buffer.byteLength(json)));
    expect(parseScheduleConfigJson(exact).windows[0]?.name).toBe('été');
    expect(() => parseScheduleConfigJson(Buffer.concat([exact, Buffer.from(' ')]))).toThrow(/262144/);
  });

  it('rejects malformed UTF-8 and JSON without exposing the input', () => {
    const invalidUtf8 = Buffer.concat([Buffer.from('"'), Buffer.from([195]), Buffer.from('"')]);
    expect(() => parseScheduleConfigJson(invalidUtf8)).toThrow('Invalid schedule JSON');
    expect(() => parseScheduleConfigJson(Buffer.from('invalid input'))).toThrow('Invalid schedule JSON');
  });

  it('allows 64 nonoverlapping windows and rejects the 65th', () => {
    const windows = Array.from({ length: 65 }, (_, minute) => ({
      name: `window-${minute}`,
      weekdays: ['mon'],
      playlist: 'clock',
      start: timeOfDay(minute),
      end: timeOfDay(minute + 1),
    }));
    expect(scheduleConfigSchema.parse({ ...fixture, windows: windows.slice(0, 64) }).windows).toHaveLength(64);
    expect(scheduleConfigSchema.safeParse({ ...fixture, windows }).success).toBe(false);
  });

  it('allows 64 entries in each playlist and rejects a playlist with 65', () => {
    const [playlist] = fixture.playlists;
    const entries = Array.from({ length: 64 }, () => playlist!.entries[0]);
    const playlists = [
      { name: 'clock', entries },
      { name: 'second', entries },
    ];
    expect(scheduleConfigSchema.parse({ ...fixture, playlists }).playlists).toHaveLength(2);
    const overLimit = [{ name: 'clock', entries: [...entries, entries[0]] }];
    expect(scheduleConfigSchema.safeParse({ ...fixture, playlists: overLimit }).success).toBe(false);
  });
});
