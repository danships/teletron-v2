import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { scheduleFixture } from '../scheduling/schedule-fixtures.js';
import { commandSchema, responseSchema } from './control-messages.js';

it('accepts a schedule.apply command and rejects unknown command fields', () => {
  const command = { type: 'schedule.apply', json: JSON.stringify(scheduleFixture()) };
  expect(commandSchema.parse(command)).toEqual(command);
  expect(commandSchema.safeParse({ ...command, extra: true }).success).toBe(false);
});

it('accepts a schedule.apply response and rejects unknown response fields', () => {
  const response = { ok: true, address: 'wall-pi/hdmi', versionId: randomUUID() };
  expect(responseSchema.parse(response)).toEqual(response);
  expect(responseSchema.safeParse({ ...response, extra: true }).success).toBe(false);
});
