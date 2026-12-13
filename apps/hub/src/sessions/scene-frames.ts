import type { DisplaySceneSetBody, ResumeState } from '@teletron/protocol';
import { supportsSceneCompletion } from '@teletron/protocol';
import { envelope } from './envelope.js';

export function sendScene(
  send: (message: unknown, options?: { checkOnly: boolean }) => void,
  options: { limit: number; protocol: string; resume?: ResumeState | undefined },
  scene: DisplaySceneSetBody,
  data: NonNullable<DisplaySceneSetBody['data']>
) {
  const { limit, resume } = options;
  const { completionModuleId, ...legacy } = scene;
  const compatible: DisplaySceneSetBody = supportsSceneCompletion(options.protocol)
    ? { ...legacy, completionModuleId }
    : legacy;
  const sameRevision = resume?.sceneRev === scene.sceneRev;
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
function newer(snapshot: NonNullable<DisplaySceneSetBody['data']>[number], resume?: ResumeState) {
  const previous = resume?.dataRevisions.find((item) => item.moduleId === snapshot.moduleId);
  return (
    !previous || previous.generation !== snapshot.dataRev.generation || previous.sequence < snapshot.dataRev.sequence
  );
}
