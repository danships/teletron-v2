import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { imageTag } from './version.mjs';

test('accepts uppercase V followed by a semantic version', () => {
  assert.equal(imageTag('V1.2.3'), '1.2.3');
  assert.equal(imageTag('V0.0.0-rc.1+build.5'), '0.0.0-rc.1_build.5');
});

test('rejects malformed, lowercase, and non-version refs', () => {
  for (const tag of [
    'v1.2.3',
    'main',
    'V1.2',
    'V01.2.3',
    'V1.2.3-01',
    'V1.2.3+',
    'V1.2.3/other',
    `V1.2.3-${'a'.repeat(130)}`,
  ]) {
    assert.equal(imageTag(tag), null, tag);
  }
});
