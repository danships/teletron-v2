import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { NodeRepository } from '../nodes/node-repository.js';
import { SessionRegistry, type Log, type SceneDoneHandler } from './session-registry.js';
import { attach } from './session-connection.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { SourceRunner } from '../sources/source-runner.js';
import type { SourceDefinition } from '../sources/source-types.js';
import { ScheduleActivation } from '../scheduling/schedule-activation.js';
import { createMcpHandler, type McpOptions } from '../mcp/http-handler.js';
import { createSessionListeners } from './session-listeners.js';
import { routeHttp } from './http-router.js';
import { createWebhookHandler } from '../webhooks/webhook-handler.js';
import type { Hook } from '../webhooks/webhook-types.js';
export function createSessionServer(
  nodes: NodeRepository,
  options: {
    cleanup?: (id: string) => void;
    log?: Log;
    scenes?: SceneRepository;
    sources?: SourceDefinition[];
    onSceneDone?: SceneDoneHandler | undefined;
    mcp?: McpOptions | undefined;
    webhooks?: Hook[] | undefined;
  } = {}
) {
  const log = options.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const generation = randomUUID();
  const sources = new SourceRunner(generation, options.sources ?? [], log);
  const registry = new SessionRegistry(log, sources, (session, body) => {
    schedules?.done(session, body);
    options.onSceneDone?.(session, body);
  });
  const schedules = options.scenes && new ScheduleActivation(nodes, options.scenes, registry, { sources, log });
  options.scenes?.onAssignment(
    (nodeId, _address, body) => registry.publishScene(nodeId, schedules?.annotate(body) ?? body),
    (nodeId, address) => registry.closeDisplay(nodeId, address),
    (nodeId, address, bytes) => registry.canReceive(nodeId, address, bytes)
  );
  const mcp = options.mcp && createMcpHandler(options.mcp, log, { nodes, registry, scenes: options.scenes, schedules });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 65_536, perMessageDeflate: false });
  const webhooks = makeWebhooks(options.webhooks, log, sources);
  const listeners = createSessionListeners(ws, routeHttp(mcp?.request, webhooks?.request));
  ws.on('connection', (socket) =>
    attach(socket, {
      nodes,
      scenes: options.scenes,
      schedules,
      registry,
      sources,
      generation,
      log,
      cleanup: options.cleanup,
    })
  );
  return {
    http: listeners.http,
    listen: listeners.listen,
    registry,
    sources,
    schedules,
    close: async () => {
      listeners.stopUpgrades();
      await mcp?.close();
      await webhooks?.close();
      for (const socket of ws.clients) socket.close(1012);
      await new Promise<void>((resolve) => ws.close(() => resolve()));
      await listeners.close();
    },
  };
}

function makeWebhooks(hooks: Hook[] | undefined, log: Log, sources: SourceRunner) {
  return hooks?.length
    ? createWebhookHandler(hooks, (event) => sources.webhook(event.origin, event.value), log)
    : undefined;
}
