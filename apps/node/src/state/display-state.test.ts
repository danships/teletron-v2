import { displaySceneSetBodySchema } from '@teletron/protocol';
import { expect, it } from 'vitest';
import { applyScene } from './display-state.js';

it('allows an equal-revision snapshot at a reconciliation boundary only', () => {
  const scene = {
    target: 'web',
    theme: 'dark',
    grid: { rows: 1, columns: 1, gap: 'small', padding: 'small' },
    modules: [
      {
        id: 'x',
        mode: 'local',
        placement: { row: 1, column: 1, rowSpan: 1, columnSpan: 1 },
        component: {
          type: 'text',
          value: { type: 'literal', value: 'old' },
          size: 'small',
          weight: 'regular',
          tone: 'default',
        },
      },
    ],
  };
  const previous = displaySceneSetBodySchema.parse({ address: 'pi/hdmi', sceneRev: 1, scene });
  const next = displaySceneSetBodySchema.parse({
    address: 'pi/hdmi',
    sceneRev: 1,
    scene: { ...scene, modules: [{ ...scene.modules[0], id: 'new' }] },
  });
  expect(applyScene(previous, next, 'generation')).toBeUndefined();
  expect(applyScene(previous, next, 'generation', true)?.scene.modules[0]?.id).toBe('new');
  expect(applyScene({ ...previous, sceneRev: 2 }, next, 'generation', true)).toBeUndefined();
});
