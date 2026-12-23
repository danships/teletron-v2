import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import type { Job, Reply, Scan } from './cel-worker.js';
import { entryExpressions, InvalidSchedule, scheduleExpressions, type ScheduleConfig } from './schedule-config.js';

export class ScheduleValidationBusy extends Error {}

function message(worker: Worker, timeout: number) {
  return once(worker, 'message', { signal: AbortSignal.timeout(timeout) }).then(([value]: unknown[]) => value);
}

class ExpressionWorker {
  private worker: Worker | undefined;
  private busy = false;

  private async request(job: Job, timeout: number): Promise<Reply> {
    if (this.busy) throw new ScheduleValidationBusy('Expression evaluation unavailable');
    this.busy = true;
    let worker = this.worker;
    try {
      if (!worker) {
        // Vitest imports the TypeScript caller, but the worker always runs the built entry point.
        const started = new Worker(new URL('../../dist/scheduling/cel-worker.js', import.meta.url), {
          env: {},
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
        });
        this.worker = worker = started;
        started.on('error', () => undefined);
        started.once('exit', () => {
          if (this.worker === started) this.worker = undefined;
        });
        if ((await message(started, 1000)) !== 'ready') throw new Error('Worker unavailable');
      }
      worker.ref();
      worker.postMessage(job);
      return (await message(worker, timeout)) as Reply;
    } catch {
      this.worker = undefined;
      await worker?.terminate();
      throw new ScheduleValidationBusy('Expression worker unavailable');
    } finally {
      worker?.unref();
      this.busy = false;
    }
  }

  async validate(config: ScheduleConfig) {
    const sources = [...new Set(scheduleExpressions(config))];
    for (let start = 0; start < sources.length; start += 128) {
      const { valid } = await this.request({ kind: 'compile', sources: sources.slice(start, start + 128) }, 250);
      if (!valid) throw new InvalidSchedule('Invalid playlist expression');
    }
  }

  async scan(scan: Scan): Promise<Reply | undefined> {
    try {
      const sources = scan.entries.flatMap((entry) => entryExpressions(entry));
      await this.request({ kind: 'compile', sources }, 250);
      return await this.request({ kind: 'scan', scan }, 50);
    } catch {
      return undefined;
    }
  }
}

export const expressionWorker = new ExpressionWorker();
export const previewExpressionWorker = new ExpressionWorker();
