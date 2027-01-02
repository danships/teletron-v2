import type { DisplaySceneDoneBody, DisplaySceneSetBody } from '@teletron/protocol';
import { supportsSceneCompletion } from '@teletron/protocol';
import type { SourceRunner } from '../sources/source-runner.js';
import { envelope } from './envelope.js';
import { sendScene } from './scene-frames.js';
export type Session = {
  id: string;
  tokenId: string;
  nodeId: string;
  displayAddresses: string[];
  close: (code: number) => void;
  maxJsonBytes: number;
  protocol: string;
  send: (message: unknown) => void;
};
export type Log = (entry: Record<string, string | number>) => void;
export type SceneDoneHandler = (session: Session, body: DisplaySceneDoneBody) => void;
export class SessionRegistry {
  private readonly sessions = new Map<string, Session>();
  private readonly readySessions = new Set<string>();
  constructor(
    private readonly log: Log,
    private readonly sources?: SourceRunner,
    private readonly onSceneDone?: SceneDoneHandler
  ) {}
  current(tokenId: string) {
    return this.sessions.get(tokenId);
  }
  install(session: Session) {
    const old = this.current(session.tokenId);
    this.sessions.set(session.tokenId, session);
    const identity = { nodeId: session.nodeId, tokenId: session.tokenId, sessionId: session.id };
    this.log({ event: 'present', ...identity });
    if (old) {
      this.log({ event: 'takeover', ...identity, oldSessionId: old.id });
      old.close(4010);
    }
  }
  remove(session: Session) {
    this.readySessions.delete(session.id);
    for (const address of session.displayAddresses) this.sources?.remove(`${session.id}:${address}`);
    if (this.current(session.tokenId)?.id === session.id) this.sessions.delete(session.tokenId);
    this.log({ event: 'absent', nodeId: session.nodeId, tokenId: session.tokenId, sessionId: session.id });
  }
  closeByTokenId(id: string, code: number) {
    this.current(id)?.close(code);
    return this.current(id) === undefined;
  }
  readyDisplay(nodeId: string, address: string, tokenId?: string) {
    return [...this.sessions.values()].find(
      (session) =>
        session.nodeId === nodeId &&
        (tokenId === undefined || session.tokenId === tokenId) &&
        session.displayAddresses.includes(address) &&
        this.readySessions.has(session.id)
    );
  }
  sceneDone(session: Session, body: DisplaySceneDoneBody) {
    if (
      this.current(session.tokenId) !== session ||
      !this.readySessions.has(session.id) ||
      !supportsSceneCompletion(session.protocol) ||
      !session.displayAddresses.includes(body.address)
    )
      return false;
    this.onSceneDone?.(session, body);
    return true;
  }
  publish(nodeId: string, address: string, message: unknown) {
    let queued = false;
    for (const session of this.sessions.values()) {
      if (session.nodeId !== nodeId || !session.displayAddresses.includes(address)) continue;
      session.send(message);
      queued = true;
    }
    return queued;
  }
  publishScene(nodeId: string, scene: DisplaySceneSetBody) {
    let queued = false;
    for (const session of this.sessions.values()) {
      if (session.nodeId !== nodeId || !session.displayAddresses.includes(scene.address)) continue;
      sendScene(
        session.send,
        { limit: session.maxJsonBytes, protocol: session.protocol },
        scene,
        this.sources?.snapshots(scene) ?? []
      );
      queued = true;
    }
    this.sceneChanged(nodeId, scene);
    return queued;
  }
  ready(session: Session, scenes: DisplaySceneSetBody[]) {
    this.readySessions.add(session.id);
    for (const scene of scenes) this.subscribe(session, scene, true);
  }
  sceneChanged(nodeId: string, scene: DisplaySceneSetBody) {
    for (const session of this.sessions.values()) {
      if (
        session.nodeId === nodeId &&
        session.displayAddresses.includes(scene.address) &&
        this.readySessions.has(session.id)
      )
        this.subscribe(session, scene, true);
    }
  }
  private subscribe(session: Session, scene: DisplaySceneSetBody, replayed: boolean) {
    const visible =
      session.protocol === '1.0' || session.protocol === '1.1'
        ? {
            ...scene,
            scene: {
              ...scene.scene,
              modules: scene.scene.modules.filter((module) => !module.source?.startsWith('webhook.')),
            },
          }
        : scene;
    this.sources?.set(
      `${session.id}:${scene.address}`,
      visible,
      (body) => session.send(envelope('display.data.update', body)),
      replayed
    );
  }
  closeDisplay(nodeId: string, address: string) {
    for (const session of this.sessions.values()) {
      if (session.nodeId === nodeId && session.displayAddresses.includes(address)) session.close(1012);
    }
  }
  canReceive(nodeId: string, address: string, bytes: number) {
    return [...this.sessions.values()].every(
      (session) =>
        session.nodeId !== nodeId || !session.displayAddresses.includes(address) || bytes <= session.maxJsonBytes
    );
  }
}
