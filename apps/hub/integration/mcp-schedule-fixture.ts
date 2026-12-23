import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createConnection } from 'mysql2/promise';
import { afterAll, afterEach, beforeAll, expect, vi } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { scene } from '../src/scenes/scene.fixture.js';
import { scheduleFixture } from '../src/scheduling/schedule-fixtures.js';
import { createSessionServer } from '../src/sessions/websocket-server.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = new URL(parseTestDatabaseUrl(process.env['DATABASE_URL']));
const schema = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const apply = 'v1_schedule_apply';
const log = vi.fn();
const clients: Client[] = [];
let database: Awaited<ReturnType<typeof createDatabase>>;
let hub: ReturnType<typeof createSessionServer>;
let first: Client;
let second: Client;
let actor: string;
let port = 0;
let lostTool: string | undefined;
export const loseNextResponse = (name: string) => (lostTool = name);

async function sql(statement: string) {
  const connection = await createConnection(base.href);
  await connection.query(statement).finally(() => connection.end());
}

async function connect(endpoint: string, name: string) {
  const { agent, token } = await database.agents.issue(name);
  const client = new Client({ name, version: '1' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (!lostTool || typeof init?.body !== 'string' || !init.body.includes(lostTool)) return response;
        lostTool = undefined;
        await response.arrayBuffer();
        throw new Error('Fixture lost the committed response');
      },
    })
  );
  return { client, id: agent.agent_id };
}

async function start() {
  database = await createDatabase(new URL(`/${schema}`, base).href);
  const mcp = { host: '', authenticate: (token: string) => database.agents.authenticate(token) };
  hub = createSessionServer(database.nodes, { scenes: database.scenes, log, mcp });
  await hub.listen(port);
  const binding = hub.http.address();
  if (!binding || typeof binding === 'string') throw new Error('No hub port');
  port = binding.port;
  mcp.host = `127.0.0.1:${port}`;
}

export async function restart() {
  await hub.close();
  await database.close();
  await start();
}

beforeAll(async () => {
  await sql(`CREATE DATABASE \`${schema}\``);
  await start();
  const url = `http://127.0.0.1:${port}/mcp`;
  ({ client: first, id: actor } = await connect(url, 'schedule-first'));
  ({ client: second } = await connect(url, 'schedule-second'));
});

afterEach(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await hub?.close();
  await database?.close();
  await sql(`DROP DATABASE IF EXISTS \`${schema}\``);
});

async function call(name: string, arguments_: Record<string, unknown>, code?: string, client = first) {
  const result = await client.callTool({ name, arguments: arguments_ });
  expect(result.isError ?? false, JSON.stringify(result.structuredContent)).toBe(Boolean(code));
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  if (code) expect(result.structuredContent).toMatchObject({ code });
  return result.structuredContent;
}

async function seed(name: string) {
  const paired = await call('v1_node_create', {
    name,
    grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
  });
  const nodeId = String(paired?.['nodeId']);
  const pin = await database.scenes.stage(name, nodeId, 'hdmi', scene);
  const address = `${name}/hdmi`;
  const config = { ...scheduleFixture(), address, fallback: pin };
  config.playlists[0]!.entries[0]!.scene = pin;
  const node = async () => {
    const records = await database.nodes.read();
    return records.find(({ node_id }) => node_id === nodeId)!;
  };
  return { config, address, pin, node, nodeId };
}

const status = (address: string, client = first) => call('v1_display_status', { address }, undefined, client);
const save = (config: unknown, expectedCandidateVersionId: unknown = null) => ({
  json: JSON.stringify(config),
  requestId: randomUUID(),
  expectedCandidateVersionId,
});
async function saveVersion(config: unknown, expected?: unknown) {
  const result = await call(apply, save(config, expected));
  return result?.['versionId'];
}

export { actor, apply, call, database, first, hub, log, save, saveVersion, second, seed, status };
