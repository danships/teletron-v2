import { parseHubPort } from './config/hub.js';
import { createSessionServer } from './sessions/websocket-server.js';
import { createDatabase } from './db/database.js';
import { parseControlSocket } from './config/control.js';
import { startControlServer } from './control/control-server.js';
import { configureSources } from './config/sources.js';
import { WeatherConfigurationError } from './config/weather.js';
import { YoutubeConfigurationError } from './config/youtube.js';
import type { SourceDefinition } from './sources/source-types.js';
import { parseMcpHost } from './config/mcp.js';

async function main() {
  const previewSqlite = process.argv.includes('--preview-sqlite');
  const port = parseHubPort(process.env['HUB_PORT']);
  const mcpHost = parseMcpHost(process.env);
  const path = await parseControlSocket(process.env['HUB_CONTROL_SOCKET']);
  const database = await createDatabase(process.env['DATABASE_URL'], previewSqlite);
  try {
    const sources = await configureSources(database.scenes, process.env);
    await startHub(database, path, port, { previewSqlite, sources, mcpHost });
  } catch (error) {
    await database.close();
    throw error;
  }
}

async function startHub(
  database: Awaited<ReturnType<typeof createDatabase>>,
  path: string,
  port: number,
  options: { previewSqlite: boolean; sources: SourceDefinition[]; mcpHost: string | undefined }
) {
  const mcp = options.mcpHost && {
    host: options.mcpHost,
    authenticate: (token: string) => database.agents.authenticate(token),
  };
  const sessions = createSessionServer(database.nodes, {
    scenes: database.scenes,
    sources: options.sources,
    mcp: mcp || undefined,
  });
  try {
    await sessions.listen(port, options.previewSqlite);
    const control = await startControlServer(
      path,
      database.nodes,
      async (id) => sessions.registry.closeByTokenId(id, 4002),
      { scenes: database.scenes, schedules: sessions.schedules }
    );
    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      void Promise.all([control.close(), sessions.close()]).then(() => database.close());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch {
    await sessions.close();
    throw new Error('Hub startup failed');
  }
}
await main().catch((error: unknown) => {
  console.error(
    error instanceof WeatherConfigurationError || error instanceof YoutubeConfigurationError
      ? error.message
      : 'Hub startup failed'
  );
  process.exitCode = 1;
});
export { createDatabase } from './db/database.js';
