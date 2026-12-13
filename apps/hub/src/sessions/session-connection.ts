import { randomUUID } from 'node:crypto';
import type { RawData, WebSocket } from 'ws';
import { authenticate, type Connection } from './session-authenticator.js';
import type { Session } from './session-registry.js';
import { ControlQueue } from './control-queue.js';
import { heartbeat } from './heartbeat.js';
import { errorFrame, inputError, route } from './message-router.js';
import { sendScene } from './scene-frames.js';
type Context = Pick<Connection, 'nodes' | 'scenes' | 'schedules' | 'registry' | 'sources' | 'generation' | 'log'> & {
  cleanup: ((id: string) => void) | undefined;
};
const pendingResync = new WeakMap<Connection, Set<string>>();
export function attach(socket: WebSocket, context: Context) {
  const state: Connection = {
    ...context,
    id: randomUUID(),
    session: undefined,
    closed: false,
    started: false,
    limit: 65_536,
    ready: () => clearTimeout(deadline),
    close: (code) => socket.close(code),
    send: (message, options) => {
      const json = JSON.stringify(message);
      if (Buffer.byteLength(json) > state.limit) state.close(4009);
      else if (!state.closed && !options?.checkOnly) queue.enqueue(json);
    },
  };
  const originalClose = socket.close.bind(socket);
  // Translate ws's bounded receiver failure into Teletron's frame-limit close code.
  socket.close = (code, data) => {
    cleanup();
    originalClose(code === 1009 ? 4009 : code, data);
  };
  const queue = new ControlQueue((message, done) => {
    if (!state.closed)
      socket.send(message, (error) => {
        if (error) state.close(4008);
        else done();
      });
  }, state.close);
  const beat = heartbeat(() => {
    if (state.session && !state.closed) socket.ping();
  }, state.close);
  const deadline = setTimeout(() => state.close(4002), 5000);
  function cleanup() {
    if (state.closed) return;
    state.closed = true;
    clearTimeout(deadline);
    beat.stop();
    if (state.session) {
      state.schedules?.remove(state.session);
      context.registry.remove(state.session);
      context.cleanup?.(state.id);
    }
  }
  socket.on('close', cleanup);
  socket.on('error', () => state.close(4009));
  for (const event of ['ping', 'pong', 'message']) socket.on(event, beat.activity);
  socket.on('message', (data, binary) => handle(data, binary, state));
}
function handle(data: RawData, binary: boolean, state: Connection) {
  if (state.closed) return;
  const input = data.toString();
  if (binary) {
    state.send(errorFrame(state.session ? 'BAD_REQUEST' : 'UNAUTHORIZED'));
    if (!state.session) state.close(4002);
    return;
  }
  if (state.session) {
    const session = state.session;
    route(input, session, state.send, {
      resync: (address, id) => resync(state, session, address, id),
      sceneDone: (body) => state.registry.sceneDone(session, body),
    });
    return;
  }
  if (state.started) {
    state.close(4002);
    return;
  }
  state.started = true;
  void authenticate(input, state).catch(() => {
    if (state.session) return state.close(4008);
    state.log({ event: 'unauthorized', sessionId: state.id });
    state.send(inputError('UNAUTHORIZED', input));
    state.close(4002);
  });
}
function resync(state: Connection, session: Session, address: string, id: string) {
  const pending = pendingResync.get(state) ?? new Set<string>();
  pendingResync.set(state, pending);
  if (pending.has(address)) return;
  pending.add(address);
  void state.nodes
    .run(async () => {
      if (state.closed) return;
      const nodes = await state.nodes.read();
      const node = nodes.find((item) => item.node_id === session.nodeId);
      if (state.closed || !node || !state.scenes) return;
      const scene = await state.scenes.assigned(node, address);
      if (state.closed) return;
      if (scene)
        sendScene(
          state.send,
          { limit: state.limit, protocol: session.protocol },
          state.schedules?.annotate(scene) ?? scene,
          state.sources.snapshots(scene)
        );
      else state.send(errorFrame('NOT_FOUND', id));
      if (!state.closed) state.scenes.markDeliveryReconciled(address);
    })
    .catch(() => state.close(4008))
    .finally(() => pending.delete(address));
}
