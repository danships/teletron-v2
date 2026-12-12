import {
  capabilityInstanceSchema,
  nodeIdSchema,
  nodeNameSchema,
  sceneSchema,
  tokenGrantSchema,
  tokenIdSchema,
} from '@teletron/protocol';
import { z } from 'zod';

export const sceneCommand = z.strictObject({
  name: nodeNameSchema,
  nodeId: nodeIdSchema,
  instance: capabilityInstanceSchema,
  scene: sceneSchema,
});
export type SceneCommand = z.infer<typeof sceneCommand>;

export const sceneReference = z.strictObject({ ok: z.literal(true), sceneId: z.string(), versionId: z.uuid() });
export type SceneReference = z.infer<typeof sceneReference>;

export const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('node.create'), name: nodeNameSchema, grants: tokenGrantSchema }),
  z.strictObject({ type: z.literal('node.revoke'), nodeId: nodeIdSchema, tokenId: tokenIdSchema }),
  z.strictObject({ type: z.literal('node.issue-token'), nodeId: nodeIdSchema, grants: tokenGrantSchema }),
  sceneCommand.extend({ type: z.literal('scene.apply') }),
  sceneCommand.extend({ type: z.literal('scene.stage') }),
]);
export type Command = z.infer<typeof commandSchema>;
export const responseSchema = z.union([
  z.strictObject({ ok: z.literal(false), error: z.string() }),
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(true), nodeId: nodeIdSchema, name: nodeNameSchema, token: z.string() }),
  sceneReference,
  sceneReference.extend({ revision: z.number().int().positive() }),
]);
export type Response = z.infer<typeof responseSchema>;
export const MAX_BYTES = 128 * 1024;
