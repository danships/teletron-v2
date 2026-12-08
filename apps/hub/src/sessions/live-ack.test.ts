import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { fixture, frame } from './session.fixture.js';

it('AT-S03: a live assignment is cached before exactly one display.state acknowledgement', async () => {
  const f = await fixture();
  const directory = await mkdtemp(path.join(tmpdir(), 'teletron-live-'));
  const hub = f.http.address();
  if (!hub || typeof hub === 'string') throw new Error('No hub port');
  const proxy = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(proxy, 'listening');
  const address = proxy.address();
  if (!address || typeof address === 'string') throw new Error('No proxy port');
  const acknowledgements: unknown[] = [];
  let cachedAtAck: unknown;
  proxy.on('connection', (node) => {
    const upstream = new WebSocket(`ws://127.0.0.1:${hub.port}/ws`);
    node.on('message', (data) => {
      const message = JSON.parse(String(data));
      if (message.type === 'display.state' && message.body.sceneRev === 1) {
        cachedAtAck = JSON.parse(readFileSync(path.join(directory, 'display-cache.json'), 'utf8'));
        acknowledgements.push(message);
      }
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data.toString());
      else upstream.once('open', () => upstream.send(data.toString()));
    });
    upstream.on('message', (data) => node.send(data.toString()));
    node.on('close', () => upstream.close());
    upstream.on('close', () => node.close());
  });
  const child = spawn(process.execPath, ['apps/node/dist/index.js'], {
    env: {
      ...process.env,
      HUB_URL: `ws://127.0.0.1:${address.port}`,
      NODE_ENV: 'development',
      NODE_ID: f.node.node_id,
      NODE_NAME: f.node.name,
      NODE_TOKEN: f.credential.token,
      NODE_INSTANCE: 'hdmi',
      NODE_STATE_DIR: directory,
      NODE_RENDERER_PORT: '18081',
    },
  });
  const exited = once(child, 'exit');
  try {
    let output = '';
    child.stdout.on('data', (data) => {
      output += String(data);
    });
    await vi.waitFor(() => expect(output).toContain(': ready'));
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    await vi.waitFor(() => expect(acknowledgements).toHaveLength(1));
    const nodeSocket = [...proxy.clients][0]!;
    const pong = once(nodeSocket, 'message');
    nodeSocket.send(JSON.stringify(frame('ping')));
    const response = await pong;
    expect(JSON.parse(String(response[0])).type).toBe('pong');
    const cache = JSON.parse(await readFile(path.join(directory, 'display-cache.json'), 'utf8'));
    expect(cache.state).toMatchObject({ sceneRev: 1, scene });
    expect(cachedAtAck).toMatchObject({ state: { sceneRev: 1, scene } });
    expect(acknowledgements).toEqual([
      expect.objectContaining({ body: expect.objectContaining({ sceneRev: 1, cached: false }) }),
    ]);
  } finally {
    child.kill();
    await exited;
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await f.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 15_000);
