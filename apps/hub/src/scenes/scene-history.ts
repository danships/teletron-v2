import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { capabilityAddressSchema, type Scene } from '@teletron/protocol';
import type { Repository } from 'supersave';
import { z } from 'zod';
import { retainVersions } from '../db/version-retention.js';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { schedulePins } from '../scheduling/schedule-config.js';
import { sceneRecordSchema, sceneVersionSchema, type SceneRecord, type SceneVersion } from './scene-record.js';

export class SceneUnavailable extends Error {}
export class SceneWriteUncertain extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Scene write outcome unknown', { cause });
  }
}

const sceneId = z.string().min(1);
export const sceneGetSchema = z.strictObject({ sceneId, versionId: sceneVersionSchema.shape.id });
export const sceneHistorySchema = z.strictObject({
  sceneId,
  limit: z.int().min(1).max(50).default(20),
  beforeVersionId: sceneVersionSchema.shape.id.optional(),
});
export const sceneRollbackSchema = sceneGetSchema.extend({
  address: capabilityAddressSchema,
  expectedRevision: z.int().nonnegative(),
});
export type SceneRollback = z.infer<typeof sceneRollbackSchema>;
export type SceneHistory = z.infer<typeof sceneHistorySchema>;

export function requireScene(rows: SceneRecord[], id: string) {
  const scene = rows.find((row) => row.id === id);
  if (!scene) throw new SceneUnavailable('Scene unavailable');
  return { ...scene, id };
}

export function versionMetadata(version: SceneVersion) {
  return {
    versionId: version.id,
    version: version.version,
    actor: version.actor ?? null,
    createdAt: version.created_at,
    restoredFromVersionId: version.restored_from_version_id,
    rollbackAddress: version.rollback_address,
    rollbackExpectedRevision: version.rollback_expected_revision,
  };
}

export function historyPage({ versions }: SceneRecord, { limit, beforeVersionId }: SceneHistory) {
  const end = beforeVersionId ? versions.findIndex(({ id }) => id === beforeVersionId) : versions.length;
  if (end < 0) throw new SceneUnavailable('Scene history cursor unavailable');
  const start = Math.max(0, end - limit);
  return {
    items: versions
      .slice(start, end)
      .toReversed()
      .map((version) => versionMetadata(version)),
    nextBeforeVersionId: start > 0 ? versions[start]?.id : undefined,
  };
}

export type VersionMetadata = Omit<SceneVersion, 'id' | 'version' | 'spec'>;
type Assignment = NonNullable<NodeRecord['assignments']>[number];

function matchesRollback(version: SceneVersion, metadata: VersionMetadata) {
  return (
    version.restored_from_version_id === metadata.restored_from_version_id &&
    version.rollback_address === metadata.rollback_address &&
    version.rollback_expected_revision === metadata.rollback_expected_revision &&
    version.actor === metadata.actor
  );
}

export function committedRollback(
  scene: SceneRecord | undefined,
  current: Assignment | undefined,
  { sceneId, expectedRevision }: SceneRollback,
  metadata: VersionMetadata
) {
  if (current?.scene_id !== sceneId || current.revision !== expectedRevision + 1) return undefined;
  const version = scene?.versions.find(({ id }) => id === current.scene_version_id);
  if (version && matchesRollback(version, metadata))
    return { sceneId, versionId: version.id, revision: current.revision };
  return undefined;
}

export async function readScenes(scenes: Repository<SceneRecord>) {
  const rows = await scenes.getAll();
  return rows.map((row) => sceneRecordSchema.parse(row));
}

export function resolveVersion(rows: SceneRecord[], sceneId: string, versionId: string) {
  const version = rows.find((row) => row.id === sceneId)?.versions.find((item) => item.id === versionId);
  if (!version) throw new SceneUnavailable('Scene version unavailable');
  return version;
}

function reusableVersion(version: SceneVersion, spec: Scene, metadata: VersionMetadata) {
  return (
    isDeepStrictEqual(version.spec, spec) &&
    (metadata.restored_from_version_id === undefined || matchesRollback(version, metadata))
  );
}

export async function saveVersion(
  scenes: Repository<SceneRecord>,
  scene: SceneRecord | undefined,
  { name, spec, ...metadata }: VersionMetadata & { name: string; spec: Scene }
) {
  const latest = scene?.versions.at(-1);
  let version = latest;
  let saved = scene;
  try {
    if (!saved || !version || !reusableVersion(version, spec, metadata)) {
      version = { id: randomUUID(), version: (latest?.version ?? 0) + 1, spec, ...metadata };
      saved = saved
        ? await scenes.update({ ...saved, versions: [...saved.versions, version] })
        : await scenes.create(sceneRecordSchema.parse({ name, created_at: metadata.created_at, versions: [version] }));
    }
    if (!saved.id) throw new Error('Scene has no storage ID');
    resolveVersion(await readScenes(scenes), saved.id, version.id);
    return { scene: { ...saved, id: saved.id }, version };
  } catch (error) {
    throw new SceneWriteUncertain(error);
  }
}

export async function pruneScene(scene: SceneRecord, nodes: NodeRepository, scenes: Repository<SceneRecord>) {
  try {
    const rows = await nodes.read();
    const assignments = rows.flatMap(({ assignments }) => assignments ?? []);
    const schedules = rows.flatMap(({ schedules }) => schedules ?? []);
    const pins = schedules.flatMap(({ versions }) => versions.flatMap(({ config }) => schedulePins(config)));
    const referenced = new Set([
      ...assignments.map(({ scene_version_id }) => scene_version_id),
      ...pins.map(({ versionId }) => versionId),
    ]);
    const retained = retainVersions(scene.versions, referenced);
    if (retained.length !== scene.versions.length) await scenes.update({ ...scene, versions: retained });
  } catch {
    // Retaining extra history is safe if pruning fails.
  }
}
