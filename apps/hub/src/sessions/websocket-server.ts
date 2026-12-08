import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import type { NodeRepository } from '../nodes/node-repository.js';
import { SessionRegistry, type Log } from './session-registry.js';
import { attach } from './session-connection.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { envelope } from './envelope.js';
import { SourceRunner } from '../sources/source-runner.js';
import type { SourceDefinition } from '../sources/source-types.js';
export function createSessionServer(
  nodes: NodeRepository,
  options: { cleanup?: (id: string) => void; log?: Log; scenes?: SceneRepository; sources?: SourceDefinition[] } = {}
) {
  const log = options.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const generation = randomUUID();
  const sources = new SourceRunner(generation, options.sources ?? [], log);
  const registry = new SessionRegistry(log, sources);
  options.scenes?.onAssignment(
    (nodeId, address, body) => {
      const data = sources.snapshots(body);
      const sent = registry.publish(nodeId, address, envelope('display.scene.set', { ...body, data }));
      registry.sceneChanged(nodeId, body);
      return sent;
    },
    (nodeId, address) => registry.closeDisplay(nodeId, address),
    (nodeId, address, bytes) => registry.canReceive(nodeId, address, bytes)
  );
  let stopping = false;
  const http = createServer((_request, response) => response.writeHead(404).end());
  const ws = new WebSocketServer({ noServer: true, maxPayload: 65_536, perMessageDeflate: false });
  http.on('upgrade', (request, socket, head) => {
    if (stopping || request.url !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return ws.handleUpgrade(request, socket, head, (client) => ws.emit('connection', client));
  });
  ws.on('connection', (socket) =>
    attach(socket, { nodes, scenes: options.scenes, registry, sources, generation, log, cleanup: options.cleanup })
  );
  return {
    http,
    registry,
    close: async () => {
      stopping = true;
      for (const socket of ws.clients) socket.close(1012);
      await new Promise<void>((resolve) => ws.close(() => resolve()));
      if (http.listening) await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
