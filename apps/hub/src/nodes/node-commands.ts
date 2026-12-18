import { randomUUID } from 'node:crypto';
import type { Log } from '../sessions/session-registry.js';
import type { NodeCommand } from './node-command-schema.js';
import { createCredential } from './node-credentials.js';
import { NodeWriteError, type NodeRepository } from './node-repository.js';

type Actor = { id: string; log: Log };
type CloseTokenSession = (id: string) => Promise<boolean>;

export async function executeCommand(
  command: NodeCommand,
  nodes: NodeRepository,
  closeTokenSession: CloseTokenSession,
  actor: Actor
) {
  const nodeId = command.type === 'node.create' ? randomUUID() : command.nodeId;
  const tokenId = command.type === 'node.revoke' ? command.tokenId : randomUUID();
  const audit = (outcome: string) =>
    actor.log({ event: 'node-command', agentId: actor.id, operation: command.type, nodeId, tokenId, outcome });
  try {
    if (command.type === 'node.revoke') {
      await nodes.revoke(nodeId, tokenId, new Date().toISOString());
      const sessionClosed = await closeWithRetry(closeTokenSession, tokenId);
      audit(sessionClosed ? 'success' : 'session_close_failed');
      return { ok: true, nodeId, tokenId, revoked: true, sessionClosed } as const;
    }
    const credential = createCredential(command.grants, tokenId);
    const name = await pair(command, nodes, nodeId, credential);
    audit('success');
    return { ok: true, nodeId, name, tokenId, token: credential.token } as const;
  } catch (error) {
    const code = error instanceof NodeWriteError ? error.code : 'internal';
    audit(code);
    return { ok: false, code } as const;
  }
}

async function pair(
  command: Exclude<NodeCommand, { type: 'node.revoke' }>,
  nodes: NodeRepository,
  nodeId: string,
  credential: ReturnType<typeof createCredential>
) {
  if (command.type === 'node.issue-token') return nodes.issue(nodeId, credential.record);
  const { name } = command;
  await nodes.create({ node_id: nodeId, name, created_at: new Date().toISOString(), tokens: [credential.record] });
  return name;
}

async function closeWithRetry(close: CloseTokenSession, id: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (await close(id)) return true;
    } catch {
      // Retry the same token only. Its revocation is already durable.
    }
  }
  return false;
}
