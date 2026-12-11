import { spawn } from 'node:child_process';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { sendControlCommand } from '../../apps/hub/dist/control/control-client.js';
import { startNode } from '../../apps/node/dist/hub-connection.js';

const directory = await mkdtemp(join(tmpdir(), 'teletron-preview-'));
const socket = join(directory, 'control.sock');
const hub = spawn(process.execPath, ['apps/hub/dist/index.js', '--preview-sqlite'], {
  env: { ...process.env, HUB_PORT: '8080', HUB_CONTROL_SOCKET: socket },
  stdio: 'inherit',
});

hub.once('exit', (code) => process.exit(code || 1));
hub.once('error', () => process.exit(1));
let stopNode;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    hub.removeAllListeners('exit');
    hub.once('exit', () => process.exit(0));
    stopNode?.();
    hub.kill(signal);
  });
}

async function seedDisplay() {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await stat(socket).catch(() => undefined)) break;
    await setTimeout(100);
  }
  const instance = 'hdmi';
  const name = `preview-${directory.split('-').at(-1).toLowerCase()}`;
  const node = await sendControlCommand(socket, {
    type: 'node.create',
    name,
    grants: [{ type: 'display:web', instance, scope: 'local' }],
  });
  if (!node.ok || !('token' in node)) throw new Error('Could not pair preview display');
  const assigned = await sendControlCommand(socket, {
    type: 'scene.apply',
    name: 'preview-clock',
    nodeId: node.nodeId,
    instance,
    scene: {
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
    },
  });
  if (!assigned.ok) throw new Error('Could not assign preview scene');
  stopNode = await startNode(
    {
      NODE_ENV: 'development',
      HUB_URL: 'ws://127.0.0.1:8080',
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

await seedDisplay().catch(() => {
  console.error('Preview setup failed');
  hub.kill();
});
