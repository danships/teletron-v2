import { readFile } from 'node:fs/promises';
import { parseControlSocket } from './config/control.js';
import { weatherConfigurationMessage } from './config/weather.js';
import { youtubeConfigurationMessage } from './config/youtube.js';
import { sendControlCommand } from './control/control-client.js';
import { maxScheduleBytes, parseScheduleConfigJson } from './scheduling/schedule-config.js';

class InputError extends Error {}

async function main() {
  const [file, extra] = process.argv.slice(2);
  if (!file || extra !== undefined) throw new InputError('Usage: schedule-cli FILE');
  const bytes = await readFile(file).catch(() => {
    throw new InputError('Cannot read schedule file');
  });
  if (bytes.length > maxScheduleBytes) throw new InputError(`Schedule JSON exceeds ${maxScheduleBytes} bytes`);
  try {
    parseScheduleConfigJson(bytes);
  } catch {
    throw new InputError('Invalid schedule config');
  }
  const socket = await parseControlSocket(process.env['HUB_CONTROL_SOCKET']);
  const result = await sendControlCommand(socket, { type: 'schedule.apply', json: bytes.toString('utf8') });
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
