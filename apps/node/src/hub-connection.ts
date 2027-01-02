import { randomUUID } from 'node:crypto';
import {
  buildCapabilityAddress,
  decodeJsonMessage,
  decodeSessionMessage,
  negotiateProtocolVersion,
  PROTOCOL_MAJOR,
  PROTOCOL_VERSION,
  supportsSceneCompletion,
  type DisplaySceneDoneBody,
  type DisplaySceneSetBody,
  type ErrorCode,
  type HelloBody,
  type SessionMessage,
  type WelcomeBody,
} from '@teletron/protocol';
import { parseConfig, type NodeConfig } from './config.js';
import { displayManifest } from './manifest.js';
import { ReconnectPolicy } from './reconnect-policy.js';
import { cacheStore } from './state/cache-store.js';
import { applyData, applyScene, resumeState } from './state/display-state.js';
import { createRenderState } from './renderer/render-state.js';
import { startRendererServer } from './renderer/renderer-server.js';

type TerminalStatus = 'unsupported-protocol' | 'unauthorized' | 'frame-limit' | 'replaced';
const terminal = new Map<number, TerminalStatus>([
  [4001, 'unsupported-protocol'],
  [4002, 'unauthorized'],
  [4009, 'frame-limit'],
  [4010, 'replaced'],
]);
export type NodeStatus = TerminalStatus | 'connecting' | 'offline' | 'ready' | 'cache-unavailable';
type Socket = Pick<WebSocket, 'readyState' | 'send' | 'close'> & EventTarget;
type Options = {
  socket?: (url: string) => Socket;
  status?: (status: NodeStatus) => void;
  random?: () => number;
  renderer?: boolean;
  rendererHost?: string;
  registerSceneDone?: (done: (sceneRev: number, moduleId: string) => void) => void;
};

function nodeHello(config: NodeConfig, state?: DisplaySceneSetBody): HelloBody {
  return {
    nodeId: config.NODE_ID,
    nodeName: config.NODE_NAME,
    token: config.NODE_TOKEN,
    agentVersion: '0.1.0',
    protocol: PROTOCOL_VERSION,
    manifest: displayManifest(config.NODE_INSTANCE),
    resume: resumeState(state),
  };
}

export async function startNode(environment: NodeJS.ProcessEnv, options: Options = {}) {
  const config = parseConfig(environment);
  const address = buildCapabilityAddress(config.NODE_NAME, config.NODE_INSTANCE);
  const cache = cacheStore(config.NODE_STATE_DIR, config.NODE_ID);
  const label = `Teletron node ${config.NODE_NAME} at ${config.HUB_URL.origin}`;
  const status = options.status ?? ((value: NodeStatus) => console.log(`${label}: ${value}`));
  const policy = new ReconnectPolicy(options.random ?? Math.random, () => performance.now());
  const socket = options.socket ?? ((url) => new WebSocket(url));
  const loaded = await cache.load(address).catch(() => status('cache-unavailable'));
  const render = createRenderState();
  if (loaded) render.update(loaded);
  const loopback = (options.rendererHost ?? '127.0.0.1') === '127.0.0.1';
  let current: HubSession | undefined;
  const renderer =
    options.renderer === false
      ? undefined
      : await startRendererServer(
          config.NODE_RENDERER_PORT,
          render,
          options.rendererHost,
          (claim) => current?.claim(claim) === true
        );
  const display: Display = { address, cache, state: loaded ?? undefined };
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function connect() {
    if (stopped) return;
    status('connecting');
    render.ready(false);
    const hello = nodeHello(config, display.state);
    current = new HubSession(socket(new URL('/ws', config.HUB_URL).href), hello, display, {
      ready: () => {
        policy.ready();
        status('ready');
        render.ready(true, loopback ? current?.rendererCompletion() : undefined);
      },
      cacheError: () => status('cache-unavailable'),
      closed: (code, pending) => {
        if (stopped) return;
        render.ready(false);
        const blocked = terminal.get(code);
        if (blocked) return status(blocked);
        const delay = policy.next();
        status('offline');
        retry = setTimeout(() => void pending.then(connect), delay);
      },
      changed: () =>
        display.state && render.update(display.state, loopback ? current?.rendererCompletion() : undefined),
    });
  }

  options.registerSceneDone?.((sceneRev, moduleId) => current?.sceneDone(sceneRev, moduleId));
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    return Promise.resolve()
      .then(() => current?.close())
      .finally(() => renderer?.close());
  };
}

type Display = {
  address: string;
  cache: ReturnType<typeof cacheStore>;
  state: DisplaySceneSetBody | undefined;
  completedRev?: number;
};
type SessionHooks = {
  ready: () => void;
  cacheError: () => void;
  changed: () => void;
  closed: (code: number, pending: Promise<void>) => void;
};

class HubSession {
  private welcome: WelcomeBody | undefined;
  private completion: { token: string; body: DisplaySceneDoneBody } | undefined;
  private report: ReturnType<typeof setInterval> | undefined;
  private pending = Promise.resolve();
  private applied = false;
  private reconcileScene = true;

  constructor(
    private readonly socket: Socket,
    hello: HelloBody,
    private readonly display: Display,
    private readonly hooks: SessionHooks
  ) {
    socket.addEventListener('open', () => this.send('hello', hello), { once: true });
    socket.addEventListener('message', (event) => {
      if (event instanceof MessageEvent) this.receive(event.data, hello);
    });
    socket.addEventListener(
      'close',
      (event) => {
        clearInterval(this.report);
        this.report = undefined;
        this.completion = undefined;
        if (event instanceof CloseEvent) this.hooks.closed(event.code, this.pending);
      },
      { once: true }
    );
  }

  close() {
    this.socket.close();
    return this.pending;
  }

  sceneDone(sceneRev: number, moduleId: string) {
    const completion = this.rendererCompletion();
    if (!completion || completion.sceneRev !== sceneRev || completion.moduleId !== moduleId) return false;
    this.display.completedRev = sceneRev;
    this.send('display.scene.done', this.completion!.body);
    return true;
  }

  rendererCompletion() {
    const { state, completedRev } = this.display;
    const completion = this.completion;
    if (!this.report || !completion || this.socket.readyState !== WebSocket.OPEN) return undefined;
    const { sceneRev, moduleId } = completion.body;
    if (state?.sceneRev === sceneRev && completedRev !== sceneRev)
      return { token: completion.token, moduleId, sceneRev };
    return undefined;
  }

  claim(token: string) {
    const completion = this.completion;
    return completion?.token === token && this.sceneDone(completion.body.sceneRev, completion.body.moduleId);
  }

  private send(type: string, body: unknown, reference?: string) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    const json = JSON.stringify({ v: PROTOCOL_MAJOR, id: randomUUID(), ts: Date.now(), type, body, ref: reference });
    if (Buffer.byteLength(json) > (this.welcome?.limits.maxJsonBytes ?? 65_536)) this.socket.close(4009);
    else this.socket.send(json);
  }

  private ack() {
    const { address, state } = this.display;
    if (!state) return;
    this.send('display.state', { address, ...resumeState(state), cached: !this.applied });
  }

  private error(code: ErrorCode, reference?: string) {
    this.send('error', { code, message: code, retryable: false }, reference);
  }

  private receive(input: unknown, hello: HelloBody) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    if (typeof input !== 'string') return this.error('BAD_REQUEST');
    const limit = hello.manifest.limits.maxJsonBytes;
    const decoded = decodeSessionMessage(input, limit);
    if (!decoded.ok) return this.invalidFrame(input, limit, decoded.error.code);
    const frame = decoded.value.known ? decoded.value.message : decoded.value.envelope;
    if (frame.v !== PROTOCOL_MAJOR) return this.socket.close(4001);
    if (decoded.value.known) {
      const { message } = decoded.value;
      if (message.type === 'ping') return this.send('pong', {}, message.id);
      this.pending = this.pending
        .then(() => this.handle(message, hello))
        .catch(() => {
          this.hooks.cacheError();
          this.socket.close(4008);
        });
    } else if (frame.type !== 'error' && decoded.value.handling === 'error') this.error('UNKNOWN_TYPE', frame.id);
  }

  private invalidFrame(input: string, limit: number, code: ErrorCode) {
    if (code === 'LIMIT_EXCEEDED') return this.socket.close(4009);
    const envelope = decodeJsonMessage(input, limit);
    this.error(code, envelope.ok ? envelope.value.id : undefined);
  }

  private async handle(message: SessionMessage, hello: HelloBody) {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    if (message.type === 'welcome') return this.authenticate(message.body, hello);
    if (!this.welcome) return;
    if (message.type === 'session.ready' && !this.report) {
      this.reconcileScene = false;
      if (!this.applied) this.ack();
      this.report = setInterval(() => this.ack(), 60_000);
      this.hooks.ready();
    }
    if (message.type === 'display.scene.set' || message.type === 'display.data.update') await this.apply(message);
  }

  private authenticate(welcome: WelcomeBody, hello: HelloBody) {
    if (this.welcome) return;
    const compatible = negotiateProtocolVersion(welcome.protocol);
    if (!compatible.ok || compatible.value !== welcome.protocol) return this.socket.close(4001);
    const matchingNode = welcome.nodeId === hello.nodeId && welcome.nodeName === hello.nodeName;
    if (!matchingNode || !welcome.capabilities.granted.includes(this.display.address)) return this.socket.close(4002);
    this.welcome = welcome;
  }

  private async apply(message: Extract<SessionMessage, { type: 'display.scene.set' | 'display.data.update' }>) {
    const generation = this.welcome?.generation;
    const { address, cache, state } = this.display;
    if (!generation || message.body.address !== address) return;
    const next =
      message.type === 'display.scene.set'
        ? this.receiveScene(message.body, generation)
        : applyData(state, message.body, generation);
    if (next === 'resync') {
      this.reconcileScene = true;
      return this.send('display.resync', { address });
    }
    if (!next) {
      if (message.type === 'display.scene.set' && message.body.sceneRev === state?.sceneRev) this.hooks.changed();
      return;
    }
    await cache.save(next);
    this.display.state = next;
    this.hooks.changed();
    this.applied = true;
    this.ack();
  }

  private receiveScene(body: DisplaySceneSetBody, generation: string) {
    const { completionModuleId, ...scene } = body;
    const next = applyScene(this.display.state, scene, generation, this.reconcileScene);
    this.reconcileScene = false;
    if (!next && this.display.state?.sceneRev !== body.sceneRev) return next;
    if (!completionModuleId || !supportsSceneCompletion(this.welcome?.protocol)) this.completion = undefined;
    else if (this.completion?.body.sceneRev !== body.sceneRev || this.completion.body.moduleId !== completionModuleId)
      this.completion = {
        token: randomUUID(),
        body: { address: body.address, sceneRev: body.sceneRev, moduleId: completionModuleId },
      };
    return next;
  }
}
