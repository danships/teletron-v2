import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createConnection } from 'mysql2/promise';
import { SuperSave } from 'supersave';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { configureSources } from '../src/config/sources.js';
import { weatherConfigurationMessage } from '../src/config/weather.js';
import { youtubeConfigurationMessage } from '../src/config/youtube.js';
import { createDatabase } from '../src/db/database.js';
import { nodeEntity } from '../src/db/schema/node.js';
import { sceneEntity } from '../src/db/schema/scene.js';
import type { NodeRecord } from '../src/nodes/node-record.js';
import type { SceneRecord } from '../src/scenes/scene-record.js';
import { scene } from '../src/scenes/scene.fixture.js';
import { scheduleFixture } from '../src/scheduling/schedule-fixtures.js';
import { applySchedule } from '../src/scheduling/schedule-command.js';
import { createSessionServer } from '../src/sessions/websocket-server.js';
import { callMcp, connectMcp } from './mcp-client.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
const name = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const url = new URL(`/${name}`, base).href;
const old = '2020-01-01T00:00:00.000Z';
const coordinates = { WEATHER_LATITUDE: '52', WEATHER_LONGITUDE: '5' };
const providers = { ...coordinates, YOUTUBE_API_KEY: 'test-key', YOUTUBE_CHANNEL_ID: 'test-channel' };
let database: Awaited<ReturnType<typeof createDatabase>>;
let server: ReturnType<typeof createSessionServer>;
let raw: SuperSave;
let client: Awaited<ReturnType<typeof connectMcp>>;
let actor: string;
let token: string;
let loseResponse = false;

async function openControl() {
  const mcp = { host: '', authenticate: database.agents.authenticate.bind(database.agents) };
  server = createSessionServer(database.nodes, { scenes: database.scenes, mcp });
  await server.listen(0);
  const binding = server.http.address();
  if (!binding || typeof binding === 'string') throw new Error('No hub port');
  mcp.host = `127.0.0.1:${binding.port}`;
  client = await connectMcp(binding.port, token, async (input, init) => {
    const response = await fetch(input, init);
    if (!loseResponse) return response;
    loseResponse = false;
    await response.arrayBuffer();
    throw new Error('Fixture lost the committed response');
  });
}

async function stop() {
  await client?.close();
  await server?.close();
  await database?.close();
}

beforeAll(async () => {
  const connection = await createConnection(base);
  await connection.query(`CREATE DATABASE \`${name}\``);
  await connection.end();
  raw = await SuperSave.create(url);
  database = await createDatabase(url);
  const issued = await database.agents.issue('schedule-acceptance');
  actor = issued.agent.agent_id;
  token = issued.token;
  await openControl();
});

afterAll(async () => {
  await stop();
  await raw?.close();
  const connection = await createConnection(base);
  await connection.query(`DROP DATABASE \`${name}\``);
  await connection.end();
});

async function seedDisplay(name: string) {
  const rows = await raw.addEntity<NodeRecord>(nodeEntity);
  return rows.create({
    name,
    node_id: randomUUID(),
    created_at: old,
    tokens: [
      {
        id: randomUUID(),
        token_hash: randomUUID().replaceAll('-', '').repeat(2),
        created_at: old,
        revoked_at: null,
        grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
      },
    ],
  });
}

function configFor(address: string, fallback: { sceneId: string; versionId: string }, entry = fallback) {
  const config = scheduleFixture();
  config.playlists[0]!.entries[0]!.scene = entry;
  return { ...config, address, fallback };
}

const apply = 'v1_schedule_apply';
const call = (name: string, arguments_: Record<string, unknown>, error?: string) =>
  callMcp(client, name, arguments_, error);
const command = (config: unknown, expectedCandidateVersionId: unknown = null) => ({
  json: JSON.stringify(config),
  requestId: randomUUID(),
  expectedCandidateVersionId,
});

it('AT-SCH07: enables and disables one saved display through MCP', async () => {
  const node = await seedDisplay('activate');
  const address = 'activate/hdmi';
  const clock = await database.scenes.stage('activate-clock', node.node_id, 'hdmi', scene);
  const config = await call(apply, command(configFor(address, clock)));
  expect(config).toMatchObject({ versionId: expect.any(String) });
  const enable = () => call('v1_schedule_enable', { address, versionId: config['versionId'] });
  await expect(enable()).resolves.toEqual({ address, revision: 1 });
  await expect(database.scenes.apply('activate-clock', node.node_id, 'hdmi', scene)).rejects.toThrow('scheduled');
  await stop();
  database = await createDatabase(url);
  await openControl();
  await expect(enable()).resolves.toEqual({ address, revision: 1 });
  await expect(
    call('v1_schedule_disable', { address, ...clock, expectedActiveVersionId: config['versionId'] })
  ).resolves.toEqual({ address, revision: 2 });
  const rows = await database.nodes.read();
  const stored = rows.find(({ node_id }) => node_id === node.node_id)!;
  expect(stored.schedules?.[0]?.active_version_id).toBeUndefined();
  expect(stored.assignments?.[0]).toMatchObject({ scene_version_id: clock.versionId, revision: 2 });
  await expect(database.scenes.apply('activate-clock', node.node_id, 'hdmi', scene)).resolves.toMatchObject({
    revision: 2,
    changed: false,
  });
});

it('AT-SCH04: saves via MCP, preserves static delivery and reads legacy and scheduled nodes after restart', async () => {
  const node = await seedDisplay('scheduled');
  const legacy = await seedDisplay('legacy');
  const current = await database.scenes.apply('static', node.node_id, 'hdmi', scene);
  const fallback = await database.scenes.stage('fallback', node.node_id, 'hdmi', scene);
  const config = configFor('scheduled/hdmi', fallback);
  const request = command(config);
  const pad = (bytes: number) => ({
    ...request,
    json: '\n'.repeat(bytes - Buffer.byteLength(request.json)) + request.json,
  });
  const publish = vi.fn(() => true);
  database.scenes.onAssignment(publish);
  const response = await call(apply, pad(262_144));
  expect(response).toEqual({ versionId: expect.any(String), address: config.address });
  await call(apply, pad(262_145), 'invalid_spec');
  expect(publish).not.toHaveBeenCalled();
  await stop();
  database = await createDatabase(url);
  await configureSources(database.scenes, {});
  await openControl();
  const records = await database.nodes.read();
  expect(records.find((record) => record.node_id === legacy.node_id)).toEqual(legacy);
  expect(records.find((record) => record.node_id === node.node_id)).toMatchObject({
    assignments: [{ scene_version_id: current.scene_version_id, revision: current.revision }],
    schedules: [
      {
        instance: 'hdmi',
        candidate_version_id: response['versionId'],
        versions: [{ id: response['versionId'], config, actor, created_at: expect.any(String) }],
      },
    ],
  });
  const before = await database.nodes.read();
  await call(apply, pad(262_145), 'invalid_spec');
  for (const [invalid, error] of [
    [{ ...config, address: 'unknown/hdmi' }, 'unavailable'],
    [{ ...config, address: 'scheduled/denied' }, 'unavailable'],
    [{ ...config, fallback: { ...fallback, versionId: randomUUID() } }, 'unavailable'],
    [{ ...config, fallback: { sceneId: current.scene_id, versionId: fallback.versionId } }, 'unavailable'],
  ] as const) {
    await call(apply, command(invalid, response['versionId']), error);
  }
  await database.nodes.run(async () => {
    const stored = before.find((record) => record.node_id === node.node_id)!;
    await database.nodes.rememberDisplayLimits(stored, ['hdmi'], 1);
  });
  const limited = await database.nodes.read();
  await call(apply, command(config, response['versionId']), 'invalid_spec');
  expect(await database.nodes.read()).toEqual(limited);
  expect(limited.find((record) => record.node_id === node.node_id)?.schedules).toEqual(
    before.find((record) => record.node_id === node.node_id)?.schedules
  );
});

it('AT-SCH05: retries after a lost response and keeps fallback and playlist pins through scene pruning', async () => {
  const node = await seedDisplay('retry');
  const scenes = await raw.addEntity<SceneRecord>(sceneEntity);
  const spec = JSON.parse(await readFile('examples/scenes/first-display.json', 'utf8'));
  const versions = Array.from({ length: 24 }, (_, index) => ({
    id: randomUUID(),
    version: index + 1,
    spec,
    created_at: old,
  }));
  const row = await scenes.create({ name: 'pins', created_at: old, versions });
  const pin = (index: number) => ({ sceneId: row.id!, versionId: versions[index]!.id });
  const config = configFor('retry/hdmi', pin(0), pin(1));
  const request = command(config);
  await configureSources(database.scenes, {});
  await expect(applySchedule(config, database.nodes, database.scenes)).rejects.toThrow(weatherConfigurationMessage);
  await call(apply, request, 'invalid_spec');
  const stored = async () => {
    const records = await database.nodes.read();
    return records.find((record) => record.node_id === node.node_id)!;
  };
  const before = await stored();
  expect(before.schedules).toBeUndefined();
  await configureSources(database.scenes, coordinates);
  await expect(applySchedule(config, database.nodes, database.scenes)).rejects.toThrow(youtubeConfigurationMessage);
  await call(apply, request, 'invalid_spec');
  await configureSources(database.scenes, providers);
  loseResponse = true;
  await expect(call(apply, request)).rejects.toThrow('Fixture lost the committed response');
  const interrupted = await stored();
  const saved = interrupted.schedules![0]!;
  expect(saved.versions).toHaveLength(1);
  expect(await call(apply, request)).toMatchObject({ versionId: saved.candidate_version_id });
  const retried = await stored();
  expect(retried.schedules).toEqual([saved]);
  await call(apply, command(configFor(config.address, pin(2)), saved.candidate_version_id));

  await expect(configureSources(database.scenes, {})).resolves.toEqual([]);
  await database.scenes.stage('pins', node.node_id, 'hdmi', scene);
  const records = await scenes.getAll();
  const retained = records.find((record) => record.id === row.id)!.versions.map(({ id }) => id);
  expect(retained).toEqual(expect.arrayContaining([pin(0).versionId, pin(1).versionId, pin(2).versionId]));
  expect(retained).not.toContain(pin(3).versionId);

  await configureSources(database.scenes, providers);
  await database.scenes.apply('live-weather', node.node_id, 'hdmi', spec);
  await expect(configureSources(database.scenes, {})).rejects.toThrow(weatherConfigurationMessage);
  await database.scenes.apply('live-clock', node.node_id, 'hdmi', scene);
  const latest = await stored();
  const schedule = latest.schedules![0]!;
  await database.nodes.save({ ...latest, schedules: [{ ...schedule, active_version_id: saved.candidate_version_id }] });
  await expect(configureSources(database.scenes, {})).rejects.toThrow(weatherConfigurationMessage);
});

it('AT-SCH05: keeps the last 20 or 30 days of schedules and protects the active version', async () => {
  const node = await seedDisplay('retention');
  const clock = await database.scenes.stage('retention-clock', node.node_id, 'hdmi', scene);
  const config = configFor('retention/hdmi', clock);
  const versions = Array.from({ length: 24 }, () => ({
    id: randomUUID(),
    created_at: old,
    actor: 'local-control',
    config,
  }));
  versions[1]!.created_at = new Date().toISOString();
  const active = versions[0]!.id;
  await database.nodes.save({
    ...node,
    schedules: [{ instance: 'hdmi', candidate_version_id: versions.at(-1)!.id, active_version_id: active, versions }],
  });
  await call(apply, command({ ...config, timeZone: 'UTC' }, versions.at(-1)!.id));
  const records = await database.nodes.read();
  const [schedule] = records.find((record) => record.node_id === node.node_id)!.schedules!;
  expect(schedule?.active_version_id).toBe(active);
  expect(schedule?.versions.map(({ id }) => id)).toEqual([
    active,
    versions[1]!.id,
    ...versions.slice(5).map(({ id }) => id),
    schedule?.candidate_version_id,
  ]);
});
