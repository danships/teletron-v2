import type { YoutubeCredentials } from '../config/youtube.js';
import type { SourceDefinition } from './source-types.js';
import { youtubeResponseSchema } from './youtube-response.js';

const unavailable = 'YouTube subscriber count unavailable';

export function youtubeFollowersSource(credentials: YoutubeCredentials, fetchYoutube = fetch): SourceDefinition {
  const url = new URL('https://youtube.googleapis.com/youtube/v3/channels');
  url.search = new URLSearchParams({
    part: 'statistics',
    fields: 'items(statistics(hiddenSubscriberCount,subscriberCount))',
    id: credentials.channelId,
    key: credentials.key,
  }).toString();
  return {
    id: 'youtube.followers',
    intervalMs: 5 * 60_000,
    freshMs: 10 * 60_000,
    unavailable: { unavailable: true, reason: unavailable },
    async fetch(signal) {
      try {
        const response = await fetchYoutube(url, { signal, redirect: 'error' });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(unavailable);
        }
        const { items } = youtubeResponseSchema.parse(await response.json());
        return { count: items[0].statistics.subscriberCount, rounded: true, retrievedAt: new Date().toISOString() };
      } catch {
        throw new Error(unavailable);
      }
    },
  };
}
