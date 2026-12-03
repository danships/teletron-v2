import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sceneSchema } from '@teletron/protocol';
import type { Repository } from 'supersave';
import type { NodeRepository } from '../nodes/node-repository.js';
import { sceneRecordSchema, type SceneRecord } from './scene-record.js';

export class SceneRepository {
  constructor(
    private readonly nodes: NodeRepository,
    private readonly scenes: Repository<SceneRecord>
  ) {}

  async apply(name: string, nodeId: string, instance: string, input: unknown) {
    const spec = sceneSchema.parse(input);
    return this.nodes.run(async () => {
      const nodes = await this.nodes.read();
      const node = nodes.find((row) => row.node_id === nodeId);
      if (
        !node ||
        !node.tokens.some(
          (token) =>
            token.revoked_at === null &&
            token.grants.some((grant) => grant.type === 'display:web' && grant.instance === instance)
        )
      )
        throw new Error('Display unavailable');
      const rows = (await this.scenes.getAll()).map((row) => sceneRecordSchema.parse(row));
      let scene = rows.find((row) => row.name === name);
      const current = node.assignments?.find((assignment) => assignment.instance === instance);
      const assigned = rows
        .find((row) => row.id === current?.scene_id)
        ?.versions.find((version) => version.id === current?.scene_version_id);
      if (current && scene?.id === current.scene_id && assigned && isDeepStrictEqual(assigned.spec, spec))
        return { ...current, scene: assigned.spec, changed: false };
      const now = new Date().toISOString();
      let version = scene?.versions.at(-1);
      if (!version || !isDeepStrictEqual(version.spec, spec)) {
        version = { id: randomUUID(), version: (version?.version ?? 0) + 1, spec, created_at: now };
        if (scene) scene = await this.scenes.update({ ...scene, versions: [...scene.versions, version] });
        else scene = await this.scenes.create(sceneRecordSchema.parse({ name, created_at: now, versions: [version] }));
      }
      if (!scene?.id) throw new Error('Scene has no storage ID');
      const assignment = {
        instance,
        scene_id: scene.id,
        scene_version_id: version.id,
        revision: (current?.revision ?? 0) + 1,
        updated_at: now,
      };
      await this.nodes.save({
        ...node,
        assignments: [...(node.assignments ?? []).filter((entry) => entry.instance !== instance), assignment],
      });
      try {
        const updatedNodes = await this.nodes.read();
        const referenced = new Set(
          updatedNodes.flatMap((entry) => (entry.assignments ?? []).map((item) => item.scene_version_id))
        );
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const retained = scene.versions.filter(
          (item, index) =>
            index >= scene.versions.length - 20 || referenced.has(item.id) || Date.parse(item.created_at) >= cutoff
        );
        if (retained.length !== scene.versions.length) await this.scenes.update({ ...scene, versions: retained });
      } catch {
        // Retaining extra history is safe after the assignment has been saved.
      }
      return { ...assignment, scene: spec, changed: true };
    });
  }
}
