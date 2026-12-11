import type { WeatherCoordinates } from '../config/weather.js';
import { openMeteoResponseSchema } from './open-meteo-response.js';
import type { SourceDefinition } from './source-types.js';
import { weatherIcon } from './weather-icons.js';

export function openMeteoSource(coordinates: WeatherCoordinates, fetchWeather = fetch): SourceDefinition {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(coordinates.latitude),
    longitude: String(coordinates.longitude),
    current: 'temperature_2m,apparent_temperature,weather_code',
    temperature_unit: 'celsius',
    timeformat: 'unixtime',
  }).toString();
  return {
    id: 'weather.home',
    intervalMs: 15 * 60_000,
    freshMs: 30 * 60_000,
    unavailable: { unavailable: true },
    async fetch(signal) {
      const response = await fetchWeather(url, { signal, redirect: 'error' });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Open-Meteo request failed');
      }
      const parsed = openMeteoResponseSchema.safeParse(await response.json());
      if (!parsed.success) throw new Error('Invalid Open-Meteo response');
      const current = parsed.data.current;
      return {
        temperature: { current: current.temperature_2m, apparent: current.apparent_temperature },
        icon: weatherIcon(current.weather_code),
        observedAt: new Date(current.time * 1000).toISOString(),
      };
    },
  };
}
