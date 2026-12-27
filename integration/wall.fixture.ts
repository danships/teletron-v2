import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from '../apps/hub/node_modules/mysql2/promise.js';
import { SuperSave } from '../apps/hub/node_modules/supersave/dist/index.js';
import { Window } from '../apps/node/node_modules/happy-dom/lib/index.js';
import { expect } from 'vitest';
import { callMcp, connectMcp } from '../apps/hub/integration/mcp-client.js';
import { parseTestDatabaseUrl } from '../apps/hub/integration/test-database-url.js';
import { configureSources } from '../apps/hub/src/config/sources.js';
import { createDatabase } from '../apps/hub/src/db/database.js';
import { sceneEntity } from '../apps/hub/src/db/schema/scene.js';
import { executeCommand } from '../apps/hub/src/nodes/node-commands.js';
import type { SceneRecord } from '../apps/hub/src/scenes/scene-record.js';
import { createSessionServer } from '../apps/hub/src/sessions/websocket-server.js';
import type { RenderState } from '../apps/node/src/renderer/render-state.js';
import { renderScene } from '../apps/node/src/renderer/scene-renderer.js';
import { nextState, readStates } from '../apps/node/src/renderer/sse.fixture.js';

const noop = () => {};
export const listen = async (server: Server, port = 0) => {
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};
export const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

export async function openKiosk(
  port: number,
  browser?: (document: Document, origin: string) => Promise<(state: RenderState) => void>
) {
  const origin = `http://127.0.0.1:${port}`;
  const page = await fetch(origin);
  const window = new Window();
  window.document.body.innerHTML = await page.text();
  const root = window.document.querySelector('main') as unknown as HTMLElement;
  expect(root).toBeTruthy();
  const response = await fetch(`${origin}/events`, { signal: AbortSignal.timeout(10_000) });
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  if (!response.body) throw new Error('Missing renderer events');
  const stream = readStates(response.body);
  const states: RenderState[] = [];
  let stop = noop;
  const render = browser
    ? await browser(root.ownerDocument, origin)
    : (state: RenderState) => {
        stop();
        stop = renderScene(root, state);
      };
  return {
    states,
    revision: () => states.at(-1)?.display?.sceneRev,
    text: (selector: string) => root.querySelector(selector)?.textContent,
    until: async (predicate: (state: RenderState) => boolean) => {
      while (true) {
        const state = (await nextState(stream)) as RenderState;
        states.push(state);
        render(state);
        if (predicate(state)) return state;
      }
    },
    close: async () => {
      stop();
      if (browser) render({ type: 'complete', revision: 0, offline: true });
      await stream.return(undefined);
      await window.close();
    },
  };
}

async function providerFixture(cleanup: AsyncDisposableStack) {
  const key = randomUUID();
  let count = '123000';
  const requests = { weather: 0, youtube: 0 };
  const provider = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture');
    response.setHeader('content-type', 'application/json');
    if (url.pathname === '/v1/forecast') {
      requests.weather++;
      return response.end(
        JSON.stringify({
          current: {
            temperature_2m: 12.5,
            apparent_temperature: 9,
            weather_code: 61,
            time: Math.floor(Date.now() / 1000),
          },
        })
      );
    }
    if (url.searchParams.get('key') !== key) return response.writeHead(403).end();
    requests.youtube++;
    response.end(JSON.stringify({ items: [{ statistics: { subscriberCount: count, hiddenSubscriberCount: false } }] }));
  });
  cleanup.adopt(provider, close);
  const providerPort = await listen(provider);
  const fetchProvider: typeof fetch = (input, options) => {
    const url = new URL(String(input));
    return fetch(`http://127.0.0.1:${providerPort}${url.pathname}${url.search}`, options);
  };
  return { key, requests, fetchProvider, updateCount: () => (count = '124000') };
}

async function disposableDatabase(cleanup: AsyncDisposableStack, base: string) {
  const admin = cleanup.adopt(await createConnection(base), (connection) => connection.end());
  const schema = `teletron_test_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(base);
  url.pathname = `/${schema}`;
  cleanup.defer(async () => {
    await admin.query('DROP DATABASE IF EXISTS ??', [schema]);
  });
  await admin.query('CREATE DATABASE ??', [schema]);
  return url;
}

async function seedLegacySceneHistory(url: URL) {
  const raw = await SuperSave.create(url.href);
  try {
    const scenes = await raw.addEntity<SceneRecord>(sceneEntity);
    for (const scene of await scenes.getAll()) {
      const versions = scene.versions.map(({ id, version, spec, created_at }) => ({ id, version, spec, created_at }));
      await scenes.update({ ...scene, versions });
    }
  } finally {
    await raw.close();
  }
}

export async function stack(cleanup: AsyncDisposableStack, sourceIntervalMs?: number) {
  const base = parseTestDatabaseUrl(process.env['DATABASE_URL']);
  const directory = await mkdtemp(path.join(tmpdir(), 'teletron-wall-'));
  cleanup.defer(() => rm(directory, { recursive: true, force: true }));
  const { key, requests, fetchProvider, updateCount } = await providerFixture(cleanup);
  const url = await disposableDatabase(cleanup, base);
  const logs: unknown[] = [];
  const completed = Promise.withResolvers<void>();
  let runningHub = new AsyncDisposableStack();
  cleanup.defer(() => runningHub.disposeAsync());
  let hubPort = 0;
  let agentToken: string | undefined;
  let client: Awaited<ReturnType<typeof connectMcp>>;
  return {
    directory,
    key,
    logs,
    requests,
    call: (name: string, arguments_: Record<string, unknown>) => callMcp(client, name, arguments_),
    updateCount,
    hubPort: () => hubPort,
    async startHub(withMcp = true) {
      await using startup = new AsyncDisposableStack();
      const database = startup.adopt(await createDatabase(url.href), (database) => database.close());
      const sources = await configureSources(
        database.scenes,
        {
          WEATHER_LATITUDE: '52',
          WEATHER_LONGITUDE: '5',
          YOUTUBE_API_KEY: key,
          YOUTUBE_CHANNEL_ID: 'fixture-channel',
        },
        { weather: fetchProvider, youtube: fetchProvider }
      );
      const mcp = { host: '', authenticate: database.agents.authenticate.bind(database.agents) };
      const hub = createSessionServer(database.nodes, {
        scenes: database.scenes,
        sources: sourceIntervalMs ? sources.map((source) => ({ ...source, intervalMs: sourceIntervalMs })) : sources,
        log: (entry) => logs.push(entry),
        onSceneDone: () => completed.resolve(),
        mcp: withMcp ? mcp : undefined,
      });
      startup.defer(() => hub.close());
      hubPort = await listen(hub.http, hubPort);
      if (withMcp) {
        mcp.host = `127.0.0.1:${hubPort}`;
        if (!agentToken) ({ token: agentToken } = await database.agents.issue('wall-fixture'));
        client = startup.adopt(await connectMcp(hubPort, agentToken), (client) => client.close());
      }
      runningHub = startup.move();
      return database;
    },
    stopHub: () => runningHub.disposeAsync(),
    seedLegacySceneHistory: () => seedLegacySceneHistory(url),
    completed: completed.promise,
  };
}

export const cache = (directory: string) => readFile(path.join(directory, 'display-cache.json'), 'utf8');

export async function pairDisplay(database: Awaited<ReturnType<typeof createDatabase>>, name: string) {
  const paired = await executeCommand(
    { type: 'node.create', name, grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }] },
    database.nodes,
    async () => true,
    { id: 'local-control', log: () => undefined }
  );
  if (!paired.ok || !('token' in paired.value)) throw new Error('Could not pair display');
  return paired.value;
}
