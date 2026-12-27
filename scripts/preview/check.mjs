const url = process.argv[2] ?? 'http://127.0.0.1:8081';
const revision = process.argv[3];
const signal = AbortSignal.timeout(5000);
async function request(path, method = 'GET') {
  const response = await fetch(new URL(path, url), { method, signal, redirect: 'error' });
  if (revision && response.headers.get('x-teletron-preview-revision') !== revision) {
    throw new Error('Unexpected preview revision');
  }
  return response;
}

const page = await request('/');
if (!page.ok || !(await page.text()).includes('src="/browser.js"')) throw new Error('Renderer page unavailable');
for (const path of ['/browser.js', '/scene-renderer.js', '/components.js', '/renderer.css']) {
  const asset = await request(path);
  if (!asset.ok || !(await asset.text())) throw new Error(`Renderer asset unavailable: ${path}`);
}
for (const [method, status] of [
  ['GET', 404],
  ['POST', 405],
]) {
  const response = await request('/mcp', method);
  if (response.status !== status || (await response.text()) !== '') throw new Error('Public preview MCP route is open');
}

const events = await request('/events');
if (!events.ok || !events.headers.get('content-type')?.startsWith('text/event-stream')) {
  throw new Error('Renderer stream unavailable');
}
const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
async function readClockAddress() {
  let pending = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('Renderer stream closed early');
    pending += chunk.value;
    if (pending.length > 65_536) throw new Error('Renderer event is too large');
    const frames = pending.split('\n\n');
    pending = frames.pop();
    for (const frame of frames) {
      if (!frame.startsWith('event: state\n')) continue;
      const data = frame.split('\n').find((line) => line.startsWith('data: '));
      const state = JSON.parse(data?.slice(6) ?? '{}');
      const clock = state.display?.scene?.modules?.find((module) => module.id === 'clock');
      if (state.offline === false && clock?.component?.value?.type === 'clock' && state.display.address) {
        return state.display.address;
      }
    }
  }
}

try {
  console.log(await readClockAddress());
} finally {
  await reader.cancel();
}
