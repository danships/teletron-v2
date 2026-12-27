import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { get } from 'node:http';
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

// Run hooks in the child so the checks observe the launcher's actual teardown.
function preload(hook) {
  const source = `await (${hook})();`;
  return [
    '--import',
    `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`,
    'scripts/preview/start.mjs',
  ];
}

async function checkShutdownOrder() {
  const { default: fs } = await import('node:fs/promises');
  const { syncBuiltinESMExports } = await import('node:module');
  const { subscribe } = await import('node:diagnostics_channel');
  const { createServer } = await import('node:net');
  const { once } = await import('node:events');
  const { default: assert } = await import('node:assert/strict');
  let closed = false;
  subscribe('http.server.request.start', ({ request, response }) => {
    if (!request.headers['x-preview-test-hold']) return;
    request.socket.once('close', () => (closed = true));
    response.end = () => response;
    process.kill(process.pid, 'SIGTERM');
  });
  const remove = fs.rm;
  fs.rm = async (...args) => {
    assert.ok(closed, 'Renderer request must close before removing fixture');
    for (const port of [8080, 8081]) {
      const server = createServer();
      await once(server.listen(port, '127.0.0.1'), 'listening');
      await new Promise((resolve) => server.close(resolve));
    }
    return remove(...args);
  };
  syncBuiltinESMExports();
}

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

test('fresh image omits retired entry points and keeps credential maintenance', async () => {
  const entries = await readdir('apps/hub/dist');
  for (const entry of ['node-cli.js', 'scene-cli.js', 'schedule-cli.js', 'control'])
    assert.ok(!entries.includes(entry), entry);
  assert.ok(entries.includes('agent-admin.js'));
  assert.ok(!(await readdir('apps/hub/dist/config')).includes('control.js'));
});

test(
  'fixture SQLite pairs a live clock with MCP disabled and cleans up its runtime directory on SIGTERM',
  { timeout: 15000 },
  async (t) => {
    const { directory, env } = await fixture(t);
    const { exited } = launch(t, preload(checkShutdownOrder), env);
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
    const pending = get(renderer, { headers: { 'X-Preview-Test-Hold': 'true' } });
    t.after(() => pending.destroy());
    const [error] = await once(pending, 'error');
    assert.equal(error.code, 'ECONNRESET');
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(await readdir(directory), []);
  }
);

test(
  'SIGTERM after handlers are installed during setup exits cleanly and removes the fixture',
  { timeout: 10000 },
  async (t) => {
    const { directory, env } = await fixture(t);
    const { exited } = launch(
      t,
      preload(async () => {
        const { default: fs } = await import('node:fs/promises');
        const { syncBuiltinESMExports } = await import('node:module');
        const { once } = await import('node:events');
        const { default: assert } = await import('node:assert/strict');
        const create = fs.mkdtemp;
        fs.mkdtemp = async (...args) => {
          const directory = await create(...args);
          assert.equal(process.listenerCount('SIGTERM'), 1);
          const delivered = once(process, 'SIGTERM');
          const timeout = setTimeout(() => assert.fail('SIGTERM was not delivered'), 2000);
          try {
            process.kill(process.pid, 'SIGTERM');
            await delivered;
          } finally {
            clearTimeout(timeout);
          }
          return directory;
        };
        syncBuiltinESMExports();
      }),
      env
    );
    assert.deepEqual(await exited, [0, null]);
    assert.deepEqual(await readdir(directory), []);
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
