import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { fixture, frame } from './session.fixture.js';

it.each(['retry', 'resync'])(
  'AT-D11: %s delivers the persisted revision if the display has not closed',
  async (via) => {
    const f = await fixture();
    try {
      const first = await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
      const display = await f.connect();
      const messages: { type: string; body: unknown }[] = [];
      display.on('message', (data) => messages.push(JSON.parse(String(data))));
      display.send(JSON.stringify(f.hello()));
      while (!messages.some((entry) => entry.type === 'session.ready')) await once(display, 'message');
      messages.length = 0;

      const close = vi.spyOn(f.registry, 'closeDisplay').mockImplementationOnce(() => undefined);
      f.storage.update.mockImplementationOnce(async (node) => {
        Object.assign(f.node, node);
        throw new Error('lost response');
      });
      const next = structuredClone(scene);
      next.grid.padding = 'large';
      await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', next)).rejects.toThrow('lost response');
      expect(close).toHaveBeenCalledWith(f.node.node_id, 'pi/hdmi');
      expect(messages).toEqual([]);
      const [savedNode] = await f.nodes.read();
      const stored = savedNode?.assignments?.[0];
      expect(stored).toMatchObject({ revision: 2, scene_version_id: expect.any(String) });
      expect(stored?.scene_version_id).not.toBe(first.scene_version_id);
      const writes = f.storage.update.mock.calls.length;

      if (via === 'resync') {
        display.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
        await once(display, 'message');
      }
      const retry = await f.scenes.apply('wall', f.node.node_id, 'hdmi', next);
      expect(retry).toMatchObject({ ...stored, revision: 2, changed: false });
      await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', next)).resolves.toEqual(retry);
      display.send(JSON.stringify(frame('ping')));
      while (!messages.some((entry) => entry.type === 'pong')) await once(display, 'message');
      expect(messages).toMatchObject([
        { type: 'display.scene.set', body: { address: 'pi/hdmi', sceneRev: 2, scene: next } },
        { type: 'pong' },
      ]);
      expect(f.storage.update).toHaveBeenCalledTimes(writes);
    } finally {
      await f.close();
    }
  }
);
