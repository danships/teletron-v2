import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SceneRepository } from './scene-repository.js';
import { NodeRepository } from '../nodes/node-repository.js';
import type { NodeRecord } from '../nodes/node-record.js';
import type { SceneRecord } from './scene-record.js';
import type { Repository } from 'supersave';
import { scene } from './scene.fixture.js';

function makeRepository() {
  const nodeId = randomUUID();
  const node = {
    id: 'node-storage',
    node_id: nodeId,
    name: 'display',
    created_at: new Date().toISOString(),
    tokens: [
      {
        id: randomUUID(),
        token_hash: 'a'.repeat(64),
        grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
        created_at: new Date().toISOString(),
        revoked_at: null,
      },
    ],
  };
  const nodes = {
    getAll: vi.fn(async () => [node]),
    update: vi.fn(async (value) => Object.assign(node, value)),
  };
  const rows: unknown[] = [];
  const scenes = {
    getAll: vi.fn(async () => rows),
    create: vi.fn(async (value) => {
      const saved = { ...value, id: 'scene-storage' };
      rows.push(saved);
      return saved;
    }),
    update: vi.fn(async (value) => {
      rows[0] = value;
      return value;
    }),
  };
  const repository = new SceneRepository(
    new NodeRepository(nodes as unknown as Repository<NodeRecord>),
    scenes as unknown as Repository<SceneRecord>
  );
  return { nodeId, node, nodes, scenes, repository };
}
describe('scene assignment acceptance', () => {
  it('AT-D06 and AT-D11: closes on a failed assignment and reuses the saved version on retry', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    nodes.update.mockRejectedValueOnce(new Error('write failed'));
    const close = vi.fn();
    repository.onAssignment(vi.fn(), close);
    await expect(repository.apply('wall', nodeId, 'hdmi', scene)).rejects.toThrow();
    expect(close).toHaveBeenCalledWith(nodeId, 'display/hdmi');
    const retried = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(retried.revision).toBe(1);
    expect(scenes.create).toHaveBeenCalledTimes(1);
  });
  it('AT-D11: closes the display on an uncertain saved assignment before an equal retry', async () => {
    const { nodeId, node, nodes, scenes, repository } = makeRepository();
    nodes.update.mockImplementationOnce(async (value) => {
      Object.assign(node, value);
      throw new Error('lost response');
    });
    const close = vi.fn();
    repository.onAssignment(vi.fn(), close);
    await expect(repository.apply('wall', nodeId, 'hdmi', scene)).rejects.toThrow();
    expect(close).toHaveBeenCalledWith(nodeId, 'display/hdmi');
    const retried = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(retried.revision).toBe(1);
    expect(scenes.create).toHaveBeenCalledTimes(1);
  });
  it('AT-D06, AT-D07, AT-D11: saves the version before the assignment and avoids duplicate revisions', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    const first = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(scenes.create.mock.invocationCallOrder[0]).toBeLessThan(nodes.update.mock.invocationCallOrder[0]!);
    expect(first.revision).toBe(1);
    const repeated = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(repeated.revision).toBe(1);
    expect(nodes.update).toHaveBeenCalledTimes(1);
  });
  it('AT-D08: rejects invalid scenes and missing nodes before writing', async () => {
    const nodes = { getAll: vi.fn(async () => []), update: vi.fn() };
    const scenes = { getAll: vi.fn(async () => []), create: vi.fn(), update: vi.fn() };
    const repository = new SceneRepository(
      new NodeRepository(nodes as unknown as Repository<NodeRecord>),
      scenes as unknown as Repository<SceneRecord>
    );
    await expect(repository.apply('wall', randomUUID(), 'hdmi', scene)).rejects.toThrow();
    await expect(repository.apply('wall', randomUUID(), 'hdmi', {})).rejects.toThrow();
    expect(scenes.create).not.toHaveBeenCalled();
  });
});
