import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { retainVersions } from '../db/version-retention.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { parseScheduleConfigJson } from './schedule-config.js';
import { expressionWorker } from './expression-worker.js';

export async function applySchedule(json: string, nodes: NodeRepository, scenes: SceneRepository) {
  const config = parseScheduleConfigJson(Buffer.from(json));
  return nodes.run(async () => {
    await expressionWorker.validate(config);
    const { node, instance } = await scenes.validateScheduleTarget(config);
    const schedules = node.schedules ?? [];
    const previous = schedules.find((item) => item.instance === instance);
    const versions = previous?.versions ?? [];
    const candidate = versions.find(({ id }) => id === previous?.candidate_version_id);
    const equal = candidate !== undefined && isDeepStrictEqual(candidate.config, config);
    const version = equal
      ? candidate
      : { id: randomUUID(), config, actor: 'local-control', created_at: new Date().toISOString() };
    if (!equal) {
      const protectedIds = new Set([version.id, previous?.active_version_id ?? version.id]);
      const schedule = {
        ...previous,
        instance,
        candidate_version_id: version.id,
        versions: retainVersions([...versions, version], protectedIds),
      };
      await nodes.save({ ...node, schedules: [...schedules.filter((item) => item.instance !== instance), schedule] });
    }
    const reference = { versionId: version.id, address: config.address };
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
