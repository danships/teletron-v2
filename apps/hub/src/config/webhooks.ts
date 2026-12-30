import { z } from 'zod';

export const webhookConfigurationSchema = z
  .array(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9-]{1,40}$/),
      type: z.string().min(1).max(100),
      category: z.string().min(1).max(100),
      secretEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/),
    })
  )
  .max(16);
export type WebhookConfiguration = z.infer<typeof webhookConfigurationSchema>;

export function webhookConfiguration(environment: NodeJS.ProcessEnv) {
  let input: unknown;
  try {
    input = JSON.parse(environment['HUB_WEBHOOKS'] ?? '[]');
  } catch {
    throw new Error('Invalid HUB_WEBHOOKS configuration');
  }
  const parsed = webhookConfigurationSchema.safeParse(input);
  if (!parsed.success) throw new Error('Invalid HUB_WEBHOOKS configuration');
  const ids = new Set<string>();
  const secrets = new Set<string>();
  return parsed.data.map(({ id, type, category, secretEnv }) => {
    const secret = environment[secretEnv] || undefined;
    if (ids.has(id) || (secret && (secrets.has(secret) || !/^[\w-]+$/.test(secret))))
      throw new Error('Invalid HUB_WEBHOOKS configuration');
    ids.add(id);
    if (secret) secrets.add(secret);
    return { id, type, category, secret };
  });
}
