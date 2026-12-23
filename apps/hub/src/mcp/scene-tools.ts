import { capabilityAddressSchema } from '@teletron/protocol';
import { z } from 'zod';
import { WeatherConfigurationError } from '../config/weather.js';
import { YoutubeConfigurationError } from '../config/youtube.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { sceneCommand } from '../scenes/scene-command.js';
import {
  SceneUnavailable,
  SceneWriteUncertain,
  sceneGetSchema,
  sceneHistorySchema,
  sceneRollbackSchema,
} from '../scenes/scene-history.js';
import {
  DisplayUnavailable,
  SceneFrameTooLarge,
  ScheduledDisplayConflict,
  StaleSceneRevision,
  type SceneRepository,
} from '../scenes/scene-repository.js';
import type { Log, SessionRegistry } from '../sessions/session-registry.js';
import { toolResult } from './tool-result.js';

export const sceneApplySchema = sceneCommand.extend({ expectedRevision: z.int().nonnegative() });
export const displayStatusSchema = z.strictObject({ address: capabilityAddressSchema });
const definitions = {
  v1_scene_preview: ['Validate and preview the layout for a granted display.', sceneCommand, true],
  v1_scene_stage: ['Save a scene version for later use.', sceneCommand, false],
  v1_scene_apply: ['Assign a scene to a static display at its current revision.', sceneApplySchema, false],
  v1_display_status: ['Inspect a granted display and its current assignment revision.', displayStatusSchema, true],
  v1_scene_find: ['Find a retained scene by name.', sceneCommand.pick({ name: true }), true],
  v1_scene_history: ['List retained version metadata newest first.', sceneHistorySchema, true],
  v1_scene_get: ['Read one retained scene version and its metadata.', sceneGetSchema, true],
  v1_scene_rollback: ['Copy a retained scene version and assign it to a static display.', sceneRollbackSchema, false],
} as const;
export const sceneTools = Object.entries(definitions).map(([name, [description, schema, readOnlyHint]]) => ({
  name,
  description,
  inputSchema: { ...z.toJSONSchema(schema, { io: 'input', reused: 'ref' }), type: 'object' as const },
  annotations: { readOnlyHint },
}));

type SceneTool = keyof typeof definitions;
type Context = {
  nodes: NodeRepository;
  registry: SessionRegistry;
  scenes: SceneRepository;
  actor: { id: string; log: Log };
};
const errors = {
  invalid_spec: 'Invalid scene or tool arguments',
  unavailable: 'Display, scene, retained version or history cursor unavailable',
  conflict: 'Display is scheduled or its revision has changed. Reread display status.',
  outcome_unknown:
    'Scene write outcome unknown. Verify staged content with scene find, history and get. For an assignment write, inspect display status and scene history. Replay a rollback only with its original arguments.',
  internal: 'Scene operation failed',
};

export function isSceneTool(name: string): name is SceneTool {
  return Object.hasOwn(definitions, name);
}

export async function callSceneTool(name: SceneTool, input: unknown, context: Context) {
  const parsed = definitions[name][1].safeParse(input);
  const { actor } = context;
  const target = auditTarget(parsed.data);
  const audit = (outcome: string, fields?: Record<string, string>) =>
    actor.log({ event: 'mcp-scene-tool', agentId: actor.id, operation: name, outcome, ...target, ...fields });
  try {
    if (!parsed.success) throw parsed.error;
    const value = await executeSceneTool(name, parsed.data, context);
    audit('success', {
      ...('address' in value ? { address: value.address } : {}),
      ...('sceneId' in value ? { sceneId: value.sceneId } : {}),
      ...('versionId' in value ? { versionId: value.versionId } : {}),
    });
    return toolResult(value, false);
  } catch (error) {
    const code = errorCode(error);
    audit(code);
    return toolResult({ code, message: errors[code] }, true);
  }
}

type ToolInput = z.infer<(typeof definitions)[SceneTool][1]>;

function auditTarget(data: ToolInput | undefined) {
  if (!data) return {};
  return {
    ...('address' in data ? { address: data.address } : {}),
    ...('nodeId' in data ? { nodeId: data.nodeId, instance: data.instance } : {}),
    ...('sceneId' in data ? { sceneId: data.sceneId } : {}),
  };
}

async function executeSceneTool(name: SceneTool, input: ToolInput, context: Context) {
  const { scenes, actor } = context;
  if ('sceneId' in input) {
    if ('address' in input) return scenes.rollback(input, actor.id);
    if ('versionId' in input) return scenes.getVersion(input.sceneId, input.versionId);
    return scenes.history(input);
  }
  if ('address' in input) return displayStatus(input.address, context);
  if (!('nodeId' in input)) return scenes.findRetainedScene(input.name);
  if ('expectedRevision' in input) {
    const result = await scenes.applyScene(input, { actor: actor.id, expectedRevision: input.expectedRevision });
    return { sceneId: result.scene_id, versionId: result.scene_version_id, revision: result.revision };
  }
  return name === 'v1_scene_preview' ? scenes.preview(input) : scenes.stageScene(input, actor.id);
}

function displayStatus(address: string, { nodes, registry, scenes, actor }: Context) {
  return nodes.run(async () => {
    const { node, current: assignment, schedule } = await scenes.scheduleDisplay(address);
    const candidate = schedule?.versions.find(({ id }) => id === schedule.candidate_version_id);
    const token = node.tokens.find(({ revoked_at }) => revoked_at === null)!;
    return {
      address,
      ready: Boolean(registry.readyDisplay(node.node_id, address, token.id)),
      assignment: assignment
        ? { sceneId: assignment.scene_id, versionId: assignment.scene_version_id, revision: assignment.revision }
        : null,
      candidateVersionId: schedule?.candidate_version_id,
      candidateSaveRequestId: candidate?.actor === actor.id ? candidate.save_request_id : undefined,
      activeVersionId: schedule?.active_version_id,
    };
  });
}

function errorCode(error: unknown): keyof typeof errors {
  if (error instanceof DisplayUnavailable || error instanceof SceneUnavailable) return 'unavailable';
  if (error instanceof ScheduledDisplayConflict || error instanceof StaleSceneRevision) return 'conflict';
  if (error instanceof SceneWriteUncertain) return 'outcome_unknown';
  if (
    error instanceof z.ZodError ||
    error instanceof SceneFrameTooLarge ||
    error instanceof WeatherConfigurationError ||
    error instanceof YoutubeConfigurationError
  )
    return 'invalid_spec';
  return 'internal';
}
