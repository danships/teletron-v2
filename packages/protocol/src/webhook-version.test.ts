import { expect, it } from 'vitest';
import { negotiateProtocolVersion, supportsSceneCompletion } from './version.js';

it('negotiates webhook scene vocabulary without losing completion support', () => {
  expect(negotiateProtocolVersion('1.2')).toEqual({ ok: true, value: '1.2' });
  expect(negotiateProtocolVersion('1.1')).toEqual({ ok: true, value: '1.1' });
  expect(negotiateProtocolVersion('1.0')).toEqual({ ok: true, value: '1.0' });
  expect(supportsSceneCompletion('1.2')).toBe(true);
  expect(supportsSceneCompletion('1.1')).toBe(true);
  expect(supportsSceneCompletion('1.0')).toBe(false);
});
