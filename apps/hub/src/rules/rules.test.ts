import { describe, expect, it } from 'vitest';
import { ruleSchema, displayPolicySchema, rulesSchema } from './rule-schemas.js';
import { resolveTargets } from './resolve-targets.js';

const rule = {
  enabled: true,
  type: 'door.open',
  category: 'alert',
  overlay: { target: 'web' as const, text: 'Door' },
  addresses: ['pi/main'],
  tags: ['wall'],
  priority: 10,
  displayMs: 1000,
  expiryMs: 10_000,
};
const policy = { tags: ['wall'], acceptedCategories: ['alert'] };
const ready = { ready: true, grantedWeb: true, protocol: '1.3', maxJsonBytes: 65_536 };

describe('rules and targeting', () => {
  it('validates closed documents, bounds and selectors', () => {
    expect(ruleSchema.safeParse(rule).success).toBe(true);
    for (const invalid of [
      { ...rule, extra: true },
      { ...rule, addresses: [], tags: [] },
      { ...rule, overlay: { target: 'web', text: 'x'.repeat(257) } },
      { ...rule, expiryMs: 999 },
      { ...rule, type: 'bad type' },
    ])
      expect(ruleSchema.safeParse(invalid).success).toBe(false);
    expect(displayPolicySchema.safeParse({ ...policy, extra: 1 }).success).toBe(false);
    expect(
      rulesSchema.safeParse(Array.from({ length: 65 }, (_, index) => ({ id: `rule-${index}`, config: rule }))).success
    ).toBe(false);
  });
  it('accepts minimal and full rules and rejects malformed nested documents', () => {
    const minimal = {
      ...rule,
      addresses: ['pi/main'],
      tags: [],
      overlay: { target: 'web', text: 'x' },
      priority: 1,
      displayMs: 1000,
      expiryMs: 1000,
    };
    const full = { ...rule, escalation: { intervalMs: 5000, ceiling: 100 } };
    expect(ruleSchema.safeParse(minimal).success).toBe(true);
    expect(ruleSchema.safeParse(full).success).toBe(true);
    const missing = Object.fromEntries(Object.entries(rule).filter(([key]) => key !== 'enabled'));
    for (const invalid of [
      missing,
      { ...rule, enabled: 'yes' },
      { ...rule, displayMs: 2000, expiryMs: 1000 },
      { ...full, escalation: { intervalMs: 5000, ceiling: 10 } },
      { ...rule, overlay: { ...rule.overlay, extra: true } },
      { ...full, escalation: { ...full.escalation, extra: true } },
    ]) {
      expect(ruleSchema.safeParse(invalid).success).toBe(false);
    }
    expect(
      rulesSchema.safeParse([
        { id: 'one', config: rule },
        { id: 'one', config: rule },
      ]).success
    ).toBe(false);
  });
  it('matches exactly, unions selectors, deduplicates and sorts', () => {
    const result = resolveTargets(
      [
        { id: 'b', config: rule },
        { id: 'a', config: rule },
      ],
      { type: 'door.open', category: 'alert' },
      { 'pi/main': policy, 'pi/other': policy },
      { 'pi/main': ready, 'pi/other': ready }
    );
    expect(result.eligible.map((x) => [x.ruleId, x.address])).toEqual([
      ['a', 'pi/main'],
      ['a', 'pi/other'],
      ['b', 'pi/main'],
      ['b', 'pi/other'],
    ]);
    expect(resolveTargets([{ id: 'a', config: rule }], { type: 'other', category: 'alert' }, {}, {}).eligible).toEqual(
      []
    );
  });
  it('uses current tags, opt-in and exact event matches', () => {
    const rules = [{ id: 'one', config: rule }];
    const event = { type: rule.type, category: rule.category };
    const displays = { 'pi/main': ready, 'pi/new': ready };
    expect(resolveTargets([], event, {}, displays).eligible).toEqual([]);
    expect(resolveTargets(rules, { ...event, category: 'other' }, { 'pi/main': policy }, displays).eligible).toEqual(
      []
    );
    expect(
      resolveTargets([{ id: 'one', config: { ...rule, enabled: false } }], event, { 'pi/main': policy }, displays)
        .eligible
    ).toEqual([]);
    const policies = { 'pi/main': policy, 'pi/new': { tags: ['other'], acceptedCategories: ['alert'] } };
    expect(resolveTargets(rules, event, policies, displays).eligible.map((x) => x.address)).toEqual(['pi/main']);
    policies['pi/new'].tags = ['wall'];
    expect(resolveTargets(rules, event, policies, displays).eligible.map((x) => x.address)).toEqual([
      'pi/main',
      'pi/new',
    ]);
    policies['pi/new'].acceptedCategories = [];
    expect(resolveTargets(rules, event, policies, displays).skipped[0]?.reason).toBe('category');
  });
  it('skips missing policy, offline, old protocol, wrong layout and small frames independently', () => {
    const config = { ...rule, addresses: ['pi/a', 'pi/b', 'pi/c', 'pi/d', 'pi/e', 'pi/f'], tags: [] };
    const policies = Object.fromEntries(['b', 'c', 'd', 'e', 'f'].map((x) => [`pi/${x}`, policy]));
    const displays = {
      'pi/b': { ...ready, ready: false },
      'pi/c': { ...ready, protocol: '1.2' },
      'pi/d': { ...ready, grantedWeb: false },
      'pi/e': { ...ready, maxJsonBytes: 10 },
      'pi/f': ready,
    };
    const result = resolveTargets(
      [{ id: 'a', config }],
      { type: rule.type, category: rule.category },
      policies,
      displays
    );
    expect(result.eligible.map((x) => x.address)).toEqual(['pi/f']);
    expect(result.skipped.map((x) => x.reason)).toEqual(['category', 'offline', 'protocol', 'layout', 'frame']);
    expect(JSON.stringify(result.skipped)).not.toContain('Door');
  });
});
