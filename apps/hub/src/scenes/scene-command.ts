import { capabilityInstanceSchema, nodeIdSchema, nodeNameSchema, sceneSchema } from '@teletron/protocol';
import { z } from 'zod';

export const sceneCommand = z.strictObject({
  name: nodeNameSchema,
  nodeId: nodeIdSchema,
  instance: capabilityInstanceSchema,
  scene: sceneSchema,
});
export type SceneCommand = z.infer<typeof sceneCommand>;
