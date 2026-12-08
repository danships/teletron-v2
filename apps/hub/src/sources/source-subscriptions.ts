import type { SendData, VisibleScene } from './source-types.js';

export type Subscription = { scene: VisibleScene; send: SendData };
export class SourceSubscriptions {
  private readonly displays = new Map<string, Subscription>();
  set(key: string, scene: VisibleScene, send: SendData) {
    this.displays.set(key, { scene, send });
  }
  remove(key: string) {
    this.displays.delete(key);
  }
  forSource(id: string) {
    return [...this.displays.values()].filter(({ scene }) =>
      scene.scene.modules.some((module) => module.source === id)
    );
  }
  get(key: string) {
    return this.displays.get(key);
  }
}
