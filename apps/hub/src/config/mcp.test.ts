import { expect, it } from 'vitest';
import { parseMcpHost } from './mcp.js';

it.each(['mcp.example.test', '127.0.0.1:1', 'MCP.example.test:65535'])('preserves the valid host %s', (host) => {
  expect(parseMcpHost({ HUB_MCP_ENABLED: 'true', HUB_MCP_HOST: host })).toBe(host);
});

it.each(['0', '65536', '99999', '100000'])('rejects the out-of-range MCP port %s', (port) => {
  expect(() => parseMcpHost({ HUB_MCP_ENABLED: 'true', HUB_MCP_HOST: `mcp.example.test:${port}` })).toThrow(
    'HUB_MCP_HOST must be the exact public HTTP host'
  );
});
