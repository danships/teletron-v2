import type { DisplaySceneSetBody } from '@teletron/protocol';

export type RenderState = { type: 'complete'; revision: number; offline: boolean; display?: DisplaySceneSetBody };

export function createRenderState() {
  let state: RenderState = { type: 'complete', revision: 0, offline: true };
  const listeners = new Set<(value: RenderState) => void>();
  function publish(next: Omit<RenderState, 'revision'>) {
    state = { ...next, revision: state.revision + 1 };
    for (const listener of listeners) listener(state);
  }
  return {
    current: () => state,
    update: (display: DisplaySceneSetBody) => publish({ ...state, display }),
    ready: (ready: boolean) => publish({ ...state, offline: !ready }),
    subscribe: (listener: (value: RenderState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
