import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { fixture, frame } from './session.fixture.js';

const address = 'pi/hdmi';
const weather = structuredClone(scene);
Object.assign(weather.modules[0]!, { mode: 'data', source: 'weather.home' });
const source = {
  id: 'weather.home' as const,
  freshMs: 120_000,
  intervalMs: 60_000,
  unavailable: {},
  fetch: async () => ({ temperature: 12 }),
};

async function setup() {
  const f = await fixture([source]);
  const clock = await f.scenes.stage('clock', f.node.node_id, 'hdmi', scene);
  const forecast = await f.scenes.stage('forecast', f.node.node_id, 'hdmi', weather);
  const config = scheduleFixture();
  const [playlist] = config.playlists;
  playlist!.entries[0]!.scene = forecast;
  playlist!.entries.push({ ...playlist!.entries[0]!, scene: clock });
  config.windows[0] = { ...config.windows[0]!, start: '00:00', end: '23:59' };
  await applySchedule(JSON.stringify({ ...config, address, fallback: clock }), f.nodes, f.scenes);
  return {
    ...f,
    clock,
    config,
    forecast,
    enable: () => f.schedules!.enable(address),
    disable: () => f.schedules!.disable(address, clock),
    stored: async () => {
      const [stored] = await f.nodes.read();
      return stored?.assignments?.[0];
    },
  };
}

async function ready(f: Awaited<ReturnType<typeof setup>>) {
  const socket = await f.connect();
  const messages: { type: string; body: Record<string, unknown> }[] = [];
  socket.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  socket.send(JSON.stringify(f.hello()));
  await vi.waitFor(() => expect(messages.at(-1)?.type).toBe('session.ready'));
  return { socket, messages };
}

it('AT-SCH07: rotates pinned scenes, replays the current window and ignores superseded timers', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const latestTimer = () => timers.mock.calls.findLast(([, delay]) => delay === 2000)![0] as () => void;
  const f = await setup();
  try {
    const live = await ready(f);
    await f.enable();
    await vi.waitFor(() =>
      expect(live.messages.at(-1)).toMatchObject({
        type: 'display.data.update',
        body: { sceneRev: 1, data: { temperature: 12 } },
      })
    );
    const stale = latestTimer();
    vi.advanceTimersByTime(2000);
    stale();
    await vi.waitFor(() =>
      expect(live.messages.at(-1)).toMatchObject({
        type: 'display.scene.set',
        body: { sceneRev: 2, scene },
      })
    );
    expect(await f.stored()).toMatchObject({ scene_version_id: f.clock.versionId, revision: 2 });
    const superseded = latestTimer();
    const closed = once(live.socket, 'close');
    live.socket.close();
    await closed;
    const replay = await ready(f);
    expect(replay.messages.map(({ type }) => type)).toEqual(['welcome', 'display.scene.set', 'session.ready']);
    expect(replay.messages[1]?.body).toMatchObject({
      sceneRev: 3,
      scene: weather,
      data: [{ data: { temperature: 12 } }],
    });
    superseded();
    await expect(f.disable()).resolves.toMatchObject({ revision: 4 });
    await vi.waitFor(() =>
      expect(replay.messages.at(-1)).toMatchObject({
        type: 'display.scene.set',
        body: { sceneRev: 4, scene },
      })
    );
    vi.advanceTimersByTime(2000);
    latestTimer()();
    await f.nodes.run(async () => {});
    expect(await f.stored()).toMatchObject({ revision: 4, scene_version_id: f.clock.versionId });
    expect(await f.scenes.stage('forecast', f.node.node_id, 'hdmi', weather)).toEqual(f.forecast);
  } finally {
    await f.close();
    timers.mockRestore();
    vi.useRealTimers();
  }
});

it.each(['committed', 'read failed', 'delivery failed'])('AT-SCH07: reconciles uncertain writes (%s)', async (mode) => {
  const f = await setup();
  try {
    const live = await ready(f);
    const closed = once(live.socket, 'close');
    f.storage.update.mockImplementationOnce(async (node) => {
      Object.assign(f.node, node);
      if (mode === 'read failed') f.storage.getAll.mockRejectedValueOnce(new Error('read failed'));
      throw new Error('lost response');
    });
    if (mode === 'delivery failed')
      vi.spyOn(f.registry, 'publishScene').mockImplementationOnce(() => {
        throw new Error('delivery failed');
      });
    await expect(f.enable()).rejects.toThrow('lost response');
    const saved = await f.stored();
    const writes = f.storage.update.mock.calls.length;
    await expect(f.enable()).resolves.toMatchObject({ revision: 1 });
    expect(await f.stored()).toEqual(saved);
    expect(f.storage.update).toHaveBeenCalledTimes(writes);
    if (mode === 'committed') {
      live.socket.send(JSON.stringify(frame('ping')));
      await vi.waitFor(() => expect(live.messages.at(-1)?.type).toBe('pong'));
      expect(live.messages.filter(({ type }) => type === 'display.scene.set')).toMatchObject([
        { body: { sceneRev: 1 } },
      ]);
    } else {
      const [code] = await closed;
      expect(code).toBe(1012);
      const replay = await ready(f);
      expect(replay.messages[1]?.body).toMatchObject({ sceneRev: 1 });
    }
  } finally {
    await f.close();
  }
});

it('AT-SCH07: rejects a smaller receive limit and permits a static repair', async () => {
  const f = await setup();
  try {
    const large = structuredClone(scene);
    large.modules[0]!.component.value = { type: 'literal', value: 'x'.repeat(1000) } as never;
    const pin = await f.scenes.stage('large', f.node.node_id, 'hdmi', large);
    const config = { ...f.config, address, fallback: pin, windows: [] };
    await applySchedule(JSON.stringify(config), f.nodes, f.scenes);
    await f.enable();
    const socket = await f.connect();
    const hello = f.hello();
    hello.body.manifest.limits.maxJsonBytes = 1024;
    const closed = once(socket, 'close');
    socket.send(JSON.stringify(hello));
    const [code] = await closed;
    expect(code).toBe(4009);
    expect(await f.stored()).toMatchObject({ scene_version_id: pin.versionId, revision: 1 });
    await expect(f.enable()).rejects.toThrow('Scene frame too large');
    await expect(f.disable()).resolves.toMatchObject({ revision: 2 });
  } finally {
    await f.close();
  }
});
