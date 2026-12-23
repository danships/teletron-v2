import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { fixture, request } from '../sessions/session.fixture.js';
import { createSessionServer } from '../sessions/websocket-server.js';
import type { McpOptions } from './http-handler.js';
import * as messages from './serve-message.js';

const host = 'mcp.fixture.test';
const token = 'disposable-agent-token';
const media = 'application/json, text/event-stream';
const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
const getAgent = vi.fn<McpOptions['authenticate']>();
let server: Awaited<ReturnType<typeof fixture>> | undefined;

async function start(enabled = true, useActualHost = false) {
  getAgent.mockReset().mockImplementation(async (bearer) => (bearer === token ? { agent_id: 'fixture' } : undefined));
  const mcp = { host, authenticate: getAgent };
  server = await fixture([], undefined, enabled ? mcp : false);
  if (useActualHost) mcp.host = new URL(server.url).host;
  return server;
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

it('initializes at 2025-11-25 and provides stateless JSON discovery and ping', async () => {
  const f = await start(true, true);
  const statuses: number[] = [];
  const transport = new StreamableHTTPClientTransport(new URL(f.url + '/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === 'POST') statuses.push(response.status);
      return response;
    },
  });
  const client = new Client({ name: 'fixture', version: '1' });
  try {
    await client.connect(transport);
    expect(transport.protocolVersion).toBe('2025-11-25');
    expect(transport.sessionId).toBeUndefined();
    expect(await client.ping()).toEqual({});
    const discovery = await client.listTools();
    expect(discovery.tools.map(({ name }) => name)).toEqual([
      'v1_nodes_list',
      'v1_node_create',
      'v1_node_issue_token',
      'v1_node_revoke',
      'v1_scene_preview',
      'v1_scene_stage',
      'v1_scene_apply',
      'v1_display_status',
      'v1_scene_find',
      'v1_scene_history',
      'v1_scene_get',
      'v1_scene_rollback',
      'v1_schedule_preview',
      'v1_schedule_apply',
      'v1_schedule_enable',
      'v1_schedule_disable',
      'v1_schedule_history',
      'v1_schedule_get',
      'v1_schedule_rollback',
    ]);
    expect(statuses).toEqual([200, 202, 200, 200]);
  } finally {
    await client.close();
  }
});

async function post(
  options: {
    path?: string;
    headers?: Record<string, string>;
    method?: string;
    body?: string;
    chunked?: boolean;
    signal?: AbortSignal;
  } = {}
) {
  const url = new URL(options.path ?? '/mcp', server?.url);
  const method = options.method ?? 'POST';
  return new Promise<{ status: number | undefined; headers: Record<string, unknown>; body: string }>(
    (resolve, reject) => {
      const outgoing = httpRequest(
        url,
        {
          method,
          signal: options.signal,
          headers: {
            host,
            authorization: `Bearer ${token}`,
            accept: media,
            'content-type': 'application/json',
            ...options.headers,
          },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8').on('data', (chunk: string) => {
            body += chunk;
          });
          response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
        }
      );
      outgoing.on('error', reject);
      if (options.headers?.['expect'] === '100-continue') {
        outgoing.flushHeaders();
      } else {
        if (options.chunked) outgoing.write(options.body ?? '');
        outgoing.end(method === 'POST' && !options.chunked ? (options.body ?? ping) : undefined);
      }
    }
  );
}

it.each([
  ['wrong host', { headers: { host: 'different.test', 'x-forwarded-host': host } }, 403],
  ['Origin', { headers: { origin: 'https://mcp.fixture.test' } }, 403],
  ['query', { path: '/mcp?test=true' }, 404],
  ['other path', { path: '/mcp/' }, 404],
  ['missing credentials', { headers: { authorization: '' } }, 401],
  ['ambiguous credentials', { headers: { authorization: `Bearer ${token}, Bearer ${token}` } }, 401],
  ['GET', { method: 'GET' }, 405],
  ['DELETE', { method: 'DELETE' }, 405],
  ['media', { headers: { 'content-type': 'text/plain' } }, 415],
  ['Accept', { headers: { accept: 'application/json' } }, 406],
  ['protocol version', { headers: { 'mcp-protocol-version': 'unknown-version' } }, 400],
  ['invalid JSON', { body: '{' }, 400],
  ['invalid JSON-RPC', { body: '{}' }, 400],
  ['batch', { body: `[${ping}]` }, 400],
  ['oversized declared body', { headers: { expect: '100-continue', 'content-length': '1048577' } }, 413],
  ['oversized chunked body', { body: ' '.repeat(1_048_577), chunked: true }, 413],
] as const)('rejects %s', async (_label, options, status) => {
  await start();
  const response = await post(options);
  expect(response.status).toBe(status);
});

it('fails closed during auth errors and rejects node credentials before parsing', async () => {
  const f = await start();
  const denied = await post({ headers: { authorization: `Bearer ${f.credential.token}` }, body: '{' });
  expect(denied.status).toBe(401);
  expect(denied.headers).toMatchObject({ 'cache-control': 'no-store', 'www-authenticate': 'Bearer' });
  getAgent.mockRejectedValueOnce(new Error('private database details'));
  expect(await post()).toMatchObject({ status: 401, body: '' });
  const socket = await f.connect();
  const hello = f.hello();
  const closed = once(socket, 'close');
  socket.send(JSON.stringify({ ...hello, body: { ...hello.body, token } }));
  const [code] = await closed;
  expect(code).toBe(4002);
});

it('holds a disconnected request’s admission slot until its credential lookup settles', async () => {
  const f = await start();
  const auth = new EventTarget();
  const entered = once(auth, 'entered');
  const release = once(auth, 'release').then(() => undefined);
  const disconnectedLookup = deferred<{ agent_id: string }>();
  getAgent.mockImplementation(() => {
    if (getAgent.mock.calls.length === 16) auth.dispatchEvent(new Event('entered'));
    return release;
  });
  getAgent.mockImplementationOnce(() => disconnectedLookup.promise);
  const client = new AbortController();
  const received = once(f.http, 'request');
  const disconnected = post({ signal: client.signal }).catch(() => undefined);
  const [, response] = await received;
  const closed = once(response, 'close');
  const pending = Array.from({ length: 15 }, () => post().catch(() => undefined));
  try {
    await entered;
    expect(await post()).toMatchObject({ status: 503 });
    expect(getAgent).toHaveBeenCalledTimes(16);
    client.abort();
    await closed;
    getAgent.mockResolvedValueOnce({ agent_id: 'fixture' });
    expect(await post()).toMatchObject({ status: 503 });
    expect(getAgent).toHaveBeenCalledTimes(16);
    disconnectedLookup.resolve({ agent_id: 'late' });
    expect(await post()).toMatchObject({ status: 200 });
    expect(f.log.mock.calls.filter(([entry]) => entry['event'] === 'mcp-request')).toHaveLength(1);
  } finally {
    disconnectedLookup.resolve({ agent_id: 'late' });
    auth.dispatchEvent(new Event('release'));
    await Promise.all([disconnected, ...pending]);
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

it('cancels auth on shutdown and drains work that was already admitted', async () => {
  const f = await start();
  const admitted = deferred<void>();
  const operation = deferred<void>();
  const serve = vi.spyOn(messages, 'serveMessage').mockImplementation(async (_request, response) => {
    admitted.resolve();
    await operation.promise;
    response.writeHead(200).end();
  });
  const running = post();
  await admitted.promise;
  const authenticating = deferred<void>();
  const auth = deferred<{ agent_id: string }>();
  getAgent.mockImplementationOnce(() => {
    authenticating.resolve();
    return auth.promise;
  });
  const waiting = post().catch(() => undefined);
  await authenticating.promise;
  const closed = vi.fn();
  const shutdown = f.close().then(closed);
  server = undefined;
  try {
    expect(await waiting).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
    operation.resolve();
    expect(await running).toMatchObject({ status: 200 });
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
    auth.resolve({ agent_id: 'late' });
    await auth.promise;
    expect(serve).toHaveBeenCalledOnce();
  } finally {
    operation.resolve();
    auth.resolve({ agent_id: 'late' });
    await shutdown;
    serve.mockRestore();
  }
});

it.each([undefined, '2025-03-26', '2025-06-18'])('supports ping with subsequent revision %s', async (version) => {
  await start();
  const response = await post(version === undefined ? {} : { headers: { 'mcp-protocol-version': version } });
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  expect(response.headers).not.toHaveProperty('mcp-session-id');
});

it('releases the IPv4 listener when the IPv6 bind fails', async () => {
  const f = await start();
  const occupied = createServer().listen(0, '::1');
  await once(occupied, 'listening');
  const port = (occupied.address() as { port: number }).port;
  const rejected = createSessionServer(f.nodes, { mcp: { host, authenticate: getAgent } });
  try {
    await expect(rejected.listen(port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(rejected.http.listening).toBe(false);
  } finally {
    await rejected.close();
    await new Promise<void>((resolve) => occupied.close(() => resolve()));
  }
});

it.each([false, true])('preserves authenticated IPv4 and IPv6 node upgrades with MCP enabled=%s', async (enabled) => {
  const f = await start(enabled);
  const mcp = await post();
  expect(mcp.status).toBe(enabled ? 200 : 404);
  for (const address of ['127.0.0.1', '[::1]']) {
    const socket = new WebSocket(`ws://${address}:${new URL(f.url).port}/ws`);
    await once(socket, 'open');
    const reply = await request(socket, f.hello());
    expect(reply.type).toBe('welcome');
    socket.close();
  }
  const response = await fetch(f.url.replace('127.0.0.1', '[::1]') + '/mcp');
  expect(response.status).toBe(404);
});
