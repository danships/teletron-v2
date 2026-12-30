import { createServer } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { createWebhookHandler } from './webhook-handler.js';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const dispatch = vi.fn();
  const handler = createWebhookHandler(
    [{ id: 'door', type: 'door.open', category: 'home', secret: 'fixture-secret' }],
    dispatch,
    () => {}
  );
  const server = createServer(handler.request);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  close = async () => {
    await handler.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing address');
  const post = (body: string, options: { path?: string; token?: string; method?: string; media?: string } = {}) =>
    fetch(`http://127.0.0.1:${address.port}${options.path ?? '/webhooks/door'}`, {
      method: options.method ?? 'POST',
      headers: {
        authorization: `Bearer ${options.token ?? 'fixture-secret'}`,
        'content-type': options.media ?? 'application/json',
      },
      ...(options.method === 'GET' ? {} : { body }),
    });
  const status = async (...arguments_: Parameters<typeof post>) => {
    const response = await post(...arguments_);
    return response.status;
  };
  return { handler, dispatch, status };
}

it('caches a normalized event before dispatch and admits each retry', async () => {
  const { handler, dispatch, status } = await setup();
  dispatch.mockImplementation((event: { origin: string; value: number }) =>
    expect(handler.latest.get(event.origin)).toBe(event.value)
  );
  expect(await status('{"value":42}')).toBe(202);
  expect(await status('{"value":42}')).toBe(202);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'door.open', category: 'home', origin: 'door', value: 42 });
  expect(dispatch.mock.calls[0]?.[0].id).not.toBe(dispatch.mock.calls[1]?.[0].id);
});

it('rejects invalid requests without changing event or source state', async () => {
  const { handler, dispatch, status } = await setup();
  expect(await status('{}', { token: 'bad' })).toBe(401);
  expect(await status('{}', { path: '/webhooks/missing' })).toBe(401);
  expect(await status('', { method: 'GET' })).toBe(405);
  expect(await status('{}', { media: 'text/plain' })).toBe(415);
  expect(await status('x'.repeat(1025))).toBe(413);
  expect(await status('{"value":1,"extra":2}')).toBe(400);
  expect(await status('broken')).toBe(400);
  expect(dispatch).not.toHaveBeenCalled();
  expect(handler.latest.size).toBe(0);
});

it('throttles each hook without dispatching the rejected request', async () => {
  const { dispatch, status } = await setup();
  for (let index = 0; index < 10; index++) expect(await status('{"value":1}')).toBe(202);
  expect(await status('{"value":2}')).toBe(429);
  expect(dispatch).toHaveBeenCalledTimes(10);
});

it('finishes an in-flight request with 429 when shutdown starts', async () => {
  const { request } = await import('node:http');
  const handler = createWebhookHandler(
    [{ id: 'door', type: 'x', category: 'y', secret: 'token' }],
    () => {},
    () => {}
  );
  const server = createServer(handler.request);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing address');
  const incoming = new Promise<number | undefined>((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port: address.port,
        path: '/webhooks/door',
        method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json', 'content-length': '11' },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    outgoing.on('error', reject);
    outgoing.write('{"value":');
    server.once('request', () => {
      const closing = handler.close();
      outgoing.end('1}');
      void closing;
    });
  });
  expect(await incoming).toBe(429);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

it('keeps the 413 response when a chunked body overflows during shutdown', async () => {
  const { request } = await import('node:http');
  const handler = createWebhookHandler(
    [{ id: 'door', type: 'x', category: 'y', secret: 'token' }],
    () => {},
    () => {}
  );
  const server = createServer();
  let closing: Promise<void> | undefined;
  const statuses: number[] = [];
  server.on('request', (incoming, response) => {
    const writeHead = response.writeHead.bind(response);
    vi.spyOn(response, 'writeHead').mockImplementation((status, ...arguments_) => {
      statuses.push(status);
      return writeHead(status, ...arguments_);
    });
    handler.request(incoming, response);
    closing = handler.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing address');
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port: address.port,
        path: '/webhooks/door',
        method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    outgoing.on('error', reject);
    outgoing.end('x'.repeat(1025));
  });
  await closing;
  expect(status).toBe(413);
  expect(statuses).toEqual([413]);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
