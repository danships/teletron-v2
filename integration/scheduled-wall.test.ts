import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import type { createDatabase } from '../apps/hub/src/db/database.js';
import { applySchedule } from '../apps/hub/src/scheduling/schedule-command.js';
import type { ScheduleConfig, ScheduleSceneReference } from '../apps/hub/src/scheduling/schedule-config.js';
import { startNode } from '../apps/node/src/hub-connection.js';
import type { RenderState } from '../apps/node/src/renderer/render-state.js';
import { sceneSchema } from '../packages/protocol/src/index.js';
import { cache, close, listen, openKiosk, pairDisplay, stack } from './wall.fixture.js';

const address = 'scheduled-wall/hdmi';
const fetchHttp = fetch;
const fixed = (durationMs: number) => ({ kind: 'fixed' as const, durationMs, minMs: durationMs, maxMs: durationMs });
const newer = (revision: number) => (state: RenderState) => (state.display?.sceneRev ?? 0) > revision;

function configuration(pins: {
  providers: ScheduleSceneReference;
  countdown: ScheduleSceneReference;
  fallback: ScheduleSceneReference;
}): ScheduleConfig {
  const { providers, countdown, fallback } = pins;
  return {
    address,
    timeZone: 'UTC',
    fallback,
    playlists: [
      {
        name: 'friday',
        entries: [
          { scene: providers, duration: fixed(2000) },
          { scene: fallback, condition: 'false', duration: fixed(20_000) },
          { scene: countdown, duration: { kind: 'done', moduleId: 'clock', minMs: 6000, maxMs: 14_000 } },
          {
            scene: providers,
            condition: 'weatherTemperatureC > 10.0',
            duration: { kind: 'expression', expression: '3500.0', minMs: 1000, maxMs: 3000 },
          },
          { scene: countdown, duration: fixed(90_000) },
        ],
      },
      { name: 'saturday', entries: [{ scene: providers, duration: fixed(120_000) }] },
    ],
    windows: [
      { name: 'weekday', weekdays: ['fri'], start: '23:59', end: '24:00', playlist: 'friday' },
      { name: 'weekend', weekdays: ['sat'], start: '00:01', end: '00:02', playlist: 'saturday' },
    ],
  };
}

async function browser(document: Document, origin: string) {
  // Node's fetch consumes the real SSE stream. Supply the browser's event and same-origin fetch APIs.
  const events = new EventTarget();
  vi.resetModules();
  vi.stubGlobal('document', document);
  vi.stubGlobal(
    'EventSource',
    class {
      constructor(url: string) {
        expect(url).toBe('/events');
        return events;
      }
    }
  );
  vi.stubGlobal('fetch', (input: string, options?: RequestInit) =>
    input === '/done'
      ? fetchHttp(new URL(input, origin), { ...options, headers: { ...options?.headers, Origin: origin } })
      : fetchHttp(input, options)
  );
  await import('../apps/node/src/renderer/browser.js');
  return (state: RenderState) => events.dispatchEvent(new MessageEvent('state', { data: JSON.stringify(state) }));
}

async function stageWall(database: Awaited<ReturnType<typeof createDatabase>>, nodeId: string) {
  const providers = sceneSchema.parse(JSON.parse(await readFile('examples/scenes/first-display.json', 'utf8')));
  const clock = providers.modules.find((module) => module.id === 'clock')!;
  const local = (label: string) => ({
    ...providers,
    grid: { ...providers.grid, columns: 2 },
    modules: [
      { ...clock, component: { ...clock.component, value: { type: 'clock', format: 'HH:mm:ss' } } },
      {
        ...clock,
        id: 'label',
        placement: { ...clock.placement, column: 2 },
        component: { ...clock.component, value: { type: 'literal', value: label } },
      },
    ],
  });
  const assigned = await database.scenes.apply('static', nodeId, 'hdmi', local('Static wall'));
  return {
    static: { sceneId: assigned.scene_id, versionId: assigned.scene_version_id },
    providers: await database.scenes.stage('providers', nodeId, 'hdmi', providers),
    countdown: await database.scenes.stage('countdown', nodeId, 'hdmi', local('Countdown wall')),
    fallback: await database.scenes.stage('fallback', nodeId, 'hdmi', local('Fallback clock')),
  };
}

async function upgradeWall(wall: Wall) {
  const legacy = await wall.startHub(false);
  const paired = await pairDisplay(legacy, 'scheduled-wall');
  const pins = await stageWall(legacy, paired.nodeId);
  const config = configuration(pins);
  const { versionId } = await applySchedule(config, legacy.nodes, legacy.scenes);
  const stored = await legacy.nodes.read();
  await wall.stopHub();
  await wall.seedLegacySceneHistory();
  const database = await wall.startHub();
  expect(await database.nodes.read()).toEqual(stored);
  const { sceneId } = pins.static;
  expect(await wall.call('v1_scene_history', { sceneId })).toMatchObject({
    items: [{ versionId: pins.static.versionId, actor: null }],
  });
  expect(await wall.call('v1_schedule_get', { address, versionId })).toMatchObject({
    config,
    actor: 'local-control',
    candidate: true,
    active: false,
  });
  return { database, paired, pins, config, versionId };
}

it('AT-MCP06 / AT-SCH11: the existing kiosk schedules, caches, and reconciles the current window', async () => {
  await using cleanup = new AsyncDisposableStack();
  const wall = await stack(cleanup, 15_000);
  const { database, paired, pins, config, versionId } = await upgradeWall(wall);
  const probe = createServer();
  const port = await listen(probe);
  await close(probe);
  const frames: string[] = [];
  const start = () =>
    startNode(
      {
        NODE_ENV: 'development',
        HUB_URL: `ws://127.0.0.1:${wall.hubPort()}`,
        NODE_ID: paired.nodeId,
        NODE_NAME: paired.name,
        NODE_TOKEN: paired.token,
        NODE_INSTANCE: 'hdmi',
        NODE_RENDERER_PORT: String(port),
        NODE_STATE_DIR: wall.directory,
      },
      {
        random: () => 0,
        socket(url) {
          const socket = new WebSocket(url);
          socket.addEventListener('message', (event) => frames.push(JSON.parse(String(event.data)).type));
          return socket;
        },
      }
    );

  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-11T23:59:30Z'));
  let stopNode: (() => void) | undefined;
  let kiosk: Awaited<ReturnType<typeof openKiosk>> | undefined;
  try {
    stopNode = await start();
    kiosk = await openKiosk(port, browser);
    const initial = await kiosk.until((state) => !state.offline);
    expect(kiosk.text('.column-2')).toBe('Static wall');
    const initialCache = await cache(wall.directory);
    await expect(
      wall.call('v1_schedule_apply', {
        json: JSON.stringify(config),
        expectedCandidateVersionId: versionId,
        requestId: randomUUID(),
      })
    ).resolves.toEqual({ address, versionId });
    expect(await cache(wall.directory)).toBe(initialCache);
    expect(wall.requests).toEqual({ weather: 0, youtube: 0 });

    await expect(wall.call('v1_schedule_enable', { address, versionId })).resolves.toMatchObject({ address });
    const friday = await checkPlaylist(kiosk, wall, database, initial.display!.sceneRev);
    const gap = await checkGap(kiosk, wall, friday);

    await wall.stopHub();
    await kiosk.until((state) => state.offline);
    await kiosk.close();
    stopNode();
    stopNode = await start();
    kiosk = await openKiosk(port, browser);
    const cached = await kiosk.until((state) => state.offline && Boolean(state.display));
    expect(cached.display).toEqual(gap.display);
    expect(kiosk.text('.offline')).toBe('Offline');
    expect(kiosk.text('.column-2')).toBe('Fallback clock');
    const clock = kiosk.text('.column-1');
    // Cross the next window start while the hub is down. Reconnect after it restarts.
    vi.setSystemTime(new Date('2026-12-12T00:01:00Z'));
    await wall.startHub();
    frames.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(kiosk.text('.column-1')).not.toBe(clock);
    const replay = await kiosk.until((state) => state.display!.sceneRev > cached.display!.sceneRev);
    expect(replay.offline).toBe(true);
    expect(kiosk.text('.offline')).toBe('Offline');
    expect(kiosk.text('.column-3 .text')).toBe('YouTube subscribers (rounded)');
    const ready = await kiosk.until((state) => !state.offline && state.display?.data?.length === 2);
    expect(ready.display?.sceneRev).toBe(replay.display?.sceneRev);
    expect(kiosk.text('.offline')).toBe('');
    expect(frames.slice(0, 3)).toEqual(['welcome', 'display.scene.set', 'session.ready']);
    expect(wall.requests).toEqual({ weather: 2, youtube: 2 });

    await expect(
      wall.call('v1_schedule_disable', { address, ...pins.static, expectedActiveVersionId: versionId })
    ).resolves.toMatchObject({ address });
    const disabled = await kiosk.until((state) => state.display!.sceneRev > ready.display!.sceneRev);
    expect(disabled.offline).toBe(false);
    expect(kiosk.text('.column-2')).toBe('Static wall');
    expect(JSON.stringify([log.mock.calls, wall.logs, await cache(wall.directory)])).not.toContain(wall.key);
  } finally {
    await kiosk?.close();
    stopNode?.();
    log.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
}, 20_000);

type Kiosk = Awaited<ReturnType<typeof openKiosk>>;
type Wall = Awaited<ReturnType<typeof stack>>;
type Database = Awaited<ReturnType<typeof createDatabase>>;

async function checkBoundary(kiosk: Kiosk, database: Database, revision: number, beforeMs: number) {
  const next = kiosk.until(newer(revision));
  await Promise.all([
    next,
    (async () => {
      await vi.advanceTimersByTimeAsync(beforeMs);
      // Wait for due scheduler work. If it published early, let SSE render it while time is still frozen.
      const { node, instance } = await database.nodes.run(() => database.scenes.scheduleDisplay(address));
      if (node.assignments?.find((assignment) => assignment.instance === instance)?.revision !== revision) await next;
      expect(kiosk.revision(), 'revision one millisecond before the boundary').toBe(revision);
      await vi.advanceTimersByTimeAsync(1);
    })(),
  ]);
  expect(kiosk.revision(), 'revision at the boundary').toBe(revision + 1);
  return revision + 1;
}

async function checkPlaylist(kiosk: Kiosk, wall: Wall, database: Database, initialRevision: number) {
  const first = await kiosk.until((state) => newer(initialRevision)(state) && state.display?.data?.length === 2);
  expect(kiosk.text('.column-2')).toContain('12.5');
  expect(kiosk.text('.column-3 .big-number')).toBe((123_000).toLocaleString());
  expect(wall.requests).toEqual({ weather: 1, youtube: 1 });
  const done = await checkBoundary(kiosk, database, first.display!.sceneRev, 1999);
  expect(kiosk.text('.column-2')).toBe('Countdown wall');
  expect(kiosk.text('output')).toBe('5 s');
  await vi.advanceTimersByTimeAsync(5000);
  await wall.completed;
  expect(kiosk.text('output')).toBe('0 s');
  const expression = await checkBoundary(kiosk, database, done, 999);
  expect(kiosk.text('.column-2')).toContain('12.5');
  expect(wall.requests).toEqual({ weather: 1, youtube: 1 });
  const last = await checkBoundary(kiosk, database, expression, 2999);
  expect(kiosk.text('.column-2')).toBe('Countdown wall');
  expect(kiosk.text('output')).toBeUndefined();
  return last;
}

async function checkGap(kiosk: Kiosk, wall: Wall, revision: number) {
  await vi.advanceTimersByTimeAsync(19_000);
  const gap = await kiosk.until((state) => state.display!.sceneRev > revision);
  expect(kiosk.text('.column-2')).toBe('Fallback clock');
  expect(gap.offline).toBe(false);
  const clock = kiosk.text('.column-1');
  await vi.advanceTimersByTimeAsync(16_000);
  expect(kiosk.text('.column-1')).not.toBe(clock);
  expect(wall.requests).toEqual({ weather: 1, youtube: 1 });
  for (const sourceId of ['weather.home', 'youtube.followers']) {
    expect(wall.logs).toContainEqual({ event: 'source.unsubscribed', sourceId, count: 0 });
  }
  return gap;
}
