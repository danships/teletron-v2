import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import type { createRenderState, RenderState } from './render-state.js';

const shell =
  '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/renderer.css"></head><body><main></main><script type="module" src="/browser.js"></script></body></html>';
const css =
  `body{margin:0;background:#111;color:#fff;font-family:sans-serif}.offline{color:#ffb44c}.grid{display:grid;height:100vh;box-sizing:border-box}.stack{display:flex}.row{flex-direction:row}.column{flex-direction:column}.align-start{align-items:flex-start}.align-center{align-items:center}.align-end{align-items:flex-end}.size-small{font-size:1rem}.size-medium{font-size:1.5rem}.size-large{font-size:2rem}.size-x-large{font-size:3rem}.size-hero{font-size:5rem}.weight-bold{font-weight:bold}.weight-regular{font-weight:normal}.tone-muted{color:#aaa}.tone-accent{color:#80caff}.tone-warning{color:#ffb44c}` +
  ['none', 'small', 'medium', 'large']
    .map((name, index) => `.gap-${name}{gap:${index}rem}.padding-${name}{padding:${index}rem}`)
    .join('') +
  Array.from({ length: 12 }, (_, index) => {
    const n = index + 1;
    return `.rows-${n}{grid-template-rows:repeat(${n},1fr)}.columns-${n}{grid-template-columns:repeat(${n},1fr)}.row-${n}{grid-row-start:${n}}.column-${n}{grid-column-start:${n}}.row-span-${n}{grid-row-end:span ${n}}.column-span-${n}{grid-column-end:span ${n}}`;
  }).join('');

type RenderStore = ReturnType<typeof createRenderState>;

function serveAsset(url: string | undefined, response: ServerResponse) {
  if (url === '/') return void response.writeHead(200, { 'Content-Type': 'text/html' }).end(shell);
  if (url === '/renderer.css') return void response.writeHead(200, { 'Content-Type': 'text/css' }).end(css);
  if (!['/browser.js', '/scene-renderer.js', '/components.js'].includes(url ?? ''))
    return void response.writeHead(404).end();
  const file = new URL(import.meta.url.endsWith('.ts') ? `../../dist/renderer${url}` : `.${url}`, import.meta.url);
  void readFile(file)
    .then((content) => response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(content))
    .catch(() => response.writeHead(500).end());
}

function handleCompletion(
  request: IncomingMessage,
  response: ServerResponse,
  host: string,
  complete: (token: string) => boolean
) {
  if (request.headers.host !== host) response.writeHead(403).end();
  else if (request.method === 'POST' && request.url === '/done') {
    const token = request.headers['x-teletron-completion'];
    const accepted = request.headers.origin === `http://${host}` && typeof token === 'string' && complete(token);
    response.writeHead(accepted ? 204 : 403).end();
  } else return false;
  return true;
}

export async function startRendererServer(
  port: number,
  state: RenderStore,
  host = '127.0.0.1',
  complete?: (token: string) => boolean
) {
  const clients = new Map<ServerResponse, { blocked: boolean; pending?: RenderState }>();
  const event = (value: RenderState) => `event: state\ndata: ${JSON.stringify(value)}\n\n`;
  const unsubscribe = state.subscribe((value) => {
    for (const [client, queue] of clients) {
      if (queue.blocked) queue.pending = value;
      else queue.blocked = !client.write(event(value));
    }
  });
  const server = createServer((request, response) => {
    const localHost = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).host;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'"
    );
    if (complete && host === '127.0.0.1' && handleCompletion(request, response, localHost, complete)) return;
    if (request.method !== 'GET') return void response.writeHead(405).end();
    if (request.url === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      const queue: { blocked: boolean; pending?: RenderState } = { blocked: !response.write(event(state.current())) };
      clients.set(response, queue);
      console.log(`Renderer clients: ${clients.size}`);
      response.on('drain', () => {
        queue.blocked = false;
        if (queue.pending) {
          const next = queue.pending;
          delete queue.pending;
          queue.blocked = !response.write(event(next));
        }
      });
      response.on('close', () => {
        clients.delete(response);
        console.log(`Renderer clients: ${clients.size}`);
      });
      return;
    }
    serveAsset(request.url, response);
  });
  server.on('close', unsubscribe);
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  console.log(`Renderer listening on ${host}:${(server.address() as AddressInfo).port}`);
  let closed: Promise<void> | undefined;
  return {
    address: () => server.address() as AddressInfo,
    close: () =>
      (closed ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      })),
  };
}
