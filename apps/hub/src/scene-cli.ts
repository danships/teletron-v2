import { readFile } from 'node:fs/promises';
import { commandSchema } from './control/control-messages.js';
import { sendControlCommand } from './control/control-client.js';
import { parseControlSocket } from './config/control.js';

async function main() {
  const [name, nodeId, instance, path, extra] = process.argv.slice(2);
  if (!name || !nodeId || !instance || !path || extra) throw new Error('Usage: scene-cli NAME NODE_ID INSTANCE FILE');
  const scene: unknown = JSON.parse(await readFile(path, 'utf8'));
  const command = commandSchema.parse({ type: 'scene.apply', name, nodeId, instance, scene });
  const result = await sendControlCommand(await parseControlSocket(process.env['HUB_CONTROL_SOCKET']), command);
  if (!result.ok) throw new Error(result.error);
  console.log(JSON.stringify(result));
}
await main().catch(() => {
  console.error('Scene command failed');
  process.exitCode = 1;
});
