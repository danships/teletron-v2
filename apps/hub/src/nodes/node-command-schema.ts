import { nodeIdSchema, nodeNameSchema, tokenGrantSchema, tokenIdSchema } from '@teletron/protocol';
import { z } from 'zod';

export const createNodeSchema = z.strictObject({ name: nodeNameSchema, grants: tokenGrantSchema });
export const issueNodeTokenSchema = z.strictObject({ nodeId: nodeIdSchema, grants: tokenGrantSchema });
export const revokeNodeTokenSchema = z.strictObject({ nodeId: nodeIdSchema, tokenId: tokenIdSchema });
export const nodeCommandSchemas = [
  createNodeSchema.extend({ type: z.literal('node.create') }),
  issueNodeTokenSchema.extend({ type: z.literal('node.issue-token') }),
  revokeNodeTokenSchema.extend({ type: z.literal('node.revoke') }),
] as const;
export type NodeCommand = z.infer<(typeof nodeCommandSchemas)[number]>;
