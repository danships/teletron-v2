import { renderScene } from './scene-renderer.js';
import type { RenderState } from './render-state.js';

const root = document.querySelector('main');
if (!root) throw new Error('Missing renderer root');
let stop: () => void = () => undefined;
let countdown: { token: string; deadlineMs: number; sent?: boolean } | undefined;

function countdownFor(state: RenderState) {
  const token = state.offline ? undefined : state.completion?.token;
  if (token !== countdown?.token) countdown = token ? { token, deadlineMs: Date.now() + 5000 } : undefined;
  const active = countdown;
  if (!active) return undefined;
  return {
    deadlineMs: active.deadlineMs,
    complete: () => {
      if (countdown !== active || active.sent) return;
      active.sent = true;
      void fetch('/done', { method: 'POST', headers: { 'X-Teletron-Completion': active.token } }).catch(
        () => undefined
      );
    },
  };
}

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
    const renderState = state as RenderState;
    const next = document.createElement('main');
    const nextStop = renderScene(next, renderState, countdownFor(renderState));
    stop();
    root.replaceChildren(...next.childNodes);
    stop = nextStop;
  } catch {
    // Keep the last complete view until the next state arrives.
  }
});
