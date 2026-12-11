import { chmod, lstat, unlink } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { parseControlSocket } from '../config/control.js';
import { WeatherConfigurationError } from '../config/weather.js';
import { YoutubeConfigurationError } from '../config/youtube.js';
import { executeCommand } from '../nodes/node-commands.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { commandSchema, MAX_BYTES } from './control-messages.js';
import { DisplayUnavailable, type SceneRepository } from '../scenes/scene-repository.js';

async function removeStale(path: string) {
  let entry;
  try {
    entry = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (!entry.isSocket() || entry.uid !== process.getuid?.()) throw new Error('Control socket path is unsafe');
  const stale = await new Promise<boolean>((resolve) => {
    const probe = createConnection(path);
    probe.on('connect', () => {
      probe.destroy();
      resolve(false);
    });
    probe.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ECONNREFUSED'));
  });
  if (!stale) throw new Error('Control socket is in use');
  const current = await lstat(path);
  if (current.ino !== entry.ino || current.dev !== entry.dev) throw new Error('Control socket path changed');
  await unlink(path);
}

function handle(
  socket: Socket,
  nodes: NodeRepository,
  closeSession: (id: string) => Promise<void>,
  scenes?: SceneRepository
) {
  let input = Buffer.alloc(0);
  let oversized = false;
  socket.on('error', () => undefined);
  socket.on('data', (data: Buffer) => {
    if (input.length + data.length > MAX_BYTES) oversized = true;
    else input = Buffer.concat([input, data]);
  });
  socket.on('end', () => {
    void (async () => {
      let response: unknown = { ok: false, error: 'Invalid command' };
      try {
        const text = input.toString('utf8');
        if (oversized || !text.endsWith('\n') || text.indexOf('\n') !== text.length - 1)
          throw new Error('Invalid frame');
        const command = commandSchema.parse(JSON.parse(text));
        if (command.type === 'scene.apply') {
          if (!scenes) throw new Error('Scene service unavailable');
          const result = await scenes.apply(command.name, command.nodeId, command.instance, command.scene);
          response = {
            ok: true,
            sceneId: result.scene_id,
            versionId: result.scene_version_id,
            revision: result.revision,
          };
        } else response = await executeCommand(command, nodes, closeSession);
      } catch (error) {
        if (error instanceof DisplayUnavailable) response = { ok: false, error: 'Display unavailable' };
        if (error instanceof WeatherConfigurationError || error instanceof YoutubeConfigurationError)
          response = { ok: false, error: error.message };
      }
      socket.end(`${JSON.stringify(response)}\n`);
    })();
  });
}

export async function startControlServer(
  path: string,
  nodes: NodeRepository,
  closeSession: (id: string) => Promise<void>,
  scenes?: SceneRepository
) {
  await parseControlSocket(path);
  await removeStale(path);
  const server = createServer({ allowHalfOpen: true }, (socket) => handle(socket, nodes, closeSession, scenes));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  await chmod(path, 0o600);
  return {
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}
