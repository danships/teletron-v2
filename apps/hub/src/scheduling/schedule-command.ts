import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { retainVersions } from '../db/version-retention.js';
import { NodeWriteError, type NodeRepository } from '../nodes/node-repository.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { parseScheduleConfigJson, type ScheduleConfig } from './schedule-config.js';
import { expressionWorker, previewExpressionWorker } from './expression-worker.js';
import { createScheduleCalendar } from './schedule-calendar.js';
import { resolveScheduleVersion } from './schedule-history.js';
import type { ScheduleRecord, ScheduleVersion } from './schedule-record.js';

type SaveGuard = { requestId: string; expectedCandidateVersionId: string | null };
type Options = { actor: string; guard?: SaveGuard };
type Rollback = { address: string; versionId: string; expectedCandidateVersionId: string };
type Target = Awaited<ReturnType<SceneRepository['scheduleDisplay']>>;
const localControl: Options = { actor: 'local-control' };

async function validate(config: ScheduleConfig, scenes: SceneRepository, target?: Target) {
  await expressionWorker.validate(config);
  target ??= await scenes.scheduleDisplay(config.address);
  await scenes.validateScheduleTarget(config, target);
  return target;
}

export function previewSchedule(config: ScheduleConfig, at: string, nodes: NodeRepository, scenes: SceneRepository) {
  return previewExpressionWorker.validate(config).then(async () => {
    await nodes.run(async () => scenes.validateScheduleTarget(config, await scenes.scheduleDisplay(config.address)));
    const { address, timeZone, fallback, playlists } = config;
    const window = createScheduleCalendar(config).match(Date.parse(at)) ?? null;
    const playlist = window?.playlist ?? null;
    const selected = playlists.find(({ name }) => name === playlist);
    const entries = (selected?.entries ?? []).map(({ scene, duration: timing, condition }) => ({
      scene,
      duration: timing.kind === 'fixed' ? timing : { kind: timing.kind, minMs: timing.minMs, maxMs: timing.maxMs },
      hasCondition: condition !== undefined,
    }));
    return { address, timeZone, at, window, playlist, entries, fallback, activationRequired: true };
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
    const target = options.guard ? await scenes.scheduleDisplay(config.address) : await validate(config, scenes);
    const { node, schedule: previous } = target;
    const versions = previous?.versions ?? [];
    const candidate = versions.find(({ id }) => id === previous?.candidate_version_id);
    const replay = reconcile(versions, candidate, config, options);
    if (replay) return { address: config.address, versionId: replay.id };
    if (options.guard) await validate(config, scenes, target);
    const equal = candidate !== undefined && isDeepStrictEqual(candidate.config, config);
    const version = equal ? candidate : newVersion(config, options);
    if (!equal) await saveCandidate(nodes, target, version);
    const reference = { versionId: version.id, address: config.address };
    logLocalSave(options, node.node_id, reference, equal);
    return reference;
  });
}

export function rollbackSchedule(
  { address, versionId, expectedCandidateVersionId }: Rollback,
  nodes: NodeRepository,
  scenes: SceneRepository,
  actor: string
) {
  return nodes.run(async () => {
    const target = await scenes.scheduleDisplay(address);
    const { schedule } = target;
    if (!schedule) throw new NodeWriteError('unavailable');
    if (schedule.candidate_version_id !== expectedCandidateVersionId) throw new NodeWriteError('conflict');
    const source = resolveScheduleVersion(schedule, versionId);
    await validate(source.config, scenes, target);
    const version = { ...newVersion(source.config, { actor }), restored_from_version_id: source.id };
    await saveCandidate(nodes, target, version);
    return { address, versionId: version.id };
  });
}

async function saveCandidate(
  nodes: NodeRepository,
  { node, instance, schedule: previous }: Target,
  version: ScheduleVersion
) {
  const schedule = appendCandidate(instance, version, previous);
  const others = (node.schedules ?? []).filter((item) => item.instance !== instance);
  await nodes.save({ ...node, schedules: [...others, schedule] }).catch(() => {
    throw new NodeWriteError('outcome_unknown');
  });
}

function logLocalSave(
  { guard }: Options,
  nodeId: string,
  reference: { versionId: string; address: string },
  equal: boolean
) {
  if (guard) return;
  console.log(JSON.stringify({ event: 'schedule.apply', ...reference, nodeId, outcome: equal ? 'no-op' : 'saved' }));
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
