import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import type { Job, Reply, Scan } from './cel-worker.js';
import { entryExpressions, type ScheduleConfig } from './schedule-config.js';

function message(worker: Worker, timeout: number) {
  return once(worker, 'message', { signal: AbortSignal.timeout(timeout) }).then(([value]: unknown[]) => value);
}

class ExpressionWorker {
  private worker: Worker | undefined;
  private busy = false;

  private async request(job: Job, timeout: number): Promise<Reply> {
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
      const reply = message(worker, timeout);
      worker.postMessage(job);
      return (await reply) as Reply;
    } catch (error) {
      this.worker = undefined;
      await worker?.terminate();
      throw error;
    } finally {
      worker?.unref();
    }
  }

  async validate(config: ScheduleConfig) {
    const sources = [
      ...new Set(config.playlists.flatMap(({ entries }) => entries.flatMap((entry) => entryExpressions(entry)))),
    ];
    if (sources.length === 0) return;
    if (this.busy) throw new Error('Expression evaluation unavailable');
    this.busy = true;
    try {
      for (let start = 0; start < sources.length; start += 128) {
        const { valid } = await this.request({ kind: 'compile', sources: sources.slice(start, start + 128) }, 250);
        if (!valid) throw new Error('Invalid playlist expression');
      }
    } finally {
      this.busy = false;
    }
  }

  async scan(scan: Scan): Promise<Reply | undefined> {
    if (this.busy) return undefined;
    this.busy = true;
    try {
      await this.request(
        { kind: 'compile', sources: [...new Set(scan.entries.flatMap((entry) => entryExpressions(entry)))] },
        250
      );
      return await this.request({ kind: 'scan', scan }, 50);
    } catch {
      return undefined;
    } finally {
      this.busy = false;
    }
  }
}

export const expressionWorker = new ExpressionWorker();
