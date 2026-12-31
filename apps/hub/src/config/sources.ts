import type { SceneRepository } from '../scenes/scene-repository.js';
import { openMeteoSource } from '../sources/open-meteo-adapter.js';
import type { SourceDefinition } from '../sources/source-types.js';
import { youtubeFollowersSource } from '../sources/youtube-followers-adapter.js';
import { weatherConfiguration } from './weather.js';
import { youtubeConfiguration } from './youtube.js';
import { validateWebhookSources, webhookConfiguration } from './webhooks.js';

export async function configureSources(
  scenes: SceneRepository,
  environment: NodeJS.ProcessEnv,
  fetchers: { weather?: typeof fetch; youtube?: typeof fetch } = {}
) {
  const weather = weatherConfiguration(environment);
  const youtube = youtubeConfiguration(environment);
  const hooks = webhookConfiguration(environment);
  await scenes.configureValidation((scene) => {
    weather.validateScene(scene);
    youtube.validateScene(scene);
    validateWebhookSources(scene, hooks);
  });
  const sources: SourceDefinition[] = [];
  if (weather.coordinates) sources.push(openMeteoSource(weather.coordinates, fetchers.weather));
  if (youtube.credentials) sources.push(youtubeFollowersSource(youtube.credentials, fetchers.youtube));
  return sources;
}
