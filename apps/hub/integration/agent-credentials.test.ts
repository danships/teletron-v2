import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createConnection } from 'mysql2/promise';
import { SuperSave } from 'supersave';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { AgentRepository } from '../src/agents/agent-repository.js';
import type { AgentRecord } from '../src/agents/agent-record.js';
import { createDatabase } from '../src/db/database.js';
import { agentEntity } from '../src/db/schema/agent.js';
import { createCredential } from '../src/nodes/node-credentials.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
const databaseName = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const url = new URL(base);
url.pathname = `/${databaseName}`;
const cli = 'apps/hub/dist/agent-admin.js';
const tokenPattern = /ta1_[\w-]{43}/g;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

async function databaseCommand(sql: string) {
  const connection = await createConnection(base);
  try {
    await connection.query(sql);
  } finally {
    await connection.end();
  }
}

beforeAll(async () => databaseCommand(`CREATE DATABASE \`${databaseName}\``));
afterAll(async () => databaseCommand(`DROP DATABASE IF EXISTS \`${databaseName}\``));

async function withRows<T>(run: (database: Awaited<ReturnType<typeof createDatabase>>) => Promise<T>) {
  const database = await createDatabase(url.href);
  try {
    return await run(database);
  } finally {
    await database.close();
  }
}

function admin(arguments_: string[], terminal = false) {
  const command = terminal ? 'script' : process.execPath;
  // Only test-defined operations and names enter the shell. The PTY transcript goes to /dev/null.
  const argv = terminal ? ['-qec', `node ${cli} ${arguments_.join(' ')}`, '/dev/null'] : [cli, ...arguments_];
  return spawnSync(command, argv, { env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8', timeout: 5000 });
}

function issued(...arguments_: string[]) {
  const result = admin(arguments_, true);
  expect(result.status).toBe(0);
  const tokens = result.stdout.match(tokenPattern) ?? [];
  expect(tokens.length).toBe(1);
  return tokens[0]!;
}

function listed() {
  const result = admin(['list']);
  expect(result.status).toBe(0);
  expect(/ta1_|token_hash|[\da-f]{64}/.test(result.stdout + result.stderr)).toBe(false);
  return JSON.parse(result.stdout) as Omit<AgentRecord, 'id' | 'token_hash'>[];
}

it('AT-MCP01: provisions through a protected terminal and persists lifecycle across processes', async () => {
  const name = 'operator';
  const redirected = admin(['issue', name]);
  expect(redirected.status).toBe(1);
  expect(/ta1_/.test(redirected.stdout + redirected.stderr)).toBe(false);
  expect(listed().some((row) => row.name === name)).toBe(false);

  const first = issued('issue', name);
  const original = listed().find((row) => row.name === name);
  expect(original).toMatchObject({ name, revoked_at: null });
  expect(admin(['rotate', name]).status).toBe(1);
  expect(listed().find((row) => row.name === name)).toEqual(original);
  await withRows(async ({ agents, nodes }) => {
    expect(await agents.authenticate(first)).toEqual(original);
    expect(await agents.authenticate(createCredential([]).token)).toBeUndefined();
    expect(await agents.authenticate(`${first}\n`)).toBeUndefined();
    expect(await agents.authenticate(`ta1_${randomUUID().replaceAll('-', '').padEnd(43, 'A')}`)).toBeUndefined();
    const nodeAuthentication = await nodes.findByHash(digest(first));
    expect(nodeAuthentication.status).toBe('unauthorized');
  });
  const raw = await SuperSave.create(url.href);
  try {
    const records = await raw.addEntity<AgentRecord>(agentEntity);
    const rows = await records.getAll();
    const row = rows.find((entry) => entry.name === name);
    expect(row?.token_hash === digest(first)).toBe(true);
    expect(JSON.stringify(row).includes(first)).toBe(false);
  } finally {
    await raw.close();
  }

  const replacement = issued('rotate', name);
  const rotated = listed().find((row) => row.name === name);
  expect(rotated?.agent_id).toBe(original?.agent_id);
  expect(rotated?.created_at).toBe(original?.created_at);
  expect(rotated?.token_id).not.toBe(original?.token_id);
  await withRows(async ({ agents }) => {
    expect(await agents.authenticate(first)).toBeUndefined();
    expect(await agents.authenticate(replacement)).toEqual(rotated);
  });

  expect(admin(['revoke', name]).status).toBe(0);
  const revoked = listed().find((row) => row.name === name);
  expect(revoked?.revoked_at).toEqual(expect.any(String));
  expect(admin(['revoke', name]).status).toBe(0);
  expect(listed().find((row) => row.name === name)).toEqual(revoked);
  expect(admin(['issue', name], true).status).toBe(1);
  await withRows(async ({ agents }) => {
    expect(await agents.authenticate(first)).toBeUndefined();
    expect(await agents.authenticate(replacement)).toBeUndefined();
  });
  const restored = issued('rotate', name);
  await withRows(async ({ agents }) => {
    expect(await agents.authenticate(restored)).toMatchObject({ agent_id: original?.agent_id, revoked_at: null });
    expect(await agents.authenticate(replacement)).toBeUndefined();
  });
}, 25_000);

it('AT-MCP01: confirms an ambiguous write and recovers a lost issuance response by status and rotation', async () => {
  const raw = await SuperSave.create(url.href);
  try {
    const records = await raw.addEntity<AgentRecord>(agentEntity);
    const agents = new AgentRepository(records);
    const create = records.create.bind(records);
    vi.spyOn(records, 'create').mockRejectedValueOnce(new Error('Uncommitted write'));
    await expect(agents.issue('lost')).rejects.toThrow('Agent write unconfirmed');
    const before = await agents.list();
    expect(before.some((row) => row.name === 'lost')).toBe(false);

    vi.spyOn(records, 'create').mockImplementationOnce(async (record) => {
      await create(record);
      throw new Error('Lost write acknowledgement');
    });
    const lost = await agents.issue('lost');
    const confirmed = await agents.authenticate(lost.token);
    expect(confirmed?.token_id).toBe(lost.agent.token_id);
    expect(listed().find((row) => row.name === 'lost')).toEqual(lost.agent);
    const replacement = issued('rotate', 'lost', lost.agent.token_id, 'active');
    const current = await agents.authenticate(replacement);
    expect(current?.agent_id).toBe(lost.agent.agent_id);
    expect(await agents.authenticate(lost.token)).toBeUndefined();

    const rows = await records.getAll();
    const row = rows.find((entry) => entry.name === 'lost')!;
    const duplicate = await records.create({ ...row, id: undefined, agent_id: randomUUID(), name: 'duplicate' });
    expect(await agents.authenticate(replacement)).toBeUndefined();
    await records.deleteUsingId(duplicate.id!);
    await records.update({ ...row, issued_at: 'malformed' });
    try {
      expect(await agents.authenticate(replacement)).toBeUndefined();
    } finally {
      await records.update(row);
    }
  } finally {
    await raw.close();
  }
});

it('AT-MCP01: retries a specific revoke without revoking an intervening replacement', async () => {
  const name = 'revoke-retry';
  issued('issue', name);
  const original = listed().find((row) => row.name === name)!;
  const replacement = issued('rotate', name);
  const current = listed().find((row) => row.name === name)!;

  const stale = admin(['revoke', name, original.token_id]);
  expect(stale.status).toBe(1);
  expect(stale.stderr).toContain('Agent credential status changed');
  await withRows(async ({ agents }) => {
    expect(await agents.authenticate(replacement)).toEqual(current);
    expect(admin(['revoke', name, current.token_id]).status).toBe(0);
    const revoked = listed().find((row) => row.name === name);
    expect(revoked?.revoked_at).toEqual(expect.any(String));
    expect(admin(['revoke', name, current.token_id]).status).toBe(0);
    expect(listed().find((row) => row.name === name)).toEqual(revoked);
    expect(await agents.authenticate(replacement)).toBeUndefined();
  });
});

it.each(['revoke', 'rotate'] as const)(
  'AT-MCP01: rejects lost-output recovery after intervening %s',
  async (action) => {
    const name = `recovery-${action}`;
    const lost = issued('issue', name);
    const observed = listed().find((row) => row.name === name)!;
    const current = action === 'rotate' ? issued('rotate', name) : lost;
    if (action === 'revoke') expect(admin(['revoke', name]).status).toBe(0);
    const changed = listed().find((row) => row.name === name);

    const result = admin(['rotate', name, observed.token_id, 'active'], true);
    expect(result.status).toBe(1);
    expect(result.stdout.includes('Agent credential status changed')).toBe(true);
    expect(/ta1_/.test(result.stdout + result.stderr)).toBe(false);
    expect(listed().find((row) => row.name === name)).toEqual(changed);
    await withRows(async ({ agents }) => {
      expect(await agents.authenticate(lost)).toBeUndefined();
      expect(await agents.authenticate(current)).toEqual(action === 'rotate' ? changed : undefined);
    });
  }
);
