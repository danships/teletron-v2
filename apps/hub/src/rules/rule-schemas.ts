import { z } from 'zod';
import { capabilityAddressSchema } from '@teletron/protocol';

const identifier = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z0-9][a-z0-9-]*$/);
const eventType = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/);
const selectors = z.array(identifier).max(32);
export const displayPolicySchema = z.strictObject({ tags: selectors, acceptedCategories: selectors });
export const ruleSchema = z
  .strictObject({
    enabled: z.boolean(),
    type: eventType,
    category: identifier,
    overlay: z.strictObject({ target: z.literal('web'), text: z.string().min(1).max(256) }),
    addresses: z.array(capabilityAddressSchema).max(32),
    tags: selectors,
    priority: z.int().min(1).max(100),
    displayMs: z.int().min(1000).max(120_000),
    expiryMs: z.int().min(1000).max(600_000),
    escalation: z
      .strictObject({ intervalMs: z.int().min(5000).max(600_000), ceiling: z.int().min(1).max(100) })
      .optional(),
  })
  .refine((rule) => rule.addresses.length + rule.tags.length > 0)
  .refine((rule) => rule.expiryMs >= rule.displayMs)
  .refine((rule) => !rule.escalation || rule.escalation.ceiling > rule.priority);
export const rulesSchema = z
  .array(z.strictObject({ id: identifier, config: ruleSchema }))
  .max(64)
  .refine((rules) => new Set(rules.map((rule) => rule.id)).size === rules.length);
export type Rule = z.infer<typeof ruleSchema>;
export type DisplayPolicy = z.infer<typeof displayPolicySchema>;
export type Rules = z.infer<typeof rulesSchema>;
