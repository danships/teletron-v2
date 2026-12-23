import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  DEFAULT_NEGOTIATED_PROTOCOL_VERSION,
  ListToolsRequestSchema,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NodeRepository } from '../nodes/node-repository.js';
import type { Log, SessionRegistry } from '../sessions/session-registry.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import { callNodeTool, nodeTools, type InventoryAudit } from './node-tools.js';
import { callSceneTool, isSceneTool, sceneTools } from './scene-tools.js';
import { callScheduleTool, isScheduleTool, scheduleTools } from './schedule-tools.js';
import type { ScheduleActivation } from '../scheduling/schedule-activation.js';

export type NodeServices = {
  nodes: NodeRepository;
  registry: SessionRegistry;
  scenes?: SceneRepository | undefined;
  schedules?: ScheduleActivation | undefined;
};
type Context = NodeServices & { actor: { id: string; log: Log } };
type ToolContext = Context & { inventory: InventoryAudit };

export function rpcError(response: ServerResponse, code: number, message: string) {
  response
    .writeHead(400, { 'content-type': 'application/json' })
    .end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }));
}

function operationOf(message: unknown) {
  const method = message && typeof message === 'object' && 'method' in message ? message.method : undefined;
  switch (method) {
    case 'initialize':
    case 'notifications/initialized':
    case 'ping':
    case 'tools/list':
    case 'tools/call': {
      return method;
    }
    default: {
      return 'unknown';
    }
  }
}

export async function serveMessage(request: IncomingMessage, response: ServerResponse, body: Buffer, context: Context) {
  const headers = new Headers({
    accept: request.headers.accept ?? '',
    'content-type': 'application/json',
  });
  const version = request.headers['mcp-protocol-version'];
  // Use the SDK's default on subsequent requests and preserve its validation order.
  headers.set(
    'mcp-protocol-version',
    version === undefined || (typeof version === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(version))
      ? (version ?? DEFAULT_NEGOTIATED_PROTOCOL_VERSION)
      : 'unsupported'
  );
  const inventory: InventoryAudit = {};
  const operation = await dispatch(response, body, headers, { ...context, inventory });
  const audit = inventory.outcome ? { operation: 'v1_nodes_list', outcome: inventory.outcome } : { operation };
  context.actor.log({ event: 'mcp-request', agentId: context.actor.id, ...audit, status: response.statusCode });
}

async function dispatch(response: ServerResponse, body: Buffer, headers: Headers, context: ToolContext) {
  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    rpcError(response, -32_700, 'Parse error: Invalid JSON');
    return 'invalid';
  }
  if (Array.isArray(message)) {
    rpcError(response, -32_600, 'Invalid Request: Expected one JSON-RPC message');
    return 'invalid';
  }
  const server = new Server({ name: 'teletron', version: '0.1.0' }, { capabilities: { tools: {} } });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  const { scenes, schedules } = context;
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...nodeTools, ...(scenes ? sceneTools : []), ...(schedules ? scheduleTools : [])],
  }));
  server.setRequestHandler(CallToolRequestSchema, ({ params: parameters }) => {
    const { name, arguments: input } = parameters;
    if (scenes && schedules && isScheduleTool(name))
      return callScheduleTool(name, input, { ...context, scenes, schedules });
    if (scenes && isSceneTool(name)) return callSceneTool(name, input, { ...context, scenes });
    return callNodeTool(parameters, context);
  });
  try {
    await server.connect(transport);
    const request = new Request('http://localhost/mcp', { method: 'POST', headers });
    const result = await transport.handleRequest(request, { parsedBody: message });
    const output = await result.text();
    response.writeHead(result.status, Object.fromEntries(result.headers)).end(output);
  } finally {
    await server.close();
  }
  return operationOf(message);
}
