import { capabilityInstanceSchema } from '@teletron/protocol';
import { z } from 'zod';
import { scheduleConfigSchema } from './schedule-config.js';

export const scheduleVersionSchema = z.strictObject({
  id: z.uuid(),
  config: scheduleConfigSchema,
  actor: z.string().min(1),
  created_at: z.iso.datetime(),
  restored_from_version_id: z.uuid().optional(),
  save_request_id: z.uuid().optional(),
  save_expected_candidate_version_id: z.uuid().nullable().optional(),
});
export type ScheduleVersion = z.infer<typeof scheduleVersionSchema>;

export const scheduleRecordSchema = z
  .strictObject({
    instance: capabilityInstanceSchema,
    candidate_version_id: z.uuid(),
    active_version_id: z.uuid().optional(),
    versions: z.array(scheduleVersionSchema).min(1),
  })
  .refine(({ versions, candidate_version_id, active_version_id }) => {
    const ids = new Set(versions.map(({ id }) => id));
    return (
      ids.size === versions.length &&
      ids.has(candidate_version_id) &&
      (active_version_id === undefined || ids.has(active_version_id))
    );
  });
export type ScheduleRecord = z.infer<typeof scheduleRecordSchema>;
