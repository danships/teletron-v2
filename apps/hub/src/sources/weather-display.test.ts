import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { displayDataUpdateBodySchema, sceneSchema, type DisplayDataUpdateBody } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { weatherConfiguration } from '../config/weather.js';
import { callSceneTool } from '../mcp/scene-tools.js';
import { fixture, frame } from '../sessions/session.fixture.js';
import { openMeteoSource } from './open-meteo-adapter.js';

const example = fileURLToPath(new URL('../../../../examples/scenes/first-display.json', import.meta.url));
const readScene = async () => sceneSchema.parse(JSON.parse(await readFile(example, 'utf8')));
const coordinates = { WEATHER_LATITUDE: '52', WEATHER_LONGITUDE: '5' };

it.each([
  {},
  { WEATHER_LATITUDE: '', WEATHER_LONGITUDE: '5' },
  { WEATHER_LATITUDE: '91', WEATHER_LONGITUDE: '5' },
  { WEATHER_LATITUDE: '52', WEATHER_LONGITUDE: '-181' },
  { WEATHER_LATITUDE: '52', WEATHER_LONGITUDE: 'Infinity' },
  { WEATHER_LATITUDE: 'private invalid latitude', WEATHER_LONGITUDE: '5' },
])('AT-W05: checks coordinates only when an assigned scene requires weather', async (environment) => {
  const f = await fixture();
  try {
    const weather = await readScene();
    const clock = { ...weather, modules: weather.modules.filter((module) => module.mode === 'local') };
    const config = weatherConfiguration(environment);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', clock);
    await expect(f.scenes.configureValidation(config.validateScene)).resolves.toBeUndefined();
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', weather)).rejects.toThrow(
      'WEATHER_LATITUDE and WEATHER_LONGITUDE'
    );

    await f.scenes.configureValidation(weatherConfiguration(coordinates).validateScene);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', weather);
    const validateStartup = () => f.scenes.configureValidation(config.validateScene);
    await expect(validateStartup()).rejects.toThrow('WEATHER_LATITUDE and WEATHER_LONGITUDE');
    await expect(validateStartup()).rejects.not.toThrow('private invalid latitude');
  } finally {
    await f.close();
  }
});

it('AT-W05: accepts the geographic boundaries and zero', () => {
  for (const [WEATHER_LATITUDE, WEATHER_LONGITUDE] of [
    ['-90', '180'],
    ['90', '-180'],
    ['0', '0'],
  ] as const) {
    expect(weatherConfiguration({ WEATHER_LATITUDE, WEATHER_LONGITUDE }).coordinates).toEqual({
      latitude: Number(WEATHER_LATITUDE),
      longitude: Number(WEATHER_LONGITUDE),
    });
  }
});

it('validates weather configuration at the scene tool boundary', async () => {
  const f = await fixture();
  try {
    const input = {
      name: 'wall',
      nodeId: f.node.node_id,
      instance: 'hdmi',
      scene: await readScene(),
      expectedRevision: 0,
    };
    const context = { ...f, actor: { id: 'local-control', log: f.log } };
    const apply = () => callSceneTool('v1_scene_apply', input, context);
    await f.scenes.configureValidation(weatherConfiguration({}).validateScene);
    await expect(apply()).resolves.toMatchObject({ isError: true, structuredContent: { code: 'invalid_spec' } });
    expect(f.node).not.toHaveProperty('assignments');
    await f.scenes.configureValidation(weatherConfiguration(coordinates).validateScene);
    await expect(apply()).resolves.toMatchObject({ isError: false, structuredContent: { revision: 1 } });
  } finally {
    await f.close();
  }
});

it('delivers weather to a ready display and retains its cached value after a refresh fails', async () => {
  const fetchWeather = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ current: { temperature_2m: 12.5, apparent_temperature: 9, weather_code: 61, time: 0 } })
    )
    .mockResolvedValueOnce(new Response('', { status: 503 }));
  const source = openMeteoSource({ latitude: 52, longitude: 5 }, fetchWeather);
  const f = await fixture([source]);
  try {
    const scene = await readScene();
    expect(scene.modules.map((module) => [module.id, module.mode, module.source])).toEqual([
      ['clock', 'local', undefined],
      ['weather', 'data', 'weather.home'],
      ['followers', 'data', 'youtube.followers'],
    ]);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    expect(fetchWeather).not.toHaveBeenCalled();
    const socket = await f.connect();
    const types: string[] = [];
    const updates: DisplayDataUpdateBody[] = [];
    socket.on('message', (raw) => {
      const value = JSON.parse(String(raw));
      types.push(value.type);
      if (value.type === 'display.data.update') updates.push(displayDataUpdateBodySchema.parse(value.body));
    });
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    socket.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(types).toEqual(['welcome', 'display.scene.set', 'session.ready', 'display.data.update']);
    const data = {
      temperature: { current: 12.5, apparent: 9 },
      icon: 'weather-rain',
      observedAt: '1970-01-01T00:00:00.000Z',
    };
    expect(updates[0]).toMatchObject({ moduleId: 'weather', data });
    await vi.advanceTimersByTimeAsync(source.intervalMs);
    expect(fetchWeather).toHaveBeenCalledTimes(2);
    expect(f.log).toHaveBeenCalledWith(expect.objectContaining({ event: 'source.refresh', outcome: 'failure' }));
    const response = once(socket, 'message');
    socket.send(JSON.stringify(frame('display.resync', { address: 'pi/hdmi' })));
    const [raw] = await response;
    expect(JSON.parse(String(raw)).body.data).toEqual([{ moduleId: 'weather', data, dataRev: updates[0]?.dataRev }]);
    expect(updates).toHaveLength(1);
  } finally {
    await f.close();
    vi.useRealTimers();
  }
});
