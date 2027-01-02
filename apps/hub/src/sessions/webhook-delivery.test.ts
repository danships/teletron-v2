import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { fixture } from './session.fixture.js';

it('AT-EVT02 delivers posts to a 1.2 display and projects on legacy takeover and resume', async () => {
  const hook = { id: 'door', type: 'door.open', category: 'home', secret: 'token' };
  const f = await fixture([], undefined, undefined, [hook]);
  const wall = structuredClone(scene);
  Object.assign(wall.modules[0]!, {
    mode: 'data',
    source: 'webhook.door',
    component: { ...wall.modules[0]!.component, value: { type: 'data', path: 'value' } },
  });
  const post = async (value: number) => {
    const response = await fetch(`${f.url}/webhooks/door`, {
      method: 'POST',
      headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
      body: JSON.stringify({ value }),
    });
    return response.status;
  };
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', wall);
    expect(await post(12)).toBe(202);
    const first = await f.connect();
    const modern: { type: string; body: Record<string, unknown> }[] = [];
    first.on('message', (data) => modern.push(JSON.parse(String(data))));
    const hello = f.hello();
    hello.body.protocol = '1.2';
    first.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(modern.some((frame) => frame.type === 'session.ready')).toBe(true));
    expect(modern.find((frame) => frame.type === 'display.scene.set')?.body['data']).toMatchObject([
      { data: { value: 12 } },
    ]);
    expect(await post(13)).toBe(202);
    await vi.waitFor(() =>
      expect(modern).toContainEqual(
        expect.objectContaining({
          type: 'display.data.update',
          body: expect.objectContaining({ moduleId: 'clock', data: { value: 13 } }),
        })
      )
    );
    const closed = once(first, 'close');
    const legacy = await f.connect();
    const old: { type: string; body: Record<string, unknown> }[] = [];
    legacy.on('message', (data) => old.push(JSON.parse(String(data))));
    hello.body.protocol = '1.1';
    hello.body.resume.sceneRev = 1 as never;
    legacy.send(JSON.stringify(hello));
    await closed;
    await vi.waitFor(() => expect(old.some((frame) => frame.type === 'session.ready')).toBe(true));
    expect(JSON.stringify(old)).not.toContain('webhook.door');
    expect(old.find((frame) => frame.type === 'display.scene.set')?.body).toMatchObject({
      scene: { modules: [{ id: 'clock', mode: 'local' }] },
    });
    expect(await post(14)).toBe(202);
    await vi.waitFor(() =>
      expect(
        f.sources.snapshots({
          address: 'pi/hdmi',
          sceneRev: 1,
          scene: { modules: [{ id: 'clock', source: 'webhook.door' }] },
        })[0]?.data
      ).toEqual({ value: 14 })
    );
    expect(old.filter((frame) => frame.type === 'display.data.update')).toHaveLength(0);
    const closedLegacy = once(legacy, 'close');
    const resumed = await f.connect();
    const replay: { type: string; body: Record<string, unknown> }[] = [];
    resumed.on('message', (data) => replay.push(JSON.parse(String(data))));
    hello.body.protocol = '1.2';
    resumed.send(JSON.stringify(hello));
    await closedLegacy;
    await vi.waitFor(() => expect(replay.some((frame) => frame.type === 'session.ready')).toBe(true));
    expect(replay.find((frame) => frame.type === 'display.scene.set')?.body['data']).toMatchObject([
      { data: { value: 14 } },
    ]);
    resumed.close();
  } finally {
    await f.close();
  }
});
