import type { DisplaySceneSetBody, ResumeState } from '@teletron/protocol';
import { envelope } from './envelope.js';

export function sendScene(
  send: (message: unknown, options?: { checkOnly: boolean }) => void,
  options: { limit: number; resume?: ResumeState | undefined },
  scene: DisplaySceneSetBody,
  data: NonNullable<DisplaySceneSetBody['data']>
) {
  const { limit, resume } = options;
  const checkOnly = resume?.sceneRev === scene.sceneRev;
  const combined = envelope('display.scene.set', { ...scene, data });
  const inline = !checkOnly && Buffer.byteLength(JSON.stringify(combined)) <= limit;
  send(inline ? combined : envelope('display.scene.set', scene), { checkOnly });
  if (inline) return;
  for (const snapshot of data) {
    if (checkOnly && !newer(snapshot, resume)) continue;
    send(envelope('display.data.update', { address: scene.address, sceneRev: scene.sceneRev, ...snapshot }));
  }
}
function newer(snapshot: NonNullable<DisplaySceneSetBody['data']>[number], resume?: ResumeState) {
  const previous = resume?.dataRevisions.find((item) => item.moduleId === snapshot.moduleId);
  return (
    !previous || previous.generation !== snapshot.dataRev.generation || previous.sequence < snapshot.dataRev.sequence
  );
}
