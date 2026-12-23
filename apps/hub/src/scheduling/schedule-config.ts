import { capabilityAddressSchema, moduleIdSchema } from '@teletron/protocol';
import { z } from 'zod';

import { sceneRecordSchema } from '../scenes/scene-record.js';

export const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const minutesPerDay = 24 * 60;

export const maxScheduleBytes = 256 * 1024;
export class InvalidSchedule extends Error {}
const maxWindows = 64;
const maxPlaylistEntries = 64;
const nameSchema = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'Expected an unpadded name');
const positiveMilliseconds = z.number().int().positive();
const startTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const endTime = z.union([startTime, z.literal('24:00')]);

export function minuteOfDay(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

function isTimeZone(timeZone: string): boolean {
  if (/^[+-]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const scheduleSceneReferenceSchema = z.strictObject({
  sceneId: nameSchema,
  versionId: sceneRecordSchema.shape.versions.element.shape.id,
});
export type ScheduleSceneReference = z.infer<typeof scheduleSceneReferenceSchema>;

export const fixedDurationSchema = z
  .strictObject({
    kind: z.literal('fixed'),
    durationMs: positiveMilliseconds,
    minMs: positiveMilliseconds,
    maxMs: positiveMilliseconds,
  })
  .refine(({ minMs, durationMs, maxMs }) => minMs <= durationMs && durationMs <= maxMs, {
    message: 'Fixed duration must be within its minimum and maximum',
    path: ['durationMs'],
  });
export type FixedDuration = z.infer<typeof fixedDurationSchema>;

export const expressionSchema = z
  .string()
  .min(1)
  .refine((source) => Buffer.byteLength(source) <= 256);
export type Expression = z.infer<typeof expressionSchema>;
export const expressionDurationSchema = z
  .strictObject({
    kind: z.literal('expression'),
    expression: expressionSchema,
    minMs: positiveMilliseconds,
    maxMs: positiveMilliseconds,
  })
  .refine(({ minMs, maxMs }) => minMs <= maxMs, 'Expression duration bounds are reversed');
export type ExpressionDuration = z.infer<typeof expressionDurationSchema>;

export const doneDurationSchema = z
  .strictObject({
    kind: z.literal('done'),
    moduleId: moduleIdSchema,
    minMs: positiveMilliseconds,
    maxMs: positiveMilliseconds,
  })
  .refine(({ minMs, maxMs }) => minMs <= maxMs, 'Completion duration bounds are reversed');
export type DoneDuration = z.infer<typeof doneDurationSchema>;

const playlistEntry = z.strictObject({
  scene: scheduleSceneReferenceSchema,
  condition: expressionSchema.optional(),
  duration: z.discriminatedUnion('kind', [fixedDurationSchema, expressionDurationSchema, doneDurationSchema]),
});
export const schedulePlaylistSchema = z.strictObject({
  name: nameSchema,
  entries: z.array(playlistEntry).min(1).max(maxPlaylistEntries),
});
export type SchedulePlaylist = z.infer<typeof schedulePlaylistSchema>;
export type PlaylistEntry = SchedulePlaylist['entries'][number];

export const entryExpressions = ({ condition, duration }: PlaylistEntry) =>
  [condition, duration.kind === 'expression' ? duration.expression : undefined].filter(
    (source) => source !== undefined
  );
export const scheduleExpressions = ({ playlists }: { playlists: SchedulePlaylist[] }) =>
  playlists.flatMap(({ entries }) => entries.flatMap((entry) => entryExpressions(entry)));

export const scheduleWindowSchema = z
  .strictObject({
    name: nameSchema,
    weekdays: z
      .array(z.enum(weekdays))
      .min(1)
      .refine((days) => new Set(days).size === days.length, 'Weekdays must be unique'),
    start: startTime,
    end: endTime,
    playlist: nameSchema,
  })
  .refine(({ start, end }) => minuteOfDay(start) < minuteOfDay(end), {
    message: 'Window must end after it starts on the same day',
    path: ['end'],
  });
export type ScheduleWindow = z.infer<typeof scheduleWindowSchema>;

export function weeklyIntervals(windows: ScheduleWindow[]) {
  return windows
    .flatMap((window) =>
      window.weekdays.map((day) => {
        const dayStart = weekdays.indexOf(day) * minutesPerDay;
        return { window, start: dayStart + minuteOfDay(window.start), end: dayStart + minuteOfDay(window.end) };
      })
    )
    .toSorted((left, right) => left.start - right.start);
}

function uniqueNames(items: { name: string }[]): boolean {
  return new Set(items.map(({ name }) => name)).size === items.length;
}

export const scheduleConfigSchema = z
  .strictObject({
    address: capabilityAddressSchema,
    timeZone: z.string().refine(isTimeZone, 'Expected an IANA time zone'),
    fallback: scheduleSceneReferenceSchema,
    playlists: z.array(schedulePlaylistSchema).refine(uniqueNames, 'Playlist names must be unique'),
    windows: z.array(scheduleWindowSchema).max(maxWindows).refine(uniqueNames, 'Window names must be unique'),
  })
  .refine((config) => scheduleExpressions(config).length <= 512, 'Schedule exceeds 512 expressions')
  .refine(
    ({ playlists, windows }) => {
      const names = new Set(playlists.map(({ name }) => name));
      return windows.every(({ playlist }) => names.has(playlist));
    },
    { message: 'Each window must reference a configured playlist', path: ['windows'] }
  )
  .refine(
    ({ windows }) => {
      const intervals = weeklyIntervals(windows);
      return intervals.every(({ end }, index) => end <= (intervals[index + 1]?.start ?? Infinity));
    },
    { message: 'Windows on a shared weekday must not overlap', path: ['windows'] }
  );
export type ScheduleConfig = z.infer<typeof scheduleConfigSchema>;

export function schedulePins(config: ScheduleConfig): (ScheduleSceneReference & { completionModuleId?: string })[] {
  const entries = config.playlists.flatMap(({ entries }) =>
    entries.map(({ scene, duration }) =>
      duration.kind === 'done' ? { ...scene, completionModuleId: duration.moduleId } : scene
    )
  );
  return [config.fallback, ...entries];
}

/** Validates the original file bytes before decoding or parsing the schedule. */
export function parseScheduleConfigJson(bytes: Uint8Array): ScheduleConfig {
  if (bytes.byteLength > maxScheduleBytes) {
    throw new InvalidSchedule(`Schedule JSON exceeds ${maxScheduleBytes} bytes`);
  }
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new InvalidSchedule('Invalid schedule JSON');
  }
  return scheduleConfigSchema.parse(input);
}
