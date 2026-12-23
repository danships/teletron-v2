import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executeCommand } from '../../apps/hub/dist/nodes/node-commands.js';
import { startHub } from '../../apps/hub/dist/start-hub.js';
import { startNode } from '../../apps/node/dist/hub-connection.js';
import { sceneSchema } from '../../packages/protocol/dist/index.js';

const port = 8080;

async function seedDisplay(hub, directory) {
  const instance = 'hdmi';
  const actor = randomUUID();
  const paired = await executeCommand(
    {
      type: 'node.create',
      name: `preview-${randomUUID().slice(0, 8)}`,
      grants: [{ type: 'display:web', instance, scope: 'local' }],
    },
    hub.nodes,
    (id) => hub.registry.closeByTokenId(id, 4002),
    { id: actor, log: (entry) => console.log(JSON.stringify(entry)) }
  );
  if (!paired.ok) throw new Error('Could not pair preview display');
  const node = paired.value;
  await hub.scenes.applyScene(
    {
      name: 'preview-clock',
      nodeId: node.nodeId,
      instance,
      scene: sceneSchema.parse({
        target: 'web',
        theme: 'dark',
        grid: { rows: 1, columns: 1, gap: 'small', padding: 'medium' },
        modules: [
          {
            id: 'clock',
            mode: 'local',
            placement: { row: 1, column: 1, rowSpan: 1, columnSpan: 1 },
            component: {
              type: 'text',
              value: { type: 'clock', format: 'HH:mm:ss' },
              size: 'hero',
              weight: 'regular',
              tone: 'default',
            },
          },
        ],
      }),
    },
    { actor }
  );
  return startNode(
    {
      NODE_ENV: 'development',
      HUB_URL: `ws://127.0.0.1:${port}`,
      NODE_ID: node.nodeId,
      NODE_NAME: node.name,
      NODE_TOKEN: node.token,
      NODE_INSTANCE: instance,
      NODE_RENDERER_PORT: '8081',
      NODE_STATE_DIR: directory,
    },
    { rendererHost: '0.0.0.0' }
  );
}

async function main() {
  const { promise: stopped, resolve: stop } = Promise.withResolvers();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  let directory;
  let hub;
  let stopNode;
  try {
    directory = await mkdtemp(join(tmpdir(), 'teletron-preview-'));
    hub = await startHub({ mode: 'preview', fixtureFile: join(directory, 'preview.sqlite3'), port });
    stopNode = await seedDisplay(hub, directory);
    await stopped;
  } finally {
    try {
      try {
        await stopNode?.();
      } finally {
        await hub?.close();
      }
    } finally {
      try {
        if (directory) await rm(directory, { recursive: true, force: true });
      } finally {
        for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, stop);
      }
    }
  }
}

await main().catch(() => {
  console.error('Preview setup failed');
  process.exitCode = 1;
});
