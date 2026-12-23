import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createConnection } from 'mysql2/promise';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { scene } from '../src/scenes/scene.fixture.js';
import { scheduleFixture } from '../src/scheduling/schedule-fixtures.js';
import { createSessionServer } from '../src/sessions/websocket-server.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = new URL(parseTestDatabaseUrl(process.env['DATABASE_URL']));
const schema = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const preview = 'v1_schedule_preview';
const apply = 'v1_schedule_apply';
const enable = 'v1_schedule_enable';
const disable = 'v1_schedule_disable';
const log = vi.fn();
const clients: Client[] = [];
let database: Awaited<ReturnType<typeof createDatabase>>;
let hub: ReturnType<typeof createSessionServer>;
let first: Client;
let second: Client;
let actor: string;
let loseResponse = false;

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
        if (!loseResponse || typeof init?.body !== 'string' || !init.body.includes(apply)) return response;
        loseResponse = false;
        await response.arrayBuffer();
        throw new Error('Fixture lost the committed response');
      },
    })
  );
  return { client, id: agent.agent_id };
}

beforeAll(async () => {
  await sql(`CREATE DATABASE \`${schema}\``);
  database = await createDatabase(new URL(`/${schema}`, base).href);
  const mcp = { host: '', authenticate: (token: string) => database.agents.authenticate(token) };
  hub = createSessionServer(database.nodes, { scenes: database.scenes, log, mcp });
  await hub.listen(0);
  const binding = hub.http.address();
  if (!binding || typeof binding === 'string') throw new Error('No hub port');
  mcp.host = `127.0.0.1:${binding.port}`;
  const url = `http://${mcp.host}/mcp`;
  ({ client: first, id: actor } = await connect(url, 'schedule-first'));
  ({ client: second } = await connect(url, 'schedule-second'));
});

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
  return { config, address, pin, node };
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

it('AT-MCP05 previews windows and gaps read-only and validates bytes, schema, CEL and pins', async () => {
  const { config, address, pin, node } = await seed('schedule-preview');
  Object.assign(config.playlists[0]!.entries[0]!, { condition: 'true' });
  const before = await node();
  const write = vi.spyOn(database.nodes, 'save');
  const publish = vi.spyOn(hub.registry, 'publishScene');
  const inputs = vi.spyOn(hub.sources, 'expressionInputs');
  const json = JSON.stringify(config);
  const at = '2026-01-04T01:20:00.000Z';
  expect(await call(preview, { json, at })).toEqual({
    address,
    timeZone: config.timeZone,
    at,
    window: config.windows[0],
    playlist: 'clock',
    entries: [{ scene: pin, duration: config.playlists[0]!.entries[0]!.duration, hasCondition: true }],
    fallback: pin,
    activationRequired: true,
  });
  expect(await call(preview, { json, at: '2026-01-04T02:20:00Z' })).toMatchObject({
    window: null,
    playlist: null,
    entries: [],
    fallback: pin,
  });
  await call(preview, { json: json.padEnd(262_144), at });
  await call(preview, { json: json.padEnd(262_145) }, 'invalid_spec');
  await call(preview, { json, at: '2026-01-04T02:20:00+01:00' }, 'invalid_spec');
  await call(preview, { json, actor }, 'invalid_spec');
  await call(preview, { json: JSON.stringify({ ...config, extra: true }) }, 'invalid_spec');
  const missing = { ...config, fallback: { ...pin, versionId: randomUUID() } };
  await call(preview, { json: JSON.stringify(missing) }, 'unavailable');
  Object.assign(config.playlists[0]!.entries[0]!, { condition: 'private_fixture(' });
  await call(preview, { json: JSON.stringify(config) }, 'invalid_spec');
  await call(apply, save(config), 'invalid_spec');
  expect(await node()).toEqual(before);
  for (const effect of [write, publish, inputs]) expect(effect).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain('private_fixture');
  await database.nodes.rememberDisplayLimits(before, ['hdmi'], 1);
  await call(preview, { json }, 'invalid_spec');
});

it('AT-MCP05 reconciles a lost response using original arguments and rejects a replaced candidate', async () => {
  const { config, address, node } = await seed('schedule-retry');
  const original = save(config);
  await call(apply, { json: original.json, requestId: original.requestId }, 'invalid_spec');
  loseResponse = true;
  await expect(first.callTool({ name: apply, arguments: original })).rejects.toThrow('Fixture lost');
  const observed = await status(address);
  const versionId = observed?.['candidateVersionId'];
  expect(observed).toMatchObject({ assignment: null, candidateSaveRequestId: original.requestId });
  expect(await status(address, second)).not.toHaveProperty('candidateSaveRequestId');
  expect(await call(apply, original)).toEqual({ address, versionId });
  expect(await call(apply, save(config, versionId))).toEqual({ address, versionId });
  await call(apply, { ...original, expectedCandidateVersionId: versionId }, 'conflict');
  const saved = await node();
  expect(saved.schedules?.[0]?.versions).toMatchObject([
    { id: versionId, actor, save_request_id: original.requestId, save_expected_candidate_version_id: null },
  ]);
  const replacement = save({ ...config, timeZone: 'UTC' }, versionId);
  const next = await call(apply, replacement, undefined, second);
  await call(apply, original, 'conflict');
  await call(apply, save(config), 'conflict');
  const replaced = await node();
  expect(replaced.schedules?.[0]).toMatchObject({
    candidate_version_id: next?.['versionId'],
    versions: [{ id: versionId }, { id: next?.['versionId'] }],
  });
  expect(log).toHaveBeenCalledWith({
    event: 'mcp-schedule-tool',
    agentId: actor,
    operation: apply,
    outcome: 'conflict',
    address,
    requestId: original.requestId,
    expectedCandidateVersionId: null,
  });
});

it('AT-MCP05 accepts only one concurrent replacement and sanitizes an uncertain save', async () => {
  const { config, address, node } = await seed('schedule-competing');
  const versionId = await saveVersion(config);
  const persist = database.nodes.save.bind(database.nodes);
  const write = vi.spyOn(database.nodes, 'save');
  const candidates = ['UTC', 'Europe/London'].map((timeZone) => save({ ...config, timeZone }, versionId));
  const results = await Promise.all(
    candidates.map((arguments_, index) =>
      (index === 0 ? first : second).callTool({ name: apply, arguments: arguments_ })
    )
  );
  expect(results.filter(({ isError }) => isError).map(({ structuredContent }) => structuredContent)).toMatchObject([
    { code: 'conflict' },
  ]);
  expect(write).toHaveBeenCalledTimes(1);
  const acknowledged = results.find(({ isError }) => !isError)?.structuredContent?.['versionId'];
  const original = save({ ...config, timeZone: 'Asia/Tokyo' }, acknowledged);
  write.mockImplementationOnce(async (record) => {
    await persist(record);
    throw new Error('private storage detail');
  });
  const result = await call(apply, original, 'outcome_unknown');
  const observed = await status(address);
  expect(observed).toMatchObject({ candidateSaveRequestId: original.requestId });
  expect(await call(apply, original)).toEqual({ address, versionId: observed?.['candidateVersionId'] });
  const saved = await node();
  expect(saved.schedules?.[0]?.versions).toHaveLength(3);
  expect(write).toHaveBeenCalledTimes(2);
  expect(JSON.stringify({ result, audit: log.mock.calls })).not.toContain('private storage detail');
});

it('AT-MCP05 checks queued activation pointers and saves the static transition atomically', async () => {
  const { config, address, pin, node } = await seed('schedule-transition');
  const versionId = await saveVersion(config);
  const expectedActiveVersionId = versionId;
  expect(await call(enable, { address, versionId })).toEqual({ address, revision: 1 });
  const nextVersion = await saveVersion({ ...config, timeZone: 'UTC' }, versionId);
  const run = vi.spyOn(database.nodes, 'run');
  const { promise, resolve } = Promise.withResolvers<void>();
  const held = database.nodes.run(() => promise);
  const promote = call(enable, { address, versionId: nextVersion });
  await vi
    .waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    .catch((error: unknown) => {
      resolve();
      throw error;
    });
  const staleEnable = call(enable, { address, versionId }, 'conflict');
  const staleDisable = call(disable, { address, ...pin, expectedActiveVersionId }, 'conflict');
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(4)).finally(resolve);
  await held;
  expect(await promote).toEqual({ address, revision: 2 });
  await Promise.all([staleEnable, staleDisable]);
  const write = vi.spyOn(database.nodes, 'save');
  const staticPin = { address, ...pin, expectedActiveVersionId: nextVersion };
  await call(disable, { ...staticPin, sceneId: 'private_fixture_pin' }, 'unavailable');
  expect(JSON.stringify(log.mock.calls)).not.toContain('private_fixture_pin');
  expect(await call(disable, staticPin)).toEqual({ address, revision: 3 });
  const current = await node();
  expect(write).toHaveBeenCalledExactlyOnceWith(current);
  expect(current.schedules?.[0]).not.toHaveProperty('active_version_id', expect.anything());
  expect(current.schedules?.[0]).toMatchObject({
    candidate_version_id: nextVersion,
    versions: [{ id: versionId }, { id: nextVersion }],
  });
  expect(await status(address)).toMatchObject({ assignment: { ...pin, revision: 3 } });
  expect(await call(disable, { ...staticPin, expectedActiveVersionId: null })).toEqual({ address, revision: 3 });
  expect(write).toHaveBeenCalledTimes(1);
});
