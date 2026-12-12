import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { commandSchema, responseSchema } from './control-messages.js';
import { scene } from '../scenes/scene.fixture.js';

it('rejects invalid scene apply commands before they reach persistence', () => {
  expect(
    commandSchema.safeParse({ type: 'scene.apply', name: 'wall', nodeId: 'bad', instance: 'hdmi', scene: {} }).success
  ).toBe(false);
});

it('accepts stage with the same strict scene and target fields as apply', () => {
  const command = { type: 'scene.stage', name: 'wall', nodeId: randomUUID(), instance: 'hdmi', scene };
  expect(commandSchema.safeParse(command).success).toBe(true);
  expect(commandSchema.safeParse({ ...command, extra: true }).success).toBe(false);
  expect(commandSchema.safeParse({ ...command, instance: 'bad/instance' }).success).toBe(false);
  expect(commandSchema.safeParse({ ...command, scene: { ...scene, extra: true } }).success).toBe(false);
});

it('requires a valid version UUID and rejects unknown fields in a stage reference', () => {
  const withoutVersion = { ok: true, sceneId: 'scene-storage' };
  const reference = { ...withoutVersion, versionId: randomUUID() };
  expect(responseSchema.parse(reference)).toEqual(reference);
  expect(responseSchema.safeParse({ ...reference, extra: true }).success).toBe(false);
  expect(responseSchema.safeParse(withoutVersion).success).toBe(false);
  expect(responseSchema.safeParse({ ...reference, versionId: 'bad-uuid' }).success).toBe(false);
  expect(responseSchema.safeParse({ ...reference, versionId: 123 }).success).toBe(false);
});
