import type { SceneRepository } from '../scenes/scene-repository.js';
import { openMeteoSource } from '../sources/open-meteo-adapter.js';
import type { SourceDefinition } from '../sources/source-types.js';
import { youtubeFollowersSource } from '../sources/youtube-followers-adapter.js';
import { weatherConfiguration } from './weather.js';
import { youtubeConfiguration } from './youtube.js';

export async function configureSources(
  scenes: SceneRepository,
  environment: NodeJS.ProcessEnv,
  fetchers: { weather?: typeof fetch; youtube?: typeof fetch } = {}
) {
  const weather = weatherConfiguration(environment);
  const youtube = youtubeConfiguration(environment);
  if (!weather.coordinates || !youtube.credentials)
    await scenes.configureValidation((scene) => {
      weather.validateScene(scene);
      youtube.validateScene(scene);
    });
  const sources: SourceDefinition[] = [];
  if (weather.coordinates) sources.push(openMeteoSource(weather.coordinates, fetchers.weather));
  if (youtube.credentials) sources.push(youtubeFollowersSource(youtube.credentials, fetchers.youtube));
  return sources;
}
