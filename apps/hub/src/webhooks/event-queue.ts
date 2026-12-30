import { randomUUID } from 'node:crypto';
import type { Hook, WebhookEvent } from './webhook-types.js';

export function eventQueue(dispatch: (event: WebhookEvent) => void) {
  const latest = new Map<string, number>();
  const queue: WebhookEvent[] = [];
  function drain() {
    for (const event of queue.splice(0)) dispatch(event);
  }
  return {
    latest,
    drain,
    admit(hook: Hook, value: number) {
      if (queue.length >= 64) return false;
      const event = {
        id: randomUUID(),
        type: hook.type,
        category: hook.category,
        receivedAt: new Date().toISOString(),
        origin: hook.id,
        value,
      };
      latest.set(hook.id, value);
      queue.push(event);
      queueMicrotask(drain);
      return true;
    },
  };
}
