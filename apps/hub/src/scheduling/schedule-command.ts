import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { retainVersions } from '../db/version-retention.js';
import { NodeWriteError, type NodeRepository } from '../nodes/node-repository.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { parseScheduleConfigJson, type ScheduleConfig } from './schedule-config.js';
import { expressionWorker } from './expression-worker.js';
import { createScheduleCalendar } from './schedule-calendar.js';
import type { ScheduleRecord, ScheduleVersion } from './schedule-record.js';

type SaveGuard = { requestId: string; expectedCandidateVersionId: string | null };
type Options = { actor: string; guard?: SaveGuard };
type Target = Awaited<ReturnType<SceneRepository['scheduleDisplay']>>;
const localControl: Options = { actor: 'local-control' };

async function validate(config: ScheduleConfig, scenes: SceneRepository, target: Target) {
  await expressionWorker.validate(config);
  await scenes.validateScheduleTarget(config, target);
}

export function previewSchedule(config: ScheduleConfig, at: string, nodes: NodeRepository, scenes: SceneRepository) {
  return nodes.run(async () => {
    await validate(config, scenes, await scenes.scheduleDisplay(config.address));
    const window = createScheduleCalendar(config).match(Date.parse(at));
    const playlist = config.playlists.find(({ name }) => name === window?.playlist);
    const entries =
      playlist?.entries.map(({ scene, duration, condition }) => ({
        scene,
        duration:
          duration.kind === 'fixed' ? duration : { kind: duration.kind, minMs: duration.minMs, maxMs: duration.maxMs },
        hasCondition: condition !== undefined,
      })) ?? [];
    return {
      address: config.address,
      timeZone: config.timeZone,
      at,
      window: window ?? null,
      playlist: playlist?.name ?? null,
      entries,
      fallback: config.fallback,
      activationRequired: true,
    };
  });
}

function reconcile(
  versions: ScheduleVersion[],
  candidate: ScheduleVersion | undefined,
  config: ScheduleConfig,
  { actor, guard }: Options
) {
  if (!guard) return undefined;
  const candidateId = candidate?.id ?? null;
  const { requestId, expectedCandidateVersionId } = guard;
  const prior = versions.find((version) => version.actor === actor && version.save_request_id === requestId);
  if (!prior && candidateId === expectedCandidateVersionId) return undefined;
  if (
    prior?.id === candidateId &&
    prior.save_expected_candidate_version_id === expectedCandidateVersionId &&
    isDeepStrictEqual(prior.config, config)
  )
    return prior;
  throw new NodeWriteError('conflict');
}

export async function applySchedule(
  input: string | ScheduleConfig,
  nodes: NodeRepository,
  scenes: SceneRepository,
  options = localControl
) {
  const config = typeof input === 'string' ? parseScheduleConfigJson(Buffer.from(input)) : input;
  return nodes.run(async () => {
    const target = await scenes.scheduleDisplay(config.address);
    const { node, instance } = target;
    const schedules = node.schedules ?? [];
    const previous = schedules.find((item) => item.instance === instance);
    const versions = previous?.versions ?? [];
    const candidate = versions.find(({ id }) => id === previous?.candidate_version_id);
    const replay = reconcile(versions, candidate, config, options);
    if (replay) return { address: config.address, versionId: replay.id };
    await validate(config, scenes, target);
    const equal = candidate !== undefined && isDeepStrictEqual(candidate.config, config);
    const version = equal ? candidate : newVersion(config, options);
    if (!equal) {
      const schedule = appendCandidate(instance, version, previous);
      await nodes
        .save({ ...node, schedules: [...schedules.filter((item) => item.instance !== instance), schedule] })
        .catch(() => {
          throw new NodeWriteError('outcome_unknown');
        });
    }
    const reference = { versionId: version.id, address: config.address };
    if (!options.guard)
      console.log(
        JSON.stringify({
          event: 'schedule.apply',
          ...reference,
          nodeId: node.node_id,
          outcome: equal ? 'no-op' : 'saved',
        })
      );
    return reference;
  });
}

function appendCandidate(instance: string, version: ScheduleVersion, previous?: ScheduleRecord): ScheduleRecord {
  const protectedIds = new Set([version.id, previous?.active_version_id ?? version.id]);
  return {
    ...previous,
    instance,
    candidate_version_id: version.id,
    versions: retainVersions([...(previous?.versions ?? []), version], protectedIds),
  };
}

function newVersion(config: ScheduleConfig, { actor, guard }: Options): ScheduleVersion {
  return {
    id: randomUUID(),
    config,
    actor,
    created_at: new Date().toISOString(),
    ...(guard && {
      save_request_id: guard.requestId,
      save_expected_candidate_version_id: guard.expectedCandidateVersionId,
    }),
  };
}
