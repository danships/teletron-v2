import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { displayDataUpdateBodySchema, sceneSchema, type DisplayDataUpdateBody } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { weatherConfiguration } from '../config/weather.js';
import { startControlServer } from '../control/control-server.js';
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

it.skipIf(process.platform === 'win32')('assigns the first-display example via the scene CLI', async () => {
  const f = await fixture();
  const directory = await mkdtemp(path.join(tmpdir(), 'teletron-weather-'));
  const socket = path.join(directory, 'hub.sock');
  const cli = fileURLToPath(new URL('../../dist/scene-cli.js', import.meta.url));
  const run = promisify(execFile);
  try {
    const control = await startControlServer(socket, f.nodes, async () => {}, { scenes: f.scenes });
    try {
      const apply = () =>
        run(process.execPath, [cli, 'wall', f.node.node_id, 'hdmi', example], {
          env: { ...process.env, HUB_CONTROL_SOCKET: socket },
        });
      await f.scenes.configureValidation(weatherConfiguration({}).validateScene);
      await expect(apply()).rejects.toMatchObject({
        stderr: expect.stringContaining('WEATHER_LATITUDE and WEATHER_LONGITUDE'),
      });
      await f.scenes.configureValidation(weatherConfiguration(coordinates).validateScene);
      const { stdout } = await apply();
      expect(JSON.parse(stdout)).toMatchObject({ ok: true, revision: 1 });
    } finally {
      await control.close();
    }
  } finally {
    await f.close();
    await rm(directory, { recursive: true, force: true });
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
