import { expect, it, vi } from 'vitest';
import { eventQueue } from './event-queue.js';
import { createRateLimiter } from './webhook-validation.js';

it('bounds queued events and leaves the latest value unchanged on overflow', async () => {
  const dispatch = vi.fn();
  const queue = eventQueue(dispatch);
  const hook = { id: 'door', type: 'door.open', category: 'home', secret: 'token' };
  for (let index = 0; index < 64; index++) expect(queue.admit(hook, index)).toBe(true);
  expect(queue.admit(hook, 99)).toBe(false);
  expect(queue.latest.get('door')).toBe(63);
  await Promise.resolve();
  expect(dispatch).toHaveBeenCalledTimes(64);
});

it('refills each hook independently at one token per second', () => {
  vi.useFakeTimers();
  try {
    const allow = createRateLimiter();
    for (let index = 0; index < 10; index++) expect(allow('one')).toBe(true);
    expect(allow('one')).toBe(false);
    expect(allow('two')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(allow('one')).toBe(true);
    expect(allow('one')).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('does not lose tokens when wall time moves backwards', () => {
  vi.useFakeTimers();
  try {
    const allow = createRateLimiter();
    expect(allow('one')).toBe(true);
    vi.setSystemTime(Date.now() - 60_000);
    for (let index = 0; index < 9; index++) expect(allow('one')).toBe(true);
    expect(allow('one')).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
