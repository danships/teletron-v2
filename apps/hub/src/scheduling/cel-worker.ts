import { parentPort } from 'node:worker_threads';
import { isCelError } from '@bufbuild/cel';
import { compileCel } from './cel-plan.js';
import type { PlaylistEntry } from './schedule-config.js';
import type { ExpressionInputs } from '../sources/expression-inputs.js';

export type Scan = { entries: PlaylistEntry[]; start: number; inputs: ExpressionInputs };
export type PickedEntry = { index: number; durationMs: number };
export type Job = { kind: 'compile'; sources: string[] } | { kind: 'scan'; scan: Scan };
export type Failure = 'unavailable_input' | 'invalid_result' | 'evaluation_failed' | 'evaluation_limit';
export type Reply = { valid?: boolean; picked?: PickedEntry; failures?: Failure[] };

const plans = new Map<string, ReturnType<typeof compileCel> | undefined>();

function prepare(source: string) {
  let compiled = plans.get(source);
  if (plans.has(source)) plans.delete(source);
  else {
    try {
      compiled = compileCel(source);
    } catch {
      compiled = undefined;
    }
  }
  plans.set(source, compiled);
  if (plans.size > 512) plans.delete(plans.keys().next().value!);
  return compiled !== undefined;
}

function evaluate(source: string, inputs: ExpressionInputs, failures: Set<Failure>) {
  const plan = plans.get(source);
  if (!plan) {
    failures.add('evaluation_failed');
    return;
  }
  const value = plan(inputs);
  if (value === undefined) failures.add('unavailable_input');
  else if (isCelError(value)) failures.add('evaluation_failed');
  else return value;
  return undefined;
}

function milliseconds(value: unknown, min: number, max: number) {
  if (typeof value === 'bigint') {
    if (value < BigInt(min)) return min;
    if (value > BigInt(max)) return max;
    return Number(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(Math.max(min, Math.min(max, value)));
  return undefined;
}

function entryDuration(entry: PlaylistEntry, inputs: ExpressionInputs, failures: Set<Failure>) {
  if (entry.condition !== undefined) {
    const condition = evaluate(entry.condition, inputs, failures);
    if (condition !== undefined && typeof condition !== 'boolean') failures.add('invalid_result');
    if (condition !== true) return;
  }
  const { duration } = entry;
  if (duration.kind === 'fixed') return duration.durationMs;
  const value = evaluate(duration.expression, inputs, failures);
  const delay = milliseconds(value, duration.minMs, duration.maxMs);
  if (delay === undefined && value !== undefined) failures.add('invalid_result');
  return delay;
}

function scan({ entries, inputs, start }: Scan): Reply {
  const failures = new Set<Failure>();
  for (let offset = 0; offset < entries.length; offset++) {
    const index = (start + offset) % entries.length;
    const durationMs = entryDuration(entries[index]!, inputs, failures);
    if (durationMs !== undefined) return { picked: { index, durationMs }, failures: [...failures] };
  }
  return { failures: [...failures] };
}

const port = parentPort;
port?.on('message', (job: Job) => {
  if (job.kind === 'compile') port.postMessage({ valid: job.sources.map((source) => prepare(source)).every(Boolean) });
  else port.postMessage(scan(job.scan));
});
port?.postMessage('ready');
