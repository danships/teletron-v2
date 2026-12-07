import { once } from 'node:events';
import { get } from 'node:http';
import { expect, it } from 'vitest';
import { createRenderState } from './render-state.js';
import { startRendererServer } from './renderer-server.js';

it('binds loopback and sends complete current state before updates', async () => {
  const state = createRenderState();
  const server = await startRendererServer(0, state);
  try {
    expect(server.address().address).toBe('127.0.0.1');
    const request = get(`http://127.0.0.1:${server.address().port}/events`);
    const [response] = await once(request, 'response');
    const [chunk] = await once(response, 'data');
    expect(String(chunk)).toContain('event: state');
    expect(String(chunk)).toContain('"offline":true');
    state.ready(true);
    const [update] = await once(response, 'data');
    expect(String(update)).toContain('"offline":false');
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
