import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat } from 'node:fs/promises';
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
import { createSessionServer } from '../src/sessions/websocket-server.js';
import { callMcp, connectMcp } from './mcp-client.js';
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
let control: Awaited<ReturnType<typeof startControlServer>>;
let server: ReturnType<typeof createSessionServer>;
let client: Awaited<ReturnType<typeof connectMcp>>;
let actor: string;
const run = promisify(execFile);
const call = (name: string, arguments_: Record<string, unknown>, error?: string) =>
  callMcp(client, name, arguments_, error);
async function pair(name: string) {
  return (await call('v1_node_create', { name, grants })) as { nodeId: string; token: string };
}

beforeAll(async () => {
  const connection = await createConnection(base);
  await connection.query(`CREATE DATABASE \`${name}\``);
  await connection.end();
  database = await createDatabase(url.href);
  raw = await SuperSave.create(url.href);
  rows = await raw.addEntity(nodeEntity);
  directory = await mkdtemp(path.join(tmpdir(), 'teletron-control-'));
  socket = path.join(directory, 'hub.sock');
  control = await startControlServer(socket, database.nodes, async () => {});
  const { agent, token } = await database.agents.issue('control-acceptance');
  actor = agent.agent_id;
  const mcp = { host: '', authenticate: database.agents.authenticate.bind(database.agents) };
  server = createSessionServer(database.nodes, { scenes: database.scenes, mcp });
  await server.listen(0);
  const binding = server.http.address();
  if (!binding || typeof binding === 'string') throw new Error('No hub port');
  mcp.host = `127.0.0.1:${binding.port}`;
  client = await connectMcp(binding.port, token);
});
afterAll(async () => {
  await control?.close();
  await client?.close();
  await server?.close();
  await database?.close();
  await raw?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
  const connection = await createConnection(base);
  await connection.query(`DROP DATABASE \`${name}\``);
  await connection.end();
});

describe('control acceptance', () => {
  it('AT-SCH03: stages through MCP and returns the same reference on retry', async () => {
    const created = await pair('stage-wall');
    const target = { nodeId: created.nodeId, instance: 'hdmi' };
    const applied = await call('v1_scene_apply', { name: 'stage-current', ...target, scene, expectedRevision: 0 });
    expect(applied).toMatchObject({ revision: 1 });
    const storedBefore = await rows.getAll();
    const before = storedBefore.find((entry) => entry.node_id === target.nodeId);
    expect(before).toMatchObject({ assignments: [{ instance: 'hdmi', revision: 1 }] });

    const input = { name: 'stage-candidate', ...target, scene };
    const staged = await call('v1_scene_stage', input);
    expect(staged).toEqual({ sceneId: expect.any(String), versionId: expect.any(String) });
    expect(await call('v1_scene_stage', input)).toEqual(staged);
    await call('v1_scene_stage', { ...input, instance: 'other' }, 'unavailable');
    const storedAfter = await rows.getAll();
    expect(storedAfter.find((entry) => entry.node_id === target.nodeId)).toEqual(before);
    const scenes = await raw.addEntity(sceneEntity);
    const sceneRows = await scenes.getAll();
    expect(sceneRows.filter(({ name }) => name === 'stage-current' || name === 'stage-candidate')).toEqual(
      expect.arrayContaining(
        ['stage-current', 'stage-candidate'].map((name) =>
          expect.objectContaining({ name, versions: [expect.objectContaining({ actor })] })
        )
      )
    );
  });

  it('applies a scene and safely rejects missing, malformed and invalid tool input', async () => {
    const created = await pair('scene-wall');
    const input = { name: 'wall', nodeId: created.nodeId, instance: 'hdmi', scene, expectedRevision: 0 };
    expect(await call('v1_scene_apply', input)).toMatchObject({ revision: 1 });
    const stored = await rows.getAll();
    expect(stored.find((entry) => entry.node_id === created.nodeId)).toMatchObject({
      assignments: [{ instance: 'hdmi', revision: 1 }],
    });
    for (const invalid of [{}, { ...input, scene: undefined }, { ...input, scene: '{' }, { ...input, scene: {} }])
      await call('v1_scene_apply', invalid, 'invalid_spec');
    vi.spyOn(database.scenes, 'applyScene').mockRejectedValueOnce(new Error('private storage detail'));
    expect(await call('v1_scene_apply', input, 'internal')).toEqual({
      code: 'internal',
      message: 'Scene operation failed',
    });
    await call('v1_scene_apply', { ...input, nodeId: randomUUID() }, 'unavailable');
    expect(await rows.getAll()).toEqual(stored);
  });

  it('AT-C01?C06: creates, stores hashes, rejects conflicts, revokes and replaces credentials', async () => {
    using log = vi.spyOn(console, 'log');
    using error = vi.spyOn(console, 'error');
    using closed = vi.spyOn(server.registry, 'closeByTokenId');
    const created = await pair('wall');
    expect(Buffer.from(created.token, 'base64url')).toHaveLength(32);
    expect(JSON.stringify(created).split(created.token)).toHaveLength(2);
    const stored = await rows.getAll();
    expect(JSON.stringify(stored)).not.toContain(created.token);
    expect(JSON.stringify(stored)).toContain(createHash('sha256').update(created.token).digest('hex'));
    const before = JSON.stringify(stored);
    await call('v1_node_create', { name: 'wall', grants }, 'conflict');
    await call('v1_node_create', { name: 'INVALID NAME', grants }, 'invalid_spec');
    await call('v1_node_create', { name: 'other', grants: [...grants, ...grants] }, 'invalid_spec');
    expect(JSON.stringify(await rows.getAll())).toBe(before);
    const saved = stored.find((entry) => entry.node_id === created.nodeId) as { tokens: { id: string }[] };
    const tokenId = saved.tokens[0]!.id;
    const revoked = await call('v1_node_revoke', { nodeId: created.nodeId, tokenId });
    expect(JSON.stringify(revoked)).not.toContain(created.token);
    expect(closed.mock.calls).toEqual([[tokenId, 4002]]);
    const after = await rows.getAll();
    const updated = after.find((entry) => entry.node_id === created.nodeId) as {
      tokens: { revoked_at: string | null }[];
    };
    expect(updated.tokens[0]?.revoked_at).toEqual(expect.any(String));
    for (const id of [tokenId, randomUUID()])
      await call('v1_node_revoke', { nodeId: created.nodeId, tokenId: id }, 'unavailable');
    expect(await rows.getAll()).toEqual(after);
    const replacement = (await call('v1_node_issue_token', { nodeId: created.nodeId, grants })) as {
      token: string;
    };
    expect(replacement).toMatchObject({ nodeId: created.nodeId, name: 'wall' });
    expect(JSON.stringify(replacement).split(replacement.token)).toHaveLength(2);
    expect(JSON.stringify(await rows.getAll())).not.toContain(replacement.token);
    expect(JSON.stringify([log.mock.calls, error.mock.calls])).not.toContain(created.token);
    expect(JSON.stringify([log.mock.calls, error.mock.calls])).not.toContain(replacement.token);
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
    expect(result.stderr).toBe('');
    expect(JSON.stringify(await rows.getAll())).not.toContain(token);
    await expect(run(process.execPath, ['apps/hub/dist/node-cli.js'])).rejects.toMatchObject({
      code: 1,
      stdout: '',
      stderr: 'Node command failed\n',
    });
  });
  it('AT-C07: uses an owner-only Unix socket and rejects malformed commands', async () => {
    const entry = await stat(socket);
    expect(entry.isSocket()).toBe(true);
    expect(entry.uid).toBe(process.getuid?.());
    expect(entry.mode & 0o777).toBe(0o600);
    const before = await rows.getAll();
    expect(await sendControlCommand(socket, { type: 'unknown' })).toMatchObject({ ok: false });
    const frame = JSON.stringify({ type: 'node.create', name: 'framing-wall', grants }) + '\n';
    const response = await new Promise<string>((resolve, reject) => {
      const connection = connectSocket(socket);
      let data = '';
      connection.setTimeout(2000, () => connection.destroy(new Error('No control response')));
      connection.on('connect', () => connection.end(frame.repeat(2)));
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
