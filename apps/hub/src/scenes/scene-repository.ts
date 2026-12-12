import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sceneSchema, type Scene, type DisplaySceneSetBody } from '@teletron/protocol';
import type { Repository } from 'supersave';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { sceneRecordSchema, type SceneRecord } from './scene-record.js';
export class DisplayUnavailable extends Error {}

export class SceneRepository {
  private readonly pendingDelivery = new Set<string>();
  private publish: (nodeId: string, address: string, body: DisplaySceneSetBody) => boolean = () => false;
  private recover: (nodeId: string, address: string) => void = () => undefined;
  private canReceive: (nodeId: string, address: string, bytes: number) => boolean = () => true;
  private validateScene: (scene: Scene) => void = () => {};
  constructor(
    private readonly nodes: NodeRepository,
    private readonly scenes: Repository<SceneRecord>
  ) {}

  async configureValidation(validate: (scene: Scene) => void) {
    await this.nodes.run(async () => {
      for (const node of await this.nodes.read()) {
        for (const assignment of node.assignments ?? []) {
          const assigned = await this.assigned(node, `${node.name}/${assignment.instance}`);
          if (assigned) validate(assigned.scene);
        }
      }
      this.validateScene = validate;
    });
  }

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

  markDeliveryReconciled(address: string) {
    this.pendingDelivery.delete(address);
  }

  async stage(name: string, nodeId: string, instance: string, input: unknown) {
    const spec = sceneSchema.parse(input);
    return this.nodes.run(async () => {
      const { node, previous } = await this.validateTarget(name, nodeId, instance, spec);
      this.validateFrame(node, instance, spec);
      const { scene, version } = await this.saveVersion(name, previous, spec, new Date().toISOString());
      await this.prune(scene);
      const reference = { sceneId: scene.id, versionId: version.id };
      console.log(JSON.stringify({ event: 'scene.stage', ...reference, nodeId, address: `${node.name}/${instance}` }));
      return reference;
    });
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
    const { node, previous } = await this.validateTarget(name, nodeId, instance, spec);
    const current = node.assignments?.find((assignment) => assignment.instance === instance);
    const address = `${node.name}/${instance}`;
    const stored = this.matchingVersion(previous, current, spec);
    if (current && stored) {
      if (this.pendingDelivery.has(address))
        this.deliver(node.node_id, { address, sceneRev: current.revision, scene: stored.spec });
      return { ...current, address, scene: stored.spec, changed: false };
    }
    this.validateFrame(node, instance, spec);
    const now = new Date().toISOString();
    const { scene, version } = await this.saveVersion(name, previous, spec, now);
    const assignment = {
      instance,
      scene_id: scene.id,
      scene_version_id: version.id,
      revision: (current?.revision ?? 0) + 1,
      updated_at: now,
    };
    try {
      await this.nodes.save({
        ...node,
        assignments: [...(node.assignments ?? []).filter((entry) => entry.instance !== instance), assignment],
      });
    } catch (error) {
      this.pendingDelivery.add(address);
      this.recover(node.node_id, address);
      throw error;
    }
    this.deliver(node.node_id, { address, sceneRev: assignment.revision, scene: version.spec });
    await this.prune(scene);
    return { ...assignment, address, scene: spec, changed: true };
  }

  private async validateTarget(name: string, nodeId: string, instance: string, spec: Scene) {
    const node = this.findDisplay(await this.nodes.read(), nodeId, instance);
    this.validateScene(spec);
    const rows = await this.scenes.getAll();
    const previous = rows.map((row) => sceneRecordSchema.parse(row)).find((row) => row.name === name);
    return { node, previous };
  }

  private deliver(nodeId: string, body: DisplaySceneSetBody) {
    try {
      if (this.publish(nodeId, body.address, body)) this.markDeliveryReconciled(body.address);
    } catch {
      this.recover(nodeId, body.address);
    }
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

  private matchingVersion(
    scene: SceneRecord | undefined,
    current: NonNullable<NodeRecord['assignments']>[number] | undefined,
    spec: Scene
  ) {
    if (!scene || !current || scene.id !== current.scene_id) return undefined;
    return scene.versions.find(
      (version) => version.id === current.scene_version_id && isDeepStrictEqual(version.spec, spec)
    );
  }

  private findDisplay(nodes: NodeRecord[], nodeId: string, instance: string) {
    const node = nodes.find((row) => row.node_id === nodeId);
    const granted = node?.tokens.some(
      (token) =>
        token.revoked_at === null &&
        token.grants.some((grant) => grant.type === 'display:web' && grant.instance === instance)
    );
    if (!node || !granted) throw new DisplayUnavailable('Display unavailable');
    return node;
  }

  private async saveVersion(name: string, scene: SceneRecord | undefined, spec: Scene, now: string) {
    const latest = scene?.versions.at(-1);
    let version = latest;
    let saved = scene;
    if (!saved || !version || !isDeepStrictEqual(version.spec, spec)) {
      version = { id: randomUUID(), version: (latest?.version ?? 0) + 1, spec, created_at: now };
      saved = saved
        ? await this.scenes.update({ ...saved, versions: [...saved.versions, version] })
        : await this.scenes.create(sceneRecordSchema.parse({ name, created_at: now, versions: [version] }));
    }
    if (!saved.id) throw new Error('Scene has no storage ID');
    await this.validateReference(saved.id, version.id);
    return { scene: { ...saved, id: saved.id }, version };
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
      // Retaining extra history is safe if pruning fails.
    }
  }
}
