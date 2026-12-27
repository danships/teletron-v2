import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { startNode } from '../apps/node/src/hub-connection.js';
import { cache, close, listen, openKiosk, stack } from './wall.fixture.js';

type Pairing = { nodeId: string; name: string; token: string };

it('AT-E01–E04, AT-Y04: the three-module wall survives hub and node restarts', async () => {
  await using cleanup = new AsyncDisposableStack();
  const f = await stack(cleanup);
  await f.startHub();
  const example = new URL('../examples/scenes/first-display.json', import.meta.url);
  const spec = JSON.parse(await readFile(example, 'utf8'));
  const pair = async (name: string, scene = spec) => {
    const node = (await f.call('v1_node_create', {
      name,
      grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
    })) as Pairing;
    await f.call('v1_scene_apply', {
      name: 'wall',
      nodeId: node.nodeId,
      instance: 'hdmi',
      scene,
      expectedRevision: 0,
    });
    return node;
  };
  const paired = await pair('wall-pi');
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
    await f.startHub();
    const warm = await pair('warm-pi', offline.display?.scene);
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
