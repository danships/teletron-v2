import { expect, it } from 'vitest';
import { agentSchema, type AgentRecord } from './agent-record.js';

const record = {
  agent_id: 'b465e6a1-f3ed-4db2-8e74-a584684a7d95',
  name: 'operator',
  token_id: '2b6b2626-ec40-48c7-8fd4-1cb7cbdd078a',
  token_hash: 'a'.repeat(64),
  created_at: '2026-01-01T00:00:00Z',
  issued_at: '2026-01-01T00:00:00Z',
  revoked_at: null,
} satisfies AgentRecord;

it('accepts new and stored agent records', () => {
  expect(agentSchema.safeParse(record).success).toBe(true);
  expect(agentSchema.safeParse({ ...record, id: 'stored-id', revoked_at: record.issued_at }).success).toBe(true);
});

it('rejects unknown and missing required fields', () => {
  expect(agentSchema.safeParse({ ...record, extra: true }).success).toBe(false);
  for (const field of Object.keys(record)) {
    const incomplete: Record<string, unknown> = { ...record };
    delete incomplete[field];
    expect(agentSchema.safeParse(incomplete).success, field).toBe(false);
  }
});

it.each([
  ['non-hex', 'g'.repeat(64)],
  ['short', 'a'.repeat(63)],
  ['uppercase', 'A'.repeat(64)],
])('rejects a %s digest', (_label, token_hash) => {
  expect(agentSchema.safeParse({ ...record, token_hash }).success).toBe(false);
});

it.each([
  ['agent_id', 'invalid-uuid'],
  ['token_id', 'invalid-uuid'],
  ['id', ''],
  ['name', 42],
  ['token_hash', false],
  ['revoked_at', true],
  ['created_at', 'yesterday'],
  ['revoked_at', 'yesterday'],
])('rejects invalid %s (%j)', (field, value) => {
  expect(agentSchema.safeParse({ ...record, [field]: value }).success).toBe(false);
});
