import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { commandSchema, responseSchema } from './control-messages.js';
import { scene } from '../scenes/scene.fixture.js';

const stageCommand = { type: 'scene.stage', name: 'wall', nodeId: randomUUID(), instance: 'hdmi', scene };

it('rejects invalid scene apply commands before they reach persistence', () => {
  expect(
    commandSchema.safeParse({ type: 'scene.apply', name: 'wall', nodeId: 'bad', instance: 'hdmi', scene: {} }).success
  ).toBe(false);
});

it('accepts stage with the same strict scene and target fields as apply', () => {
  expect(commandSchema.safeParse(stageCommand).success).toBe(true);
  expect(commandSchema.safeParse({ ...stageCommand, extra: true }).success).toBe(false);
  expect(commandSchema.safeParse({ ...stageCommand, instance: 'bad/instance' }).success).toBe(false);
  expect(commandSchema.safeParse({ ...stageCommand, scene: { ...scene, extra: true } }).success).toBe(false);
});

it.each(['name', 'nodeId', 'instance', 'scene'] as const)('rejects a stage command without %s', (field) => {
  const command: Partial<typeof stageCommand> = { ...stageCommand };
  delete command[field];
  expect(commandSchema.safeParse(command).success).toBe(false);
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
