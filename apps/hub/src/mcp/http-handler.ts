import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Log } from '../sessions/session-registry.js';
import { readBody, rejectRequest } from './http-body.js';
import { serveMessage } from './serve-message.js';

const admissionLimit = 16;
const jsonMedia = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

export type McpOptions = {
  host: string;
  authenticate: (token: string) => Promise<{ agent_id: string } | undefined>;
};

function readBearer(request: IncomingMessage) {
  const values = request.headersDistinct['authorization'];
  const [authorization] = values ?? [];
  if (!authorization || values?.length !== 1) return;
  return /^Bearer ([\w-]+)$/i.exec(authorization)?.[1];
}

function validateHeaders(request: IncomingMessage, host: string) {
  if (request.headersDistinct['host']?.length !== 1 || request.headers.host !== host) return 403;
  if (request.headers.origin !== undefined) return 403;
  return undefined;
}

export function createMcpHandler(options: McpOptions, log: Log) {
  const incomplete = new Map<IncomingMessage, () => void>();
  const active = new Set<Promise<void>>();
  let stopping = false;

  async function handle(request: IncomingMessage, response: ServerResponse, cancelled: Promise<void>) {
    const bearer = readBearer(request);
    const agent = bearer && (await Promise.race([options.authenticate(bearer).catch(() => undefined), cancelled]));
    if (stopping || response.destroyed) return;
    if (!agent) return rejectRequest(response, 401, { 'www-authenticate': 'Bearer' });
    if (request.method !== 'POST') return rejectRequest(response, 405, { allow: 'POST' });
    if (!hasJsonMedia(request)) return rejectRequest(response, 415);
    const body = await readBody(request, response);
    if (!body || stopping || response.destroyed) return;
    incomplete.delete(request);
    await serveMessage(request, response, body, { id: agent.agent_id, log });
  }

  return {
    request: (request: IncomingMessage, response: ServerResponse) => {
      if (request.url !== '/mcp') return rejectRequest(response, 404);
      response.setHeader('cache-control', 'no-store');
      const rejection = validateHeaders(request, options.host);
      if (rejection) return rejectRequest(response, rejection);
      if (stopping || active.size >= admissionLimit) return rejectRequest(response, 503);
      let cancel!: () => void;
      const cancelled = new Promise<void>((resolve) => {
        cancel = resolve;
      });
      incomplete.set(request, cancel);
      response.once('close', cancel);
      const task = handle(request, response, cancelled)
        .catch(() => rejectRequest(response, 500))
        .finally(() => {
          response.off('close', cancel);
          incomplete.delete(request);
          active.delete(task);
        });
      active.add(task);
    },
    close: async () => {
      stopping = true;
      for (const [request, cancel] of incomplete) {
        cancel();
        request.destroy();
      }
      await Promise.all(active);
    },
  };
}

function hasJsonMedia(request: IncomingMessage) {
  const encoding = request.headers['content-encoding'];
  return (
    jsonMedia.test(request.headers['content-type'] ?? '') &&
    (encoding === undefined || encoding.toLowerCase() === 'identity')
  );
}
