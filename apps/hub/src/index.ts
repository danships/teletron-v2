import { once } from 'node:events';
import { parseHubPort } from './config/hub.js';
import { createSessionServer } from './sessions/websocket-server.js';
import { createDatabase } from './db/database.js';
import { parseControlSocket } from './config/control.js';
import { startControlServer } from './control/control-server.js';
import { WeatherConfigurationError, weatherConfiguration } from './config/weather.js';
import { openMeteoSource } from './sources/open-meteo-adapter.js';

async function main() {
  const previewSqlite = process.argv.includes('--preview-sqlite');
  const port = parseHubPort(process.env['HUB_PORT']);
  const path = await parseControlSocket(process.env['HUB_CONTROL_SOCKET']);
  const database = await createDatabase(process.env['DATABASE_URL'], previewSqlite);
  try {
    const weather = weatherConfiguration(process.env);
    if (!weather.coordinates) await database.scenes.configureValidation(weather.validateScene);
    const sources = weather.coordinates ? [openMeteoSource(weather.coordinates)] : [];
    await startHub(database, path, port, { previewSqlite, sources });
  } catch (error) {
    await database.close();
    throw error;
  }
}

async function startHub(
  database: Awaited<ReturnType<typeof createDatabase>>,
  path: string,
  port: number,
  options: { previewSqlite: boolean; sources: ReturnType<typeof openMeteoSource>[] }
) {
  const sessions = createSessionServer(database.nodes, { scenes: database.scenes, sources: options.sources });
  try {
    const listening = once(sessions.http, 'listening');
    sessions.http.listen(port, options.previewSqlite ? '127.0.0.1' : undefined);
    await listening;
    const control = await startControlServer(
      path,
      database.nodes,
      async (id) => sessions.registry.closeByTokenId(id, 4002),
      database.scenes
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
  console.error(error instanceof WeatherConfigurationError ? error.message : 'Hub startup failed');
  process.exitCode = 1;
});
export { createDatabase } from './db/database.js';
