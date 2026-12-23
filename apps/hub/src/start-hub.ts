import { configureSources } from './config/sources.js';
import { startControlServer } from './control/control-server.js';
import { createDatabase } from './db/database.js';
import { createSessionServer } from './sessions/websocket-server.js';

type HubOptions = { port: number } & (
  | { mode: 'preview'; fixtureFile: string }
  | {
      mode: 'production';
      environment: NodeJS.ProcessEnv;
      controlSocket: string;
      mcpHost: string | undefined;
    }
);
type Database = Awaited<ReturnType<typeof createDatabase>>;

export async function startHub(options: HubOptions) {
  const database = await (options.mode === 'preview'
    ? createDatabase(options.fixtureFile, true)
    : createDatabase(options.environment['DATABASE_URL']));
  try {
    return await serveHub(database, options);
  } catch (error) {
    await database.close();
    throw error;
  }
}

async function serveHub(database: Database, options: HubOptions) {
  const production = options.mode === 'production' ? options : undefined;
  const sources = production ? await configureSources(database.scenes, production.environment) : [];
  const host = production?.mcpHost;
  const sessions = createSessionServer(database.nodes, {
    scenes: database.scenes,
    sources,
    mcp: host ? { host, authenticate: (token) => database.agents.authenticate(token) } : undefined,
  });
  const { registry, schedules } = sessions;
  try {
    await sessions.listen(options.port, !production);
    const control = production
      ? await startControlServer(
          production.controlSocket,
          database.nodes,
          async (id) => registry.closeByTokenId(id, 4002),
          { scenes: database.scenes, schedules }
        )
      : undefined;
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= Promise.all([sessions.close(), control?.close()])
        .then(() => undefined)
        .finally(() => database.close()));
    return { nodes: database.nodes, scenes: database.scenes, registry, close };
  } catch (error) {
    await sessions.close();
    throw error;
  }
}
