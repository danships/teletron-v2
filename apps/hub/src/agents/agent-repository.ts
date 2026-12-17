import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { nodeNameSchema } from '@teletron/protocol';
import type { Repository } from 'supersave';
import { agentMetadata, agentSchema, type AgentRecord } from './agent-record.js';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export type AgentCredentialExpectation = { tokenId: string; lifecycle: 'active' | 'revoked' };

export class StaleAgentCredentialError extends Error {
  constructor() {
    super('Agent credential status changed. Run list and review the current status.');
  }
}

function parseAgent(row: AgentRecord) {
  const parsed = agentSchema.safeParse(row);
  if (!parsed.success || !parsed.data.id) throw new Error('Invalid stored agent');
  return parsed.data;
}

// Only the host maintenance process writes, with the same exclusive lock as the hub.
export class AgentRepository {
  constructor(private readonly records: Repository<AgentRecord>) {}

  async list() {
    const rows = await this.records.getAll();
    return rows.map((row) => agentMetadata(parseAgent(row)));
  }

  async authenticate(token: string) {
    if (token.length !== 47 || !/^ta1_[\w-]{42}[AEIMQUYcgkosw048]$/.test(token)) return undefined;
    try {
      const digest = hash(token);
      const [row] = await this.find('token_hash', digest);
      if (row?.token_hash === digest && row.revoked_at === null) return agentMetadata(row);
    } catch {
      // Missing, malformed, ambiguous and unavailable records all fail closed.
    }
    return undefined;
  }

  async issue(name: string) {
    const [existing] = await this.find('name', nodeNameSchema.parse(name));
    if (existing) throw new Error('Agent name already reserved');
    return this.renew(name);
  }

  async rotate(name: string, expected?: AgentCredentialExpectation) {
    const existing = await this.requireAgent(name);
    const lifecycle = existing.revoked_at === null ? 'active' : 'revoked';
    if (expected && (existing.token_id !== expected.tokenId || lifecycle !== expected.lifecycle)) {
      throw new StaleAgentCredentialError();
    }
    return this.renew(name, existing);
  }

  async revoke(name: string, tokenId?: string) {
    const existing = await this.requireAgent(name);
    if (tokenId !== undefined && existing.token_id !== tokenId) throw new StaleAgentCredentialError();
    if (existing.revoked_at !== null) return agentMetadata(existing);
    return this.persist({ ...existing, revoked_at: new Date().toISOString() });
  }

  private async requireAgent(name: string) {
    const [existing] = await this.find('name', nodeNameSchema.parse(name));
    if (existing?.name !== name) throw new Error('Agent unavailable');
    return existing;
  }

  private async find(field: 'name' | 'token_hash', value: string) {
    const rows = await this.records.getByQuery(this.records.createQuery().eq(field, value).limit(2));
    if (rows.length > 1) throw new Error('Ambiguous agent');
    return rows.map((row) => parseAgent(row));
  }

  private async renew(name: string, existing?: AgentRecord) {
    const issued = new Date().toISOString();
    const token = `ta1_${randomBytes(32).toString('base64url')}`;
    const token_hash = hash(token);
    const [existingToken] = await this.find('token_hash', token_hash);
    if (existingToken) throw new Error('Agent credential conflict');
    const agent = await this.persist({
      ...existing,
      name,
      agent_id: existing?.agent_id ?? randomUUID(),
      token_id: randomUUID(),
      token_hash,
      created_at: existing?.created_at ?? issued,
      issued_at: issued,
      revoked_at: null,
    });
    return { agent, token };
  }

  private async persist(record: AgentRecord) {
    try {
      await (record.id ? this.records.update(record) : this.records.create(record));
    } catch {
      // A failed acknowledgement may follow a committed document write.
    }
    try {
      const [saved] = await this.find('name', record.name);
      if (saved?.token_hash === record.token_hash && sameLifecycle(saved, record)) return agentMetadata(saved);
    } catch {
      // The operator must reconcile an unknown result through list.
    }
    throw new Error('Agent write unconfirmed');
  }
}

function sameLifecycle(saved: AgentRecord, expected: AgentRecord) {
  return (
    (expected.id === undefined || saved.id === expected.id) &&
    JSON.stringify(agentMetadata(saved)) === JSON.stringify(agentMetadata(expected))
  );
}
