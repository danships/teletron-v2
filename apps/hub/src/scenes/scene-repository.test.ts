import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SceneRepository } from './scene-repository.js';
import { NodeRepository } from '../nodes/node-repository.js';
import type { NodeRecord } from '../nodes/node-record.js';
import type { SceneRecord } from './scene-record.js';
import type { Repository } from 'supersave';
import { scene } from './scene.fixture.js';
const stack = (children: unknown[]) => ({
  type: 'stack',
  direction: 'column',
  alignment: 'center',
  gap: 'small',
  children,
});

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
  it('AT-SCH03: stages immutable versions and serializes equal retries without delivering', async () => {
    const { nodeId, node, nodes, scenes, repository } = makeRepository();
    const publish = vi.fn(() => true);
    const recover = vi.fn();
    repository.onAssignment(publish, recover);
    const applied = await repository.apply('wall', nodeId, 'hdmi', scene);
    const changed = structuredClone(scene);
    changed.grid.padding = 'large';
    const [staged, retried] = await Promise.all([
      repository.stage('wall', nodeId, 'hdmi', changed),
      repository.stage('wall', nodeId, 'hdmi', structuredClone(changed)),
    ]);

    expect(staged).toEqual({ sceneId: applied.scene_id, versionId: expect.any(String) });
    expect(staged.versionId).not.toBe(applied.scene_version_id);
    expect(retried).toEqual(staged);
    expect(scenes.update).toHaveBeenCalledTimes(1);
    expect(await scenes.getAll()).toMatchObject([
      {
        versions: [
          { id: applied.scene_version_id, spec: scene },
          { id: staged.versionId, spec: changed },
        ],
      },
    ]);
    expect(await repository.assigned(node as NodeRecord, 'display/hdmi')).toEqual({
      address: 'display/hdmi',
      sceneRev: applied.revision,
      scene,
    });
    expect(nodes.update).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it('reuses a newly staged version after an uncertain write', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    const create = scenes.create.getMockImplementation()!;
    scenes.create.mockImplementationOnce(async (input) => {
      await create(input);
      throw new Error('lost response');
    });
    await expect(repository.stage('wall', nodeId, 'hdmi', scene)).rejects.toThrow('lost response');
    const staged = await repository.stage('wall', nodeId, 'hdmi', scene);
    expect(await scenes.getAll()).toMatchObject([{ id: staged.sceneId, versions: [{ id: staged.versionId }] }]);
    expect(scenes.create).toHaveBeenCalledTimes(1);
    expect(nodes.update).not.toHaveBeenCalled();
  });

  it('checks stage grants, saved receive limits and provider validation before writing', async () => {
    const { nodeId, node, nodes, scenes, repository } = makeRepository();
    await expect(repository.stage('wall', nodeId, 'other', scene)).rejects.toThrow('Display unavailable');
    Object.assign(node, { display_limits: [{ instance: 'hdmi', max_json_bytes: 256 }] });
    await expect(repository.stage('wall', nodeId, 'hdmi', scene)).rejects.toThrow('Scene frame too large');
    await repository.configureValidation(() => {
      throw new Error('Invalid provider configuration');
    });
    await expect(repository.stage('wall', nodeId, 'hdmi', scene)).rejects.toThrow('Invalid provider configuration');
    expect(scenes.create).not.toHaveBeenCalled();
    expect(nodes.update).not.toHaveBeenCalled();
  });

  it('rejects an oversized complete scene frame before any write', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    const leaf = {
      type: 'text',
      value: { type: 'literal', value: 'x'.repeat(1024) },
      size: 'small',
      weight: 'regular',
      tone: 'default',
    };
    const large = {
      ...scene,
      modules: [
        {
          ...scene.modules[0],
          component: stack(Array.from({ length: 8 }, () => stack(Array.from({ length: 8 }, () => leaf)))),
        },
      ],
    };
    await expect(repository.apply('wall', nodeId, 'hdmi', large)).rejects.toThrow();
    expect(scenes.create).not.toHaveBeenCalled();
    expect(nodes.update).not.toHaveBeenCalled();
  });
  it('rejects a scene exceeding the connected display limit before any write', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    repository.onAssignment(vi.fn(), vi.fn(), () => false);
    await expect(repository.apply('wall', nodeId, 'hdmi', scene)).rejects.toThrow();
    expect(scenes.create).not.toHaveBeenCalled();
    expect(nodes.update).not.toHaveBeenCalled();
  });
  it.each(['scene', 'version'])('AT-D09: rejects a missing %s before the node write', async (missing) => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    const original = scenes.getAll.getMockImplementation()!;
    scenes.getAll.mockImplementation(async () => {
      const rows = await original();
      if (rows.length === 0) return rows;
      if (missing === 'scene') return [];
      return rows.map((row) => ({
        ...(row as SceneRecord),
        versions: [{ ...(row as SceneRecord).versions[0]!, id: randomUUID() }],
      }));
    });
    await expect(repository.apply('wall', nodeId, 'hdmi', scene)).rejects.toThrow();
    expect(nodes.update).not.toHaveBeenCalled();
  });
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
    expect(scenes.update).not.toHaveBeenCalled();
  });
  it('AT-D06, AT-D07, AT-D11: saves the version before the assignment and avoids duplicate revisions', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    const recover = vi.fn();
    const publish = vi.fn(() => {
      throw new Error('publication failed');
    });
    repository.onAssignment(publish, recover);
    const first = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(first).toMatchObject({ scene_id: 'scene-storage', scene_version_id: expect.any(String), revision: 1 });
    expect(recover).toHaveBeenCalledWith(nodeId, 'display/hdmi');
    expect(scenes.create.mock.invocationCallOrder[0]).toBeLessThan(nodes.update.mock.invocationCallOrder[0]!);
    expect(nodes.update.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[0]!);
    const repeated = await repository.apply('wall', nodeId, 'hdmi', scene);
    expect(repeated).toMatchObject({ ...first, changed: false });
    expect(nodes.update).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it('AT-D06 and AT-D07: serializes overlapping applies against the same display', async () => {
    const { nodeId, node, nodes, scenes, repository } = makeRepository();
    let writeStarted!: () => void;
    const firstWrite = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    nodes.update.mockImplementationOnce(async (value) => {
      writeStarted();
      await writeGate;
      return Object.assign(node, value);
    });
    const changed = structuredClone(scene);
    changed.grid.padding = 'large';
    const first = repository.apply('wall', nodeId, 'hdmi', scene);
    await firstWrite;
    const second = repository.apply('wall', nodeId, 'hdmi', changed);
    await Promise.resolve();
    const readsWhilePending = nodes.getAll.mock.calls.length;
    releaseWrite();

    const [initial, updated] = await Promise.all([first, second]);
    expect(readsWhilePending).toBe(1);
    expect(initial.revision).toBe(1);
    expect(updated.revision).toBe(2);
    expect(scenes.create).toHaveBeenCalledTimes(1);
    expect(await scenes.getAll()).toMatchObject([
      {
        versions: [
          { id: initial.scene_version_id, version: 1, spec: scene },
          { id: updated.scene_version_id, version: 2, spec: changed },
        ],
      },
    ]);
    expect(node).toMatchObject({ assignments: [{ scene_version_id: updated.scene_version_id, revision: 2 }] });
  });
  it('audits both successful changes and no-ops with assignment identifiers', async () => {
    const { nodeId, repository } = makeRepository();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const applied = await repository.apply('wall', nodeId, 'hdmi', scene);
      await repository.apply('wall', nodeId, 'hdmi', scene);
      const entry = {
        event: 'scene.apply',
        actor: 'local-control',
        sceneId: applied.scene_id,
        versionId: applied.scene_version_id,
        nodeId,
        address: 'display/hdmi',
        assignmentRevision: 1,
      };
      expect(log.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
        { ...entry, outcome: 'changed' },
        { ...entry, outcome: 'no-op' },
      ]);
    } finally {
      log.mockRestore();
    }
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
  it('AT-D08: rejects ungranted displays and target mismatches without writing', async () => {
    const { nodeId, nodes, scenes, repository } = makeRepository();
    await expect(repository.apply('wall', nodeId, 'other', scene)).rejects.toThrow();
    await expect(repository.apply('wall', nodeId, 'hdmi', { ...scene, target: 'pixel' })).rejects.toThrow();
    expect(scenes.create).not.toHaveBeenCalled();
    expect(nodes.update).not.toHaveBeenCalled();
  });
  it('AT-D06: keeps the prior assignment if the next assignment write fails', async () => {
    const { nodeId, node, nodes, scenes, repository } = makeRepository();
    const first = await repository.apply('wall', nodeId, 'hdmi', scene);
    const changed = structuredClone(scene);
    changed.grid.padding = 'large';
    nodes.update.mockRejectedValueOnce(new Error('write failed'));
    await expect(repository.apply('wall', nodeId, 'hdmi', changed)).rejects.toThrow();
    expect(node).toMatchObject({ assignments: [{ scene_version_id: first.scene_version_id, revision: 1 }] });
    const retry = await repository.apply('wall', nodeId, 'hdmi', changed);
    expect(retry.revision).toBe(2);
    expect(scenes.update).toHaveBeenCalledTimes(1);
  });
});
