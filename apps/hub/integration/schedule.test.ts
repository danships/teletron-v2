import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection as connectSocket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createConnection } from 'mysql2/promise';
import { SuperSave } from 'supersave';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { configureSources } from '../src/config/sources.js';
import { weatherConfigurationMessage } from '../src/config/weather.js';
import { youtubeConfigurationMessage } from '../src/config/youtube.js';
import { sendControlCommand } from '../src/control/control-client.js';
import { startControlServer } from '../src/control/control-server.js';
import { createDatabase } from '../src/db/database.js';
import { nodeEntity } from '../src/db/schema/node.js';
import { sceneEntity } from '../src/db/schema/scene.js';
import type { NodeRecord } from '../src/nodes/node-record.js';
import type { SceneRecord } from '../src/scenes/scene-record.js';
import { scene } from '../src/scenes/scene.fixture.js';
import { scheduleFixture } from '../src/scheduling/schedule-fixtures.js';
import { ScheduleActivation } from '../src/scheduling/schedule-activation.js';
import { SessionRegistry } from '../src/sessions/session-registry.js';
import { parseTestDatabaseUrl } from './test-database-url.js';

const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
const name = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const url = new URL(`/${name}`, base).href;
const old = '2020-01-01T00:00:00.000Z';
const coordinates = { WEATHER_LATITUDE: '52', WEATHER_LONGITUDE: '5' };
const providers = { ...coordinates, YOUTUBE_API_KEY: 'test-key', YOUTUBE_CHANNEL_ID: 'test-channel' };
const run = promisify(execFile);
let database: Awaited<ReturnType<typeof createDatabase>>;
let server: Awaited<ReturnType<typeof startControlServer>> | undefined;
let raw: SuperSave;
let directory: string;
let socket: string;

async function openControl() {
  const schedules = new ScheduleActivation(database.nodes, database.scenes, new SessionRegistry(() => {}));
  server = await startControlServer(socket, database.nodes, async () => {}, { scenes: database.scenes, schedules });
}

beforeAll(async () => {
  const connection = await createConnection(base);
  await connection.query(`CREATE DATABASE \`${name}\``);
  await connection.end();
  raw = await SuperSave.create(url);
  database = await createDatabase(url);
  directory = await mkdtemp(path.join(tmpdir(), 'teletron-schedule-'));
  socket = path.join(directory, 'hub.sock');
  await openControl();
});

afterAll(async () => {
  await server?.close();
  await database?.close();
  await raw?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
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

function command(config: unknown) {
  return { type: 'schedule.apply', json: JSON.stringify(config) };
}

it('AT-SCH07: enables and disables one saved display through the schedule CLI', async () => {
  const node = await seedDisplay('activate');
  const address = 'activate/hdmi';
  const clock = await database.scenes.stage('activate-clock', node.node_id, 'hdmi', scene);
  const config = await sendControlCommand(socket, command(configFor(address, clock)));
  expect(config).toMatchObject({ ok: true, versionId: expect.any(String) });
  const invoke = async (...arguments_: string[]) => {
    const { stdout } = await run(process.execPath, ['apps/hub/dist/schedule-cli.js', ...arguments_], {
      env: { ...process.env, HUB_CONTROL_SOCKET: socket },
    });
    return JSON.parse(stdout);
  };
  await expect(invoke('enable', address)).resolves.toEqual({ ok: true, address, revision: 1 });
  await expect(database.scenes.apply('activate-clock', node.node_id, 'hdmi', scene)).rejects.toThrow('scheduled');
  await server?.close();
  await database.close();
  database = await createDatabase(url);
  await openControl();
  await expect(invoke('enable', address)).resolves.toEqual({ ok: true, address, revision: 1 });
  await expect(invoke('disable', address, clock.sceneId, clock.versionId)).resolves.toEqual({
    ok: true,
    address,
    revision: 2,
  });
  const rows = await database.nodes.read();
  const stored = rows.find(({ node_id }) => node_id === node.node_id)!;
  expect(stored.schedules?.[0]?.active_version_id).toBeUndefined();
  expect(stored.assignments?.[0]).toMatchObject({ scene_version_id: clock.versionId, revision: 2 });
  await expect(database.scenes.apply('activate-clock', node.node_id, 'hdmi', scene)).resolves.toMatchObject({
    revision: 2,
    changed: false,
  });
});

it('AT-SCH04: saves via the CLI, preserves static delivery and reads legacy and scheduled nodes after restart', async () => {
  const node = await seedDisplay('scheduled');
  const legacy = await seedDisplay('legacy');
  const current = await database.scenes.apply('static', node.node_id, 'hdmi', scene);
  const fallback = await database.scenes.stage('fallback', node.node_id, 'hdmi', scene);
  const config = configFor('scheduled/hdmi', fallback);
  const file = path.join(directory, 'schedule.json');
  const json = JSON.stringify(config);
  await writeFile(file, '\n'.repeat(262_144 - Buffer.byteLength(json)) + json);
  const publish = vi.fn(() => true);
  database.scenes.onAssignment(publish);
  const invoke = () =>
    run(process.execPath, ['apps/hub/dist/schedule-cli.js', file], {
      env: { ...process.env, HUB_CONTROL_SOCKET: socket },
    });
  const { stdout } = await invoke();
  const response = JSON.parse(stdout);
  expect(response).toEqual({ ok: true, versionId: expect.any(String), address: config.address });
  await writeFile(file, ' '.repeat(262_145 - Buffer.byteLength(json)) + json);
  await expect(invoke()).rejects.toMatchObject({ stderr: expect.stringContaining('262144 bytes') });
  expect(publish).not.toHaveBeenCalled();
  await server?.close();
  server = undefined;
  await database.close();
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
        candidate_version_id: response.versionId,
        versions: [{ id: response.versionId, config, actor: 'local-control', created_at: expect.any(String) }],
      },
    ],
  });
  const before = await database.nodes.read();
  const oversized = { type: 'schedule.apply', json: ' '.repeat(262_145 - Buffer.byteLength(json)) + json };
  expect(await sendControlCommand(socket, oversized)).toMatchObject({ ok: false });
  for (const invalid of [
    { ...config, address: 'unknown/hdmi' },
    { ...config, address: 'scheduled/denied' },
    { ...config, fallback: { ...fallback, versionId: randomUUID() } },
    { ...config, fallback: { sceneId: current.scene_id, versionId: fallback.versionId } },
  ]) {
    expect(await sendControlCommand(socket, command(invalid))).toMatchObject({ ok: false });
  }
  await database.nodes.run(async () => {
    const stored = before.find((record) => record.node_id === node.node_id)!;
    await database.nodes.rememberDisplayLimits(stored, ['hdmi'], 1);
  });
  const limited = await database.nodes.read();
  expect(await sendControlCommand(socket, command(config))).toMatchObject({ ok: false });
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
  expect(await sendControlCommand(socket, request)).toEqual({ ok: false, error: weatherConfigurationMessage });
  const stored = async () => {
    const records = await database.nodes.read();
    return records.find((record) => record.node_id === node.node_id)!;
  };
  const before = await stored();
  expect(before.schedules).toBeUndefined();
  await configureSources(database.scenes, coordinates);
  expect(await sendControlCommand(socket, request)).toEqual({ ok: false, error: youtubeConfigurationMessage });
  await configureSources(database.scenes, providers);
  const save = database.nodes.save.bind(database.nodes);
  await new Promise<void>((resolve, reject) => {
    const connection = connectSocket(socket);
    vi.spyOn(database.nodes, 'save').mockImplementationOnce(async (record) => {
      await save(record);
      connection.destroy();
    });
    connection.on('error', reject);
    connection.on('data', (data: Buffer) => reject(new Error(`Unexpected fixture response ${data.toString()}`)));
    connection.on('connect', () => connection.end(`${JSON.stringify(request)}\n`));
    connection.on('close', () => resolve());
  });
  const interrupted = await stored();
  const saved = interrupted.schedules![0]!;
  expect(saved.versions).toHaveLength(1);
  expect(await sendControlCommand(socket, request)).toMatchObject({ ok: true, versionId: saved.candidate_version_id });
  const retried = await stored();
  expect(retried.schedules).toEqual([saved]);
  expect(await sendControlCommand(socket, command(configFor(config.address, pin(2))))).toMatchObject({ ok: true });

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
  expect(await sendControlCommand(socket, command({ ...config, timeZone: 'UTC' }))).toMatchObject({ ok: true });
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
