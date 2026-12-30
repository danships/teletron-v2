import type { RequestListener } from 'node:http';

export function routeHttp(
  mcp: RequestListener | undefined,
  webhooks: RequestListener | undefined
): RequestListener | undefined {
  if (!mcp && !webhooks) return undefined;
  return (request, response) => {
    const handler = request.url?.startsWith('/webhooks/') ? webhooks : mcp;
    if (handler) handler(request, response);
    else response.writeHead(404).end();
  };
}
