import { expect, it } from 'vitest';
import { createNodeSchema, issueNodeTokenSchema, revokeNodeTokenSchema } from './node-command-schema.js';

const nodeId = '00000000-0000-4000-8000-000000000001';
const tokenId = '00000000-0000-4000-8000-000000000002';
const grants = [{ type: 'display:web', instance: 'hdmi', scope: 'local' }];
it.each([
  ['create', createNodeSchema, { name: 'wall', grants }],
  ['issue', issueNodeTokenSchema, { nodeId, grants }],
  ['revoke', revokeNodeTokenSchema, { nodeId, tokenId }],
] as const)('accepts valid %s input and rejects an extra field', (_operation, schema, input) => {
  expect(schema.parse(input)).toEqual(input);
  expect(schema.safeParse({ ...input, extra: true }).success).toBe(false);
});
