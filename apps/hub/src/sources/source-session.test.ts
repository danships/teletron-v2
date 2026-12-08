import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { fixture, frame } from '../sessions/session.fixture.js';
import { scene } from '../scenes/scene.fixture.js';

it('reconciles ready, scene changes, resync, resume and close through real sessions', async () => {
  const fetch = vi.fn(async () => ({ temperature: 12 }));
  const f = await fixture([
    { id: 'weather.home', intervalMs: 60_000, freshMs: 120_000, unavailable: { unavailable: true }, fetch },
  ]);
  const weather = structuredClone(scene);
  Object.assign(weather.modules[0]!, { mode: 'data', source: 'weather.home' });
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    const socket = await f.connect();
    const frames: { type: string; body: Record<string, unknown> }[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(String(data))));
    socket.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(frames.some((item) => item.type === 'display.data.update')).toBe(true));
    expect(frames.map((item) => item.type)).toEqual([
      'welcome',
      'display.scene.set',
      'session.ready',
      'display.data.update',
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const data = frames.at(-1)!.body;
    const response = once(socket, 'message');
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    const [raw] = await response;
    expect(JSON.parse(String(raw)).body.data).toMatchObject([{ moduleId: 'clock', data: { temperature: 12 } }]);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    const reconnect = await f.connect();
    const replay: { type: string; body: Record<string, unknown> }[] = [];
    reconnect.on('message', (value) => replay.push(JSON.parse(String(value))));
    reconnect.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(replay.some((item) => item.type === 'session.ready')).toBe(true));
    expect(replay.find((item) => item.type === 'display.scene.set')?.body['data']).toMatchObject([
      { data: data['data'] },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    reconnect.close();
  } finally {
    await f.close();
  }
});
