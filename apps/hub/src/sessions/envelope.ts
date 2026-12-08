import { randomUUID } from 'node:crypto';
export const envelope = (type: string, body: unknown, reference?: string) => ({
  v: 1,
  type,
  id: randomUUID(),
  ts: Date.now(),
  body,
  ...(reference ? { ref: reference } : {}),
});
