import { readFile } from 'node:fs/promises';
import { parseControlSocket } from './config/control.js';
import { weatherConfigurationMessage } from './config/weather.js';
import { youtubeConfigurationMessage } from './config/youtube.js';
import { sendControlCommand } from './control/control-client.js';
import { commandSchema, type Command } from './control/control-messages.js';
import { maxScheduleBytes, parseScheduleConfigJson } from './scheduling/schedule-config.js';

class InputError extends Error {}

async function applyCommand(file: string): Promise<Command> {
  const bytes = await readFile(file).catch(() => {
    throw new InputError('Cannot read schedule file');
  });
  if (bytes.length > maxScheduleBytes) throw new InputError(`Schedule JSON exceeds ${maxScheduleBytes} bytes`);
  try {
    parseScheduleConfigJson(bytes);
  } catch {
    throw new InputError('Invalid schedule config');
  }
  return { type: 'schedule.apply', json: bytes.toString('utf8') };
}

function command(arguments_: string[]) {
  const [action, address, sceneId, versionId] = arguments_;
  if (action === 'enable' && arguments_.length === 2) return commandSchema.parse({ type: 'schedule.enable', address });
  if (action === 'disable' && arguments_.length === 4)
    return commandSchema.parse({ type: 'schedule.disable', address, sceneId, versionId });
  if (action && arguments_.length === 1 && action !== 'enable' && action !== 'disable') return applyCommand(action);
  throw new InputError('Usage: schedule-cli FILE | enable ADDRESS | disable ADDRESS SCENE_ID VERSION_ID');
}

async function main() {
  const request = await command(process.argv.slice(2));
  const socket = await parseControlSocket(process.env['HUB_CONTROL_SOCKET']);
  const result = await sendControlCommand(socket, request);
  if (!result.ok) {
    const safeErrors = ['Display unavailable', weatherConfigurationMessage, youtubeConfigurationMessage];
    throw new InputError(safeErrors.includes(result.error) ? result.error : 'Schedule command failed');
  }
  if (!('address' in result)) throw new Error('Invalid schedule response');
  console.log(JSON.stringify(result));
}

await main().catch((error: unknown) => {
  console.error(error instanceof InputError ? error.message : 'Schedule command failed');
  process.exitCode = 1;
});
