import { capabilityAddressSchema, sceneSchema } from '@teletron/protocol';
import { z } from 'zod';

export const sceneActorSchema = z.union([z.uuid(), z.literal('local-control')]);
export type SceneActor = z.infer<typeof sceneActorSchema>;

export const sceneVersionSchema = z
  .strictObject({
    id: z.uuid(),
    version: z.number().int().positive(),
    spec: sceneSchema,
    created_at: z.iso.datetime(),
    actor: sceneActorSchema.exactOptional(),
    restored_from_version_id: z.uuid().optional(),
    rollback_address: capabilityAddressSchema.optional(),
    rollback_expected_revision: z.int().nonnegative().optional(),
  })
  .refine((version) => {
    const fields = [version.restored_from_version_id, version.rollback_address, version.rollback_expected_revision];
    const present = fields.filter((field) => field !== undefined).length;
    return present === 0 || (present === 3 && version.actor !== undefined);
  });
export type SceneVersion = z.infer<typeof sceneVersionSchema>;

export const sceneRecordSchema = z.strictObject({
  id: z.string().exactOptional(),
  name: z.string().min(1).max(63),
  created_at: z.iso.datetime(),
  versions: z.array(sceneVersionSchema).min(1),
});
export type SceneRecord = z.infer<typeof sceneRecordSchema>;
