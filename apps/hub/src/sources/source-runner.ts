import { isDeepStrictEqual } from 'node:util';
import { projectExpressionInputs } from './expression-inputs.js';
import { sourceCache, type SourceState } from './source-cache.js';
import { SourceSubscriptions, type Subscription } from './source-subscriptions.js';
import type { SendData, SourceDefinition, SourceId, SourceValue, VisibleScene } from './source-types.js';
import { sourceValueSchema } from './source-types.js';

export class SourceRunner {
  private readonly states: Map<SourceId, SourceState>;
  private readonly subscriptions = new SourceSubscriptions();
  private readonly webhookValues = new Map<string, Pick<SourceState, 'value' | 'revision'>>();
  private sequence = 0;
  constructor(
    private readonly generation: string,
    definitions: SourceDefinition[],
    private readonly log: (entry: Record<string, string | number>) => void
  ) {
    this.states = sourceCache(definitions);
  }
  count(id: SourceId) {
    return this.subscriptions.forSource(id).length;
  }
  set(key: string, scene: VisibleScene, send: SendData, replayed = false) {
    const previous = this.subscriptions.get(key);
    this.subscriptions.set(key, scene, send);
    this.replayWebhooks(scene, send, replayed);
    for (const [id, state] of this.states) {
      const current = scene.scene.modules.some((module) => module.source === id);
      const was = Boolean(previous && previous.scene.scene.modules.some((module) => module.source === id));
      if (was && !this.count(id)) this.stop(state);
      if (!current) continue;
      if (!replayed) this.emit({ scene, send }, id, state);
      if (!was && this.count(id) === 1) this.start(state);
    }
  }
  private replayWebhooks(scene: VisibleScene, send: SendData, replayed: boolean) {
    if (!replayed) for (const [id, state] of this.webhookValues) this.emit({ scene, send }, id, state);
  }
  private start(state: SourceState) {
    this.log({ event: 'source.subscribed', sourceId: state.definition.id, count: this.count(state.definition.id) });
    if (state.run) return;
    const fresh = state.success && Date.now() - state.retrievedAt < state.definition.freshMs;
    const delay = fresh ? Math.max(0, state.completedAt + state.definition.intervalMs - Date.now()) : 0;
    if (delay) this.schedule(state, delay);
    else this.fetch(state);
  }
  remove(key: string) {
    this.subscriptions.remove(key);
    for (const [id, state] of this.states) if (!this.count(id)) this.stop(state);
  }
  snapshots(scene: VisibleScene) {
    return scene.scene.modules.flatMap((module) => {
      const state = module.source
        ? (this.states.get(module.source) ?? this.webhookValues.get(module.source))
        : undefined;
      return state?.value && state.revision
        ? [{ moduleId: module.id, data: state.value, dataRev: state.revision }]
        : [];
    });
  }
  webhook(id: string, value: number) {
    const source = `webhook.${id}`;
    const previous = this.webhookValues.get(source);
    if (previous?.value?.['value'] === value) return;
    const state = { value: { value }, revision: { generation: this.generation, sequence: ++this.sequence } };
    this.webhookValues.set(source, state);
    for (const subscription of this.subscriptions.forSource(source)) this.emit(subscription, source, state);
  }
  expressionInputs(now: number) {
    return projectExpressionInputs(this.states, now);
  }
  private stop(state: SourceState) {
    if (state.timer || state.run) this.log({ event: 'source.unsubscribed', sourceId: state.definition.id, count: 0 });
    if (state.timer) clearTimeout(state.timer);
    delete state.timer;
    if (state.run) {
      clearTimeout(state.run.timeout);
      state.run.abort.abort();
      delete state.run;
    }
  }
  private schedule(state: SourceState, delay: number) {
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      delete state.timer;
      this.fetch(state);
    }, delay);
  }
  private fetch(state: SourceState) {
    if (state.run || !this.count(state.definition.id)) return;
    const abort = new AbortController();
    const id = Symbol();
    const timeout = setTimeout(() => {
      abort.abort();
      this.finish(state, id);
    }, 10_000);
    state.run = { id, abort, timeout, startedAt: performance.now() };
    const fetch = async () => state.definition.fetch(abort.signal);
    void fetch().then(
      (value) => this.finish(state, id, value),
      () => this.finish(state, id)
    );
  }
  private finish(state: SourceState, id: symbol, result?: SourceValue) {
    if (state.run?.id !== id) return;
    clearTimeout(state.run.timeout);
    const durationMs = Math.round(performance.now() - state.run.startedAt);
    delete state.run;
    state.completedAt = Date.now();
    const parsed = sourceValueSchema.safeParse(result);
    if (parsed.success) {
      state.success = true;
      state.retrievedAt = Date.now();
      this.update(state, parsed.data);
      this.log({ event: 'source.refresh', sourceId: state.definition.id, outcome: 'success', durationMs });
    } else {
      this.log({
        event: 'source.refresh',
        sourceId: state.definition.id,
        outcome: 'failure',
        category: 'unavailable',
        durationMs,
      });
      if (!state.success) this.update(state, sourceValueSchema.parse(state.definition.unavailable));
    }
    if (this.count(state.definition.id)) this.schedule(state, state.definition.intervalMs);
  }
  private update(state: SourceState, value: SourceValue) {
    if (state.value && isDeepStrictEqual(state.value, value)) return;
    state.value = value;
    state.revision = { generation: this.generation, sequence: ++this.sequence };
    for (const subscription of this.subscriptions.forSource(state.definition.id))
      this.emit(subscription, state.definition.id, state);
  }
  private emit({ scene, send }: Subscription, id: string, state: Pick<SourceState, 'value' | 'revision'>) {
    if (!state.value || !state.revision) return;
    for (const module of scene.scene.modules)
      if (module.source === id)
        send({
          address: scene.address,
          sceneRev: scene.sceneRev,
          moduleId: module.id,
          data: state.value,
          dataRev: state.revision,
        });
  }
}
