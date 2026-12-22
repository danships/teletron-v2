import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { weatherConfiguration } from '../config/weather.js';
import { scene } from '../scenes/scene.fixture.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { fixture } from '../sessions/session.fixture.js';

const address = 'pi/hdmi';
const agentId = randomUUID();
const preview = 'v1_scene_preview';
const stage = 'v1_scene_stage';
const apply = 'v1_scene_apply';
const fields = z.record(z.string(), z.unknown());
let hub: Awaited<ReturnType<typeof fixture>>;
let client: Client;
const input = () => ({ name: 'wall', nodeId: hub.node.node_id, instance: 'hdmi', scene });
const status = (target = address) => call('v1_display_status', { address: target });

beforeEach(async () => {
  const mcp = { host: '', authenticate: async () => ({ agent_id: agentId }) };
  hub = await fixture([], undefined, mcp);
  mcp.host = new URL(hub.url).host;
  client = new Client({ name: 'scene-tools-test', version: '1' });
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
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  if (error) expect(result.structuredContent).toMatchObject({ code: error });
  return fields.parse(result.structuredContent);
}

async function liveDisplay(limit = 65_536) {
  const socket = await hub.connect();
  const messages: string[] = [];
  socket.on('message', (raw) => messages.push(JSON.parse(String(raw)).type));
  const hello = hub.hello();
  hello.body.manifest.limits.maxJsonBytes = limit;
  socket.send(JSON.stringify(hello));
  while (messages.at(-1) !== 'session.ready') await once(socket, 'message');
  return { socket, messages };
}

it('AT-MCP04 previews offline and live targets and stages without changing the wall', async () => {
  const value = input();
  expect(await status()).toEqual({ address, ready: false, assignment: null });
  const offline = await call(preview, value);
  expect(offline).toEqual({ address, scene, frameBytes: expect.any(Number), staticApplyAllowed: true });
  const { messages } = await liveDisplay();
  const nodesBefore = await hub.nodes.read();
  const write = vi.spyOn(hub.nodes, 'save');
  const publish = vi.spyOn(hub.registry, 'publishScene');
  expect(await call(preview, value)).toEqual(offline);
  expect(hub.sceneStorage.getAll).not.toHaveBeenCalled();
  expect(hub.sceneRows).toEqual([]);
  const staged = await call(stage, value);
  expect(await call(stage, value)).toEqual(staged);
  expect(hub.sceneRows[0]?.versions).toMatchObject([{ id: staged['versionId'], actor: agentId, version: 1 }]);
  expect(await hub.nodes.read()).toEqual(nodesBefore);
  expect(await status()).toEqual({ address, ready: true, assignment: null });
  expect(write).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(messages).toEqual(['welcome', 'session.ready']);
});

it('AT-MCP04 validates grants, provider configuration, frame limits and closed inputs', async () => {
  const value = input();
  await hub.scenes.configureValidation(weatherConfiguration({}).validateScene);
  const weather = structuredClone(scene);
  Object.assign(weather.modules[0]!, { mode: 'data', source: 'weather.home' });
  const large = structuredClone(scene);
  Object.assign(large.modules[0]!.component, { value: { type: 'literal', value: 'x'.repeat(1024) } });
  const { socket } = await liveDisplay(1024);
  for (const tool of [preview, stage, apply]) {
    const arguments_ = tool === apply ? { ...value, expectedRevision: 0 } : value;
    await call(tool, { ...arguments_, instance: 'ungranted' }, 'unavailable');
    await call(tool, { ...arguments_, scene: weather }, 'invalid_spec');
    await call(tool, { ...arguments_, scene: large }, 'invalid_spec');
    await call(tool, { ...arguments_, scene: { ...scene, extra: true } }, 'invalid_spec');
    await call(tool, { ...arguments_, extra: true }, 'invalid_spec');
  }
  const closed = once(socket, 'close');
  socket.close();
  await closed;
  await call(preview, { ...value, scene: large }, 'invalid_spec');
  await call(apply, value, 'invalid_spec');
  await call(apply, { ...value, expectedRevision: -1 }, 'invalid_spec');
  await call('v1_display_status', { address: 'pi/ungranted' }, 'unavailable');
  await hub.revoke();
  await call(preview, value, 'unavailable');
  expect(hub.sceneRows).toEqual([]);
});

it('AT-MCP04 conflicts on active schedules while allowing preview and stage', async () => {
  const value = input();
  const pin = await hub.scenes.stage('fallback', value.nodeId, value.instance, scene);
  const config = scheduleFixture();
  config.playlists[0]!.entries[0]!.scene = pin;
  const { versionId } = await applySchedule(
    JSON.stringify({ ...config, address, fallback: pin }),
    hub.nodes,
    hub.scenes
  );
  expect(await status()).toMatchObject({ assignment: null, candidateVersionId: versionId });
  const { revision } = await hub.schedules!.enable(address);
  expect(await status()).toMatchObject({ activeVersionId: versionId, assignment: { ...pin, revision } });
  const before = await hub.nodes.read();
  expect(await call(preview, value)).toMatchObject({ staticApplyAllowed: false });
  await call(apply, { ...value, expectedRevision: revision }, 'conflict');
  await call(stage, value);
  expect(await hub.nodes.read()).toEqual(before);
});

it('AT-MCP04 serializes competing applies and leaves legacy authorship and identical retries intact', async () => {
  const value = input();
  const initial = await hub.scenes.apply(value.name, value.nodeId, value.instance, scene);
  delete hub.sceneRows[0]!.versions[0]!.actor;
  const expectedRevision = initial.revision;
  const publish = vi.spyOn(hub.registry, 'publishScene');
  const write = vi.spyOn(hub.nodes, 'save');
  const queue = vi.spyOn(hub.nodes, 'run');
  let release: (() => void) | undefined;
  const fence = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held = hub.nodes.run(() => fence);
  const candidates = ['large', 'none'].map((padding) => ({ ...scene, grid: { ...scene.grid, padding } }));
  const calls = Promise.all(
    candidates.map((candidate) =>
      client.callTool({ name: apply, arguments: { ...value, scene: candidate, expectedRevision } })
    )
  );
  await vi.waitFor(() => expect(queue).toHaveBeenCalledTimes(3)).finally(() => release?.());
  await held;
  const competing = await calls;
  expect(competing.filter(({ isError }) => isError).map(({ structuredContent }) => structuredContent)).toMatchObject([
    { code: 'conflict' },
  ]);
  const winner = competing.findIndex(({ isError }) => !isError);
  const reference = fields.parse(competing[winner]?.structuredContent);
  const revision = expectedRevision + 1;
  expect(reference).toEqual({ sceneId: initial.scene_id, versionId: expect.any(String), revision });
  expect(await status()).toMatchObject({ assignment: reference });
  expect(await call(apply, { ...value, scene: candidates[winner], expectedRevision: revision })).toEqual(reference);
  expect(hub.sceneRows[0]?.versions).toMatchObject([
    { id: initial.scene_version_id, version: 1, spec: scene },
    { id: reference['versionId'], version: 2, spec: candidates[winner], actor: agentId },
  ]);
  expect(hub.sceneRows[0]?.versions[0]?.actor).toBeUndefined();
  expect(write).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
});

it('AT-MCP04 reports an uncertain assignment acknowledgement and reconciles via status and replay', async () => {
  const value = input();
  const save = hub.nodes.save.bind(hub.nodes);
  vi.spyOn(hub.nodes, 'save').mockImplementationOnce(async (node) => {
    await save(node);
    throw new Error('private storage detail');
  });
  const error = await call(apply, { ...value, expectedRevision: 0 }, 'outcome_unknown');
  expect(JSON.stringify(error)).not.toContain('private');
  const current = await status();
  const assignment = current['assignment'];
  expect(assignment).toMatchObject({ revision: 1 });
  expect(await call(apply, { ...value, expectedRevision: 1 })).toEqual(assignment);
  expect(hub.sceneRows[0]?.versions).toHaveLength(1);
  expect(JSON.stringify(hub.log.mock.calls)).not.toContain('private');
});
