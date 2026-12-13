import { readFile } from 'node:fs/promises';
import { commandSchema } from './control/control-messages.js';
import { sendControlCommand } from './control/control-client.js';
import { parseControlSocket } from './config/control.js';
import { weatherConfigurationMessage } from './config/weather.js';
import { youtubeConfigurationMessage } from './config/youtube.js';
class InputError extends Error {}

function parseArguments() {
  const stage = process.argv[2] === '--stage';
  const [name, nodeId, instance, path, extra] = process.argv.slice(stage ? 3 : 2);
  if (!name || !nodeId || !instance || !path || extra)
    throw new InputError('Usage: scene-cli [--stage] NAME NODE_ID INSTANCE FILE');
  return { type: stage ? 'scene.stage' : 'scene.apply', name, nodeId, instance, path } as const;
}

async function main() {
  const { path, ...command } = parseArguments();
  const content = await readFile(path, 'utf8').catch(() => {
    throw new InputError('Cannot read scene file');
  });
  let scene: unknown;
  try {
    scene = JSON.parse(content);
  } catch {
    throw new InputError('Invalid scene JSON');
  }
  const parsed = commandSchema.safeParse({ ...command, scene });
  if (!parsed.success) throw new InputError('Invalid scene or command');
  const result = await sendControlCommand(await parseControlSocket(process.env['HUB_CONTROL_SOCKET']), parsed.data);
  if (!result.ok) {
    const safeErrors = [
      'Display unavailable',
      'Display is scheduled',
      weatherConfigurationMessage,
      youtubeConfigurationMessage,
    ];
    throw new InputError(safeErrors.includes(result.error) ? result.error : 'Scene command failed');
  }
  console.log(JSON.stringify(result));
}
await main().catch((error: unknown) => {
  console.error(error instanceof InputError ? error.message : 'Scene command failed');
  process.exitCode = 1;
});
