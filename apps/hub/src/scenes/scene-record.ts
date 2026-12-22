import { sceneSchema } from '@teletron/protocol';
import { z } from 'zod';

export const sceneActorSchema = z.union([z.uuid(), z.literal('local-control')]);
export type SceneActor = z.infer<typeof sceneActorSchema>;

export const sceneRecordSchema = z.strictObject({
  id: z.string().exactOptional(),
  name: z.string().min(1).max(63),
  created_at: z.iso.datetime(),
  versions: z
    .array(
      z.strictObject({
        id: z.uuid(),
        version: z.number().int().positive(),
        spec: sceneSchema,
        created_at: z.iso.datetime(),
        actor: sceneActorSchema.exactOptional(),
      })
    )
    .min(1),
});
export type SceneRecord = z.infer<typeof sceneRecordSchema>;
