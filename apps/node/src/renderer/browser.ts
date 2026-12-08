import { renderScene } from './scene-renderer.js';
import type { RenderState } from './render-state.js';

const root = document.querySelector('main');
if (!root) throw new Error('Missing renderer root');
let stop: () => void = () => undefined;
const events = new EventSource('/events');
events.addEventListener('state', (event) => {
  try {
    const state: unknown = JSON.parse((event as MessageEvent<string>).data);
    if (
      typeof state !== 'object' ||
      state === null ||
      !('type' in state) ||
      state.type !== 'complete' ||
      !('revision' in state) ||
      typeof state.revision !== 'number' ||
      !('offline' in state) ||
      typeof state.offline !== 'boolean'
    )
      return;
    const next = document.createElement('main');
    const nextStop = renderScene(next, state as RenderState);
    stop();
    root.replaceChildren(...next.childNodes);
    stop = nextStop;
  } catch {
    // Keep the last complete view until the next state arrives.
  }
});
