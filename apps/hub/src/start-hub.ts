import { validateWebhookSources, webhookConfiguration } from './config/webhooks.js';
import { configureSources } from './config/sources.js';
import { createDatabase } from './db/database.js';
import { createSessionServer } from './sessions/websocket-server.js';

type HubOptions = { port: number } & (
  | { mode: 'preview'; fixtureFile: string }
  | {
      mode: 'production';
      environment: NodeJS.ProcessEnv;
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
  if (!production) await database.scenes.configureValidation((scene) => validateWebhookSources(scene, []));
  const host = production?.mcpHost;
  const sessions = createSessionServer(database.nodes, {
    scenes: database.scenes,
    sources,
    webhooks: production ? webhookConfiguration(production.environment) : [],
    mcp: host ? { host, authenticate: (token) => database.agents.authenticate(token) } : undefined,
  });
  try {
    await sessions.listen(options.port, !production);
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= sessions.close().finally(() => database.close()));
    return { nodes: database.nodes, scenes: database.scenes, registry: sessions.registry, close };
  } catch (error) {
    await sessions.close();
    throw error;
  }
}
