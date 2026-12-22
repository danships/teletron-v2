import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { sceneRecordSchema } from './scene-record.js';

it('validates stored scene versions and rejects malformed declarative data', () => {
  const timestamp = new Date().toISOString();
  const record = {
    name: 'wall',
    created_at: timestamp,
    versions: [
      {
        id: randomUUID(),
        version: 1,
        created_at: timestamp,
        spec: {
          target: 'web',
          theme: 'dark',
          grid: { rows: 1, columns: 1, gap: 'small', padding: 'small' },
          modules: [
            {
              id: 'clock',
              mode: 'local',
              placement: { row: 1, column: 1, rowSpan: 1, columnSpan: 1 },
              component: {
                type: 'text',
                value: { type: 'clock', format: 'HH:mm' },
                size: 'small',
                weight: 'regular',
                tone: 'default',
              },
            },
          ],
        },
      },
    ],
  };
  expect(sceneRecordSchema.safeParse(record).success).toBe(true);
  const [version] = record.versions;
  for (const actor of [randomUUID(), 'local-control']) {
    expect(sceneRecordSchema.safeParse({ ...record, versions: [{ ...version, actor }] }).success).toBe(true);
  }
  for (const actor of ['123e4567-e89b-42d3-a456-42661417400z', 'other-control', null, 42]) {
    expect(sceneRecordSchema.safeParse({ ...record, versions: [{ ...version, actor }] }).success).toBe(false);
  }
  const provenance = {
    restored_from_version_id: randomUUID(),
    rollback_address: 'pi/hdmi',
    rollback_expected_revision: 0,
  };
  const actor = randomUUID();
  const parses = (metadata: object) =>
    sceneRecordSchema.safeParse({ ...record, versions: [{ ...version, ...metadata }] }).success;
  expect(parses({ ...provenance, actor })).toBe(true);
  expect(parses(provenance)).toBe(false);
  expect(parses({ actor, restored_from_version_id: provenance.restored_from_version_id })).toBe(false);
  expect(parses({ ...provenance, actor, restored_from_version_id: 'invalid' })).toBe(false);
  expect(parses({ ...provenance, actor, rollback_address: 'invalid' })).toBe(false);
  expect(parses({ ...provenance, actor, rollback_expected_revision: -1 })).toBe(false);
  expect(sceneRecordSchema.safeParse({ ...record, versions: [] }).success).toBe(false);
  expect(sceneRecordSchema.safeParse({ ...record, extra: true }).success).toBe(false);
});
