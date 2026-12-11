import type { DataRevision } from '@teletron/protocol';
import type { SourceDefinition, SourceValue } from './source-types.js';

export type SourceState = {
  definition: SourceDefinition;
  value?: SourceValue;
  revision?: DataRevision;
  retrievedAt: number;
  completedAt: number;
  success: boolean;
  run?: { id: symbol; abort: AbortController; timeout: ReturnType<typeof setTimeout>; startedAt: number };
  timer?: ReturnType<typeof setTimeout>;
};
export function sourceCache(definitions: SourceDefinition[]) {
  return new Map(
    definitions.map((definition) => [
      definition.id,
      {
        definition,
        retrievedAt: 0,
        completedAt: 0,
        success: false,
      } satisfies SourceState,
    ])
  );
}
