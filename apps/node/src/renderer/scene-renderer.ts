import { renderComponent } from './components.js';
import type { RenderState } from './render-state.js';

type Countdown = { deadlineMs: number; complete: () => void };

function showCountdown(cell: HTMLElement, state: RenderState, moduleId: string, countdown?: Countdown) {
  if (!countdown || state.offline || moduleId !== state.completion?.moduleId) return undefined;
  const { deadlineMs, complete } = countdown;
  const output = cell.ownerDocument.createElement('output');
  cell.append(output);
  let timer: ReturnType<typeof setTimeout>;
  function tick() {
    const remaining = deadlineMs - Date.now();
    output.textContent = `${Math.max(0, Math.ceil(remaining / 1000))} s`;
    if (remaining <= 0) complete();
    else timer = setTimeout(tick, remaining % 1000 || 1000);
  }
  tick();
  return () => clearTimeout(timer);
}

export function renderScene(root: HTMLElement, state: RenderState, countdown?: Countdown): () => void {
  root.replaceChildren();
  const document = root.ownerDocument;
  const marker = document.createElement('div');
  marker.className = 'offline';
  marker.textContent = state.offline ? 'Offline' : '';
  root.append(marker);
  const display = state.display;
  if (!display) return () => undefined;
  const { scene } = display;
  const grid = document.createElement('div');
  grid.className = `grid rows-${scene.grid.rows} columns-${scene.grid.columns} gap-${scene.grid.gap} padding-${scene.grid.padding}`;
  const clocks: { update: () => void; seconds: boolean }[] = [];
  let stopCountdown: (() => void) | undefined;
  for (const module of scene.modules) {
    const cell = document.createElement('section');
    const { row, column, rowSpan, columnSpan } = module.placement;
    cell.className = `row-${row} column-${column} row-span-${rowSpan} column-span-${columnSpan}`;
    const data = display.data?.find((item) => item.moduleId === module.id)?.data;
    cell.append(renderComponent(document, module.component, data, clocks));
    stopCountdown ??= showCountdown(cell, state, module.id, countdown);
    grid.append(cell);
  }
  root.append(grid);
  let timer: ReturnType<typeof setTimeout>;
  const interval = clocks.some((clock) => clock.seconds) ? 1000 : 60_000;
  function tick() {
    for (const clock of clocks) clock.update();
    timer = setTimeout(tick, interval - (Date.now() % interval));
  }
  if (clocks.length > 0) timer = setTimeout(tick, interval - (Date.now() % interval));
  return () => {
    clearTimeout(timer);
    stopCountdown?.();
  };
}
