import { renderComponent } from './components.js';
import type { RenderState } from './render-state.js';

export function renderScene(root: HTMLElement, state: RenderState): () => void {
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
  for (const module of scene.modules) {
    const cell = document.createElement('section');
    const { row, column, rowSpan, columnSpan } = module.placement;
    cell.className = `row-${row} column-${column} row-span-${rowSpan} column-span-${columnSpan}`;
    const data = display.data?.find((item) => item.moduleId === module.id)?.data;
    cell.append(renderComponent(document, module.component, data, clocks));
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
  return () => clearTimeout(timer);
}
