import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SourceRunner } from './source-runner.js';
import type { SourceValue } from './source-types.js';

const generation = randomUUID();
const scene = (modules = ['one']) => ({
  address: 'pi/hdmi',
  sceneRev: 1,
  scene: { modules: modules.map((id) => ({ id, source: 'weather.home' as const })) },
});
const flush = async () => {
  await vi.advanceTimersByTimeAsync(0);
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function fixture() {
  const fetch = vi.fn<(signal: AbortSignal) => Promise<SourceValue>>().mockResolvedValue({ value: 1 });
  const send = vi.fn();
  const log = vi.fn();
  const runner = new SourceRunner(
    generation,
    [{ id: 'weather.home', intervalMs: 1000, freshMs: 2000, unavailable: { unavailable: true }, fetch }],
    log
  );
  return { fetch, send, log, runner };
}
it('AT-SR01–03: fetches only while subscribed and shares a flight', async () => {
  const f = fixture();
  await vi.advanceTimersByTimeAsync(3000);
  expect(f.fetch).not.toHaveBeenCalled();
  f.runner.set('a', scene(), f.send);
  f.runner.set('b', scene(), f.send);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  await flush();
  f.runner.remove('a');
  f.runner.remove('b');
  await vi.advanceTimersByTimeAsync(3000);
  expect(f.fetch).toHaveBeenCalledTimes(1);
});
it('AT-SR04–05 and 08: reuses fresh data and fans changed values to all modules', async () => {
  const f = fixture();
  f.runner.set('a', scene(['one', 'two']), f.send);
  await flush();
  expect(f.runner.count('weather.home')).toBe(1);
  expect(f.send).toHaveBeenCalledTimes(2);
  expect(f.send.mock.calls[0]?.[0].dataRev.sequence).toBe(1);
  f.runner.set('b', scene(), f.send);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.send).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.send).toHaveBeenCalledTimes(3);
  f.fetch.mockResolvedValue({ value: 2 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.send).toHaveBeenCalledTimes(6);
  expect(f.send.mock.calls[5]?.[0].dataRev.sequence).toBe(2);
});
it('AT-SR06–07: retains success on failure and emits unavailable on initial failure', async () => {
  const f = fixture();
  f.fetch.mockRejectedValueOnce(new Error('secret'));
  f.runner.set('a', scene(), f.send);
  await flush();
  expect(f.send.mock.calls[0]?.[0].data).toEqual({ unavailable: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.send.mock.calls[1]?.[0].data).toEqual({ value: 1 });
  f.fetch.mockRejectedValueOnce('secret');
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.send).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(f.log.mock.calls)).not.toContain('secret');
});
it('AT-SR09: ignores a retired result after a new subscription', async () => {
  const f = fixture();
  let resolve!: (value: SourceValue) => void;
  f.fetch.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  f.runner.set('a', scene(), f.send);
  f.runner.remove('a');
  f.runner.set('b', scene(), f.send);
  await flush();
  resolve({ value: 99 });
  await flush();
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.send.mock.calls[0]?.[0].data).toEqual({ value: 1 });
});
it('AT-SCH08 projects only fresh successful scalars without fetching or subscribing', async () => {
  const f = fixture();
  const visible = scene();
  const observation = Date.now() + 2000;
  const sample = { temperature: { current: 12.5, apparent: 11 }, observedAt: new Date(observation).toISOString() };
  f.fetch.mockRejectedValueOnce('initial').mockResolvedValue(sample);
  expect(f.runner.expressionInputs(observation)).toEqual({});
  expect(f.fetch).not.toHaveBeenCalled();
  f.runner.set('a', visible, f.send);
  await flush();
  expect(f.runner.expressionInputs(observation)).toEqual({});
  await vi.advanceTimersByTimeAsync(2000);
  expect(f.runner.snapshots(visible)[0]?.dataRev.sequence).toBe(2);
  f.fetch.mockRejectedValueOnce('refresh');
  await vi.advanceTimersByTimeAsync(1000);
  f.runner.remove('a');
  const inputs = { weatherTemperatureC: 12.5, weatherApparentTemperatureC: 11 };
  expect(f.runner.expressionInputs(observation + 1_799_999)).toEqual(inputs);
  expect(f.runner.expressionInputs(observation + 1_799_999)).toEqual(inputs);
  expect(f.runner.expressionInputs(observation + 1_800_000)).toEqual({});
  expect(f.runner.expressionInputs(observation - 1)).toEqual({});
  expect(f.runner.count('weather.home')).toBe(0);
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.fetch).toHaveBeenCalledTimes(4);
  expect(f.send).toHaveBeenCalledTimes(2);
});
it('aborts timed-out work, retries, and ignores the late result', async () => {
  const f = fixture();
  let resolve!: (value: SourceValue) => void;
  let signal!: AbortSignal;
  f.fetch.mockImplementationOnce((input) => {
    signal = input;
    return new Promise((done) => {
      resolve = done;
    });
  });
  f.runner.set('a', scene(), f.send);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(signal.aborted).toBe(true);
  expect(f.send.mock.calls[0]?.[0].data).toEqual({ unavailable: true });
  await vi.advanceTimersByTimeAsync(1000);
  resolve({ value: 99 });
  await flush();
  expect(f.send.mock.calls.at(-1)?.[0].data).toEqual({ value: 1 });
});
