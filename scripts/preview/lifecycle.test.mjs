import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const workflow = readFileSync(
  new URL('../../.github/workflows/teletron-preview.yaml', import.meta.url),
  'utf8'
).replaceAll('\r\n', '\n');
const repository = 'owner/teletron';
const revision = 'a'.repeat(40);
const head = { sha: revision, repo: { full_name: repository } };

function jobRuns(job, action, base, result, pullRequest = {}) {
  const expression = workflow
    .match(new RegExp(`^  ${job}:\\n(?:    .+\\n)*?    if: >-\\n((?:      .+\\n)+)`, 'm'))[1]
    .replaceAll('\n', ' ');
  return runInNewContext(expression, {
    always: () => true,
    cancelled: () => false,
    contains: (values, value) => values.includes(value),
    fromJSON: JSON.parse,
    needs: { build: { result } },
    github: {
      ref: 'refs/heads/main',
      base_ref: base,
      repository,
      event: { action, pull_request: { head, author_association: 'OWNER', ...pullRequest } },
    },
  });
}

test('a trusted closure on any base reaches publish without a build', () => {
  const trigger = workflow.match(/^  pull_request_target:\n((?:    .+\n)+)/m)[1];
  assert.match(trigger, /types: \[[^\n]*\bclosed\b/);
  assert.doesNotMatch(trigger, /branches(?:-ignore)?:/);
  assert.equal(jobRuns('build', 'closed', 'staging', 'skipped'), false);
  assert.equal(jobRuns('publish', 'closed', 'staging', 'skipped'), true);
  assert.equal(jobRuns('publish', 'closed', 'staging', 'skipped', { author_association: 'NONE' }), false);
});

test('building and deploying require a trusted same-repository PR targeting main', () => {
  for (const job of ['build', 'publish']) {
    assert.equal(jobRuns(job, 'synchronize', 'main', 'success'), true);
    assert.equal(jobRuns(job, 'synchronize', 'staging', 'success'), false);
    assert.equal(
      jobRuns(job, 'synchronize', 'main', 'success', { head: { repo: { full_name: 'fork/teletron' } } }),
      false
    );
    assert.equal(jobRuns(job, 'synchronize', 'main', 'success', { author_association: 'NONE' }), false);
  }
  assert.equal(jobRuns('publish', 'synchronize', 'main', 'failure'), false);
});

const preflight = workflow.match(/          (\[\[ \$PR =~ [\s\S]+?)\n\n          : /)[1];
const updateLink = workflow.match(/          script: \|\n([\s\S]+)$/)[1];

async function linkUpdated(action, current) {
  let updated = false;
  await runInNewContext(`(async () => { ${updateLink} })()`, {
    context: { repo: {}, payload: { action } },
    process: { env: { PR: '17', REVISION: revision, GITHUB_REPOSITORY: repository } },
    github: {
      paginate: async () => [{ user: { login: 'github-actions[bot]' }, body: '<!-- teletron-pr-preview -->' }],
      rest: {
        pulls: { get: async () => ({ data: current }) },
        issues: {
          updateComment: async () => {
            updated = true;
          },
        },
      },
    },
  });
  return updated;
}

for (const [description, action, state, base, liveHead, expected] of [
  ['retargeted and closed', 'closed', 'closed', 'staging', head, true],
  ['reopened after closure', 'closed', 'open', 'staging', head, false],
  ['stale close revision', 'closed', 'closed', 'staging', { ...head, sha: 'b'.repeat(40) }, false],
  ['different head repository', 'closed', 'closed', 'staging', { ...head, repo: null }, false],
  ['current deploy', 'synchronize', 'open', 'main', head, true],
  ['retargeted during build', 'synchronize', 'open', 'staging', head, false],
  ['closed during build', 'synchronize', 'closed', 'main', head, false],
]) {
  test(`live lifecycle and link guards agree for ${description}`, async () => {
    const current = { state, base: { ref: base }, head: liveHead };
    const run = spawnSync(
      'bash',
      ['-eo', 'pipefail', '-c', `gh() { printf '%s\\n' "$STATUS"; }\n${preflight}\nprintf '%s' allowed`],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PR: '17',
          REVISION: revision,
          GITHUB_REPOSITORY: repository,
          EVENT: action,
          STATUS: JSON.stringify(current),
        },
      }
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, '');
    assert.equal(run.stdout === 'allowed', expected);
    assert.equal(await linkUpdated(action, current), expected);
  });
}
