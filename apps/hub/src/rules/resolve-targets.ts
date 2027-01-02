import { parseProtocolVersion } from '@teletron/protocol';
import type { DisplayPolicy, Rules } from './rule-schemas.js';

type Display = { ready: boolean; grantedWeb: boolean; protocol: string; maxJsonBytes: number };
type SkipReason = 'category' | 'offline' | 'layout' | 'protocol' | 'frame';
type Target = { ruleId: string; address: string };
type Skipped = Target & { reason: SkipReason };

function frameBytes(address: string, text: string): number {
  // Use maximum-width safe integer fields so every valid snapshot fits this limit.
  const max = Number.MAX_SAFE_INTEGER;
  return Buffer.byteLength(
    JSON.stringify({
      v: 1,
      type: 'display.overlay.set',
      id: '00000000-0000-4000-8000-000000000000',
      ts: max,
      body: {
        address,
        revision: max,
        overlay: { id: '00000000-0000-4000-8000-000000000000', text, until: max, remainingMs: 120_000 },
      },
    })
  );
}
function fitsFrame(address: string, text: string, limit: number): boolean {
  return Number.isSafeInteger(limit) && frameBytes(address, text) <= Math.min(limit, 65_536);
}
function reasonFor(
  address: string,
  category: string,
  text: string,
  state: { policies: Record<string, DisplayPolicy>; displays: Record<string, Display> }
): SkipReason | undefined {
  if (!state.policies[address]?.acceptedCategories.includes(category)) return 'category';
  const display = state.displays[address];
  if (!display?.ready) return 'offline';
  if (!display.grantedWeb) return 'layout';
  const version = parseProtocolVersion(display.protocol);
  if (!version.ok || version.value.major !== 1 || version.value.minor < 3) return 'protocol';
  if (!fitsFrame(address, text, display.maxJsonBytes)) return 'frame';
  return undefined;
}
export function resolveTargets(
  rules: Rules,
  event: { type: string; category: string },
  policies: Record<string, DisplayPolicy>,
  displays: Record<string, Display>
) {
  const eligible: Target[] = [];
  const skipped: Skipped[] = [];
  for (const { id, config } of rules.toSorted((a, b) => {
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  })) {
    if (!config.enabled || config.type !== event.type || config.category !== event.category) continue;
    const addresses = new Set(config.addresses);
    for (const [address, policy] of Object.entries(policies))
      if (policy.tags.some((tag) => config.tags.includes(tag))) addresses.add(address);
    for (const address of [...addresses].toSorted()) {
      const target = { ruleId: id, address };
      const reason = reasonFor(address, config.category, config.overlay.text, { policies, displays });
      if (reason) skipped.push({ ...target, reason });
      else eligible.push(target);
    }
  }
  return { eligible, skipped };
}
