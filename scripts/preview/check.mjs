const url = process.argv[2] ?? 'http://127.0.0.1:8081';
const revision = process.argv[3];
const signal = AbortSignal.timeout(5000);
const page = await fetch(url, { signal });
if (!page.ok || !(await page.text()).includes('src="/browser.js"')) throw new Error('Renderer page unavailable');
if (revision && page.headers.get('x-teletron-preview-revision') !== revision) {
  throw new Error('Unexpected preview revision');
}
for (const path of ['/browser.js', '/scene-renderer.js', '/components.js', '/renderer.css']) {
  const asset = await fetch(new URL(path, url), { signal });
  if (!asset.ok || !(await asset.text())) throw new Error(`Renderer asset unavailable: ${path}`);
}

const events = await fetch(new URL('/events', url), { signal });
if (!events.ok || !events.headers.get('content-type')?.startsWith('text/event-stream')) {
  throw new Error('Renderer stream unavailable');
}
const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
let pending = '';
try {
  while (!pending.includes('\n\n')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('Renderer stream closed early');
    pending += chunk.value;
  }
  const data = pending
    .split('\n\n')[0]
    .split('\n')
    .find((line) => line.startsWith('data: '));
  const state = JSON.parse(data?.slice(6) ?? '{}');
  if (state.offline !== false || state.display?.scene?.modules?.[0]?.id !== 'clock') {
    throw new Error('Renderer has not received the preview scene');
  }
} finally {
  await reader.cancel();
}
