import type { IconToken } from '@teletron/protocol';

const icons = new Map<number, IconToken>([
  [0, 'weather-clear'],
  [1, 'weather-partly-cloudy'],
  [2, 'weather-partly-cloudy'],
  [3, 'weather-cloudy'],
  [45, 'weather-fog'],
  [48, 'weather-fog'],
  [51, 'weather-drizzle'],
  [53, 'weather-drizzle'],
  [55, 'weather-drizzle'],
  [56, 'weather-drizzle'],
  [57, 'weather-drizzle'],
  [61, 'weather-rain'],
  [63, 'weather-rain'],
  [65, 'weather-rain'],
  [66, 'weather-rain'],
  [67, 'weather-rain'],
  [71, 'weather-snow'],
  [73, 'weather-snow'],
  [75, 'weather-snow'],
  [77, 'weather-snow'],
  [80, 'weather-rain'],
  [81, 'weather-rain'],
  [82, 'weather-rain'],
  [85, 'weather-snow'],
  [86, 'weather-snow'],
  [95, 'weather-thunderstorm'],
  [96, 'weather-thunderstorm'],
  [99, 'weather-thunderstorm'],
]);

export function weatherIcon(code: number): IconToken {
  return icons.get(code) ?? 'weather-unknown';
}
