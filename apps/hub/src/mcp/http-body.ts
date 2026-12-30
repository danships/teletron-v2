import type { IncomingMessage, ServerResponse } from 'node:http';

const bodyLimit = 1024 * 1024;
const bodyDeadline = 10_000;

export function rejectRequest(response: ServerResponse, status: number, headers = {}) {
  if (!response.destroyed) response.writeHead(status, { connection: 'close', ...headers }).end();
}

export async function readBody(request: IncomingMessage, response: ServerResponse, limit = bodyLimit) {
  if (Number(request.headers['content-length']) > limit) {
    rejectRequest(response, 413);
    return;
  }
  if (request.headers.expect?.toLowerCase() === '100-continue') response.writeContinue();
  const timer = setTimeout(() => request.destroy(), bodyDeadline);
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      length += chunk.length;
      if (length > limit) {
        rejectRequest(response, 413);
        return;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  } finally {
    clearTimeout(timer);
  }
}
