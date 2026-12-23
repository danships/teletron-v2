import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { nodeSchema, type NodeRecord } from '../nodes/node-record.js';
import { scheduleConfigSchema } from './schedule-config.js';
import { scheduleFixture } from './schedule-fixtures.js';
import { scheduleRecordSchema, type ScheduleRecord, type ScheduleVersion } from './schedule-record.js';

const createdAt = '2026-12-12T10:00:00.000Z';
const config = scheduleConfigSchema.parse(scheduleFixture());
const candidate: ScheduleVersion = { id: randomUUID(), config, actor: 'local-control', created_at: createdAt };
const active = { ...candidate, id: randomUUID() };
const pending: ScheduleRecord = { instance: 'hdmi', candidate_version_id: candidate.id, versions: [candidate] };
const history: ScheduleRecord = { ...pending, active_version_id: active.id, versions: [active, candidate] };
const node: NodeRecord = {
  name: 'wall-pi',
  node_id: randomUUID(),
  created_at: createdAt,
  tokens: [
    {
      id: randomUUID(),
      token_hash: 'a'.repeat(64),
      grants: [{ type: 'display:web', instance: 'hdmi', scope: 'local' }],
      created_at: createdAt,
      revoked_at: null,
    },
  ],
};

it.each([
  ['pending-only', pending],
  ['pending and active', history],
])('accepts %s schedule history', (_label, schedule) => {
  const record = { ...node, schedules: [schedule] };
  expect(nodeSchema.parse(record)).toEqual(record);
});

it.each([
  ['unknown record field', { ...history, extra: true }],
  ['unknown version field', { ...history, versions: [active, { ...candidate, extra: true }] }],
  ['non-UUID provenance', { ...pending, versions: [{ ...candidate, restored_from_version_id: 'invalid' }] }],
  ['duplicate version ID', { ...history, versions: [active, candidate, candidate] }],
  ['dangling candidate pointer', { ...history, candidate_version_id: randomUUID() }],
  ['dangling active pointer', { ...history, active_version_id: randomUUID() }],
])('rejects a stored schedule with %s', (_reason, schedule) => {
  expect(scheduleRecordSchema.safeParse(schedule).success).toBe(false);
});

it.each(['other-pi/hdmi', 'wall-pi/other'])('rejects a historical version targeting %s', (address) => {
  const schedule = { ...history, versions: [{ ...active, config: { ...config, address } }, candidate] };
  expect(nodeSchema.safeParse({ ...node, schedules: [schedule] }).success).toBe(false);
});
