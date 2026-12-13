import { once } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { applySchedule } from '../scheduling/schedule-command.js';
import { doneDurationSchema, type DoneDuration, weekdays } from '../scheduling/schedule-config.js';
import { fixture, frame, request } from './session.fixture.js';

const address = 'pi/hdmi';
const minimum = 10_000;
const maximum = 30_000;
const done = (sceneRev: number, moduleId = 'clock') => ({ address, sceneRev, moduleId });

let hub: Awaited<ReturnType<typeof fixture>> | undefined;
afterEach(async () => {
  await hub?.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function setup(moduleId = 'clock', splitAtNoon = false) {
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const timerAt = (delay: number) => timers.mock.calls.findLast(([, ms]) => ms === delay)![0] as () => void;
  const f = (hub = await fixture());
  const pin = await f.scenes.stage('clock', f.node.node_id, 'hdmi', scene);
  const duration = { kind: 'done', moduleId, minMs: minimum, maxMs: maximum };
  const window = { name: 'morning', weekdays, start: '00:00', end: splitAtNoon ? '12:00' : '24:00', playlist: 'clock' };
  const config = {
    address,
    fallback: pin,
    timeZone: 'UTC',
    playlists: [{ name: 'clock', entries: [{ scene: pin, duration }] }],
    windows: splitAtNoon ? [window, { ...window, name: 'afternoon', start: '12:00', end: '24:00' }] : [window],
  };
  const save = () => applySchedule(JSON.stringify(config), f.nodes, f.scenes);
  const ready = async (protocol = '1.1', sceneRev: number | null = null) => {
    const socket = await f.connect();
    const messages: ReturnType<typeof frame<Record<string, unknown>>>[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    const body = { ...f.hello().body, protocol, resume: { sceneRev, dataRevisions: [] } };
    socket.send(JSON.stringify(frame('hello', body)));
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
  const start = async (protocol?: string) => {
    await save();
    const live = await ready(protocol);
    await f.schedules!.enable(address);
    while (live.scenes().length === 0) await once(live.socket, 'message');
    return live;
  };
  const revision = () => f.nodes.read().then(([stored]) => stored?.assignments?.[0]?.revision);
  return { ...f, save, ready, revision, timerAt, start };
}

const minimumDone: DoneDuration = { kind: 'done', moduleId: 'a', minMs: 1, maxMs: 1 };
it('AT-SCH10 accepts the smallest done duration', () => {
  expect(doneDurationSchema.parse(minimumDone)).toEqual(minimumDone);
});

it.each([
  { kind: undefined, moduleId: undefined, minMs: undefined, maxMs: undefined },
  { kind: 'fixed', moduleId: 1, minMs: '1', maxMs: false },
  ...['', 'a/b', 'a'.repeat(64)].map((moduleId) => ({ moduleId })),
  { minMs: 0 },
  ...[-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1].map((maxMs) => ({ maxMs })),
  { minMs: 2 },
  { extra: true },
])('AT-SCH10 rejects invalid done duration fields %j', (patch) => {
  const result = doneDurationSchema.safeParse({ ...minimumDone, ...patch });
  expect(result.success).toBe(false);
  if ('kind' in patch) expect(result.error?.issues.map(({ path }) => path[0])).toEqual(Object.keys(patch));
});

it('AT-SCH10: rejects a completion module absent from the pinned scene', async () => {
  const f = await setup('missing');
  await expect(f.save()).rejects.toThrow(/module/i);
});

it.each(['early', 'valid', 'silent', 'legacy'])('AT-SCH10: advances a repeated pin on %s completion', async (mode) => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const f = await setup();
  const live = await f.start(mode === 'legacy' ? '1.0' : '1.1');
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
    f.timerAt(delay)();
  }
  await vi.waitFor(() => expect(live.scenes().at(-1)?.['sceneRev']).toBe(2));
  await live.signal(done(1));
  expect(await f.revision()).toBe(2);
});

it('AT-SCH10: resync and session takeover retain the original deadline and reject the old sender', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const f = await setup();
  const live = await f.start();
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
  f.timerAt(remaining)();
  await vi.waitFor(() => expect(replay.scenes().at(-1)?.['sceneRev']).toBe(2));
});

it('AT-SCH10: a named window preempts a latched completion even when the pin repeats', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(new Date('2026-12-13T11:59:55Z'));
  const f = await setup('clock', true);
  const live = await f.start();
  const prior = f.timerAt(5000);
  await live.signal(done(1));
  const boundary = f.timerAt(5000);
  expect(boundary).not.toBe(prior);
  vi.advanceTimersByTime(5000);
  boundary();
  await vi.waitFor(() => expect(live.scenes().at(-1)?.['sceneRev']).toBe(2));
  prior();
  await live.signal(done(1));
  expect(await f.revision()).toBe(2);
});
