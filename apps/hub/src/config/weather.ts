import type { Scene } from '@teletron/protocol';
import { z } from 'zod';

export const coordinate = z
  .string()
  .trim()
  .regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i)
  .transform(Number);
export type Coordinate = z.infer<typeof coordinate>;

export const weatherCoordinatesSchema = z.strictObject({
  latitude: coordinate.pipe(z.number().min(-90).max(90)),
  longitude: coordinate.pipe(z.number().min(-180).max(180)),
});
export type WeatherCoordinates = z.infer<typeof weatherCoordinatesSchema>;
export const weatherConfigurationMessage =
  'weather.home requires WEATHER_LATITUDE and WEATHER_LONGITUDE in the ranges -90 to 90 and -180 to 180, respectively';

export class WeatherConfigurationError extends Error {
  constructor() {
    super(weatherConfigurationMessage);
  }
}

export function weatherConfiguration(environment: NodeJS.ProcessEnv) {
  const parsed = weatherCoordinatesSchema.safeParse({
    latitude: environment['WEATHER_LATITUDE'],
    longitude: environment['WEATHER_LONGITUDE'],
  });
  return {
    coordinates: parsed.data,
    validateScene(scene: Scene) {
      if (!parsed.success && scene.modules.some((module) => module.source === 'weather.home'))
        throw new WeatherConfigurationError();
    },
  };
}
