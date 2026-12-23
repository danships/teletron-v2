import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

const hub = 'http://127.0.0.1:8080';
const renderer = 'http://127.0.0.1:8081';
const run = promisify(execFile);

function launch(t, args, env) {
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'ignore'] });
  const output = [];
  child.stdout.setEncoding('utf8').on('data', (chunk) => output.push(chunk));
  const exited = once(child, 'close');
  t.after(() => child.kill('SIGKILL'));
  return { child, exited, output };
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'preview-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    env: {
      TMPDIR: directory,
      DATABASE_URL: 'mysql://127.0.0.1:1/fixture',
      HUB_PORT: 'invalid',
      HUB_CONTROL_SOCKET: join(directory, 'ipc.sock'),
      HUB_MCP_ENABLED: 'true',
      HUB_MCP_HOST: '127.0.0.1:8080',
      WEATHER_LATITUDE: 'invalid',
      NODE_RENDERER_PORT: 'invalid',
      NODE_STATE_DIR: join(directory, 'inherited-cache'),
    },
  };
}

async function waitForCache(directory) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const [runtime] = await readdir(directory);
    if (runtime?.startsWith('teletron-preview-')) {
      const state = join(directory, runtime);
      if ((await readdir(state)).includes('display-cache.json')) return state;
    }
    await setTimeout(100);
  }
  assert.fail('Preview did not write the display cache');
}

async function listen(port) {
  const server = createServer();
  await once(server.listen(port, '127.0.0.1'), 'listening');
  return () => new Promise((resolve) => server.close(resolve));
}

test(
  'fixture SQLite pairs a live clock with both control transports disabled and cleans up on SIGTERM',
  { timeout: 15000 },
  async (t) => {
    const { directory, env } = await fixture(t);
    const { child, exited } = launch(t, ['scripts/preview/start.mjs'], env);
    const state = await waitForCache(directory);
    assert.deepEqual(await readdir(directory), [basename(state)]);
    assert.ok((await readdir(state, { withFileTypes: true })).every((entry) => entry.isFile()));
    const db = new DatabaseSync(join(state, 'preview.sqlite3'), { readOnly: true });
    try {
      for (const table of ['nodes', 'scenes', 'agents']) {
        assert.equal(db.prepare(`SELECT count(*) AS total FROM ${table}`).get().total, table === 'agents' ? 0 : 1);
      }
    } finally {
      db.close();
    }
    await run(process.execPath, ['scripts/preview/check.mjs', renderer], { timeout: 6000 });
    for (const method of ['GET', 'POST']) {
      const response = await fetch(`${hub}/mcp`, { method, signal: AbortSignal.timeout(2000) });
      assert.equal(response.status, 404);
      assert.equal(await response.text(), '');
    }
    child.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(await readdir(directory), []);
    await (
      await listen(8080)
    )();
    await (
      await listen(8081)
    )();
  }
);

for (const port of [8080, 8081]) {
  test(`preview removes fixture state when port ${port} is occupied`, { timeout: 10000 }, async (t) => {
    const { directory, env } = await fixture(t);
    t.after(await listen(port));
    const { exited, output } = launch(t, ['scripts/preview/start.mjs'], env);
    assert.deepEqual(await exited, [1, null]);
    assert.equal(output.join('').includes('"event":"scene.apply"'), port === 8081);
    assert.deepEqual(await readdir(directory), []);
  });
}

test('production entry point rejects a SQLite file even with the legacy flag', { timeout: 10000 }, async (t) => {
  const { directory, env } = await fixture(t);
  const { exited } = launch(t, ['apps/hub/dist/index.js', '--preview-sqlite'], {
    ...env,
    DATABASE_URL: join(directory, 'production.sqlite3'),
    HUB_PORT: '8080',
    HUB_MCP_ENABLED: 'false',
  });
  assert.deepEqual(await exited, [1, null]);
  assert.deepEqual(await readdir(directory), []);
});
