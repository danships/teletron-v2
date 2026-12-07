import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sceneSchema, type Scene, type DisplaySceneSetBody } from '@teletron/protocol';
import type { Repository } from 'supersave';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { sceneRecordSchema, type SceneRecord } from './scene-record.js';
export class DisplayUnavailable extends Error {}

export class SceneRepository {
  private publish: (nodeId: string, address: string, body: DisplaySceneSetBody) => void = () => undefined;
  private recover: (nodeId: string, address: string) => void = () => undefined;
  private canReceive: (nodeId: string, address: string, bytes: number) => boolean = () => true;
  constructor(
    private readonly nodes: NodeRepository,
    private readonly scenes: Repository<SceneRecord>
  ) {}

  onAssignment(
    publish: typeof this.publish,
    recover: typeof this.recover = () => undefined,
    canReceive: typeof this.canReceive = () => true
  ) {
    this.publish = publish;
    this.recover = recover;
    this.canReceive = canReceive;
  }

  async assigned(node: NodeRecord, address: string) {
    const instance = address.slice(node.name.length + 1);
    const assignment = node.assignments?.find((item) => item.instance === instance);
    if (!assignment) return undefined;
    const rows = await this.scenes.getAll();
    const scene = rows.map((row) => sceneRecordSchema.parse(row)).find((row) => row.id === assignment.scene_id);
    const version = scene?.versions.find((item) => item.id === assignment.scene_version_id);
    if (!version) throw new Error('Assigned scene unavailable');
    return { address, sceneRev: assignment.revision, scene: version.spec };
  }

  async apply(name: string, nodeId: string, instance: string, input: unknown) {
    const spec = sceneSchema.parse(input);
    return this.nodes.run(async () => {
      const { address, ...assignment } = await this.applyValidated(name, nodeId, instance, spec);
      console.log(
        JSON.stringify({
          event: 'scene.apply',
          sceneId: assignment.scene_id,
          versionId: assignment.scene_version_id,
          nodeId,
          address,
          assignmentRevision: assignment.revision,
          outcome: assignment.changed ? 'changed' : 'no-op',
        })
      );
      return assignment;
    });
  }

  private async applyValidated(name: string, nodeId: string, instance: string, spec: Scene) {
    const nodes = await this.nodes.read();
    const node = this.findDisplay(nodes, nodeId, instance);
    const stored = await this.scenes.getAll();
    const rows = stored.map((row) => sceneRecordSchema.parse(row));
    let scene = rows.find((row) => row.name === name);
    const current = node.assignments?.find((assignment) => assignment.instance === instance);
    const address = `${node.name}/${instance}`;
    if (this.matchesCurrent(rows, scene, current, spec)) return { ...current!, address, scene: spec, changed: false };
    this.validateFrame(node, instance, spec);
    const now = new Date().toISOString();
    const saved = await this.saveVersion(name, scene, spec, now);
    scene = saved.scene;
    const version = saved.version;
    if (!scene?.id) throw new Error('Scene has no storage ID');
    const assignment = {
      instance,
      scene_id: scene.id,
      scene_version_id: version.id,
      revision: (current?.revision ?? 0) + 1,
      updated_at: now,
    };
    await this.validateReference(assignment.scene_id, assignment.scene_version_id);
    try {
      await this.nodes.save({
        ...node,
        assignments: [...(node.assignments ?? []).filter((entry) => entry.instance !== instance), assignment],
      });
      this.publish(node.node_id, address, { address, sceneRev: assignment.revision, scene: spec });
    } catch (error) {
      this.recover(node.node_id, address);
      throw error;
    }
    await this.prune(scene);
    return { ...assignment, address, scene: spec, changed: true };
  }

  private validateFrame(node: NodeRecord, instance: string, spec: Scene) {
    const frame = {
      v: 1,
      type: 'display.scene.set',
      id: '00000000-0000-4000-8000-000000000000',
      ts: Number.MAX_SAFE_INTEGER,
      body: { address: `${node.name}/${instance}`, sceneRev: Number.MAX_SAFE_INTEGER, scene: spec },
    };
    const bytes = Buffer.byteLength(JSON.stringify(frame));
    const lastReported = node.display_limits?.find((limit) => limit.instance === instance)?.max_json_bytes;
    if (bytes > Math.min(65_536, lastReported ?? 65_536) || !this.canReceive(node.node_id, frame.body.address, bytes))
      throw new Error('Scene frame too large');
  }

  private async validateReference(sceneId: string, versionId: string) {
    const persisted = await this.scenes.getAll();
    const referenced = persisted.map((entry) => sceneRecordSchema.parse(entry)).find((entry) => entry.id === sceneId);
    if (!referenced?.versions.some((entry) => entry.id === versionId)) throw new Error('Assigned scene unavailable');
  }

  private matchesCurrent(
    rows: SceneRecord[],
    scene: SceneRecord | undefined,
    current: NonNullable<NodeRecord['assignments']>[number] | undefined,
    spec: Scene
  ) {
    const assigned = rows
      .find((row) => row.id === current?.scene_id)
      ?.versions.find((version) => version.id === current?.scene_version_id);
    return !!current && scene?.id === current.scene_id && !!assigned && isDeepStrictEqual(assigned.spec, spec);
  }

  private findDisplay(nodes: NodeRecord[], nodeId: string, instance: string) {
    const node = nodes.find((row) => row.node_id === nodeId);
    if (
      !node ||
      !node.tokens.some(
        (token) =>
          token.revoked_at === null &&
          token.grants.some((grant) => grant.type === 'display:web' && grant.instance === instance)
      )
    )
      throw new DisplayUnavailable('Display unavailable');
    return node;
  }

  private async saveVersion(name: string, scene: SceneRecord | undefined, spec: Scene, now: string) {
    let version = scene?.versions.at(-1);
    if (scene && version && isDeepStrictEqual(version.spec, spec)) return { scene, version };
    version = { id: randomUUID(), version: (version?.version ?? 0) + 1, spec, created_at: now };
    const saved = scene
      ? await this.scenes.update({ ...scene, versions: [...scene.versions, version] })
      : await this.scenes.create(sceneRecordSchema.parse({ name, created_at: now, versions: [version] }));
    return { scene: saved, version };
  }

  private async prune(scene: SceneRecord) {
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
  }
}
