import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CelScalar, celEnv, isCelError, parse, plan } from '@bufbuild/cel';

const variables = {
  weatherTemperatureC: CelScalar.DOUBLE,
  weatherApparentTemperatureC: CelScalar.DOUBLE,
  youtubeFollowerCount: CelScalar.INT,
};
const bindings = { weatherTemperatureC: 18.5, weatherApparentTemperatureC: 16.0, youtubeFollowerCount: 123n };
const env = celEnv({ variables });
const operatorArity = new Map([
  ['!_', 1],
  ['-_', 1],
  ['_+_', 2],
  ['_-_', 2],
  ['_*_', 2],
  ['_/_', 2],
  ['_%_', 2],
  ['_==_', 2],
  ['_!=_', 2],
  ['_<_', 2],
  ['_<=_', 2],
  ['_>_', 2],
  ['_>=_', 2],
  ['_&&_', 2],
  ['_||_', 2],
  ['_?_:_', 3],
]);

function boundedPlan(source) {
  assert.ok(Buffer.byteLength(source) <= 256, 'bytes');
  let nesting = 0;
  for (const character of source) {
    if ('([{'.includes(character)) nesting += 1;
    if (')]}'.includes(character)) nesting -= 1;
    assert.ok(nesting >= 0 && nesting <= 12, 'syntax nesting');
  }
  const parsed = parse(source);
  const pending = [[parsed.expr, 1]];
  const referenced = new Set();
  let count = 0;
  while (pending.length) {
    const [
      {
        exprKind: { case: kind, value },
      },
      depth,
    ] = pending.pop();
    assert.ok(++count <= 48, 'AST nodes');
    assert.ok(depth <= 12, 'AST depth');
    if (kind === 'constExpr') {
      const literal = value.constantKind;
      assert.ok(['boolValue', 'int64Value', 'doubleValue'].includes(literal.case), 'literal');
      if (literal.case === 'doubleValue') assert.ok(Number.isFinite(literal.value), 'finite literal');
    } else if (kind === 'identExpr') {
      assert.ok(Object.hasOwn(variables, value.name), 'identifier');
      referenced.add(value.name);
    } else {
      assert.ok(
        kind === 'callExpr' && !value.target && operatorArity.get(value.function) === value.args.length,
        'operator or node'
      );
      pending.push(...value.args.map((argument) => [argument, depth + 1]));
    }
  }
  const evaluate = plan(env, parsed);
  return (input = bindings) => {
    if ([...referenced].some((name) => !Object.hasOwn(input, name))) return undefined;
    return evaluate(input);
  };
}

function duration(result) {
  if (typeof result === 'bigint') return result < 1000n ? 1000 : result > 5000n ? 5000 : Number(result);
  if (typeof result === 'number' && Number.isFinite(result)) return Math.round(Math.max(1000, Math.min(5000, result)));
  return undefined;
}

async function workerProbe(sources) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: sources,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
  });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      worker.on('error', reject);
      timer = setTimeout(() => reject(new Error('startup deadline')), 1000);
      worker.on('message', (message) => {
        clearTimeout(timer);
        if (message === 'ready') {
          timer = setTimeout(() => resolve('deadline'), 50);
          worker.postMessage('evaluate');
        } else {
          resolve(message);
        }
      });
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

if (isMainThread) {
  test('plans scalar boolean and numeric expressions with fresh synthetic bindings', () => {
    assert.equal(boundedPlan('weatherTemperatureC >= 10.0 && youtubeFollowerCount > 9')(), true);
    assert.equal(boundedPlan('weatherApparentTemperatureC >= 20.0')(), false);
    assert.equal(duration(boundedPlan('youtubeFollowerCount > 100 ? 7500 : 500')()), 5000);
    assert.equal(duration(boundedPlan('500')()), 1000);
    assert.equal(duration(boundedPlan('1999.6')()), 2000);
  });

  test('uses defined failure and result boundaries', () => {
    assert.equal(boundedPlan('true || youtubeFollowerCount > 0')({}), undefined);
    assert.ok(isCelError(boundedPlan('1 / 0')()));
    assert.equal(duration(boundedPlan('1.0 / 0.0')()), undefined);
    assert.equal(duration(boundedPlan('false')()), undefined);
    assert.equal(typeof boundedPlan('1')(), 'bigint');
  });

  test('rejects ordinary expressions outside the proposed scalar subset and bounds', () => {
    for (const source of ['1 +', 'weatherIcon', "'sunny'", '[1, 2]', 'size([1])', '[1, 2].exists(x, x == 1)']) {
      assert.throws(() => boundedPlan(source));
    }
    assert.equal(boundedPlan(' '.repeat(255) + '1')(), 1n);
    assert.throws(() => boundedPlan(' '.repeat(256) + '1'), /bytes/);
    assert.equal(boundedPlan('('.repeat(12) + '1' + ')'.repeat(12))(), 1n);
    assert.throws(() => boundedPlan('('.repeat(13) + '1' + ')'.repeat(13)), /syntax nesting/);
    assert.throws(() => boundedPlan(Array(13).fill('1').join(' + ')), /AST depth/);
    const balanced = (items) =>
      items === 1 ? '1' : `(${balanced(Math.floor(items / 2))}+${balanced(Math.ceil(items / 2))})`;
    assert.equal(boundedPlan(balanced(24))(), 24n);
    assert.throws(() => boundedPlan(balanced(25)), /AST nodes/);
  });

  test('runs a full 128-expression scan and retires a delayed worker', async () => {
    const scalarSum = '((1+2)+(3+4))+((5+6)+(7+8))';
    const sources = Array.from({ length: 128 }, (_, index) => `youtubeFollowerCount + (${scalarSum}) > ${index}`);
    const results = await workerProbe(sources);
    assert.deepEqual(results.values, Array(128).fill(true));
    assert.ok(results.compileMs < 250, 'authoring compilation budget');
    console.log(`128 distinct plans compiled: ${results.compileMs.toFixed(2)} ms inside worker`);
    console.log(`128 cached-plan evaluations: ${results.elapsedMs.toFixed(2)} ms inside worker`);
    assert.equal(await workerProbe('simulate delay'), 'deadline');
    assert.equal((await workerProbe(['true'])).values[0], true);
  });
} else {
  const compileStart = performance.now();
  const compiled = Array.isArray(workerData) ? workerData.map(boundedPlan) : [];
  const compileMs = performance.now() - compileStart;
  parentPort.on('message', () => {
    if (workerData === 'simulate delay') {
      setTimeout(() => parentPort.postMessage('late'), 200);
      return;
    }
    const start = performance.now();
    const values = compiled.map((evaluate) => evaluate());
    parentPort.postMessage({ values, compileMs, elapsedMs: performance.now() - start });
  });
  parentPort.postMessage('ready');
}
