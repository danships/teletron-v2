import type { DisplaySceneDoneBody, DisplaySceneSetBody } from '@teletron/protocol';
import type { NodeRecord } from '../nodes/node-record.js';
import { NodeWriteError, type NodeRepository } from '../nodes/node-repository.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import type { Log, Session, SessionRegistry } from '../sessions/session-registry.js';
import type { SourceRunner } from '../sources/source-runner.js';
import { createPlaylistSelector } from './playlist-selection.js';
import { schedulePins, type ScheduleSceneReference } from './schedule-config.js';

type Selector = ReturnType<typeof createPlaylistSelector>;
type Cursor = ReturnType<Selector>;
type ChangeOptions = { current?: () => boolean; reportFailure?: boolean };
const maxTimerDelay = 2_147_483_647;
const clock = () => ({ wallTimeMs: Date.now(), elapsedMs: performance.now() });
const scheduleFor = (node: NodeRecord, instance: string) => node.schedules?.find((item) => item.instance === instance);
const assignmentFor = (node: NodeRecord, instance: string) =>
  node.assignments?.find((item) => item.instance === instance);

function effective(
  node: NodeRecord,
  instance: string,
  pin: ScheduleSceneReference,
  { active, fresh }: { active?: string | undefined; fresh?: boolean }
) {
  const schedule = scheduleFor(node, instance)!;
  const current = assignmentFor(node, instance);
  if (
    !fresh &&
    schedule.active_version_id === active &&
    current?.scene_id === pin.sceneId &&
    current.scene_version_id === pin.versionId
  )
    return node;
  return {
    ...node,
    schedules: node.schedules!.map((item) => (item === schedule ? { ...item, active_version_id: active } : item)),
    assignments: [
      ...(node.assignments ?? []).filter((item) => item.instance !== instance),
      {
        instance,
        scene_id: pin.sceneId,
        scene_version_id: pin.versionId,
        revision: (current?.revision ?? 0) + 1,
        updated_at: new Date().toISOString(),
      },
    ],
  };
}

export class ScheduleActivation {
  private readonly timers = new Map<string, { session: Session; timer: ReturnType<typeof setTimeout> }>();
  private readonly completions = new Map<string, { revision: number; select: Selector; cursor: Cursor }>();

  constructor(
    private readonly nodes: NodeRepository,
    private readonly scenes: SceneRepository,
    private readonly registry: SessionRegistry,
    private readonly expressions?: { sources: SourceRunner; log: Log }
  ) {}

  private select(select: Selector, cursor?: Cursor) {
    const inputs = (now: number) => this.expressions?.sources.expressionInputs(now) ?? {};
    return select.cached(cursor, inputs, (category) =>
      this.expressions?.log({ event: 'schedule.expression', category })
    );
  }

  enable(address: string, expectedCandidateVersionId?: string) {
    return this.nodes.run(async () => {
      const { node, instance } = await this.scenes.scheduleDisplay(address);
      const schedule = scheduleFor(node, instance);
      if (expectedCandidateVersionId !== undefined && schedule?.candidate_version_id !== expectedCandidateVersionId)
        throw new NodeWriteError('conflict');
      const version = schedule?.versions.find(({ id }) => id === schedule.candidate_version_id);
      if (!version) throw new NodeWriteError('unavailable', 'Schedule unavailable');
      await this.scenes.validatePins(node, instance, schedulePins(version.config));
      const current = assignmentFor(node, instance);
      if (schedule?.active_version_id === version.id && current) return { address, revision: current.revision };
      const select = createPlaylistSelector(version.config, clock);
      const session = this.registry.readyDisplay(node.node_id, address);
      const active = () => this.registry.readyDisplay(node.node_id, address) === session;
      const cursor = await this.select(select);
      if (!active()) throw new NodeWriteError('conflict', 'Schedule activation superseded');
      const next = effective(node, instance, cursor.scene, { active: version.id });
      return this.change(
        next,
        address,
        () => {
          this.remember(address, assignmentFor(next, instance)!.revision, select, cursor);
          if (session) this.arm(session, address, select, cursor);
        },
        { current: active }
      );
    });
  }

  disable(address: string, pin: ScheduleSceneReference, expectedActiveVersionId?: string | null) {
    return this.nodes.run(async () => {
      const { node, instance } = await this.scenes.scheduleDisplay(address);
      const schedule = scheduleFor(node, instance);
      if (expectedActiveVersionId !== undefined && (schedule?.active_version_id ?? null) !== expectedActiveVersionId)
        throw new NodeWriteError('conflict');
      if (!schedule) throw new NodeWriteError('unavailable', 'Schedule unavailable');
      await this.scenes.validatePins(node, instance, [pin]);
      const next = effective(node, instance, pin, {});
      if (next === node) return { address, revision: assignmentFor(node, instance)!.revision };
      return this.change(next, address, () => {
        this.cancel(address);
        this.completions.delete(address);
      });
    });
  }

  async prepareReplay(node: NodeRecord, session: Session) {
    const start: (() => void)[] = [];
    for (const address of session.displayAddresses) {
      const instance = address.slice(node.name.length + 1);
      const schedule = scheduleFor(node, instance);
      const version = schedule?.versions.find(({ id }) => id === schedule.active_version_id);
      if (!version) continue;
      const select = createPlaylistSelector(version.config, clock);
      const previous = this.replayCursor(address, assignmentFor(node, instance)?.revision);
      const cursor = await this.select(select, previous);
      if (this.registry.current(session.tokenId) !== session) break;
      const next = effective(node, instance, cursor.scene, {
        active: version.id,
        fresh: cursor.completion !== previous?.completion,
      });
      if (next !== node) {
        const saved = await this.save(next, address);
        if (!saved.committed) throw saved.failure?.error;
        node = saved.node;
      }
      this.remember(address, assignmentFor(node, instance)!.revision, select, cursor);
      start.push(() => this.arm(session, address, select, cursor));
    }
    return {
      node,
      start: () => {
        for (const arm of start) arm();
      },
    };
  }

  private replayCursor(address: string, revision: number | undefined) {
    const active = this.completions.get(address);
    if (active?.revision === revision) return active?.cursor;
    return undefined;
  }

  annotate(scene: DisplaySceneSetBody): DisplaySceneSetBody {
    const active = this.completions.get(scene.address);
    if (active?.revision !== scene.sceneRev) return scene;
    return { ...scene, completionModuleId: active.cursor.completion!.moduleId };
  }

  done(session: Session, { address, sceneRev, moduleId }: DisplaySceneDoneBody) {
    if (this.registry.readyDisplay(session.nodeId, address) !== session) return;
    const active = this.completions.get(address);
    if (active?.revision !== sceneRev) return;
    const completion = active.cursor.completion!;
    if (completion.signaled || completion.moduleId !== moduleId) return;
    const now = performance.now();
    if (now >= active.cursor.elapsedDeadlineMs! || Date.now() >= (active.cursor.windowDeadlineMs ?? Infinity)) return;
    const cursor = {
      ...active.cursor,
      elapsedDeadlineMs: Math.max(now, completion.earliestMs),
      completion: { ...completion, signaled: true },
    };
    this.remember(address, sceneRev, active.select, cursor);
    this.arm(session, address, active.select, cursor);
  }

  private remember(address: string, revision: number, select: Selector, cursor: Cursor) {
    if (cursor.completion) this.completions.set(address, { revision, select, cursor });
    else this.completions.delete(address);
  }

  remove(session: Session) {
    for (const address of session.displayAddresses) {
      if (this.timers.get(address)?.session === session) this.cancel(address);
    }
  }

  private cancel(address: string) {
    clearTimeout(this.timers.get(address)?.timer);
    this.timers.delete(address);
  }

  private arm(session: Session, address: string, select: Selector, cursor: Cursor) {
    if (this.registry.readyDisplay(session.nodeId, address) !== session) return;
    this.cancel(address);
    if (cursor.delayMs === undefined) return;
    const { wallTimeMs, elapsedMs } = clock();
    const delay = Math.min(
      (cursor.windowDeadlineMs ?? Infinity) - wallTimeMs,
      (cursor.elapsedDeadlineMs ?? Infinity) - elapsedMs
    );
    const timer = setTimeout(
      () => {
        const current = () =>
          this.timers.get(address)?.timer === timer && this.registry.readyDisplay(session.nodeId, address) === session;
        void this.nodes
          .run(async () => {
            if (!current()) return;
            const { node, instance } = await this.scenes.scheduleDisplay(address);
            const active = scheduleFor(node, instance)?.active_version_id;
            if (!current() || !active) return;
            const nextCursor = await this.select(select, cursor);
            if (!current()) return;
            const fresh = cursor.completion !== nextCursor.completion;
            const next = effective(node, instance, nextCursor.scene, { active, fresh });
            const rearm = () => {
              if (current()) this.arm(session, address, select, nextCursor);
            };
            if (next === node) return rearm();
            await this.scenes.validatePins(node, instance, [nextCursor.scene]);
            if (current())
              await this.change(
                next,
                address,
                () => {
                  this.remember(address, assignmentFor(next, instance)!.revision, select, nextCursor);
                  rearm();
                },
                { current, reportFailure: false }
              );
          })
          .catch(() => {
            if (current()) session.close(1012);
          });
      },
      Math.min(maxTimerDelay, Math.max(1, delay))
    );
    this.timers.set(address, { session, timer });
  }

  private async change(next: NodeRecord, address: string, onCommit: () => void, options: ChangeOptions = {}) {
    const saved = await this.save(next, address);
    const current = options.current?.() !== false;
    if (saved.committed) onCommit();
    if (current) {
      if (saved.node) await this.scenes.publishAssigned(saved.node, address);
      else this.registry.closeDisplay(next.node_id, address);
    }
    if (saved.failure && (options.reportFailure !== false || !saved.committed)) throw saved.failure.error;
    return { address, revision: assignmentFor(next, address.slice(next.name.length + 1))!.revision };
  }

  private async save(next: NodeRecord, address: string) {
    try {
      await this.nodes.save(next);
      return { node: next, committed: true as const };
    } catch (error) {
      const rows = await this.nodes.read().catch(() => []);
      const node = rows.find(({ node_id }) => node_id === next.node_id);
      const instance = address.slice(next.name.length + 1);
      const failure = {
        error: new NodeWriteError('outcome_unknown', error instanceof Error ? error.message : undefined),
      };
      if (node && assignmentFor(node, instance)?.revision === assignmentFor(next, instance)?.revision)
        return { node, committed: true as const, failure };
      return { node, committed: false as const, failure };
    }
  }
}
