import { once } from 'node:events';
import { envelopeSchema } from '@teletron/protocol';
import type { DisplaySceneDoneBody } from '@teletron/protocol';
import { randomUUID } from 'node:crypto';
import type { Repository } from 'supersave';
import { WebSocket } from 'ws';
import { vi, type Mock } from 'vitest';
import { executeCommand } from '../nodes/node-commands.js';
import { createCredential } from '../nodes/node-credentials.js';
import type { NodeRecord } from '../nodes/node-record.js';
import { NodeRepository } from '../nodes/node-repository.js';
import { createSessionServer } from './websocket-server.js';
import type { Session } from './session-registry.js';
import { SceneRepository } from '../scenes/scene-repository.js';
import type { SceneRecord } from '../scenes/scene-record.js';
import type { SourceDefinition } from '../sources/source-types.js';
import type { McpOptions } from '../mcp/http-handler.js';
import type { Hook } from '../webhooks/webhook-types.js';
export function frame<T = Record<string, never>>(type: string, body: T = {} as T) {
  return { v: 1, id: randomUUID(), ts: Date.now(), type, body };
}
const capability = {
  type: 'display:web',
  instance: 'hdmi',
  scope: 'local',
  parameters: { target: 'web', viewport: { width: 800, height: 600 } },
};
function makeScenes(nodes: NodeRepository) {
  const sceneRows: SceneRecord[] = [];
  const sceneStorage = {
    getAll: vi.fn(async () => structuredClone(sceneRows)),
    create: vi.fn(async (value: SceneRecord) => {
      const saved = { ...value, id: randomUUID() };
      sceneRows.push(saved);
      return saved;
    }),
    update: vi.fn(async (value: SceneRecord) => {
      const index = sceneRows.findIndex((row) => row.id === value.id);
      sceneRows[index] = value;
      return value;
    }),
  };
  return {
    scenes: new SceneRepository(nodes, sceneStorage as unknown as Repository<SceneRecord>),
    sceneStorage,
    sceneRows,
  };
}
function makeHello(nodeId: string, nodeName: string, token: string) {
  return frame('hello', {
    nodeId,
    nodeName,
    token,
    agentVersion: 'test',
    protocol: '1.0',
    manifest: {
      revision: 1,
      kind: 'pi',
      limits: { maxJsonBytes: 65_536, maxBinaryBytes: 65_536 },
      capabilities: [capability, { ...capability, instance: 'other', scope: 'shared' }],
    },
    resume: { sceneRev: null, dataRevisions: [] },
  });
}
export async function fixture(
  sources: SourceDefinition[] = [],
  onSceneDone?: (session: Session, body: DisplaySceneDoneBody) => void,
  mcp?: McpOptions | false,
  webhooks?: Hook[]
) {
  const credential = createCredential(
    ['hdmi', 'other'].map((instance) => ({ type: 'display:web', instance, scope: 'local' }))
  );
  const node = { node_id: randomUUID(), name: 'pi', created_at: new Date().toISOString(), tokens: [credential.record] };
  const storage = {
    getAll: vi.fn<() => Promise<NodeRecord[]>>(async () => structuredClone([node])),
    update: vi.fn<(value: NodeRecord) => Promise<NodeRecord>>(async (value: NodeRecord) => Object.assign(node, value)),
  };
  const nodes = new NodeRepository(storage as unknown as Repository<NodeRecord>);
  const { scenes, sceneStorage, sceneRows } = makeScenes(nodes);
  const cleanup: Mock<(id: string) => void> = vi.fn();
  const log: Mock<(entry: Record<string, string | number>) => void> = vi.fn();
  const server = createSessionServer(nodes, {
    cleanup,
    log,
    scenes,
    sources,
    onSceneDone,
    mcp: mcp || undefined,
    webhooks,
  });
  await server.listen(0, mcp === undefined);
  const address = server.http.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const url = `http://127.0.0.1:${address.port}`;
  const connect = (path = '/ws') => {
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}${path}`, { autoPong: false });
    return once(socket, 'open').then(() => socket);
  };
  const hello = () => makeHello(node.node_id, node.name, credential.token);
  const login = async (input = hello()) => {
    const socket = await connect();
    await request(socket, input);
    return socket;
  };
  const reject = async (input: unknown, authenticated = false) => {
    const socket = await (authenticated ? login() : connect());
    const closed = once(socket, 'close');
    socket.send(typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input));
    return closeCode(closed);
  };
  const revoke = () => revokeFixture({ nodeId: node.node_id, tokenId: credential.record.id }, nodes, server);
  const state = { credential, node, nodes, scenes, storage, sceneStorage, sceneRows, cleanup, log };
  return { ...server, ...state, url, connect, login, hello, revoke, reject };
}
function revokeFixture(
  target: { nodeId: string; tokenId: string },
  nodes: NodeRepository,
  server: ReturnType<typeof createSessionServer>
) {
  return executeCommand(
    { type: 'node.revoke', ...target },
    nodes,
    async (id) => server.registry.closeByTokenId(id, 4002),
    { id: 'local-control', log: () => undefined }
  );
}
export const closeCode = (promise: Promise<unknown[]>) => promise.then(([code]) => code);
export async function request(socket: WebSocket, input: unknown) {
  const response = once(socket, 'message').then(([data]) => envelopeSchema.parse(JSON.parse(String(data))));
  const closed = once(socket, 'close').then(([code]) => {
    throw new Error(`Closed ${code}`);
  });
  socket.send(JSON.stringify(input));
  return Promise.race([response, closed]);
}
