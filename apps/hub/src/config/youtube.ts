import type { Scene } from '@teletron/protocol';
import { z } from 'zod';

export const youtubeCredentialsSchema = z.strictObject({
  key: z.string().trim().min(1),
  channelId: z.string().trim().min(1),
});
export type YoutubeCredentials = z.infer<typeof youtubeCredentialsSchema>;

export const youtubeConfigurationMessage = 'youtube.followers requires YOUTUBE_API_KEY and YOUTUBE_CHANNEL_ID';

export class YoutubeConfigurationError extends Error {
  constructor() {
    super(youtubeConfigurationMessage);
  }
}

export function youtubeConfiguration(environment: NodeJS.ProcessEnv) {
  const parsed = youtubeCredentialsSchema.safeParse({
    key: environment['YOUTUBE_API_KEY'],
    channelId: environment['YOUTUBE_CHANNEL_ID'],
  });
  return {
    credentials: parsed.data,
    validateScene(scene: Scene) {
      if (!parsed.success && scene.modules.some((module) => module.source === 'youtube.followers'))
        throw new YoutubeConfigurationError();
    },
  };
}
