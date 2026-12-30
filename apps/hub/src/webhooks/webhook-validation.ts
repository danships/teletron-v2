import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';

export const webhookValueSchema = z.strictObject({ value: z.number().finite() });
export type WebhookValue = z.infer<typeof webhookValueSchema>;

export function authenticated(request: IncomingMessage, secret: string | undefined) {
  const values = request.headersDistinct['authorization'];
  const match = values?.length === 1 && /^Bearer ([\w-]+)$/i.exec(values[0] ?? '');
  if (!match || !secret) return false;
  const actual = Buffer.from(match[1] ?? '');
  const expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function parseValue(body: Buffer) {
  try {
    const parsed = webhookValueSchema.safeParse(JSON.parse(body.toString('utf8')) as unknown);
    return parsed.success ? parsed.data.value : undefined;
  } catch {
    return undefined;
  }
}
export function validMedia(request: IncomingMessage) {
  const encoding = request.headers['content-encoding'];
  return (
    /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers['content-type'] ?? '') &&
    (encoding === undefined || encoding.toLowerCase() === 'identity')
  );
}
export function createRateLimiter() {
  const buckets = new Map<string, { tokens: number; time: number }>();
  return (id: string) => {
    const now = performance.now();
    const bucket = buckets.get(id) ?? { tokens: 10, time: now };
    bucket.tokens = Math.min(10, bucket.tokens + (now - bucket.time) / 1000);
    bucket.time = now;
    buckets.set(id, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
}

export function headerRejection(request: IncomingMessage, secret: string | undefined) {
  if (!authenticated(request, secret)) return 401;
  if (request.method !== 'POST') return 405;
  if (!validMedia(request)) return 415;
  return undefined;
}
