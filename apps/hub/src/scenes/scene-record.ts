import { capabilityAddressSchema, sceneSchema } from '@teletron/protocol';
import { z } from 'zod';

export const sceneActorSchema = z.union([z.uuid(), z.literal('local-control')]);
export type SceneActor = z.infer<typeof sceneActorSchema>;

const rollbackSchema = z.strictObject({
  restored_from_version_id: z.uuid(),
  rollback_address: capabilityAddressSchema,
  rollback_expected_revision: z.int().nonnegative(),
});
export const sceneVersionSchema = z
  .strictObject({
    id: z.uuid(),
    version: z.number().int().positive(),
    spec: sceneSchema,
    created_at: z.iso.datetime(),
    actor: sceneActorSchema.exactOptional(),
    ...rollbackSchema.partial().shape,
  })
  .refine(({ actor, ...version }) => {
    const fields = [version.restored_from_version_id, version.rollback_address, version.rollback_expected_revision];
    return (
      fields.every((value) => value === undefined) ||
      (actor !== undefined && fields.every((value) => value !== undefined))
    );
  });
export type SceneVersion = z.infer<typeof sceneVersionSchema>;

export const sceneRecordSchema = z.strictObject({
  id: z.string().exactOptional(),
  name: z.string().min(1).max(63),
  created_at: z.iso.datetime(),
  versions: z.array(sceneVersionSchema).min(1),
});
export type SceneRecord = z.infer<typeof sceneRecordSchema>;
