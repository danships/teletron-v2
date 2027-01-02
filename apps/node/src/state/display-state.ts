import type { DisplayDataUpdateBody, DisplaySceneSetBody, ResumeState } from '@teletron/protocol';

export function resumeState(state?: DisplaySceneSetBody): ResumeState {
  return {
    sceneRev: state?.sceneRev ?? null,
    dataRevisions: state?.data?.map(({ moduleId, dataRev }) => ({ moduleId, ...dataRev })) ?? [],
  };
}

export function applyScene(
  state: DisplaySceneSetBody | undefined,
  next: DisplaySceneSetBody,
  generation: string,
  allowEqual = false
) {
  if (state && (next.sceneRev < state.sceneRev || (next.sceneRev === state.sceneRev && !allowEqual))) return;
  return { ...next, data: reconcileData(state, next, generation) };
}

function reconcileData(state: DisplaySceneSetBody | undefined, next: DisplaySceneSetBody, generation: string) {
  const cached = state?.sceneRev === next.sceneRev ? (state.data ?? []) : [];
  const data = cached.filter((item) => {
    const before = state?.scene.modules.find((module) => module.id === item.moduleId);
    const after = next.scene.modules.find((module) => module.id === item.moduleId);
    // Pull-source data can remain visible during a restart; webhook values reset with the hub.
    return (
      before?.source &&
      before.source === after?.source &&
      (item.dataRev.generation === generation || !before.source.startsWith('webhook.'))
    );
  });
  for (const item of next.data ?? []) {
    if (item.dataRev.generation !== generation) continue;
    const index = data.findIndex((previous) => previous.moduleId === item.moduleId);
    if (index === -1) data.push(item);
    else if (data[index]!.dataRev.generation !== generation || data[index]!.dataRev.sequence < item.dataRev.sequence)
      data[index] = item;
  }
  return data;
}

export function applyData(state: DisplaySceneSetBody | undefined, next: DisplayDataUpdateBody, generation: string) {
  const { sceneRev, moduleId, dataRev, data } = next;
  if (dataRev.generation !== generation) return;
  if (!state || sceneRev !== state.sceneRev) return 'resync';
  if (!state.scene.modules.some((module) => module.id === moduleId && module.mode !== 'local')) return 'resync';
  const previous = state.data?.find((item) => item.moduleId === moduleId);
  if (previous?.dataRev.generation === generation && previous.dataRev.sequence >= dataRev.sequence) return;
  return {
    ...state,
    data: [...(state.data ?? []).filter((item) => item.moduleId !== moduleId), { moduleId, dataRev, data }],
  };
}
