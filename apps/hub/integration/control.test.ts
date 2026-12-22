import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createConnection as connectSocket } from 'node:net';
import path from 'node:path';
import { createConnection } from 'mysql2/promise';
import { SuperSave } from 'supersave';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { nodeEntity } from '../src/db/schema/node.js';
import { sceneEntity } from '../src/db/schema/scene.js';
import { startControlServer } from '../src/control/control-server.js';
import { sendControlCommand } from '../src/control/control-client.js';
import { parseTestDatabaseUrl } from './test-database-url.js';
import { scene } from '../src/scenes/scene.fixture.js';

const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
const name = `teletron_test_${randomUUID().replaceAll('-', '')}`;
const url = new URL(base);
url.pathname = `/${name}`;
const grants = [{ type: 'display:web', instance: 'hdmi', scope: 'local' }] as const;
let database: Awaited<ReturnType<typeof createDatabase>>;
let raw: SuperSave;
let rows: Awaited<ReturnType<SuperSave['addEntity']>>;
let directory: string;
let socket: string;
let server: Awaited<ReturnType<typeof startControlServer>>;
const closed: string[] = [];
const run = promisify(execFile);

beforeAll(async () => {
  const connection = await createConnection(base);
  await connection.query(`CREATE DATABASE \`${name}\``);
  await connection.end();
  database = await createDatabase(url.href);
  raw = await SuperSave.create(url.href);
  rows = await raw.addEntity(nodeEntity);
  directory = await mkdtemp(path.join(tmpdir(), 'teletron-control-'));
  socket = path.join(directory, 'hub.sock');
  server = await startControlServer(
    socket,
    database.nodes,
    async (id) => {
      closed.push(id);
    },
    { scenes: database.scenes }
  );
});
afterAll(async () => {
  await server?.close();
  await database?.close();
  await raw?.close();
  await rm(directory, { recursive: true, force: true });
  const connection = await createConnection(base);
  await connection.query(`DROP DATABASE \`${name}\``);
  await connection.end();
});

describe('control acceptance', () => {
  it('AT-SCH03: stages through the scene CLI and returns the same reference on retry', async () => {
    const created = await sendControlCommand(socket, { type: 'node.create', name: 'stage-wall', grants: [...grants] });
    if (!created.ok || !('nodeId' in created)) throw new Error('create failed');
    const target = { nodeId: created.nodeId, instance: 'hdmi' };
    const applied = await sendControlCommand(socket, { type: 'scene.apply', name: 'stage-current', ...target, scene });
    expect(applied).toMatchObject({ ok: true, revision: 1 });
    const storedBefore = await rows.getAll();
    const before = storedBefore.find((entry) => entry.node_id === target.nodeId);
    expect(before).toMatchObject({ assignments: [{ instance: 'hdmi', revision: 1 }] });

    const file = path.join(directory, 'stage.json');
    await writeFile(file, JSON.stringify(scene));
    const result = await run(
      process.execPath,
      ['apps/hub/dist/scene-cli.js', '--stage', 'stage-candidate', target.nodeId, target.instance, file],
      { env: { ...process.env, HUB_CONTROL_SOCKET: socket } }
    );
    const staged: unknown = JSON.parse(result.stdout);
    expect(staged).toEqual({ ok: true, sceneId: expect.any(String), versionId: expect.any(String) });
    const retry = { type: 'scene.stage', name: 'stage-candidate', ...target, scene };
    expect(await sendControlCommand(socket, retry)).toEqual(staged);
    expect(await sendControlCommand(socket, { ...retry, instance: 'other' })).toEqual({
      ok: false,
      error: 'Display unavailable',
    });
    const storedAfter = await rows.getAll();
    expect(storedAfter.find((entry) => entry.node_id === target.nodeId)).toEqual(before);
    const scenes = await raw.addEntity(sceneEntity);
    const sceneRows = await scenes.getAll();
    expect(sceneRows.filter(({ name }) => name === 'stage-current' || name === 'stage-candidate')).toEqual(
      expect.arrayContaining(
        ['stage-current', 'stage-candidate'].map((name) =>
          expect.objectContaining({ name, versions: [expect.objectContaining({ actor: 'local-control' })] })
        )
      )
    );
  });

  it('applies a scene and reports safe CLI usage, input, validation and rejection errors', async () => {
    const created = await sendControlCommand(socket, { type: 'node.create', name: 'scene-wall', grants: [...grants] });
    if (!created.ok || !('nodeId' in created)) throw new Error('create failed');
    const file = path.join(directory, 'scene.json');
    await writeFile(file, JSON.stringify(scene));
    const result = await run(process.execPath, ['apps/hub/dist/scene-cli.js', 'wall', created.nodeId, 'hdmi', file], {
      env: { ...process.env, HUB_CONTROL_SOCKET: socket },
    });
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, revision: 1 });
    const stored = await rows.getAll();
    expect(stored.find((entry) => entry.node_id === created.nodeId)).toMatchObject({
      assignments: [{ instance: 'hdmi', revision: 1 }],
    });
    const invoke = async (arguments_: string[]) =>
      run(process.execPath, ['apps/hub/dist/scene-cli.js', ...arguments_], {
        env: { ...process.env, HUB_CONTROL_SOCKET: socket },
      }).catch((error: { stderr: string }) => error.stderr);
    expect(await invoke([])).toContain('Usage:');
    expect(await invoke(['wall', randomUUID(), 'hdmi', path.join(directory, 'missing')])).toContain(
      'Cannot read scene file'
    );
    await writeFile(file, '{');
    expect(await invoke(['wall', randomUUID(), 'hdmi', file])).toContain('Invalid scene JSON');
    await writeFile(file, '{}');
    expect(await invoke(['wall', randomUUID(), 'hdmi', file])).toContain('Invalid scene or command');
    await writeFile(file, JSON.stringify(scene));
    vi.spyOn(database.scenes, 'apply').mockRejectedValueOnce(new Error('private storage detail'));
    const failure = await invoke(['wall', randomUUID(), 'hdmi', file]);
    expect(failure).toBe('Scene command failed\n');
    expect(await invoke(['wall', randomUUID(), 'hdmi', file])).toContain('Display unavailable');
  });
  it('AT-C01–C06: creates, stores hashes, rejects conflicts, revokes and replaces credentials', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const created = await sendControlCommand(socket, { type: 'node.create', name: 'wall', grants: [...grants] });
    expect(created.ok).toBe(true);
    if (!created.ok || !('token' in created)) throw new Error('create failed');
    expect(Buffer.from(created.token, 'base64url')).toHaveLength(32);
    expect(JSON.stringify(created).split(created.token)).toHaveLength(2);
    const stored = await rows.getAll();
    expect(JSON.stringify(stored)).not.toContain(created.token);
    expect(JSON.stringify(stored)).toContain(createHash('sha256').update(created.token).digest('hex'));
    const before = JSON.stringify(stored);
    for (const command of [
      { type: 'node.create', name: 'wall', grants: [...grants] },
      { type: 'node.create', name: 'INVALID NAME', grants: [...grants] },
      { type: 'node.create', name: 'other', grants: [...grants, ...grants] },
    ])
      expect(await sendControlCommand(socket, command)).toMatchObject({ ok: false });
    expect(JSON.stringify(await rows.getAll())).toBe(before);
    const saved = stored.find((entry) => entry.node_id === created.nodeId) as { tokens: { id: string }[] };
    const tokenId = saved.tokens[0]!.id;
    const revoked = await sendControlCommand(socket, { type: 'node.revoke', nodeId: created.nodeId, tokenId });
    expect(revoked.ok).toBe(true);
    expect(JSON.stringify(revoked)).not.toContain(created.token);
    expect(closed).toEqual([tokenId]);
    const after = await rows.getAll();
    const updated = after.find((entry) => entry.node_id === created.nodeId) as {
      tokens: { revoked_at: string | null }[];
    };
    expect(updated.tokens[0]?.revoked_at).toEqual(expect.any(String));
    for (const id of [tokenId, randomUUID()])
      expect(
        await sendControlCommand(socket, { type: 'node.revoke', nodeId: created.nodeId, tokenId: id })
      ).toMatchObject({ ok: false });
    expect(await rows.getAll()).toEqual(after);
    const replacement = await sendControlCommand(socket, {
      type: 'node.issue-token',
      nodeId: created.nodeId,
      grants: [...grants],
    });
    expect(replacement).toMatchObject({ ok: true, nodeId: created.nodeId, name: 'wall' });
    if (!replacement.ok || !('token' in replacement)) throw new Error('issue failed');
    expect(JSON.stringify(replacement).split(replacement.token)).toHaveLength(2);
    expect(JSON.stringify(await rows.getAll())).not.toContain(replacement.token);
    expect(JSON.stringify([log.mock.calls, error.mock.calls])).not.toContain(created.token);
    expect(JSON.stringify([log.mock.calls, error.mock.calls])).not.toContain(replacement.token);
    log.mockRestore();
    error.mockRestore();
  });
  it('prints CLI credentials once and keeps diagnostics on stderr', async () => {
    const result = await run(
      process.execPath,
      ['apps/hub/dist/node-cli.js', 'create', 'cli-wall', JSON.stringify(grants)],
      {
        env: { ...process.env, HUB_CONTROL_SOCKET: socket },
      }
    );
    const token = /Token: ([A-Za-z0-9_-]+)/.exec(result.stdout)?.[1];
    expect(token).toBeDefined();
    expect(result.stdout).toContain('Name: cli-wall');
    expect(result.stdout.split(token!)).toHaveLength(2);
    expect(result.stderr).not.toContain(token);
    expect(JSON.stringify(await rows.getAll())).not.toContain(token);
  });
  it('AT-C07: uses an owner-only Unix socket and rejects malformed commands', async () => {
    const entry = await stat(socket);
    expect(entry.isSocket()).toBe(true);
    expect(entry.uid).toBe(process.getuid?.());
    expect(entry.mode & 0o777).toBe(0o600);
    const before = await rows.getAll();
    expect(await sendControlCommand(socket, { type: 'unknown' })).toMatchObject({ ok: false });
    const response = await new Promise<string>((resolve, reject) => {
      const connection = connectSocket(socket);
      let data = '';
      connection.on('connect', () => connection.end('{"type":"unknown"}\n{"type":"unknown"}\n'));
      connection.on('data', (chunk: Buffer) => {
        data += chunk.toString();
      });
      connection.on('end', () => resolve(data));
      connection.on('error', reject);
    });
    expect(JSON.parse(response)).toMatchObject({ ok: false });
    expect(await rows.getAll()).toEqual(before);
  });
});
