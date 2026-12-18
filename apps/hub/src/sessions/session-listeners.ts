import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { WebSocketServer } from 'ws';

const notFound: RequestListener = (_request, response) => {
  response.writeHead(404, { connection: 'close' }).end();
};

export function createSessionListeners(ws: WebSocketServer, request: RequestListener | undefined) {
  const http = createServer(request ?? notFound);
  const ipv6 = request && createServer(notFound);
  let stopping = false;
  for (const listener of ipv6 ? [http, ipv6] : [http]) {
    listener.on('checkContinue', (listener === http && request) || notFound);
    listener.on('upgrade', (upgrade, socket, head) => {
      if (stopping || upgrade.url !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return ws.handleUpgrade(upgrade, socket, head, (client) => ws.emit('connection', client));
    });
  }
  return {
    http,
    listen: async (port: number, preview = false) => {
      try {
        await listen(http, port, ipv6 || preview ? '127.0.0.1' : undefined);
        const address = http.address();
        if (ipv6 && address && typeof address !== 'string') await listen(ipv6, address.port, '::1');
      } catch (error) {
        await Promise.all([close(http), close(ipv6)]);
        throw error;
      }
    },
    stopUpgrades: () => {
      stopping = true;
    },
    close: async () => {
      await Promise.all([close(http), close(ipv6)]);
    },
  };
}

async function listen(server: Server, port: number, host: string | undefined) {
  const listening = once(server, 'listening');
  server.listen(port, host);
  await listening;
}

async function close(server: Server | undefined) {
  if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
}
