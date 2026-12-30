import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it } from 'vitest';
import { fixture } from '../sessions/session.fixture.js';
import { createSessionServer } from '../sessions/websocket-server.js';

it('keeps webhook, MCP and websocket routes isolated on the shared listener', async () => {
  const base = await fixture();
  const mcpOptions = {
    host: '127.0.0.1',
    authenticate: async (token: string) => (token === 'agent-token' ? { agent_id: 'agent' } : undefined),
  };
  const server = createSessionServer(base.nodes, {
    mcp: mcpOptions,
    webhooks: [{ id: 'door', type: 'door.open', category: 'home', secret: 'hook-token' }],
  });
  await server.listen(0);
  const address = server.http.address();
  if (!address || typeof address === 'string') throw new Error('missing address');
  const url = `http://127.0.0.1:${address.port}`;
  mcpOptions.host = new URL(url).host;
  try {
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await once(socket, 'open');
    const response = await fetch(`${url}/webhooks/door`, {
      method: 'POST',
      headers: { authorization: 'Bearer hook-token', 'content-type': 'application/json' },
      body: '{"value":1}',
    });
    expect(response.status).toBe(202);
    expect(socket.readyState).toBe(socket.OPEN);
    const mcp = await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { host: '127.0.0.1', authorization: 'Bearer hook-token' },
    });
    expect(mcp.status).toBe(401);
    const invalid = await fetch(`${url}/webhooks/door/`, {
      method: 'POST',
      headers: { authorization: 'Bearer hook-token' },
    });
    expect(invalid.status).toBe(401);
    socket.close();
  } finally {
    await server.close();
    await base.close();
  }
});
