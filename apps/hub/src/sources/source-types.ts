import type { DisplayDataUpdateBody } from '@teletron/protocol';

export type SourceId = 'weather.home' | 'youtube.followers';
export type SourceValue = Record<string, unknown>;
export type SourceDefinition = {
  id: SourceId;
  intervalMs: number;
  freshMs: number;
  unavailable: SourceValue;
  fetch: (signal: AbortSignal) => Promise<SourceValue>;
};
export type VisibleScene = {
  address: string;
  sceneRev: number;
  scene: { modules: { id: string; source?: string | undefined }[] };
};
export type SendData = (body: DisplayDataUpdateBody) => void;
