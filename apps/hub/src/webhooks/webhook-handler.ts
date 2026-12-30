import type { IncomingMessage, ServerResponse } from 'node:http';
import { readBody, rejectRequest } from '../mcp/http-body.js';
import type { Log } from '../sessions/session-registry.js';
import { createRateLimiter, headerRejection, parseValue } from './webhook-validation.js';
import { eventQueue } from './event-queue.js';

import type { Hook, WebhookEvent } from './webhook-types.js';

export function createWebhookHandler(hooks: Hook[], dispatch: (event: WebhookEvent) => void, log: Log) {
  const queue = eventQueue(dispatch);
  const allow = createRateLimiter();
  const active = new Set<Promise<void>>();

  let occupied = 0;
  let stopping = false;

  async function accept(request: IncomingMessage, response: ServerResponse, hook: Hook) {
    const body = await readBody(request, response, 1024);
    if (response.destroyed) return;
    if (stopping) return rejectRequest(response, 429);
    if (!body) return;
    const value = parseValue(body);
    if (value === undefined) return rejectRequest(response, 400);
    if (!queue.admit(hook, value)) return rejectRequest(response, 429);
    response.writeHead(202, { 'cache-control': 'no-store' }).end();
  }
  async function handle(request: IncomingMessage, response: ServerResponse) {
    const id = /^\/webhooks\/([a-z0-9-]{1,40})$/.exec(request.url ?? '')?.[1];
    const hook = hooks.find((candidate) => candidate.id === id);
    const status = headerRejection(request, hook?.secret);
    if (status || !hook) return rejectRequest(response, status ?? 401);
    if (stopping || occupied >= 64 || !allow(hook.id)) return rejectRequest(response, 429);
    occupied++;
    try {
      await accept(request, response, hook);
    } finally {
      occupied--;
    }
  }
  return {
    latest: queue.latest,
    request(request: IncomingMessage, response: ServerResponse) {
      const id = /^\/webhooks\/([a-z0-9-]{1,40})$/.exec(request.url ?? '')?.[1] ?? 'invalid';
      response.once('finish', () => log({ event: 'webhook', id, outcome: response.statusCode }));
      const task = handle(request, response)
        .catch(() => rejectRequest(response, 500))
        .finally(() => active.delete(task));
      active.add(task);
    },
    async close() {
      stopping = true;
      await Promise.all(active);
      queue.drain();
    },
  };
}
