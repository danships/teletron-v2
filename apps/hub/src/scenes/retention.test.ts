import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { Repository } from 'supersave';
import { NodeRepository } from '../nodes/node-repository.js';
import type { NodeRecord } from '../nodes/node-record.js';
import { SceneRepository } from './scene-repository.js';
import type { SceneRecord } from './scene-record.js';
import { scene } from './scene.fixture.js';

it.each([false, true])('AT-D10: protects assignments and saved state when pruning fails: %s', async (failPrune) => {
  const now = new Date().toISOString();
  const old = '2020-01-01T00:00:00.000Z';
  const versions = Array.from({ length: 22 }, (_, index) => ({
    id: randomUUID(),
    version: index + 1,
    spec: scene,
    created_at: old,
  }));
  versions[1]!.created_at = now;
  const node = {
    id: 'node-storage',
    node_id: randomUUID(),
    name: 'display',
    created_at: now,
    tokens: [
      {
        id: randomUUID(),
        token_hash: 'a'.repeat(64),
        grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
        created_at: now,
        revoked_at: null,
      },
    ],
    assignments: [
      { instance: 'other', scene_id: 'scene-storage', scene_version_id: versions[0]!.id, revision: 1, updated_at: now },
    ],
  };
  let record = { id: 'scene-storage', name: 'wall', created_at: old, versions };
  const nodes = {
    getAll: vi.fn(async () => [structuredClone(node)]),
    update: vi.fn(async (value) => Object.assign(node, value)),
  };
  const scenes = {
    getAll: vi.fn(async () => [structuredClone(record)]),
    update: vi.fn(async (value) => {
      if (failPrune && value.versions.length < record.versions.length) throw new Error('prune failed');
      record = value;
      return value;
    }),
  };
  const repository = new SceneRepository(
    new NodeRepository(nodes as unknown as Repository<NodeRecord>),
    scenes as unknown as Repository<SceneRecord>
  );
  const changed = structuredClone(scene);
  changed.grid.padding = 'large';
  await repository.apply('wall', node.node_id, 'hdmi', changed);
  expect(record.versions.map((item) => item.id)).toContain(versions[0]!.id);
  expect(node.assignments).toContainEqual(expect.objectContaining({ instance: 'hdmi', revision: 1 }));
  if (failPrune) {
    expect(record.versions).toHaveLength(23);
    return;
  }
  expect(record.versions.map((item) => item.id)).toContain(versions[1]!.id);
  expect(record.versions.map((item) => item.id)).not.toContain(versions[2]!.id);
  expect(record.versions).toHaveLength(22);
});
