import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect } from 'vitest';

export async function connectMcp(port: number, token: string, fetcher?: typeof fetch) {
  const client = new Client({ name: 'integration-fixture', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: fetcher,
    })
  );
  return client;
}

export async function callMcp(client: Client, name: string, arguments_: Record<string, unknown>, error?: string) {
  const result = await client.callTool({ name, arguments: arguments_ });
  expect(result.isError ?? false, name).toBe(Boolean(error));
  if (error) expect(result.structuredContent).toMatchObject({ code: error });
  return result.structuredContent!;
}
