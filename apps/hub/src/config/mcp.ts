export function parseMcpHost(environment: NodeJS.ProcessEnv): string | undefined {
  const enabled = environment['HUB_MCP_ENABLED'];
  if (enabled === undefined || enabled === 'false') return undefined;
  if (enabled !== 'true') throw new Error('HUB_MCP_ENABLED must be true or false');
  const host = environment['HUB_MCP_HOST'];
  const parsed = host && /^[a-z\d.-]+(?::([1-9]\d{0,4}))?$/i.exec(host);
  if (!parsed || Number(parsed[1] ?? 1) > 65_535) {
    throw new Error('HUB_MCP_HOST must be the exact public HTTP host');
  }
  return host;
}
