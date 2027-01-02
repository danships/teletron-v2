import { expect, it } from 'vitest';
import { validateWebhookSources, webhookConfiguration } from './webhooks.js';
import { scene } from '../scenes/scene.fixture.js';
import { sceneSchema } from '@teletron/protocol';

const hooks = JSON.stringify([{ id: 'door', type: 'door.open', category: 'home', secretEnv: 'DOOR_TOKEN' }]);
it('allows authoring only configured webhook source IDs', () => {
  const parsed = sceneSchema.parse({
    ...scene,
    modules: [{ ...scene.modules[0], mode: 'data', source: 'webhook.door' }],
  });
  expect(() => validateWebhookSources(parsed, webhookConfiguration({ HUB_WEBHOOKS: hooks }))).not.toThrow();
  expect(() => validateWebhookSources(parsed, [])).toThrow();
});
it('loads opt-in named hooks and resolves secrets', () => {
  expect(webhookConfiguration({})).toEqual([]);
  expect(webhookConfiguration({ HUB_WEBHOOKS: hooks, DOOR_TOKEN: 'secret' })).toEqual([
    { id: 'door', type: 'door.open', category: 'home', secret: 'secret' },
  ]);
});
it('rejects invalid configuration, repeated IDs and shared secrets', () => {
  for (const value of [
    'invalid',
    '[{"id":"BAD"}]',
    JSON.stringify(
      Array.from({ length: 17 }, (_, index) => ({
        id: 'hook-' + String(index),
        type: 'x',
        category: 'y',
        secretEnv: 'TOKEN',
      }))
    ),
  ])
    expect(() => webhookConfiguration({ HUB_WEBHOOKS: value })).toThrow();
  const two = JSON.stringify([
    { id: 'a', type: 'x', category: 'y', secretEnv: 'ONE' },
    { id: 'b', type: 'x', category: 'y', secretEnv: 'TWO' },
  ]);
  expect(() => webhookConfiguration({ HUB_WEBHOOKS: two, ONE: 'same', TWO: 'same' })).toThrow();
  const duplicate = two.replace('"b"', '"a"');
  expect(() => webhookConfiguration({ HUB_WEBHOOKS: duplicate, ONE: 'one', TWO: 'two' })).toThrow();
});
