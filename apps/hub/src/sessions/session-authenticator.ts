import { createHash } from 'node:crypto';
import { classifyManifestGrants, decodeSessionMessage, negotiateProtocolVersion } from '@teletron/protocol';
import type { NodeRepository } from '../nodes/node-repository.js';
import type { SceneRepository } from '../scenes/scene-repository.js';
import type { NodeRecord } from '../nodes/node-record.js';
import { errorFrame } from './message-router.js';
import { envelope } from './envelope.js';
import type { Log, Session, SessionRegistry } from './session-registry.js';
import type { SourceRunner } from '../sources/source-runner.js';
import type { DisplaySceneSetBody, ResumeState } from '@teletron/protocol';
import { sendScene } from './scene-frames.js';
import type { ScheduleActivation } from '../scheduling/schedule-activation.js';
export type Connection = Pick<Session, 'id' | 'close'> & {
  nodes: NodeRepository;
  scenes: SceneRepository | undefined;
  schedules: ScheduleActivation | undefined;
  registry: SessionRegistry;
  sources: SourceRunner;
  log: Log;
  generation: string;
  session: Session | undefined;
  closed: boolean;
  started: boolean;
  limit: number;
  ready: () => void;
  send: (message: unknown, options?: { checkOnly: boolean }) => void;
};
export async function authenticate(input: string, context: Connection) {
  const decoded = decodeSessionMessage(input, 65_536);
  if (!decoded.ok || !decoded.value.known || decoded.value.message.type !== 'hello') throw new Error('Unauthorized');
  const hello = decoded.value.message;
  const body = hello.body;
  const hash = createHash('sha256').update(body.token).digest('hex');
  await context.nodes.authenticate(hash, async ({ node: stored, token }) => {
    let node = stored;
    if (context.closed) return;
    if (node.node_id !== body.nodeId || node.name !== body.nodeName) throw new Error('Unauthorized');
    const protocol = negotiateProtocolVersion(body.protocol);
    if (!protocol.ok || hello.v !== 1) {
      context.send(errorFrame('UNSUPPORTED_VERSION', hello.id));
      context.close(4001);
      return;
    }
    const displayGrants = token.grants.filter((grant) => grant.type === 'display:web');
    const displayAddresses = classifyManifestGrants(body.manifest, displayGrants, node.name).granted;
    const instances = displayAddresses.map((address) => address.slice(node.name.length + 1));
    const maxJsonBytes = Math.min(65_536, body.manifest.limits.maxJsonBytes);
    try {
      node = await context.nodes.rememberDisplayLimits(node, instances, body.manifest.limits.maxJsonBytes);
    } catch {
      context.log({ event: 'display-limit-save-failed', nodeId: node.node_id, sessionId: context.id });
      context.close(4008);
      return;
    }
    if (context.closed) return;
    const session: Session = {
      id: context.id,
      tokenId: token.id,
      nodeId: node.node_id,
      displayAddresses,
      close: context.close,
      send: context.send,
      maxJsonBytes,
      protocol: protocol.value,
    };
    context.session = session;
    context.limit = maxJsonBytes;
    context.ready();
    context.registry.install(session);
    const welcome = {
      nodeId: node.node_id,
      nodeName: node.name,
      protocol: protocol.value,
      sessionId: context.id,
      generation: context.generation,
      hubTime: Date.now(),
      heartbeat: { intervalMs: 10_000, timeoutMs: 25_000 },
      limits: {
        maxJsonBytes,
        maxBinaryBytes: Math.min(65_536, body.manifest.limits.maxBinaryBytes),
      },
      capabilities: classifyManifestGrants(body.manifest, token.grants, node.name),
    };
    context.send(envelope('welcome', welcome, hello.id));
    await reconcileAndReplay(context, session, node, body.resume);
  });
}
async function reconcileAndReplay(context: Connection, session: Session, node: NodeRecord, resume: ResumeState) {
  const prepared = await context.schedules?.prepareReplay(node, session);
  await replay(context, session, prepared?.node ?? node, resume);
  prepared?.start();
}

async function replay(context: Connection, session: Session, node: NodeRecord, resume: ResumeState) {
  const visible = await assignedScenes(context, session, node);
  if (context.closed || context.registry.current(session.tokenId)?.id !== session.id) return;
  const singleDisplayResume = session.displayAddresses.length === 1 ? resume : undefined;
  for (const scene of visible)
    sendScene(
      context.send,
      { limit: context.limit, protocol: session.protocol, resume: singleDisplayResume },
      scene,
      context.sources.snapshots(scene)
    );
  if (context.closed) return;
  context.registry.ready(session, visible);
  if (!context.closed) context.send(envelope('session.ready', {}));
}
async function assignedScenes(context: Connection, session: Session, node: NodeRecord) {
  const visible: DisplaySceneSetBody[] = [];
  if (context.scenes)
    for (const address of session.displayAddresses) {
      const assigned = await context.scenes.assigned(node, address);
      if (assigned) visible.push(context.schedules?.annotate(assigned) ?? assigned);
      if (context.closed) break;
      context.scenes.markDeliveryReconciled(address);
    }
  return visible;
}
