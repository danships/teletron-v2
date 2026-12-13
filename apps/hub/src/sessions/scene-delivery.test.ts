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
    maxJsonBytes: 65_536,
    protocol: '1.0',
  };
  registry.install(old);
  registry.install({ ...old, id: randomUUID(), send });
  registry.publish(old.nodeId, 'pi/hdmi', { target: 'web' });
  registry.publish(old.nodeId, 'pi/other', { target: 'web' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(old.send).not.toHaveBeenCalled();
  expect(registry.canReceive(old.nodeId, 'pi/hdmi', 65_537)).toBe(false);
  expect(registry.canReceive(old.nodeId, 'pi/other', 65_537)).toBe(true);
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
      NODE_RENDERER_PORT: '18082',
    },
  });
  const exited = once(child, 'exit');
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
    await exited;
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
    const publish = vi.spyOn(f.registry, 'publish');
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', scene)).resolves.toEqual(retry);
    expect(publish).not.toHaveBeenCalled();
    reconnect.close();
  } finally {
    await f.close();
  }
});
it('replays each granted display when a single resume revision is ambiguous', async () => {
  const f = await fixture();
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    await f.scenes.apply('wall', f.node.node_id, 'other', scene);
    const socket = await f.connect();
    const received: { type: string; body: { address?: string } }[] = [];
    socket.on('message', (data) => received.push(JSON.parse(String(data))));
    const hello = f.hello();
    hello.body.manifest.capabilities[1]!.scope = 'local';
    hello.body.resume.sceneRev = 1 as never;
    socket.send(JSON.stringify(hello));
    while (!received.some((item) => item.type === 'session.ready')) await once(socket, 'message');
    expect(received.filter((item) => item.type === 'display.scene.set').map((item) => item.body.address)).toEqual([
      'pi/hdmi',
      'pi/other',
    ]);
    socket.close();
  } finally {
    await f.close();
  }
});
it('uses a recoverable close when replay storage fails', async () => {
  const f = await fixture();
  try {
    vi.spyOn(f.scenes, 'assigned').mockRejectedValueOnce(new Error('storage error'));
    const socket = await f.connect();
    const closed = once(socket, 'close');
    socket.send(JSON.stringify(f.hello()));
    const close = await closed;
    expect(close[0]).toBe(4008);
  } finally {
    await f.close();
  }
});
it('rejects assignments that exceed a connected display receive limit', async () => {
  const f = await fixture();
  try {
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    const hello = f.hello();
    hello.body.manifest.limits.maxJsonBytes = 1024;
    socket.send(JSON.stringify(hello));
    while (!frames.includes('session.ready')) await once(socket, 'message');
    const priorWrites = f.storage.update.mock.calls.length;
    const large = structuredClone(scene);
    large.modules[0]!.component.value = { type: 'literal', value: 'x'.repeat(1000) } as never;
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', large)).rejects.toThrow();
    expect(f.storage.update).toHaveBeenCalledTimes(priorWrites);
    socket.close();
  } finally {
    await f.close();
  }
});
it('returns NOT_FOUND when a granted display requests resync without an assignment', async () => {
  const f = await fixture();
  try {
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    socket.send(JSON.stringify(f.hello()));
    while (!frames.includes('session.ready')) await once(socket, 'message');
    const request = frame('display.resync', { address: 'pi/hdmi' });
    const response = once(socket, 'message');
    socket.send(JSON.stringify(request));
    const received = await response;
    expect(JSON.parse(String(received[0]))).toMatchObject({
      type: 'error',
      ref: request.id,
      body: { code: 'NOT_FOUND' },
    });
    socket.close();
  } finally {
    await f.close();
  }
});
it('coalesces repeated resync requests and allows a later fresh request', async () => {
  const f = await fixture();
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    socket.send(JSON.stringify(f.hello()));
    while (!frames.includes('session.ready')) await once(socket, 'message');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = f.scenes.assigned.bind(f.scenes);
    const assigned = vi.spyOn(f.scenes, 'assigned');
    assigned.mockImplementationOnce(async (...arguments_) => {
      await gate;
      return original(...arguments_);
    });
    for (let index = 0; index < 100; index++)
      socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    await vi.waitFor(() => expect(assigned).toHaveBeenCalledTimes(1));
    const pong = once(socket, 'message');
    socket.send(JSON.stringify(frame('ping')));
    await pong;
    const response = once(socket, 'message');
    release();
    await response;
    await new Promise(setImmediate);
    expect(assigned).toHaveBeenCalledTimes(1);
    const next = once(socket, 'message');
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    await next;
    expect(assigned).toHaveBeenCalledTimes(2);
    socket.close();
  } finally {
    await f.close();
  }
});
it('skips queued resync reads after the connection closes', async () => {
  const f = await fixture();
  try {
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data)).type));
    socket.send(JSON.stringify(f.hello()));
    while (!frames.includes('session.ready')) await once(socket, 'message');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const busy = f.nodes.run(() => gate);
    const calls = f.storage.getAll.mock.calls.length;
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    const pong = once(socket, 'message');
    socket.send(JSON.stringify(frame('ping')));
    await pong;
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    release();
    await busy;
    await f.nodes.run(async () => undefined);
    expect(f.storage.getAll).toHaveBeenCalledTimes(calls);
  } finally {
    await f.close();
  }
});
