import { parseHubPort } from './config/hub.js';
import { parseControlSocket } from './config/control.js';
import { WeatherConfigurationError } from './config/weather.js';
import { YoutubeConfigurationError } from './config/youtube.js';
import { parseMcpHost } from './config/mcp.js';
import { startHub } from './start-hub.js';

async function main() {
  const environment = process.env;
  const hub = await startHub({
    mode: 'production',
    environment,
    port: parseHubPort(environment['HUB_PORT']),
    mcpHost: parseMcpHost(environment),
    controlSocket: await parseControlSocket(environment['HUB_CONTROL_SOCKET']),
  });
  const shutdown = () => {
    void hub.close().catch(() => {
      console.error('Hub shutdown failed');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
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
