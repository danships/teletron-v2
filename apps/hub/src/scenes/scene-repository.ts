import { isDeepStrictEqual } from 'node:util';
import { sceneSchema, type Scene, type DisplaySceneSetBody } from '@teletron/protocol';
import type { Repository } from 'supersave';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { schedulePins, type ScheduleConfig } from '../scheduling/schedule-config.js';
import type { SceneActor, SceneRecord, SceneVersion } from './scene-record.js';
import * as history from './scene-history.js';
import type { SceneCommand } from './scene-command.js';
export class DisplayUnavailable extends Error {}
export class ScheduledDisplayConflict extends Error {}
export class StaleSceneRevision extends Error {}
export class SceneFrameTooLarge extends Error {}

type ApplyOptions = { actor: SceneActor; expectedRevision?: number };
type Target = Awaited<ReturnType<SceneRepository['validateTarget']>>;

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
      const rows = await history.readScenes(this.scenes);
      for (const node of await this.nodes.read()) {
        for (const assignment of node.assignments ?? [])
          validate(history.resolveVersion(rows, assignment.scene_id, assignment.scene_version_id).spec);
        const activePins = (node.schedules ?? []).flatMap((schedule) => {
          const active = schedule.versions.find(({ id }) => id === schedule.active_version_id);
          return active ? schedulePins(active.config) : [];
        });
        for (const { sceneId, versionId } of activePins)
          validate(history.resolveVersion(rows, sceneId, versionId).spec);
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
    const rows = await history.readScenes(this.scenes);
    const version = history.resolveVersion(rows, assignment.scene_id, assignment.scene_version_id);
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

  preview({ nodeId, instance, scene }: SceneCommand) {
    return this.nodes.run(async () => {
      const { node, schedule } = await this.validateTarget(instance, 'node_id', nodeId);
      return {
        address: `${node.name}/${instance}`,
        scene,
        frameBytes: this.validateCandidate(node, instance, scene),
        staticApplyAllowed: !schedule?.active_version_id,
      };
    });
  }

  async stage(name: string, nodeId: string, instance: string, input: unknown) {
    return this.stageScene({ name, nodeId, instance, scene: sceneSchema.parse(input) }, 'local-control');
  }

  stageScene({ name, nodeId, instance, scene: spec }: SceneCommand, actor: SceneActor) {
    return this.nodes.run(async () => {
      const { node } = await this.validateTarget(instance, 'node_id', nodeId);
      this.validateCandidate(node, instance, spec);
      const previous = await this.findScene(name);
      const { scene, version } = await history.saveVersion(this.scenes, previous, {
        name,
        spec,
        actor,
        created_at: new Date().toISOString(),
      });
      await history.pruneScene(scene, this.nodes, this.scenes);
      const reference = { sceneId: scene.id, versionId: version.id };
      console.log(
        JSON.stringify({
          event: 'scene.stage',
          ...reference,
          actor,
          nodeId,
          address: `${node.name}/${instance}`,
          outcome: 'success',
        })
      );
      return reference;
    });
  }

  async apply(name: string, nodeId: string, instance: string, input: unknown) {
    return this.applyScene({ name, nodeId, instance, scene: sceneSchema.parse(input) }, { actor: 'local-control' });
  }

  async findRetainedScene(name: string) {
    const scene = await this.findScene(name);
    if (!scene?.id) throw new history.SceneUnavailable('Scene unavailable');
    return { sceneId: scene.id, latestVersionId: scene.versions.at(-1)!.id };
  }

  async history(input: history.SceneHistory) {
    return history.historyPage(await history.readScenes(this.scenes), input);
  }

  async getVersion(sceneId: string, versionId: string) {
    const version = history.resolveVersion(await history.readScenes(this.scenes), sceneId, versionId);
    return { ...history.versionMetadata(version), scene: version.spec };
  }

  rollback(input: history.SceneRollback, actor: SceneActor) {
    const { sceneId, versionId, address, expectedRevision } = input;
    return this.nodes.run(async () => {
      const { node, instance, current, schedule } = await this.scheduleDisplay(address);
      if (schedule?.active_version_id) throw new ScheduledDisplayConflict('Display is scheduled');
      const rows = await history.readScenes(this.scenes);
      const metadata = {
        actor,
        restored_from_version_id: versionId,
        rollback_address: address,
        rollback_expected_revision: expectedRevision,
        created_at: new Date().toISOString(),
      };
      const previous = rows.find(({ id }) => id === sceneId);
      const committed = history.committedRollback(previous, current, input, metadata);
      if (committed) return committed;
      if (expectedRevision !== (current?.revision ?? 0)) throw new StaleSceneRevision('Display revision has changed');
      if (!previous) throw new history.SceneUnavailable('Scene unavailable');
      const version = previous.versions.findLast((candidate) => history.matchesRollback(candidate, metadata));
      const { spec } = version ?? history.resolveVersion(rows, sceneId, versionId);
      this.validateCandidate(node, instance, spec);
      const saved = version
        ? { scene: { ...previous, id: sceneId }, version }
        : await history.saveVersion(this.scenes, previous, { name: previous.name, spec, ...metadata });
      const assignment = await this.assignVersion(saved, { node, current }, instance, metadata.created_at);
      return { sceneId, versionId: assignment.scene_version_id, revision: assignment.revision };
    });
  }

  applyScene(command: SceneCommand, { actor, expectedRevision }: ApplyOptions) {
    const { nodeId, instance } = command;
    return this.nodes.run(async () => {
      const target = await this.validateTarget(instance, 'node_id', nodeId);
      if (target.schedule?.active_version_id) throw new ScheduledDisplayConflict('Display is scheduled');
      if (expectedRevision !== undefined && expectedRevision !== (target.current?.revision ?? 0))
        throw new StaleSceneRevision('Display revision has changed');
      const { address, ...assignment } = await this.applyValidated(command, target, actor);
      console.log(
        JSON.stringify({
          event: 'scene.apply',
          actor,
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
    { name, instance, scene: spec }: SceneCommand,
    { node, current }: Target,
    actor: SceneActor
  ) {
    const address = `${node.name}/${instance}`;
    this.validateCandidate(node, instance, spec);
    const previous = await this.findScene(name);
    const stored = this.matchingVersion(previous, current, spec);
    if (current && stored) {
      if (this.pendingDelivery.has(address))
        this.deliver(node.node_id, { address, sceneRev: current.revision, scene: stored.spec });
      return { ...current, address, scene: stored.spec, changed: false };
    }
    const now = new Date().toISOString();
    const saved = await history.saveVersion(this.scenes, previous, { name, spec, actor, created_at: now });
    const assignment = await this.assignVersion(saved, { node, current }, instance, now);
    return { ...assignment, address, scene: spec, changed: true };
  }

  private async assignVersion(
    { scene, version }: { scene: SceneRecord & { id: string }; version: SceneVersion },
    { node, current }: Pick<Target, 'node' | 'current'>,
    instance: string,
    now: string
  ) {
    const address = `${node.name}/${instance}`;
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
      throw new history.SceneWriteUncertain(error);
    }
    this.deliver(node.node_id, { address, sceneRev: assignment.revision, scene: version.spec });
    await history.pruneScene(scene, this.nodes, this.scenes);
    return assignment;
  }

  private async validateTarget(instance: string, key: 'node_id' | 'name', value: string) {
    const nodes = await this.nodes.read();
    const node = this.requireDisplay(
      nodes.find((row) => row[key] === value),
      instance
    );
    return {
      node,
      current: node.assignments?.find((item) => item.instance === instance),
      schedule: node.schedules?.find((item) => item.instance === instance),
    };
  }

  private validateCandidate(node: NodeRecord, instance: string, spec: Scene) {
    this.validateScene(spec);
    return this.validateFrame(node, instance, spec);
  }

  // The caller holds the node write queue while validating and saving the candidate.
  async validateScheduleTarget(config: ScheduleConfig) {
    const target = await this.scheduleDisplay(config.address);
    await this.validatePins(target.node, target.instance, schedulePins(config));
    return target;
  }

  async scheduleDisplay(address: string) {
    const [name = '', instance = ''] = address.split('/');
    return { instance, ...(await this.validateTarget(instance, 'name', name)) };
  }

  async validatePins(node: NodeRecord, instance: string, pins: ReturnType<typeof schedulePins>) {
    const rows = await history.readScenes(this.scenes);
    for (const { sceneId, versionId, completionModuleId } of pins) {
      const { spec } = history.resolveVersion(rows, sceneId, versionId);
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
      throw new SceneFrameTooLarge('Scene frame too large');
    return bytes;
  }

  private async findScene(name: string) {
    const rows = await history.readScenes(this.scenes);
    return rows.find((row) => row.name === name);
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
}
