import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { weekdays } from '../scheduling/schedule-config.js';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { fixture, frame, request } from './session.fixture.js';

const address = 'pi/hdmi';
const minimum = 10_000;
const maximum = 30_000;
const done = (sceneRev: number, moduleId = 'clock') => ({ address, sceneRev, moduleId });

async function setup(moduleId = 'clock', splitAtNoon = false) {
  const f = await fixture();
  const pin = await f.scenes.stage('clock', f.node.node_id, 'hdmi', scene);
  const config = scheduleFixture();
  config.timeZone = 'UTC';
  const window = { ...config.windows[0]!, weekdays: [...weekdays], start: '00:00', end: '24:00' };
  config.windows = splitAtNoon
    ? [
        { ...window, end: '12:00' },
        { ...window, name: 'afternoon', start: '12:00' },
      ]
    : [window];
  const duration = { kind: 'done', moduleId, minMs: minimum, maxMs: maximum };
  const save = () =>
    applySchedule(
      JSON.stringify({
        ...config,
        address,
        fallback: pin,
        playlists: [{ name: 'clock', entries: [{ scene: pin, duration }] }],
      }),
      f.nodes,
      f.scenes
    );
  const ready = async (protocol: string, sceneRev: number | null = null) => {
    const socket = await f.connect();
    const messages: ReturnType<typeof frame<Record<string, unknown>>>[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    const hello = f.hello();
    hello.body.protocol = protocol;
    socket.send(JSON.stringify({ ...hello, body: { ...hello.body, resume: { sceneRev, dataRevisions: [] } } }));
    while (messages.at(-1)?.type !== 'session.ready') await once(socket, 'message');
    return {
      socket,
      scenes: () => messages.filter(({ type }) => type === 'display.scene.set').map(({ body }) => body),
      signal: async (body: ReturnType<typeof done>) => {
        socket.send(JSON.stringify(frame('display.scene.done', body)));
        await request(socket, frame('ping'));
        await f.nodes.run(async () => {});
      },
    };
  };
  const revision = async () => {
    const [stored] = await f.nodes.read();
    return stored?.assignments?.[0]?.revision;
  };
  return { ...f, save, ready, revision, enable: () => f.schedules!.enable(address) };
}

it('AT-SCH10: rejects a completion module absent from the pinned scene', async () => {
  const f = await setup('missing');
  try {
    await expect(f.save()).rejects.toThrow(/module/i);
  } finally {
    await f.close();
  }
});

it.each(['early', 'valid', 'silent', 'legacy'])('AT-SCH10: advances a repeated pin on %s completion', async (mode) => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const f = await setup();
  try {
    await f.save();
    const live = await f.ready(mode === 'legacy' ? '1.0' : '1.1');
    await f.enable();
    while (live.scenes().length === 0) await once(live.socket, 'message');
    expect(live.scenes()[0]?.['completionModuleId']).toBe(mode === 'legacy' ? undefined : 'clock');
    if (mode === 'early') {
      await live.signal(done(1));
      await live.signal(done(1));
      expect(await f.revision()).toBe(1);
    }
    if (mode === 'valid') {
      vi.advanceTimersByTime(minimum);
      await live.signal(done(1, 'other'));
      expect(await f.revision()).toBe(1);
      await live.signal(done(1));
    } else {
      const delay = mode === 'early' ? minimum : maximum;
      vi.advanceTimersByTime(delay);
      const expire = timers.mock.calls.findLast(([, ms]) => ms === delay)?.[0] as () => void;
      expire();
    }
    await vi.waitFor(() => expect(live.scenes().at(-1)?.['sceneRev']).toBe(2));
    await live.signal(done(1));
    expect(await f.revision()).toBe(2);
  } finally {
    await f.close();
    timers.mockRestore();
    vi.useRealTimers();
  }
});

it('AT-SCH10: resync and session takeover retain the original deadline and reject the old sender', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const f = await setup();
  try {
    await f.save();
    const live = await f.ready('1.1');
    await f.enable();
    while (live.scenes().length === 0) await once(live.socket, 'message');
    const former = f.registry.current(f.credential.record.id)!;
    vi.advanceTimersByTime(minimum);
    const resync = await request(live.socket, frame('display.resync', { address }));
    expect(resync.body).toMatchObject({ sceneRev: 1, completionModuleId: 'clock' });
    const replay = await f.ready('1.1', 1);
    expect(replay.scenes()).toMatchObject([{ sceneRev: 1, completionModuleId: 'clock' }]);
    expect(f.registry.sceneDone(former, done(1))).toBe(false);
    expect(await f.revision()).toBe(1);
    const remaining = maximum - minimum;
    vi.advanceTimersByTime(remaining);
    const expire = timers.mock.calls.findLast(([, ms]) => ms === remaining)?.[0] as () => void;
    expire();
    await vi.waitFor(() => expect(replay.scenes().at(-1)?.['sceneRev']).toBe(2));
  } finally {
    await f.close();
    timers.mockRestore();
    vi.useRealTimers();
  }
});

it('AT-SCH10: a named window preempts a latched completion even when the pin repeats', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(new Date('2026-12-13T11:59:55Z'));
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const f = await setup('clock', true);
  try {
    await f.save();
    const live = await f.ready('1.1');
    await f.enable();
    while (live.scenes().length === 0) await once(live.socket, 'message');
    const prior = timers.mock.calls.findLast(([, ms]) => ms === 5000)![0] as () => void;
    await live.signal(done(1));
    const boundary = timers.mock.calls.findLast(([, ms]) => ms === 5000)![0] as () => void;
    expect(boundary).not.toBe(prior);
    vi.advanceTimersByTime(5000);
    boundary();
    await vi.waitFor(() => expect(live.scenes().at(-1)?.['sceneRev']).toBe(2));
    prior();
    await live.signal(done(1));
    expect(await f.revision()).toBe(2);
  } finally {
    await f.close();
    timers.mockRestore();
    vi.useRealTimers();
  }
});
