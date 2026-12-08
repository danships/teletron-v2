import type { DisplayDataUpdateBody, SceneModule } from '@teletron/protocol';
import { z } from 'zod';

export const sourceValueSchema = z.record(z.string(), z.json());
export type SourceId = NonNullable<SceneModule['source']>;
export type SourceValue = z.infer<typeof sourceValueSchema>;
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
  scene: { modules: Pick<SceneModule, 'id' | 'source'>[] };
};
export type SendData = (body: DisplayDataUpdateBody) => void;
