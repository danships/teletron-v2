import type { DisplaySceneSetBody } from '@teletron/protocol';

export type RenderCompletion = { token: string; moduleId: string };
export type RenderState = {
  type: 'complete';
  revision: number;
  offline: boolean;
  display?: DisplaySceneSetBody;
  completion?: RenderCompletion | undefined;
};

export function createRenderState() {
  let state: RenderState = { type: 'complete', revision: 0, offline: true };
  const listeners = new Set<(value: RenderState) => void>();
  function publish(next: Omit<RenderState, 'revision'>) {
    state = { ...next, revision: state.revision + 1 };
    for (const listener of listeners) listener(state);
  }
  return {
    current: () => state,
    update: (display: DisplaySceneSetBody, completion?: RenderCompletion) => publish({ ...state, display, completion }),
    ready: (ready: boolean, completion?: RenderCompletion) => publish({ ...state, offline: !ready, completion }),
    subscribe: (listener: (value: RenderState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
