import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { SourceRunner } from './source-runner.js';

it('retains accepted values and delivers only to visible webhook subscribers', () => {
  const runner = new SourceRunner(randomUUID(), [], vi.fn());
  const scene = {
    address: 'pi/hdmi',
    sceneRev: 1,
    scene: { modules: [{ id: 'door', source: 'webhook.door' as const }] },
  };
  const subscriber = vi.fn();
  const other = vi.fn();
  runner.set('other', { ...scene, scene: { modules: [] } }, other);
  expect(runner.snapshots(scene)).toEqual([]);
  runner.webhook('door', 1);
  expect(runner.snapshots(scene)[0]?.data).toEqual({ value: 1 });
  runner.set('display', scene, subscriber);
  expect(subscriber).toHaveBeenCalledOnce();
  runner.webhook('door', 2);
  expect(subscriber.mock.calls[1]?.[0].data).toEqual({ value: 2 });
  expect(other).not.toHaveBeenCalled();
  runner.remove('display');
  runner.webhook('door', 3);
  expect(subscriber).toHaveBeenCalledTimes(2);
});
