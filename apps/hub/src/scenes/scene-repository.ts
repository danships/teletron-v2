import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sceneSchema, type Scene, type DisplaySceneSetBody } from '@teletron/protocol';
import type { Repository } from 'supersave';
import { retainVersions } from '../db/version-retention.js';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { schedulePins, type ScheduleConfig } from '../scheduling/schedule-config.js';
import { sceneRecordSchema, type SceneRecord } from './scene-record.js';
export class DisplayUnavailable extends Error {}
export class ScheduledDisplayConflict extends Error {}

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
      const rows = await this.readScenes();
      for (const node of await this.nodes.read()) {
        for (const assignment of node.assignments ?? [])
          validate(this.resolveVersion(rows, assignment.scene_id, assignment.scene_version_id).spec);
        const activePins = (node.schedules ?? []).flatMap((schedule) => {
          const active = schedule.versions.find(({ id }) => id === schedule.active_version_id);
          return active ? schedulePins(active.config) : [];
        });
        for (const { sceneId, versionId } of activePins) validate(this.resolveVersion(rows, sceneId, versionId).spec);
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
    const version = this.resolveVersion(await this.readScenes(), assignment.scene_id, assignment.scene_version_id);
    return { address, sceneRev: assignment.revision, scene: version.spec };
  }

  markDeliveryReconciled(address: string) {
    this.pendingDelivery.delete(address);
  }

  async publishAssigned(node: NodeRecord, address: string) {
    const body = await this.assigned(node, address).catch(() => undefined);
    if (body) this.deliver(node.node_id, body);
    else this.recover(node.node_id, address);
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
      const target = await this.validateTarget(name, nodeId, instance, spec);
      if (target.node.schedules?.some((item) => item.instance === instance && item.active_version_id))
        throw new ScheduledDisplayConflict('Display is scheduled');
      const { address, ...assignment } = await this.applyValidated(name, instance, spec, target);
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

  private async applyValidated(
    name: string,
    instance: string,
    spec: Scene,
    { node, previous }: { node: NodeRecord; previous: SceneRecord | undefined }
  ) {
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
    const nodes = await this.nodes.read();
    const node = this.requireDisplay(
      nodes.find((row) => row.node_id === nodeId),
      instance
    );
    this.validateScene(spec);
    const rows = await this.readScenes();
    const previous = rows.find((row) => row.name === name);
    return { node, previous };
  }

  // The caller holds the node write queue while validating and saving the candidate.
  async validateScheduleTarget(config: ScheduleConfig) {
    const target = await this.scheduleDisplay(config.address);
    await this.validatePins(target.node, target.instance, schedulePins(config));
    return target;
  }

  async scheduleDisplay(address: string) {
    const [name, instance = ''] = address.split('/');
    const nodes = await this.nodes.read();
    const node = this.requireDisplay(
      nodes.find((row) => row.name === name),
      instance
    );
    return { node, instance };
  }

  async validatePins(node: NodeRecord, instance: string, pins: ReturnType<typeof schedulePins>) {
    const rows = await this.readScenes();
    for (const { sceneId, versionId, completionModuleId } of pins) {
      const { spec } = this.resolveVersion(rows, sceneId, versionId);
      if (completionModuleId && !spec.modules.some(({ id, mode }) => id === completionModuleId && mode === 'local'))
        throw new Error('Completion module must reference a local module in the pinned scene');
      this.validateScene(spec);
      this.validateFrame(node, instance, spec, completionModuleId);
    }
  }

  private deliver(nodeId: string, body: DisplaySceneSetBody) {
    try {
      if (this.publish(nodeId, body.address, body)) this.markDeliveryReconciled(body.address);
    } catch {
      this.recover(nodeId, body.address);
    }
  }

  private validateFrame(node: NodeRecord, instance: string, spec: Scene, completionModuleId?: string) {
    const frame = {
      v: 1,
      type: 'display.scene.set',
      id: '00000000-0000-4000-8000-000000000000',
      ts: Number.MAX_SAFE_INTEGER,
      body: { address: `${node.name}/${instance}`, sceneRev: Number.MAX_SAFE_INTEGER, scene: spec, completionModuleId },
    };
    const bytes = Buffer.byteLength(JSON.stringify(frame));
    const lastReported = node.display_limits?.find((limit) => limit.instance === instance)?.max_json_bytes;
    if (bytes > Math.min(65_536, lastReported ?? 65_536) || !this.canReceive(node.node_id, frame.body.address, bytes))
      throw new Error('Scene frame too large');
  }

  private async readScenes() {
    const rows = await this.scenes.getAll();
    return rows.map((row) => sceneRecordSchema.parse(row));
  }

  private resolveVersion(rows: SceneRecord[], sceneId: string, versionId: string) {
    const version = rows.find((row) => row.id === sceneId)?.versions.find((item) => item.id === versionId);
    if (!version) throw new Error('Assigned scene unavailable');
    return version;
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

  private requireDisplay(node: NodeRecord | undefined, instance: string) {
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
    this.resolveVersion(await this.readScenes(), saved.id, version.id);
    return { scene: { ...saved, id: saved.id }, version };
  }

  private async prune(scene: SceneRecord) {
    try {
      const nodes = await this.nodes.read();
      const assignments = nodes.flatMap(({ assignments }) => assignments ?? []);
      const schedules = nodes.flatMap(({ schedules }) => schedules ?? []);
      const pins = schedules.flatMap(({ versions }) => versions.flatMap(({ config }) => schedulePins(config)));
      const referenced = new Set([
        ...assignments.map(({ scene_version_id }) => scene_version_id),
        ...pins.map(({ versionId }) => versionId),
      ]);
      const retained = retainVersions(scene.versions, referenced);
      if (retained.length !== scene.versions.length) await this.scenes.update({ ...scene, versions: retained });
    } catch {
      // Retaining extra history is safe if pruning fails.
    }
  }
}
