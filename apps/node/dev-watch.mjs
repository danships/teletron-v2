import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const compiler = spawn(process.execPath, [require.resolve('typescript/bin/tsc'), '-b', '--watch'], {
  stdio: 'inherit',
});
const app = spawn(
  process.execPath,
  [require.resolve('tsx/cli'), 'watch', '--env-file-if-exists=../../.env', 'src/index.ts'],
  {
    stdio: 'inherit',
  }
);
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  compiler.kill();
  app.kill();
  process.exitCode = code;
}
compiler.on('exit', (code) => stop(code ?? 1));
app.on('exit', (code) => stop(code ?? 1));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
