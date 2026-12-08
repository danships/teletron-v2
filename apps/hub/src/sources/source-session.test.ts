import { once } from 'node:events';
import type { DisplayDataUpdateBody } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { fixture, frame } from '../sessions/session.fixture.js';
import { scene } from '../scenes/scene.fixture.js';

const source = { id: 'weather.home' as const, intervalMs: 60_000, freshMs: 120_000, unavailable: {} };
const weatherScene = () => {
  const result = structuredClone(scene);
  Object.assign(result.modules[0]!, { mode: 'data', source: 'weather.home' });
  return result;
};
const types = (frames: { type: string }[]) => frames.map((item) => item.type);
const split = ['display.scene.set', 'display.data.update', 'display.data.update'];
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
it('reconciles ready, scene changes, resync, resume and close through real sessions', async () => {
  const fetch = vi.fn(async () => ({ temperature: 12 }));
  const f = await fixture([{ ...source, unavailable: { unavailable: true }, fetch }]);
  const weather = weatherScene();
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    const socket = await f.connect();
    const frames: { type: string; body: Record<string, unknown> }[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data))));
    socket.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'display.data.update')).toBe(true));
    expect(types(frames)).toEqual(['welcome', split[0], 'session.ready', split[1]]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const data = frames.at(-1)!.body;
    const response = once(socket, 'message');
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    const [raw] = await response;
    expect(JSON.parse(String(raw)).body.data).toMatchObject([{ moduleId: 'clock', data: { temperature: 12 } }]);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    const reconnect = await f.connect();
    const replay: { type: string; body: Record<string, unknown> }[] = [];
    reconnect.on('message', (value) => replay.push(JSON.parse(String(value))));
    reconnect.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(replay.some((item) => item.type === 'session.ready')).toBe(true));
    expect(replay.find((item) => item.type === 'display.scene.set')?.body['data']).toMatchObject([
      { data: data['data'] },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    reconnect.close();
  } finally {
    await f.close();
  }
});
it('includes a refresh completed while another display assignment is being read', async () => {
  const pending = deferred<{ temperature: number }>();
  const fetch = () => pending.promise;
  const f = await fixture([{ ...source, fetch }]);
  const weather = weatherScene();
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    await f.scenes.apply('wall', f.node.node_id, 'other', weather);
    const binding = {
      address: 'pi/hdmi',
      sceneRev: 1,
      scene: { modules: [{ id: 'x', source: 'weather.home' as const }] },
    };
    f.sources.set('external', binding, vi.fn());
    const gate = deferred<void>();
    const assigned = f.scenes.assigned.bind(f.scenes);
    const spy = vi.spyOn(f.scenes, 'assigned').mockImplementation(async (node, address) => {
      if (address.endsWith('/other')) await gate.promise;
      return assigned(node, address);
    });
    const socket = await f.connect();
    const frames: { type: string; body: { data?: { data: unknown }[] } }[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data))));
    const hello = f.hello();
    hello.body.manifest.capabilities[1]!.scope = 'local';
    socket.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    pending.resolve({ temperature: 42 });
    await vi.waitFor(() => expect(f.sources.snapshots(binding)).toHaveLength(1));
    gate.resolve();
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'session.ready')).toBe(true));
    expect(frames.filter((item) => item.type === 'display.scene.set').map((item) => item.body.data?.[0]?.data)).toEqual(
      [{ temperature: 42 }, { temperature: 42 }]
    );
    expect(frames.at(-1)?.type).toBe('session.ready');
    f.sources.remove('external');
    socket.close();
  } finally {
    await f.close();
  }
});
it('splits oversized snapshots on assignment, resync, and replay for a small receive limit', async () => {
  const f = await fixture([{ ...source, fetch: async () => ({ value: 'x'.repeat(1100) }) }]);
  const weather = weatherScene();
  weather.modules.push({ ...weather.modules[0]!, id: 'second' });
  try {
    const socket = await f.connect();
    const frames: { type: string; body: DisplayDataUpdateBody }[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data))));
    const hello = f.hello();
    hello.body.manifest.limits.maxJsonBytes = 2048;
    socket.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'session.ready')).toBe(true));
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    await vi.waitFor(() => expect(frames.filter((item) => item.type === 'display.data.update')).toHaveLength(2));
    frames.length = 0;
    const changed = structuredClone(weather);
    changed.grid.padding = 'large';
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', changed);
    await vi.waitFor(() => expect(frames).toHaveLength(3));
    expect(types(frames)).toEqual(split);
    frames.length = 0;
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    await vi.waitFor(() => expect(frames).toHaveLength(3));
    expect(types(frames)).toEqual(split);
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    frames.length = 0;
    const reconnect = await f.connect();
    reconnect.on('message', (data) => frames.push(JSON.parse(String(data))));
    reconnect.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'session.ready')).toBe(true));
    expect(types(frames)).toEqual(['welcome', ...split, 'session.ready']);
    const { moduleId, dataRev } = frames[2]!.body;
    hello.body.resume.dataRevisions = [{ moduleId, ...dataRev }] as never;
    reconnect.close();
    await once(reconnect, 'close');
    frames.length = 0;
    const resumed = await f.connect();
    resumed.on('message', (data) => frames.push(JSON.parse(String(data))));
    hello.body.resume.sceneRev = 2 as never;
    resumed.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'session.ready')).toBe(true));
    expect(types(frames)).toEqual(['welcome', split[1], 'session.ready']);
    resumed.close();
  } finally {
    await f.close();
  }
});
