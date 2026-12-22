import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sceneSchema } from '@teletron/protocol';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { weatherConfiguration } from '../config/weather.js';
import { scene } from '../scenes/scene.fixture.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { fixture } from '../sessions/session.fixture.js';

const address = 'pi/hdmi';
const old = '2020-01-01T00:00:00.000Z';
const rollback = 'v1_scene_rollback';
const history = 'v1_scene_history';
const get = 'v1_scene_get';
const status = () => call('v1_display_status', { address });
const fields = z.record(z.string(), z.unknown());
let hub: Awaited<ReturnType<typeof fixture>>;
let client: Client;
let agentId: string;
beforeEach(async () => {
  agentId = randomUUID();
  const mcp = { host: '', authenticate: async () => ({ agent_id: agentId }) };
  hub = await fixture([], undefined, mcp);
  mcp.host = new URL(hub.url).host;
  client = new Client({ name: 'scene-history-test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(hub.url + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer fixture' } },
    })
  );
});
afterEach(async () => {
  await client?.close();
  await hub?.close();
});

async function call(name: string, arguments_: Record<string, unknown>, error?: string) {
  const result = await client.callTool({ name, arguments: arguments_ });
  expect(result.isError ?? false).toBe(Boolean(error));
  if (error) expect(result.structuredContent).toMatchObject({ code: error });
  return fields.parse(result.structuredContent);
}

const stage = (spec = scene) => hub.scenes.stage('wall', hub.node.node_id, 'hdmi', spec);
const changed = { ...scene, grid: { ...scene.grid, padding: 'large' as const } };

it('AT-MCP04 finds unassigned scenes and bounds projected, exclusive history pages across pruning', async () => {
  const assigned = await hub.scenes.apply('wall', hub.node.node_id, 'other', scene);
  const pinned = await stage(changed);
  const config = scheduleFixture();
  config.playlists[0]!.entries[0]!.scene = pinned;
  await applySchedule(JSON.stringify({ ...config, address, fallback: pinned }), hub.nodes, hub.scenes);
  const row = hub.sceneRows[0]!;
  const extra = Array.from({ length: 52 }, (_, index) => ({
    id: randomUUID(),
    version: index + 3,
    spec: sceneSchema.parse(scene),
    created_at: old,
  }));
  for (const version of row.versions) version.created_at = old;
  row.versions.push(...extra);
  const last = extra.at(-1)!;
  const { sceneId } = pinned;
  const pending = await hub.scenes.stage('pending', hub.node.node_id, 'hdmi', scene);
  expect(await call('v1_scene_find', { name: 'pending' })).toEqual({
    sceneId: pending.sceneId,
    latestVersionId: pending.versionId,
  });
  const { items } = await call(history, { sceneId });
  expect(items).toHaveLength(20);
  const meta = { versionId: last.id, version: 54, createdAt: old, actor: null };
  expect(await call(history, { sceneId, limit: 1 })).toEqual({ items: [meta], nextBeforeVersionId: last.id });
  const next = await call(history, { sceneId, limit: 50, beforeVersionId: last.id });
  expect(next['items']).toHaveLength(50);
  expect(await call(get, { sceneId, versionId: last.id })).toEqual({ ...meta, scene });
  await call(history, { sceneId, limit: 51 }, 'invalid_spec');
  await call(get, { sceneId, versionId: last.id, extra: true }, 'invalid_spec');
  await stage(changed);
  await call(get, { sceneId, versionId: extra[0]!.id }, 'unavailable');
  await call(history, { sceneId, beforeVersionId: extra[0]!.id }, 'unavailable');
  const retained = await call(history, { sceneId, limit: 50 });
  expect(retained['items']).toHaveLength(22);
  for (const versionId of [assigned.scene_version_id, pinned.versionId]) {
    expect(await call(get, { sceneId, versionId })).toMatchObject({ versionId });
  }
});

it.each(['content', 'pruned content', 'assignment', 'publish'])(
  'AT-MCP04 replays a rollback after %s acknowledgement failure',
  async (failure) => {
    const source = await stage();
    const input = { ...source, address, expectedRevision: 0 };
    const update = hub.sceneStorage.update.getMockImplementation()!;
    const save = hub.nodes.save.bind(hub.nodes);
    const write = vi.spyOn(hub.nodes, 'save');
    const publish = vi.spyOn(hub.registry, 'publishScene');
    const contentOnly = failure === 'content' || failure === 'pruned content';
    if (contentOnly) {
      hub.sceneStorage.update.mockImplementationOnce(async (record) => {
        await update(record);
        throw new Error('private storage detail');
      });
    } else if (failure === 'assignment') {
      write.mockImplementationOnce(async (node) => {
        await save(node);
        throw new Error('private storage detail');
      });
    } else {
      publish.mockImplementationOnce(() => {
        throw new Error('private delivery detail');
      });
    }
    await call(rollback, input, failure === 'publish' ? undefined : 'outcome_unknown');
    const copy = hub.sceneRows[0]!.versions[1]!;
    const reference = { sceneId: source.sceneId, versionId: copy.id, revision: 1 };
    expect(copy.spec).toEqual(scene);
    expect(copy.id).not.toBe(source.versionId);
    expect(await status()).toMatchObject({ assignment: contentOnly ? null : reference });
    const page = await call(history, { sceneId: source.sceneId, limit: 1 });
    expect(page['items']).toEqual([
      {
        actor: agentId,
        version: 2,
        versionId: copy.id,
        createdAt: copy.created_at,
        restoredFromVersionId: source.versionId,
        rollbackAddress: address,
        rollbackExpectedRevision: 0,
      },
    ]);
    if (failure === 'pruned content') {
      hub.sceneRows[0]!.versions.splice(0, 1);
      await stage(changed);
      await call(get, source, 'unavailable');
      await call(rollback, { ...input, address: 'pi/other' }, 'unavailable');
    }
    expect(await call(rollback, input)).toEqual(reference);
    expect(await status()).toMatchObject({ assignment: reference });
    expect(hub.sceneRows[0]!.versions).toHaveLength(2);
    expect(write).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls.length).toBeLessThanOrEqual(1);
  }
);

it('AT-MCP04 reconciles a committed rollback after its source ages out and rejects different provenance', async () => {
  const source = await stage();
  const input = { ...source, address, expectedRevision: 0 };
  const result = await call(rollback, input);
  hub.sceneRows[0]!.versions[0]!.created_at = old;
  for (let index = 0; index < 19; index++) await stage(index % 2 === 0 ? changed : scene);
  await call(get, source, 'unavailable');
  expect(await call(rollback, input)).toEqual(result);
  await call(rollback, { ...input, versionId: result?.['versionId'] }, 'conflict');
  const originalActor = agentId;
  agentId = randomUUID();
  await call(rollback, input, 'conflict');
  agentId = originalActor;
  await hub.scenes.apply('replacement', hub.node.node_id, 'hdmi', changed);
  await call(rollback, input, 'conflict');
  expect(await status()).toMatchObject({ assignment: { revision: 2 } });
});

it('AT-MCP04 revalidates the target, providers and frame and rejects active scheduling', async () => {
  const source = await stage();
  const weather = structuredClone(scene);
  Object.assign(weather.modules[0]!, { mode: 'data', source: 'weather.home' });
  const weatherSource = await stage(weather);
  await hub.scenes.configureValidation(weatherConfiguration({}).validateScene);
  const input = { ...source, address, expectedRevision: 0 };
  await call(rollback, { ...input, ...weatherSource }, 'invalid_spec');
  await call(rollback, { ...input, address: 'pi/ungranted' }, 'unavailable');
  await call(rollback, { ...input, expectedRevision: 1 }, 'conflict');
  await call(rollback, { ...input, expectedRevision: -1 }, 'invalid_spec');
  await call(rollback, { ...input, versionId: randomUUID() }, 'unavailable');
  const [node] = await hub.nodes.read();
  await hub.nodes.save({ ...node!, display_limits: [{ instance: 'hdmi', max_json_bytes: 1024 }] });
  const large = structuredClone(scene);
  Object.assign(large.modules[0]!.component, { value: { type: 'literal', value: 'x'.repeat(1024) } });
  const largeSource = await hub.scenes.stage('large', hub.node.node_id, 'other', large);
  await call(rollback, { ...input, ...largeSource }, 'invalid_spec');
  await call(rollback, input);
  const config = scheduleFixture();
  config.playlists[0]!.entries[0]!.scene = source;
  await applySchedule(JSON.stringify({ ...config, address, fallback: source }), hub.nodes, hub.scenes);
  const { revision } = await hub.schedules!.enable(address);
  await call(rollback, input, 'conflict');
  await call(rollback, { ...input, expectedRevision: revision }, 'conflict');
  await hub.revoke();
  await call(rollback, input, 'unavailable');
  expect(hub.sceneRows[0]!.versions).toHaveLength(3);
});
