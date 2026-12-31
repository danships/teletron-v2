import type { DisplaySceneSetBody, ResumeState } from '@teletron/protocol';
import { displaySceneSetBodySchema, supportsSceneCompletion } from '@teletron/protocol';
import { envelope } from './envelope.js';

export function sendScene(
  send: (message: unknown, options?: { checkOnly: boolean }) => void,
  options: { limit: number; protocol: string; resume?: ResumeState | undefined },
  scene: DisplaySceneSetBody,
  data: NonNullable<DisplaySceneSetBody['data']>
) {
  const { limit, resume } = options;
  const compatible = projectScene(scene, options.protocol);
  data = compatibleData(data, compatible);
  const sameRevision = resume?.sceneRev === scene.sceneRev && !hasWebhook(scene);
  const checkOnly = sameRevision && compatible.completionModuleId === undefined;
  const combined = envelope('display.scene.set', { ...compatible, data });
  const inline = !sameRevision && Buffer.byteLength(JSON.stringify(combined)) <= limit;
  send(inline ? combined : envelope('display.scene.set', compatible), { checkOnly });
  if (inline) return;
  for (const snapshot of data) {
    if (sameRevision && !newer(snapshot, resume)) continue;
    send(envelope('display.data.update', { address: scene.address, sceneRev: scene.sceneRev, ...snapshot }));
  }
}
function hasWebhook(scene: DisplaySceneSetBody) {
  return scene.scene.modules.some((module) => module.source?.startsWith('webhook.'));
}
function compatibleData(data: NonNullable<DisplaySceneSetBody['data']>, scene: DisplaySceneSetBody) {
  return data.filter((snapshot) =>
    scene.scene.modules.some((module) => module.id === snapshot.moduleId && module.mode !== 'local')
  );
}
function projectScene(scene: DisplaySceneSetBody, protocol: string) {
  const { completionModuleId, ...legacy } = scene;
  const projected = protocol === '1.0' || protocol === '1.1';
  const modules = projected
    ? legacy.scene.modules.map((module) =>
        module.source?.startsWith('webhook.')
          ? {
              id: module.id,
              placement: module.placement,
              mode: 'local' as const,
              component: {
                type: 'text' as const,
                value: { type: 'literal' as const, value: '—' },
                size: 'small' as const,
                weight: 'regular' as const,
                tone: 'muted' as const,
              },
            }
          : module
      )
    : legacy.scene.modules;
  const representation = { ...legacy, scene: { ...legacy.scene, modules } };
  const compatible: DisplaySceneSetBody = supportsSceneCompletion(protocol)
    ? { ...representation, completionModuleId }
    : representation;
  return displaySceneSetBodySchema.parse(compatible);
}
function newer(snapshot: NonNullable<DisplaySceneSetBody['data']>[number], resume?: ResumeState) {
  const previous = resume?.dataRevisions.find((item) => item.moduleId === snapshot.moduleId);
  return (
    !previous || previous.generation !== snapshot.dataRev.generation || previous.sequence < snapshot.dataRev.sequence
  );
}
