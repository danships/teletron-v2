import type { Component, LeafValue } from '@teletron/protocol';

const icons: Record<string, string> = {
  'weather-clear': '☀',
  'weather-partly-cloudy': '⛅',
  'weather-cloudy': '☁',
  'weather-fog': '☁',
  'weather-drizzle': '☂',
  'weather-rain': '☂',
  'weather-snow': '❄',
  'weather-thunderstorm': 'ϟ',
  'weather-unknown': '☁',
  people: '♟',
};

function resolve(value: LeafValue, data: unknown): string | number {
  if (value.type === 'literal') return String(value.value);
  if (value.type === 'clock') {
    const now = new Date();
    const parts = [now.getHours(), now.getMinutes(), ...(value.format === 'HH:mm:ss' ? [now.getSeconds()] : [])];
    return parts.map((part) => String(part).padStart(2, '0')).join(':');
  }
  let result: unknown = data;
  for (const part of value.path.split('.')) {
    if (typeof result !== 'object' || result === null || !Object.hasOwn(result, part)) return 'Unavailable';
    result = (result as Record<string, unknown>)[part];
  }
  return typeof result === 'string' || typeof result === 'number' ? result : 'Unavailable';
}

export function renderComponent(
  document: Document,
  component: Component,
  data: unknown,
  clocks: { update: () => void; seconds: boolean }[]
): HTMLElement {
  const element = document.createElement('div');
  if (component.type === 'stack') {
    element.className = `stack ${component.direction} align-${component.alignment} gap-${component.gap}`;
    for (const child of component.children) element.append(renderComponent(document, child, data, clocks));
    return element;
  }
  element.className =
    component.type === 'icon'
      ? 'icon'
      : `${component.type} size-${component.size} weight-${component.weight} tone-${component.tone}`;
  const update = () => {
    const resolved = resolve(component.value, data);
    const value =
      component.type === 'big-number' && typeof resolved === 'number' && Number.isSafeInteger(resolved)
        ? resolved.toLocaleString()
        : String(resolved);
    element.textContent =
      component.type === 'icon' && value !== 'Unavailable'
        ? ((Object.hasOwn(icons, value) ? icons[value] : icons['weather-unknown']) ?? '')
        : value;
  };
  update();
  if (component.value.type === 'clock') clocks.push({ update, seconds: component.value.format === 'HH:mm:ss' });
  return element;
}
