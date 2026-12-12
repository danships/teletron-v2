import { chmod, lstat, unlink } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { parseControlSocket } from '../config/control.js';
import { WeatherConfigurationError } from '../config/weather.js';
import { YoutubeConfigurationError } from '../config/youtube.js';
import { executeCommand } from '../nodes/node-commands.js';
import type { NodeRepository } from '../nodes/node-repository.js';
import { commandSchema, MAX_BYTES, MAX_REQUEST_BYTES, type Command, type Response } from './control-messages.js';
import { DisplayUnavailable, type SceneRepository } from '../scenes/scene-repository.js';
import { applySchedule } from '../scheduling/schedule-command.js';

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

async function executeSceneCommand(
  command: Extract<Command, { type: `scene.${string}` }>,
  scenes?: SceneRepository
): Promise<Response> {
  if (!scenes) throw new Error('Scene service unavailable');
  const { type, name, nodeId, instance, scene } = command;
  if (type === 'scene.stage') return { ok: true, ...(await scenes.stage(name, nodeId, instance, scene)) };
  const result = await scenes.apply(name, nodeId, instance, scene);
  return { ok: true, sceneId: result.scene_id, versionId: result.scene_version_id, revision: result.revision };
}

function decodeCommand(input: Buffer, oversized: boolean): Command {
  if (oversized) throw new Error('Invalid frame');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(input);
  if (!text.endsWith('\n') || text.indexOf('\n') !== text.length - 1) throw new Error('Invalid frame');
  const command = commandSchema.parse(JSON.parse(text));
  if (command.type !== 'schedule.apply' && input.length > MAX_BYTES) throw new Error('Invalid frame');
  return command;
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
    if (input.length + data.length > MAX_REQUEST_BYTES) oversized = true;
    else input = Buffer.concat([input, data]);
  });
  socket.on('end', () => {
    void (async () => {
      let response: unknown = { ok: false, error: 'Invalid command' };
      try {
        const command = decodeCommand(input, oversized);
        if (command.type === 'schedule.apply') {
          if (!scenes) throw new Error('Scene service unavailable');
          response = { ok: true, ...(await applySchedule(command.json, nodes, scenes)) };
        } else {
          response =
            command.type === 'scene.apply' || command.type === 'scene.stage'
              ? await executeSceneCommand(command, scenes)
              : await executeCommand(command, nodes, closeSession);
        }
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
