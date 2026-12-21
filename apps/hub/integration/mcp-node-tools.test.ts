import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { on, once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createConnection } from 'mysql2/promise';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { sendControlCommand } from '../src/control/control-client.js';
import { startControlServer } from '../src/control/control-server.js';
import { createDatabase } from '../src/db/database.js';
import { frame } from '../src/sessions/session.fixture.js';
import { createSessionServer } from '../src/sessions/websocket-server.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = new URL(parseTestDatabaseUrl(process.env['DATABASE_URL']));
const schema = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const grants = ['hdmi', 'offline'].map((instance) => ({ type: 'display:web', instance, scope: 'local' }));
const pairing = z.strictObject({ nodeId: z.uuid(), name: z.string(), tokenId: z.uuid(), token: z.string() });
let database: Awaited<ReturnType<typeof createDatabase>>;
let hub: ReturnType<typeof createSessionServer>;
let ipc: Awaited<ReturnType<typeof startControlServer>>;
let directory: string;
let endpoint: string;
let agent: { id: string; token: string };
let loseIssueResponse = false;
const log = vi.fn();
const client = new Client({ name: 'node-tools-test', version: '1' });
const sockets = new Set<WebSocket>();

async function runSql(sql: string) {
  const connection = await createConnection(base.href);
  await connection.query(sql).finally(() => connection.end());
}

beforeAll(async () => {
  await runSql(`CREATE DATABASE \`${schema}\``);
  database = await createDatabase(new URL(`/${schema}${base.search}${base.hash}`, base).href);
  const issued = await database.agents.issue('mcp-fixture');
  agent = { id: issued.agent.agent_id, token: issued.token };
  const mcp = { host: '', authenticate: (token: string) => database.agents.authenticate(token) };
  hub = createSessionServer(database.nodes, { log, mcp });
  await hub.listen(0);
  const address = hub.http.address();
  if (!address || typeof address === 'string') throw new Error('No hub port');
  mcp.host = `127.0.0.1:${address.port}`;
  endpoint = `http://${mcp.host}/mcp`;
  directory = await mkdtemp(path.join(tmpdir(), 'teletron-mcp-'));
  ipc = await startControlServer(path.join(directory, 'control.sock'), database.nodes, async (id) =>
    hub.registry.closeByTokenId(id, 4002)
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { authorization: `Bearer ${agent.token}` } },
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (!loseIssueResponse || typeof init?.body !== 'string' || !init.body.includes('v1_node_issue_token'))
          return response;
        loseIssueResponse = false;
        await response.arrayBuffer();
        throw new Error('Fixture lost the issue response');
      },
    })
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const socket of sockets) socket.terminate();
  sockets.clear();
});

afterAll(async () => {
  await client.close();
  await ipc?.close();
  await hub?.close();
  await database?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
  await runSql(`DROP DATABASE IF EXISTS \`${schema}\``);
});

async function call(name: string, arguments_: Record<string, unknown> = {}, isError = false) {
  const result = await client.callTool({ name, arguments: arguments_ });
  expect(result.isError ?? false).toBe(isError);
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent;
}

async function list(input: Record<string, unknown>, outcome = 'success') {
  const result = await call('v1_nodes_list', input, outcome !== 'success');
  expect(log.mock.lastCall).toEqual([
    { event: 'mcp-request', agentId: agent.id, operation: 'v1_nodes_list', status: 200, outcome },
  ]);
  return result;
}
const create = async (name: string) => pairing.parse(await call('v1_node_create', { name, grants }));
const issue = (nodeId: string, error = false) => call('v1_node_issue_token', { nodeId, grants }, error);
const target = ({ nodeId, tokenId }: { nodeId: string; tokenId: string }) => ({ nodeId, tokenId });
const revoke = (value: { nodeId: string; tokenId: string }, error = false) =>
  call('v1_node_revoke', target(value), error);

async function connect(value: z.infer<typeof pairing>, accepted: boolean) {
  const socket = new WebSocket(endpoint.replace(/^http/, 'ws').replace(/mcp$/, 'ws'));
  sockets.add(socket);
  await once(socket, 'open');
  const events = on(socket, accepted ? 'message' : 'close', accepted ? { close: ['close'] } : {});
  const hello = frame('hello', {
    nodeId: value.nodeId,
    nodeName: value.name,
    token: value.token,
    agentVersion: 'test',
    protocol: '1.0',
    resume: { sceneRev: null, dataRevisions: [] },
    manifest: {
      revision: 1,
      kind: 'pi',
      limits: { maxJsonBytes: 65_536, maxBinaryBytes: 65_536 },
      capabilities: ['hdmi', 'extra'].map((instance) => ({
        ...grants[0],
        instance,
        parameters: { target: 'web', viewport: { width: 800, height: 600 } },
      })),
    },
  });
  socket.send(JSON.stringify(hello));
  for await (const [data] of events) {
    if (!accepted) {
      expect(data).toBe(4002);
      return socket;
    }
    const message = JSON.parse(String(data)) as { type: string; body: unknown };
    if (message.type === 'welcome')
      expect(message.body).toMatchObject({
        capabilities: { granted: [`${value.name}/hdmi`], rejected: [`${value.name}/extra`] },
      });
    if (message.type === 'session.ready') return socket;
  }
  throw new Error('Socket closed before session.ready');
}

it.each(['invalid limit', 'unknown field'])('AT-MCP03 rejects list arguments with %s', async (reason) => {
  const input = reason === 'invalid limit' ? { limit: 51 } : { limit: 1, extra: agent.token };
  expect(await list(input, 'invalid_spec')).toMatchObject({ code: 'invalid_spec' });
});

it('AT-MCP03 shares pairing conflicts and exposes only granted displays, safe IDs and readiness', async () => {
  const wall = await create('wall');
  const collision = { type: 'node.create', name: wall.name, grants } as const;
  expect(await sendControlCommand(path.join(directory, 'control.sock'), collision)).toMatchObject({ ok: false });
  expect(await issue(wall.nodeId, true)).toMatchObject({ code: 'conflict' });
  expect(await call('v1_node_create', { name: 'invalid', grants: [...grants, ...grants] }, true)).toMatchObject({
    code: 'invalid_spec',
  });
  const live = await connect(wall, true);
  const discovery = await list({ afterName: 'v', limit: 1 });
  const tokens = [{ tokenId: wall.tokenId, revoked: false, grants }];
  const displays = [
    { address: 'wall/hdmi', ready: true },
    { address: 'wall/offline', ready: false },
  ];
  expect(discovery).toEqual({ items: [{ nodeId: wall.nodeId, name: wall.name, tokens, displays }] });
  const closed = once(live, 'close');
  expect(await revoke(wall)).toEqual({ ...target(wall), revoked: true, sessionClosed: true });
  await expect(closed.then(([code]) => code)).resolves.toBe(4002);
  await connect(wall, false);
  expect(await list({ limit: 1, afterName: 'wall' })).toEqual({ items: [] });
  expect(log.mock.calls.flat()).toContainEqual(
    expect.objectContaining({ agentId: agent.id, nodeId: wall.nodeId, tokenId: wall.tokenId, outcome: 'success' })
  );
  const audit = JSON.stringify(log.mock.calls);
  for (const secret of [wall.token, agent.token, createHash('sha256').update(wall.token).digest('hex')]) {
    expect(audit).not.toContain(secret);
    expect(JSON.stringify(discovery)).not.toContain(secret);
  }
});

it('AT-MCP03 recovers zero active tokens and preserves a replacement after a lost issue response', async () => {
  const wall = await create('recovery');
  await create('reset');
  await revoke(wall);
  vi.spyOn(database.nodes, 'save').mockRejectedValueOnce(new Error('private write error'));
  await issue(wall.nodeId, true);
  expect(await list({ afterName: 'r', limit: 1 })).toMatchObject({
    items: [{ tokens: [{ tokenId: wall.tokenId, revoked: true }] }],
  });
  loseIssueResponse = true;
  await expect(issue(wall.nodeId)).rejects.toThrow('Fixture lost the issue response');
  const issuance = log.mock.calls
    .flat()
    .findLast(
      (entry) => entry.nodeId === wall.nodeId && entry.operation === 'node.issue-token' && entry.outcome === 'success'
    );
  const tokenId = z.uuid().parse(issuance?.tokenId);
  await revoke({ nodeId: wall.nodeId, tokenId });
  const replacement = pairing.parse(await issue(wall.nodeId));
  expect(await revoke({ nodeId: wall.nodeId, tokenId }, true)).toMatchObject({ code: 'unavailable' });
  const tokens = [
    { tokenId: replacement.tokenId, revoked: false },
    { tokenId, revoked: true },
  ];
  expect(await list({ limit: 1, afterName: 'r' })).toMatchObject({ items: [{ tokens }], nextAfterName: 'recovery' });
  await connect(replacement, true);
});

it('AT-MCP03 distinguishes unknown revoke commit and confirmed revoke with failed close', async () => {
  const wall = await create('faults');
  await connect(wall, true);
  const persist = database.nodes.save.bind(database.nodes);
  vi.spyOn(database.nodes, 'save').mockImplementationOnce(async (record) => {
    await persist(record);
    vi.spyOn(database.nodes, 'read').mockRejectedValueOnce(new Error('private read error'));
    throw new Error('private write acknowledgement');
  });
  expect(await revoke(wall, true)).toMatchObject({ code: 'outcome_unknown' });
  await connect(wall, false);
  const replacement = pairing.parse(await issue(wall.nodeId));
  await connect(replacement, true);
  vi.spyOn(hub.registry, 'closeByTokenId').mockImplementation(() => {
    throw new Error('private close error');
  });
  expect(await revoke(replacement)).toEqual({ ...target(replacement), revoked: true, sessionClosed: false });
  await connect(replacement, false);
  expect(hub.registry.current(replacement.tokenId)).toBeDefined();
  expect(log.mock.calls.flat()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ agentId: agent.id, tokenId: wall.tokenId, outcome: 'outcome_unknown' }),
      expect.objectContaining({ agentId: agent.id, tokenId: replacement.tokenId, outcome: 'session_close_failed' }),
    ])
  );
  expect(JSON.stringify(log.mock.calls)).not.toContain('private');
});
