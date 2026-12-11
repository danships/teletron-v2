import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sceneSchema } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { youtubeConfiguration, youtubeCredentialsSchema } from '../config/youtube.js';
import { fixture } from '../sessions/session.fixture.js';
import { youtubeFollowersSource } from './youtube-followers-adapter.js';

const credentials = { key: randomUUID(), channelId: 'fixture-channel' };
const example = new URL('../../../../examples/scenes/first-display.json', import.meta.url);
const scene = async () => sceneSchema.parse(JSON.parse(await readFile(example, 'utf8')));
const items = (subscriberCount: unknown, hiddenSubscriberCount: unknown = false) => ({
  items: [{ statistics: { subscriberCount, hiddenSubscriberCount } }],
});

it.each([0, 123_000, Number.MAX_SAFE_INTEGER])('AT-Y01, AT-Y02, AT-Y04: maps public count %s', async (count) => {
  const fetchYoutube = vi.fn<typeof fetch>().mockResolvedValue(Response.json(items(String(count))));
  const source = youtubeFollowersSource(credentials, fetchYoutube);
  const f = await fixture([source]);
  const retrievedAt = '2026-12-12T12:00:00.000Z';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(retrievedAt));
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', await scene());
    expect(fetchYoutube).not.toHaveBeenCalled();
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (raw) => frames.push(String(raw)));
    socket.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(frames).toHaveLength(4));
    const [url, options] = fetchYoutube.mock.calls[0] ?? [];
    expect(String(url).split('?', 1)[0]).toBe('https://youtube.googleapis.com/youtube/v3/channels');
    expect(Object.fromEntries(new URL(String(url)).searchParams)).toMatchObject({
      part: 'statistics',
      fields: 'items(statistics(hiddenSubscriberCount,subscriberCount))',
      id: credentials.channelId,
      key: credentials.key,
    });
    expect(options).toMatchObject({ signal: expect.any(AbortSignal), redirect: 'error' });
    expect(source).toMatchObject({ intervalMs: 300_000, freshMs: 600_000 });
    expect(JSON.parse(frames[3]!).type).toBe('display.data.update');
    expect(JSON.parse(frames[3]!).body).toMatchObject({
      moduleId: 'followers',
      data: { count, rounded: true, retrievedAt: expect.stringMatching(/^2026-12-12T12:00:00\.\d{3}Z$/) },
    });
    expect(JSON.stringify([frames, f.log.mock.calls])).not.toContain(credentials.key);
  } finally {
    await f.close();
    vi.useRealTimers();
  }
});

it.each([
  ['hidden', () => Response.json(items('123000', true))],
  ['empty', () => Response.json({ items: [] })],
  ['multiple', () => Response.json({ items: [...items('1').items, ...items('2').items] })],
  ['unsafe', () => Response.json(items('9007199254740992'))],
  ['non-decimal', () => Response.json(items('1e3'))],
  ['missing visibility', () => Response.json({ items: [{ statistics: { subscriberCount: '1' } }] })],
  ['unknown field', () => Response.json({ ...items('1'), unexpected: credentials.key })],
  ['HTTP', () => new Response(credentials.key, { status: 403 })],
  ['invalid JSON', () => new Response(credentials.key)],
  [
    'transport',
    () => {
      throw new Error(credentials.key);
    },
  ],
])('AT-Y03, AT-Y04: %s failures use the shared unavailable state with a safe reason', async (_label, respond) => {
  const fetchYoutube = vi.fn<typeof fetch>().mockImplementation(async () => respond());
  const source = youtubeFollowersSource(credentials, fetchYoutube);
  const f = await fixture([source]);
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', await scene());
    const socket = await f.connect();
    const frames: string[] = [];
    socket.on('message', (raw) => frames.push(String(raw)));
    socket.send(JSON.stringify(f.hello()));
    await vi.waitFor(() => expect(frames).toHaveLength(4));
    expect(JSON.parse(frames[3]!).body).toMatchObject({
      moduleId: 'followers',
      data: { unavailable: true, reason: 'YouTube subscriber count unavailable' },
    });
    expect(f.log).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 'youtube.followers',
        outcome: 'failure',
        category: 'unavailable',
        durationMs: expect.any(Number),
      })
    );
    expect(JSON.stringify([frames, f.log.mock.calls])).not.toContain(credentials.key);
  } finally {
    await f.close();
  }
});

it('AT-Y05: the credential schema rejects extra fields', () => {
  expect(youtubeCredentialsSchema.safeParse({ ...credentials, unexpected: true }).success).toBe(false);
});

it.each([
  { YOUTUBE_CHANNEL_ID: credentials.channelId },
  { YOUTUBE_API_KEY: credentials.key, YOUTUBE_CHANNEL_ID: '  ' },
])('AT-Y05: checks assigned scenes for missing credentials at startup', async (environment) => {
  const f = await fixture();
  try {
    const wall = await scene();
    const config = youtubeConfiguration(environment);
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', {
      ...wall,
      modules: wall.modules.filter((module) => module.source !== 'youtube.followers'),
    });
    await expect(f.scenes.configureValidation(config.validateScene)).resolves.toBeUndefined();
    await expect(f.scenes.apply('wall', f.node.node_id, 'hdmi', wall)).rejects.toThrow(
      'youtube.followers requires YOUTUBE_API_KEY and YOUTUBE_CHANNEL_ID'
    );
    await f.scenes.configureValidation(
      youtubeConfiguration({
        YOUTUBE_API_KEY: credentials.key,
        YOUTUBE_CHANNEL_ID: credentials.channelId,
      }).validateScene
    );
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', wall);
    const startup = f.scenes.configureValidation(config.validateScene);
    await expect(startup).rejects.toThrow('youtube.followers requires YOUTUBE_API_KEY and YOUTUBE_CHANNEL_ID');
    await expect(startup).rejects.not.toThrow(credentials.key);
  } finally {
    await f.close();
  }
});
