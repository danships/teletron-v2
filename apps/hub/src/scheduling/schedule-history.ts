import { versionPage } from '../db/version-page.js';
import { NodeWriteError } from '../nodes/node-repository.js';
import type { ScheduleRecord, ScheduleVersion } from './schedule-record.js';

export function resolveScheduleVersion(schedule: ScheduleRecord | undefined, versionId: string) {
  const version = schedule?.versions.find(({ id }) => id === versionId);
  if (!version) throw new NodeWriteError('unavailable');
  return version;
}

function metadata(schedule: ScheduleRecord | undefined, version: ScheduleVersion) {
  return {
    versionId: version.id,
    actor: version.actor,
    createdAt: version.created_at,
    restoredFromVersionId: version.restored_from_version_id,
    candidate: schedule?.candidate_version_id === version.id,
    active: schedule?.active_version_id === version.id,
  };
}

export function listScheduleHistory(schedule: ScheduleRecord | undefined, limit: number, beforeVersionId?: string) {
  const page = versionPage(schedule?.versions ?? [], limit, beforeVersionId);
  if (!page) throw new NodeWriteError('unavailable');
  return { ...page, items: page.items.map((version) => metadata(schedule, version)) };
}

export function getScheduleVersion(schedule: ScheduleRecord | undefined, versionId: string) {
  const version = resolveScheduleVersion(schedule, versionId);
  return { ...metadata(schedule, version), config: version.config };
}
