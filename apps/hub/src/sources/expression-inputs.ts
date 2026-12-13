import type { SourceState } from './source-cache.js';
import type { SourceId } from './source-types.js';

export type ExpressionInputs = Readonly<{
  weatherTemperatureC?: number;
  weatherApparentTemperatureC?: number;
  youtubeFollowerCount?: bigint;
}>;

const fresh = (age: number, limit: number) => age >= 0 && age < limit;

function cached(state: SourceState | undefined, now: number, limit: number) {
  return state?.success && fresh(now - state.retrievedAt, limit) ? state.value : undefined;
}

function temperature(value: unknown, key: 'current' | 'apparent') {
  if (!value || typeof value !== 'object' || !(key in value)) return undefined;
  const field: unknown = Reflect.get(value, key);
  return typeof field === 'number' && Number.isFinite(field) ? field : undefined;
}

export function projectExpressionInputs(states: ReadonlyMap<SourceId, SourceState>, now: number): ExpressionInputs {
  const { observedAt, temperature: values } = cached(states.get('weather.home'), now, 30 * 60_000) ?? {};
  const temperatures =
    typeof observedAt === 'string' && fresh(now - Date.parse(observedAt), 30 * 60_000) ? values : undefined;
  const current = temperature(temperatures, 'current');
  const apparent = temperature(temperatures, 'apparent');
  const count = cached(states.get('youtube.followers'), now, 10 * 60_000)?.['count'];
  return Object.freeze({
    ...(current === undefined ? {} : { weatherTemperatureC: current }),
    ...(apparent === undefined ? {} : { weatherApparentTemperatureC: apparent }),
    ...(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
      ? { youtubeFollowerCount: BigInt(count) }
      : {}),
  });
}
