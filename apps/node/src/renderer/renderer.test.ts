import { Window } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderScene } from './scene-renderer.js';
import { createRenderState } from './render-state.js';
import { componentSchema, sceneSchema } from '@teletron/protocol';
import { renderComponent } from './components.js';

const scene = {
  target: 'web',
  theme: 'dark',
  grid: { rows: 1, columns: 2, gap: 'small', padding: 'medium' },
  modules: [
    {
      id: 'clock',
      mode: 'local',
      placement: { row: 1, column: 1, rowSpan: 1, columnSpan: 1 },
      component: {
        type: 'text',
        value: { type: 'clock', format: 'HH:mm' },
        size: 'large',
        weight: 'bold',
        tone: 'default',
      },
    },
    {
      id: 'weather',
      mode: 'data',
      source: 'weather.home',
      placement: { row: 1, column: 2, rowSpan: 1, columnSpan: 1 },
      component: {
        type: 'big-number',
        value: { type: 'data', path: 'temperature' },
        size: 'hero',
        weight: 'regular',
        tone: 'accent',
      },
    },
  ],
} as const;
const styles = ['small', 'medium', 'large', 'x-large', 'hero'].flatMap((size) =>
  ['regular', 'bold'].flatMap((weight) =>
    ['default', 'muted', 'accent', 'warning'].map((tone) => ({ size, weight, tone }))
  )
);

describe('renderer acceptance', () => {
  it('AT-SCH10: the selected clock displays a countdown and cancels completion when replaced', () => {
    vi.useFakeTimers();
    try {
      const root = new Window().document.createElement('main') as unknown as HTMLElement;
      const display = { address: 'pi/hdmi', sceneRev: 1, scene: sceneSchema.parse(scene) };
      const complete = vi.fn();
      const state = {
        type: 'complete' as const,
        revision: 1,
        display,
        offline: false,
        completion: { token: 'fixture', moduleId: 'clock' },
      };
      const deadlineMs = Date.now() + 5000;
      const stop = renderScene(root, state, { deadlineMs, complete });
      expect(root.querySelector('.column-1 output')?.textContent).toBe('5 s');
      vi.advanceTimersByTime(2000);
      stop();
      const stopReplay = renderScene(root, state, { deadlineMs, complete });
      expect(root.querySelector('.column-1 output')?.textContent).toBe('3 s');
      vi.advanceTimersByTime(3000);
      expect(complete).toHaveBeenCalledOnce();
      stopReplay();
      const stopReplaced = renderScene(root, state, { deadlineMs: Date.now() + 5000, complete });
      stopReplaced();
      vi.advanceTimersByTime(5000);
      expect(complete).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders grid, unavailable data, and an offline clock that advances', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
    const window = new Window();
    const root = window.document.createElement('main');
    const state = createRenderState();
    state.update({ address: 'pi/hdmi', sceneRev: 1, scene: sceneSchema.parse(scene), data: [] });
    const stop = renderScene(root as unknown as HTMLElement, state.current());
    expect(root.textContent).toContain('Offline');
    expect(root.textContent).toContain('12:00');
    expect(root.textContent).toContain('Unavailable');
    expect(root.querySelector('.column-2')).not.toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(root.textContent).toContain('12:01');
    stop();
    vi.useRealTimers();
  });

  it('AT-Y06: renders the rounded follower label and formats the subscriber count', () => {
    const root = new Window().document.createElement('main');
    const state = createRenderState();
    const full = sceneSchema.parse({
      ...scene,
      grid: { ...scene.grid, columns: 3 },
      modules: [
        ...scene.modules,
        {
          id: 'followers',
          mode: 'data',
          source: 'youtube.followers',
          placement: { row: 1, column: 3, rowSpan: 1, columnSpan: 1 },
          component: {
            type: 'stack',
            direction: 'column',
            alignment: 'start',
            gap: 'small',
            children: [
              {
                type: 'text',
                value: { type: 'literal', value: 'Rounded followers' },
                size: 'small',
                weight: 'regular',
                tone: 'muted',
              },
              {
                type: 'big-number',
                value: { type: 'data', path: 'count' },
                size: 'hero',
                weight: 'bold',
                tone: 'default',
              },
            ],
          },
        },
      ],
    });
    state.update({
      address: 'pi/hdmi',
      sceneRev: 1,
      scene: full,
      data: [
        {
          moduleId: 'weather',
          dataRev: { generation: '00000000-0000-4000-8000-000000000002', sequence: 1 },
          data: { temperature: 19 },
        },
        {
          moduleId: 'followers',
          dataRev: { generation: '00000000-0000-4000-8000-000000000002', sequence: 1 },
          data: { count: 123_000 },
        },
      ],
    });
    state.ready(true);
    let stop = renderScene(root as unknown as HTMLElement, state.current());
    expect(root.querySelector('.column-2')?.textContent).toBe('19');
    expect(root.querySelector('.column-1')?.textContent).toMatch(/\d\d:\d\d/);
    expect(root.querySelector('.column-3 .text')?.textContent).toBe('Rounded followers');
    expect(root.querySelector('.column-3 .big-number')?.textContent).toBe((123_000).toLocaleString());
    state.ready(false);
    stop();
    stop = renderScene(root as unknown as HTMLElement, state.current());
    expect(root.textContent).toContain('Offline');
    expect(root.querySelector('.column-2')?.textContent).toBe('19');
    state.ready(true);
    stop();
    stop = renderScene(root as unknown as HTMLElement, state.current());
    expect(root.textContent).not.toContain('Offline');
    stop();
  });

  it('renders fixed components as text and uses a neutral icon fallback', () => {
    const document = new Window().document as unknown as Document;
    const component = sceneSchema.parse({
      ...scene,
      modules: [
        {
          ...scene.modules[0],
          component: {
            type: 'stack',
            direction: 'column',
            alignment: 'center',
            gap: 'large',
            children: [
              {
                type: 'text',
                value: { type: 'literal', value: '<img src=x>' },
                size: 'small',
                weight: 'bold',
                tone: 'warning',
              },
              { type: 'icon', value: { type: 'data', path: 'icon' } },
            ],
          },
        },
      ],
    }).modules[0];
    if (!component) throw new Error('Missing component');
    const element = renderComponent(document, component.component, { icon: 'invalid' }, []);
    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toContain('<img src=x>');
    expect(element.querySelector('.icon')?.textContent).toBe('☁');
    expect(
      renderComponent(document, component.component, { icon: 'toString' }, []).querySelector('.icon')?.textContent
    ).toBe('☁');
    expect(
      renderComponent(document, component.component, { icon: 'constructor' }, []).querySelector('.icon')?.textContent
    ).toBe('☁');
    expect(element.className).toBe('stack column align-center gap-large');
  });

  it('maps all permitted style tokens to renderer classes', () => {
    const document = new Window().document as unknown as Document;
    for (const { size, weight, tone } of styles) {
      const component = componentSchema.parse({
        type: 'text',
        value: { type: 'literal', value: 'value' },
        size,
        weight,
        tone,
      });
      const element = renderComponent(document, component, undefined, []);
      expect(element.className).toBe(`text size-${size} weight-${weight} tone-${tone}`);
      expect(element.textContent).toBe('value');
    }
  });

  it('maps stack layouts and every icon token without adding markup', () => {
    const document = new Window().document as unknown as Document;
    const icons = [
      'weather-clear',
      'weather-partly-cloudy',
      'weather-cloudy',
      'weather-fog',
      'weather-drizzle',
      'weather-rain',
      'weather-snow',
      'weather-thunderstorm',
      'weather-unknown',
      'people',
    ];
    for (const direction of ['row', 'column']) {
      for (const alignment of ['start', 'center', 'end']) {
        const component = componentSchema.parse({
          type: 'stack',
          direction,
          alignment,
          gap: 'none',
          children: icons.slice(0, 8).map((value) => ({ type: 'icon', value: { type: 'literal', value } })),
        });
        const element = renderComponent(document, component, undefined, []);
        expect(element.className).toBe(`stack ${direction} align-${alignment} gap-none`);
        expect(element.querySelectorAll('.icon')).toHaveLength(8);
        expect([...element.children].every((child) => child.textContent && child.children.length === 0)).toBe(true);
      }
    }
    for (const icon of icons.slice(8)) {
      const component = componentSchema.parse({ type: 'icon', value: { type: 'literal', value: icon } });
      expect(renderComponent(document, component, undefined, []).textContent).not.toBe('');
    }
  });
});
