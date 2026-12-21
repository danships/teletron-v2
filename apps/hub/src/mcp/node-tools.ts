import { nodeNameSchema } from '@teletron/protocol';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { createNodeSchema, issueNodeTokenSchema, revokeNodeTokenSchema } from '../nodes/node-command-schema.js';
import { executeCommand } from '../nodes/node-commands.js';
import type { NodeRecord } from '../nodes/node-record.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import type { Log, SessionRegistry } from '../sessions/session-registry.js';

const listSchema = z.strictObject({
  limit: z.number().int().min(1).max(50).optional(),
  afterName: nodeNameSchema.optional(),
});
const writeTools = {
  v1_node_create: [
    'Pair a node and return its one-time credential.',
    createNodeSchema.transform((input) => ({ type: 'node.create', ...input }) as const),
  ],
  v1_node_issue_token: [
    'Issue a one-time credential for a node without an active token.',
    issueNodeTokenSchema.transform((input) => ({ type: 'node.issue-token', ...input }) as const),
  ],
  v1_node_revoke: [
    'Revoke the specified node token and close its live session.',
    revokeNodeTokenSchema.transform((input) => ({ type: 'node.revoke', ...input }) as const),
  ],
} as const;
const tools = Object.entries({
  v1_nodes_list: ['List paired nodes, token metadata and granted display readiness.', listSchema] as const,
  ...writeTools,
}).map(([name, [description, schema]]) => ({
  name,
  description,
  inputSchema: { ...z.toJSONSchema(schema, { io: 'input' }), type: 'object' as const },
  ...(name === 'v1_nodes_list' ? { annotations: { readOnlyHint: true } } : {}),
}));
const errors = {
  invalid_spec: 'Invalid tool arguments',
  unavailable: 'Node or token unavailable',
  conflict: 'Node name or active credential conflicts',
  outcome_unknown: 'Write outcome unknown. Reconcile discovery before retrying.',
  internal: 'Node operation failed',
};

export type InventoryAudit = { outcome?: 'success' | 'invalid_spec' | 'internal' };
type Context = {
  nodes: NodeRepository;
  registry: SessionRegistry;
  actor: { id: string; log: Log };
  inventory: InventoryAudit;
};

export function registerNodeTools(server: Server, context: Context) {
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => callTool(params, context));
}

async function callTool({ name, arguments: input }: z.infer<typeof CallToolRequestSchema>['params'], context: Context) {
  if (name === 'v1_nodes_list') {
    const parsed = listSchema.safeParse(input ?? {});
    const response = parsed.success
      ? await listNodes(parsed.data, context)
          .then((value) => result(value, false))
          .catch(() => failure('internal'))
      : failure('invalid_spec');
    context.inventory.outcome = response.isError ? response.structuredContent.code : 'success';
    return response;
  }
  if (!Object.hasOwn(writeTools, name)) return failure('invalid_spec');
  const [, schema] = writeTools[name as keyof typeof writeTools];
  const command = schema.safeParse(input);
  if (!command.success) return failure('invalid_spec');
  const { nodes, registry, actor } = context;
  const response = await executeCommand(command.data, nodes, async (id) => registry.closeByTokenId(id, 4002), actor);
  return response.ok ? result(response.value, false) : failure(response.code);
}

async function listNodes({ limit = 20, afterName = '' }: z.infer<typeof listSchema>, { nodes, registry }: Context) {
  const stored = await nodes.read();
  const rows = stored.filter((node) => node.name > afterName).toSorted((a, b) => (a.name < b.name ? -1 : 1));
  const items = rows.slice(0, limit).map((node) => projectNode(node, registry));
  return rows.length > limit ? { items, nextAfterName: items.at(-1)!.name } : { items };
}

function projectNode(node: NodeRecord, registry: SessionRegistry) {
  const active = node.tokens.find((token) => token.revoked_at === null);
  let revoked: (typeof node.tokens)[number] | undefined;
  for (const token of node.tokens) {
    if (token.revoked_at !== null && token.revoked_at >= (revoked?.revoked_at ?? '')) revoked = token;
  }
  const tokens = [active, revoked]
    .filter((token) => token !== undefined)
    .map((token) => ({
      tokenId: token.id,
      revoked: token.revoked_at !== null,
      grants: token.grants,
    }));
  const displays =
    active?.grants
      .filter((grant) => grant.type === 'display:web')
      .map((grant) => {
        const address = `${node.name}/${grant.instance}`;
        return { address, ready: Boolean(registry.readyDisplay(node.node_id, address, active.id)) };
      }) ?? [];
  return { nodeId: node.node_id, name: node.name, tokens, displays };
}

function result<T extends Record<string, unknown>, E extends boolean>(value: T, isError: E) {
  return { structuredContent: value, content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError };
}

function failure<C extends keyof typeof errors>(code: C) {
  return result({ code, message: errors[code] }, true);
}
