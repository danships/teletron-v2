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
const definitions = {
  v1_nodes_list: ['List paired nodes, token metadata and granted display readiness.', listSchema],
  v1_node_create: ['Pair a node. The result contains a one-time credential.', createNodeSchema],
  v1_node_issue_token: [
    'Issue a credential for a node without an active token. The result contains a one-time credential.',
    issueNodeTokenSchema,
  ],
  v1_node_revoke: ['Revoke the specified node token and close its live session.', revokeNodeTokenSchema],
} as const;
const tools = Object.entries(definitions).map(([name, [description, schema]]) => ({
  name,
  description,
  inputSchema: { ...z.toJSONSchema(schema, { io: 'input' }), type: 'object' as const },
}));
const errors = {
  invalid_spec: 'Invalid tool arguments',
  unavailable: 'Node or token unavailable',
  conflict: 'Node name or active credential conflicts',
  outcome_unknown: 'Write outcome unknown. Reconcile discovery before retrying.',
  internal: 'Node operation failed',
};

type Context = { nodes: NodeRepository; registry: SessionRegistry; actor: { id: string; log: Log } };

export function registerNodeTools(server: Server, context: Context) {
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => callTool(params, context));
}

async function callTool(
  parameters: { name: string; arguments?: Record<string, unknown> | undefined },
  context: Context
) {
  const { name, arguments: input } = parameters;
  if (name === 'v1_nodes_list') {
    const parsed = listSchema.safeParse(input ?? {});
    if (!parsed.success) return failure('invalid_spec');
    try {
      return result(await listNodes(parsed.data, context));
    } catch {
      return failure('internal');
    }
  }
  const command = parseCommand(name, input);
  if (!command) return failure('invalid_spec');
  const { nodes, registry, actor } = context;
  const response = await executeCommand(command, nodes, async (id) => registry.closeByTokenId(id, 4002), actor);
  if (!response.ok) return failure(response.code);
  const { nodeId, tokenId } = response;
  return result(
    'revoked' in response
      ? { nodeId, tokenId, revoked: true, sessionClosed: response.sessionClosed }
      : { nodeId, tokenId, name: response.name, token: response.token }
  );
}

function parseCommand(name: string, input: unknown) {
  switch (name) {
    case 'v1_node_create': {
      const parsed = createNodeSchema.safeParse(input);
      if (parsed.success) return { type: 'node.create', ...parsed.data } as const;
      break;
    }
    case 'v1_node_issue_token': {
      const parsed = issueNodeTokenSchema.safeParse(input);
      if (parsed.success) return { type: 'node.issue-token', ...parsed.data } as const;
      break;
    }
    case 'v1_node_revoke': {
      const parsed = revokeNodeTokenSchema.safeParse(input);
      if (parsed.success) return { type: 'node.revoke', ...parsed.data } as const;
    }
  }
  return undefined;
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

function result(value: Record<string, unknown>, isError = false) {
  return { structuredContent: value, content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError };
}

function failure(code: keyof typeof errors) {
  return result({ code, message: errors[code] }, true);
}
