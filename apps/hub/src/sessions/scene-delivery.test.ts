import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { SessionRegistry } from './session-registry.js';
import { fixture, frame } from './session.fixture.js';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scene } from '../scenes/scene.fixture.js';
it('delivers an assignment only to the current session with the granted display address', () => {
  const registry = new SessionRegistry(vi.fn());
  const send = vi.fn();
  const old = {
    id: randomUUID(),
    tokenId: randomUUID(),
    nodeId: randomUUID(),
    displayAddresses: ['pi/hdmi'],
    close: vi.fn(),
    send: vi.fn(),
  };
  registry.install(old);
  registry.install({ ...old, id: randomUUID(), send });
  registry.publish(old.nodeId, 'pi/hdmi', { target: 'web' });
  registry.publish(old.nodeId, 'pi/other', { target: 'web' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(old.send).not.toHaveBeenCalled();
});
it('replays a scene to the normal node process, which caches it before becoming ready', async () => {
  const f = await fixture();
  const directory = await mkdtemp(path.join(tmpdir(), 'teletron-scene-node-'));
  const address = f.http.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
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
    },
  });
  try {
    let output = '';
    for await (const chunk of child.stdout) {
      output += String(chunk);
      if (output.includes(': ready')) break;
    }
    expect(output).toContain(': ready');
    const cache = JSON.parse(await readFile(path.join(directory, 'display-cache.json'), 'utf8'));
    expect(cache.state).toMatchObject({ address: 'pi/hdmi', sceneRev: 1, scene });
  } finally {
    child.kill();
    await once(child, 'exit');
    await f.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 15_000);
it('replays before ready, delivers live changes, and resyncs only granted addresses', async () => {
  const f = await fixture();
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    const socket = await f.connect();
    const received: { type: string; body: { sceneRev?: number } }[] = [];
    socket.on('message', (data) => received.push(JSON.parse(String(data))));
    socket.send(JSON.stringify(f.hello()));
    while (!received.some((item) => item.type === 'session.ready')) await once(socket, 'message');
    expect(received.map((item) => item.type)).toEqual(['welcome', 'display.scene.set', 'session.ready']);
    expect(received[1]?.body.sceneRev).toBe(1);
    const next = structuredClone(scene);
    next.grid.padding = 'large';
    const message = once(socket, 'message');
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', next);
    const live = await message;
    expect(JSON.parse(String(live[0]))).toMatchObject({ type: 'display.scene.set', body: { sceneRev: 2 } });
    socket.send(
      JSON.stringify(frame('display.state', { address: 'pi/hdmi', sceneRev: 1, dataRevisions: [], cached: true }))
    );
    const replay = once(socket, 'message');
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    const resynced = await replay;
    expect(JSON.parse(String(resynced[0]))).toMatchObject({ type: 'display.scene.set', body: { sceneRev: 2 } });
    socket.close();
    await once(socket, 'close');
    const reconnect = await f.connect();
    const frames: string[] = [];
    reconnect.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    const hello = f.hello();
    hello.body.resume.sceneRev = 2 as never;
    reconnect.send(JSON.stringify(hello));
    while (!frames.includes('session.ready')) await once(reconnect, 'message');
    expect(frames).toEqual(['welcome', 'session.ready']);
    reconnect.close();
  } finally {
    await f.close();
  }
});
it('AT-D11: closes an online session after a lost assignment response and recovers on reconnect', async () => {
  const f = await fixture();
  try {
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    socket.send(JSON.stringify(f.hello()));
    while (!frames.includes('session.ready')) await once(socket, 'message');
    f.storage.update.mockImplementationOnce(async (node) => {
      Object.assign(f.node, node);
      throw new Error('lost response');
    });
    const closed = once(socket, 'close');
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', scene)).rejects.toThrow();
    const close = await closed;
    expect(close[0]).toBe(1012);
    f.storage.getAll.mockRejectedValueOnce(new Error('reread unavailable'));
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', scene)).rejects.toThrow();
    const retry = await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    expect(retry).toMatchObject({ revision: 1, changed: false });
    const reconnect = await f.connect();
    const received: { type: string; body: { sceneRev?: number } }[] = [];
    reconnect.on('message', (data) => received.push(JSON.parse(String(data))));
    reconnect.send(JSON.stringify(f.hello()));
    while (!received.some((item) => item.type === 'session.ready')) await once(reconnect, 'message');
    expect(received.map((item) => item.type)).toEqual(['welcome', 'display.scene.set', 'session.ready']);
    expect(received[1]?.body.sceneRev).toBe(1);
    reconnect.close();
  } finally {
    await f.close();
  }
});
