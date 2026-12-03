import { expect, it } from 'vitest';
import { commandSchema } from './control-messages.js';

it('rejects invalid scene apply commands before they reach persistence', () => {
  expect(
    commandSchema.safeParse({ type: 'scene.apply', name: 'wall', nodeId: 'bad', instance: 'hdmi', scene: {} }).success
  ).toBe(false);
});
