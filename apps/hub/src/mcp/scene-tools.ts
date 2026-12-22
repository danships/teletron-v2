import { capabilityAddressSchema } from '@teletron/protocol';
import { z } from 'zod';
import { WeatherConfigurationError } from '../config/weather.js';
import { YoutubeConfigurationError } from '../config/youtube.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { sceneCommand } from '../scenes/scene-command.js';
import {
  DisplayUnavailable,
  SceneFrameTooLarge,
  SceneWriteUncertain,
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
  unavailable: 'Display unavailable',
  conflict: 'Display is scheduled or its revision has changed. Reread display status.',
  outcome_unknown:
    'Scene write outcome unknown. Display status may help inspect the assignment. Stop if you cannot establish the original outcome. A newly observed revision does not authorize retrying the original write.',
  internal: 'Scene operation failed',
};
const stageOutcomeUnknown =
  'Scene stage outcome unknown. Verify the saved content by name and version when the S3-PR5 scene history tools are available. Stop if you cannot establish the original outcome.';

export function isSceneTool(name: string): name is SceneTool {
  return Object.hasOwn(definitions, name);
}

export async function callSceneTool(name: SceneTool, input: unknown, context: Context) {
  const parsed = definitions[name][1].safeParse(input);
  const { actor } = context;
  const { data } = parsed;
  const target =
    data && ('address' in data ? { address: data.address } : { nodeId: data.nodeId, instance: data.instance });
  const audit = (outcome: string, fields?: Record<string, string>) =>
    actor.log({ event: 'mcp-scene-tool', agentId: actor.id, operation: name, outcome, ...target, ...fields });
  try {
    if (!parsed.success) throw parsed.error;
    const value = await executeSceneTool(name, parsed.data, context);
    audit(
      'success',
      'address' in value ? { address: value.address } : { sceneId: value.sceneId, versionId: value.versionId }
    );
    return toolResult(value, false);
  } catch (error) {
    const code = errorCode(error);
    audit(code);
    const message = code === 'outcome_unknown' && name === 'v1_scene_stage' ? stageOutcomeUnknown : errors[code];
    return toolResult({ code, message }, true);
  }
}

type ToolInput = z.infer<(typeof definitions)[SceneTool][1]>;

async function executeSceneTool(name: SceneTool, input: ToolInput, context: Context) {
  const { scenes, actor } = context;
  if ('address' in input) return displayStatus(input.address, context);
  if ('expectedRevision' in input) {
    const result = await scenes.applyScene(input, { actor: actor.id, expectedRevision: input.expectedRevision });
    return { sceneId: result.scene_id, versionId: result.scene_version_id, revision: result.revision };
  }
  return name === 'v1_scene_preview' ? scenes.preview(input) : scenes.stageScene(input, actor.id);
}

function displayStatus(address: string, { nodes, registry, scenes }: Context) {
  return nodes.run(async () => {
    const { node, instance } = await scenes.scheduleDisplay(address);
    const assignment = node.assignments?.find((item) => item.instance === instance);
    const schedule = node.schedules?.find((item) => item.instance === instance);
    const token = node.tokens.find(({ revoked_at }) => revoked_at === null)!;
    return {
      address,
      ready: Boolean(registry.readyDisplay(node.node_id, address, token.id)),
      assignment: assignment
        ? { sceneId: assignment.scene_id, versionId: assignment.scene_version_id, revision: assignment.revision }
        : null,
      candidateVersionId: schedule?.candidate_version_id,
      activeVersionId: schedule?.active_version_id,
    };
  });
}

function errorCode(error: unknown): keyof typeof errors {
  if (error instanceof DisplayUnavailable) return 'unavailable';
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
