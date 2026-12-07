import { once } from 'node:events';
import { expect, it } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { closeCode, fixture } from './session.fixture.js';

function largerScene() {
  const large = structuredClone(scene);
  large.modules[0]!.component.value = { type: 'literal', value: 'x'.repeat(1000) } as never;
  return large;
}

it('retains the last report per granted display and rejects oversized offline assignments', async () => {
  const f = await fixture();
  try {
    const hello = f.hello();
    hello.body.manifest.limits.maxJsonBytes = 1024;
    const display = await f.login(hello);
    const closed = once(display, 'close');
    display.close();
    await closed;
    expect(await f.nodes.read()).toMatchObject([{ display_limits: [{ instance: 'hdmi', max_json_bytes: 1024 }] }]);

    const again = await f.login(hello);
    const closedAgain = once(again, 'close');
    again.close();
    await closedAgain;
    hello.body.nodeName = 'wrong';
    hello.body.manifest.limits.maxJsonBytes = 65_536;
    expect(await f.reject(hello)).toBe(4002);
    expect(f.storage.update).toHaveBeenCalledTimes(1);
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', largerScene())).rejects.toThrow(
      'Scene frame too large'
    );
    expect(f.storage.update).toHaveBeenCalledTimes(1);
    await expect(f.scenes.apply('wall', f.node.node_id, 'other', largerScene())).resolves.toMatchObject({
      revision: 1,
    });
  } finally {
    await f.close();
  }
});

it('records a reduced limit before oversized replay and preserves the assignment for an offline repair', async () => {
  const f = await fixture();
  try {
    const initial = await f.scenes.apply('wall', f.node.node_id, 'hdmi', largerScene());
    const largeDisplay = await f.login();
    const disconnected = once(largeDisplay, 'close');
    largeDisplay.close();
    await disconnected;
    const hello = f.hello();
    hello.body.manifest.limits.maxJsonBytes = 1024;
    const display = await f.connect();
    const closed = once(display, 'close');
    display.send(JSON.stringify(hello));
    expect(await closeCode(closed)).toBe(4009);
    expect(await f.nodes.read()).toMatchObject([
      {
        display_limits: [{ instance: 'hdmi', max_json_bytes: 1024 }],
        assignments: [{ scene_version_id: initial.scene_version_id, revision: 1 }],
      },
    ]);
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', scene)).resolves.toMatchObject({ revision: 2 });
    const repaired = await f.connect();
    const types: string[] = [];
    repaired.on('message', (data) => types.push(JSON.parse(String(data)).type));
    repaired.send(JSON.stringify(hello));
    while (!types.includes('session.ready')) await once(repaired, 'message');
    expect(types).toEqual(['welcome', 'display.scene.set', 'session.ready']);
  } finally {
    await f.close();
  }
});

it.each([
  { limit: 1024, outcome: 4009, frames: ['welcome'] },
  { limit: 2048, outcome: 'ready', frames: ['welcome', 'session.ready'] },
])(
  'checks assignment size with a matching resume revision and a $limit-byte limit',
  async ({ limit, outcome, frames }) => {
    const f = await fixture();
    try {
      const saved = await f.scenes.apply('wall', f.node.node_id, 'hdmi', largerScene());
      const hello = f.hello();
      hello.body.manifest.limits.maxJsonBytes = limit;
      hello.body.resume.sceneRev = saved.revision as never;
      const display = await f.connect();
      const received: string[] = [];
      const result = new Promise<number | 'ready'>((resolve) => {
        display.once('close', resolve);
        display.on('message', (data) => {
          const { type } = JSON.parse(String(data));
          received.push(type);
          if (type === 'session.ready') resolve('ready');
        });
      });
      display.send(JSON.stringify(hello));
      expect(await result).toBe(outcome);
      expect(received).toEqual(frames);
    } finally {
      await f.close();
    }
  }
);

it('uses a recoverable close if the reported limit cannot be saved', async () => {
  const f = await fixture();
  try {
    f.storage.update.mockRejectedValueOnce(new Error('store unavailable'));
    expect(await f.reject(f.hello())).toBe(4008);
    const recovered = await f.login();
    expect(await f.nodes.read()).toMatchObject([{ display_limits: [{ instance: 'hdmi', max_json_bytes: 65_536 }] }]);
    recovered.close();
  } finally {
    await f.close();
  }
});
