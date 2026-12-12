import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from '../apps/hub/node_modules/mysql2/promise.js';
import { Window } from '../apps/node/node_modules/happy-dom/lib/index.js';
import { expect, it, vi } from 'vitest';
import { parseTestDatabaseUrl } from '../apps/hub/integration/test-database-url.js';
import { configureSources } from '../apps/hub/src/config/sources.js';
import { createDatabase } from '../apps/hub/src/db/database.js';
import { executeCommand } from '../apps/hub/src/nodes/node-commands.js';
import { createSessionServer } from '../apps/hub/src/sessions/websocket-server.js';
import { startNode } from '../apps/node/src/hub-connection.js';
import type { RenderState } from '../apps/node/src/renderer/render-state.js';
import { renderScene } from '../apps/node/src/renderer/scene-renderer.js';
import { nextState, readStates } from '../apps/node/src/renderer/sse.fixture.js';

const noop = () => {};
const listen = async (server: Server, port = 0) => {
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

async function openKiosk(port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const page = await fetch(origin);
  const window = new Window();
  window.document.body.innerHTML = await page.text();
  const root = window.document.querySelector('main') as unknown as HTMLElement;
  expect(root).toBeTruthy();
  const response = await fetch(`${origin}/events`, { signal: AbortSignal.timeout(10_000) });
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  if (!response.body) throw new Error('Missing renderer events');
  const stream = readStates(response.body);
  const states: RenderState[] = [];
  let stop = noop;
  return {
    states,
    text: (selector: string) => root.querySelector(selector)?.textContent,
    until: async (predicate: (state: RenderState) => boolean) => {
      while (true) {
        const state = (await nextState(stream)) as RenderState;
        states.push(state);
        stop();
        stop = renderScene(root, state);
        if (predicate(state)) return state;
      }
    },
    close: async () => {
      stop();
      await stream.return(undefined);
      await window.close();
    },
  };
}

async function stack(cleanup: AsyncDisposableStack) {
  const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
  const directory = await mkdtemp(path.join(tmpdir(), 'teletron-wall-'));
  cleanup.defer(() => rm(directory, { recursive: true, force: true }));
  const key = randomUUID();
  let count = '123000';
  const provider = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture');
    response.setHeader('content-type', 'application/json');
    if (url.pathname === '/v1/forecast')
      return response.end(
        JSON.stringify({ current: { temperature_2m: 12.5, apparent_temperature: 9, weather_code: 61, time: 0 } })
      );
    if (url.searchParams.get('key') !== key) return response.writeHead(403).end();
    response.end(JSON.stringify({ items: [{ statistics: { subscriberCount: count, hiddenSubscriberCount: false } }] }));
  });
  cleanup.adopt(provider, close);
  const providerPort = await listen(provider);
  const fetchProvider: typeof fetch = (input, options) => {
    const url = new URL(String(input));
    return fetch(`http://127.0.0.1:${providerPort}${url.pathname}${url.search}`, options);
  };
  const admin = cleanup.adopt(await createConnection(base), (connection) => connection.end());
  const schema = `teletron_test_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(base);
  url.pathname = `/${schema}`;
  cleanup.defer(async () => {
    await admin.query('DROP DATABASE IF EXISTS ??', [schema]);
  });
  await admin.query('CREATE DATABASE ??', [schema]);
  const logs: unknown[] = [];
  let runningHub = new AsyncDisposableStack();
  cleanup.defer(() => runningHub.disposeAsync());
  let hubPort = 0;
  return {
    directory,
    key,
    logs,
    updateCount: () => (count = '124000'),
    hubPort: () => hubPort,
    async startHub() {
      await using startup = new AsyncDisposableStack();
      const database = startup.adopt(await createDatabase(url.href), (database) => database.close());
      const sources = await configureSources(
        database.scenes,
        {
          WEATHER_LATITUDE: '52',
          WEATHER_LONGITUDE: '5',
          YOUTUBE_API_KEY: key,
          YOUTUBE_CHANNEL_ID: 'fixture-channel',
        },
        { weather: fetchProvider, youtube: fetchProvider }
      );
      const hub = createSessionServer(database.nodes, {
        scenes: database.scenes,
        sources,
        log: (entry) => logs.push(entry),
      });
      startup.defer(() => hub.close());
      hubPort = await listen(hub.http, hubPort);
      runningHub = startup.move();
      return database;
    },
    stopHub: () => runningHub.disposeAsync(),
  };
}

const cache = (directory: string) => readFile(path.join(directory, 'display-cache.json'), 'utf8');

async function pairDisplay(database: Awaited<ReturnType<typeof createDatabase>>, name: string) {
  const paired = await executeCommand(
    { type: 'node.create', name, grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }] },
    database.nodes,
    async () => {}
  );
  if (!paired.ok || !('token' in paired)) throw new Error('Could not pair display');
  return paired;
}

it('AT-E01–E04, AT-Y04: the three-module wall survives hub and node restarts', async () => {
  await using cleanup = new AsyncDisposableStack();
  const f = await stack(cleanup);
  const database = await f.startHub();
  const paired = await pairDisplay(database, 'wall-pi');
  const example = new URL('../examples/scenes/first-display.json', import.meta.url);
  await database.scenes.apply('wall', paired.nodeId, 'hdmi', JSON.parse(await readFile(example, 'utf8')));
  const probe = createServer();
  const rendererPort = await listen(probe);
  await close(probe);
  const frames: { type: string; body: Record<string, unknown> }[] = [];
  const environment = {
    NODE_ENV: 'development',
    HUB_URL: `ws://127.0.0.1:${f.hubPort()}`,
    NODE_ID: paired.nodeId,
    NODE_NAME: paired.name,
    NODE_TOKEN: paired.token,
    NODE_INSTANCE: 'hdmi',
    NODE_RENDERER_PORT: String(rendererPort),
    NODE_STATE_DIR: f.directory,
  };
  const start = () =>
    startNode(environment, {
      random: () => 0,
      socket(url) {
        const socket = new WebSocket(url);
        socket.addEventListener('message', (event) => frames.push(JSON.parse(String(event.data))));
        return socket;
      },
    });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 40));
  let stopNode: (() => void) | undefined;
  let stopWarm: (() => void) | undefined;
  let kiosk: Awaited<ReturnType<typeof openKiosk>> | undefined;
  try {
    stopNode = await start();
    kiosk = await openKiosk(rendererPort);
    const live = await kiosk.until((state) => !state.offline && state.display?.data?.length === 2);
    expect(kiosk.text('.column-1')).toBe('12:00');
    expect(kiosk.text('.column-2')).toContain('12.5');
    expect(kiosk.text('.column-3 .text')).toBe('YouTube subscribers (rounded)');
    expect(kiosk.text('.column-3 .big-number')).toBe((123_000).toLocaleString());
    const stored = await cache(f.directory);

    const stoppedAt = Date.now();
    await f.stopHub();
    await kiosk.until((state) => state.offline);
    expect(Date.now() - stoppedAt).toBeLessThanOrEqual(25_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(kiosk.text('.offline')).toBe('Offline');
    expect(kiosk.text('.column-1')).toBe('12:01');
    expect(kiosk.text('.column-2')).toContain('12.5');
    expect(kiosk.text('.column-3 .big-number')).toBe((123_000).toLocaleString());

    await kiosk.close();
    stopNode();
    stopNode = await start();
    kiosk = await openKiosk(rendererPort);
    const offline = await kiosk.until((state) => state.offline && Boolean(state.display));
    expect(kiosk.text('.offline')).toBe('Offline');
    expect(offline.display).toEqual(live.display);
    expect(await cache(f.directory)).toBe(stored);

    frames.length = 0;
    f.updateCount();
    const restarted = await f.startHub();
    const warm = await pairDisplay(restarted, 'warm-pi');
    await restarted.scenes.apply('wall', warm.nodeId, 'hdmi', offline.display?.scene);
    let updates = 0;
    const warmed = Promise.withResolvers<void>();
    stopWarm = await startNode(
      {
        ...environment,
        NODE_ID: warm.nodeId,
        NODE_NAME: warm.name,
        NODE_TOKEN: warm.token,
        NODE_STATE_DIR: path.join(f.directory, 'warm'),
      },
      {
        renderer: false,
        socket(url) {
          const socket = new WebSocket(url);
          socket.addEventListener('message', (event) => {
            if (JSON.parse(String(event.data)).type === 'display.data.update' && ++updates === 2) warmed.resolve();
          });
          return socket;
        },
      }
    );
    await warmed.promise;
    await vi.advanceTimersByTimeAsync(1000);
    const refreshed = await kiosk.until(
      (state) =>
        state.display?.data?.every(
          (entry) => entry.dataRev.generation !== offline.display?.data?.[0]?.dataRev.generation
        ) ?? false
    );
    expect(refreshed.offline).toBe(true);
    expect(refreshed.display?.sceneRev).toBe(offline.display?.sceneRev);
    expect(kiosk.text('.offline')).toBe('Offline');
    expect(kiosk.text('.column-3 .big-number')).toBe((124_000).toLocaleString());
    const ready = await kiosk.until((state) => !state.offline);
    expect(ready.display).toEqual(refreshed.display);
    expect(kiosk.text('.offline')).toBe('');
    expect(frames.map((frame) => frame.type).join(',')).toBe(
      'welcome,display.data.update,display.data.update,session.ready'
    );
    expect(JSON.stringify([log.mock.calls, f.logs, frames, kiosk.states, await cache(f.directory)])).not.toContain(
      f.key
    );

    const current = await cache(f.directory);
    await kiosk.close();
    stopNode();
    frames.length = 0;
    stopNode = await start();
    kiosk = await openKiosk(rendererPort);
    await kiosk.until((state) => !state.offline);
    expect(frames.map((frame) => frame.type)).toEqual(['welcome', 'session.ready']);
    expect(await cache(f.directory)).toBe(current);
  } finally {
    await kiosk?.close();
    stopNode?.();
    stopWarm?.();
    log.mockRestore();
    vi.useRealTimers();
  }
}, 15_000);
