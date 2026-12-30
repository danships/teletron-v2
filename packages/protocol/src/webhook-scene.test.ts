import { expect, it } from 'vitest';
import { scene } from './scene.fixture.js';
import { sceneSchema } from './scene.js';

it('accepts webhook value leaves and rejects unsupported bindings', () => {
  const base = { ...scene.modules[1], source: 'webhook.door' };
  const leaf = {
    type: 'text',
    value: { type: 'data', path: 'value' },
    size: 'small',
    weight: 'regular',
    tone: 'default',
  };
  const parse = (component: unknown, source = 'webhook.door') =>
    sceneSchema.safeParse({ ...scene, modules: [{ ...base, source, component }] }).success;
  expect(parse(leaf)).toBe(true);
  expect(parse({ ...leaf, type: 'big-number' })).toBe(true);
  expect(parse({ type: 'stack', direction: 'row', alignment: 'start', gap: 'none', children: [leaf] })).toBe(true);
  expect(parse({ ...leaf, value: { type: 'data', path: 'other' } })).toBe(false);
  expect(parse({ type: 'icon', value: { type: 'data', path: 'value' } })).toBe(false);
  expect(parse(leaf, 'webhook.INVALID')).toBe(false);
});
