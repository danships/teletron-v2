import { capabilityAddressSchema } from '@teletron/protocol';
import { z } from 'zod';
import { WeatherConfigurationError } from '../config/weather.js';
import { YoutubeConfigurationError } from '../config/youtube.js';
import { NodeWriteError, type NodeRepository } from '../nodes/node-repository.js';
import { SceneUnavailable } from '../scenes/scene-history.js';
import { DisplayUnavailable, SceneFrameTooLarge, type SceneRepository } from '../scenes/scene-repository.js';
import type { ScheduleActivation } from '../scheduling/schedule-activation.js';
import { ScheduleValidationBusy } from '../scheduling/expression-worker.js';
import { applySchedule, previewSchedule } from '../scheduling/schedule-command.js';
import {
  InvalidSchedule,
  maxScheduleBytes,
  parseScheduleConfigJson,
  scheduleSceneReferenceSchema,
} from '../scheduling/schedule-config.js';
import type { Log } from '../sessions/session-registry.js';
import { toolResult } from './tool-result.js';

const json = z.string().max(maxScheduleBytes);
export const schedulePreviewSchema = z.strictObject({ json, at: z.iso.datetime().optional() });
export const scheduleApplySchema = z.strictObject({
  json,
  expectedCandidateVersionId: z.uuid().nullable(),
  requestId: z.uuid(),
});
export const scheduleEnableSchema = z.strictObject({ address: capabilityAddressSchema, versionId: z.uuid() });
export const scheduleDisableSchema = scheduleSceneReferenceSchema.extend({
  address: capabilityAddressSchema,
  expectedActiveVersionId: z.uuid().nullable(),
});

const definitions = {
  v1_schedule_preview: ['Validate and preview the schedule at a UTC instant.', schedulePreviewSchema, true],
  v1_schedule_apply: ['Save a pending schedule at the expected candidate pointer.', scheduleApplySchema, false],
  v1_schedule_enable: ['Enable the specified pending schedule.', scheduleEnableSchema, false],
  v1_schedule_disable: ['Set a static scene at the expected active schedule pointer.', scheduleDisableSchema, false],
} as const;
type ScheduleTool = keyof typeof definitions;
type Input = z.infer<(typeof definitions)[ScheduleTool][1]>;
type Context = {
  nodes: NodeRepository;
  scenes: SceneRepository;
  schedules: ScheduleActivation;
  actor: { id: string; log: Log };
};
type AuditFields = Record<string, string | number | null>;

const errors = {
  invalid_spec: 'Invalid schedule, pin or tool arguments',
  unavailable: 'Display, schedule or retained scene version unavailable',
  conflict: 'Schedule pointer or request conflicts. Reread display status.',
  busy: 'Schedule validation is temporarily unavailable',
  outcome_unknown: 'Schedule write outcome unknown. Reread display status and reconcile using the original arguments.',
  internal: 'Schedule operation failed',
};

export const scheduleTools = Object.entries(definitions).map(([name, [description, schema, readOnlyHint]]) => ({
  name,
  description,
  inputSchema: { ...z.toJSONSchema(schema, { io: 'input' }), type: 'object' as const },
  annotations: { readOnlyHint },
}));

export function isScheduleTool(name: string): name is ScheduleTool {
  return Object.hasOwn(definitions, name);
}

export async function callScheduleTool(name: ScheduleTool, input: unknown, context: Context) {
  const { actor } = context;
  const fields: AuditFields = {};
  const audit = (outcome: string) =>
    actor.log({ event: 'mcp-schedule-tool', agentId: actor.id, operation: name, outcome, ...fields });
  try {
    const value = await execute(definitions[name][1].parse(input), context, fields);
    if ('versionId' in value) fields['versionId'] = value.versionId;
    if ('revision' in value) fields['revision'] = value.revision;
    audit('success');
    return toolResult(value, false);
  } catch (error) {
    const code = errorCode(error);
    audit(code);
    return toolResult({ code, message: errors[code] }, true);
  }
}

function execute(input: Input, { nodes, scenes, schedules, actor }: Context, fields: AuditFields) {
  if ('json' in input) {
    const config = parseScheduleConfigJson(Buffer.from(input.json));
    fields['address'] = config.address;
    if ('requestId' in input) {
      const { requestId, expectedCandidateVersionId } = input;
      Object.assign(fields, { requestId, expectedCandidateVersionId });
      return applySchedule(config, nodes, scenes, {
        actor: actor.id,
        guard: { requestId, expectedCandidateVersionId },
      });
    }
    return previewSchedule(config, input.at ?? new Date().toISOString(), nodes, scenes);
  }
  const { address, versionId } = input;
  Object.assign(fields, { address, versionId });
  if (!('expectedActiveVersionId' in input)) return schedules.enable(address, versionId);
  fields['expectedActiveVersionId'] = input.expectedActiveVersionId;
  return schedules.disable(address, input, input.expectedActiveVersionId).then((result) => {
    fields['sceneId'] = input.sceneId;
    return result;
  });
}

function errorCode(error: unknown): keyof typeof errors {
  if (error instanceof NodeWriteError) return error.code;
  if (error instanceof SceneUnavailable || error instanceof DisplayUnavailable) return 'unavailable';
  if (error instanceof ScheduleValidationBusy) return 'busy';
  const invalid = [
    z.ZodError,
    InvalidSchedule,
    SceneFrameTooLarge,
    WeatherConfigurationError,
    YoutubeConfigurationError,
  ];
  return invalid.some((kind) => error instanceof kind) ? 'invalid_spec' : 'internal';
}
