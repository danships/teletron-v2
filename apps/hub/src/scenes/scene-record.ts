import { sceneSchema } from '@teletron/protocol';
import { z } from 'zod';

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
      })
    )
    .min(1),
});
export type SceneRecord = z.infer<typeof sceneRecordSchema>;
