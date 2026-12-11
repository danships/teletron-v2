import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { openMeteoSource } from './open-meteo-adapter.js';
import { SourceRunner } from './source-runner.js';

const coordinates = { latitude: 52.09, longitude: 5.12 };
const current = {
  temperature_2m: 12.5,
  apparent_temperature: 9.3,
  weather_code: 3,
  time: 1_767_268_800,
  interval: 900,
};
const payload = { current, current_units: { temperature_2m: '°C' }, latitude: 52.1 };
const scene = {
  address: 'pi/hdmi',
  sceneRev: 1,
  scene: { modules: [{ id: 'weather', source: 'weather.home' as const }] },
};

function subscribe(fetchWeather: typeof fetch) {
  vi.useFakeTimers();
  const log = vi.fn();
  const send = vi.fn();
  const source = openMeteoSource(coordinates, fetchWeather);
  const runner = new SourceRunner(randomUUID(), [source], log);
  runner.set('display', scene, send);
  return { log, send };
}

afterEach(() => vi.useRealTimers());

it('AT-W01: requests only current weather fields in Celsius when subscribed', async () => {
  const fetchWeather = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload));
  const { send } = subscribe(fetchWeather);
  await vi.advanceTimersByTimeAsync(0);
  const [url, options] = fetchWeather.mock.calls[0]!;
  expect(url).toBeInstanceOf(URL);
  const request = new URL(String(url));
  expect(request.origin + request.pathname).toBe('https://api.open-meteo.com/v1/forecast');
  expect(Object.fromEntries(request.searchParams)).toEqual({
    latitude: '52.09',
    longitude: '5.12',
    current: 'temperature_2m,apparent_temperature,weather_code',
    temperature_unit: 'celsius',
    timeformat: 'unixtime',
  });
  expect(options).toEqual({ signal: expect.any(AbortSignal), redirect: 'error' });
  expect(send).toHaveBeenCalledOnce();
});

it.each([
  ['weather-clear', [0]],
  ['weather-partly-cloudy', [1, 2]],
  ['weather-cloudy', [3]],
  ['weather-fog', [45, 48]],
  ['weather-drizzle', [51, 53, 55, 56, 57]],
  ['weather-rain', [61, 63, 65, 66, 67, 80, 81, 82]],
  ['weather-snow', [71, 73, 75, 77, 85, 86]],
  ['weather-thunderstorm', [95, 96, 99]],
  ['weather-unknown', [42, 100]],
])('AT-W02 and AT-W03: maps %s with numeric temperatures and UTC observation time', async (icon, codes) => {
  for (const weather_code of codes) {
    const fetchWeather = async () => Response.json({ ...payload, current: { ...current, weather_code } });
    const source = openMeteoSource(coordinates, fetchWeather);
    expect(await source.fetch(new AbortController().signal)).toEqual({
      temperature: { current: 12.5, apparent: 9.3 },
      icon,
      observedAt: '2026-01-01T12:00:00.000Z',
    });
  }
});

it.each([
  () => new Response('private response', { status: 503 }),
  () => new Response('private invalid JSON'),
  () => Response.json({ error: true, reason: 'private API error' }),
  () => Response.json({ ...payload, error: true }),
  () => Response.json({ current: { ...current, apparent_temperature: undefined } }),
  () => new Response(JSON.stringify(payload).replace('12.5', '1e400')),
  () => Response.json({ current: { ...current, weather_code: '3' } }),
  () => Response.json({ current: { ...current, weather_code: 1.5 } }),
  () => Response.json({ current: { ...current, time: '2026-01-01T12:00' } }),
])('AT-W04: publishes unavailable for HTTP and response failures and logs safely', async (response) => {
  const { log, send } = subscribe(async () => response());
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ data: { unavailable: true } }));
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ sourceId: 'weather.home', outcome: 'failure', category: 'unavailable', durationMs: 0 })
  );
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/52\.09|5\.12|private|api\.open-meteo/);
});

it('AT-W04: aborts fetch after 10 seconds and retries on the normal interval', async () => {
  const fetchWeather = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(() => {}));
  fetchWeather.mockResolvedValueOnce(Response.json(payload));
  const { send } = subscribe(fetchWeather);
  await vi.advanceTimersByTimeAsync(9999);
  const signal = fetchWeather.mock.calls[0]![1]?.signal;
  expect(signal?.aborted).toBe(false);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(signal?.aborted).toBe(true);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ data: { unavailable: true } }));
  await vi.advanceTimersByTimeAsync(15 * 60_000);
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ icon: 'weather-cloudy' }) })
  );
});
