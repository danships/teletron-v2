import { nodeNameSchema } from '@teletron/protocol';
import { z } from 'zod';

const timestamp = z.iso.datetime();
export const agentSchema = z.strictObject({
  id: z.string().min(1).exactOptional(),
  agent_id: z.uuid(),
  name: nodeNameSchema,
  token_id: z.uuid(),
  token_hash: z.string().regex(/^[a-f0-9]{64}$/),
  created_at: timestamp,
  issued_at: timestamp,
  revoked_at: timestamp.nullable(),
});

export type AgentRecord = z.infer<typeof agentSchema>;

export function agentMetadata({ agent_id, name, token_id, created_at, issued_at, revoked_at }: AgentRecord) {
  return { agent_id, name, token_id, created_at, issued_at, revoked_at };
}
