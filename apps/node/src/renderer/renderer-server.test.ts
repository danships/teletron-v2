import { once } from 'node:events';
import { get } from 'node:http';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { createRenderState } from './render-state.js';
import { startRendererServer } from './renderer-server.js';
import { nextState, readStates } from './sse.fixture.js';

it('parses split and coalesced SSE frames in order', async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of ['event: sta', 'te\ndata: {"revision":1}\n\nevent: state\ndata: {"revision":', '2}\n\n']) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  const states = readStates(stream);
  expect(await nextState(states)).toEqual({ revision: 1 });
  expect(await nextState(states)).toEqual({ revision: 2 });
  await states.return(undefined);
});

it('binds loopback and sends complete current state before updates', async () => {
  const state = createRenderState();
  const server = await startRendererServer(0, state);
  try {
    expect(server.address().address).toBe('127.0.0.1');
    const request = get(`http://127.0.0.1:${server.address().port}/events`);
    const [response] = await once(request, 'response');
    const states = readStates(Readable.toWeb(response) as ReadableStream<Uint8Array>);
    expect(await nextState(states)).toMatchObject({ type: 'complete', offline: true });
    state.ready(true);
    expect(await nextState(states)).toMatchObject({ type: 'complete', offline: false });
    const shell = await fetch(`http://127.0.0.1:${server.address().port}/`);
    expect(shell.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(shell.headers.get('cache-control')).toBe('no-store');
    const script = await fetch(`http://127.0.0.1:${server.address().port}/browser.js`);
    expect(script.status).toBe(200);
    const missing = await fetch(`http://127.0.0.1:${server.address().port}/missing`);
    const post = await fetch(`http://127.0.0.1:${server.address().port}/`, { method: 'POST' });
    expect(missing.status).toBe(404);
    expect(post.status).toBe(405);
    request.destroy();
  } finally {
    server.close();
  }
});

it('AT-SCH10: disables completion when the renderer listens beyond loopback', async () => {
  const server = await startRendererServer(0, createRenderState(), '0.0.0.0', () => true);
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${origin}/done`, {
      method: 'POST',
      headers: { Origin: origin, 'X-Teletron-Completion': 'fixture' },
    });
    expect(response.status).toBe(405);
  } finally {
    server.close();
  }
});
