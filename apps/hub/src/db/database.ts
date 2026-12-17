import { SuperSave } from 'supersave';
import { parseDatabaseUrl } from '../config/database.js';
import { NodeRepository } from '../nodes/node-repository.js';
import type { NodeRecord } from '../nodes/node-record.js';
import { nodeEntity } from './schema/node.js';
import { sceneEntity } from './schema/scene.js';
import { SceneRepository } from '../scenes/scene-repository.js';
import type { SceneRecord } from '../scenes/scene-record.js';
import { AgentRepository } from '../agents/agent-repository.js';
import type { AgentRecord } from '../agents/agent-record.js';
import { agentEntity } from './schema/agent.js';

export async function createDatabase(value: string | undefined, previewSqlite = false) {
  const url = parseDatabaseUrl(value, previewSqlite);
  let database: SuperSave;
  try {
    database = await SuperSave.create(url);
  } catch {
    throw new Error('Database initialization failed');
  }
  try {
    const repository = await database.addEntity<NodeRecord>(nodeEntity);
    const nodes = new NodeRepository(repository);
    const scenes = new SceneRepository(nodes, await database.addEntity<SceneRecord>(sceneEntity));
    const agents = new AgentRepository(await database.addEntity<AgentRecord>(agentEntity));
    return { nodes, scenes, agents, close: () => database.close() };
  } catch {
    await database.close();
    throw new Error('Database initialization failed');
  }
}
