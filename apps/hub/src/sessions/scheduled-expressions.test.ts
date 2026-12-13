import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { expressionWorker } from '../scheduling/expression-worker.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { weekdays } from '../scheduling/schedule-config.js';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { fixture } from './session.fixture.js';

async function setup() {
  const fetch = vi.fn(async () => ({
    temperature: { current: 12, apparent: 11 },
    observedAt: new Date().toISOString(),
  }));
  const f = await fixture([{ id: 'weather.home', freshMs: 1_800_000, intervalMs: 60_000, unavailable: {}, fetch }]);
  const weather = structuredClone(scene);
  Object.assign(weather.modules[0]!, { mode: 'data', source: 'weather.home' });
  const forecast = await f.scenes.stage('forecast', f.node.node_id, 'hdmi', weather);
  const clock = await f.scenes.stage('clock', f.node.node_id, 'hdmi', scene);
  const config = scheduleFixture();
  const address = 'pi/hdmi';
  const entries = [
    {
      scene: clock,
      condition: 'weatherTemperatureC >= 10.0',
      duration: { kind: 'expression', expression: '1500', minMs: 1000, maxMs: 3000 },
    },
  ];
  const windows = [{ ...config.windows[0], weekdays, start: '00:00', end: '24:00' }];
  await applySchedule(
    JSON.stringify({ address, timeZone: 'UTC', fallback: forecast, windows, playlists: [{ name: 'clock', entries }] }),
    f.nodes,
    f.scenes
  );
  const socket = await f.connect();
  const types: string[] = [];
  socket.on('message', (raw) => types.push(JSON.parse(String(raw)).type));
  socket.send(JSON.stringify(f.hello()));
  await vi.waitFor(() => expect(types).toContain('session.ready'));
  return { ...f, socket, types, clock, fetch, enable: () => f.schedules!.enable(address) };
}

it('AT-SCH08 recovers on fallback retry after the visible forecast warms the cache', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const f = await setup();
  try {
    expect(f.fetch).not.toHaveBeenCalled();
    await f.enable();
    await vi.waitFor(() => expect(f.types).toContain('display.data.update'));
    const retry = timers.mock.calls.findLast(([, delay]) => delay === 5000)![0] as () => void;
    vi.advanceTimersByTime(5000);
    retry();
    await vi.waitFor(() =>
      expect(f.storage.update.mock.lastCall?.[0].assignments?.[0]?.scene_version_id).toBe(f.clock.versionId)
    );
    expect(f.fetch).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
    timers.mockRestore();
    vi.useRealTimers();
  }
});

it('AT-SCH08 discards an expression result after its display has disconnected', async () => {
  const f = await setup();
  let enter!: () => void;
  let resolve!: (value: undefined) => void;
  const entered = new Promise<void>((done) => {
    enter = done;
  });
  const result = new Promise<undefined>((done) => {
    resolve = done;
  });
  const scan = vi.spyOn(expressionWorker, 'scan').mockImplementationOnce(() => {
    enter();
    return result;
  });
  try {
    const enabled = expect(f.enable()).rejects.toThrow('Schedule activation superseded');
    await entered;
    const closed = once(f.socket, 'close');
    f.socket.close();
    await closed;
    resolve(undefined);
    await enabled;
    expect(f.storage.update.mock.lastCall?.[0].assignments).toBeUndefined();
  } finally {
    scan.mockRestore();
    await f.close();
  }
});
